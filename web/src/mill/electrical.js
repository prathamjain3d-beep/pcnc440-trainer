// PCNC 440 electrical system: 3D cabinet, wiring and a live circuit model.
// Sources: manual UM10372 10.4 Electrical Cabinet (layout + parts list), 10.5 Connections
// (wire numbers, colours, AWG; BLDC drive terminals), 10.6 Stepper Connections
// (308-319 RED/GRN/YEL/BLU to A+/A-/B+/B-), 11.1 Electrical Schematic; Leadshine MX3660
// datasheet (20-60 VDC, 6 A peak/axis, 4 in, 4 out, 0-10 V analog out); Tormach KB
// (BLDC phase resistance 2-4 ohm, F1 6 A feeds the spindle drive).
// Component envelopes and in-cabinet positions follow the 10.4 drawing; exact
// millimetre placement inside the cabinet is APPROXIMATE (the drawing is not to scale).
import * as THREE from 'three';

const MM = 0.001;
const v3 = (x, y, z) => new THREE.Vector3(x * MM, y * MM, z * MM);
const WIRE = { 'GREEN/YELLOW': 0x3fae3f, WHITE: 0xe8e8e8, RED: 0xd2312a, BLACK: 0x1b1b1c, BLUE: 0x2a5fd2, YELLOW: 0xe7c21b, GREEN: 0x2f9a45 };

// Components (PN from 10.4 parts list). Box = [w, h, d] mm; at = centre (world mm, CAD neutral pose).
const PLATE_Z = 397;
export const COMPONENTS = [
  { id: 'FAN', pn: '35629', name: '48 VDC fan', box: [80, 80, 25], at: [-244, 1372, PLATE_Z + 13] },
  { id: 'BLDC', pn: '35621', name: 'Spindle drive (BLDC)', box: [70, 140, 60], at: [-300, 1235, PLATE_Z + 30] },
  { id: 'MX', pn: '33374', name: 'Control module Leadshine MX3660', box: [97, 150, 50], at: [-180, 1235, PLATE_Z + 25] },
  { id: 'F3', pn: '35627', name: 'Fuse 3, 2 A (E-stop / C1 coil circuit)', box: [18, 80, 58], at: [-350, 1060, PLATE_Z + 29] },
  { id: 'F1', pn: '30456', name: 'Fuse 1, 6 A (spindle drive)', box: [18, 80, 58], at: [-330, 1060, PLATE_Z + 29] },
  { id: 'F6', pn: '30455', name: 'Fuse 6, 15 A (24 V supply / drives)', box: [18, 80, 58], at: [-310, 1060, PLATE_Z + 29] },
  { id: 'C1', pn: '31659', name: 'C1 contactor', box: [45, 75, 80], at: [-268, 1060, PLATE_Z + 40] },
  { id: 'F10', pn: '37283', name: 'Fuse 10, 10 A (coolant outlet)', box: [18, 80, 58], at: [-232, 1060, PLATE_Z + 29] },
  { id: 'PS24', pn: '37153', name: '24 VDC power supply', box: [25, 90, 56], at: [-200, 1060, PLATE_Z + 28] },
  { id: 'CR', pn: '37154', name: 'Coolant relay', box: [30, 40, 30], at: [-155, 1075, PLATE_Z + 15] },
  { id: 'TB', pn: '—', name: 'Terminal block', box: [190, 34, 40], at: [-265, 965, PLATE_Z + 20] },
  { id: 'EMI', pn: '31440', name: 'EMI filter', box: [70, 40, 40], at: [-150, 918, PLATE_Z + 20] },
  { id: 'PS48', pn: '35628', name: '48 VDC power supply (inside column)', box: [50, 215, 110], at: [-58, 1060, 452] },
  { id: 'DISC', pn: '35720', name: 'Main disconnect', box: [12, 60, 60], at: [-405, 935, 468] },
  { id: 'DB25', pn: '35721', name: 'DB-25 ribbon cable to PathPilot controller', box: [10, 52, 20], at: [-402, 1043, 470] },
  { id: 'DIN', pn: '37282', name: 'DIN connector (accessory input)', box: [10, 18, 18], at: [-402, 1300, 470] },
  { id: 'OPBOX', pn: '33219 / 35980', name: 'Operator box: Start push button + E-stop', box: [70, 120, 55], at: [610, 760, -40] },
];
export const CMAP = Object.fromEntries(COMPONENTS.map(c => [c.id, c]));

// Wires (numbers / colours / AWG from 10.5 and 10.6; endpoints from 11.1).
// kind: ac | n | pe | dc48 | dc24 | sig | phU (spindle phase) | stp (stepper phase) | hall
export const WIRES = [
  { n: 'L', c: 'BLACK', awg: 14, a: 'CORD', b: 'DISC', kind: 'ac', d: 'Line in (NEMA 5-15 plug)' },
  { n: '100', c: 'WHITE', awg: 14, a: 'CORD', b: 'TB', kind: 'n', d: 'Neutral' },
  { n: 'PE', c: 'GREEN/YELLOW', awg: 14, a: 'CORD', b: 'TB', kind: 'pe', d: 'Protective earth to frame' },
  { n: '91', c: 'BLACK', awg: 14, a: 'DISC', b: 'F6', kind: 'ac', d: 'Switched line to fuse bank' },
  { n: '130', c: 'BLACK', awg: 14, a: 'F10', b: 'CR', kind: 'ac', d: 'Coolant outlet feed' },
  { n: '120', c: 'BLACK', awg: 16, a: 'F6', b: 'PS24', kind: 'ac', d: 'Line to 24 VDC and 48 VDC supplies' },
  { n: '102', c: 'RED', awg: 16, a: 'F3', b: 'OPBOX', kind: 'ac', d: 'E-stop circuit (PB1 normally closed)' },
  { n: '103', c: 'RED', awg: 16, a: 'OPBOX', b: 'C1', kind: 'ac', d: 'PB1 to Start PB2 / C1 seal-in contact' },
  { n: '104', c: 'RED', awg: 16, a: 'OPBOX', b: 'C1', kind: 'ac', d: 'Start PB2 to C1 coil' },
  { n: '140', c: 'BLACK', awg: 14, a: 'F1', b: 'C1', kind: 'ac', d: 'Spindle drive feed to C1 main contact' },
  { n: '141', c: 'BLACK', awg: 14, a: 'C1', b: 'LS5', kind: 'ac', d: 'C1 to spindle door switch' },
  { n: '142', c: 'BLACK', awg: 14, a: 'LS5', b: 'EMI', kind: 'ac', d: 'Door switch to EMI filter' },
  { n: '143', c: 'BLACK', awg: 14, a: 'EMI', b: 'BLDC', kind: 'ac', d: 'EMI filter to drive L1' },
  { n: '144', c: 'WHITE', awg: 14, a: 'EMI', b: 'BLDC', kind: 'n', d: 'EMI filter to drive L2' },
  { n: '121', c: 'BLACK', awg: 16, a: 'C1', b: 'PS48', kind: 'ac', d: 'C1 switched line to 48 VDC supply' },
  { n: '201', c: 'RED', awg: 16, a: 'PS48', b: 'MX', kind: 'dc48', d: '+48 VDC to MX3660 and fan' },
  { n: '200', c: 'BLACK', awg: 16, a: 'PS48', b: 'MX', kind: 'dc48', d: '48 VDC return' },
  { n: '201F', c: 'RED', awg: 16, a: 'MX', b: 'FAN', kind: 'dc48', d: '+48 VDC to cabinet fan' },
  { n: '331', c: 'BLUE', awg: 16, a: 'PS24', b: 'CR', kind: 'dc24', d: '+24 VDC to coolant relay coil' },
  { n: '332', c: 'BLUE', awg: 16, a: 'CR', b: 'MX', kind: 'sig', d: 'Relay coil return, switched by MX3660 output' },
  { n: '301', c: 'BLUE', awg: 16, a: 'MX', b: 'BLDC', kind: 'sig', d: '+5 V reference to drive' },
  { n: '302', c: 'BLUE', awg: 16, a: 'MX', b: 'BLDC', kind: 'sig', d: '0-5 V spindle speed command' },
  { n: '300', c: 'BLUE', awg: 16, a: 'MX', b: 'BLDC', kind: 'sig', d: 'Signal common' },
  { n: '306', c: 'BLUE', awg: 16, a: 'MX', b: 'BLDC', kind: 'sig', d: 'Drive enable (EN)' },
  { n: '400', c: 'YELLOW', awg: 16, a: 'BLDC', b: 'M1', kind: 'phU', ph: 0, d: 'Spindle motor phase U' },
  { n: '401', c: 'RED', awg: 16, a: 'BLDC', b: 'M1', kind: 'phU', ph: 1, d: 'Spindle motor phase V' },
  { n: '402', c: 'BLACK', awg: 16, a: 'BLDC', b: 'M1', kind: 'phU', ph: 2, d: 'Spindle motor phase W' },
  { n: '403', c: 'BLACK', awg: 26, a: 'M1', b: 'BLDC', kind: 'hall', d: 'Hall sensor GND' },
  { n: '404', c: 'BLUE', awg: 26, a: 'M1', b: 'BLDC', kind: 'hall', h: 0, d: 'Hall A' },
  { n: '405', c: 'GREEN', awg: 26, a: 'M1', b: 'BLDC', kind: 'hall', h: 1, d: 'Hall B' },
  { n: '406', c: 'WHITE', awg: 26, a: 'M1', b: 'BLDC', kind: 'hall', h: 2, d: 'Hall C' },
  { n: '407', c: 'RED', awg: 26, a: 'M1', b: 'BLDC', kind: 'hall', d: 'Hall +5 V' },
  ...[['x', 308], ['y', 312], ['z', 316]].flatMap(([ax, n0]) => [['RED', 'A+'], ['GREEN', 'A-'], ['YELLOW', 'B+'], ['BLUE', 'B-']].map(([c, pin], k) => ({
    n: String(n0 + k), c, awg: 16, a: 'MX', b: 'MOT' + ax.toUpperCase(), kind: 'stp', ax, pin, d: `${ax.toUpperCase()} stepper ${pin}` }))),
  { n: '163', c: 'BLUE', awg: 16, a: 'MX', b: 'LS3', kind: 'sig', d: 'Limit chain: MX3660 IN1 to Z upper LS3' },
  { n: '164', c: 'BLUE', awg: 16, a: 'LS3', b: 'LS2', kind: 'sig', d: 'Limit chain: LS3 to X limit LS2' },
  { n: '165', c: 'BLUE', awg: 16, a: 'LS2', b: 'LS1', kind: 'sig', d: 'Limit chain: LS2 to Y limit LS1' },
  { n: '166', c: 'BLUE', awg: 16, a: 'LS1', b: 'MX', kind: 'sig', d: 'Limit chain return to MX3660' },
  { n: 'J10', c: 'BLACK', awg: 28, a: 'MX', b: 'DB25', kind: 'sig', d: 'DB-25 ribbon to PathPilot controller (step/dir/IO)' },
];

export const FAULTS = [
  { id: 'F1', label: 'Fuse F1 (6 A) blown', symptom: 'Spindle will not turn. Drive has no L1/L2 power. Axes still work.' },
  { id: 'F3', label: 'Fuse F3 (2 A) blown', symptom: 'Start button does nothing: the E-stop / C1 coil circuit is dead.' },
  { id: 'F6', label: 'Fuse F6 (15 A) blown', symptom: 'No 24 V or 48 V: no drives, no Machine OK, Reset cannot clear.' },
  { id: 'F10', label: 'Fuse F10 (10 A) blown', symptom: 'Coolant command is accepted but the pump outlet stays dead.' },
  { id: 'DB25', label: 'DB-25 cable unplugged', symptom: 'Reset fails: PathPilot cannot talk to the MX3660.' },
  { id: 'LSW', label: 'Limit-switch chain wire 165 broken', symptom: 'Limit alarm as soon as drives power up (NC chain reads open).' },
  { id: 'P309', label: 'X stepper wire 309 (A-) open', symptom: 'DRO counts X, but the table does not move: open-loop steppers lose position silently.' },
  { id: 'H405', label: 'Hall sensor B (wire 405) failed', symptom: 'Drive cannot commutate: spindle twitches and never reaches speed.' },
  { id: 'DOOR', label: 'Spindle belt-cover door open (LS5)', symptom: 'Spindle drive is cut off by the door switch until the cover is closed.' },
  { id: 'BELT', label: 'Spindle belt broken', symptom: 'Motor runs, spindle does not. RPM readout is the commanded value only.' },
  { id: 'FAN', label: 'Cabinet fan stalled', symptom: 'Drive temperature climbs; the cabinet runs hot.' },
];

export class Electrical {
  constructor() { this.faults = new Set(); this.st = {}; this.wireState = {}; this.c1 = false; }
  has(f) { return this.faults.has(f); }
  /** Evaluate the circuit from machine state. Called every frame before machine.step. */
  evaluate(m) {
    const F = f => !this.has(f);
    const ac = m.disconnect;
    const s = this.st;
    s.ac = ac; s.f1 = ac && F('F1'); s.f3 = ac && F('F3'); s.f6 = ac && F('F6'); s.f10 = ac && F('F10');
    s.v24 = s.f6;
    // E-stop (PB1, NC) / Start (PB2, NO) / C1 seal-in: C1 is the machine's "drives on"
    s.c1 = s.f3 && !m.estop && m.drives;
    s.v48 = s.c1 && s.f6;
    s.mx = s.v48;                         // MX3660 logic powered from 48 V
    s.comm = s.mx && F('DB25');
    s.limitOpen = this.has('LSW');
    s.bldcPower = s.f1 && s.c1 && F('DOOR');
    s.spindleEn = s.bldcPower && m.spinDir !== 0 && s.comm;
    s.halls = F('H405');
    s.coolOut = s.f10 && s.v24 && m.coolant && s.comm;
    return s;
  }
  axisPower(ax) { return this.st.v48 ? 1 : 0; }
  phaseOpen(ax, phase) { return ax === 'x' && phase === 'A' && this.has('P309'); }
  axisStalled(ax) { return ax === 'x' && this.has('P309'); }

  /** Live electrical quantities for each wire (volts, amps). Currents ASSUMED from loads. */
  update(m, dt) {
    const s = this.st, W = this.wireState, t = (this.t = (this.t || 0) + dt);
    const Pm = m.spinDir && s.bldcPower ? (m.load.Pc + m.load.rub) / 0.8 + 25 * (m.omega / 1047) : 0;
    const P48 = s.v48 ? 3 * 9 + Object.values(m.vel).reduce((a, v) => a + Math.abs(v) / 3429 * 20, 0) + (this.has('FAN') ? 0 : 3) : 0;
    const P24 = s.v24 ? 4 + (s.coolOut ? 2 : 0) : 0;
    const Iline = (Pm + P48 / 0.88 + P24 / 0.85) / 115;
    const iBLDC = Pm / 115;
    const phI = Pm > 0 ? (Pm / (1.73 * 80 * 0.9)) : 0;
    const th = (this.the || 0);
    for (const w of WIRES) {
      let v = 0, i = 0, on = false;
      switch (w.kind) {
        case 'ac': case 'n': {
          const live = { L: s.ac !== undefined, 91: s.ac, 130: s.f10, 120: s.f6, 121: s.c1 && s.f6, 102: s.f3, 103: s.f3 && !m.estop, 104: s.f3 && !m.estop && s.c1, 140: s.f1, 141: s.f1 && s.c1, 142: s.f1 && s.c1 && !this.has('DOOR'), 143: s.bldcPower, 144: s.bldcPower, 100: s.ac }[w.n];
          on = !!live && (w.n !== 'L' || true); v = on ? 115 : 0;
          i = !on ? 0 : w.n === 'L' || w.n === '91' || w.n === '100' ? Iline : w.n === '143' || w.n === '144' || w.n === '140' || w.n === '141' || w.n === '142' ? iBLDC : w.n === '120' ? (P48 + P24) / 115 : w.n === '130' ? (s.coolOut ? 0.9 : 0) : 0.05;
          if (w.n === 'L') { on = true; v = 115; }
          break;
        }
        case 'pe': on = false; break;
        case 'dc48': on = s.v48 && !(w.n === '201F' && this.has('FAN')); v = on ? 48 : 0; i = on ? (w.n === '201F' ? 0.06 : P48 / 48) : 0; break;
        case 'dc24': on = s.v24; v = on ? 24 : 0; i = s.coolOut ? 0.08 : 0; break;
        case 'sig':
          if (['163', '164', '165', '166'].includes(w.n)) { on = s.mx && !(w.n === '165' && this.has('LSW')); v = on ? 24 : 0; }
          else if (w.n === '302') { on = s.spindleEn; v = on ? 5 * m.clampedRpm() / 10000 * (m.range === 'LO' ? 10000 / 4500 : 1) : 0; }
          else if (w.n === '306') { on = s.spindleEn; v = on ? 5 : 0; }
          else if (w.n === 'J10') { on = s.comm; v = on ? 5 : 0; }
          else if (w.n === '332') { on = s.coolOut; v = on ? 24 : 0; }
          else { on = s.mx; v = on ? 5 : 0; }
          break;
        case 'phU': on = Pm > 0 && s.halls; i = on ? phI * Math.abs(Math.sin(th + w.ph * 2.094)) * 1.41 : 0; v = on ? 80 : 0; break;
        case 'hall': on = s.bldcPower; v = on ? (w.h !== undefined ? ((Math.sin(th + w.h * 2.094) > 0 && !(w.h === 1 && this.has('H405'))) ? 5 : 0) : 5) : 0; break;
        case 'stp': {
          const pos = (m.phys || m.pos)[w.ax], ang = pos / 5 * Math.PI * 2 * 50; // electrical angle (ASSUMED 5 mm lead, 1.8° motor)
          on = s.v48 && !(w.n === '309' && this.has('P309'));
          const ph = w.pin[0] === 'A' ? Math.cos(ang) : Math.sin(ang), sign = w.pin[1] === '+' ? 1 : -1;
          i = on ? 4.2 * ph * sign : 0; v = on ? 48 * Math.sign(ph * sign) : 0; // ASSUMED 4.2 A peak setting (MX3660 max 6 A)
          break;
        }
      }
      W[w.n] = { on, v, i, kind: w.kind };
    }
    this.the = th + (m.motorOmega ?? m.omega) * dt * 4;
    this.lineCurrent = Iline;
  }
}

/** Build the 3D cabinet: components, terminal-to-terminal wires, conduits to the motors. */
export function buildCabinet(view, elec) {
  const R = view.rig, grp = new THREE.Group(), parts = [];
  R.fixed.add(grp);
  const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, metalness: 0.2, ...o });
  const look = { BLDC: mat(0x2b2d31), MX: mat(0x1f2a44), PS48: mat(0x9aa0a6, { metalness: 0.8 }), PS24: mat(0x9aa0a6, { metalness: 0.8 }), C1: mat(0xdedede), CR: mat(0x2a6ad1), TB: mat(0x9a9a9a), EMI: mat(0x707478, { metalness: 0.7 }), FAN: mat(0x1a1a1a), DISC: mat(0xf1c232), DB25: mat(0x777777), DIN: mat(0x333333), OPBOX: mat(0xbfc3c6), F1: mat(0x2d2d2d), F3: mat(0x2d2d2d), F6: mat(0x2d2d2d), F10: mat(0x2d2d2d) };
  const term = {};
  for (const c of COMPONENTS) {
    const g = new THREE.Group(); g.position.copy(v3(...c.at));
    const box = new THREE.Mesh(new THREE.BoxGeometry(...c.box.map(x => x * MM)), look[c.id] || mat(0x555555));
    box.castShadow = true; g.add(box);
    // labelled face plate
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const x = cv.getContext('2d');
    x.fillStyle = '#0e0f10'; x.fillRect(0, 0, 256, 128); x.fillStyle = '#d6ef6c'; x.font = 'bold 34px sans-serif'; x.fillText(c.id, 12, 46);
    x.fillStyle = '#cfcfcf'; x.font = '20px sans-serif'; x.fillText('PN ' + c.pn, 12, 82); x.fillText(c.name.slice(0, 22), 12, 110);
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(c.box[0], 60) * MM, Math.min(c.box[0], 60) * 0.5 * MM), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv) }));
    if (c.id === 'DISC' || c.id === 'DB25' || c.id === 'DIN') { lab.rotation.y = -Math.PI / 2; lab.position.x = -(c.box[0] / 2 + 0.5) * MM; }
    else if (c.id === 'OPBOX') { lab.rotation.y = Math.PI; lab.position.z = -(c.box[2] / 2 + 0.5) * MM; }
    else lab.position.z = (c.box[2] / 2 + 0.5) * MM;
    g.add(lab);
    if (c.id === 'FAN') { const bl = new THREE.Mesh(new THREE.CylinderGeometry(36 * MM, 36 * MM, 4 * MM, 7), mat(0x333333)); bl.rotation.x = Math.PI / 2; bl.position.z = 14 * MM; g.add(bl); g.userData.blades = bl; }
    if (c.id === 'DISC') { const h = new THREE.Mesh(new THREE.BoxGeometry(14 * MM, 50 * MM, 10 * MM), mat(0xc7261b)); h.position.x = -12 * MM; g.add(h); g.userData.handle = h; }
    if (c.id === 'OPBOX') {
      const es = new THREE.Mesh(new THREE.CylinderGeometry(20 * MM, 20 * MM, 14 * MM, 24), mat(0xd1261b)); es.rotation.x = Math.PI / 2; es.position.set(0, -20 * MM, -34 * MM); g.add(es); g.userData.estop = es;
      const st = new THREE.Mesh(new THREE.CylinderGeometry(12 * MM, 12 * MM, 10 * MM, 20), mat(0x3fb950, { emissive: 0x000000 })); st.rotation.x = Math.PI / 2; st.position.set(0, 30 * MM, -32 * MM); g.add(st); g.userData.start = st;
    }
    if (['F1', 'F3', 'F6', 'F10'].includes(c.id)) { const led = new THREE.Mesh(new THREE.SphereGeometry(2.5 * MM, 8, 6), new THREE.MeshBasicMaterial({ color: 0x223322 })); led.position.set(0, 30 * MM, 30 * MM); g.add(led); g.userData.led = led; }
    if (['PS24', 'PS48', 'MX', 'BLDC'].includes(c.id)) { const led = new THREE.Mesh(new THREE.SphereGeometry(2.5 * MM, 8, 6), new THREE.MeshBasicMaterial({ color: 0x223322 })); led.position.set(-c.box[0] / 2 * MM + 8 * MM, c.box[1] / 2 * MM - 8 * MM, c.box[2] / 2 * MM + 1 * MM); g.add(led); g.userData.led = led; }
    g.traverse(o => { if (o.isMesh) o.userData = { ...o.userData, part: `${c.name} · PN ${c.pn}`, pn: c.pn, name: c.name, asm: 'Electrical cabinet (10.4)', src: 'manual 10.4', mat: 'internal', grp: '-', comp: c.id }; });
    grp.add(g); parts.push({ pn: c.pn, name: c.name, asm: 'Electrical cabinet (10.4)', src: 'manual 10.4', obj: g, comp: c.id });
    term[c.id] = g;
  }
  // terminal anchor points: component face toward the wiring duct
  const anchor = (id, k, n) => {
    const c = CMAP[id];
    if (!c) return null;
    const p = v3(...c.at);
    if (id === 'DISC' || id === 'DB25' || id === 'DIN') return p.add(v3(c.box[0] / 2 + 4, (k - n / 2) * 2, 0));
    return p.add(v3((k - n / 2) * Math.min(6, c.box[0] / (n + 1)), -c.box[1] / 2 + 6, c.box[2] / 2 - 4));
  };
  const ends = {
    MOTX: [R.X, v3(322, 905, 147)], MOTY: [R.fixed, v3(4.5, 830, 410)], MOTZ: [R.fixed, v3(4.5, 1540, 394)],
    M1: [R.Z, v3(view.spAxis.x / MM, 1540, view.spAxis.z / MM + 100)], LS1: [R.fixed, v3(-60, 818, -15)], LS2: [R.Y, v3(-130, 885, 52)],
    LS3: [R.fixed, v3(-62, 1405, 365)], LS5: [R.Z, v3(view.spAxis.x / MM - 70, 1600, 150)], CORD: [R.fixed, v3(-286, 860, 470)],
  };
  // wires inside the cabinet: grouped per wire with a slight fan-out so each is distinct
  const wires = [];
  const counts = {};
  const dyn = [];
  WIRES.forEach((w, idx) => {
    const k = (counts[w.a + w.b] = (counts[w.a + w.b] || 0) + 1);
    const col = WIRE[w.c] ?? 0x888888;
    const m = new THREE.MeshStandardMaterial({ color: col, roughness: 0.55, emissive: 0x000000 });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
    mesh.userData = { part: `Wire ${w.n} · ${w.c} ${w.awg} AWG · ${w.d}`, pn: 'wire ' + w.n, name: `Wire ${w.n}`, asm: 'Wiring (10.5 / 10.6 / 11.1)', src: 'manual 10.5, 10.6, 11.1', mat: 'internal', grp: '-', wire: w.n };
    grp.add(mesh);
    const outside = ends[w.a] || ends[w.b];
    const rec = { w, mesh, k, idx, outside };
    wires.push(rec);
    parts.push({ pn: 'wire ' + w.n, name: `Wire ${w.n} (${w.c} ${w.awg} AWG): ${w.d}`, asm: 'Wiring (10.5 / 10.6 / 11.1)', src: 'manual 10.5', obj: mesh });
    if (outside) dyn.push(rec); else route(rec);
  });
  function pointFor(id, k) {
    if (ends[id]) { const [par, p] = ends[id]; const q = p.clone(); par.localToWorld(q); R.fixed.worldToLocal(q); return q; }
    return anchor(id, k, 6) || v3(-250, 1000, 450);
  }
  function route(rec, cheap) {
    const { w, k } = rec, r = (w.awg >= 26 ? 0.5 : w.awg >= 16 ? 0.9 : 1.2) * MM;
    const a = pointFor(w.a, k), b = pointFor(w.b, k + 2);
    const duct = (p, off) => new THREE.Vector3(Math.max(-0.39, Math.min(-0.095, p.x)), p.y, (PLATE_Z + 62 + off) * MM);
    const off = (rec.idx % 9) * 1.6;
    const pts = [a, duct(a, off)];
    if (rec.outside) {
      // leave the cabinet bottom through the conduit gland, then run to the device
      pts.push(new THREE.Vector3(-0.286, 0.86, 0.47 + off * MM), new THREE.Vector3(-0.2, 0.74, 0.5));
      const mid = new THREE.Vector3((-0.2 + b.x) / 2, Math.min(0.74, b.y) - 0.05, (0.5 + b.z) / 2);
      pts.push(mid, b);
    } else pts.push(duct(b, off), b);
    rec.mesh.geometry.dispose();
    rec.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), cheap ? 30 : 60, r, 5, false);
  }
  // flex conduits (16 mm, PN 30627) bundling the external runs
  const conduitMat = new THREE.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.7, metalness: 0.4 });
  const conduits = ['MOTX', 'MOTY', 'MOTZ', 'M1', 'LS2', 'OPBOX'].map(id => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), conduitMat);
    mesh.userData = { part: `16 mm flex conduit to ${id} · PN 30627`, pn: '30627', name: '16 mm flex conduit', asm: 'Electrical cabinet (10.4)', src: 'manual 10.4 footnote 1', mat: 'internal', grp: '-' };
    grp.add(mesh); parts.push({ pn: '30627', name: `16 mm flex conduit to ${id}`, asm: 'Electrical cabinet (10.4)', src: 'manual 10.4', obj: mesh });
    return { id, mesh };
  });
  const E = { parts, group: grp, wires, conduits, term };
  let tick = 0;
  E.update = (m, dt) => {
    if (!grp.visible) return;
    tick += dt;
    const s = elec.st, W = elec.wireState;
    // moving endpoints: re-route wires to moving parts (cheap) a few times a second
    if (tick > 0.12) {
      tick = 0;
      for (const rec of dyn) route(rec, true);
      for (const c of conduits) {
        const b = c.id === 'OPBOX' ? v3(...CMAP.OPBOX.at) : pointFor(c.id, 0);
        const pts = [new THREE.Vector3(-0.286, 0.86, 0.47), new THREE.Vector3(-0.2, 0.74, 0.5), new THREE.Vector3((-0.2 + b.x) / 2, Math.min(0.74, b.y) - 0.05, (0.5 + b.z) / 2), b];
        c.mesh.geometry.dispose(); c.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 8 * MM, 8, false);
      }
    }
    // live glow: energized wires emit by kind and current
    const glow = { ac: [1, 0.55, 0.1], n: [0.4, 0.4, 0.45], dc48: [1, 0.2, 0.15], dc24: [0.6, 0.9, 0.2], sig: [0.3, 0.9, 1], phU: [1, 0.5, 0.1], stp: [0.9, 0.3, 1], hall: [0.3, 1, 0.5] };
    for (const rec of wires) {
      const ws = W[rec.w.n]; if (!ws) continue;
      const g = glow[rec.w.kind] || [0, 0, 0];
      const k = ws.on ? Math.min(1, 0.25 + Math.abs(ws.i) * 0.25 + (rec.w.kind === 'sig' || rec.w.kind === 'hall' ? (ws.v > 0.5 ? 0.6 : 0) : 0)) : 0;
      rec.mesh.material.emissive.setRGB(g[0] * k, g[1] * k, g[2] * k);
    }
    const led = (id, on, col = 0x7be495) => E.term[id]?.userData.led?.material.color.setHex(on ? col : 0x223322);
    led('F1', s.f1); led('F3', s.f3); led('F6', s.f6); led('F10', s.f10);
    led('PS24', s.v24); led('PS48', s.v48); led('MX', s.comm, 0x7be495); led('BLDC', s.bldcPower);
    for (const f of ['F1', 'F3', 'F6', 'F10']) if (elec.has(f)) E.term[f].userData.led.material.color.setHex(0xff2a1a);
    const fan = E.term.FAN.userData.blades; if (s.v48 && !elec.has('FAN')) fan.rotation.y += dt * 60;
    E.term.DISC.userData.handle.rotation.x = m.disconnect ? 0 : Math.PI / 2;
    E.term.OPBOX.userData.estop.position.z = (m.estop ? -30 : -36) * MM;
    E.term.OPBOX.userData.start.material.emissive.setHex(m.drives ? 0x1f8a3a : 0x000000);
  };
  E.setVisible = v => { grp.visible = v; };
  E.setVisible(false);
  return E;
}

// ------------------------------------------------------------------ 2D live schematic (SVG)
// Topology follows the manual's 11.1 schematic; layout is redrawn for screen.
const SCH = {
  nodes: {
    CORD: [20, 60, 70, 40, 'NEMA 5-15 plug'], DISC: [130, 60, 70, 40, 'Main disconnect'],
    F10: [250, 20, 52, 28, 'F10 10A'], F6: [250, 70, 52, 28, 'F6 15A'], F3: [250, 120, 52, 28, 'F3 2A'], F1: [250, 170, 52, 28, 'F1 6A'],
    CR: [360, 10, 80, 40, 'Coolant relay'], OUT: [480, 10, 80, 40, 'Coolant outlet'],
    PS24: [360, 64, 80, 40, '24 VDC'], OPBOX: [360, 116, 110, 44, 'E-stop PB1 / Start PB2'], C1: [510, 118, 60, 40, 'C1'],
    LS5: [360, 176, 80, 36, 'Door sw LS5'], EMI: [470, 176, 70, 36, 'EMI filter'], BLDC: [600, 170, 90, 56, 'BLDC drive'], M1: [730, 176, 70, 44, 'Spindle M1'],
    PS48: [600, 92, 90, 40, '48 VDC'], MX: [740, 40, 110, 100, 'MX3660'], FAN: [600, 30, 60, 30, 'Fan'],
    MX_: [880, 20, 60, 30, 'X M2'], MY: [880, 58, 60, 30, 'Y M3'], MZ: [880, 96, 60, 30, 'Z M4'], DB25: [880, 140, 70, 30, 'DB-25 → PC'],
    LS: [880, 186, 90, 40, 'LS3·LS2·LS1'],
  },
  links: [
    ['L', 'CORD', 'DISC'], ['91', 'DISC', 'F10'], ['91', 'DISC', 'F6'], ['91', 'DISC', 'F3'], ['91', 'DISC', 'F1'],
    ['130', 'F10', 'CR'], ['131', 'CR', 'OUT'], ['120', 'F6', 'PS24'], ['102', 'F3', 'OPBOX'], ['104', 'OPBOX', 'C1'],
    ['121', 'C1', 'PS48'], ['140', 'F1', 'C1'], ['141', 'C1', 'LS5'], ['142', 'LS5', 'EMI'], ['143', 'EMI', 'BLDC'],
    ['400', 'BLDC', 'M1'], ['404', 'M1', 'BLDC'], ['201', 'PS48', 'MX'], ['201F', 'PS48', 'FAN'], ['302', 'MX', 'BLDC'], ['306', 'MX', 'BLDC'],
    ['308', 'MX', 'MX_'], ['312', 'MX', 'MY'], ['316', 'MX', 'MZ'], ['J10', 'MX', 'DB25'], ['163', 'MX', 'LS'], ['331', 'PS24', 'CR'],
  ],
};
export function buildSchematic(svg, elec, onPick) {
  const NS = 'http://www.w3.org/2000/svg';
  svg.setAttribute('viewBox', '0 0 980 240');
  svg.innerHTML = '';
  const mk = (tag, at) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); svg.appendChild(e); return e; };
  const ctr = id => { const n = SCH.nodes[id]; return [n[0] + n[2] / 2, n[1] + n[3] / 2]; };
  const paths = [];
  for (const [w, a, b] of SCH.links) {
    const [x1, y1] = ctr(a), [x2, y2] = ctr(b), xm = (x1 + x2) / 2;
    const p = mk('path', { d: `M${x1},${y1} H${xm} V${y2} H${x2}`, class: 'sw', 'data-w': w });
    const meta = WIRES.find(q => q.n === w) || { n: w, c: '', awg: '', d: w === '131' ? 'Switched coolant outlet' : '' };
    const t = document.createElementNS(NS, 'title'); p.appendChild(t);
    paths.push({ p, w, t, meta });
  }
  const boxes = {};
  for (const [id, n] of Object.entries(SCH.nodes)) {
    const g = mk('g', { class: 'sn', 'data-id': id });
    const r = document.createElementNS(NS, 'rect'); Object.entries({ x: n[0], y: n[1], width: n[2], height: n[3], rx: 6 }).forEach(([k, v]) => r.setAttribute(k, v)); g.appendChild(r);
    const tx = document.createElementNS(NS, 'text'); tx.setAttribute('x', n[0] + 6); tx.setAttribute('y', n[1] + 16); tx.textContent = n[4]; g.appendChild(tx);
    const st = document.createElementNS(NS, 'text'); st.setAttribute('x', n[0] + 6); st.setAttribute('y', n[1] + n[3] - 6); st.setAttribute('class', 'sv'); g.appendChild(st);
    g.onclick = () => onPick?.(id === 'MX_' ? 'MX' : id);
    boxes[id] = { r, st };
  }
  return {
    update(m) {
      const W = elec.wireState, s = elec.st;
      for (const q of paths) {
        const ws = q.w === '131' ? { on: s.coolOut, v: s.coolOut ? 115 : 0, i: s.coolOut ? 0.9 : 0, kind: 'ac' } : W[q.w] || { on: false, v: 0, i: 0, kind: 'ac' };
        q.p.setAttribute('class', 'sw ' + (ws.on ? 'on ' + ws.kind : 'off'));
        q.t.textContent = `Wire ${q.meta.n} ${q.meta.c} ${q.meta.awg ? q.meta.awg + ' AWG' : ''}\n${q.meta.d}\n${ws.on ? `${Math.abs(ws.v).toFixed(ws.v < 10 ? 2 : 0)} V · ${Math.abs(ws.i).toFixed(2)} A` : 'dead'}`;
      }
      const val = {
        DISC: m.disconnect ? 'ON' : 'OFF', F1: elec.has('F1') ? 'BLOWN' : 'ok', F3: elec.has('F3') ? 'BLOWN' : 'ok', F6: elec.has('F6') ? 'BLOWN' : 'ok', F10: elec.has('F10') ? 'BLOWN' : 'ok',
        PS24: s.v24 ? '24.0 V' : '0 V', PS48: s.v48 ? '48.0 V' : '0 V', C1: s.c1 ? 'pulled in' : 'open', OPBOX: m.estop ? 'E-stop IN' : 'released',
        LS5: elec.has('DOOR') ? 'OPEN' : 'closed', BLDC: s.bldcPower ? `${Math.round(m.omega * 30 / Math.PI)} rpm` : 'no power', MX: s.comm ? 'comm OK' : s.mx ? 'NO COMM' : 'off',
        M1: m.spinDir && s.bldcPower ? `${(m.load.Pc + m.load.rub).toFixed(0)} W` : '', CR: s.coolOut ? 'ON' : 'off', LS: s.limitOpen ? 'OPEN' : (elec.limits || []).join(' ') || 'closed',
        DB25: elec.has('DB25') ? 'UNPLUGGED' : 'ok', FAN: s.v48 && !elec.has('FAN') ? 'spinning' : 'stopped', CORD: `${(elec.lineCurrent || 0).toFixed(2)} A`,
      };
      for (const [id, b] of Object.entries(boxes)) { b.st.textContent = val[id] ?? ''; b.r.setAttribute('class', /BLOWN|OPEN|NO COMM|UNPLUGGED/.test(val[id] || '') ? 'bad' : ''); }
    },
  };
}
