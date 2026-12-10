// Tormach PCNC 440 machine model: power chain, referencing, motion planner,
// spindle drive, program execution, offsets, alarms and machine thermals.
// Numbers marked SPEC come from the PCNC 440 spec sheet / operator's manual
// (UM10372). Numbers marked ASSUMED are engineering estimates.

import { Interp, splitProgram, MM } from './gcode.js';
import { Stock, TOOLS, cuttingLoad } from './cut.js';
import { toolParts, fixtureBoxes, checkMove } from './collision.js';

export const SPEC = {
  travel: { x: 254, y: 158.75, z: 254 },                 // SPEC 10 / 6.25 / 10 in
  vmax: { x: 3429, y: 3429, z: 2794 },                   // SPEC 135 / 135 / 110 IPM (mm/min)
  accel: { x: 381, y: 381, z: 381 },                     // SPEC 15 in/s^2 all axes (Tormach Machine Kinematics page)
  noseToTableMax: 305,                                    // SPEC 12 in
  spindlePowerW: 560,                                     // SPEC 0.75 hp
  ranges: { LO: [300, 4500], HI: [650, 10000] },          // SPEC manual 4.4.2
  baseRpm: { LO: 2250, HI: 5000 },                        // ASSUMED constant-torque corner
  spindleJ: 0.004,                                        // ASSUMED kg m^2 (spindle+pulleys+rotor)
  homeFeed: 1500,                                         // ASSUMED mm/min
  resolution: 0.00254,                                    // SPEC 0.0001 in
};

// Physical position at power-up = the pose in the CAD model (table centred, head 45 mm below top).
const CAD_POSE = { x: -127, y: -79.375, z: -45 };
const AX = ['x', 'y', 'z'];

export class Mill {
  constructor() {
    this.events = [];
    this.tools = JSON.parse(JSON.stringify(TOOLS));
    this.toolLen = { 0: 0 };
    for (const t of Object.values(this.tools)) this.toolLen[t.n] = 0; // unmeasured until Touch Z
    this.stock = new Stock('pine');
    this.hardReset();
  }

  hardReset() {
    this.disconnect = false; this.estop = true; this.drives = false; this.ok = false; this.needReset = true;
    this.pos = { ...CAD_POSE }; this.vel = { x: 0, y: 0, z: 0 };
    // phys = where the iron actually is; pos = what the controller commanded (open-loop steppers)
    this.phys = { ...CAD_POSE }; this.motorOmega = 0; this.coolantFlow = false; this.lubeTank = 1; this.wayOil = 1;
    this.refd = { x: false, y: false, z: false };
    this.homing = null;
    this.offsets = { G54: [0, 0, 0], G55: [0, 0, 0], G56: [0, 0, 0], G57: [0, 0, 0], G58: [0, 0, 0], G59: [0, 0, 0] };
    this.g30 = [-20, -5, 0];
    this.tool = 0; this.toolBroken = false;
    this.tloOn = false; this.tlo = 0;
    this.range = 'HI'; this.rpmCmd = 0; this.rpmSet = 0; this.rpm = 0; this.spinDir = 0; this.omega = 0;
    this.coolant = false;
    this.feedOv = 1; this.rpmOv = 1; this.maxvel = 1; this.jogPct = 0.4;
    this.alarm = null; this.dwell = 0; this.msg = null;
    this.prog = null; this.mode = 'idle'; // idle | jog | mdi | run | hold | wait-tool | wait-spindle | paused
    this.queue = []; this.seg = null;
    this.load = this.emptyLoad();
    // cutting history: without this a reset mid-cut keeps the old removal rate, and the next step
    // computes cutting force at 0 RPM (instant "tool broke" / "stall" on the next program)
    this.mrrAvg = 0; this.depthHold = 0; this.carryV = 0; this.heat = null; this.toolHeat = 0;
    this.temps = { spindle: 22, motor: 22, mx: 22, my: 22, mz: 22, tool: 22, drive: 22 };
    this.t = 0; this.cutTime = 0;
    this.interp = new Interp(this.ctx());
  }
  emptyLoad() { return { Pc: 0, mrr: 0, hm: 0, fz: 0, Fc: 0, defl: 0, stress: 0, loadPct: 0, vc: 0, rub: 0, cutting: false, ae: 0, depth: 0 }; }
  ctx() {
    return {
      offsets: this.offsets, g30: this.g30,
      toolLen: h => this.toolLen[h] ?? 0,
      toolInSpindle: () => this.tool,
    };
  }
  emit(type, data = {}) { this.events.push({ type, t: this.t, ...data }); }
  drain() { const e = this.events; this.events = []; return e; }
  get units() { return this.interp ? this.interp.units : 'in'; }
  get state() {
    this.elec?.evaluate(this);   // circuit state is derived from switches, never stale
    if (!this.disconnect) return 'OFF';
    if (this.estop) return 'ESTOP';
    if (!this.drives || (this.elec && !this.elec.st.v48)) return 'NO DRIVES';
    if (this.alarm) return 'ALARM';
    if (this.needReset) return 'RESET';
    return 'READY';
  }
  ready() { return this.state === 'READY'; }
  /** Teleport (lesson setup): commanded and physical position agree. */
  place(p) { this.pos = { ...p }; this.phys = { ...p }; }

  // ---- power chain (manual 3.4 / 3.5) ---------------------------------------
  setDisconnect(on) {
    if (this.disconnect === on) return;
    this.disconnect = on;
    if (!on) { this.drives = false; this.stopAll('Main disconnect off'); this.unref(); }
    this.emit('disconnect', { on });
  }
  pressEStop() {
    if (this.estop) return;
    this.estop = true; this.drives = false; this.needReset = true;
    this.stopAll('E-stop'); this.unref();
    this.emit('estop', { pressed: true });
  }
  releaseEStop() { if (!this.estop) return; this.estop = false; this.emit('estop', { pressed: false }); }
  pressStart() {
    if (!this.disconnect) return this.warn('No power. Turn the Main Disconnect on.');
    if (this.estop) return this.warn('Start does nothing while the E-stop is pressed in. Twist it to release first.');
    if (this.drives) return;
    this.elec?.evaluate(this);
    if (this.elec && !this.elec.st.f3) return this.warn('Start pressed, but nothing happens: the C1 contactor does not pull in.');
    this.drives = true; this.needReset = true;
    this.emit('start');
  }
  clickReset() {
    if (this.state === 'OFF' || this.state === 'ESTOP') return this.warn('Reset needs power and a released E-stop.');
    if (!this.drives) return this.warn('Press the green Start button on the operator box first.');
    this.elec?.evaluate(this);
    if (this.elec && !this.elec.st.v48) return this.warn('Reset failed: no 48 VDC to the drives.');
    if (this.elec && !this.elec.st.comm) return this.warn('Reset failed: PathPilot cannot communicate with the MX3660 controller.');
    this.alarm = null; this.needReset = false;
    this.mode = 'idle'; this.queue = []; this.seg = null;
    if (this.prog) { this.prog.running = false; }
    this.emit('reset');
  }
  warn(text) { this.msg = text; this.emit('warn', { text }); return false; }
  fault(code, text) {
    this.alarm = { code, text };
    this.stopAll(text);
    this.needReset = true;
    this.emit('alarm', { code, text });
  }
  stopAll() {
    this.queue = []; this.seg = null; this.homing = null;
    this.vel = { x: 0, y: 0, z: 0 };
    this.spinDir = 0; this.rpmCmd = 0;
    this.coolant = false;
    if (this.prog) this.prog.running = false;
    this.mode = 'idle';
  }
  unref() { if (this.refd.x || this.refd.y || this.refd.z) this.emit('deref'); this.refd = { x: false, y: false, z: false }; }

  pumpOiler() { if (this.lubeTank <= 0.02) return this.warn('Lube reservoir empty: fill with way oil.'); this.lubeTank = Math.max(0, this.lubeTank - 0.01); this.wayOil = 1; this.emit('oil'); }
  // ---- referencing (manual 4.2.1 / 5.1.1) -----------------------------------
  ref(axis) {
    if (!this.ready()) return this.warn('Machine is not ready. Power on and click Reset first.');
    if (this.mode === 'run') return this.warn('Cannot reference while a program runs.');
    const zFirst = axis !== 'z' && !this.refd.z && !(this.homing && this.homing.includes('z'));
    this.homing = this.homing || [];
    if (!this.homing.includes(axis)) this.homing.push(axis);
    this.mode = 'jog';
    this.emit('refStart', { axis, zFirst });
  }

  // ---- coordinates ----------------------------------------------------------
  workPos() { return this.interp.toWork([this.pos.x, this.pos.y, this.pos.z]); }
  tipTable(p = this.phys) {
    const L = this.toolLen[this.tool] ?? 0;
    const tl = this.tool ? this.tools[this.tool].len : 0;
    return [p.x + 127, p.y + 79.375 + 26.5, SPEC.noseToTableMax + p.z - tl, L];
  }
  noseHeight(p = this.pos) { return SPEC.noseToTableMax + p.z; }

  // ---- jogging (manual 4.3) -------------------------------------------------
  jog(axis, dir, step) {
    if (!this.ready()) return this.warn('Machine is not ready. Power on and click Reset first.');
    if (['run', 'hold', 'wait-tool', 'wait-spindle'].includes(this.mode)) return this.warn('Jogging is not permitted during G-code program execution.');
    const to = [this.pos.x, this.pos.y, this.pos.z];
    const i = AX.indexOf(axis);
    const dist = step ?? 1e3;
    to[i] += dir * dist;
    if (this.refd[axis]) to[i] = Math.min(0, Math.max(-SPEC.travel[axis], to[i]));
    const f = SPEC.vmax[axis] * (step ? Math.min(1, this.jogPct * 2) : this.jogPct);
    this.queue = [{ k: 'move', rapid: false, to, feed: f, jog: true }];
    this.seg = null; this.mode = 'jog';
    this.emit('jog', { axis, dir });
  }
  jogStop() { if (this.mode === 'jog' && !this.homing) { this.queue = []; if (this.seg) this.seg.stop = true; } }

  // ---- spindle (manual 4.4) -------------------------------------------------
  setRange(r) {
    if (this.rpm > 1) return this.warn('Stop the spindle before changing the belt range.');
    this.range = r; this.emit('range', { range: r });
  }
  setRpm(rpm) { this.rpmSet = rpm; if (this.spinDir) this.rpmCmd = rpm; this.emit('rpmSet', { rpm }); }
  spindleFwd() {
    if (!this.ready()) return this.warn('Machine is not ready.');
    if (this.toolBroken) return this.warn('The tool is broken. Change the tool first.');
    this.spinDir = 1; this.rpmCmd = this.rpmSet;
    this.emit('spindle', { on: true, rpm: this.rpmSet });
  }
  spindleStop() { this.spinDir = 0; this.rpmCmd = 0; this.emit('spindle', { on: false }); }
  clampedRpm() {
    const [lo, hi] = SPEC.ranges[this.range];
    const r = this.rpmCmd * this.rpmOv;
    return r <= 0 ? 0 : Math.min(hi, Math.max(lo, r));
  }
  availTorque() {
    // constant torque below the corner speed, constant power above
    return SPEC.spindlePowerW / (SPEC.baseRpm[this.range] * Math.PI / 30);
  }
  availPower(rpm) { return Math.min(SPEC.spindlePowerW, this.availTorque() * rpm * Math.PI / 30); }

  // ---- tools and offsets (manual 5.1.4 - 5.1.7) ----------------------------
  changeTool(t) {
    if (this.rpm > 1) return this.warn('Stop the spindle before changing tools.');
    if (t !== 0 && !this.tools[t]) return this.warn(`Tool ${t} is not in the tool table.`);
    this.tool = t; this.toolBroken = false;
    this.tlo = this.toolLen[t] ?? 0; this.tloOn = true;
    this.interp.tlo = this.tlo; this.interp.tloOn = true;
    this.emit('tool', { t, len: this.tlo });
    return true;
  }
  zeroAxis(axis, value = 0) {
    if (!this.ready()) return this.warn('Machine is not ready.');
    const i = AX.indexOf(axis);
    const k = this.units === 'in' ? MM : 1;
    const o = this.offsets[this.interp.wcs];
    const tl = axis === 'z' && this.interp.tloOn ? this.interp.tlo : 0;
    o[i] = this.pos[axis] - tl - value * k;
    this.emit('zero', { axis, value, tool: this.tool, gap: this.gap() });
  }
  touchZ(value = 0) {
    if (!this.ready()) return this.warn('Machine is not ready.');
    if (!this.tool) return this.warn('Touch Z measures the tool in the spindle. Load a tool with M6 G43 first.');
    const k = this.units === 'in' ? MM : 1;
    const L = this.pos.z - this.offsets[this.interp.wcs][2] - value * k;
    this.toolLen[this.tool] = L;
    this.tlo = L; this.interp.tlo = L; this.interp.tloOn = true;
    this.emit('touch', { tool: this.tool, len: L, gap: this.gap() });
  }
  /** Gap between the lowest point (tool tip or spindle nose) and the stock top, mm. */
  gap() {
    const [x, y, z] = this.tipTable();
    const s = this.stock;
    const ix = Math.round((x - s.x0) / s.cell), iy = Math.round((y - s.y0) / s.cell);
    if (ix < 0 || iy < 0 || ix >= s.nx || iy >= s.ny) return null;
    return z - s.h[iy * s.nx + ix];
  }

  // ---- program execution (manual 5.1.8) -------------------------------------
  loadProgram(text, name = 'program.ngc') {
    this.prog = { name, lines: splitProgram(text), pc: 0, line: -1, running: false, done: false };
    this.emit('load', { name, lines: this.prog.lines.length });
  }
  cycleStart() {
    if (!this.ready()) return this.warn('Machine is not ready. Clear alarms with Reset.');
    if (!this.prog) return this.warn('No program loaded.');
    if (!(this.refd.x && this.refd.y && this.refd.z)) return this.warn('Reference the mill (Ref Z, Ref X, Ref Y) before running a program.');
    if (this.mode === 'wait-tool') {
      this.changeTool(this.prog.wantTool);
      this.mode = 'run'; this.prog.running = true;
      this.emit('cycleStart', { resume: true });
      return;
    }
    if (this.mode === 'hold' || this.mode === 'paused') { this.mode = 'run'; this.prog.running = true; this.emit('cycleStart', { resume: true }); return; }
    if (this.prog.done || !this.prog.running) {
      this.prog.pc = 0; this.prog.done = false; this.interp.reset();
      this.interp.tlo = this.tlo; this.interp.tloOn = this.tloOn;
    }
    this.prog.running = true; this.mode = 'run'; this.queue = []; this.seg = null;
    this.emit('cycleStart', { resume: false });
  }
  feedHold() { if (this.mode === 'run') { this.mode = 'hold'; this.emit('feedhold'); } }
  stopProgram() {
    this.queue = []; this.seg = null; this.mode = 'idle';
    this.spinDir = 0; this.rpmCmd = 0; this.coolant = false;
    if (this.prog) { this.prog.running = false; this.prog.pc = 0; }
    this.emit('stop');
  }
  mdi(text) {
    if (!this.ready()) return this.warn('Machine is not ready.');
    if (this.mode === 'run') return this.warn('Program running.');
    try {
      const acts = this.interp.exec(text, -1, this.planEnd());
      this.queue.push(...acts); this.mode = 'mdi'; this.emit('mdi', { text });
    } catch (e) { this.warn(e.msg || String(e)); }
  }
  /** Where the machine will be once everything already queued has executed. */
  planEnd() {
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].k === 'move') return this.queue[i].to;
    return this.seg ? this.seg.to : [this.pos.x, this.pos.y, this.pos.z];
  }
  fill() {
    // keep ~40 actions of lookahead from the program
    const p = this.prog;
    while (p && p.running && this.queue.length < 40 && p.pc < p.lines.length) {
      const cur = this.planEnd();
      try {
        const acts = this.interp.exec(p.lines[p.pc], p.pc, cur);
        for (const a of acts) a.line ??= p.pc;
        if (!acts.length) this.queue.push({ k: 'line', line: p.pc });
        this.queue.push(...acts);
      } catch (e) {
        this.fault('GCODE', `Line ${p.pc + 1}: ${e.msg || e}`);
        return;
      }
      p.pc++;
      if (this.queue.some(a => a.k === 'end' || a.k === 'tool' || a.k === 'pause')) break;
    }
    if (p && p.running && p.pc >= p.lines.length && !this.queue.length && !this.seg) {
      p.running = false; p.done = true; this.mode = 'idle'; this.emit('programEnd', { name: p.name });
    }
  }

  // ---- motion planner -------------------------------------------------------
  segLimits(u) {
    let v = Infinity, a = Infinity;
    for (let i = 0; i < 3; i++) {
      const c = Math.abs(u[i]);
      if (c > 1e-9) { v = Math.min(v, SPEC.vmax[AX[i]] / 60 / c); a = Math.min(a, SPEC.accel[AX[i]] / c); }
    }
    return { v, a };
  }
  startSeg(act) {
    const from = [this.pos.x, this.pos.y, this.pos.z];
    const d = act.to.map((t, i) => t - from[i]);
    const L = Math.hypot(...d);
    if (L < 1e-6) return null;
    const u = d.map(x => x / L);
    // soft limits once referenced
    for (let i = 0; i < 3; i++) {
      const ax = AX[i];
      if (this.refd[ax] && !act.jog && (act.to[i] > 0.001 || act.to[i] < -SPEC.travel[ax] - 0.001)) {
        this.fault('SOFTLIMIT', `Move to ${ax.toUpperCase()} ${(act.to[i] / (this.units === 'in' ? MM : 1)).toFixed(4)} exceeds the ${ax.toUpperCase()} soft limit`);
        return null;
      }
    }
    const lim = this.segLimits(u);
    const vProg = act.rapid ? lim.v : Math.min(lim.v, (act.feed || 0) / 60 * (act.jog ? 1 : this.feedOv));
    // junction speed with the next queued move
    let vEnd = 0;
    const nx = this.queue.find(q => q.k === 'move');
    const nxIdx = this.queue.indexOf(nx);
    const blocking = this.queue.slice(0, nxIdx < 0 ? 0 : nxIdx).some(q => q.k !== 'line' && q.k !== 'rpm');
    if (nx && !blocking && !act.jog && !(this.mode === 'mdi')) {
      const d2 = nx.to.map((t, i) => t - act.to[i]); const L2 = Math.hypot(...d2);
      if (L2 > 1e-6) {
        const u2 = d2.map(x => x / L2);
        const cos = u[0] * u2[0] + u[1] * u2[1] + u[2] * u2[2];
        const v2 = nx.rapid ? this.segLimits(u2).v : Math.min(this.segLimits(u2).v, (nx.feed || 0) / 60 * this.feedOv);
        if (cos > 0) vEnd = Math.min(vProg, v2, Math.sqrt(2 * lim.a * L2)) * Math.pow(cos, 2);
      }
    }
    const v0 = Math.min(this.carryV || 0, vProg); this.carryV = 0;
    return { ...act, from, u, L, s: 0, v: v0, vmax: vProg, vEnd, a: lim.a };
  }

  // ---- main step ------------------------------------------------------------
  step(dt) {
    this.t += dt;
    const sub = Math.max(1, Math.ceil(dt / 0.002));
    const h = dt / sub;
    if (this.elec) this.elec.evaluate(this);
    if (this.elec?.st.limitOpen && this.drives && !this.needReset && !this.alarm) this.fault('LIMIT', 'Limit input open: the X/Y/Z limit-switch chain reads tripped. Check switches LS1-LS3 and their wiring.');
    const before = [this.phys.x, this.phys.y, this.phys.z];
    const cmd0 = { ...this.pos };
    for (let i = 0; i < sub; i++) this.stepMotion(h);
    for (const ax of AX) {
      const d = this.pos[ax] - cmd0[ax];
      if (!this.elec?.axisStalled(ax)) this.phys[ax] += d;   // a dead phase: motor holds, table stays, DRO still counts
    }
    // way lubrication: oil film wears off with travel; the one-shot pump restores it
    this.wayOil = Math.max(0, this.wayOil - (Math.abs(this.vel.x) + Math.abs(this.vel.y) + Math.abs(this.vel.z)) / 60 * dt / 60000);
    this.coolantFlow = this.coolant && (!this.elec || this.elec.st.coolOut);
    this.stepSpindle(dt);
    this.stepCut(before, dt);
    this.stepThermal(dt);
  }

  stepMotion(h) {
    if (this.homing && this.ready()) return this.stepHoming(h);
    if (!this.ready()) { this.vel = { x: 0, y: 0, z: 0 }; return; }
    if (this.mode === 'run' || this.mode === 'hold') this.fill();
    // action dispatcher
    if (this.dwell > 0) { this.dwell -= h; this.vel = { x: 0, y: 0, z: 0 }; return; }
    if (this.mode === 'wait-spindle') {
      if (this.rpm >= 0.9 * this.clampedRpm() || !this.spinDir) this.mode = 'run'; else { this.vel = { x: 0, y: 0, z: 0 }; return; }
    }
    let guard = 0;
    while (!this.seg && this.queue.length && guard++ < 50) {
      if (this.mode === 'hold' || this.mode === 'wait-tool' || this.mode === 'paused' || this.dwell > 0) break;
      const a = this.queue[0];
      if (a.k === 'move') {
        if (this.maxvel <= 0.001 && !a.jog) break;
        this.queue.shift();
        if (this.prog && a.line >= 0) this.prog.line = a.line;
        this.seg = this.startSeg(a);
        if (!this.seg && !this.ready()) return;
      } else {
        this.queue.shift();
        if (this.prog && a.line >= 0 && a.line !== undefined) this.prog.line = a.line;
        this.doAction(a);
      }
    }
    const s = this.seg;
    if (!s) { this.vel = { x: 0, y: 0, z: 0 }; if (this.mode === 'jog' || this.mode === 'mdi') { if (!this.queue.length) this.mode = 'idle'; } return; }
    const holding = this.mode === 'hold' || s.stop || (this.maxvel <= 0.001 && !s.jog);
    const vTop = holding ? 0 : s.vmax * (s.jog ? 1 : Math.max(this.maxvel, 0));
    const rem = s.L - s.s;
    const vStopAllowed = Math.sqrt(Math.max(0, s.vEnd * s.vEnd + 2 * s.a * rem));
    let v = s.v;
    const target = Math.min(vTop, vStopAllowed);
    if (v < target) v = Math.min(target, v + s.a * h); else v = Math.max(target, v - s.a * h);
    if (holding && v <= 1e-6) { s.v = 0; this.vel = { x: 0, y: 0, z: 0 }; if (s.stop) { this.seg = null; } return; }
    let ds = v * h;
    if (ds <= 0 && !holding) ds = Math.min(rem, 1e-4);
    s.s += ds; s.v = v;
    if (s.s >= s.L - 1e-9) {
      this.pos = { x: s.to[0], y: s.to[1], z: s.to[2] };
      this.seg = null;
      this.carryV = s.vEnd;
    } else {
      this.pos = { x: s.from[0] + s.u[0] * s.s, y: s.from[1] + s.u[1] * s.s, z: s.from[2] + s.u[2] * s.s };
    }
    this.vel = { x: s.u[0] * v * 60, y: s.u[1] * v * 60, z: s.u[2] * v * 60 };
    // hard limit switches when not referenced
    for (const ax of AX) {
      if (this.pos[ax] > 0.5 || this.pos[ax] < -SPEC.travel[ax] - 0.5) {
        this.pos[ax] = Math.min(0.5, Math.max(-SPEC.travel[ax] - 0.5, this.pos[ax]));
        this.fault('LIMIT', `${ax.toUpperCase()} limit switch tripped. Reset, jog off the switch, then reference.`);
        this.unref();
        return;
      }
      if (this.refd[ax] && s.jog) this.pos[ax] = Math.min(0, Math.max(-SPEC.travel[ax], this.pos[ax]));
    }
  }

  stepHoming(h) {
    const ax = this.homing[0];
    const v = SPEC.homeFeed / 60;
    if (this.pos[ax] < 0) {
      this.pos[ax] = Math.min(0, this.pos[ax] + v * h);
      this.vel = { x: 0, y: 0, z: 0 }; this.vel[ax] = SPEC.homeFeed;
    } else {
      this.refd[ax] = true; this.pos[ax] = 0; this.phys[ax] = 0; // the home switch is physical: position is true again
      this.homing.shift();
      this.emit('ref', { axis: ax });
      if (!this.homing.length) { this.homing = null; this.mode = 'idle'; this.vel = { x: 0, y: 0, z: 0 }; }
    }
    // the head descending onto the stock while homing X/Y is impossible (Z goes up), but X/Y moving
    // with the tool down can drag through the vise — handled in stepCut.
  }

  doAction(a) {
    switch (a.k) {
      case 'spindle':
        if (a.dir === 0) this.spindleStop();
        else { if (a.rpm) this.rpmSet = a.rpm; this.spindleFwd(); if (a.dir < 0 && this.spinDir) this.spinDir = -1; if (this.mode === 'run') this.mode = 'wait-spindle'; }
        break;
      case 'rpm': this.rpmSet = a.rpm; if (this.spinDir) this.rpmCmd = a.rpm; break;
      case 'coolant': this.coolant = a.on; this.emit('coolant', { on: a.on }); break;
      case 'tool':
        if (this.tool === a.t) break;
        if (this.mode !== 'run') { this.spindleStop(); this.omega = 0; this.rpm = 0; this.changeTool(a.t); break; }
        this.spindleStop();
        this.prog.wantTool = a.t; this.mode = 'wait-tool';
        this.emit('toolRequest', { t: a.t });
        break;
      case 'g43': this.tloOn = a.h !== null; this.tlo = a.h !== null ? (this.toolLen[a.h] ?? 0) : 0; break;
      case 'dwell': this.dwell = a.s; break;
      case 'pause': this.mode = 'paused'; this.emit('pause', { why: a.why }); break;
      case 'end':
        this.spindleStop(); this.coolant = false;
        if (this.prog) { this.prog.running = false; this.prog.done = true; }
        this.mode = 'idle'; this.queue = [];
        this.emit('programEnd', { name: this.prog?.name });
        break;
    }
  }

  stepSpindle(dt) {
    const target = this.spinDir ? this.clampedRpm() * Math.PI / 30 : 0;
    const es = this.elec?.st;
    const drivePowered = !es || (es.bldcPower && es.halls);
    let Tmax = this.ready() && drivePowered ? this.availTorque() : 0;
    // motor-side speed (for the belt drive); spindle-equivalent units
    const ratio = this.range === 'HI' ? 59 / 88 : 88 / 59;
    if (this.beltBroken) {   // motor free-runs, spindle coasts down
      this.motorOmega = (drivePowered && this.ready() ? target : 0) * ratio;
      Tmax = 0;
    } else this.motorOmega = this.omega * ratio;
    const w = this.omega;
    // drive: speed loop with torque limit and constant-power ceiling above the corner speed
    let Td = Math.max(-Tmax, Math.min(Tmax, (target - w) * 0.08));
    const pmax = SPEC.spindlePowerW;
    if (w > 1 && Td * w > pmax) Td = pmax / w;
    if (!this.ready() && w > 0) Td = -Tmax * 0.6; // dynamic braking
    const Tcut = this.load.cutting ? (this.load.Pc + this.load.rub) / Math.max(w, 5) : 0;
    const Tfric = 0.02 + 0.00002 * w;
    let dw = (Td - Tcut - (w > 0 ? Tfric : 0)) / SPEC.spindleJ * dt;
    this.omega = Math.max(0, w + dw);
    if ((target === 0 || Tmax === 0) && this.omega < 2) this.omega = 0;
    this.rpm = this.omega * 30 / Math.PI;
    this.spinAngle = ((this.spinAngle || 0) + this.omega * dt) % (Math.PI * 2);
    // overload / stall detection
    const cmd = this.clampedRpm();
    if (this.spinDir && this.load.cutting && cmd > 0 && this.rpm < 0.55 * cmd) {
      this.stallT = (this.stallT || 0) + dt;
      if (this.stallT > 0.35 || this.rpm < 0.25 * cmd) this.fault('STALL', 'Spindle stalled: the cut needs more torque than the 0.75 hp spindle can give. Reduce feed, depth of cut, or use the LO belt range.');
    } else this.stallT = 0;
  }

  stepCut(before, dt) {
    const L = this.load;
    const tool = this.tools[this.tool];
    const a = this.tipTable({ x: before[0], y: before[1], z: before[2] });
    const b = this.tipTable();
    const s = this.stock;
    L.cutting = false; L.mrr = 0;
    // interference: cutter, holder, spindle nose, cartridge and head against the fixture, table and workpiece
    if (this.ready() && !this.toolBroken) {
      const fk = s.size.join() + s.fixture;
      if (this._fk !== fk) { this._fk = fk; this._boxes = fixtureBoxes(s.size, s.fixture); }
      if (this._pk !== this.tool) { this._pk = this.tool; this._parts = toolParts(tool || null); }
      const hit = checkMove(this._parts, a, b, this._boxes, s, 2);
      if (hit) { this._hitAt = hit.at; this.crash(hit.what, hit.part); return; }
    }
    if (!tool) {
      // empty spindle nose touching the stock
      if (b[2] < s.top - 0.05 && s.insideFootprint(b[0], b[1], 20)) {
        const g = this.gap();
        if (g !== null && g < -0.05) this.crash('the stock (spindle nose)');
      }
      L.Pc = 0; L.loadPct = 0;
      return;
    }
    if (this.toolBroken) return;
    const seg = this.seg;
    const res = s.sweep(tool, a, b);
    if (res.vol > 0) {
      const rapid = seg && seg.rapid;
      if (rapid && res.vol > 2) return this.crash('the stock during a RAPID (G0) move');
      if (this.spinDir === 0 && this.rpm < 30 && res.vol > 0.3) return this.crash('the stock with the spindle stopped');
      if (res.holder) return this.crash('the stock (tool holder / collet)');
      if (res.shank) this.warnOnce('shank', 'Depth of cut is deeper than the flutes: the shank is rubbing.');
      this.depthHold = res.depth;
    }
    // The 0.5 mm dexel grid removes material in bursts at slow feeds; average the
    // removal rate over ~0.12 s so load, force and heat are continuous.
    this.mrrAvg = (this.mrrAvg || 0) + (res.vol / dt - (this.mrrAvg || 0)) * Math.min(1, dt / 0.12);
    const engaged = this.mrrAvg > 0.5;
    if (engaged) {
      L.cutting = true; this.cutTime += dt;
      const vf = Math.hypot(this.vel.x, this.vel.y);
      const c = cuttingLoad(s.mat, tool, { mrr: this.mrrAvg, depth: this.depthHold || 0.1, vf, vz: this.vel.z, rpm: this.rpm });
      const k = Math.min(1, dt * 15);
      for (const key of ['Pc', 'hm', 'fz', 'Fc', 'defl', 'stress', 'vc', 'rub', 'ae']) L[key] += (c[key] - L[key]) * k;
      L.mrr = this.mrrAvg; L.depth = this.depthHold || 0;
      L.loadPct = (L.Pc + L.rub) / Math.max(1, this.availPower(this.rpm)) * 100;
      if (L.stress > tool.sMax) return this.breakTool(L.stress);
      const Pw = s.mat.fracWork * L.Pc + 0.6 * L.rub;
      this.heat = { x: b[0], y: b[1], r: tool.dia / 2 + 1, Pw };
      this.toolHeat = 0.08 * L.Pc + 0.4 * L.rub;
    } else {
      const k = Math.min(1, dt * 6);
      for (const key of ['Pc', 'Fc', 'defl', 'stress', 'rub', 'loadPct', 'mrr']) L[key] -= L[key] * k;
      this.heat = null; this.toolHeat = 0;
    }
  }
  warnOnce(key, text) { this._w = this._w || {}; if (this._w[key] && this.t - this._w[key] < 8) return; this._w[key] = this.t; this.warn(text); }
  crash(what, part) {
    this.crashAt = this._hitAt || this.tipTable().slice(0, 3); this._hitAt = null;   // where, for the 3D marker
    this.emit('crash', { what, part });
    const tool = this.tools[this.tool];
    if (tool && this.rpm > 30 && (!part || part === 'cutter' || part === 'tool shank')) this.toolBroken = true;
    this.fault('CRASH', `Collision: the ${part || (this.tool ? 'tool' : 'spindle')} hit ${what}. Machine stopped.`);
  }
  breakTool(stress) {
    this.toolBroken = true;
    this.emit('toolBreak', { tool: this.tool, stress });
    this.fault('BREAK', `Tool ${this.tool} broke: bending stress ${stress.toFixed(0)} MPa exceeded what the ${this.tools[this.tool].name} can take. Lower the chip load or depth.`);
  }

  stepThermal(dt) {
    // Lumped nodes: C dT/dt = q - G (T - ambient). C and G are ASSUMED so that the
    // steady rises and time constants are typical for a small belt-drive mill.
    const T = this.temps, amb = 22, w = this.omega;
    const node = (k, q, C, G) => { T[k] += (q - G * (T[k] - amb)) / C * dt; };
    node('spindle', 2.28e-5 * w * w + 0.02 * this.load.Pc, 900, 1.0);          // +25 K at 10k rpm, tau 15 min
    const Pm = this.spinDir || w > 1 ? (this.load.Pc + this.load.rub) * 0.25 + 25 * (w / 1047) : 0;
    node('motor', Pm, 1400, 2.0);                                               // +60 K at full load
    for (const ax of AX) node('m' + ax, (this.drives ? 9 : 0) + 6 * Math.abs(this.vel[ax]) / SPEC.vmax[ax], 150, 0.25); // steppers, +36 K holding
    node('drive', this.drives ? 12 + (this.load.Pc + this.load.rub) * 0.06 : 0, 200, this.elec?.has('FAN') ? 0.12 : 0.4);
    node('tool', this.toolHeat || 0, 8, this.coolantFlow ? 6 : 0.25);              // cutter tip
    this.stock.thermal(dt, this.heat, this.coolantFlow);
  }
}
