/**
 * Dresses a rider from people_raw.glb in a sports hijab: rings of cloth laid
 * around the head and down the neck, pulled smooth over the body, open at the
 * face, tucked under the helmet and resting on the collar. Replaces the hair
 * and removes the skin it hides.
 */
const lerp = (a, b, t) => a + (b - a) * t;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Ring centre relative to the helmet centre (y, z), tilt towards the neck, from the crown down to the collar. */
const PATH = [
  [0.062, 0.006, 0], [0.02, 0.006, 0], [-0.03, 0.006, 0], [-0.06, 0.004, 0], [-0.1, -0.006, 0.08], [-0.138, -0.028, 0.3],
  [-0.16, -0.055, 0.52], [-0.178, -0.085, 0.72], [-0.196, -0.108, 0.82],
];
/** Where along PATH the face opening starts (under the helmet's rim) and ends (under the chin). */
const OPEN = [2.05, 5.0];
const OPEN_ANGLE = 0.93;
const COLS = 60;

/** Distances at which a ray crosses the triangles. */
function hits(tris, o, d) {
  const out = [];
  for (const [a, e1, e2] of tris) {
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(o, a);
    const u = dot(s, p) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = dot(d, q) / det;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, q) / det;
    if (t > 1e-5) out.push(t);
  }
  return out.sort((a, b) => a - b);
}

export function addHijab(doc, id) {
  const root = doc.getRoot();
  const mesh = (k) => root.listMeshes().find((m) => m.getName() === `${id}_${k}`);
  const [hy, hz] = root.listNodes().find((n) => n.getName() === id).getExtras().helmet.slice(1);
  const read = (k) => {
    const p = mesh(k).listPrimitives()[0];
    const a = p.getAttribute('POSITION').getArray();
    const i = p.getIndices().getArray();
    const at = (n) => [a[n * 3], a[n * 3 + 1], a[n * 3 + 2]];
    return { p, i, at };
  };
  const skin = read('skin');
  const cloth = read('cloth');
  const near = (q) => q[1] > hy - 0.3 && Math.abs(q[0]) < 0.19 && q[2] > hz - 0.3;
  const tris = [];
  for (const m of [skin, cloth]) for (let k = 0; k < m.i.length; k += 3) {
    const [a, b, c] = [m.at(m.i[k]), m.at(m.i[k + 1]), m.at(m.i[k + 2])];
    if (near(a)) tris.push([a, sub(b, a), sub(c, a)]);
  }

  // --- rings: closer together around the ends of the face opening
  const rows = [0, 0.5, 1, 1.5, 1.85];
  for (let k = 0; k <= 22; k++) rows.push(lerp(OPEN[0], OPEN[1], 0.5 - 0.5 * Math.cos((k / 22) * Math.PI)));
  for (let k = 1; k <= 11; k++) rows.push(lerp(OPEN[1], PATH.length - 1, k / 11));
  const R = rows.length;
  const rings = rows.map((u) => {
    const k = Math.min(PATH.length - 2, Math.floor(u));
    // Catmull-Rom through the path, so the cloth has no creases at the control rings.
    const at = (n) => PATH[Math.min(PATH.length - 1, Math.max(0, n))];
    const t = u - k;
    const v = [0, 1, 2].map((c) => {
      const [a, b, d, e] = [at(k - 1)[c], at(k)[c], at(k + 1)[c], at(k + 2)[c]];
      return 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
    });
    const s = ((u - OPEN[0]) / (OPEN[1] - OPEN[0])) * 2 - 1;
    const open = Math.abs(s) >= 1 ? 0 : OPEN_ANGLE * Math.pow(1 - Math.pow(Math.abs(s), 2.3), 1 / 2.3);
    return { u, o: [0, hy + v[0], hz + v[1]], f: [0, -Math.sin(v[2]), Math.cos(v[2])], open };
  });
  const dir = (r, c) => {
    const a = lerp(r.open, Math.PI * 2 - r.open, c / COLS);
    return [Math.sin(a), Math.cos(a) * r.f[1], Math.cos(a) * r.f[2]];
  };

  // --- how far out the body is, and the cloth over it
  const body = rings.map((r) => Array.from({ length: COLS + 1 }, (_, c) => {
    const h = hits(tris, r.o, dir(r, c));
    let d = h[0] ?? 0.05;
    for (const t of h) if (t < d + (r.u > OPEN[1] - 0.6 ? 0.085 : 0.035)) d = t;
    return Math.min(d, 0.15);
  }));
  const off = (r) => 0.0042 + 0.004 * smooth(OPEN[1], OPEN[1] + 1, r.u) - 0.0045 * smooth(PATH.length - 2, PATH.length - 1, r.u);
  let rad = body.map((row, i) => row.map((d) => d + off(rings[i])));
  for (let pass = 0; pass < 26; pass++) {
    rad = rad.map((row, i) => row.map((v, c) => {
      const closed = rings[i].open === 0;
      const l = c > 0 ? row[c - 1] : closed ? row[COLS - 1] : row[1];
      const q = c < COLS ? row[c + 1] : closed ? row[1] : row[COLS - 1];
      const up = rad[Math.max(0, i - 1)][c];
      const dn = rad[Math.min(R - 1, i + 1)][c];
      const lie = body[i][c] + off(rings[i]);
      // The last rings lie down on the jersey instead of bridging over it.
      const slack = lerp(0.2, 0.003, smooth(PATH.length - 3, PATH.length - 1.4, rings[i].u));
      return Math.min(lie + slack, Math.max(lie, lerp(v, (l + q + up + dn) / 4, 0.8)));
    }));
  }
  const seam = rad.map((row, i) => { if (rings[i].open === 0) row[0] = row[COLS] = Math.max(row[0], row[COLS]); return row; });

  const pos = [];
  const push = (p) => pos.push(p) - 1;
  const grid = seam.map((row, i) => row.map((v, c) => {
    const r = rings[i];
    const a = (c / COLS) * Math.PI * 2;
    // Soft diagonal folds where the cloth gathers at the neck.
    const gather = smooth(OPEN[1] - 0.9, OPEN[1] + 1, r.u) * (1 - 0.85 * smooth(PATH.length - 2.2, PATH.length - 1, r.u));
    const fold = gather * (0.0028 * (1 + Math.sin(r.u * 7.5 + Math.cos(a) * 3.2)) + 0.0016 * (1 + Math.sin(r.u * 13 - Math.cos(a) * 4 + Math.sin(a) * 2)));
    const d = dir(r, c);
    const p = r.o.map((o, k) => o + d[k] * (v + fold));
    // Fit inside the helmet.
    const q = [p[0] / 0.099, (p[1] - hy) / 0.096, (p[2] - hz) / 0.13];
    const e = Math.hypot(...q);
    const under = smooth(-0.03, -0.008, p[1] - hy);
    if (e > 0.9 && under > 0) for (let k = 0; k < 3; k++) { const m = [0, hy, hz][k]; p[k] = lerp(p[k], m + (p[k] - m) * (0.9 / e), under); }
    return push(p);
  }));
  const faces = [];
  const quad = (a, b, c, d) => faces.push([a, b, c], [a, c, d]);
  for (let i = 0; i < R - 1; i++) for (let c = 0; c < COLS; c++) quad(grid[i][c], grid[i + 1][c], grid[i + 1][c + 1], grid[i][c + 1]);
  // Hems: the edge turns in to meet the skin.
  const inward = (i, c, depth) => {
    const d = dir(rings[i], c);
    const v = body[i][c] - depth;
    return push(rings[i].o.map((o, k) => o + d[k] * v));
  };
  const hem = (a, b, a2, b2) => quad(a, a2, b2, b);
  for (const c of [0, COLS]) for (let i = 0; i < R - 1; i++) {
    if (rings[i].open === 0 && rings[i + 1].open === 0) continue;
    const [p, q] = [inward(i, c, 0.001), inward(i + 1, c, 0.001)];
    if (c === 0) hem(grid[i + 1][c], grid[i][c], q, p);
    else hem(grid[i][c], grid[i + 1][c], p, q);
  }
  for (let c = 0; c < COLS; c++) hem(grid[R - 1][c], grid[R - 1][c + 1], inward(R - 1, c, 0.004), inward(R - 1, c + 1, 0.004));

  // --- normals (facing away from the ring centres), shading, weights
  const N = pos.map(() => [0, 0, 0]);
  const weld = new Map();
  const key = pos.map((p) => p.map((v) => v.toFixed(5)).join());
  key.forEach((k) => weld.set(k, weld.get(k) ?? [0, 0, 0]));
  const mid = [0, hy - 0.05, hz];
  let out = 0;
  for (const f of faces) out += dot(cross(sub(pos[f[1]], pos[f[0]]), sub(pos[f[2]], pos[f[0]])), sub(pos[f[0]], mid));
  if (out < 0) for (const f of faces) f.reverse();
  for (const f of faces) {
    const n = cross(sub(pos[f[1]], pos[f[0]]), sub(pos[f[2]], pos[f[0]]));
    for (const v of f) { const w = weld.get(key[v]); for (let k = 0; k < 3; k++) w[k] += n[k]; }
  }
  pos.forEach((_, i) => (N[i] = unit(weld.get(key[i]))));
  const own = faces.map(([a, b, c]) => [pos[a], sub(pos[b], pos[a]), sub(pos[c], pos[a])]);
  const scene = [...tris, ...own];
  const shade = pos.map((p, i) => {
    const o = p.map((v, k) => v + N[i][k] * 0.004);
    const local = scene.filter(([a]) => Math.abs(a[0] - o[0]) < 0.14 && Math.abs(a[1] - o[1]) < 0.14 && Math.abs(a[2] - o[2]) < 0.14);
    let h = 0;
    for (let k = 0; k < 14; k++) {
      const z = Math.sqrt(1 - (k + 0.5) / 14);
      const a = k * 2.39996;
      const t = unit(cross(Math.abs(N[i][0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], N[i]));
      const b = cross(N[i], t);
      const s = Math.sqrt(1 - z * z);
      const d = t.map((v, j) => v * Math.cos(a) * s + b[j] * Math.sin(a) * s + N[i][j] * z);
      const q = hits(local, o, d)[0];
      if (q !== undefined && q < 0.12) h += 1 - (0.6 * q) / 0.12;
    }
    return 1 - 0.7 * Math.min(1, (h / 14) * 1.3);
  });
  const rowOf = (i) => rings[Math.min(R - 1, Math.floor(i / (COLS + 1)))].u;
  const headW = pos.map((p, i) => (i < R * (COLS + 1) ? 1 - smooth(OPEN[1] - 0.2, PATH.length - 1.6, rowOf(i)) : -1));
  pos.forEach((p, i) => { // hems follow the nearest cloth
    if (headW[i] >= 0) return;
    let best = 1e9;
    for (let k = 0; k < R * (COLS + 1); k++) { const d = Math.hypot(...sub(p, pos[k])); if (d < best) { best = d; headW[i] = headW[k]; } }
  });

  // --- write it
  const buf = root.listBuffers()[0];
  const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buf);
  const prim = doc.createPrimitive()
    .setMaterial(doc.createMaterial('hijab'))
    .setIndices(acc('SCALAR', new Uint32Array(faces.flat())))
    .setAttribute('POSITION', acc('VEC3', new Float32Array(pos.flat())))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array(N.flat())))
    .setAttribute('COLOR_0', acc('VEC4', new Float32Array(shade.flatMap((v) => [v, 0, 0, 1]))))
    .setAttribute('JOINTS_0', acc('VEC4', new Uint8Array(pos.flatMap(() => [1, 0, 0, 0]))))
    .setAttribute('WEIGHTS_0', acc('VEC4', new Float32Array(headW.flatMap((w) => [w, 1 - w, 0, 0]))));
  const ref = root.listNodes().find((n) => n.getMesh() === mesh('skin'));
  ref.getParentNode().addChild(doc.createNode(`${id}_hijab`).setMesh(doc.createMesh(`${id}_hijab`).addPrimitive(prim)).setSkin(ref.getSkin()));

  // Hair goes; brows and lashes (the right third of the picture) stay.
  const hair = read('hair').p;
  const uv = hair.getAttribute('TEXCOORD_0').getArray();
  const hi = hair.getIndices().getArray();
  const keep = [];
  for (let k = 0; k < hi.length; k += 3) if (uv[hi[k] * 2] > 0.667) keep.push(hi[k], hi[k + 1], hi[k + 2]);
  hair.setIndices(acc('SCALAR', new Uint32Array(keep)));

  // Skin well inside the cloth is never seen, and could poke through when the head turns.
  const edge = [];
  for (let i = 0; i < R; i++) if (rings[i].open > 0) edge.push(pos[grid[i][0]], pos[grid[i][COLS]]);
  const inside = (p) => {
    if (p[1] < hy - 0.3 || Math.abs(p[0]) > 0.14) return false;
    if (edge.some((e) => Math.hypot(...sub(e, p)) < 0.02)) return false;
    // Its own ring says how far out the cloth is there.
    let best = 1e9, at = null;
    for (let k = 0; k < R * (COLS + 1); k++) { const d = Math.hypot(...sub(p, pos[k])); if (d < best) { best = d; at = k; } }
    return best < 0.05 && dot(sub(p, pos[at]), N[at]) < 0 && (edge.every((e) => p[2] < e[2] - 0.0) || dot(sub(p, mid), [0, 0, 1]) < 0.05 || p[1] < hy - 0.185);
  };
  // Ears are flat under the cloth.
  const ear = (p) => Math.abs(p[0]) > 0.066 && p[1] > hy - 0.16 && p[2] < hz + 0.035;
  const cache = new Map();
  const hid = (n) => { if (!cache.has(n)) cache.set(n, ear(skin.at(n)) || inside(skin.at(n))); return cache.get(n); };
  const left = [];
  for (let k = 0; k < skin.i.length; k += 3) if (!(hid(skin.i[k]) && hid(skin.i[k + 1]) && hid(skin.i[k + 2]))) left.push(skin.i[k], skin.i[k + 1], skin.i[k + 2]);
  skin.p.setIndices(acc('SCALAR', new Uint32Array(left)));
  console.log(id, 'hijab', faces.length, 'triangles; hidden skin removed', (skin.i.length - left.length) / 3);
}
