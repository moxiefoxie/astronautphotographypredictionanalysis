import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {createServer} from 'vite';
const root = 'public/catalog/search-20261129/';
const manifest = JSON.parse(readFileSync(root+'manifest.json'));
const sha = b => createHash('sha256').update(b).digest('hex');
function read(descriptor) {
  const bytes = readFileSync(root+descriptor.file);
  assert.equal(bytes.length, descriptor.bytes);
  assert.equal(sha(bytes), descriptor.sha256);
  return JSON.parse(gunzipSync(bytes));
}
const packed = read(manifest.index);
const native = JSON.parse(readFileSync('public/native-scaleup/native-20261129/index.json')).photos;
const refreshed = JSON.parse(readFileSync('public/catalog/johann-5000.json'));
const nativeSummaries = native.map(p => ({id:p.id,captured_at:p.captured_at,latitude:p.latitude,longitude:p.longitude,
  split:p.split,location_source:refreshed.photos[p.id].location_source,
  water_names:refreshed.photos[p.id].named_water_features.map(f=>f.name),satellite_agreement:p.entry.satellite_agreement}));
const server = await createServer({configFile:false, server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
try {
  const {createSearchIndex,querySearch} = await server.ssrLoadModule('/src/searchIndex.js');
  const index = createSearchIndex(packed,manifest,nativeSummaries);
  assert.equal(index.facets.count,100000);
  const maps = querySearch(index,{mapAvailability:'maps'},{all:true});
  assert.equal(maps.total,5000);
  assert.deepEqual(new Set(maps.items.map(p=>p.id)),new Set(native.map(p=>p.id)));
  const metadata = querySearch(index,{mapAvailability:'metadata'},{all:true});
  assert.equal(metadata.total,95000);
  assert.ok(metadata.items.every(p=>!p.map_available && !p.split && !p.satellite_agreement));
  assert.equal(querySearch(index,{locationSource:'orbital_estimate'}).total,89775);
  assert.equal(querySearch(index,{locationSource:'earthmatch_verified'}).total,10225);
  assert.equal(querySearch(index,{mapAvailability:'maps',waterName:'Bay of Biscay'}).total,64);
  assert.equal(querySearch(index,{mapAvailability:'metadata',maxError:'1000000'}).total,0);
  assert.equal(querySearch(index,{mapAvailability:'metadata',split:'test'}).total,0,'Source train/test is not a model evaluation label');
  for (const filters of [
    {south:-10,north:40,west:170,east:-140},
    {latitude:47.8203,longitude:-4.3509,radius_km:200},
    {start:'2020-01-01',end:'2020-12-31',locationSource:'orbital_estimate'},
    {mission:'ISS065',waterName:'Mediterranean Sea'},
  ]) {
    const begin = performance.now();
    const all=querySearch(index,filters,{all:true});
    const pages=[];
    for(let offset=0;offset<Math.min(120,all.total);offset+=30) pages.push(...querySearch(index,filters,{offset}).items);
    assert.deepEqual(pages.map(p=>p.id),all.items.slice(0,120).map(p=>p.id));
    assert.equal(new Set(all.items.map(p=>p.id)).size,all.total);
    console.log(JSON.stringify({filters,total:all.total,query_and_paging_ms:Math.round(performance.now()-begin)}));
  }
  const id=metadata.items[0].id;
  assert.equal(querySearch(index,{q:id}).items[0].id,id);
  const oldest=querySearch(index,{sort:'oldest'}).items;
  assert.ok(oldest.every((p,i)=>!i||p.captured_at>=oldest[i-1].captured_at));
  assert.throws(()=>querySearch(index,{south:60,north:30,west:0,east:1}),/South/);
  const fixture={photos:[['ISS001-E-1',0,0,-179,0,[],0,null,null,null],['ISS001-E-2',0,0,170,0,[],0,null,null,null]],schema:'appa-search-index-v1'};
  const geo=createSearchIndex(fixture,{count:2,locations:['orbital_estimate'],waters:[],source:{snapshot_date:'2026-11-09'}},[]);
  assert.equal(querySearch(geo,{south:-1,north:1,west:178,east:-178}).total,1);
  assert.equal(querySearch(geo,{latitude:0,longitude:180,radius_km:150}).total,1);
  const seen=new Set();
  for(let i=0;i<manifest.details.length;i++) {
    const shard=read(manifest.details[i]);
    for(const [id,p] of Object.entries(shard.photos)) {
      assert.ok(!seen.has(id)); seen.add(id);
      const indexed=index.byId.get(id); assert.ok(indexed); assert.equal(indexed.shard,i);
      assert.equal(p.photo_id,id); assert.match(p.nasa_download_url,/^https:\/\/eol\.jsc\.nasa\.gov\//);
      if(!indexed.map_available) {assert.equal(p.center_lat,indexed.latitude);assert.equal(p.center_lon,indexed.longitude);}
      assert.ok(!('predictions' in p));
    }
  }
  assert.equal(seen.size,100000);
  const files=readdirSync(root); assert.equal(files.length,manifest.details.length+2);
  assert.ok(manifest.index.bytes<4_000_000);
  console.log('PASS: 100,000 unique records, exactly 5,000 original map IDs, 95,000 metadata-only, checksums for every shard, geographic/date/source/water filters, pagination and model provenance separation.');
} finally { await server.close(); }
