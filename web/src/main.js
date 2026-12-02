import { Timeline, initialState, outputs, FAULTS } from './sim.js';
import {
  COMPONENTS, LOOP_ORDER, DEFAULT_PROFILE, PROFILE_TEMPLATES, SITES, SITE_LABEL,
  compile, siteDrive, HapticOut, AudioEngine, Speech,
} from './sensory.js';
import { STAGES, ALL_STEPS, COMPETENCIES } from './workflows.js';
import { Learner } from './learner.js';
import { MachineScene } from './scene.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtT = (t) => (t >= 60 ? `${Math.floor(t / 60)} min ${Math.floor(t % 60)} s` : `${t.toFixed(1)} s`);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ------------------------------------------------------------------ core objects
const tl = new Timeline(initialState());
const learner = new Learner();
const audio = new AudioEngine();
const haptic = new HapticOut();
const speech = new Speech();
let profile = structuredClone(DEFAULT_PROFILE);
let o = outputs(tl.state);
let frameS = { cues: [], suppressed: [], fallbacks: [], force: null, touched: null };
let drive = null;

const app = {
  mode: 'participant', started: false,
  focus: LOOP_ORDER[0], touched: null, explored: new Set(), namesRevealed: false,
  guideTarget: null, flags: {}, labels: false, follow: true, muted: false,
  stepIdx: 0, ss: {}, completed: new Set(), stepStartT: 0,
  fault: null, faultT: null, faultComponent: null, speedUnlocked: false,
  valveActions: [], calib: null, lastTouchT: 0,
};

const scene = new MachineScene($('c'), {
  onPick: (comp) => { if (comp) { setFocus(comp, false); touch(comp); } },
});

// ------------------------------------------------------------------ announcements
function announce(text, { assertive = false, speak = true, toast = true } = {}) {
  if (!text) return;
  const el = assertive ? $('alert') : $('live');
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = text; });
  if (speak) speech.say(text, profile);
  if (toast && profile.channels.visual) showToast(text);
}
let toastTimer = 0;
function showToast(text) {
  const t = $('toast');
  t.textContent = text.length > 160 ? text.slice(0, 157) + '…' : text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
const log = (type, data) => learner.log(tl.state.t, type, data);

// ------------------------------------------------------------------ components
const compName = (c) => (app.namesRevealed || app.mode === 'observer' ? COMPONENTS[c].name : COMPONENTS[c].unknownName);

function describe(c, withCues = true) {
  const d = COMPONENTS[c];
  let txt = `${compName(c)}. ${d.geometry}`;
  if (profile.verbosity === 'detailed') txt += ` ${d.material}`;
  if (app.namesRevealed || app.mode === 'observer') txt += ` Function: ${d.function}`;
  if (withCues && app.touched === c) {
    const parts = [...frameS.cues, ...frameS.fallbacks].map((q) => q.meaning).filter(Boolean);
    if (frameS.force) parts.push(frameS.force.meaning);
    if (parts.length) txt += ' Under your hand: ' + parts.join(' ');
  }
  return txt;
}

function setFocus(comp, move = true) {
  app.focus = comp;
  scene.setFocus(comp, { move: move && app.follow });
  renderCompList();
}

function touch(comp) {
  if (app.touched === comp) { release(); return; }
  if (app.touched) learner.touchEnd(tl.state.t);
  app.touched = comp;
  app.lastTouchT = tl.state.t;
  scene.setTouched(comp);
  learner.touchStart(comp, tl.state.t);
  const first = !app.explored.has(comp);
  app.explored.add(comp);
  audio.earcon('touch');
  log('touch', { comp, first });
  // Compile immediately so the announcement reflects what is felt now.
  frameS = compile({ o, s: tl.state, touched: comp, profile, guideTarget: app.guideTarget, focus: app.focus, anchors: scene.anchors || {} });
  const brief = `${compName(comp)}.` + (first || profile.verbosity === 'detailed' ? ' ' + COMPONENTS[comp].geometry.split('. ')[0] + '.' : '');
  const textFallbacks = frameS.fallbacks.filter((f) => f.route === 'text').map((f) => f.meaning).join(' ');
  announce(`Touching: ${brief}${textFallbacks ? ' ' + textFallbacks : ''}`);
  const safety = frameS.cues.find((c) => c.intent === 'safety');
  if (safety) announce(safety.meaning, { assertive: true, speak: true, toast: false });
  if (app.guideTarget === comp) {
    announce('On target.', { toast: true });
    log('guidance_reached', { comp });
    setTimeout(() => { if (app.guideTarget === comp) app.guideTarget = null; }, 1500);
  }
  renderCompList();
}
function release() {
  if (!app.touched) return;
  learner.touchEnd(tl.state.t);
  log('release', { comp: app.touched });
  app.touched = null;
  scene.setTouched(null);
  audio.earcon('release');
  renderCompList();
}

// ------------------------------------------------------------------ physical controls
const onValve = () => app.touched === 'COMP_Valve' || app.focus === 'COMP_Valve';
function valveStep(dir) {
  if (!onValve()) { announce('Put your hand on the lever first: move to the valve and press Enter.'); return; }
  const s = tl.state;
  if (s.faults.valve_stuck >= 0.5) {
    audio.earcon('stop'); flashForce();
    announce('The lever will not move in either direction. It feels like a solid wall.');
    log('valve_attempt_blocked', { dir });
    return;
  }
  const cur = s.valveCmd;
  const next = clamp(Math.round((cur + dir / 6) * 6) / 6, 0, 1);
  if (Math.abs(next - cur) < 1e-6) { audio.earcon('stop'); flashForce(); announce(dir < 0 ? 'Closed end-stop.' : 'Open end-stop.'); return; }
  s.valveCmd = next;
  app.valveActions.push(s.t);
  audio.earcon(next === 0 || next === 1 ? 'stop' : 'detent');
  flashForce();
  log('valve', { from: +cur.toFixed(3), to: +next.toFixed(3), via: 'detent' });
  announce(`Lever ${Math.round((1 - next) * 90)}° from open, ${Math.round(next * 100)}% open.`, { toast: false });
  syncControls();
}
function setValve(v, via = 'slider') {
  const s = tl.state;
  if (s.faults.valve_stuck >= 0.5) { audio.earcon('stop'); syncControls(); announce('The lever will not move.'); return; }
  s.valveCmd = clamp(v, 0, 1);
  app.valveActions.push(s.t);
  log('valve', { to: +s.valveCmd.toFixed(3), via });
}
function toggleMotor() {
  tl.state.pumpOn = !tl.state.pumpOn;
  log('motor', { on: tl.state.pumpOn });
  announce(tl.state.pumpOn ? 'Motor starting.' : 'Motor stopping.');
  syncControls();
}
function speedStep(dir) {
  if (!app.speedUnlocked && app.mode !== 'observer') { announce('This machine has no speed control yet.'); return; }
  const s = tl.state;
  s.speedCmd = clamp(Math.round((s.speedCmd + dir * 0.1) * 10) / 10, 0.4, 1);
  log('speed', { to: s.speedCmd });
  announce(`Motor speed set to ${Math.round(s.speedCmd * 100)}%.`, { toast: false });
  syncControls();
}
let forceFlash = 0;
const flashForce = () => { forceFlash = performance.now(); };

function injectFault(f, sev, by = 'observer') {
  tl.state.faultRamp[f] = sev;
  if (f === 'valve_stuck') tl.state.faults.valve_stuck = 1;
  app.fault = f; app.faultT = tl.state.t; app.faultComponent = FAULTS[f].component;
  log('fault_injected', { fault: f, severity: sev, by });
  renderFault();
}
function clearFaults() {
  const s = tl.state;
  s.faultRamp = {};
  for (const k of Object.keys(s.faults)) s.faults[k] = 0;
  s.level = Math.max(s.level, 0.72);
  app.fault = null; app.faultComponent = null;
  log('faults_cleared');
  renderFault();
}

// ------------------------------------------------------------------ timeline controls
function togglePause() {
  tl.paused = !tl.paused;
  log(tl.paused ? 'freeze' : 'resume', {});
  announce(tl.paused ? `Time frozen at ${fmtT(tl.state.t)}.` : `Resumed${tl.viewIndex != null ? ' from the past: a new history branches here' : ''}.`);
}
function rewind() {
  const before = tl.state.t;
  tl.paused = true;
  tl.rewind(5);
  log('rewind', { from: +before.toFixed(2), to: +tl.state.t.toFixed(2) });
  const crossed = app.faultT != null && before >= app.faultT && tl.state.t < app.faultT;
  audio.earcon(crossed ? 'success' : 'event');
  announce(`Rewound to ${fmtT(tl.state.t)}.${crossed ? ' You are now before the fault began.' : ''}`);
}
function branch() {
  const nb = tl.branch();
  log('branch', { id: nb.id, at: +nb.forkT.toFixed(2) });
  audio.earcon('event');
  announce(`New history ${nb.id} branches at ${fmtT(nb.forkT)}. History A is kept for comparison.${tl.paused ? ' Press F to resume.' : ''}`);
}
function compareFlow() {
  const A = tl.branches[0].trace, B = tl.active.trace;
  if (tl.active === tl.branches[0] || !A.length || !B.length) return 'same';
  const t = B[B.length - 1].t;
  let a = A[A.length - 1];
  for (let i = A.length - 1; i >= 0; i--) if (A[i].t <= t) { a = A[i]; break; }
  const b = B[B.length - 1];
  const r = a.Q / Math.max(0.1, b.Q);
  return r < 0.97 ? 'lower' : r > 1.03 ? 'higher' : 'same';
}
function compareSound() {
  if (tl.branches.length < 2) { announce('Only one history so far. Branch first (B).'); return; }
  const A = tl.branches[0].trace, B = tl.active.trace;
  const qa = A[A.length - 1]?.Q ?? 0, qb = B[B.length - 1]?.Q ?? 0;
  if (audio.ctx) {
    const play = (q, at) => {
      const ctx = audio.ctx, osc = ctx.createOscillator(), g = ctx.createGain();
      osc.frequency.value = 220 * Math.pow(2, (q / 150) * 2);
      g.gain.setValueAtTime(0, ctx.currentTime + at); g.gain.linearRampToValueAtTime(0.15, ctx.currentTime + at + 0.02);
      g.gain.setValueAtTime(0.15, ctx.currentTime + at + 0.5); g.gain.linearRampToValueAtTime(0, ctx.currentTime + at + 0.6);
      osc.connect(g); g.connect(audio.master); osc.start(ctx.currentTime + at); osc.stop(ctx.currentTime + at + 0.7);
    };
    play(qa, 0); play(qb, 0.8);
  }
  log('compare', { qa: +qa.toFixed(1), qb: +qb.toFixed(1) });
  announce(`History A: ${qa.toFixed(0)} litres per minute at the end of its record. History ${tl.active.id}: ${qb.toFixed(0)} litres per minute.`);
}

// ------------------------------------------------------------------ guidance & describe
function guide() {
  if (app.guideTarget) { app.guideTarget = null; announce('Guidance off.'); return; }
  const step = ALL_STEPS[app.stepIdx];
  const target = step.focusComps?.find((c) => c !== app.touched) || LOOP_ORDER.find((c) => !app.explored.has(c)) || step.focusComps?.[0];
  if (!target) { announce('Nothing specific to guide you to in this step.'); return; }
  app.guideTarget = target;
  learner.assists++;
  log('assistance', { kind: 'guide', target, step: step.id });
  const f = compile({ o, s: tl.state, touched: app.touched, profile, guideTarget: target, focus: app.focus, anchors: scene.anchors || {} });
  const g = [...f.cues, ...f.fallbacks].find((c) => c.id === 'guide');
  announce(`Guidance to ${compName(target)}. ${g ? g.meaning : ''}`);
}
function describeNow() {
  const c = app.touched || app.focus;
  if (!c) return;
  log('assistance', { kind: 'describe', comp: c, step: ALL_STEPS[app.stepIdx].id });
  announce(describe(c), { toast: true });
}

// ------------------------------------------------------------------ step engine
const ctx = () => ({
  explored: app.explored, flags: app.flags, o, s: tl.state, t: tl.state.t, paused: tl.paused,
  fault: app.fault, faultT: app.faultT, faultComponent: app.faultComponent,
  branches: tl.branches.length, branchT: tl.active.forkT, compareFlow,
  aEndT: tl.branches[0].trace.at(-1)?.t ?? 0,
});
const SESSION_FAULTS = ['strainer_clog', 'impeller_wear', 'flange_leak', 'bearing_wear'];
const FAULT_SEV = { strainer_clog: 0.93, impeller_wear: 0.85, flange_leak: 0.9, bearing_wear: 0.9 };

function runSetup(step) {
  const s = tl.state;
  if (typeof step.setup === 'function') step.setup(s);
  if (step.setup === 'injectFault') {
    clearFaults();
    s.valveCmd = 4 / 6; s.speedCmd = 1; s.pumpOn = true;
    const h = [...learner.session].reduce((a, c) => a + c.charCodeAt(0), 0);
    const f = SESSION_FAULTS[h % SESSION_FAULTS.length];
    // Let the machine settle at its normal operating point first, so the fault
    // is the only change the learner can detect.
    app.pendingFault = { f, sev: FAULT_SEV[f], at: s.t + 20 };
    announce('The machine has been returned to its normal operating point.', { toast: false });
  }
  if (step.setup === 'transferSetup') {
    clearFaults();
    s.valveCmd = 1; s.speedCmd = 1; s.pumpOn = true;
    app.speedUnlocked = true;
    announce('Machine modified: a variable-speed drive now controls the motor. Use minus and equals keys, or the speed slider.');
  }
  syncControls();
}

function enterStep(i, { focusCard = true } = {}) {
  app.stepIdx = clamp(i, 0, ALL_STEPS.length - 1);
  const step = ALL_STEPS[app.stepIdx];
  app.ss = { phase: 'active', picked: null, feedback: null };
  app.stepStartT = tl.state.t;
  app.guideTarget = null;
  if (step.id === '2.1') { app.flags.touchedDisFlow = false; app.flags.touchedDisNoFlow = false; }
  if (step.id === '4.1') app.flags.noticed = false;
  runSetup(step);
  log('step_enter', { step: step.id });
  renderStages();
  renderStep();
  if (focusCard) $('stepTitle')?.focus();
  announce(`Step ${step.id}: ${step.title}. ${step.instruction || step.question}`, { toast: false });
}

function finishStep(success = true, feedback = null) {
  const step = ALL_STEPS[app.stepIdx];
  app.ss.phase = 'done';
  app.ss.feedback = feedback;
  app.completed.add(step.id);
  if ((step.kind === 'explore' || step.kind === 'action') && step.competency) learner.evidence(step.competency, success, 0.5);
  if (step.onComplete === 'revealNames') { app.namesRevealed = true; log('names_revealed'); }
  log('step_complete', { step: step.id, duration: +(tl.state.t - app.stepStartT).toFixed(1) });
  audio.earcon(success ? 'success' : 'wrong');
  renderStages();
  renderStep();
  $('btnContinue')?.focus();
  if (feedback?.text) announce(feedback.text);
  else announce(`Step ${step.id} complete.`);
}

function answer(optId) {
  const step = ALL_STEPS[app.stepIdx];
  if (app.ss.phase === 'done') return;
  const opt = step.options.find((x) => x[0] === optId);
  if (!opt) return;
  if (step.kind === 'question') {
    const c = typeof step.correct === 'function' ? step.correct(ctx()) : step.correct;
    const correct = Array.isArray(c) ? c.includes(optId) : optId === c;
    const touchedRelevant = (step.focusComps || []).some((fc) => learner.dwell(fc, app.stepStartT, tl.state.t) > 0.3);
    learner.evidence(step.competency, correct);
    log('answer', { step: step.id, answer: optId, correct, competency: step.competency, touchedRelevant });
    app.ss.picked = optId;
    app.ss.correctIds = Array.isArray(c) ? c : [c];
    if (!correct) analyse(step);
    finishStep(correct, { ok: correct, text: `${correct ? 'Correct.' : 'Not quite.'} ${step.explain || ''}` });
  } else if (step.kind === 'predict' && app.ss.phase === 'active') {
    app.ss.picked = optId;
    app.ss.before = step.measure(o);
    app.ss.phase = 'act';
    log('prediction_committed', { step: step.id, prediction: optId, baseline: +app.ss.before.toFixed(2) });
    renderStep();
    announce(`Prediction recorded: ${opt[1]}. ${step.action}`);
  }
}

function analyse(step) {
  const recent = app.valveActions.filter((t) => t > tl.state.t - 30).length;
  const h = learner.analyseError({ step, now: tl.state.t, stepStartT: app.stepStartT, profile, suppressedIds: frameS.suppressed.length, recentActions: recent });
  log('hypotheses', { step: step.id, top: h.list[0].k, p: +h.list[0].p.toFixed(2) });
  renderLearner(true);
}

function checkStep() {
  if (!app.started) return;
  const step = ALL_STEPS[app.stepIdx];
  const c = ctx();
  if ((step.kind === 'explore' || step.kind === 'action') && app.ss.phase === 'active' && step.complete(c)) {
    const extra = step.id === '4.1' ? ` Detected ${fmtT(Math.max(0, tl.state.t - (app.faultT ?? tl.state.t)))} after onset.` : '';
    finishStep(true, { ok: true, text: `Done: ${step.title.replace(/[.…]+$/, '')}.${extra}` });
  }
  if (step.kind === 'predict') {
    if (app.ss.phase === 'act' && step.actionDone(c)) {
      app.ss.phase = 'settling'; app.ss.settleStart = tl.state.t; renderStep();
    } else if (app.ss.phase === 'settling' && tl.state.t - app.ss.settleStart >= step.settle) {
      const after = step.measure(o);
      const outcome = step.resolve(app.ss.before, after);
      const correct = outcome === app.ss.picked;
      learner.evidence(step.competency, correct);
      log('prediction', { step: step.id, prediction: app.ss.picked, outcome, correct, before: +app.ss.before.toFixed(2), after: +after.toFixed(2), competency: step.competency });
      const label = step.options.find((x) => x[0] === outcome)?.[1] ?? outcome;
      const fmt = step.fmt || ((v) => v.toFixed(2));
      app.ss.correctIds = [outcome];
      if (!correct) analyse(step);
      finishStep(correct, { ok: correct, text: `${correct ? 'Your prediction held.' : 'The machine did something else.'} Outcome: ${label} (${fmt(app.ss.before)} → ${fmt(after)}).` });
    }
  }
}

// ------------------------------------------------------------------ rendering: workflow
function renderStages() {
  const nav = $('stageNav');
  const cur = ALL_STEPS[app.stepIdx].stage.id;
  nav.innerHTML = STAGES.map((st, i) => {
    const dots = st.steps.map((s) => `<i class="${app.completed.has(s.id) ? 'done' : ALL_STEPS[app.stepIdx].id === s.id ? 'cur' : ''}"></i>`).join('');
    const done = st.steps.filter((s) => app.completed.has(s.id)).length;
    return `<button data-stage="${i}" ${st.id === cur ? 'aria-current="step"' : ''} title="${esc(st.title)}: ${esc(st.purpose)}" aria-label="${esc(st.title)}, ${done} of ${st.steps.length} steps done"><b>${i + 1}</b><span class="dots">${dots}</span></button>`;
  }).join('');
  nav.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    const st = STAGES[+b.dataset.stage];
    enterStep(ALL_STEPS.findIndex((s) => s.id === st.steps[0].id));
  }));
}

function renderStep() {
  const step = ALL_STEPS[app.stepIdx];
  const ss = app.ss;
  const tags = (cls, intent) => `<span class="tag ${cls}">${cls}</span><span class="tag ${intent}">${intent}</span>`;
  const sens = step.sensory?.length ? `<table class="sens"><caption class="sr-only">Sensory breakdown</caption><thead><tr><th scope="col">Channel</th><th scope="col">What you perceive</th></tr></thead><tbody>${
    step.sensory.map(([ch, cls, intent, what]) => `<tr><th scope="row">${esc(ch)}<br>${tags(cls, intent)}</th><td>${esc(what)}</td></tr>`).join('')}</tbody></table>` : '';
  let body = '';
  if (step.kind === 'question' || step.kind === 'predict') {
    const q = step.question;
    const opts = step.options.map(([id, label], i) => {
      let cls = ss.picked === id ? 'picked' : '';
      if (ss.phase === 'done' && ss.correctIds?.includes(id)) cls += ' right';
      if (ss.phase === 'done' && ss.picked === id && !ss.correctIds?.includes(id)) cls += ' wrong';
      const dis = (step.kind === 'question' && ss.phase === 'done') || (step.kind === 'predict' && ss.phase !== 'active');
      return `<button data-opt="${id}" class="${cls}" ${dis ? 'disabled' : ''} aria-keyshortcuts="${i + 1}"><span class="n">${i + 1}</span>${esc(label)}</button>`;
    }).join('');
    body += `<p class="instr"><b>${step.kind === 'predict' ? 'Predict: ' : ''}</b>${esc(q)}</p><div class="opts" role="group" aria-label="Answers">${opts}</div>`;
    if (step.kind === 'predict' && ss.phase === 'act') body += `<div class="fb info"><b>Now act:</b> ${esc(step.action)}</div>`;
    if (step.kind === 'predict' && ss.phase === 'settling') body += `<div class="fb info">Measuring… letting the machine settle for ${step.settle} s.</div>`;
  } else {
    body += `<p class="instr">${esc(step.instruction)}</p>`;
  }
  if (step.progress) body += `<div class="prog" id="stepProg">${esc(step.progress(ctx()))}</div>`;
  if (step.id === '4.1' && ss.phase === 'active') body += `<div class="row"><button id="btnNoticed" aria-keyshortcuts="N">I noticed a change (N)</button></div>`;
  if (ss.phase === 'done' && ss.feedback) body += `<div class="fb ${ss.feedback.ok ? 'ok' : 'no'}" role="status">${esc(ss.feedback.text)}</div>`;
  const next = app.stepIdx < ALL_STEPS.length - 1;
  $('stepCard').innerHTML = `
    <div class="sid">${esc(step.stage.title)} · Step ${esc(step.id)}</div>
    <h3 id="stepTitle" tabindex="-1">${esc(step.title)}</h3>
    <p class="goal">${esc(step.goal)}</p>
    ${body}
    <div class="row">
      ${ss.phase === 'done' ? `<button id="btnContinue" class="primary">${next ? 'Continue →' : 'Finish'}</button>` : ''}
      <button id="btnGuide" aria-keyshortcuts="G">${app.guideTarget ? 'Stop guidance' : 'Guide me (G)'}</button>
      <button id="btnDescribe" aria-keyshortcuts="D">Describe (D)</button>
      ${ss.phase !== 'done' ? '<button id="btnSkip">Skip</button>' : ''}
    </div>
    <h4 class="h3">Sensory breakdown</h4>
    ${sens}
    ${step.evidence || step.evidenceNote ? `<p class="evidence"><b>Evidence captured:</b> ${esc(step.evidence || step.evidenceNote)}</p>` : ''}
    ${step.note ? `<p class="evidence">${esc(step.note)}</p>` : ''}`;
  $('stepCard').querySelectorAll('[data-opt]').forEach((b) => b.addEventListener('click', () => answer(b.dataset.opt)));
  $('btnContinue')?.addEventListener('click', () => {
    if (next) enterStep(app.stepIdx + 1);
    else { announce('All stages complete. Export the session from the Learner tab.'); log('session_complete'); }
  });
  $('btnGuide')?.addEventListener('click', () => { guide(); renderStep(); });
  $('btnDescribe')?.addEventListener('click', describeNow);
  $('btnSkip')?.addEventListener('click', () => { log('skip', { step: step.id }); enterStep(app.stepIdx + 1); });
  $('btnNoticed')?.addEventListener('click', noticed);
}
function noticed() {
  const before = app.faultT == null || tl.state.t < app.faultT;
  log('noticed_change', before ? { falseAlarm: true } : { latency: +(tl.state.t - app.faultT).toFixed(1) });
  if (before) { announce('Noted. Keep exploring, and press N again if you notice something else.'); return; }
  app.flags.noticed = true;
}

function renderCompList() {
  $('compList').innerHTML = LOOP_ORDER.map((c, i) => `<li><button data-comp="${c}" class="${app.focus === c ? 'focus' : ''}" aria-pressed="${app.touched === c}" aria-label="${esc(compName(c))}${app.explored.has(c) ? ', explored' : ''}${app.touched === c ? ', touching' : ''}">
    <span>${i + 1}. ${esc(compName(c))}</span>${app.explored.has(c) ? '<span class="ex" aria-hidden="true">● explored</span>' : ''}</button></li>`).join('');
  $('compList').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { setFocus(b.dataset.comp); touch(b.dataset.comp); }));
}

// ------------------------------------------------------------------ rendering: perception lab
const CLS_COL = { naturalistic: '#36c2a6', substitution: '#a58bff', augmentation: '#ffb347', instruction: '#5aa9ff', safety: '#ff5c5c' };
const colOf = (c) => (c ? CLS_COL[c.intent === 'instruction' ? 'instruction' : c.intent === 'safety' ? 'safety' : c.cls] : '#55636d');
const SITE_XY = { thumb: [31, 128], index: [70, 42], middle: [101, 30], ring: [131, 40], little: [158, 66], palm: [108, 160], heel: [108, 211] };

function buildGlove() {
  const svg = $('glove');
  const finger = (x, top, w) => `<rect x="${x - w / 2}" y="${top}" width="${w}" height="${135 - top}" rx="${w / 2}" />`;
  svg.innerHTML = `
    <g fill="#26323a" stroke="#4b5c67" stroke-width="1.5">
      ${finger(70, 26, 25)}${finger(101, 14, 25)}${finger(131, 24, 24)}${finger(158, 52, 21)}
      <rect x="22" y="112" width="24" height="70" rx="12" transform="rotate(-28 34 150)" />
      <path d="M50 118 Q50 108 62 108 L168 108 Q172 108 172 120 L170 205 Q166 240 128 244 L92 244 Q56 240 52 205 Z" />
    </g>
    <text x="110" y="256" text-anchor="middle" fill="#93a6b2" font-size="9.5">Right hand, seen from above (palm down)</text>
    ${SITES.map((s) => `<g id="g-${s}"><circle cx="${SITE_XY[s][0]}" cy="${SITE_XY[s][1]}" r="9" fill="#55636d" opacity=".3"/></g>`).join('')}`;
  $('leverDial').innerHTML = `
    <path d="M10 50 A40 40 0 0 1 50 10" fill="none" stroke="#3a4852" stroke-width="5"/>
    ${[0, 15, 30, 45, 60, 75, 90].map((a) => { const r = (a * Math.PI) / 180; return `<line x1="${50 - Math.cos(r) * 36}" y1="${50 - Math.sin(r) * 36}" x2="${50 - Math.cos(r) * 44}" y2="${50 - Math.sin(r) * 44}" stroke="#6c7d88" stroke-width="1.5"/>`; }).join('')}
    <line id="leverLine" x1="50" y1="50" x2="10" y2="50" stroke="#ff9a2e" stroke-width="4" stroke-linecap="round"/>
    <circle cx="50" cy="50" r="4" fill="#ccc"/>
    <text x="4" y="59" font-size="8" fill="#93a6b2">open</text><text x="52" y="9" font-size="8" fill="#93a6b2">closed</text>`;
}

function renderGlove(now) {
  if (!drive) return;
  for (const s of SITES) {
    const d = drive[s];
    const c = $(`g-${s}`).firstElementChild;
    c.setAttribute('r', (8 + 12 * d.amp).toFixed(1));
    c.setAttribute('fill', colOf(d.cue));
    c.setAttribute('opacity', (0.22 + 0.78 * d.amp).toFixed(2));
  }
  const f = frameS.force;
  const flash = now - forceFlash < 140;
  $('forceBar').style.width = f ? `${Math.round(f.resistance * 100)}%` : '0%';
  $('forceText').textContent = f ? `${f.hardStop === 'seized' ? 'SEIZED: hard wall. ' : f.hardStop ? 'End-stop. ' : ''}Resistance ${Math.round(f.resistance * 100)}%${flash ? ' · detent click' : ''}` : (app.touched === 'COMP_Valve' && !profile.channels.force ? 'Force channel off in profile.' : 'No lever contact.');
  const ang = ((1 - o.valvePos) * 90 * Math.PI) / 180;
  const ll = $('leverLine');
  ll.setAttribute('x2', (50 - Math.cos(ang) * 40).toFixed(1));
  ll.setAttribute('y2', (50 - Math.sin(ang) * 40).toFixed(1));
  ll.setAttribute('stroke', flash ? '#fff' : '#ff9a2e');
}

function renderCues() {
  const li = (c, extra = '') => `<li class="${c.intent === 'instruction' ? 'instruction' : c.intent === 'safety' ? 'safety' : c.cls} ${extra}">
    <div class="ttl"><span>${esc(c.label)}</span><span class="meta">${c.carrier ? Math.round(c.carrier) + ' Hz' : ''}</span></div>
    <div><span class="tag ${c.cls}">${c.cls}</span><span class="tag ${c.intent}">${c.intent}</span> <span class="meta">${Object.keys(c.sites).map((s) => SITE_LABEL[s]).join(', ')} · ${c.pattern.type}${c.pattern.rate ? ' ' + c.pattern.rate.toFixed(1) + '/s' : ''}</span></div>
    <div class="meta">${esc(c.meaning || '')}</div></li>`;
  const cues = [...frameS.cues];
  if (app.calib) cues.unshift(app.calib.cue);
  $('cueList').innerHTML = cues.length ? cues.map((c) => li(c)).join('') + frameS.suppressed.map((c) => li(c, 'sup')).join('')
    : `<li class="sup"><div class="meta">${app.touched ? 'No active cues (channel off or nothing to feel).' : 'Not touching anything. Touch a part to feel it.'}</div></li>`;
  $('cueLoad').textContent = `${frameS.cues.length}/${profile.maxCues} cue sources${frameS.suppressed.length ? ` · ${frameS.suppressed.length} suppressed (load limit)` : ''}`;
  $('fallbackBox').innerHTML = frameS.fallbacks.length ? `<h3 class="h3">Routed to fallback</h3><ul class="cues">${frameS.fallbacks.map((c) => li(c)).join('').replace(/<li class="/g, `<li class="sup `)}</ul><p class="small muted">Vibrotactile is off in this profile, so these cues go to ${[...new Set(frameS.fallbacks.map((f) => f.route))].join(' / ')}.</p>` : '';
  $('deviceNote').textContent = `Output device: ${haptic.devices}.`;
}

// tactile score: rolling buffer of drive per site
const scoreBuf = [];
function pushScore() {
  if (!drive) return;
  scoreBuf.push(SITES.map((s) => [drive[s].amp, colOf(drive[s].cue)]));
  if (scoreBuf.length > 360) scoreBuf.shift();
}
function drawScore() {
  const cv = $('score'), g = cv.getContext('2d');
  const W = cv.width, H = cv.height, lab = 70, rowH = (H - 10) / SITES.length;
  g.fillStyle = '#12191e'; g.fillRect(0, 0, W, H);
  g.font = '11px system-ui'; g.textBaseline = 'middle';
  SITES.forEach((s, r) => {
    g.fillStyle = '#93a6b2'; g.fillText(SITE_LABEL[s], 4, 5 + rowH * (r + 0.5));
    g.fillStyle = '#1b252c'; g.fillRect(lab, 5 + rowH * r + 2, W - lab - 4, rowH - 4);
  });
  const colW = (W - lab - 4) / 360;
  scoreBuf.forEach((col, i) => {
    col.forEach(([a, c], r) => {
      if (a < 0.02) return;
      g.globalAlpha = Math.min(1, 0.15 + a);
      g.fillStyle = c;
      const h = (rowH - 6) * a;
      g.fillRect(lab + i * colW, 5 + rowH * r + rowH / 2 - h / 2, Math.max(1, colW), h);
    });
  });
  g.globalAlpha = 1;
}

function renderVoices() {
  const L = audio.levels || {};
  const names = { hum: 'Motor hum (1×)', hum2: 'Magnetic hum 100 Hz', bpf: 'Blade-pass tone', brg: 'Bearing defect', cav: 'Cavitation / air', flowDis: 'Flow noise: discharge', flowRet: 'Flow noise: return', hiss: 'Valve throttling hiss', son: 'Sonification' };
  $('voiceList').innerHTML = audio.ctx ? Object.entries(names).map(([k, n]) => `<li><span>${n}</span><span class="vb"><span style="width:${Math.min(100, (L[k] || 0) * 600)}%"></span></span><span class="small muted">${(L[k] || 0).toFixed(3)}</span></li>`).join('')
    : '<li class="small muted">Audio starts with the session.</li>';
}

function renderTele() {
  if (app.mode !== 'observer') {
    $('tele').innerHTML = '<tr><td class="muted">Numeric state is hidden in Participant mode, so the tasks depend on your senses. Switch to Observer to inspect it.</td></tr>';
    return;
  }
  const rows = [
    ['Motor speed', `${o.rpm.toFixed(0)} rpm (${Math.round(o.speedCmd * 100)}% cmd)`], ['Flow at meter', `${o.Qmeter.toFixed(1)} L/min`], ['Flow at pump', `${o.Q.toFixed(1)} L/min`],
    ['Fluid velocity', `${o.velocity.toFixed(2)} m/s`], ['Discharge pressure', `${o.pDischarge.toFixed(0)} kPa`], ['Suction pressure', `${o.pSuction.toFixed(1)} kPa`],
    ['Valve cmd / actual', `${Math.round(o.valveCmd * 100)}% / ${Math.round(o.valvePos * 100)}%`], ['Valve ΔP', `${o.dpValve.toFixed(0)} kPa`], ['Strainer ΔP', `${o.dpStrainer.toFixed(1)} kPa`],
    ['Reservoir level', `${(o.level * 100).toFixed(1)} %`], ['Leak', `${o.leakQ.toFixed(1)} L/min (${o.leaked.toFixed(1)} L total)`], ['Air entrainment', `${(o.air * 100).toFixed(0)} %`],
    ['Vibration', `${o.vib.toFixed(2)} mm/s RMS`], ['Shaft power', `${o.powerKW.toFixed(2)} kW`],
  ];
  $('tele').innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
}
function renderFault() {
  const s = tl.state;
  const act = Object.entries(s.faults).filter(([, v]) => v > 0.01).map(([k, v]) => `${FAULTS[k].label}: ${Math.round(v * 100)}%`);
  $('faultNow').textContent = act.length ? act.join(' · ') + (app.faultT != null ? ` (onset ${fmtT(app.faultT)})` : '') : 'None active.';
}

function renderLearner(force = false) {
  if (!force && $('pane-learner').hidden) return;
  $('compBars').innerHTML = Object.entries(COMPETENCIES).map(([k, label]) => {
    const e = learner.estimate(k);
    return `<li><div class="lab"><span>${label}</span><span class="st">${e.status} · n=${e.n}</span></div>
      <div class="track" role="img" aria-label="${label}: estimate ${Math.round(e.mean * 100)}%, 90% interval ${Math.round(e.lo * 100)} to ${Math.round(e.hi * 100)}%, ${e.status}">
      <span class="ci" style="left:${e.lo * 100}%;width:${(e.hi - e.lo) * 100}%"></span><span class="mean" style="left:calc(${e.mean * 100}% - 1px)"></span></div></li>`;
  }).join('');
  const h = learner.hypotheses;
  $('hypo').innerHTML = h ? `<p>After step ${h.step} (dwell on relevant parts: ${h.dwell.toFixed(1)} s):</p><ul class="hyp">${h.list.map((x) => `<li><span class="p">${Math.round(x.p * 100)}%</span>${esc(x.label)}</li>`).join('')}</ul><p><b>Next experience to discriminate:</b> ${esc(h.next)}</p>` : 'No errors analysed yet.';
  const ev = learner.events.slice(-60).reverse();
  $('logCount').textContent = learner.consent ? `${learner.events.length} events` : 'logging off (no consent)';
  $('eventLog').innerHTML = ev.map((e) => `<li>${e.t.toFixed(1).padStart(6)}s ${esc(e.type)} ${esc(JSON.stringify(e.data))}</li>`).join('');
}

// trace chart
function drawTrace() {
  const cv = $('trace');
  const W = (cv.width = cv.clientWidth * devicePixelRatio), H = (cv.height = 120 * devicePixelRatio);
  const g = cv.getContext('2d');
  g.scale(devicePixelRatio, devicePixelRatio);
  const w = W / devicePixelRatio, h = 120, pad = 30;
  g.fillStyle = '#12191e'; g.fillRect(0, 0, w, h);
  const tMax = Math.max(10, ...tl.branches.map((b) => b.trace.at(-1)?.t ?? 0));
  const t0 = Math.max(0, tMax - 150);
  const X = (t) => pad + ((t - t0) / (tMax - t0)) * (w - pad * 2);
  const YQ = (q) => h - 14 - (q / 160) * (h - 24), YP = (p) => h - 14 - (p / 400) * (h - 24);
  g.strokeStyle = '#24313a'; g.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const y = 10 + i * (h - 24) / 4; g.beginPath(); g.moveTo(pad, y); g.lineTo(w - pad, y); g.stroke(); }
  g.fillStyle = '#6f8592'; g.font = '10px system-ui';
  g.fillText('160', 4, 13); g.fillText('L/min', 2, h - 4); g.textAlign = 'right'; g.fillText('400', w - 3, 13); g.fillText('kPa', w - 3, h - 4); g.textAlign = 'left';
  const dashes = [[], [6, 4], [2, 3], [10, 3, 2, 3]];
  tl.branches.forEach((b, bi) => {
    const tr = b.trace.filter((p) => p.t >= t0);
    if (tr.length < 2) return;
    g.setLineDash(dashes[bi % 4]);
    g.lineWidth = b === tl.active ? 2 : 1.4;
    g.globalAlpha = b === tl.active ? 1 : 0.7;
    g.strokeStyle = '#2bb7d6'; g.beginPath(); tr.forEach((p, i) => (i ? g.lineTo(X(p.t), YQ(p.Q)) : g.moveTo(X(p.t), YQ(p.Q)))); g.stroke();
    g.strokeStyle = '#ffb347'; g.beginPath(); tr.forEach((p, i) => (i ? g.lineTo(X(p.t), YP(p.P)) : g.moveTo(X(p.t), YP(p.P)))); g.stroke();
    if (bi > 0 && b.forkT >= t0) { g.setLineDash([2, 2]); g.strokeStyle = '#a58bff'; g.beginPath(); g.moveTo(X(b.forkT), 6); g.lineTo(X(b.forkT), h - 12); g.stroke(); g.fillStyle = '#a58bff'; g.fillText(b.id, X(b.forkT) + 3, 14); }
  });
  g.setLineDash([]); g.globalAlpha = 1;
  if (app.faultT != null && app.faultT >= t0) { g.strokeStyle = '#ff5c5c'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(app.faultT), 4); g.lineTo(X(app.faultT), h - 12); g.stroke(); g.fillStyle = '#ff5c5c'; g.fillText('fault', X(app.faultT) + 3, h - 16); }
  g.strokeStyle = '#fff'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(tl.state.t), 2); g.lineTo(X(tl.state.t), h - 10); g.stroke();
  $('traceLegend').innerHTML = `<span><i style="background:#2bb7d6"></i>Flow (meter)</span><span><i style="background:#ffb347"></i>Gauge pressure</span>${tl.branches.map((b, i) => `<span>${b.id}: ${['solid', 'dashed', 'dotted', 'dash-dot'][i % 4]}${b === tl.active ? ' (current)' : ''}</span>`).join('')}`;
}

function renderLabels() {
  const box = $('labels');
  const show = (app.labels || app.mode === 'observer') && profile.channels.visual;
  if (!show || !scene.anchors) { box.innerHTML = ''; return; }
  if (!box.children.length) box.innerHTML = LOOP_ORDER.map((c) => `<span data-c="${c}"></span>`).join('');
  for (const el of box.children) {
    const c = el.dataset.c, p = scene.screenPos(c);
    el.textContent = compName(c);
    el.className = c === app.touched ? 'on' : '';
    if (p && p.visible) { el.style.left = `${p.x}px`; el.style.top = `${p.y}px`; el.style.display = ''; } else el.style.display = 'none';
  }
}

function syncControls() {
  const s = tl.state;
  $('valveSlider').value = Math.round(s.valveCmd * 100);
  $('valveOut').textContent = `${Math.round(s.valveCmd * 100)}%`;
  $('speedSlider').value = Math.round(s.speedCmd * 100);
  $('speedOut').textContent = `${Math.round(s.speedCmd * 100)}%`;
  $('speedSlider').disabled = !(app.speedUnlocked || app.mode === 'observer');
  $('btnMotor').textContent = s.pumpOn ? 'Stop motor (M)' : 'Start motor (M)';
}

// ------------------------------------------------------------------ main loop
let lastNow = performance.now(), lastUi = 0, lastSlow = 0;
function frame(nowMs) {
  const rawDt = (nowMs - lastNow) / 1000;
  const dt = Math.min(0.1, rawDt);
  lastNow = nowMs;
  const now = nowMs / 1000;
  if (app.started) tl.tick(rawDt);
  const s = tl.state;
  if (app.pendingFault && s.t >= app.pendingFault.at && tl.viewIndex == null) {
    injectFault(app.pendingFault.f, app.pendingFault.sev, 'scenario');
    app.pendingFault = null;
  }
  o = outputs(s);

  if (app.touched === 'COMP_DischargePipe') {
    if (o.Q > 60) app.flags.touchedDisFlow = true;
    if (app.flags.touchedDisFlow && o.Q < 2) app.flags.touchedDisNoFlow = true;
  }
  checkStep();

  frameS = compile({ o, s, touched: app.touched, profile, guideTarget: app.guideTarget, focus: app.focus, anchors: scene.anchors || {} });
  if (app.calib && now < app.calib.until) frameS.cues.unshift(app.calib.cue);
  else app.calib = null;
  drive = siteDrive(frameS, now, profile.intensityCap);
  if (profile.channels.vibro) haptic.update(drive, now);
  audio.update(o, s, frameS, profile, app.muted);
  audio.setListener(scene.camera);
  scene.update(o, s, dt, now, tl.paused || tl.viewIndex != null);
  pushScore();
  renderGlove(nowMs);
  renderLabels();

  if (nowMs - lastUi > 250) {
    lastUi = nowMs;
    renderCues();
    renderTele();
    renderVoices();
    $('hudTime').textContent = `t ${fmtT(s.t)}`;
    $('hudFrozen').hidden = !tl.paused;
    $('hudBranch').textContent = `History ${tl.active.id}${tl.viewIndex != null ? ' · viewing past' : ''}`;
    $('hudTouch').hidden = !app.touched;
    $('hudTouch').textContent = app.touched ? `✋ ${compName(app.touched)}` : '';
    $('btnPause').textContent = tl.paused ? '▶ Resume' : '❚❚ Freeze';
    $('btnPause').setAttribute('aria-pressed', String(tl.paused));
    const sc = $('scrub');
    sc.max = Math.max(0.1, tl.headT).toFixed(1);
    if (document.activeElement !== sc) sc.value = s.t.toFixed(1);
    sc.setAttribute('aria-valuetext', fmtT(s.t));
    const step = ALL_STEPS[app.stepIdx];
    if (step.progress && $('stepProg')) $('stepProg').textContent = step.progress(ctx());
    if (document.activeElement !== $('valveSlider')) { $('valveSlider').value = Math.round(s.valveCmd * 100); $('valveOut').textContent = `${Math.round(s.valveCmd * 100)}%`; }
  }
  if (nowMs - lastSlow > 400) {
    lastSlow = nowMs;
    drawScore(); drawTrace(); renderFault(); renderLearner();
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ input
function onKey(e) {
  if (document.querySelector('dialog[open]')) return;
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  const onBtn = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';
  const idx = LOOP_ORDER.indexOf(app.focus);
  let handled = true;
  switch (k) {
    case 'ArrowRight': setFocus(LOOP_ORDER[(idx + 1) % LOOP_ORDER.length]); announce(`${idx + 2 > 9 ? 1 : idx + 2} of 9: ${compName(app.focus)}`, { toast: false }); break;
    case 'ArrowLeft': setFocus(LOOP_ORDER[(idx + 8) % LOOP_ORDER.length]); announce(`${((idx + 8) % 9) + 1} of 9: ${compName(app.focus)}`, { toast: false }); break;
    case 'Enter': if (onBtn) { handled = false; break; } touch(app.focus); break;
    case 'Escape': release(); break;
    case 'd': case 'D': describeNow(); break;
    case 'g': case 'G': guide(); renderStep(); break;
    case '[': valveStep(-1); break;
    case ']': valveStep(+1); break;
    case 'm': case 'M': toggleMotor(); break;
    case '-': case '_': speedStep(-1); break;
    case '=': case '+': speedStep(+1); break;
    case 'n': case 'N': if (ALL_STEPS[app.stepIdx].id === '4.1') noticed(); else { log('noticed_change', { outsideStep: true }); announce('Noted.'); } break;
    case 'f': case 'F': togglePause(); break;
    case 'r': case 'R': rewind(); break;
    case 'b': case 'B': branch(); break;
    case 'c': case 'C': compareSound(); break;
    case 'v': case 'V': $('btnXray').click(); break;
    case 'h': case 'H': case '?': $('helpDlg').showModal(); break;
    default:
      if (/^[1-5]$/.test(k)) {
        const step = ALL_STEPS[app.stepIdx];
        const opt = step.options?.[+k - 1];
        if (opt) answer(opt[0]); else handled = false;
      } else handled = false;
  }
  if (handled) e.preventDefault();
}

function bindUI() {
  document.addEventListener('keydown', onKey);
  $('btnPause').addEventListener('click', togglePause);
  $('btnRewind').addEventListener('click', rewind);
  $('btnBranch').addEventListener('click', branch);
  $('btnCompare').addEventListener('click', compareSound);
  $('simSpeed').addEventListener('change', (e) => { tl.speed = +e.target.value; log('sim_speed', { x: tl.speed }); });
  $('scrub').addEventListener('input', (e) => { tl.paused = true; tl.seek(+e.target.value); });
  $('scrub').addEventListener('change', (e) => { log('seek', { to: +e.target.value }); announce(`Viewing ${fmtT(tl.state.t)}. Resume to branch from here.`); });
  $('valveSlider').addEventListener('input', (e) => { setValve(+e.target.value / 100); $('valveOut').textContent = `${e.target.value}%`; });
  $('speedSlider').addEventListener('input', (e) => { tl.state.speedCmd = +e.target.value / 100; $('speedOut').textContent = `${e.target.value}%`; });
  $('speedSlider').addEventListener('change', (e) => log('speed', { to: +e.target.value / 100, via: 'slider' }));
  $('btnMotor').addEventListener('click', toggleMotor);
  const pressed = (b, v) => b.setAttribute('aria-pressed', String(v));
  $('btnXray').addEventListener('click', (e) => { scene.setXray(!scene.xray); pressed(e.currentTarget, scene.xray); log('view_xray', { on: scene.xray }); });
  $('btnLabels').addEventListener('click', (e) => { app.labels = !app.labels; pressed(e.currentTarget, app.labels); });
  $('btnFollow').addEventListener('click', (e) => { app.follow = !app.follow; pressed(e.currentTarget, app.follow); });
  $('btnMute').addEventListener('click', (e) => { app.muted = !app.muted; pressed(e.currentTarget, app.muted); e.currentTarget.textContent = app.muted ? 'Sound off' : 'Sound on'; });
  $('btnHelp').addEventListener('click', () => $('helpDlg').showModal());
  const setMode = (m) => {
    app.mode = m;
    pressed($('modeParticipant'), m === 'participant'); pressed($('modeObserver'), m === 'observer');
    $('observerOnly').hidden = m !== 'observer';
    $('labels').innerHTML = '';
    log('mode', { mode: m });
    renderCompList(); syncControls();
  };
  $('modeParticipant').addEventListener('click', () => setMode('participant'));
  $('modeObserver').addEventListener('click', () => setMode('observer'));
  $('faultSel').innerHTML = Object.entries(FAULTS).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join('');
  $('faultSev').addEventListener('input', (e) => ($('faultSevOut').textContent = `${e.target.value}%`));
  $('btnInject').addEventListener('click', () => injectFault($('faultSel').value, +$('faultSev').value / 100));
  $('btnClearFaults').addEventListener('click', clearFaults);
  $('btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(learner.export(profile), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `unknown-machine-session-${learner.session}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  // tabs (roving tabindex)
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const selectTab = (t) => {
    tabs.forEach((x) => { const on = x === t; x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1; $(x.getAttribute('aria-controls')).hidden = !on; });
    if (t.id === 'tab-learner') renderLearner(true);
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault(); e.stopPropagation();
        const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        n.focus(); selectTab(n);
      }
    });
  });
  // profile dialog
  $('btnProfile').addEventListener('click', openProfile);
  document.querySelectorAll('[data-ch]').forEach((cb) => cb.addEventListener('change', () => { profile.channels[cb.dataset.ch] = cb.checked; profileChanged(); }));
  $('pfCap').addEventListener('input', (e) => { profile.intensityCap = +e.target.value / 100; profileChanged(); });
  $('pfCues').addEventListener('input', (e) => { profile.maxCues = +e.target.value; profileChanged(); });
  $('pfVerb').addEventListener('change', (e) => { profile.verbosity = e.target.value; profileChanged(); });
  $('pfRate').addEventListener('input', (e) => { profile.speechRate = +e.target.value; profileChanged(); });
  $('calib').innerHTML = SITES.map((s) => `<button type="button" data-site="${s}">${SITE_LABEL[s]}</button>`).join('');
  $('calib').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    const site = b.dataset.site;
    app.calib = { until: performance.now() / 1000 + 0.9, cue: { id: 'calib', label: `Calibration: ${SITE_LABEL[site]}`, cls: 'substitution', intent: 'instruction', priority: 0, sites: { [site]: 1 }, carrier: 175, amp: 0.9, pattern: { type: 'steady' }, meaning: `Test pulse on the ${SITE_LABEL[site].toLowerCase()}.` } };
    log('calibration', { site });
  }));
}
function openProfile() {
  document.querySelectorAll('[data-ch]').forEach((cb) => (cb.checked = profile.channels[cb.dataset.ch]));
  $('pfCap').value = Math.round(profile.intensityCap * 100);
  $('pfCues').value = profile.maxCues;
  $('pfVerb').value = profile.verbosity;
  $('pfRate').value = profile.speechRate;
  profileChanged(false);
  $('profileDlg').showModal();
}
function profileChanged(logIt = true) {
  $('pfCapOut').textContent = `${Math.round(profile.intensityCap * 100)}%`;
  $('pfCuesOut').textContent = profile.maxCues;
  $('pfRateOut').textContent = `${profile.speechRate.toFixed(1)}×`;
  if (logIt) log('profile', { channels: { ...profile.channels }, cap: profile.intensityCap, maxCues: profile.maxCues, verbosity: profile.verbosity });
  if (!profile.channels.speech) speech.stop();
}

function startSession() {
  if (app.started) return;
  const tpl = document.querySelector('input[name=tpl]:checked')?.value || 'tactile-first';
  const t = PROFILE_TEMPLATES[tpl];
  profile = { ...structuredClone(DEFAULT_PROFILE), ...structuredClone(t), template: tpl };
  learner.consent = $('consent').checked;
  audio.start();
  if (scene.anchors) audio.build(scene.anchors);
  app.started = true;
  log('session_start', { template: tpl, consent: learner.consent, ua: navigator.userAgent.includes('Mobi') ? 'mobile' : 'desktop' });
  enterStep(0);
}

// ------------------------------------------------------------------ boot
if (import.meta.env?.DEV) {
  window.__um = {
    app, tl, learner, outputs, ALL_STEPS, scene, get o() { return o; }, get frame() { return frameS; },
    touch, release, setFocus, answer, enterStep, valveStep, setValve, toggleMotor, speedStep, noticed, togglePause, rewind, branch, compareFlow,
  };
}
buildGlove();
renderCompList();
renderStages();
renderStep();
bindUI();
syncControls();
$('intro').addEventListener('close', startSession);
$('intro').showModal();
scene.load(import.meta.env.BASE_URL + 'models/machine.glb', import.meta.env.BASE_URL + 'models/flow_path.json').then(() => {
  $('loading').hidden = true;
  if (audio.ctx) audio.build(scene.anchors);
  scene.setFocus(app.focus, { move: false });
  // settle the hydraulic state before the session starts
  for (let i = 0; i < 300; i++) tl.tick(1 / 60);
  tl.reset(tl.state);
  tl.state.t = 0;
}).catch((err) => {
  $('loading').textContent = `Could not load the machine model: ${err.message}`;
  console.error(err);
});
requestAnimationFrame(frame);
