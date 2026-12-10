// Makerspace ambience: real CC0 recordings (public/sounds, credits in public/sounds/CREDITS.txt).
// No machine noise in the background (only the simulated mill makes machine sounds): far-off voices
// crossfade-loop forever and a quiet ambient music loop sits on its own bus. Loaded lazily after Begin.

const FILES = ['voices', 'music'];
const KEY = 'pcnc440.mix.v1';

export function createAmbience(ctx, base = import.meta.env.BASE_URL) {
  const C = ctx, A = { room: 0.7, music: 0.5, on: true, ready: false };
  try { Object.assign(A, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* defaults */ }
  const out = C.createGain(); out.connect(C.destination);
  const room = C.createGain(); room.connect(out);
  const music = C.createGain(); music.connect(out);
  const bufs = {};
  const level = () => {
    const t = C.currentTime, on = A.on ? 1 : 0;
    room.gain.setTargetAtTime(on * A.room, t, 0.3); music.gain.setTargetAtTime(on * A.music * 0.6, t, 0.3);
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ room: A.room, music: A.music })); } catch { /* ignore */ } };

  // a source through gain -> (lowpass for distance) -> pan -> bus
  function voice(buf, bus, { gain = 1, pan = 0, lp = 20000, offset = 0, dur, fade = 1.5, at = C.currentTime } = {}) {
    const s = C.createBufferSource(), g = C.createGain(), f = C.createBiquadFilter(), p = C.createStereoPanner();
    s.buffer = buf; f.type = 'lowpass'; f.frequency.value = lp; p.pan.value = pan;
    s.connect(f); f.connect(g); g.connect(p); p.connect(bus);
    const len = dur ?? buf.duration - offset;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + fade);
    g.gain.setValueAtTime(gain, at + len - fade); g.gain.linearRampToValueAtTime(0, at + len);
    s.start(at, offset, len); s.stop(at + len + 0.05);
    return len;
  }
  // endless bed: overlapping copies, each fading in while the last fades out (hides the trimmed file ends)
  function bed(name, opts) {
    const b = bufs[name], fade = Math.min(4, b.duration / 4);
    const go = at => {
      const off = Math.random() * Math.max(0, b.duration * 0.3), len = b.duration - off - 0.3;   // skip the possibly-truncated last frames
      voice(b, opts.bus || room, { ...opts, offset: off, dur: len, fade, at });
      const next = at + len - fade;
      setTimeout(() => go(next), Math.max(0, (next - C.currentTime - 1) * 1000));
    };
    go(C.currentTime + 0.1);
  }
  A.start = async () => {
    if (A.ready || A.loading) return; A.loading = true;
    room.gain.value = 0; music.gain.value = 0;
    await Promise.all(FILES.map(async n => {
      const r = await fetch(`${base}sounds/${n}.mp3`); bufs[n] = await C.decodeAudioData(await r.arrayBuffer());
    }));
    bed('voices', { gain: 0.16, lp: 1800, pan: 0.15 });        // people talking across the room
    const m = C.createBufferSource(); m.buffer = bufs.music; m.loop = true; m.connect(music); m.start();
    A.ready = true; level();
  };
  A.set = (k, v) => { A[k] = v; level(); if (k !== 'on') save(); };
  return A;
}
