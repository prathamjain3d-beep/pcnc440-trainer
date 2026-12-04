// The HDR repack must be lossless: three's own RGBELoader decodes the rebuilt file to the same texels. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { packHdr, unpackHdr, isPackedHdr } from './rgbez.js';

const A = f => new URL(`../../public/${f}`, import.meta.url);
const decode = u8 => new RGBELoader().parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));

for (const f of ['models/factory_env_1k.hdr', 'assets/hdri/university_workshop_1k.hdr', 'models/factory_env.hdr']) {
  test(`${f}: repacked file decodes to identical texels and downloads smaller`, () => {
    const orig = new Uint8Array(readFileSync(A(f)));
    const packed = packHdr(orig);
    assert.ok(packed && isPackedHdr(packed));
    const a = decode(orig), b = decode(unpackHdr(packed));
    assert.equal(b.width, a.width); assert.equal(b.height, a.height);
    assert.ok(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer)), 'texels differ');
    assert.ok(gzipSync(packed, { level: 9 }).length < 0.9 * orig.length);
  });
}

test('widths that are not a multiple of 128 and runs of equal bytes survive the round trip', () => {
  const W = 300, H = 3, head = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`);
  const lines = [];
  for (let y = 0; y < H; y++) {
    lines.push(2, 2, W >> 8, W & 255);
    for (let c = 0; c < 4; c++) { lines.push(128 + 100, 7 * c + y); for (let x = 100; x < W; x += 100) { lines.push(100); for (let k = 0; k < 100; k++) lines.push((x + k * c + y) & 255); } }
  }
  const orig = new Uint8Array([...head, ...lines]);
  const a = decode(orig), b = decode(unpackHdr(packHdr(orig)));
  assert.ok(Buffer.from(a.data.buffer).equals(Buffer.from(b.data.buffer)));
  assert.equal(packHdr(new TextEncoder().encode('not an hdr')), null);
});
