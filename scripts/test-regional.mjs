import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {displayPlan,interpolationAt,interpolated,regionalReadout,tintPixel} from '../src/regionalDisplay.js';
import {querySearch} from '../src/searchIndex.js';
const index=JSON.parse(fs.readFileSync('src/regional-index.json'));
assert.equal(Object.keys(index).length,863);
for(const [id,entry] of Object.entries(index)){
  const bytes=fs.readFileSync(`public${entry.url}`);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),entry.sha256);
  const data=JSON.parse(bytes);assert.equal(data.photo_id,id);
  for(const target of ['chlor_a','kd_490']){
    const layer=data.layers[target];
    for (const field of ['prediction','reference']) {
      const readings = layer[field].map(x => 10 ** x);
      assert.deepEqual(regionalReadout(layer[field]), [Math.min(...readings), Math.max(...readings)]);
      readings.forEach((value,i) => assert.equal(regionalReadout(layer[field],i),value));
    }
    // Every original center must preserve its original prediction and reference.
    for(let i=0;i<data.points.length;i++)for(const field of ['prediction','reference'])assert.ok(Math.abs(interpolated(layer[field],interpolationAt(data,...data.points[i]))-layer[field][i])<1e-9);
    const mape=layer.prediction.reduce((s,v,i)=>s+Math.abs(10**(v-layer.reference[i])-1),0)/layer.prediction.length*100;
    assert.ok(Math.abs(mape-entry.agreement.targets[target].mean_absolute_percentage_error)<1e-9);
  }
}
const plane={points:[[0,0],[1,0],[0,1]],triangles:[[0,1,2]],bounds:[[0,0,1,1]],width:2,height:2,support_spans:[0,1,3,4]};
assert.ok(Math.abs(interpolated([0,1,2],interpolationAt(plane,.25,.25))-.75)<1e-10);
assert.deepEqual(displayPlan(plane,2,2).map(s=>s.pixel),[0,3]);
for(const rgb of [[0,0,0],[1,1,1],[.12,.3,.45],[.95,.7,.2]])for(const c of [[1,0,0],[0,1,0],[0,0,1]]){
 const out=tintPixel(rgb,c),l=x=>x[0]*.2126+x[1]*.7152+x[2]*.0722;
 assert.ok(Math.abs(l(rgb)-l(out))<1e-12);assert.ok(out.every(x=>x>=0&&x<=1));
 assert.ok(tintPixel(rgb,c,0).every((x,i)=>Math.abs(x-rgb[i])<1e-12));
}
// A low pixel error must never pass a regional-model error filter (or vice versa).
const agreement=n=>({targets:{chlor_a:{mean_absolute_percentage_error:n},kd_490:{mean_absolute_percentage_error:n}}});
const photos=[{id:'A',captured_at:'2020-01-01',map_available:true,split:'train',regional:{split:'test',agreement:agreement(40)},satellite_agreement:agreement(2)},{id:'B',captured_at:'2020-01-01',map_available:true,split:'test',regional:{split:'train',agreement:agreement(2)},satellite_agreement:agreement(40)}];
const search={photos,facets:{}};
assert.deepEqual(querySearch(search,{mapAvailability:'regional',maxError:5}).items.map(p=>p.id),['B']);
assert.deepEqual(querySearch(search,{mapAvailability:'maps',maxError:5}).items.map(p=>p.id),['A']);
assert.deepEqual(querySearch(search,{mapAvailability:'regional',split:'test'}).items.map(p=>p.id),['A']);
console.log('Regional archive: 863 verified photos; original centers, metrics, luminance, masking and model-specific filters passed.');
