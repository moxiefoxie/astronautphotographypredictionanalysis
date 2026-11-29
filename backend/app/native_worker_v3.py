"""Opt-in worker for checkpoints trained with the shared full-photo contract."""
import os
import numpy as np
from .native_worker import NativePredictor as LegacyPredictor
from .native_fullframe import PATH_VERSION, predict_photo, pool_regions


class NativePredictor(LegacyPredictor):
    def __init__(self, source, contract, candidates, ready):
        if contract.get('model_path_version') != PATH_VERSION:
            raise ValueError('Shared-path worker requires an explicit v3 release')
        required = ['astronaut-dashboard/backend/app/native_fullframe.py',
                    'astronaut-dashboard/backend/app/native_worker_v3.py']
        if any(name not in contract['source_hashes'] for name in required):
            raise ValueError('Shared-path source hashes are required')
        super().__init__(source, contract, candidates, ready)
        checkpoint = self.torch.load(self.workspace/self.checkpoint_path, map_location='cpu', weights_only=False)
        if checkpoint.get('model_path_version') != PATH_VERSION:
            raise ValueError('Checkpoint was not trained with the shared full-photo path')
        if checkpoint.get('protocol', {}).get('path_sha256') != contract['source_hashes'][required[0]]:
            raise ValueError('Training and serving path hashes differ')
        self.path_version = PATH_VERSION

    def infer(self, photo_id, prepared=None):
        image, mask = prepared if prepared is not None else self.prepare_input(photo_id)
        prediction = predict_photo(self.model, image, self.device,
                                   int(os.environ.get('NATIVE_MAP_MAX_PIXELS', '4000000')))
        refs = self.ready[photo_id].get('reference_regions', [])
        agreement = None
        if len(refs) >= 4:
            bounds = []
            for r in refs:
                x, y = map(int, r['region_id'].split(':')[-2:])
                bounds.append([x/8, y/8, (x+1)/8, (y+1)/8])
            pooled = pool_regions(self.torch.from_numpy(prediction), bounds).numpy()
            reference = np.array([r['reference_log10'] for r in refs])
            agreement = {'method': 'mean_absolute_regional_percentage_error_v1', 'targets': {}}
            for i, target in enumerate(['chlor_a', 'kd_490']):
                pp, rr = pooled[:, i], reference[:, i]
                agreement['targets'][target] = {'region_count': len(refs),
                    'mean_absolute_percentage_error': float(np.mean(np.abs(10**(pp-rr)-1))*100),
                    'prediction_geometric_mean': float(10**pp.mean()),
                    'satellite_geometric_mean': float(10**rr.mean())}
        prediction[:, ~mask] = np.nan
        return prediction, mask, agreement

    def generate(self, photo_id):
        manifest, payload = super().generate(photo_id)
        manifest['inference_version'] = PATH_VERSION
        return manifest, payload
