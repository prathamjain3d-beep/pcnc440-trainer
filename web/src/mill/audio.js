// Machine sound synthesised from simulation state (no samples):
// spindle/belt whine follows RPM, the tooth-pass tone (RPM x flutes / 60) and
// band-limited noise follow cutting load, stepper whine follows axis feed,
// coolant is low-passed noise, crashes are a thump.
export class MillAudio {
  constructor() { this.ctx = null; this.on = true; }
  start() {
    if (this.ctx) return;
    const C = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const master = this.master = C.createGain(); master.gain.value = 0.5; master.connect(C.destination);
    const noiseBuf = C.createBuffer(1, C.sampleRate * 2, C.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = () => { const s = C.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.start(); return s; };
    const chain = (src, ...nodes) => { let n = src; for (const x of nodes) { n.connect(x); n = x; } n.connect(master); return nodes[nodes.length - 1]; };
    // spindle motor + belt
    this.sp = C.createOscillator(); this.sp.type = 'sawtooth'; this.sp.start();
    this.spF = C.createBiquadFilter(); this.spF.type = 'lowpass'; this.spF.frequency.value = 1200;
    this.spG = chain(this.sp, this.spF, C.createGain()); this.spG.gain.value = 0;
    this.sp2 = C.createOscillator(); this.sp2.type = 'sine'; this.sp2.start();
    this.sp2G = chain(this.sp2, C.createGain()); this.sp2G.gain.value = 0;
    // tooth pass
    this.tp = C.createOscillator(); this.tp.type = 'square'; this.tp.start();
    this.tpF = C.createBiquadFilter(); this.tpF.type = 'bandpass'; this.tpF.Q.value = 3;
    this.tpG = chain(this.tp, this.tpF, C.createGain()); this.tpG.gain.value = 0;
    // cutting noise
    this.cn = noise(); this.cnF = C.createBiquadFilter(); this.cnF.type = 'bandpass'; this.cnF.frequency.value = 3000; this.cnF.Q.value = 0.8;
    this.cnG = chain(this.cn, this.cnF, C.createGain()); this.cnG.gain.value = 0;
    // steppers
    this.st = C.createOscillator(); this.st.type = 'triangle'; this.st.start();
    this.stG = chain(this.st, C.createGain()); this.stG.gain.value = 0;
    // coolant
    this.cl = noise(); this.clF = C.createBiquadFilter(); this.clF.type = 'lowpass'; this.clF.frequency.value = 900;
    this.clG = chain(this.cl, this.clF, C.createGain()); this.clG.gain.value = 0;
  }
  thump() {
    if (!this.ctx || !this.on) return;
    const C = this.ctx, o = C.createOscillator(), g = C.createGain();
    o.frequency.setValueAtTime(140, C.currentTime); o.frequency.exponentialRampToValueAtTime(40, C.currentTime + 0.25);
    g.gain.setValueAtTime(0.9, C.currentTime); g.gain.exponentialRampToValueAtTime(0.001, C.currentTime + 0.4);
    o.connect(g); g.connect(this.master); o.start(); o.stop(C.currentTime + 0.45);
  }
  update(m) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = 0.06, set = (p, v) => p.setTargetAtTime(v, t, k);
    const on = this.on ? 1 : 0;
    const rps = m.rpm / 60;
    const tool = m.tools[m.tool];
    set(this.sp.frequency, Math.max(20, rps * 2.2)); set(this.spG.gain, on * Math.min(0.08, rps / 166 * 0.08));
    set(this.sp2.frequency, Math.max(20, rps * 2.2 * 3.01)); set(this.sp2G.gain, on * Math.min(0.025, rps / 166 * 0.025));
    const load = Math.min(1.5, (m.load.loadPct || 0) / 100);
    const cutting = m.load.cutting ? 1 : 0;
    const tpf = Math.max(20, rps * (tool ? tool.flutes : 2));
    set(this.tp.frequency, tpf); set(this.tpF.frequency, tpf); set(this.tpG.gain, on * cutting * (0.03 + load * 0.09));
    set(this.cnF.frequency, m.stock.matKey === 'pine' ? 1400 : 3800);
    set(this.cnG.gain, on * cutting * (0.04 + load * 0.18));
    const v = Math.hypot(m.vel.x, m.vel.y, m.vel.z) / 60; // mm/s
    set(this.st.frequency, Math.max(30, v * 40));         // 200 step/rev, 5 mm lead (ASSUMED)
    set(this.stG.gain, on * (v > 0.2 ? 0.035 : 0) * (m.drives ? 1 : 0));
    set(this.clG.gain, on * (m.coolant ? 0.09 : 0));
  }
}
