"""
Builds the Ultra riders from MakeHuman's CC0 body, faces, skins and hair.

    python people.py <makehuman/makehuman/data> <vrm-avatar-maker/web/assets> <out dir>

For each person: morph the base mesh, cut the body into skin / jersey / shorts /
socks / gloves, bend it onto the bike, trim the hair to sit under a helmet, bake
ambient occlusion, and pack face + limbs into one 1024 px skin texture.
Output: people_raw.glb (then run people.mjs) and *.webp textures.

Coordinates are the game's rider space: metres, +Y up, +Z forward, +X the rider's left.
"""
import sys, os, json, gzip, struct
import numpy as np
from PIL import Image, ImageFilter
import bpy  # noqa: F401  (makes mathutils importable)
from mathutils import Vector
from mathutils.bvhtree import BVHTree

MH, FF, OUT = sys.argv[1:4]
T = f'{MH}/targets'
rng = np.random.default_rng(4)

# ----------------------------------------------------------------- base mesh
V0, UV, faces, groups = [], [], [], []
g = None
for line in open(f'{MH}/3dobjs/base.obj'):
    p = line.split()
    if not p:
        continue
    if p[0] == 'v':
        V0.append([float(x) for x in p[1:4]])
    elif p[0] == 'vt':
        UV.append([float(x) for x in p[1:3]])
    elif p[0] == 'g':
        g = p[1]
    elif p[0] == 'f' and g == 'body':
        c = [[int(x) - 1 for x in q.split('/')[:2]] for q in p[1:]]
        faces.append([c[0], c[1], c[2]])
        if len(c) == 4:
            faces.append([c[0], c[2], c[3]])
V0, UV, F = np.array(V0), np.array(UV), np.array(faces)  # F[tri][corner] = (vertex, uv)
skel = json.load(open(f'{MH}/rigs/default.mhskel'))
BONES, JOINTS = skel['bones'], skel['joints']
W = json.load(open(f'{MH}/rigs/default_weights.mhw'))['weights']


def target(path, k=1.0):
    out = np.zeros_like(V0)
    for line in open(f'{T}/{path}.target'):
        if line[0] in '#\n':
            continue
        p = line.split()
        out[int(p[0])] = [float(p[1]) * k, float(p[2]) * k, float(p[3]) * k]
    return out


def lr(name, k):  # symmetric face detail
    d, n = name.split('/')
    return target(f'{d}/l-{n}', k) + target(f'{d}/r-{n}', k)


PEOPLE = [
    dict(id='mateo', sex='male', race=dict(caucasian=.8, african=.2), h=1.77, skin='skin_young_caucasian_male', brow='eyebrow001', hair='short02', hue=(.75, .62, .55), browhue=(.13, .08, .05), eye='brown', tone=(1.0, .97, .94),
         face=[('nose/nose-hump-incr', .35), ('chin/chin-width-incr', .3), ('head/head-rectangular', .35), ('mouth/mouth-angles-up', .3)], lr=[('cheek/cheek-bones-incr', .4)]),
    dict(id='amara', sex='female', race=dict(african=1.0), h=1.70, skin='skin_young_african_female', brow='eyebrow010', hair='ponytail01', hue=(.32, .26, .26), browhue=(.03, .02, .02), eye='brown', tone=(1.25, 1.18, 1.12),
         face=[('head/head-oval', .5), ('mouth/mouth-angles-up', .35)], lr=[('cheek/cheek-bones-incr', .5)]),
    dict(id='kenji', sex='male', race=dict(asian=1.0), h=1.74, skin='skin_young_asian_male', brow='eyebrow001', hair='short02', hue=(.36, .33, .36), browhue=(.05, .04, .04), eye='brown', tone=(1.0, 1.0, 1.0),
         face=[('head/head-oval', .3), ('chin/chin-prominent-incr', .3)], lr=[]),
    dict(id='elin', sex='female', race=dict(caucasian=1.0), h=1.69, skin='skin_young_caucasian_female', brow='eyebrow009', hair='ponytail01', hue=(1.75, 1.5, 1.15), browhue=(.36, .24, .14), eye='blue', tone=(1.0, .98, .97),
         face=[('nose/nose-point-up', .3), ('head/head-diamond', .35), ('mouth/mouth-angles-up', .35)], lr=[('cheek/cheek-bones-incr', .3)]),
]


def shape(p):
    s = p['sex']
    v = V0.copy()
    for r, k in p['race'].items():
        v += target(f'macrodetails/{r}-{s}-young', k)
    # Lean cyclist: toned, light.
    for m, w, k in (('averagemuscle', 'averageweight', .3), ('averagemuscle', 'minweight', .3), ('maxmuscle', 'averageweight', .2), ('maxmuscle', 'minweight', .2)):
        v += target(f'macrodetails/universal-{s}-young-{m}-{w}', k)
    if s == 'female':  # athletic, as under a sports top
        v += target('breast/female-young-averagemuscle-averageweight-mincup-maxfirmness', .8)
    for n, k in p['face']:
        v += target(n, k)
    for n, k in p['lr']:
        v += lr(n, k)
    body = v[:13380]
    v = v * (p['h'] / (body[:, 1].max() - body[:, 1].min()))
    v[:, 1] -= v[:13380, 1].min()
    return v


def joints(v):
    return {k: v[i].mean(0) for k, i in JOINTS.items()}


def weights():
    names = list(BONES)
    M = np.zeros((len(V0), len(names)), np.float32)
    for b, l in W.items():
        if b in BONES and l:
            a = np.array(l)
            M[a[:, 0].astype(int), names.index(b)] = a[:, 1]
    s = M.sum(1, keepdims=True)
    M[(s[:, 0] == 0), names.index('root')] = 1
    return names, M / np.maximum(M.sum(1, keepdims=True), 1e-6)


NAMES, WM = weights()

# ----------------------------------------------------------------- rotations
norm = lambda a: np.asarray(a, float) / (np.linalg.norm(a) or 1)


def axis_rot(ax, a):
    x, y, z = norm(ax)
    c, s = np.cos(a), np.sin(a)
    K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + s * K + (1 - c) * K @ K


def between(a, b):
    a, b = norm(a), norm(b)
    c = np.cross(a, b)
    s = np.linalg.norm(c)
    return np.eye(3) if s < 1e-8 else axis_rot(c, np.arctan2(s, a @ b))


Rx = lambda deg: axis_rot((1, 0, 0), np.radians(deg))
HIP = np.array([0, .985, -.165])
FOOT_X = .115


def pose(J, lean):
    """World rotation + posed head position of every bone."""
    R, P = {}, {}
    head = lambda b: J[BONES[b]['head']]
    tail = lambda b: J[BONES[b]['tail']]
    pitch = dict(root=26, spine05=34, spine04=43, spine03=51, spine02=58, spine01=62, neck01=50, neck02=34, neck03=16, head=7)
    for k in pitch:
        if k.startswith('spine') or k == 'root':
            pitch[k] *= lean
    hipmid = (head('upperleg01.L') + head('upperleg01.R')) / 2
    order = []

    def visit(b):
        order.append(b)
        for c in BONES:
            if BONES[c]['parent'] == b:
                visit(c)
    visit('root')
    for b in order:
        par = BONES[b]['parent']
        if par is None:
            R[b] = Rx(pitch['root'])
            P[b] = HIP + R[b] @ (head(b) - hipmid)
            continue
        P[b] = P[par] + R[par] @ (head(b) - head(par))
        R[b] = R[par]
        side = b[-1] if b[-2:] in ('.L', '.R') else ''
        s = 1 if side == 'L' else -1
        n = b[:-2] if side else b
        if b in pitch:
            R[b] = Rx(pitch[b])
        elif n == 'clavicle':
            R[b] = axis_rot((0, 1, 0), -s * np.radians(14)) @ R[par]  # shoulders reach forward
        elif n == 'upperarm01':
            sh, el, wr = head(b), head(f'lowerarm01.{side}'), head(f'wrist.{side}')
            a, l = np.linalg.norm(el - sh), np.linalg.norm(wr - el)
            goal = np.array([s * .208, 1.012, .462])
            d = goal - P[b]
            D = min(np.linalg.norm(d), (a + l) * .995)
            u = norm(d)
            ca = np.clip((a * a + D * D - l * l) / (2 * a * D), -1, 1)
            bend = norm(np.array([s * .55, -1, -.25]))  # elbows down and slightly out
            bend = norm(bend - u * (bend @ u))
            elbow = P[b] + u * a * ca + bend * a * np.sqrt(1 - ca * ca)
            pose.reach = np.linalg.norm(d) / (a + l)
            R[b] = between(R[par] @ (el - sh), elbow - P[b]) @ R[par]
            pose.wrist = {**getattr(pose, 'wrist', {}), side: P[b] + u * D}
        elif n == 'lowerarm01':
            R[b] = between(R[par] @ (head(f'wrist.{side}') - head(b)), pose.wrist[side] - P[b]) @ R[par]
        elif n in ('lowerarm02', 'wrist'):
            w = head(f'wrist.{side}')
            d0 = norm(head(f'finger3-1.{side}') - w)
            a0 = head(f'finger2-1.{side}') - head(f'finger5-1.{side}')
            a0 = norm(a0 - d0 * (a0 @ d0))
            d1 = norm([-s * .10, -.22, 1])
            a1 = np.array([-s * .62, .8, 0.1])  # thumb side up and inwards: palm on the hood
            a1 = norm(a1 - d1 * (a1 @ d1))
            H = np.column_stack([d1, a1, np.cross(d1, a1)]) @ np.column_stack([d0, a0, np.cross(d0, a0)]).T
            if n == 'wrist':
                R[b] = H
            else:  # share the forearm twist
                axis = norm(R[par] @ (w - head(b)))
                rel = H @ R[par].T
                q = np.array([rel[2, 1] - rel[1, 2], rel[0, 2] - rel[2, 0], rel[1, 0] - rel[0, 1]]) @ axis
                R[b] = axis_rot(axis, .5 * np.arctan2(q, np.trace(rel) - 1 + 1e-9)) @ R[par]
            pose.across = {**getattr(pose, 'across', {}), side: a0}
        elif n.startswith('finger'):
            f, k = int(n[6]), int(n[8])
            deg = (8, 14, 18)[k - 1] if f == 1 else ((38, 48, 30) if f > 2 else (22, 34, 26))[k - 1]
            a0 = pose.across[side]
            ax = R[par] @ a0
            # Curl towards the palm: the palm faces -cross(d, a) on the left, + on the right.
            R[b] = axis_rot(ax, (-1 if side == 'L' else 1) * np.radians(deg)) @ R[par]
        elif n == 'upperleg01':
            hip, kn, an = head(b), head(f'lowerleg01.{side}'), head(f'foot.{side}')
            a, l = np.linalg.norm(kn - hip), np.linalg.norm(an - kn)
            ank = np.array([s * FOOT_X, .42, -.02])  # mid-stroke: the bind pose of the animated legs
            d = ank - P[b]
            D = np.linalg.norm(d)
            u = d / D
            ca = (a * a + D * D - l * l) / (2 * a * D)
            f = np.array([0, 0, 1.0])
            f = norm(f - u * (f @ u))
            knee = P[b] + u * a * ca + f * a * np.sqrt(1 - ca * ca)
            pose.leg = {**getattr(pose, 'leg', {}), side: (P[b].copy(), knee, ank)}
            R[b] = between(kn - hip, knee - P[b])
        elif n == 'lowerleg01':
            _, knee, ank = pose.leg[side]
            R[b] = between(head(f'foot.{side}') - head(b), ank - knee)
        elif n == 'foot':
            R[b] = np.eye(3)
    return R, P


def skin(v, J, R, P):
    out = np.zeros_like(v)
    for i, b in enumerate(NAMES):
        w = WM[:, i]
        m = w > 0
        out[m] += w[m, None] * ((v[m] - J[BONES[b]['head']]) @ R[b].T + P[b])
    return out


# ----------------------------------------------------------------- cutting
class Mesh:
    """Triangles over split vertices: rest position, posed position, uv, 8 bone weights."""

    def __init__(self, rest, posed, uv, w, tri):
        self.a = [rest, posed, uv, w]
        self.tri = tri

    def split(self, field, mask):
        """Cut every masked triangle along field == 0, so hems are clean lines."""
        f = field.copy()
        f[np.abs(f) < 1e-5] = 1e-5
        s = f[self.tri] > 0
        cross = mask & (s.any(1) & ~s.all(1))
        new, extra, cache = [], [[] for _ in self.a], {}
        n = len(f)

        def mid(i, j):
            k = (min(i, j), max(i, j))
            if k not in cache:
                t = f[i] / (f[i] - f[j])
                for e, a in zip(extra, self.a):
                    e.append(a[i] + (a[j] - a[i]) * t)
                cache[k] = n + len(cache)
            return cache[k]
        for t in self.tri[cross]:
            q = f[t] > 0
            k = int(np.argmax(q)) if q.sum() == 1 else int(np.argmin(q))
            i, j, l = t[k], t[(k + 1) % 3], t[(k + 2) % 3]
            a, b = mid(i, j), mid(i, l)
            new += [[i, a, b], [a, j, l], [a, l, b]]
        self.tri = np.vstack([self.tri[~cross]] + ([np.array(new)] if new else []))
        self.a = [np.vstack([a, np.array(e)]) if e else a for a, e in zip(self.a, extra)]


def vnormals(p, tri, weld):
    n = np.zeros((weld.max() + 1, 3))
    fn = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    for k in range(3):
        np.add.at(n, weld[tri[:, k]], fn)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    return n[weld]


def weld_ids(p):
    return np.unique(np.round(p, 5), axis=0, return_inverse=True)[1].reshape(-1)


# Output skeleton: only these move at runtime.
OB = ['root', 'head', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']


def outbone(b):
    s = b[-1]
    if b.startswith('upperleg'):
        return 'thigh' + s
    if b.startswith('lowerleg'):
        return 'shin' + s
    if b.startswith(('foot', 'toe')):
        return 'foot' + s
    p = b
    while p:
        if p in ('head', 'neck03'):
            return 'head'
        p = BONES[p]['parent']
    return 'root'


W8 = np.zeros((len(V0), 8), np.float32)
for i, b in enumerate(NAMES):
    W8[:, OB.index(outbone(b))] += WM[:, i]
DOM = {}  # vertex -> limb region from the full rig
for key, pre in dict(arm=('upperarm',), fore=('lowerarm',), hand=('wrist', 'metacarpal', 'finger'), thigh=('upperleg',), shin=('lowerleg',), foot=('foot', 'toe')).items():
    DOM[key] = WM[:, [i for i, b in enumerate(NAMES) if b.startswith(pre)]].sum(1)
HEADW = WM[:, [i for i, b in enumerate(NAMES) if outbone(b) == 'head' or b.startswith('neck')]].sum(1)


def ao(tree, p, n, dist=.3, lo=.3, rays=26):
    """Ray-cast ambient occlusion at points p with normals n."""
    k = np.arange(rays) + .5
    z = np.sqrt(1 - k / rays)
    a = k * 2.39996
    L = np.column_stack([np.cos(a) * np.sqrt(1 - z * z), np.sin(a) * np.sqrt(1 - z * z), z])
    t = np.cross(np.where(np.abs(n[:, :1]) < .9, [[1., 0, 0]], [[0, 1., 0]]), n)
    t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-9
    b = np.cross(n, t)
    out = np.empty(len(p))
    for i in range(len(p)):
        o = Vector(p[i] + n[i] * .005)
        h = 0
        for d in L @ np.vstack([t[i], b[i], n[i]]):
            r = tree.ray_cast(o, Vector(d), dist)
            if r[0] is not None:
                h += 1 - .6 * r[3] / dist
        out[i] = 1 - (1 - lo) * min(1, h / rays * 1.3)
    return out


# ----------------------------------------------------------------- textures
HEAD_BOX = (.625, .16, 1.0, .86)  # u0, v0(top), u1, v1 of the head chart in the MakeHuman sheet
HB_PX = (556, 1024)
LIMB = (560, 0, 460)  # x, y, size of the whole-body sheet inside the atlas


def head_uv(uv):  # MakeHuman uv (v up) -> atlas uv (v down)
    u, v = uv[:, 0], 1 - uv[:, 1]
    x = (u - HEAD_BOX[0]) / (HEAD_BOX[2] - HEAD_BOX[0]) * HB_PX[0] / 1024
    y = (v - HEAD_BOX[1]) / (HEAD_BOX[3] - HEAD_BOX[1]) * HB_PX[1] / 1024
    return np.column_stack([x, y])


def limb_uv(uv):
    return np.column_stack([(LIMB[0] + uv[:, 0] * LIMB[2]) / 1024, (LIMB[1] + (1 - uv[:, 1]) * LIMB[2]) / 1024])


def raster(uv, tri, size, attr=None):
    """Which texels do these triangles cover (and, optionally, interpolated attributes)."""
    m = np.zeros((size, size), bool)
    A = np.zeros((size, size, attr.shape[1]), np.float32) if attr is not None else None
    q = uv * size
    for t in tri:
        a, b, c = q[t]
        x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - 1
        x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size), min(y1, size)
        if x1 <= x0 or y1 <= y0:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5)
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9:
            continue
        w1 = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / d
        w2 = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / d
        e = -.08 - 1.2 / (abs(d) ** .5 + 1)
        k = (w1 >= e) & (w2 >= e) & (w1 + w2 <= 1 - e)
        m[y0:y1, x0:x1] |= k
        if A is not None:
            val = attr[t[0]] * (1 - w1 - w2)[..., None] + attr[t[1]] * w1[..., None] + attr[t[2]] * w2[..., None]
            A[y0:y1, x0:x1][k] = val[k]
    return m, A


def skin_texture(p, exposed_uv, exposed_tri):
    im = Image.open(f'{FF}/textures/{p["skin"]}.jpg').convert('RGB')
    w, h = im.size
    out = Image.new('RGB', (1024, 1024))
    limb = im.resize((LIMB[2], LIMB[2]), Image.LANCZOS)
    mask, _ = raster(exposed_uv, exposed_tri, 1024)
    out.paste(limb, LIMB[:2])
    out.paste(im.crop((int(HEAD_BOX[0] * w), int(HEAD_BOX[1] * h), int(HEAD_BOX[2] * w), int(HEAD_BOX[3] * h))).resize(HB_PX, Image.LANCZOS), (0, 0))
    a = np.asarray(out).astype(np.float32)
    # Everything the clothes cover becomes plain skin tone.
    grown = np.asarray(Image.fromarray(mask).convert('L').filter(ImageFilter.MaxFilter(9))) > 0
    a[~grown] = a[mask].mean(0)
    a = 255 * np.clip((a / 255) * np.array(p['tone']), 0, 1)
    Image.fromarray(a.astype(np.uint8)).save(f'{OUT}/skin_{p["id"]}.webp', quality=86, method=6)


def fitted(name, v):
    d = json.load(open(f'{FF}/items/{name}.json'))
    b = gzip.open(f'{FF}/items/{name}.bin.gz').read()
    get = lambda k: np.frombuffer(b, {'I': np.uint32, 'f': np.float32}[d['layout'][k][2]], d['layout'][k][1], d['layout'][k][0])
    refs, w, off = get('refs').reshape(-1, 3), get('weights').reshape(-1, 3), get('offsets').reshape(-1, 3).copy()
    for i, ax in enumerate('xyz'):
        a, c, k = d['scale'][ax]
        off[:, i] *= abs(v[int(a)][i] - v[int(c)][i]) / k
    pos = (v[refs] * w[..., None]).sum(1) + off
    src = get('source')
    return pos[src], get("uv").reshape(-1, 2) * [1, -1] + [0, 1], get('indices').reshape(-1, 3).astype(int), refs[src], w[src], d['texture']


# ----------------------------------------------------------------- GLB writer
class GLB:
    def __init__(self):
        self.j = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], materials=[], skins=[], accessors=[], bufferViews=[], buffers=[{}])
        self.b = b''

    def acc(self, a, ty, ct, minmax=False):
        a = np.ascontiguousarray(a)
        self.j['bufferViews'].append(dict(buffer=0, byteOffset=len(self.b), byteLength=a.nbytes))
        self.b += a.tobytes() + b'\0' * (-a.nbytes % 4)
        d = dict(bufferView=len(self.j['bufferViews']) - 1, componentType=ct, count=len(a), type=ty)
        if minmax:
            d.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        self.j['accessors'].append(d)
        return len(self.j['accessors']) - 1

    def mat(self, n):
        for i, m in enumerate(self.j['materials']):
            if m['name'] == n:
                return i
        self.j['materials'].append(dict(name=n))
        return len(self.j['materials']) - 1

    def write(self, path):
        self.j['buffers'][0]['byteLength'] = len(self.b)
        js = json.dumps(self.j).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(self.b)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(self.b), 0x004E4942) + self.b)


glb = GLB()
HC = np.array([0, 1.585, .405])  # helmet models are built around this point
CLOTH = dict(jersey=0, shorts=1, sock=2, glove=3, collar=4)
kit_map = None

for person in PEOPLE:
    v = shape(person)
    J = joints(v)
    lo, hi = .92, 1.25  # lean until the arms are almost straight
    for _ in range(14):
        lean = (lo + hi) / 2
        R, P = pose(J, lean)
        lo, hi = (lean, hi) if pose.reach > .955 else (lo, lean)
    R, P = pose(J, lean)
    posed = skin(v, J, R, P)
    H = lambda b: J[BONES[b]['head']]

    # Split vertices by uv so every attribute is per vertex.
    key, tri = np.unique(F.reshape(-1, 2), axis=0, return_inverse=True)
    tri = tri.reshape(-1, 3)
    vi = key[:, 0]
    aux = np.column_stack([DOM['arm'], DOM['fore'], DOM['hand'], DOM['thigh'], DOM['shin'], DOM['foot'], HEADW])[vi]
    M = Mesh(v[vi], posed[vi], np.column_stack([UV[key[:, 1]], aux]), W8[vi], tri)

    along = lambda p, a, b: ((p - a) @ (b - a)) / ((b - a) @ (b - a))
    reg = lambda *cols: M.a[2][:, [2 + c for c in cols]].sum(1)
    left = lambda: M.a[0][:, 0] > 0
    cuts = [('upperarm01', 'lowerarm01', .60, (0, 1)), ('lowerarm01', 'wrist', .93, (1, 2)), ('upperleg01', 'lowerleg01', .70, (3, 4)), ('lowerleg01', 'foot', .66, (4, 5)), ('lowerleg01', 'foot', .985, (4, 5))]
    for a, b, t, cols in cuts:
        for s, sg in (('L', 1), ('R', -1)):
            f = along(M.a[0], H(f'{a}.{s}'), H(f'{b}.{s}')) - t
            m = (reg(*cols)[M.tri] > .5).all(1) & (sg * M.a[0][M.tri][:, :, 0] > 0).all(1)
            M.split(f, m)
    neck0, neck1 = H('neck01'), H('neck03')
    nf = along(M.a[0], neck0, neck1)
    nd = norm(neck1 - neck0 + np.array([0, 0, .02]))
    nf = (M.a[0] - (neck0 + (neck1 - neck0) * .30)) @ nd
    M.split(nf, (np.abs(M.a[0][M.tri][:, :, 0]) < .13).all(1) & (M.a[0][M.tri][:, :, 1] > neck0[1] - .1).all(1))
    waist = H('spine05')[1] + .035
    M.split(M.a[0][:, 1] - waist, (reg(0, 1, 2)[M.tri] < .3).all(1))

    rest, pos, uvx, w8 = M.a
    uv = uvx[:, :2]
    c0 = rest[M.tri].mean(1)
    cr = lambda *cols: uvx[M.tri][:, :, [2 + c for c in cols]].sum(2).mean(1)
    side = np.where(c0[:, 0] > 0, 'L', 'R')
    al = lambda a, b: np.where(c0[:, 0] > 0, along(c0, H(a + '.L'), H(b + '.L')), along(c0, H(a + '.R'), H(b + '.R')))
    lab = np.full(len(M.tri), 'jersey', object)
    nfc = (c0 - (neck0 + (neck1 - neck0) * .30)) @ nd
    ishead = (nfc > 0) & (np.abs(c0[:, 0]) < .13) & (c0[:, 1] > neck0[1] - .1)
    arm = cr(0, 1, 2) > .5
    leg = cr(3, 4, 5) > .5
    lab[(c0[:, 1] < waist) & ~arm] = 'shorts'
    lab[arm & (al('upperarm01', 'lowerarm01') > .60)] = 'skin'
    lab[arm & (cr(1, 2) > .5) & (al('lowerarm01', 'wrist') > .93)] = 'glove'
    lab[leg & (al('upperleg01', 'lowerleg01') > .70)] = 'skin'
    shin = leg & (cr(4, 5) > .5)
    lab[shin & (al('lowerleg01', 'foot') > .66)] = 'sock'
    lab[shin & (al('lowerleg01', 'foot') > .985)] = 'drop'
    lab[ishead] = 'head'

    weld = weld_ids(rest)
    nrm = vnormals(pos, M.tri, weld)

    # Cloth sits off the body and bridges its small dents; hems fold back to the skin.
    cloth = np.isin(lab, list(CLOTH))
    ct = M.tri[cloth]
    cw = weld
    smooth = pos.copy()
    e = np.vstack([ct[:, [0, 1]], ct[:, [1, 2]], ct[:, [2, 0]]])
    e = np.vstack([e, e[:, ::-1]])
    ew = cw[e]
    nw = cw.max() + 1
    base = np.zeros((nw, 3))
    base[cw] = pos
    cnt = np.bincount(ew[:, 0], minlength=nw).astype(float)
    amount = np.zeros(nw)
    for l, k in (('jersey', .75), ('shorts', .55), ('sock', .3), ('glove', .0)):
        amount[cw[M.tri[lab == l].reshape(-1)]] = k
    # Hem vertices touch both cloth and skin: keep them put.
    other = np.zeros(nw, bool)
    other[cw[M.tri[~cloth].reshape(-1)]] = True
    amount[other] = 0
    sm = base.copy()
    for _ in range(26 if person['sex'] == 'female' else 10):
        acc = np.zeros((nw, 3))
        np.add.at(acc, ew[:, 0], sm[ew[:, 1]])
        k = cnt > 0
        sm[k] += (acc[k] / cnt[k, None] - sm[k]) * amount[k, None] * .6
    cn = vnormals(sm[cw], ct, cw)
    thick = np.zeros(nw)
    for l, k in (('jersey', .0065), ('shorts', .0045), ('sock', .003), ('glove', .002)):
        ids = cw[M.tri[lab == l].reshape(-1)]
        thick[ids] = np.maximum(thick[ids], k)
    clothpos = sm[cw] + cn * thick[cw][:, None]

    # Fold the hems.
    directed = {}
    for t, l in zip(ct, lab[cloth]):
        for a, b in ((0, 1), (1, 2), (2, 0)):
            directed[(cw[t[a]], cw[t[b]])] = (t[a], t[b], l)
    hems = [x for k, x in directed.items() if (k[1], k[0]) not in directed]

    def emit(tris, P_, N_, U_, W_, A_, extra=None):
        ids, t = np.unique(tris, return_inverse=True)
        return dict(p=P_[ids], n=N_[ids], u=U_[ids], w=W_[ids], a=A_[ids], t=t.reshape(-1, 3), **({'x': extra[ids]} if extra is not None else {}))

    allp = np.vstack([pos, clothpos])
    alltri = np.vstack([M.tri[~cloth & (lab != 'drop')], ct + len(pos)])
    tree = BVHTree.FromPolygons([Vector(x) for x in allp], [tuple(int(i) for i in t) for t in alltri])
    used_s, used_c = np.unique(M.tri[np.isin(lab, ['skin', 'head'])]), np.unique(ct)
    As, Ac = np.ones(len(pos)), np.ones(len(pos))
    As[used_s] = ao(tree, pos[used_s], nrm[used_s])
    Ac[used_c] = ao(tree, clothpos[used_c], cn[used_c])

    parts = {}
    headt, limbt = M.tri[lab == 'head'], M.tri[lab == 'skin']
    h_ = emit(headt, pos, nrm, head_uv(uv), w8, As)
    l_ = emit(limbt, pos, nrm, limb_uv(uv), w8, As)
    cat = lambda a, b: {k: (np.vstack([a[k], b[k] + len(a['p'])]) if k == 't' else np.concatenate([a[k], b[k]])) for k in a}
    parts['skin'] = cat(h_, l_)

    # Cloth: region id per vertex. Vertices on a colour border are split.
    blocks = None
    kit_uv = np.column_stack([uv[:, 0], 1 - uv[:, 1]])
    for l in ('jersey', 'shorts', 'sock', 'glove'):
        t = M.tri[lab == l]
        x = np.full(len(pos), CLOTH[l], np.float32)
        b = emit(t, clothpos, cn, kit_uv, w8, Ac, x)
        blocks = b if blocks is None else cat(blocks, b)
    hp, hn, hu, hw, ha, hx, ht = [], [], [], [], [], [], []
    for a, b, l in hems:
        k = len(hp)
        outp = [clothpos[a], clothpos[b]]
        inp = [pos[a] - nrm[a] * .002, pos[b] - nrm[b] * .002]
        q = np.cross(outp[1] - outp[0], inp[0] - outp[0])
        q = -norm(q)
        for pt, i in zip(outp + inp, (a, b, a, b)):
            hp.append(pt); hn.append(q); hu.append(kit_uv[i]); hw.append(w8[i]); ha.append(.55); hx.append(CLOTH[l])
        ht += [[k + 1, k, k + 2], [k + 1, k + 2, k + 3]]
    blocks = cat(blocks, dict(p=np.array(hp), n=np.array(hn), u=np.array(hu), w=np.array(hw), a=np.array(ha), x=np.array(hx, np.float32), t=np.array(ht)))
    parts['cloth'] = blocks

    # Eyes: MakeHuman's low-poly eyeballs.
    eo_v, eo_uv, eo_f = [], [], []
    for line in open(f'{MH}/eyes/low-poly/low-poly.obj'):
        q = line.split()
        if q and q[0] == 'vt':
            eo_uv.append([float(q[1]), 1 - float(q[2])])
        elif q and q[0] == 'f':
            c = [[int(x) - 1 for x in z.split('/')[:2]] for z in q[1:]]
            eo_f += [[c[0], c[i], c[i + 1]] for i in range(1, len(c) - 1)]
    ref = []
    on = False
    for line in open(f'{MH}/eyes/low-poly/low-poly.mhclo'):
        q = line.split()
        if q and q[0] == 'verts':
            on = True
        elif on and len(q) == 1 and q[0].isdigit():
            ref.append(int(q[0]))
        elif on and q:
            break
    k2, et = np.unique(np.array(eo_f).reshape(-1, 2), axis=0, return_inverse=True)
    et = et.reshape(-1, 3)
    ep = posed[np.array(ref)][k2[:, 0]]
    en = vnormals(ep, et, weld_ids(ep))
    cen = np.where(ep[:, :1] > 0, ep[ep[:, 0] > 0].mean(0), ep[ep[:, 0] < 0].mean(0))
    if ((ep - cen) * en).sum() < 0:
        et = et[:, ::-1]; en = -en
    headw = np.zeros((len(ep), 8), np.float32); headw[:, 1] = 1
    parts['eye'] = dict(p=ep, n=en, u=np.array(eo_uv)[k2[:, 1]], w=headw, a=np.full(len(ep), .85), t=et)

    # Hair, brows and lashes share one cut-out atlas: hair | brow / lash.
    atlas = Image.new('RGBA', (768, 512))
    hb = None
    Rh, Ph = R['head'], P['head']
    unpose = lambda q: (q - Ph) @ Rh + H('head')
    skull = v[:13380][HEADW[:13380] > .98]
    top = skull[:, 1].max()
    cx = np.array([0, top - .092, (skull[:, 2].max() + skull[:, 2].min()) / 2 - .008])  # centre of this skull
    cx = cx + np.array([0, .034, -.012])  # helmets sit higher, clear of the brows
    for name, box, two in ((person['hair'], (0, 0, 512, 512), True), (person['brow'], (512, 0, 256, 256), False), ('eyelashes01', (512, 256, 256, 256), False)):
        hv, hu, hi_, rf, rw, tex = fitted(name, v)
        im = Image.open(f'{FF}/textures/{tex}').convert('RGBA')
        a = np.asarray(im.resize(box[2:], Image.LANCZOS)).copy()
        if two:
            a[..., :3] = np.clip(a[..., :3] * np.array(person['hue']), 0, 255)
        elif name.startswith('eyebrow'):
            a[..., :3] = np.array(person['browhue']) ** (1 / 2.2) * 255
        atlas.paste(Image.fromarray(a), box[:2])
        if two:  # tuck the hair under the helmet
            q = (hv - cx) / np.array([.099, .096, .130])
            inside = (q ** 2).sum(1) < 1.0
            low = hv[:, 1] < cx[1] + .012 + (hv[:, 2] - cx[2]) * .16
            # Push what is hidden inwards instead of deleting it, delete what sticks through the shell.
            low &= hv[:, 2] < cx[2] + .055  # no fringe: it would poke through the rim
            over = ~low
            keep = ~over[hi_].all(1)
            hi_ = hi_[keep]
            shell = np.sqrt((q ** 2).sum(1))
            sq = (hv[:, 1] > cx[1] - .012) & (shell > .93)
            hv[sq] = cx + (hv[sq] - cx) * (.93 / shell[sq])[:, None]
        # Move with the skin it is attached to (hair: rigid with the head, except long tails).
        hp_ = (hv - H('head')) @ Rh.T + Ph
        if name.startswith('pony'):
            drop = np.clip((cx[1] - .10 - hv[:, 1]) / .25, 0, 1)[:, None] * (hv[:, 2:3] < cx[2])
            hp_ = hp_ + drop * np.array([0, .02, -.03])
        uu = np.column_stack([(box[0] + hu[:, 0] * box[2]) / 768, (box[1] + hu[:, 1] * box[3]) / 512])
        n_ = vnormals(hp_, hi_, weld_ids(hp_))
        cc = Rh @ (cx - H('head')) + Ph
        rad = hp_ - cc
        rad /= np.linalg.norm(rad, axis=1, keepdims=True) + 1e-9
        flip = (n_ * rad).sum(1) < 0
        n_[flip] *= -1
        ids, t = np.unique(hi_, return_inverse=True)
        ww = np.zeros((len(ids), 8), np.float32); ww[:, 1] = 1
        b = dict(p=hp_[ids], n=n_[ids], u=uu[ids], w=ww, a=np.full(len(ids), .9 if two else 1.), t=t.reshape(-1, 3))
        hb = b if hb is None else cat(hb, b)
    parts['hair'] = hb
    # Bleed colour under the transparent texels.
    a = np.asarray(atlas).astype(np.float32) / 255
    rgb, al_ = a[..., :3] * a[..., 3:], a[..., 3]
    bl = lambda x, r: np.asarray(Image.fromarray((np.clip(x, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255
    d = bl(al_, 8)[..., None]
    fill = np.where(d > .02, bl(rgb, 8) / np.maximum(d, .02), .1)
    c = np.where(a[..., 3:] > .3, a[..., :3], fill)
    Image.fromarray((np.clip(np.dstack([c, a[..., 3]]), 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/hair_{person["id"]}.webp', quality=80, method=6, exact=True)

    ex = parts['skin']
    skin_texture(person, ex['u'], ex['t'])

    # Skeleton + skinned meshes. Bones only translate at rest, so runtime rotations start from zero.
    leg = pose.leg
    bone_at = dict(root=np.zeros(3), head=P['neck03'], thighL=leg['L'][0], shinL=leg['L'][1], footL=leg['L'][2], thighR=leg['R'][0], shinR=leg['R'][1], footR=leg['R'][2])
    parent = dict(head='root', thighL='root', thighR='root', shinL='thighL', shinR='thighR', footL='shinL', footR='shinR')
    j = glb.j
    idx = {b: len(j['nodes']) + i for i, b in enumerate(OB)}
    for b in OB:
        t = bone_at[b] - (bone_at[parent[b]] if b in parent else 0)
        j['nodes'].append(dict(name=f'{person["id"]}_{b}', translation=[float(x) for x in t], children=[idx[c] for c in OB if parent.get(c) == b]))
        if not j['nodes'][-1]['children']:
            del j['nodes'][-1]['children']
    ibm = np.tile(np.eye(4, dtype=np.float32), (8, 1, 1))
    for i, b in enumerate(OB):
        ibm[i, 3, :3] = -bone_at[b]
    j['skins'].append(dict(joints=[idx[b] for b in OB], skeleton=idx['root'], inverseBindMatrices=glb.acc(ibm.reshape(8, 16), 'MAT4', 5126)))
    skin_id = len(j['skins']) - 1
    kids = [idx['root']]
    for n, q in parts.items():
        o = np.argsort(-q['w'], axis=1)[:, :4]
        ws = np.take_along_axis(q['w'], o, 1)
        ws /= ws.sum(1, keepdims=True)
        o[ws == 0] = 0
        col = np.column_stack([q['a'], q.get('x', np.zeros(len(q['p']))) / 8, np.zeros(len(q['p'])), np.ones(len(q['p']))]).astype(np.float32)
        prim = dict(material=glb.mat(n), indices=glb.acc(q['t'].astype(np.uint32).reshape(-1), 'SCALAR', 5125), attributes=dict(
            POSITION=glb.acc(q['p'].astype(np.float32), 'VEC3', 5126, True), NORMAL=glb.acc(q['n'].astype(np.float32), 'VEC3', 5126),
            TEXCOORD_0=glb.acc(q['u'].astype(np.float32), 'VEC2', 5126), COLOR_0=glb.acc(col, 'VEC4', 5126),
            JOINTS_0=glb.acc(o.astype(np.uint8), 'VEC4', 5121), WEIGHTS_0=glb.acc(ws.astype(np.float32), 'VEC4', 5126)))
        j['meshes'].append(dict(name=f'{person["id"]}_{n}', primitives=[prim]))
        j['nodes'].append(dict(name=f'{person["id"]}_{n}', mesh=len(j['meshes']) - 1, skin=skin_id))
        kids.append(len(j['nodes']) - 1)
    hc = Rh @ (cx - H('head')) + Ph
    L = lambda a, b: float(np.hypot(*(b - a)[1:]))
    li = leg['L']
    j['nodes'].append(dict(name=person['id'], children=kids, extras=dict(
        hip=[float(x) for x in li[0]], thigh=L(li[0], li[1]), shin=L(li[1], li[2]), knee=[float(x) for x in li[1]], ankle=[float(x) for x in li[2]],
        helmet=[float(x) for x in hc], pitch=-2.0, eye=person['eye'], sex=person['sex'])))
    j['scenes'][0]['nodes'].append(len(j['nodes']) - 1)
    print(person['id'], 'lean', round(lean, 2), 'thigh', round(L(li[0], li[1]), 3), 'shin', round(L(li[1], li[2]), 3), 'helmet', hc.round(3), 'shoulder', P['upperarm01.L'].round(3), {k: len(q['t']) for k, q in parts.items()})

    if kit_map is None:  # the clothes texture is shared: painted in the body's own layout
        S = 1024
        t = M.tri[cloth]
        scale = 1.77 / person['h']
        m, A3 = raster(kit_uv, t, S, rest * scale)
        kit_map = (m, A3, {k: H(k) * scale for k in ('spine05', 'spine03', 'spine01', 'neck01', 'upperarm01.L', 'lowerarm01.L', 'upperleg01.L', 'lowerleg01.L', 'lowerleg01.R', 'upperleg01.R')}, waist * scale)

glb.write(f'{OUT}/people_raw.glb')

# ----------------------------------------------------------------- kit texture: R = second colour, G = shading, B = dark trim
m, Q, K, waist = kit_map
X, Y, Z = Q[..., 0], Q[..., 1], Q[..., 2]
np.save(f'{OUT}/kit_pos.npy', np.dstack([Q, m]))
json.dump({k: [float(x) for x in np.atleast_1d(q)] for k, q in {**K, 'waist': waist}.items()}, open(f'{OUT}/kit_joints.json', 'w'))
for e in ('brown', 'blue'):
    Image.open(f'{FF}/textures/eye_{e}.jpg').convert('RGB').resize((256, 256), Image.LANCZOS).save(f'{OUT}/eye_{e}.webp', quality=85)
