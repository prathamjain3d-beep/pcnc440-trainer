// Pump Operator Training: plain-language, step-by-step trainer for a new
// worker on the P-101 transfer pump. One instruction at a time;
// show → try → do it alone. Driven by the Plant model (plant.js): motor
// current, temperatures, trips, E-STOP, water hammer, alarms.
import { CanvasTexture, SRGBColorSpace, Color } from 'three';
import { DT } from './sim.js';
import { Plant, TRIP_TEXT } from './plant.js';
import { MachineScene } from './scene.js';
import { AudioEngine } from './sensory.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------------ the parts, in plain words
const PART = {
  COMP_Reservoir: { name: 'TANK', line: 'Holds the water.' },
  COMP_Pump: { name: 'PUMP + MOTOR', line: 'Pushes the water around. Like a heart.' },
  COMP_Valve: { name: 'VALVE', line: 'A tap. It controls how much water goes through.' },
  COMP_Gauge: { name: 'PRESSURE GAUGE', line: 'Shows how hard the pump is pushing.' },
  COMP_FlowMeter: { name: 'FLOW METER', line: 'Shows how much water is moving, in litres per minute.' },
  COMP_Panel: { name: 'CONTROL PANEL', line: 'START, STOP, RESET, and the big red EMERGENCY STOP.' },
  COMP_Strainer: { name: 'FILTER', line: 'Catches dirt in the water. It can get blocked.' },
  COMP_SuctionPipe: { name: 'PIPE', line: 'Water flows inside it.' },
  COMP_DischargePipe: { name: 'PIPE', line: 'Water flows inside it.' },
  COMP_ReturnPipe: { name: 'PIPE', line: 'Water flows back to the tank.' },
};
const MAIN6 = ['COMP_Panel', 'COMP_Reservoir', 'COMP_Pump', 'COMP_Valve', 'COMP_Gauge', 'COMP_FlowMeter'];
const PANEL_ANCHOR = [-2.75, 1.0, 0.2];

// ------------------------------------------------------------------ plant
const plant = new Plant();
let o = plant.read();
const S = () => plant.s;
function fresh({ running = true, valve = 4 / 6 } = {}) { plant.reset({ running, valve }); o = plant.read(); }
const bar = (kPa) => kPa / 100;
const running = () => o.state === 'RUNNING';

// Green / amber / red judgement the worker learns to read.
function judge() {
  const r = {};
  if (!running()) r.flow = { cls: '', st: o.state === 'STARTING' ? 'starting…' : 'pump is off' };
  else if (o.valvePos < 0.15) r.flow = { cls: '', st: 'valve is closed' };
  else if (o.Qmeter < 80) r.flow = { cls: 'bad', st: 'TOO LOW' };
  else if (o.Qmeter < 100) r.flow = { cls: 'warn', st: 'a bit low' };
  else if (o.Qmeter > 135) r.flow = { cls: 'warn', st: 'a bit high' };
  else r.flow = { cls: 'ok', st: 'GOOD' };
  r.press = o.surge > 80 ? { cls: 'bad', st: 'PRESSURE SPIKE!' } : { cls: '', st: 'how hard the pump pushes' };
  r.tank = o.level >= 0.4 ? { cls: 'ok', st: 'GOOD' } : o.level >= 0.25 ? { cls: 'warn', st: 'getting low' } : { cls: 'bad', st: 'TOO LOW' };
  if (o.rpm < 50) r.noise = { cls: '', st: 'machine is still', v: 'Quiet' };
  else if (o.air > 0.05) r.noise = { cls: 'bad', st: 'NOT NORMAL', v: 'Gurgling' };
  else if (o.vib > 2.5) r.noise = { cls: 'bad', st: 'NOT NORMAL', v: 'Rattling' };
  else r.noise = { cls: 'ok', st: 'GOOD', v: 'Normal hum' };
  r.amps = o.current > 8 ? { cls: 'warn', st: 'starting surge' } : o.current > 0.1 ? { cls: 'ok', st: 'normal' } : { cls: '', st: 'no power' };
  r.temp = o.casingT >= 60 ? { cls: 'bad', st: 'HOT' } : o.casingT >= 40 ? { cls: 'warn', st: 'getting warm' } : { cls: 'ok', st: 'GOOD' };
  return r;
}

// ------------------------------------------------------------------ lessons
const L3_LIST = ['Check tank', 'Close valve', 'START', 'Wait for pressure', 'Open slowly', 'Look & listen'];
const L4_LIST = ['Close valve SLOWLY', 'STOP', 'Wait'];

const SCEN = {
  filter: { report: 'flow', explain: 'Good report. The supervisor finds a BLOCKED FILTER. Flow low + pressure high = something is blocked.' },
  tank: { report: 'tank', explain: 'Good report. The tank is almost empty. The pump was sucking air. That is the gurgling. Running dry breaks pumps.' },
  noise: { report: 'noise', explain: 'Good report. The supervisor finds a worn bearing in the motor. A new noise always means: stop and tell.' },
};
function applyScenario(key) {
  fresh({ running: true, valve: 0.5 });
  if (key === 'filter') S().faults.strainer_clog = 0.95;
  if (key === 'tank') S().level = 0.14;
  if (key === 'noise') S().faults.bearing_wear = 1;
  plant.advance(5);
  o = plant.read();
}
// An empty tank also makes the pump gurgle, so "strange noise" is a fair report too.
const reportChoices = (key) => [
  { t: '⬇ Flow too low', ok: SCEN[key].report === 'flow' },
  { t: '🛢 Tank too low', ok: SCEN[key].report === 'tank' },
  { t: '🔊 Strange noise', ok: SCEN[key].report === 'noise' || key === 'tank' },
].map((c) => ({ ...c, reply: c.ok ? SCEN[key].explain : 'Look at the RED box again. That is what you report.' }));

function scenarioSteps(key, n) {
  const problem = key !== 'normal';
  const steps = [{
    kind: 'choose', icon: '🔎', say: `Situation ${n} of 4: Look at the boxes on the right. Listen. Is everything OK?`,
    hl: ['tFlow', 'tTank', 'tNoise'], onEnter: () => applyScenario(key),
    choices: [
      { t: '✓ Everything is OK', ok: !problem, reply: problem ? 'Look again. One box is RED.' : 'Correct. All green, normal hum. Leave it running.' },
      { t: '✗ Something is wrong', ok: problem, reply: problem ? 'Correct! A red box means a problem.' : 'Look again: every box is green. Nothing to do.' },
    ],
  }];
  if (problem) {
    steps.push({ kind: 'do', icon: '🛑', say: 'Press the red STOP button.', why: 'Always stop first, then tell someone.', hl: ['stop'], done: () => !S().pumpOn, okMsg: 'Stopped. The machine is safe.' });
    steps.push({ kind: 'choose', icon: '📞', say: 'Tell your supervisor: what did you see?', choices: reportChoices(key) });
  }
  return steps;
}

const LESSONS = [
  {
    title: 'Meet the machine', short: 'Meet', setup: () => fresh(),
    steps: [
      { kind: 'info', icon: '👋', say: 'This is pump P-101. It moves water around in a circle. Let\'s meet its 6 main parts.' },
      { kind: 'tapAll', icon: '👆', say: 'Tap each part on the picture, or tap the names below.', parts: MAIN6 },
      { kind: 'choose', icon: '❓', say: 'Which part PUSHES the water?', choices: [
        { t: 'TANK', reply: 'No. The tank only holds the water.' },
        { t: 'PUMP + MOTOR', ok: true, reply: 'Yes! The pump pushes the water, like a heart pushes blood.' },
        { t: 'VALVE', reply: 'No. The valve is a tap. It lets water through.' }] },
      { kind: 'choose', icon: '❓', say: 'Which part do you TURN to control the water?', show: 'COMP_Valve', choices: [
        { t: 'VALVE', ok: true, reply: 'Yes! The valve is your tap.' },
        { t: 'FLOW METER', reply: 'No. The flow meter only shows numbers.' },
        { t: 'PRESSURE GAUGE', reply: 'No. The gauge only shows numbers.' }] },
      { kind: 'choose', icon: '❓', say: 'Which part tells you HOW MUCH water is moving?', choices: [
        { t: 'PRESSURE GAUGE', reply: 'Close, but no. The gauge shows how hard the pump PUSHES.' },
        { t: 'FLOW METER', ok: true, reply: 'Yes! Flow meter = how much water, in litres per minute.' },
        { t: 'TANK', reply: 'No. The tank holds the water.' }] },
      { kind: 'choose', icon: '🚨', say: 'Someone is in danger. Which button do you hit?', show: 'COMP_Panel', choices: [
        { t: 'Big red EMERGENCY STOP', ok: true, reply: 'Yes! E-STOP stops everything at once. Don\'t think, hit it.' },
        { t: 'STOP', reply: 'STOP is for normal stopping. In danger: the big red E-STOP.' },
        { t: 'RESET', reply: 'No. RESET is only used after a problem is fixed.' }] },
    ],
  },
  {
    title: 'How it works', short: 'How it works', setup: () => fresh(),
    steps: [
      { kind: 'info', icon: '🔄', say: 'Water goes round and round: TANK → PUMP → VALVE → back to the TANK.', show: 'COMP_Pump' },
      { kind: 'do', icon: '👁', say: 'Switch the view to X-ray (toolbar, bottom left) to see the water moving inside the pipes.', hl: ['inside'], done: () => scene.xray, okMsg: 'Each dot is water. Blue = low push. Yellow = strong push.' },
      { kind: 'do', icon: '🚰', say: 'Close the valve a little (to less than 40%). Watch the water slow down.', show: 'COMP_Valve', hl: ['valve', 'tFlow'], done: () => S().valveCmd <= 0.4, okMsg: 'Less open = less water. Look: the FLOW number went down.' },
      { kind: 'do', icon: '🚰', say: 'Now close it almost all the way (less than 15%). Use the Close button, one click at a time.', hl: ['valve'], done: () => S().valveCmd <= 0.15 && o.valvePos <= 0.16, okMsg: 'Good.' },
      { kind: 'choose', icon: '❓', say: 'Look at PRESSURE. What happened when you closed the valve?', show: 'COMP_Gauge', hl: ['tPress'], choices: [
        { t: '⬆ It went UP', ok: true, reply: 'Yes! Like a thumb on a garden hose: block the water and the push gets stronger.' },
        { t: '⬇ It went DOWN', reply: 'Look again at the pressure box. The number got bigger.' },
        { t: '= It stayed the same', reply: 'Look again at the pressure box. The number got bigger.' }] },
      { kind: 'do', icon: '🚰', say: 'Open the valve again to about half (40% to 70%).', hl: ['valve'], done: () => S().valveCmd >= 0.4 && S().valveCmd <= 0.7, okMsg: 'Remember: valve more open = more water, less push.' },
    ],
  },
  {
    title: 'Start the pump', short: 'Start', checklist: L3_LIST, interlock: true, setup: () => fresh({ running: false }),
    steps: [
      { kind: 'choose', icon: '🛢', say: 'Step 1: Check the TANK. Is there enough water?', show: 'COMP_Reservoir', hl: ['tTank'], ci: 0, choices: [
        { t: '✓ Yes, enough water', ok: true, reply: 'Right. Never start with an empty tank. The pump would run dry and break.' },
        { t: '✗ No, too low', reply: 'Look at the TANK box: it is green. That means enough water.' }] },
      { kind: 'do', icon: '🚰', say: 'Step 2: Close the valve all the way.', why: 'Starting with the valve closed lets the motor start easy.', show: 'COMP_Valve', hl: ['valve'], ci: 1, done: () => S().valveCmd <= 0.02 && o.valvePos <= 0.03, okMsg: 'Valve closed.' },
      { kind: 'do', icon: '▶', say: 'Step 3: Press the green START button. Watch MOTOR CURRENT.', show: 'COMP_Panel', hl: ['start', 'tAmps'], ci: 2, done: () => running(),
        okMsgFn: () => `Running. Did you see MOTOR CURRENT jump to about ${Math.round(cur.peakAmps)} A? Starting needs a big push for a moment. Now it is only ${o.current.toFixed(1)} A.` },
      { kind: 'do', icon: '⏱', say: 'Step 4: Watch PRESSURE. Wait until it shows about 3 bar.', show: 'COMP_Gauge', hl: ['tPress'], ci: 3, done: () => bar(o.pDischarge) >= 2.9, okMsg: 'The pump is pushing. Do not wait long now. With the valve closed, the pump heats up.' },
      { kind: 'do', icon: '🚰', say: 'Step 5: Open the valve SLOWLY until FLOW turns green.', why: 'Green = 100 to 135 litres per minute.', show: 'COMP_Valve', hl: ['valve', 'tFlow'], ci: 4, done: () => greenFor(3), okMsg: 'FLOW is green. The pump is working properly.' },
      { kind: 'choose', icon: '👀', say: 'Step 6: Look and listen. Is everything normal?', hl: ['tFlow', 'tTank', 'tNoise', 'tTemp'], ci: 5, choices: [
        { t: '✓ Yes, all green, normal hum', ok: true, reply: 'Correct.' },
        { t: '✗ No', reply: 'Look again: everything is green. All good.' }] },
      { kind: 'info', icon: '🏁', say: 'You started the pump! The order: TANK → CLOSE VALVE → START → WAIT → OPEN SLOWLY → CHECK.', ci: 6 },
    ],
  },
  {
    title: 'Stop the pump', short: 'Stop', checklist: L4_LIST, setup: () => fresh({ valve: 0.5 }),
    steps: [
      { kind: 'info', icon: '💥', say: 'Careful: closing the valve FAST makes WATER HAMMER. The water slams to a stop with a loud bang. It can crack pipes.', why: 'Always close slowly: one click on "Close", wait a second, then the next.' },
      { kind: 'do', icon: '🚰', say: 'Step 1: Close the valve SLOWLY, all the way.', show: 'COMP_Valve', hl: ['valve', 'tPress'], ci: 0, hammerCheck: true,
        done: () => o.valvePos <= 0.03 && !cur.hammerInStep, okMsg: 'Closed smoothly. No bang.' },
      { kind: 'do', icon: '■', say: 'Step 2: Press the red STOP button.', show: 'COMP_Panel', hl: ['stop'], ci: 1, done: () => !S().pumpOn, okMsg: 'Motor is slowing down.' },
      { kind: 'do', icon: '⏱', say: 'Step 3: Wait until the sound stops and PRESSURE is 0.', hl: ['tPress', 'tNoise'], ci: 2, done: () => o.rpm < 20 && bar(o.pDischarge) < 0.2, okMsg: 'Stopped and safe.' },
      { kind: 'info', icon: '🏁', say: 'Done! To stop: CLOSE VALVE SLOWLY → STOP → WAIT.', ci: 3 },
    ],
  },
  {
    title: 'Emergency stop', short: 'E-STOP', setup: () => fresh({ valve: 0.5 }),
    steps: [
      { kind: 'info', icon: '🚨', say: 'If someone is in danger, or you see smoke, a big leak or hear a terrible noise: hit the E-STOP. Do not think. Hit it.', show: 'COMP_Panel' },
      { kind: 'do', icon: '🔴', say: 'Press the big red E-STOP now.', hl: ['estop'], done: () => plant.estop, okMsg: 'Everything stopped at once. The red FAULT light is on.' },
      { kind: 'do', icon: '▶', say: 'Now try to press START.', hl: ['start'], done: () => cur.startTried, okMsg: 'It will not start. The E-STOP locks the machine until someone makes it safe.' },
      { kind: 'choose', icon: '❓', say: 'Before the machine can run again, what must happen?', choices: [
        { t: 'The danger is checked and gone', ok: true, reply: 'Yes. Never restart until the danger is gone and your supervisor agrees.' },
        { t: 'Press START harder', reply: 'No. The E-STOP blocks START on purpose.' },
        { t: 'Just wait 5 seconds', reply: 'No. Waiting does not make it safe. Someone must check.' }] },
      { kind: 'do', icon: '🔄', say: 'It is safe now. Release the E-STOP (twist it). Here: press the E-STOP button again.', hl: ['estop'], done: () => !plant.estop, okMsg: 'Released. But the machine is still locked.' },
      { kind: 'do', icon: '↺', say: 'Press RESET to unlock the machine.', hl: ['reset'], done: () => cur.resetOk, okMsg: 'Unlocked. The FAULT light is off.' },
      { kind: 'info', icon: '🏁', say: 'To run again, use the normal start: close valve → START → open slowly. E-STOP: HIT it. Check it is safe. Release. RESET.' },
    ],
  },
  {
    title: 'The machine protects itself', short: 'Trips', setup: () => fresh({ valve: 0.5 }),
    steps: [
      { kind: 'info', icon: '🛡', say: 'The machine has safety switches. If something goes badly wrong, it switches itself off. That is called a TRIP.' },
      { kind: 'do', icon: '🌡', say: 'Close the valve all the way, then watch PUMP TEMP. (Time runs fast here.)', hl: ['valve', 'tTemp'], speed: 8,
        done: () => plant.trip === 'OVERHEAT', okMsg: 'TRIPPED! With no water moving, the pump only heats the water inside it. It got too hot and switched itself off.' },
      { kind: 'choose', icon: '❓', say: 'Why did the pump trip?', choices: [
        { t: 'Valve closed too long', ok: true, reply: 'Correct. Never leave the pump running with the valve closed.' },
        { t: 'The tank was empty', reply: 'No. Look at TANK: it is green.' },
        { t: 'Someone pressed STOP', reply: 'No. Nobody touched STOP. The pump got too hot.' }] },
      { kind: 'do', icon: '↺', say: 'Press RESET now.', hl: ['reset'], done: () => cur.resetRefused, okMsg: 'Refused! It is still too hot. The protection will not let you restart a hot pump.' },
      { kind: 'do', icon: '⏳', say: 'Wait until PUMP TEMP is below 60 °C, then press RESET. (Time runs fast.)', hl: ['tTemp', 'reset'], speed: 4, done: () => cur.resetOk, okMsg: 'Reset done. Machine unlocked.' },
      { kind: 'info', icon: '🏁', say: 'Rule: if the machine trips, find out WHY before you press RESET. Tell your supervisor every trip.' },
    ],
  },
  {
    title: 'Spot a problem', short: 'Problems', setup: () => fresh({ valve: 0.5 }),
    steps: [
      { kind: 'info', icon: '🚦', say: 'The golden rule: GREEN = OK. RED = STOP the pump and TELL your supervisor.', why: 'You do not repair the machine. Your job is to notice, stop it safely, and report. Red alarm bars on the right help you.', hl: ['tFlow', 'tTank', 'tNoise'] },
      ...scenarioSteps('filter', 1), ...scenarioSteps('normal', 2), ...scenarioSteps('tank', 3), ...scenarioSteps('noise', 4),
      { kind: 'info', icon: '🏁', say: 'Great. You can spot problems. GREEN = OK. RED = STOP + TELL.' },
    ],
  },
  {
    title: 'Do it alone', short: 'Do it alone', interlock: true, test: true, setup: () => { fresh({ running: false }); job.reset(); },
    steps: [
      { kind: 'info', icon: '🎓', say: 'Final test. Do the real job on your own. No arrows this time. Press "Help" if you get stuck (it costs a star).' },
      { kind: 'do', icon: '▶', say: 'Start the pump and run it with FLOW in the green.', help: 'TANK → CLOSE VALVE → START → WAIT for 3 bar → OPEN SLOWLY until FLOW is green.', done: () => greenFor(4), okMsg: 'Running well.' },
      { kind: 'do', icon: '👀', say: 'Now keep watching the machine. If something goes wrong, act.', help: 'Watch the boxes and the alarm bars. RED = STOP + TELL.', onEnter: () => job.arm(), done: () => job.fault && !S().pumpOn, okMsg: 'You stopped it.' },
      { kind: 'choose', icon: '📞', say: 'Tell your supervisor: what did you see?', choicesFn: () => reportChoices(job.fault) },
      { kind: 'result' },
    ],
  },
];

// ------------------------------------------------------------------ final-test problem generator
const job = {
  reset() { this.fault = null; this.at = null; this.mistakes = []; this.helps = 0; },
  arm() { this.at = S().t + 10 + Math.random() * 8; this.kind = ['filter', 'tank', 'noise'][Math.floor(Math.random() * 3)]; },
  tick(dt) {
    const s = S();
    if (this.at == null || s.t < this.at || (!s.pumpOn && !this.fault)) return;
    if (!this.fault) this.fault = this.kind;
    if (this.fault === 'filter') s.faults.strainer_clog = Math.min(0.95, s.faults.strainer_clog + dt / 5);
    if (this.fault === 'noise') s.faults.bearing_wear = Math.min(1, s.faults.bearing_wear + dt / 5);
    if (this.fault === 'tank') s.level = Math.max(0.14, s.level - dt * 0.08);
  },
  mistake(msg) { if (cur.lesson.test && !this.mistakes.includes(msg)) this.mistakes.push(msg); },
};
job.reset();

// ------------------------------------------------------------------ lesson state
const cur = { li: 0, si: 0, lesson: LESSONS[0], step: null, solved: false, reply: null, tapped: new Set(), picked: new Set(), greenSince: null };
const done = new Set();
function greenFor(sec) { return cur.greenSince != null && S().t - cur.greenSince >= sec; }

// ------------------------------------------------------------------ voice + sound
let voice = true;
function say(text) {
  if (!voice || !('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/→/g, ', then ').replace(/[✓✗⬆⬇=🛢🚰▶■⏱👀🏁📞🔊🚨🔴🔄↺🌡⏳🛡💥]/gu, ''));
  u.rate = 0.92;
  speechSynthesis.speak(u);
}
const audio = new AudioEngine();
const AUDIO_PROFILE = { channels: { audio: true, sonify: false } };
const NO_FRAME = { touched: null, fallbacks: [] };

// ------------------------------------------------------------------ 3D scene (existing viewer, factory model)
const scene = new MachineScene($('c'), { onPick: (c) => c && pickPart(c) });
scene.scene.background = new Color(0x0a0a0b);
scene.scene.fog.color.set(0x0a0a0b);
scene.scene.fog.near = 9; scene.scene.fog.far = 26;
scene.renderer.toneMappingExposure = 0.82;
for (const ch of scene.scene.children) {
  if ((ch.isMesh && ch.geometry.type === 'CircleGeometry') || ch.type === 'GridHelper') ch.visible = false;
}
let calloutComp = null, calloutText = '';
function showCallout(comp, text) {
  calloutComp = comp; calloutText = text;
  if (scene.anchors) scene.setFocus(comp);
}
const hmi = { tex: null, canvas: null, lamps: {} };

function pickPart(c) {
  const p = PART[c];
  if (!p) return;
  showCallout(c, p.name);
  if (cur.step?.kind === 'tapAll' && cur.step.parts.includes(c)) {
    cur.tapped.add(c);
    audio.earcon('touch');
    if (cur.step.parts.every((x) => cur.tapped.has(x))) solve('You know all 6 parts!');
    else render();
  }
  cur.reply = { cls: 'info', text: `${p.name}: ${p.line}` };
  renderReply();
  say(`${p.name}. ${p.line}`);
}

// ------------------------------------------------------------------ controls
function pressStart() {
  cur.startTried = true;
  if (S().pumpOn) return;
  if (!plant.estop && !plant.trip) {
    if (o.level < 0.25) { coachNote('Do not start: the tank is too low. The pump would run dry.', true); job.mistake('Tried to start with an empty tank'); return; }
    if (cur.lesson.interlock && o.valvePos > 0.08) {
      if (!cur.lesson.test) { coachNote('Not yet! Close the valve first, then press START.', true); return; }
      job.mistake('Started with the valve open');
      coachNote('Remember: close the valve before START.', true);
    }
  }
  const r = plant.start();
  if (!r.ok) { coachNote(r.why, true); return; }
  cur.peakAmps = 0;
  audio.earcon('event');
}
function pressStop() {
  if (!S().pumpOn) return;
  plant.stop();
  audio.earcon('stop');
  if (cur.lesson.test && cur.si === 2 && !job.fault) {
    job.mistake('Stopped when everything was green');
    coachNote('Everything was green, so there was no need to stop. Start it again the right way.', true);
  }
}
function pressEStop() {
  if (!plant.estop) { plant.pressEStop(); audio.earcon('stop'); say('Emergency stop.'); }
  else { plant.releaseEStop(); audio.earcon('detent'); coachNote('E-STOP released. Press RESET to unlock the machine.'); }
}
function pressReset() {
  const r = plant.resetTrip();
  if (!r.ok) { cur.resetRefused = true; coachNote(r.why, true); return; }
  cur.resetOk = true;
  audio.earcon('event');
}
function setValve(v) {
  const nv = Math.max(0, Math.min(1, v));
  if (Math.round(nv * 6) !== Math.round(S().valveCmd * 6)) audio.earcon('detent'); // click only on detents
  plant.setValve(nv);
}
function coachNote(text, bad = false) {
  cur.reply = { cls: bad ? 'no' : 'info', text };
  renderReply();
  if (bad) audio.earcon('wrong');
  say(text);
}
function banner(text) {
  const b = $('banner');
  b.textContent = text;
  b.hidden = false;
  clearTimeout(banner.t);
  banner.t = setTimeout(() => (b.hidden = true), 6000);
  say(text);
}

// Plant events → coaching
function handleEvents() {
  for (const e of plant.events.splice(0)) {
    if (e.type === 'hammer') {
      audio.earcon('stop'); setTimeout(() => audio.earcon('stop'), 120);
      if (cur.step?.hammerCheck) cur.hammerInStep = true;
      plant.hammerPeak = 0;
      // report the real peak once the surge has built up
      setTimeout(() => {
        const jump = (Math.max(e.kPa, plant.hammerPeak) / 100).toFixed(1);
        if (cur.step?.hammerCheck) coachNote(`BANG! Too fast. That was WATER HAMMER: the pressure jumped by ${jump} bar. Open the valve to half again, then close it slowly, one click at a time.`, true);
        else { banner(`BANG! Water hammer: the valve was closed too fast (+${jump} bar). Close valves slowly.`); job.mistake('Closed the valve too fast (water hammer)'); }
      }, 400);
    }
    if (e.type === 'trip') { audio.earcon('wrong'); if (cur.li !== 5) banner(`TRIP: ${TRIP_TEXT[e.code]}. Tell your supervisor.`); if (e.code === 'OVERHEAT') job.mistake('Pump overheated: valve closed too long'); }
    if (e.type === 'alarm' && e.code === 'TAH' && cur.li !== 5) { banner('Pump getting HOT! Open the valve, or stop the pump.'); job.mistake('Left the valve closed too long while running'); }
  }
}

// ------------------------------------------------------------------ step engine
function startLesson(li) {
  cur.li = li; cur.lesson = LESSONS[li];
  setView(false);
  cur.lesson.setup();
  plant.events.length = 0;
  cur.greenSince = null;
  enterStep(0);
}
function enterStep(si) {
  cur.si = si;
  cur.step = cur.lesson.steps[si];
  Object.assign(cur, { solved: false, reply: null, tapped: new Set(), picked: new Set(), hammerInStep: false, startTried: false, resetOk: false, resetRefused: false, peakAmps: 0 });
  calloutComp = null;
  cur.step.onEnter?.();
  if (cur.step.show && !cur.lesson.test) showCallout(cur.step.show, PART[cur.step.show].name);
  if (cur.step.kind === 'info' || cur.step.kind === 'result') cur.solved = true;
  render();
  if (cur.step.kind !== 'result') say([cur.step.say, cur.step.why].filter(Boolean).join(' '));
}
function solve(msg) {
  if (cur.solved) return;
  cur.solved = true;
  cur.reply = msg ? { cls: 'ok', text: '✓ ' + msg } : null;
  audio.earcon('success');
  render();
  say(msg ? 'Well done. ' + msg : 'Well done.');
  setTimeout(() => $('btnNext')?.focus(), 50);
}
function next() {
  if (cur.solved) ses.les[cur.li].steps.add(cur.si);
  if (cur.si + 1 < cur.lesson.steps.length) enterStep(cur.si + 1);
  else {
    done.add(cur.li);
    if (cur.li + 1 < LESSONS.length) startLesson(cur.li + 1);
  }
}
function choose(i) {
  const st = cur.step;
  const c = (st.choicesFn ? st.choicesFn() : st.choices)[i];
  if (cur.solved || !c) return;
  cur.picked.add(i);
  if (c.ok) { cur.solved = true; cur.reply = { cls: 'ok', text: '✓ ' + c.reply }; audio.earcon('success'); }
  else { cur.reply = { cls: 'no', text: c.reply }; audio.earcon('wrong'); job.mistake(`Wrong answer: "${c.t}"`); ses.les[cur.li].mistakes++; }
  render();
  say(c.reply);
  if (c.ok) setTimeout(() => $('btnNext')?.focus(), 50);
}

// ------------------------------------------------------------------ rendering
// Strip emoji and decorative symbols: the interface speaks in words, not pictographs.
const clean = (t) => String(t).replace(/[\p{Extended_Pictographic}←-⇿⬀-⯿✀-➿■-◿]️?/gu, '').replace(/^\s*[=+]\s+/, '').replace(/\s{2,}/g, ' ').trim();
const ICON = {
  ok: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.6L16 9.5"/></svg>',
  no: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.4v.1"/></svg>',
  info: '<svg viewBox="0 0 24 24"><path d="M12 3.5 13.8 9l5.7.3-4.5 3.5 1.6 5.6L12 15.2l-4.6 3.2L9 12.8 4.5 9.3l5.7-.3z"/></svg>',
};
const TIP_HEAD = { ok: 'Correct', no: 'Not quite', info: 'Note' };
function stepLabel(st) {
  if (st.kind === 'result') return 'Result';
  let t = clean(st.say).replace(/^Step \d+:\s*/, '').replace(/^Situation (\d) of 4:.*/, 'Situation $1');
  t = t.split(/[.(]/)[0];
  return t.length > 34 ? t.slice(0, 33).trim() + '…' : t;
}
function renderProgress() {
  // build the lesson balls once (so the slide-in animation plays once), then only update state
  if ($('progress').children.length !== LESSONS.length) {
    $('progress').innerHTML = LESSONS.map((l, i) => `<button class="p" style="--i:${i}" data-l="${i}" title="${esc(l.title)}"><span class="n">${String(i + 1).padStart(2, '0')}</span><span class="t">${esc(l.title)}</span></button>`).join('');
    $('progress').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => startLesson(+b.dataset.l)));
  }
  [...$('progress').children].forEach((b, i) => {
    b.className = `p ${i === cur.li ? 'cur' : ''} ${done.has(i) ? 'done' : ''}`;
    b.setAttribute('aria-current', i === cur.li ? 'step' : 'false');
  });
  const words = cur.lesson.title.split(' ');
  $('lessonTitle').innerHTML = `<span>${esc(words[0])}</span> <em>${esc(words.slice(1).join(' '))}</em>`;
  $('lessonSub').textContent = `Lesson ${cur.li + 1} of ${LESSONS.length} · P-101 transfer pump`;
  const steps = cur.lesson.steps.filter((x) => x.kind !== 'result');
  $('stepBar').innerHTML = steps.map((st, i) => {
    const state = i < cur.si || (i === cur.si && cur.solved) ? 'done' : i === cur.si ? 'cur' : '';
    return `<i class="${state}" title="${esc(stepLabel(st))}"></i>`;
  }).join('');
  $('coachKicker').textContent = cur.lesson.test ? 'Final test · no guidance' : cur.lesson.checklist ? 'Procedure' : 'Instruction';
}
function renderHighlights() {
  document.querySelectorAll('.hl, .hl-btn').forEach((e) => e.classList.remove('hl', 'hl-btn'));
  if (cur.lesson.test || cur.solved) return;
  const map = { start: ['btnStart', 'hl-btn'], stop: ['btnStop', 'hl-btn'], reset: ['btnReset', 'hl-btn'], estop: ['btnEStop', 'hl-btn'], inside: ['btnInside', 'hl-btn'], valve: [null, 'hl'] };
  for (const k of cur.step.hl || []) {
    const [id, cls] = map[k] || [k, 'hl'];
    (id ? $(id) : document.querySelector('.valve'))?.classList.add(cls);
  }
}
function render() {
  renderProgress();
  renderHighlights();
  const st = cur.step, L = cur.lesson;
  if (st.kind === 'result') return renderResult();
  const nSteps = L.steps.filter((x) => x.kind !== 'result').length;
  $('stepCount').textContent = `${cur.si + 1}/${nSteps}`;
  let acts = '';
  if (st.kind === 'tapAll') acts = st.parts.map((p) => `<button class="opt ${cur.tapped.has(p) ? 'tapped' : ''}" data-part="${p}">${esc(PART[p].name.charAt(0) + PART[p].name.slice(1).toLowerCase())}</button>`).join('');
  if (st.kind === 'choose') {
    acts = (st.choicesFn ? st.choicesFn() : st.choices).map((c, i) => {
      const cls = cur.picked.has(i) ? (c.ok ? 'right' : 'wrong') : '';
      return `<button class="opt ${cls}" data-choice="${i}" ${cur.solved ? 'disabled' : ''}>${esc(clean(c.t))}</button>`;
    }).join('');
  }
  if (st.kind === 'do' && !cur.solved) acts = `<span class="waiting">${st.speed ? `Time runs ${st.speed}× faster · ` : ''}Waiting for you on the machine</span>`;
  if (L.test && st.help && !cur.solved) acts += ` <button class="pill" id="btnHelp">Hint</button>`;
  if (cur.solved) {
    const label = cur.si + 1 < L.steps.length ? 'Continue' : cur.li + 1 < LESSONS.length ? `Next: ${LESSONS[cur.li + 1].title}` : 'Finish';
    acts += ` <button class="pill primary" id="btnNext">${esc(label)}</button>`;
  }
  $('coach').innerHTML = `
    <div class="say">${esc(clean(st.say))}</div>
    ${st.why ? `<div class="why">${esc(clean(st.why))}</div>` : ''}
    <div class="acts">${acts}</div>
    <div id="reply"></div>`;
  $('coach').querySelectorAll('[data-choice]').forEach((b) => b.addEventListener('click', () => choose(+b.dataset.choice)));
  $('coach').querySelectorAll('[data-part]').forEach((b) => b.addEventListener('click', () => pickPart(b.dataset.part)));
  $('btnNext')?.addEventListener('click', next);
  $('btnHelp')?.addEventListener('click', () => { job.helps++; coachNote(st.help); });
  renderReply();
}
function renderReply() {
  const el = $('reply');
  if (!el) return;
  const r = cur.reply;
  el.innerHTML = r ? `<div class="tip ${r.cls}">${ICON[r.cls] || ICON.info}<div><b>${TIP_HEAD[r.cls] || 'Note'}</b>${esc(clean(r.text))}</div></div>` : '';
}
function renderResult() {
  const m = job.mistakes.length, h = job.helps;
  const stars = Math.max(1, 3 - Math.min(2, m + h));
  done.add(cur.li);
  renderProgress();
  $('stepCount').textContent = `${stars}/3`;
  $('coachKicker').textContent = 'Result';
  $('coach').innerHTML = `
    <div class="say">${stars === 3 ? 'You can run P-101 on your own.' : stars === 2 ? 'Nearly there. One thing to practise.' : 'Finished. Run through the steps once more.'}</div>
    <div class="stars" aria-label="${stars} of 3">${[0, 1, 2].map((i) => `<i class="${i < stars ? 'on' : ''}"></i>`).join('')}</div>
    <div class="why">${m ? 'To practise: ' + job.mistakes.map(esc).join('; ') + '.' : 'No mistakes.'} ${h ? `Hints used: ${h}.` : ''}</div>
    ${stars === 3 ? '<div class="badge">P-101 Operator · Level 1</div>' : ''}
    <div class="acts"><button class="pill primary" id="btnAgain">Take the test again</button><button class="pill" id="btnHome2">Back to lesson 1</button></div>`;
  $('btnAgain').addEventListener('click', () => startLesson(LESSONS.length - 1));
  $('btnHome2').addEventListener('click', () => startLesson(0));
  say(`${stars} of 3. ${m ? 'To practise: ' + job.mistakes.join('. ') : 'No mistakes.'}`);
}

function setTile(id, j, valHtml) {
  const t = $(id);
  t.classList.remove('ok', 'warn', 'bad');
  if (j.cls) t.classList.add(j.cls);
  if (valHtml != null) t.querySelector('.val').innerHTML = valHtml;
  t.querySelector('.st').textContent = j.st;
}
function renderTiles() {
  const j = judge();
  $('vFlow').textContent = Math.round(o.Qmeter);
  setTile('tFlow', j.flow);
  $('vPress').textContent = bar(o.pGauge).toFixed(1);
  setTile('tPress', j.press);
  $('vTank').textContent = Math.round(o.level * 100);
  setTile('tTank', j.tank);
  setTile('tNoise', j.noise, j.noise.v);
  $('vAmps').textContent = o.current.toFixed(1);
  setTile('tAmps', j.amps);
  $('vTemp').textContent = Math.round(o.casingT);
  setTile('tTemp', j.temp);
  const sb = $('stateBar');
  sb.className = 'state ' + ({ RUNNING: 'run', STARTING: 'start', STOPPING: 'start', TRIPPED: 'trip', 'E-STOP': 'trip' }[o.state] || '');
  $('stateTxt').textContent = o.state;
  $('alarms').innerHTML = o.alarms.map(([, text, p]) => `<li class="p${p}"><span>${esc(text)}</span><span class="sev">${p >= 3 ? 'Alarm' : 'Warning'}</span></li>`).join('');
  if (document.activeElement !== $('valve')) $('valve').value = Math.round(S().valveCmd * 100);
  updateDial();
  $('btnStart').disabled = S().pumpOn;
  $('btnStop').disabled = !S().pumpOn;
  $('btnEStop').setAttribute('aria-pressed', String(plant.estop));
  $('btnEStop').title = plant.estop ? 'E-STOP pressed: press again to release' : 'Emergency stop';
  $('btnReset').disabled = !plant.trip && !plant.estop && !plant.needsReset;
  if (o.state === 'LOCKED') sb.className = 'state trip';
}

// Cabinet pilot lamps and HMI screen on the 3D model mirror the plant state.
function setupCabinet() {
  const root = scene.root;
  for (const n of ['Lamp_Power', 'Lamp_Run', 'Lamp_Fault']) {
    root.traverse((x) => { if (x.isMesh && x.name.startsWith(n) && !x.name.includes('Ring') && !x.name.includes('Lbl')) hmi.lamps[n] = x; });
  }
  let screen = null;
  root.traverse((x) => { if (x.isMesh && x.name.startsWith('HMI_Screen')) screen = x; });
  if (screen) {
    hmi.canvas = document.createElement('canvas');
    hmi.canvas.width = 640; hmi.canvas.height = 400;
    hmi.tex = new CanvasTexture(hmi.canvas);
    hmi.tex.flipY = false;
    hmi.tex.colorSpace = SRGBColorSpace;
    screen.material = screen.material.clone();
    screen.material.map = hmi.tex; screen.material.emissiveMap = hmi.tex;
    screen.material.color.set(0xffffff); screen.material.emissive.set(0xffffff); screen.material.emissiveIntensity = 0.8;
  }
  // only the machine and cabinet cast shadows (the hall roof would shade everything)
  root.traverse((x) => {
    if (!x.isMesh) return;
    let p = x, inComp = false;
    while (p) { if ((p.name || '').startsWith('COMP_')) { inComp = true; break; } p = p.parent; }
    x.castShadow = inComp;
  });
}
function updateCabinet() {
  const L = hmi.lamps;
  const lit = (m, on, col) => { if (!m) return; m.material.emissive.set(col); m.material.emissiveIntensity = on ? 3 : 0; };
  lit(L.Lamp_Power, true, 0xffffff);
  lit(L.Lamp_Run, o.state === 'RUNNING' || o.state === 'STARTING', 0x2bd65a);
  lit(L.Lamp_Fault, (o.state === 'TRIPPED' || o.state === 'E-STOP') && Math.floor(performance.now() / 400) % 2 === 0, 0xff2a1a);
  if (!hmi.canvas) return;
  const g = hmi.canvas.getContext('2d');
  const W = 640, H = 400;
  g.fillStyle = '#0d1b26'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#16324a'; g.fillRect(0, 0, W, 54);
  g.fillStyle = '#e6f0f6'; g.font = 'bold 30px system-ui'; g.fillText('P-101 TRANSFER PUMP', 18, 38);
  const col = { RUNNING: '#2bd65a', STARTING: '#f2b705', STOPPING: '#f2b705', TRIPPED: '#ff3b2f', 'E-STOP': '#ff3b2f' }[o.state] || '#9aa5ae';
  g.fillStyle = col; g.fillRect(430, 10, 196, 34);
  g.fillStyle = '#0d1b26'; g.font = 'bold 24px system-ui'; g.textAlign = 'center'; g.fillText(o.state, 528, 36); g.textAlign = 'left';
  const rows = [['FLOW FT-104', `${o.Qmeter.toFixed(0)} L/min`], ['PRESSURE PI-103', `${bar(o.pGauge).toFixed(2)} bar`], ['TANK TK-100', `${Math.round(o.level * 100)} %`],
    ['MOTOR', `${o.current.toFixed(1)} A`], ['PUMP TEMP', `${o.casingT.toFixed(0)} °C`], ['VALVE V-102', `${Math.round(o.valvePos * 100)} %`]];
  rows.forEach(([k, v], i) => {
    const y = 96 + i * 44;
    g.fillStyle = '#8fb3c9'; g.font = '24px system-ui'; g.fillText(k, 24, y);
    g.fillStyle = '#ffffff'; g.font = 'bold 30px ui-monospace, Consolas, monospace'; g.textAlign = 'right'; g.fillText(v, 616, y); g.textAlign = 'left';
  });
  if (o.alarms.length) { g.fillStyle = '#ff3b2f'; g.fillRect(0, H - 40, W, 40); g.fillStyle = '#fff'; g.font = 'bold 22px system-ui'; g.fillText('⚠ ' + o.alarms[0][1], 16, H - 12); }
  hmi.tex.needsUpdate = true;
}

// ------------------------------------------------------------------ main loop
let last = performance.now(), lastUi = 0, lastHmi = 0, acc = 0;
function frame(nowMs) {
  const raw = Math.min(1, (nowMs - last) / 1000);
  last = nowMs;
  acc += raw * (cur.step?.speed || 1);
  while (acc >= DT) { plant.step(DT); job.tick(DT); acc -= DT; cur.peakAmps = Math.max(cur.peakAmps || 0, plant.current); }
  o = plant.read();
  sampleSession(raw);
  for (const e of plant.events) logEvent(e);
  handleEvents();
  if (cur.step?.hammerCheck && cur.hammerInStep && o.valvePos >= 0.4) { cur.hammerInStep = false; coachNote('Good. Now close it SLOWLY: one click, wait, next click.'); }
  cur.greenSince = judge().flow.cls === 'ok' ? (cur.greenSince ?? S().t) : null;
  if (cur.step?.kind === 'do' && !cur.solved && cur.step.done()) solve(cur.step.okMsgFn ? cur.step.okMsgFn() : cur.step.okMsg);

  audio.update(o, S(), NO_FRAME, AUDIO_PROFILE, false);
  audio.setListener(scene.camera);
  scene.update({ ...o, pDischarge: o.pGauge }, S(), Math.min(0.1, raw), nowMs / 1000, false);
  renderMarkers();
  if (nowMs - lastUi > 150) { lastUi = nowMs; renderTiles(); }
  if (nowMs - lastHmi > 400 && scene.root) { lastHmi = nowMs; updateCabinet(); }
  requestAnimationFrame(frame);
}
// ------------------------------------------------------------------ session dashboard (below the simulator)
const ses = { t0: Date.now(), hist: [], events: [], active: 0, peakA: 0, maxT: 22, run: 0, kwh: 0, n: { start: 0, trip: 0, estop: 0, hammer: 0 }, les: LESSONS.map(() => ({ steps: new Set(), mistakes: 0, time: 0 })) };
let lastSample = 0;
function sampleSession(raw) {
  if (!cur.step) return;
  ses.active += raw;
  ses.les[cur.li].time += raw;
  ses.peakA = Math.max(ses.peakA, o.current); ses.maxT = Math.max(ses.maxT, o.casingT);
  if (o.rpm > 50) { ses.run += raw * (cur.step.speed || 1); ses.kwh += (o.powerKW * raw * (cur.step.speed || 1)) / 3600; }
  const now = Date.now();
  if (now - lastSample > 500) { lastSample = now; ses.hist.push({ w: now, flow: o.Qmeter, p: o.pGauge / 100, temp: o.casingT, amps: o.current }); while (ses.hist.length && now - ses.hist[0].w > 180000) ses.hist.shift(); }
}
const EV = { start: ['good', 'Pump started'], stop: ['info', 'Pump stopped'], trip: ['alarm', 'Trip'], estop: ['alarm', 'E-STOP pressed'], estop_released: ['info', 'E-STOP released'], reset: ['info', 'Reset'], hammer: ['warn', 'Water hammer'], alarm: ['warn', 'Alarm'] };
function logEvent(e) {
  const [sev, label] = EV[e.type] || ['info', e.type];
  if (ses.n[e.type] != null) ses.n[e.type]++;
  const text = e.type === 'trip' ? `Trip: ${TRIP_TEXT[e.code]}` : e.type === 'alarm' ? e.text : e.type === 'hammer' ? `${label} +${(e.kPa / 100).toFixed(1)} bar` : label;
  ses.events.unshift({ w: Date.now(), sev: e.type === 'alarm' && /TRIP|E-STOP/.test(e.text) ? 'alarm' : sev, text, where: `Lesson ${cur.li + 1}` });
  ses.events.length = Math.min(ses.events.length, 60);
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const CH = { line: '#7f9c30', grid: 'rgba(255,255,255,.06)', ink: '#6b6a66' };
const TRENDS = [['trFlow', 'flow', 0, 160, 'L/min', 0], ['trPress', 'p', 0, 6, 'bar', 2], ['trTemp', 'temp', 20, 90, '°C', 0], ['trAmps', 'amps', 0, 30, 'A', 1]];
const hover = {};
function drawTrend([id, key, lo, hi, unit, dp]) {
  const cv = $(id); const W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
  const r = devicePixelRatio || 1; cv.width = W * r; cv.height = H * r;
  const g = cv.getContext('2d'); g.scale(r, r);
  const now = Date.now(), X = (w) => W - ((now - w) / 180000) * W, Y = (v) => H - 6 - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - 14);
  g.strokeStyle = CH.grid; g.lineWidth = 1;
  for (let k = 0; k <= 2; k++) { const y = 8 + k * ((H - 14) / 2); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  g.fillStyle = CH.ink; g.font = '10px Manrope, system-ui'; g.fillText(`${hi}`, 2, 10); g.fillText(`${lo}`, 2, H - 8);
  const h = ses.hist; if (h.length > 1) { g.strokeStyle = CH.line; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); h.forEach((p, i) => (i ? g.lineTo(X(p.w), Y(p[key])) : g.moveTo(X(p.w), Y(p[key])))); g.stroke(); }
  const last = h[h.length - 1];
  if (last) { g.fillStyle = CH.line; g.strokeStyle = '#161617'; g.lineWidth = 2; g.beginPath(); g.arc(X(last.w), Y(last[key]), 4, 0, 7); g.fill(); g.stroke(); $(id + 'V').innerHTML = `${last[key].toFixed(dp)}<small>${unit}</small>`; }
  const hx = hover[id]; const tip = cv.parentElement.querySelector('.tt');
  if (hx != null && h.length) {
    const p = h.reduce((a, b) => (Math.abs(X(b.w) - hx) < Math.abs(X(a.w) - hx) ? b : a));
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(p.w), 0); g.lineTo(X(p.w), H); g.stroke();
    tip.hidden = false; tip.style.left = `${X(p.w) + 14}px`; tip.style.top = `${Y(p[key]) + 40}px`;
    tip.innerHTML = `${p[key].toFixed(dp)} ${unit}<span>${Math.round((now - p.w) / 1000)} s ago</span>`;
  } else if (tip) tip.hidden = true;
}
TRENDS.forEach((t) => {
  const cv = $(t[0]); const tip = document.createElement('div'); tip.className = 'tt'; tip.hidden = true; cv.parentElement.appendChild(tip);
  cv.addEventListener('mousemove', (e) => { hover[t[0]] = e.offsetX; drawTrend(t); });
  cv.addEventListener('mouseleave', () => { hover[t[0]] = null; drawTrend(t); });
});
function setDk(id, big, sub, cls = '') { const el = $(id); el.className = `dcard dk ${cls}`; el.querySelector('.big').innerHTML = big; el.querySelector('.sub').textContent = sub; }
function renderDash() {
  const total = LESSONS.reduce((a, l) => a + l.steps.filter((s) => s.kind !== 'result').length, 0);
  const doneSteps = ses.les.reduce((a, l) => a + l.steps.size, 0);
  const mistakes = ses.les.reduce((a, l) => a + l.mistakes, 0);
  const nextL = LESSONS.findIndex((_, i) => !done.has(i));
  setDk('dkLessons', `${done.size}<em>/${LESSONS.length}</em>`, nextL >= 0 ? `next: ${LESSONS[nextL].title}` : 'all lessons done', 'hi');
  setDk('dkSteps', `${doneSteps}<em>/${total}</em>`, 'across all lessons');
  setDk('dkMistakes', `${mistakes}`, mistakes ? 'see lesson table to practise' : 'none yet', mistakes ? 'bad' : '');
  setDk('dkTime', mmss(ses.active), 'active time');
  const tested = done.has(LESSONS.length - 1);
  const stars = Math.max(1, 3 - Math.min(2, job.mistakes.length + job.helps));
  setDk('dkTest', tested ? `${stars}<em>/3</em>` : '—', tested ? (stars === 3 ? 'Operator · Level 1' : 'practise and retake') : 'not taken yet');
  $('dSub').textContent = `Operator OP · started ${new Date(ses.t0).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · now in lesson ${cur.li + 1}`;
  TRENDS.forEach(drawTrend);
  $('evCount').textContent = ses.events.length;
  $('evList').innerHTML = ses.events.length ? ses.events.map((e) => `<li class="${e.sev}"><span class="sv">${e.sev === 'alarm' ? 'Alarm' : e.sev === 'warn' ? 'Warning' : e.sev === 'good' ? 'Run' : 'Info'}</span><span class="et">${esc(e.text)}</span><span class="ew">${new Date(e.w).toLocaleTimeString()} · ${e.where}</span></li>`).join('') : '<li class="empty">Nothing yet. Start, stop, alarms and trips appear here.</li>';
  $('lessonRows').innerHTML = LESSONS.map((l, i) => {
    const n = l.steps.filter((s) => s.kind !== 'result').length, d = ses.les[i].steps.size;
    const st = done.has(i) ? '<span class="st done">Done</span>' : i === cur.li ? '<span class="st now">In progress</span>' : '<span class="st">Not started</span>';
    return `<tr><td>${String(i + 1).padStart(2, '0')}</td><td class="name">${esc(l.title)}</td><td>${st}</td><td><div class="prog"><i style="width:${(100 * d) / n}%"></i></div></td><td>${ses.les[i].mistakes}</td><td>${mmss(ses.les[i].time)}</td></tr>`;
  }).join('');
  $('counters').innerHTML = [['Run time', mmss(ses.run), ''], ['Starts', ses.n.start, ''], ['Energy', ses.kwh.toFixed(3), 'kWh'], ['Peak current', ses.peakA.toFixed(1), 'A'], ['Max pump temp', ses.maxT.toFixed(0), '°C'], ['Water hammer', ses.n.hammer, ''], ['Trips', ses.n.trip, ''], ['E-STOPs', ses.n.estop, '']]
    .map(([k, v, u]) => `<div><span>${k}</span><b>${v}${u ? `<small>${u}</small>` : ''}</b></div>`).join('');
}

// Issue markers drawn in the scene at the part concerned (dashed ring + glowing dot + label).
const ALARM_COMP = { LAL: 'COMP_Reservoir', FAL: 'COMP_FlowMeter', VAH: 'COMP_Pump', TAH: 'COMP_Pump', AIR: 'COMP_Pump', TRIP: 'COMP_Panel', ESTOP: 'COMP_Panel', RST: 'COMP_Panel' };
const markerEls = new Map();
function renderMarkers() {
  if (!scene.anchors) return;
  const want = new Map();
  for (const [code, text, p] of o.alarms) {
    const comp = ALARM_COMP[code];
    if (!comp) continue;
    const m = want.get(comp) || { cls: 'w', text: [] };
    if (p >= 3) m.cls = 'a';
    m.text.push(text.replace(/\s*\(.*\)$/, ''));
    want.set(comp, m);
  }
  if (calloutComp && !want.has(calloutComp)) want.set(calloutComp, { cls: 'f', text: [calloutText.charAt(0) + calloutText.slice(1).toLowerCase()] });
  for (const [comp, el] of markerEls) if (!want.has(comp)) { el.remove(); markerEls.delete(comp); }
  for (const [comp, m] of want) {
    let el = markerEls.get(comp);
    if (!el) {
      el = document.createElement('div');
      el.innerHTML = '<div class="ring"></div><div class="dot"></div><div class="tag"></div>';
      $('markers').appendChild(el);
      markerEls.set(comp, el);
    }
    el.className = 'mk ' + m.cls;
    const label = m.text.join(' · ');
    if (el.lastChild.textContent !== label) el.lastChild.textContent = label;
    const p = scene.screenPos(comp);
    el.style.display = p && p.visible ? '' : 'none';
    if (p) { el.style.left = `${p.x}px`; el.style.top = `${p.y}px`; }
  }
}

// Rotary valve dial (V-102): 270° sweep, detent ticks every 15° of lever travel.
const DIAL = { cx: 80, cy: 80, r: 58 };
const dialPt = (v, r = DIAL.r) => { const a = ((135 + 270 * v) * Math.PI) / 180; return [DIAL.cx + r * Math.cos(a), DIAL.cy + r * Math.sin(a)]; };
function dialArc(v0, v1) {
  if (v1 - v0 < 0.003) return '';
  const [x0, y0] = dialPt(v0), [x1, y1] = dialPt(v1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${DIAL.r} ${DIAL.r} 0 ${270 * (v1 - v0) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
function setupDial() {
  $('dialTrack').setAttribute('d', dialArc(0, 1));
  $('dialTicks').innerHTML = [0, 1, 2, 3, 4, 5, 6].map((k) => {
    const [a, b] = dialPt(k / 6, 68), [c, d] = dialPt(k / 6, 74);
    return `<line class="tick" x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`;
  }).join('');
  const dial = $('dial');
  let drag = false;
  const handle = (e) => {
    const r = dial.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 160 - DIAL.cx, y = ((e.clientY - r.top) / r.height) * 160 - DIAL.cy;
    let rel = (((Math.atan2(y, x) * 180) / Math.PI) - 135 + 720) % 360;
    if (rel > 270) rel = rel < 315 ? 270 : 0;
    const v = Math.round((rel / 270) * 100) / 100;
    if (Math.abs(v - S().valveCmd) >= 0.01) setValve(v);
  };
  dial.addEventListener('pointerdown', (e) => { drag = true; dial.setPointerCapture(e.pointerId); handle(e); });
  dial.addEventListener('pointermove', (e) => drag && handle(e));
  dial.addEventListener('pointerup', () => { drag = false; });
}
function updateDial() {
  $('dialArc').setAttribute('d', dialArc(0, o.valvePos));
  const [kx, ky] = dialPt(S().valveCmd);
  $('dialKnob').setAttribute('cx', kx.toFixed(2));
  $('dialKnob').setAttribute('cy', ky.toFixed(2));
  $('vValve').textContent = `${Math.round(S().valveCmd * 100)}%`;
}
function setView(xray) {
  scene.setXray(xray);
  $('btnInside').setAttribute('aria-pressed', String(xray));
  $('btnNormal').setAttribute('aria-pressed', String(!xray));
}
const HOME = { target: [-0.4, 0.75, 0], cam: [1.3, 2.0, 4.9] };
function camHome() {
  scene.targetGoal = null;
  scene.controls.target.set(...HOME.target);
  scene.camera.position.set(...HOME.cam);
}
function zoom(f) {
  const d = scene.camera.position.clone().sub(scene.controls.target).multiplyScalar(f);
  if (d.length() < 0.7 || d.length() > 11) return;
  scene.camera.position.copy(scene.controls.target).add(d);
}

// ------------------------------------------------------------------ wiring
$('btnStart').addEventListener('click', pressStart);
$('btnStop').addEventListener('click', pressStop);
$('btnReset').addEventListener('click', pressReset);
$('btnEStop').addEventListener('click', pressEStop);
$('valve').addEventListener('input', (e) => setValve(+e.target.value / 100));
$('btnClose').addEventListener('click', () => setValve(Math.round(S().valveCmd * 10 - 1) / 10));
$('btnOpen').addEventListener('click', () => setValve(Math.round(S().valveCmd * 10 + 1) / 10));
$('btnInside').addEventListener('click', () => setView(true));
$('btnNormal').addEventListener('click', () => setView(false));
$('btnHome').addEventListener('click', camHome);
$('btnFocus').addEventListener('click', () => scene.anchors && scene.setFocus(calloutComp || 'COMP_Pump'));
$('btnZoomIn').addEventListener('click', () => zoom(0.8));
$('btnZoomOut').addEventListener('click', () => zoom(1.25));
setupDial();
$('btnVoice').addEventListener('click', (e) => { voice = !voice; e.currentTarget.setAttribute('aria-pressed', String(voice)); if (!voice) speechSynthesis.cancel(); });
$('btnRestart').addEventListener('click', () => startLesson(cur.li));
$('btnBegin').addEventListener('click', () => {
  $('welcome').hidden = true;
  audio.start();
  if (scene.anchors) audio.build(scene.anchors);
  startLesson(0);
});
if (import.meta.env?.DEV) window.__tr = { cur, job, plant, LESSONS, get s() { return S(); }, get o() { return o; }, scene, pressStart, pressStop, pressEStop, pressReset, setValve, choose, next, pickPart, startLesson, judge };

scene.load(import.meta.env.BASE_URL + 'models/factory.glb', import.meta.env.BASE_URL + 'models/flow_path.json').then(() => {
  $('loading').hidden = true;
  scene.anchors.COMP_Panel = PANEL_ANCHOR;
  if (audio.ctx) audio.build(scene.anchors);
  setupCabinet();
  camHome();
  scene.controls.maxDistance = 12;
  scene.controls.enableZoom = false; // mouse wheel scrolls the page to the dashboard; zoom via toolbar
  setInterval(renderDash, 1000);
}).catch((e) => { $('loading').textContent = 'Could not load the machine: ' + e.message; console.error(e); });
renderProgress();
requestAnimationFrame(frame);
