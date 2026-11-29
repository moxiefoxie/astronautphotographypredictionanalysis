// Map generation and waiting happen outside the ordinary catalog/database API.
const sha256 = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), v => v.toString(16).padStart(2, '0')).join('');

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

async function jsonRequest(url, signal, method = 'GET') {
  let response;
  try { response = await fetch(url, { method, signal, cache: 'no-store' }); }
  catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('The research computer is offline or unreachable. Photographs and saved results remain available; retry maps when the host is online.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || 'Map service is unavailable. Your photo and saved results remain available.');
  return body;
}

export async function decodeNativeMap(bytes, entry, expectedSha) {
  if (bytes.byteLength !== entry.width * entry.height * 8) throw new Error('Overlay dimensions do not match this photo.');
  if (await sha256(bytes) !== expectedSha) throw new Error('Overlay checksum mismatch.');
  const view = new DataView(bytes), layers = {};
  ['chlor_a', 'kd_490'].forEach((target, j) => {
    const values = new Float32Array(entry.width * entry.height);
    let low = Infinity, high = -Infinity, maxIndex = null;
    for (let i = 0; i < values.length; i++) {
      const value = view.getFloat32((j * values.length + i) * 4, true);
      values[i] = value;
      if (Number.isFinite(value)) {
        low = Math.min(low, value);
        if (value > high) { high = value; maxIndex = i; }
      }
    }
    if (maxIndex == null) throw new Error('Overlay has no valid water pixels.');
    layers[target] = { values, low, high, maxIndex };
  });
  return layers;
}

export async function loadNativeMap(photoId, entry, {
  signal, onStatus = () => {}, retry = false,
  service = entry.map_service || import.meta.env.VITE_NATIVE_MAP_API || (import.meta.env.DEV ? '/map-api' : ''),
  pollMs = 1500, timeoutMs = 180000,
} = {}) {
  if (!service) {
    onStatus('Loading saved map…');
    const response = await fetch(entry.assets.values, { signal });
    if (!response.ok) throw new Error('Pixel overlay could not be loaded.');
    return { layers: await decodeNativeMap(await response.arrayBuffer(), entry, entry.assets.values_sha256),
      download: entry.assets.download, generated: false };
  }
  const base = `${service.replace(/\/$/, '')}/maps/${encodeURIComponent(photoId)}`;
  const started = Date.now();
  let state = await jsonRequest(base, signal), regenerations = 0;
  while (Date.now() - started < timeoutMs) {
    if (state.state === 'ready') {
      const m = state.manifest;
      if (m?.photo_id !== photoId || m.width !== entry.width || m.height !== entry.height ||
          m.checkpoint_sha256 !== entry.checkpoint_sha256 || m.inference_version !== 'fullframe-v2' ||
          m.encoding !== 'gzip-float32-le' || m.channels?.join(',') !== 'chlor_a,kd_490' ||
          m.uncompressed_bytes !== entry.width * entry.height * 8 || m.uncompressed_bytes > 32_000_000 ||
          (entry.prediction_values_sha256 && m.values_sha256 !== entry.prediction_values_sha256) ||
          m.valid_pixels !== entry.valid_pixels) throw new Error('Generated map does not match this photo or model.');
      onStatus('Loading map…');
      const url = `${base}/values/${m.compressed_sha256}.f32.gz`;
      const response = await fetch(url, { signal });
      if (response.status === 410 && regenerations++ < 1) { state = { state: 'missing', worker_available: true }; continue; }
      if (!response.ok) throw new Error('Map expired or could not be loaded. Please retry.');
      const compressed = await response.arrayBuffer();
      if (await sha256(compressed) !== m.compressed_sha256) throw new Error('Compressed map checksum mismatch.');
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decode compressed maps. Please use an updated browser.');
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
      const bytes = await new Response(stream).arrayBuffer();
      return { layers: await decodeNativeMap(bytes, entry, m.values_sha256), download: url, manifest: m, generated: true };
    }
    if (state.state === 'failed' && !retry) throw new Error(state.error || 'Map generation failed. Please retry.');
    if (!state.worker_available) throw new Error('Map worker is offline. The photograph and saved results are still available.');
    if (state.state === 'missing' || (state.state === 'failed' && retry)) {
      retry = false;
      onStatus('Requesting map…');
      state = await jsonRequest(base, signal, 'POST');
      continue;
    }
    if (!['queued', 'running'].includes(state.state)) throw new Error('Unexpected map service response.');
    onStatus(state.state === 'queued' ? 'Waiting for map generation…' : 'Generating prediction map…');
    await pause(pollMs, signal);
    state = await jsonRequest(base, signal);
  }
  throw new Error('Map is taking longer than expected. Please retry shortly.');
}
