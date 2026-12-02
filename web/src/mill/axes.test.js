// Regression tests for the machine-to-scene axis mapping (manual UM10372 4.3.1).
// Run: npm test   (node --test, no browser needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { rigOffsets, stockWorldX, TABLE_SCALE_X, TABLE_ARROWS, MM } from './axes.js';
import { Mill } from './machine.js';

// The operator stands at -z looking at the column (+z): their right hand points along world -x.
const OPERATOR_RIGHT = new THREE.Vector3(-1, 0, 0);
const TOWARD_OPERATOR = new THREE.Vector3(0, 0, -1);
const TABLE0 = new THREE.Vector3(0.0045, 0.922, 0.147);

// Same hierarchy as MillView: saddle (Y) carries the table (X), which carries the table frame.
function rig(p) {
  const Y = new THREE.Group(), X = new THREE.Group(), frame = new THREE.Group();
  Y.add(X); X.add(frame);
  frame.position.copy(TABLE0); frame.scale.x = TABLE_SCALE_X;
  const o = rigOffsets(p); Y.position.z = o.z; X.position.x = o.x;
  Y.updateMatrixWorld(true);
  const toWorld = (x, y, z) => frame.localToWorld(new THREE.Vector3(x * MM, z * MM, y * MM));
  return { frame, toWorld, table: frame.getWorldPosition(new THREE.Vector3()) };
}
const tip = p => Mill.prototype.tipTable.call({ toolLen: {}, tool: 0, tools: {} }, p);
const P = (x, y, z = -40) => ({ x, y, z });

test('X+ moves the table to the operator\'s left', () => {
  const d = rig(P(-100, -80)).table.sub(rig(P(-150, -80)).table);
  assert.ok(d.dot(OPERATOR_RIGHT) < -0.049, `table moved ${d.x.toFixed(3)} m in world x`);
});

test('Y+ moves the table toward the operator', () => {
  const d = rig(P(-120, -40)).table.sub(rig(P(-120, -100)).table);
  assert.ok(d.dot(TOWARD_OPERATOR) > 0.059);
});

test('the tool tip stays under the spindle while the table jogs', () => {
  const a = rig(P(-200, -140)), b = rig(P(-20, -10));
  const ta = a.toWorld(...tip(P(-200, -140))), tb = b.toWorld(...tip(P(-20, -10)));
  assert.ok(Math.abs(ta.x - tb.x) < 1e-9 && Math.abs(ta.z - tb.z) < 1e-9, 'tip moved in the world');
});

test('work +X points to the operator\'s right and the work frame is right-handed', () => {
  const r = rig(P(-120, -80));
  const o = r.toWorld(0, 0, 0), x = r.toWorld(1, 0, 0).sub(o).normalize(), y = r.toWorld(0, 1, 0).sub(o).normalize(), z = r.toWorld(0, 0, 1).sub(o).normalize();
  assert.ok(x.dot(OPERATOR_RIGHT) > 0.999, 'work +X should point to the operator\'s right');
  assert.ok(y.dot(TOWARD_OPERATOR) < -0.999, 'work +Y should point toward the column');
  assert.ok(new THREE.Vector3().crossVectors(x, y).dot(z) > 0.999, 'X x Y should equal Z');
});

test('backplot points in the table frame land where the tool cuts them', () => {
  // a point the program cuts at machine X=-60 must be under the spindle when the iron is at X=-60
  const p = P(-60, -90), r = rig(p), t = tip(p);
  const under = r.toWorld(t[0], t[1], 0), spindle = rig(P(-180, -90)).toWorld(...tip(P(-180, -90)));
  assert.ok(Math.abs(under.x - spindle.x) < 1e-9);
});

test('guide arrows point the way the table travels', () => {
  const travel = { 'x+': rig(P(-100, -80)).table.sub(rig(P(-101, -80)).table).normalize(), 'y+': rig(P(-100, -79)).table.sub(rig(P(-100, -80)).table).normalize() };
  travel['x-'] = travel['x+'].clone().negate();
  for (const [k, dir] of Object.entries(travel)) {
    const t = TABLE_ARROWS[k], frame = rig(P(-100, -80)).frame;
    const a = new THREE.Object3D(); a.rotation.set(t.rx, 0, t.rz); frame.add(a); frame.updateMatrixWorld(true);
    const w = new THREE.Vector3(0, 1, 0).transformDirection(a.matrixWorld);
    assert.ok(w.dot(dir) > 0.999, `${k} arrow points ${w.toArray().map(v => v.toFixed(2))}`);
  }
});

test('chip collision bounds cover the stock under the tool', () => {
  const s = { x0: -40, size: [80, 60] }, p = P(-127, -80), r = rig(p);
  const [x0, x1] = stockWorldX(r.table.x, s);
  const c = r.toWorld(s.x0 + s.size[0] / 2, 0, 0);
  assert.ok(c.x > x0 && c.x < x1 && Math.abs((x1 - x0) - 0.08) < 1e-9);
});
