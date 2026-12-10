import { withinGeography, geographicError } from './geography.js';
import { satelliteStatuses, satelliteMatchLabels } from './satelliteFilter.js';

export function createSearchIndex(packed, manifest, nativePhotos, satelliteRelease) {
  if (packed.schema !== 'appa-search-index-v1' || packed.photos.length !== manifest.count) throw new Error('Invalid search index');
  const satellite = satelliteRelease ? satelliteStatuses(satelliteRelease, manifest) : null;
  const maps = new Map(nativePhotos.map(p => [p.id, p]));
  const photos = packed.photos.map((row, position) => {
    const [id, epoch, latitude, longitude, location, waterIds, shard, water, cloud, sun] = row;
    const native = maps.get(id);
    return { id, captured_at: native?.captured_at || new Date(epoch * 1000).toISOString(),
      latitude: native?.latitude ?? latitude, longitude: native?.longitude ?? longitude,
      mission: id.split('-')[0], shard, regional: native?.regional || null, map_available: Boolean(native), split: native?.split || '',
      location_source: native?.location_source || manifest.locations[location],
      water_names: native?.water_names || waterIds.map(i => manifest.waters[i]),
      water_fraction: native?.water_fraction ?? water, cloud_fraction: native?.cloud_fraction ?? cloud,
      sun_elevation: native?.sun_elevation ?? sun, satellite_agreement: native?.satellite_agreement || null,
      satellite_match: satellite?.statuses[position] ?? null,
      metadata_snapshot: native ? '2026-11-29' : manifest.source.snapshot_date };
  });
  const byId = new Map(photos.map(p => [p.id, p]));
  if (byId.size !== manifest.count || nativePhotos.some(p => !byId.has(p.id))) throw new Error('Search catalog is missing or duplicating photos');
  photos.sort((a,b) => b.captured_at.localeCompare(a.captured_at) || a.id.localeCompare(b.id));
  const facets = {count: photos.length, map_count: nativePhotos.length,
    satellite_counts: satellite?.counts,
    missions: [...new Set(photos.map(p => p.mission))].sort(),
    waters: [...new Set(photos.flatMap(p => p.water_names))].sort(),
    locations: [...new Set(photos.map(p => p.location_source))].sort()};
  return { photos, byId, facets };
}

export function querySearch(index, filters = {}, {offset = 0, limit = 30, all = false, ids} = {}) {
  const error = geographicError(filters);
  if (error) throw new Error(error);
  if (filters.satelliteMatch && filters.satelliteMatch !== 'matched' && !Object.hasOwn(satelliteMatchLabels, filters.satelliteMatch)) throw new Error('Invalid satellite match filter');
  if (filters.satelliteMatch && !index.facets.satellite_counts) throw new Error('Satellite match filter is not loaded');
  const q = (filters.q || '').trim().toUpperCase();
  const source = ids ? ids.map(id => index.byId.get(id)).filter(Boolean) : index.photos;
  const result = source.filter(p => {
    if (q && !p.id.includes(q) || filters.mission && p.mission !== filters.mission ||
        filters.waterName && !p.water_names.includes(filters.waterName) ||
        filters.locationSource && p.location_source !== filters.locationSource ||
        filters.split && (filters.mapAvailability === 'regional' ? p.regional?.split : p.split) !== filters.split ||
        filters.mapAvailability === 'regional' && !p.regional ||
        filters.mapAvailability === 'maps' && !p.map_available ||
        filters.mapAvailability === 'metadata' && p.map_available ||
        filters.satelliteMatch === 'matched' && p.satellite_match === 'none' ||
        filters.satelliteMatch && filters.satelliteMatch !== 'matched' && p.satellite_match !== filters.satelliteMatch ||
        filters.start && p.captured_at.slice(0,10) < filters.start ||
        filters.end && p.captured_at.slice(0,10) > filters.end || !withinGeography(p, filters)) return false;
    if (filters.maxError !== '' && filters.maxError != null) {
      const maximum = Number(filters.maxError);
      const targets = !filters.errorTarget || filters.errorTarget === 'both' ? ['chlor_a','kd_490'] : [filters.errorTarget];
      if (!Number.isFinite(maximum) || maximum < 0 || !targets.every(t => {
        const agreement = filters.mapAvailability === 'regional' ? p.regional?.agreement : p.satellite_agreement;
        const value = agreement?.targets?.[t]?.mean_absolute_percentage_error;
        return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum;
      })) return false;
    }
    return true;
  });
  if (filters.sort === 'oldest') result.sort((a,b) => a.captured_at.localeCompare(b.captured_at) || a.id.localeCompare(b.id));
  return { total: result.length, items: all ? result : result.slice(offset, offset + Math.min(100, limit)) };
}
