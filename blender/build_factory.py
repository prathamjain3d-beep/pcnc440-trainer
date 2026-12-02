"""Builds the P-101 transfer pump inside a realistic factory hall.

  blender -b -P build_factory.py -- <out_dir> [--hero] [--pano] [--texres 1024]

1. Runs build_machine.py (the pump skid) without exporting.
2. Bakes seamless PBR texture sets (concrete, paint, brushed steel, galvanised,
   rubber) from procedural Cycles shaders, made tileable with numpy.
3. Re-materials the machine with textured PBR and world-scale box UVs.
4. Adds the hall (floor, block + corrugated walls, steel columns, roof,
   skylights, high-bay lamps), floor safety markings, bollards, props, the
   control cabinet with HMI and buttons, tag plates and pipe labels.
5. Exports factory.glb, optional Cycles hero render and an equirectangular
   HDR panorama used as the web environment map.
"""
import bpy, bmesh, math, os, sys
import numpy as np
from mathutils import Vector

ARGV = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = os.path.abspath(ARGV[0] if ARGV else ".")
HERO = "--hero" in ARGV
PANO = "--pano" in ARGV
TEXRES = int(ARGV[ARGV.index("--texres") + 1]) if "--texres" in ARGV else 1024
HERE = os.path.dirname(os.path.abspath(__file__))
TEXDIR = os.path.join(HERE, "textures")
os.makedirs(TEXDIR, exist_ok=True)

# ---------------------------------------------------------------- 1. machine
src = open(os.path.join(HERE, "build_machine.py"), encoding="utf-8").read()
src = src.split("bpy.context.view_layer.update()\nbpy.ops.export_scene.gltf")[0]
sys.argv = [sys.argv[0], "--", OUT_DIR]
G = {"__name__": "machine", "__file__": os.path.join(HERE, "build_machine.py")}
exec(compile(src, "build_machine.py", "exec"), G)
scene = bpy.context.scene
machine_objs = set(bpy.data.objects)
box, cyl, sphere, join, finish, empty, set_parent, mat, srgb = (
    G[k] for k in ("box", "cyl", "sphere", "join", "finish", "empty", "set_parent", "mat", "srgb"))

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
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
                print("CYCLES DEVICE", t)
                break
        except Exception:
            continue
except Exception:
    pass


# ---------------------------------------------------------------- 2. texture baking
def nodes_of(m):
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    return nt


class NB:
    """Tiny node-graph helper."""
    def __init__(self, nt):
        self.nt, self.n, self.l = nt, nt.nodes, nt.links

    def node(self, t, **props):
        n = self.n.new(t)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, a, b):
        self.l.new(a, b)

    def val(self, x, sock):
        if isinstance(x, (int, float)):
            sock.default_value = x
        else:
            self.link(x, sock)

    def math(self, op, a, b=0.0, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.val(a, n.inputs[0])
        self.val(b, n.inputs[1])
        return n.outputs[0]

    def noise(self, vec, scale, detail=4.0, rough=0.5, dist=0.0):
        n = self.node("ShaderNodeTexNoise")
        self.link(vec, n.inputs["Vector"])
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = rough
        n.inputs["Distortion"].default_value = dist
        return n.outputs["Fac"]

    def voronoi(self, vec, scale, feature="F1", out="Distance"):
        n = self.node("ShaderNodeTexVoronoi", feature=feature)
        self.link(vec, n.inputs["Vector"])
        n.inputs["Scale"].default_value = scale
        return n.outputs[out]

    def ramp(self, x, lo, hi):
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        self.val(x, n.inputs["Value"])
        n.inputs["From Min"].default_value = lo
        n.inputs["From Max"].default_value = hi
        return n.outputs["Result"]

    def coords(self, tile, stretch=(1, 1, 1)):
        tc = self.node("ShaderNodeTexCoord")
        mp = self.node("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (tile * stretch[0], tile * stretch[1], tile * stretch[2])
        self.link(tc.outputs["UV"], mp.inputs["Vector"])
        return mp.outputs["Vector"]


def add(b, *terms):
    acc = terms[0]
    for t in terms[1:]:
        acc = b.math("ADD", acc, t)
    return acc


def w(b, x, k, centre=0.0):
    """k * (x - centre)"""
    return b.math("MULTIPLY", b.math("SUBTRACT", x, centre) if centre else x, k)


# Each recipe returns ((tone, tint_rgb), roughness, height), coordinates in metres.
def recipe_concrete(b, v):
    large, mid, fine = b.noise(v, 0.35, 3, 0.55), b.noise(v, 2.2, 6, 0.6), b.noise(v, 45, 2, 0.5)
    stain = b.ramp(b.noise(v, 0.6, 5, 0.65, 0.4), 0.56, 0.68)
    oil = b.ramp(b.voronoi(v, 0.8), 0.18, 0.05)
    tone = add(b, 0.5, w(b, large, 0.22, 0.5), w(b, mid, 0.12, 0.5), w(b, fine, 0.10, 0.5), w(b, stain, -0.10), w(b, oil, -0.16))
    rough = b.math("ADD", add(b, 0.70, w(b, mid, 0.3, 0.5), w(b, stain, -0.25)), w(b, oil, -0.35), clamp=True)
    crack = b.ramp(b.voronoi(v, 0.9, feature="DISTANCE_TO_EDGE"), 0.006, 0.0)
    return (tone, (1.0, 0.98, 0.94)), rough, add(b, w(b, fine, 0.6), w(b, crack, -0.8))


def recipe_paint(b, v):
    dirt = b.ramp(b.noise(v, 2.5, 6, 0.65, 0.3), 0.5, 0.75)
    smudge, fine = b.noise(v, 9, 3, 0.5), b.noise(v, 180, 1, 0.5)
    tone = add(b, 1.0, w(b, dirt, -0.22), w(b, smudge, -0.06))
    rough = b.math("ADD", add(b, 0.32, w(b, dirt, 0.33)), w(b, smudge, 0.12, 0.5), clamp=True)
    return (tone, (1.0, 0.97, 0.92)), rough, w(b, fine, 0.4)


def recipe_brushed(b, v):
    streak = b.noise(b.coords(1.0, (1, 60, 1)), 8, 2, 0.5)
    streak2 = b.noise(b.coords(1.0, (1, 220, 1)), 20, 1, 0.5)
    smudge = b.ramp(b.noise(v, 3, 5, 0.6, 0.2), 0.58, 0.8)
    tone = add(b, 0.92, w(b, streak, 0.06, 0.5), w(b, smudge, -0.04))
    rough = b.math("ADD", add(b, 0.2, w(b, streak2, 0.1)), w(b, smudge, 0.1), clamp=True)
    return (tone, (1.0, 1.0, 1.0)), rough, w(b, streak2, 0.5)


def recipe_galv(b, v):
    sep = b.node("ShaderNodeSeparateColor")
    b.link(b.voronoi(v, 45, out="Color"), sep.inputs["Color"])
    cr = sep.outputs[0]
    edge = b.ramp(b.voronoi(v, 45, feature="DISTANCE_TO_EDGE"), 0.015, 0.0)
    dirt = b.ramp(b.noise(v, 3, 5, 0.6), 0.55, 0.78)
    tone = add(b, 0.86, w(b, cr, 0.07), w(b, dirt, -0.12))
    rough = b.math("ADD", add(b, 0.38, w(b, cr, 0.12)), w(b, dirt, 0.15), clamp=True)
    return (tone, (1.0, 1.0, 1.0)), rough, add(b, w(b, edge, 0.15), w(b, cr, 0.1))


def recipe_rubber(b, v):
    n = b.noise(v, 30, 3, 0.5)
    d = b.ramp(b.noise(v, 4, 4, 0.6), 0.5, 0.7)
    return (add(b, 0.95, w(b, d, 0.25)), (1.0, 1.0, 1.0)), add(b, 0.7, w(b, n, 0.15)), w(b, n, 0.5)


RECIPES = {  # name: (recipe, world size of one tile in metres)
    "concrete": (recipe_concrete, 4.0),
    "paint": (recipe_paint, 1.5),
    "brushed": (recipe_brushed, 0.6),
    "galv": (recipe_galv, 0.8),
    "rubber": (recipe_rubber, 0.5),
}


def seamless(arr):
    """Cross-fade with a half-offset copy so the image tiles without seams."""
    h, wd, _ = arr.shape
    sh = np.roll(arr, (h // 2, wd // 2), axis=(0, 1))
    y = np.minimum(np.arange(h), h - 1 - np.arange(h))[:, None] / (h * 0.25)
    x = np.minimum(np.arange(wd), wd - 1 - np.arange(wd))[None, :] / (wd * 0.25)
    m = np.clip(np.minimum(x, y), 0, 1)
    m = (m * m * (3 - 2 * m))[..., None]
    return arr * m + sh * (1 - m)


def bake_set(key):
    recipe, tile = RECIPES[key]
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, -50))
    plane = bpy.context.active_object
    plane.name = f"__bake_{key}"
    imgs = {}
    for chan in ("color", "rough", "normal"):
        m = bpy.data.materials.new(f"__bake_{key}_{chan}")
        nt = nodes_of(m)
        b = NB(nt)
        (tone, tint), rough, height = recipe(b, b.coords(tile))
        out = b.node("ShaderNodeOutputMaterial")
        if chan == "normal":
            bsdf = b.node("ShaderNodeBsdfPrincipled")
            bump = b.node("ShaderNodeBump")
            bump.inputs["Strength"].default_value = 0.6
            bump.inputs["Distance"].default_value = 0.02 / tile
            b.link(height, bump.inputs["Height"])
            b.link(bump.outputs["Normal"], bsdf.inputs["Normal"])
            b.link(bsdf.outputs[0], out.inputs["Surface"])
        else:
            em = b.node("ShaderNodeEmission")
            if chan == "color":
                comb = b.node("ShaderNodeCombineColor")
                for i in range(3):
                    b.link(b.math("MULTIPLY", tone, tint[i]), comb.inputs[i])
                b.link(comb.outputs[0], em.inputs["Color"])
            else:
                b.link(rough, em.inputs["Color"])
            b.link(em.outputs[0], out.inputs["Surface"])
        img = bpy.data.images.new(f"{key}_{chan}", TEXRES, TEXRES, float_buffer=False)
        img.colorspace_settings.name = "sRGB" if chan == "color" else "Non-Color"
        tn = b.node("ShaderNodeTexImage")
        tn.image = img
        nt.nodes.active = tn
        tn.select = True
        plane.data.materials.clear()
        plane.data.materials.append(m)
        scene.cycles.samples = 4 if chan != "normal" else 8
        with bpy.context.temp_override(active_object=plane, object=plane, selected_objects=[plane], selected_editable_objects=[plane]):
            bpy.ops.object.bake(type="EMIT" if chan != "normal" else "NORMAL", normal_space="TANGENT", margin=0, use_clear=True)
        px = np.empty(TEXRES * TEXRES * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape(TEXRES, TEXRES, 4)
        px[..., :3] = seamless(px[..., :3])
        img.pixels.foreach_set(px.ravel())
        img.filepath_raw = os.path.join(TEXDIR, f"{key}_{chan}.png")
        img.file_format = "PNG"
        img.save()
        imgs[chan] = img
        bpy.data.materials.remove(m)
    bpy.data.objects.remove(plane)
    return imgs, tile


TEX = {}
for k in RECIPES:
    TEX[k] = bake_set(k)
    print("BAKED", k)


def textured(m, key, color, metallic, rough_scale=1.0, normal_strength=1.0, coat=0.0):
    """Rebuild material m as textured PBR in an exporter-friendly layout."""
    imgs, tile = TEX[key]
    nt = nodes_of(m)
    b = NB(nt)
    tc = b.node("ShaderNodeTexCoord")
    mp = b.node("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1 / tile, 1 / tile, 1)
    b.link(tc.outputs["UV"], mp.inputs["Vector"])
    bsdf = b.node("ShaderNodeBsdfPrincipled")
    out = b.node("ShaderNodeOutputMaterial")
    b.link(bsdf.outputs[0], out.inputs["Surface"])
    t_col, t_r, t_n = (b.node("ShaderNodeTexImage") for _ in range(3))
    t_col.image, t_r.image, t_n.image = imgs["color"], imgs["rough"], imgs["normal"]
    for t in (t_col, t_r, t_n):
        b.link(mp.outputs[0], t.inputs["Vector"])
    mix = b.node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY")
    mix.inputs[0].default_value = 1.0
    b.link(t_col.outputs["Color"], mix.inputs[6])
    mix.inputs[7].default_value = (*color, 1)
    b.link(mix.outputs[2], bsdf.inputs["Base Color"])
    if abs(rough_scale - 1) > 1e-3:
        b.link(b.math("MULTIPLY", t_r.outputs["Color"], rough_scale, clamp=True), bsdf.inputs["Roughness"])
    else:
        b.link(t_r.outputs["Color"], bsdf.inputs["Roughness"])
    nm = b.node("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = normal_strength
    b.link(t_n.outputs["Color"], nm.inputs["Color"])
    b.link(nm.outputs[0], bsdf.inputs["Normal"])
    bsdf.inputs["Metallic"].default_value = metallic
    if coat and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.15
    return m


# ---------------------------------------------------------------- 3. machine re-material
MAT_PLAN = {
    "Stainless": ("brushed", "c3c8cc", 1.0, 1.0),
    "BrushedSteel": ("brushed", "b2b8bd", 1.0, 1.15),
    "Galvanised": ("galv", "a9b0b5", 0.9, 1.0),
    "CheckerPlate": ("brushed", "8a9298", 0.9, 1.6),
    "PumpBlue": ("paint", "1d5a8a", 0.0, 1.0),
    "MotorGrey": ("paint", "56606a", 0.0, 1.0),
    "SkidYellow": ("paint", "e0a31a", 0.0, 1.0),
    "HandleRed": ("paint", "b8261c", 0.0, 0.8),
    "GuardOrange": ("paint", "e06a1b", 0.0, 1.0),
    "TransmitterHousing": ("paint", "dfe2e4", 0.0, 0.9),
    "Rubber": ("rubber", "1a1c1e", 0.0, 1.0),
    "Brass": ("brushed", "c8a04a", 1.0, 1.0),
}
for name, (k, c, metal, rs) in MAT_PLAN.items():
    textured(bpy.data.materials[name], k, srgb(c), metal, rs, coat=0.35 if k == "paint" else 0.0)

# ---------------------------------------------------------------- 4. factory hall
fac = bpy.data.collections.new("Factory")
scene.collection.children.link(fac)
G["col"] = fac  # build_machine helpers link new objects into G["col"]
col = fac


def M(name, key, hexc, metal=0.0, rs=1.0, coat=0.0):
    return textured(bpy.data.materials.new(name), key, srgb(hexc), metal, rs, coat=coat)


def plain(name, hexc, rough=0.5, metal=0.0, emit=None, strength=0.0, alpha=1.0):
    return mat(name, srgb(hexc), metal, rough, alpha=alpha, emission=srgb(emit) if emit else None, estrength=strength)


MF_CONC = M("FloorConcrete", "concrete", "b9b4ab")
MF_BLOCK = M("BlockWall", "paint", "9aa1a5", rs=1.25)
MF_CLAD = M("Cladding", "paint", "c9d0d4", 0.2, rs=0.9)
MF_STEEL = M("StructSteel", "paint", "4f6475", 0.1)
MF_ROOF = M("RoofDeck", "galv", "8b9399", 0.7, 1.2)
MF_YEL = M("SafetyYellow", "paint", "f2b705", rs=0.8)
MF_LINE = M("FloorPaint", "paint", "f0c11a", rs=0.6)
MF_PANEL = M("PanelRAL7035", "paint", "c5c7c4", rs=0.8, coat=0.3)
MF_DARK = M("DarkPlastic", "rubber", "2a2d30", rs=0.8)
MF_GALV = bpy.data.materials["Galvanised"]
MF_WOOD = M("PalletWood", "rubber", "9c7a52", rs=1.1)
ML_LAMP = plain("LampEmit", "ffffff", 0.3, emit="fff3e0", strength=6)
ML_SKY = plain("SkylightEmit", "ffffff", 0.3, emit="e8f1ff", strength=3)
M_GREEN = plain("BtnGreen", "1fa64a", 0.35)
M_RED = plain("BtnRed", "d1261c", 0.3)
M_BLACKP = plain("BlackPrint", "111315", 0.6)
M_WHITEP = plain("WhitePlate", "f2f2ee", 0.5)
M_PIPEGREEN = plain("PipeGreen", "1e8a4a", 0.5)
M_HMI = plain("HMIScreen", "0b1620", 0.25, emit="12324a", strength=0.6)
M_LAMPG = plain("PilotGreen", "1ea64a", 0.2, emit="1ea64a", strength=0.0)
M_LAMPR = plain("PilotRed", "d1261c", 0.2, emit="d1261c", strength=0.0)
M_LAMPW = plain("PilotWhite", "e8e8e8", 0.2, emit="ffffff", strength=2.0)
M_IBC = plain("IBCPoly", "e9ecea", 0.35, alpha=0.85)
M_FIRE = plain("ExtRed", "c4161c", 0.3)
M_BLUE = plain("SignBlue", "1458a8", 0.5)
M_SIGNG = plain("SignGreen", "157a3c", 0.5)

X0, X1, Y0, Y1, H = -11.0, 13.0, -9.0, 7.0, 8.0

bpy.ops.mesh.primitive_plane_add(size=1, location=((X0 + X1) / 2, (Y0 + Y1) / 2, 0))
fl = bpy.context.active_object
fl.name = "Hall_Floor"
fl.scale = (X1 - X0, Y1 - Y0, 1)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
finish(fl, MF_CONC, None, 0, smooth=False)


def corrugated(name, p0, p1, z0, z1, inward):
    """Trapezoidal-profile cladding sheet between p0 and p1, ribs pointing `inward`."""
    d = (p1 - p0).normalized()
    L = (p1 - p0).length
    nrm = Vector(inward).normalized()
    period, amp = 0.2, 0.025
    prof = [(0.0, 0), (0.06, 0), (0.08, 1), (0.16, 1), (0.18, 0)]
    xs = []
    k = 0
    while k * period < L:
        for t, a in prof:
            s = k * period + t
            if s <= L:
                xs.append((s, a))
        k += 1
    bm = bmesh.new()
    rows = [[bm.verts.new(p0 + d * s + nrm * (a * amp) + Vector((0, 0, z))) for s, a in xs] for z in (z0, z1)]
    for i in range(len(xs) - 1):
        bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    if bm.faces and bm.faces[0].normal.dot(nrm) < 0:
        for f in bm.faces:
            f.normal_flip()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    col.objects.link(o)
    finish(o, MF_CLAD, None, 0, smooth=False)
    return o


walls = [((X0, Y1), (X1, Y1), (0, -1, 0)), ((X0, Y0), (X0, Y1), (1, 0, 0)),
         ((X1, Y1), (X1, Y0), (-1, 0, 0)), ((X1, Y0), (X0, Y0), (0, 1, 0))]
for i, (a, b_, n) in enumerate(walls):
    a3, b3, n3 = Vector((*a, 0)), Vector((*b_, 0)), Vector(n)
    mid, L = (a3 + b3) / 2, (b3 - a3).length
    horiz = abs(b3.x - a3.x) > 0.1
    box(f"Hall_Block{i}", (L if horiz else 0.25, 0.25 if horiz else L, 1.4), (mid.x, mid.y, 0.7), MF_BLOCK, None, bevel=0.01)
    corrugated(f"Hall_Clad{i}", a3 + n3 * 0.12, b3 + n3 * 0.12, 1.4, H, n)
    box(f"Hall_Kerb{i}", (L if horiz else 0.08, 0.08 if horiz else L, 0.1),
        (mid.x + n[0] * 0.17, mid.y + n[1] * 0.17, 0.05), MF_YEL, None, bevel=0.005)

box("Hall_DoorFrame", (0.3, 4.6, 4.6), (X1 - 0.05, -1.0, 2.3), MF_STEEL, None, bevel=0.01)
join([box(f"Hall_DoorSlat{k}", (0.06, 4.0, 0.1), (X1 - 0.22, -1.0, 0.06 + k * 0.105), MF_CLAD, None, bevel=0.008)
      for k in range(40)], "Hall_RollDoor")


def ibeam(name, base, length, along="z", m=None, wd=0.3, dp=0.3, tf=0.02, tw=0.012):
    m = m or MF_STEEL
    x, y, z = base
    if along == "z":
        parts = [box(name + "_f1", (wd, tf, length), (x, y - dp / 2 + tf / 2, z + length / 2), m, None, bevel=0.003),
                 box(name + "_f2", (wd, tf, length), (x, y + dp / 2 - tf / 2, z + length / 2), m, None, bevel=0.003),
                 box(name + "_w", (tw, dp, length), (x, y, z + length / 2), m, None, bevel=0.002)]
    elif along == "x":
        parts = [box(name + "_f1", (length, wd, tf), (x + length / 2, y, z + dp / 2 - tf / 2), m, None, bevel=0.003),
                 box(name + "_f2", (length, wd, tf), (x + length / 2, y, z - dp / 2 + tf / 2), m, None, bevel=0.003),
                 box(name + "_w", (length, tw, dp), (x + length / 2, y, z), m, None, bevel=0.002)]
    else:  # along y
        parts = [box(name + "_f1", (wd, length, tf), (x, y + length / 2, z + dp / 2 - tf / 2), m, None, bevel=0.003),
                 box(name + "_f2", (wd, length, tf), (x, y + length / 2, z - dp / 2 + tf / 2), m, None, bevel=0.003),
                 box(name + "_w", (tw, length, dp), (x, y + length / 2, z), m, None, bevel=0.002)]
    return join(parts, name)


for i, x in enumerate(np.arange(X0 + 1, X1, 6.0)):
    x = float(x)
    ibeam(f"Col_B{i}", (x, Y1 - 0.35, 0), H)
    ibeam(f"Col_F{i}", (x, Y0 + 0.35, 0), H)
    box(f"Col_BaseB{i}", (0.45, 0.45, 0.03), (x, Y1 - 0.35, 0.015), MF_STEEL, None)
    box(f"Col_BaseF{i}", (0.45, 0.45, 0.03), (x, Y0 + 0.35, 0.015), MF_STEEL, None)
    ibeam(f"Rafter{i}", (x, Y0, H - 0.45), Y1 - Y0, along="y", dp=0.5)
for i, y in enumerate((Y0 + 0.6, Y1 - 0.6)):
    ibeam(f"CraneRail{i}", (X0, y, 6.2), X1 - X0, along="x", dp=0.4, wd=0.25)
box("Hall_Roof", (X1 - X0, Y1 - Y0, 0.05), ((X0 + X1) / 2, (Y0 + Y1) / 2, H + 0.03), MF_ROOF, None, bevel=0)
for i, y in enumerate((-5.0, -1.0, 3.0)):
    box(f"Skylight{i}", (X1 - X0 - 2, 1.2, 0.02), ((X0 + X1) / 2, y, H - 0.01), ML_SKY, None, bevel=0)
for i, y in enumerate(np.arange(Y0 + 1, Y1, 1.5)):
    if min(abs(float(y) - s) for s in (-5.0, -1.0, 3.0)) > 0.7:
        box(f"Purlin{i}", (X1 - X0, 0.08, 0.16), ((X0 + X1) / 2, float(y), H - 0.12), MF_STEEL, None, bevel=0.003)

lamp_pos = [(float(x), y) for x in np.arange(-7.0, 11.0, 4.5) for y in (-4.5, 0.5, 4.5)]
for i, (x, y) in enumerate(lamp_pos):
    cyl(f"Lamp{i}_Cord", 0.006, 1.3, (x, y, H - 0.65), m=MF_DARK, verts=8, bevel=0)
    cyl(f"Lamp{i}_Body", 0.22, 0.12, (x, y, H - 1.36), m=MF_STEEL, verts=48, bevel=0.01)
    cyl(f"Lamp{i}_Fins", 0.18, 0.1, (x, y, H - 1.25), m=MF_DARK, verts=24, bevel=0.005)
    cyl(f"Lamp{i}_LED", 0.2, 0.01, (x, y, H - 1.425), m=ML_LAMP, verts=48, bevel=0)


def floor_line(name, a, b_, wd=0.08):
    a, b_ = Vector((*a, 0.002)), Vector((*b_, 0.002))
    d = b_ - a
    return box(name, (d.length, wd, 0.004), (a + b_) / 2, MF_LINE, None, rot=(0, 0, math.atan2(d.y, d.x)), bevel=0)


zone = [(-3.5, -1.15), (2.7, -1.15), (2.7, 1.2), (-3.5, 1.2)]
for i in range(4):
    floor_line(f"Mark_Zone{i}", zone[i], zone[(i + 1) % 4], 0.1)
for i, y in enumerate((-2.8, -4.4)):
    floor_line(f"Mark_Walk{i}", (X0 + 0.5, y), (X1 - 0.5, y), 0.1)
for k in range(7):
    floor_line(f"Mark_Hatch{k}", (-3.35 + k * 0.12, -1.1), (-3.35 + k * 0.12 + 0.25, -0.75), 0.05)
for i, (x, y) in enumerate([(-3.6, -1.3), (2.85, -1.3), (2.85, 1.35)]):
    cyl(f"Bollard{i}", 0.06, 1.1, (x, y, 0.55), m=MF_YEL, verts=32, bevel=0.01)
    for j, z in enumerate((0.75, 0.95)):
        cyl(f"Bollard{i}_band{j}", 0.0605, 0.07, (x, y, z), m=MF_DARK, verts=32, bevel=0)
    cyl(f"Bollard{i}_base", 0.11, 0.015, (x, y, 0.008), m=MF_STEEL, verts=32)

# ---------------------------------------------------------------- props
BRUSH = bpy.data.materials["BrushedSteel"]
cyl("Silo_Shell", 1.25, 5.2, (-7.3, 4.2, 3.0), m=BRUSH, verts=96, bevel=0.01)
sphere("Silo_Top", 1.25, (-7.3, 4.2, 5.6), BRUSH, None, scale=(1, 1, 0.3), segs=64)
for i, a in enumerate(range(0, 360, 90)):
    r = math.radians(a)
    cyl(f"Silo_Leg{i}", 0.08, 0.6, (-7.3 + math.cos(r) * 1.0, 4.2 + math.sin(r) * 1.0, 0.3), m=MF_STEEL, verts=16)
for i in range(2):
    cyl(f"Silo_Rail{i}", 0.02, 5.4, (-5.98, 3.55 + i * 0.45, 2.9), m=MF_YEL, verts=12)
join([cyl(f"Silo_Rung{k}", 0.012, 0.45, (-5.98, 3.775, 0.4 + k * 0.3), (0, 1, 0), MF_GALV, verts=8, bevel=0) for k in range(17)], "Silo_Rungs")


def ibc(name, x, y):
    box(name + "_Pallet", (1.2, 1.0, 0.15), (x, y, 0.075), MF_GALV, None, bevel=0.01)
    box(name + "_Tank", (1.1, 0.92, 0.95), (x, y, 0.63), M_IBC, None, bevel=0.06, segs=4)
    cage = []
    for k in range(7):
        xx = x - 0.56 + k * 0.187
        for s in (-0.48, 0.48):
            cage.append(cyl(f"{name}_v{k}{s}", 0.008, 1.0, (xx, y + s, 0.65), m=MF_GALV, verts=8, bevel=0))
    for k in range(5):
        z = 0.2 + k * 0.225
        for s in (-0.48, 0.48):
            cage.append(cyl(f"{name}_h{k}{s}", 0.008, 1.14, (x, y + s, z), (1, 0, 0), MF_GALV, verts=8, bevel=0))
        for s in (-0.57, 0.57):
            cage.append(cyl(f"{name}_d{k}{s}", 0.008, 0.98, (x + s, y, z), (0, 1, 0), MF_GALV, verts=8, bevel=0))
    join(cage, name + "_Cage")
    cyl(name + "_Cap", 0.08, 0.04, (x, y, 1.13), m=MF_DARK, verts=24)
    cyl(name + "_Tap", 0.04, 0.12, (x, y - 0.52, 0.3), (0, 1, 0), MF_DARK, verts=16)


for i, (x, y) in enumerate([(6.0, 4.6), (7.35, 4.6), (6.0, 3.3)]):
    ibc(f"IBC{i}", x, y)
for i, x in enumerate((9.0, 11.6)):
    for j, y in enumerate((5.7, 6.6)):
        box(f"Rack_Up{i}{j}", (0.09, 0.07, 4.2), (x, y, 2.1), MF_STEEL, None, bevel=0.004)
for k, z in enumerate((0.15, 1.6, 3.05)):
    for j, y in enumerate((5.7, 6.6)):
        box(f"Rack_Beam{k}{j}", (2.6, 0.05, 0.12), (10.3, y, z), MF_YEL, None, bevel=0.004)
    for bx in range(4):
        hh = 0.5 + 0.1 * ((bx + k) % 3)
        box(f"Rack_Box{k}{bx}", (0.55, 0.7, hh), (9.25 + bx * 0.68, 6.15, z + 0.06 + hh / 2),
            MF_WOOD if (bx + k) % 2 else MF_CLAD, None, bevel=0.01)

box("Bench_Top", (2.0, 0.75, 0.05), (-7.0, -7.9, 0.9), MF_WOOD, None, bevel=0.006)
for i, (dx, dy) in enumerate([(-0.95, -0.33), (0.95, -0.33), (-0.95, 0.33), (0.95, 0.33)]):
    box(f"Bench_Leg{i}", (0.05, 0.05, 0.88), (-7.0 + dx, -7.9 + dy, 0.44), MF_STEEL, None)
cyl("Fire_Ext", 0.085, 0.5, (-9.0, Y1 - 0.62, 0.95), m=M_FIRE, verts=32, bevel=0.02)
cyl("Fire_ExtHead", 0.03, 0.1, (-9.0, Y1 - 0.62, 1.25), m=MF_DARK, verts=16)
box("Fire_Sign", (0.3, 0.01, 0.3), (-9.0, Y1 - 0.5, 1.6), M_FIRE, None, bevel=0.003)


def text(name, body, size, loc, rot=(math.radians(90), 0, 0), m=None, extrude=0.0008):
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    o = bpy.data.objects.new(name, cu)
    o.location = loc
    o.rotation_euler = rot
    col.objects.link(o)
    bpy.context.view_layer.update()
    with bpy.context.temp_override(active_object=o, object=o, selected_objects=[o], selected_editable_objects=[o]):
        bpy.ops.object.convert(target="MESH")
    o = bpy.data.objects[name]
    o.data.materials.clear()
    o.data.materials.append(m or M_BLACKP)
    return o


box("Sign_Safety", (3.2, 0.02, 0.8), (1.0, Y1 - 0.5, 4.2), M_SIGNG, None, bevel=0.005)
text("Sign_SafetyTxt", "SAFETY FIRST  -  WEAR YOUR PPE", 0.2, (1.0, Y1 - 0.515, 4.2), m=M_WHITEP)
for i, (x, label) in enumerate([(-2.0, "EAR\nPROTECTION"), (-0.6, "SAFETY\nGLASSES")]):
    cyl(f"Sign_PPE{i}", 0.25, 0.015, (x, Y1 - 0.5, 2.6), (0, 1, 0), M_BLUE, verts=48)
    text(f"Sign_PPE{i}Txt", label, 0.07, (x, Y1 - 0.51, 2.6), m=M_WHITEP)
text("Sign_Area", "PUMP HOUSE  -  AREA 3", 0.3, (-4.0, Y1 - 0.5, 5.3), m=M_BLACKP)


def tag(name, label, loc, wd=0.16, h=0.055):
    box(name, (wd, 0.004, h), loc, bpy.data.materials["Stainless"], None, bevel=0.0015, segs=1)
    text(name + "_Txt", label, h * 0.55, (loc[0], loc[1] - 0.0035, loc[2]), m=M_BLACKP)


tag("Tag_TK100", "TK-100", (-1.18, -0.356, 0.55))
tag("Tag_P101", "P-101", (0.07, -0.141, 0.36))
tag("Tag_V102", "V-102", (0.95, -0.078, 0.70))
tag("Tag_PI103", "PI-103", (0.40, -0.03, 0.97))
tag("Tag_FT104", "FT-104", (1.70, -0.236, 1.29))
tag("Tag_S105", "S-105", (0.55, -0.06, 1.57))
for i, (x, z, label) in enumerate([(0.0, 0.78, "WATER  >>"), (-0.2, 1.48, "<<  WATER"), (1.35, 0.78, "WATER  >>")]):
    cyl(f"PipeBand{i}", 0.0395, 0.16, (x, 0, z), (1, 0, 0), M_PIPEGREEN, verts=48, bevel=0)
    text(f"PipeBand{i}Txt", label, 0.022, (x, -0.0405, z), m=M_WHITEP)

# ---------------------------------------------------------------- control cabinet (interactive)
pnl = empty("COMP_Panel")
CX, CY, CZ0 = -2.75, 0.0, 0.1
W_, D_, H_ = 0.8, 0.4, 1.7
FY = CY - D_ / 2
box("Panel_Plinth", (W_ + 0.02, D_ + 0.02, 0.1), (CX, CY, 0.05), MF_DARK, pnl, bevel=0.005)
box("Panel_Cabinet", (W_, D_ - 0.03, H_), (CX, CY + 0.015, CZ0 + H_ / 2), MF_PANEL, pnl, bevel=0.008)
box("Panel_Door", (W_ - 0.02, 0.03, H_ - 0.02), (CX, FY + 0.015, CZ0 + H_ / 2), MF_PANEL, pnl, bevel=0.01, segs=3)
box("Panel_Roof", (W_ + 0.04, D_ + 0.04, 0.02), (CX, CY, CZ0 + H_ + 0.01), MF_PANEL, pnl, bevel=0.004)
for i, z in enumerate((0.45, 1.4)):
    box(f"Panel_Hinge{i}", (0.02, 0.03, 0.08), (CX - W_ / 2 + 0.005, FY - 0.005, z), MF_DARK, pnl)
box("Panel_Handle", (0.03, 0.03, 0.16), (CX + W_ / 2 - 0.06, FY - 0.015, 1.05), MF_DARK, pnl, bevel=0.008)
box("Panel_HMIBezel", (0.46, 0.012, 0.3), (CX, FY - 0.006, 1.47), MF_DARK, pnl, bevel=0.01)
bpy.ops.mesh.primitive_plane_add(size=1, location=(CX, FY - 0.0125, 1.47), rotation=(math.radians(90), 0, 0))
hmi = bpy.context.active_object
hmi.name = "HMI_Screen"
hmi.scale = (0.40, 0.25, 1)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
finish(hmi, M_HMI, pnl, 0, smooth=False)
for i, (dx, m_, nm) in enumerate([(-0.18, M_LAMPW, "Lamp_Power"), (0.0, M_LAMPG, "Lamp_Run"), (0.18, M_LAMPR, "Lamp_Fault")]):
    cyl(nm + "_Ring", 0.026, 0.02, (CX + dx, FY - 0.01, 1.2), (0, 1, 0), MF_STEEL, pnl, verts=32)
    sphere(nm, 0.02, (CX + dx, FY - 0.02, 1.2), m_, pnl, scale=(1, 0.5, 1), segs=24)
    text(nm + "_Lbl", ["POWER", "RUNNING", "FAULT"][i], 0.022, (CX + dx, FY - 0.003, 1.14), m=M_BLACKP)
for nm, dx, m_ in (("Btn_Start", -0.12, M_GREEN), ("Btn_Stop", 0.12, M_RED)):
    g = empty(nm, (CX + dx, FY, 0.98), pnl)
    cyl(nm + "_Ring", 0.034, 0.02, (CX + dx, FY - 0.01, 0.98), (0, 1, 0), MF_STEEL, g, verts=32)
    cyl(nm + "_Cap", 0.026, 0.02, (CX + dx, FY - 0.022, 0.98), (0, 1, 0), m_, g, verts=32, bevel=0.004)
    text(nm + "_Lbl", "START" if dx < 0 else "STOP", 0.026, (CX + dx, FY - 0.003, 0.92), m=M_BLACKP)
box("EStop_Plate", (0.14, 0.006, 0.14), (CX, FY - 0.004, 0.74), MF_YEL, pnl, bevel=0.004)
es = empty("Btn_EStop", (CX, FY, 0.74), pnl)
cyl("Btn_EStop_Stem", 0.02, 0.04, (CX, FY - 0.025, 0.74), (0, 1, 0), MF_DARK, es, verts=24)
sphere("Btn_EStop_Cap", 0.045, (CX, FY - 0.05, 0.74), M_RED, es, scale=(1, 0.45, 1), segs=40)
text("EStop_Lbl", "EMERGENCY STOP", 0.018, (CX, FY - 0.008, 0.655), m=M_BLACKP)
box("Panel_Nameplate", (0.36, 0.004, 0.06), (CX, FY - 0.004, 1.68), M_WHITEP, pnl, bevel=0.002)
text("Panel_NameTxt", "P-101  TRANSFER PUMP", 0.028, (CX, FY - 0.0075, 1.68), m=M_BLACKP)
for i, z in enumerate((0.35, 0.55)):
    box(f"Panel_Vent{i}", (0.25, 0.006, 0.08), (CX - 0.2, FY - 0.004, z), MF_DARK, pnl, bevel=0.002)
cyl("Panel_Gland", 0.03, 0.06, (-2.55, -0.10, 0.09), (0, 0, 1), MF_DARK, pnl, verts=24)

# ---------------------------------------------------------------- 5. world-scale box UVs
KEEP_UV = {"Gauge_Face", "FlowMeter_Display", "HMI_Screen"}
bpy.context.view_layer.update()
for o in bpy.data.objects:
    if o.type != "MESH" or o.name in KEEP_UV or o.name.startswith("__bake"):
        continue
    me = o.data
    if me.users > 1:
        o.data = me = me.copy()
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.verify()
    mw = o.matrix_world
    n3 = mw.to_3x3()
    for f in bm.faces:
        n = n3 @ f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for lp in f.loops:
            p = mw @ lp.vert.co
            lp[uv].uv = (p.y, p.z) if ax == 0 else (p.x, p.z) if ax == 1 else (p.x, p.y)
    bm.to_mesh(me)
    bm.free()

# ---------------------------------------------------------------- export
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT_DIR, "factory.glb"), export_format="GLB",
                          export_apply=True, export_yup=True, export_cameras=False, export_lights=False,
                          export_image_format="JPEG", export_jpeg_quality=88)
print("EXPORTED factory.glb")

# ---------------------------------------------------------------- Cycles lighting for renders
for i, (x, y) in enumerate(lamp_pos):
    ld = bpy.data.lights.new(f"LampLight{i}", "SPOT")
    ld.energy = 520
    ld.spot_size = math.radians(120)
    ld.spot_blend = 0.6
    ld.shadow_soft_size = 0.2
    ld.color = (1.0, 0.95, 0.88)
    lo = bpy.data.objects.new(f"LampLight{i}", ld)
    lo.location = (x, y, H - 1.45)
    scene.collection.objects.link(lo)
for i, y in enumerate((-5.0, -1.0, 3.0)):
    ld = bpy.data.lights.new(f"SkyLight{i}", "AREA")
    ld.shape = "RECTANGLE"
    ld.size, ld.size_y = X1 - X0 - 2, 1.2
    ld.energy = 1400
    ld.color = (0.9, 0.95, 1.0)
    lo = bpy.data.objects.new(f"SkyLight{i}", ld)
    lo.location = ((X0 + X1) / 2, y, H - 0.05)
    scene.collection.objects.link(lo)
world = bpy.data.worlds.new("World")
scene.world = world
bg = world.node_tree.nodes.get("Background") if world.node_tree else None
if bg is None:
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.55, 0.6, 0.68, 1)
bg.inputs["Strength"].default_value = 0.08
scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    pass
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, "factory.blend"))

if HERO:
    tgt = empty("HeroTarget", (-0.35, 0.0, 0.85))
    cd = bpy.data.cameras.new("HeroCam")
    cd.lens = 30
    cd.dof.use_dof = True
    cd.dof.focus_object = tgt
    cd.dof.aperture_fstop = 5.6
    cam = bpy.data.objects.new("HeroCam", cd)
    cam.location = (2.9, -4.9, 2.05)
    scene.collection.objects.link(cam)
    cam.constraints.new("TRACK_TO").target = tgt
    scene.camera = cam
    scene.cycles.samples = int(os.environ.get("HERO_SAMPLES", "384"))
    scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = os.path.join(OUT_DIR, "factory_hero.png")
    bpy.ops.render.render(write_still=True)
    print("RENDERED hero")

if PANO:
    for o in machine_objs:
        if o.type == "MESH":
            o.hide_render = True
    cd = bpy.data.cameras.new("PanoCam")
    cd.type = "PANO"
    try:
        cd.panorama_type = "EQUIRECTANGULAR"
    except Exception:
        cd.cycles.panorama_type = "EQUIRECTANGULAR"
    cam = bpy.data.objects.new("PanoCam", cd)
    cam.location = (0.0, -1.0, 1.4)
    cam.rotation_euler = (math.radians(90), 0, math.radians(-90))
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.cycles.samples = 128
    scene.render.resolution_x, scene.render.resolution_y = 2048, 1024
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format = "HDR"
    scene.render.filepath = os.path.join(OUT_DIR, "factory_env.hdr")
    bpy.ops.render.render(write_still=True)
    print("RENDERED pano")

print("FACTORY_OK")
