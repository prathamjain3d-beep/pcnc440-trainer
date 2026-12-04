// Lossless repacking of Radiance .hdr (RGBE) files for download. The scanned HDRIs barely shrink under gzip as
// stored (run-length scanlines of noisy bytes); split into R, G, B and E planes with each byte stored as the
// difference from its left neighbour, they deflate 30-45 % smaller. unpack() rebuilds a valid .hdr whose
// decoded pixels are identical to the original's, so RGBELoader produces exactly the same texture.
// Pure functions on Uint8Array: used by the build (node), the service worker (inlined) and the tests.

const MAGIC = [0x52, 0x47, 0x42, 0x5a];   // 'RGBZ'

/** Original .hdr bytes -> {header, W, H, px (W*H*4 interleaved RGBE)}, or null if not new-style RLE. */
export function readHdr(b) {
  let i = -1;
  for (let k = 0; k + 1 < b.length; k++) if (b[k] === 10 && b[k + 1] === 10) { i = k + 2; break; }
  if (i < 0) return null;
  let j = i; while (j < b.length && b[j] !== 10) j++;
  const res = String.fromCharCode(...b.subarray(i, j)).trim(), m = /^-Y (\d+) \+X (\d+)$/.exec(res);
  if (!m) return null;
  const H = +m[1], W = +m[2], px = new Uint8Array(W * H * 4);
  let p = j + 1;
  for (let y = 0; y < H; y++) {
    if (b[p] !== 2 || b[p + 1] !== 2 || ((b[p + 2] << 8) | b[p + 3]) !== W) return null;   // flat or old RLE: leave as is
    p += 4;
    for (let c = 0; c < 4; c++) {
      let x = 0;
      while (x < W) {
        let n = b[p++];
        if (n > 128) { n -= 128; const v = b[p++]; for (let e = x + n; x < e; x++) px[(y * W + x) * 4 + c] = v; }
        else { for (let e = x + n; x < e; x++) px[(y * W + x) * 4 + c] = b[p++]; }
      }
    }
  }
  return { header: b.subarray(0, j + 1), W, H, px };
}

/** Original .hdr bytes -> packed bytes (to be gzipped), or null when the file is not in the expected format. */
export function packHdr(b) {
  const r = readHdr(b); if (!r) return null;
  const { header, W, H, px } = r, n = W * H;
  const out = new Uint8Array(4 + 4 + header.length + 8 + n * 4), dv = new DataView(out.buffer);
  out.set(MAGIC, 0); dv.setUint32(4, header.length, true); out.set(header, 8);
  let o = 8 + header.length; dv.setUint32(o, W, true); dv.setUint32(o + 4, H, true); o += 8;
  for (let c = 0; c < 4; c++) for (let y = 0; y < H; y++) {
    let prev = 0;
    for (let x = 0; x < W; x++) { const v = px[(y * W + x) * 4 + c]; out[o++] = (v - prev) & 255; prev = v; }
  }
  return out;
}

export function isPackedHdr(u) { return u.length > 16 && MAGIC.every((v, i) => u[i] === v); }

/** Packed bytes -> a valid .hdr (new-style scanlines, literal runs) with the original pixels. */
export function unpackHdr(u) {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength), hl = dv.getUint32(4, true);
  const header = u.subarray(8, 8 + hl); let o = 8 + hl;
  const W = dv.getUint32(o, true), H = dv.getUint32(o + 4, true); o += 8;
  const chunk = Math.ceil(W / 128), line = 4 + 4 * (W + chunk);
  const out = new Uint8Array(hl + H * line); out.set(header, 0);
  const plane = W * H;
  for (let y = 0; y < H; y++) {
    let q = hl + y * line;
    out[q++] = 2; out[q++] = 2; out[q++] = W >> 8; out[q++] = W & 255;
    for (let c = 0; c < 4; c++) {
      let s = o + c * plane + y * W, prev = 0;
      for (let x = 0; x < W;) {
        const n = Math.min(128, W - x); out[q++] = n;
        for (let e = x + n; x < e; x++) { prev = (prev + u[s++]) & 255; out[q++] = prev; }
      }
    }
  }
  return out;
}
