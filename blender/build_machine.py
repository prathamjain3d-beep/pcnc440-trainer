"""Procedurally builds the 'Unknown Machine' closed-loop fluid rig.

Run headless:
  blender -b -P build_machine.py -- <out_dir> [--render]

Outputs:
  <out_dir>/machine.glb        web-ready model (Y-up), named nodes for interaction
  <out_dir>/flow_path.json     pipe centrelines in three.js (Y-up) coordinates
  <out_dir>/machine.blend      editable source scene
  <out_dir>/preview.png        Cycles beauty render (with --render)

Blender is Z-up, the camera front is -Y. Units: metres.
"""
import bpy, json, math, os, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else ".")
RENDER = "--render" in argv
os.makedirs(OUT, exist_ok=True)

# ---------------------------------------------------------------- scene reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
col = scene.collection

# ---------------------------------------------------------------- materials


def mat(name, color, metallic=0.0, rough=0.5, alpha=1.0, transmission=0.0,
        coat=0.0, emission=None, estrength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    b.inputs["Alpha"].default_value = alpha
    if "Transmission Weight" in b.inputs:
        b.inputs["Transmission Weight"].default_value = transmission
    if "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
    if emission:
        b.inputs["Emission Color"].default_value = (*emission, 1)
        b.inputs["Emission Strength"].default_value = estrength
    if alpha < 1 or transmission > 0:
        try:
            m.surface_render_method = "BLENDED"
        except Exception:
            pass
    return m


def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


M_STEEL = mat("Stainless", srgb("b9c0c6"), 1.0, 0.28)
M_STEEL_BRUSH = mat("BrushedSteel", srgb("a7aeb4"), 1.0, 0.38)
M_GALV = mat("Galvanised", srgb("8d969c"), 0.9, 0.55)
M_PAINT_BLUE = mat("PumpBlue", srgb("1f5d8c"), 0.15, 0.35, coat=0.6)
M_PAINT_GREY = mat("MotorGrey", srgb("5d666d"), 0.2, 0.45, coat=0.3)
M_SKID = mat("SkidYellow", srgb("d9a21b"), 0.1, 0.45, coat=0.25)
M_FLOOR = mat("CheckerPlate", srgb("6b7177"), 0.85, 0.5)
M_RED = mat("HandleRed", srgb("b3261e"), 0.0, 0.35, coat=0.7)
M_BLACK = mat("Rubber", srgb("16181a"), 0.0, 0.75)
M_BRASS = mat("Brass", srgb("c9a24a"), 1.0, 0.3)
M_GLASS = mat("Glass", srgb("e8f2f6"), 0.0, 0.03, alpha=0.18, transmission=1.0)
M_WATER = mat("Water", srgb("2f8fc1"), 0.0, 0.08, alpha=0.75)
M_FACE = mat("GaugeFace", srgb("f4f2ec"), 0.0, 0.6)
M_NEEDLE = mat("Needle", srgb("c0201a"), 0.0, 0.4)
M_DISPLAY = mat("Display", srgb("0b1a14"), 0.0, 0.3, emission=srgb("2fd39a"), estrength=0.4)
M_HOUSING = mat("TransmitterHousing", srgb("d8dcdf"), 0.1, 0.4, coat=0.4)
M_ORANGE = mat("GuardOrange", srgb("e06a1b"), 0.05, 0.5)

# ---------------------------------------------------------------- helpers


def set_parent(o, parent):
    bpy.context.view_layer.update()
    o.parent = parent
    o.matrix_parent_inverse = parent.matrix_world.inverted()


def empty(name, loc=(0, 0, 0), parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.08
    e.location = loc
    col.objects.link(e)
    if parent is not None:
        set_parent(e, parent)
    return e


def finish(o, m, parent=None, bevel=0.0, segs=3, smooth=True):
    o.data.materials.clear()
    o.data.materials.append(m)
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
    if bevel > 0:
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segs
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(40)
        mod.harden_normals = True
    if parent is not None:
        set_parent(o, parent)
    return o


def align_z(direction):
    d = Vector(direction).normalized()
    return Vector((0, 0, 1)).rotation_difference(d).to_euler()


def cyl(name, r, depth, loc, axis=(0, 0, 1), m=M_STEEL, parent=None, verts=64,
        bevel=0.003, segs=3, smooth=True):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth,
                                        location=loc, rotation=align_z(axis))
    o = bpy.context.active_object
    o.name = name
    return finish(o, m, parent, bevel, segs, smooth)


def box(name, size, loc, m=M_STEEL, parent=None, rot=(0, 0, 0), bevel=0.004, segs=3):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, m, parent, bevel, segs, smooth=True)


def sphere(name, r, loc, m, parent=None, scale=(1, 1, 1), segs=48):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=segs // 2, radius=r, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, m, parent, 0, smooth=True)


def join(objs, name, parent=None):
    objs = [o for o in objs if o]
    with bpy.context.temp_override(active_object=objs[0], object=objs[0],
                                   selected_objects=objs, selected_editable_objects=objs):
        bpy.ops.object.join()
    objs[0].name = name
    if parent is not None:
        set_parent(objs[0], parent)
    return objs[0]


def bolt_ring(prefix, center, axis, ring_r, n, bolt_r=0.007, length=0.05, parent=None):
    """Hex bolts arranged on a flange circle, axis along `axis`."""
    axis = Vector(axis).normalized()
    ref = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0))
    u = axis.cross(ref).normalized()
    v = axis.cross(u).normalized()
    parts = []
    for i in range(n):
        a = 2 * math.pi * (i + 0.5) / n
        p = Vector(center) + (u * math.cos(a) + v * math.sin(a)) * ring_r
        parts.append(cyl(f"{prefix}_b{i}", bolt_r * 1.6, length * 0.35, p + axis * length * 0.35,
                         axis, M_GALV, None, verts=6, bevel=0.0012, segs=1, smooth=False))
        parts.append(cyl(f"{prefix}_s{i}", bolt_r, length, p, axis, M_GALV, None, verts=16, bevel=0))
        parts.append(cyl(f"{prefix}_n{i}", bolt_r * 1.6, length * 0.3, p - axis * length * 0.35,
                         axis, M_GALV, None, verts=6, bevel=0.0012, segs=1, smooth=False))
    return join(parts, f"{prefix}_Bolts", parent)


def flange(name, center, axis, pipe_r, parent, bolts=4):
    cyl(name, pipe_r * 2.05, 0.022, center, axis, M_STEEL, parent, bevel=0.003)
    a = Vector(axis).normalized()
    cyl(name + "_Hub", pipe_r * 1.35, 0.05, Vector(center) - a * 0.03, axis, M_STEEL, parent, bevel=0.004)
    bolt_ring(name, center, axis, pipe_r * 1.65, bolts, 0.0055, 0.045, parent)


def fillet_path(pts, radius, steps=10):
    """Polyline -> polyline with circular-arc corners (pipe elbows)."""
    pts = [Vector(p) for p in pts]
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        a, b, c = pts[i - 1], pts[i], pts[i + 1]
        d1 = (b - a).normalized()
        d2 = (c - b).normalized()
        ang = d1.angle(d2)
        if ang < 1e-3:
            out.append(b)
            continue
        t = radius * math.tan(ang / 2)
        p1 = b - d1 * t
        p2 = b + d2 * t
        n = (d2 - d1).normalized()
        centre = b + n * (radius / math.cos(ang / 2))
        v1 = (p1 - centre).normalized()
        v2 = (p2 - centre).normalized()
        out.append(p1)
        for s in range(1, steps):
            q = v1.slerp(v2, s / steps)
            out.append(centre + q.normalized() * radius)
        out.append(p2)
    out.append(pts[-1])
    return out


def pipe(name, pts, r, m, parent, elbow_r=0.11):
    path = fillet_path(pts, elbow_r)
    cu = bpy.data.curves.new(name + "_crv", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r
    cu.bevel_resolution = 8
    cu.use_fill_caps = True
    sp = cu.splines.new("POLY")
    sp.points.add(len(path) - 1)
    for i, p in enumerate(path):
        sp.points[i].co = (p.x, p.y, p.z, 1)
    o = bpy.data.objects.new(name, cu)
    col.objects.link(o)
    bpy.context.view_layer.update()
    with bpy.context.temp_override(active_object=o, object=o, selected_objects=[o],
                                   selected_editable_objects=[o]):
        bpy.ops.object.convert(target="MESH")
    o = bpy.data.objects[name]
    finish(o, m, parent, 0, smooth=True)
    return o, path


def to_three(p):
    return [round(p.x, 4), round(p.z, 4), round(-p.y, 4)]


# ---------------------------------------------------------------- layout constants
PR = 0.038           # pipe outer radius (~DN65)
Z_SUC = 0.42         # suction centreline / pump axis
Z_DIS = 0.78         # discharge header
Z_RET = 1.48         # return header
X_RES = -1.30        # reservoir axis
X_PUMP = -0.55       # volute centre
X_GAUGE = 0.40
X_VALVE = 0.95
X_STRAINER = 0.55
X_RISER = 1.70
FLOOR = 0.12

# ---------------------------------------------------------------- skid / frame
skid = empty("COMP_Skid")
beams = []
for i, y in enumerate((-0.62, 0.62)):
    beams.append(box(f"Skid_Rail{i}", (3.9, 0.12, 0.10), (0.12, y, 0.05), M_SKID, None, bevel=0.004))
for i, x in enumerate((-1.80, -0.75, 0.30, 1.30, 2.04)):
    beams.append(box(f"Skid_Cross{i}", (0.10, 1.14, 0.08), (x, 0, 0.04), M_SKID, None, bevel=0.004))
join(beams, "Skid_Frame", skid)
box("Skid_Plate", (3.9, 1.34, 0.02), (0.12, 0, FLOOR - 0.01), M_FLOOR, skid, bevel=0.002)
treads = []
for ix in range(26):
    for iy in range(9):
        x = -1.75 + ix * 0.15 + (0.075 if iy % 2 else 0)
        if x > 1.98:
            continue
        rot = (0, 0, math.radians(45 if (ix + iy) % 2 else -45))
        treads.append(box(f"Tread{ix}_{iy}", (0.05, 0.012, 0.004), (x, -0.6 + iy * 0.15, FLOOR + 0.002),
                          M_FLOOR, None, rot=rot, bevel=0.0015, segs=1))
join(treads, "Skid_Treads", skid)
for i, (x, y) in enumerate([(-1.85, -0.62), (-1.85, 0.62), (2.09, -0.62), (2.09, 0.62)]):
    cyl(f"Skid_Lug{i}", 0.035, 0.02, (x, y, 0.09), (0, 1, 0), M_SKID, skid, verts=32)

# ---------------------------------------------------------------- reservoir
res = empty("COMP_Reservoir")
RS_R, RS_Z0, RS_Z1 = 0.34, 0.32, 1.06
cyl("Reservoir_Shell", RS_R, RS_Z1 - RS_Z0, (X_RES, 0, (RS_Z0 + RS_Z1) / 2), m=M_STEEL_BRUSH,
    parent=res, verts=96, bevel=0)
sphere("Reservoir_Dish", RS_R, (X_RES, 0, RS_Z0), M_STEEL_BRUSH, res, scale=(1, 1, 0.28), segs=96)
for i, z in enumerate((RS_Z0 + 0.08, (RS_Z0 + RS_Z1) / 2, RS_Z1 - 0.06)):
    cyl(f"Reservoir_Band{i}", RS_R + 0.006, 0.025, (X_RES, 0, z), m=M_STEEL, parent=res, verts=96, bevel=0.002)
cyl("Reservoir_TopFlange", RS_R + 0.03, 0.03, (X_RES, 0, RS_Z1 + 0.015), m=M_STEEL, parent=res, verts=96)
cyl("Reservoir_Lid", RS_R + 0.025, 0.02, (X_RES, 0, RS_Z1 + 0.04), m=M_STEEL, parent=res, verts=96)
bolt_ring("Reservoir_Lid", (X_RES, 0, RS_Z1 + 0.03), (0, 0, 1), RS_R + 0.012, 16, 0.006, 0.05, res)
cyl("Reservoir_Hatch", 0.11, 0.03, (X_RES - 0.12, 0.08, RS_Z1 + 0.065), m=M_STEEL, parent=res)
box("Reservoir_HatchHandle", (0.10, 0.015, 0.015), (X_RES - 0.12, 0.08, RS_Z1 + 0.095), M_BLACK, res)
cyl("Reservoir_Vent", 0.018, 0.10, (X_RES + 0.18, -0.12, RS_Z1 + 0.10), m=M_STEEL, parent=res)
sphere("Reservoir_VentCap", 0.03, (X_RES + 0.18, -0.12, RS_Z1 + 0.16), M_STEEL, res, scale=(1, 1, 0.6))
for i, a in enumerate((45, 135, 225, 315)):
    x = X_RES + math.cos(math.radians(a)) * (RS_R - 0.04)
    y = math.sin(math.radians(a)) * (RS_R - 0.04)
    cyl(f"Reservoir_Leg{i}", 0.025, RS_Z0 - FLOOR + 0.05, (x, y, (FLOOR + RS_Z0 + 0.05) / 2), m=M_STEEL, parent=res, verts=32)
    cyl(f"Reservoir_Foot{i}", 0.05, 0.012, (x, y, FLOOR + 0.006), m=M_STEEL, parent=res, verts=32)
# sight glass (front, -Y)
SG_X, SG_Y = X_RES - 0.10, -(RS_R + 0.06)
SG_Z0, SG_Z1 = RS_Z0 + 0.10, RS_Z1 - 0.10
for i, z in enumerate((SG_Z0 - 0.03, SG_Z1 + 0.03)):
    cyl(f"Reservoir_SGNozzle{i}", 0.012, 0.07, (SG_X, SG_Y + 0.035, z), (0, 1, 0), M_STEEL, res, verts=24)
    box(f"Reservoir_SGBlock{i}", (0.05, 0.04, 0.04), (SG_X, SG_Y, z), M_STEEL, res)
cyl("Reservoir_SightGlass", 0.018, SG_Z1 - SG_Z0, (SG_X, SG_Y, (SG_Z0 + SG_Z1) / 2), m=M_GLASS, parent=res, verts=32, bevel=0)
box("Reservoir_Scale", (0.03, 0.004, SG_Z1 - SG_Z0), (SG_X + 0.04, SG_Y, (SG_Z0 + SG_Z1) / 2), M_FACE, res, bevel=0.001)
ticks = []
for k in range(11):
    z = SG_Z0 + (SG_Z1 - SG_Z0) * k / 10
    w = 0.022 if k % 5 == 0 else 0.012
    ticks.append(box(f"Reservoir_Tick{k}", (w, 0.003, 0.003), (SG_X + 0.03 + w / 2, SG_Y - 0.003, z), M_BLACK, None, bevel=0))
join(ticks, "Reservoir_Ticks", res)
# animated fluid column, origin at bottom so JS can scale Y (0..1 of glass height)
bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.013, depth=1.0, location=(SG_X, SG_Y, SG_Z0))
fluid = bpy.context.active_object
fluid.name = "Reservoir_Fluid"
fluid.data.transform(Matrix.Translation((0, 0, 0.5)))
fluid.data.transform(Matrix.Diagonal((1, 1, SG_Z1 - SG_Z0, 1)))
finish(fluid, M_WATER, res, 0)
NOZ_X = X_RES + RS_R
cyl("Reservoir_Outlet", PR, 0.12, (NOZ_X + 0.06, 0, Z_SUC), (1, 0, 0), M_STEEL, res)
flange("Reservoir_OutletFlange", (NOZ_X + 0.12, 0, Z_SUC), (1, 0, 0), PR, res)
cyl("Reservoir_Inlet", PR, 0.08, (X_RES + 0.10, 0, RS_Z1 + 0.09), (0, 0, 1), M_STEEL, res)
box("Reservoir_Plate", (0.16, 0.004, 0.09), (X_RES + 0.12, -(RS_R + 0.004), RS_Z0 + 0.42), M_BRASS, res, bevel=0.002)

# ---------------------------------------------------------------- pump + motor
pump = empty("COMP_Pump")
VOL_R = 0.17
cyl("Pump_Volute", VOL_R, 0.13, (X_PUMP, 0, Z_SUC), (1, 0, 0), M_PAINT_BLUE, pump, verts=96, bevel=0.018, segs=4)
sphere("Pump_Scroll", 0.075, (X_PUMP, 0, Z_SUC + 0.10), M_PAINT_BLUE, pump, scale=(0.9, 1.05, 1.1))
cyl("Pump_CoverRing", VOL_R * 0.78, 0.03, (X_PUMP - 0.075, 0, Z_SUC), (1, 0, 0), M_PAINT_BLUE, pump, verts=96, bevel=0.006)
bolt_ring("Pump_Cover", (X_PUMP - 0.08, 0, Z_SUC), (1, 0, 0), VOL_R * 0.86, 10, 0.006, 0.04, pump)
cyl("Pump_SuctionNozzle", PR * 1.05, 0.10, (X_PUMP - 0.13, 0, Z_SUC), (1, 0, 0), M_PAINT_BLUE, pump)
flange("Pump_SuctionFlange", (X_PUMP - 0.19, 0, Z_SUC), (-1, 0, 0), PR, pump)
DIS_X = X_PUMP
cyl("Pump_DischargeNozzle", PR * 0.95, 0.12, (DIS_X, 0, Z_SUC + 0.21), (0, 0, 1), M_PAINT_BLUE, pump)
flange("Pump_DischargeFlange", (DIS_X, 0, Z_SUC + 0.27), (0, 0, 1), PR, pump)
cyl("Pump_BearingFrame", 0.075, 0.16, (X_PUMP + 0.145, 0, Z_SUC), (1, 0, 0), M_PAINT_BLUE, pump, verts=48, bevel=0.008)
box("Pump_Pedestal", (0.18, 0.20, Z_SUC - FLOOR - 0.06), (X_PUMP + 0.12, 0, (FLOOR + Z_SUC - 0.06) / 2), M_PAINT_BLUE, pump, bevel=0.01)
box("Pump_Baseplate", (1.10, 0.36, 0.035), (X_PUMP + 0.42, 0, FLOOR + 0.0175), M_PAINT_GREY, pump, bevel=0.006)
for i, (x, y) in enumerate([(X_PUMP - 0.08, -0.15), (X_PUMP - 0.08, 0.15), (X_PUMP + 0.93, -0.15), (X_PUMP + 0.93, 0.15)]):
    cyl(f"Pump_Anchor{i}", 0.012, 0.03, (x, y, FLOOR + 0.045), m=M_GALV, parent=pump, verts=6, bevel=0.001, smooth=False)
shaft = empty("Pump_Shaft", (X_PUMP + 0.30, 0, Z_SUC), pump)
cyl("Pump_ShaftSteel", 0.018, 0.16, (X_PUMP + 0.30, 0, Z_SUC), (1, 0, 0), M_STEEL, shaft, verts=32)
for i, x in enumerate((X_PUMP + 0.27, X_PUMP + 0.33)):
    cyl(f"Pump_CouplingHub{i}", 0.045, 0.05, (x, 0, Z_SUC), (1, 0, 0), M_STEEL, shaft, verts=48)
for k in range(6):
    a = k * math.pi / 3
    box(f"Pump_Jaw{k}", (0.02, 0.018, 0.026),
        (X_PUMP + 0.30, math.cos(a) * 0.03, Z_SUC + math.sin(a) * 0.03), M_BLACK, shaft,
        rot=(a, 0, 0), bevel=0.003)
for i, x in enumerate((X_PUMP + 0.245, X_PUMP + 0.355)):
    cyl(f"Pump_GuardRing{i}", 0.075, 0.012, (x, 0, Z_SUC), (1, 0, 0), M_ORANGE, pump, verts=48)
box("Pump_GuardTop", (0.12, 0.02, 0.012), (X_PUMP + 0.30, 0, Z_SUC + 0.075), M_ORANGE, pump)
box("Pump_GuardBase", (0.14, 0.16, 0.012), (X_PUMP + 0.30, 0, Z_SUC - 0.11), M_ORANGE, pump)
MOT_X0, MOT_X1, MOT_R = X_PUMP + 0.38, X_PUMP + 0.86, 0.125
MOT_XC = (MOT_X0 + MOT_X1) / 2
cyl("Motor_Body", MOT_R, MOT_X1 - MOT_X0, (MOT_XC, 0, Z_SUC), (1, 0, 0), M_PAINT_GREY, pump, verts=96, bevel=0.01)
cyl("Motor_FlangeEnd", MOT_R + 0.012, 0.03, (MOT_X0 + 0.015, 0, Z_SUC), (1, 0, 0), M_PAINT_GREY, pump, verts=96, bevel=0.006)
fins = []
for k in range(28):
    a = 2 * math.pi * k / 28
    if math.sin(a) < -0.7:   # leave room for the feet
        continue
    r = MOT_R + 0.012
    fins.append(box(f"Motor_Fin{k}", (MOT_X1 - MOT_X0 - 0.06, 0.006, 0.028),
                    (MOT_XC, math.cos(a) * r, Z_SUC + math.sin(a) * r),
                    M_PAINT_GREY, None, rot=(a + math.pi / 2, 0, 0), bevel=0.002, segs=2))
join(fins, "Motor_Fins", pump)
cyl("Motor_FanCowl", MOT_R + 0.03, 0.14, (MOT_X1 + 0.07, 0, Z_SUC), (1, 0, 0), M_PAINT_GREY, pump, verts=96, bevel=0.012)
grille = []
for k in range(9):
    grille.append(cyl(f"Motor_Grille{k}", 0.012 + k * 0.016, 0.004, (MOT_X1 + 0.142, 0, Z_SUC), (1, 0, 0),
                      M_BLACK, None, verts=64, bevel=0))
join(grille, "Motor_Grille", pump)
box("Motor_TerminalBox", (0.13, 0.12, 0.08), (MOT_XC, 0, Z_SUC + MOT_R + 0.05), M_PAINT_GREY, pump, bevel=0.01)
cyl("Motor_Gland", 0.014, 0.04, (MOT_XC, -0.07, Z_SUC + MOT_R + 0.05), (0, 1, 0), M_BLACK, pump, verts=24)
for i, x in enumerate((MOT_X0 + 0.08, MOT_X1 - 0.08)):
    h = Z_SUC - MOT_R - (FLOOR + 0.035)
    box(f"Motor_Foot{i}", (0.06, 0.26, h + 0.01), (x, 0, FLOOR + 0.035 + h / 2), M_PAINT_GREY, pump, bevel=0.006)
box("Motor_Nameplate", (0.10, 0.003, 0.05), (MOT_XC, -(MOT_R + 0.004), Z_SUC + 0.02), M_STEEL, pump, bevel=0.001)
# motor supply cable: terminal box -> along the skid -> off the edge -> into the control cabinet
pipe("Motor_Cable", [(MOT_XC, -0.08, Z_SUC + MOT_R + 0.05), (MOT_XC, -0.21, Z_SUC + MOT_R + 0.05),
                     (MOT_XC, -0.21, FLOOR + 0.012), (MOT_XC, -0.46, FLOOR + 0.012),
                     (-1.95, -0.46, FLOOR + 0.012), (-2.12, -0.46, 0.012), (-2.55, -0.46, 0.012),
                     (-2.55, -0.10, 0.012), (-2.55, -0.10, 0.12)], 0.011, M_BLACK, pump, elbow_r=0.05)

# ---------------------------------------------------------------- piping
paths = {}
sp = empty("COMP_SuctionPipe")
_, paths["suction"] = pipe("Pipe_Suction", [(NOZ_X + 0.12, 0, Z_SUC), (X_PUMP - 0.19, 0, Z_SUC)], PR, M_STEEL, sp)

dp = empty("COMP_DischargePipe")
_, paths["discharge"] = pipe("Pipe_Discharge", [(DIS_X, 0, Z_SUC + 0.27), (DIS_X, 0, Z_DIS), (X_RISER, 0, Z_DIS),
                                                (X_RISER, 0, 1.00)], PR, M_STEEL, dp, elbow_r=0.12)
flange("Pipe_DisFlangeA", (DIS_X, 0, Z_SUC + 0.285), (0, 0, -1), PR, dp)

rp = empty("COMP_ReturnPipe")
_, paths["return"] = pipe("Pipe_Return", [(X_RISER, 0, 1.30), (X_RISER, 0, Z_RET), (X_RES + 0.10, 0, Z_RET),
                                          (X_RES + 0.10, 0, RS_Z1 + 0.13)], PR, M_STEEL, rp, elbow_r=0.12)
flange("Pipe_RetFlangeRes", (X_RES + 0.10, 0, RS_Z1 + 0.135), (0, 0, 1), PR, rp)

for i, x in enumerate((0.15, 1.30)):
    cyl(f"Support_Dis{i}", 0.022, Z_DIS - PR - FLOOR, (x, 0, (FLOOR + Z_DIS - PR) / 2), m=M_GALV, parent=dp, verts=32)
    box(f"Support_DisSaddle{i}", (0.06, 0.11, 0.015), (x, 0, Z_DIS - PR - 0.008), M_GALV, dp, bevel=0.003)
    box(f"Support_DisBase{i}", (0.12, 0.12, 0.012), (x, 0, FLOOR + 0.006), M_GALV, dp, bevel=0.002)
    cyl(f"Support_DisClamp{i}", PR + 0.008, 0.035, (x, 0, Z_DIS), (1, 0, 0), M_GALV, dp, verts=48)
for i, x in enumerate((-0.45, 0.90)):
    cyl(f"Support_Ret{i}", 0.022, Z_RET - PR - FLOOR, (x, 0.18, (FLOOR + Z_RET - PR) / 2), m=M_GALV, parent=rp, verts=32)
    box(f"Support_RetArm{i}", (0.05, 0.20, 0.03), (x, 0.09, Z_RET - PR - 0.015), M_GALV, rp, bevel=0.003)
    box(f"Support_RetBase{i}", (0.12, 0.12, 0.012), (x, 0.18, FLOOR + 0.006), M_GALV, rp, bevel=0.002)
    cyl(f"Support_RetClamp{i}", PR + 0.008, 0.035, (x, 0, Z_RET), (1, 0, 0), M_GALV, rp, verts=48)

# ---------------------------------------------------------------- pressure gauge
g = empty("COMP_Gauge")
cyl("Gauge_Tee", PR * 0.75, 0.10, (X_GAUGE, 0, Z_DIS + 0.06), (0, 0, 1), M_STEEL, g, verts=32)
cyl("Gauge_Isolator", 0.016, 0.06, (X_GAUGE, 0, Z_DIS + 0.13), (0, 0, 1), M_BRASS, g, verts=6, bevel=0.002, smooth=False)
cyl("Gauge_Stem", 0.009, 0.10, (X_GAUGE, 0, Z_DIS + 0.20), (0, 0, 1), M_BRASS, g, verts=24)
GD_Z = Z_DIS + 0.33
GD_R = 0.085
cyl("Gauge_Case", GD_R + 0.008, 0.045, (X_GAUGE, 0.0, GD_Z), (0, 1, 0), M_STEEL, g, verts=96, bevel=0.006)
cyl("Gauge_Bezel", GD_R + 0.012, 0.012, (X_GAUGE, -0.026, GD_Z), (0, 1, 0), M_STEEL, g, verts=96, bevel=0.004)
bpy.ops.mesh.primitive_circle_add(vertices=96, radius=GD_R, fill_type="NGON", location=(X_GAUGE, -0.0335, GD_Z),
                                  rotation=(math.radians(90), 0, 0), calc_uvs=True)
face = bpy.context.active_object
face.name = "Gauge_Face"
finish(face, M_FACE, g, 0)
needle = empty("Gauge_Needle", (X_GAUGE, -0.037, GD_Z), g)
box("Gauge_NeedleBlade", (0.004, 0.002, GD_R * 0.85), (X_GAUGE, -0.037, GD_Z + GD_R * 0.36), M_NEEDLE, needle, bevel=0.0008, segs=1)
cyl("Gauge_NeedleHub", 0.008, 0.005, (X_GAUGE, -0.038, GD_Z), (0, 1, 0), M_BLACK, needle, verts=24)
cyl("Gauge_Glass", GD_R + 0.004, 0.003, (X_GAUGE, -0.042, GD_Z), (0, 1, 0), M_GLASS, g, verts=96, bevel=0)

# ---------------------------------------------------------------- ball valve
v = empty("COMP_Valve")
sphere("Valve_Body", 0.072, (X_VALVE, 0, Z_DIS), M_STEEL, v, scale=(1.25, 1, 1))
for s in (-1, 1):
    tag = "L" if s < 0 else "R"
    cyl(f"Valve_End{tag}", PR * 1.25, 0.06, (X_VALVE + s * 0.09, 0, Z_DIS), (1, 0, 0), M_STEEL, v, verts=6, bevel=0.003, smooth=False)
    flange(f"Valve_Flange{tag}", (X_VALVE + s * 0.135, 0, Z_DIS), (s, 0, 0), PR, v)
cyl("Valve_Bonnet", 0.03, 0.06, (X_VALVE, 0, Z_DIS + 0.08), (0, 0, 1), M_STEEL, v, verts=6, bevel=0.003, smooth=False)
cyl("Valve_Stem", 0.011, 0.06, (X_VALVE, 0, Z_DIS + 0.13), (0, 0, 1), M_STEEL, v, verts=24)
box("Valve_StopPlate", (0.10, 0.10, 0.006), (X_VALVE, 0, Z_DIS + 0.112), M_STEEL, v, bevel=0.002)
handle = empty("Valve_Handle", (X_VALVE, 0, Z_DIS + 0.16), v)
box("Valve_LeverRoot", (0.06, 0.04, 0.018), (X_VALVE + 0.02, 0, Z_DIS + 0.16), M_STEEL, handle, bevel=0.004)
box("Valve_Lever", (0.26, 0.028, 0.012), (X_VALVE + 0.15, 0, Z_DIS + 0.165), M_STEEL, handle, bevel=0.003)
box("Valve_Grip", (0.13, 0.04, 0.026), (X_VALVE + 0.22, 0, Z_DIS + 0.166), M_RED, handle, bevel=0.009, segs=4)
cyl("Valve_Nut", 0.016, 0.014, (X_VALVE, 0, Z_DIS + 0.176), (0, 0, 1), M_GALV, handle, verts=6, bevel=0.0015, smooth=False)

# ---------------------------------------------------------------- Y-strainer on return header
st = empty("COMP_Strainer")
LEG = Vector((-0.5, 0, -0.866))
cyl("Strainer_Body", PR * 1.35, 0.20, (X_STRAINER, 0, Z_RET), (1, 0, 0), M_STEEL, st, verts=48, bevel=0.01)
cyl("Strainer_Leg", PR * 1.15, 0.17, Vector((X_STRAINER, 0, Z_RET)) + LEG * 0.085, LEG, M_STEEL, st, verts=48, bevel=0.008)
cyl("Strainer_Cap", PR * 1.35, 0.03, Vector((X_STRAINER, 0, Z_RET)) + LEG * 0.17, LEG, M_STEEL, st, verts=6, bevel=0.003, smooth=False)
cyl("Strainer_Plug", 0.012, 0.03, Vector((X_STRAINER, 0, Z_RET)) + LEG * 0.195, LEG, M_BRASS, st, verts=6, bevel=0.001, smooth=False)
for s in (-1, 1):
    flange(f"Strainer_Flange{'L' if s < 0 else 'R'}", (X_STRAINER + s * 0.115, 0, Z_RET), (s, 0, 0), PR, st)

# ---------------------------------------------------------------- electromagnetic flow meter on riser
fm = empty("COMP_FlowMeter")
FM_Z0, FM_Z1 = 1.00, 1.30
FM_ZC = (FM_Z0 + FM_Z1) / 2
cyl("FlowMeter_Tube", 0.075, FM_Z1 - FM_Z0 - 0.04, (X_RISER, 0, FM_ZC), (0, 0, 1), M_PAINT_BLUE, fm, verts=64, bevel=0.01)
for i, z in enumerate((FM_Z0, FM_Z1)):
    flange(f"FlowMeter_Flange{i}", (X_RISER, 0, z), (0, 0, -1 if i == 0 else 1), PR, fm, bolts=6)
box("FlowMeter_Neck", (0.04, 0.10, 0.04), (X_RISER, -0.11, FM_ZC), M_HOUSING, fm, bevel=0.006)
box("FlowMeter_Head", (0.15, 0.08, 0.13), (X_RISER, -0.19, FM_ZC), M_HOUSING, fm, bevel=0.016, segs=4)
bpy.ops.mesh.primitive_plane_add(size=1, location=(X_RISER, -0.2315, FM_ZC + 0.01), rotation=(math.radians(90), 0, 0))
disp = bpy.context.active_object
disp.name = "FlowMeter_Display"
disp.scale = (0.11, 0.07, 1)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
finish(disp, M_DISPLAY, fm, 0, smooth=False)
cyl("FlowMeter_Gland", 0.012, 0.03, (X_RISER + 0.06, -0.19, FM_ZC - 0.08), (0, 0, 1), M_BLACK, fm, verts=24)
for i, s in enumerate((-1, 1)):
    cyl(f"FlowMeter_Electrode{i}", 0.014, 0.02, (X_RISER + s * 0.078, 0, FM_ZC), (1, 0, 0), M_STEEL, fm, verts=6, smooth=False)
paths["meter"] = [Vector((X_RISER, 0, FM_Z0)), Vector((X_RISER, 0, FM_Z1))]

# ---------------------------------------------------------------- export metadata
meta = {
    "units": "metres, three.js Y-up",
    "flow_path": [to_three(p) for p in (paths["suction"] + paths["discharge"] + paths["meter"] + paths["return"])],
    "segments": {k: [to_three(p) for p in v_] for k, v_ in paths.items()},
    "pipe_radius": PR,
    "anchors": {
        "COMP_Reservoir": to_three(Vector((X_RES, 0, 0.7))),
        "COMP_SuctionPipe": to_three(Vector(((NOZ_X + X_PUMP) / 2, 0, Z_SUC))),
        "COMP_Pump": to_three(Vector((X_PUMP + 0.25, 0, Z_SUC))),
        "COMP_DischargePipe": to_three(Vector((0.0, 0, Z_DIS))),
        "COMP_Gauge": to_three(Vector((X_GAUGE, 0, GD_Z))),
        "COMP_Valve": to_three(Vector((X_VALVE, 0, Z_DIS))),
        "COMP_FlowMeter": to_three(Vector((X_RISER, 0, FM_ZC))),
        "COMP_ReturnPipe": to_three(Vector((-0.2, 0, Z_RET))),
        "COMP_Strainer": to_three(Vector((X_STRAINER, 0, Z_RET))),
    },
}
with open(os.path.join(OUT, "flow_path.json"), "w") as f:
    json.dump(meta, f, indent=1)

bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "machine.glb"), export_format="GLB",
                          export_apply=True, export_yup=True, export_cameras=False, export_lights=False)

# ---------------------------------------------------------------- beauty render setup
cam_target = empty("CamTarget", (0.15, 0, 0.72))
cam_data = bpy.data.cameras.new("Cam")
cam_data.lens = 38
cam = bpy.data.objects.new("Camera", cam_data)
cam.location = (2.6, -4.3, 2.15)
col.objects.link(cam)
c = cam.constraints.new("TRACK_TO")
c.target = cam_target
scene.camera = cam


def area(name, loc, energy, size, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = energy
    ld.size = size
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    col.objects.link(lo)
    tc = lo.constraints.new("TRACK_TO")
    tc.target = cam_target
    return lo


area("Key", (3.0, -3.0, 4.0), 900, 3.0, (1.0, 0.96, 0.9))
area("Fill", (-4.0, -2.5, 2.0), 300, 4.0, (0.85, 0.9, 1.0))
area("Rim", (0.5, 4.0, 3.5), 600, 3.0)
bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, 0))
ground = bpy.context.active_object
ground.name = "StudioFloor"
finish(ground, mat("Concrete", srgb("8a8f93"), 0.0, 0.85), None, 0, smooth=False)
world = bpy.data.worlds.new("World")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs["Color"].default_value = (0.09, 0.1, 0.11, 1)
bg.inputs["Strength"].default_value = 0.6

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "machine.blend"))

if RENDER:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 96
    scene.cycles.use_denoising = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for t in ("OPTIX", "CUDA", "HIP", "ONEAPI"):
            try:
                prefs.compute_device_type = t
                prefs.get_devices()
                if any(d.type == t for d in prefs.devices):
                    for d in prefs.devices:
                        d.use = True
                    scene.cycles.device = "GPU"
                    break
            except Exception:
                continue
    except Exception:
        pass
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.filepath = os.path.join(OUT, "preview.png")
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        pass
    bpy.ops.render.render(write_still=True)

print("BUILD_OK", OUT)
