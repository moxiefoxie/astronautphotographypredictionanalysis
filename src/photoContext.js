import { readCompressedJSON } from './staticCatalogIO';
const base = '/catalog/context-20261129';
let lookupPromise;
const cache = new Map();
async function lookup() {
  if (!lookupPromise) lookupPromise = (async()=>{
    const response = await fetch(`${base}/manifest.json`,{cache:'no-cache'});
    if(!response.ok) throw new Error('Timelapse context is unavailable.');
    const manifest = await response.json();
    if(manifest.schema !== 'appa-photo-context-manifest-v1') throw new Error('Unexpected timelapse release.');
    const index = await readCompressedJSON(base,manifest.index);
    if(index.schema !== 'appa-photo-context-index-v1') throw new Error('Unexpected timelapse index.');
    return {...index,snapshot_date:manifest.snapshot_date};
  })().catch(e=>{lookupPromise=null;throw e;});
  return lookupPromise;
}
export async function loadSequence(photoId) {
  const index = await lookup(), position = index.by_photo[photoId];
  if(position == null) return null;
  const descriptor = index.groups[position];
  if(!cache.has(descriptor.id)) {
    const request = readCompressedJSON(base,descriptor).then(data=>{
      if(data.schema !== 'appa-photo-sequence-v1' || data.timelapse_id !== descriptor.id || data.photos.length !== descriptor.count) throw new Error('Timelapse metadata mismatch.');
      return {...data,snapshot_date:index.snapshot_date};
    }).catch(e=>{cache.delete(descriptor.id);throw e;});
    if(cache.size >= 6) cache.delete(cache.keys().next().value);
    cache.set(descriptor.id,request);
  }
  const sequence = await cache.get(descriptor.id);
  if(!sequence.photos.some(p=>p.id===photoId)) throw new Error('Photo missing from its timelapse.');
  return sequence;
}
export async function timelapsePhotoIds(timelapseId) {
  const index=await lookup(), descriptor=index.groups.find(g=>g.id===timelapseId);
  if(!descriptor) throw new Error('Timelapse is not in this catalog.');
  const representative=Object.keys(index.by_photo).find(id=>index.groups[index.by_photo[id]].id===timelapseId);
  return (await loadSequence(representative)).photos.map(p=>p.id);
}

export function nearbyFrames(sequence, id, count=7) {
  const at=sequence.photos.findIndex(p=>p.id===id);
  if(at<0) return [];
  const start=Math.max(0,Math.min(at-Math.floor(count/2),sequence.photos.length-count));
  return sequence.photos.slice(start,start+count);
}
export function satelliteContext(photo, sequence) {
  const reference=Object.values(photo.predictions || {}).find(p=>p.satellite)?.satellite;
  if(reference) return {status:'quality_screened', granule_id:reference.granule_id,
    delta_minutes:Math.abs(reference.delta_minutes), overlap_fraction:reference.overlap_fraction,
    product:reference.product, method:reference.selection_rule};
  return sequence?.photos.find(p=>p.id===photo.id)?.satellite_candidate || null;
}
export function granuleStart(granuleId) {
  const match=/^AQUA_MODIS\.(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})\./.exec(granuleId || '');
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z` : null;
}
export function timeSeparation(minutes) {
  if(!Number.isFinite(minutes)) return 'Not recorded';
  const rounded=Math.round(Math.abs(minutes));
  if(rounded===0) return 'Less than 1 min apart';
  return rounded>=60 ? `${Math.floor(rounded/60)} h ${rounded%60} min apart` : `${rounded} min apart`;
}
