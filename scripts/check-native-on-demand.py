"""Replay three real maps with the new worker, preserving the frozen exports."""
import fcntl
import gzip
import json
from pathlib import Path
import time
import numpy as np
from app.native_runtime import resources
from app.native_worker import NativePredictor

source, contract, candidates, ready, cache = resources()
ordered = sorted(ready.values(), key=lambda r: r['width']*r['height'])
chosen = [ordered[len(ordered)//10], ordered[len(ordered)//2], ordered[9*len(ordered)//10]]
checks = []
with (source.parent / 'high_density_20261109/results/requested_runs_gpu.lock').open('a') as gpu:
    fcntl.flock(gpu, fcntl.LOCK_EX | fcntl.LOCK_NB)
    predictor = NativePredictor(source, contract, candidates, ready)
    for receipt in chosen:
        started = time.monotonic()
        manifest, payload = predictor.generate(receipt['image_id'])
        generated = np.frombuffer(gzip.decompress(payload), dtype='<f4')
        original = np.fromfile(source / 'assets' / receipt['files']['values.f32']['file'], dtype='<f4')
        np.testing.assert_array_equal(np.isfinite(generated), np.isfinite(original))
        np.testing.assert_allclose(generated, original, rtol=1e-5, atol=2e-6, equal_nan=True)
        result = {'photo_id': receipt['image_id'], 'width': receipt['width'], 'height': receipt['height'],
            'device': predictor.device, 'seconds': round(time.monotonic()-started, 3),
            'max_abs_log10_difference': float(np.nanmax(np.abs(generated-original))),
            'raw_bytes': original.nbytes, 'compressed_bytes': len(payload)}
        checks.append(result)
        print(json.dumps(result), flush=True)
out = Path(__file__).resolve().parents[1] / 'runtime/on-demand-verification.json'
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps({'passed': True, 'checks': checks}, indent=2)+'\n')
