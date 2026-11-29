import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {createServer} from 'vite';
const root='public/catalog/context-20261129/';
const manifest=JSON.parse(readFileSync(root+'manifest.json'));
const decode=d=>{
  const b=readFileSync(root+d.file);assert.equal(b.length,d.bytes);
  assert.equal(createHash('sha256').update(b).digest('hex'),d.sha256);
  return JSON.parse(gunzipSync(b));
};
const index=decode(manifest.index), seen=new Set();
let candidates=0;
for(const [i,descriptor] of index.groups.entries()) {
  const group=decode(descriptor); assert.equal(group.timelapse_id,descriptor.id);assert.equal(group.photos.length,descriptor.count);
  for(const [j,p] of group.photos.entries()) {
    assert.ok(!seen.has(p.id));seen.add(p.id);assert.equal(index.by_photo[p.id],i);
    if(j) assert.ok(group.photos[j-1].frame_index<=p.frame_index);
    if(p.satellite_candidate) {
      candidates++;const m=p.satellite_candidate;
      assert.equal(m.status,'catalog_candidate');assert.ok(m.delta_minutes>=0&&m.delta_minutes<=180);
      assert.ok(m.catalog_overlap_fraction>=.9&&m.catalog_overlap_fraction<=1);
      assert.match(m.granule_id,/^AQUA_MODIS\./);
    }
  }
}
const searchRoot='public/catalog/search-20261129/';
const searchManifest=JSON.parse(readFileSync(searchRoot+'manifest.json'));
const search=JSON.parse(gunzipSync(readFileSync(searchRoot+searchManifest.index.file)));
assert.deepEqual(seen,new Set(search.photos.map(p=>p[0])),'Context must cover exactly the approved catalog, with no added IDs');
assert.equal(seen.size,100000);assert.equal(candidates,manifest.satellite_candidates);
assert.ok(manifest.index.bytes<400000);
const server=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
try {
  const {nearbyFrames,satelliteContext,granuleStart,timeSeparation,loadSequence,timelapsePhotoIds}=await server.ssrLoadModule('/src/photoContext.js');
  const id='ISS074-E-121369',sequence=decode(index.groups[index.by_photo[id]]);
  assert.equal(sequence.timelapse_id,'ISS074-E-121169-121437-20251227-Day');
  assert.equal(sequence.photos.find(p=>p.id===id).frame_index,200);
  const near=nearbyFrames(sequence,id);assert.ok(near.some(p=>p.id===id));assert.equal(near.length,7);
  assert.equal(nearbyFrames(sequence,sequence.photos[0].id)[0].id,sequence.photos[0].id);
  assert.equal(nearbyFrames(sequence,sequence.photos.at(-1).id).at(-1).id,sequence.photos.at(-1).id);
  assert.deepEqual(nearbyFrames(sequence,'missing'),[]);
  const candidate=satelliteContext({id,predictions:{}},sequence);
  assert.equal(candidate.status,'catalog_candidate');
  assert.equal(candidate.granule_id,'AQUA_MODIS.20251227T055500.L2.OC.nc');
  const ref={granule_id:candidate.granule_id,delta_minutes:130.198575,product:'MODIS Aqua',selection_rule:'Quality masked'};
  assert.equal(satelliteContext({id,predictions:{chlor_a:{satellite:ref}}},sequence).status,'quality_screened');
  assert.equal(satelliteContext({id:'none',predictions:{}},sequence),null);
  assert.equal(granuleStart(candidate.granule_id),'2025-12-27T05:55:00Z');
  assert.equal(granuleStart('unknown'),null);
  assert.equal(timeSeparation(130.2),'2 h 10 min apart');assert.equal(timeSeparation(NaN),'Not recorded');
  const originalFetch=globalThis.fetch;let calls=0;
  globalThis.fetch=async url=>{
    calls++;assert.ok(url.startsWith('/catalog/context-20261129/'),'No database or map requests');
    const b=readFileSync('public'+url);return new Response(b);
  };
  try {
    const loaded=await loadSequence(id);assert.equal(loaded.timelapse_id,sequence.timelapse_id);
    const before=calls;await loadSequence(near[0].id);assert.equal(calls,before,'Adjacent frames reuse the cached sequence');
    assert.deepEqual(new Set(await timelapsePhotoIds(sequence.timelapse_id)),new Set(sequence.photos.map(p=>p.id)));
    assert.equal(await loadSequence('unknown'),null);
    await assert.rejects(()=>timelapsePhotoIds('unknown'),/not in this catalog/);
  } finally {globalThis.fetch=originalFetch;}
  const {createSearchIndex,querySearch}=await server.ssrLoadModule('/src/searchIndex.js');
  const dataset=createSearchIndex(search,searchManifest,[]);
  const result=querySearch(dataset,{}, {ids:sequence.photos.map(p=>p.id),all:true});
  assert.equal(result.total,sequence.photos.length);
  assert.ok(result.items.every(p=>index.by_photo[p.id]===index.by_photo[id]));
  console.log(`PASS: ${seen.size} IDs across ${index.groups.length} sequences; ${candidates} candidates kept separate from screened references; checksums, frame order, navigation, time labels, cache and sequence filtering.`);
} finally {await server.close();}
