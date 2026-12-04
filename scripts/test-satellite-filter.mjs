import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {createServer} from 'vite';

const json = path => JSON.parse(readFileSync(path));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function read(base, descriptor) {
  const bytes = readFileSync(`${base}/${descriptor.file}`);
  assert.equal(bytes.length, descriptor.bytes);
  assert.equal(sha(bytes), descriptor.sha256);
  return JSON.parse(gunzipSync(bytes));
}
const base = 'public/catalog/satellite-20261204';
const manifest = json(`${base}/manifest.json`);
const release = {manifest, data: read(base, manifest.index)};
const searchBase = 'public/catalog/search-20261129';
const search = json(`${searchBase}/manifest.json`);
const packed = read(searchBase, search.index);
const native = json('public/native-scaleup/native-20261129/index.json').photos;
assert.equal(sha(readFileSync('public/native-scaleup/native-20261129/index.json')), manifest.native_index_sha256);
assert.equal(sha(readFileSync('public/catalog/context-20261129/manifest.json')), manifest.context_manifest_sha256);
const server = await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
try {
  const {createSearchIndex, querySearch} = await server.ssrLoadModule('/src/searchIndex.js');
  const {exportSearchSummary} = await server.ssrLoadModule('/src/searchCatalog.js');
  const index = createSearchIndex(packed, search, native.map(p => ({...p, satellite_agreement:p.entry.satellite_agreement})), release);
  let total = 0;
  for (const status of ['quality_screened', 'catalog_candidate', 'none']) {
    const all = querySearch(index, {satelliteMatch:status}, {all:true});
    assert.equal(all.total, manifest.counts[status]);
    assert.ok(all.items.every(p => p.satellite_match === status));
    assert.deepEqual(querySearch(index,{satelliteMatch:status},{offset:30}).items, all.items.slice(30,60));
    assert.equal(exportSearchSummary(all.items[0]).satellite_match, status);
    total += all.total;
  }
  assert.equal(total, 100000);
  const matched = querySearch(index,{satelliteMatch:'matched'},{all:true});
  assert.equal(matched.total, 100000 - manifest.counts.none);
  assert.ok(matched.items.every(p => p.satellite_match !== 'none'));
  assert.equal(querySearch(index,{satelliteMatch:'quality_screened',mapAvailability:'metadata'}).total,0);
  for (const p of native) assert.equal(index.byId.get(p.id).satellite_match === 'quality_screened', p.has_satellite);
  assert.equal(index.byId.get('ISS067-E-95960').satellite_match,'quality_screened');
  assert.equal(index.byId.get('ISS074-E-647672').satellite_match,'catalog_candidate');
  assert.equal(index.byId.get('ISS074-E-677798').satellite_match,'none');
  const contextBase = 'public/catalog/context-20261129';
  const contextManifest = json(`${contextBase}/manifest.json`);
  const context = read(contextBase, contextManifest.index);
  let candidates = 0;
  for (const group of context.groups) {
    const sequence = read(contextBase,group);
    for (const p of sequence.photos) {
      candidates += Boolean(p.satellite_candidate);
      if (index.byId.get(p.id).satellite_match !== 'quality_screened') assert.equal(index.byId.get(p.id).satellite_match, p.satellite_candidate ? 'catalog_candidate' : 'none');
    }
  }
  assert.equal(candidates, contextManifest.satellite_candidates);
  const restricted = ['ISS067-E-95960','ISS074-E-647672','ISS074-E-677798'];
  assert.deepEqual(querySearch(index,{satelliteMatch:'matched'},{ids:restricted}).items.map(p=>p.id),restricted.slice(0,2));
  const combined = {satelliteMatch:'matched',mission:'ISS074',start:'2025-01-01',end:'2026-12-31',mapAvailability:'maps',south:-80,north:80,west:-180,east:180};
  assert.deepEqual(querySearch(index,combined,{all:true}).items,querySearch(index,{...combined,satelliteMatch:''},{all:true}).items.filter(p=>p.satellite_match!=='none'));
  assert.throws(()=>createSearchIndex(packed,search,native,{manifest,data:{...release.data,search_index_sha256:'wrong'}}),/does not match/);
  assert.throws(()=>createSearchIndex(packed,search,native,{manifest,data:{...release.data,statuses:'9'.repeat(100000)}}),/does not match/);
  assert.throws(()=>querySearch(index,{satelliteMatch:'invalid'}),/Invalid/);
  console.log('PASS: satellite partitions, source agreement, precedence, combined filters, restricted IDs, pagination, exports and invalid releases.', manifest.counts);
} finally { await server.close(); }
