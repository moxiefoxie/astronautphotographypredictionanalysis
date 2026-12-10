"""Publish frozen Nov 3 regional values, geometry and display support (no inference)."""
from pathlib import Path
import json, hashlib, gzip, sys
import numpy as np
import pandas as pd
from scipy.spatial import Delaunay, QhullError
from PIL import Image
ROOT = Path(__file__).resolve().parents[2]
APP = Path(__file__).resolve().parents[1]
OLD = ROOT/'appa_spatial_20261103'
NATIVE = ROOT/'native_expansion_20261119'
OUT = APP/'public/regional-20261210'
OUT.mkdir(exist_ok=True)
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(data, stem):
    raw=json.dumps(data,separators=(',',':'),allow_nan=False).encode()
    digest=hashlib.sha256(raw).hexdigest();name=f'{stem}-{digest[:16]}.json'
    (OUT/name).write_bytes(raw)
    return {'url':f'/regional-20261210/{name}','sha256':digest}
pred=pd.read_parquet(OLD/'results/predictions.parquet')
regions=pd.read_parquet(OLD/'results/regions.parquet').set_index('region_id')
selected=pd.read_csv(OLD/'results/selected_photos.csv').set_index('image_id')
entries={p['id']:p['entry'] for p in json.loads((APP/'public/native-scaleup/native-20261129/index.json').read_text())['photos']}
evaluation=json.loads((OLD/'results/evaluation.json').read_text())
models={t:evaluation[t]['checkpoint_sha256'] for t in ['chlor_a','kd_490']}
for t,digest in models.items(): assert sha(OLD/f'checkpoints/{t}_regional.joblib')==digest
index={};max_photo_difference=0;omitted=[]
for pid,frame in pred.groupby('image_id'):
    entry=entries[pid];receipt=json.loads((NATIVE/'receipts'/f'{pid}.json').read_text());row=selected.loc[pid]
    if 'support_mask_file' not in receipt:
        omitted.append(pid);continue
    source=Path(row.local_image);assert sha(source)==row.image_sha256
    assert sha(Path(row.original_path))==receipt['original_sha256']
    assert abs(row.crop_width/row.crop_height-entry['width']/entry['height'])<0.002
    image=np.asarray(Image.open(source).convert('RGB'),dtype=float)
    photo=APP/'public'/entry['assets']['photo'].lstrip('/')
    assert sha(photo)==receipt['files']['photo.jpg']['sha256']
    display=np.asarray(Image.open(photo).convert('RGB').resize((image.shape[1],image.shape[0]),Image.Resampling.LANCZOS),dtype=float)
    assert image.shape==display.shape
    difference=float(np.abs(image-display).mean());assert difference<6,(pid,difference)
    max_photo_difference=max(max_photo_difference,difference)
    ordered=frame[frame.target.eq('chlor_a')].sort_values('region_id')
    ids=ordered.region_id.tolist();geometry=regions.loc[ids]
    assert geometry.image_sha256.eq(row.image_sha256).all()
    bounds=np.array(geometry.bounds.tolist());points=np.column_stack(((geometry.x+.5)/8,(geometry.y+.5)/8))
    try: triangles=Delaunay(points).simplices.tolist()
    except QhullError: triangles=[]
    payload=(NATIVE/'support'/receipt['support_mask_file']).read_bytes()
    assert hashlib.sha256(payload).hexdigest()==receipt['support_mask_sha256']
    mask=np.unpackbits(np.frombuffer(gzip.decompress(payload),dtype='uint8'),count=entry['width']*entry['height']).astype(bool)
    # Run-length spans preserve the original mask without additional image assets.
    edges=np.flatnonzero(np.diff(np.r_[False,mask,False])).tolist()
    layers={};agreement={'targets':{}}
    for target in models:
        df=frame[frame.target.eq(target)].set_index('region_id').loc[ids]
        assert np.array_equal(df.reference_log10.to_numpy(),geometry[f'reference_{target}_log10'].to_numpy())
        p=df.prediction_log10.to_numpy();r=df.reference_log10.to_numpy()
        mape=float(np.mean(np.abs(10**(p-r)-1))*100)
        layers[target]={'prediction':p.tolist(),'reference':r.tolist(),'mape':mape,'log10_mae':float(np.abs(p-r).mean())}
        agreement['targets'][target]={'mean_absolute_percentage_error':mape}
    data={'schema':'appa-regional-v1','photo_id':pid,'run':'appa_spatial_20261103','split':str(ordered.split.iloc[0]),'group':str(ordered.group.iloc[0]),'checkpoints':models,'source_sha256':str(row.image_sha256),'original_sha256':receipt['original_sha256'],'photo_sha256':receipt['files']['photo.jpg']['sha256'],'photo_url':entry['assets']['photo'],'width':entry['width'],'height':entry['height'],'region_ids':ids,'bounds':bounds.tolist(),'points':points.tolist(),'triangles':triangles,'support_spans':edges,'layers':layers,'granule':str(geometry.granule_file.iloc[0]),'delta_minutes':float(row.delta_minutes),'display_method':'Linear interpolation in log10 between regional centers, nearest regional value outside their convex hull, restricted to assessed regional boxes and archived offshore/RGB support. Photo luminance retained. Satellite panel applies the same display treatment to regional means. Interpolated detail is not an additional measurement or validated pixel prediction.'}
    index[pid]={**write(data,pid),'regions':len(ids),'split':data['split'],'agreement':agreement}
(APP/'src/regional-index.json').write_text(json.dumps(index,separators=(',',':'))+'\n')
# Use precisely the same viridis colors as the approved scientific preview.
import matplotlib
(APP/'src/regional-colors.json').write_text(json.dumps(matplotlib.colormaps['viridis'](np.linspace(0,1,256))[:,:3].tolist(),separators=(',',':'))+'\n')
report={'photos':len(index),'regions':sum(v['regions'] for v in index.values()),'archive_regions':int(len(regions)),'source_predictions_sha256':sha(OLD/'results/predictions.parquet'),'source_regions_sha256':sha(OLD/'results/regions.parquet'),'checkpoints':models,'max_jpeg_mean_absolute_channel_difference':max_photo_difference,'all_source_hashes_and_dimensions_verified':True,'omitted_without_archived_display_support':omitted}
(OUT/'provenance.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report),flush=True)
