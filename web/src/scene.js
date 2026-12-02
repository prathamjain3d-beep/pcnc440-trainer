import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const XRAY_RE = /^(Pipe_|Valve_Body|Valve_End|Strainer_(Body|Leg)|FlowMeter_Tube|Pump_(Volute|Scroll|SuctionNozzle|DischargeNozzle|CoverRing)|Reservoir_(Outlet|Inlet|Shell|Dish))/;

export class MachineScene {
  constructor(canvas, { onPick, onHover }) {
    this.canvas = canvas;
    this.onPick = onPick;
    this.onHover = onHover;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    const s = (this.scene = new THREE.Scene());
    s.background = new THREE.Color(0x1d2329);
    s.fog = new THREE.Fog(0x1d2329, 9, 22);
    const pmrem = new THREE.PMREMGenerator(r);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.75;

    const key = new THREE.DirectionalLight(0xfff3e6, 2.4);
    key.position.set(3.5, 5, 3.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 15 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    s.add(key);
    s.add(new THREE.HemisphereLight(0xcfe3ff, 0x2a2622, 0.5));
    const rim = new THREE.DirectionalLight(0xbcd7ff, 0.9);
    rim.position.set(-2, 3, -4);
    s.add(rim);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: 0x3b4349, roughness: 0.92, metalness: 0 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    s.add(ground);
    const grid = new THREE.GridHelper(14, 56, 0x55616a, 0x434c53);
    grid.position.y = 0.001;
    grid.material.transparent = true;
    grid.material.opacity = 0.35;
    s.add(grid);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
    this.camera.position.set(2.7, 2.0, 4.3);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0.15, 0.75, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 9;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.targetGoal = null;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.compMeshes = {};
    this.focus = null; this.touched = null; this.hover = null;
    this.xray = false;
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._bindPointer();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
  }

  async load(glbUrl, metaUrl) {
    const [gltf, meta] = await Promise.all([
      new GLTFLoader().loadAsync(glbUrl),
      fetch(metaUrl).then((r) => r.json()),
    ]);
    this.meta = meta;
    this.anchors = meta.anchors;
    const root = gltf.scene;
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.material = o.material.clone();
      o.userData.base = { emissive: o.material.emissive?.clone(), ei: o.material.emissiveIntensity ?? 1, opacity: o.material.opacity, transparent: o.material.transparent, depthWrite: o.material.depthWrite };
      let p = o;
      while (p && !(p.name || '').startsWith('COMP_')) p = p.parent;
      const comp = p ? p.name : null;
      o.userData.comp = comp;
      if (comp) (this.compMeshes[comp] ||= []).push(o);
      o.userData.xray = XRAY_RE.test(o.name) || XRAY_RE.test(o.parent?.name || '');
      if (/Glass/.test(o.name)) { o.castShadow = false; o.material.transparent = true; o.material.opacity = 0.2; o.material.depthWrite = false; }
    });
    this.scene.add(root);
    this.root = root;
    const get = (n) => root.getObjectByName(n);
    this.nodes = {
      handle: get('Valve_Handle'), needle: get('Gauge_Needle'), shaft: get('Pump_Shaft'),
      fluid: get('Reservoir_Fluid'), face: get('Gauge_Face'), display: get('FlowMeter_Display'),
    };
    this._makeGaugeFace();
    this._makeDisplay();
    this._makeParticles();
    this._makeHandMarker();
    this.resize();
  }

  // ------------------------------------------------------------------ textures
  _faceMesh(node) {
    let m = null;
    node?.traverse((o) => { if (!m && o.isMesh) m = o; });
    return m;
  }
  _makeGaugeFace() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    const cx = 256, cy = 256;
    g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = '#222'; g.fillStyle = '#222';
    const ang = (v) => (-225 + 270 * v) * Math.PI / 180; // canvas angle, 0 bar at lower-left
    g.lineWidth = 26; g.strokeStyle = '#c0392b';
    g.beginPath(); g.arc(cx, cy, 196, ang(3.5 / 4), ang(1)); g.stroke();
    for (let i = 0; i <= 40; i++) {
      const a = ang(i / 40), major = i % 10 === 0, mid = i % 5 === 0;
      const r0 = major ? 168 : mid ? 182 : 190;
      g.strokeStyle = '#1a1a1a'; g.lineWidth = major ? 7 : mid ? 4 : 2;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * 210, cy + Math.sin(a) * 210); g.stroke();
      if (major) {
        g.font = 'bold 46px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#111';
        g.fillText(String(i / 10), cx + Math.cos(a) * 128, cy + Math.sin(a) * 128);
      }
    }
    g.font = '600 34px system-ui, sans-serif'; g.fillText('bar', cx, cy + 92);
    g.font = '22px system-ui, sans-serif'; g.fillStyle = '#555'; g.fillText('PRESSURE · 0–400 kPa', cx, cy + 135);
    const tex = new THREE.CanvasTexture(c);
    tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const m = this._faceMesh(this.nodes.face);
    if (m) { m.material.map = tex; m.material.color.set(0xffffff); m.material.roughness = 0.5; m.material.needsUpdate = true; }
  }
  _makeDisplay() {
    const c = document.createElement('canvas');
    c.width = 352; c.height = 224;
    this.dispCanvas = c;
    this.dispTex = new THREE.CanvasTexture(c);
    this.dispTex.flipY = false; this.dispTex.colorSpace = THREE.SRGBColorSpace;
    const m = this._faceMesh(this.nodes.display);
    if (m) {
      m.material.map = this.dispTex; m.material.emissiveMap = this.dispTex;
      m.material.color.set(0xffffff); m.material.emissive.set(0xffffff); m.material.emissiveIntensity = 0.9;
      m.material.needsUpdate = true;
      m.userData.base.emissive = m.material.emissive.clone(); m.userData.base.ei = 0.9;
    }
    this.lastDisp = -1;
  }
  _drawDisplay(o) {
    const g = this.dispCanvas.getContext('2d');
    g.fillStyle = '#071510'; g.fillRect(0, 0, 352, 224);
    g.fillStyle = '#3df2b0'; g.textAlign = 'right'; g.textBaseline = 'alphabetic';
    g.font = 'bold 84px ui-monospace, Consolas, monospace';
    g.fillText(o.Qmeter.toFixed(1), 300, 118);
    g.font = '26px ui-monospace, Consolas, monospace'; g.textAlign = 'left';
    g.fillText('L/min', 26, 166);
    g.textAlign = 'right'; g.fillStyle = '#1fa87a';
    g.fillText(`v ${o.velocity.toFixed(2)} m/s`, 326, 166);
    g.fillStyle = '#123d2e'; g.fillRect(26, 186, 300, 14);
    g.fillStyle = '#3df2b0'; g.fillRect(26, 186, 300 * Math.min(1, o.Qmeter / 160), 14);
    g.fillStyle = '#1fa87a'; g.font = '18px ui-monospace, monospace'; g.textAlign = 'left';
    g.fillText('FT-201  MAG', 26, 36);
    this.dispTex.needsUpdate = true;
  }

  // ------------------------------------------------------------------ flow particles
  _makeParticles() {
    const seg = this.meta.segments;
    const pts = [...seg.suction, [-0.55, 0.42, 0], ...seg.discharge, ...seg.meter, ...seg.return].map((p) => new THREE.Vector3(...p));
    const path = [pts[0]];
    for (const p of pts.slice(1)) if (p.distanceTo(path[path.length - 1]) > 1e-4) path.push(p);
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]));
    this.path = path; this.cum = cum; this.L = cum[cum.length - 1];
    const sAt = (pred) => { const i = path.findIndex(pred); return i < 0 ? 0 : cum[i]; };
    this.keyS = {
      pumpIn: cum[seg.suction.length - 1],
      pumpOut: cum[seg.suction.length + 1],
      valve: sAt((p, i) => i > seg.suction.length && p.y > 0.7 && p.x >= 0.95),
      strainer: sAt((p, i) => i > seg.suction.length + seg.discharge.length && p.x <= 0.55 && p.y > 1.4),
    };
    const N = 520;
    this.N = N;
    this.ps = Float32Array.from({ length: N }, (_, i) => (i / N) * this.L + Math.random() * 0.01);
    this.pOff = Float32Array.from({ length: N * 2 }, () => (Math.random() - 0.5) * 0.04);
    const geo = new THREE.SphereGeometry(0.0085, 8, 6);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.particles = new THREE.InstancedMesh(geo, mat, N);
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.particles.visible = false;
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);
  }
  _pointAt(s, out) {
    const { cum, path } = this;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const f = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
    return out.lerpVectors(path[lo], path[hi], f);
  }
  _pressureAt(s, o) {
    const k = this.keyS;
    const lerp = (a, b, f) => a + (b - a) * Math.max(0, Math.min(1, f));
    if (s < k.pumpIn) return o.pSuction + 1 * (1 - s / k.pumpIn);
    if (s < k.pumpOut) return lerp(o.pSuction, o.pDischarge, (s - k.pumpIn) / (k.pumpOut - k.pumpIn));
    if (s < k.valve) return lerp(o.pDischarge, o.pDischarge * 0.98, (s - k.pumpOut) / (k.valve - k.pumpOut));
    const after = o.pAfterValve;
    if (s < k.strainer) return lerp(after, o.dpStrainer + 4, (s - k.valve) / (k.strainer - k.valve));
    return lerp(4, 1, (s - k.strainer) / (this.L - k.strainer));
  }

  _makeHandMarker() {
    const g = new THREE.RingGeometry(0.075, 0.095, 48);
    this.marker = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }));
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    this.scene.add(this.marker);
  }

  // ------------------------------------------------------------------ interaction
  _bindPointer() {
    let down = null;
    this.canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const comp = this._pick(e);
      this.onPick?.(comp);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const comp = this._pick(e);
      if (comp !== this.hover) { this.hover = comp; this.canvas.style.cursor = comp ? 'pointer' : ''; this._applyHighlights(); this.onHover?.(comp); }
    });
  }
  _pick(e) {
    if (!this.root) return null;
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.root, true);
    for (const h of hits) if (h.object.userData.comp && h.object.userData.comp !== 'COMP_Skid') return h.object.userData.comp;
    return null;
  }
  setFocus(comp, { move = true } = {}) {
    this.focus = comp;
    if (move && comp && this.anchors[comp]) this.targetGoal = new THREE.Vector3(...this.anchors[comp]);
    this._applyHighlights();
  }
  setTouched(comp) { this.touched = comp; this._applyHighlights(); }
  setXray(on) {
    this.xray = on;
    this.root?.traverse((o) => {
      if (!o.isMesh || !o.userData.xray) return;
      const b = o.userData.base;
      o.material.transparent = on ? true : b.transparent;
      o.material.opacity = on ? 0.16 : b.opacity;
      o.material.depthWrite = on ? false : b.depthWrite;
      o.castShadow = !on;
      o.material.needsUpdate = true;
    });
    this.particles.visible = on;
  }
  _applyHighlights() {
    for (const [comp, meshes] of Object.entries(this.compMeshes)) {
      const col = comp === this.touched ? 0xff9a2e : comp === this.focus ? 0x22b8d8 : comp === this.hover ? 0x7fc8d8 : null;
      const ei = comp === this.touched ? 0.55 : comp === this.focus ? 0.35 : 0.18;
      for (const m of meshes) {
        if (!m.material.emissive || m.name.startsWith('FlowMeter_Display')) continue;
        if (col) { m.material.emissive.set(col); m.material.emissiveIntensity = ei; }
        else { m.material.emissive.copy(m.userData.base.emissive); m.material.emissiveIntensity = m.userData.base.ei; }
      }
    }
  }
  screenPos(comp) {
    const a = this.anchors?.[comp];
    if (!a) return null;
    const v = new THREE.Vector3(...a).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: (v.x * 0.5 + 0.5) * r.width, y: (-v.y * 0.5 + 0.5) * r.height, visible: v.z < 1 };
  }
  resize() {
    const p = this.canvas.parentElement;
    const w = p.clientWidth, h = p.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ per frame
  update(o, s, dt, t, frozen) {
    if (!this.root) return;
    const n = this.nodes;
    if (n.handle) n.handle.rotation.y = -(1 - o.valvePos) * Math.PI / 2;
    if (n.needle) n.needle.rotation.z = (135 - 270 * Math.min(1.02, o.pDischarge / 400)) * Math.PI / 180 + (o.air > 0.02 && !frozen ? (Math.random() - 0.5) * 0.08 * o.air : 0);
    if (n.shaft && !frozen) n.shaft.rotation.x += 2 * Math.PI * (o.rpm / 60) * 0.035 * dt;
    if (n.fluid) n.fluid.scale.y = Math.max(0.002, o.level);
    if (t - this.lastDisp > 0.25) { this._drawDisplay(o); this.lastDisp = t; }

    if (this.particles.visible) {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
      const v = frozen ? 0 : o.velocity * 1.6;
      for (let i = 0; i < this.N; i++) {
        this.ps[i] = (this.ps[i] + v * dt) % this.L;
        this._pointAt(this.ps[i], p);
        p.y += this.pOff[i * 2] * 0.7; p.z += this.pOff[i * 2 + 1] * 0.7;
        const bubble = o.air > 0.02 && (i % 7) < 7 * o.air;
        sc.setScalar(o.Q > 0.5 ? (bubble ? 1.8 : 1) : 0.6);
        m.compose(p, q, sc);
        this.particles.setMatrixAt(i, m);
        const kPa = this._pressureAt(this.ps[i], o);
        if (bubble) c.setRGB(1, 1, 1); else c.setHSL(0.62 - 0.62 * Math.min(1, kPa / 380), 0.95, 0.55);
        this.particles.setColorAt(i, c);
      }
      this.particles.instanceMatrix.needsUpdate = true;
      this.particles.instanceColor.needsUpdate = true;
    }

    if (this.touched && this.anchors[this.touched]) {
      this.marker.visible = true;
      this.marker.position.set(...this.anchors[this.touched]);
      this.marker.quaternion.copy(this.camera.quaternion);
      this.marker.scale.setScalar(1 + 0.12 * Math.sin(t * 6));
    } else this.marker.visible = false;

    if (this.targetGoal) {
      const k = this.reduceMotion ? 1 : 1 - Math.exp(-dt * 4);
      const d = this.targetGoal.clone().sub(this.controls.target).multiplyScalar(k);
      this.controls.target.add(d);
      this.camera.position.add(d);
      if (this.controls.target.distanceTo(this.targetGoal) < 0.002) this.targetGoal = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
