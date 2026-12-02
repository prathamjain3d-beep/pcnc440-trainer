// Sensory compiler: physical state + contact context + individual profile
// -> cues on glove actuators, force channel, spatial audio, speech/text.
//
// Every cue is classified (see proposal §4):
//   cls:    naturalistic | substitution | augmentation
//   intent: task (natural task forces) | symbolic (learned code) |
//           instruction (guidance) | safety
// The compiler enforces intensity caps and cue-load limits and falls back to
// another channel when the preferred one is disabled.

export const SITES = ['thumb', 'index', 'middle', 'ring', 'little', 'palm', 'heel'];
export const SITE_LABEL = {
  thumb: 'Thumb tip', index: 'Index tip', middle: 'Middle tip', ring: 'Ring tip',
  little: 'Little tip', palm: 'Palm centre', heel: 'Palm heel',
};
const LATERAL = ['thumb', 'index', 'middle', 'ring', 'little'];   // left -> right (right hand, palm down)
const VERTICAL = ['heel', 'palm', 'middle'];                        // bottom -> top (hand wrapped, fingers up)

// Loop order (the order in which fluid passes each part).
export const COMPONENTS = {
  COMP_Reservoir: {
    unknownName: 'Tall cylindrical vessel', name: 'Reservoir tank',
    geometry: 'Upright cylinder about 70 cm across and 75 cm tall on four legs. Bolted flat lid with a hatch. A narrow glass tube runs vertically on the front face.',
    material: 'Brushed stainless steel, cool and smooth; raised horizontal bands at three heights.',
    function: 'Stores the working fluid. The pump draws from its side outlet; the return line drops in through the lid.',
  },
  COMP_SuctionPipe: {
    unknownName: 'Low horizontal pipe', name: 'Suction line',
    geometry: 'Short straight pipe, about 7.5 cm across, at knee height, running from the vessel side outlet to the blue machine.',
    material: 'Smooth stainless pipe with bolted flanges at each end.',
    function: 'Carries fluid from the reservoir into the pump inlet. Lowest pressure in the loop.',
  },
  COMP_Pump: {
    unknownName: 'Rotating machine', name: 'Centrifugal pump and motor',
    geometry: 'Blue round casing (pump) bolted to a grey finned cylinder (motor) on a common baseplate. An orange guard covers the shaft coupling between them.',
    material: 'Painted cast iron casing; motor body has many parallel cooling fins; slotted fan cowl at the far end.',
    function: 'The motor spins an impeller inside the casing, adding energy (head) to the fluid. Inlet on the end, outlet on top.',
  },
  COMP_DischargePipe: {
    unknownName: 'Rising pipe and header', name: 'Discharge line',
    geometry: 'Pipe rising from the top of the casing, bending through a smooth elbow and running right at waist height, then up a riser at the far end.',
    material: 'Stainless pipe on two floor stands with clamps.',
    function: 'Carries pressurised fluid from the pump through the valve to the riser.',
  },
  COMP_Gauge: {
    unknownName: 'Round dial on a stem', name: 'Pressure gauge',
    geometry: 'A 17 cm round face on a thin brass stem above the waist-height pipe, with a small hexagonal isolating cock.',
    material: 'Glass front (cannot feel the needle), steel case.',
    function: 'Shows pressure in the discharge line just after the pump, upstream of the valve. 0 to 4 bar.',
  },
  COMP_Valve: {
    unknownName: 'Bulge with a red lever', name: 'Ball valve',
    geometry: 'Round body in the waist-height pipe between two flanges; a flat lever on top with a red grip. Lever along the pipe = open; across the pipe = closed.',
    material: 'Stainless body; rubber-coated grip. Quarter-turn with detents.',
    function: 'Adjustable restriction. Turning the lever changes how much the ball blocks the bore.',
  },
  COMP_FlowMeter: {
    unknownName: 'Blue sleeve with a white box', name: 'Electromagnetic flow meter',
    geometry: 'Thick blue cylinder in the vertical riser, with a white box facing you that holds a display.',
    material: 'Painted body, plastic housing; no moving parts inside.',
    function: 'Measures the volume flowing up the riser, in litres per minute.',
  },
  COMP_Strainer: {
    unknownName: 'Y-shaped fitting', name: 'Y-strainer',
    geometry: 'A fitting in the high return pipe with a short angled leg pointing down and back, ending in a hex cap.',
    material: 'Stainless body; mesh screen inside the angled leg (not reachable).',
    function: 'Catches debris in the return flow. As it clogs, it resists flow more.',
  },
  COMP_ReturnPipe: {
    unknownName: 'High overhead pipe', name: 'Return line',
    geometry: 'Pipe at head height running from the riser back to the left and dropping into the vessel lid.',
    material: 'Stainless pipe on two tall stands.',
    function: 'Returns fluid to the reservoir, closing the loop. Near-atmospheric pressure at the end.',
  },
};
export const LOOP_ORDER = Object.keys(COMPONENTS);

export const DEFAULT_PROFILE = {
  template: 'tactile-first',
  channels: { vibro: true, force: true, audio: true, sonify: true, speech: false, visual: true },
  intensityCap: 0.8,      // 0..1 maximum actuator drive
  maxCues: 3,             // simultaneous cue sources
  verbosity: 'detailed',  // brief | detailed
  speechRate: 1.0,
  tactileExperience: 'some',
};

export const PROFILE_TEMPLATES = {
  'tactile-first': { channels: { vibro: true, force: true, audio: false, sonify: false, speech: false, visual: false }, maxCues: 2, verbosity: 'brief' },
  'audio-first': { channels: { vibro: false, force: true, audio: true, sonify: true, speech: true, visual: false }, maxCues: 3, verbosity: 'detailed' },
  'visual-first': { channels: { vibro: true, force: true, audio: false, sonify: false, speech: false, visual: true }, maxCues: 3, verbosity: 'detailed' },
  'multimodal': { channels: { vibro: true, force: true, audio: true, sonify: true, speech: false, visual: true }, maxCues: 4, verbosity: 'detailed' },
};

// ----------------------------------------------------------------- cue builders
const clamp01 = (x) => Math.max(0, Math.min(1, x));

function cue(o) {
  return Object.assign({ priority: 2, carrier: 175, amp: 0.5, pattern: { type: 'steady' }, sites: {}, intent: 'task', cls: 'naturalistic' }, o);
}

function flowWave(id, o, dir, axis, label) {
  const sites = {};
  (axis === 'vertical' ? VERTICAL : LATERAL).forEach((s) => (sites[s] = 1));
  const v = o.velocity;
  return cue({
    id, label, cls: 'augmentation', intent: 'symbolic', priority: 3,
    sites, carrier: 200,
    amp: o.Q > 0.5 ? 0.25 + 0.6 * clamp01(o.Q / 150) : 0,
    pattern: { type: 'wave', rate: 0.4 + 3.2 * v, dir, axis },
    meaning: o.Q > 0.5
      ? `Hidden flow, ${o.Q.toFixed(0)} L/min: a ripple travels ${axis === 'vertical' ? (dir > 0 ? 'heel to fingertips (upward)' : 'fingertips to heel (downward)') : (dir > 0 ? 'thumb to little finger (to your right)' : 'little finger to thumb (to your left)')}; faster ripple = faster fluid (${v.toFixed(2)} m/s).`
      : 'Hidden flow: no ripple, fluid is not moving.',
    audioFallback: { kind: 'flow', value: o.Q / 150 },
  });
}

function turbulence(id, o, scale = 1) {
  const intensity = clamp01((o.velocity / 0.8) * scale);
  return cue({
    id, label: 'Wall turbulence', cls: 'naturalistic', intent: 'task', priority: 4,
    sites: { palm: 1, heel: 0.6, index: 0.4, middle: 0.4 }, carrier: 250,
    amp: 0.08 + 0.22 * intensity * (o.Q > 0.5 ? 1 : 0),
    pattern: { type: 'crackle', density: 0.15 + 0.5 * intensity },
    meaning: 'Fine, irregular buzz through the pipe wall from moving fluid. Real pipes do this, but it is faint.',
  });
}

function airCue(id, o, where) {
  if (o.air < 0.02) return null;
  return cue({
    id, label: 'Air / bubbles', cls: 'naturalistic', intent: 'task', priority: 1,
    sites: { palm: 1, index: 0.7, ring: 0.7, heel: 0.5 }, carrier: 320,
    amp: 0.3 + 0.6 * o.air,
    pattern: { type: 'crackle', density: 0.5 + 0.5 * o.air },
    meaning: `Gravel-like crackle in the ${where}: air is being drawn in and collapsing. Something changed upstream.`,
    audioFallback: { kind: 'crackle', value: o.air },
  });
}

function pressurePulse(id, kPa, label, sites = { palm: 1 }) {
  return cue({
    id, label, cls: 'augmentation', intent: 'symbolic', priority: 3, sites, carrier: 150,
    amp: 0.45,
    pattern: { type: 'pulse', rate: 0.3 + kPa / 90, duty: 0.25 },
    meaning: `Hidden pressure ${kPa.toFixed(0)} kPa (${(kPa / 100).toFixed(2)} bar): palm pulses about ${(0.3 + kPa / 90).toFixed(1)} times per second. More pressure = faster pulses.`,
    audioFallback: { kind: 'pressure', value: kPa / 400 },
  });
}

function tickCode(id, n, label, unit, siteName = 'index') {
  return cue({
    id, label, cls: 'substitution', intent: 'symbolic', priority: 2,
    sites: { [siteName]: 1 }, carrier: 230, amp: 0.7,
    pattern: { type: 'ticks', n, period: 3.2 },
    meaning: `${label}: ${n} tap${n === 1 ? '' : 's'} on the ${SITE_LABEL[siteName].toLowerCase()}, repeated every 3 s. Each tap = ${unit}.`,
    audioFallback: { kind: 'ticks', value: n },
  });
}

// Per-component cue sets: what contact with each part conveys.
function componentCues(comp, o, s) {
  const c = [];
  switch (comp) {
    case 'COMP_Reservoir': {
      c.push(cue({
        id: 'res-hum', label: 'Transmitted motor hum', cls: 'naturalistic', intent: 'task', priority: 4,
        sites: { palm: 1, heel: 1 }, carrier: 175, amp: 0.12 * (o.rpm / 2900),
        pattern: { type: 'am', rate: o.shaftHz },
        meaning: o.rpm > 50 ? 'A faint hum carried through the frame from the running machine.' : 'Still. Nothing is running.',
      }));
      const lit = {};
      VERTICAL.forEach((site, k) => { if (o.level > k / 3 + 0.02) lit[site] = 1; });
      c.push(cue({
        id: 'res-level', label: 'Fill level (vertical gradient)', cls: 'augmentation', intent: 'symbolic', priority: 2,
        sites: lit, carrier: 160, amp: 0.5, pattern: { type: 'pulse', rate: 0.8, duty: 0.6 },
        meaning: `Fluid level ${Math.round(o.level * 100)}%: lower hand sites pulse where fluid is present (heel = bottom third, palm = middle, fingertip = top).`,
        audioFallback: { kind: 'level', value: o.level },
      }));
      c.push(airCue('res-air', o, 'tank outlet'));
      break;
    }
    case 'COMP_SuctionPipe':
      c.push(flowWave('suc-flow', o, +1, 'lateral', 'Flow direction & speed'));
      c.push(turbulence('suc-turb', o, 0.8));
      c.push(airCue('suc-air', o, 'suction pipe'));
      c.push(pressurePulse('suc-p', Math.max(0, o.pSuction), 'Suction pressure (low)'));
      break;
    case 'COMP_Pump': {
      const n = o.rpm / 2900;
      c.push(cue({
        id: 'pump-safety', label: 'Rotating coupling under guard', cls: 'substitution', intent: 'safety', priority: 0,
        sites: { little: 1 }, carrier: 260, amp: o.rpm > 50 ? 0.9 : 0,
        pattern: { type: 'pulse', rate: 4, duty: 0.3 },
        meaning: o.rpm > 50 ? 'Safety: fast double-taps on the little finger mean a guarded rotating part is close. Keep to the casing.' : '',
      }));
      c.push(cue({
        id: 'pump-run', label: 'Running vibration (1× shaft)', cls: 'naturalistic', intent: 'task', priority: 1,
        sites: { palm: 1, heel: 1 }, carrier: 175,
        amp: o.rpm > 50 ? clamp01(0.2 + 0.06 * o.vib) : 0,
        pattern: { type: 'am', rate: o.shaftHz },
        meaning: o.rpm > 50 ? `Even, smooth hum at ${o.shaftHz.toFixed(0)} Hz (${o.rpm.toFixed(0)} rpm). Strength ${o.vib.toFixed(1)} mm/s.` : 'Casing is still: the motor is stopped.',
      }));
      c.push(cue({
        id: 'pump-bpf', label: 'Blade-pass buzz', cls: 'naturalistic', intent: 'task', priority: 3,
        sites: { index: 1, middle: 1, ring: 0.6 }, carrier: Math.max(80, o.bladePassHz),
        amp: o.rpm > 50 ? 0.1 + 0.4 * clamp01(o.Q / 150) : 0,
        pattern: { type: 'steady' },
        meaning: `Higher, finer buzz at ${o.bladePassHz.toFixed(0)} Hz from the six impeller vanes. Stronger when more fluid is moving.`,
      }));
      if (s.faults.bearing_wear > 0.05) c.push(cue({
        id: 'pump-brg', label: 'Bearing knock', cls: 'naturalistic', intent: 'task', priority: 1,
        sites: { heel: 1, palm: 0.6 }, carrier: Math.min(320, o.bearingDefectHz),
        amp: 0.2 + 0.7 * s.faults.bearing_wear,
        pattern: { type: 'knock', rate: 2 + 4 * s.faults.bearing_wear },
        meaning: 'A rough, rhythmic knock under the smooth hum, strongest at the motor end. Not present on a healthy machine.',
      }));
      c.push(airCue('pump-air', o, 'pump casing'));
      break;
    }
    case 'COMP_DischargePipe':
      c.push(flowWave('dis-flow', o, +1, 'lateral', 'Flow direction & speed'));
      c.push(pressurePulse('dis-p', o.pDischarge, 'Line pressure'));
      c.push(turbulence('dis-turb', o));
      break;
    case 'COMP_Gauge': {
      const n = Math.round(o.pDischarge / 50);
      c.push(tickCode('gauge-ticks', n, 'Gauge reading', '50 kPa (0.5 bar)'));
      c.push(cue({
        id: 'gauge-flutter', label: 'Needle flutter (augmented)', cls: 'augmentation', intent: 'symbolic', priority: 4,
        sites: { middle: 1 }, carrier: 200, amp: o.air > 0.02 ? 0.6 : 0,
        pattern: { type: 'crackle', density: 0.6 },
        meaning: 'Middle fingertip flickers when the needle is unsteady (air in the line).',
      }));
      break;
    }
    case 'COMP_Valve': {
      const hiss = clamp01((o.dpValve / 250) * (o.Q / 100));
      c.push(cue({
        id: 'valve-hiss', label: 'Throttling hiss', cls: 'naturalistic', intent: 'task', priority: 2,
        sites: { index: 1, middle: 1, ring: 1, palm: 0.5 }, carrier: 220,
        amp: 0.05 + 0.6 * hiss, pattern: { type: 'crackle', density: 0.3 + 0.6 * hiss },
        meaning: hiss > 0.1 ? `Rough hiss through the body: fluid is being squeezed through a partly closed ball (pressure drop ${o.dpValve.toFixed(0)} kPa).` : 'Quiet body: little pressure is lost across the valve.',
        audioFallback: { kind: 'hiss', value: hiss },
      }));
      if (s.faults.flange_leak > 0.05) c.push(cue({
        id: 'valve-leak', label: 'Moisture at outlet flange (symbolic)', cls: 'substitution', intent: 'symbolic', priority: 1,
        sites: { heel: 1 }, carrier: 120, amp: 0.3 + 0.6 * s.faults.flange_leak,
        pattern: { type: 'pulse', rate: 1.2, duty: 0.15 },
        meaning: 'Slow drip-like taps on the palm heel near the right-hand flange. The glove cannot render wetness, so this is a learned code for "moisture here".',
      }));
      break;
    }
    case 'COMP_FlowMeter':
      c.push(tickCode('fm-ticks', Math.round(o.Qmeter / 20), 'Meter reading', '20 L/min'));
      c.push(flowWave('fm-flow', o, +1, 'vertical', 'Flow up the riser'));
      break;
    case 'COMP_Strainer': {
      const dp = o.dpStrainer;
      c.push(cue({
        id: 'str-dp', label: 'Pressure difference across strainer', cls: 'augmentation', intent: 'symbolic', priority: 1,
        sites: { little: 1, thumb: 1 / (1 + dp / 40) }, carrier: 190,
        amp: 0.35 + 0.6 * clamp01(dp / 150), pattern: { type: 'steady' },
        meaning: `Upstream side (little finger, flow arrives from the right) vs downstream side (thumb). ${dp > 25 ? 'The little finger buzzes clearly harder: fluid is being resisted inside this fitting.' : 'Both sides feel about the same: little resistance here.'} ΔP ≈ ${dp.toFixed(1)} kPa.`,
        audioFallback: { kind: 'pressure', value: dp / 60 },
      }));
      c.push(turbulence('str-turb', o, 0.7));
      break;
    }
    case 'COMP_ReturnPipe':
      c.push(flowWave('ret-flow', o, -1, 'lateral', 'Flow direction & speed'));
      c.push(airCue('ret-air', o, 'return line (gurgling)'));
      c.push(pressurePulse('ret-p', Math.max(0, o.pAfterValve - o.dpStrainer) * 0.4, 'Line pressure (low)'));
      break;
  }
  return c.filter(Boolean);
}

function valveForce(o, s) {
  const angle = (1 - o.valvePos) * 90; // 0 = open (along pipe), 90 = closed
  return {
    resistance: o.valveTorque,
    detentEvery: 15,
    angle,
    hardStop: o.valveStuck ? 'seized' : (o.valveCmd >= 0.999 ? 'open-stop' : o.valveCmd <= 0.001 ? 'closed-stop' : null),
    meaning: o.valveStuck
      ? 'Lever will not move: a solid wall in both directions (stem seized).'
      : `Lever resistance ${Math.round(o.valveTorque * 100)}%: it gets stiffer as more pressure is held back by the ball. Clicks every 15°.`,
  };
}

// Guidance toward a target component (instructional, explicitly requested).
function guidanceCue(fromComp, toComp, anchors) {
  if (!toComp || !anchors[toComp]) return null;
  const a = anchors[fromComp] || [0, 0.8, 0];
  const b = anchors[toComp];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (fromComp === toComp) return cue({
    id: 'guide', label: 'Guidance: on target', cls: 'substitution', intent: 'instruction', priority: 0,
    sites: { palm: 1 }, carrier: 140, amp: 0.6, pattern: { type: 'pulse', rate: 1, duty: 0.8 },
    meaning: 'Guidance: one long press on the palm means you are on the target.',
  });
  const sites = {};
  if (Math.abs(dx) > 0.15) sites[dx > 0 ? 'little' : 'thumb'] = 1;
  if (Math.abs(dy) > 0.15) sites[dy > 0 ? 'middle' : 'heel'] = 1;
  const words = [Math.abs(dx) > 0.15 ? (dx > 0 ? 'right' : 'left') : '', Math.abs(dy) > 0.15 ? (dy > 0 ? 'up' : 'down') : ''].filter(Boolean).join(' and ');
  return cue({
    id: 'guide', label: 'Guidance: direction to target', cls: 'substitution', intent: 'instruction', priority: 0,
    sites, carrier: 140, amp: 0.65, pattern: { type: 'pulse', rate: 2.2, duty: 0.35 },
    meaning: `Guidance: taps on the ${Object.keys(sites).map((k) => SITE_LABEL[k].toLowerCase()).join(' and ')} point ${words || 'nearby'} (${Math.hypot(dx, dy).toFixed(1)} m).`,
  });
}

// ----------------------------------------------------------------- compile
export function compile({ o, s, touched, profile, guideTarget, focus, anchors }) {
  let cues = touched ? componentCues(touched, o, s) : [];
  const g = guideTarget ? guidanceCue(touched || focus, guideTarget, anchors) : null;
  if (g) cues.push(g);
  cues = cues.filter((c) => c.amp > 0.001);
  cues.sort((a, b) => a.priority - b.priority);

  const routed = [], suppressed = [], fallbacks = [];
  for (const c of cues) {
    if (routed.length >= profile.maxCues && c.intent !== 'safety') { suppressed.push(c); continue; }
    if (profile.channels.vibro) routed.push(c);
    else if (c.audioFallback && profile.channels.audio) fallbacks.push({ ...c, route: 'audio' });
    else fallbacks.push({ ...c, route: 'text' });
  }
  const force = touched === 'COMP_Valve' && profile.channels.force ? valveForce(o, s) : null;
  return { cues: routed, suppressed, fallbacks, force, touched };
}

// Instantaneous envelope for a cue at time t (seconds) for a given site.
function hash(n) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
export function envelope(c, site, t) {
  const p = c.pattern;
  const w = c.sites[site] ?? 0;
  if (!w) return 0;
  let e = 1;
  switch (p.type) {
    case 'steady': e = 1; break;
    case 'am': e = 0.75 + 0.25 * Math.sin(2 * Math.PI * Math.min(p.rate, 9) * t); break;
    case 'pulse': e = ((t * p.rate) % 1) < p.duty ? 1 : 0; break;
    case 'knock': { const ph = (t * p.rate) % 1; e = ph < 0.08 ? 1 : 0.15; break; }
    case 'crackle': e = hash(Math.floor(t * 40) + site.length * 13.7) < p.density * 0.6 ? 1 : 0.1; break;
    case 'ticks': {
      const ph = t % p.period;
      const k = Math.floor(ph / 0.28);
      e = k < p.n && (ph % 0.28) < 0.12 ? 1 : 0;
      break;
    }
    case 'wave': {
      const order = p.axis === 'vertical' ? VERTICAL : LATERAL;
      const k = order.indexOf(site);
      if (k < 0) return 0;
      const N = order.length;
      const pos = p.dir > 0 ? k / N : (N - 1 - k) / N;
      const ph = (t * p.rate - pos) % 1;
      const v = Math.cos(2 * Math.PI * (ph < 0 ? ph + 1 : ph));
      e = Math.pow(Math.max(0, v), 6);
      break;
    }
  }
  return w * e * c.amp;
}

// Aggregate drive per actuator site (capped by profile).
export function siteDrive(frame, t, cap) {
  const out = {};
  for (const site of SITES) {
    let a = 0, dom = null, domA = 0;
    for (const c of frame.cues) {
      const v = envelope(c, site, t);
      a = 1 - (1 - a) * (1 - v);  // saturating sum
      if (v > domA) { domA = v; dom = c; }
    }
    out[site] = { amp: Math.min(cap, a), cue: dom, carrier: dom?.carrier ?? 0 };
  }
  return out;
}

// ----------------------------------------------------------------- outputs
// Gamepad rumble / mobile vibration as a stand-in for a haptic glove.
export class HapticOut {
  constructor() { this.last = 0; this.devices = 'none'; }
  update(drive, now) {
    if (now - this.last < 0.1) return;
    this.last = now;
    const fingers = Math.max(drive.thumb.amp, drive.index.amp, drive.middle.amp, drive.ring.amp, drive.little.amp);
    const palm = Math.max(drive.palm.amp, drive.heel.amp);
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((g) => g && g.vibrationActuator) : [];
    if (pads.length) {
      this.devices = pads.map((p) => p.id).join(', ');
      pads.forEach((p) => p.vibrationActuator.playEffect('dual-rumble', {
        duration: 120, strongMagnitude: palm, weakMagnitude: fingers,
      }).catch(() => {}));
    } else if ('vibrate' in navigator && /Android|Mobi/i.test(navigator.userAgent)) {
      const a = Math.max(fingers, palm);
      this.devices = 'phone vibration motor';
      if (a > 0.15) navigator.vibrate(Math.round(20 + 80 * a));
    } else this.devices = 'none (on-screen glove only)';
  }
}

export class AudioEngine {
  constructor() { this.ctx = null; this.enabled = false; this.voices = {}; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain(); this.master.gain.value = 0.6; this.master.connect(ctx.destination);
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = noiseBuf;
    const panner = (pos) => {
      const p = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 0.8, rolloffFactor: 1.2 });
      p.positionX.value = pos[0]; p.positionY.value = pos[1]; p.positionZ.value = pos[2];
      p.connect(this.master); return p;
    };
    const osc = (type, f, dest) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; const g = ctx.createGain(); g.gain.value = 0; o.connect(g); g.connect(dest); o.start(); return { o, g }; };
    const noise = (filterType, f, q, dest) => {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const fl = ctx.createBiquadFilter(); fl.type = filterType; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0; src.connect(fl); fl.connect(g); g.connect(dest); src.start();
      return { src, f: fl, g };
    };
    this.panner = panner;
    this.osc = osc;
    this.noise = noise;
    this.enabled = true;
  }
  build(anchors) {
    if (!this.ctx || this.voices.hum) return;
    const P = (k) => this.panner(anchors[k]);
    const pumpP = P('COMP_Pump');
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.connect(pumpP);
    this.voices.hum = this.osc('sawtooth', 48, lp);
    this.voices.hum2 = this.osc('sine', 100, pumpP);
    this.voices.bpf = this.osc('triangle', 290, pumpP);
    this.voices.brg = this.osc('square', 172, lp);
    this.voices.cav = this.noise('bandpass', 2400, 0.7, pumpP);
    this.voices.flowDis = this.noise('bandpass', 500, 0.9, P('COMP_DischargePipe'));
    this.voices.flowRet = this.noise('bandpass', 400, 0.9, P('COMP_ReturnPipe'));
    this.voices.hiss = this.noise('highpass', 2500, 0.5, P('COMP_Valve'));
    this.sonP = this.ctx.createStereoPanner(); this.sonP.connect(this.master);
    this.voices.son = this.osc('sine', 330, this.sonP);
  }
  setListener(cam) {
    if (!this.ctx) return;
    const l = this.ctx.listener, p = cam.position, t = this.ctx.currentTime;
    const f = cam.getWorldDirection(cam.userData._v || (cam.userData._v = new cam.position.constructor()));
    if (l.positionX) {
      l.positionX.setTargetAtTime(p.x, t, 0.05); l.positionY.setTargetAtTime(p.y, t, 0.05); l.positionZ.setTargetAtTime(p.z, t, 0.05);
      l.forwardX.setTargetAtTime(f.x, t, 0.05); l.forwardY.setTargetAtTime(f.y, t, 0.05); l.forwardZ.setTargetAtTime(f.z, t, 0.05);
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    }
  }
  // Ambient machine sound (naturalistic) + one sonification voice (augmentation).
  update(o, s, frame, profile, muted) {
    if (!this.ctx || !this.voices.hum) return;
    const t = this.ctx.currentTime, k = 0.08;
    const on = profile.channels.audio && !muted;
    this.levels = this.levels || {};
    const set = (name, val, f) => {
      const v = this.voices[name];
      v.g.gain.setTargetAtTime(on ? val : 0, t, k);
      if (f && v.o) v.o.frequency.setTargetAtTime(f, t, k);
      this.levels[name] = on ? val : 0;
    };
    const n = o.rpm / 2900;
    set('hum', 0.06 * n, Math.max(20, o.shaftHz));
    set('hum2', 0.05 * n, 100);
    set('bpf', 0.02 * n * (0.3 + o.Q / 150), Math.max(40, o.bladePassHz));
    set('brg', 0.03 * s.faults.bearing_wear * n * (Math.random() < 0.5 ? 1 : 0.2), Math.max(40, o.bearingDefectHz));
    set('cav', 0.25 * o.air * (Math.random() < 0.4 ? 1 : 0.1));
    this.voices.flowDis.f.frequency.setTargetAtTime(300 + 900 * o.velocity, t, k);
    set('flowDis', 0.08 * Math.min(1, o.velocity / 0.7) ** 2);
    set('flowRet', 0.06 * Math.min(1, o.velocity / 0.7) ** 2 + 0.1 * o.air);
    set('hiss', 0.12 * Math.min(1, (o.dpValve / 250) * (o.Q / 100)));

    // sonification of the touched component's hidden variable, and audio fallbacks
    const son = profile.channels.sonify && !muted && frame.touched;
    let f = 0, g = 0;
    if (son) {
      const map = {
        COMP_Gauge: o.pDischarge / 400, COMP_DischargePipe: o.pDischarge / 400, COMP_Valve: o.dpValve / 300,
        COMP_FlowMeter: o.Qmeter / 150, COMP_SuctionPipe: o.Q / 150, COMP_ReturnPipe: o.Qmeter / 150,
        COMP_Reservoir: o.level, COMP_Strainer: o.dpStrainer / 60, COMP_Pump: o.powerKW / 2,
      };
      const v = Math.max(0, Math.min(1.2, map[frame.touched] ?? 0));
      f = 220 * Math.pow(2, v * 2); g = 0.05;
    }
    const fb = frame.fallbacks.find((c) => c.route === 'audio');
    if (fb && profile.channels.audio && !muted) {
      const env = envelope({ ...fb, sites: { x: 1 }, amp: 1 }, 'x', t);
      f = f || 260 * Math.pow(2, (fb.audioFallback.value || 0) * 2); g = 0.06 * env + (g ? 0.02 : 0);
    }
    this.voices.son.g.gain.setTargetAtTime(g, t, 0.03);
    this.levels.son = g;
    if (f) this.voices.son.o.frequency.setTargetAtTime(f, t, 0.05);
  }
  earcon(kind) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const tone = (f, d, type = 'sine', gain = 0.15, at = 0) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(gain, t + at + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + d); o.connect(g); g.connect(this.master); o.start(t + at); o.stop(t + at + d + 0.02);
    };
    if (kind === 'detent') tone(1800, 0.03, 'square', 0.05);
    if (kind === 'stop') { tone(90, 0.18, 'sine', 0.3); tone(140, 0.1, 'triangle', 0.1); }
    if (kind === 'touch') tone(660, 0.06, 'sine', 0.08);
    if (kind === 'release') tone(440, 0.06, 'sine', 0.06);
    if (kind === 'success') { tone(523, 0.18); tone(659, 0.18, 'sine', 0.15, 0.1); tone(784, 0.3, 'sine', 0.15, 0.2); }
    if (kind === 'wrong') { tone(220, 0.25, 'triangle', 0.12); tone(196, 0.3, 'triangle', 0.12, 0.12); }
    if (kind === 'event') tone(880, 0.12, 'sine', 0.1);
  }
}

export class Speech {
  constructor() { this.ok = 'speechSynthesis' in window; }
  say(text, profile, { interrupt = true } = {}) {
    if (!this.ok || !profile.channels.speech || !text) return;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = profile.speechRate;
    speechSynthesis.speak(u);
  }
  stop() { if (this.ok) speechSynthesis.cancel(); }
}
