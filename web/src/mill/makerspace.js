// NYU Makerspace CNC corner, rebuilt by hand from the public Matterport tour
// (my.matterport.com/show/?m=gPWv6Hwyyfj) used only as visual reference. No scan data is
// used: every object is modelled here and placed to match what the tour shows around the
// real PCNC 440: the white round column behind it, the black AV cart with the PathPilot
// touchscreen to its right, the larger Tormach behind-right, chrome wire shelving with the
// "self service station" sign, the wood parts shelf with drawer cabinets and compressor on
// the left, lab stools, the 8L lathe and "power tool rules" whiteboard further left, the
// purple quote wall, polished concrete with hazard tape and floor stencils, and the white
// exposed ceiling with ducts and linear LED pendants.
// Units: metres. Machine at origin, operator side = -Z, floor at y = -0.139.
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { fitTexture, fitTextures } from './device.js';
// Photo-scanned CC0 assets from Poly Haven (polyhaven.com): PBR textures, scanned props and the
// 'university_workshop' HDRI, stored under public/assets/.
const ASSETS = import.meta.env.BASE_URL + 'assets/';
const TL = new THREE.TextureLoader();
const pbrCache = {}, texBase = {};
let TEX_MAX = 2048, PROP_MAX = 1024;   // set from the device profile in buildMakerspace
/** Scanned PBR material: albedo (sRGB) + OpenGL normal + roughness, tiled `rep` times. */
function pbr(name, rep = [1, 1], o = {}) {
  const key = name + rep.join('x') + JSON.stringify(o);
  if (pbrCache[key]) return pbrCache[key];
  // one decode + upload per file (clones share the Source); only the tiling differs per material
  const ld = (f, srgb) => {
    const k = name + '/' + f;
    // pre-scaled files (tools: public/assets/tex/*/{diff,nor,rough}_1k|_512.jpg) so light profiles never download 2K
    const suffix = TEX_MAX >= 2048 ? '' : TEX_MAX >= 1024 ? '_1k' : '_512';
    if (!texBase[k]) { const b = texBase[k] = TL.load(`${ASSETS}tex/${k}${suffix}.jpg`, t => fitTexture(t, TEX_MAX)); b.wrapS = b.wrapT = THREE.RepeatWrapping; b.anisotropy = 8; if (srgb) b.colorSpace = THREE.SRGBColorSpace; }
    const t = texBase[k].clone(); t.repeat.set(...rep); return t;
  };
  return (pbrCache[key] = new THREE.MeshStandardMaterial({ map: ld('diff', true), normalMap: ld('nor'), roughnessMap: ld('rough'), roughness: 1, metalness: 0, ...o }));
}

const FY = -0.139, CEIL = 3.25;
const rnd = (a, b) => a + Math.random() * (b - a);
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return fitTexture(t, TEX_MAX);
}

// ---------------------------------------------------------------- textures
function floorTex() {
  // polished concrete, 10 m x 8 m centred at (0.3, 0.2): mottling, aggregate, cracks, scuffs, tape, stencils, stickers
  const S = 2048, W = 10, D = 8, px = S / W, pz = S / D;
  const P = (x, z) => [(x - 0.3 + W / 2) * px, (z - 0.2 + D / 2) * pz];
  const map = canvasTex(S, S, (g) => {
    g.clearRect(0, 0, S, S);   // transparent: this is a decal layer over the scanned concrete
    g.strokeStyle = 'rgba(55,50,45,.55)';
    for (let k = 0; k < 14; k++) { let x = rnd(0, S), y = rnd(0, S); g.lineWidth = rnd(0.8, 2); g.beginPath(); g.moveTo(x, y); for (let s = 0; s < 40; s++) { x += rnd(-14, 14); y += rnd(4, 18) * (k % 2 ? 1 : -1); g.lineTo(x, y); } g.stroke(); }
    for (let k = 0; k < 160; k++) { g.strokeStyle = `rgba(30,28,26,${rnd(0.05, 0.2)})`; g.lineWidth = rnd(2, 6); const x = rnd(0, S), y = rnd(0, S), a = rnd(0, 6.28), l = rnd(10, 60); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
    for (const [x, z, r] of [[0.1, -0.35, 0.35], [1.2, 0.05, 0.25], [-3.0, -0.9, 0.3], [2.1, 0.6, 0.4]]) { const [cx, cy] = P(x, z); const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r * px); gr.addColorStop(0, 'rgba(40,34,26,.28)'); gr.addColorStop(1, 'rgba(40,34,26,0)'); g.fillStyle = gr; g.fillRect(cx - r * px, cy - r * px, 2 * r * px, 2 * r * px); }
    const tape = (x0, z0, x1, z1, w, a, b) => {
      const [ax, ay] = P(x0, z0), [bx, by] = P(x1, z1);
      g.save(); g.lineWidth = w * px; g.strokeStyle = a; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      if (b) { g.setLineDash([0.07 * px, 0.07 * px]); g.strokeStyle = b; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
      g.restore();
      for (let k = 0; k < 220; k++) { const t = Math.random(); g.fillStyle = `rgba(150,146,138,${rnd(0.3, 0.9)})`; g.fillRect(ax + (bx - ax) * t + rnd(-6, 6), ay + (by - ay) * t + rnd(-6, 6), rnd(1, 7), rnd(1, 4)); }
    };
    tape(1.75, -2.6, 2.05, 1.6, 0.05, '#e3bb19', '#141414');
    tape(-3.6, -1.6, -1.1, -1.6, 0.05, '#e3bb19', '#141414');
    tape(-3.6, -2.25, -1.3, -2.25, 0.045, '#e5662a');
    const [sx, sy] = P(-3.2, -2.1); g.save(); g.translate(sx + 1.0 * px, sy); g.scale(-1, 1); g.fillStyle = 'rgba(214,82,44,.88)'; g.font = `bold ${0.11 * px}px Arial`; g.fillText('STAFF', 0, 0); g.fillText('ONLY', 0.6 * px, 0); g.fillStyle = 'rgba(90,86,80,.45)'; g.font = `bold ${0.07 * px}px Arial`; g.fillText('DO NOT PASS!', 0.4 * px, 0.14 * px); g.restore();
    for (const [x, z] of [[-1.8, -1.9], [0.5, -1.9], [2.6, -1.0]]) { const [cx, cy] = P(x, z); g.strokeStyle = 'rgba(235,235,230,.55)'; g.lineWidth = 0.035 * px; g.beginPath(); g.arc(cx, cy, 0.17 * px, 0, 7); g.stroke(); }
  });
  const rough = canvasTex(1024, 1024, (g) => { g.fillStyle = '#3a3a3a'; g.fillRect(0, 0, 1024, 1024); for (let k = 0; k < 600; k++) { const v = rnd(40, 150); g.fillStyle = `rgba(${v},${v},${v},${rnd(0.05, 0.3)})`; g.beginPath(); g.arc(rnd(0, 1024), rnd(0, 1024), rnd(5, 70), 0, 7); g.fill(); } }, false);
  return { map, rough, W, D };
}
const quoteWallTex = () => canvasTex(2048, 512, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#4b2a8c'); gr.addColorStop(1, '#5c33a6'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 3; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(w * 0.55 + i * 60, h); g.lineTo(w * 0.55 + i * 60 + 300, 0); g.stroke(); }
  g.fillStyle = '#fff'; g.font = 'bold 92px Arial'; g.fillText('Make your creativity work:', 120, 200); g.fillText('ideas are a dime a dozen.', 120, 320);
  g.fillStyle = 'rgba(255,255,255,.35)'; g.font = 'bold 80px Arial'; g.fillText('+', 1760, 420);
});
const whiteboardTex = () => canvasTex(1536, 768, (g, w, h) => {
  g.fillStyle = '#f2f3f1'; g.fillRect(0, 0, w, h);
  for (let k = 0; k < 30; k++) { g.fillStyle = `rgba(120,120,130,${rnd(0.02, 0.06)})`; g.fillRect(rnd(0, w), rnd(0, h), rnd(80, 400), rnd(20, 90)); }
  g.strokeStyle = '#2b2b30'; g.lineWidth = 6; g.font = '150px "Comic Sans MS", cursive'; g.lineJoin = 'round';
  g.strokeText('POWER', 60, 210); g.strokeText('TOOL', 60, 380); g.strokeText('RULES', 60, 550);
  g.fillStyle = '#2b2b30'; g.font = '44px "Comic Sans MS", cursive';
  ['1) Personal Protection Equipment', '   worn at all times', '2) Sweep / vacuum station after', '3) No noise complaints'].forEach((s, i) => g.fillText(s, 720, 140 + i * 70));
  g.strokeStyle = 'rgba(40,90,200,.7)'; g.lineWidth = 4; g.beginPath(); g.moveTo(700, 430); g.bezierCurveTo(900, 480, 1100, 400, 1400, 470); g.stroke();
});
const signTex = (lines, bg = '#5b2d9e', fg = '#fff', w = 512, h = 640) => canvasTex(w, h, (g) => {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.textAlign = 'center';
  lines.forEach(([t, size, y]) => { g.font = `bold ${size}px Arial`; g.fillText(t, w / 2, y); });
});
const paperTex = lines => canvasTex(512, 660, (g, w, h) => {
  g.fillStyle = '#f7f6f1'; g.fillRect(0, 0, w, h); g.fillStyle = '#222'; g.font = 'bold 34px Arial';
  lines.forEach((t, i) => g.fillText(t, 40, 90 + i * 52)); g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(0, h - 40, w, 40);
});
const columnWrapTex = () => canvasTex(2048, 1024, (g, w, h) => {
  const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#cfd9e3'); sky.addColorStop(0.65, '#e9ecef'); sky.addColorStop(1, '#a59f95'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#4a4540';
  for (let t = 0; t < 7; t++) {
    const x = rnd(0, w), base = h * 0.72; g.lineWidth = 10; g.beginPath(); g.moveTo(x, base); g.lineTo(x + rnd(-10, 10), base - 260); g.stroke();
    const br = (x0, y0, a, l, d) => { if (d > 5) return; const x1 = x0 + Math.cos(a) * l, y1 = y0 - Math.sin(a) * l; g.lineWidth = 6 - d; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); br(x1, y1, a + rnd(0.2, 0.6), l * 0.72, d + 1); br(x1, y1, a - rnd(0.2, 0.6), l * 0.72, d + 1); };
    br(x, base - 250, Math.PI / 2, 90, 0);
  }
  for (let p = 0; p < 6; p++) { const x = rnd(0, w); g.fillStyle = ['#2e3a55', '#6b3b2a', '#333'][p % 3]; g.fillRect(x, h * 0.62, 34, 130); g.beginPath(); g.arc(x + 17, h * 0.6, 18, 0, 7); g.fill(); }
});
/** PathPilot-style screen drawn live from the machine state. */
function pathPilotTex() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 640;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.userData.draw = (m) => {
    const g = c.getContext('2d'), W = 1024;
    g.fillStyle = '#3d4247'; g.fillRect(0, 0, W, 640);
    g.fillStyle = '#e9ecef'; g.fillRect(10, 10, 600, 380); g.fillStyle = '#111'; g.fillRect(620, 10, 394, 380);
    const ln = m.prog?.line ?? 0, lines = m.prog?.lines || ['(no program loaded)'], s0 = Math.max(0, ln - 4);
    g.font = '16px monospace';
    lines.slice(s0, s0 + 18).forEach((l, i) => { g.fillStyle = s0 + i === ln ? '#b8860b' : '#334'; g.fillText(l.slice(0, 60), 20, 34 + i * 20); });
    g.strokeStyle = '#3fbf5f'; g.beginPath(); g.arc(817, 200, 120, 0, 7); g.stroke(); g.beginPath(); g.arc(817, 200, 70, 0, 7); g.stroke();
    const btn = (x, y, w, h, s, on) => { g.fillStyle = '#2a2e33'; g.fillRect(x, y, w, h); g.strokeStyle = '#6c737a'; g.strokeRect(x, y, w, h); g.fillStyle = '#e6e6e6'; g.font = 'bold 15px sans-serif'; g.fillText(s, x + 8, y + h / 2 + 5); if (on !== undefined) { g.fillStyle = on ? '#3fe060' : '#203020'; g.beginPath(); g.arc(x + w - 12, y + 10, 5, 0, 7); g.fill(); } };
    btn(14, 410, 200, 40, 'CYCLE START', m.mode === 'run'); btn(14, 456, 96, 34, 'FEEDHOLD', m.mode === 'hold'); btn(118, 456, 96, 34, 'STOP');
    btn(14, 496, 96, 34, 'COOLANT', m.coolant); btn(118, 496, 96, 34, 'RESET', m.state === 'RESET');
    const w = m.workPos(); g.font = 'bold 28px monospace';
    ['X', 'Y', 'Z'].forEach((a, i) => { g.fillStyle = '#e6e6e6'; g.fillText(a, 240, 446 + i * 44); g.fillStyle = '#fff'; g.fillRect(272, 420 + i * 44, 170, 34); g.fillStyle = '#111'; g.fillText(w[i].toFixed(4), 280, 446 + i * 44); btn(452, 420 + i * 44, 82, 34, 'REF ' + a, !!m.refd[a.toLowerCase()]); });
    g.fillStyle = '#e6e6e6'; g.font = '16px sans-serif'; g.fillText(`STATUS: ${m.state}   G54 G90 ${m.units === 'in' ? 'G20' : 'G21'} G94`, 240, 580);
    btn(560, 420, 90, 34, 'STOP'); btn(656, 420, 90, 34, 'FWD', m.spinDir > 0);
    g.fillStyle = '#fff'; g.fillRect(760, 420, 120, 34); g.fillStyle = '#111'; g.font = 'bold 24px monospace'; g.fillText(String(Math.round(m.rpm)), 772, 446);
    g.fillStyle = '#e6e6e6'; g.font = 'bold 16px sans-serif'; g.fillText('RPM', 890, 444); g.fillText('T', 560, 500);
    g.fillStyle = '#fff'; g.fillRect(580, 476, 60, 34); g.fillStyle = '#111'; g.fillText(String(m.tool), 600, 500);
    btn(650, 476, 80, 34, 'M6 G43'); g.fillStyle = '#9fd36b'; g.font = 'bold 22px sans-serif'; g.fillText('PathPilot', 760, 620);
    t.needsUpdate = true;
  };
  return t;
}

// ---------------------------------------------------------------- scene
export function buildMakerspace(view) {
  RectAreaLightUniformsLib.init();
  TEX_MAX = view.profile?.roomTex || 2048; PROP_MAX = view.profile?.propTex || 1024;
  // the room is assembled off-scene; MS.ready resolves once every texture, prop and the HDRI has arrived and the
  // images are decoded, so main.js can compile it in the background and switch it in whole (no pop-in freezes)
  const texM = new THREE.LoadingManager(), texDone = new Promise(r => { texM.onLoad = r; }); TL.manager = texM;
  const root = new THREE.Group(); root.name = 'makerspace'; root.visible = false;
  const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0, ...o });
  const mats = {
    wall: pbr('painted_plaster_wall', [3, 2], { color: 0xe4e1db }), ceil: pbr('white_plaster_02', [8, 6], { color: 0xe6e5e1 }), duct: M(0xe8e8e6, { roughness: 0.55, metalness: 0.3 }),
    black: M(0x18191b, { roughness: 0.45, metalness: 0.4 }), blackPaint: pbr('metal_plate', [1, 1], { color: 0x2c2d30, metalness: 0.6 }), chrome: M(0xd6d9dc, { roughness: 0.18, metalness: 1 }),
    wood: pbr('plywood', [1, 2]), ply: pbr('plywood', [1, 1], { color: 0xf0e0c0 }), bench: pbr('wood_table_worn', [2, 1]), grey: M(0x8c9095, { roughness: 0.5, metalness: 0.5 }), lgrey: M(0xb9bcbf, { roughness: 0.45, metalness: 0.4 }),
    white: M(0xe9eaeb, { roughness: 0.42 }), red: M(0xb3221c, { roughness: 0.35, metalness: 0.5 }), yellow: M(0xe9c21f, { roughness: 0.5 }), blue: M(0x1f53b8, { roughness: 0.4 }),
    plastic: new THREE.MeshPhysicalMaterial({ color: 0xf4f7f8, roughness: 0.25, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }),
    rubber: M(0x131314, { roughness: 0.85 }), cord: M(0xe8c21c, { roughness: 0.5 }),
    led: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.3, 2.4) }),
  };
  const add = (geo, mat, p, r = [0, 0, 0], parent = root, cast = true) => { const o = new THREE.Mesh(geo, mat); o.position.set(...p); o.rotation.set(...r); o.castShadow = cast; o.receiveShadow = true; parent.add(o); return o; };
  const box = (w, h, d, mat, p, r, parent) => add(new THREE.BoxGeometry(w, h, d), mat, p, r, parent);
  const cyl = (rt, rb, h, mat, p, r, parent, seg = 24) => add(new THREE.CylinderGeometry(rt, rb, h, seg), mat, p, r, parent);
  const plane = (w, h, mat, p, r, parent) => { const o = add(new THREE.PlaneGeometry(w, h), mat, p, r, parent, false); if (mat.map) o.userData.decal = true; return o; };
  const tex = t => new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });

  // floor
  const ft = floorTex();
  // scanned smooth concrete (sealed / polished: low roughness so the LED strips reflect), decals on top
  const floor = add(new THREE.PlaneGeometry(16, 14), pbr('smooth_concrete_floor', [7, 6], { color: 0xc9c4bb, roughness: 0.55, envMapIntensity: 1.2 }), [0.3, FY, 0.2], [-Math.PI / 2, 0, 0], root, false);
  floor.receiveShadow = true;
  const decal = add(new THREE.PlaneGeometry(ft.W, ft.D), new THREE.MeshStandardMaterial({ map: ft.map, transparent: true, roughness: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), [0.3, FY + 0.0015, 0.2], [-Math.PI / 2, 0, 0], root, false);
  decal.receiveShadow = true;

  // walls: rear wall with dark doorway behind the 440, left wall with whiteboard, purple quote band
  box(6.2, CEIL - FY, 0.15, mats.wall, [-1.0, (CEIL + FY) / 2, 1.85]);
  box(1.0, 2.2, 0.02, mats.black, [0.1, FY + 1.1, 1.77]);
  box(1.4, 0.06, 0.06, mats.blackPaint, [0.1, FY + 2.3, 1.75]);
  box(0.15, CEIL - FY, 4.6, mats.wall, [-4.1, (CEIL + FY) / 2, -0.4]);
  plane(2.7, 1.35, tex(whiteboardTex()), [-4.02, 1.15, -0.9], [0, Math.PI / 2, 0]);
  box(0.03, 1.42, 2.78, mats.lgrey, [-4.035, 1.15, -0.9]);
  plane(4.2, 1.05, new THREE.MeshStandardMaterial({ map: quoteWallTex(), roughness: 0.85 }), [-2.0, 2.25, 1.77], [0, Math.PI, 0]);

  // the big white round column behind-left of the machine, with notices
  const colX = -0.9, colZ = 1.0;
  cyl(0.46, 0.46, CEIL - FY, pbr('white_plaster_02', [3, 4], { color: 0xf0efeb }), [colX, (CEIL + FY) / 2, colZ], [0, 0, 0], root, 40);
  plane(0.21, 0.28, tex(signTex([['SANITIZE', 60, 150], ['SOAP AND WATER', 40, 230], ['AFTER USING THE TOOLS', 30, 300]])), [colX + 0.12, 1.45, colZ - 0.448], [0, Math.PI - 0.25, 0]);
  plane(0.21, 0.28, tex(paperTex(['Please', 'TO MAINTAIN', 'SAFETY', 'OF EVERYONE,', 'CLEAN UP', 'AFTER USE'])), [colX + 0.12, 1.78, colZ - 0.448], [0, Math.PI - 0.25, 0]);
  // graphic-wrapped column out in the aisle
  add(new THREE.CylinderGeometry(0.46, 0.46, CEIL - FY, 40, 1, true), new THREE.MeshStandardMaterial({ map: columnWrapTex(), roughness: 0.7, side: THREE.DoubleSide }), [3.4, (CEIL + FY) / 2, 1.6]);

  // ceiling: slab, beams, rectangular ducts, pipes, sprinklers, linear LED pendants, cord reel
  box(14, 0.2, 10, mats.ceil, [1, CEIL + 0.1, 0.2]);
  for (const z of [-2.4, -0.4, 1.6]) box(14, 0.35, 0.3, mats.ceil, [1, CEIL - 0.17, z]);
  for (const [z, r] of [[-1.6, 0.05], [-1.45, 0.035], [0.1, 0.06]]) cyl(r, r, 12, mats.duct, [1.5, CEIL - 0.7, z], [0, 0, Math.PI / 2]);
  for (let x = -3; x < 6; x += 1.5) cyl(0.012, 0.012, 0.05, M(0xc23a2a), [x, CEIL - 0.73, 0.1]);
  const leds = [];
  for (const z of [-1.9, -0.1, 1.2]) for (const x0 of [-2.2, 1.0, 4.2]) {
    box(2.6, 0.035, 0.06, mats.white, [x0, CEIL - 0.95, z]);
    leds.push(box(2.55, 0.006, 0.045, mats.led, [x0, CEIL - 0.97, z]));
    for (const dx of [-1.1, 1.1]) cyl(0.002, 0.002, 0.7, mats.chrome, [x0 + dx, CEIL - 0.6, z], [0, 0, 0], root, 4);
  }
  cyl(0.12, 0.12, 0.09, M(0xdfe1e2), [1.5, CEIL - 0.85, -0.9], [Math.PI / 2, 0, 0]); box(0.18, 0.03, 0.05, mats.yellow, [1.5, CEIL - 0.85, -0.85]);
  const cord = cyl(0.004, 0.004, 1.6, mats.rubber, [1.5, CEIL - 1.7, -0.9], [0, 0, 0], root, 6);

  // black AV cart right of the 440, PathPilot touchscreen on a pole mount, and its clutter
  const cart = new THREE.Group(); cart.position.set(1.12, FY, -0.15); cart.rotation.y = -0.12; root.add(cart);
  box(0.76, 0.03, 0.52, mats.blackPaint, [0, 0.94, 0], [0, 0, 0], cart);
  box(0.66, 0.02, 0.36, mats.blackPaint, [0, 0.82, -0.05], [0, 0, 0], cart);
  box(0.7, 0.5, 0.46, mats.blackPaint, [0, 0.33, 0], [0, 0, 0], cart);
  box(0.3, 0.42, 0.005, mats.black, [-0.18, 0.33, -0.232], [0, 0, 0], cart);
  for (const [x, z] of [[-0.35, -0.24], [0.35, -0.24], [-0.35, 0.24], [0.35, 0.24]]) { box(0.025, 0.94, 0.025, mats.blackPaint, [x, 0.47, z], [0, 0, 0], cart); cyl(0.04, 0.04, 0.035, mats.rubber, [x, 0.04, z], [Math.PI / 2, 0, 0], cart); }
  cyl(0.02, 0.02, 0.55, mats.blackPaint, [0, 1.22, 0.12], [0, 0, 0], cart);
  box(0.58, 0.36, 0.045, mats.black, [0, 1.45, 0.1], [0.05, 0, 0], cart);
  const screenTex = pathPilotTex();
  plane(0.54, 0.32, new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }), [0, 1.45, 0.0765], [-0.05, Math.PI, 0], cart);
  box(0.44, 0.025, 0.15, mats.black, [-0.04, 0.845, -0.1], [0, 0.05, 0], cart);
  box(0.06, 0.02, 0.1, mats.black, [0.24, 0.845, -0.08], [0, 0, 0], cart);
  for (let i = 0; i < 5; i++) box(0.22, 0.004, 0.28, M(0xf4f3ee, { roughness: 0.9 }), [-0.2 + rnd(-0.03, 0.03), 0.957 + i * 0.004, -0.06 + rnd(-0.03, 0.03)], [0, rnd(-0.3, 0.3), 0], cart);
  for (const [x, z] of [[0.08, -0.12], [0.14, -0.05]]) box(0.1, 0.06, 0.12, mats.yellow, [x, 0.985, z], [0, 0.2, 0], cart);
  box(0.3, 0.025, 0.2, M(0x2a8fd0, { roughness: 0.4 }), [0.24, 0.967, 0.08], [0, -0.3, 0], cart);
  cyl(0.012, 0.012, 0.3, M(0x7a5536), [0.3, 0.97, -0.17], [Math.PI / 2, 0, 0.5], cart);
  box(0.07, 0.035, 0.035, mats.grey, [0.37, 0.97, -0.27], [0, 0.5, 0], cart);
  box(0.28, 0.13, 0.2, mats.plastic, [0.33, 1.02, 0.12], [0, 0.2, 0], cart);
  box(0.1, 0.06, 0.1, M(0xf2f2f2), [-0.25, 0.985, 0.15], [0, 0.3, 0], cart);
  cyl(0.035, 0.035, 0.15, M(0x2f5fa5, { roughness: 0.3 }), [-0.05, 1.03, 0.14], [0, 0, 0], cart);
  box(0.4, 0.14, 0.3, M(0x2a3a7a, { roughness: 0.9 }), [0.05, 0.66, 0], [0, 0.1, 0.05], cart);

  // larger Tormach mill behind-right, with cable chain arc and a blue drum on top
  const big = new THREE.Group(); big.position.set(2.15, FY, 1.05); big.rotation.y = -0.08; root.add(big);
  box(1.55, 1.0, 1.15, mats.lgrey, [0, 0.5, 0], [0, 0, 0], big);
  box(1.55, 1.25, 1.15, mats.white, [0, 1.62, 0], [0, 0, 0], big);
  box(1.0, 0.8, 0.02, mats.plastic, [-0.15, 1.65, -0.585], [0, 0, 0], big);
  box(0.12, 0.6, 0.12, mats.black, [0.75, 2.4, 0.2], [0, 0, 0], big);
  for (let i = 0; i < 14; i++) box(0.06, 0.05, 0.08, mats.black, [-0.4 + i * 0.07, 2.28 + Math.sin(i / 13 * Math.PI) * 0.25, 0.3], [0, 0, 0], big);
  cyl(0.28, 0.28, 0.6, mats.blue, [0.45, 2.55, 0.2], [0, 0, 0], big);
  box(1.0, 0.1, 0.4, mats.red, [0.95, 2.35, -0.3], [0, 0.4, 0], big);
  const stack = ['#2fd158', '#f2a33a', '#e5332a'].map((c, i) => cyl(0.035, 0.035, 0.06, new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0, roughness: 0.3, transparent: true, opacity: 0.9 }), [-0.7, 2.3 + i * 0.065, -0.45], [0, 0, 0], big, 16));

  // chrome wire shelving right of the cart with the purple "self service station" sign, jugs, bins
  const shelf = new THREE.Group(); shelf.position.set(2.0, FY, -0.35); shelf.rotation.y = -Math.PI / 2 + 0.1; root.add(shelf);
  for (const [x, z] of [[-0.45, -0.23], [0.45, -0.23], [-0.45, 0.23], [0.45, 0.23]]) cyl(0.012, 0.012, 1.85, mats.chrome, [x, 0.925, z], [0, 0, 0], shelf, 8);
  for (const y of [0.15, 0.62, 1.1, 1.58]) box(0.92, 0.012, 0.48, mats.chrome, [0, y, 0], [0, 0, 0], shelf);
  plane(0.42, 0.55, tex(signTex([['SELF', 70, 150], ['SERVICE', 70, 230], ['STATION', 70, 310], ['grab what you need', 26, 420], ['log it', 26, 470], ['put it back', 26, 520]])), [0, 1.3, -0.26], [0, Math.PI, 0], shelf);
  for (let i = 0; i < 3; i++) { cyl(0.085, 0.09, 0.28, M(0xf3f1e9, { roughness: 0.35 }), [-0.3 + i * 0.25, 0.79, 0.05], [0, 0, 0], shelf, 12); cyl(0.02, 0.02, 0.05, M(0xe0c01c), [-0.3 + i * 0.25, 0.95, 0.05], [0, 0, 0], shelf, 8); }
  for (let i = 0; i < 4; i++) box(0.2, 0.12, 0.3, i % 2 ? mats.red : M(0xf5f5f5), [-0.32 + i * 0.21, 0.23, 0], [0, 0, 0], shelf);
  box(0.8, 0.2, 0.4, mats.plastic, [0, 1.2, 0], [0, 0, 0], shelf);
  shelf.children.forEach(c => { if (!c.userData.decal) c.visible = false; });
  shelf.position.x += 0.05;

  // wood parts shelf left of the column: drawer cabinets, yellow bins, compressor; coiled yellow air hose on the column
  const ws = new THREE.Group(); ws.position.set(-1.95, FY, 0.85); root.add(ws);
  for (const x of [-0.5, 0.5]) box(0.03, 2.1, 0.45, mats.wood, [x, 1.05, 0], [0, 0, 0], ws);
  for (const y of [0.12, 0.62, 1.12, 1.62, 2.08]) box(1.0, 0.025, 0.45, mats.wood, [0, y, 0], [0, 0, 0], ws);
  const drawerCab = (x, y, w, h, rows, cols) => {
    box(w, h, 0.3, M(0x3b4554, { roughness: 0.5, metalness: 0.3 }), [x, y + h / 2, -0.02], [0, 0, 0], ws);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) box(w / cols - 0.008, h / rows - 0.008, 0.01, M(0x6f8296, { roughness: 0.4 }), [x - w / 2 + (c + 0.5) * w / cols, y + (r + 0.5) * h / rows, -0.175], [0, 0, 0], ws);
  };
  drawerCab(-0.15, 1.64, 0.6, 0.32, 6, 5); drawerCab(-0.1, 0.64, 0.7, 0.26, 2, 4); drawerCab(-0.1, 0.92, 0.7, 0.18, 2, 4);
  for (const x of [-0.25, 0.05]) box(0.14, 0.09, 0.2, mats.yellow, [x, 1.19, -0.05], [0, 0, 0], ws);
  cyl(0.15, 0.15, 0.2, M(0xd7d4cf, { roughness: 0.4, metalness: 0.4 }), [-0.2, 0.3, -0.05], [Math.PI / 2, 0, 0], ws);
  box(0.25, 0.18, 0.15, mats.grey, [0.1, 0.24, -0.05], [0, 0, 0], ws);
  const coil = new THREE.CatmullRomCurve3(Array.from({ length: 90 }, (_, i) => { const a = i / 90 * Math.PI * 2 * 9; return new THREE.Vector3(colX - 0.44 - 0.03 * Math.sin(a), 0.55 + i * 0.004, colZ - 0.35 + Math.cos(a) * 0.05); }));
  add(new THREE.TubeGeometry(coil, 400, 0.006, 6, false), mats.cord, [0, 0, 0]);

  // lab stools (black seat, back rest, chrome foot ring)
  const stool = (x, z, ry) => {
    const s = new THREE.Group(); s.position.set(x, FY, z); s.rotation.y = ry; root.add(s);
    cyl(0.22, 0.22, 0.06, mats.rubber, [0, 0.72, 0], [0, 0, 0], s, 28);
    cyl(0.025, 0.03, 0.6, mats.chrome, [0, 0.4, 0], [0, 0, 0], s, 10);
    add(new THREE.TorusGeometry(0.22, 0.01, 6, 32), mats.chrome, [0, 0.32, 0], [Math.PI / 2, 0, 0], s);
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; box(0.3, 0.025, 0.04, mats.black, [Math.cos(a) * 0.15, 0.08, Math.sin(a) * 0.15], [0, -a, 0], s); cyl(0.025, 0.025, 0.03, mats.rubber, [Math.cos(a) * 0.3, 0.03, Math.sin(a) * 0.3], [Math.PI / 2, 0, 0], s); }
    box(0.34, 0.2, 0.04, mats.rubber, [0, 1.0, 0.18], [-0.15, 0, 0], s); box(0.03, 0.3, 0.03, mats.black, [0, 0.85, 0.2], [0, 0, 0], s);
  };
  stool(-1.35, -1.45, 0.4); stool(-1.9, -1.05, -0.2);

  // Tormach 8L lathe on its cabinet further left, toolbox, grey bin, lumber offcuts, shop vac, plastic curtain
  const lathe = new THREE.Group(); lathe.position.set(-3.15, FY, -0.95); lathe.rotation.y = Math.PI / 2; root.add(lathe);
  box(1.2, 0.85, 0.6, mats.grey, [0, 0.425, 0], [0, 0, 0], lathe);
  for (let i = 0; i < 3; i++) box(0.5, 0.2, 0.01, mats.lgrey, [-0.25, 0.2 + i * 0.22, -0.305], [0, 0, 0], lathe);
  box(1.1, 0.45, 0.55, mats.white, [0, 1.08, 0], [0, 0, 0], lathe);
  box(0.6, 0.3, 0.01, mats.plastic, [0.15, 1.1, -0.28], [0, 0, 0], lathe);
  plane(0.25, 0.12, tex(signTex([['8L', 90, 90], ['CNC Lathe', 30, 120]], '#d8dadc', '#1e3f7a', 256, 128)), [-0.38, 1.18, -0.278], [0, Math.PI, 0], lathe);
  box(0.28, 0.12, 0.16, mats.red, [-0.4, 1.36, 0], [0, 0.2, 0], lathe); box(0.28, 0.04, 0.16, mats.yellow, [-0.4, 1.44, 0], [0, 0.2, 0], lathe);
  for (let i = 0; i < 6; i++) box(rnd(0.05, 0.12), rnd(0.8, 1.6), rnd(0.02, 0.2), i % 2 ? mats.ply : M(0x3b3b3c), [-3.85 + i * 0.04, FY + 0.6, 0.7 + rnd(-0.2, 0.2)], [0, 0, rnd(-0.18, -0.05)]);
  cyl(0.18, 0.18, 0.45, mats.chrome, [-3.4, FY + 0.25, 0.25]); box(0.3, 0.08, 0.3, mats.black, [-3.4, FY + 0.5, 0.25]);
  const chuck = cyl(0.08, 0.08, 0.07, mats.chrome, [0.45, 1.1, 0], [0, 0, Math.PI / 2], lathe, 6);
  const curtain = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.4, 24, 6), mats.plastic);
  { const p = curtain.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 7) * 0.04); curtain.geometry.computeVertexNormals(); }
  curtain.position.set(-2.9, CEIL - 1.2, 0.35); root.add(curtain);
  box(2.7, 0.04, 0.04, mats.blackPaint, [-2.9, CEIL - 0.02, 0.35]);
  // purple-wall bench with benchtop tools
  box(2.4, 0.04, 0.7, M(0xf2f2f0), [-2.5, FY + 0.88, 1.45]);
  for (const x of [-3.6, -1.4]) box(0.05, 0.86, 0.6, mats.lgrey, [x, FY + 0.44, 1.45]);
  box(0.5, 0.25, 0.3, M(0x2c4a8c), [-3.1, FY + 1.03, 1.45]); cyl(0.13, 0.13, 0.03, mats.lgrey, [-2.0, FY + 1.25, 1.45], [Math.PI / 2, 0, 0]); box(0.45, 0.22, 0.35, mats.red, [-2.0, FY + 1.02, 1.45]);

  // aisle into the main shop: clamp rack, clear enclosure with blue dust hose, distant benches, window wall
  for (let i = 0; i < 10; i++) { const x = 2.85 + (i % 5) * 0.06, z = -1.8 + Math.floor(i / 5) * 0.25; box(0.02, 0.7, 0.02, mats.chrome, [x, FY + 0.55, z]); box(0.07, 0.09, 0.04, i % 3 ? mats.blue : mats.yellow, [x, FY + 0.88, z]); }
  const enc = new THREE.Group(); enc.position.set(4.6, FY, -0.2); root.add(enc);
  for (const [x, z] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) box(0.03, 2.2, 0.03, mats.black, [x, 1.1, z], [0, 0, 0], enc);
  for (const [x, z, ry] of [[0, -0.6, 0], [-0.6, 0, Math.PI / 2], [0.6, 0, Math.PI / 2]]) plane(1.2, 2.1, mats.plastic, [x, 1.1, z], [0, ry, 0], enc);
  const hose = new THREE.CatmullRomCurve3([new THREE.Vector3(0.3, 2.2, 0.3), new THREE.Vector3(0.4, 2.9, 0.5), new THREE.Vector3(0.6, CEIL - 0.6, 0.6), new THREE.Vector3(1.2, CEIL - 0.5, 0.8)]);
  add(new THREE.TubeGeometry(hose, 60, 0.07, 14, false), M(0x2b74d6, { roughness: 0.35 }), [0, 0, 0], [0, 0, 0], enc);
  const winX = 9.5;
  // Tormach anti-fatigue floor mat in front of the 440
  plane(1.0, 0.65, new THREE.MeshStandardMaterial({ map: canvasTex(512, 332, (g, w, h) => { g.fillStyle = '#2e3033'; g.fillRect(0, 0, w, h); for (let k = 0; k < 3000; k++) { g.fillStyle = `rgba(255,255,255,${rnd(0, 0.04)})`; g.fillRect(rnd(0, w), rnd(0, h), 2, 2); } g.fillStyle = '#c9cbcd'; g.font = 'bold 52px Arial'; g.textAlign = 'center'; g.fillText('TORMACH', w / 2, h / 2 + 70); g.fillRect(w / 2 - 40, h / 2 - 90, 80, 18); g.fillRect(w / 2 - 10, h / 2 - 90, 20, 90); }), roughness: 0.95 }), [0.08, FY + 0.006, -0.62], [-Math.PI / 2, 0, 0]);

  // light: rect area lights under the LED pendants + daylight panel at the far windows
  const areas = [];
  for (const [x, z] of [[-2.2, -0.1], [1.0, -0.1], [1.0, -1.9], [-2.2, -1.9], [1.0, 1.2]]) {
    const a = new THREE.RectAreaLight(0xf2f6ff, 2.2, 2.5, 0.08); a.position.set(x, CEIL - 0.98, z); a.lookAt(x, 0, z); root.add(a); areas.push(a);
  }
  const day = new THREE.RectAreaLight(0xdfe9ff, 0.6, 8, 2.6); day.position.set(winX - 0.1, 1.6, 0); day.lookAt(0, 1.2, 0); root.add(day);

  // The corner was laid out with the column on +X; in the tour (operator's view) the column is on the
  // machine's left and the cart on its right, i.e. mirrored. Mirror the room, then un-mirror every text
  // decal (signs, whiteboard, quote, mat, PathPilot screen) so they still read correctly.
  root.scale.x = -1;
  root.traverse(o => { if (o.userData.decal) o.scale.x *= -1; });
  const MS = { root, mats, areas, day, leds, screenTex, floor };
  // ---- scanned props (world coordinates, not mirrored), snapped to their support surface
  const props = new THREE.Group(); props.name = 'makerspace-props'; props.visible = false; MS.props = props;
  // scanned props ship 1K textures plus .512/.256 copies; ask for the size this device will keep
  const pm = new THREE.LoadingManager(), propsDone = new Promise(r => { pm.onLoad = r; }), pv = PROP_MAX >= 1024 ? '' : PROP_MAX >= 512 ? '.512' : '.256';
  if (pv) pm.setURLModifier(u => u.replace(/(\/textures\/[^/?]+_1k)\.jpg$/, `$1${pv}.jpg`));
  const gl = new GLTFLoader(pm), TOP = FY + 0.955, BENCH = FY + 0.9;
  // Some Poly Haven files are packs (several variants laid side by side). pickOne keeps a single item:
  // the top-level child matching `re`, else the one nearest the origin, re-centred on its own footprint.
  const pickOne = (scene, re) => {
    const kids = scene.children.slice();
    if (kids.length < 2) return scene;
    let keep = re ? kids.find(k => re.test(k.name)) : null;
    if (!keep) keep = kids.map(k => [k, new THREE.Box3().setFromObject(k).getCenter(new THREE.Vector3()).length()]).sort((a, b) => a[1] - b[1])[0][0];
    const g = new THREE.Group(); g.add(keep);
    const c = new THREE.Box3().setFromObject(keep).getCenter(new THREE.Vector3()); keep.position.x -= c.x; keep.position.z -= c.z;
    return g;
  };
  const PACKS = { steel_frame_shelves_01: null, metal_trash_can: null, plastic_bottle_gallon: null, cardboard_box_01: null };
  const place = (name, x, y, z, ry = 0, s = 1, then) => gl.load(`${ASSETS}models/${name}/${name}.gltf`, g => {
    const o = name in PACKS ? pickOne(g.scene, PACKS[name]) : g.scene;
    fitTextures(o, PROP_MAX);
    o.scale.setScalar(s); o.rotation.y = ry; o.updateMatrixWorld(true);
    { const h = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()).y; if (h > 2.6) { o.scale.multiplyScalar(2.0 / h); o.updateMatrixWorld(true); console.warn('rescaled oversize prop', name, h.toFixed(2), 'm'); } }
    const bb = new THREE.Box3().setFromObject(o), bc = bb.getCenter(new THREE.Vector3()); o.position.set(x - bc.x, y - bb.min.y, z - bc.z);
    o.traverse(c => { if (c.isMesh) { c.castShadow = c.receiveShadow = true; if (c.material) c.material.envMapIntensity = 1; } });
    props.add(o); then?.(o, bb);
  }, undefined, () => {});
  place('steel_frame_shelves_01', -2.15, FY, -0.45, Math.PI / 2 - 0.1, 0.1, (o, bb) => {   // file is authored at 10x scale
    const h = bb.max.y - bb.min.y;
    for (const [k, dx] of [[0.55, -0.2], [0.55, 0.05], [0.55, 0.3]]) place('plastic_bottle_gallon', -2.15 + dx * 0.2, FY + h * k + 0.02, -0.45 + dx, Math.random() * 6);
    place('plastic_crate_01', -2.15, FY + h * 0.28 + 0.02, -0.45, 0.1);
  });
  place('metal_tool_chest', -2.55, FY, -2.55, 0.45);
  place('industrial_storage_cart', -3.3, FY, 0.55, 0.3);
  place('tool_cart', 2.2, FY, -0.5, -1.25, 1, (o, bb) => { place('classic_laptop', 2.2, FY + bb.max.y - bb.min.y, -0.55, -1.4); place('clipboard', 2.15, FY + bb.max.y - bb.min.y, -0.2, -1.0); });
  place('metal_trash_can', 2.65, FY, -1.8, 0.3);
  place('drill_press_01', 3.75, FY, 0.45, -Math.PI / 2);
  place('bench_vice_01', 2.75, BENCH, 1.45, Math.PI);
  place('drawer_cabinet', -3.45, FY, -0.95, Math.PI / 2);
  place('spray_paint_bottles', 2.3, BENCH, 1.55, 0.4);
  place('plastic_crate_01', 2.2, FY, 1.55, 0.05); place('plastic_crate_01', 2.65, FY, 1.6, -0.1);
  place('cardboard_box_01', 1.25, FY, 1.35, 0.3); place('cardboard_box_01', 1.3, FY + 0.32, 1.32, -0.2);
  place('korean_fire_extinguisher_01', -0.7, FY, 1.62, Math.PI);
  place('power_box_01', -1.55, FY + 1.35, 1.75, Math.PI);
  place('wall_clock', 2.1, 2.92, 1.755, Math.PI, 1, o => { MS.clock = o; });
  // tools lying on the PathPilot cart: belong to the cart (they fade with it) and lie flat
  MS.links = new Map([[cart, []]]);
  const onCart = (name, x, z, ry, flat) => place(name, x, TOP, z, ry, 1, o => {
    if (flat) { const bb = new THREE.Box3().setFromObject(o), sz = bb.getSize(new THREE.Vector3());
      if (sz.y > Math.max(sz.x, sz.z)) { o.rotation.set(0, ry, Math.PI / 2); o.updateMatrixWorld(true); const b2 = new THREE.Box3().setFromObject(o); o.position.y += TOP - b2.min.y; } }
    MS.links.get(cart).push(o);
  });
  onCart('cross_pein_hammer', -0.95, -0.33, 1.2, true); onCart('pliers', -1.36, -0.36, 0.3, true);
  onCart('screwdriver', -1.28, -0.25, 1.9, true); onCart('measuring_tape_01', -0.88, -0.02, 0.4); onCart('lubricant_spray', -1.42, 0.02, 0.2);
  place('mounted_fluorescent_lights', 2.4, CEIL - 0.45, 1.2, 0);
  place('modular_electric_cables', -0.5, CEIL - 0.25, -0.9, 0);
  // ducts: tile the scanned modular sections along the ceiling
  const tile = (name, z, y, x0, x1) => gl.load(`${ASSETS}models/${name}/${name}.gltf`, g => {
    const proto = pickOne(g.scene, /straight|single/i); fitTextures(proto, PROP_MAX); const bb = new THREE.Box3().setFromObject(proto), sz = bb.getSize(new THREE.Vector3());
    if (Math.max(sz.x, sz.z) > 4 || sz.y > 0.9) return;   // still a cluster: skip rather than clutter the ceiling
    const alongZ = sz.z > sz.x, L = Math.max(sz.x, sz.z);
    for (let x = x0; x < x1; x += L) { const o = proto.clone(); if (alongZ) o.rotation.y = Math.PI / 2; o.position.set(x + L / 2, y - bb.min.y, z); o.traverse(c => { if (c.isMesh) c.castShadow = true; }); props.add(o); }
  }, undefined, () => {});
  tile('modular_airduct_rectangular_01', 0.7, CEIL - 0.7, -4.5, 6);
  tile('modular_airduct_circular_01', -1.55, CEIL - 0.6, -4.5, 6);
  // ---- real scanned university-workshop HDRI: reflections + the rest of the makerspace beyond this corner
  const envDone = new Promise(res => new RGBELoader().load(`${ASSETS}hdri/${view.profile?.roomHdr || 'university_workshop_4k.hdr'}`, hdr => {
    const pm = new THREE.PMREMGenerator(view.renderer);
    MS.env = pm.fromEquirectangular(hdr).texture;
    pm.dispose(); hdr.dispose();   // only the prefiltered cube map is drawn; the equirect source was up to 64 MB
    MS.onEnv?.(); res();
  }, undefined, () => res()));
  // ---- animation + occluder fading
  const curtainPos = curtain.geometry.attributes.position, cBase = Float32Array.from(curtainPos.array);
  const fadeState = new Map();
  const ray = new THREE.Raycaster(), tmp = new THREE.Vector3();
  const unitOf = o => { while (o.parent && o.parent !== root && o.parent !== props && o.parent !== view.scene) o = o.parent; return o; };
  const NOFADE = new Set([floor, decal]);
  const setFade = (unit, a) => { for (const u of [unit, ...(MS.links?.get(unit) || [])]) setFade1(u, a); };
  const setFade1 = (unit, a) => unit.traverse(c => {
    if (!c.isMesh || !c.material) return;
    if (!c.userData.fadeMat) { c.userData.baseMat = c.material; c.userData.fadeMat = c.material.clone(); c.userData.fadeMat.transparent = true; }
    if (a >= 0.999) { c.material = c.userData.baseMat; return; }
    c.material = c.userData.fadeMat; c.material.opacity = a; c.material.depthWrite = a > 0.6; c.castShadow = a > 0.6;
  });
  let t = 0, tf = 0, tt = 0;
  MS.update = (m, dt) => {
    t += dt; tf += dt; tt += dt;
    if (t > 0.25) { t = 0; screenTex.userData.draw(m); }
    // plastic curtain breathing in the HVAC draft, cord swaying
    for (let i = 0; i < curtainPos.count; i++) { const x = cBase[i * 3], y = cBase[i * 3 + 1]; curtainPos.setZ(i, Math.sin(x * 7 + tt * 0.7) * 0.04 + Math.sin(y * 2.2 + x * 1.3 + tt * 1.1) * 0.018 * (1 - (y + 1.2) / 2.4)); }
    curtainPos.needsUpdate = true;
    cord.rotation.z = Math.sin(tt * 0.9) * 0.025; cord.rotation.x = Math.sin(tt * 0.63 + 1) * 0.02;
    // the neighbouring mill is running a job: green steady, amber blinking on tool change cycles
    stack[0].material.emissiveIntensity = 2.2; stack[1].material.emissiveIntensity = (Math.sin(tt * 3) > 0.6) ? 2.5 : 0;
    chuck.rotation.x += dt * 6;
    if (MS.clock) { const d = new Date(), H = d.getHours() % 12, Mi = d.getMinutes(), Se = d.getSeconds() + d.getMilliseconds() / 1000;
      MS.clock.traverse(c => { if (/second/.test(c.name)) c.rotation.z = -Se / 60 * Math.PI * 2; else if (/minute/.test(c.name)) c.rotation.z = -(Mi + Se / 60) / 60 * Math.PI * 2; else if (/hour/.test(c.name)) c.rotation.z = -(H + Mi / 60) / 12 * Math.PI * 2; }); }
    // anything between the camera and the machine (or the camera target) turns see-through
    if (tf > 0.1 && view.camera && root.visible) {
      tf = 0;
      const hits = new Set(), cam = view.camera.position;
      for (const goal of [view.controls.target, tmp.set(0.08, 0.95, 0.15)]) {
        const dir = goal.clone().sub(cam), dist = dir.length(); ray.set(cam, dir.normalize()); ray.far = dist - 0.05;
        for (const h of ray.intersectObjects([root, props], true)) { if (!NOFADE.has(h.object) && h.object.visible) hits.add(unitOf(h.object)); }
      }
      for (const [u, a] of fadeState) if (!hits.has(u)) { const na = Math.min(1, a + 0.35); fadeState.set(u, na); setFade(u, na); if (na >= 1) fadeState.delete(u); }
      for (const u of hits) { const a = Math.max(0.12, (fadeState.get(u) ?? 1) - 0.35); fadeState.set(u, a); setFade(u, a); }
    }
  };
  screenTex.userData.draw({ prog: null, mode: 'idle', coolant: false, state: 'OFF', workPos: () => [0, 0, 0], refd: {}, units: 'in', spinDir: 0, rpm: 0, tool: 0 });
  MS.setVisible = v => { root.visible = v; props.visible = v; };
  MS.attached = false;
  MS.attach = () => { if (!MS.attached) { view.scene.add(root, props); MS.attached = true; } };
  MS.ready = Promise.all([texDone, propsDone, envDone]).then(async () => {
    // upload every texture to the GPU now, one per frame, so ~100 JPEG uploads (~0.9 s together) never land in a
    // single frame when the room is switched in. Resize first, so nothing has to be uploaded twice.
    fitTextures(root, TEX_MAX);
    const texs = new Map();   // one upload per Source: clones share it
    for (const g of [root, props]) g.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) for (const k in m) { const t = m[k]; if (t?.isTexture && t.image && !texs.has(t.source)) texs.set(t.source, t); }
    });
    const imgs = [...texs.values()].map(t => t.image).filter(i => i instanceof HTMLImageElement);
    await Promise.all(imgs.map(i => i.decode().catch(() => {})));
    for (const t of texs.values()) {
      await new Promise(requestAnimationFrame);
      view.renderer.initTexture(t);
    }
  });
  return MS;
}
