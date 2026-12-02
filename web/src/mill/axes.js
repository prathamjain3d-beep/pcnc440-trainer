// Machine axes -> scene, per operator's manual UM10372 4.3.1.
// The operator stands at -z facing the column (+z). X+ moves the table to the operator's LEFT
// (world +x), Y+ moves it toward the operator (world -z), Z+ raises the head.
// Table-frame coordinates are the work axes in mm: +X to the operator's right, +Y toward the column,
// +Z up. Because +X on the table points along world -x, the table frame is mirrored in x.
export const MM = 0.001;
export const TABLE_SCALE_X = -1;

/** Rig group offsets (metres) from the CAD neutral pose for an iron position p (machine mm). */
export function rigOffsets(p) {
  return { x: (p.x + 127) * MM, z: -(p.y + 79.375) * MM, y: (p.z + 45) * MM };
}

/** World x-range of the stock, given the table frame's world x (metres) and the stock (mm). */
export function stockWorldX(tableX, s) {
  const a = tableX + TABLE_SCALE_X * s.x0 * MM, b = tableX + TABLE_SCALE_X * (s.x0 + s.size[0]) * MM;
  return [Math.min(a, b), Math.max(a, b)];
}

/** Guide arrows that ride the table frame: rotation of a +y arrow about z / x, and placement (frame units). */
export const TABLE_ARROWS = {
  'x+': { rz: Math.PI / 2, rx: 0, pos: [0.06, 0.012, -0.085] },    // local -x = world +x: table moves left
  'x-': { rz: -Math.PI / 2, rx: 0, pos: [-0.06, 0.012, -0.085] },
  'y+': { rz: 0, rx: -Math.PI / 2, pos: [0.2, 0.012, -0.02] },     // world -z: table comes toward you
};
