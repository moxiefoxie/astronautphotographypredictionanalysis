import { loadNativeCatalog, nativePhotoList, loadNativePhoto } from './nativeCatalog';
import regionalIndex from './regional-index.json';
import { enrichPhoto, nasaPhotoURL } from './photoMetadata';
import { readCompressedJSON } from './staticCatalogIO';
import { timelapsePhotoIds } from './photoContext';

const base = '/catalog/search-20261129';
let manifest, catalogPromise, worker, serial = 0;
const pending = new Map(), shards = new Map(), native = new Map();
function call(type, data) {
  return new Promise((resolve, reject) => {
    const requestId = ++serial;
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('Search took too long. Reload to retry.')); }, 60000);
    pending.set(requestId, {resolve, reject, timer});
    worker.postMessage({requestId, type, ...data});
  });
}
export function loadSearchCatalog() {
  if (catalogPromise) return catalogPromise;
  catalogPromise = (async () => {
    const [run, response] = await Promise.all([loadNativeCatalog(), fetch(`${base}/manifest.json`, {cache:'no-cache'})]);
    if (!response.ok) throw new Error('Search catalog unavailable.');
    manifest = await response.json();
    if (manifest.schema !== 'appa-search-manifest-v1' || manifest.count !== 100000 || manifest.map_count !== 5000) throw new Error('Unexpected search release');
    const nativePhotos = nativePhotoList({}).items;
    if (nativePhotos.length !== manifest.map_count) throw new Error('Map catalog count does not match search release');
    for (const p of nativePhotos) native.set(p.id, p);
    worker = new Worker(new URL('./searchCatalog.worker.js', import.meta.url), {type:'module'});
    worker.onmessage = ({data}) => {
      const request = pending.get(data.requestId);
      if (!request) return;
      clearTimeout(request.timer); pending.delete(data.requestId);
      if (data.error) request.reject(new Error(data.error)); else request.resolve(data.result);
    };
    worker.onerror = () => {
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Search worker failed. Reload to retry.')); }
      pending.clear();
    };
    const facets = await call('init', {base, manifest, nativePhotos: nativePhotos.map(p => ({id:p.id,
      captured_at:p.captured_at, latitude:p.latitude, longitude:p.longitude, split:p.split,
      location_source:p.johann?.location_source, water_names:p.johann?.named_water_features?.map(f => f.name),
      water_fraction:p.johann?.water_fraction, cloud_fraction:p.johann?.cloud_fraction,
      sun_elevation:p.johann?.solar_elevation_at_center_deg, regional:regionalIndex[p.id], satellite_agreement:p.entry?.satellite_agreement}))});
    return {...run, ...facets, source:manifest.source, built_at:manifest.built_at};
  })().catch(error => { catalogPromise = null; worker?.terminate(); throw error; });
  return catalogPromise;
}
export async function searchPhotos(filters, options = {}) {
  await loadSearchCatalog();
  if (filters.timelapse) {
    const ids = await timelapsePhotoIds(filters.timelapse);
    const wanted = options.ids ? new Set(options.ids) : null;
    options = {...options, ids:wanted ? ids.filter(id=>wanted.has(id)) : ids};
  }
  const result = await call('query', {filters, options});
  return {...result, items:result.items.map(p => ({...p, johann:native.get(p.id)?.johann}))};
}
export async function loadSearchPhoto(id, signal) {
  await loadSearchCatalog();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (native.has(id)) return loadNativePhoto(id, signal);
  const summary = await call('lookup', {id});
  if (!summary) throw new Error('Photo is not in this catalog.');
  const descriptor = manifest.details[summary.shard];
  let data = shards.get(descriptor.file);
  if (!data) {
    data = await readCompressedJSON(base, descriptor, signal);
    if (data.schema !== 'appa-search-details-v1') throw new Error('Invalid photo metadata');
    if (shards.size >= 8) shards.delete(shards.keys().next().value);
    shards.set(descriptor.file, data);
  }
  const p = data.photos[id];
  if (p?.photo_id !== id) throw new Error('Photo metadata is missing.');
  return enrichPhoto({id, captured_at:p.captured_at, latitude:p.center_lat, longitude:p.center_lon,
    mission:summary.mission, original_url:nasaPhotoURL(id), nasa_download_url:p.nasa_download_url,
    metadata_only:true, predictions:{}, history_count:0,
    johann:{...p, fetched_at:manifest.source.snapshot_date, snapshot_label:'saved export'},
    metadata:{location_source:p.location_source, named_water_features:p.named_water_features,
      water_fraction:p.water_fraction, cloud_percent:p.cloud_fraction == null ? null : p.cloud_fraction*100,
      sun_elevation:p.solar_elevation_at_center_deg, catalog_source:manifest.source.name,
      catalog_fetched_at:manifest.source.snapshot_date},
    limitations:'Metadata-only catalog record. No model prediction or quality-screened satellite overlay is published for this photo. A separate catalog candidate may be shown in the timelapse context. Source geolocation and water/cloud estimates are not independently validated.',
    preview:{caption:'NASA source photograph · full frame; footprint describes the catalog crop'}});
}
export function exportSearchSummary(p) {
  const {shard, johann, satellite_agreement, ...summary} = p;
  return {...summary, pixel_model_split:summary.split, original_url:nasaPhotoURL(p.id)};
}
