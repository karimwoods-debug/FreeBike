"""
Builds every 3D model in the game with Blender and exports one GLB.

    python3 -m venv .venv && .venv/bin/pip install bpy
    .venv/bin/python tools/blender/build_models.py src/assets/freebike.glb

(or `blender -b -P tools/blender/build_models.py -- src/assets/freebike.glb`)

Conventions
- Coordinates in this file are GAME coordinates: +X right, +Y up, +Z forward.
  `B()` converts to Blender's Z-up on the way in; the glTF exporter converts back.
- Ambient occlusion is ray-cast here and stored as vertex colour, so soft
  contact shading costs nothing at runtime.
- Material names are the recolouring API used by src/world/models.ts: "paint",
  "jersey", "leaf", "wall"... get tinted per bike / kit / route theme.
"""
import math
import os
import random
import sys

import bpy
from mathutils import Vector, noise
from mathutils.bvhtree import BVHTree

# FREEBIKE_DETAIL=2 builds the smooth version used by the Ultra preset.
DETAIL = int(os.environ.get("FREEBIKE_DETAIL", "1"))
OUT = (sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:])[0]

PALETTE = {  # default colours (sRGB hex); most are overridden in game
    "paint": "#d8452c", "paint2": "#f4efe2", "metal": "#b9c0c6", "dark": "#1d2125", "tyre": "#17181a",
    "rim": "#2a2f34", "tape": "#22262b", "gum": "#a9713f", "bag": "#5c6b45", "glow": "#38f2d0", "bottle": "#e9eef2",
    "jersey": "#e8452c", "jersey2": "#f7f3ea", "skin": "#dca27c", "shorts": "#1b1e23", "sock": "#f7f3ea",
    "shoe": "#f2f2f0", "hair": "#4a3022", "lens": "#22303c", "shell": "#f5f5f2", "accent": "#e8452c",
    "bark": "#6b4a2f", "leaf": "#5d8a35", "pine": "#2f5d34", "pine2": "#3f7540", "rock": "#8f8a80", "stone": "#9a948a",
    "wall": "#efe6d2", "roof": "#8b3a2b", "wood": "#7a5233", "glass": "#5f8093", "post": "#f4f4f0", "red": "#d23a2e",
    "grass": "#7ba444", "mountain": "#6d7a8c",
}


def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def B(v):
    return Vector((v[0], -v[2], v[1]))


MATS = {}


def material(name):
    if name not in MATS:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*srgb(PALETTE[name]), 1)
        MATS[name] = m
    return MATS[name]


class Model:
    """Collects faces in game coordinates, then becomes a Blender object."""

    def __init__(self, name):
        self.name, self.v, self.f, self.m, self.s = name, [], [], [], []

    def face(self, idx, mat, smooth=True):
        self.f.append(idx)
        self.m.append(mat)
        self.s.append(smooth)

    def loft(self, secs, mat, seg=8, caps=True, smooth=True, ref=None, phase=0.0):
        """Skin rings along a path. secs: (centre, half-width, half-height[, material])."""
        if DETAIL > 1 and seg >= 5 and smooth:
            seg *= DETAIL
            secs = self.refine(secs)
        pts = [Vector(s[0]) for s in secs]
        base = len(self.v)
        for i, s in enumerate(secs):
            t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            r = Vector(ref or (1, 0, 0))
            if abs(r.dot(t)) > 0.9:
                r = Vector((0, 1, 0))
            side = (r - t * r.dot(t)).normalized()
            up = t.cross(side)
            for k in range(seg):
                a = (k / seg) * math.tau + phase
                self.v.append(pts[i] + side * math.cos(a) * s[1] + up * math.sin(a) * s[2])
        for i in range(len(secs) - 1):
            mm = secs[i][3] if len(secs[i]) > 3 else mat
            for k in range(seg):
                a, b = base + i * seg + k, base + i * seg + (k + 1) % seg
                self.face((a, b, b + seg, a + seg), mm, smooth)
        if caps:
            for i, rev in ((0, True), (len(secs) - 1, False)):
                if secs[i][1] < 1e-4:
                    continue
                ring = [base + i * seg + k for k in range(seg)]
                self.face(tuple(reversed(ring)) if rev else tuple(ring), secs[min(i, len(secs) - 2)][3] if len(secs[0]) > 3 else mat, smooth)

    @staticmethod
    def refine(secs):
        """Two extra rings per span along a Catmull-Rom curve (straight spans stay as they are)."""
        if len(secs) < 3:
            return secs
        cr = lambda a, b, c, d, t: .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
        out = []
        for i in range(len(secs) - 1):
            q = [secs[max(i - 1, 0)], secs[i], secs[i + 1], secs[min(i + 2, len(secs) - 1)]]
            out.append(secs[i])
            for t in (1 / 3, 2 / 3):
                p = tuple(cr(*(s[0][k] for s in q), t) for k in range(3))
                lo = [min(q[1][k], q[2][k]) for k in (1, 2)]
                hi = [max(q[1][k], q[2][k]) for k in (1, 2)]
                r = [min(hi[k - 1], max(lo[k - 1], cr(*(s[k] for s in q), t))) for k in (1, 2)]
                out.append((p, *r, *secs[i][3:]))
        return out + [secs[-1]]

    def tube(self, a, b, r, mat, r2=None, deep=1.0, seg=8):
        """Round (deep=1) or aero (deep>1) tube between two points."""
        r2 = r if r2 is None else r2
        self.loft([(a, r, r * deep), (b, r2, r2 * deep)], mat, seg)

    def path(self, pts, r, mat, seg=6, ref=None):
        self.loft([(p, r, r) for p in pts], mat, seg, ref=ref)

    def box(self, c, size, mat, smooth=False):
        x, y, z = (s / 2 for s in size)
        b = len(self.v)
        for sx, sy, sz in ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)):
            self.v.append(Vector((c[0] + sx * x, c[1] + sy * y, c[2] + sz * z)))
        for q in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)):
            self.face(tuple(b + i for i in q), mat, smooth)

    def poly(self, pts, mat, smooth=False):
        b = len(self.v)
        self.v.extend(Vector(p) for p in pts)
        self.face(tuple(range(b, b + len(pts))), mat, smooth)

    def blob(self, c, size, mat, sub=1, jitter=0.0, seed=0, smooth=True, cut=None):
        """Icosphere, optionally lumpy; `cut(p)` picks a material per face."""
        import bmesh
        if DETAIL > 1:
            sub += 1
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1)
        bm.verts.ensure_lookup_table()
        b = len(self.v)
        for v in bm.verts:
            p = Vector(v.co)
            k = 1 + (noise.noise(p * 1.7 + Vector((seed * 3.1, seed, 0))) * jitter if jitter else 0)
            self.v.append(Vector((c[0] + p.x * size[0] * k, c[1] + p.y * size[1] * k, c[2] + p.z * size[2] * k)))
        for f in bm.faces:
            idx = tuple(b + v.index for v in f.verts)
            mm = mat
            if cut:
                mid = sum((self.v[i] for i in idx), Vector()) / len(idx)
                mm = cut(mid)
                if mm is None:
                    continue
            self.face(idx, mm, smooth)
        bm.free()

    def ring(self, R, r, mat, seg=28, tseg=6, w=None, x=0.0):
        """Torus around the X axis (a wheel part), half-width w."""
        if DETAIL > 1:
            seg, tseg = max(seg * DETAIL, 64), tseg + 4
        w = r if w is None else w
        b = len(self.v)
        for i in range(seg):
            a = i / seg * math.tau
            for k in range(tseg):
                t = k / tseg * math.tau
                rr = R + math.cos(t) * r
                self.v.append(Vector((x + math.sin(t) * w, math.cos(a) * rr, math.sin(a) * rr)))
        for i in range(seg):
            for k in range(tseg):
                a, a2 = b + i * tseg + k, b + i * tseg + (k + 1) % tseg
                c, c2 = b + ((i + 1) % seg) * tseg + k, b + ((i + 1) % seg) * tseg + (k + 1) % tseg
                self.face((a, a2, c2, c), mat)

    # ------------------------------------------------------------------
    def build(self, ao=0.35, dist=0.5, ground=False, shade=None, normals=None, flip=True):
        """Create the object. ao = darkest allowed occlusion; shade(p, n) extra tint."""
        if DETAIL > 1 and not self.name.startswith(("bike_", "wheel_", "crank", "foot", "helmet_", "house_", "gantry", "marker", "podium")):
            return None
        used = [i for f in self.f for i in f]
        remap = {o: n for n, o in enumerate(sorted(set(used)))}
        verts = [B(self.v[o]) for o in sorted(remap)]
        faces = [tuple(remap[i] for i in f) for f in self.f]
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(verts, [], faces)
        names = list(dict.fromkeys(self.m))
        for n in names:
            me.materials.append(material(n))
        for p, m, s in zip(me.polygons, self.m, self.s):
            p.material_index = names.index(m)
            p.use_smooth = s
        if flip:  # make every closed shell face outwards
            import bmesh
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bmesh.ops.triangulate(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
        me.update()
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)

        # Ambient occlusion by ray casting.
        vs = [v.co.copy() for v in me.vertices]
        tri = [tuple(p.vertices) for p in me.polygons]
        if ground:
            g = len(vs)
            vs += [Vector((-99, -99, -0.02)), Vector((99, -99, -0.02)), Vector((99, 99, -0.02)), Vector((-99, 99, -0.02))]
            tri += [(g, g + 1, g + 2), (g, g + 2, g + 3)]
        tree = BVHTree.FromPolygons(vs, tri)
        rays = []
        for i in range(40):
            z = 1 - (i + 0.5) / 40
            a = i * 2.39996
            rr = math.sqrt(1 - z * z)
            rays.append(Vector((rr * math.cos(a), rr * math.sin(a), z)))
        cache = {}

        def occl(co, n):
            k = (round(co.x, 4), round(co.y, 4), round(co.z, 4), round(n.x, 1), round(n.y, 1), round(n.z, 1))
            if k not in cache:
                q = Vector((0, 0, 1)).rotation_difference(n)
                o = co + n * dist * 0.012
                hit = 0.0
                w = 0.0
                for r in rays:
                    cw = r.z
                    w += cw
                    h = tree.ray_cast(o, q @ r, dist)
                    if h[0] is not None:
                        hit += cw * (1 - 0.6 * h[3] / dist)
                cache[k] = 1 - (1 - ao) * min(1, hit / w * 1.25)
            return cache[k]

        if normals:
            custom = [(normals(Vector((v.co.x, v.co.z, -v.co.y)))) for v in me.vertices]
            me.normals_split_custom_set_from_vertices([B(n).normalized() if n is not None else (0, 0, 0) for n in custom])
        col = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
        for p in me.polygons:
            for li in p.loop_indices:
                v = me.vertices[me.loops[li].vertex_index]
                n = v.normal if p.use_smooth else p.normal
                k = occl(v.co, n)
                if shade:
                    k *= shade(Vector((v.co.x, v.co.z, -v.co.y)))
                col.data[li].color = (k, k, k, 1)
        print(f"{self.name:18s} {len(me.polygons):5d} tris")
        return ob


# ======================================================================
# Bicycles. All share the same contact points so one rider fits them all.
# ======================================================================
BB, REAR, FRONT = (0, .30, 0), (0, .34, -.5), (0, .34, .52)
HANDS = (.2, .965, .5)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def saddle(m, mat="dark"):
    m.loft([((0, .905, -.31), .03, .012), ((0, .915, -.29), .072, .02), ((0, .915, -.23), .074, .02), ((0, .915, -.16), .04, .018), ((0, .91, -.05), .018, .016), ((0, .905, -.03), .008, .008)], mat, 8)


def drop_bars(m, flare=0.0, mat="tape"):
    m.path([(-.2, .945, .455), (-.06, .95, .45), (.06, .95, .45), (.2, .945, .455)], .014, "metal")
    for s in (-1, 1):
        x = .2 * s
        m.path([(x, .945, .455), (x, .955, .50), (x + s * flare * .3, .94, .555), (x + s * flare * .7, .885, .575), (x + s * flare, .835, .54), (x + s * flare, .825, .455)], .016, mat)
        m.loft([((x, .955, .50), .015, .018), ((x, .975, .55), .015, .021), ((x, 1.0, .575), .009, .012)], "dark", 6)  # hood
        m.path([(x, .965, .57), (x + s * flare * .5, .90, .605), (x + s * flare * .7, .86, .60)], .006, "metal", 4)  # lever


def drivetrain(m):
    m.path([(.062, .395, .02), (.05, .375, -.49)], .004, "dark", 4)
    m.path([(.062, .205, .0), (.05, .27, -.47)], .004, "dark", 4)
    m.box((.052, .25, -.47), (.012, .07, .03), "dark")


def bottle(m, a, b, mat="bottle"):
    m.loft([(a, .034, .034), (mix(a, b, .72), .034, .034), (mix(a, b, .8), .02, .02), (b, .016, .016)], mat, 8)


def fork(m, r, deep, mat="paint", top=(0, .70, .445)):
    m.tube((0, top[1] + .01, top[2]), (0, top[1] - .03, top[2] + .012), .03, mat, deep=1.1)
    for s in (-1, 1):
        m.loft([((s * .012, top[1] - .02, top[2] + .008), r * 1.1, r * deep), ((s * .045, .60, .475), r, r * deep), ((s * .05, .34, .52), r * .7, r * .8)], mat, 8)


def stays(m, seat, r, deep=1.0, mat="paint", drop=0.0):
    for s in (-1, 1):
        m.loft([((s * .025, .305, -.03), r * 1.2, r * 1.2 * deep), ((s * .05, .33, -.47), r, r), ((s * .05, .34, -.51), r, r)], mat, 6)
        top = (s * .016, seat[1] - drop, seat[2] - .005 + drop * .28)
        m.loft([(top, r * .9, r * deep), ((s * .045, .5, -.39), r * .85, r * deep), ((s * .05, .345, -.505), r * .8, r)], mat, 6)


def frame(name, build):
    m = Model(name)
    build(m)
    saddle(m)
    drivetrain(m)
    m.build(ao=.4, dist=.25)


def classic(m):
    seat, ht, hb = (0, .80, -.145), (0, .84, .405), (0, .70, .445)
    m.tube(BB, seat, .017, "paint")
    m.tube(BB, hb, .019, "paint")
    m.tube(seat, ht, .015, "paint")
    m.tube(hb, (0, .87, .395), .021, "paint2")
    m.tube(mix(BB, seat, .42), mix(BB, seat, .56), .0185, "paint2")
    for p in (seat, ht):
        m.blob(p, (.024, .024, .024), "metal")
    m.tube(seat, (0, .90, -.175), .013, "metal")
    m.tube((0, .87, .395), (0, .95, .385), .013, "metal")
    m.tube((0, .945, .385), (0, .95, .45), .014, "metal")
    m.tube((-.035, .30, 0), (.035, .30, 0), .024, "metal")
    stays(m, seat, .0095)
    fork(m, .012, 1.15)
    drop_bars(m, mat="gum")
    bottle(m, (0, .42, .115), (0, .58, .27))


def gravel(m):
    seat, ht, hb = (0, .72, -.125), (0, .83, .405), (0, .67, .455)
    m.tube(BB, seat, .02, "paint")
    m.loft([(BB, .026, .03), (mix(BB, hb, .5), .025, .03), (hb, .024, .03)], "paint", 8)
    m.tube(seat, ht, .019, "paint", deep=1.1)
    m.tube(hb, (0, .87, .395), .025, "paint")
    m.tube(seat, (0, .90, -.175), .014, "dark")
    m.tube((0, .87, .395), (0, .955, .39), .015, "dark")
    m.tube((0, .95, .385), (0, .95, .455), .016, "dark")
    m.tube((-.04, .30, 0), (.04, .30, 0), .028, "dark")
    stays(m, seat, .012)
    fork(m, .016, 1.3, top=(0, .69, .45))
    drop_bars(m, flare=.05)
    # bike-packing bags
    m.loft([((0, .69, -.09), .02, .03), ((0, .70, .05), .028, .055), ((0, .73, .2), .028, .055), ((0, .77, .33), .02, .03)], "bag", 8)
    m.loft([((0, .82, -.155), .03, .035), ((0, .845, -.24), .052, .045), ((0, .855, -.40), .062, .055), ((0, .875, -.50), .04, .04)], "bag", 8)
    m.box((0, .855, -.40), (.128, .012, .02), "accent")
    m.path([(-.12, .90, .53), (.12, .90, .53)], .055, "bag", 8)


def climber(m):
    seat, ht, hb = (0, .75, -.132), (0, .85, .40), (0, .71, .443)
    m.loft([(BB, .02, .026), (seat, .013, .018)], "paint", 8)
    m.loft([(BB, .026, .03), (hb, .019, .026)], "paint", 8)
    m.loft([(seat, .011, .012), (ht, .017, .017)], "paint2", 8)
    m.tube(hb, (0, .87, .395), .022, "paint")
    m.tube(seat, (0, .90, -.175), .012, "dark")
    m.tube((0, .87, .395), (0, .955, .388), .013, "dark")
    m.tube((0, .95, .385), (0, .95, .45), .014, "dark")
    m.tube((-.038, .30, 0), (.038, .30, 0), .026, "dark")
    stays(m, seat, .008, 1.1)
    fork(m, .011, 1.5, "paint2")
    drop_bars(m)
    bottle(m, (0, .42, .115), (0, .56, .25), "paint2")


def aero(m):
    seat, ht, hb = (0, .80, -.14), (0, .86, .40), (0, .67, .45)
    # deep, wheel-hugging tubes
    m.loft([((0, .285, .02), .024, .05), ((0, .5, -.075), .017, .045), (seat, .016, .036)], "paint", 10)
    m.loft([((0, .29, .02), .026, .05), (mix(BB, hb, .5), .02, .05), (hb, .02, .055)], "paint", 10)
    m.loft([((0, .80, -.13), .016, .026), ((0, .835, .2), .017, .028), (ht, .02, .04)], "paint", 10)
    m.loft([((0, .64, .455), .022, .045), ((0, .88, .40), .02, .05)], "paint2", 10)
    m.loft([(seat, .013, .032), ((0, .90, -.17), .012, .026)], "dark", 8)
    m.loft([((0, .885, .39), .02, .045), ((0, .945, .43), .022, .03)], "dark", 8)
    m.loft([((-.2, .945, .455), .028, .012), ((0, .945, .435), .034, .014), ((.2, .945, .455), .028, .012)], "dark", 8, ref=(0, 0, 1))
    stays(m, (0, .80, -.14), .010, 1.9, drop=.16)
    fork(m, .012, 2.6, top=(0, .66, .455))
    drop_bars(m)


def tt(m):
    seat, ht, hb = (0, .80, -.12), (0, .84, .39), (0, .64, .455)
    m.loft([((0, .285, .0), .024, .06), ((0, .5, -.09), .015, .07), (seat, .015, .05)], "paint", 10)
    m.loft([((0, .29, .03), .026, .06), (mix(BB, hb, .5), .019, .07), (hb, .019, .07)], "paint2", 10)
    m.loft([((0, .79, -.12), .016, .04), ((0, .82, .2), .016, .04), (ht, .018, .05)], "paint", 10)
    m.loft([((0, .60, .455), .02, .055), ((0, .88, .395), .018, .06)], "paint", 10)
    m.loft([(seat, .012, .045), ((0, .90, -.165), .012, .034)], "dark", 8)
    m.loft([((0, .87, .39), .018, .055), ((0, .93, .44), .024, .03)], "dark", 8)
    m.loft([((-.2, .90, .52), .035, .009), ((0, .925, .44), .04, .012), ((.2, .90, .52), .035, .009)], "dark", 8, ref=(0, 0, 1))
    for s in (-1, 1):
        m.path([(s * .2, .90, .52), (s * .2, .905, .60)], .015, "tape")
        # pads and extensions, curling up to the hands
        m.loft([((s * .13, .945, .40), .045, .012), ((s * .13, .945, .50), .04, .012)], "dark", 6)
        m.path([(s * .15, .935, .45), (s * .19, .945, .50), (s * .19, .955, .66), (s * .19, 1.0, .72)], .012, "metal")
    stays(m, seat, .010, 2.4, drop=.2)
    fork(m, .011, 3.2, top=(0, .64, .455))


def comet(m):
    # one swooping shell instead of a triangle, with light lines
    m.loft([((0, .34, -.36), .03, .03), ((0, .40, -.24), .034, .055), ((0, .37, -.05), .04, .085), ((0, .43, .12), .036, .075), ((0, .62, .28), .032, .06), ((0, .80, .38), .03, .05), ((0, .88, .40), .022, .035)], "paint", 12)
    m.loft([((0, .42, -.10), .026, .05), ((0, .62, -.13), .017, .055), ((0, .80, -.15), .014, .045), ((0, .90, -.17), .013, .03)], "paint2", 10)
    for s in (-1, 1):
        m.path([(s * .036, .40, -.24), (s * .042, .375, -.05), (s * .038, .44, .12), (s * .034, .63, .28), (s * .031, .80, .375)], .007, "glow", 5)
        m.loft([((s * .03, .345, -.34), .014, .02), ((s * .055, .34, -.42), .013, .022), ((s * .05, .34, -.72), .01, .03), ((s * .045, .36, -.80), .008, .02)], "paint", 8)
        m.loft([((s * .025, .74, .39), .013, .035), ((s * .052, .56, .44), .012, .04), ((s * .055, .40, .60), .012, .04), ((s * .05, .36, .76), .008, .03)], "paint", 8)
    m.path([(0, .60, .47), (0, .605, .50)], .025, "glow", 8)
    m.loft([((0, .885, .39), .02, .035), ((0, .945, .435), .022, .02)], "dark", 8)
    drop_bars(m)


for n, fn in (("bike_classic", classic), ("bike_gravel", gravel), ("bike_climber", climber), ("bike_aero", aero), ("bike_tt", tt), ("bike_comet", comet)):
    frame(n, fn)


def spokes(m, R, n, r=.0022):
    for i in range(n):
        a = i / n * math.tau
        b = a + (.35 if i % 2 else -.35)
        s = 1 if i % 4 < 2 else -1
        m.tube((s * .022, math.cos(b) * .02, math.sin(b) * .02), (0, math.cos(a) * R, math.sin(a) * R), r, "metal", seg=3)


def hub(m, r=.018, cassette=False):
    m.tube((-.045, 0, 0), (.045, 0, 0), r, "metal")
    if cassette:
        for i, k in enumerate((.055, .046, .037, .029)):
            m.tube((.026 + i * .006, 0, 0), (.031 + i * .006, 0, 0), k, "metal", seg=12)


def wheel(name, tyre=.014, depth=.012, rim="rim", n=16, rear=False, seg=28, tyremat="tyre"):
    m = Model(name)
    R = .338 - tyre
    m.ring(R, tyre, tyremat, seg, 6)
    m.ring(R - tyre * .8 - depth, depth, rim, seg, 6, w=.011)
    spokes(m, R - tyre - depth * 1.8, n)
    hub(m, cassette=rear)
    if tyre > .018:  # knobbly tread
        for i in range(44):
            a = i / 44 * math.tau
            c, s = math.cos(a), math.sin(a)
            x = .012 if i % 2 else -.012
            m.tube((x, c * (R + tyre * .8), s * (R + tyre * .8)), (x, c * (R + tyre * 1.12), s * (R + tyre * 1.12)), .008, tyremat, seg=4)
    m.build(ao=.5, dist=.08)


for rear in (False, True):
    s = "r" if rear else "f"
    wheel(f"wheel_classic_{s}", .013, .008, "metal", 20, rear, tyremat="tyre")
    wheel(f"wheel_gravel_{s}", .022, .010, "rim", 16, rear)
    wheel(f"wheel_climber_{s}", .012, .012, "rim", 14, rear)
    wheel(f"wheel_aero_{s}", .012, .030, "rim", 12, rear)

m = Model("wheel_tt_r")  # solid disc
m.ring(.326, .012, "tyre", 32, 6)
for s in (-1, 1):
    m.loft([((0, 0, 0), .318, .318), ((s * .018, 0, 0), .10, .10), ((s * .024, 0, 0), .03, .03)], "rim", 32, caps=True)
for i in range(3):  # light flashes so you can see it spin
    a = i / 3 * math.tau
    for s in (-1, 1):
        p = [(s * .0135, math.cos(a + d) * r, math.sin(a + d) * r) for d, r in ((-.16, .17), (.16, .17), (.10, .28), (-.10, .28))]
        m.poly(p if s > 0 else p[::-1], "paint2")
hub(m, cassette=True)
m.build(ao=.6, dist=.05, flip=False)

m = Model("wheel_tt_f")  # three-blade
m.ring(.326, .012, "tyre", 32, 6)
m.ring(.29, .028, "rim", 32, 6, w=.011)
for i in range(3):
    a = i / 3 * math.tau
    d = lambda r, o=0: (0, math.cos(a) * r - math.sin(a) * o, math.sin(a) * r + math.cos(a) * o)
    m.loft([(d(.0), .016, .035), (d(.1), .012, .03), (d(.2), .01, .032), (d(.28), .01, .055)], "rim", 8)
hub(m)
m.build(ao=.5, dist=.08)

m = Model("wheel_comet_f")  # hubless
m.ring(.322, .016, "tyre", 32, 6)
m.ring(.292, .015, "glow", 32, 6, w=.012)
m.ring(.268, .010, "dark", 32, 6, w=.022)
for i in range(6):
    a = i / 6 * math.tau
    m.tube((-.024, math.cos(a) * .268, math.sin(a) * .268), (.024, math.cos(a) * .268, math.sin(a) * .268), .013, "paint2", seg=6)
m.build(ao=.6, dist=.05)

m = Model("crank")  # right crank points down at angle 0
m.ring(.088, .007, "dark", 24, 4, w=.004, x=.062)
m.ring(.062, .006, "metal", 20, 4, w=.004, x=.055)
m.tube((-.075, 0, 0), (.075, 0, 0), .016, "dark")
for i in range(4):
    a = i / 4 * math.tau + .4
    m.tube((.06, 0, 0), (.062, math.cos(a) * .085, math.sin(a) * .085), .008, "dark", seg=5)
for s in (1, -1):
    m.loft([((s * .078, 0, 0), .009, .016), ((s * .082, -s * .17, 0), .008, .012)], "metal", 6)
    m.box((s * .115, -s * .17, 0), (.06, .014, .06), "dark")
m.build(ao=.5, dist=.08)

# ======================================================================
# Rider
# ======================================================================
m = Model("rider_body")
hip, sh = Vector((0, 1.0, -.16)), Vector((0, 1.375, .27))
# pelvis (shorts), then torso with a rounded back
m.loft([((0, .945, -.235), .06, .05), ((0, .965, -.215), .135, .085), ((0, 1.0, -.16), .158, .108), ((0, 1.055, -.10), .15, .108)], "shorts", 14)
m.loft([
    ((0, 1.045, -.115), .15, .108), ((0, 1.10, -.065), .146, .106), ((0, 1.16, -.01), .148, .108), ((0, 1.215, .05), .156, .112),
    ((0, 1.265, .11), .166, .115), ((0, 1.31, .17), .174, .115), ((0, 1.345, .225), .172, .105), ((0, 1.375, .275), .135, .08), ((0, 1.40, .315), .07, .058),
], "jersey", 16)
m.loft([((0, 1.385, .295), .072, .062), ((0, 1.415, .335), .058, .056)], "jersey2", 12)  # collar
m.loft([((0, 1.39, .31), .05, .048), ((0, 1.47, .385), .048, .05)], "skin", 10)  # neck
for x in (-.07, 0, .07):  # back pockets
    m.loft([((x, 1.165, -.10), .031, .016), ((x, 1.215, -.045), .031, .018)], "jersey2", 6)
# head
m.blob((0, 1.545, .425), (.076, .105, .096), "skin", 2)
m.blob((0, 1.495, .462), (.052, .052, .055), "skin", 2)  # jaw
m.loft([((0, 1.555, .518), .010, .008), ((0, 1.53, .538), .014, .012), ((0, 1.522, .518), .013, .008)], "skin", 6)  # nose
m.loft([((-.078, 1.565, .425), .012, .010), ((-.066, 1.565, .490), .014, .022), ((-.03, 1.56, .520), .012, .026), ((0, 1.563, .524), .010, .018), ((.03, 1.56, .520), .012, .026), ((.066, 1.565, .490), .014, .022), ((.078, 1.565, .425), .012, .010)], "lens", 6, ref=(0, 0, 1))
m.blob((0, 1.555, .395), (.082, .098, .085), "hair", 2, cut=lambda p: "hair" if p.z < .40 and p.y > 1.50 else None)
for s in (-1, 1):
    m.blob((s * .079, 1.545, .42), (.010, .022, .015), "skin", 1)
    a, e, h = (s * .155, 1.345, .245), (s * .235, 1.155, .33), (s * .2, .985, .505)
    m.loft([((s * .11, 1.35, .235), .05, .06), (a, .058, .062), (mix(a, e, .35), .05, .052), (mix(a, e, .62), .046, .048)], "jersey", 10)
    m.loft([(mix(a, e, .6), .0475, .0495), (mix(a, e, .68), .0465, .0485)], "jersey2", 10)
    m.loft([(mix(a, e, .66), .041, .043), (e, .034, .037), (mix(e, h, .3), .036, .038), (mix(e, h, .85), .022, .024), (h, .021, .024)], "skin", 10)
    m.loft([(mix(e, h, .88), .024, .026), (h, .034, .024), ((s * .2, .985, .55), .032, .022), ((s * .2, .965, .575), .018, .014)], "dark", 8)  # glove
m.build(ao=.45, dist=.3)

# Limbs: unit length along +Y, front of the leg faces -Z (see rider.ts).
m = Model("thigh")
m.loft([((0, -.06, 0), .055, .06, "shorts"), ((0, .05, 0), .083, .092, "shorts"), ((0, .3, -.008), .078, .088, "shorts"), ((0, .62, -.008), .066, .072, "shorts"), ((0, .66, -.007), .061, .067, "skin"), ((0, .85, -.004), .052, .056, "skin"), ((0, 1.0, -.006), .048, .052, "skin"), ((0, 1.06, 0), .03, .035, "skin")], "shorts", 12)
m.build(ao=.6, dist=.15)
m = Model("shin")
m.loft([((0, -.05, 0), .035, .038, "skin"), ((0, .04, -.004), .047, .05, "skin"), ((0, .22, .012), .05, .058, "skin"), ((0, .40, .012), .046, .053, "skin"), ((0, .62, .004), .035, .038, "skin"), ((0, .70, .002), .034, .036, "sock"), ((0, .88, 0), .030, .034, "sock"), ((0, .96, 0), .030, .034, "sock")], "skin", 12)
m.build(ao=.6, dist=.15)
m = Model("foot")
m.loft([((0, .035, -.10), .026, .03), ((0, .04, -.07), .036, .045), ((0, .035, -.01), .038, .042), ((0, .018, .07), .044, .028), ((0, .008, .13), .038, .02), ((0, .005, .16), .018, .012)], "shoe", 10)
m.box((0, -.022, .03), (.066, .012, .20), "dark")
m.box((0, .058, .01), (.084, .012, .022), "accent")
m.build(ao=.55, dist=.12)

# Helmets (positioned on the head).
HC = (0, 1.585, .405)


def shell(m, size, mat="shell", low=1.565, sub=2, c=HC, cut=None):
    m.blob(c, size, mat, sub, cut=cut or (lambda p: mat if p.y > low - (p.z - c[2]) * .12 else None))


def straps(m):
    for s in (-1, 1):
        m.path([(s * .083, 1.575, .44), (s * .072, 1.50, .445), (s * .02, 1.452, .465)], .004, "dark", 4)
        m.path([(s * .083, 1.575, .37), (s * .072, 1.50, .445)], .004, "dark", 4)


m = Model("helmet_road")
shell(m, (.103, .098, .135))
for x, w in ((0, .012), (-.045, .010), (.045, .010)):  # vents
    for z0, z1 in ((.51, .45), (.42, .36), (.34, .29)):
        def top(z, x=x):
            k = max(0, 1 - (x / .103) ** 2 - ((z - HC[2]) / .135) ** 2)
            return HC[1] + .098 * math.sqrt(k)
        m.loft([((x, top(z0) + .001, z0), w * .4, .006), ((x, top((z0 + z1) / 2) + .001, (z0 + z1) / 2), w, .008), ((x, top(z1) + .001, z1), w * .4, .006)], "dark", 6)
m.loft([((-.1, 1.572, .40), .006, .010), ((-.07, 1.565, .505), .006, .010), ((0, 1.562, .538), .006, .010), ((.07, 1.565, .505), .006, .010), ((.1, 1.572, .40), .006, .010)], "accent", 6, ref=(0, 0, 1))
straps(m)
m.build(ao=.5, dist=.12)

m = Model("helmet_aero")
m.loft([((0, 1.575, .535), .035, .03), ((0, 1.59, .51), .082, .062), ((0, 1.60, .43), .105, .088), ((0, 1.595, .34), .1, .085), ((0, 1.565, .24), .066, .058), ((0, 1.525, .14), .026, .028), ((0, 1.505, .09), .006, .008)], "shell", 14)
m.loft([((0, 1.672, .46), .012, .022), ((0, 1.676, .36), .014, .022), ((0, 1.585, .17), .008, .014)], "accent", 8)
m.loft([((-.098, 1.56, .42), .008, .03), ((-.078, 1.555, .505), .008, .034), ((0, 1.555, .55), .008, .036), ((.078, 1.555, .505), .008, .034), ((.098, 1.56, .42), .008, .03)], "lens", 8, ref=(0, 0, 1))
m.build(ao=.55, dist=.12)

m = Model("helmet_cap")  # classic cotton racing cap
shell(m, (.092, .092, .108), low=1.585, c=(0, 1.578, .41))
m.loft([((0, 1.592, .50), .062, .006), ((0, 1.592, .54), .056, .006), ((0, 1.60, .585), .035, .005)], "accent", 8)
m.loft([((0, 1.60, .507), .014, .004), ((0, 1.673, .42), .014, .004), ((0, 1.60, .315), .014, .004)], "accent", 6)
m.build(ao=.55, dist=.12)

m = Model("helmet_ears")  # critter ears
shell(m, (.106, .104, .13))
for s in (-1, 1):
    m.loft([((s * .055, 1.655, .40), .034, .016), ((s * .085, 1.74, .385), .036, .015), ((s * .105, 1.82, .36), .018, .009), ((s * .11, 1.85, .35), .003, .003)], "shell", 8)
    m.loft([((s * .058, 1.675, .417), .020, .006), ((s * .085, 1.74, .401), .021, .006), ((s * .102, 1.80, .374), .008, .004)], "accent", 6)
m.blob((0, 1.60, .54), (.016, .012, .010), "dark", 1)
straps(m)
m.build(ao=.5, dist=.12)

m = Model("helmet_crown")  # race winner's crown
shell(m, (.098, .092, .125))
for i in range(9):
    a, a2 = i / 9 * math.tau, (i + 1) / 9 * math.tau
    f = lambda t, y, k=1.0: (math.sin(t) * .108 * k, y, .405 + math.cos(t) * .134 * k)
    mid = (a + a2) / 2
    m.poly([f(a, 1.60), f(a2, 1.60), f(a2, 1.655, 1.03), f(mid, 1.715, 1.08), f(a, 1.655, 1.03)], "accent")
    m.poly([f(a, 1.655, 1.0), f(mid, 1.715, 1.05), f(a2, 1.655, 1.0), f(a2, 1.60, .97), f(a, 1.60, .97)], "accent")
    m.blob(f(mid, 1.722, 1.08), (.011, .011, .011), "glow", 1)
straps(m)
m.build(ao=.6, dist=.1, flip=False)

# ======================================================================
# Scenery. *_lo versions are used in the distance.
# ======================================================================
R = random.Random(7)


def pine(name, tiers, seg, trunk):
    m = Model(name)
    if trunk:
        m.loft([((0, -.5, 0), .34, .34), ((0, .5, 0), .24, .24), ((0, 2.2, 0), .18, .18)], "bark", trunk, caps=False)
    for i in range(tiers):
        t = i / (tiers - 1)
        y = 1.5 + t * 4.9
        r = 2.3 * (1 - t * .78)
        h = (2.5 - t * .9) * (1.55 if tiers < 4 else 1)
        b = len(m.v)
        m.v.append(Vector((0, y + h, 0)))
        off = R.random() * 6
        for k in range(seg):
            a = k / seg * math.tau + off
            star = (1 if k % 2 == 0 else .72) if seg > 7 else 1
            m.v.append(Vector((math.cos(a) * r * star, y + (0 if k % 2 == 0 else .28) - (.1 * R.random()), math.sin(a) * r * star)))
        m.v.append(Vector((0, y + .45, 0)))
        mat = "pine2" if i % 2 else "pine"
        for k in range(seg):
            k2 = (k + 1) % seg
            m.face((b, b + 1 + k2, b + 1 + k), mat, seg <= 7)
            if seg > 7:
                m.face((b + seg + 1, b + 1 + k, b + 1 + k2), mat, False)
    m.build(ao=.4, dist=1.6, flip=False, shade=lambda p: .72 + .5 * min(1, max(0, p.y / 8)))


pine("pine_hi", 5, 12, 6)
pine("pine_lo", 3, 6, 3)


def leafy(name, blobs, sub, trunk, jitter):
    m = Model(name)
    m.loft([((0, -.5, 0), .42, .42), ((0, .3, 0), .27, .27), ((.05, 1.6, 0), .2, .2), ((.1, 3.2, 0), .12, .12)], "bark", trunk, caps=False)
    if sub > 1:
        m.path([(.05, 1.7, 0), (.7, 2.7, .4)], .09, "bark", 4)
        m.path([(.05, 1.9, 0), (-.7, 2.9, -.3)], .09, "bark", 4)
    for i, (c, r) in enumerate(blobs):
        m.blob(c, (r, r * .86, r), "leaf", sub, jitter, seed=i + 1)
    mid = Vector((0, 3.7, 0))
    m.build(ao=.42, dist=1.8, shade=lambda p: .66 + .52 * min(1, max(0, (p.y - 1.6) / 4.6)) if p.y > 1.7 else .9,
            normals=lambda p: ((p - mid).normalized() if p.y > 1.9 else Vector((p.x, 0, p.z)).normalized() if (p.x or p.z) else Vector((0, 1, 0))))


CROWN = [((0, 4.5, 0), 1.75), ((1.25, 3.7, .5), 1.35), ((-1.2, 3.75, -.35), 1.4), ((.1, 3.45, -1.25), 1.25), ((-.25, 3.4, 1.2), 1.25)]
leafy("leafy_hi", CROWN, 2, 6, .55)
leafy("leafy_lo", [((0, 4.2, 0), 2.3)], 1, 3, .35)

m = Model("bush")
for i, (c, r) in enumerate((((0, .45, 0), .8), ((.65, .35, .2), .55), ((-.55, .3, -.25), .6))):
    m.blob(c, (r, r * .75, r), "leaf", 1, .4, seed=i + 20)
m.build(ao=.5, dist=1, ground=True, shade=lambda p: .7 + .45 * min(1, max(0, p.y / 1.1)), normals=lambda p: (p - Vector((0, -.2, 0))).normalized())

m = Model("rock")
m.blob((0, .25, 0), (1, .8, .9), "rock", 2, .9, seed=5, smooth=False)
ob = m.build(ao=.55, dist=1, ground=True, shade=lambda p: .8 + .3 * min(1, max(0, p.y)))
m = Model("rock_lo")
m.blob((0, .25, 0), (1, .8, .9), "rock", 1, .9, seed=5, smooth=False)
m.build(ao=.55, dist=1, ground=True, shade=lambda p: .8 + .3 * min(1, max(0, p.y)))

m = Model("tuft")  # grass: 7 bent blades
for i in range(7):
    a = i / 7 * math.tau + R.random() * .5
    d = Vector((math.cos(a), 0, math.sin(a)))
    s = Vector((-d.z, 0, d.x)) * .035
    r0, h = .05 + R.random() * .08, .34 + R.random() * .26
    b = d * r0
    m.poly([b - s, b + s, b + d * .07 + Vector((0, h * .6, 0)) + s * .7, b + d * .07 + Vector((0, h * .6, 0)) - s * .7], "grass", True)
    m.poly([b + d * .07 + Vector((0, h * .6, 0)) - s * .7, b + d * .07 + Vector((0, h * .6, 0)) + s * .7, b + d * .2 + Vector((0, h, 0))], "grass", True)
m.build(ao=.9, dist=.1, flip=False, shade=lambda p: .62 + .85 * min(1, max(0, p.y / .5)), normals=lambda p: Vector((0, 1, 0)))

m = Model("marker")  # roadside delineator
m.loft([((0, -.3, 0), .055, .035), ((0, .78, 0), .05, .03), ((0, .92, 0), .045, .02)], "post", 6, smooth=False)
m.box((0, .70, 0), (.108, .13, .068), "dark")
m.box((0, .70, 0), (.05, .09, .078), "red")
m.build(ao=.7, dist=.3)


def gable(m, w, d, y, rise, over, mat, thick=.18):
    """Gabled roof with overhang; ridge runs along Z."""
    hw, hd = w / 2 + over, d / 2 + over
    drop = rise * over / (w / 2)
    for s in (-1, 1):
        lo, hi = (s * hw, y - drop), (0, y + rise)
        p = [(lo[0], lo[1], -hd), (hi[0], hi[1], -hd), (hi[0], hi[1], hd), (lo[0], lo[1], hd)]
        q = [(a, b + thick, c) for a, b, c in p]
        b = len(m.v)
        m.v.extend(Vector(v) for v in p + q)
        for f in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (2, 6, 7, 3), (0, 3, 7, 4)):
            m.face(tuple(b + i for i in f), mat, False)


def house(m, w, d, h, rise, over=.6, base="stone", upper=None):
    m.box((0, -.6, 0), (w + .15, 2.6, d + .15), base)
    split = h * .5 if upper else h
    m.box((0, .7 + (split - .7) / 2, 0), (w, split - .7, d), "wall")
    if upper:
        m.box((0, split + (h - split) / 2, 0), (w + .12, h - split, d + .12), upper)
    for s in (-1, 1):
        z = s * d / 2 * (1 if not upper else 1.013)
        m.poly([(-w / 2, h, z), (w / 2, h, z), (0, h + rise, z)], upper or "wall")
    gable(m, w, d, h, rise, over, "roof")


def window(m, x, y, z, side, w=.9, h=1.0, shutters=True):
    """Window on the ±X (side='x') or ±Z face."""
    s = 1 if (x if side == "x" else z) > 0 else -1
    if side == "x":
        m.box((x, y, z), (.10, h + .16, w + .16), "post")
        m.box((x + s * .03, y, z), (.10, h, w), "glass")
        if shutters:
            for k in (-1, 1):
                m.box((x + s * .02, y, z + k * (w * .5 + .30)), (.08, h + .1, .36), "roof")
    else:
        m.box((x, y, z), (w + .16, h + .16, .10), "post")
        m.box((x, y, z + s * .03), (w, h, .10), "glass")
        if shutters:
            for k in (-1, 1):
                m.box((x + k * (w * .5 + .30), y, z + s * .02), (.36, h + .1, .08), "roof")


m = Model("house_chalet")
house(m, 7.4, 8.4, 5.2, 2.3, 1.1, upper="wood")
for z in (-2.3, 0, 2.3):
    for s in (-1, 1):
        window(m, s * 3.7, 1.75, z, "x")
        window(m, s * 3.76, 3.95, z, "x", .8, .9, False)
for s in (-1, 1):  # balcony
    m.box((0, 2.75, s * 4.75), (6.8, .16, 1.1), "wood")
    m.box((0, 3.55, s * 5.24), (6.8, .10, .10), "wood")
    for i in range(9):
        m.box((-3.2 + i * .8, 3.15, s * 5.24), (.38, .7, .05), "wood")
    window(m, -1.6, 4.0, s * 4.26, "z", .9, 1.2, False)
    window(m, 1.6, 4.0, s * 4.26, "z", .9, 1.2, False)
    window(m, 2.1, 1.75, s * 4.2, "z")
m.box((-1.4, 1.6, 4.22), (1.2, 2.2, .12), "wood")
m.box((2.0, 7.0, -1.8), (.8, 2.0, .8), "stone")
m.build(ao=.4, dist=2.2, ground=True, flip=False)

m = Model("house_cottage")
house(m, 6.2, 7.6, 3.3, 2.6, .5)
for s in (-1, 1):
    for z in (-2, 2):
        window(m, s * 3.1, 1.9, z, "x")
    window(m, 1.5, 1.9, s * 3.8, "z")
    window(m, 0, 4.2, s * 3.8, "z", .7, .8, False)
m.box((-1.4, 1.65, 3.82), (1.15, 2.1, .12), "roof")
m.box((-1.9, 5.6, 2.0), (.75, 2.2, .75), "stone")
m.box((3.25, 1.18, -2), (.35, .22, 1.3), "leaf")
m.box((3.25, 1.18, 2), (.35, .22, 1.3), "leaf")
m.build(ao=.4, dist=2, ground=True, flip=False)

m = Model("house_chapel")
house(m, 5.6, 9.5, 4.3, 3.0, .4)
for s in (-1, 1):
    for z in (-3, -.6, 1.8):
        window(m, s * 2.8, 2.7, z, "x", .6, 1.7, False)
m.box((0, 4.5, 5.6), (3, 12, 3), "wall")
m.box((0, 9.3, 5.6), (3.05, 1.3, 1.2), "glass")
m.box((0, 9.3, 5.6), (1.2, 1.3, 3.05), "glass")
m.box((0, 10.6, 5.6), (3.4, .3, 3.4), "post")
b = len(m.v)
m.v.extend(Vector(p) for p in ((-1.7, 10.7, 3.9), (1.7, 10.7, 3.9), (1.7, 10.7, 7.3), (-1.7, 10.7, 7.3), (0, 16.2, 5.6)))
for i in range(4):
    m.face((b + (i + 1) % 4, b + i, b + 4), "roof", False)
m.box((0, 1.6, 7.12), (1.4, 2.6, .12), "wood")
m.build(ao=.4, dist=2.2, ground=True, flip=False)

m = Model("gantry")  # start/finish truss; the banner is added in game
for s in (-1, 1):
    x = s * 5.5
    for dx, dz in ((-.28, -.28), (.28, -.28), (-.28, .28), (.28, .28)):
        m.tube((x + dx, -.6, dz), (x + dx, 6.6, dz), .045, "metal", seg=5)
    for i in range(7):
        y = i * .95
        f = 1 if i % 2 else -1
        for z in (-.28, .28):
            m.tube((x - .28 * f, y, z), (x + .28 * f, y + .95, z), .025, "metal", seg=3)
        for dx in (-.28, .28):
            m.tube((x + dx, y, -.28 * f), (x + dx, y + .95, .28 * f), .025, "metal", seg=3)
    m.box((x, .15, 0), (1.3, .5, 1.3), "dark")
    m.box((x, .9, .42), (.95, 1.0, .10), "accent")
    m.tube((x, 6.6, 0), (x, 8.5, 0), .03, "metal", seg=5)
    m.poly([(x, 8.45, .01), (x + s * 1.2, 8.1, .01), (x, 7.75, .01)], "accent")
    m.poly([(x, 7.75, -.01), (x + s * 1.2, 8.1, -.01), (x, 8.45, -.01)], "accent")
for y, z in ((5.2, -.28), (5.2, .28), (6.5, -.28), (6.5, .28)):
    m.tube((-5.5, y, z), (5.5, y, z), .045, "metal", seg=5)
m.build(ao=.6, dist=.6, flip=False)

for idx in range(3):  # mountains: ridged, one unit wide and high; coloured by height in game
    m = Model(f"mountain_{'abc'[idx]}")
    rings, seg = 8, 20
    rows = []
    for i in range(rings + 1):
        t = i / rings
        row = []
        for k in range(seg):
            a = k / seg * math.tau
            rr = t ** .92
            p = Vector((math.cos(a) * rr, 0, math.sin(a) * rr))
            q = p * 2.6 + Vector((idx * 9.3, 4.1, idx * 3.7))
            ridge = 1 - abs(noise.noise(q)) * 1.7
            ridge2 = 1 - abs(noise.noise(q * 2.3)) * 1.7
            h = (1 - t) ** 1.12 * (.70 + .30 * ridge) + (1 - t) * t * .55 * (ridge2 - .55)
            row.append(len(m.v))
            m.v.append(Vector((p.x * (1 + .16 * noise.noise(q * .8)), max(0, h) if i < rings else -.12, p.z * (1 + .16 * noise.noise(q * .8 + Vector((5, 5, 5)))))))
            if i == 0:
                break
        rows.append(row)
    for k in range(seg):
        m.face((rows[0][0], rows[1][(k + 1) % seg], rows[1][k]), "mountain", False)
    for i in range(1, rings):
        for k in range(seg):
            k2 = (k + 1) % seg
            m.face((rows[i][k], rows[i][k2], rows[i + 1][k2], rows[i + 1][k]), "mountain", False)
    m.build(ao=.45, dist=.5, flip=True)

m = Model("podium")  # menu showroom stand
m.loft([((0, -.22, 0), 1.62, 1.62), ((0, -.20, 0), 1.66, 1.66), ((0, -.06, 0), 1.60, 1.60), ((0, -.04, 0), 1.56, 1.56)], "dark", 48, ref=(1, 0, 0))
m.loft([((0, -.05, 0), 1.50, 1.50), ((0, 0, 0), 1.46, 1.46)], "wood", 48, ref=(1, 0, 0))
m.build(ao=.7, dist=.4)

for ob in list(bpy.data.objects):
    if ob.name in ("Cube", "Light", "Camera"):
        bpy.data.objects.remove(ob)
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_vertex_color="ACTIVE", export_all_vertex_colors=False,
                          export_texcoords=False, export_animations=False, export_yup=True)
