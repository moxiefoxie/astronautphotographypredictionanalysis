"""Shared configuration for the lightweight map API and the ML-only worker."""
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
from .native_cache import MapCache

PROJECT = Path(__file__).resolve().parents[2]


@lru_cache(maxsize=1)
def resources():
    pointer = PROJECT / 'runtime/native-source.json'
    default = json.loads(pointer.read_text())['source'] if pointer.exists() else PROJECT.parent / 'high_density_pixel_scaleup_20261112'
    source = Path(os.environ.get('NATIVE_MAP_SOURCE', default)).resolve()
    contract = json.loads((source / 'contract.json').read_text())
    candidates_raw = (source / 'candidates.json').read_bytes()
    if hashlib.sha256(candidates_raw).hexdigest() != contract['candidates_sha256']:
        raise RuntimeError('Frozen candidate manifest changed')
    candidates = {r['image_id']: r for r in json.loads(candidates_raw)}
    ready = {}
    receipt_hashes = None
    if contract.get('receipt_manifest_sha256'):
        raw = (source / 'ready_receipt_hashes.json').read_bytes()
        if hashlib.sha256(raw).hexdigest() != contract['receipt_manifest_sha256']:
            raise RuntimeError('Verified receipt manifest changed')
        receipt_hashes = json.loads(raw)
    for path in (source / 'receipts').glob('*.json'):
        raw = path.read_bytes()
        row = json.loads(raw)
        if row['status'] == 'ready' and all(row['checks'].values()):
            if receipt_hashes is not None and hashlib.sha256(raw).hexdigest() != receipt_hashes.get(row['image_id']):
                raise RuntimeError('Verified photo receipt changed')
            ready[row['image_id']] = row
    if receipt_hashes is not None and set(ready) != set(candidates):
        raise RuntimeError('Catalog and ready photo inputs differ')
    path_version = contract.get('model_path_version', 'fullframe-v2')
    if path_version not in {'fullframe-v2', 'shared-fullframe-v3'}:
        raise RuntimeError('Unsupported model path version')
    path_identity = ''
    if path_version == 'shared-fullframe-v3':
        # Legacy namespaces stay identical. New paths bind their implementation
        # and version, so they cannot reuse maps from a different forward pass.
        names = ['native_fullframe.py', 'native_worker_v3.py']
        hashes = []
        for name in names:
            expected = contract['source_hashes'].get('astronaut-dashboard/backend/app/' + name)
            actual = hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
            if actual != expected:
                raise RuntimeError('Shared model path source changed')
            hashes.append(actual)
        path_identity = path_version + ''.join(hashes)
    namespace = hashlib.sha256((contract['candidates_sha256'] +
        contract['source_hashes'][contract.get('checkpoint_path', 'high_density_pixel_20261109/model.pt')] +
        os.environ.get('NATIVE_MAP_DEVICE', 'mps') +
        hashlib.sha256(Path(__file__).with_name('native_worker.py').read_bytes()).hexdigest() + path_identity).encode()).hexdigest()
    cache = MapCache(Path(os.environ.get('NATIVE_MAP_CACHE_DIR', PROJECT / 'runtime/native-map-cache')) / 'maps.sqlite',
                     namespace, max_bytes=int(os.environ.get('NATIVE_MAP_CACHE_BYTES', '250000000')),
                     daily_limit=int(os.environ.get('NATIVE_MAP_DAILY_LIMIT', '500')))
    return source, contract, candidates, ready, cache

