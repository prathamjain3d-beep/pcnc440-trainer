// Collision model and whole-program verification. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, FIXTURE, Stock, stockBottom } from './cut.js';
import { toolParts, fixtureBoxes, checkPose } from './collision.js';
import { verifyProgram } from './verify.js';
import { circularPocket } from './gcode.js';

const PINE = [114.3, 88.9, 38.1];
const [VX, VY] = FIXTURE.viseCenter;

/** A job set up the way the trainer does it: G54 at the stock top centre, tools measured. */
function job(text, o = {}) {
  const size = o.size || PINE, fixture = o.fixture || 'vise';
  const top = stockBottom(size, fixture) + size[2];
  const tools = { ...TOOLS, ...(o.tools || {}) };
  const toolLen = {}; for (const n in tools) toolLen[n] = tools[n].len;
  return {
    text, units: 'in', offsets: { G54: [VX - 127, VY - 105.875, top - 305] }, g30: [-20, -5, 0],
    toolLen: { ...toolLen, ...(o.toolLen || {}) }, tools, tool: o.tool ?? 1, tlo: tools[o.tool ?? 1].len, tloOn: true,
    start: [VX - 127, VY - 105.875, 0], stock: { mat: 'pine', size, fixture }, target: o.target, tol: 0.05,
  };
}
const errors = r => r.issues.filter(i => i.sev === 'error');

test('a tool holder that reaches below the jaw top beside the jaw hits the fixed jaw', () => {
  const t = { dia: 6, flute: 8, stick: 10, holder: 40, len: 60, type: 'flat' };
  const yFace = VY + PINE[1] / 2;                              // inner face of the fixed (column-side) jaw
  const tip = [VX, yFace - 5, FIXTURE.jawTop - t.stick - 3];   // cutter clear of the jaw, holder 3 mm below its top
  assert.deepEqual(checkPose(toolParts(t), tip, fixtureBoxes(PINE, 'vise')), { part: 'tool holder', what: 'the fixed vise jaw' });
  // 4 mm higher the holder clears it
  assert.equal(checkPose(toolParts(t), [tip[0], tip[1], tip[2] + 4], fixtureBoxes(PINE, 'vise')), null);
});

test('the bare spindle nose hits a tall clamp stud', () => {
  const boxes = fixtureBoxes(PINE, 'clamps'), stud = boxes.find(b => b.name === 'a clamp stud');
  const c = [(stud.min[0] + stud.max[0]) / 2, (stud.min[1] + stud.max[1]) / 2];
  assert.deepEqual(checkPose(toolParts(null), [c[0] + 30, c[1], stud.max[2] - 5], boxes), { part: 'spindle nose', what: 'a clamp stud' });
  assert.equal(checkPose(toolParts(null), [c[0] + 30, c[1], stud.max[2] + 1], boxes), null);
});

test('a non-cutting part below the stock surface hits the workpiece', () => {
  const s = new Stock('pine', PINE);
  const hit = checkPose(toolParts(TOOLS[1]), [VX, VY, s.top - TOOLS[1].stick - 2], [], s);
  assert.deepEqual(hit, { part: 'tool holder', what: 'the workpiece' });
});

test('the built-in first-part pocket verifies clean', () => {
  const text = [...circularPocket({ title: 't', tool: 1, rpm: 5000, feed: 60, zfeed: 30, zclear: 0.1, dia: 3.25, toolDia: 0.375, stepover: 0.09, zdoc: 0.1, zstart: 0, zend: -0.1, cx: 0, cy: 0 }), 'M5', 'G53 G0 Z0', 'M30'].join('\n');
  const r = verifyProgram(job(text));
  assert.deepEqual(errors(r), []);
  assert.ok(r.stats.removed > 10000, `removed ${r.stats.removed}`);      // a 3.25" x 0.1" pocket is ~13,000 mm³
  assert.ok(r.stats.time > 60 && r.stats.time < 3600);
});

test('over-travel is caught on the line that asks for it', () => {
  const r = verifyProgram(job('G20 G90 G54\nT1 M6 G43 H1\nG0 X10 Y0\nM30'));
  const e = errors(r);
  assert.equal(e.length, 1); assert.equal(e[0].code, 'LIMIT'); assert.equal(e[0].line, 2);
  assert.match(e[0].text, /X over-travel/);
});

test('a rapid that ends inside the block is flagged as a rapid through material', () => {
  const r = verifyProgram(job('G20 G90 G54\nT1 M6 G43 H1\nS5000 M3\nG0 X0 Y0\nG0 Z0.1\nG0 Z-0.2\nG0 Z1\nM30'));
  const e = errors(r).find(i => i.code === 'RAPID');
  assert.ok(e); assert.equal(e.line, 5);
});

test('cutting before M3 is flagged', () => {
  const r = verifyProgram(job('G20 G90 G54\nT1 M6 G43 H1\nG0 X0 Y0 Z0.1\nG1 Z-0.05 F10\nG1 X1 F30\nM30'));
  assert.equal(errors(r)[0].code, 'NOSPIN'); assert.equal(errors(r)[0].line, 3);
});

test('a low rapid across toe clamps is a collision', () => {
  // the clamps sit at Y = +/- a quarter of the stock width (0.875 in); 0.5 in above the stock top clears the work, not a strap
  const r = verifyProgram(job('G20 G90 G54\nT1 M6 G43 H1\nS5000 M3\nG0 X0 Y0.875 Z0.5\nG0 X-3.2\nM30', { fixture: 'clamps' }));
  assert.equal(verifyProgram(job('G20 G90 G54\nT1 M6 G43 H1\nS5000 M3\nG0 X0 Y0 Z0.5\nG0 X-3.2\nM30', { fixture: 'clamps' })).issues.filter(i => i.code === 'CRASH').length, 0);
  const c = errors(r).find(i => i.code === 'CRASH');
  assert.ok(c, JSON.stringify(r.issues)); assert.equal(c.line, 4); assert.match(c.text, /clamp/);
});

test('a slot 1 mm below the part model is a gouge on that line; uncut part surface is stock left', () => {
  const s = new Stock('pine', PINE), n = s.h.length;
  const surf = s.top - 1;                     // part top is 1 mm below the stock top everywhere
  const target = { lo: new Float32Array(n).fill(surf), hi: new Float32Array(n).fill(surf), mask: new Uint8Array(n).fill(1) };
  const r = verifyProgram(job('G21 G90 G54\nT1 M6 G43 H1\nS5000 M3\nG0 X-20 Y0 Z2\nG1 Z-2 F200\nG1 X20 F600\nG0 Z10\nM30', { target }));
  const g = r.issues.find(i => i.code === 'GOUGE');
  assert.ok(g); assert.equal(g.line, 4);                                  // the plunge line already digs in
  assert.ok(Math.abs(r.cmp.gougeMax - 1) < 0.01, `gouge ${r.cmp.gougeMax}`);
  assert.ok(r.issues.find(i => i.code === 'EXCESS'));
  assert.ok(Math.abs(r.cmp.excessMax - 1) < 0.01);
});

test('cycle time: 100 mm at 100 mm/min is a minute of cutting', () => {
  const r = verifyProgram(job('G21 G90 G54\nT1 M6 G43 H1\nS5000 M3\nG0 X-50 Y0 Z5\nG1 X50 F100\nM30'));
  assert.ok(Math.abs(r.stats.cutTime - 60) < 0.01, `cut ${r.stats.cutTime}`);
});
