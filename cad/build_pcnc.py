"""PCNC 440 CAD pipeline: Tormach STEP -> web GLB + rig map.

Usage (in a venv with `pip install cascadio`):
    python -I build_pcnc.py <PCNC_440_w_Stand_and_Enclosure.STEP> <out_dir>

Writes:
    pcnc440.glb       tessellated CAD (OpenCASCADE, 0.2 mm chord tolerance), metres, +Y up, front = -Z
    pcnc440_rig.json  {node_name: {part, grp, mat}} used by the web viewer to
                      group parts into moving axes and assign PBR materials.

Axis groups follow the real kinematics of the PCNC 440:
    X  table (moves left/right on the saddle)
    Y  saddle (moves toward/away from the operator on the base)
    Z  head (moves up/down the column)
    S  rotating spindle nose
    ZB Z bellows (stretches between column and head)
    -  fixed (base, column, cabinet, enclosure, stand)
"""
import json, re, struct, sys, os
import cascadio

step, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
glb = os.path.join(out, "pcnc440.glb")
cascadio.step_to_glb(step, glb, 0.2, 0.35)

# --- STEP assembly tree: NAUO id -> child product name -----------------------
ent = {}
pat = re.compile(r"^#(\d+)\s*=\s*([A-Z_]+)\s*\((.*)\)\s*;\s*$")
KEEP = {"PRODUCT", "PRODUCT_DEFINITION", "PRODUCT_DEFINITION_FORMATION",
        "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE", "NEXT_ASSEMBLY_USAGE_OCCURRENCE"}
for line in open(step, encoding="latin-1"):
    m = pat.match(line.strip())
    if m and m.group(2) in KEEP:
        ent[int(m.group(1))] = (m.group(2), m.group(3))
refs = lambda s: [int(x) for x in re.findall(r"#(\d+)", s)]

def pd_name(pd):
    f = refs(ent[pd][1])[0]
    p = refs(ent[f][1])[0]
    return ent[p][1].split("'")[1].strip("_").strip()

nauo = {}
for t, a in ent.values():
    if t == "NEXT_ASSEMBLY_USAGE_OCCURRENCE":
        r = refs(a)
        nauo[a.split("'")[1]] = pd_name(r[1])

# --- GLB node tree ----------------------------------------------------------
b = open(glb, "rb").read()
j = json.loads(b[20:20 + struct.unpack("<I", b[12:16])[0]])
nodes = j["nodes"]
parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", [])}

def chain(i):
    out = []
    while i is not None:
        m = re.match(r"(NAUO\d+)", nodes[i].get("name", ""))
        if m and m.group(1) in nauo:
            out.append((m.group(1), nauo[m.group(1)]))
        i = parent.get(i)
    return out[::-1]

# Moving groups, identified by inspecting each part's world bounds against the
# spec sheet (table 457 x 160 mm, travels 254 / 159 / 254 mm).
GRP = {
    # X: table and everything bolted to it (X motor, its cover, limit cams)
    "NAUO75": "X", "NAUO79": "X", "NAUO49": "X", "NAUO80": "X", "NAUO77": "X",
    "NAUO82": "X", "NAUO83": "X", "NAUO84": "X", "NAUO48": "X",
    # Y: saddle + way covers carried by it
    "NAUO74": "Y", "NAUO78": "Y", "NAUO44": "Y", "NAUO45": "Y",
    # Z: head casting, spindle housing, head covers
    "NAUO69": "Z", "NAUO64": "Z", "NAUO65": "Z", "NAUO62": "Z",
    "NAUO50": "Z", "NAUO51": "Z", "NAUO54": "Z",
    "NAUO63": "S",
    "NAUO47": "ZB",
}
MAT = {  # explicit material classes for the mill's own parts
    "NAUO75": "table", "NAUO73": "casting", "NAUO66": "casting", "NAUO74": "casting",
    "NAUO69": "casting", "NAUO64": "casting", "NAUO65": "casting", "NAUO62": "spindle",
    "NAUO63": "steel", "NAUO50": "headcover", "NAUO51": "headcover", "NAUO54": "hardware",
    "NAUO80": "motor", "NAUO81": "motor", "NAUO70": "motor", "NAUO76": "casting",
    "NAUO77": "casting", "NAUO79": "casting", "NAUO49": "headcover", "NAUO48": "headcover",
    "NAUO44": "bellows", "NAUO45": "bellows", "NAUO47": "bellows",
    "NAUO67": "headcover", "NAUO68": "casting", "NAUO71": "hardware", "NAUO72": "hardware",
    "NAUO46": "headcover", "NAUO78": "steel", "NAUO82": "steel", "NAUO83": "steel",
    "NAUO84": "steel", "NAUO52": "hardware", "NAUO53": "hardware",
}

def classify(ch):
    names = " ".join(n for _, n in ch).upper()
    leaf = ch[-1][1] if ch else ""
    L = leaf.upper()
    grp, mat = "-", None
    for k, _ in ch:
        grp = GRP.get(k, grp)
        mat = MAT.get(k, mat)
    if mat:
        return grp, mat, leaf
    if ("WINDOW" in L and "HANDLE" not in L) or "CLEAR PANEL" in L or L.endswith("ENCLOSURE DOOR"):
        mat = "glass"
    elif any(k in L for k in ("PHMS", "HINGE", "LATCH", "LEVELING")) or "LATCH" in names:
        mat = "hardware"
    elif "HANDLE" in L:
        mat = "handle"
    elif "ENCLOSURE" in names:
        mat = "enclosure"
    elif "35607" in names or "GLASS HINGE" in names:
        mat = "stand" if "35607" in names else "hardware"
    elif "TUB" in L or "TOP COVER" in L or "TOP BLOCK" in L:
        mat = "pan"
    elif "ELECTRICAL CABINET" in names:
        mat = "cabinet"
    else:
        mat = "hardware"
    return grp, mat, leaf

rig = {}
for i, n in enumerate(nodes):
    if "mesh" not in n:
        continue
    grp, mat, leaf = classify(chain(i))
    rig[n["name"]] = {"part": leaf or n["name"], "grp": grp, "mat": mat}

json.dump(rig, open(os.path.join(out, "pcnc440_rig.json"), "w"), indent=0)
from collections import Counter
print("meshes", len(rig))
for k, v in sorted(Counter((v["grp"], v["mat"]) for v in rig.values()).items()):
    print(k, v)
