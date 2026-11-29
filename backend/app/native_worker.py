"""Persistent native-map inference worker; generates one lossless cache artifact.

python -m app.native_worker [--once]. Shares the existing GPU lock. Reads the
frozen checkpoint/originals, never the old map arrays; no satellite data input.
"""
import argparse
import fcntl
import gzip
import hashlib
import json
import logging
import os
from pathlib import Path
import sys
import threading
import time
from types import SimpleNamespace
from .native_runtime import resources


def digest(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for chunk in iter(lambda: f.read(1024*1024), b''):
            h.update(chunk)
    return h.hexdigest()


class NativePredictor:
    def __init__(self, source, contract, candidates, ready):
        self.source, self.contract, self.candidates, self.ready = source, contract, candidates, ready
        self.workspace = source.parent
        for name, expected in contract['source_hashes'].items():
            if digest(self.workspace / name) != expected:
                raise RuntimeError(f'Frozen source changed: {name}')
        sys.path.insert(0, str(self.workspace / 'high_density_pixel_20261109'))
        import torch
        from dense import DenseRegressor
        import regions
        import export_fullframe
        from .native_coast import Coast
        self.coast = Coast(self.workspace, source)
        regions.land_geometry = self.coast.land
        export_fullframe.land_geometry = self.coast.land
        self.torch = torch
        # The release is replay-verified on MPS. Other devices require an explicit
        # opt-in and a new parity check; never silently switch numerical backends.
        self.device = os.environ.get('NATIVE_MAP_DEVICE', 'mps')
        if self.device not in {'mps', 'cpu', 'cuda'}:
            raise ValueError('NATIVE_MAP_DEVICE must be mps, cpu, or cuda')
        if self.device == 'mps' and not torch.backends.mps.is_available():
            raise RuntimeError('MPS GPU is unavailable. Run the worker with GPU access; alternate devices need replay verification.')
        torch.set_num_threads(2)
        if self.device == 'mps':
            torch.mps.set_per_process_memory_fraction(.45)
        self.model = DenseRegressor('convnext_tiny', weights=self.workspace / 'kd490_proposal/cache/torch/checkpoints/convnext_tiny-983f1562.pth').to(self.device)
        self.checkpoint_path = contract.get('checkpoint_path', 'high_density_pixel_20261109/model.pt')
        self.model.load_state_dict(torch.load(self.workspace / self.checkpoint_path, map_location='cpu', weights_only=False)['state_dict'])
        self.model.eval()

    def prepare_input(self, photo_id):
        import numpy as np
        from native import native_region
        from export_fullframe import pixel_support
        row = SimpleNamespace(**self.candidates[photo_id])
        expected = self.ready[photo_id]
        if getattr(row, 'registered_native_path', None):
            if Path(row.registered_native_path).exists():
                from PIL import Image
                if digest(row.registered_native_path) != expected['registered_native_sha256']:
                    raise ValueError('Registered native input changed')
                with Image.open(row.registered_native_path) as im:
                    image = np.array(im.convert('RGB'))
            else:
                import tempfile
                from .native_inputs import download_original
                # NASA remains the original-image host. Only one bounded
                # temporary download is needed for an uncached map request.
                scratch = self.source / 'downloads'
                scratch.mkdir(exist_ok=True)
                with tempfile.TemporaryDirectory(dir=scratch) as directory:
                    path = Path(directory) / 'original.jpg'
                    download_original(row.nasa_download_url, path)
                    if digest(path) != expected['original_sha256']:
                        raise ValueError('NASA original differs from verified source')
                    row.original_path = str(path)
                    image, _ = native_region(row, [0, 0, 1, 1])
        else:
            if digest(row.original_path) != expected['original_sha256']:
                raise ValueError('Original image changed')
            image, _ = native_region(row, [0, 0, 1, 1])
        h, w = image.shape[:2]
        if (h, w) != (expected['height'], expected['width']):
            raise ValueError('Registered dimensions changed')
        if expected.get('input_pixel_sha256') and hashlib.sha256(str((w,h)).encode()+image.tobytes()).hexdigest() != expected['input_pixel_sha256']:
            raise ValueError('Registered native pixels changed')
        # Bound requests before allocating full model activations.
        if h*w > int(os.environ.get('NATIVE_MAP_MAX_PIXELS', '4000000')):
            raise ValueError('Image exceeds the configured inference memory bound')
        if expected.get('support_mask_file'):
            from .native_support import load_support
            mask = load_support(self.source, expected)
        else:
            mask, _ = pixel_support(row, image)
        if int(mask.sum()) != expected['valid_pixels']:
            raise ValueError('Pixel support differs from verified source')
        return image, mask

    def infer(self, photo_id, prepared=None):
        import numpy as np
        from export_fullframe import fullframe
        image, mask = prepared if prepared is not None else self.prepare_input(photo_id)
        h, w = image.shape[:2]
        expected = self.ready[photo_id]
        pred = fullframe(self.model, image, self.device)
        # Small current-model comparison metrics are computed before the display
        # mask, using the same frozen reference regions as the prior release.
        comparisons = []
        for ref in expected.get('reference_regions', []):
            x, y = map(int, ref['region_id'].split(':')[-2:])
            x0,y0,x1,y1 = np.rint(np.array([x/8,y/8,(x+1)/8,(y+1)/8])*[w,h,w,h]).astype(int)
            comparisons.append((pred[:,y0:y1,x0:x1].mean((1,2)), ref['reference_log10']))
        agreement = None
        if len(comparisons) >= 4:
            pairs = np.asarray(comparisons)
            agreement = {'method':'mean_absolute_regional_percentage_error_v1', 'targets':{}}
            for i, target in enumerate(['chlor_a', 'kd_490']):
                pp, rr = pairs[:,0,i], pairs[:,1,i]
                agreement['targets'][target] = {'region_count':len(comparisons),
                    'mean_absolute_percentage_error':float(np.mean(np.abs(10**(pp-rr)-1))*100),
                    'prediction_geometric_mean':float(10**pp.mean()), 'satellite_geometric_mean':float(10**rr.mean())}
        pred[:, ~mask] = np.nan
        return pred, mask, agreement

    def generate(self, photo_id):
        pred, mask, agreement = self.infer(photo_id)
        h, w = mask.shape
        expected = self.ready[photo_id]
        raw = pred.astype('<f4').tobytes()
        payload = gzip.compress(raw, compresslevel=6, mtime=0)
        manifest = {'photo_id': photo_id, 'width': w, 'height': h,
            'checkpoint_sha256': self.contract['source_hashes'][self.checkpoint_path],
            'original_sha256': expected['original_sha256'], 'inference_version': 'fullframe-v2',
            'encoding': 'gzip-float32-le', 'channels': ['chlor_a', 'kd_490'],
            'values_sha256': hashlib.sha256(raw).hexdigest(),
            'compressed_sha256': hashlib.sha256(payload).hexdigest(),
            'uncompressed_bytes': len(raw), 'compressed_bytes': len(payload),
            'valid_pixels': int(mask.sum()), 'pixel_accuracy_validated': False}
        manifest['device'] = self.device
        manifest['satellite_agreement'] = agreement
        manifest['run_id'] = self.contract['run_id']
        return manifest, payload


def run_one(cache, predictor):
    job = cache.claim()
    if not job:
        return False
    photo_id, token = job
    started = time.monotonic()
    try:
        manifest, payload = predictor.generate(photo_id)
        cache.finish(photo_id, token, manifest, payload)
        logging.info('%s ready in %.2fs (%s bytes)', photo_id, time.monotonic()-started, len(payload))
    except Exception:
        logging.exception('Map generation failed for %s', photo_id)
        cache.finish(photo_id, token, error='Map generation failed. Please retry or contact the operator.')
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    source, contract, candidates, ready, cache = resources()
    with (cache.path.parent / 'worker.lock').open('a') as lock, (source.parent / 'high_density_20261109/results/requested_runs_gpu.lock').open('a') as gpu:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        logging.info('Waiting for the shared GPU lock')
        fcntl.flock(gpu, fcntl.LOCK_EX)
        predictor = NativePredictor(source, contract, candidates, ready)
        cache.recover()
        stopped = threading.Event()
        def heartbeat():
            while not stopped.wait(5):
                cache.heartbeat()
        cache.heartbeat()
        thread = threading.Thread(target=heartbeat, daemon=True)
        thread.start()
        try:
            while True:
                completed = run_one(cache, predictor)
                if args.once:
                    break
                if not completed:
                    time.sleep(1)
        finally:
            stopped.set()
            thread.join(timeout=6)
            with cache.connection() as db:
                db.execute('DELETE FROM worker WHERE namespace=?', (cache.namespace,))


if __name__ == '__main__':
    main()
