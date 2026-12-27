"""Paints the shared cycling-kit texture from the body-position map made by people.py.

usage: python kit.py <people folder> <out dir>
kit.webp: red = second colour, green = shading (0.5 = none), blue = dark trim (zip, seams, grippers)
kit_n.webp: red/green = normal of the fabric folds, blue = roughness
"""
import sys, json
import numpy as np
from PIL import Image, ImageFilter

SRC, OUT = sys.argv[1:3]
P = np.load(f'{SRC}/kit_pos.npy')
J = {k: np.array(v) for k, v in json.load(open(f'{SRC}/kit_joints.json')).items()}
S = P.shape[0]
X, Y, Z, M = P[..., 0], P[..., 1], P[..., 2], P[..., 3] > 0
ax = np.abs(X)
r = np.random.default_rng(3)
G = r.random((32, 32, 32)).astype(np.float32)


def noise(x, y, z):
    o = 0
    c = [np.floor(v).astype(int) for v in (x, y, z)]
    f = [v - np.floor(v) for v in (x, y, z)]
    f = [t * t * (3 - 2 * t) for t in f]
    for i in range(8):
        b = [(i >> k) & 1 for k in range(3)]
        w = 1
        for k in range(3):
            w = w * (f[k] if b[k] else 1 - f[k])
        o = o + w * G[tuple((c[k] + b[k]) % 32 for k in range(3))]
    return o * 2 - 1


def line(d, w):  # 1 on the line, soft edge
    return np.clip((w - np.abs(d)) / .0015 + .5, 0, 1)


step = lambda d, s=.0015: np.clip(d / s + .5, 0, 1)
sh, el = J['upperarm01.L'], J['lowerarm01.L']
P3 = np.dstack([ax, Y, Z])
arm = ((P3 - sh) @ (el - sh)) / ((el - sh) @ (el - sh))
onarm = (arm > .12) & (ax > sh[0] * .98) & (Y > J['spine03'][1])
torso = M & ~onarm & (Y > J['waist'][0])
neck, waist = J['neck01'][1], J['waist'][0]
chest = sh[1] - .10
mid = J['spine03'][2]

second = np.zeros((S, S))
# One bold sweep around the chest and shoulder blades, a thin echo below, side panels, cuffs.
sweep = Y - (chest + .10 * (ax / .2) ** 2)
second = np.maximum(second, step(.048 - np.abs(sweep)) * torso)
second = np.maximum(second, step(.006 - np.abs(sweep + .072)) * torso)
cuff = (.60 - arm) * np.linalg.norm(el - sh)
second = np.maximum(second, step(.024 - cuff) * onarm)
second = np.maximum(second, step(Y - (neck - .012)) * torso * (ax < .085))
thigh = {}
hip, kn = J['upperleg01.L'], J['lowerleg01.L']
leg = ((P3 - hip) @ (kn - hip)) / ((kn - hip) @ (kn - hip))
onleg = M & (Y < J['waist'][0]) & (leg > .2) & (leg < .8)
grip = (.70 - leg) * np.linalg.norm(kn - hip)
second = np.maximum(second, step(.008 - np.abs(grip - .05)) * onleg)
ankle = Y < kn[1] - .1
second = np.maximum(second, step(.007 - np.abs(Y - (Y[M & ankle].max() - .030))) * (M & ankle))

dark = np.zeros((S, S))
front = Z > mid
dark = np.maximum(dark, line(X, .004) * torso * front)
back = torso & ~front
for y in (waist + .035, waist + .165):  # pocket hem and opening
    dark = np.maximum(dark, .75 * line(Y - y, .0022) * back * (ax < .125))
for x in (.042, .125):
    dark = np.maximum(dark, .75 * line(ax - x, .0018) * back * (Y < waist + .165) * (Y > waist + .035))
dark = np.maximum(dark, .5 * line(arm - .13, .006) * M * (ax > .12) * (Y > J['spine03'][1]))

# Folds: stretched ridges, strongest at the waist, armpit and hip crease.
wob = noise(X * 9 + 5, Y * 9, Z * 9)
f1 = 1 - np.abs(noise(X * 5 + 9, Y * 30 + wob * 1.6, Z * 5))
f2 = 1 - np.abs(noise(X * 11, Y * 17 + 3 + wob, Z * 11 + 7))
fall = lambda y, w: np.exp(-((Y - y) / w) ** 2)
wrinkle = torso * (fall(waist + .06, .09) * 1.0 + fall(sh[1] - .09, .07) * .5 * np.clip(ax / .15, 0, 1) + .22) + onarm * .55 + (M & (Y < waist)) * .10
height = (f1 ** 3 * .7 + f2 ** 3 * .5) * wrinkle
height -= dark * .25
height = height.astype(np.float32)

blur = lambda a, s: np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(s))).astype(np.float32) / 255
hb = blur(height * .6 + .2, 2.0)
# Fine knit, always there.
yy, xx = np.mgrid[0:S, 0:S]
knit = .5 + .5 * np.sin(xx * np.pi / 2) * np.sin(yy * np.pi / 2 + (xx // 4) * np.pi)
h2 = hb * 26 + knit * .10
gx = np.roll(h2, -1, 1) - np.roll(h2, 1, 1)
gy = np.roll(h2, -1, 0) - np.roll(h2, 1, 0)
n = np.dstack([-gx, gy, np.ones_like(gx) * 1.6])
n /= np.linalg.norm(n, axis=2, keepdims=True)
shade = np.clip(.5 + (hb - blur(hb, 9)) * 2.2, .22, .72)

grow = lambda a: np.where(M, a, np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))).astype(np.float32) / 255)
save = lambda a, f, q: Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{f}.webp', quality=q, method=6)
second = blur(second, 1.6)  # the shader sharpens the edge again
save(np.dstack([grow(second), np.where(M, shade, .5), grow(dark)]), 'kit', 84)
save(np.dstack([n[..., 0] * .5 + .5, n[..., 1] * .5 + .5, np.full((S, S), .72)]), 'kit_n', 78)
