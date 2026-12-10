// Every showcase program runs cleanly through the interpreter and stays inside its stock. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interp } from './gcode.js';
import { PRESETS } from './presets.js';

const IN = 25.4;
const STOCK = { pine: [4.5, 3.5, 1.5], al6061: [4, 2.5, 1] };   // inches, matches the material menu

for (const [name, p] of Object.entries(PRESETS)) {
  test(`${name} runs and stays in the ${p.mat} block`, () => {
    const ip = new Interp({ offsets: { G54: [0, 0, 0] }, g30: [0, 0, 0], toolLen: () => 0, toolInSpindle: () => 0 });
    let cur = [0, 0, 50], cuts = 0, minZ = 0, ended = false;
    const [sx, sy, sz] = STOCK[p.mat];
    p.text.split('\n').forEach((line, i) => {
      for (const a of ip.exec(line, i, cur)) {
        if (a.k === 'end') ended = true;
        if (a.k !== 'move') continue;
        const [x, y, z] = a.to.map(v => v / IN);
        if (z < -1e-4) {
          // the only rapid allowed below the top is straight down an already-drilled hole (G83 peck re-entry)
          const vertical = Math.hypot(a.to[0] - cur[0], a.to[1] - cur[1]) < 1e-6;
          assert.ok(!a.rapid || vertical, `line ${i + 1}: sideways rapid below the stock top (${line})`);
          assert.ok(Math.abs(x) <= sx / 2 && Math.abs(y) <= sy / 2, `line ${i + 1}: cutting outside the block at X${x.toFixed(3)} Y${y.toFixed(3)}`);
          cuts++; minZ = Math.min(minZ, z);
        }
        cur = a.to;
      }
    });
    assert.ok(cuts > 10, 'program cuts material');
    assert.ok(minZ > -(sz - 0.2), `deepest cut ${minZ.toFixed(3)} in leaves at least 0.2 in under it in a ${sz} in block`);
    assert.ok(/M30\s*$/.test(p.text) || ended, 'program ends with M30');
  });
}

test('a reset mid-cut clears the cutting history (no phantom load on the next program)', async () => {
  const { Mill } = await import('./machine.js');
  const m = new Mill();
  m.mrrAvg = 330; m.depthHold = 3; m.carryV = 12;
  m.hardReset();
  assert.equal(m.mrrAvg, 0); assert.equal(m.depthHold, 0); assert.equal(m.carryV, 0);
});
