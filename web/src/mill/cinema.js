// Cinema: camera-angle presets with real lens choices (focal length -> FOV), focus pulled
// onto a moving subject, motivated lighting rigs (key / rim / practical) and a photo mode
// that renders the frame at high resolution without UI.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Lens pass (linear HDR, before tone mapping): anamorphic horizontal flare streaks from
// highlights, gentle barrel distortion and edge softness like a cinema prime wide open.
const LensShader = {
  uniforms: { tDiffuse: { value: null }, uStreak: { value: 0 }, uDistort: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uStreak, uDistort; uniform vec2 uRes; varying vec2 vUv;
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c, c);
      vec2 uv = 0.5 + c * (1.0 + uDistort * r2);                     // barrel distortion
      vec3 col = texture2D(tDiffuse, uv).rgb;
      // edge softness
      vec2 px = 1.0 / uRes; float soft = smoothstep(0.12, 0.5, r2) * 2.0;
      col = mix(col, (texture2D(tDiffuse, uv + px * soft).rgb + texture2D(tDiffuse, uv - px * soft).rgb) * 0.5, 0.5 * step(0.001, soft));
      // anamorphic streak: blue-tinted horizontal smear of bright pixels
      vec3 st = vec3(0.0);
      for (int i = 1; i <= 24; i++) { float o = float(i) * 6.0 * px.x; float w = exp(-float(i) * 0.14);
        vec3 a = texture2D(tDiffuse, uv + vec2(o, 0.0)).rgb, b = texture2D(tDiffuse, uv - vec2(o, 0.0)).rgb;
        st += (max(a - 2.5, 0.0) + max(b - 2.5, 0.0)) * w; }
      col += st * vec3(0.35, 0.55, 1.0) * uStreak * 0.05;
      gl_FragColor = vec4(col, 1.0);
    }`,
};
// smooth value noise for camera shake
const hash = n => { const x = Math.sin(n) * 43758.5453; return x - Math.floor(x); };
const noise1 = t => { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return hash(i) * (1 - u) + hash(i + 1) * u - 0.5; };
const fbm = (t, seed) => noise1(t + seed) + 0.5 * noise1(t * 2.13 + seed * 1.7) + 0.25 * noise1(t * 4.37 + seed * 2.9);

const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** Full-frame equivalent focal length (mm) -> vertical FOV in degrees. */
const lens = mm => 2 * Math.atan(24 / (2 * mm)) * 180 / Math.PI;

export function createCinema(view, m, opts = {}) {
  const sc = view.scene, post = view.post;
  const rig = new THREE.Group(); rig.visible = false; sc.add(rig);
  const mkSpot = c => { const s = new THREE.SpotLight(c, 0, 4, 0.5, 0.6, 1.6); s.castShadow = true; s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -0.0004; rig.add(s, s.target); return s; };
  const key = mkSpot(0xffe3c2), rim = mkSpot(0x9cc8ff), prac = new THREE.PointLight(0xffb36b, 0, 0.8, 2); rig.add(prac);

  // subjects: world positions recomputed every frame because the machine moves
  const tip = () => { const t = m.tipTable(); return view.tableToWorld(t[0], t[1], t[2] + 4); };
  const nose = () => { const p = view.spPivot.getWorldPosition(V()); p.y = view.spAxis.y + view.rig.Z.position.y - 0.01; return p; };
  const table = () => view.tableToWorld(-150, 26.5, 2);
  const nut = () => view.internals?.xMotor ? view.internals.xMotor.getWorldPosition(V()).add(V(-0.11, 0, 0)) : table();
  const belt = () => view.internals?.mPulley ? view.internals.mPulley.getWorldPosition(V()).add(V(0, 0, -0.05)) : nose();
  const zmot = () => view.internals?.zMotor ? view.internals.zMotor.getWorldPosition(V()) : nose();
  const cab = () => V(-0.24, 1.17, 0.47);
  const screen = () => V(-1.12, 1.31, -0.07);
  const center = () => V(0.08, 0.95, 0.12);

  // offset = camera position relative to the subject (m); fl = focal length (mm); f = f-number
  const SHOTS = [
    { id: 'macroCut', name: 'Macro: cutter in the cut', subject: tip, offset: V(0.1, 0.06, -0.12), fl: 100, f: 2.0, mode: 'real', doors: true, exp: 0.95, dim: 0.35, drift: 0.12,
      key: { at: V(-0.18, 0.12, -0.12), i: 30, a: 0.35 }, rim: { at: V(0.1, 0.06, 0.2), i: 22, a: 0.4 }, prac: { at: V(0.0, 0.03, -0.03), i: 0.25 } },
    { id: 'chips', name: 'Macro: flutes and flying chips', subject: tip, offset: V(-0.09, 0.035, -0.1), fl: 85, f: 1.8, mode: 'real', doors: true, exp: 1.0, dim: 0.3, drift: 0.2,
      key: { at: V(0.15, 0.2, -0.05), i: 28, a: 0.4 }, rim: { at: V(-0.05, 0.05, 0.22), i: 30, a: 0.35 } },
    { id: 'nose', name: 'Spindle nose and TTS holder', subject: nose, offset: V(0.12, -0.05, -0.16), fl: 70, f: 2.8, mode: 'real', doors: true, exp: 0.95, dim: 0.4, drift: 0.1,
      key: { at: V(-0.25, 0.1, -0.2), i: 26, a: 0.45 }, rim: { at: V(0.2, 0.15, 0.25), i: 24, a: 0.4 } },
    { id: 'tslots', name: 'Grazing light on the T-slot table', subject: table, offset: V(-0.2, 0.035, -0.12), fl: 50, f: 2.2, mode: 'real', doors: true, exp: 0.9, dim: 0.3, drift: 0.08,
      key: { at: V(0.45, 0.04, 0.05), i: 40, a: 0.25 }, rim: { at: V(-0.3, 0.2, 0.3), i: 12, a: 0.5 } },
    { id: 'ballscrew', name: 'Engineering: X ballscrew and nut', subject: nut, offset: V(-0.05, 0.06, -0.16), fl: 60, f: 2.4, mode: 'engineering', exp: 1.05, dim: 0.5, drift: 0.15,
      key: { at: V(0.1, 0.3, -0.2), i: 18, a: 0.5 }, rim: { at: V(-0.2, 0.1, 0.2), i: 16, a: 0.5 } },
    { id: 'belt', name: 'Engineering: poly-V belt drive', subject: belt, offset: V(0.16, 0.12, -0.12), fl: 50, f: 2.8, mode: 'engineering', exp: 1.05, dim: 0.5, drift: 0.12,
      key: { at: V(-0.2, 0.3, -0.1), i: 18, a: 0.5 }, rim: { at: V(0.1, 0.1, 0.3), i: 14, a: 0.5 } },
    { id: 'stepper', name: 'Engineering: stepper rotor and coils', subject: zmot, offset: V(0.1, 0.05, -0.12), fl: 85, f: 2.4, mode: 'engineering', exp: 1.05, dim: 0.5, drift: 0.1,
      key: { at: V(-0.2, 0.2, -0.2), i: 16, a: 0.5 }, rim: { at: V(0.2, 0.1, 0.2), i: 14, a: 0.5 } },
    { id: 'cabinet', name: 'Engineering: live cabinet wiring', subject: cab, offset: V(0.05, 0.05, 0.42), fl: 35, f: 2.8, mode: 'engineering', exp: 1.0, dim: 0.55, drift: 0.08,
      key: { at: V(0.3, 0.3, 0.3), i: 10, a: 0.6 } },
    { id: 'screen', name: 'Over the shoulder: PathPilot', subject: screen, offset: V(0.32, 0.1, -0.5), fl: 50, f: 1.6, mode: 'real', exp: 0.9, dim: 0.4, drift: 0.06,
      key: { at: V(0.4, 0.5, -0.4), i: 12, a: 0.6 } },
    { id: 'hero', name: 'Hero: low three-quarter', subject: center, offset: V(1.05, -0.62, -1.55), fl: 28, f: 4, mode: 'real', exp: 0.85, dim: 0.55, drift: 0.05,
      key: { at: V(-1.4, 1.2, -1.2), i: 60, a: 0.45 }, rim: { at: V(1.1, 1.3, 1.4), i: 55, a: 0.4 } },
    { id: 'overhead', name: "Overhead: god's eye", subject: center, offset: V(0.05, 1.9, -0.45), fl: 24, f: 5.6, mode: 'real', exp: 0.85, dim: 0.5, drift: 0.04,
      key: { at: V(-1.2, 1.6, -0.6), i: 50, a: 0.5 } },
    { id: 'glass', name: 'Through the door glass', subject: tip, offset: V(0.1, 0.18, -0.42), fl: 70, f: 1.8, mode: 'real', doors: false, exp: 1.0, dim: 0.4, drift: 0.1,
      key: { at: V(-0.4, 0.4, -0.3), i: 26, a: 0.45 }, rim: { at: V(0.2, 0.2, 0.35), i: 24, a: 0.4 } },
  ];

  // insert the lens pass before tone mapping (OutputPass)
  const lensPass = new ShaderPass(LensShader); lensPass.enabled = false;
  const passes = post.composer.passes, outIdx = passes.findIndex(p => p.constructor.name === 'OutputPass');
  post.composer.insertPass(lensPass, outIdx < 0 ? passes.length - 1 : outIdx);
  // camera-operator styles: amplitude (m / rad) and frequency of the layered shake
  const RIGS = { locked: { pos: 0, rot: 0, f: 0 }, steadicam: { pos: 0.0025, rot: 0.003, f: 0.35 }, handheld: { pos: 0.006, rot: 0.009, f: 0.9 } };
  const C = { SHOTS, RIGS, active: null, t: 0, rigStyle: 'steadicam', letterbox: true, lens: true };
  let saved = null;
  // the crew pulls covers: CAD panels between the lens and the subject are hidden for the shot
  // (e.g. the cabinet's back cover sits 0.34 m in front of the cabinet camera and would black it out)
  const PANELS = new Set(['cabinet', 'enclosure', 'stand', 'pan', 'glass', 'headcover']);
  const pulled = new Map(), ray = new THREE.Raycaster();
  let panelT = 0;
  const restorePanels = () => { for (const [o, v] of pulled) o.visible = v; pulled.clear(); };
  function pullPanels(sub) {
    const cam = view.camera.position, dir = sub.clone().sub(cam), dist = dir.length();
    ray.set(cam, dir.normalize()); ray.far = dist - 0.02;
    const cands = view.meshes.filter(o => PANELS.has(o.userData.mat) && o.visible);
    for (const h of ray.intersectObjects(cands, false)) if (!pulled.has(h.object)) { pulled.set(h.object, true); h.object.visible = false; }
  }
  const dimmables = () => [view.look?.sun, view.look?.hemi, view.workLight, ...(view.ms?.areas || []), view.ms?.day].filter(Boolean);
  function apply(shot) {
    if (!saved) saved = {
      fov: view.camera.fov, exp: view.renderer.toneMappingExposure, dof: post.dof.enabled, ap: post.dof.uniforms.aperture.value, mb: post.dof.uniforms.maxblur.value,
      man: post.dofManual, bloom: [post.bloom.strength, post.bloom.threshold], vig: post.grade.uniforms.uVig.value, mode: view.mode, lights: dimmables().map(l => [l, l.intensity]), env: sc.environmentIntensity, doors: view.doorGoal,
    };
    C.active = shot; C.t = 0;
    restorePanels(); panelT = 0;
    if (view.mode !== shot.mode) { view.setMode(shot.mode); opts.onMode?.(); }
    if (shot.doors !== undefined) view.setDoors(shot.doors);
    view.follow = false; view.camGoal = null;
    post.dof.enabled = true; post.dofSpeed = 6;
    post.dof.uniforms.aperture.value = 0.0012 / shot.f; post.dof.uniforms.maxblur.value = 0.0055;
    post.grade.uniforms.uVig.value = 0.45;
    post.bloom.strength = 0.06; post.bloom.threshold = 1.1;   // restrained: highlights only
    view.renderer.toneMappingExposure = shot.exp * (shot.offset.length() < 0.3 ? 0.8 : 1);
    for (const [l, i] of saved.lights) l.intensity = i * shot.dim;
    sc.environmentIntensity = saved.env * (0.6 + shot.dim * 0.4);
    rig.visible = true; C.snap = true;
    lensPass.enabled = C.lens; lensPass.uniforms.uStreak.value = 1; lensPass.uniforms.uDistort.value = shot.fl < 35 ? 0.12 : 0.05;
    document.body.classList.toggle('letterbox', C.letterbox);
    C.rackFrom = 0.55;   // open soft, then pull focus onto the subject
  }
  function stop() {
    if (!saved) return;
    restorePanels();
    view.camera.fov = saved.fov; view.camera.updateProjectionMatrix();
    view.renderer.toneMappingExposure = saved.exp; post.dof.enabled = saved.dof;
    post.dof.uniforms.aperture.value = saved.ap; post.dof.uniforms.maxblur.value = saved.mb; post.dofManual = saved.man;
    post.grade.uniforms.uVig.value = saved.vig;
    [post.bloom.strength, post.bloom.threshold] = saved.bloom;
    for (const [l, i] of saved.lights) l.intensity = i;
    sc.environmentIntensity = saved.env;
    if (view.mode !== saved.mode) { view.setMode(saved.mode); opts.onMode?.(); }
    view.setDoors(saved.doors > 0.5);
    rig.visible = false; C.active = null; saved = null;
    lensPass.enabled = false; document.body.classList.remove('letterbox');
  }
  C.play = id => { const s = SHOTS.find(q => q.id === id); if (s) apply(s); };
  C.stop = stop;

  const camPos = V(), tgt = V();
  C.update = dt => {
    const s = C.active; if (!s) return;
    C.t += dt;
    const sub = s.subject();
    const a = Math.sin(C.t * 0.25) * s.drift, off = s.offset.clone().applyAxisAngle(V(0, 1, 0), a);   // slow arc around the subject
    off.y += Math.sin(C.t * 0.17) * s.offset.length() * 0.04;
    camPos.copy(sub).add(off); tgt.copy(sub);
    const k = C.snap ? 1 : Math.min(1, dt * 2.5);
    view.camera.position.lerp(camPos, k); view.controls.target.lerp(tgt, k);
    // operator shake: slow body sway + breathing + micro jitter, scaled by lens (long lenses magnify shake)
    const R = RIGS[C.rigStyle] || RIGS.locked, T = C.t * R.f, mag = Math.min(2.5, s.fl / 40);
    const sh = new THREE.Vector3(fbm(T, 1.3), fbm(T, 7.1) + Math.sin(C.t * 1.6) * 0.15, fbm(T, 3.7)).multiplyScalar(R.pos * (s.offset.length() < 0.3 ? 0.35 : 1));
    view.camera.position.add(sh);
    lensPass.uniforms.uRes.value.set(view.renderer.domElement.width, view.renderer.domElement.height);
    C.roll = fbm(T * 0.8, 11.3) * R.rot * mag; C.tilt = fbm(T, 5.5) * R.rot * 0.6 * mag;
    view.camera.fov += (lens(s.fl) - view.camera.fov) * (C.snap ? 1 : Math.min(1, dt * 3)); view.camera.updateProjectionMatrix();
    panelT -= dt; if (C.snap || panelT <= 0) { panelT = 0.5; pullPanels(sub); }
    C.snap = false;
    // rack focus: settle from 55 % of the subject distance onto it over ~1.5 s
    C.rackFrom = Math.max(0, (C.rackFrom ?? 0) - dt * 0.4);
    post.dofManual = view.camera.position.distanceTo(sub) * (1 - C.rackFrom * C.rackFrom);
    const place = (L, cfg) => { if (!cfg) { L.intensity = 0; return; } L.position.copy(sub).add(cfg.at); L.intensity = cfg.i * (s.offset.length() < 0.3 ? 0.18 : 0.45); if (L.target) L.target.position.copy(sub); if (cfg.a) L.angle = cfg.a; };
    place(key, s.key); place(rim, s.rim); place(prac, s.prac);
  };

  // photo mode: hide UI, render at `scale` x pixel density, hand the PNG to opts.save (or download)
  C.photo = async (name, scale = 2) => {
    document.body.classList.add('photo');
    const r = view.renderer, canvas = r.domElement, w = canvas.clientWidth, h = canvas.clientHeight;
    const pr = r.getPixelRatio(), pscale = post.scale;
    r.setPixelRatio(scale); post.scale = scale; view.resize();
    for (let i = 0; i < 12; i++) { C.update(1 / 60); view.render(1 / 60); await new Promise(q => requestAnimationFrame(q)); }
    view.render(1 / 60);
    const url = canvas.toDataURL('image/png');
    r.setPixelRatio(pr); post.scale = pscale; view.resize();
    document.body.classList.remove('photo');
    const blob = await (await fetch(url)).blob();
    if (opts.save) return opts.save(name, blob, w * scale, h * scale);
    const a = document.createElement('a'); a.href = url; a.download = `${name}.png`; a.click();
  };
  return C;
}
