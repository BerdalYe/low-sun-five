// Low Sun: reading the packed models (tools/pack_models.py). The browser unpacks gzip itself (DecompressionStream);
// a browser without it, or a missing packed file, gets the original file instead.

const gunzip = async (bytes) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

// packed: URL of the gzip file; original: URL of the plain file. Returns the original bytes either way.
export async function fetchPacked(packed, original) {
  if (typeof DecompressionStream === 'function') {
    try {
      const r = await fetch(packed);
      if (r.ok) {
        const b = new Uint8Array(await r.arrayBuffer());
        // (a server may already have unpacked it on the way, with Content-Encoding: gzip; then it is used as it is)
        return b[0] === 0x1f && b[1] === 0x8b ? await gunzip(b) : b.buffer;
      }
    } catch (e) { /* the original below */ }
  }
  const r = await fetch(original);
  if (!r.ok) throw new Error('not found: ' + original + ' (' + r.status + ')');
  return r.arrayBuffer();
}

// A pedestrian file packed as "PSO2" (pose positions as differences, low and high bytes apart) back to the original "PSO1".
export function unpackPedestrian(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x324f5350) return buf;
  const nV = dv.getUint32(4, true), nP = dv.getUint32(12, true), n = nV * 3, count = (nP + 1) * n, o = 44;
  const src = new Uint8Array(buf, o, count * 2), pos = new Uint16Array(count);
  for (let k = 0; k < count; k++) pos[k] = src[k] | (src[count + k] << 8);
  for (let p = 1; p <= nP; p++) for (let k = p * n, e = k + n; k < e; k++) pos[k] = (pos[k] + pos[k - n]) & 0xffff;
  const out = new Uint8Array(buf.byteLength);
  out.set(new Uint8Array(buf));
  out.set(new Uint8Array(pos.buffer), o);
  new DataView(out.buffer).setUint32(0, 0x314f5350, true);
  return out.buffer;
}
