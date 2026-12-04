// Reading a student's own job: the PathPilot program, its tool list, and the finished part as STL.
// Pure functions (no three.js, no DOM) so they run in node tests.
import { MM } from './gcode.js';
import { TOOLS } from './cut.js';

/** STL (binary or ASCII) -> Float32Array, 9 floats per triangle. */
export function parseSTL(buf) {
  const u8 = new Uint8Array(buf);
  if (u8.length >= 84) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = dv.getUint32(80, true);
    if (84 + n * 50 === u8.length) {
      const out = new Float32Array(n * 9);
      for (let t = 0; t < n; t++) for (let v = 0; v < 9; v++) out[t * 9 + v] = dv.getFloat32(84 + t * 50 + 12 + v * 4, true);
      return out;
    }
  }
  const txt = new TextDecoder().decode(u8), a = [];
  for (const m of txt.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) a.push(+m[1], +m[2], +m[3]);
  if (!a.length || a.length % 9 || a.some(v => !Number.isFinite(v))) throw new Error('This file is not a readable STL (binary or ASCII).');
  return Float32Array.from(a);
}

/** Units the program starts in: the first G20/G21 outside comments (PathPilot powers up in G20). */
export function programUnits(text) {
  for (const raw of text.split(/\r?\n/)) {
    const c = raw.replace(/\(.*?\)/g, '').replace(/;.*/, '').toUpperCase();
    const m = c.match(/G\s*0*(20|21)(?![\d.])/);
    if (m) return m[1] === '21' ? 'mm' : 'in';
  }
  return 'in';
}

/**
 * Tool list from the program. CAM posts for PathPilot (Fusion, Mastercam, SprutCAM...) write a header comment
 * per tool such as "(T1 D=0.375 CR=0. - ZMIN=-0.25 - flat end mill)". Returns diameters in mm.
 */
export function parseTools(text) {
  const units = programUnits(text), k = units === 'in' ? MM : 1;
  const tools = {}, used = [];
  for (const raw of text.split(/\r?\n/)) {
    for (const m of raw.matchAll(/\(([^)]*)\)/g)) {
      const t = m[1].match(/^\s*T(\d+)\b(.*)$/i); if (!t) continue;
      const d = t[2].match(/\bD\s*=\s*([\d.]+)/i); if (!d) continue;
      const rest = t[2];
      tools[+t[1]] ??= {
        dia: Math.round(+d[1] * k * 1e4) / 1e4,
        type: /ball/i.test(rest) ? 'ball' : /drill|spot|center|chamfer|countersink|tap/i.test(rest) ? 'drill' : 'flat',
        desc: m[1].trim(),
      };
    }
    const code = raw.replace(/\(.*?\)/g, '').replace(/;.*/, '').toUpperCase();
    for (const m of code.matchAll(/T\s*(\d+)/g)) if (!used.includes(+m[1])) used.push(+m[1]);
  }
  return { units, tools, used };
}

/**
 * A tool definition for number n. The trainer's library is used when the number and diameter match; otherwise
 * the geometry is estimated from the diameter and flagged `assumed` so the student measures and corrects it.
 */
export function toolDefaults(n, info) {
  const b = TOOLS[n];
  if (b && (!info || Math.abs(b.dia - info.dia) < 0.05)) return { ...b };
  const dia = info?.dia ?? 6.35, type = info?.type ?? 'flat';
  const flute = +(dia * 2.5).toFixed(1), stick = +(flute + Math.max(4, dia * 0.6)).toFixed(1);
  return {
    n, name: info?.desc || `T${n} ${type} Ø${dia.toFixed(2)} mm`, type, dia, flutes: type === 'drill' ? 2 : dia < 5 ? 2 : 3,
    flute, stick, len: +(stick + 50).toFixed(1), E: 600e3, sMax: 2000, holder: Math.max(25.4, dia + 10), assumed: true,
  };
}

/**
 * Place STL triangles in the table frame. mode 'fit': centre the part on the stock and put its top at the stock
 * top. mode 'origin': the model origin is the program zero (G54), so table = work + offset.
 */
export function placePart(tri, { units = 'mm', mode = 'fit' }, stock, g54) {
  const s = units === 'in' ? MM : 1, out = new Float32Array(tri.length);
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i += 3) for (let a = 0; a < 3; a++) { const v = tri[i + a] * s; mn[a] = Math.min(mn[a], v); mx[a] = Math.max(mx[a], v); }
  const t = mode === 'origin'
    ? [g54[0] + 127, g54[1] + 105.875, g54[2] + 305]
    : [stock.x0 + stock.size[0] / 2 - (mn[0] + mx[0]) / 2, stock.y0 + stock.size[1] / 2 - (mn[1] + mx[1]) / 2, stock.top - mx[2]];
  for (let i = 0; i < tri.length; i += 3) for (let a = 0; a < 3; a++) out[i + a] = tri[i + a] * s + t[a];
  return { tri: out, size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]] };
}

/** Highest triangle surface over each grid point (shifted by dx, dy). -Infinity where nothing is above. */
export function rasterTop(tri, g, dx = 0, dy = 0) {
  const { nx, ny, x0, y0, cell: c } = g, H = new Float32Array(nx * ny).fill(-Infinity);
  for (let t = 0; t < tri.length; t += 9) {
    const ax = tri[t], ay = tri[t + 1], az = tri[t + 2], bx = tri[t + 3], by = tri[t + 4], bz = tri[t + 5], cx = tri[t + 6], cy = tri[t + 7], cz = tri[t + 8];
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-10) continue;                 // vertical facet: no top area
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - dx - x0) / c - 1e-9)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - dx - x0) / c + 1e-9));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - dy - y0) / c - 1e-9)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - dy - y0) / c + 1e-9));
    for (let j = j0; j <= j1; j++) {
      const py = y0 + j * c + dy;
      for (let i = i0; i <= i1; i++) {
        const px = x0 + i * c + dx;
        const w1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den, w2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den, w3 = 1 - w1 - w2;
        if (w1 < -1e-7 || w2 < -1e-7 || w3 < -1e-7) continue;
        const z = w1 * az + w2 * bz + w3 * cz, k = j * nx + i;
        if (z > H[k]) H[k] = z;
      }
    }
  }
  return H;
}

/**
 * The comparison target on the stock grid. The part's top surface is sampled at each cell centre and at +/- tol
 * in X and Y, so a wall that passes within tol of a cell centre is neither a gouge nor stock left on.
 * lo/hi: lowest/highest acceptable stock surface; mask: the part is under this cell centre.
 */
export function buildTarget(tri, g, tol = 0.05) {
  const n = g.nx * g.ny, lo = new Float32Array(n), hi = new Float32Array(n), mask = new Uint8Array(n);
  const S = [[0, 0], [tol, 0], [-tol, 0], [0, tol], [0, -tol]].map(([dx, dy]) => rasterTop(tri, g, dx, dy));
  for (let k = 0; k < n; k++) {
    mask[k] = S[0][k] > -Infinity ? 1 : 0;
    let a = Infinity, b = -Infinity;
    for (const H of S) { const v = H[k] > -Infinity ? H[k] : g.bottom; if (v < a) a = v; if (v > b) b = v; }
    lo[k] = a; hi[k] = b;
  }
  return { lo, hi, mask, tol };
}
