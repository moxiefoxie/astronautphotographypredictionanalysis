#!/usr/bin/env python3
"""Publish context for only the already approved 100,000 catalog IDs, offline."""
import csv
import gzip
import hashlib
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT.parent
OUT = ROOT/'public/catalog/context-20261129'
def sha(data): return hashlib.sha256(data).hexdigest()
def encode(data): return json.dumps(data, separators=(',', ':'), allow_nan=False).encode()
def asset(name, data):
    data = gzip.compress(encode(data), mtime=0)
    digest = sha(data); filename = f'{name}-{digest[:16]}.bin'
    (OUT/filename).write_bytes(data)
    return {'file': filename, 'sha256': digest, 'bytes': len(data)}

def main():
    search = ROOT/'public/catalog/search-20261129'
    manifest = json.loads((search/'manifest.json').read_text())
    packed = json.loads(gzip.decompress((search/manifest['index']['file']).read_bytes()))
    allowed = {r[0] for r in packed['photos']}
    assert len(allowed) == 100000
    source = WORK/'high_density_20261109/raw/photos.csv'
    coverage = WORK/'high_density_20261109/results/catalog_coverage.csv'
    matches = {}
    with coverage.open() as f:
        for row in csv.DictReader(f):
            if row['photo_id'] in allowed and row['status'] == 'matched':
                matches[row['photo_id']] = {
                    'granule_id': row['producer_granule_id'],
                    'delta_minutes': abs(float(row['delta_minutes_midpoint'])),
                    'catalog_overlap_fraction': min(1, max(0, float(row['catalog_overlap_fraction']))),
                    'status': 'catalog_candidate',
                    'method': 'Nearest granule midpoint within 180 minutes and at least 90% catalog footprint overlap; pixel quality checks not implied.'}
    groups = defaultdict(list)
    with source.open() as f:
        for row in csv.DictReader(f):
            if row['photo_id'] not in allowed: continue
            assert row['timelapse_id'] and row['frame_index']
            frame = float(row['frame_index']); assert frame.is_integer() and frame >= 0
            groups[row['timelapse_id']].append({'id':row['photo_id'], 'frame_index':int(frame),
                'captured_at':row['captured_at'], 'latitude':float(row['center_lat']), 'longitude':float(row['center_lon']),
                'satellite_candidate':matches.get(row['photo_id'])})
    OUT.mkdir(parents=True, exist_ok=True)
    mapping, descriptors = {}, []
    for i, (timelapse, photos) in enumerate(sorted(groups.items())):
        photos.sort(key=lambda p:(p['frame_index'],p['captured_at'],p['id']))
        descriptor = asset(f'sequence-{i:04d}', {'schema':'appa-photo-sequence-v1','timelapse_id':timelapse,'photos':photos})
        descriptors.append({'id':timelapse,'count':len(photos),**descriptor})
        for p in photos: mapping[p['id']] = i
    assert set(mapping) == allowed
    lookup = asset('lookup', {'schema':'appa-photo-context-index-v1','groups':descriptors,'by_photo':mapping})
    info = {'schema':'appa-photo-context-manifest-v1','photos':len(mapping),'sequences':len(groups),
            'satellite_candidates':len(matches),'index':lookup,'snapshot_date':'2026-11-09',
            'source_sha256':sha(source.read_bytes()),'matchup_sha256':sha(coverage.read_bytes()),
            'scope':'Only the 100,000 published photo IDs. Sequence counts refer to this catalog, not the complete source timelapse.'}
    (OUT/'manifest.json').write_bytes(encode(info))
    print(json.dumps(info,indent=2)); print('Package bytes',sum(p.stat().st_size for p in OUT.iterdir()))

if __name__ == '__main__': main()
