// Loading a student's own job, end to end on the sample in web-pro/samples. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSTL, parseTools, programUnits, toolDefaults, placePart, rasterTop, buildTarget } from './jobfile.js';
import { Stock, FIXTURE, TOOLS } from './cut.js';
import { verifyProgram } from './verify.js';

const S = f => new URL(`../../samples/${f}`, import.meta.url);
const [VX, VY] = FIXTURE.viseCenter;

test('tool list and units come from the CAM header comments', () => {
  const t = parseTools('%\n(T1  D=0.375 CR=0. - ZMIN=-0.25 - flat end mill)\n(T7 D=0.25 CR=0.125 - ball end mill)\n(T9 D=0.201 CR=0. TAPER=118deg - drill)\nG20\nT1 M6\nT7 M6');
  assert.equal(t.units, 'in');
  assert.deepEqual(Object.keys(t.tools).map(Number), [1, 7, 9]);
  assert.equal(t.tools[1].dia, 9.525); assert.equal(t.tools[7].type, 'ball'); assert.equal(t.tools[9].type, 'drill');
  assert.deepEqual(t.used, [1, 7]);
  assert.equal(programUnits('(G20 in a comment)\nG21 G90'), 'mm');
  assert.deepEqual(toolDefaults(1, t.tools[1]), { ...TOOLS[1] });            // matches the library
  assert.equal(toolDefaults(7, t.tools[7]).assumed, true);                   // unknown: estimated, flagged
});

test('ASCII and binary STL read the same triangle', () => {
  const ascii = new TextEncoder().encode('solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 1\nvertex 2 0 1\nvertex 0 3 1\nendloop\nendfacet\nendsolid t\n');
  const bin = new ArrayBuffer(84 + 50), dv = new DataView(bin); dv.setUint32(80, 1, true);
  [0, 0, 1, 0, 0, 1, 2, 0, 1, 0, 3, 1].forEach((v, i) => dv.setFloat32(84 + i * 4, v, true));
  assert.deepEqual([...parseSTL(ascii.buffer)], [0, 0, 1, 2, 0, 1, 0, 3, 1]);
  assert.deepEqual([...parseSTL(bin)], [0, 0, 1, 2, 0, 1, 0, 3, 1]);
  assert.throws(() => parseSTL(new TextEncoder().encode('not a mesh').buffer));
});

test('the raster takes the highest surface over each point', () => {
  const tri = new Float32Array([0, 0, 1, 4, 0, 1, 0, 4, 1, 0, 0, 3, 1, 0, 3, 0, 1, 3]);   // a big low triangle under a small high one
  const H = rasterTop(tri, { nx: 9, ny: 9, x0: 0, y0: 0, cell: 0.5 });
  assert.equal(H[0], 3); assert.equal(H[2 * 9 + 2], 1); assert.equal(H[8 * 9 + 8], -Infinity);
});

function sampleJob(name) {
  const stock = new Stock('pine', [114.3, 88.9, 38.1]);
  const g54 = [VX - 127, VY - 105.875, stock.top - 305];
  const placed = placePart(parseSTL(readFileSync(S('bracket.stl')).buffer), { units: 'mm', mode: 'origin' }, stock, g54);
  const target = buildTarget(placed.tri, { nx: stock.nx, ny: stock.ny, x0: stock.x0, y0: stock.y0, cell: stock.cell, bottom: stock.bottom }, 0.05);
  const text = readFileSync(S(name), 'utf8'), info = parseTools(text);
  const tools = {}, toolLen = {};
  for (const n of info.used) { tools[n] = toolDefaults(n, info.tools[n]); toolLen[n] = tools[n].len; }
  return verifyProgram({ text, units: info.units, offsets: { G54: g54 }, g30: [-20, -5, 0], toolLen, tools, tool: 1, tlo: tools[1].len, tloOn: true,
    start: [VX - 127, VY - 105.875, 0], stock: { mat: 'pine', size: stock.size, fixture: 'vise' }, target, tol: 0.05 });
}

test('the sample bracket program makes the part: no errors, no gouge, nothing left on', () => {
  const r = sampleJob('bracket.ngc');
  assert.deepEqual(r.issues.filter(i => i.sev === 'error'), []);
  assert.equal(r.cmp.gougeArea, 0);
  assert.ok(r.cmp.excessArea < 1, `excess ${r.cmp.excessArea} mm²`);
  assert.ok(r.cmp.okArea > 0.99 * 114.3 * 88.9, `in tolerance ${r.cmp.okArea}`);
});

test('the mistakes version is caught: wall gouge, rapid through the wall, Y over-travel', () => {
  const r = sampleJob('bracket_mistakes.ngc');
  const at = c => r.issues.find(i => i.code === c);
  const g = r.issues.filter(i => i.code === 'GOUGE');
  assert.equal(g[0].line, 66); assert.match(g[0].text, /up to 3\.0\d mm/);   // finishing pass 0.6 mm into the wall, the full 3 mm wall
  assert.ok(g.some(i => i.line === 78 && /up to 5\.0\d mm/.test(i.text)));    // the rapid at counterbore depth cuts the wall 5 mm deep
  assert.equal(at('RAPID')?.line, 78);
  assert.equal(at('LIMIT')?.line, 82);
});
