// Isolate view. The makerspace is pulled into a vortex around the machine: loose things rattle, lift
// (lightest first), orbit in a funnel that widens with height, then are flung out ballistically while
// the walls and ceiling recede into the dark. The PCNC 440 is left alone in a black studio: a shallow
// reflective water floor over a gloss-black grid bed, matte and gloss black grid monoliths, and a key
// plus two rim lights on the machine only.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

const FY = -0.139, AX = 0.08, AZ = 0.15;          // floor height and the machine's vertical axis (world m)
const WATER_Y = FY - 0.03, ARCH = 3.2;            // units bigger than this are architecture: they recede, not fly
const PX = 0, PZ = 0.255, PR = 0.78;              // plinth: centred on the stand's footprint (x ±0.39, z -0.01..0.52 m)
const T_REVEAL = 2.4, T_DONE = 5.6;
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const lerp = THREE.MathUtils.lerp, rand = (a, b) => a + Math.random() * (b - a);

const WATER = {
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, uTime: { value: 0 }, uFade: { value: 0 } },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW;
    void main() { vUv = textureMatrix * vec4(position, 1.0); vW = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform vec3 color; uniform sampler2D tDiffuse; uniform float uTime, uFade;
    varying vec4 vUv; varying vec3 vW;
    float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    float hgt(vec2 p) { return n(p * 3.0 + vec2(uTime * 0.25, uTime * 0.18)) + 0.5 * n(p * 7.0 - vec2(uTime * 0.4, -uTime * 0.3)); }
    float grid(vec2 p, float s, float w) { vec2 g = abs(fract(p / s - 0.5) - 0.5) * s, fw = fwidth(p);
      vec2 l = 1.0 - smoothstep(vec2(0.0), fw * 1.5 + w, g); return max(l.x, l.y); }
    void main() {
      vec2 p = vW.xz, e = vec2(0.02, 0.0);
      float h0 = hgt(p);
      vec2 nrm = vec2(hgt(p + e.xy) - h0, hgt(p + e.yx) - h0) / 0.02 * 0.045;
      // slow rings spreading from the plinth, as if the machine had just been set down in the water
      vec2 dp = p - vec2(${PX.toFixed(3)}, ${PZ.toFixed(3)}); float d = length(dp);
      nrm += dp / max(d, 1e-3) * sin(d * 22.0 - uTime * 2.2) * exp(-(d - ${PR}) * 0.9) * 0.012 * smoothstep(${PR}, ${PR + 0.2}, d);
      vec3 V = normalize(cameraPosition - vW);
      float fres = 0.02 + 0.98 * pow(1.0 - max(V.y, 0.0), 5.0);      // water, F0 = 0.02
      vec4 uv = vUv; uv.xy += nrm * uv.w * 0.5;
      vec3 refl = texture2DProj(tDiffuse, uv).rgb;
      // the bed under a few cm of water: gloss black tiles, 0.5 m and 0.1 m grid, refracted by the surface
      vec2 q = p + nrm * 0.012;
      vec3 bed = vec3(0.004, 0.005, 0.006) + vec3(0.10, 0.12, 0.14) * grid(q, 0.5, 0.004) * 0.5 + vec3(0.05, 0.06, 0.07) * grid(q, 0.1, 0.0012) * 0.2;
      bed *= 0.3 + 1.8 * exp(-dot(dp, dp) * 0.3);                      // pool of the key light
      vec3 col = mix(bed, refl * color, clamp(fres + 0.22, 0.0, 1.0));
      gl_FragColor = vec4(col * exp(-d * 0.11) * uFade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

function gridTex() {
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 1.5;
  for (let i = 1; i < 5; i++) { const x = i * S / 5 + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.moveTo(0, x); g.lineTo(S, x); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 4; g.strokeRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Meshes of an architecture unit that fade out (single-material meshes). */
function fadeMeshes(o, fn) { o.traverse(m => { if (m.isMesh && m.material && !Array.isArray(m.material)) fn(m); }); }
/** A transparent copy of the mesh's material, made once and reused, so its shader is built once (and can be warmed). */
function fadeClone(m) {
  if (m.userData.isoFade?.src !== m.material) { const cl = m.material.clone(); cl.transparent = true; m.userData.isoFade = { src: m.material, cl }; }
  return m.userData.isoFade.cl;
}
const isArch = o => { const bb = new THREE.Box3().setFromObject(o); if (bb.isEmpty()) return false; const s = bb.getSize(new THREE.Vector3()); return Math.max(s.x, s.y, s.z) > ARCH; };

function buildWorld(view) {
  const world = new THREE.Group(); world.name = 'isolate-world'; world.visible = false;
  const sz = view.renderer.getDrawingBufferSize(new THREE.Vector2());
  const rk = view.profile?.reflect ?? 0.5;   // reflection resolution as a fraction of the screen
  const water = new Reflector(new THREE.PlaneGeometry(60, 60), { textureWidth: Math.round(sz.x * rk), textureHeight: Math.round(sz.y * rk), clipBias: 0.003, shader: WATER, color: 0xd8e2ea });
  water.rotation.x = -Math.PI / 2; water.position.set(AX, WATER_Y, AZ); world.add(water);
  // the reflection is rendered once per frame, not once per post pass (GTAO and transmission also draw the scene)
  let frame = 0, drawn = -1; const rb = water.onBeforeRender;
  water.onBeforeRender = function (...a) { if (drawn === frame) return; drawn = frame; rb.apply(this, a); };

  const tex = gridTex(), panelMat = (gloss, w, h) => {
    const t = tex.clone(); t.needsUpdate = true; t.repeat.set(w / 0.5, h / 0.5);
    return gloss
      ? new THREE.MeshPhysicalMaterial({ color: 0x030303, roughness: 0.07, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, emissive: 0x3a4148, emissiveMap: t })
      : new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.93, metalness: 0, emissive: 0x5a626b, emissiveMap: t });
  };
  const lineMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.7, 1.8) });   // HDR so bloom picks it up
  // plinth the machine stands on, proud of the water, ringed by a thin light line
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(PR, PR + 0.03, 0.12, 96), panelMat(false, 2 * PR, 2 * PR));
  plinth.position.set(PX, FY - 0.0605, PZ); plinth.receiveShadow = true; world.add(plinth);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(PR + 0.012, 0.0035, 8, 192), lineMat);
  ring.rotation.x = -Math.PI / 2; ring.position.set(PX, FY - 0.002, PZ); world.add(ring);
  // arc of monoliths behind and beside the machine, alternating matte and gloss, rising out of the water
  const monos = [];
  for (let i = 0; i < 9; i++) {
    const a = THREE.MathUtils.degToRad(-112 + i * 28), w = i % 3 === 1 ? 1.1 : 1.6, h = 3.6 + (i % 2) * 0.9;
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.14), panelMat(i % 2 === 1, w, h));
    const R = 4.6 + (i % 2) * 0.35;
    o.position.set(AX + Math.sin(a) * R, WATER_Y + h / 2 - 0.25, AZ + Math.cos(a) * R); o.lookAt(AX, o.position.y, AZ);
    o.castShadow = o.receiveShadow = true; o.userData.y0 = o.position.y; o.userData.delay = Math.abs(i - 4) * 0.16;
    // a light line along the top edge separates each slab from the black behind it
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.012, 0.004), lineMat); cap.position.set(0, h / 2 - 0.03, 0.072); o.add(cap);
    world.add(o); monos.push(o);
  }
  // lights: warm key from above-front, two cool rims from behind; nothing else lights the world
  const spot = (c, p, ang, pen, shadow) => {
    const l = new THREE.SpotLight(c, 0, 0, ang, pen, 0); l.position.set(...p); l.target.position.set(AX, 0.9, AZ);
    if (shadow) { l.castShadow = true; l.shadow.mapSize.setScalar(view.profile?.shadow || 2048); l.shadow.bias = -0.0001; l.shadow.normalBias = 0.01; l.shadow.camera.near = 1.5; l.shadow.camera.far = 7; l.shadow.radius = 4; }
    world.add(l, l.target); return l;
  };
  const key = spot(0xfff1e2, [0.7, 3.7, -1.3], 0.4, 0.55, true);
  const rims = [spot(0xb9cdff, [-2.3, 2.6, 2.3], 0.36, 0.7), spot(0xb9cdff, [2.5, 2.3, 1.9], 0.36, 0.7)];
  // faint visible cone under the key light
  const kd = key.target.position.clone().sub(key.position), len = kd.length();
  const coneMat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vN, vV; varying float vY; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y / ${len.toFixed(3)} + 0.5; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uI; varying vec3 vN, vV; varying float vY; void main(){ float e = pow(abs(dot(normalize(vN), normalize(vV))), 2.0); gl_FragColor = vec4(vec3(1.0, 0.95, 0.88) * e * smoothstep(0.0, 0.35, vY) * (1.0 - vY * 0.5) * uI, 1.0); }`,
  });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(Math.tan(0.4) * len, len, 48, 1, true), coneMat);
  cone.position.copy(key.position).addScaledVector(kd, 0.5); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), kd.clone().negate().normalize());
  world.add(cone);
  return { world, water, monos, key, rims, coneMat, tick: () => { frame++; } };
}

export function createIsolate(view, { restoreEnv }) {
  const W = buildWorld(view); view.scene.add(W.world);
  const vortex = new THREE.Group(); vortex.name = 'isolate-vortex'; view.scene.add(vortex);
  // dust column that forms with the vortex and bursts outward with the throw
  const N = 1800, dpos = new Float32Array(N * 3), dust = [];
  for (let i = 0; i < N; i++) dust.push({ a: rand(0, 6.283), y: rand(FY, 3.4), k: rand(-1, 1), w: rand(0.7, 1.3) });
  const dgeo = new THREE.BufferGeometry(); dgeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const dmat = new THREE.PointsMaterial({ color: 0x8f897f, size: 0.03, transparent: true, opacity: 0, depthWrite: false });
  const dustPts = new THREE.Points(dgeo, dmat); dustPts.frustumCulled = false; dustPts.visible = false; vortex.add(dustPts);

  const I = { active: false, T: 0 };
  let units = [], lights = [], stash = null;
  const L = () => view.look, sc = view.scene;
  // the studio set hidden at the reveal (its area lights included)
  const studio = Lk => [Lk.floor, Lk.outer, Lk.wall, ...(Lk.tubes || []), ...(Lk.housings || []), ...(Lk.areas || [])].filter(Boolean);

  function enter() {
    const ms = view.ms, roomOn = !!ms?.root.visible;
    stash = { roomOn, env: sc.environmentIntensity, bgI: sc.backgroundIntensity, bg: sc.background, fogC: sc.fog?.color.clone(), fogD: sc.fog?.density,
      sun: L().sun.intensity, hemi: L().hemi.intensity, rim: L().rim.intensity, bounce: L().bounce.intensity, sunVis: L().sun.visible };
    units = []; lights = [];
    if (roomOn) for (const parent of [ms.root, ms.props]) for (const o of [...parent.children]) {
      const save = { o, parent, pos: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() };
      if (o.isLight) { lights.push({ ...save, i0: o.intensity }); vortex.attach(o); continue; }
      const bb = new THREE.Box3().setFromObject(o); if (bb.isEmpty()) continue;
      const size = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
      const pivot = new THREE.Group(); pivot.position.copy(c); vortex.add(pivot); pivot.attach(o);
      const u = { ...save, pivot, c, arch: Math.max(size.x, size.y, size.z) > ARCH, big: Math.max(size.x, size.y, size.z) };
      if (u.arch) {
        u.mats = []; fadeMeshes(o, m => { const cl = fadeClone(m); cl.opacity = m.material.opacity; cl.depthWrite = m.material.depthWrite; u.mats.push([m, m.material, cl, cl.opacity, m.castShadow]); m.material = cl; });
        const out = new THREE.Vector3(c.x - AX, 0, c.z - AZ); if (out.lengthSq() < 1e-4) out.set(0, 0, 1);
        u.dir = c.y > 2.4 ? new THREE.Vector3(0, 2.2, 0) : size.y < 0.3 ? new THREE.Vector3(0, -0.8, 0) : out.normalize().multiplyScalar(3.5);
      } else {
        const dx = c.x - AX, dz = c.z - AZ, r0 = Math.hypot(dx, dz);
        Object.assign(u, { r0, th: Math.atan2(dx, dz), y0: c.y, w: 0,
          // light things go first, then the rest from the inside out
          delay: 0.25 + r0 * 0.1 + Math.min(u.big, 2) * 0.35 + rand(0, 0.35),
          wMax: rand(2.6, 3.6) / (1 + u.big * 0.5), yT: rand(0.2, 3.2), rk: 1 + u.big * 0.45 + rand(0, 0.35), ph: rand(0, 6.28),
          spin: new THREE.Vector3(rand(-3, 3), rand(-4, 4), rand(-3, 3)).divideScalar(1 + u.big), vel: new THREE.Vector3() });
        u.throwAt = Math.max(u.delay + 1.7, 2.7 + rand(0, 0.9));
      }
      units.push(u);
    }
    for (const m of W.monos) m.position.y = m.userData.y0 - 5;
    dustPts.visible = roomOn; I.T = 0; I.active = true;
    view.frame({ pos: [3.2, 2.3, -4.4], tgt: [AX, 1.05, AZ + 0.05] });
  }

  function exit() {
    for (const u of units) {
      u.parent.add(u.o); u.o.position.copy(u.pos); u.o.quaternion.copy(u.q); u.o.scale.copy(u.s);
      u.mats?.forEach(([m, orig, , , cs]) => { m.material = orig; m.castShadow = cs; });
      vortex.remove(u.pivot);
    }
    for (const l of lights) { l.parent.add(l.o); l.o.position.copy(l.pos); l.o.quaternion.copy(l.q); l.o.scale.copy(l.s); l.o.intensity = l.i0; }
    units = []; lights = []; dustPts.visible = false; W.world.visible = false;
    const Lk = L();
    Lk.rim.intensity = stash.rim; Lk.bounce.intensity = stash.bounce; Lk.sun.visible = stash.sunVis;
    sc.background = stash.bg; sc.backgroundIntensity = stash.bgI;
    restoreEnv(stash.roomOn);   // re-applies sun, hemi, environment, fog and the studio set for that room
    I.active = false;
  }

  /**
   * Builds, in the background, the shaders isolate will need: the fading room clones, and every material under the
   * isolate world's lights (3 more lights and a shadow change every program). Otherwise they are built mid-animation
   * (~30 programs, a multi-second freeze at the reveal). Call after any change to the scene's environment or room.
   */
  I.warm = () => {
    if (I.active) return Promise.resolve();
    const swaps = [];
    if (view.ms?.attached) for (const parent of [view.ms.root, view.ms.props]) for (const o of parent.children)
      if (!o.isLight && isArch(o)) fadeMeshes(o, m => { swaps.push([m, m.material]); m.material = fadeClone(m); });
    // each precompile's synchronous part picks the variants for the light set at that moment; mirror update():
    const jobs = [view.precompile()];   // the vortex: fading clones under the room's own lights
    const Lk = L(), hid = studio(Lk).map(o => [o, o.visible]), sunVis = Lk.sun.visible;
    W.world.visible = true; for (const [o] of hid) o.visible = false;
    jobs.push(view.precompile());       // the reveal: isolate lights on, studio set (and its area lights) off
    Lk.sun.visible = false;
    jobs.push(view.precompile());       // after T_DONE: sun off too
    Lk.sun.visible = sunVis; W.world.visible = false; for (const [o, v] of hid) o.visible = v;
    for (const [m, mat] of swaps) m.material = mat;
    return Promise.all(jobs);
  };

  I.set = on => { if (on && !I.active) enter(); else if (!on && I.active) exit(); };

  I.update = dt => {
    if (!I.active) return;
    W.tick();
    const T = (I.T += dt), Lk = L();
    W.water.material.uniforms.uTime.value += dt;
    // the room goes dark as it is torn away
    const dim = ease((T - 0.2) / 2.4);
    sc.environmentIntensity = lerp(stash.env, 0.14, dim); sc.backgroundIntensity = lerp(stash.bgI, 0, dim);
    Lk.sun.intensity = lerp(stash.sun, 0, dim); Lk.hemi.intensity = lerp(stash.hemi, 0.01, dim);
    Lk.rim.intensity = lerp(stash.rim, 0, dim); Lk.bounce.intensity = lerp(stash.bounce, 0, dim);
    for (const l of lights) l.o.intensity = l.i0 * (1 - dim);
    if (sc.fog) { sc.fog.color.lerpColors(stash.fogC, new THREE.Color(0x020203), dim); sc.fog.density = lerp(stash.fogD, 0.05, dim); }

    for (const u of units) {
      const p = u.pivot;
      if (!p.visible) continue;
      if (u.arch) {
        const k = ease((T - 0.4) / 2.0);
        p.position.copy(u.c).addScaledVector(u.dir, k * k);
        for (const [m, , cl, o0] of u.mats) { cl.opacity = o0 * (1 - k); cl.depthWrite = k < 0.4; m.castShadow = k < 0.4; }
        if (k >= 1) p.visible = false;
        continue;
      }
      const t = T - u.delay;
      if (t < 0) {   // rattling in place before it lets go
        const a = ease((t + 0.6) / 0.6) * 0.012 / (1 + u.big);
        p.position.set(u.c.x + rand(-a, a), u.c.y + rand(0, a), u.c.z + rand(-a, a));
        continue;
      }
      if (T < u.throwAt) {
        const s = ease(t / 1.5);
        u.w = u.wMax * s; u.th += u.w * dt;
        const y = lerp(u.y0, u.yT, s) + Math.sin(T * 2.3 + u.ph) * 0.09 * s;
        const r = lerp(u.r0, (1.15 + 0.3 * (y - FY)) * u.rk, s);   // funnel widens with height
        p.position.set(AX + Math.sin(u.th) * r, y, AZ + Math.cos(u.th) * r);
        p.rotation.x += u.spin.x * dt * s; p.rotation.y += u.spin.y * dt * s; p.rotation.z += u.spin.z * dt * s;
        u.r = r;
        if (p.position.distanceTo(view.camera.position) < 1.6 + u.big * 0.5) p.visible = false;
      } else {
        if (!u.thrown) {
          u.thrown = true;
          const sn = Math.sin(u.th), cs = Math.cos(u.th), out = rand(5, 9) / (1 + u.big * 0.3);
          u.vel.set(cs * u.r * u.w + sn * out, rand(2, 4.5), -sn * u.r * u.w + cs * out);
        }
        u.vel.y -= 5 * dt; p.position.addScaledVector(u.vel, dt);
        p.rotation.x += u.spin.x * dt * 1.6; p.rotation.y += u.spin.y * dt * 1.6; p.rotation.z += u.spin.z * dt * 1.6;
        const k = (T - u.throwAt) / 1.3; p.scale.setScalar(Math.max(0.001, 1 - ease(k)));
        // nothing is allowed to fly through the lens: shrink out of anything that comes near the camera
        if (k >= 1 || p.position.distanceTo(view.camera.position) < 1.6 + u.big * 0.5) p.visible = false;
      }
    }

    // dust column: gathers, spins faster, bursts outward when things are thrown
    if (dustPts.visible) {
      const gather = ease(T / 1.2), burst = ease((T - 2.8) / 1.6);
      dmat.opacity = 0.55 * gather * (1 - burst);
      for (let i = 0; i < N; i++) {
        const d = dust[i], y = d.y + Math.sin(T * 1.7 + d.a) * 0.05;
        d.a += dt * (1.2 + 2.6 * gather) * d.w / (1 + 0.2 * (y - FY));
        const r = (1.1 + 0.3 * (y - FY) + d.k * 0.35) * (1 + 7 * burst * burst);
        dpos[i * 3] = AX + Math.sin(d.a) * r; dpos[i * 3 + 1] = y + burst * d.k * 0.8; dpos[i * 3 + 2] = AZ + Math.cos(d.a) * r;
      }
      dgeo.attributes.position.needsUpdate = true;
      if (burst >= 1) dustPts.visible = false;
    }

    // the isolated world comes up
    const rv = ease((T - T_REVEAL) / 2.0);
    if (T >= T_REVEAL && !W.world.visible) {
      W.world.visible = true;
      for (const o of studio(Lk)) o.visible = false;
      Lk.shaft.visible = false; Lk.dust.visible = false;
      sc.background = new THREE.Color(0x020203);
    }
    if (W.world.visible) {
      W.water.material.uniforms.uFade.value = rv;
      W.key.intensity = 6.5 * rv; for (const r of W.rims) r.intensity = 7 * rv; W.coneMat.uniforms.uI.value = 0.05 * rv;
      for (const m of W.monos) m.position.y = m.userData.y0 - 5 * (1 - ease((T - T_REVEAL - m.userData.delay) / 1.6));
    }
    if (T > T_DONE) Lk.sun.visible = false;   // dark anyway; this also skips its shadow pass
  };
  return I;
}
