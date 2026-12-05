// 3D view of the PCNC 440: Tormach CAD rigged to the real axes, PBR materials with
// procedural surface maps, vise/tooling/stock, and engineering view modes
// (real, x-ray, heat map, cutaway section, forces).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FIXTURE } from './cut.js';
import { fixtureBoxes } from './collision.js';
import { SPEC } from './machine.js';
import { Post } from './post.js';
import { buildLook, applyWear } from './look.js';
import { buildInternals } from './internals.js';
import { rigOffsets, TABLE_SCALE_X } from './axes.js';
import { detectTier, PROFILES } from './device.js';

const BASE = import.meta.env.BASE_URL;
// CAD neutral pose: table-top centre and spindle axis (metres, from the STEP model)
const TABLE0 = new THREE.Vector3(0.0045, 0.922, 0.147);
const MM = 0.001;

// ---------------------------------------------------------------- textures
function noiseCanvas(size, fn) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = Math.max(0, Math.min(255, fn(x, y) * 255)); const i = (y * size + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
function hashGrid(n, seed) { const a = new Float32Array(n * n); let s = seed; for (let i = 0; i < a.length; i++) { s = (s * 16807) % 2147483647; a[i] = s / 2147483647; } return a; }
function vnoise(grid, n, x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const g = (i, j) => grid[((j % n + n) % n) * n + ((i % n + n) % n)];
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return (g(xi, yi) * (1 - u) + g(xi + 1, yi) * u) * (1 - v) + (g(xi, yi + 1) * (1 - u) + g(xi + 1, yi + 1) * u) * v;
}
function fbm(size, oct, base, seed) {
  const grids = []; for (let o = 0; o < oct; o++) grids.push(hashGrid(base << o, seed + o * 7));
  return (x, y) => { let s = 0, a = 0.5, tot = 0; for (let o = 0; o < oct; o++) { const n = base << o; s += a * vnoise(grids[o], n, x / size * n, y / size * n); tot += a; a *= 0.5; } return s / tot; };
}
function makeMaps() {
  const peel = fbm(256, 4, 16, 3);
  const cast = fbm(256, 5, 8, 11);
  const fine = fbm(256, 3, 32, 5);
  const grindRows = hashGrid(512, 9);
  return {
    peel: noiseCanvas(256, (x, y) => 0.5 + (peel(x, y) - 0.5) * 1.6),                    // powder-coat orange peel
    cast: noiseCanvas(256, (x, y) => 0.45 + (cast(x, y) - 0.5) * 1.2 + (fine(x, y) - 0.5) * 0.5),
    grind: noiseCanvas(512, (x, y) => 0.55 + (grindRows[(y * 512 + ((x / 64) | 0)) % grindRows.length] - 0.5) * 0.35 + (fine(x * 0.5, y * 4) - 0.5) * 0.3),
    scratch: noiseCanvas(256, (x, y) => { const v = fine(x, y); return v > 0.78 ? 0.6 : 0.05; }),
    concrete: noiseCanvas(256, (x, y) => 0.55 + (cast(x, y) - 0.5) * 0.9 + (fine(x * 2, y * 2) - 0.5) * 0.4),
  };
}

// --------------------------------------------------------------- materials
const SEC_COLOR = new THREE.Color(0.85, 0.32, 0.16);
function sectionable(mat, uni) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uSection = uni.uSection;
    sh.uniforms.uHeat = uni.uHeat;
    sh.uniforms.uHeatColor = { value: mat.userData.heatColor };
    sh.fragmentShader = 'uniform float uSection; uniform float uHeat; uniform vec3 uHeatColor;\n' + sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>
       if (uHeat > 0.5) { float l = 0.35 + 0.65 * max(dot(normalize(vNormal), vec3(0.3, 0.8, 0.5)), 0.0); gl_FragColor = vec4(uHeatColor * l, 1.0); }
       if (uSection > 0.5 && !gl_FrontFacing) gl_FragColor = vec4(${SEC_COLOR.r}, ${SEC_COLOR.g}, ${SEC_COLOR.b}, 1.0);`);
  };
  mat.userData.heatColor = new THREE.Color(0.2, 0.2, 0.25);
  return mat;
}
/**
 * The cutaway section plane, built into the shader permanently and switched by the uSection uniform. Toggling
 * three's material.clippingPlanes instead creates new shader programs on the first cutaway (a multi-second freeze).
 * Same test three uses: the plane in view space (uClipV), discard fragments on its negative side.
 * Must be applied last, after sectionable/applyWear, so clones built the same way share the program.
 */
function cuttable(mat, uni) {
  const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uSection = uni.uSection; sh.uniforms.uClipV = uni.uClipV;
    const decl = (sh.fragmentShader.includes('uniform float uSection;') ? '' : 'uniform float uSection; ') + 'uniform vec4 uClipV;\n';
    sh.fragmentShader = decl + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\n if (uSection > 0.5 && dot(vViewPosition, uClipV.xyz) > uClipV.w) discard;');
  };
  mat.customProgramCacheKey = () => 'cut|' + key;
  return mat;
}

export function heatColor(t, lo = 20, hi = 80, out = new THREE.Color()) {
  // perceptual sequential ramp (dark blue -> teal -> yellow -> orange -> red-white)
  const stops = [[0, 0.10, 0.12, 0.30], [0.25, 0.05, 0.42, 0.55], [0.5, 0.55, 0.75, 0.25], [0.72, 0.98, 0.70, 0.15], [0.88, 0.95, 0.30, 0.10], [1, 1, 0.92, 0.85]];
  const u = Math.max(0, Math.min(1, (t - lo) / (hi - lo)));
  for (let i = 1; i < stops.length; i++) if (u <= stops[i][0]) {
    const a = stops[i - 1], b = stops[i], f = (u - a[0]) / (b[0] - a[0]);
    return out.setRGB(a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f, THREE.SRGBColorSpace);
  }
  return out.setRGB(1, 0.92, 0.85, THREE.SRGBColorSpace);
}

function boxUV(geo, scale) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); } else if (ay >= az) { u = p.getX(i); v = p.getZ(i); } else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// -------------------------------------------------------------- tool model
function fluteGeometry(dia, len, flutes, helixDeg, drill) {
  const r = dia / 2, seg = 48, rows = Math.max(16, Math.round(len / 0.6));
  const g = new THREE.CylinderGeometry(r, r, len, seg, rows, false);
  g.translate(0, len / 2, 0);
  const p = g.attributes.position, tanH = Math.tan(helixDeg * Math.PI / 180);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let a = Math.atan2(z, x), rr = Math.hypot(x, z);
    if (rr < 1e-6) continue;
    const twist = y * tanH / r;                              // helix
    const phase = (a - twist) * flutes;
    const groove = Math.pow(Math.max(0, Math.cos(phase)), 3);  // flute valleys
    rr = r * (1 - 0.32 * groove);
    let yy = y;
    if (drill && y < r * 0.6) { yy = y; rr *= Math.min(1, 0.05 + y / (r * 0.6)); }
    p.setXYZ(i, rr * Math.cos(a), yy, rr * Math.sin(a));
  }
  g.computeVertexNormals();
  return g;
}

export function buildTool(tool, mats) {
  const grp = new THREE.Group();
  if (!tool) return grp;
  const mm = v => v * MM;
  // TTS holder: collar + 3/4" shank (shank hidden inside collet/spindle)
  const holderLen = tool.len - tool.stick;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(mm(tool.holder / 2), mm(tool.holder / 2), mm(holderLen - 8), 48), mats.holder);
  collar.position.y = mm(tool.stick + (holderLen - 8) / 2 + 8);
  const nut = new THREE.Mesh(new THREE.CylinderGeometry(mm(tool.holder / 2 - 2), mm(tool.holder / 2), mm(8), 6), mats.holder);
  nut.position.y = mm(tool.stick + 4);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(mm(tool.holder / 2), mm(0.8), 8, 48), mats.steel);
  ring.rotation.x = Math.PI / 2; ring.position.y = mm(tool.len - 6);
  grp.add(collar, nut, ring);
  // shank + flutes
  const shankLen = tool.stick - tool.flute;
  if (shankLen > 0) {
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(mm(tool.dia / 2), mm(tool.dia / 2), mm(shankLen), 32), tool.E > 300e3 ? mats.carbide : mats.hss);
    sh.position.y = mm(tool.flute + shankLen / 2); grp.add(sh);
  }
  const fg = fluteGeometry(mm(tool.dia), mm(tool.flute), tool.flutes, tool.type === 'drill' ? 28 : 30, tool.type === 'drill');
  if (tool.type === 'ball') { const s = new THREE.Mesh(new THREE.SphereGeometry(mm(tool.dia / 2), 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), tool.E > 300e3 ? mats.carbide : mats.hss); s.position.y = mm(tool.dia / 2); grp.add(s); fg.translate(0, mm(tool.dia / 2), 0); fg.scale(1, (tool.flute - tool.dia / 2) / tool.flute, 1); }
  const fl = new THREE.Mesh(fg, tool.E > 300e3 ? mats.carbide : mats.hss);
  fl.castShadow = true;
  grp.add(fl);
  grp.userData.flutes = fl;
  grp.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return grp;
}

// ---------------------------------------------------------------- vise
function buildVise(mats, stockSize) {
  const g = new THREE.Group();
  const mm = v => v * MM;
  const L = FIXTURE.viseLen, W = FIXTURE.viseW, jt = FIXTURE.jawTop, jaw = FIXTURE.jawThk;
  const half = stockSize[1] / 2;
  const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(mm(w), mm(h), mm(d)), m); o.position.set(mm(x), mm(y), mm(z)); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  // body (ground steel, black-oxide sides)
  box(W, jt - 40, L, mats.viseBody, 0, (jt - 40) / 2, 0);
  box(W - 30, 10, L - 20, mats.viseGround, 0, jt - 40 + 5, 0);
  // fixed jaw (column side) and movable jaw (operator side)
  box(W, 40, jaw + 22, mats.viseBody, 0, jt - 20, half + jaw / 2 + 11);
  box(W, 30, jaw, mats.viseGround, 0, jt - 15, half + jaw / 2);
  box(W, 36, jaw + 20, mats.viseBody, 0, jt - 18, -half - jaw / 2 - 10);
  box(W, 30, jaw, mats.viseGround, 0, jt - 15, -half - jaw / 2);
  // parallels under the stock
  const pz = FIXTURE.jawTop - stockSize[2] + 20 - 6;
  box(stockSize[0] * 0.9, 12, 4, mats.viseGround, 0, pz, -half + 8);
  box(stockSize[0] * 0.9, 12, 4, mats.viseGround, 0, pz, half - 8);
  // screw + handle on the operator side
  const scr = new THREE.Mesh(new THREE.CylinderGeometry(mm(9), mm(9), mm(40), 24), mats.steel);
  scr.rotation.x = Math.PI / 2; scr.position.set(0, mm(jt - 45), mm(-L / 2 - 20)); g.add(scr);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(mm(14), mm(14), mm(18), 6), mats.viseBody);
  hub.rotation.x = Math.PI / 2; hub.position.set(0, mm(jt - 45), mm(-L / 2 - 46)); g.add(hub);
  // T-slot clamps
  for (const sx of [-1, 1]) box(18, 10, 50, mats.viseBody, sx * (W / 2 + 14), 5, 0);
  return g;
}

// Toe clamps: strap, step block, stud and flange nut per clamp, plus parallels. Drawn from fixtureBoxes so what
// you see is exactly what the collision check tests.
function buildClamps(mats, stockSize) {
  const g = new THREE.Group();
  const mat = { strap: mats.viseBody, block: mats.viseBody, stud: mats.steel, nut: mats.steel };
  for (const b of fixtureBoxes(stockSize, 'clamps')) {
    if (b.name === 'the table') continue;
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
    let geo;
    if (b.part === 'stud') geo = new THREE.CylinderGeometry((x1 - x0) / 2 * MM, (x1 - x0) / 2 * MM, (z1 - z0) * MM, 20);
    else if (b.part === 'nut') geo = new THREE.CylinderGeometry((x1 - x0) / 2 * MM, (x1 - x0) / 2 * MM, (z1 - z0) * MM, 6);
    else geo = new THREE.BoxGeometry((x1 - x0) * MM, (z1 - z0) * MM, (y1 - y0) * MM);
    const o = new THREE.Mesh(geo, mat[b.part] || mats.viseGround);
    o.position.set((x0 + x1) / 2 * MM, (z0 + z1) / 2 * MM, (y0 + y1) / 2 * MM);
    o.castShadow = o.receiveShadow = true; o.userData.fixture = b.name;
    g.add(o);
  }
  return g;
}

// ---------------------------------------------------------------- stock mesh
// Deviation from the part model, Okabe-Ito colours (readable with the common colour-vision deficiencies):
// vermillion = gouged into the part, blue = stock left on, bluish green = within tolerance, grey = not part.
const DEV = { gouge: new THREE.Color(0xd55e00), excess: new THREE.Color(0x0072b2), ok: new THREE.Color(0x009e73), off: new THREE.Color(0x8a8f94) };
function deviationColor(T, s, k, out) {
  const h = s.h[k], tol = T.tol ?? 0.05, inPart = T.mask[k];
  const lo = inPart ? T.lo[k] : s.bottom, hi = inPart ? T.hi[k] : s.bottom;
  if (h < lo - tol) return out.copy(DEV.gouge);
  if (h > hi + tol && (inPart || T.flagOutside)) { const e = Math.min(1, (h - hi) / 2); return out.copy(DEV.ok).lerp(DEV.excess, 0.35 + 0.65 * e); }
  return out.copy(inPart ? DEV.ok : DEV.off);
}

class StockMesh {
  constructor(stock, mats) {
    this.stock = stock; this.mats = mats;
    this.group = new THREE.Group();
    this.build();
  }
  build() {
    const s = this.stock;
    if (this.mesh) { this.group.remove(this.mesh, this.walls); this.mesh.geometry.dispose(); this.walls.geometry.dispose(); }
    const nx = s.nx, ny = s.ny;
    const pos = new Float32Array(nx * ny * 3), nor = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3);
    const idx = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    const m = s.matKey === 'pine' ? this.mats.stockWood : this.mats.stockMetal;
    m.color.setRGB(1, 1, 1);
    this.mesh = new THREE.Mesh(geo, m); this.mesh.castShadow = this.mesh.receiveShadow = true;
    // perimeter walls: a ring of quads from the border heights down to the bottom
    const ring = [];
    for (let i = 0; i < nx; i++) ring.push([i, 0]);
    for (let j = 1; j < ny; j++) ring.push([nx - 1, j]);
    for (let i = nx - 2; i >= 0; i--) ring.push([i, ny - 1]);
    for (let j = ny - 2; j > 0; j--) ring.push([0, j]);
    ring.push([0, 0]);
    this.ring = ring;
    const wp = new Float32Array(ring.length * 2 * 3), wn = new Float32Array(ring.length * 2 * 3), wc = new Float32Array(ring.length * 2 * 3);
    const widx = [];
    for (let k = 0; k < ring.length - 1; k++) { const a = k * 2, b = a + 1, c = a + 2, d = a + 3; widx.push(a, c, b, b, c, d); }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(wp, 3).setUsage(THREE.DynamicDrawUsage));
    wg.setAttribute('normal', new THREE.BufferAttribute(wn, 3));
    wg.setAttribute('color', new THREE.BufferAttribute(wc, 3).setUsage(THREE.DynamicDrawUsage));
    wg.setIndex(widx);
    this.walls = new THREE.Mesh(wg, m.clone()); this.walls.material.side = THREE.DoubleSide;
    this.walls.castShadow = this.walls.receiveShadow = true;
    this.group.add(this.mesh, this.walls);
    s.dirty = { x0: 0, y0: 0, x1: nx - 1, y1: ny - 1 };
    this.update(true, null);
    // wall normals
    for (let k = 0; k < ring.length; k++) {
      const [i, j] = ring[k];
      let nx_ = 0, nz_ = 0;
      if (j === 0) nz_ = -1; else if (j === ny - 1) nz_ = 1; else if (i === 0) nx_ = -1; else nx_ = 1;
      if (j === 0 && (i === 0 || i === nx - 1)) { nx_ = 0; nz_ = -1; }
      for (const q of [0, 1]) { wn[(k * 2 + q) * 3] = nx_; wn[(k * 2 + q) * 3 + 2] = nz_; }
    }
    wg.attributes.normal.needsUpdate = true;
  }
  /** heat: null | {lo, hi} to colour by temperature */
  update(force, heat) {
    const s = this.stock, d = s.dirty, nx = s.nx;
    const geo = this.mesh.geometry, P = geo.attributes.position.array, N = geo.attributes.normal.array, C = geo.attributes.color.array;
    const x0 = force || heat ? 0 : Math.max(0, d.x0 - 1), x1 = force || heat ? nx - 1 : Math.min(nx - 1, d.x1 + 1);
    const y0 = force || heat ? 0 : Math.max(0, d.y0 - 1), y1 = force || heat ? s.ny - 1 : Math.min(s.ny - 1, d.y1 + 1);
    if (x0 > x1 && !force) return;
    const base = s.mat.color, c = s.cell;
    const wood = s.matKey === 'pine';
    const tmp = new THREE.Color();
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const k = j * nx + i, h = s.h[k];
      P[k * 3] = (s.x0 + i * c) * MM; P[k * 3 + 1] = h * MM; P[k * 3 + 2] = (s.y0 + j * c) * MM;
      const hl = s.h[j * nx + Math.max(0, i - 1)], hr = s.h[j * nx + Math.min(nx - 1, i + 1)];
      const hd = s.h[Math.max(0, j - 1) * nx + i], hu = s.h[Math.min(s.ny - 1, j + 1) * nx + i];
      let gx = (hl - hr), gz = (hd - hu), gy = 2 * c; const L = Math.hypot(gx, gy, gz);
      N[k * 3] = gx / L; N[k * 3 + 1] = gy / L; N[k * 3 + 2] = gz / L;
      const ti = Math.min(s.tx - 1, Math.round(i * c / s.tc)), tj = Math.min(s.ty - 1, Math.round(j * c / s.tc));
      const tk = tj * s.tx + ti;
      if (heat) heatColor(s.T[tk], heat.lo, heat.hi, tmp);
      else if (this.compare) deviationColor(this.compare, s, k, tmp);
      else {
        const cut = s.cut[k];
        // fresh-cut wood is paler, machined metal brighter; charred wood goes brown-black
        let r = base[0], g = base[1], b = base[2];
        if (cut) { if (wood) { r *= 1.12; g *= 1.12; b *= 1.15; } else { r *= 1.12; g *= 1.12; b *= 1.12; } }
        if (!wood && !cut) { const v = 0.94 + ((i * 7 + j * 13) % 5) * 0.012; r *= v; g *= v; b *= v; }
        if (wood) { const grain = 0.9 + 0.1 * Math.sin((j * c) * 1.3 + Math.sin(i * c * 0.05) * 3); r *= grain; g *= grain; b *= grain; }
        const ch = s.charred[tk];
        tmp.setRGB(Math.min(1, r * (1 - ch * 0.85)), Math.min(1, g * (1 - ch * 0.9)), Math.min(1, b * (1 - ch * 0.92)), THREE.SRGBColorSpace);
      }
      C[k * 3] = tmp.r; C[k * 3 + 1] = tmp.g; C[k * 3 + 2] = tmp.b;
    }
    geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = geo.attributes.color.needsUpdate = true;
    geo.computeBoundingSphere();
    // walls follow border heights
    const wg = this.walls.geometry, WP = wg.attributes.position.array, WC = wg.attributes.color.array;
    for (let k = 0; k < this.ring.length; k++) {
      const [i, j] = this.ring[k], h = s.h[j * nx + i];
      const x = (s.x0 + i * c) * MM, z = (s.y0 + j * c) * MM;
      WP.set([x, h * MM, z, x, s.bottom * MM, z], k * 6);
      const ti = Math.min(s.tx - 1, Math.round(i * c / s.tc)), tj = Math.min(s.ty - 1, Math.round(j * c / s.tc));
      if (heat) heatColor(s.T[tj * s.tx + ti], heat.lo, heat.hi, tmp); else if (this.compare) tmp.copy(DEV.off); else tmp.setRGB(base[0] * 0.92, base[1] * 0.92, base[2] * 0.92, THREE.SRGBColorSpace);
      WC.set([tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b], k * 6);
    }
    wg.attributes.position.needsUpdate = wg.attributes.color.needsUpdate = true;
    wg.computeBoundingSphere();
    s.dirty = { x0: nx, y0: s.ny, x1: -1, y1: -1 };
  }
}

// ---------------------------------------------------------------- view
export class MillView {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.tier = detectTier(r.getContext()); this.profile = PROFILES[this.tier];
    r.setPixelRatio(Math.min(devicePixelRatio, this.profile.dpr));
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.78;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    // shadow maps are redrawn by updateShadows() only when a caster or a shadow light changed; three's default
    // redraws all five for every scene draw (main pass, GTAO normals, DOF depth, reflections) every frame
    r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true;
    canvas.addEventListener('webglcontextrestored', () => { r.shadowMap.needsUpdate = true; });
    r.localClippingEnabled = true;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0e0f11);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.02, 40);
    this.post = new Post(r, this.scene, this.camera);
    this.post.scale = this.profile.scale;
    this.cfg = { work: 9, wear: 1, shaft: true, dust: true };
    this.t = 0;
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.12; this.controls.maxDistance = 6;
    this.controls.maxPolarAngle = Math.PI * 0.53;
    this.uni = { uSection: { value: 0 }, uHeat: { value: 0 }, uClipV: { value: new THREE.Vector4() } };
    this.mode = 'real';
    this.clip = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0.0045);
    this.maps = makeMaps();
    this.makeMaterials();
    // transmission re-renders the opaque scene (~+6 ms at 2.4K); the 'fast' preset trades it for plain alpha glass
    this.post.onQuality = q => { const g = this.mats.glass, fast = q === 'fast';
      g.transmission = fast ? 0 : 1; g.transparent = fast; g.opacity = fast ? 0.16 : 1; g.needsUpdate = true; };
    this.post.setQuality(this.profile.quality);
    this.lights();
    this.rig = { X: new THREE.Group(), Y: new THREE.Group(), Z: new THREE.Group(), S: new THREE.Group(), ZB: new THREE.Group(), fixed: new THREE.Group() };
    this.root = new THREE.Group();
    this.scene.add(this.root);
    for (const k of ['fixed', 'Y', 'Z']) this.root.add(this.rig[k]);
    this.rig.Y.add(this.rig.X);
    this.rig.Z.add(this.rig.S);
    this.root.add(this.rig.ZB);
    this.meshes = [];
    this.picks = [];
    this.camGoal = null;
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  makeMaterials() {
    const M = this.maps, U = this.uni;
    const std = (o) => sectionable(new THREE.MeshStandardMaterial({ envMapIntensity: 1, side: THREE.DoubleSide, ...o }), U);
    const peel = M.peel.clone(); peel.repeat.set(1, 1);
    this.mats = {
      casting:  std({ color: 0xcfd1d2, roughness: 0.48, metalness: 0.0, bumpMap: M.cast, bumpScale: 0.6, roughnessMap: M.peel }),
      headcover:std({ color: 0xdcdddf, roughness: 0.38, metalness: 0.0, bumpMap: M.peel, bumpScale: 0.25 }),
      enclosure:std({ color: 0xbfc3c6, roughness: 0.42, metalness: 0.0, bumpMap: M.peel, bumpScale: 0.3 }),
      cabinet:  std({ color: 0xd2d4d5, roughness: 0.42, metalness: 0.0, bumpMap: M.peel, bumpScale: 0.3 }),
      stand:    std({ color: 0x3a3e43, roughness: 0.55, metalness: 0.15, bumpMap: M.peel, bumpScale: 0.35 }),
      pan:      std({ color: 0xb4b8bc, roughness: 0.34, metalness: 0.9, roughnessMap: M.grind }),
      table:    std({ color: 0xb4b8bb, roughness: 0.42, metalness: 1.0, roughnessMap: M.grind, bumpMap: M.grind, bumpScale: 0.15 }),
      steel:    std({ color: 0xc9ccd0, roughness: 0.2, metalness: 1.0, roughnessMap: M.scratch }),
      spindle:  std({ color: 0xe6e7e8, roughness: 0.36, metalness: 0.0, bumpMap: M.cast, bumpScale: 0.4 }),
      motor:    std({ color: 0x1c1d20, roughness: 0.42, metalness: 0.6, bumpMap: M.peel, bumpScale: 0.2 }),
      bellows:  std({ color: 0x141516, roughness: 0.7, metalness: 0.0, bumpMap: M.cast, bumpScale: 1.0 }),
      hardware: std({ color: 0xb8bbbe, roughness: 0.32, metalness: 1.0 }),
      handle:   std({ color: 0x1a1b1d, roughness: 0.5, metalness: 0.2 }),
      // 6 mm polycarbonate: real transmission (refracts what is behind it), Fresnel reflections at full
      // strength instead of being scaled down by opacity, and a faint blue-green body tint like the real sheet
      glass:    sectionable(new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.03, roughnessMap: M.scratch,
        transmission: 1, thickness: 0.006, ior: 1.585, specularIntensity: 1, attenuationColor: 0xd6ebe6, attenuationDistance: 0.12,
        envMapIntensity: 1.5, side: THREE.DoubleSide, depthWrite: false }), U),
      // tooling / workholding
      holder:   std({ color: 0x2b2c2f, roughness: 0.3, metalness: 0.9 }),
      hss:      std({ color: 0xd2d4d6, roughness: 0.18, metalness: 1.0 }),
      carbide:  std({ color: 0x9fa3a8, roughness: 0.28, metalness: 0.9 }),
      viseBody: std({ color: 0x2a2c2f, roughness: 0.38, metalness: 0.8, bumpMap: M.cast, bumpScale: 0.3 }),
      viseGround: std({ color: 0xbfc3c6, roughness: 0.22, metalness: 1.0, roughnessMap: M.grind }),
      stockWood: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, bumpMap: M.cast, bumpScale: 0.4 }),
      stockMetal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.95, roughnessMap: M.grind }),
      floor: new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.92, metalness: 0, roughnessMap: M.concrete, bumpMap: M.concrete, bumpScale: 0.6 }),
    };
    const W = {
      casting: { dust: 0.8, dirt: 0.55, oil: 0.12 }, headcover: { dust: 0.9, dirt: 0.35, smudge: 0.45 },
      enclosure: { dust: 0.75, dirt: 0.5, smudge: 0.55 }, cabinet: { dust: 0.6, dirt: 0.35, smudge: 0.5 },
      stand: { dust: 0.55, dirt: 0.85 }, pan: { dirt: 0.9, oil: 0.85 }, table: { oil: 0.95, dirt: 0.3 },
      steel: { oil: 0.45, smudge: 0.35 }, spindle: { dust: 0.5, dirt: 0.45 }, motor: { dust: 0.9, dirt: 0.4 },
      bellows: { dust: 0.6, dirt: 0.6, oil: 0.55 }, hardware: { dirt: 0.55, oil: 0.2 }, handle: { smudge: 1, dirt: 0.45 },
      glass: { smudge: 0.24, dust: 0.2, dirt: 0.08 }, viseBody: { oil: 0.65, dirt: 0.4 }, viseGround: { oil: 0.75, smudge: 0.3 },
      holder: { oil: 0.5 }, hss: { oil: 0.3 }, carbide: { oil: 0.2 },
    };
    U.uWear = U.uWear || { value: 1 };
    for (const [k, w] of Object.entries(W)) applyWear(this.mats[k], { scale: 1, ...w }, U);
    for (const m of Object.values(this.mats)) cuttable(m, U);
    this.glassEdge = new THREE.LineBasicMaterial({ color: 0xd8efe9, transparent: true, opacity: 0.32, depthWrite: false });
    this.xray = new THREE.ShaderMaterial({ // fresnel glass for shells
      uniforms: { c: { value: new THREE.Color(0x8fd3ff) }, a: { value: 0.32 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }',
      fragmentShader: 'uniform vec3 c; uniform float a; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0-abs(dot(normalize(vN),vV)), 2.2); gl_FragColor = vec4(c*(0.25+f*1.4), (0.04+f*0.75)*a); }',
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
  }

  lights() {
    const s = this.scene;
    // enclosure LED work light (white, soft, downward)
    const work = this.workLight = new THREE.SpotLight(0xf4f6ff, 9, 1.4, 0.95, 0.7, 1.6);
    work.position.set(0.0, 1.58, -0.12); work.target.position.set(0.0, 0.95, 0.15); work.castShadow = true;
    work.shadow.mapSize.set(1024, 1024); work.shadow.bias = -0.0004; work.shadow.radius = 4;
    s.add(work, work.target);
    this.look = buildLook(this);
    this.look.sun.shadow.mapSize.setScalar(this.profile.shadow);
  }

  async load(onProgress) {
    const pm = new THREE.PMREMGenerator(this.renderer);
    try {
      const hdr = await new RGBELoader().loadAsync(BASE + this.profile.envHdr);
      this.scene.environment = pm.fromEquirectangular(hdr).texture; hdr.dispose();
    } catch { this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; }
    this.scene.environmentIntensity = 0.55;
    // the shop itself as a soft, dim, out-of-focus backdrop
    this.scene.background = this.scene.environment;
    this.scene.backgroundBlurriness = 0.42; this.scene.backgroundIntensity = 0.16;
    const [gltf, rig] = await Promise.all([
      new GLTFLoader().loadAsync(BASE + 'models/pcnc440.glb', e => onProgress?.(e.total ? e.loaded / e.total : 0)),
      fetch(BASE + 'models/pcnc440_rig.json').then(r => r.json()),
    ]);
    const cad = gltf.scene;
    cad.updateMatrixWorld(true);
    const items = [];
    cad.traverse(o => { if (o.isMesh) items.push(o); });
    for (const o of items) {
      // GLTFLoader keeps node names; multi-primitive nodes become a Group with Mesh children
      let info = rig[o.name] || rig[o.parent?.name];
      if (!info) info = { part: o.name, grp: '-', mat: 'hardware' };
      const mat = this.mats[info.mat] || this.mats.hardware;
      o.geometry = o.geometry.clone();
      o.geometry.applyMatrix4(o.matrixWorld);
      o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); o.updateMatrix();
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      boxUV(o.geometry, info.mat === 'table' || info.mat === 'pan' ? 9 : 14);
      o.material = mat;
      o.userData = { ...info, baseMat: mat };
      // only parts that throw visible shadows into the work zone or onto the floor cast them
      o.castShadow = !['glass', 'hardware', 'handle'].includes(info.mat) && info.grp !== 'S'; o.receiveShadow = info.mat !== 'hardware';
      const tgt = { X: this.rig.X, Y: this.rig.Y, Z: this.rig.Z, S: this.rig.S, ZB: this.rig.ZB }[info.grp] || this.rig.fixed;
      tgt.add(o);
      this.meshes.push(o);
      if (info.mat !== 'glass') this.picks.push(o);
    }
    // spindle pivot: rotate the nose about its own axis
    const sb = new THREE.Box3(); this.rig.S.children.forEach(o => sb.expandByObject(o));
    const sc = sb.getCenter(new THREE.Vector3());
    this.spAxis = new THREE.Vector3(sc.x, sb.min.y, sc.z);
    this.spPivot = new THREE.Group(); this.spPivot.position.set(sc.x, 0, sc.z);
    this.rig.Z.add(this.spPivot);
    for (const o of [...this.rig.S.children]) { o.geometry.translate(-sc.x, 0, -sc.z); this.spPivot.add(o); }
    // Z bellows: scale from its bottom edge
    const zb = new THREE.Box3(); this.rig.ZB.children.forEach(o => zb.expandByObject(o));
    this.zbBottom = zb.min.y; this.zbTop = zb.max.y;
    for (const o of this.rig.ZB.children) o.geometry.translate(0, -zb.min.y, 0);
    this.rig.ZB.position.y = zb.min.y;
    // doors: hinge about their outer vertical edge
    this.doors = [];
    for (const side of [-1, 1]) {
      const parts = this.meshes.filter(o => /ENCLOSURE DOOR$|LARGE DOOR HANDLE/.test(o.userData.part) && Math.sign(new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).x) === side);
      if (!parts.length) continue;
      const bb = new THREE.Box3(); parts.forEach(p => bb.expandByObject(p));
      const piv = new THREE.Group(); piv.position.set(side > 0 ? bb.max.x : bb.min.x, 0, bb.min.z);
      this.rig.fixed.add(piv);
      for (const p of parts) { p.geometry.translate(-piv.position.x, 0, -piv.position.z); piv.add(p); }
      this.doors.push({ piv, side, open: 0 });
    }
    this.doorOpen = 0; this.doorGoal = 0;
    // a cut sheet catches light along its edges; that line is what tells the eye a clear panel is there
    for (const o of this.meshes) if (o.userData.mat === 'glass') o.add(new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 35), this.glassEdge));
    // table-mounted things live in the X group, in table-frame mm
    this.tableFrame = new THREE.Group(); this.tableFrame.position.copy(TABLE0);
    this.tableFrame.scale.x = TABLE_SCALE_X;   // work +X points to the operator's right (world -x)
    this.rig.X.add(this.tableFrame);
    this.toolMount = new THREE.Group(); this.toolMount.position.set(0, this.spAxis.y, 0);
    this.spPivot.add(this.toolMount);
    this.internals = buildInternals(this);
    this.picks.push(...this.internals.parts.flatMap(p => { const a = []; p.obj.traverse(o => { if (o.isMesh) a.push(o); }); return a; }));
    this.frame();
  }

  setStock(stock) {
    if (this.stockMesh) this.tableFrame.remove(this.stockMesh.group, this.vise);
    const compare = this.stockMesh?.compare;
    this.stockMesh = new StockMesh(stock, this.mats);
    if (compare && compare.lo.length === stock.h.length) this.stockMesh.compare = compare;
    // the vise, or toe clamps drawn from the very boxes the collision check uses
    this.vise = stock.fixture === 'clamps' ? buildClamps(this.mats, stock.size) : buildVise(this.mats, stock.size);
    this.tableFrame.add(this.stockMesh.group, this.vise);
    // table frame mm -> three: x right, y up, z toward column; place children with mm->m and axis swap
    for (const o of [this.stockMesh.group]) { o.scale.set(1, 1, 1); }
    if (stock.fixture !== 'clamps') this.vise.position.set(FIXTURE.viseCenter[0] * MM, 0, FIXTURE.viseCenter[1] * MM);
    this.stockMesh.group.position.set(0, 0, 0);
  }

  /** Colour the stock by deviation from the part model: {lo, hi, mask, tol, flagOutside} on the stock grid, or null. */
  setCompare(target) {
    if (!this.stockMesh) return;
    this.stockMesh.compare = target;
    this.stockMesh.update(true, null);
  }

  /** Issue markers in the table frame: [{at:[x,y,z] mm, sev:'error'|'warn', active}] */
  setMarkers(list) {
    if (!this.markers) { this.markers = new THREE.Group(); this.tableFrame.add(this.markers); }
    for (const c of [...this.markers.children]) { this.markers.remove(c); c.geometry.dispose(); }
    const ring = new THREE.TorusGeometry(MM * 3.2, MM * 0.7, 10, 32), dot = new THREE.SphereGeometry(MM * 1.6, 16, 12);
    this.markerMats ??= {
      error: new THREE.MeshBasicMaterial({ color: 0xd55e00, depthTest: false, transparent: true }),
      warn: new THREE.MeshBasicMaterial({ color: 0xe69f00, depthTest: false, transparent: true }),
    };
    const placed = [];
    for (const m of list || []) {
      if (!m.at) continue;
      // one ring per spot: issues within 4 mm of a ring already drawn share it (the active one always draws)
      if (!m.active && placed.some(p => Math.hypot(p[0] - m.at[0], p[1] - m.at[1], p[2] - m.at[2]) < 4)) continue;
      placed.push(m.at);
      const mat = this.markerMats[m.sev] || this.markerMats.warn;
      const r = new THREE.Mesh(ring.clone(), mat); r.rotation.x = Math.PI / 2;
      const d = new THREE.Mesh(dot.clone(), mat);
      for (const o of [r, d]) { o.position.set(m.at[0] * MM, m.at[2] * MM + MM * 0.5, m.at[1] * MM); o.renderOrder = 10; if (m.active) o.scale.setScalar(2.2); this.markers.add(o); }
    }
    ring.dispose(); dot.dispose();
  }

  /** Translucent ghost of the part model (BufferGeometry in table-frame mm), or null. */
  setPartGhost(geo) {
    if (this.ghost) {   // a group: translucent mesh + edge lines
      this.tableFrame.remove(this.ghost);
      for (const c of this.ghost.children) { c.geometry.dispose(); c.material.dispose(); }
      this.ghost = null;
    }
    if (!geo) return;
    const g = geo.clone(); g.scale(MM, MM, MM);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i); p.setXYZ(i, p.getX(i), z, y); }   // table (x,y,z) -> frame (x,z,y)
    g.computeVertexNormals();
    this.ghost = new THREE.Group();
    this.ghost.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x56b4e9, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide })));
    this.ghost.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), new THREE.LineBasicMaterial({ color: 0x56b4e9, transparent: true, opacity: 0.55, depthWrite: false })));
    this.ghost.renderOrder = 5;
    this.tableFrame.add(this.ghost);
  }

  setTool(tool) {
    if (this.toolObj) this.toolMount.remove(this.toolObj);
    this.toolObj = buildTool(tool, this.mats);
    // tool geometry is built tip-at-origin, holder up; hang it so the gauge line meets the spindle nose
    if (tool) this.toolObj.position.y = -tool.len * MM;
    this.toolMount.add(this.toolObj);
    this.toolDef = tool;
  }

  setMode(mode) {
    this.mode = mode;
    const eng = mode === 'engineering', xray = mode === 'xray' || eng, heat = mode === 'heat', cut = mode === 'cutaway';
    this.uni.uSection.value = cut ? 1 : 0;
    this.uni.uHeat.value = heat ? 1 : 0;
    // x-ray / engineering: every CAD shell (including castings, table and motor cans) turns to glass so the
    // engineered internals (screws, nuts, bearings, motors, belt, wiring, lube) are visible and working
    const shell = new Set(['enclosure', 'glass', 'stand', 'pan', 'cabinet', 'headcover', 'bellows', 'casting', 'spindle', 'handle', 'hardware', 'motor', 'table', 'steel']);
    for (const o of this.meshes) {
      const m = o.userData.mat;
      if (xray && shell.has(m)) o.material = this.xray;
      else o.material = o.userData.baseMat;
      o.visible = !(xray && m === 'glass');
    }
    this.internals?.setVisible(xray || cut);
    this.cab?.setVisible(xray || cut);
    this.cfg = this.cfg || { work: 9, wear: 1, shaft: true, dust: true };
    this.workLight.intensity = heat ? 0 : this.cfg.work;
    const atmos = !(xray || heat);
    if (this.look) { this.look.shaft.visible = atmos && this.cfg.shaft; this.look.dust.visible = atmos && this.cfg.dust; }
    this.uni.uWear.value = heat || xray ? 0 : this.cfg.wear;
  }

  setDoors(open) { this.doorGoal = open ? 1 : 0; }

  /** Machine pose -> scene. */
  pose(m, dt) {
    const p = m.phys || m.pos;   // the iron, not the DRO
    const o = rigOffsets(p);     // manual 4.3.1: X+ moves the table to the operator's left
    this.rig.Y.position.z = o.z;
    this.rig.X.position.x = o.x;
    this.rig.Z.position.y = o.y;
    // bellows: between its fixed bottom and the head
    const h0 = this.zbTop - this.zbBottom;
    this.rig.ZB.scale.y = Math.max(0.15, (h0 + this.rig.Z.position.y) / h0);
    this.spPivot.rotation.y -= m.omega * dt * (m.spinDir >= 0 ? 1 : -1);
    this.internals?.update(m, dt);
    this.elec?.update(m, dt);
    // tool bending (exaggerated x400 in force mode so it is visible)
    if (this.toolObj) {
      const d = this.mode === 'forces' ? Math.min(0.012, m.load.defl * MM * 400) : 0;
      this.toolObj.position.x = d;
    }
    // doors
    this.doorOpen += (this.doorGoal - this.doorOpen) * Math.min(1, dt * 3);
    for (const d of this.doors) d.piv.rotation.y = -d.side * this.doorOpen * 1.75;
  }

  heatParts(m) {
    const T = m.temps;
    const tmp = new THREE.Color();
    for (const o of this.meshes) {
      const u = o.userData; let t = 22;
      if (u.grp === 'S' || u.mat === 'spindle') t = T.spindle;
      else if (u.grp === 'Z' && u.mat === 'headcover') t = (T.motor + 22) / 2;
      else if (u.grp === 'Z') t = (T.spindle * 0.6 + 22 * 0.4);
      else if (u.mat === 'motor') t = u.grp === 'X' ? T.mx : (o.userData.part.includes('Z') ? T.mz : T.my);
      else if (u.mat === 'cabinet') t = T.drive;
      heatColor(t, 20, 80, tmp);
      u.baseMat.userData.heatColor.copy(tmp);
      // shared material: per-mesh colour via a cloned material on demand
      if (!u.heatMat) { u.heatMat = u.baseMat.clone(); u.heatMat.userData.heatColor = tmp.clone(); sectionable(u.heatMat, this.uni);
        // same shader chain as the base material, so heat mode reuses its compiled program
        if (u.baseMat.userData.wear) applyWear(u.heatMat, u.baseMat.userData.wear, this.uni);
        cuttable(u.heatMat, this.uni); }
      u.heatMat.userData.heatColor.copy(tmp);
      o.material = this.mode === 'heat' ? u.heatMat : (this.mode === 'xray' ? o.material : u.baseMat);
    }
  }

  /** world position of a table-frame point (mm) */
  tableToWorld(x, y, z, out = new THREE.Vector3()) {
    out.set(x * MM, z * MM, y * MM);
    return this.tableFrame.localToWorld(out);
  }

  setBackplot(points) {
    if (this.backplot) { this.tableFrame.remove(this.backplot); this.backplot.geometry.dispose(); }
    if (!points?.length) return;
    const pos = [], col = [];
    const cr = new THREE.Color(0xe8c547), cf = new THREE.Color(0x6fb8ff);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], c = b.rapid ? cr : cf;
      pos.push(a.p[0] * MM, a.p[2] * MM, a.p[1] * MM, b.p[0] * MM, b.p[2] * MM, b.p[1] * MM);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.backplot = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthTest: true }));
    this.backplot.renderOrder = 5;
    this.tableFrame.add(this.backplot);
  }

  frame(goal) {
    const g = goal || { pos: [1.75, 1.95, -2.75], tgt: [0.08, 0.92, 0.1] };
    this.camGoal = { pos: new THREE.Vector3(...g.pos), tgt: new THREE.Vector3(...g.tgt) };
    if (!goal) { this.camera.position.copy(this.camGoal.pos); this.controls.target.copy(this.camGoal.tgt); this.camGoal = null; }
  }
  cut() {
    // close view on the cutting zone, follows the table
    const t = this.tableToWorld(0, FIXTURE.viseCenter[1], 90);
    this.camGoal = { pos: new THREE.Vector3(0.16, t.y + 0.26, -0.36), tgt: t };
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  /**
   * Compiles every material in the scene in the background (KHR_parallel_shader_compile). Shader variants depend on
   * the target being drawn to (the composer's linear, un-tone-mapped buffer, not the canvas), so compile against it.
   */
  async precompile() {
    const r = this.renderer;
    this.scene.updateMatrixWorld();
    r.setRenderTarget(this.post.composer.readBuffer);
    const done = r.compileAsync(this.scene, this.camera);   // variants are chosen synchronously, linking runs async
    r.setRenderTarget(null);
    await done;
  }

  render(dt) {
    if (this.hold) return;   // a scene change is compiling in the background: keep the last frame on screen
    if (this.camGoal) {
      const k = Math.min(1, dt * 3.5);
      this.camera.position.lerp(this.camGoal.pos, k); this.controls.target.lerp(this.camGoal.tgt, k);
      if (this.camera.position.distanceTo(this.camGoal.pos) < 0.003) this.camGoal = null;
    }
    this.controls.update();
    this.afterControls?.();   // cinema camera roll / tilt (operator shake)
    this.t += dt;
    this.look?.update(dt, this.t);
    this.updateShadows();
    if (this.uni.uSection.value) {   // section plane into view space for this frame's camera (see cuttable)
      this.camera.updateMatrixWorld();
      const p = (this._clipV ??= new THREE.Plane()).copy(this.clip).applyMatrix4(this.camera.matrixWorldInverse);
      this.uni.uClipV.value.set(p.normal.x, p.normal.y, p.normal.z, p.constant);
    }
    this.post.render(dt,this.camera.position.distanceTo(this.controls.target));
  }

  /**
   * Redraws a light's shadow map only when something it can see changed, and then once per frame instead of once
   * per scene draw. Per caster: transform, geometry (stock cutting bumps its version), draw range, material;
   * per light: pose, cone and map settings, all compared value by value. A changed caster marks every shadow light
   * whose frustum holds it now or held it last frame, which is exactly the set of maps it can appear in. Reading a
   * lesson or orbiting the camera redraws nothing; the room clock ticking redraws only the sun's map.
   */
  updateShadows() {
    const S = this._shadow ??= { rec: new Map(), frame: 0 };
    const frame = ++S.frame, lights = [], dirty = [];   // dirty: world spheres (old and new) of changed casters
    this.scene.updateMatrixWorld();
    const same = (r, vals) => {
      let d = r.v.length !== vals.length;
      for (let k = 0; k < vals.length; k++) if (r.v[k] !== vals[k]) { r.v[k] = vals[k]; d = true; }
      if (r.v.length !== vals.length) r.v.length = vals.length;
      return !d;
    };
    const vals = [];
    this.scene.traverseVisible(o => {
      vals.length = 0;
      if (o.isLight) {
        if (!o.castShadow) return;
        const s = o.shadow, c = s.camera;
        s.autoUpdate = false;
        vals.push(...o.matrixWorld.elements, ...(o.target ? o.target.matrixWorld.elements : []), o.angle ?? 0, o.penumbra ?? 0, o.distance ?? 0,
          s.mapSize.x, s.mapSize.y, s.bias, s.normalBias, s.radius, s.focus ?? 1, c.near, c.far, c.left ?? 0, c.right ?? 0, c.top ?? 0, c.bottom ?? 0);
        let r = S.rec.get(o); const fresh = !r;
        if (fresh) S.rec.set(o, r = { v: [], frame, light: true });
        if (!same(r, vals) || fresh || r.frame !== frame - 1) s.needsUpdate = true;
        r.frame = frame; lights.push(o);
      } else if (o.castShadow && (o.isMesh || o.isPoints || o.isLine)) {
        const g = o.geometry, p = g.attributes.position;
        vals.push(...o.matrixWorld.elements, g.id, p ? p.version : -1, g.index ? g.index.version : -1, g.drawRange.start, g.drawRange.count);
        if (o.isInstancedMesh) vals.push(o.count, o.instanceMatrix.version);
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) vals.push(m.id, m.version);
        let r = S.rec.get(o); const fresh = !r;
        if (fresh) S.rec.set(o, r = { v: [], frame, sphere: new THREE.Sphere() });
        const changed = !same(r, vals) || fresh || r.frame !== frame - 1;   // new, edited, or reappeared
        r.frame = frame;
        if (changed) {
          if (!fresh) dirty.push(r.sphere.clone());                        // where it was (it may have left a frustum)
          if (o.isInstancedMesh) { o.computeBoundingSphere(); r.sphere.copy(o.boundingSphere); }
          else { if (!g.boundingSphere || o.isPoints || o.isLine) g.computeBoundingSphere(); r.sphere.copy(g.boundingSphere); }
          r.sphere.applyMatrix4(o.matrixWorld); dirty.push(r.sphere);
        }
      }
    });
    for (const [o, r] of S.rec) if (r.frame !== frame) {                   // hidden, removed or no longer casting
      if (!r.light && r.frame === frame - 1) dirty.push(r.sphere);
      if (r.frame < frame - 1) S.rec.delete(o);
    }
    let any = false;
    for (const L of lights) {
      if (!L.shadow.needsUpdate && dirty.length) {
        L.shadow.updateMatrices(L); const f = L.shadow.getFrustum();
        if (dirty.some(s => f.intersectsSphere(s))) L.shadow.needsUpdate = true;
      }
      any ||= L.shadow.needsUpdate;
    }
    if (any) this.renderer.shadowMap.needsUpdate = true;
  }

  pick(ev) {
    const r = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(v, this.camera);
    const hit = rc.intersectObjects([...this.picks, ...(this.stockMesh ? [this.stockMesh.mesh] : []), ...(this.vise ? this.vise.children : []), ...(this.toolObj ? this.toolObj.children : [])], false)[0];
    if (!hit) return null;
    const o = hit.object;
    if (this.stockMesh && o === this.stockMesh.mesh) return { part: 'Workpiece', grp: 'X', mat: 'stock' };
    if (this.vise && this.vise.children.includes(o)) return { part: '4" CNC vise (PN 35285)', grp: 'X', mat: 'vise' };
    if (this.toolObj && this.toolObj.children.includes(o)) return { part: this.toolDef?.name || 'Tool', grp: 'S', mat: 'tool' };
    return o.userData;
  }
}
export { THREE, TABLE0 };
