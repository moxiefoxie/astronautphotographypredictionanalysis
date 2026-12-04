#!/usr/bin/env python3
"""Build a compact filter from the published snapshots, without new matchups."""
import gzip
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
OUT = PUBLIC / 'catalog/satellite-20261204'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(base, descriptor):
    raw = (base / descriptor['file']).read_bytes()
    assert sha(raw) == descriptor['sha256'] and len(raw) == descriptor['bytes']
    return json.loads(gzip.decompress(raw))


def main():
    search_base = PUBLIC / 'catalog/search-20261129'
    search = json.loads((search_base / 'manifest.json').read_bytes())
    photos = read(search_base, search['index'])['photos']
    statuses = dict.fromkeys((p[0] for p in photos), 'none')
    context_base = PUBLIC / 'catalog/context-20261129'
    context_raw = (context_base / 'manifest.json').read_bytes()
    context = json.loads(context_raw)
    seen = set()
    for group in read(context_base, context['index'])['groups']:
        for photo in read(context_base, group)['photos']:
            assert photo['id'] in statuses and photo['id'] not in seen
            seen.add(photo['id'])
            if photo['satellite_candidate']:
                assert photo['satellite_candidate']['granule_id'].startswith('AQUA_MODIS.')
                statuses[photo['id']] = 'catalog_candidate'
    assert seen == statuses.keys()
    assert sum(s == 'catalog_candidate' for s in statuses.values()) == context['satellite_candidates']
    native_raw = (PUBLIC / 'native-scaleup/native-20261129/index.json').read_bytes()
    for photo in json.loads(native_raw)['photos']:
        entry = photo['entry']
        raw = (PUBLIC / entry['detail_url'].lstrip('/')).read_bytes()
        assert sha(raw) == entry['detail_sha256']
        detail = json.loads(raw)
        assert detail['id'] == photo['id'] and photo['id'] in statuses
        references = [p['satellite'] for p in detail['predictions'].values() if p.get('satellite')]
        if references:
            assert all(r['granule_id'].startswith('AQUA_MODIS.') for r in references)
            statuses[photo['id']] = 'quality_screened'
    values = ['none', 'catalog_candidate', 'quality_screened']
    counts = {s: sum(v == s for v in statuses.values()) for s in values}
    payload = {'schema': 'appa-satellite-filter-v1', 'search_index_sha256': search['index']['sha256'],
               'statuses': ''.join(str(values.index(statuses[p[0]])) for p in photos)}
    raw = gzip.compress(json.dumps(payload, separators=(',', ':')).encode(), mtime=0)
    digest = sha(raw)
    filename = f'status-{digest[:16]}.bin'
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / filename).write_bytes(raw)
    manifest = {'schema': 'appa-satellite-filter-manifest-v1', 'count': len(statuses), 'counts': counts,
                'index': {'file': filename, 'sha256': digest, 'bytes': len(raw)},
                'context_manifest_sha256': sha(context_raw), 'native_index_sha256': sha(native_raw),
                'note': 'Quality-screened references take precedence over catalog candidates. No saved match does not imply no satellite coverage.'}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps(manifest, indent=2))


if __name__ == '__main__':
    main()
