// Cinematic look for the PCNC 440 scene:
//  - "sun through factory windows": a spot light projecting a gobo (window mullions,
//    dirty glass, a crane girder shadow) with a volumetric shaft and lit dust motes
//  - overhead fluorescent practicals (rect area lights + emissive tubes for bloom)
//  - enclosure LED strip, cool rim light
//  - shop floor: stained concrete, saw-cut joints, safety tape at the footprint
//  - wear shader injected into every PBR material: dust on up-facing surfaces,
//    grime low down and in blotches, oil film, fingerprint smudges.
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

// ------------------------------------------------------------------ wear shader
// Tileable value-noise texture, 4 octaves in RGBA, sampled triplanar in the shader
// (6 texture fetches per pixel instead of ~100 procedural hashes).
let NOISE_TEX = null;
export function wearNoise() {
  if (NOISE_TEX) return NOISE_TEX;
  const S = 256, data = new Uint8Array(S * S * 4);
  const grid = n => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = Math.random(); return a; };
  const oct = [4, 8, 16, 32].map(n => ({ n, g: grid(n) }));
  const smp = (o, x, y) => { const n = o.n, fx = x * n, fy = y * n, xi = Math.floor(fx), yi = Math.floor(fy), u = fx - xi, v = fy - yi;
    const G = (i, j) => o.g[((j % n + n) % n) * n + ((i % n + n) % n)], su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    return (G(xi, yi) * (1 - su) + G(xi + 1, yi) * su) * (1 - sv) + (G(xi, yi + 1) * (1 - su) + G(xi + 1, yi + 1) * su) * sv; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, k = (y * S + x) * 4;
    const a = smp(oct[0], u, v), b = smp(oct[1], u, v), c = smp(oct[2], u, v), d = smp(oct[3], u, v);
    data[k] = 255 * (0.6 * a + 0.3 * b + 0.1 * c); data[k + 1] = 255 * (0.5 * b + 0.35 * c + 0.15 * d);
    data[k + 2] = 255 * (0.6 * c + 0.4 * d); data[k + 3] = 255 * (0.55 * smp(oct[1], u + 0.37, v + 0.71) + 0.45 * smp(oct[2], u + 0.13, v + 0.29));
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return (NOISE_TEX = t);
}
const NOISE = `
  uniform sampler2D tWN;
  vec4 wtri(vec3 p, vec3 n){ vec3 b = pow(abs(n), vec3(4.0)); b /= (b.x + b.y + b.z + 1e-4);
    return texture2D(tWN, p.zy) * b.x + texture2D(tWN, p.xz) * b.y + texture2D(tWN, p.xy) * b.z; }`;

/** Inject wear into a MeshStandard/Physical material. w = {dust, dirt, oil, smudge, scale} */
export function applyWear(mat, w, shared) {
  const prev = mat.onBeforeCompile;
  mat.userData.wear = w;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uWear = shared.uWear; sh.uniforms.tWN = { value: wearNoise() };
    sh.uniforms.uWDust = { value: w.dust || 0 }; sh.uniforms.uWDirt = { value: w.dirt || 0 };
    sh.uniforms.uWOil = { value: w.oil || 0 }; sh.uniforms.uWSmudge = { value: w.smudge || 0 }; sh.uniforms.uWScale = { value: w.scale || 1 };
    sh.vertexShader = 'varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = 'varying vec3 vWP; varying vec3 vWN; uniform float uWear, uWDust, uWDirt, uWOil, uWSmudge, uWScale;\n' + NOISE + '\n' +
      sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        vec3 P = vWP * uWScale;
        vec4 Na = wtri(P * 0.55, vWN), Nb = wtri(P * 4.3 + 0.37, vWN);
        float lo = Na.r, mid = Na.g, hi = Nb.b, om = Na.a;
        // settled dust on up-facing surfaces, patchy
        float up = smoothstep(0.5, 0.95, vWN.y);
        float dust = uWear * uWDust * up * smoothstep(0.32, 0.78, lo * 0.65 + hi * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.58, 0.56, 0.52), dust * 0.6);
        roughnessFactor = mix(roughnessFactor, 0.97, dust);
        // grime: blotches plus a darkening band toward the floor / chip pan
        float low = 1.0 - smoothstep(0.62, 1.25, vWP.y);
        float grime = uWear * uWDirt * clamp(smoothstep(0.48, 0.82, lo) * 0.75 + low * 0.45 * (0.4 + hi), 0.0, 1.0);
        diffuseColor.rgb *= 1.0 - grime * 0.38;
        roughnessFactor = clamp(roughnessFactor + (hi - 0.5) * 0.22 * uWDirt + grime * 0.12, 0.04, 1.0);
        // oil / coolant film: darker, glossier tide-marked patches
        float oil = uWear * uWOil * smoothstep(0.52, 0.66, om);
        float tide = uWear * uWOil * smoothstep(0.02, 0.0, abs(om - 0.52)) * 0.8;
        diffuseColor.rgb *= 1.0 - oil * 0.22 - tide * 0.25;
        roughnessFactor = mix(roughnessFactor, 0.07, oil);
        // fingerprints and wipe smudges: rough blotches with ridge lines
        float blot = smoothstep(0.55, 0.78, mid);
        float ridge = 0.5 + 0.5 * sin(length(fract(P.xy * 7.0 + P.zz * 3.0) - 0.5) * 220.0);
        float sm = uWear * uWSmudge * blot * (0.55 + 0.45 * ridge);
        roughnessFactor = mix(roughnessFactor, 0.5, sm);
        diffuseColor.a = clamp(diffuseColor.a + sm * 0.05 + dust * 0.08, 0.0, 1.0);
      }`);
  };
  mat.customProgramCacheKey = () => 'wear' + (prev ? 'S' : '');
  return mat;
}

// ------------------------------------------------------------------ textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }

/** Window gobo: 4x3 panes with mullions, dirty glass, a diagonal crane-girder shadow. */
export function goboTexture() {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512);
  g.filter = 'blur(5px)';
  const cols = 4, rows = 3, x0 = 70, y0 = 80, W = 372, H = 352, mul = 12;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const pw = (W - mul * (cols + 1)) / cols, ph = (H - mul * (rows + 1)) / rows;
    const x = x0 + mul + i * (pw + mul), y = y0 + mul + j * (ph + mul);
    const v = 200 + Math.random() * 55;
    g.fillStyle = `rgb(${v},${v * 0.97},${v * 0.9})`; g.fillRect(x, y, pw, ph);
  }
  g.filter = 'blur(2px)';
  // grime and drips on the glass
  for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.35})`; const s = Math.random() * 6; g.fillRect(Math.random() * 512, Math.random() * 512, s, s); }
  for (let k = 0; k < 40; k++) { g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1 + Math.random() * 2; const x = Math.random() * 512, y = Math.random() * 300; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.random() * 4 - 2, y + 40 + Math.random() * 120); g.stroke(); }
  // crane girder crossing the window
  g.filter = 'blur(7px)'; g.fillStyle = 'rgba(0,0,0,.85)';
  g.save(); g.translate(256, 256); g.rotate(-0.42); g.fillRect(-400, 40, 800, 26); g.restore();
  g.filter = 'none';
  // radial falloff so the gobo edge is soft
  const gr = g.createRadialGradient(256, 256, 120, 256, 256, 300); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

/** 8 m x 8 m shop floor centred on the machine: sealed concrete, joints, stains, tyre marks, safety tape. */
export function floorTextures() {
  const S = 2048, M = 8, px = S / M; // px per metre
  const [c, g] = canvas(S, S), [rc, rg] = canvas(S, S);
  const toPx = (x, z) => [(x + M / 2) * px, (z + M / 2) * px];
  g.fillStyle = '#5d5c59'; g.fillRect(0, 0, S, S);
  rg.fillStyle = '#c8c8c8'; rg.fillRect(0, 0, S, S);
  // aggregate speckle + trowel mottling
  for (let k = 0; k < 140000; k++) { const v = 70 + Math.random() * 50; g.fillStyle = `rgba(${v},${v},${v - 4},${Math.random() * 0.35})`; g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 2, 1 + Math.random() * 2); }
  for (let k = 0; k < 260; k++) {
    const x = Math.random() * S, y = Math.random() * S, r = 40 + Math.random() * 260;
    const gr = g.createRadialGradient(x, y, 0, x, y, r); const d = Math.random() < 0.5 ? '255,255,255' : '0,0,0';
    gr.addColorStop(0, `rgba(${d},${Math.random() * 0.06})`); gr.addColorStop(1, `rgba(${d},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // saw-cut control joints every 2 m
  g.strokeStyle = 'rgba(20,20,20,.75)'; g.lineWidth = 3;
  for (let i = -M / 2; i <= M / 2; i += 2) { const [a] = toPx(i + 0.6, 0); g.beginPath(); g.moveTo(a, 0); g.lineTo(a, S); g.stroke(); const [, b] = toPx(0, i + 0.9); g.beginPath(); g.moveTo(0, b); g.lineTo(S, b); g.stroke(); }
  // oil and coolant stains (darker, glossier) concentrated around the machine
  const stain = (x, z, r, a) => {
    const [cx, cy] = toPx(x, z);
    for (let k = 0; k < 6; k++) {
      const ox = cx + (Math.random() - 0.5) * r * px * 0.8, oy = cy + (Math.random() - 0.5) * r * px * 0.8, rr = r * px * (0.3 + Math.random() * 0.6);
      const gr = g.createRadialGradient(ox, oy, rr * 0.2, ox, oy, rr); gr.addColorStop(0, `rgba(25,22,18,${a})`); gr.addColorStop(0.85, `rgba(25,22,18,${a * 0.7})`); gr.addColorStop(1, 'rgba(25,22,18,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(ox, oy, rr, 0, 7); g.fill();
      const r2 = rg.createRadialGradient(ox, oy, rr * 0.2, ox, oy, rr); r2.addColorStop(0, 'rgba(40,40,40,.9)'); r2.addColorStop(1, 'rgba(40,40,40,0)');
      rg.fillStyle = r2; rg.beginPath(); rg.arc(ox, oy, rr, 0, 7); rg.fill();
    }
  };
  stain(0.1, -0.45, 0.35, 0.35); stain(0.35, 0.1, 0.25, 0.3); stain(-0.6, -0.2, 0.18, 0.22); stain(1.6, -1.2, 0.4, 0.18); stain(-2.1, 1.4, 0.5, 0.15);
  // pallet-jack tyre marks
  g.strokeStyle = 'rgba(15,15,15,.14)'; g.lineWidth = 18;
  for (const off of [-0.18, 0.18]) { g.beginPath(); const [a, b] = toPx(-4, -1.6 + off), [c2, d] = toPx(4, -1.0 + off); g.moveTo(a, b); g.bezierCurveTo(a + 600, b + 40, c2 - 600, d - 80, c2, d); g.stroke(); }
  // safety tape: keep-clear zone around the machine (footprint drawing 35684, 1.50 x 1.33 m)
  const tape = (x0, z0, x1, z1, w) => {
    const [a, b] = toPx(x0, z0), [c2, d] = toPx(x1, z1);
    g.save(); g.lineWidth = w * px; g.strokeStyle = '#d9b21f'; g.strokeRect(a, b, c2 - a, d - b);
    g.setLineDash([0.1 * px, 0.1 * px]); g.strokeStyle = '#151515'; g.lineWidth = w * px * 0.98; g.globalAlpha = 0.9; g.strokeRect(a, b, c2 - a, d - b); g.restore();
    // scuffs
    for (let k = 0; k < 500; k++) { g.fillStyle = `rgba(90,88,84,${Math.random() * 0.6})`; const t = Math.random(); const side = Math.floor(Math.random() * 4); let x, y;
      if (side === 0) { x = a + (c2 - a) * t; y = b; } else if (side === 1) { x = a + (c2 - a) * t; y = d; } else if (side === 2) { x = a; y = b + (d - b) * t; } else { x = c2; y = b + (d - b) * t; }
      g.fillRect(x - 6 + Math.random() * 12, y - 6 + Math.random() * 12, 1 + Math.random() * 6, 1 + Math.random() * 3); }
  };
  tape(-0.65, -0.9, 0.85, 0.55, 0.05);
  // general wear: footpath in front of the machine (operator stands here)
  const [fx, fy] = toPx(0.05, -0.75); const fp = g.createRadialGradient(fx, fy, 0, fx, fy, 0.6 * px); fp.addColorStop(0, 'rgba(160,158,150,.10)'); fp.addColorStop(1, 'rgba(160,158,150,0)'); g.fillStyle = fp; g.fillRect(0, 0, S, S);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const rough = new THREE.CanvasTexture(rc); rough.anisotropy = 8;
  return { map, rough, size: M };
}

// ------------------------------------------------------------------ lights + atmosphere
export function buildLook(view) {
  const s = view.scene;
  RectAreaLightUniformsLib.init();
  const L = {};
  L.hemi = new THREE.HemisphereLight(0xcfd8e2, 0x1a1714, 0.12); s.add(L.hemi);

  // sun through the high window, camera-left behind
  const sun = L.sun = new THREE.SpotLight(0xffdcb0, 22, 0, 0.36, 0.35, 0);
  sun.position.set(-3.4, 4.4, -1.9);
  sun.target.position.set(0.1, 0.85, 0.2);
  sun.map = goboTexture();
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.00008; sun.shadow.normalBias = 0.012;
  sun.shadow.camera.near = 3; sun.shadow.camera.far = 9; sun.shadow.radius = 3;
  s.add(sun, sun.target);

  // volumetric shaft along the sun cone: the gobo projected through the cone volume
  const dir = sun.target.position.clone().sub(sun.position), len = dir.length() + 1.2;
  const R = Math.tan(sun.angle) * len;
  const cone = new THREE.ConeGeometry(R, len, 64, 24, true);
  cone.translate(0, -len / 2, 0); // apex at origin, opening toward -y
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: { tGobo: { value: sun.map }, uTime: { value: 0 }, uR: { value: R }, uLen: { value: len }, uI: { value: 0.07 } },
    vertexShader: 'varying vec3 vL; varying vec3 vN; varying vec3 vV; void main(){ vL = position; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: `uniform sampler2D tGobo; uniform float uTime, uR, uLen, uI; varying vec3 vL; varying vec3 vN; varying vec3 vV;
      float hh(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
      float nn(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f); return mix(mix(mix(hh(i),hh(i+vec3(1,0,0)),f.x),mix(hh(i+vec3(0,1,0)),hh(i+vec3(1,1,0)),f.x),f.y),mix(mix(hh(i+vec3(0,0,1)),hh(i+vec3(1,0,1)),f.x),mix(hh(i+vec3(0,1,1)),hh(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        float t = clamp(-vL.y / uLen, 0.001, 1.0);
        vec2 uv = vL.xz / (uR * t) * 0.5 + 0.5;
        float g = texture2D(tGobo, uv).r;
        float edge = pow(1.0 - abs(dot(normalize(vN), vV)), 1.5);
        float haze = 0.55 + 0.45 * nn(vL * 3.0 + vec3(0.0, uTime * 0.05, uTime * 0.03));
        float fade = smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.75, 1.0, t));
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.68) * g * haze * fade * (1.0 - edge) * uI, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const shaft = L.shaft = new THREE.Mesh(cone, shaftMat);
  shaft.renderOrder = 10; s.add(shaft);
  L.shaftMat = shaftMat;

  // dust motes: only glow inside the sun cone
  const N = 1400, pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos.set([(Math.random() - 0.5) * 2.4, 0.5 + Math.random() * 2.2, (Math.random() - 0.5) * 2.0 - 0.3], i * 3); seed[i] = Math.random(); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const dustMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSun: { value: sun.position }, uDir: { value: dir.clone().normalize() }, uCos: { value: Math.cos(sun.angle) }, tGobo: { value: sun.map }, uR: { value: R }, uGain: { value: 0.35 }, uSize: { value: 1 } },
    vertexShader: `attribute float seed; uniform float uTime; uniform vec3 uSun, uDir; uniform float uCos; uniform float uSize; varying float vB;
      void main(){ vec3 p = position + vec3(sin(uTime*0.11+seed*40.0)*0.05, sin(uTime*0.07+seed*17.0)*0.04 - fract(uTime*0.004+seed)*0.2, cos(uTime*0.09+seed*23.0)*0.05);
        vec3 d = normalize(p - uSun); float c = dot(d, uDir); vB = smoothstep(uCos, uCos + 0.02, c) * (0.4 + 0.6 * seed);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_PointSize = clamp((1.0 + seed * 1.6) * 2.2 * uSize / max(-mv.z, 0.2), 1.0, 4.0 * uSize); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: 'uniform float uGain; varying float vB; void main(){ vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(c)); gl_FragColor = vec4(vec3(1.0,0.9,0.75) * a * vB * uGain, 1.0); }',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const dust = L.dust = new THREE.Points(dg, dustMat); dust.frustumCulled = false; s.add(dust);
  L.dustMat = dustMat; L.dustGain = 0.35;
  // Re-aim the sun from azimuth / elevation / distance around its target; the shaft and dust follow.
  L.sunAim = { az: Math.atan2(sun.position.x - sun.target.position.x, sun.position.z - sun.target.position.z), el: 0, dist: 0 };
  { const d = sun.position.clone().sub(sun.target.position); L.sunAim.dist = d.length(); L.sunAim.el = Math.asin(d.y / d.length()); }
  L.aimSun = () => {
    const a = L.sunAim, t = sun.target.position;
    sun.position.set(t.x + Math.sin(a.az) * Math.cos(a.el) * a.dist, t.y + Math.sin(a.el) * a.dist, t.z + Math.cos(a.az) * Math.cos(a.el) * a.dist);
    sun.shadow.camera.near = Math.max(0.5, a.dist - 3); sun.shadow.camera.far = a.dist + 4; sun.shadow.camera.updateProjectionMatrix();
    const d = t.clone().sub(sun.position), ln = d.length() + 1.2, r = Math.tan(sun.angle) * ln;
    shaft.geometry.dispose();
    const g = new THREE.ConeGeometry(r, ln, 64, 24, true); g.translate(0, -ln / 2, 0); shaft.geometry = g;
    shaft.position.copy(sun.position);
    shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.clone().normalize());
    shaftMat.uniforms.uR.value = r; shaftMat.uniforms.uLen.value = ln;
    dustMat.uniforms.uDir.value.copy(d.normalize()); dustMat.uniforms.uCos.value = Math.cos(sun.angle);
  };
  L.aimSun();

  // overhead fluorescent fixtures (practicals)
  L.tubes = []; L.areas = []; L.tubeGain = 1;
  for (const [x, z] of [[-0.9, -0.4], [1.3, 0.9]]) {
    const ra = new THREE.RectAreaLight(0xe9f1ff, 7, 1.2, 0.12);
    ra.position.set(x, 2.95, z); ra.lookAt(x, 0, z); s.add(ra); L.areas.push(ra);
    const hous = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.06, 0.18), new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.6, metalness: 0.5 }));
    hous.position.set(x, 3.0, z); s.add(hous); (L.housings ||= []).push(hous);
    for (const dz of [-0.04, 0.04]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 1.18, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.8, 3.0) }));
      tube.rotation.z = Math.PI / 2; tube.position.set(x, 2.955, z + dz); s.add(tube); L.tubes.push(tube);
    }
  }
  // cool rim from behind the column, separates the silhouette from the dark shop
  const rim = L.rim = new THREE.DirectionalLight(0x9fc3ff, 0.6); rim.position.set(1.2, 2.4, 3.0); rim.target.position.set(0, 1, 0); s.add(rim, rim.target);
  // warm bounce from the floor patch the sun hits
  const bounce = L.bounce = new THREE.PointLight(0xffc690, 1.2, 3, 2); bounce.position.set(-0.2, 0.2, -0.6); s.add(bounce);

  // enclosure LED bar (emissive strip + spot) under the enclosure top, operator side
  const led = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.008, 0.02), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 3.2, 3.0) }));
  led.position.set(0.0, 1.6, -0.12); s.add(led); L.led = led;

  // floor
  const ft = floorTextures();
  const floorMat = new THREE.MeshStandardMaterial({ map: ft.map, roughnessMap: ft.rough, roughness: 1, metalness: 0, envMapIntensity: 0.35 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ft.size, ft.size), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.set(0.1, -0.139, 0.1); floor.receiveShadow = true; s.add(floor);
  const outer = new THREE.Mesh(new THREE.RingGeometry(ft.size * 0.7, 30, 64), new THREE.MeshStandardMaterial({ color: 0x3a3936, roughness: 0.95 }));
  L.outer = outer;
  outer.rotation.x = -Math.PI / 2; outer.position.set(0.1, -0.1395, 0.1); outer.receiveShadow = true; s.add(outer);
  // back wall far behind the machine: painted block with a soft gradient (picks up the gobo spill)
  const wall = L.wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 6), new THREE.MeshStandardMaterial({ color: 0x26282b, roughness: 0.95 }));
  wall.position.set(0, 2.8, 3.2); wall.rotation.y = Math.PI; wall.receiveShadow = true; s.add(wall);

  s.fog = new THREE.FogExp2(0x0e0f11, 0.085);
  L.floor = floor; L.flicker = true;
  L.update = (dt, t) => {
    shaftMat.uniforms.uTime.value = t; dustMat.uniforms.uTime.value = t;
    // fluorescent flicker: rare, subtle
    const f = (L.flicker && Math.random() < 0.004 ? 0.75 : 1) * L.tubeGain;
    for (const tb of L.tubes) tb.material.color.setRGB(2.6 * f, 2.8 * f, 3.0 * f);
  };
  return L;
}
