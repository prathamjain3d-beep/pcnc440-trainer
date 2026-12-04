// Interference model shared by the live machine and the program verifier.
// Frame: table frame, mm: origin at the table-top centre, +X to the operator's right, +Y toward the column, +Z up.
// Moving side: cutter, shank, TTS holder, spindle nose, spindle cartridge, head casting and coolant bracket,
// placed relative to the tool tip. Spindle and head sizes are MEASURED from the Tormach PCNC 440 CAD
// (pcnc440.glb: NAUO63 nose, NAUO62 cartridge, NAUO64 head casting, coolant bracket), relative to the gauge line.
// Fixed side: the 4" vise (the same boxes view.js draws), or toe clamps, and the table.
import { FIXTURE, stockBottom } from './cut.js';
export { stockBottom };

export const HEAD = [
  { name: 'spindle nose', r: 42.8, z0: 0, z1: 25 },
  { name: 'spindle cartridge', r: 60, z0: 16, z1: 196 },
  { name: 'head casting', box: [[-90, -57.4, 16], [90, 160.6, 196]] },
  { name: 'coolant bracket', box: [[-96.7, 41.6, 66], [-64.7, 69.6, 112]] },
];

/** Moving parts, z measured up from the tool tip (or from the spindle nose with no tool). */
export function toolParts(tool) {
  const L = tool ? tool.len : 0, parts = [];
  if (tool) {
    parts.push({ name: 'cutter', r: tool.dia / 2, z0: 0, z1: tool.flute, cutting: true });
    if (tool.stick > tool.flute) parts.push({ name: 'tool shank', r: tool.dia / 2, z0: tool.flute, z1: tool.stick, shank: true });
    parts.push({ name: 'tool holder', r: tool.holder / 2, z0: tool.stick, z1: L });
  }
  for (const h of HEAD) parts.push(h.box ? { name: h.name, box: h.box.map(p => [p[0], p[1], p[2] + L]) } : { ...h, z0: h.z0 + L, z1: h.z1 + L });
  return parts;
}

const B = (name, x0, y0, z0, x1, y1, z1) => ({ name, min: [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], max: [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)] });

/** Fixed obstacles for a stock of `size` held by `fixture`. Each box carries a `part` key used for drawing. */
export function fixtureBoxes(size, fixture = 'vise') {
  const [sx, sy, sz] = size, [vx, vy] = FIXTURE.viseCenter;
  const out = [B('the table', -400, -150, -60, 400, 200, 0)];
  if (fixture === 'clamps') {
    const x0 = vx - sx / 2, x1 = vx + sx / 2, top = stockBottom(size, 'clamps') + sz;
    out.push(B('a parallel', x0 + 6, vy - sy / 2 + 4, 0, x1 - 6, vy - sy / 2 + 14, 12), B('a parallel', x0 + 6, vy + sy / 2 - 14, 0, x1 - 6, vy + sy / 2 - 4, 12));
    for (const side of [-1, 1]) for (const yy of [vy - sy / 4, vy + sy / 4]) {
      const edge = side < 0 ? x0 : x1, o = (d) => edge + side * d;   // d: distance outward from the stock edge
      out.push({ ...B('a toe clamp strap', o(-12), yy - 11, top, o(68), yy + 11, top + 14), part: 'strap' });
      out.push({ ...B('a clamp step block', o(48), yy - 14, 0, o(70), yy + 14, top), part: 'block' });
      out.push({ ...B('a clamp stud', o(22), yy - 8, 0, o(38), yy + 8, top + 14 + 32), part: 'stud' });
      out.push({ ...B('a clamp nut', o(18), yy - 12, top + 14, o(42), yy + 12, top + 26), part: 'nut' });
    }
    return out;
  }
  const L = FIXTURE.viseLen, W = FIXTURE.viseW, jt = FIXTURE.jawTop, jaw = FIXTURE.jawThk, half = sy / 2;
  const pz = stockBottom(size, 'vise');
  out.push(
    B('the vise body', vx - W / 2, vy - L / 2, 0, vx + W / 2, vy + L / 2, jt - 40),
    B('the fixed vise jaw', vx - W / 2, vy + half, jt - 40, vx + W / 2, vy + half + jaw + 22, jt),
    B('the movable vise jaw', vx - W / 2, vy - half - jaw - 20, jt - 36, vx + W / 2, vy - half, jt),
    B('a vise parallel', vx - sx * 0.45, vy - half + 6, pz - 12, vx + sx * 0.45, vy - half + 10, pz),
    B('a vise parallel', vx - sx * 0.45, vy + half - 10, pz - 12, vx + sx * 0.45, vy + half - 6, pz),
    B('the vise screw', vx - 9, vy - L / 2 - 40, jt - 54, vx + 9, vy - L / 2, jt - 36),
    B('the vise handle hub', vx - 14, vy - L / 2 - 55, jt - 59, vx + 14, vy - L / 2 - 37, jt - 31),
    B('a vise hold-down clamp', vx + W / 2 + 5, vy - 25, 0, vx + W / 2 + 23, vy + 25, 10),
    B('a vise hold-down clamp', vx - W / 2 - 23, vy - 25, 0, vx - W / 2 - 5, vy + 25, 10),
  );
  return out;
}

function cylBox(cx, cy, r, z0, z1, b) {
  if (z1 <= b.min[2] || z0 >= b.max[2]) return false;
  const dx = Math.max(b.min[0] - cx, 0, cx - b.max[0]), dy = Math.max(b.min[1] - cy, 0, cy - b.max[1]);
  return dx * dx + dy * dy < r * r;
}
function boxBox(a0, a1, b) {
  return a0[0] < b.max[0] && a1[0] > b.min[0] && a0[1] < b.max[1] && a1[1] > b.min[1] && a0[2] < b.max[2] && a1[2] > b.min[2];
}

/**
 * Test one pose. tip: table-frame point of the tool tip (spindle nose with no tool).
 * stock (optional): a Stock; non-cutting parts below its surface hit the workpiece.
 * Returns null or {part, what}. A small clearance (0.05 mm) keeps touching faces from counting.
 */
export function checkPose(parts, tip, boxes, stock) {
  const [x, y, z] = tip, e = 0.05;
  for (const p of parts) {
    for (const b of boxes) {
      const hit = p.box ? boxBox([x + p.box[0][0] + e, y + p.box[0][1] + e, z + p.box[0][2] + e], [x + p.box[1][0] - e, y + p.box[1][1] - e, z + p.box[1][2] - e], b)
        : cylBox(x, y, p.r - e, z + p.z0 + e, z + p.z1, b);
      if (hit) return { part: p.name, what: b.name };
    }
    if (stock && !p.cutting && !p.shank) {
      const z0 = z + (p.box ? p.box[0][2] : p.z0);
      if (z0 < stock.top) {
        const h = p.box ? stock.maxHeightInRect(x + p.box[0][0], y + p.box[0][1], x + p.box[1][0], y + p.box[1][1]) : stock.maxHeightIn(x, y, p.r);
        if (h > z0 + 0.2) return { part: p.name, what: 'the workpiece' };
      }
    }
  }
  return null;
}

/** Check a straight move a->b at <= step mm spacing; returns the first hit with its position. */
export function checkMove(parts, a, b, boxes, stock, step = 1.5) {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / step));
  for (let i = 1; i <= n; i++) {
    const f = i / n, p = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    const hit = checkPose(parts, p, boxes, stock);
    if (hit) return { ...hit, at: p };
  }
  return null;
}
