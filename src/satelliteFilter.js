import { readCompressedJSON } from './staticCatalogIO.js';

export const satelliteMatchLabels = {
  quality_screened: 'Quality-screened reference',
  catalog_candidate: 'Catalog candidate only',
  none: 'No saved match',
};
const statusValues = ['none', 'catalog_candidate', 'quality_screened'];

export async function loadSatelliteFilter() {
  const base = '/catalog/satellite-20261204';
  const response = await fetch(`${base}/manifest.json`);
  if (!response.ok) throw new Error('Satellite match filter unavailable. Please reload.');
  const manifest = await response.json();
  if (manifest.schema !== 'appa-satellite-filter-manifest-v1') throw new Error('Invalid satellite filter manifest');
  return {manifest, data: await readCompressedJSON(base, manifest.index)};
}

export function satelliteStatuses(release, searchManifest) {
  const {manifest, data} = release;
  if (data.schema !== 'appa-satellite-filter-v1' || manifest.count !== searchManifest.count ||
      data.search_index_sha256 !== searchManifest.index.sha256 ||
      typeof data.statuses !== 'string' || data.statuses.length !== manifest.count || /[^012]/.test(data.statuses)) {
    throw new Error('Satellite filter does not match the search catalog');
  }
  const statuses = Array.from(data.statuses, code => statusValues[Number(code)]);
  const counts = Object.fromEntries(statusValues.map(status => [status, 0]));
  for (const status of statuses) counts[status]++;
  if (statusValues.some(status => counts[status] !== manifest.counts?.[status])) throw new Error('Invalid satellite filter counts');
  return {statuses, counts};
}
