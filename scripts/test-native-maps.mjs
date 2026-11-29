import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createServer } from 'vite';
const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
const originalFetch = globalThis.fetch;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  const { loadNativeMap, decodeNativeMap } = await server.ssrLoadModule('/src/nativeMapClient.js');
  const raw = Buffer.alloc(16);
  [1, NaN, 2, NaN].forEach((x, i) => raw.writeFloatLE(x, i*4));
  const compressed = gzipSync(raw);
  const entry = { width: 2, height: 1, valid_pixels: 1, checkpoint_sha256: 'model', assets: {} };
  const manifest = { ...entry, photo_id: 'photo', inference_version: 'fullframe-v2', encoding: 'gzip-float32-le',
    channels: ['chlor_a', 'kd_490'], uncompressed_bytes: 16, compressed_sha256: hash(compressed), values_sha256: hash(raw) };
  const ready = { state: 'ready', manifest };
  const calls = [], statuses = [];
  let responses = [{state:'missing',worker_available:true}, {state:'queued',worker_available:true},
    {state:'running',worker_available:true}, ready];
  globalThis.fetch = async (url, options) => {
    calls.push({url, method: options?.method || 'GET'});
    return url.endsWith('.gz') ? new Response(compressed) : Response.json(responses.shift());
  };
  const result = await loadNativeMap('photo', entry, { service:'/map-api', pollMs:0, onStatus:s=>statuses.push(s) });
  assert.equal(result.layers.chlor_a.values[0], 1);
  assert.ok(Number.isNaN(result.layers.kd_490.values[1]));
  assert.equal(calls.filter(c=>c.method==='POST').length, 1);
  assert.ok(statuses.includes('Generating prediction map…'));
  // Cached map is served even with an offline worker.
  globalThis.fetch = async url => url.endsWith('.gz') ? new Response(compressed) : Response.json({...ready,worker_available:false});
  assert.equal((await loadNativeMap('photo',entry,{service:'/map-api'})).layers.kd_490.values[0], 2);
  // Eviction between manifest and bytes triggers one automatic regeneration.
  let evicted = false;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('.gz')) { if (!evicted) { evicted=true; return new Response('',{status:410}); } return new Response(compressed); }
    return Response.json(ready);
  };
  await loadNativeMap('photo',entry,{service:'/map-api'});
  globalThis.fetch = async()=>Response.json({state:'missing',worker_available:false});
  await assert.rejects(()=>loadNativeMap('photo',entry,{service:'/map-api'}), /offline/);
  globalThis.fetch = async()=>Response.json({...ready,manifest:{...manifest,checkpoint_sha256:'different'}});
  await assert.rejects(()=>loadNativeMap('photo',entry,{service:'/map-api'}), /does not match/);
  await assert.rejects(()=>decodeNativeMap(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),entry,'wrong'), /checksum/);
  globalThis.fetch = async()=>Response.json({state:'queued',worker_available:true});
  const ctrl = new AbortController();
  setTimeout(()=>ctrl.abort(),10);
  await assert.rejects(()=>loadNativeMap('photo',entry,{service:'/map-api',signal:ctrl.signal,pollMs:1000}), e=>e.name==='AbortError');
  console.log('Native map checks passed: generation, cache, eviction, offline, version checks, checksums, cancellation.');
} finally {
  globalThis.fetch = originalFetch;
  await server.close();
}
