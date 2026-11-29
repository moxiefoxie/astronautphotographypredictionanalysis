#!/usr/bin/env python3
"""Bounded source export/import; never writes to either Supabase database."""
import argparse, csv, datetime, hashlib, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIELDS = 'photo_id timelapse_id captured_at location_source center_lat center_lon corners_latlon crop_corners_original_px original_width_px original_height_px footprint_area_km2 water_fraction ocean_sea_fraction land_fraction water_features named_water_features cloud_fraction clear_water_fraction lighting_at_center solar_elevation_at_center_deg earthmatch_inlier_count'.split()
ARRAYS = {'corners_latlon','crop_corners_original_px','water_features','named_water_features'}
TEXT = {'photo_id','timelapse_id','captured_at','location_source','lighting_at_center'}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--csv',type=Path)
    p.add_argument('--sql',type=Path)
    args=p.parse_args()
    source=Path(json.loads((ROOT/'runtime/native-source.json').read_text())['source'])
    raw=(source/'release/index.json').read_bytes(); catalog=json.loads(raw)
    ids={r['id'] for r in catalog['photos']}
    if len(ids)>5000: raise ValueError('Export exceeds the 5,000-photo budget')
    if args.sql:
        import re
        if not all(re.fullmatch(r'[A-Z0-9]+-[A-Z0-9]+-\d+',i) for i in ids): raise ValueError('Invalid ID')
        args.sql.write_text('select '+', '.join(FIELDS)+' from public.astronaut_photos where photo_id in ('+','.join("'"+i+"'" for i in sorted(ids))+') order by photo_id limit 5000;\n')
    if not args.csv: return
    rows={}
    for r in csv.DictReader(args.csv.open()):
        row={k:None if r[k] in ('','NULL') else json.loads(r[k]) if k in ARRAYS else r[k] if k in TEXT else float(r[k]) for k in FIELDS}
        key=row.pop('photo_id')
        if key not in ids or key in rows: raise ValueError('Unexpected or duplicate source ID: '+key)
        if not (-90<=row['center_lat']<=90 and -180<=row['center_lon']<=180): raise ValueError('Invalid source center')
        rows[key]=row
    if set(rows)!=ids: raise ValueError(f'Incomplete snapshot: {len(rows)}/{len(ids)}; keep previous snapshot')
    data={'schema':'appa-johann-metadata-v1','source_project':'zwdkkwbxlsrlqsqjfdht','source_table':'public.astronaut_photos',
          'fetched_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'catalog_sha256':hashlib.sha256(raw).hexdigest(),
          'source_csv_sha256':hashlib.sha256(args.csv.read_bytes()).hexdigest(),'photos':rows}
    out=ROOT/'public/catalog/johann-5000.json'; encoded=json.dumps(data,separators=(',',':'),allow_nan=False).encode()
    if len(encoded)>8_000_000: raise ValueError('Snapshot exceeds 8 MB budget')
    temp=out.with_suffix('.tmp');temp.write_bytes(encoded);temp.replace(out)
    changed=[r['id'] for r in catalog['photos'] if abs(r['latitude']-rows[r['id']]['center_lat'])>1e-8 or abs(r['longitude']-rows[r['id']]['center_lon'])>1e-8]
    print(json.dumps({'photos':len(rows),'bytes':len(encoded),'changed_centers':changed,'path':str(out)}))
if __name__=='__main__':main()
