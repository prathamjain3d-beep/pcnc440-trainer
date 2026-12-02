// Training guides: minimal motion graphics that point at the real thing in 3D.
//  - screen-space target marker (pulsing dot) + leader line + short label
//  - animated 3D arrows riding on the table / head showing which way the iron moves
//  - helpers on the work: paper under the nose/tip, Z0 plane, centre crosshair, spindle rotation ring
//  - auto-framing when a step's target is off-screen
import * as THREE from 'three';

const MM = 0.001;
const LIME = new THREE.Color(0xd6ef6c), RED = new THREE.Color(0xff5a47);

// per lesson (by title), per step
export const GUIDES = {
  'Meet the PCNC 440': [
    { t: 'table', label: 'Table · X axis', arrows: ['x+', 'x-'] },
    { t: 'head', label: 'Head · Z axis', arrows: ['z+', 'z-'] },
    { t: 'cabinet', label: 'Electrical cabinet' }, null, null,
  ],
  'Power on': [{ t: 'disconnect', label: 'Main disconnect · cabinet side' }, null, null, null],
  'Reference the mill': [
    { t: 'head', label: 'Z homes first: up, away from the work', arrows: ['z+'] },
    { t: 'table', label: 'X and Y run to their limit switches', arrows: ['x+', 'y+'] },
  ],
  'Jog the axes': [
    { t: 'table', label: 'X+ · watch the table, not the tool', arrows: ['x+'] },
    { t: 'table', label: 'Y+ · the table comes toward you', arrows: ['y+'] },
    { t: 'nose', label: 'Z− · the spindle comes down', arrows: ['z-'] },
    { t: 'nose', label: '.001 in per tap' },
  ],
  'Run the spindle': [null, { t: 'nose', label: 'FWD · clockwise from above', spin: true }, { t: 'nose', label: 'Wait for it to stop' }],
  'Set the work offset': [
    null,
    { t: 'stockTop', label: 'Nose down onto the paper', paper: true, arrows: ['z-'] },
    { t: 'stockTop', label: 'Z0 = top of the block', z0: true },
    { t: 'stockTop', label: 'Centre of the block', cross: true },
  ],
  'Measure tool lengths': [
    { t: 'nose', label: 'Tool 1 · 3/8 in end mill' },
    { t: 'tip', label: 'Tip onto the paper', paper: true, arrows: ['z-'] },
    { t: 'tip', label: 'Length = spindle nose to tip' },
    { t: 'tip', label: 'Now Tool 2, same way' },
  ],
  'Make your first part': [
    null, { t: 'nose', label: 'Spindle starts' },
    { t: 'tip', label: 'Z should read ~0.1 at 0.1 in above the block', z0: true },
    { t: 'nose', label: 'Insert Tool 2, then Cycle start' },
    { t: 'tip', label: 'Chips and heat build here' },
  ],
  'Feeds, speeds and heat': [
    { t: 'tip', label: 'Heat comes from the cut' }, { t: 'tip', label: 'Load rises with feed' },
    { t: 'nozzle', label: 'Flood coolant' }, null,
  ],
  'Stop a crash': [
    { t: 'tip', label: 'This path dives into the vise', danger: true },
    { t: 'tip', label: 'E-STOP before contact', danger: true }, null,
    { t: 'tip', label: 'Measure Tool 1 properly' },
  ],
  "Spindle won't turn": [
    { t: 'nose', label: 'Commanded, but not turning' }, null,
    { t: 'F1', label: 'Trace the spindle supply here' }, null,
    { t: 'F1', label: 'Replace with a 6 A fuse' }, { t: 'nose', label: 'Spinning again?', spin: true },
  ],
};

function arrowMesh(len, color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthTest: false });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, len, 8), mat); shaft.position.y = len / 2; g.add(shaft);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.022, 16), mat); head.position.y = len + 0.011; g.add(head);
  const chev = [];
  for (let i = 0; i < 3; i++) { const c = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.012, 12), mat.clone()); g.add(c); chev.push(c); }
  g.userData = { chev, len, mats: [mat, ...chev.map(c => c.material)] };
  g.traverse(o => { o.renderOrder = 20; });
  return g;
}

export function createGuides(view, m, rootEl) {
  const ov = document.createElement('div'); ov.className = 'guide'; ov.hidden = true;
  ov.innerHTML = '<svg class="gline"><line/></svg><div class="gdot"><i></i><i></i></div><div class="glabel"></div>';
  rootEl.appendChild(ov);
  const line = ov.querySelector('line'), dot = ov.querySelector('.gdot'), lab = ov.querySelector('.glabel');
  const arrows = { 'x+': arrowMesh(0.12, LIME), 'x-': arrowMesh(0.12, LIME), 'y+': arrowMesh(0.1, LIME), 'z+': arrowMesh(0.12, LIME), 'z-': arrowMesh(0.12, LIME) };
  const ringMat = new THREE.MeshBasicMaterial({ color: LIME, transparent: true, opacity: 0.85, depthTest: false });
  const spin = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0016, 6, 64, Math.PI * 1.6), ringMat);
  const spinHead = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.014, 12), ringMat); spin.add(spinHead);
  spinHead.position.set(Math.cos(Math.PI * 1.6) * 0.045, Math.sin(Math.PI * 1.6) * 0.045, 0); spinHead.rotation.z = Math.PI * 1.6;
  spin.renderOrder = 20;
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.05), new THREE.MeshStandardMaterial({ color: 0xf6f4ee, roughness: 0.9, side: THREE.DoubleSide }));
  paper.rotation.x = -Math.PI / 2;
  const z0 = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.12), new THREE.MeshBasicMaterial({ color: LIME, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
  z0.rotation.x = -Math.PI / 2;
  z0.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.16, 0.12)), new THREE.LineBasicMaterial({ color: LIME, transparent: true, opacity: 0.8 })));
  const cross = new THREE.Group();
  { const lm = new THREE.LineBasicMaterial({ color: LIME, transparent: true, opacity: 0.9, depthTest: false });
    const seg = (a, b) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), lm); l.renderOrder = 20; cross.add(l); };
    seg(new THREE.Vector3(-0.06, 0, 0), new THREE.Vector3(0.06, 0, 0)); seg(new THREE.Vector3(0, 0, -0.045), new THREE.Vector3(0, 0, 0.045));
    const c = new THREE.Mesh(new THREE.RingGeometry(0.009, 0.011, 40), new THREE.MeshBasicMaterial({ color: LIME, depthTest: false, side: THREE.DoubleSide })); c.rotation.x = -Math.PI / 2; c.renderOrder = 20; cross.add(c); }
  const helpers = [...Object.values(arrows), spin, paper, z0, cross];

  const noseW = () => { const p = view.spPivot.getWorldPosition(new THREE.Vector3()); p.y = view.spAxis.y + view.rig.Z.position.y; return p; };
  const T = {
    table: () => view.tableToWorld(0, 26.5, 0),
    head: () => noseW().add(new THREE.Vector3(0, 0.12, 0)),
    nose: () => noseW(),
    tip: () => { if (!m.tool) return noseW(); const t = m.tipTable(); return view.tableToWorld(t[0], t[1], t[2]); },
    stockTop: () => view.tableToWorld(0, 26.5, m.stock.top),
    cabinet: () => new THREE.Vector3(-0.24, 1.17, 0.47),
    disconnect: () => new THREE.Vector3(-0.405, 0.935, 0.468),
    F1: () => new THREE.Vector3(-0.33, 1.06, 0.426),
    nozzle: () => noseW().add(new THREE.Vector3(-0.07, -0.01, -0.05)),
  };

  const G = { cur: null, t: 0 };
  let framed = false;
  G.show = g => {
    G.cur = g; G.t = 0; framed = false;
    helpers.forEach(h => { h.visible = false; h.parent?.remove(h); });
    ov.hidden = !g;
    if (!g) return;
    lab.textContent = g.label || '';
    ov.classList.toggle('danger', !!g.danger);
    ov.classList.remove('in'); void ov.offsetWidth; ov.classList.add('in');
    const col = g.danger ? RED : LIME;
    for (const k of g.arrows || []) {
      const a = arrows[k]; a.visible = true; a.userData.mats.forEach(mm => mm.color.copy(col));
      a.rotation.set(0, 0, 0); a.position.set(0, 0, 0);
      if (k[0] === 'z') {
        view.rig.Z.add(a);
        const s = view.spAxis; a.position.set(s.x + 0.075, s.y + 0.02, s.z - 0.03);
        if (k === 'z-') { a.rotation.z = Math.PI; a.position.y += 0.14; }
      } else {
        view.tableFrame.add(a);
        // the simulator moves the table toward world -x for +X and toward the operator (-z) for +Y
        if (k === 'x+') { a.rotation.z = Math.PI / 2; a.position.set(0.06, 0.012, -0.085); }
        if (k === 'x-') { a.rotation.z = -Math.PI / 2; a.position.set(-0.06, 0.012, -0.085); }
        if (k === 'y+') { a.rotation.x = -Math.PI / 2; a.position.set(0.2, 0.012, -0.02); }
      }
    }
    if (g.spin) { view.rig.Z.add(spin); const s = view.spAxis; spin.position.set(s.x, s.y - 0.01, s.z); spin.rotation.set(Math.PI / 2, 0, 0); spin.visible = true; }
    if (g.paper) { view.tableFrame.add(paper); paper.visible = true; }
    if (g.z0) { view.tableFrame.add(z0); z0.position.set(0, m.stock.top * MM + 0.0004, 0.0265); z0.visible = true; }
    if (g.cross) { view.tableFrame.add(cross); cross.position.set(0, m.stock.top * MM + 0.0006, 0.0265); cross.visible = true; }
  };

  const v = new THREE.Vector3();
  G.update = dt => {
    const g = G.cur; if (!g) return;
    G.t += dt;
    for (const k of g.arrows || []) {
      const a = arrows[k], L = a.userData.len;
      a.userData.chev.forEach((c, i) => { const f = (G.t * 0.6 + i / 3) % 1; c.position.y = f * L; c.material.opacity = Math.sin(f * Math.PI) * 0.9; });
    }
    if (g.spin) spin.rotation.z -= dt * 2.5;
    if (g.paper) { const t = m.tipTable(); paper.position.set(t[0] * MM, m.stock.top * MM + 0.0002, t[1] * MM); }
    if (g.z0) z0.material.opacity = 0.1 + 0.08 * Math.sin(G.t * 3);
    const p = T[g.t]?.(); if (!p) { ov.hidden = true; return; }
    const r = view.canvas.getBoundingClientRect(), rr = rootEl.getBoundingClientRect();
    v.copy(p).project(view.camera);
    const off = v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05;
    if (off && !framed && !view.cinemaActive) {           // glide to an off-screen target once per step
      framed = true;
      view.follow = false; view.camGoal = { pos: p.clone().add(new THREE.Vector3(0.45, 0.32, -0.7)), tgt: p.clone() };
    }
    if (G.t > 0.4) framed = true;
    const x = (v.x * 0.5 + 0.5) * r.width + (r.left - rr.left), y = (-v.y * 0.5 + 0.5) * r.height + (r.top - rr.top);
    ov.style.opacity = off ? 0 : 1;
    const left = x > rr.width * 0.58, lx = x + (left ? -46 - lab.offsetWidth : 46), ly = y - 64;
    dot.style.transform = `translate(${x}px, ${y}px)`;
    lab.style.transform = `translate(${lx}px, ${ly}px)`;
    line.setAttribute('x1', x); line.setAttribute('y1', y);
    line.setAttribute('x2', left ? lx + lab.offsetWidth : lx); line.setAttribute('y2', ly + lab.offsetHeight / 2);
  };
  return G;
}
