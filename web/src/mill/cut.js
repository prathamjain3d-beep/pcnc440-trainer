// Cutting physics for the PCNC 440 simulator.
//  - Stock: dexel height-field (0.5 mm cells) for material removal.
//  - Cutting power from removed volume and the Kienzle specific cutting force
//    kc = kc1.1 * hm^-mc  (hm = mean chip thickness, mm).
//  - Tool load, deflection (cantilever) and breakage from bending stress.
//  - Surface thermal field (1.5 mm cells, explicit diffusion) with heat
//    partition into the work, rubbing heat when the chip is thinner than the
//    edge radius, coolant convection, and charring for wood.
// Frame: "table frame", mm, origin at table-top centre, +x right, +y toward
// the column (away from operator), +z up.

export const MATERIALS = {
  pine:  { name: 'Pine (2x4 scrap)',     kc11: 18,   mc: 0.25, rhoC: 0.85e-3, alpha: 0.12, fracWork: 0.30, rub: 4,  char: 290, color: [0.80, 0.64, 0.42], chip: [0.86, 0.72, 0.50] },
  al6061:{ name: 'Aluminium 6061-T6',    kc11: 700,  mc: 0.25, rhoC: 2.43e-3, alpha: 64,   fracWork: 0.12, rub: 14, char: Infinity, color: [0.78, 0.79, 0.80], chip: [0.86, 0.87, 0.88] },
  s1018: { name: 'Mild steel 1018',      kc11: 1800, mc: 0.25, rhoC: 3.80e-3, alpha: 14,   fracWork: 0.10, rub: 20, char: Infinity, color: [0.52, 0.53, 0.54], chip: [0.60, 0.60, 0.62] },
};

// Tormach TTS tool library (lengths are true positive gauge lengths from the spindle nose, mm).
export const TOOLS = {
  1: { n: 1, name: '3/8" 2FL HSS end mill', type: 'flat', dia: 9.525, flutes: 2, flute: 22, len: 81.92, stick: 30, E: 210e3, sMax: 1500, holder: 25.4 },
  2: { n: 2, name: '1/8" 2FL HSS end mill', type: 'flat', dia: 3.175, flutes: 2, flute: 9.5, len: 79.92, stick: 16, E: 210e3, sMax: 1500, holder: 25.4 },
  3: { n: 3, name: '1/4" 118° HSS jobber drill', type: 'drill', dia: 6.35, flutes: 2, flute: 50, len: 101.6, stick: 60, E: 210e3, sMax: 1500, holder: 25.4 },
  4: { n: 4, name: '1/2" 3FL carbide end mill (Al)', type: 'flat', dia: 12.7, flutes: 3, flute: 25.4, len: 86.36, stick: 32, E: 600e3, sMax: 2000, holder: 31.75 },
  5: { n: 5, name: '1/4" ball end mill', type: 'ball', dia: 6.35, flutes: 2, flute: 19, len: 76.2, stick: 25, E: 600e3, sMax: 2000, holder: 25.4 },
};

// Workholding: Tormach 4" CNC vise on the table centre line, under the spindle at mid-travel.
export const FIXTURE = {
  viseCenter: [0, 26.5], viseLen: 160, viseW: 101.6, jawTop: 76, jawThk: 16,
};

/** Where the stock sits: on parallels in the vise (20 mm proud of the jaws), or on 12 mm parallels on the table. */
export function stockBottom(size, fixture = 'vise') { return fixture === 'clamps' ? 12 : FIXTURE.jawTop - size[2] + 20; }

export class Stock {
  constructor(mat = 'pine', size = [114.3, 88.9, 38.1]) { this.setup(mat, size); }

  setup(mat, size, fixture = 'vise') {
    this.mat = MATERIALS[mat]; this.matKey = mat;
    const [sx, sy, sz] = size;
    this.size = size; this.fixture = fixture;
    this.cell = 0.5;
    this.nx = Math.round(sx / this.cell) + 1; this.ny = Math.round(sy / this.cell) + 1;
    const vc = FIXTURE.viseCenter;
    this.bottom = stockBottom(size, fixture);
    this.top = this.bottom + sz;
    this.x0 = vc[0] - sx / 2; this.y0 = vc[1] - sy / 2;
    this.h = new Float32Array(this.nx * this.ny).fill(this.top);
    this.cut = new Uint8Array(this.nx * this.ny);   // 1 = machined surface
    this.dirty = { x0: 0, y0: 0, x1: this.nx - 1, y1: this.ny - 1 };
    // thermal grid
    this.tc = 1.5;
    this.tx = Math.ceil(sx / this.tc) + 1; this.ty = Math.ceil(sy / this.tc) + 1;
    this.T = new Float32Array(this.tx * this.ty).fill(22);
    this.T2 = new Float32Array(this.T.length);
    this.charred = new Float32Array(this.T.length);
    this.bulk = 22;
    this.removedTotal = 0;
  }

  /** Surface temperature at table-frame (x, y). */
  tempAt(x, y) {
    const i = Math.min(this.tx - 1, Math.max(0, Math.round((x - this.x0) / this.tc)));
    const j = Math.min(this.ty - 1, Math.max(0, Math.round((y - this.y0) / this.tc)));
    return this.T[j * this.tx + i];
  }
  maxTemp() { let m = -1e9; for (const t of this.T) if (t > m) m = t; return m; }

  /** Tool profile height above the tip at radial distance d. */
  static profile(tool, d) {
    const r = tool.dia / 2;
    if (tool.type === 'ball') return r - Math.sqrt(Math.max(0, r * r - d * d));
    if (tool.type === 'drill') return d / Math.tan(59 * Math.PI / 180);
    return 0;
  }

  /**
   * Sweep the tool tip from a to b (table frame). Returns removed volume (mm^3),
   * max engaged depth and collision info. Does not modify anything if `probe`.
   */
  sweep(tool, a, b) {
    const out = { vol: 0, depth: 0, shank: false, holder: false, cells: 0 };
    const c = this.cell, r = tool.dia / 2;
    const dxy = Math.hypot(b[0] - a[0], b[1] - a[1]), dz = Math.abs(b[2] - a[2]);
    const n = Math.max(1, Math.ceil(dxy / (c * 0.6)), Math.ceil(dz / 0.25));
    const holderR = tool.holder / 2;
    for (let s = 1; s <= n; s++) {
      const f = s / n;
      const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
      if (z > this.top + 0.01) continue;
      const i0 = Math.max(0, Math.floor((x - r - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((x + r - this.x0) / c));
      const j0 = Math.max(0, Math.floor((y - r - this.y0) / c)), j1 = Math.min(this.ny - 1, Math.ceil((y + r - this.y0) / c));
      if (i0 > i1 || j0 > j1) continue;
      for (let j = j0; j <= j1; j++) {
        const cy = this.y0 + j * c - y;
        for (let i = i0; i <= i1; i++) {
          const cx = this.x0 + i * c - x;
          const d2 = cx * cx + cy * cy;
          if (d2 > r * r) continue;
          const k = j * this.nx + i;
          const zc = z + Stock.profile(tool, Math.sqrt(d2));
          const h = this.h[k];
          if (h > zc + 0.001) {
            const depth = h - z;
            if (depth > out.depth) out.depth = depth;
            if (depth > tool.flute + 0.2) out.shank = true;
            out.vol += (h - zc) * c * c;
            this.h[k] = zc; this.cut[k] = 1; out.cells++;
            if (i < this.dirty.x0) this.dirty.x0 = i; if (i > this.dirty.x1) this.dirty.x1 = i;
            if (j < this.dirty.y0) this.dirty.y0 = j; if (j > this.dirty.y1) this.dirty.y1 = j;
          }
        }
      }
      // holder / spindle-nose clearance: anything above tip+stick inside holder radius
      const zh = z + tool.stick;
      if (zh < this.top) {
        const hr = holderR;
        const ia = Math.max(0, Math.floor((x - hr - this.x0) / c)), ib = Math.min(this.nx - 1, Math.ceil((x + hr - this.x0) / c));
        const ja = Math.max(0, Math.floor((y - hr - this.y0) / c)), jb = Math.min(this.ny - 1, Math.ceil((y + hr - this.y0) / c));
        for (let j = ja; j <= jb && !out.holder; j += 2) for (let i = ia; i <= ib; i += 2) {
          const cx = this.x0 + i * c - x, cy = this.y0 + j * c - y;
          if (cx * cx + cy * cy < hr * hr && this.h[j * this.nx + i] > zh + 0.2) { out.holder = true; break; }
        }
      }
    }
    this.removedTotal += out.vol;
    return out;
  }

  /** Highest stock surface inside a circle (sampled at <= ~1 mm). -Infinity if the circle misses the stock. */
  maxHeightIn(x, y, r) {
    const c = this.cell, st = Math.max(1, Math.floor(r / 20)), r2 = r * r;
    const i0 = Math.max(0, Math.floor((x - r - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((x + r - this.x0) / c));
    const j0 = Math.max(0, Math.floor((y - r - this.y0) / c)), j1 = Math.min(this.ny - 1, Math.ceil((y + r - this.y0) / c));
    let m = -Infinity;
    for (let j = j0; j <= j1; j += st) { const dy = this.y0 + j * c - y; for (let i = i0; i <= i1; i += st) { const dx = this.x0 + i * c - x; if (dx * dx + dy * dy <= r2) { const h = this.h[j * this.nx + i]; if (h > m) m = h; } } }
    return m;
  }
  /** Highest stock surface inside an axis-aligned rectangle. */
  maxHeightInRect(xa, ya, xb, yb) {
    const c = this.cell, st = Math.max(1, Math.floor(Math.max(xb - xa, yb - ya) / 40));
    const i0 = Math.max(0, Math.floor((xa - this.x0) / c)), i1 = Math.min(this.nx - 1, Math.ceil((xb - this.x0) / c));
    const j0 = Math.max(0, Math.floor((ya - this.y0) / c)), j1 = Math.min(this.ny - 1, Math.ceil((yb - this.y0) / c));
    let m = -Infinity;
    for (let j = j0; j <= j1; j += st) for (let i = i0; i <= i1; i += st) { const h = this.h[j * this.nx + i]; if (h > m) m = h; }
    return m;
  }

  /** Is the point (tip) inside the stock's bounding box below its surface? */
  insideFootprint(x, y, r = 0) {
    return x > this.x0 - r && x < this.x0 + this.size[0] + r && y > this.y0 - r && y < this.y0 + this.size[1] + r;
  }

  /** Thermal update. heat: {x,y,r,Pw (W into work)} or null. */
  thermal(dt, heat, coolant) {
    const m = this.mat, tc = this.tc, A = tc * tc, layer = 2.0;
    const C = m.rhoC * A * layer;                      // J/K per surface cell
    const hAir = 15e-6, hCool = 4.0e-3;                // W/mm^2K
    const h = coolant ? hCool : hAir;
    const gBulk = m.alpha * m.rhoC * A / (layer * 2);  // conduction to bulk, W/K (k = alpha*rhoC)
    const dtMax = 0.2 * tc * tc / Math.max(m.alpha, 0.05);
    const nsub = Math.min(40, Math.max(1, Math.ceil(dt / dtMax)));
    const sdt = dt / nsub;
    const nx = this.tx, ny = this.ty, T = this.T, T2 = this.T2;
    const lam = m.alpha * sdt / (tc * tc);
    let src = null;
    if (heat && heat.Pw > 0) {
      src = [];
      const r = Math.max(heat.r, tc);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const dx = this.x0 + i * tc - heat.x, dy = this.y0 + j * tc - heat.y;
        if (dx * dx + dy * dy <= r * r) src.push(j * nx + i);
      }
      if (!src.length) src = null;
    }
    let qBulk = 0;
    for (let s = 0; s < nsub; s++) {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i, t = T[k];
        const l = i > 0 ? T[k - 1] : t, rr = i < nx - 1 ? T[k + 1] : t;
        const d = j > 0 ? T[k - nx] : t, u = j < ny - 1 ? T[k + nx] : t;
        let nt = t + lam * (l + rr + d + u - 4 * t);
        const qb = gBulk * (t - this.bulk) * sdt;
        nt -= (h * A * (t - 22) * sdt + qb) / C;
        qBulk += qb;
        T2[k] = nt;
      }
      if (src) { const dq = heat.Pw * sdt / (src.length * C); for (const k of src) T2[k] += dq; }
      T.set(T2);
    }
    // bulk node: whole block mass, loses to the vise/table and coolant
    const Cb = m.rhoC * this.size[0] * this.size[1] * this.size[2];
    this.bulk += (qBulk - (coolant ? 2.0 : 0.25) * (this.bulk - 22) * dt) / Cb;
    if (isFinite(m.char)) {
      // charring wood: surface darkens and pyrolysis caps the surface temperature
      for (let k = 0; k < T.length; k++) if (T[k] > m.char) { this.charred[k] = Math.min(1, this.charred[k] + dt * (T[k] - m.char) / 120); if (T[k] > m.char + 150) T[k] = m.char + 150; }
    }
  }
}

/** Mean chip thickness and cutting power from removed volume (Kienzle). */
export function cuttingLoad(mat, tool, { mrr, depth, vf, vz, rpm }) {
  const out = { hm: 0, fz: 0, kc: 0, Pc: 0, Fc: 0, T: 0, defl: 0, stress: 0, ae: 0, vc: 0, rub: 0 };
  if (mrr <= 0) return out;
  const D = tool.dia, z = tool.flutes;
  const n = Math.max(rpm, 1);
  out.vc = Math.PI * D * n / 60000;                       // m/s
  const down = Math.max(0, -vz);                         // only downward Z motion cuts
  const fz = (vf + down) / (n * z);                      // mm/tooth
  out.fz = fz;
  let ae = D;
  if (vf > 0.05 && depth > 0.01) ae = Math.min(D, mrr / (depth * (vf / 60)));
  out.ae = ae;
  const hm = vf > 0.05 ? fz * Math.sqrt(Math.max(ae, 0.01) / D) : down / (n * z) * 0.9;
  out.hm = hm;
  out.kc = mat.kc11 * Math.pow(Math.max(hm, 0.004), -mat.mc);
  out.Pc = mrr * out.kc / 1000;                            // W
  if (hm < 0.012) out.rub = mat.rub * out.vc * (1 - hm / 0.012);
  out.T = (out.Pc + out.rub) / (2 * Math.PI * n / 60);     // N·m at the spindle
  out.Fc = out.T / (D / 2000);                             // N tangential
  // Side milling loads the cutter sideways (tangential + radial ~ 1.25 Fc); a plunge is
  // mostly thrust and torque, with little bending.
  const pr = down / (vf + down + 1e-9);
  const F = out.Fc * (1.25 * (1 - pr) + 0.15 * pr);
  const de = 0.8 * D, I = Math.PI * de ** 4 / 64, L = tool.stick;
  out.defl = F * L ** 3 / (3 * tool.E * I);                // mm
  out.stress = F * L * (de / 2) / I;                       // MPa
  return out;
}
