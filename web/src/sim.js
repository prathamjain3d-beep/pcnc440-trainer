// Reduced-order hydraulic model of the closed-loop rig.
// Illustrative engineering behaviour (pump curve, valve characteristic, losses,
// leak, air entrainment, bearing wear). Not a calibrated or validated model.
//
// Units: flow Q in L/min, head in m, pressure in kPa, level as fraction 0..1.
// Deterministic fixed-step integration so states can be snapshotted, rewound
// and branched exactly.

export const DT = 1 / 60;
const G = 9.81;                 // kPa per metre of water head (rho*g/1000)
const H0 = 32;                  // shut-off head at rated speed (m)
const A_PUMP = 0.001067;        // pump curve droop (m per (L/min)^2)
const R_PIPE = 0.00035;         // distributed pipe + fitting loss
const R_SUC = 0.00003;          // suction line share of the loss
const RV0 = 0.00008;            // fully-open ball-valve loss
const RS0 = 0.00005;            // clean strainer loss
const RPM_RATED = 2900;
const TANK_L = 268;             // reservoir volume (L)
const VANES = 6;

export const FAULTS = {
  strainer_clog: { label: 'Return strainer clogging', component: 'COMP_Strainer' },
  impeller_wear: { label: 'Impeller wear (reduced head)', component: 'COMP_Pump' },
  flange_leak: { label: 'Leak at valve outlet flange', component: 'COMP_Valve' },
  valve_stuck: { label: 'Valve stem seized', component: 'COMP_Valve' },
  bearing_wear: { label: 'Motor bearing wear', component: 'COMP_Pump' },
};

export function initialState() {
  return {
    t: 0,
    pumpOn: true,
    speedCmd: 1,          // VFD fraction of rated speed (0.4 .. 1)
    rpm: RPM_RATED,
    valveCmd: 4 / 6,      // commanded opening 0..1 (lever; detents every 15° = 1/6)
    valvePos: 4 / 6,      // actual ball position
    Q: 0,                 // loop flow through pump (L/min)
    level: 0.72,          // reservoir level fraction
    leaked: 0,            // litres on the floor
    faults: { strainer_clog: 0, impeller_wear: 0, flange_leak: 0, valve_stuck: 0, bearing_wear: 0 },
    faultRamp: {},        // fault -> target severity, grows over time (emergent)
  };
}

export function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

const valveChar = (a) => Math.max(0.012, Math.pow(Math.max(a, 0), 1.6)); // flow coefficient fraction

function airFraction(level, Q) {
  // vortexing / air entrainment when submergence over the outlet is low
  const sub = Math.min(1, Math.max(0, (0.2 - level) / 0.14));
  return sub * Math.min(1, Q / 120);
}

// Steady operating point for the current configuration.
function operatingPoint(s) {
  const n = s.pumpOn ? s.rpm / RPM_RATED : 0;
  const Hs = H0 * n * n * (1 - 0.35 * s.faults.impeller_wear);
  if (Hs <= 0.01 || s.valvePos <= 0.001) return { Qt: 0 };
  const Rv = RV0 / (valveChar(s.valvePos) ** 2);
  const Rs = RS0 / ((1 - 0.97 * s.faults.strainer_clog) ** 2);
  let Qt = Math.sqrt(Hs / (A_PUMP + R_PIPE + Rv + Rs));
  Qt *= Math.sqrt(1 - 0.5 * airFraction(s.level, Qt));
  return { Qt };
}

export function step(s, dt = DT) {
  s.t += dt;
  const target = s.pumpOn ? RPM_RATED * s.speedCmd : 0;
  const rate = s.pumpOn ? 1600 : 1100;  // rpm/s soft start / coast down
  s.rpm += Math.max(-rate * dt, Math.min(rate * dt, target - s.rpm));

  if (s.faults.valve_stuck < 0.5) {
    const d = s.valveCmd - s.valvePos;
    s.valvePos += Math.max(-1.5 * dt, Math.min(1.5 * dt, d));
  }

  for (const [k, target] of Object.entries(s.faultRamp)) {
    const speed = k === 'valve_stuck' ? 10 : 1 / 30; // severity per second
    s.faults[k] = Math.min(target, s.faults[k] + speed * dt);
  }

  const op = operatingPoint(s);
  const tau = 0.6; // fluid inertia time constant (s)
  s.Q += (op.Qt - s.Q) * (1 - Math.exp(-dt / tau));
  if (s.Q < 1e-4) s.Q = 0;

  const leakQ = outputs(s).leakQ;
  s.level = Math.max(0, s.level - (leakQ / 60) * dt / TANK_L);
  s.leaked += (leakQ / 60) * dt;
  return s;
}

// Derived, observable quantities (what instruments and senses can access).
export function outputs(s) {
  const n = s.rpm / RPM_RATED;
  const wear = s.faults.impeller_wear;
  const air = airFraction(s.level, s.Q);
  const Hs = H0 * n * n * (1 - 0.35 * wear);
  const Hp = Math.max(0, (Hs - A_PUMP * s.Q * s.Q) * (1 - 0.5 * air));
  const levelHead = 0.3 + s.level * 0.74;
  const Rv = RV0 / (valveChar(s.valvePos) ** 2);
  const Rs = RS0 / ((1 - 0.97 * s.faults.strainer_clog) ** 2);
  const pSuction = (levelHead - R_SUC * s.Q * s.Q) * G;
  const pDischarge = pSuction + Hp * G;
  const valveClosed = s.valvePos <= 0.001;
  const dpValve = valveClosed ? Math.max(0, pDischarge - levelHead * G) : Rv * s.Q * s.Q * G;
  const pAfterValve = Math.max(0, pDischarge - dpValve);
  const dpStrainer = Rs * s.Q * s.Q * G;
  const leakQ = s.faults.flange_leak * 14 * Math.sqrt(Math.max(0, pAfterValve) / 250);
  const Qmeter = Math.max(0, s.Q - leakQ);
  const area = Math.PI * 0.034 * 0.034;
  const velocity = (s.Q / 60000) / area;
  const hydraulicW = (Hp * G * 1000) * (s.Q / 60000);
  const eff = 0.62 * (1 - 0.3 * wear);
  const powerKW = s.rpm > 50 ? (hydraulicW / Math.max(0.15, eff) + 350 * n * n * n) / 1000 : 0;
  const shaftHz = s.rpm / 60;
  const vib = s.rpm > 50 ? (0.9 * n * n + 6.5 * s.faults.bearing_wear * n + 4 * air) : 0;
  return {
    t: s.t,
    rpm: s.rpm, shaftHz, bladePassHz: shaftHz * VANES, bearingDefectHz: shaftHz * 3.57,
    Q: s.Q, Qmeter, leakQ, velocity,
    pSuction, pDischarge, dpValve, pAfterValve, dpStrainer,
    level: s.level, leaked: s.leaked,
    air, powerKW, vib,
    valvePos: s.valvePos, valveCmd: s.valveCmd,
    valveTorque: s.faults.valve_stuck >= 0.5 ? 1 : Math.min(1, 0.12 + dpValve / 420),
    valveStuck: s.faults.valve_stuck >= 0.5,
    pumpOn: s.pumpOn, speedCmd: s.speedCmd,
  };
}

// -------------------------------------------------------------- timeline
// Records snapshots so the participant can freeze, rewind and branch.
export class Timeline {
  constructor(state) {
    this.paused = false;
    this.speed = 1;
    this.acc = 0;
    this.reset(state);
  }
  reset(state) {
    this.state = state;
    this.lastSnap = -1;
    this.viewIndex = null;   // non-null while viewing the past of the active branch
    this.branches = [{ id: 'A', label: 'Original', trace: [], snaps: [], forkT: 0 }];
    this.active = this.branches[0];
  }
  get headT() { const s = this.active.snaps; return s.length ? s[s.length - 1].t : this.state.t; }
  tick(realDt) {
    if (this.paused) return false;
    // Resuming from a rewound point forks a new history; the original is kept.
    if (this.viewIndex != null) this.branch();
    // catch up after slow/throttled frames (up to 1 s) so sim time tracks wall time
    this.acc += Math.min(realDt, 1) * this.speed;
    let stepped = false;
    while (this.acc >= DT) {
      step(this.state, DT);
      this.acc -= DT;
      stepped = true;
      if (this.state.t - this.lastSnap >= 0.1 - 1e-9) {
        this.lastSnap = this.state.t;
        this.active.snaps.push(cloneState(this.state));
        const o = outputs(this.state);
        this.active.trace.push({ t: this.state.t, Q: o.Qmeter, P: o.pDischarge, dp: o.dpValve, level: o.level });
        if (this.active.snaps.length > 9000) { this.active.snaps.shift(); this.active.trace.shift(); }
      }
    }
    return stepped;
  }
  rewind(seconds) {
    return this.seek(Math.max(0, this.state.t - seconds));
  }
  // View any earlier moment of the active branch without discarding its future.
  seek(targetT) {
    const snaps = this.active.snaps;
    if (!snaps.length) return false;
    let i = snaps.length - 1;
    while (i > 0 && snaps[i].t > targetT) i--;
    this.state = cloneState(snaps[i]);
    this.viewIndex = i === snaps.length - 1 ? null : i;
    this.lastSnap = this.state.t;
    return true;
  }
  // Fork: the current branch stays as a frozen comparison history and a new
  // branch continues from the viewed moment (or now), so an alternative can be
  // tried and compared. Snapshots are immutable, so they are shared, not copied.
  branch() {
    const src = this.active;
    const i = this.viewIndex ?? src.snaps.length - 1;
    const id = String.fromCharCode(65 + this.branches.length);
    const nb = {
      id, label: `Branch ${id}`, forkT: src.snaps[i]?.t ?? this.state.t,
      snaps: src.snaps.slice(0, i + 1),
      trace: src.trace.slice(0, i + 1),
    };
    this.branches.push(nb);
    this.active = nb;
    // this.state already holds the viewed moment (plus any change the learner
    // made while frozen there), which is exactly the alternative to explore.
    this.viewIndex = null;
    this.lastSnap = this.state.t;
    return nb;
  }
}
