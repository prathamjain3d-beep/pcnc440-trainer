// P-101 plant model: wraps the hydraulic model (sim.js) with the electrical,
// thermal, transient and control-logic behaviour an operator actually meets.
//   - Motor: 2.2 kW, 400 V 3-phase, In 4.7 A. Direct-on-line inrush ~6 x In.
//   - Thermal: pump casing water (heats fast when dead-headed), bearings, windings.
//   - Water hammer: fast valve closure -> pressure surge, decaying oscillation.
//   - Protection: E-STOP (latching), thermal trip, dry-run trip (LSL-100), overload.
//   - Alarms, run hours, start counter, energy.
// Toy but physically shaped: magnitudes are plausible, not calibrated.
import { initialState, step, outputs, DT } from './sim.js';

const IN = 4.7;            // rated current (A)
const T_AMB = 22;          // hall temperature (°C)
const TRIP_CASING = 85;    // pump casing thermal trip (°C)
const TRIP_BEARING = 95;
const LAL = 0.25, LSL = 0.07;  // tank low alarm / low-low trip

export const TRIP_TEXT = {
  OVERHEAT: 'Pump overheated (valve closed too long)',
  DRYRUN: 'Tank empty: dry-run protection',
  OVERLOAD: 'Motor overload',
  BEARING: 'Bearing temperature too high',
};

export class Plant {
  constructor() { this.reset(); }

  reset({ running = false, valve = 4 / 6 } = {}) {
    const s = (this.s = initialState());
    s.pumpOn = running;
    s.rpm = running ? 2900 : 0;
    s.valveCmd = s.valvePos = valve;
    Object.assign(this, {
      estop: false, trip: null, needsReset: false, casingT: T_AMB, bearingT: running ? 38 : T_AMB, motorT: running ? 55 : T_AMB,
      current: 0, hammer: 0, hammerT: 10, hammerPeak: 0, prevQ: 0, overloadT: 0,
      runSeconds: 0, starts: 0, energyKWh: 0, alarms: [], events: [], lowFlowT: 0,
    });
    if (running) for (let i = 0; i < 240; i++) this.step(DT);
    this.prevQ = outputs(s).Q;
    this.events.length = 0;
    this.o = this.read();
  }

  emit(type, data = {}) { this.events.push({ t: this.s.t, type, ...data }); }

  // ---- operator commands -------------------------------------------------
  start() {
    if (this.estop) return { ok: false, why: 'The E-STOP is pressed. Release it and press RESET first.' };
    if (this.trip) return { ok: false, why: `Tripped: ${TRIP_TEXT[this.trip]}. Fix the cause, then press RESET.` };
    if (this.needsReset) return { ok: false, why: 'The machine is locked after the E-STOP. Press RESET first.' };
    if (this.s.pumpOn) return { ok: true };
    if (this.s.level < LSL + 0.02) { this.setTrip('DRYRUN'); return { ok: false, why: TRIP_TEXT.DRYRUN }; }
    this.s.pumpOn = true;
    this.starts++;
    this.emit('start');
    return { ok: true };
  }
  stop() { if (this.s.pumpOn) { this.s.pumpOn = false; this.emit('stop'); } }
  pressEStop() { if (!this.estop) { this.estop = true; this.s.pumpOn = false; this.emit('estop'); } }
  releaseEStop() { if (this.estop) { this.estop = false; this.needsReset = true; this.emit('estop_released'); } }
  resetTrip() {
    if (this.estop) return { ok: false, why: 'Release the E-STOP first (twist it).' };
    if (this.trip === 'OVERHEAT' && this.casingT > 60) return { ok: false, why: `The pump is still hot (${this.casingT.toFixed(0)} °C). Wait until it is below 60 °C.` };
    if (this.trip === 'DRYRUN' && this.s.level < LAL) return { ok: false, why: 'The tank is still too low. It must be refilled first.' };
    const was = this.trip || (this.needsReset ? 'ESTOP' : null);
    this.trip = null;
    this.needsReset = false;
    if (was) this.emit('reset', { was });
    return { ok: true };
  }
  setValve(v) { this.s.valveCmd = Math.max(0, Math.min(1, v)); }
  setTrip(code) {
    if (this.trip) return;
    this.trip = code;
    this.s.pumpOn = false;
    this.emit('trip', { code });
  }

  // ---- physics -----------------------------------------------------------
  step(dt) {
    const s = this.s;
    if (this.estop || this.trip) s.pumpOn = false;
    step(s, dt);
    const o = outputs(s);
    const n = s.rpm / 2900;

    // motor current: running current from shaft power, DOL inrush while accelerating
    const run = 1.9 * n + (o.powerKW / 2.2) * (IN - 1.9);
    const accel = s.pumpOn && n < 0.97 * s.speedCmd;
    this.current = s.rpm < 5 ? 0 : accel ? Math.max(run, 6.1 * IN * Math.sqrt(Math.max(0, 1 - n))) : run;
    if (this.current > 1.2 * IN && !accel) this.overloadT += dt; else this.overloadT = Math.max(0, this.overloadT - dt);
    if (this.overloadT > 8) this.setTrip('OVERLOAD');

    // casing water temperature: losses heat it, through-flow carries heat away
    const heatW = s.rpm > 50 ? o.powerKW * 1000 * (1 - Math.min(0.62, o.Q / 160)) : 0;
    const coolWperK = (s.rpm > 50 ? 2 : 9) + o.Q * 70;
    this.casingT += (dt * (heatW - coolWperK * (this.casingT - T_AMB))) / 420;
    const bSS = T_AMB + 16 * n + 48 * s.faults.bearing_wear * n;
    this.bearingT += ((bSS - this.bearingT) * dt) / 90;
    const wSS = T_AMB + 30 * n + 45 * (accel ? 1 : (this.current / IN) ** 2) * n;
    this.motorT += ((wSS - this.motorT) * dt) / 90;
    if (this.casingT > TRIP_CASING) this.setTrip('OVERHEAT');
    if (this.bearingT > TRIP_BEARING) this.setTrip('BEARING');
    if (s.pumpOn && s.level < LSL) this.setTrip('DRYRUN');

    // water hammer: sudden deceleration of the moving water column
    const decel = (this.prevQ - o.Q) / dt;
    this.prevQ = o.Q;
    if (decel > 90 && s.pumpOn) {
      const surge = Math.min(650, (decel - 90) * 4.5);
      if (surge > this.hammer * Math.exp(-this.hammerT / 0.5)) {
        if (this.hammerT > 1.5) this.hammerLogged = false;
        this.hammer = surge;
        this.hammerT = 0;
        this.hammerPeak = Math.max(this.hammerPeak, surge);
        if (surge > 120 && !this.hammerLogged) { this.hammerLogged = true; this.emit('hammer', { kPa: Math.round(surge) }); }
      }
    }
    this.hammerT += dt;

    if (s.rpm > 50) { this.runSeconds += dt; this.energyKWh += (o.powerKW * dt) / 3600; }

    const working = s.pumpOn && s.rpm > 2000 && s.valvePos > 0.3;
    this.lowFlowT = working && o.Qmeter < 80 ? this.lowFlowT + dt : 0;
    const A = [];
    if (this.estop) A.push(['ESTOP', 'E-STOP pressed', 3]);
    if (this.trip) A.push(['TRIP', 'TRIP: ' + TRIP_TEXT[this.trip], 3]);
    if (this.needsReset && !this.estop) A.push(['RST', 'Locked after E-STOP: press RESET', 3]);
    if (s.level < LAL) A.push(['LAL', `TK-100 level low (${Math.round(s.level * 100)}%)`, 2]);
    if (this.lowFlowT > 3) A.push(['FAL', `FT-104 flow low (${o.Qmeter.toFixed(0)} L/min)`, 2]);
    if (o.vib > 4.5) A.push(['VAH', `P-101 vibration high (${o.vib.toFixed(1)} mm/s)`, 2]);
    if (this.casingT > 55) A.push(['TAH', `P-101 casing hot (${this.casingT.toFixed(0)} °C)`, 2]);
    if (o.air > 0.05) A.push(['AIR', 'P-101 drawing air (gurgling)', 2]);
    for (const a of A) if (!this.alarms.some((x) => x[0] === a[0])) this.emit('alarm', { code: a[0], text: a[1] });
    this.alarms = A;
  }

  advance(seconds) { for (let i = 0; i < seconds / DT; i++) this.step(DT); this.o = this.read(); }

  read() {
    const o = outputs(this.s);
    const s = this.s;
    const surge = this.hammer * Math.exp(-this.hammerT / 0.5) * Math.cos(2 * Math.PI * 7 * this.hammerT);
    const state = this.estop ? 'E-STOP' : this.trip ? 'TRIPPED' : this.needsReset ? 'LOCKED' : !s.pumpOn ? (s.rpm > 20 ? 'STOPPING' : 'STOPPED')
      : s.rpm < 0.95 * 2900 * s.speedCmd ? 'STARTING' : 'RUNNING';
    return {
      ...o,
      pGauge: Math.max(0, o.pDischarge + surge),
      surge, current: this.current, casingT: this.casingT, bearingT: this.bearingT, motorT: this.motorT,
      state, trip: this.trip, estop: this.estop, alarms: this.alarms,
      runHours: this.runSeconds / 3600, starts: this.starts, energyKWh: this.energyKWh,
    };
  }
}
