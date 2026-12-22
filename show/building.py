"""Render StarSpace46 in Blender Cycles, lit by simulated projectors.

blender -b -P show/building.py -- --visual DIR --out DIR [--start 0 --end 959]

Each projector is a pinhole spot light whose colour comes from the flat wall
video, so windows, stems and the canopy catch or block light as they would on
site. The flat frames are used unmodified.
"""
import argparse
import math
import os
import random
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geometry as g  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--visual", default="")
ap.add_argument("--out", required=True)
ap.add_argument("--start", type=int, default=0)
ap.add_argument("--end", type=int, default=g.FRAMES - 1)
ap.add_argument("--step", type=int, default=1)
ap.add_argument("--samples", type=int, default=32)
ap.add_argument("--percent", type=int, default=100)
ap.add_argument("--shot", choices=("show", "photo", "front"), default="show")
ap.add_argument("--cpu", action="store_true")
ap.add_argument("--save", default="")
ap.add_argument("--look", default="Standard/None/-0.6", help="view transform/look/exposure")
args = ap.parse_args(sys.argv[sys.argv.index("--") + 1:])

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
random.seed(46)


# ---------- materials ----------
def material(name, color, rough=0.8, metal=0.0, emit=None, strength=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if emit:
        p.inputs["Emission Color"].default_value = (*emit, 1)
        p.inputs["Emission Strength"].default_value = strength
    return m


def textured(name, dark, light, scale, stretch, rough, bump=0.15, detail=8, blotch=0.35):
    """Principled surface with streaked noise in world space."""
    m = material(name, light, rough)
    t = m.node_tree
    n, l = t.nodes, t.links
    p = n["Principled BSDF"]
    co = n.new("ShaderNodeNewGeometry")
    mp = n.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = stretch
    l.new(co.outputs["Position"], mp.inputs["Vector"])
    fine = n.new("ShaderNodeTexNoise")
    fine.inputs["Scale"].default_value = scale
    fine.inputs["Detail"].default_value = detail
    l.new(mp.outputs["Vector"], fine.inputs["Vector"])
    big = n.new("ShaderNodeTexNoise")
    big.inputs["Scale"].default_value = 0.55
    big.inputs["Detail"].default_value = 4
    l.new(co.outputs["Position"], big.inputs["Vector"])
    mix = n.new("ShaderNodeMix")
    mix.data_type = "FLOAT"
    mix.inputs["Factor"].default_value = blotch
    l.new(fine.outputs["Fac"], mix.inputs["A"])
    l.new(big.outputs["Fac"], mix.inputs["B"])
    ramp = n.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.36
    ramp.color_ramp.elements[1].position = 0.64
    ramp.color_ramp.elements[0].color = (*dark, 1)
    ramp.color_ramp.elements[1].color = (*light, 1)
    l.new(mix.outputs["Result"], ramp.inputs["Fac"])
    l.new(ramp.outputs["Color"], p.inputs["Base Color"])
    grain = n.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 60
    grain.inputs["Detail"].default_value = 6
    l.new(co.outputs["Position"], grain.inputs["Vector"])
    b = n.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = bump
    b.inputs["Distance"].default_value = 0.01
    l.new(grain.outputs["Fac"], b.inputs["Height"])
    l.new(b.outputs["Normal"], p.inputs["Normal"])
    return m, big, mix


CONCRETE, _, _ = textured("concrete", (0.36, 0.345, 0.325), (0.51, 0.49, 0.465), 3.0, (2.2, 2.2, 0.22), 0.86)
PAVING, _, _ = textured("paving", (0.24, 0.235, 0.225), (0.36, 0.35, 0.335), 2.2, (1, 1, 1), 0.8)
ASPHALT, puddle, _ = textured("asphalt", (0.030, 0.031, 0.034), (0.062, 0.063, 0.067), 9.0, (1, 1, 1), 0.55, bump=0.35)
# Recently rained on: smoother where the large noise is low.
_t = ASPHALT.node_tree
_r = _t.nodes.new("ShaderNodeMapRange")
_r.inputs["From Min"].default_value = 0.40
_r.inputs["From Max"].default_value = 0.60
_r.inputs["To Min"].default_value = 0.10
_r.inputs["To Max"].default_value = 0.46
_t.links.new(puddle.outputs["Fac"], _r.inputs["Value"])
_t.links.new(_r.outputs["Result"], _t.nodes["Principled BSDF"].inputs["Roughness"])

TRIM = material("trim", (0.016, 0.015, 0.014), 0.42, 0.4)
FASCIA = material("fascia", (0.045, 0.036, 0.031), 0.5, 0.3)
JOINT = material("joint", (0.05, 0.047, 0.043), 0.95)
PAINT = material("paint", (0.42, 0.42, 0.40), 0.7)
CURB = material("curb", (0.33, 0.33, 0.32), 0.85)
SILHOUETTE = material("silhouette", (0.012, 0.013, 0.016), 0.95)
ROOFTOP = material("rooftop", (0.03, 0.03, 0.03), 0.95)
GLASS = material("glass", (0.006, 0.008, 0.010), 0.04)
LAMP = material("lamp", (0.8, 0.8, 0.8), 0.5, emit=(1.0, 0.86, 0.62), strength=0.0)
CITY = material("city", (0, 0, 0), 0.9, emit=(1.0, 0.72, 0.40), strength=1.6)


# ---------- mesh helpers ----------
class Batch:
    def __init__(self):
        self.v, self.f = [], []

    def hexa(self, pts):
        """Eight points: bottom ring then top ring, both counter-clockwise from above."""
        i = len(self.v)
        self.v += pts
        self.f += [(i + 3, i + 2, i + 1, i), (i + 4, i + 5, i + 6, i + 7)]
        for a in range(4):
            b = (a + 1) % 4
            self.f.append((i + a, i + b, i + 4 + b, i + 4 + a))

    def box(self, x0, y0, z0, x1, y1, z1):
        ring = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        self.hexa([(x, y, z0) for x, y in ring] + [(x, y, z1) for x, y in ring])

    def build(self, name, mat, bevel=0.0):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        me.update()
        me.materials.append(mat)
        ob = bpy.data.objects.new(name, me)
        scene.collection.objects.link(ob)
        if bevel:
            mod = ob.modifiers.new("bevel", "BEVEL")
            mod.width = bevel
            mod.segments = 2
            mod.limit_method = "ANGLE"
        return ob


wall, stem, joint, glass, frame = Batch(), Batch(), Batch(), Batch(), Batch()


def elevation(panels, side):
    """Local axes: u along the wall, o outward, z up."""
    length = panels * g.PANEL

    def corner(u, o):
        return (g.FRONT + o, u) if side else (u, -o)

    def block(batch, u0, u1, o0, o1, z0, z1):
        (xa, ya), (xb, yb) = corner(u0, o0), corner(u1, o1)
        batch.box(min(xa, xb), min(ya, yb), z0, max(xa, xb), max(ya, yb), z1)

    top = g.ROOF if side else g.SOFFIT
    holes = g.openings(side)
    for i in range(panels * 2 + 1):
        a = 0.0 if i == 0 else (i - 0.5) * g.PITCH
        b = length if i == panels * 2 else (i + 0.5) * g.PITCH
        inner = g.bay(i, panels)
        mine = sorted((h for h in holes if abs(h[0] - inner[0]) < 1e-6), key=lambda h: h[2])
        z = 0.0
        for left, right, low, high, kind in mine:
            if low > z:
                block(wall, a, b, -0.25, 0, z, low)
            block(wall, a, left, -0.25, 0, low, high)
            block(wall, right, b, -0.25, 0, low, high)
            block(glass, left, right, -0.12, -0.10, low, high)
            w = 0.06
            block(frame, left, left + w, -0.12, -0.01, low, high)
            block(frame, right - w, right, -0.12, -0.01, low, high)
            block(frame, left, right, -0.12, -0.012, high - w, high)
            block(frame, left, right, -0.12, -0.012, low, low + w)
            if kind == "door":
                block(frame, left, right, -0.12, -0.012, 2.12, 2.20)
                block(frame, left + 0.12, left + 0.16, -0.05, 0.02, 0.85, 1.35)
            z = high
        block(wall, a, b, -0.25, 0, z, top)
        if i % 2 == 0 and 0 < i < panels * 2:      # joint between panels
            block(joint, i * g.PITCH - 0.008, i * g.PITCH + 0.008, 0, 0.004, 0, top)
        if not any(h[2] < 3.74 < h[3] for h in mine):
            block(joint, a, b, 0, 0.003, 3.735, 3.745)
    for u in g.stems(panels):
        lo = [corner(u - g.STEM_ROOT, 0), corner(u - g.STEM_FRONT, g.STEM_DEPTH),
              corner(u + g.STEM_FRONT, g.STEM_DEPTH), corner(u + g.STEM_ROOT, 0)]
        zt = g.ROOF - 0.04 if side else g.SOFFIT
        stem.hexa([(x, y, 0) for x, y in lo] + [(x, y, zt) for x, y in lo])
        if not side:
            # Canopy beam: narrower at the bottom, running out over the pavement.
            r, f = g.STEM_ROOT, g.STEM_FRONT
            stem.hexa([(u - f, -g.CANOPY, g.BEAM_BOTTOM), (u + f, -g.CANOPY, g.BEAM_BOTTOM),
                       (u + f, -g.STEM_DEPTH + 0.05, g.BEAM_BOTTOM), (u - f, -g.STEM_DEPTH + 0.05, g.BEAM_BOTTOM),
                       (u - r, -g.CANOPY, g.SOFFIT), (u + r, -g.CANOPY, g.SOFFIT),
                       (u + r, -g.STEM_DEPTH + 0.05, g.SOFFIT), (u - r, -g.STEM_DEPTH + 0.05, g.SOFFIT)])


elevation(g.FRONT_PANELS, False)
elevation(g.SIDE_PANELS, True)
soffit = Batch()
soffit.box(0, -g.CANOPY, g.SOFFIT, g.FRONT, 0, g.ROOF - 0.06)
soffit.build("soffit", CONCRETE)
wall.build("wall", CONCRETE)
stem.build("stems", CONCRETE, bevel=0.012)
joint.build("joints", JOINT)
glass.build("glass", GLASS)
frame.build("frames", TRIM)
edge = Batch()
edge.box(-0.04, -g.CANOPY - 0.05, g.ROOF - 0.20, g.FRONT + 0.06, -g.CANOPY, g.ROOF)
edge.box(g.FRONT, -g.CANOPY - 0.05, g.ROOF - 0.20, g.FRONT + 0.06, 0, g.ROOF)
edge.box(-0.04, -g.CANOPY - 0.05, g.ROOF - 0.20, 0, 0, g.ROOF)
edge.box(g.FRONT - 0.02, 0, g.ROOF - 0.05, g.FRONT + g.STEM_DEPTH + 0.05, g.SIDE, g.ROOF + 0.03)
edge.box(g.FRONT + g.STEM_DEPTH - 0.05, 0.05, 0, g.FRONT + g.STEM_DEPTH + 0.05, 0.15, g.ROOF + 0.12)  # downpipe
edge.build("roof edge", FASCIA)
core = Batch()
core.box(0.02, 0.24, 0, g.FRONT - 0.24, g.SIDE, g.ROOF - 0.02)
core.build("core", ROOFTOP)

# ---------- grounds ----------
paving = Batch()
paving.box(-1.0, -1.75, -0.14, g.FRONT + 1.9, 0.1, 0.0)
paving.box(g.FRONT, 0.1, -0.14, g.FRONT + 1.9, g.SIDE + 2, 0.0)
paving.build("paving", PAVING, bevel=0.02)
lot = Batch()
lot.box(-90, -90, -0.5, 130, 110, -0.14)
lot.build("lot", ASPHALT)
paint, curb = Batch(), Batch()
for i in range(12):
    x = 0.6 + i * 2.6
    paint.box(x - 0.05, -8.0, -0.139, x + 0.05, -2.9, -0.136)
    if i < 11 and i not in (4,):
        curb.hexa([(x + 0.4, -2.62, -0.14), (x + 2.2, -2.62, -0.14), (x + 2.2, -2.40, -0.14), (x + 0.4, -2.40, -0.14),
                   (x + 0.45, -2.57, 0.0), (x + 2.15, -2.57, 0.0), (x + 2.15, -2.45, 0.0), (x + 0.45, -2.45, 0.0)])
for i in range(7):
    y = -1 + i * 2.7
    paint.box(g.FRONT + 3.2, y - 0.05, -0.139, g.FRONT + 8.2, y + 0.05, -0.136)
paint.build("paint", PAINT)
curb.build("curbs", CURB, bevel=0.02)

# Low neighbours, trees and a few far lights so the horizon is not empty.
town, lights = Batch(), Batch()
for i in range(70):
    a = random.uniform(-0.15, math.pi + 0.15)
    r = random.uniform(60, 105)
    x, y = 14 + r * math.cos(a), 12 + r * math.sin(a)
    w, d, h = random.uniform(5, 13), random.uniform(5, 10), random.uniform(3, 8)
    town.box(x - w, y - d, -0.2, x + w, y + d, h)
    if random.random() < 0.7:
        for _ in range(random.randint(1, 3)):
            lx, lz = x + random.uniform(-w, w) * 0.8, random.uniform(1.2, h * 0.8)
            lights.box(lx - 0.35, y - d - 0.06, lz, lx + 0.35, y - d - 0.02, lz + 0.6)
town.box(-27, 6, -0.2, -9, 20, 3.6)
town.build("town", SILHOUETTE)
lights.build("town lights", CITY)
leaf = Batch()
for tx, ty, ts in ((-7.5, 3.5, 1.0), (-14, 14, 1.4), (44, 27, 1.5), (52, 15, 1.2), (37, 31, 1.7)):
    leaf.box(tx - 0.12 * ts, ty - 0.12 * ts, -0.2, tx + 0.12 * ts, ty + 0.12 * ts, 2.2 * ts)
    for _ in range(1500):
        v = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 0.75)))
        v = v.normalized() * (random.random() ** 0.4) * 2.0 * ts
        p = Vector((tx, ty, 3.4 * ts)) + v
        s = random.uniform(0.07, 0.17) * ts
        n1 = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 1))).normalized()
        n2 = n1.orthogonal().normalized()
        i = len(leaf.v)
        leaf.v += [tuple(p - n1 * s), tuple(p + n2 * s * 0.6), tuple(p + n1 * s), tuple(p - n2 * s * 0.6)]
        leaf.f.append((i, i + 1, i + 2, i + 3))
leaf.build("trees", SILHOUETTE)

# ---------- sky ----------
world = bpy.data.worlds.new("sky")
scene.world = world
world.use_nodes = True
wt = world.node_tree
bg = wt.nodes["Background"]
tc = wt.nodes.new("ShaderNodeTexCoord")
sx = wt.nodes.new("ShaderNodeSeparateXYZ")
rp = wt.nodes.new("ShaderNodeValToRGB")
wt.links.new(tc.outputs["Generated"], sx.inputs["Vector"])
wt.links.new(sx.outputs["Z"], rp.inputs["Fac"])
cr = rp.color_ramp
photo = args.shot == "photo"
stops = ([(0.0, (0.9, 0.45, 0.16)), (0.12, (0.7, 0.42, 0.30)), (0.5, (0.22, 0.28, 0.45)), (1.0, (0.10, 0.16, 0.34))] if photo else
         [(0.0, (0.060, 0.034, 0.030)), (0.10, (0.030, 0.026, 0.042)), (0.35, (0.0085, 0.0125, 0.030)), (1.0, (0.0028, 0.0050, 0.0140))])
while len(cr.elements) < len(stops):
    cr.elements.new(0.5)
for e, (pos, col) in zip(cr.elements, stops):
    e.position = pos
    e.color = (*col, 1)
wt.links.new(rp.outputs["Color"], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 0.5 if photo else 1.0

# ---------- canopy lamps ----------
fixtures = Batch()
house = []
for k in range(g.FRONT_PANELS):
    x = k * g.PANEL + g.PITCH
    fixtures.box(x - 0.09, -1.05, g.SOFFIT - 0.10, x + 0.09, -0.87, g.SOFFIT - 0.02)
    data = bpy.data.lights.new("canopy lamp", "POINT")
    data.color = (1.0, 0.86, 0.62)
    data.shadow_soft_size = 0.07
    ob = bpy.data.objects.new("canopy lamp", data)
    ob.location = (x, -0.96, g.SOFFIT - 0.18)
    scene.collection.objects.link(ob)
    house.append(data)
fixtures.build("fixtures", LAMP)


# ---------- projectors ----------
def projector(name, side, distance, height, watts):
    """Pinhole projector square to a wall. Its image plane is the stem faces."""
    data = bpy.data.lights.new(name, "SPOT")
    data.spot_size = math.radians(120)
    data.spot_blend = 0
    data.shadow_soft_size = 0.0
    data.energy = watts
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.visible_glossy = False         # no pinhole glints in the glass
    length = g.SIDE if side else g.FRONT
    if side:
        ob.location = (g.FRONT + g.STEM_DEPTH + distance, length / 2, height)
        ob.rotation_euler = (math.radians(90), 0, math.radians(90))
    else:
        ob.location = (length / 2, -g.STEM_DEPTH - distance, height)
        ob.rotation_euler = (math.radians(90), 0, 0)
    data.use_nodes = True
    t = data.node_tree
    n, l = t.nodes, t.links
    em = n["Emission"]
    co = n.new("ShaderNodeTexCoord")
    sp = n.new("ShaderNodeSeparateXYZ")
    l.new(co.outputs["Normal"], sp.inputs["Vector"])

    def m(op, a, b, c=None):
        k = n.new("ShaderNodeMath")
        k.operation = op
        for s, v in zip(k.inputs, (a, b, c)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                s.default_value = v
            else:
                l.new(v, s)
        return k.outputs[0]

    depth = m("ABSOLUTE", sp.outputs["Z"], 0)
    u = m("MULTIPLY_ADD", m("DIVIDE", sp.outputs["X"], depth), distance / length, 0.5)
    v = m("MULTIPLY_ADD", m("DIVIDE", sp.outputs["Y"], depth), distance / g.CANVAS_H, height / g.CANVAS_H)
    cb = n.new("ShaderNodeCombineXYZ")
    l.new(u, cb.inputs["X"])
    l.new(v, cb.inputs["Y"])
    tex = n.new("ShaderNodeTexImage")
    tex.extension = "CLIP"
    tex.interpolation = "Linear"
    l.new(cb.outputs["Vector"], tex.inputs["Vector"])
    l.new(tex.outputs["Color"], em.inputs["Color"])
    # Even brightness across the wall: undo the pinhole cosine falloff.
    l.new(m("DIVIDE", 1.0, m("POWER", depth, 3)), em.inputs["Strength"])
    return tex


FRONT_D, SIDE_D = 30.0, 24.0
throwers = {}
if args.visual:
    throwers["front"] = projector("front projector", False, FRONT_D, 2.0, 150000)
    throwers["side"] = projector("side projector", True, SIDE_D, 2.0, 150000 * (SIDE_D / FRONT_D) ** 2 * 0.8)

# ---------- camera ----------
cam = bpy.data.cameras.new("camera")
eye = bpy.data.objects.new("camera", cam)
scene.collection.objects.link(eye)
scene.camera = eye
cam.sensor_width = 36
cam.clip_end = 500


def smooth(x):
    x = min(1, max(0, x))
    return x * x * x * (x * (6 * x - 15) + 10)


# time (s), position, share of the frame width the building fills. The camera
# stays on the corner while the whale crosses it, then squares up for the breach.
PATH = [
    (0.0, (43.5, -15.5, 1.7), 0.80),
    (7.0, (41.0, -18.5, 1.8), 0.86),
    (11.5, (35.5, -22.5, 1.9), 0.90),
    (17.5, (20.5, -27.0, 2.1), 0.95),
    (21.0, (15.6, -27.5, 2.1), 0.955),
    (26.0, (14.2, -27.5, 2.1), 0.95),
    (32.0, (17.5, -30.0, 1.9), 0.90),
]
HORIZON = 0.10        # building centre sits this far above the frame centre


def framed(p, fill):
    """Aim and focal length that fit the visible building to the frame."""
    corners = [(x, y, z) for z in (0.0, g.ROOF) for x, y in
               ((0.0, -g.CANOPY), (g.FRONT, -g.CANOPY), (g.FRONT + g.STEM_DEPTH, g.SIDE), (0.0, 0.0))]
    yaw, pitch, lens = math.atan2(14.63 - p[0], -p[1]), 0.0, 25.0
    for _ in range(30):
        f = Vector((math.sin(yaw) * math.cos(pitch), math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
        r = Vector((math.cos(yaw), -math.sin(yaw), 0))
        u = r.cross(f)
        pts = []
        for c in corners:
            d = Vector(c) - p
            pts.append((d.dot(r) / d.dot(f), d.dot(u) / d.dot(f)))
        lo, hi = min(a for a, _ in pts), max(a for a, _ in pts)
        bot, top = min(b for _, b in pts), max(b for _, b in pts)
        lens = fill * 36.0 / (hi - lo)
        yaw += math.atan((lo + hi) / 2) * 0.8
        pitch += math.atan((bot + top) / 2 - HORIZON * 20.25 / lens) * 0.8
    return f, lens


def pose(t):
    """Monotone-eased spline through the shot list."""
    times = [p[0] for p in PATH]
    rows = [[*p[1], p[2]] for p in PATH]
    i = max(j for j in range(len(PATH) - 1) if times[j] <= t or j == 0)
    h = times[i + 1] - times[i]
    s = (t - times[i]) / h

    def slope(j, c):
        if j == 0 or j == len(PATH) - 1:
            return 0.0
        a = (rows[j][c] - rows[j - 1][c]) / (times[j] - times[j - 1])
        b = (rows[j + 1][c] - rows[j][c]) / (times[j + 1] - times[j])
        return 0.0 if a * b <= 0 else 2 * a * b / (a + b)

    out = []
    for c in range(4):
        a, b = rows[i][c], rows[i + 1][c]
        ma, mb = slope(i, c) * h, slope(i + 1, c) * h
        out.append((2 * s**3 - 3 * s**2 + 1) * a + (s**3 - 2 * s**2 + s) * ma + (-2 * s**3 + 3 * s**2) * b + (s**3 - s**2) * mb)
    return Vector(out[0:3]), out[3]


def aim(t):
    if photo:
        # Solved camera for the reference photo: yaw, pitch, roll, position, focal px.
        yaw, pitch, roll = -0.8395, 0.1328, 0.0489
        eye.location = (37.2835, -14.6549, 1.1199)
        fwd = Vector((math.sin(yaw) * math.cos(pitch), math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
        right = Vector((math.cos(yaw), -math.sin(yaw), 0))
        up = right.cross(fwd)
        r = right * math.cos(roll) + up * math.sin(roll)
        u = up * math.cos(roll) - right * math.sin(roll)
        from mathutils import Matrix
        eye.rotation_euler = Matrix((r, u, -fwd)).transposed().to_euler()
        cam.lens = 2618.4 / 3264 * 36
        return
    if args.shot == "front":
        p, fill = Vector((g.FRONT / 2, -27, 2.1)), 0.95
    else:
        p, fill = pose(t)
    fwd, lens = framed(p, fill)
    eye.location = p
    eye.rotation_euler = fwd.to_track_quat("-Z", "Y").to_euler()
    cam.lens = lens


def house_level(t):
    """Canopy lamps are on before the show and return after it."""
    if photo:
        return 1.0
    if args.shot == "front":
        return 0.0
    if t < 1.4:
        flick = 0.35 if 0.95 < t < 1.02 or 1.12 < t < 1.16 else 1.0
        return flick * (1 - smooth((t - 1.15) / 0.25))
    return smooth((t - (g.SECONDS - 0.7)) / 0.7)


# ---------- render ----------
r = scene.render
r.engine = "CYCLES"
r.resolution_x, r.resolution_y = (1632, 918) if photo else (1920, 1080)
r.resolution_percentage = args.percent
r.image_settings.file_format = "PNG"
r.image_settings.color_mode = "RGB"
r.image_settings.compression = 20
r.use_persistent_data = True
c = scene.cycles
c.samples = args.samples
c.use_adaptive_sampling = True
c.adaptive_threshold = 0.02
c.max_bounces = 4
c.diffuse_bounces = 3
c.glossy_bounces = 2
c.sample_clamp_indirect = 4
c.caustics_reflective = c.caustics_refractive = False
c.use_denoising = True
prefs = bpy.context.preferences.addons["cycles"].preferences
c.device = "CPU"
if not args.cpu:
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        chosen = [d for d in prefs.devices if d.type == kind]
        if chosen:
            for d in prefs.devices:
                d.use = d in chosen
            c.device = "GPU"
            break
    else:
        sys.exit("No CUDA or OptiX device. Pass --cpu to render without one.")
    if prefs.compute_device_type == "OPTIX":
        c.denoiser = "OPTIX"
print("DEVICE", prefs.compute_device_type, c.device, c.denoiser, flush=True)
view, look, ev = args.look.split("/")
scene.view_settings.view_transform = view
scene.view_settings.look = look
scene.view_settings.exposure = float(ev)

os.makedirs(args.out, exist_ok=True)
images = {}
for f in range(args.start, args.end + 1, args.step):
    target = os.path.join(args.out, f"{f:05d}.png")
    if os.path.exists(target) and os.path.getsize(target) > 0:
        continue
    t = f / g.FPS
    aim(t)
    level = house_level(t)
    for lamp in house:
        lamp.energy = 230 * level
    LAMP.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 30 * level
    for key, tex in throwers.items():
        path = os.path.join(args.visual, key, f"{f:05d}.jpg")
        if not os.path.exists(path):
            sys.exit(f"Missing visual frame {path}")
        old = tex.image
        tex.image = bpy.data.images.load(path)
        if old:
            bpy.data.images.remove(old)
    part = target + ".part.png"
    r.filepath = part
    bpy.ops.render.render(write_still=True)
    os.replace(part, target)
    print("FRAME", f, flush=True)
if args.save:
    bpy.ops.wm.save_as_mainfile(filepath=args.save)
