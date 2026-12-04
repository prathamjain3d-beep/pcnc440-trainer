// G-code interpreter for the PCNC 440 simulator. PathPilot runs on LinuxCNC, so the semantics here follow
// the LinuxCNC G-code reference: execution order within a line, modal groups, arc rules, canned-cycle
// preliminary motion, G28/G30 and G10/G92 behaviour.
// Program text becomes "actions" the machine executes:
//   {k:'move', rapid, to:[x,y,z] (machine mm), feed (mm/min), line, arc?}
//   {k:'spindle', dir (1 fwd, -1 rev, 0 stop), rpm}, {k:'rpm', rpm}, {k:'coolant', on}, {k:'tool', t}, {k:'g43', h|null}
//   {k:'dwell', s}, {k:'pause', why}, {k:'end'}, {k:'offset', wcs, v}
// Supported: G0-G3 (G17/G18/G19 arcs, I/J/K or R, helical, P turns), G4, G10 L2/L20, G17-G19, G20/G21,
//   G28/G28.1, G30/G30.1, G40, G43/G49, G52, G53, G54-G59, G61/G61.1/G64, G73 G81-G86 G89 (L repeats),
//   G80, G90/G91, G90.1/G91.1, G92/G92.1/G92.2, G94, G98/G99,
//   M0 M1 M2 M3 M4 M5 M6 M7 M8 M9 M30 (M48-M53 accepted), F S T H P Q R L, N, O, %, (comments), ; comments, /.
//   Parameters #1-#5602 and #<named>, expressions [ ] with + - * / MOD ** EQ NE GT GE LT LE AND OR XOR,
//   functions ABS ACOS ASIN ATAN[y]/[x] COS EXISTS EXP FIX FUP LN ROUND SIN SQRT TAN.

export const MM = 25.4;
const WCS = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59', 'G59.1', 'G59.2', 'G59.3'];
const NOOP_M = new Set([48, 49, 50, 51, 52, 53]);
const CYCLES = new Set([73, 81, 82, 83, 84, 85, 86, 89]);
const bad = msg => ({ msg });

/**
 * Parameters as LinuxCNC keeps them: numbered #1-#5602 (unset reads 0) and named #<name> (unset is an error;
 * names starting with _ are global). `sys(n)` supplies the read-only machine parameters (offsets, tool, position).
 */
export class Params {
  constructor(sys = () => undefined) { this.sys = sys; this.num = new Map(); this.named = new Map(); }
  get(key) {
    if (typeof key === 'number') {
      if (key < 1 || key > 5602) throw bad(`Parameter #${key} does not exist (LinuxCNC numbers run from 1 to 5602)`);
      if (this.num.has(key)) return this.num.get(key);
      return this.sys(key) ?? 0;
    }
    if (!this.named.has(key)) throw bad(`#<${key}> is used before it is set`);
    return this.named.get(key);
  }
  set(key, v) { (typeof key === 'number' ? this.num : this.named).set(key, v); }
  has(key) { return typeof key === 'number' ? true : this.named.has(key); }
}

const D2R = Math.PI / 180;
const FN = {
  ABS: Math.abs, ACOS: x => Math.acos(x) / D2R, ASIN: x => Math.asin(x) / D2R, COS: x => Math.cos(x * D2R),
  EXP: Math.exp, FIX: Math.floor, FUP: Math.ceil, ROUND: x => Math.sign(x) * Math.round(Math.abs(x)), LN: Math.log,
  SIN: x => Math.sin(x * D2R), SQRT: Math.sqrt, TAN: x => Math.tan(x * D2R),
};
// binary operators, longest first so ** is found before *; precedence as in the LinuxCNC manual
const OPS = ['**', '*', '/', 'MOD', '+', '-', 'EQ', 'NE', 'GT', 'GE', 'LT', 'LE', 'AND', 'OR', 'XOR'];
const PREC = { '**': 4, '*': 3, '/': 3, MOD: 3, '+': 2, '-': 2, EQ: 1, NE: 1, GT: 1, GE: 1, LT: 1, LE: 1, AND: 0, OR: 0, XOR: 0 };
const APPLY = {
  '**': (a, b) => a ** b, '*': (a, b) => a * b, '/': (a, b) => { if (b === 0) throw bad('Division by zero in an expression'); return a / b; },
  MOD: (a, b) => a - b * Math.floor(a / b), '+': (a, b) => a + b, '-': (a, b) => a - b,
  EQ: (a, b) => +(a === b), NE: (a, b) => +(a !== b), GT: (a, b) => +(a > b), GE: (a, b) => +(a >= b), LT: (a, b) => +(a < b), LE: (a, b) => +(a <= b),
  AND: (a, b) => +(a !== 0 && b !== 0), OR: (a, b) => +(a !== 0 || b !== 0), XOR: (a, b) => +((a !== 0) !== (b !== 0)),
};

/** Reads values from one line (whitespace already removed, upper case). */
class Reader {
  constructor(s, P) { this.s = s; this.i = 0; this.P = P; }
  eat(t) { if (this.s.startsWith(t, this.i)) { this.i += t.length; return true; } return false; }
  number() {
    const m = /^(?:\d+\.?\d*|\.\d+)/.exec(this.s.slice(this.i));
    if (!m) throw bad(`Expected a number at "${this.s.slice(this.i, this.i + 10) || 'end of line'}"`);
    this.i += m[0].length; return parseFloat(m[0]);
  }
  /** a real value: number, #parameter, [expression], FUNCTION[...], with unary sign */
  real() {
    if (this.eat('-')) return -this.real();
    if (this.eat('+')) return this.real();
    if (this.s[this.i] === '[') return this.bracket();
    if (this.eat('#')) return this.P.get(this.key());
    const f = /^([A-Z]+)\[/.exec(this.s.slice(this.i));
    if (f) {
      this.i += f[1].length;
      if (f[1] === 'ATAN') { const y = this.bracket(); if (!this.eat('/')) throw bad('ATAN needs two arguments: ATAN[y]/[x]'); return Math.atan2(y, this.bracket()) / D2R; }
      if (f[1] === 'EXISTS') {
        this.eat('['); if (!this.eat('#')) throw bad('EXISTS takes a parameter: EXISTS[#<name>]');
        const k = this.key(); if (!this.eat(']')) throw bad('Missing ] after EXISTS');
        return +this.P.has(k);
      }
      const fn = FN[f[1]]; if (!fn) throw bad(`Unknown function ${f[1]}`);
      return fn(this.bracket());
    }
    return this.number();
  }
  bracket() {
    if (!this.eat('[')) throw bad('Expected [');
    const v = this.expr(0);
    if (!this.eat(']')) throw bad('Missing ] in expression');
    return v;
  }
  expr(min) {
    let a = this.real();
    for (;;) {
      const op = OPS.find(o => this.s.startsWith(o, this.i));
      if (!op || PREC[op] < min) return a;
      this.i += op.length;
      a = APPLY[op](a, this.expr(PREC[op] + 1));
    }
  }
  /** what follows a #: number, #<name>, ##n or #[expr] */
  key() {
    if (this.eat('<')) {
      const e = this.s.indexOf('>', this.i); if (e < 0) throw bad('Missing > after #<name');
      const k = this.s.slice(this.i, e); this.i = e + 1; return k;
    }
    const n = this.real();
    if (Math.abs(n - Math.round(n)) > 1e-4) throw bad(`Parameter number ${n} is not a whole number`);
    return Math.round(n);
  }
}

/**
 * One line -> [[letter, value], ...]. Parameter settings (#1=..., #<x>=...) come back in `words.sets`;
 * as in LinuxCNC they take effect after every value on the line has been read.
 */
export function parseLine(raw, P = new Params()) {
  let s = raw.replace(/\(.*?\)/g, ' ').replace(/;.*$/, '').trim();
  if (s.startsWith('/')) s = s.slice(1);          // block delete (switch off: the line runs)
  s = s.replace(/^%.*$/, '').toUpperCase().replace(/\s+/g, '');
  if (/^O(\d+|<[^>]*>)(SUB|ENDSUB|CALL|IF|ELSEIF|ELSE|ENDIF|WHILE|ENDWHILE|DO|REPEAT|ENDREPEAT|BREAK|CONTINUE|RETURN)/.test(s))
    throw bad('O-word subroutines and loops are not simulated. Post the program without subroutines.');
  const words = [], sets = [], r = new Reader(s, P);
  while (r.i < s.length) {
    const c = s[r.i];
    if (c === '#') {
      r.i++; const k = r.key();
      if (!r.eat('=')) throw bad(`Expected = after #${typeof k === 'number' ? k : `<${k}>`}`);
      sets.push([k, r.real()]);
    } else if (c >= 'A' && c <= 'Z') {
      r.i++; words.push([c, r.real()]);
    } else throw bad(`Cannot read "${s.slice(r.i, r.i + 10)}"`);
  }
  Object.defineProperty(words, 'sets', { value: sets });   // not enumerable: words compare as a plain list
  return words;
}

export function splitProgram(text) {
  const l = text.replace(/\r/g, '').split('\n');
  if (l.length && l[l.length - 1] === '') l.pop();
  return l;
}

/** Modal interpreter. ctx: {offsets, toolLen(h), toolInSpindle(), g30:[x,y,z], g28?:[x,y,z]} (machine mm) */
export class Interp {
  constructor(ctx) { this.ctx = ctx; this.reset(); }
  reset() {
    this.units = 'in'; this.abs = true; this.arcAbs = false; this.wcs = 'G54'; this.motion = 0; this.plane = 17;
    this.F = 0; this.rpm = 0; this.tlo = 0; this.tloOn = false; this.retract = 'G98';
    this.cycle = null; this.R = 0; this.Q = 0; this.P = 0; this.pendingT = null; this._cz = undefined;
    this.g92 = [0, 0, 0]; this.tool = this.ctx.toolInSpindle?.() ?? 0;
    this.vars = new Params(n => this.sys(n)); this._cur = null;
  }
  /** LinuxCNC read-only parameters, in program units: G28/G30 homes, G92, active WCS, work offsets, tool, position */
  sys(n) {
    const k = this.k, ax = (b, v) => n >= b && n <= b + 2 ? v[n - b] / k : undefined;
    if (n === 5220) return WCS.indexOf(this.wcs) + 1;
    if (n >= 5221 && n <= 5399) {
      const i = Math.floor((n - 5221) / 20), a = (n - 5221) % 20, o = this.ctx.offsets[WCS[i]];
      return a < 3 && o ? o[a] / k : 0;
    }
    if (n === 5400) return this.tool;
    if (n === 5403) return this.tloOn ? this.tlo / k : 0;
    if (n >= 5420 && n <= 5422 && this._cur) return this.toWork(this._cur)[n - 5420];
    return ax(5161, this.ctx.g28 || [0, 0, 0]) ?? ax(5181, this.ctx.g30 || [0, 0, 0]) ?? ax(5211, this.g92);
  }
  get k() { return this.units === 'in' ? MM : 1; }
  /** current feed in mm/min (F is kept in program units, as LinuxCNC does) */
  get feed() { return this.F * this.k; }
  off() {
    const o = this.ctx.offsets[this.wcs] || [0, 0, 0];
    return [o[0] + this.g92[0], o[1] + this.g92[1], o[2] + this.g92[2]];
  }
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
    this._cur = cur;
    const W = parseLine(raw, this.vars);
    for (const [key, val] of W.sets) this.vars.set(key, val);
    const acts = [];
    if (!W.length) return acts;
    const g = [], mc = [], v = {};
    for (const [L, n] of W) {
      if (L === 'G') g.push(Math.round(n * 10) / 10);
      else if (L === 'M') mc.push(Math.round(n));
      else if (L !== 'N' && L !== 'O') v[L] = n;
    }
    // --- LinuxCNC order of execution: F, S, T, M6, M3/4/5, M7/8/9, dwell, plane, units, comp, TLO, WCS,
    //     path mode, distance, retract, G28/30/10/92, motion, M0/1/2/30
    if ('F' in v) this.F = v.F;
    if ('S' in v) { this.rpm = v.S; acts.push({ k: 'rpm', rpm: v.S }); }
    if ('T' in v) this.pendingT = Math.round(v.T);
    for (const c of mc) if (!(c <= 9 || c === 30 || NOOP_M.has(c))) throw bad(`M${c} is not supported in this simulator`);
    if (mc.includes(6)) {
      if (this.pendingT === null) throw bad('M6 without a T word');
      acts.push({ k: 'tool', t: this.pendingT }); this.tool = this.pendingT;
    }
    for (const c of mc) {
      if (c === 3 || c === 4) acts.push({ k: 'spindle', dir: c === 3 ? 1 : -1, rpm: this.rpm });
      else if (c === 5) acts.push({ k: 'spindle', dir: 0, rpm: 0 });
    }
    for (const c of mc) {
      if (c === 7 || c === 8) acts.push({ k: 'coolant', on: true });
      else if (c === 9) acts.push({ k: 'coolant', on: false });
    }
    let nonModal = null, mach = false, motion = null, cycle = null;   // motion/cycle: codes seen on this line
    for (const c of g) {
      if (c === 4 || c === 10 || c === 28 || c === 30 || c === 28.1 || c === 30.1 || c === 92 || c === 92.1 || c === 92.2 || c === 52) {
        if (nonModal !== null) throw bad(`G${nonModal} and G${c} cannot be on the same line`);
        nonModal = c;
      }
      else if (c === 17 || c === 18 || c === 19) this.plane = c;
      else if (c === 20) this.units = 'in';
      else if (c === 21) this.units = 'mm';
      else if (c === 40) { /* comp off */ }
      else if (c === 41 || c === 42 || c === 41.1 || c === 42.1) throw bad(`G${c} cutter radius compensation is not simulated. In your CAM set compensation to "In computer" and post again.`);
      else if (c === 43) {
        const h = 'H' in v ? Math.round(v.H) : this.tool;
        this.tlo = this.ctx.toolLen(h); this.tloOn = true; acts.push({ k: 'g43', h });
      }
      else if (c === 49) { this.tloOn = false; this.tlo = 0; acts.push({ k: 'g43', h: null }); }
      else if (WCS.includes('G' + c)) { this.wcs = 'G' + c; this.ctx.offsets[this.wcs] ??= [0, 0, 0]; }
      else if (c === 61 || c === 61.1 || c === 64) { /* path blending: exact stop vs blend, not modelled */ }
      else if (c === 90) this.abs = true;
      else if (c === 91) this.abs = false;
      else if (c === 90.1) this.arcAbs = true;
      else if (c === 91.1) this.arcAbs = false;
      else if (c === 93) throw bad('G93 inverse-time feed is not simulated. Post with G94 (units per minute).');
      else if (c === 95) throw bad('G95 feed per revolution is not simulated. Post with G94 (units per minute).');
      else if (c === 94) { /* units per minute */ }
      else if (c === 98 || c === 99) this.retract = 'G' + c;
      else if (c === 53) mach = true;
      else if (c === 80) { this.cycle = null; this.motion = -2; }
      else if (c >= 0 && c <= 3 && Number.isInteger(c)) motion = c;
      else if (CYCLES.has(c)) cycle = c;
      else if (c >= 38 && c < 39) throw bad(`G${c} probing is not simulated`);
      else throw bad(`G${c} is not supported in this simulator`);
    }
    if (motion !== null && cycle !== null) throw bad('A motion code and a canned cycle cannot be on the same line');
    if (motion !== null) { this.motion = motion; this.cycle = null; }
    if (cycle !== null) { this.cycle = cycle; this.motion = -1; }
    if ('R' in v && (this.cycle || cycle)) this.R = v.R;
    if ('Q' in v) this.Q = v.Q;
    if ('P' in v && nonModal !== 4 && nonModal !== 10) this.P = v.P;

    const curW = this.toWork(cur);
    const hasXYZ = 'X' in v || 'Y' in v || 'Z' in v;
    const tgtW = [0, 1, 2].map(i => {
      const L = 'XYZ'[i];
      if (!(L in v)) return curW[i];
      return this.abs ? v[L] : curW[i] + v[L];
    });
    const k = this.k, axes = [0, 1, 2].filter(i => 'XYZ'[i] in v);

    if (nonModal === 4) acts.push({ k: 'dwell', s: v.P ?? 0 });
    else if (nonModal === 10) this.g10(acts, v, cur);
    else if (nonModal === 92) {           // make the current point read the given values
      const o = this.ctx.offsets[this.wcs] || [0, 0, 0], tl = this.tloOn ? this.tlo : 0;
      for (const i of axes) this.g92[i] = cur[i] - o[i] - (i === 2 ? tl : 0) - v['XYZ'[i]] * k;
    }
    else if (nonModal === 92.1 || nonModal === 92.2) this.g92 = [0, 0, 0];
    else if (nonModal === 52) for (const i of axes) this.g92[i] = v['XYZ'[i]] * k;
    else if (nonModal === 28.1) this.ctx.g28 = [...cur];
    else if (nonModal === 30.1) this.ctx.g30 = [...cur];
    else if (nonModal === 28 || nonModal === 30) {
      // rapid to the (optional) intermediate point, then the named axes (all axes if none are named) to the stored position
      const home = (nonModal === 28 ? this.ctx.g28 : this.ctx.g30) || [0, 0, 0];
      const mid = hasXYZ ? this.toMach(tgtW) : cur;
      if (hasXYZ) acts.push({ k: 'move', rapid: true, to: mid, line: lineNo });
      const fin = [0, 1, 2].map(i => (!hasXYZ || axes.includes(i)) ? home[i] : mid[i]);
      acts.push({ k: 'move', rapid: true, to: fin, line: lineNo });
    } else if (mach && hasXYZ) {
      if (!this.abs) throw bad('G53 cannot be used in incremental mode (G91)');
      const to = [0, 1, 2].map(i => axes.includes(i) ? v['XYZ'[i]] * k : cur[i]);
      if (this.motion === 1 && !(this.feed > 0)) throw bad('Feed move with F = 0. Program an F word.');
      acts.push({ k: 'move', rapid: this.motion !== 1, to, feed: this.feed, line: lineNo });
    } else if (this.cycle && hasXYZ) {
      this.cannedCycle(acts, v, curW, lineNo);
    } else if (hasXYZ) {
      if (this.motion === 0) acts.push({ k: 'move', rapid: true, to: this.toMach(tgtW), line: lineNo });
      else if (this.motion === 1) {
        if (!(this.feed > 0)) throw bad('Feed move with F = 0. Program an F word.');
        acts.push({ k: 'move', rapid: false, to: this.toMach(tgtW), feed: this.feed, line: lineNo });
      } else if (this.motion === 2 || this.motion === 3) {
        if (!(this.feed > 0)) throw bad('Arc move with F = 0. Program an F word.');
        this.arc(acts, curW, tgtW, v, this.motion === 2, lineNo);
      } else if (this.motion === -2) throw bad('Axis words with G80 and no motion mode. Program G0 or G1.');
    }
    for (const c of mc) {
      if (c === 0 || c === 1) acts.push({ k: 'pause', why: c === 0 ? 'M0 program pause' : 'M1 optional stop' });
      else if (c === 2 || c === 30) acts.push({ k: 'end' });
    }
    return acts;
  }

  g10(acts, v, cur) {
    const L = Math.round(v.L ?? -1), P = Math.round(v.P ?? -1);
    if (L !== 2 && L !== 20) throw bad(`G10 L${L} is not supported (G10 L2 and L20 are)`);
    if (!(P >= 0 && P <= 9)) throw bad('G10 needs P0-P9 (P1 = G54)');
    const name = P === 0 ? this.wcs : WCS[P - 1], o = (this.ctx.offsets[name] ??= [0, 0, 0]), k = this.k;
    const tl = this.tloOn ? this.tlo : 0;
    for (let i = 0; i < 3; i++) {
      const a = 'XYZ'[i]; if (!(a in v)) continue;
      o[i] = L === 2 ? v[a] * k : cur[i] - this.g92[i] - (i === 2 ? tl : 0) - v[a] * k;
    }
    acts.push({ k: 'offset', wcs: name, v: [...o] });
  }

  /** G2/G3 in the active plane. Center from I/J/K (incremental unless G90.1) or from R (R<0: the long way). */
  arc(acts, a, b, v, cw, lineNo) {
    const [iu, iv, iw] = this.plane === 17 ? [0, 1, 2] : this.plane === 18 ? [2, 0, 1] : [1, 2, 0];
    const OL = 'IJK', tol = this.units === 'in' ? 0.002 : 0.05;
    let cu, cv;
    if ('R' in v) {
      const R = v.R, du = b[iu] - a[iu], dv = b[iv] - a[iv], d = Math.hypot(du, dv);
      if (d < 1e-9) throw bad(`Line ${lineNo + 1}: an R-format arc cannot be a full circle. Use ${OL[iu]}/${OL[iv]}.`);
      if (d / 2 > Math.abs(R) + tol) throw bad(`Line ${lineNo + 1}: arc radius R${R} is smaller than half the distance between its end points`);
      const h = Math.sqrt(Math.max(0, R * R - d * d / 4)), s = (cw ? -1 : 1) * Math.sign(R);
      cu = (a[iu] + b[iu]) / 2 + s * h * (-dv / d); cv = (a[iv] + b[iv]) / 2 + s * h * (du / d);
    } else {
      if (!(OL[iu] in v) && !(OL[iv] in v)) throw bad(`Line ${lineNo + 1}: a G${this.plane} arc needs ${OL[iu]}/${OL[iv]} or R`);
      const I = v[OL[iu]] ?? 0, J = v[OL[iv]] ?? 0;
      cu = this.arcAbs ? I : a[iu] + I; cv = this.arcAbs ? J : a[iv] + J;
    }
    const r0 = Math.hypot(a[iu] - cu, a[iv] - cv), r1 = Math.hypot(b[iu] - cu, b[iv] - cv);
    if (Math.abs(r0 - r1) > tol) throw bad(`Arc radius mismatch on line ${lineNo + 1} (${r0.toFixed(4)} vs ${r1.toFixed(4)})`);
    const t0 = Math.atan2(a[iv] - cv, a[iu] - cu), t1 = Math.atan2(b[iv] - cv, b[iu] - cu);
    let sweep = t1 - t0;
    if (cw) { if (sweep >= -1e-9) sweep -= Math.PI * 2; } else if (sweep <= 1e-9) sweep += Math.PI * 2;
    const turns = Math.max(1, Math.round(v.P ?? 1));
    sweep += (cw ? -1 : 1) * Math.PI * 2 * (turns - 1);
    const rmm = Math.max(r0, r1) * this.k;
    const dth = Math.max(0.02, 2 * Math.acos(Math.max(-1, 1 - 0.005 / Math.max(rmm, 0.01))));   // 0.005 mm chord error
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / dth));
    for (let i = 1; i <= n; i++) {
      const f = i / n, t = t0 + sweep * f, r = r0 + (r1 - r0) * f;
      const w = [0, 0, 0];
      w[iu] = cu + r * Math.cos(t); w[iv] = cv + r * Math.sin(t); w[iw] = a[iw] + (b[iw] - a[iw]) * f;
      if (i === n) { w[iu] = b[iu]; w[iv] = b[iv]; }
      acts.push({ k: 'move', rapid: false, to: this.toMach(w), feed: this.feed, line: lineNo, arc: true });
    }
  }

  /** Canned cycles in G17, LinuxCNC semantics (preliminary motion, G98/G99, G91 with L repeats). */
  cannedCycle(acts, v, curW, lineNo) {
    if (this.plane !== 17) throw bad('Canned cycles are only simulated in the XY plane (G17)');
    if (!(this.feed > 0)) throw bad('Canned cycle needs an F word');
    const z0 = curW[2], reps = Math.max(1, Math.round(v.L ?? 1));
    let R, z;
    if (this.abs) { R = this.R; z = 'Z' in v ? v.Z : this._cz; this._cz = z; }
    else { R = z0 + this.R; const dz = 'Z' in v ? v.Z : this._cdz; this._cdz = dz; z = dz === undefined ? undefined : R + dz; }
    if (z === undefined) throw bad('Canned cycle needs a Z depth');
    if (R < z) throw bad(`Canned cycle R plane (${R.toFixed(4)}) is below the Z depth (${z.toFixed(4)})`);
    const clear = this.retract === 'G98' ? Math.max(z0, R) : R;
    const M = w => this.toMach(w), F = this.feed, back = this.units === 'in' ? 0.01 : 0.25;
    const rapid = w => acts.push({ k: 'move', rapid: true, to: M(w), line: lineNo });
    const feed = w => acts.push({ k: 'move', rapid: false, to: M(w), feed: F, line: lineNo });
    let x = curW[0], y = curW[1], zc = z0;
    for (let rep = 0; rep < reps; rep++) {
      if (this.abs) { x = 'X' in v ? v.X : x; y = 'Y' in v ? v.Y : y; }
      else { x += v.X ?? 0; y += v.Y ?? 0; }
      if (zc < R) { rapid([curW[0], curW[1], R]); zc = R; }   // below R: Z first
      rapid([x, y, zc]);
      rapid([x, y, R]);
      const c = this.cycle;
      if (c === 83 || c === 73) {
        const q = Math.abs(this.Q) || Math.abs(R - z);
        let d = R;
        while (d > z + 1e-6) {
          const nd = Math.max(z, d - q);
          feed([x, y, nd]);
          if (nd > z + 1e-6) {
            if (c === 83) { rapid([x, y, R]); rapid([x, y, nd + back]); }
            else rapid([x, y, nd + back]);
          }
          d = nd;
        }
      } else feed([x, y, z]);
      if ((c === 82 || c === 86 || c === 89) && this.P) acts.push({ k: 'dwell', s: this.P, line: lineNo });
      if (c === 84) {            // tap: reverse out at feed, then forward again
        if (this.P) acts.push({ k: 'dwell', s: this.P, line: lineNo });
        acts.push({ k: 'spindle', dir: -1, rpm: this.rpm, line: lineNo });
        feed([x, y, R]);
        acts.push({ k: 'spindle', dir: 1, rpm: this.rpm, line: lineNo });
      } else if (c === 85 || c === 89) feed([x, y, R]);
      else if (c === 86) { acts.push({ k: 'spindle', dir: 0, rpm: 0, line: lineNo }); rapid([x, y, clear]); acts.push({ k: 'spindle', dir: 1, rpm: this.rpm, line: lineNo }); }
      rapid([x, y, clear]);
      zc = clear;
    }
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
