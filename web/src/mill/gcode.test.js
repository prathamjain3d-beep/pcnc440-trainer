// Interpreter behaviour against the LinuxCNC (PathPilot) G-code reference. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interp, parseLine } from './gcode.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
// the interpreter throws {msg} objects (the machine shows e.msg as the alarm text)
const throwsMsg = (fn, re) => assert.throws(fn, e => re.test(e.msg));
function mk(lens = { 1: 80, 2: 100 }) {
  const ctx = { offsets: { G54: [0, 0, 0] }, g30: [-20, -5, 0], toolLen: h => lens[h] ?? 0, toolInSpindle: () => 0 };
  const ip = new Interp(ctx); ip.units = 'mm';
  // run lines from a start point; returns the move actions and the final position
  const run = (text, cur = [0, 0, 0]) => {
    const all = [];
    text.split('\n').forEach((l, i) => { const a = ip.exec(l, i, cur); for (const x of a) { all.push(x); if (x.k === 'move') cur = x.to; } });
    return { acts: all, moves: all.filter(a => a.k === 'move'), cur };
  };
  return { ip, ctx, run };
}

test('numbers with a trailing point parse (X1. = 1)', () => {
  assert.deepEqual(parseLine('G0X1.Y-2.Z.5'), [['G', 0], ['X', 1], ['Y', -2], ['Z', 0.5]]);
  assert.deepEqual(parseLine('N10 G1 X1 (comment X9) ; tail Y9'), [['N', 10], ['G', 1], ['X', 1]]);
  throwsMsg(() => parseLine('G1 X1 $'), /Cannot read/);
});

test('parameters and expressions evaluate as in LinuxCNC', () => {
  const { run, ip, ctx } = mk();
  // settings on a line take effect after the line is read: X uses the old #1
  const a = run('#1 = 2\n#<depth> = [#1 * 3]\n#1=5 G1 X#1 Y-#<depth> Z[1 + 2 * 3 ** 2] F100');
  assert.deepEqual(a.cur, [2, -6, 19]);
  assert.equal(ip.vars.get(1), 5);
  // functions, ATAN[y]/[x], MOD, comparisons, nested ## and #[ ]
  const f = run('#2 = 3\n#3 = 7\nG1 X[SQRT[16] + ABS[-1]] Y[ATAN[1]/[1]] Z[7 MOD 3]\n#4 = ##2\n#5 = #[1 + 1]\n#6 = [2 GT 1 AND 0 EQ 0]\n#7 = [ROUND[-2.5] + FIX[-1.5] + FUP[1.2]]');
  assert.ok(near(f.cur[0], 5) && near(f.cur[1], 45) && near(f.cur[2], 1));
  assert.deepEqual([ip.vars.get(4), ip.vars.get(5), ip.vars.get(6), ip.vars.get(7)], [7, 3, 1, -3]);
  assert.equal(parseLine('G0 X[COS[60]]')[1][1].toFixed(6), '0.500000');
  // machine parameters: G54 X offset (#5221, program units), active WCS (#5220), position (#5420)
  ctx.offsets.G54 = [12, 0, 0];
  const b = run('G0 X1 Y2 Z3\n#10 = #5221\n#11 = #5220\n#12 = #5420');
  assert.deepEqual([ip.vars.get(10), ip.vars.get(11), ip.vars.get(12)], [12, 1, 1]);
  assert.deepEqual(b.cur, [13, 2, 3]);
  // mistakes give a readable alarm
  throwsMsg(() => run('G1 X#<nope>'), /used before it is set/);
  throwsMsg(() => run('G1 X[1 + 2'), /Missing \]/);
  throwsMsg(() => run('G1 X[1/0]'), /Division by zero/);
  throwsMsg(() => run('O100 SUB'), /O-word/);
});

test('a full-circle G2 with I/J stays on its radius and returns to the start', () => {
  const { run } = mk();
  const { moves, cur } = run('G1 X10 Y0 F100\nG2 X10 Y0 I-10 J0');
  for (const m of moves.slice(1)) assert.ok(near(Math.hypot(...m.to.slice(0, 2)), 10, 1e-6));
  assert.ok(near(cur[0], 10) && near(cur[1], 0));
  // clockwise: the first arc point after (10,0) goes to negative Y
  assert.ok(moves[1].to[1] < 0);
});

test('R-format arcs: R>0 takes the short way, R<0 the long way', () => {
  const short = mk().run('G1 X10 Y0 F100\nG3 X0 Y10 R10').moves.slice(1);
  for (const m of short) assert.ok(near(Math.hypot(m.to[0], m.to[1]), 10, 1e-6));        // centre at origin, 90 deg
  const long = mk().run('G1 X10 Y0 F100\nG3 X0 Y10 R-10').moves.slice(1);
  for (const m of long) assert.ok(near(Math.hypot(m.to[0] - 10, m.to[1] - 10), 10, 1e-6)); // centre (10,10), 270 deg
  assert.ok(long.length > short.length * 2);
});

test('G18 arcs lie in the XZ plane, G19 in YZ', () => {
  const xz = mk().run('G18 G1 X10 Y5 Z0 F100\nG3 X-10 Z0 I-10 K0').moves.slice(1);
  for (const m of xz) { assert.ok(near(m.to[1], 5)); assert.ok(near(Math.hypot(m.to[0], m.to[2]), 10, 1e-6)); }
  const yz = mk().run('G19 G1 X3 Y10 Z0 F100\nG2 Y-10 Z0 J-10 K0').moves.slice(1);
  for (const m of yz) { assert.ok(near(m.to[0], 3)); assert.ok(near(Math.hypot(m.to[1], m.to[2]), 10, 1e-6)); }
});

test('a helical arc ramps the normal axis linearly', () => {
  const { moves } = mk().run('G1 X5 Y0 Z0 F100\nG2 X5 Y0 Z-2 I-5 J0 P2');
  const arc = moves.slice(1), last = arc[arc.length - 1];
  assert.ok(near(last.to[2], -2));
  assert.ok(near(arc[Math.floor(arc.length / 2) - 1].to[2], -1, 0.05));    // two turns, halfway down after one
});

test('arc radius mismatch is an error, as in LinuxCNC', () => {
  throwsMsg(() => mk().run('G1 X10 Y0 F100\nG2 X0 Y12 I-10 J0'), /radius mismatch/);
});

test('G91 canned cycle with L repeats drills a row of holes', () => {
  const { moves } = mk().run('G0 X0 Y0 Z10\nG91 G98 G81 X10 Y0 Z-5 R-8 L3 F50', [0, 0, 10]);
  const bottoms = moves.filter(m => !m.rapid).map(m => m.to);
  assert.deepEqual(bottoms.map(p => [p[0], p[2]]), [[10, -3], [20, -3], [30, -3]]);   // R = 10-8 = 2, Z = 2-5 = -3
  assert.ok(moves.filter(m => m.rapid).every(m => m.to[2] >= 2 - 1e-9));
});

test('G99 returns to R, G98 to the initial level', () => {
  const g99 = mk().run('G0 X0 Y0 Z20\nG99 G81 X5 Y5 Z-3 R2 F50', [0, 0, 20]).cur;
  assert.equal(g99[2], 2);
  const g98 = mk().run('G0 X0 Y0 Z20\nG98 G81 X5 Y5 Z-3 R2 F50', [0, 0, 20]).cur;
  assert.equal(g98[2], 20);
});

test('G83 pecks, rapids out to R and back down to just above the last depth', () => {
  const { moves } = mk().run('G0 X0 Y0 Z5\nG98 G83 X0 Y0 Z-9 R1 Q4 F50', [0, 0, 5]);
  const feeds = moves.filter(m => !m.rapid).map(m => m.to[2]);
  assert.deepEqual(feeds, [-3, -7, -9]);
});

test('G84 taps: reverses the spindle at the bottom and feeds out', () => {
  const { acts } = mk().run('S500 M3\nG0 X0 Y0 Z5\nG99 G84 X0 Y0 Z-6 R2 F625');
  const ks = acts.filter(a => a.k === 'spindle').map(a => a.dir);
  assert.deepEqual(ks, [1, -1, 1]);
  const lastFeed = acts.filter(a => a.k === 'move' && !a.rapid).pop();
  assert.equal(lastFeed.to[2], 2);
});

test('R below Z in a canned cycle is an error', () => {
  throwsMsg(() => mk().run('G0 Z5\nG81 X0 Y0 Z1 R-1 F10', [0, 0, 5]), /below the Z depth/);
});

test('"T2 M6 G43" applies the new tool\'s length: M6 runs before G43', () => {
  const { ip, run } = mk();
  const { acts } = run('T2 M6 G43');
  assert.deepEqual(acts.map(a => a.k), ['tool', 'g43']);
  assert.equal(acts[1].h, 2); assert.equal(ip.tlo, 100);
});

test('G28 G91 Z0 sends only Z home; G28 alone sends all axes', () => {
  const a = mk().run('G91 G28 Z0', [-50, -40, -30]).cur;
  assert.deepEqual(a, [-50, -40, 0]);
  const b = mk().run('G90 G28', [-50, -40, -30]).cur;
  assert.deepEqual(b, [0, 0, 0]);
});

test('G30 goes to the stored tool-change position', () => {
  assert.deepEqual(mk().run('G30', [-50, -40, -30]).cur, [-20, -5, 0]);
});

test('G10 L20 sets the work offset so the current point reads the given value', () => {
  const { ip, ctx, run } = mk();
  run('G10 L20 P1 X0 Y0', [-100, -60, -10]);
  assert.deepEqual(ctx.offsets.G54.slice(0, 2), [-100, -60]);
  assert.deepEqual(ip.toWork([-100, -60, -10]).slice(0, 2), [0, 0]);
});

test('G92 shifts the work coordinates; G92.1 clears it', () => {
  const { ip, run } = mk();
  run('G92 X5', [-20, 0, 0]);
  assert.ok(near(ip.toWork([-20, 0, 0])[0], 5));
  run('G92.1');
  assert.ok(near(ip.toWork([-20, 0, 0])[0], -20));
});

test('inch programs convert to mm, and F is in the active units', () => {
  const { ip, run } = mk();
  ip.units = 'in';
  const { moves } = run('G20 G1 X1 F10');
  assert.ok(near(moves[0].to[0], 25.4)); assert.ok(near(moves[0].feed, 254));
});

test('a modal G1 carries to the next line', () => {
  const { moves } = mk().run('G1 X5 F100\nX10\nY3');
  assert.deepEqual(moves.map(m => [m.rapid, m.to[0], m.to[1]]), [[false, 5, 0], [false, 10, 0], [false, 10, 3]]);
});

test('unsupported controller features fail with a fix the student can act on', () => {
  throwsMsg(() => mk().run('G41 D1'), /In computer/);
  throwsMsg(() => mk().run('G95 F0.1'), /G94/);
  throwsMsg(() => mk().run('M98 P100'), /M98/);
  throwsMsg(() => mk().run('G80\nX5'), /no motion mode/);
});
