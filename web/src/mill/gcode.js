// G-code interpreter for the PCNC 440 simulator (PathPilot / LinuxCNC dialect subset).
// Turns program text into "actions" the machine executes:
//   {k:'move', rapid, to:[x,y,z] (machine mm), feed (mm/min), line}
//   {k:'spindle', dir, rpm}, {k:'rpm', rpm}, {k:'coolant', on}, {k:'tool', t}, {k:'g43', h|null}
//   {k:'dwell', s}, {k:'pause', why}, {k:'end'}
// Supported: G0 G1 G2 G3 G4 G17 G20 G21 G28 G30 G40 G43 G49 G53 G54-G59 G73 G80 G81 G82 G83
//            G90 G91 G94 G98 G99, M0 M1 M2 M3 M4 M5 M6 M7 M8 M9 M30, F S T H P Q R, comments.

export const MM = 25.4;

export function parseLine(raw) {
  const s = raw.replace(/\(.*?\)/g, ' ').replace(/;.*$/, '').toUpperCase();
  const words = [];
  const re = /([A-Z])\s*([-+]?\d*\.?\d+)/g;
  let m;
  while ((m = re.exec(s))) words.push([m[1], parseFloat(m[2])]);
  return words;
}

export function splitProgram(text) {
  const l = text.replace(/\r/g, '').split('\n');
  if (l.length && l[l.length - 1] === '') l.pop();
  return l;
}

/** Modal interpreter. ctx: {offsets, toolLen(h), toolInSpindle(), g30:[x,y,z]} */
export class Interp {
  constructor(ctx) { this.ctx = ctx; this.reset(); }
  reset() {
    this.units = 'in'; this.abs = true; this.wcs = 'G54'; this.motion = 0;
    this.feed = 0; this.rpm = 0; this.tlo = 0; this.tloOn = false; this.retract = 'G98';
    this.cycle = null; this.R = 0; this.Q = 0; this.P = 0; this.pendingT = null; this._cz = undefined;
  }
  get k() { return this.units === 'in' ? MM : 1; }
  off() { return this.ctx.offsets[this.wcs] || [0, 0, 0]; }
  toWork(p) {
    const o = this.off(), k = this.k;
    return [(p[0] - o[0]) / k, (p[1] - o[1]) / k, (p[2] - o[2] - (this.tloOn ? this.tlo : 0)) / k];
  }
  toMach(w) {
    const o = this.off(), k = this.k;
    return [w[0] * k + o[0], w[1] * k + o[1], w[2] * k + o[2] + (this.tloOn ? this.tlo : 0)];
  }

  /** Execute one line from machine position `cur`; returns actions or throws {msg}. */
  exec(raw, lineNo, cur) {
    const W = parseLine(raw);
    const acts = [];
    if (!W.length) return acts;
    const g = W.filter(w => w[0] === 'G').map(w => w[1]);
    const mc = W.filter(w => w[0] === 'M').map(w => w[1]);
    const v = {};
    for (const [L, n] of W) if (L !== 'G' && L !== 'M') v[L] = n;
    let nonModal = null, mach = false;

    for (const c of g) {
      if (c === 20) this.units = 'in';
      else if (c === 21) this.units = 'mm';
      else if (c === 90) this.abs = true;
      else if (c === 91) this.abs = false;
      else if (c >= 54 && c <= 59) this.wcs = 'G' + c;
      else if ([17, 94, 40, 64, 61].includes(c)) { /* modal defaults */ }
      else if (c === 18 || c === 19) throw { msg: `G${c}: only the XY plane (G17) is simulated` };
      else if (c === 41 || c === 42) throw { msg: `G${c} cutter compensation is not simulated, use G40` };
      else if (c === 43) {
        const h = v.H ?? this.ctx.toolInSpindle();
        this.tlo = this.ctx.toolLen(h); this.tloOn = true; acts.push({ k: 'g43', h });
      } else if (c === 49) { this.tloOn = false; this.tlo = 0; acts.push({ k: 'g43', h: null }); }
      else if (c === 98 || c === 99) this.retract = 'G' + c;
      else if (c === 80) this.cycle = null;
      else if (c >= 0 && c <= 3) { this.motion = c; this.cycle = null; }
      else if ([73, 81, 82, 83].includes(c)) { this.cycle = c; this.motion = -1; }
      else if (c === 4) nonModal = 4;
      else if (c === 28 || c === 30) nonModal = c;
      else if (c === 53) mach = true;
      else throw { msg: `G${c} is not supported in this simulator` };
    }
    if (v.F !== undefined) this.feed = v.F * this.k;
    if (v.S !== undefined) { this.rpm = v.S; acts.push({ k: 'rpm', rpm: v.S }); }
    if (v.T !== undefined) this.pendingT = v.T;
    if (v.R !== undefined) this.R = v.R;
    if (v.Q !== undefined) this.Q = v.Q;
    if (v.P !== undefined) this.P = v.P;

    for (const c of mc) {
      if (c === 6) {
        if (this.pendingT === null) throw { msg: 'M6 without a T word' };
        acts.push({ k: 'tool', t: this.pendingT });
      } else if (c === 3 || c === 4) acts.push({ k: 'spindle', dir: c === 3 ? 1 : -1, rpm: this.rpm });
      else if (c === 5) acts.push({ k: 'spindle', dir: 0, rpm: 0 });
      else if (c === 7 || c === 8) acts.push({ k: 'coolant', on: true });
      else if (c === 9) acts.push({ k: 'coolant', on: false });
    }

    const curW = this.toWork(cur);
    const hasXYZ = 'X' in v || 'Y' in v || 'Z' in v;
    const tgtW = [0, 1, 2].map(i => {
      const L = 'XYZ'[i];
      if (!(L in v)) return curW[i];
      return this.abs ? v[L] : curW[i] + v[L];
    });

    if (nonModal === 4) acts.push({ k: 'dwell', s: v.P ?? 0 });
    else if (nonModal === 28 || nonModal === 30) {
      if (hasXYZ) acts.push({ k: 'move', rapid: true, to: this.toMach(tgtW), line: lineNo });
      const p = hasXYZ ? this.toMach(tgtW) : cur;
      acts.push({ k: 'move', rapid: true, to: [p[0], p[1], 0], line: lineNo });
      if (nonModal === 30) acts.push({ k: 'move', rapid: true, to: [this.ctx.g30[0], this.ctx.g30[1], 0], line: lineNo });
    } else if (mach && hasXYZ) {
      const to = [0, 1, 2].map(i => ('XYZ'[i] in v) ? v['XYZ'[i]] * this.k : cur[i]);
      acts.push({ k: 'move', rapid: this.motion === 0, to, feed: this.feed, line: lineNo });
    } else if (this.cycle && (hasXYZ || 'R' in v)) {
      this.cannedCycle(acts, v, curW, lineNo);
    } else if (hasXYZ) {
      if (this.motion === 0) acts.push({ k: 'move', rapid: true, to: this.toMach(tgtW), line: lineNo });
      else if (this.motion === 1) {
        if (!(this.feed > 0)) throw { msg: 'Feed move with F = 0. Program an F word.' };
        acts.push({ k: 'move', rapid: false, to: this.toMach(tgtW), feed: this.feed, line: lineNo });
      } else if (this.motion === 2 || this.motion === 3) {
        if (!(this.feed > 0)) throw { msg: 'Arc move with F = 0. Program an F word.' };
        this.arc(acts, curW, tgtW, v, this.motion === 2, lineNo);
      }
    }
    for (const c of mc) {
      if (c === 0 || c === 1) acts.push({ k: 'pause', why: c === 0 ? 'M0 program pause' : 'M1 optional stop' });
      else if (c === 2 || c === 30) acts.push({ k: 'end' });
    }
    return acts;
  }

  arc(acts, a, b, v, cw, lineNo) {
    const cx = a[0] + (v.I ?? 0), cy = a[1] + (v.J ?? 0);
    const r0 = Math.hypot(a[0] - cx, a[1] - cy), r1 = Math.hypot(b[0] - cx, b[1] - cy);
    const tol = this.units === 'in' ? 0.002 : 0.05;
    if (Math.abs(r0 - r1) > tol) throw { msg: `Arc radius mismatch on line ${lineNo + 1} (${r0.toFixed(4)} vs ${r1.toFixed(4)})` };
    const t0 = Math.atan2(a[1] - cy, a[0] - cx), t1 = Math.atan2(b[1] - cy, b[0] - cx);
    let sweep = t1 - t0;
    if (cw) { if (sweep >= -1e-9) sweep -= Math.PI * 2; } else if (sweep <= 1e-9) sweep += Math.PI * 2;
    const rmm = r0 * this.k;
    const dth = Math.max(0.02, 2 * Math.acos(Math.max(-1, 1 - 0.005 / Math.max(rmm, 0.01))));
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / dth));
    for (let i = 1; i <= n; i++) {
      const t = t0 + sweep * i / n;
      const w = [cx + r0 * Math.cos(t), cy + r0 * Math.sin(t), a[2] + (b[2] - a[2]) * i / n];
      acts.push({ k: 'move', rapid: false, to: this.toMach(w), feed: this.feed, line: lineNo, arc: true });
    }
  }

  cannedCycle(acts, v, curW, lineNo) {
    const x = 'X' in v ? v.X : curW[0], y = 'Y' in v ? v.Y : curW[1];
    const z = 'Z' in v ? v.Z : this._cz, R = this.R;
    this._cz = z;
    if (z === undefined) throw { msg: 'Canned cycle needs a Z depth' };
    if (!(this.feed > 0)) throw { msg: 'Canned cycle needs an F word' };
    const top = Math.max(curW[2], R);
    const clear = this.retract === 'G98' ? top : R;
    const M = w => this.toMach(w);
    const back = this.units === 'in' ? 0.01 : 0.25;
    acts.push({ k: 'move', rapid: true, to: M([x, y, top]), line: lineNo });
    acts.push({ k: 'move', rapid: true, to: M([x, y, R]), line: lineNo });
    if (this.cycle === 83 || this.cycle === 73) {
      const q = Math.abs(this.Q) || Math.abs(R - z);
      let d = R;
      while (d > z + 1e-6) {
        const nd = Math.max(z, d - q);
        acts.push({ k: 'move', rapid: false, to: M([x, y, nd]), feed: this.feed, line: lineNo });
        if (nd > z + 1e-6) {
          if (this.cycle === 83) {
            acts.push({ k: 'move', rapid: true, to: M([x, y, R]), line: lineNo });
            acts.push({ k: 'move', rapid: true, to: M([x, y, nd + back]), line: lineNo });
          } else acts.push({ k: 'move', rapid: true, to: M([x, y, nd + back]), line: lineNo });
        }
        d = nd;
      }
    } else {
      acts.push({ k: 'move', rapid: false, to: M([x, y, z]), feed: this.feed, line: lineNo });
      if (this.cycle === 82 && this.P) acts.push({ k: 'dwell', s: this.P });
    }
    acts.push({ k: 'move', rapid: true, to: M([x, y, clear]), line: lineNo });
  }
}

// ---------------------------------------------------------------------------
// Conversational generators (mirror PathPilot's Pocket / Engrave / Face tabs)

const f4 = n => (Math.abs(n) < 5e-5 ? 0 : n).toFixed(4);

export function circularPocket(o) {
  const L = [
    '(Mill - Circular Pocket G-code generated by the PCNC 440 simulator)',
    `(${o.title})`, '(Units = G20 inches)', '(Work Offset = G54)', `(Tool Number = ${o.tool})`,
    `(Tool Diameter = ${o.toolDia.toFixed(4)})`, `(Spindle RPM = ${o.rpm})`, `(Pocket Diameter = ${o.dia.toFixed(4)})`,
    `(Stepover = ${o.stepover.toFixed(4)}  Z DOC = ${o.zdoc.toFixed(4)})`,
    'G20 G90 G94 G17 G40 G49 G80', 'G54', `T${o.tool} M6 G43 H${o.tool}`, `S${o.rpm} M3`,
  ];
  if (o.coolant) L.push('M8');
  L.push(`G0 X${f4(o.cx)} Y${f4(o.cy)}`, `G0 Z${f4(o.zclear)}`);
  const rMax = o.dia / 2 - o.toolDia / 2;
  const st = o.stepover;
  let z = o.zstart;
  while (z > o.zend + 1e-6) {
    z = Math.max(o.zend, z - o.zdoc);
    L.push(`G1 Z${f4(z)} F${o.zfeed.toFixed(1)}`, `F${o.feed.toFixed(1)}`);
    for (let r = Math.min(st, rMax); ; r = Math.min(r + st, rMax)) {
      L.push(`G1 X${f4(o.cx + r)} Y${f4(o.cy)}`);
      L.push(`G3 X${f4(o.cx - r)} Y${f4(o.cy)} I${f4(-r)} J0`);
      L.push(`G3 X${f4(o.cx + r)} Y${f4(o.cy)} I${f4(r)} J0`);
      if (r >= rMax - 1e-6) break;
    }
    L.push(`G1 X${f4(o.cx)} Y${f4(o.cy)}`);
  }
  L.push(`G0 Z${f4(o.zclear)}`);
  return L;
}

// Single-stroke glyphs (unit cap height 1.0) for engraving.
const GLYPH = {
  P: [[[0, 0], [0, 1], [0.4, 1], { arc: [0.4, 0.75, 0.25, 90, -90] }, [0, 0.5]]],
  C: [[{ arc: [0.45, 0.5, 0.5, 55, 305] }]],
  N: [[[0, 0], [0, 1], [0.65, 0], [0.65, 1]]],
};
const ADV = { P: 0.85, C: 1.0, N: 0.95 };
function glyphPolys(ch) {
  return (GLYPH[ch] || []).map(st => {
    const pts = [];
    for (const p of st) {
      if (p.arc) {
        const [cx, cy, r, a0, a1] = p.arc, n = 14;
        for (let i = 0; i <= n; i++) {
          const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
          pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
      } else pts.push(p);
    }
    return pts;
  });
}

export function engrave(o) {
  const L = [`(Engrave "${o.text}", tool ${o.tool})`, 'G20 G90 G94 G17 G40 G80',
    `T${o.tool} M6 G43 H${o.tool}`, `S${o.rpm} M3`, `G0 Z${f4(o.zclear)}`];
  const h = o.height, sl = 0.18;
  let w = 0;
  for (const c of o.text) w += (ADV[c] ?? 0.8) * h;
  let x0 = o.xbase - w / 2;
  const zc = o.zstart - o.depth;
  for (const c of o.text) {
    for (const poly of glyphPolys(c)) {
      const P = poly.map(([x, y]) => [x0 + (x + y * sl) * h, o.ybase + y * h]);
      L.push(`G0 X${f4(P[0][0])} Y${f4(P[0][1])}`, `G1 Z${f4(zc)} F${o.zfeed.toFixed(1)}`, `F${o.feed.toFixed(1)}`);
      for (const p of P.slice(1)) L.push(`G1 X${f4(p[0])} Y${f4(p[1])}`);
      L.push(`G0 Z${f4(o.zclear)}`);
    }
    x0 += (ADV[c] ?? 0.8) * h;
  }
  return L;
}

export function facing(o) {
  const L = [`(Face mill, tool ${o.tool})`, 'G20 G90 G94 G17 G40 G80', `T${o.tool} M6 G43 H${o.tool}`, `S${o.rpm} M3`];
  if (o.coolant) L.push('M8');
  const r = o.toolDia / 2, step = o.toolDia * o.stepover;
  let y = o.y1 - r * 0.5, dir = 1;
  L.push(`G0 X${f4(o.x0 - r - 0.1)} Y${f4(y)}`, `G0 Z${f4(o.zclear)}`, `G1 Z${f4(-o.depth)} F${o.zfeed.toFixed(1)}`, `F${o.feed.toFixed(1)}`);
  for (;;) {
    L.push(`G1 X${f4(dir > 0 ? o.x1 + r + 0.1 : o.x0 - r - 0.1)}`);
    y -= step;
    if (y < o.y0 - r * 0.5) break;
    L.push(`G1 Y${f4(y)}`);
    dir = -dir;
  }
  L.push(`G0 Z${f4(o.zclear)}`);
  return L;
}
