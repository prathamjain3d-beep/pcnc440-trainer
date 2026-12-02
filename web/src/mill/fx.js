// Chips and flood coolant. Chips are instanced curled ribbons with ballistic
// physics: ejected tangentially from the cutting edge, bouncing off the stock,
// table, enclosure walls and chip pan; chips resting on the table ride with it.
import * as THREE from 'three';
import { stockWorldX } from './axes.js';

const N = 2400, NC = 1600, G = 9.81;

function chipGeometry() {
  // short curled ribbon (a partial helix), ~1 unit long
  const pts = [], w = 0.28, turns = 1.4, seg = 14;
  const pos = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, a = t * turns * Math.PI * 2, r = 0.35 * (1 - t * 0.35);
    const c = new THREE.Vector3(Math.cos(a) * r, t * 0.6, Math.sin(a) * r);
    pts.push(c);
    pos.push(c.x, c.y - w / 2, c.z, c.x, c.y + w / 2, c.z);
    if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class FX {
  constructor(view) {
    this.view = view;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.85, roughness: 0.3, side: THREE.DoubleSide });
    this.chips = new THREE.InstancedMesh(chipGeometry(), mat, N);
    this.chips.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chips.castShadow = true; this.chips.frustumCulled = false;
    this.chips.count = 0;
    view.scene.add(this.chips);
    this.p = new Float32Array(N * 3); this.v = new Float32Array(N * 3);
    this.q = Array.from({ length: N }, () => new THREE.Quaternion());
    this.w = new Float32Array(N * 3); this.s = new Float32Array(N);
    this.rest = new Uint8Array(N); this.onTable = new Uint8Array(N);
    this.n = 0; this.head = 0; this.acc = 0;
    // coolant
    const cg = new THREE.BufferGeometry();
    this.cp = new Float32Array(NC * 3); this.cv = new Float32Array(NC * 3); this.cl = new Float32Array(NC);
    cg.setAttribute('position', new THREE.BufferAttribute(this.cp, 3).setUsage(THREE.DynamicDrawUsage));
    const sprite = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(c); })();
    this.coolant = new THREE.Points(cg, new THREE.PointsMaterial({ color: 0xe4eef2, size: 0.0035, map: sprite, transparent: true, opacity: 0.55, depthWrite: false }));
    this.coolant.frustumCulled = false;
    view.scene.add(this.coolant);
    this.ci = 0; this.cacc = 0;
    this.m4 = new THREE.Matrix4(); this.tmpV = new THREE.Vector3(); this.tmpC = new THREE.Color();
    this.lastTable = null;
  }

  clear() { this.n = 0; this.head = 0; this.chips.count = 0; this.cl.fill(0); }

  spawnChip(pos, vel, size, color) {
    const i = this.head; this.head = (this.head + 1) % N; this.n = Math.min(N, this.n + 1);
    this.p.set([pos.x, pos.y, pos.z], i * 3); this.v.set([vel.x, vel.y, vel.z], i * 3);
    this.q[i].setFromEuler(new THREE.Euler(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28));
    this.w.set([(Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60], i * 3);
    this.s[i] = size; this.rest[i] = 0; this.onTable[i] = 0;
    this.chips.setColorAt(i, color);
  }

  update(dt, m) {
    const v = this.view;
    if (!v.tableFrame) return;
    const tool = m.tools[m.tool];
    const L = m.load;
    const tip = m.tipTable();
    const tipW = v.tableToWorld(tip[0], tip[1], tip[2], new THREE.Vector3());
    // ---- spawn chips from the cut
    if (L.cutting && tool && !m.toolBroken && m.rpm > 50) {
      const realRate = m.rpm * tool.flutes / 60;                 // one chip per tooth pass
      const rate = Math.min(180, realRate) * Math.min(1, L.mrr / 40 + 0.15);
      this.acc += rate * dt;
      const mat = m.stock.mat, wood = m.stock.matKey === 'pine';
      const r = tool.dia / 2000;
      while (this.acc >= 1) {
        this.acc -= 1;
        const a = Math.random() * Math.PI * 2;
        const px = tipW.x + Math.cos(a) * r, pz = tipW.z + Math.sin(a) * r;
        const py = tipW.y + Math.random() * Math.min(L.depth || 1, tool.flute) / 1000;
        // clockwise spindle (from above): tangential direction
        const tx = Math.sin(a), tz = -Math.cos(a);
        const sp = Math.min(4.5, 0.6 + L.vc * 0.35) * (0.6 + Math.random() * 0.6);
        const vel = new THREE.Vector3(tx * sp + (Math.random() - 0.5) * 0.4, 0.4 + Math.random() * 1.2, tz * sp + (Math.random() - 0.5) * 0.4);
        // chip size follows the chip load (thicker chips are bigger curls)
        const size = (wood ? 1.6 : 1.0) * (0.0012 + Math.min(0.004, (L.fz || 0.03) * 0.05 + (L.depth || 1) * 0.0006)) * (0.7 + Math.random() * 0.6);
        // temper colours for hot steel chips (straw -> blue)
        const c = this.tmpC.setRGB(...mat.chip, THREE.SRGBColorSpace);
        if (m.stock.matKey === 's1018' && L.Pc > 120) { const h = Math.min(1, (L.Pc - 120) / 250); c.lerp(new THREE.Color(0.55, 0.42, 0.18), h * 0.6).lerp(new THREE.Color(0.18, 0.25, 0.55), Math.max(0, h - 0.5)); }
        if (wood && m.stock.maxTemp() > 250) c.lerp(new THREE.Color(0.25, 0.16, 0.1), 0.5);
        this.spawnChip({ x: px, y: py, z: pz }, vel, size, c);
      }
      this.chips.material.metalness = wood ? 0.0 : 0.85;
      this.chips.material.roughness = wood ? 0.85 : 0.28;
      if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
    }
    // ---- table motion carries resting chips
    const tPos = new THREE.Vector3(v.rig.X.position.x, 0, v.rig.Y.position.z);
    const dT = this.lastTable ? tPos.clone().sub(this.lastTable) : new THREE.Vector3();
    this.lastTable = tPos;
    // collision surfaces (world)
    const s = m.stock;
    const tf = v.tableFrame.getWorldPosition(this.tmpV.set(0, 0, 0)).clone();
    const [stockX0, stockX1] = stockWorldX(tf.x, s);
    const stockZ0 = tf.z + s.y0 / 1000, stockZ1 = stockZ0 + s.size[1] / 1000;
    const tableX0 = tf.x - 0.229, tableX1 = tf.x + 0.229, tableZ0 = tf.z - 0.08, tableZ1 = tf.z + 0.08;
    const tableY = tf.y, panY = 0.664;
    const P = this.p, V = this.v, W = this.w;
    const sub = 2, h = dt / sub;
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      if (this.rest[i]) {
        if (this.onTable[i]) { P[k] += dT.x; P[k + 2] += dT.z; }
        continue;
      }
      for (let ss = 0; ss < sub; ss++) {
        V[k + 1] -= G * h;
        const drag = 1 - 2.5 * h; V[k] *= drag; V[k + 1] *= 1 - 0.8 * h; V[k + 2] *= drag;
        P[k] += V[k] * h; P[k + 1] += V[k + 1] * h; P[k + 2] += V[k + 2] * h;
        const x = P[k], y = P[k + 1], z = P[k + 2];
        let floor = panY, onT = 0;
        if (x > stockX0 && x < stockX1 && z > stockZ0 && z < stockZ1) {
          const ix = Math.round(((x - tf.x) * 1000 - s.x0) / s.cell), iz = Math.round(((z - tf.z) * 1000 - s.y0) / s.cell);
          const hh = s.h[Math.max(0, Math.min(s.ny - 1, iz)) * s.nx + Math.max(0, Math.min(s.nx - 1, ix))];
          floor = tf.y + hh / 1000; onT = 1;
        } else if (x > tableX0 && x < tableX1 && z > tableZ0 && z < tableZ1) { floor = tableY; onT = 1; }
        if (y < floor && V[k + 1] < 0) {
          if (floor - y > 0.012) { P[k + 1] = y; } // fell past an edge: keep falling
          else {
            P[k + 1] = floor; V[k + 1] *= -0.22; V[k] *= 0.55; V[k + 2] *= 0.55;
            W[k] *= 0.5; W[k + 1] *= 0.5; W[k + 2] *= 0.5;
            if (Math.abs(V[k + 1]) < 0.12 && Math.hypot(V[k], V[k + 2]) < 0.1) { this.rest[i] = 1; this.onTable[i] = onT; }
          }
        }
        // enclosure walls (inner faces of the 440 enclosure)
        if (x < -0.40 || x > 0.56) { V[k] *= -0.3; P[k] = Math.max(-0.40, Math.min(0.56, x)); }
        if (z < -0.235 || z > 0.50) { V[k + 2] *= -0.3; P[k + 2] = Math.max(-0.235, Math.min(0.50, z)); }
        if (P[k + 1] < panY) { P[k + 1] = panY; this.rest[i] = 1; }
      }
      const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(W[k] * dt, W[k + 1] * dt, W[k + 2] * dt));
      this.q[i].multiply(dq);
    }
    for (let i = 0; i < this.n; i++) {
      const sc = this.s[i];
      this.m4.compose(this.tmpV.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), this.q[i], new THREE.Vector3(sc, sc, sc));
      this.chips.setMatrixAt(i, this.m4);
    }
    this.chips.count = this.n;
    this.chips.instanceMatrix.needsUpdate = true;

    // ---- flood coolant from a nozzle on the head, aimed at the tool tip
    const CP = this.cp, CV = this.cv, CL = this.cl;
    if (m.coolantFlow) {
      const noz = v.rig.Z.localToWorld(new THREE.Vector3(v.spAxis.x - 0.07, v.spAxis.y - 0.01, v.spAxis.z - 0.05));
      const aim = tipW.clone().add(new THREE.Vector3(0, (tool ? tool.flute * 0.4 : 5) / 1000, 0));
      const dir = aim.sub(noz); const dist = dir.length(); dir.normalize();
      this.cacc += 900 * dt;
      while (this.cacc >= 1) {
        this.cacc -= 1;
        const i = this.ci; this.ci = (this.ci + 1) % NC;
        const sp = 1.6 + Math.random() * 0.3;
        CP.set([noz.x, noz.y, noz.z], i * 3);
        CV.set([dir.x * sp + (Math.random() - 0.5) * 0.12, dir.y * sp + (Math.random() - 0.5) * 0.12 + dist * 1.2, dir.z * sp + (Math.random() - 0.5) * 0.12], i * 3);
        CL[i] = 0.9;
      }
    }
    for (let i = 0; i < NC; i++) {
      const k = i * 3;
      if (CL[i] <= 0) { CP[k + 1] = -10; continue; }
      CL[i] -= dt;
      CV[k + 1] -= G * dt;
      CP[k] += CV[k] * dt; CP[k + 1] += CV[k + 1] * dt; CP[k + 2] += CV[k + 2] * dt;
      const x = CP[k], z = CP[k + 2];
      let floor = panY;
      if (x > stockX0 && x < stockX1 && z > stockZ0 && z < stockZ1) floor = tf.y + s.top / 1000;
      else if (x > tableX0 && x < tableX1 && z > tableZ0 && z < tableZ1) floor = tableY;
      if (CP[k + 1] < floor) { // splash
        CP[k + 1] = floor; CV[k + 1] = Math.abs(CV[k + 1]) * 0.25 + Math.random() * 0.3;
        CV[k] = (Math.random() - 0.5) * 0.9; CV[k + 2] = (Math.random() - 0.5) * 0.9; CL[i] = Math.min(CL[i], 0.25);
      }
    }
    this.coolant.geometry.attributes.position.needsUpdate = true;
  }
}
