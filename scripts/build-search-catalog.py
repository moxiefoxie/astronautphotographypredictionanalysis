#!/usr/bin/env python3
"""Build a bounded, reproducible static search snapshot. No network or database access."""
import argparse
import collections
import csv
import datetime
import gzip
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ['photo_id', 'captured_at', 'capture_time_source', 'center_lat', 'center_lon',
          'location_source', 'corners_latlon', 'named_water_features', 'water_fraction',
          'cloud_fraction', 'solar_elevation_at_center_deg', 'earthmatch_inlier_count',
          'footprint_area_km2', 'lighting_at_center', 'nasa_download_url']
NUMBERS = {'center_lat', 'center_lon', 'water_fraction', 'cloud_fraction',
           'solar_elevation_at_center_deg', 'earthmatch_inlier_count', 'footprint_area_km2'}
JSON_FIELDS = {'corners_latlon', 'named_water_features'}

def sha(data): return hashlib.sha256(data).hexdigest()
def encode(value): return json.dumps(value, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()

def clean(row):
    out = {}
    for key in FIELDS:
        v = row.get(key)
        if v in ('', None): v = None
        elif key in NUMBERS:
            v = float(v)
            if not math.isfinite(v): raise ValueError(f'Nonfinite {key}: {row["photo_id"]}')
        elif key in JSON_FIELDS: v = json.loads(v)
        out[key] = v
    if not (-90 <= out['center_lat'] <= 90 and -180 <= out['center_lon'] <= 180):
        raise ValueError('Invalid coordinates')
    datetime.datetime.fromisoformat(out['captured_at'])
    if not out['nasa_download_url'].startswith('https://eol.jsc.nasa.gov/DatabaseImages/'):
        raise ValueError('Unexpected image origin')
    corners = out['corners_latlon']
    if corners and (len(corners) != 4 or any(len(p) != 2 or not all(isinstance(x, (float, int)) and math.isfinite(x) for x in p) or abs(p[0]) > 90 or abs(p[1]) > 180 for p in corners)):
        raise ValueError('Invalid footprint')
    return out

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=ROOT/'public/catalog/search-20261129')
    args = parser.parse_args()
    native = json.loads((ROOT/'public/native-scaleup/native-20261129/index.json').read_text())
    required = {p['id'] for p in native['photos']}
    assert len(required) == 5000
    buckets, selected, seen = collections.defaultdict(list), {}, set()
    with args.source.open() as f:
        for row in csv.DictReader(f):
            pid = row['photo_id']
            if pid in seen: raise ValueError(f'Duplicate source ID {pid}')
            seen.add(pid)
            if pid in required: selected[pid] = row
            else: buckets[(row['split_region'], row['split_year'], row['split_season'])].append(row)
    assert required <= selected.keys(), 'Missing existing map photos'
    # Round-robin across region/year/season, with a fixed hash ordering within each.
    # This is a coverage-oriented browsing subset, not a random scientific sample.
    groups = [collections.deque(sorted(rows, key=lambda r: sha(r['photo_id'].encode()))) for _, rows in sorted(buckets.items())]
    while len(selected) < 100000 and groups:
        for group in groups:
            if len(selected) == 100000: break
            row = group.popleft(); selected[row['photo_id']] = row
        groups = [group for group in groups if group]
    assert len(selected) == 100000, 'Insufficient eligible source rows'
    photos = [clean(selected[pid]) for pid in sorted(selected)]
    waters = sorted({f['name'] for p in photos for f in (p['named_water_features'] or []) if f.get('name')})
    water_ids = {name: i for i, name in enumerate(waters)}
    locations = sorted({p['location_source'] for p in photos})
    source = {'name': 'Johann catalog · saved high-density export', 'snapshot_date': '2026-11-09',
              'sha256': sha(args.source.read_bytes()), 'source_rows': len(seen)}
    args.output.mkdir(parents=True, exist_ok=True)
    shard_records, index = [], []
    for start in range(0, len(photos), 128):
        batch = photos[start:start+128]
        payload = encode({'schema': 'appa-search-details-v1', 'source': source, 'photos': {p['photo_id']: p for p in batch}})
        compressed = gzip.compress(payload, mtime=0); digest = sha(compressed)
        name = f'details-{start//128:04d}-{digest[:16]}.bin'
        (args.output/name).write_bytes(compressed)
        shard_records.append({'file': name, 'sha256': digest, 'bytes': len(compressed)})
        for p in batch:
            index.append([p['photo_id'], int(datetime.datetime.fromisoformat(p['captured_at']).timestamp()),
                          p['center_lat'], p['center_lon'], locations.index(p['location_source']),
                          [water_ids[f['name']] for f in p['named_water_features'] or [] if f.get('name')],
                          start//128, p['water_fraction'], p['cloud_fraction'], p['solar_elevation_at_center_deg']])
    compressed = gzip.compress(encode({'schema': 'appa-search-index-v1', 'photos': index}), mtime=0)
    assert len(compressed) < 8_000_000, 'Search index exceeds transfer budget'
    digest = sha(compressed); name = f'index-{digest[:16]}.bin'; (args.output/name).write_bytes(compressed)
    manifest = {'schema': 'appa-search-manifest-v1', 'count': len(photos), 'map_count': len(required),
                'built_at': '2026-11-29', 'source': source, 'index': {'file': name, 'sha256': digest, 'bytes': len(compressed)},
                'columns': ['id', 'captured_epoch', 'latitude', 'longitude', 'location_id', 'water_ids', 'detail_shard', 'water_fraction', 'cloud_fraction', 'sun_elevation'],
                'locations': locations, 'waters': waters, 'details': shard_records,
                'selection': 'All 5,000 verified map IDs, then deterministic round-robin region/year/season coverage from the saved export; not a representative scientific sample.',
                'location_counts': dict(collections.Counter(p['location_source'] for p in photos)),
                'date_range': [min(p['captured_at'] for p in photos), max(p['captured_at'] for p in photos)]}
    (args.output/'manifest.json').write_bytes(encode(manifest))
    print(json.dumps({k: v for k, v in manifest.items() if k not in ('details', 'waters', 'columns')}, indent=2))
    print('Total package bytes:', sum(p.stat().st_size for p in args.output.iterdir()))

if __name__ == '__main__': main()
