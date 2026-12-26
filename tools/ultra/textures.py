"""Packs CC0 photo-scanned surfaces for the Ultra preset.

usage: python textures.py <folder with the zuujis-cc0 mirror clones> <out dir>

Each surface becomes two small WebP files:
  <name>.webp    colour (sRGB)
  <name>_n.webp  red/green = normal x/y, blue = roughness
The sky becomes an 8-bit image holding (radiance / 6) ^ (1 / 2.4), sun removed.
"""
import sys, glob, os
import numpy as np
from scipy.ndimage import gaussian_filter
from PIL import Image, ImageFilter

SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)


def find(name, *keys):
    for k in keys:
        f = [p for p in glob.glob(f'{SRC}/*/{name}/**/*{k}*', recursive=True) if p.endswith('.jpg')]
        if f:
            return Image.open(sorted(f, key=len)[0])
    return None


def rgb(im, size):
    return np.asarray(im.convert('RGB').resize((size, size), Image.LANCZOS)).astype(np.float32) / 255


def save(a, name, q):
    Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{name}.webp', quality=q, method=6)


def flatten(a, amount=.8):
    """Take out big light/dark blotches so the tiling is hard to spot."""
    im = Image.fromarray((np.clip(np.tile(a, (3, 3, 1)), 0, 1) * 255).astype(np.uint8))
    n = a.shape[0]
    low = np.asarray(im.filter(ImageFilter.GaussianBlur(n / 9))).astype(np.float32)[n:2 * n, n:2 * n] / 255
    return a * (1 + amount * (a.mean((0, 1)) / np.maximum(low, .02) - 1))


def surface(out, name, size=1024, q=74, ao=.7, even=True, nsize=None):
    c = rgb(find(name, '_Color', '_diff_'), size)
    a = find(name, '_AmbientOcclusion', '_ao_')
    if a is not None:
        c = c * (1 - ao + ao * rgb(a, size))
    if even:
        c = flatten(c)
    save(c, out, q)
    ns = nsize or size
    n = rgb(find(name, '_NormalGL', '_nor_gl_'), ns)
    r = rgb(find(name, '_Roughness', '_rough_'), ns)[..., 0]
    save(np.dstack([n[..., 0], n[..., 1], r]), out + '_n', q)
    print(out, c.mean((0, 1)).round(2), 'rough', r.mean().round(2))


surface('grass', 'Grass004')
surface('meadow', 'forrest_ground_01', nsize=512)
surface('asphalt', 'Asphalt015')
surface('gravel', 'gravel_floor_02', nsize=512)
surface('rock', 'rock_face_03')
surface('stone', 'rock_wall_11', 512, even=False)
surface('plaster', 'PaintedPlaster017', 512)
surface('roof', 'RoofingTiles012B', 512, even=False)
surface('slate', 'RoofingTiles013B', 512, even=False)
surface('planks', 'brown_planks_05', 512, even=False)


def read_hdr(path):
    f = open(path, 'rb')
    while f.readline().strip():
        pass
    _, h, _, w = f.readline().split()
    h, w = int(h), int(w)
    d = np.frombuffer(f.read(), np.uint8)
    o = 0
    out = np.zeros((h, w, 4), np.uint8)
    for y in range(h):
        o += 4
        for ch in range(4):
            x = 0
            while x < w:
                n = int(d[o]); o += 1
                if n > 128:
                    out[y, x:x + n - 128, ch] = d[o]; o += 1; x += n - 128
                else:
                    out[y, x:x + n, ch] = d[o:o + n]; o += n; x += n
    return out[..., :3].astype(np.float32) * np.ldexp(1.0, out[..., 3].astype(int) - 136)[..., None]


hdr = read_hdr(glob.glob(f'{SRC}/*/kloofendal_48d_partly_cloudy_puresky/*_2k.hdr')[0])
lum = hdr.mean(2)
y, x = np.unravel_index(lum.argmax(), lum.shape)
H, W = lum.shape
print('sun at pixel', x, y, 'elevation', 90 - 180 * y / H, 'azimuth u', x / W, 'max', lum.max(), 'median sky', np.median(hdr[:H // 2], (0, 1)))
# Mirror so the ground half is not needed: keep the top half plus a sliver below the horizon.
top = hdr[:H // 2 + 16]
top = (np.minimum(top, 6) / 6) ** (1 / 2.4)
save(top, 'sky', 98)  # low quality shows as blocks in the blue

# --- Trees: leaf sprites and bark from ez-tree (MIT). argv[3] = its src/lib/assets folder.
EZ = sys.argv[3]
S = 512
atlas = np.zeros((S * 2, S * 2, 4), np.float32)
for cell, n in enumerate(['ash', 'aspen', 'oak', 'pine']):
    a = np.asarray(Image.open(f'{EZ}/leaves/{n}_color.png').convert('RGBA').resize((S - 8, S - 8), Image.LANCZOS)).astype(np.float32) / 255
    if n == 'aspen':  # autumn gold -> summer green
        l = a[..., :3].mean(2, keepdims=True)
        a[..., :3] = l * np.array([.78, 1.12, .34]) * .95
    y0, x0 = (cell // 2) * S + 4, (cell % 2) * S + 4
    atlas[y0:y0 + S - 8, x0:x0 + S - 8] = a
# Bleed colour outwards so mipmaps don't get dark halos.
c = atlas[..., :3] * atlas[..., 3:]
w = atlas[..., 3:]
for r in (2, 6, 20, 60):
    bc = gaussian_filter(c, (r, r, 0))
    bw = gaussian_filter(w, (r, r, 0))
    fill = np.divide(bc, bw, out=np.zeros_like(bc), where=bw > 1e-4)
    m = (w < .5) & (bw > 1e-3)
    c = np.where(m, fill, c)
    w = np.where(m, 1, w)
out = np.dstack([c, atlas[..., 3]])
Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/leaves.webp', quality=82, method=6, exact=True)
for n in ('oak', 'pine', 'birch'):
    a = np.asarray(Image.open(f'{EZ}/bark/{n}_color_1k.jpg').convert('RGB').resize((512, 512), Image.LANCZOS)).astype(np.float32) / 255
    save(a, f'bark_{n}', 72)
    b = np.asarray(Image.open(f'{EZ}/bark/{n}_normal_1k.jpg').convert('RGB').resize((512, 512), Image.LANCZOS)).astype(np.float32) / 255
    save(np.dstack([b[..., 0], b[..., 1], np.full((512, 512), .9)]), f'bark_{n}_n', 72)
