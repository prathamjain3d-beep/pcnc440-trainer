// Showcase programs for the "Load program" menu. Generated here so the geometry is exact and stays
// inside the stock: G20 inches, G54 X0 Y0 = stock centre, Z0 = stock top (same convention as the lessons).
// Pine 4.5 x 3.5 in, aluminium 4 x 2.5 in. Tools: T1 3/8" HSS, T2 1/8" HSS, T3 1/4" drill, T4 1/2" carbide, T5 1/4" ball.

const f = n => (Math.abs(n) < 5e-5 ? 0 : n).toFixed(4);
const TAU = Math.PI * 2;
const head = (title, tool, rpm, coolant) => [`(${title})`, 'G20 G90 G94 G17 G40 G49 G80', 'G54',
  `T${tool} M6 G43 H${tool}`, `S${rpm} M3`, ...(coolant ? ['M8'] : [])];
const tail = ['G0 Z1', 'M5 M9', 'G53 G0 Z0', 'M30'];
const toolChange = (tool, rpm) => ['G0 Z1', 'M5', `T${tool} M6 G43 H${tool}`, `S${rpm} M3`];

/** Engrave a closed polyline at one depth. */
function polyline(pts, z, feed, zfeed = 15) {
  const [x0, y0] = pts[0];
  return [`G0 X${f(x0)} Y${f(y0)}`, 'G0 Z0.1', `G1 Z${f(z)} F${zfeed}`, `F${feed}`, ...pts.slice(1).map(([x, y]) => `G1 X${f(x)} Y${f(y)}`), 'G0 Z0.1'];
}

// 1. Rose curve r = a cos(4θ): eight petals inside a ring
function rose() {
  const pts = [];
  for (let i = 0; i <= 960; i++) { const t = i / 960 * TAU, r = 1.35 * Math.cos(4 * t); pts.push([r * Math.cos(t), r * Math.sin(t)]); }
  return [...head('Rose curve: eight petals engraved with a 1/8" end mill', 2, 5000), ...polyline(pts, -0.04, 40),
    'G0 X1.5500 Y0', 'G1 Z-0.04 F15', 'G3 X1.5500 Y0 I-1.5500 J0 F40', 'G0 Z0.1', ...tail].join('\n');
}

// 2. Spirograph (hypotrochoid R=5, r=3, d=5): one continuous loop that closes after 3 turns
function spirograph() {
  const R = 5, r = 3, d = 5, k = 1.45 / (R - r + d), pts = [];
  for (let i = 0; i <= 1500; i++) {
    const t = i / 1500 * TAU * 3;
    pts.push([k * ((R - r) * Math.cos(t) + d * Math.cos((R - r) / r * t)), k * ((R - r) * Math.sin(t) - d * Math.sin((R - r) / r * t))]);
  }
  return [...head('Spirograph: hypotrochoid R5 r3 d5, one continuous stroke', 2, 5000), ...polyline(pts, -0.035, 45), ...tail].join('\n');
}

// 3. Egg-crate wave surface: 3D raster with a ball end mill, z = -0.18 + 0.08 sin(x) cos(y)
function waves() {
  const L = head('Egg-crate surface: 3D raster with a 1/4" ball end mill', 5, 6000);
  const X = 1.6, Y = 1.2, step = 0.05, z = (x, y) => -0.18 + 0.08 * Math.sin(TAU * x / 1.6) * Math.cos(TAU * y / 1.2);
  let dir = 1, first = true;
  for (let y = -Y; y <= Y + 1e-6; y += step) {
    const xs = []; for (let i = 0; i <= 64; i++) xs.push(-X + 2 * X * i / 64);
    if (dir < 0) xs.reverse();
    if (first) { L.push(`G0 X${f(xs[0])} Y${f(y)}`, 'G0 Z0.1', `G1 Z${f(z(xs[0], y))} F20`, 'F60'); first = false; }
    else L.push(`G1 Y${f(y)} Z${f(z(xs[0], y))}`);
    for (const x of xs.slice(1)) L.push(`G1 X${f(x)} Z${f(z(x, y))}`);
    dir = -dir;
  }
  return [...L, 'G0 Z0.1', ...tail].join('\n');
}

// 4. Hex boss: three step-downs around a 2" hexagon, then drill the centre
function hexBoss() {
  const L = head('Hex boss: 2" across flats, 0.3" tall, centre drilled', 1, 5000);
  const ap = 1.0 + 0.1875, rv = ap / Math.cos(Math.PI / 6);          // tool path = hexagon offset by the tool radius
  const hex = []; for (let i = 0; i <= 6; i++) { const a = i * Math.PI / 3; hex.push([rv * Math.cos(a), rv * Math.sin(a)]); }
  L.push(`G0 X${f(hex[0][0] + 0.3)} Y0`, 'G0 Z0.1');
  for (const z of [-0.1, -0.2, -0.3]) {
    L.push(`G1 Z${f(z)} F20`, `G1 X${f(hex[0][0])} Y${f(hex[0][1])} F50`);
    for (const [x, y] of hex.slice(1)) L.push(`G1 X${f(x)} Y${f(y)}`);
    L.push(`G1 X${f(hex[0][0] + 0.3)} Y0`);
  }
  L.push(...toolChange(3, 2500), 'G0 X0 Y0', 'G0 Z0.2', 'G98 G83 X0 Y0 Z-0.6 R0.1 Q0.15 F6', 'G80');
  return [...L, ...tail].join('\n');
}

// 5. Helical bores: interpolate two holes bigger than the cutter, 0.02" per turn
function helixBores() {
  const L = head('Helical bores: 1.0" and 0.75" holes from a 1/2" end mill', 4, 8000, true);
  for (const [cx, dia] of [[-1.0, 1.0], [1.0, 0.75]]) {
    const r = dia / 2 - 0.25, depth = 0.25, pitch = 0.02;
    L.push(`G0 X${f(cx + r)} Y0`, 'G0 Z0.05', 'G1 Z0 F20', 'F20');
    for (let z = -pitch; z >= -depth - 1e-6; z -= pitch) L.push(`G3 X${f(cx + r)} Y0 Z${f(z)} I${f(-r)} J0`);
    L.push(`G3 X${f(cx + r)} Y0 I${f(-r)} J0`, `G1 X${f(cx)} Y0`, 'G0 Z0.1');   // clean-up lap, then off the wall
  }
  return [...L, ...tail].join('\n');
}

// 6. Trochoidal slot: small overlapping circles marching along X keep the cutter's engagement light
function trochoid() {
  const L = head('Trochoidal slot: 0.7" wide, 0.2" deep, light radial engagement', 4, 8000, true);
  const r = 0.1, step = 0.03, x0 = -1.35, x1 = 1.35, depth = 0.2;
  L.push(`G0 X${f(x0)} Y${f(-r)}`, 'G0 Z0.05', 'G1 Z0 F15', 'F15');
  for (let z = -0.05; z >= -depth - 1e-6; z -= 0.05) L.push(`G3 X${f(x0)} Y${f(-r)} Z${f(z)} I0 J${f(r)}`);   // helical entry
  L.push('F35');
  for (let x = x0; x <= x1 + 1e-6; x += step) L.push(`G1 X${f(x)} Y${f(-r)}`, `G3 X${f(x)} Y${f(-r)} I0 J${f(r)}`);
  return [...L, 'G0 Z0.1', ...tail].join('\n');
}

// 7. Bolt circle: eight peck-drilled holes on a 2" circle plus the centre
function boltCircle() {
  const L = head('Bolt circle: 8 holes on a 2" PCD, peck drilled', 3, 2500, true);
  const holes = [[0, 0]]; for (let i = 0; i < 8; i++) { const a = i * TAU / 8 + Math.PI / 8; holes.push([1.0 * Math.cos(a), 1.0 * Math.sin(a)]); }
  L.push(`G0 X${f(holes[0][0])} Y${f(holes[0][1])}`, 'G0 Z0.2', `G98 G83 X0 Y0 Z-0.5 R0.1 Q0.1 F4`);
  for (const [x, y] of holes.slice(1)) L.push(`X${f(x)} Y${f(y)}`);
  return [...L, 'G80', ...tail].join('\n');
}

export const PRESETS = {
  'rose_curve.ngc': { mat: 'pine', text: rose(), note: 'Eight-petal rose r = 1.35 cos 4θ inside a ring, 0.04" deep. T2 1/8" end mill.' },
  'spirograph.ngc': { mat: 'pine', text: spirograph(), note: 'A hypotrochoid drawn as one stroke, like the toy. T2 1/8" end mill.' },
  'egg_crate_surface.ngc': { mat: 'pine', text: waves(), note: '3D wave surface raster-cut with T5 1/4" ball end mill. Try the Heat view.' },
  'hex_boss.ngc': { mat: 'pine', text: hexBoss(), note: 'Profile a hexagon in three passes (T1), then peck-drill the centre (T3).' },
  'helical_bores.ngc': { mat: 'al6061', text: helixBores(), note: 'Two holes bigger than the cutter, cut by spiralling down. T4 1/2" carbide.' },
  'trochoidal_slot.ngc': { mat: 'al6061', text: trochoid(), note: 'A wide slot cut with small looping circles: how modern CAM keeps load low. T4.' },
  'bolt_circle.ngc': { mat: 'al6061', text: boltCircle(), note: '8 holes on a 2" circle plus a centre hole, G83 peck cycle. T3 1/4" drill.' },
};
