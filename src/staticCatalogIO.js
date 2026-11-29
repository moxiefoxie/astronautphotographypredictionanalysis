export async function readCompressedJSON(base, descriptor, signal) {
  if (!/^[a-z0-9-]+\.bin$/.test(descriptor.file) || !/^[a-f0-9]{64}$/.test(descriptor.sha256)) throw new Error('Invalid catalog asset');
  const response = await fetch(`${base}/${descriptor.file}`, {signal});
  if (!response.ok) throw new Error('Catalog file unavailable. Please retry.');
  const bytes = await response.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2,'0')).join('');
  if (hash !== descriptor.sha256) throw new Error('Catalog checksum mismatch. Please reload.');
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
