// Engineered internals of the PCNC 440, built from the operator's manual UM10372
// chapter 10 exploded views and parts lists (part numbers below), placed against
// the Tormach CAD (motor shells, saddle, column, head) and driven by the simulation.
//
// Sources: manual 10.1 spindle head, 10.2 Z column, 10.3 X-Y axes, 10.7 lubrication;
// Tormach "Machine Kinematics" page (15 in/s^2); Leadshine MX3660 datasheet.
// DERIVED: pulley diameters from the Gates 170J-4 belt (17.0 in) and the published
//          speed ranges (LO 300-4500, HI 650-10000 => ratio 0.67 / 1.49, motor max ~6700 rpm).
// ASSUMED: ballscrew lead 5 mm (16 mm screws per parts list; lead not published),
//          spindle BLDC 4 pole pairs, hybrid steppers 1.8 deg (50 rotor teeth).
import * as THREE from 'three';

const MM = 0.001;
export const LEAD = 5;                // mm/rev, ASSUMED
export const PULLEY = { HI: { m: 88, s: 59 }, LO: { m: 59, s: 88 }, C: 100.2 }; // mm, DERIVED (170J-4)

const M = {
  screw: new THREE.MeshStandardMaterial({ color: 0xd5d9dc, metalness: 1, roughness: 0.22 }),
  steel: new THREE.MeshStandardMaterial({ color: 0xb9bdc1, metalness: 1, roughness: 0.3 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2b2d31, metalness: 0.7, roughness: 0.4 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xc9a046, metalness: 1, roughness: 0.32 }),
  alu: new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 0.9, roughness: 0.35 }),
  copper: new THREE.MeshStandardMaterial({ color: 0xc46a2a, metalness: 0.9, roughness: 0.35 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x151516, metalness: 0, roughness: 0.75 }),
  ball: new THREE.MeshStandardMaterial({ color: 0xeef1f4, metalness: 1, roughness: 0.08 }),
  magN: new THREE.MeshStandardMaterial({ color: 0xb8352c, metalness: 0.6, roughness: 0.4 }),
  magS: new THREE.MeshStandardMaterial({ color: 0x2c55b8, metalness: 0.6, roughness: 0.4 }),
  switch: new THREE.MeshStandardMaterial({ color: 0x1f6feb, metalness: 0.2, roughness: 0.5 }),
  nylon: new THREE.MeshStandardMaterial({ color: 0xe9e2c6, metalness: 0, roughness: 0.45, transparent: true, opacity: 0.85 }),
  oil: new THREE.MeshBasicMaterial({ color: 0xf0a020 }),
  pcb: new THREE.MeshStandardMaterial({ color: 0x1d5a2e, metalness: 0.2, roughness: 0.6 }),
};
const v3 = (x, y, z) => new THREE.Vector3(x * MM, y * MM, z * MM);

/** Ballscrew with a real helical ball track, along +Y, length L mm. */
function ballscrew(L, d = 16, lead = LEAD) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.CylinderGeometry(d * 0.38 * MM, d * 0.38 * MM, L * MM, 20), M.screw);
  core.position.y = L * MM / 2; g.add(core);
  const turns = L / lead, pts = [], seg = Math.ceil(turns * 18);
  for (let i = 0; i <= seg; i++) { const t = i / seg, a = t * turns * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * d * 0.4 * MM, t * L * MM, Math.sin(a) * d * 0.4 * MM)); }
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, d * 0.13 * MM, 5, false), M.screw));
  for (const y of [-12, L + 12]) { const j = new THREE.Mesh(new THREE.CylinderGeometry(6 * MM, 6 * MM, 24 * MM, 16), M.steel); j.position.y = y * MM; g.add(j); }
  return g;
}
/** Flanged ball nut with return tube and visible balls, along +Y. */
function ballNut() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(14 * MM, 14 * MM, 42 * MM, 28, 1, true), M.brass));
  const fl = new THREE.Mesh(new THREE.CylinderGeometry(24 * MM, 24 * MM, 10 * MM, 6), M.brass); fl.position.y = 16 * MM; g.add(fl);
  const ret = new THREE.Mesh(new THREE.BoxGeometry(8 * MM, 34 * MM, 6 * MM), M.steel); ret.position.x = 15 * MM; g.add(ret);
  const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1.6 * MM, 8, 6), M.ball, 48), m4 = new THREE.Matrix4();
  for (let i = 0; i < 48; i++) { const a = i / 12 * Math.PI * 2; m4.makeTranslation(Math.cos(a) * 7.4 * MM, (i / 48 - 0.5) * 32 * MM, Math.sin(a) * 7.4 * MM); balls.setMatrixAt(i, m4); }
  g.add(balls);
  return g;
}
/** Angular-contact bearings (back-to-back) along +Y. */
function acBearings(od = 32, id = 12, w = 10, n = 2) {
  const g = new THREE.Group();
  for (let k = 0; k < n; k++) {
    const y = (k - (n - 1) / 2) * w * MM;
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(od / 2 * MM, od / 2 * MM, w * MM, 32, 1, true), M.steel); outer.position.y = y;
    const inner = new THREE.Mesh(new THREE.CylinderGeometry((id / 2 + 2) * MM, (id / 2 + 2) * MM, w * MM, 24, 1, true), M.steel); inner.position.y = y;
    const balls = new THREE.InstancedMesh(new THREE.SphereGeometry((od - id) * 0.14 * MM, 10, 8), M.ball, 12), m4 = new THREE.Matrix4(), r = (od + id) / 4;
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; m4.makeTranslation(Math.cos(a) * r * MM, y + (k ? 0.8 : -0.8) * MM, Math.sin(a) * r * MM); balls.setMatrixAt(i, m4); }
    g.add(outer, inner, balls);
  }
  return g;
}
/** Jaw coupling .5"-16 mm (35783), along +Y. */
function coupling() {
  const g = new THREE.Group();
  const a = new THREE.Mesh(new THREE.CylinderGeometry(12.5 * MM, 12.5 * MM, 14 * MM, 24), M.alu); a.position.y = -9 * MM;
  const b = a.clone(); b.position.y = 9 * MM;
  g.add(a, b, new THREE.Mesh(new THREE.CylinderGeometry(12 * MM, 12 * MM, 4 * MM, 6), new THREE.MeshStandardMaterial({ color: 0xd94f2a, roughness: 0.6 })));
  return g;
}
/** Hybrid stepper internals (NEMA 34 envelope): stator, 8 poles in 2 phases, 50-tooth rotor cups, bearings. Along +Y. */
function stepperGuts(len = 96) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(38 * MM, 38 * MM, len * 0.62 * MM, 40, 1, true), M.steel));
  const coils = [];
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    const c = new THREE.Mesh(new THREE.BoxGeometry(12 * MM, len * 0.55 * MM, 10 * MM), M.copper.clone());
    c.position.set(Math.cos(a) * 26 * MM, 0, Math.sin(a) * 26 * MM); c.rotation.y = -a; g.add(c);
    coils.push({ m: c, phase: i % 2 ? 'B' : 'A', sign: (i >> 1) % 2 ? -1 : 1 });
  }
  const rotor = new THREE.Group();
  const cupGeo = new THREE.CylinderGeometry(17 * MM, 17 * MM, len * 0.26 * MM, 100);
  const p = cupGeo.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z); if (r > 1e-4) { const a = Math.atan2(z, x), rr = (Math.cos(a * 50) > 0 ? 17 : 15.8) * MM; p.setXYZ(i, Math.cos(a) * rr, p.getY(i), Math.sin(a) * rr); } }
  cupGeo.computeVertexNormals();
  const cupA = new THREE.Mesh(cupGeo, M.steel); cupA.position.y = len * 0.15 * MM;
  const cupB = new THREE.Mesh(cupGeo, M.steel); cupB.position.y = -len * 0.15 * MM; cupB.rotation.y = Math.PI / 50; // half-tooth offset between the two cups
  const mag = new THREE.Mesh(new THREE.CylinderGeometry(14 * MM, 14 * MM, len * 0.05 * MM, 30), M.magN);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(6.35 * MM, 6.35 * MM, (len + 40) * MM, 16), M.steel); shaft.position.y = -20 * MM;
  rotor.add(cupA, cupB, mag, shaft); g.add(rotor);
  for (const y of [0.42, -0.42]) { const b = acBearings(30, 12, 9, 1); b.position.y = len * y * MM; g.add(b); }
  g.userData = { rotor, coils };
  return g;
}
/** BLDC spindle motor internals: 12-slot stator with 3-phase windings, 8-magnet rotor, hall board. Along +Y. */
function bldcGuts() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(38 * MM, 38 * MM, 70 * MM, 48, 1, true), M.steel));
  const coils = [];
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, c = new THREE.Mesh(new THREE.BoxGeometry(9 * MM, 64 * MM, 9 * MM), M.copper.clone());
    c.position.set(Math.cos(a) * 29 * MM, 0, Math.sin(a) * 29 * MM); c.rotation.y = -a; g.add(c);
    coils.push({ m: c, phase: 'UVW'[i % 3] });
  }
  const rotor = new THREE.Group();
  rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(19 * MM, 19 * MM, 62 * MM, 32), M.dark));
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2, mg = new THREE.Mesh(new THREE.BoxGeometry(5 * MM, 60 * MM, 13 * MM), i % 2 ? M.magS : M.magN);
    mg.position.set(Math.cos(a) * 21 * MM, 0, Math.sin(a) * 21 * MM); mg.rotation.y = -a; rotor.add(mg);
  }
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(7 * MM, 7 * MM, 150 * MM, 16), M.steel); shaft.position.y = -30 * MM; rotor.add(shaft);
  g.add(rotor);
  const board = new THREE.Mesh(new THREE.CylinderGeometry(30 * MM, 30 * MM, 1.6 * MM, 32, 1, false, 0, Math.PI * 0.7), M.pcb); board.position.y = 38 * MM; g.add(board);
  const halls = [];
  for (let i = 0; i < 3; i++) { const h = new THREE.Mesh(new THREE.BoxGeometry(3 * MM, 2 * MM, 3 * MM), new THREE.MeshBasicMaterial({ color: 0x223322 })); const a = i * 0.5; h.position.set(Math.cos(a) * 22 * MM, 37 * MM, Math.sin(a) * 22 * MM); g.add(h); halls.push(h); }
  g.userData = { rotor, coils, halls };
  return g;
}
/** 2-step poly-V pulley (J section, 4 ribs). */
function stepPulley(dTop, dBot) {
  const g = new THREE.Group();
  for (const [d, y] of [[dTop, 7], [dBot, -7]]) {
    const geo = new THREE.CylinderGeometry(d / 2 * MM, d / 2 * MM, 11 * MM, 64, 8), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); if (Math.hypot(x, z) > d / 2 * MM * 0.9) { const k = 1 - 0.04 * Math.abs(Math.sin(p.getY(i) / MM / 11 * Math.PI * 4)); p.setXYZ(i, x * k, p.getY(i), z * k); } }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, M.alu); m.position.y = y * MM; g.add(m);
  }
  // a keyway mark so rotation is visible
  const mark = new THREE.Mesh(new THREE.BoxGeometry(4 * MM, 26 * MM, 3 * MM), M.dark); mark.position.x = (Math.min(dTop, dBot) / 2 - 3) * MM; g.add(mark);
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(9 * MM, 9 * MM, 30 * MM, 6), M.steel));
  return g;
}
/** Open poly-V belt around two pulleys (horizontal plane): exact tangent geometry. */
function beltGeometry(c1, r1, c2, r2, w = 9.5) {
  const d = c2.clone().sub(c1), D = d.length(), ux = d.clone().normalize(), uz = new THREE.Vector3(-ux.z, 0, ux.x);
  const b = Math.asin((r1 - r2) / D), pts = [];
  const arc = (c, r, a0, a1, n) => { for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push(c.clone().addScaledVector(ux, Math.cos(a) * r).addScaledVector(uz, Math.sin(a) * r)); } };
  arc(c1, r1, Math.PI / 2 + b, 3 * Math.PI / 2 - b, 40);
  arc(c2, r2, -Math.PI / 2 - b, Math.PI / 2 + b, 40);
  pts.push(pts[0].clone());
  const pos = [], uv = [], idx = []; let s = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) s += pts[i].distanceTo(pts[i - 1]);
    pos.push(pts[i].x, pts[i].y - w / 2 * MM, pts[i].z, pts[i].x, pts[i].y + w / 2 * MM, pts[i].z);
    uv.push(s / MM / 8, 0, s / MM / 8, 1);
    if (i < pts.length - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  g.userData.length = s / MM;
  return g;
}
function limitSwitch() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(28 * MM, 16 * MM, 10 * MM), M.switch));
  const lever = new THREE.Mesh(new THREE.BoxGeometry(2 * MM, 2 * MM, 18 * MM), M.steel); lever.position.set(10 * MM, 9 * MM, 0); g.add(lever);
  const led = new THREE.Mesh(new THREE.SphereGeometry(1.6 * MM, 8, 6), new THREE.MeshBasicMaterial({ color: 0x223322 })); led.position.set(-10 * MM, 8.5 * MM, 0); g.add(led);
  g.userData = { lever, led };
  return g;
}
/** Wrap so orientation lives on the wrapper and spin (rotation.y) stays about the part's own axis. */
const spinWrap = obj => { const w = new THREE.Group(); w.add(obj); w.userData.spin = obj; return w; };
const tube = (pts, r = 2) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(16, pts.length * 12), r * MM, 6, false), M.nylon);

export function buildInternals(view) {
  const R = view.rig, parts = [];
  const add = (parent, obj, pn, name, asm, src) => {
    const grp = parent === R.X ? 'X' : parent === R.Y ? 'Y' : parent === R.Z || parent === view.spPivot ? 'Z' : '-';
    obj.traverse(o => { if (o.isMesh) { o.userData = { ...o.userData, part: `${name} · PN ${pn}`, pn, name, asm, src, mat: 'internal', grp }; o.castShadow = true; } });
    parent.add(obj); parts.push({ pn, name, asm, src, obj }); return obj;
  };
  const I = { parts, M, visible: false };
  const XY = 'X-Y axis assembly (10.3)', ZC = 'Z-axis column (10.2)', SH = 'Spindle head (10.1)', LU = 'Lubrication (10.7)';

  // X axis: screw and motor ride on the table; nut is fixed to the saddle
  const xs = spinWrap(ballscrew(430)); xs.rotation.z = -Math.PI / 2; xs.position.copy(v3(-205, 864, 147));
  I.xScrew = add(R.X, xs, '35817', 'X-axis 16 mm ballscrew', XY, 'manual 10.3 #27');
  const xn = ballNut(); xn.rotation.z = -Math.PI / 2; xn.position.copy(v3(4.5, 864, 147)); add(R.Y, xn, '35817', 'X ball nut', XY, 'manual 10.3 #27');
  const xnb = new THREE.Mesh(new THREE.BoxGeometry(40 * MM, 30 * MM, 60 * MM), M.dark); xnb.position.copy(v3(4.5, 840, 147)); add(R.Y, xnb, '35813', 'X-ballnut bracket', XY, 'manual 10.3 #22');
  const xb = acBearings(32, 12, 10, 2); xb.rotation.z = Math.PI / 2; xb.position.copy(v3(240, 864, 147)); add(R.X, xb, '35824', 'X screw support bearings (in motor assembly)', XY, 'Tormach: mount bearings are in the stepper motor assembly');
  const xmm = new THREE.Mesh(new THREE.BoxGeometry(24 * MM, 86 * MM, 86 * MM), M.alu); xmm.position.copy(v3(262, 864, 147)); add(R.X, xmm, '35812', 'X-motor mount', XY, 'manual 10.3 #21');
  const xc = spinWrap(coupling()); xc.rotation.z = Math.PI / 2; xc.position.copy(v3(250, 864, 147)); I.xCoup = add(R.X, xc, '35783', 'Coupling .5"-16 mm', XY, 'manual 10.3 #10');
  const xm = stepperGuts(); xm.rotation.z = -Math.PI / 2; xm.position.copy(v3(322, 864, 147)); I.xMotor = add(R.X, xm, '32890', 'X stepper M2 (2-phase hybrid, 1.8°)', XY, 'schematic 11.1 M2-X');
  const xg = new THREE.Mesh(new THREE.BoxGeometry(420 * MM, 8 * MM, 4 * MM), M.brass); xg.position.copy(v3(4.5, 872, 70)); add(R.X, xg, '35815', 'X-gib (tapered)', XY, 'manual 10.3 #24, adjustment 9.3.3');
  // Y axis: screw and motor fixed to the base; nut on the saddle
  const ys = spinWrap(ballscrew(330)); ys.rotation.x = Math.PI / 2; ys.position.copy(v3(4.5, 788, 15));
  I.yScrew = add(R.fixed, ys, '35818', 'Y-axis 16 mm ballscrew', XY, 'manual 10.3 #26');
  const yn = ballNut(); yn.rotation.x = Math.PI / 2; yn.position.copy(v3(4.5, 788, 147)); add(R.Y, yn, '35818', 'Y ball nut', XY, 'manual 10.3 #26');
  const ynb = new THREE.Mesh(new THREE.BoxGeometry(60 * MM, 16 * MM, 40 * MM), M.dark); ynb.position.copy(v3(4.5, 805, 147)); add(R.Y, ynb, '35814', 'Y-ballnut bracket + shim 35828', XY, 'manual 10.3 #23, #37');
  const yb = acBearings(32, 12, 10, 2); yb.rotation.x = Math.PI / 2; yb.position.copy(v3(4.5, 788, 340)); add(R.fixed, yb, '35423', 'Y screw support bearings (in motor assembly)', XY, 'Tormach knowledge base');
  const yc = spinWrap(coupling()); yc.rotation.x = Math.PI / 2; yc.position.copy(v3(4.5, 788, 352)); I.yCoup = add(R.fixed, yc, '35783', 'Coupling .5"-16 mm', XY, 'manual 10.3 #10');
  const ym = stepperGuts(); ym.rotation.x = Math.PI / 2; ym.position.copy(v3(4.5, 788, 410)); I.yMotor = add(R.fixed, ym, '35423', 'Y stepper M3 (2-phase hybrid, 1.8°)', XY, 'manual 10.3 #38, schematic M3-Y');
  const yg = new THREE.Mesh(new THREE.BoxGeometry(4 * MM, 8 * MM, 240 * MM), M.brass); yg.position.copy(v3(-98, 800, 147)); add(R.Y, yg, '35816', 'Y-gib (tapered)', XY, 'manual 10.3 #25');
  // Z axis: vertical screw in the column; nut on the Z saddle
  const zs = spinWrap(ballscrew(530)); zs.position.copy(v3(4.5, 895, 394));
  I.zScrew = add(R.fixed, zs, '35784', 'Z-axis 16 mm ballscrew', ZC, 'manual 10.2 #18');
  const zn = ballNut(); zn.position.copy(v3(4.5, 1290, 394)); add(R.Z, zn, '35784', 'Z ball nut', ZC, 'manual 10.2 #18');
  const znb = new THREE.Mesh(new THREE.BoxGeometry(50 * MM, 34 * MM, 26 * MM), M.dark); znb.position.copy(v3(4.5, 1290, 376)); add(R.Z, znb, '35792', 'Z-ballnut bracket', ZC, 'manual 10.2 #26');
  const zbump = new THREE.Mesh(new THREE.CylinderGeometry(12 * MM, 12 * MM, 12 * MM, 16), M.rubber); zbump.position.copy(v3(4.5, 905, 394)); add(R.fixed, zbump, '35785', 'Z-ballscrew bumper', ZC, 'manual 10.2 #19');
  const zmp = new THREE.Mesh(new THREE.BoxGeometry(110 * MM, 12 * MM, 100 * MM), M.alu); zmp.position.copy(v3(4.5, 1423, 394)); add(R.fixed, zmp, '35778', 'Z-motor plate', ZC, 'manual 10.2 #12');
  const zc = spinWrap(coupling()); zc.position.copy(v3(4.5, 1440, 394)); I.zCoup = add(R.fixed, zc, '35783', 'Z-coupling .5"-16 mm', ZC, 'manual 10.2 #17');
  const zm = stepperGuts(); zm.position.copy(v3(4.5, 1487, 394)); I.zMotor = add(R.fixed, zm, '32888', 'Z stepper M4 (2-phase hybrid, 1.8°)', ZC, 'manual 10.2 #16, schematic M4-Z');
  const zg = new THREE.Mesh(new THREE.BoxGeometry(4 * MM, 180 * MM, 8 * MM), M.brass); zg.position.copy(v3(-80, 1287, 345)); add(R.Z, zg, '35780', 'Z-gib (tapered) + gib screws 35781', ZC, 'manual 10.2 #14, #15');
  // limit switches 31860 (home = + end of travel) and their dogs
  const ls = (parent, pos, rot, name, asm, src) => { const s = limitSwitch(); s.position.copy(pos); s.rotation.set(...rot); return add(parent, s, '31860', name, asm, src); };
  // X homes to +X, which carries the table to the operator's left (world +x): the dog meets LS2 there
  I.LS2 = ls(R.Y, v3(130, 885, 52), [0, 0, 0], 'X limit switch LS2', XY, 'manual 10.3 #1, schematic LS2');
  const xdog = new THREE.Mesh(new THREE.BoxGeometry(14 * MM, 6 * MM, 6 * MM), M.steel); xdog.position.copy(v3(130 - 127 + 12, 880, 60)); add(R.X, xdog, '35822', 'X-switch dog', XY, 'manual 10.3 #31');
  I.LS1 = ls(R.fixed, v3(-60, 818, -15), [0, Math.PI / 2, 0], 'Y limit switch LS1', XY, 'manual 10.3 #1, schematic LS1');
  const ydog = new THREE.Mesh(new THREE.BoxGeometry(6 * MM, 6 * MM, 14 * MM), M.steel); ydog.position.copy(v3(-60, 812, -15 + 79.375 - 10)); add(R.Y, ydog, '35823', 'Y-switch dog', XY, 'manual 10.3 #32');
  I.LS3 = ls(R.fixed, v3(-62, 1405, 365), [0, 0, Math.PI / 2], 'Z upper limit switch LS3', ZC, 'manual 10.2 #1, schematic LS3');
  const zdog = new THREE.Mesh(new THREE.BoxGeometry(6 * MM, 16 * MM, 6 * MM), M.steel); zdog.position.copy(v3(-62, 1350, 365)); add(R.Z, zdog, '35786', 'Z-switch dog', ZC, 'manual 10.2 #20');

  // spindle head (10.1)
  const sp = view.spAxis, SX = sp.x / MM, SZ = sp.z / MM;
  const shaft = new THREE.Group();
  const sh = new THREE.Mesh(new THREE.CylinderGeometry(16 * MM, 16 * MM, 250 * MM, 32, 1, true), M.steel); sh.position.y = 125 * MM; shaft.add(sh);
  const r8 = new THREE.Mesh(new THREE.CylinderGeometry(12.5 * MM, 9 * MM, 40 * MM, 24, 1, true), M.dark); r8.position.y = 20 * MM; shaft.add(r8);
  shaft.position.copy(v3(0, 1182, 0));
  add(view.spPivot, shaft, '33163', 'Spindle shaft with R8 taper', SH, 'manual 10.1 #2');
  const lowB = acBearings(62, 35, 14, 2); lowB.position.copy(v3(SX, 1215, SZ)); add(R.Z, lowB, '33163', 'Spindle angular-contact bearings, lower pair', SH, 'manual 9.4');
  const upB = acBearings(55, 30, 13, 1); upB.position.copy(v3(SX, 1365, SZ)); add(R.Z, upB, '33163', 'Spindle bearing, upper', SH, 'manual 9.4');
  const db = new THREE.Mesh(new THREE.CylinderGeometry(5.5 * MM, 5.5 * MM, 270 * MM, 16), M.steel); db.position.copy(v3(0, 1325, 0)); add(view.spPivot, db, '33014', 'Drawbar 7/16"-20 UNF', SH, 'manual 10.1 #34, 4.5.3');
  const dbh = new THREE.Mesh(new THREE.CylinderGeometry(7.5 * MM, 7.5 * MM, 9 * MM, 6), M.steel); dbh.position.copy(v3(0, 1464, 0)); add(view.spPivot, dbh, '33014', 'Drawbar hex, 13 mm', SH, 'manual 4.5.1');
  const dbb = new THREE.Mesh(new THREE.CylinderGeometry(11 * MM, 11 * MM, 12 * MM, 20), M.brass); dbb.position.copy(v3(0, 1452, 0)); add(view.spPivot, dbb, '33168', 'Drawbar bushing', SH, 'manual 10.1 #35');
  const spul = stepPulley(PULLEY.HI.s, PULLEY.LO.s); spul.position.copy(v3(0, 1410, 0)); add(view.spPivot, spul, '33163', 'Spindle 2-step poly-V pulley', SH, 'DERIVED: 170J-4 belt + speed ranges');
  const MZ = SZ + PULLEY.C;
  const mguts = bldcGuts(); mguts.position.copy(v3(SX, 1490, MZ)); I.bldc = add(R.Z, mguts, '35422', 'Spindle motor M1, BLDC 0.75 hp', SH, 'manual 10.1 #15, schematic M1');
  const mshell = new THREE.Mesh(new THREE.CylinderGeometry(40 * MM, 40 * MM, 80 * MM, 40, 1, true), M.dark); mshell.position.copy(v3(SX, 1490, MZ)); add(R.Z, mshell, '35422', 'Spindle motor housing', SH, 'manual 10.1 #15');
  const mpul = stepPulley(PULLEY.HI.m, PULLEY.LO.m); mpul.position.copy(v3(SX, 1410, MZ)); I.mPulley = add(R.Z, mpul, '35744', 'Motor pulley 2-step + bushing 35756 + key 35757', SH, 'manual 10.1 #6, #19, #20');
  const pivot = new THREE.Mesh(new THREE.BoxGeometry(110 * MM, 8 * MM, 130 * MM), M.alu); pivot.position.copy(v3(SX, 1440, MZ - 20)); add(R.Z, pivot, '35743', 'Motor pivot plate', SH, 'manual 10.1 #5, 4.4.2');
  const mount = new THREE.Mesh(new THREE.BoxGeometry(120 * MM, 40 * MM, 36 * MM), M.dark); mount.position.copy(v3(SX, 1396, SZ + 52)); add(R.Z, mount, '35742', 'Spindle motor mount', SH, 'manual 10.1 #4');
  const lock = new THREE.Mesh(new THREE.BoxGeometry(30 * MM, 8 * MM, 16 * MM), M.steel); lock.position.copy(v3(SX - 42, 1440, SZ)); add(R.Z, lock, '35747', 'Spindle lock + block 35746 + spring 35753', SH, 'manual 10.1 #8, #9, #16');
  I.belts = {};
  for (const rng of ['HI', 'LO']) {
    const p = PULLEY[rng], y = rng === 'HI' ? 1417 : 1403;
    const c = document.createElement('canvas'); c.width = 64; c.height = 16; const g2 = c.getContext('2d');
    g2.fillStyle = '#121213'; g2.fillRect(0, 0, 64, 16); g2.fillStyle = '#2c2c2f'; for (let i = 0; i < 4; i++) g2.fillRect(0, i * 4 + 1, 64, 2); g2.fillStyle = '#6a6a6e'; g2.fillRect(30, 0, 3, 16);
    const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    const b = new THREE.Mesh(beltGeometry(v3(SX, y, SZ), p.s / 2 * MM, v3(SX, y, MZ), p.m / 2 * MM), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, side: THREE.DoubleSide }));
    add(R.Z, b, '35799', `Spindle belt Gates 170J-4 (${rng} pulleys)`, SH, 'manual 10.1 #36');
    I.belts[rng] = b;
  }
  I.LS5 = ls(R.Z, v3(SX - 70, 1600, 150), [0, 0, 0], 'Spindle door switch LS5', SH, 'schematic 11.1 LS5 31860');

  // lubrication (10.7): one-shot pump -> splitter -> XY manifold (saddle) and Z manifold (Z saddle)
  const pump = new THREE.Group();
  const res = new THREE.Mesh(new THREE.CylinderGeometry(22 * MM, 22 * MM, 90 * MM, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0xd9d4c4, transparent: true, opacity: 0.45, roughness: 0.15, side: THREE.DoubleSide }));
  const oil = new THREE.Mesh(new THREE.CylinderGeometry(20 * MM, 20 * MM, 60 * MM, 24), new THREE.MeshStandardMaterial({ color: 0xc88a12, roughness: 0.1 })); oil.position.y = -12 * MM;
  const plunger = new THREE.Mesh(new THREE.CylinderGeometry(4 * MM, 4 * MM, 50 * MM, 12), M.steel); plunger.position.y = 65 * MM;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(9 * MM, 16, 12), new THREE.MeshStandardMaterial({ color: 0xb11d1d, roughness: 0.4 })); knob.position.y = 92 * MM;
  pump.add(res, oil, plunger, knob); pump.position.copy(v3(-150, 860, 30));
  add(R.fixed, pump, '30722', 'One-shot lube pump (way oil)', LU, 'manual 10.7, 9.1.4');
  I.plunger = plunger; I.knob = knob; I.oil = oil;
  const split = new THREE.Mesh(new THREE.BoxGeometry(20 * MM, 14 * MM, 14 * MM), M.brass); split.position.copy(v3(-150, 800, 30)); add(R.fixed, split, '32354', 'Splitter', LU, 'manual 10.7');
  const xym = new THREE.Mesh(new THREE.BoxGeometry(70 * MM, 14 * MM, 14 * MM), M.brass); xym.position.copy(v3(-70, 830, 60)); add(R.Y, xym, '33955', 'Large XY manifold', LU, 'manual 10.7');
  const zma = new THREE.Mesh(new THREE.BoxGeometry(40 * MM, 14 * MM, 14 * MM), M.brass); zma.position.copy(v3(-75, 1220, 345)); add(R.Z, zma, 'n/a', 'Z manifold', LU, 'manual 10.7');
  I.lines = [];
  const L2 = (parent, a, b, name) => { const mid = a.clone().lerp(b, 0.5); mid.y -= 0.01; add(parent, tube([a, mid, b], 2), '31304', `4 mm nylon line to ${name}`, LU, 'manual 10.7'); I.lines.push({ parent, curve: new THREE.CatmullRomCurve3([a, mid, b]), name }); };
  L2(R.Y, v3(-90, 830, 60), v3(-150, 870, 75), 'X-slide front'); L2(R.Y, v3(-80, 830, 60), v3(-150, 870, 220), 'X-slide rear');
  L2(R.Y, v3(-70, 830, 60), v3(4.5, 840, 120), 'X ballnut'); L2(R.Y, v3(-60, 830, 60), v3(4.5, 805, 125), 'Y ballnut');
  L2(R.Y, v3(-50, 830, 60), v3(-100, 800, 200), 'Y-slide left'); L2(R.Y, v3(-40, 830, 60), v3(110, 800, 200), 'Y-slide right');
  L2(R.Z, v3(-85, 1220, 345), v3(-85, 1300, 350), 'Z-slide left'); L2(R.Z, v3(-75, 1220, 345), v3(4.5, 1285, 380), 'Z ballnut'); L2(R.Z, v3(-65, 1220, 345), v3(95, 1300, 350), 'Z-slide right');
  // flexible feeds from the fixed pump to the moving manifolds (re-routed every frame)
  I.feeds = [[R.Y, v3(-70, 830, 60), 'XY manifold feed'], [R.Z, v3(-75, 1220, 345), 'Z manifold feed']].map(([toParent, to, name]) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), M.nylon);
    mesh.userData = { part: `4 mm nylon line, ${name} · PN 31304`, pn: '31304', name, asm: LU, mat: 'internal', grp: '-' };
    R.fixed.add(mesh); parts.push({ pn: '31304', name: `4 mm nylon line, ${name}`, asm: LU, src: 'manual 10.7', obj: mesh });
    return { from: v3(-150, 800, 30), toParent, to, name, mesh, parent: R.fixed };
  });
  I.oilDrops = new THREE.InstancedMesh(new THREE.SphereGeometry(2.4 * MM, 8, 6), M.oil, 400);
  I.oilDrops.count = 0; I.oilDrops.frustumCulled = false; view.scene.add(I.oilDrops);
  I.pulses = [];
  I.pumpT = 0;

  const tmp = new THREE.Vector3(), m4 = new THREE.Matrix4();
  I.pumpOiler = () => { I.pumpT = 0.9; for (const l of [...I.feeds, ...I.lines]) for (let k = 0; k < 4; k++) I.pulses.push({ l, s: -k * 0.1 - (l.mesh ? 0 : 0.9) }); };
  I.update = (m, dt) => {
    const ang = p => (p / LEAD) * Math.PI * 2;
    I.xScrew.userData.spin.rotation.y = ang((m.phys||m.pos).x); I.yScrew.userData.spin.rotation.y = ang((m.phys||m.pos).y); I.zScrew.userData.spin.rotation.y = ang((m.phys||m.pos).z);
    for (const [mot, cp, pos, ax] of [[I.xMotor, I.xCoup, (m.phys||m.pos).x, 'x'], [I.yMotor, I.yCoup, (m.phys||m.pos).y, 'y'], [I.zMotor, I.zCoup, (m.phys||m.pos).z, 'z']]) {
      const a = ang(pos); mot.userData.rotor.rotation.y = a; cp.userData.spin.rotation.y = a;
      // 2-phase coil currents: electrical angle = 50 x mechanical (1.8° hybrid); a dead phase stays dark
      const th = a * 50, on = m.elec ? m.elec.axisPower(ax) : (m.drives ? 1 : 0);
      for (const c of mot.userData.coils) {
        let i = (c.phase === 'A' ? Math.cos(th) : Math.sin(th)) * c.sign * on;
        if (m.elec?.phaseOpen(ax, c.phase)) i = 0;
        c.m.material.emissive.setRGB(Math.max(0, i) * 0.9, 0.15 * Math.abs(i), Math.max(0, -i) * 0.9);
      }
    }
    const p = PULLEY[m.range], sAng = view.spPivot.rotation.y, slip = m.beltBroken;
    const mAng = (I.mAng = (I.mAng || 0) + (slip ? m.motorOmega || 0 : 0) * dt, slip ? I.mAng : sAng * p.s / p.m);
    I.mPulley.rotation.y = mAng; I.bldc.userData.rotor.rotation.y = mAng;
    for (const r of ['HI', 'LO']) { const b = I.belts[r]; b.visible = I.visible && m.range === r && !slip; b.material.map.offset.x = sAng * (p.s / 2) / 8; }
    const the = mAng * 4, run = m.omega > 1 || (slip && m.spinDir) ? 1 : 0;
    for (const c of I.bldc.userData.coils) { const off = { U: 0, V: 2.094, W: 4.189 }[c.phase], i = Math.sin(-the + off) * run; c.m.material.emissive.setRGB(Math.max(0, i), 0.1 * Math.abs(i), Math.max(0, -i)); }
    I.halls = [0, 1, 2].map(k => Math.sin(the + k * 2.094) > 0 ? 1 : 0);
    I.bldc.userData.halls.forEach((h, k) => h.material.color.setHex(I.halls[k] ? 0x7be495 : 0x223322));
    I.limits = { LS1: (m.phys||m.pos).y > -1, LS2: (m.phys||m.pos).x > -1, LS3: (m.phys||m.pos).z > -1, LS5: !!m.spindleDoorOpen };
    for (const [s, on] of [[I.LS1, I.limits.LS1], [I.LS2, I.limits.LS2], [I.LS3, I.limits.LS3], [I.LS5, I.limits.LS5]]) { s.userData.lever.rotation.z = on ? 0.35 : 0; s.userData.led.material.color.setHex(on ? 0xff5a47 : 0x223322); }
    for (const f of I.feeds) {
      f.mesh.visible = I.visible; if (!I.visible) continue;
      const end = f.to.clone(); f.toParent.localToWorld(end); R.fixed.worldToLocal(end);
      const mid = f.from.clone().lerp(end, 0.5); mid.y -= 0.06;
      f.curve = new THREE.CatmullRomCurve3([f.from, f.from.clone().add(new THREE.Vector3(0, 0.02, 0)), mid, end]);
      f.mesh.geometry.dispose(); f.mesh.geometry = new THREE.TubeGeometry(f.curve, 40, 2 * MM, 6, false);
    }
    if (I.pumpT > 0) { I.pumpT -= dt; const k = Math.sin(Math.min(1, (0.9 - I.pumpT) / 0.9) * Math.PI); I.plunger.position.y = (65 - 30 * k) * MM; I.knob.position.y = (92 - 30 * k) * MM; }
    I.oil.scale.y = Math.max(0.05, m.lubeTank ?? 1); I.oil.position.y = (-42 + 30 * Math.max(0.05, m.lubeTank ?? 1)) * MM;
    let n = 0;
    I.pulses = I.pulses.filter(q => q.s < 1);
    for (const q of I.pulses) {
      q.s += dt * 0.5; if (q.s < 0 || !q.l.curve) continue;
      q.l.curve.getPointAt(Math.min(1, q.s), tmp); q.l.parent.localToWorld(tmp);
      m4.makeTranslation(tmp.x, tmp.y, tmp.z); I.oilDrops.setMatrixAt(n++, m4); if (n >= 400) break;
    }
    I.oilDrops.count = I.visible ? n : 0; I.oilDrops.instanceMatrix.needsUpdate = true;
  };
  I.setVisible = v => { I.visible = v; for (const p of parts) p.obj.visible = v; };
  I.setVisible(false);
  return I;
}
