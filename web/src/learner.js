// Human learning model (proposal §7): consent-based event log, probabilistic
// competency estimates (Beta posteriors), and competing hypotheses about the
// reason for an error. Estimates describe demonstrated task evidence only.
// They never infer intelligence, emotion or employability.

import { COMPETENCIES } from './workflows.js';

export class Learner {
  constructor() {
    this.session = Math.random().toString(36).slice(2, 10);
    this.consent = false;
    this.events = [];
    this.comp = Object.fromEntries(Object.keys(COMPETENCIES).map((k) => [k, { a: 1, b: 1, n: 0 }]));
    this.hypotheses = null;   // latest error analysis
    this.touchLog = [];       // {comp, t0, t1}
    this.assists = 0;
  }
  log(t, type, data = {}) {
    if (!this.consent) return;
    this.events.push({ t: +t.toFixed(2), wall: new Date().toISOString(), type, data });
    if (this.events.length > 20000) this.events.shift();
  }
  evidence(key, success, weight = 1) {
    const c = this.comp[key];
    if (!c) return;
    if (success) c.a += weight; else c.b += weight;
    c.n += 1;
  }
  estimate(key) {
    const { a, b, n } = this.comp[key];
    const mean = a / (a + b);
    const sd = Math.sqrt((a * b) / ((a + b) ** 2 * (a + b + 1)));
    const lo = Math.max(0, mean - 1.645 * sd), hi = Math.min(1, mean + 1.645 * sd);
    const status = n === 0 ? 'Not yet assessed' : lo > 0.6 ? 'Demonstrated' : hi < 0.4 ? 'Not yet demonstrated' : 'Evidence developing';
    return { mean, lo, hi, n, status };
  }
  touchStart(comp, t) { this.touchLog.push({ comp, t0: t, t1: null }); }
  touchEnd(t) { const l = this.touchLog[this.touchLog.length - 1]; if (l && l.t1 == null) l.t1 = t; }
  dwell(comp, sinceT = 0, now = Infinity) {
    return this.touchLog.filter((l) => l.comp === comp && (l.t1 ?? now) >= sinceT)
      .reduce((s, l) => s + Math.min(l.t1 ?? now, now) - Math.max(l.t0, sinceT), 0);
  }

  // Competing explanations for an incorrect answer or prediction. Rather than
  // lowering a score, the platform proposes an experience to tell them apart.
  analyseError({ step, now, stepStartT, profile, suppressedIds, recentActions }) {
    const comps = step.focusComps || [];
    const dwellRelevant = comps.length ? Math.min(...comps.map((c) => this.dwell(c, stepStartT, now))) : 5;
    const pastErrors = this.events.filter((e) => (e.type === 'answer' || e.type === 'prediction') && !e.data.correct && e.data.competency === step.competency).length;
    const assistsRecent = this.events.filter((e) => e.type === 'assistance' && e.t >= stepStartT).length;
    let H = {
      spatial: 0.2 + (dwellRelevant < 0.5 ? 0.5 : 0) + 0.1 * assistsRecent,
      function: 0.2 + (dwellRelevant >= 2 ? 0.35 : 0) + 0.15 * Math.min(3, pastErrors),
      cue: 0.15 + (profile.intensityCap < 0.4 ? 0.3 : 0) + (suppressedIds > 0 ? 0.3 : 0) + (!profile.channels.vibro && !profile.channels.audio ? 0.2 : 0) + (dwellRelevant > 0 && dwellRelevant < 2 ? 0.2 : 0),
      explore: 0.1 + (recentActions >= 4 ? 0.4 : 0),
    };
    const sum = Object.values(H).reduce((a, b) => a + b, 0);
    H = Object.fromEntries(Object.entries(H).map(([k, v]) => [k, v / sum]));
    const NEXT = {
      spatial: 'Offer a guided re-tour to the relevant part with directional cues, then re-ask without guidance.',
      function: 'Present a minimal two-state contrast (e.g. valve 100% vs 20%) with a prediction before each change.',
      cue: 'Re-present the same state through a different channel (sonification or spoken value) or at higher intensity, then ask again.',
      explore: 'Ask the learner to state their hypothesis aloud before the next action. The error may be deliberate testing.',
    };
    const LABEL = {
      spatial: 'Insufficient spatial orientation (relevant part barely touched)',
      function: 'Misunderstanding of the component\'s function / causal model',
      cue: 'Ambiguous or under-perceived sensory cue',
      explore: 'Deliberate experimentation',
    };
    const top = Object.entries(H).sort((a, b) => b[1] - a[1])[0][0];
    this.hypotheses = {
      step: step.id, t: now, dwell: dwellRelevant,
      list: Object.entries(H).map(([k, p]) => ({ k, label: LABEL[k], p })).sort((a, b) => b.p - a.p),
      next: NEXT[top],
    };
    return this.hypotheses;
  }
  export(profile) {
    return {
      session: this.session, exported: new Date().toISOString(), profile,
      competencies: Object.fromEntries(Object.keys(COMPETENCIES).map((k) => [k, this.estimate(k)])),
      latestHypotheses: this.hypotheses, events: this.events,
      note: 'Toy prototype data. Estimates reflect task evidence only and carry uncertainty.',
    };
  }
}
