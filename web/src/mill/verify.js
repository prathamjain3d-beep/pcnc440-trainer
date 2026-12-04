// Whole-program verification, the way a shop proves out a job before cutting metal.
// Runs the PathPilot (LinuxCNC) interpreter over the program with what the controller believes (work offsets,
// tool-table lengths), moves the *physical* tools (true gauge lengths) through a dexel copy of the stock, and
// reports, with line numbers: G-code errors, soft-limit over-travel, interference of cutter / holder / spindle /
// head with the vise, clamps, table and workpiece, rapids through material, cutting with the spindle stopped,
// and (with a part model) gouges into the finished part and stock left behind.
// Pure JS: runs in a Web Worker (verify.worker.js) or in node tests.
import { Interp, splitProgram, MM } from './gcode.js';
import { Stock } from './cut.js';
import { toolParts, fixtureBoxes, checkMove } from './collision.js';

export const TRAVEL = { x: 254, y: 158.75, z: 254 };       // SPEC 10 / 6.25 / 10 in
const VMAX = { x: 3429, y: 3429, z: 2794 };                // SPEC rapid, mm/min
const NOSE = 305;                                          // SPEC nose-to-table at Z home, mm
export const TOOL_CHANGE_S = 30;                           // ASSUMED manual TTS change incl. prompt
const AX = ['x', 'y', 'z'];

/** machine mm -> table-frame tip position for a physical tool definition (null = bare spindle nose) */
export const tipOf = (p, def) => [p[0] + 127, p[1] + 105.875, NOSE + p[2] - (def ? def.len : 0)];
/** table-frame point of a work-coordinate point (mm), with matched tool lengths */
export const workToTable = (w, off) => [w[0] + off[0] + 127, w[1] + off[1] + 105.875, w[2] + off[2] + NOSE];

function rapidSpeed(u) {   // mm/min along unit vector u, limited by each axis
  let v = Infinity;
  for (let i = 0; i < 3; i++) if (Math.abs(u[i]) > 1e-9) v = Math.min(v, VMAX[AX[i]] / Math.abs(u[i]));
  return v;
}

/**
 * job: { text, units, offsets, g30, toolLen:{n:mm}, tools:{n:def}, tool, tlo, tloOn, start:[x,y,z] machine mm,
 *        stock:{mat, size, fixture}, target?:{lo, hi, mask} (Float32/Uint8 on the stock grid), tol? mm, flagOutside? }
 */
export function verifyProgram(job, onProgress) {
  const issues = [], seen = new Set();
  const add = (sev, code, line, text, at) => {
    const key = code + ':' + line;
    if (seen.has(key) || issues.length >= 400) return;
    seen.add(key); issues.push({ sev, code, line, text, at });
  };
  const stock = new Stock(job.stock.mat, job.stock.size);
  stock.setup(job.stock.mat, job.stock.size, job.stock.fixture || 'vise');
  const boxes = fixtureBoxes(job.stock.size, job.stock.fixture || 'vise');
  const ctx = { offsets: JSON.parse(JSON.stringify(job.offsets)), g30: [...job.g30], toolLen: h => job.toolLen[h] ?? 0, toolInSpindle: () => job.tool };
  const ip = new Interp(ctx);
  ip.units = job.units || 'in'; ip.tlo = job.tlo || 0; ip.tloOn = !!job.tloOn;
  const parts = {};
  const partsFor = t => (parts[t] ??= toolParts(t ? job.tools[t] : null));
  const lines = splitProgram(job.text);
  const tol = job.tol ?? 0.05, T = job.target;
  const gouged = T ? new Uint8Array(stock.h.length) : null, gougeAt = new Map();
  const S = { time: 0, cutTime: 0, rapidLen: 0, feedLen: 0, toolChanges: 0, tools: [], removed: 0, lines: lines.length, executed: 0,
    wmin: [Infinity, Infinity, Infinity], wmax: [-Infinity, -Infinity, -Infinity] };
  let cur = [...job.start], tool = job.tool, spin = 0, rpm = 0, ended = false, stopped = false;
  const fmtW = (mm) => ip.units === 'in' ? (mm / MM).toFixed(4) + ' in' : mm.toFixed(3) + ' mm';

  for (let i = 0; i < lines.length && !ended; i++) {
    let acts;
    try { acts = ip.exec(lines[i], i, cur); }
    catch (e) { add('error', 'GCODE', i, `PathPilot stops here: ${e.msg || e}`); stopped = true; break; }
    S.executed = i + 1;
    for (const a of acts) {
      if (a.k === 'tool') {
        if (a.t !== 0 && !job.tools[a.t]) add('error', 'TOOL', i, `T${a.t} is not in the tool table. Add it (diameter, length) before running.`);
        if (a.t !== tool) { S.toolChanges++; S.time += TOOL_CHANGE_S; spin = 0; }
        tool = a.t;
        if (a.t && !S.tools.includes(a.t)) S.tools.push(a.t);
        if (a.t && !(job.toolLen[a.t] > 0)) add('warn', 'NOLEN', i, `T${a.t} has no measured length in the tool table. Touch it off (Touch Z) or the tip will be far lower than the controller thinks.`);
      } else if (a.k === 'spindle') { spin = a.dir; if (a.rpm) rpm = a.rpm; if (a.dir && !(rpm > 0)) add('warn', 'NORPM', i, 'Spindle started with S = 0.'); }
      else if (a.k === 'rpm') rpm = a.rpm;
      else if (a.k === 'dwell') S.time += a.s;
      else if (a.k === 'end') ended = true;
      else if (a.k === 'move') {
        const def = tool ? job.tools[tool] : null;
        // soft limits: the controller refuses a move past travel and alarms
        for (let ax = 0; ax < 3; ax++) {
          const lim = TRAVEL[AX[ax]];
          if (a.to[ax] > 0.001 || a.to[ax] < -lim - 0.001) {
            const over = a.to[ax] > 0 ? a.to[ax] : -lim - a.to[ax];
            add('error', 'LIMIT', i, `${AX[ax].toUpperCase()} over-travel: this move goes ${over.toFixed(1)} mm past the ${AX[ax].toUpperCase()} soft limit (${(lim / MM).toFixed(2)} in of travel). PathPilot alarms before moving. Check the work offset and the program extents.`, tipOf(a.to, def));
          }
        }
        const ta = tipOf(cur, def), tb = tipOf(a.to, def);
        const hit = checkMove(partsFor(tool), ta, tb, boxes, stock);
        if (hit) add('error', 'CRASH', i, `Collision: the ${hit.part} hits ${hit.what}${a.rapid ? ' during a rapid' : ''}.`, hit.at);
        if (def) {
          stock.dirty = { x0: stock.nx, y0: stock.ny, x1: -1, y1: -1 };
          const res = stock.sweep(def, ta, tb);
          S.removed += res.vol;
          if (res.vol > 0.5 && a.rapid) add('error', 'RAPID', i, `G0 rapid through material (${res.vol.toFixed(0)} mm³ in one rapid). Rapids are not controlled cuts: use G1 with a feed.`, tb);
          else if (res.vol > 0.3 && spin === 0) add('error', 'NOSPIN', i, 'Cutting with the spindle stopped. Start it (M3 S…) before the tool reaches the work.', tb);
          else if (res.vol > 0.3 && spin < 0 && def.type !== 'drill') add('warn', 'REVERSE', i, 'Cutting with the spindle in reverse (M4). Right-hand cutters only cut in M3.', tb);
          if (res.shank) add('warn', 'SHANK', i, `Depth of cut is deeper than the ${def.flute.toFixed(1)} mm flute length: the shank rubs.`, tb);
          if (res.vol > 0.3 && !ip.tloOn) add('warn', 'NOG43', i, 'Cutting with no tool length offset active (no G43). Add G43 H… after the tool change.', tb);
          if (T && stock.dirty.x1 >= 0) {
            const d = stock.dirty;
            for (let j = d.y0; j <= d.y1; j++) for (let ii = d.x0; ii <= d.x1; ii++) {
              const k = j * stock.nx + ii;
              if (!T.mask[k] || gouged[k] || stock.h[k] >= T.lo[k] - tol) continue;
              gouged[k] = 1;
              const g = gougeAt.get(i) || { cells: 0, depth: 0, at: null };
              const depth = T.lo[k] - stock.h[k];
              g.cells++; if (depth > g.depth) { g.depth = depth; g.at = [stock.x0 + ii * stock.cell, stock.y0 + j * stock.cell, stock.h[k]]; }
              gougeAt.set(i, g);
            }
          }
        }
        // time: rapids at the axis limits, feeds at F (capped by the axes); acceleration not included
        const d = [a.to[0] - cur[0], a.to[1] - cur[1], a.to[2] - cur[2]], L = Math.hypot(...d);
        if (L > 1e-9) {
          const u = d.map(x => x / L), vr = rapidSpeed(u);
          const v = a.rapid ? vr : Math.min(a.feed || vr, vr);
          S.time += L / v * 60;
          if (a.rapid) S.rapidLen += L; else { S.feedLen += L; S.cutTime += L / v * 60; }
          const w = ip.toWork(a.to);
          for (let k = 0; k < 3; k++) { S.wmin[k] = Math.min(S.wmin[k], w[k]); S.wmax[k] = Math.max(S.wmax[k], w[k]); }
        }
        cur = a.to;
      }
    }
    if (onProgress && i % 2000 === 0) onProgress(i / lines.length);
  }
  if (!ended && !stopped) add('warn', 'NOEND', lines.length - 1, 'The program has no M30 (or M2) end. PathPilot needs one to finish the program cleanly.');
  for (const [line, g] of gougeAt) add('error', 'GOUGE', line, `Gouge: this move cuts up to ${g.depth.toFixed(2)} mm into the finished part (${(g.cells * stock.cell * stock.cell).toFixed(1)} mm² of surface).`, g.at);

  // compare the final stock with the part
  let dev = null, cmp = null;
  if (T) {
    dev = new Float32Array(stock.h.length);
    cmp = { gougeArea: 0, gougeMax: 0, excessArea: 0, excessMax: 0, excessVol: 0, okArea: 0 };
    const A = stock.cell * stock.cell;
    let worst = null;
    for (let k = 0; k < dev.length; k++) {
      const inPart = T.mask[k], lo = inPart ? T.lo[k] : stock.bottom, hi = inPart ? T.hi[k] : stock.bottom;
      const h = stock.h[k];
      if (h < lo - tol) { dev[k] = h - lo; if (inPart) { cmp.gougeArea += A; cmp.gougeMax = Math.max(cmp.gougeMax, lo - h); } }
      else if (h > hi + tol && (inPart || job.flagOutside)) {
        dev[k] = h - hi; cmp.excessArea += A; cmp.excessVol += (h - hi) * A;
        if (h - hi > cmp.excessMax) { cmp.excessMax = h - hi; worst = [stock.x0 + (k % stock.nx) * stock.cell, stock.y0 + Math.floor(k / stock.nx) * stock.cell, h]; }
      } else { dev[k] = 0; if (inPart) cmp.okArea += A; }
      if (!inPart && !job.flagOutside) dev[k] = NaN;
    }
    if (cmp.excessArea > 0.5) add('warn', 'EXCESS', S.executed - 1, `Stock left on the part: ${cmp.excessArea.toFixed(0)} mm² of surface is up to ${cmp.excessMax.toFixed(2)} mm above the model (${cmp.excessVol.toFixed(0)} mm³ left). Another pass or a finishing toolpath is needed.`, worst);
  }
  issues.sort((a, b) => (a.line - b.line) || (a.sev === 'error' ? -1 : 1));
  return { issues, stats: S, h: stock.h, cut: stock.cut, dev, cmp, grid: { nx: stock.nx, ny: stock.ny, x0: stock.x0, y0: stock.y0, cell: stock.cell, top: stock.top, bottom: stock.bottom } };
}
