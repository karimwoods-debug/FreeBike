/** Turns a footprint, a height and a use into an Indonesian building. */
import * as THREE from 'three';
import { mulberry32 } from './route';
import { USE, type Building } from './real-data';
import { KIND } from './real-materials';
import { ac, tank } from './props';
import type { Solid } from './solid';

const PAINTS = ['#ece6d8', '#ddd0b4', '#f3f1ea', '#cdd6d2', '#dcc0a8', '#c3d0d8', '#e6d9a2', '#cbbfb2', '#b5c9ab', '#e2ded6', '#e8c9b8', '#f0ead2'];
const GLASS = ['#5d8296', '#4f6f86', '#7c8f94', '#3f6470', '#8a8272', '#55727a'];
const AWNING = ['#2c5f8a', '#a8322c', '#2f7a4a', '#c98a1e', '#6d7278', '#8f3d22'];

export interface Site {
  /** Floor level. */
  y: number;
  /** Nearest road: distance beyond its edge, and the way to it (unit). */
  d: number;
  tx: number;
  tz: number;
  city: boolean;
  icon?: string;
  /** Has at least one real shop or office in it. */
  named: boolean;
}

const area2 = (p: ArrayLike<number>) => {
  let a = 0;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
  return Math.abs(a) / 2;
};

export function raise(s: Solid, b: Building, site: Site) {
  const rnd = mulberry32(Math.round(b.x * 7 + b.z * 13));
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const n = b.p.length / 2;
  const area = area2(b.p);
  const { y } = site;
  const top = y + b.h;
  const seed = rnd();
  const near = site.d < 45;
  const use = b.kind;

  if (site.icon === 'Wisma 46') return pen(s, b, y);
  if (use === USE.stadium) return bowl(s, b, y);
  if (use === USE.fuel && b.h < 12) return canopy(s, b, y, '#d8dde0', '#c8202c', true);
  if (use === USE.canopy) return canopy(s, b, y, '#b9bec0', '#7d8588', false);

  const roofRed = b.roof[0] / Math.max(1, b.roof[1]);
  const bright = (b.roof[0] + b.roof[1] + b.roof[2]) / 3;
  const shop = site.d < 26 && (use === USE.shop || use === USE.food || use === USE.minimart || (use === USE.any && (site.named || (site.city ? area > 45 : area > 38 && site.d < 11 && rnd() < 0.8)))) && b.h < 24;
  const facade =
    use === USE.mall || (area > 2600 && b.h < 24) ? KIND.hall
    : use === USE.flats ? KIND.flats
    : use === USE.office && b.h > 17 ? KIND.glass
    : use === USE.hotel && b.h > 14 ? (seed < 0.35 ? KIND.glass : KIND.flats)
    : b.h > 45 ? (seed < 0.62 ? KIND.glass : KIND.flats)
    : b.h > 24 ? (seed < 0.45 ? KIND.glass : KIND.flats)
    : KIND.house;
  const wall =
    use === USE.mosque || use === USE.church || use === USE.hospital ? '#f1f2ec'
    : use === USE.minimart ? '#eeeeea'
    : facade === KIND.glass ? pick(GLASS)
    : facade === KIND.flats ? pick(PAINTS.slice(0, 6))
    : use === USE.civic ? pick(['#efe9da', '#e6dcc0', '#dfe5e2'])
    : pick(PAINTS);

  // Walls. Shop fronts only on sides that look at the street; the sides between neighbours are bare.
  let u = 0;
  let best = { v: 0, i: -1, len: 0 };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [x0, z0, x1, z1] = [b.p[i * 2], b.p[i * 2 + 1], b.p[j * 2], b.p[j * 2 + 1]];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.05) continue;
    const [nx, nz] = [-(z1 - z0) / len, (x1 - x0) / len];
    const face = nx * site.tx + nz * site.tz;
    if (face * Math.min(len, 20) > best.v) best = { v: face * Math.min(len, 20), i, len };
    const kind = facade !== KIND.house ? facade : shop && face > 0.55 ? KIND.shop : near && face < 0.3 && b.h > 3.5 && use !== USE.mosque ? KIND.wall : KIND.house;
    s.paint(wall, kind, seed, b.h);
    s.quad([x0, y, z0], [x1, y, z1], [x1, top, z1], [x0, top, z0], len, 0, b.h, u);
    s.paint('#8f897e', KIND.wall, seed, 0);
    s.quad([x0, y - 6, z0], [x1, y - 6, z1], [x1, y, z1], [x0, y, z0], len, -6, 0, u);
    u += len;
  }

  // Roof.
  const roof = new THREE.Color().setRGB(Math.min(1, b.roof[0] / 255), Math.min(1, b.roof[1] / 255), Math.min(1, b.roof[2] / 255), THREE.SRGBColorSpace);
  const clay = new THREE.Color(pick(['#96472a', '#8a4128', '#7c4a36', '#a0522f', '#6e4638']));
  const low = b.h < 13 && use !== USE.minimart && facade === KIND.house;
  // Red from above is clay tile; grey and white, sheet metal or concrete.
  const tiled = low && (roofRed > 1.06 || (area < 170 && !shop) || use === USE.hotel) && !(shop && b.h > 7.5 && roofRed < 1.15);
  if (tiled) hip(s, b.p, top, area, clay.lerp(roof, 0.35), KIND.tiles, seed, n === 4 ? (seed < 0.75 ? 0.5 : 0.04) : 0.5);
  else if (low && !shop && bright > 95 && area > 90) hip(s, b.p, top, area, roof, KIND.metal, seed, 0.02, 0.16);
  else {
    // Concrete slab behind a parapet.
    const parapet = b.h > 30 ? 1.6 : 0.8;
    s.paint(b.h > 30 ? '#8b8c8c' : roof.lerp(new THREE.Color('#8d8880'), 0.45), KIND.roof, seed, b.h);
    cap(s, b.p, top - parapet);
    if (near || b.h > 30) {
      s.paint(facade === KIND.glass ? '#6b7478' : wall, KIND.plain);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        s.quad([b.p[j * 2], top - parapet, b.p[j * 2 + 1]], [b.p[i * 2], top - parapet, b.p[i * 2 + 1]], [b.p[i * 2], top, b.p[i * 2 + 1]], [b.p[j * 2], top, b.p[j * 2 + 1]], 4, 0, parapet);
      }
    }
    if (b.h > 24) {
      // Lift and plant rooms, set back.
      s.paint(facade === KIND.glass ? '#7b8488' : wall, KIND.wall, seed, 0);
      const k = 0.42 + seed * 0.2;
      const q = Array.from(b.p, (v, i) => (i % 2 ? b.z + (v - b.z) * k : b.x + (v - b.x) * k));
      const up = Math.min(9, 3 + b.h * 0.03);
      prism(s, q, top - parapet, top + up);
      s.paint('#80817f', KIND.roof);
      cap(s, q, top + up);
      if (b.h > 110) s.paint('#c9ced0').box(b.x, top + up, b.z, 0.5, 8 + b.h * 0.05, 0.5, seed);
    } else if (near && rnd() < 0.75) tank(s, b.x + (rnd() - 0.5) * 2, top - parapet, b.z + (rnd() - 0.5) * 2, rnd() < 0.6 ? '#d9772b' : '#2f6fa8');
  }
  if (use === USE.mosque) return dome(s, b, top, Math.sqrt(area));
  if (use === USE.church) s.paint('#f1f2ec').box(b.x, top, b.z, 0.4, 5, 0.4, 0).box(b.x, top + 3.2, b.z, 2, 0.4, 0.4, Math.atan2(-site.tz, site.tx));

  // The street side in relief.
  if (!near || best.i < 0 || best.len < 3) return;
  const [i, j] = [best.i, (best.i + 1) % n];
  const [x0, z0] = [b.p[i * 2], b.p[i * 2 + 1]];
  const [dx, dz] = [(b.p[j * 2] - x0) / best.len, (b.p[j * 2 + 1] - z0) / best.len];
  const [nx, nz] = [-dz, dx];
  const yaw = Math.atan2(-dz, dx);
  const at = (a: number, out: number): [number, number] => [x0 + dx * a + nx * out, z0 + dz * a + nz * out];
  const L = best.len;
  const slab = (a0: number, a1: number, up: number, out: number, thick: number) => {
    const [x, z] = at((a0 + a1) / 2, out / 2);
    s.box(x, y + up, z, a1 - a0, thick, out, yaw);
  };
  if (shop || use === USE.fuel || (site.city && site.d < 14)) {
    // Paved from the wall to the road.
    const out = Math.max(0.5, Math.min(site.d - 2.6, 13));
    const [p, q, r, t] = [at(-0.6, 0), at(L + 0.6, 0), at(L + 0.6, out), at(-0.6, out)];
    s.paint(pick(['#8a8780', '#7d7a74', '#96918a', '#8c7f76']), KIND.roof, seed);
    s.quad([t[0], y + 0.06, t[1]], [r[0], y + 0.06, r[1]], [q[0], y + 0.08, q[1]], [p[0], y + 0.08, p[1]], L + 1.2, 0, out);
  }
  if (use === USE.minimart) {
    // Bright box: a lit band in the chain's stripes over a glass front, and a forecourt.
    s.paint('#dfe8ea', KIND.glass, 0.1, 3);
    slab(0.2, L - 0.2, 0.1, 0.12, 2.8);
    const [p, q] = seed < 0.5 ? ['#1f55a5', '#e2342d'] : ['#d9262e', '#f2c81e'];
    s.paint(p);
    slab(0, L, 3, 1.1, 0.5);
    s.paint(q);
    slab(0, L, 3.5, 1.15, 0.22);
    s.paint('#f7f7f4');
    slab(0, L, 3.72, 1.1, 0.6);
  } else if (shop) {
    const bays = Math.max(1, Math.round(L / 4.4));
    if (rnd() < 0.72) {
      // Sheet-metal awnings, one per owner.
      for (let k = 0; k < bays; k++) {
        if (rnd() < 0.25) continue;
        const [a0, a1] = [(k / bays) * L + 0.1, ((k + 1) / bays) * L - 0.1];
        const out = 1.2 + rnd() * 1.1;
        const [p, q, r, t] = [at(a0, 0.02), at(a1, 0.02), at(a1, out), at(a0, out)];
        s.paint(pick(AWNING), KIND.metal, seed);
        s.quad([t[0], y + 2.55, t[1]], [r[0], y + 2.55, r[1]], [q[0], y + 3.05, q[1]], [p[0], y + 3.05, p[1]], a1 - a0, 0, out);
        s.quad([t[0], y + 2.3, t[1]], [r[0], y + 2.3, r[1]], [r[0], y + 2.55, r[1]], [t[0], y + 2.55, t[1]], a1 - a0, 0, 0.3);
      }
    }
    s.paint(wall, KIND.wall, seed, 0);
    if (b.h > 6) for (let k = 0; k <= bays; k++) slab(Math.max(0, (k / bays) * L - 0.14), Math.min(L, (k / bays) * L + 0.14), 0, 0.22, b.h - 0.1);
    for (let up = 4.25; up < b.h - 1.5; up += 3.5) {
      const out = seed < 0.4 ? 0.95 : 0.3;
      slab(0, L, up, out, 0.16);
      if (out > 0.5) {
        s.paint('#5b6166');
        const [x, z] = at(L / 2, out - 0.05);
        s.box(x, y + up + 0.95, z, L, 0.06, 0.06, yaw).box(x, y + up + 0.55, z, L, 0.05, 0.05, yaw);
        s.paint(wall, KIND.wall, seed, 0);
      }
    }
    for (let k = 0; k < bays; k++) if (b.h > 6 && rnd() < 0.6) ac(s, ...at(((k + 0.25 + rnd() * 0.5) / bays) * L, 0.3), y + 4.9 + Math.floor(rnd() * Math.max(1, (b.h - 6) / 3.5)) * 3.5, yaw);
  } else if (b.h < 12 && facade === KIND.house) {
    // Homes: a tiled porch, and a wall with a gate along the street.
    const w = Math.min(L * 0.55, 4.5);
    const a = L * (seed < 0.5 ? 0.3 : 0.7);
    const [x, z] = at(a, 1.2);
    if (site.d > 3.6) {
      s.paint(clay, KIND.tiles, seed).box(x, y + 2.75, z, w, 0.22, 2.4, yaw);
      s.paint('#e9e5da');
      for (const e of [-1, 1]) s.box(...pt(at(a + (e * w) / 2 - e * 0.2, 2.2), y), 0.2, 2.75, 0.2, yaw);
    }
    if (site.d > 5.5) {
      const out = Math.min(site.d - 2.6, 5);
      const wallC = pick(['#d8d2c4', '#bfb8aa', '#e6e0d2', '#a9a59a']);
      const gate = L * (seed < 0.5 ? 0.68 : 0.3);
      const post = (a0: number, a1: number, h: number, c: string) => {
        if (a1 - a0 < 0.3) return;
        const [px, pz] = at((a0 + a1) / 2, out);
        s.paint(c, c === wallC ? KIND.wall : KIND.plain, seed, 0).box(px, y - 0.6, pz, a1 - a0, h + 0.6, 0.16, yaw);
      };
      post(-0.8, gate - 1.6, 1.25, wallC);
      post(gate + 1.6, L + 0.8, 1.25, wallC);
      post(gate - 1.6, gate + 1.6, 1.5, pick(['#2b2e30', '#4a3a2c', '#39495a']));
    }
  } else if (use === USE.hotel || use === USE.office || use === USE.mall || use === USE.hospital || use === USE.civic || b.h > 24) {
    // Drive-up canopy on columns.
    const w = Math.min(L * 0.5, 14);
    const out = Math.min(6, Math.max(2.5, site.d - 3));
    s.paint(use === USE.civic ? '#e8e2d2' : '#d5d9da');
    slab(L / 2 - w / 2, L / 2 + w / 2, 3.9, out, 0.55);
    for (const e of [-1, 1]) s.box(...pt(at(L / 2 + e * (w / 2 - 0.5), out - 0.5), y), 0.45, 3.9, 0.45, yaw);
  }
}
const pt = ([x, z]: [number, number], y: number): [number, number, number] => [x, y, z];

function prism(s: Solid, p: ArrayLike<number>, y0: number, y1: number) {
  const n = p.length / 2;
  let u = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const len = Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]);
    s.quad([p[i * 2], y0, p[i * 2 + 1]], [p[j * 2], y0, p[j * 2 + 1]], [p[j * 2], y1, p[j * 2 + 1]], [p[i * 2], y1, p[i * 2 + 1]], len, 0, y1 - y0, u);
    u += len;
  }
}

const tris = (p: ArrayLike<number>) => THREE.ShapeUtils.triangulateShape(Array.from({ length: p.length / 2 }, (_, i) => new THREE.Vector2(p[i * 2], -p[i * 2 + 1])), []);
function cap(s: Solid, p: ArrayLike<number>, y: number) {
  for (const t of tris(p)) {
    const v = t.map((q) => [p[q * 2], y, p[q * 2 + 1]]);
    s.tri(v[0], v[1], v[2], v.flatMap((q) => [q[0], q[2]]));
  }
}

/** Sloping roof with eaves. Four corners get a true ridge; other shapes slope in to a flat middle. */
function hip(s: Solid, p: Float32Array, top: number, area: number, color: THREE.Color, kind: number, seed: number, inset: number, pitch = 0.36) {
  const n = p.length / 2;
  let [cx, cz] = [0, 0];
  for (let i = 0; i < n; i++) {
    cx += p[i * 2] / n;
    cz += p[i * 2 + 1] / n;
  }
  const y = top - 0.15;
  const out = Array.from({ length: n }, (_, i) => {
    const [dx, dz] = [p[i * 2] - cx, p[i * 2 + 1] - cz];
    const k = 1 + 0.7 / Math.max(2, Math.hypot(dx, dz));
    return [cx + dx * k, y, cz + dz * k];
  });
  s.paint(color, kind, seed);
  if (n === 4) {
    const len = (i: number) => Math.hypot(out[(i + 1) % 4][0] - out[i % 4][0], out[(i + 1) % 4][2] - out[i % 4][2]);
    const o = len(0) >= len(1) ? 0 : 1;
    const [long, short] = [len(o), len(o + 1)];
    const rise = Math.min(4.5, short * pitch);
    const cut = Math.min(0.5, (short * inset) / long);
    const q = [0, 1, 2, 3].map((i) => out[(o + i) % 4]);
    const e = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
    const [e0, e1] = [e(q[0], q[3]), e(q[1], q[2])];
    const ridge = (t: number) => [e0[0] + (e1[0] - e0[0]) * t, y + rise, e0[1] + (e1[1] - e0[1]) * t];
    const [r0, r1] = [ridge(cut), ridge(1 - cut)];
    const slope = Math.hypot(short / 2, rise);
    s.quad(q[0], q[1], r1, r0, long, 0, slope);
    s.quad(q[2], q[3], r0, r1, long, 0, slope);
    if (cut < 0.1) s.paint('#d9d4c8', KIND.wall, seed);
    s.tri(q[1], q[2], r1, [0, 0, short, 0, short / 2, slope]);
    s.tri(q[3], q[0], r0, [0, 0, short, 0, short / 2, slope]);
    return;
  }
  const k = 0.42;
  const rise = Math.min(4, Math.sqrt(area) * pitch * 0.42);
  const inn = out.map(([x, , z]) => [cx + (x - cx) * k, y + rise, cz + (z - cz) * k]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const w = Math.hypot(out[j][0] - out[i][0], out[j][2] - out[i][2]);
    s.quad(out[i], out[j], inn[j], inn[i], w, 0, rise * 1.6);
  }
  cap(s, inn.flatMap(([x, , z]) => [x, z]), y + rise);
}

function canopy(s: Solid, b: Building, y: number, under: string, edge: string, pumps: boolean) {
  const h = Math.min(6, Math.max(4.6, b.h));
  s.paint(edge);
  prism(s, b.p, y + h, y + h + 0.9);
  s.paint(under, KIND.metal);
  cap(s, b.p, y + h + 0.9);
  cap(s, b.p, y + h);
  s.paint('#e4e6e6');
  const n = b.p.length / 2;
  for (let i = 0; i < n; i += Math.max(1, Math.round(n / 4))) {
    const [x, z] = [b.x + (b.p[i * 2] - b.x) * 0.72, b.z + (b.p[i * 2 + 1] - b.z) * 0.72];
    s.box(x, y - 1, z, 0.4, h + 1, 0.4, 0);
    if (pumps) {
      const [px, pz] = [b.x + (x - b.x) * 0.55, b.z + (z - b.z) * 0.55];
      s.paint('#c8202c').box(px, y, pz, 0.9, 1.7, 0.5, 0.3);
      s.paint('#e4e6e6').box(px, y, pz, 2.2, 0.18, 1.1, 0.3);
    }
  }
}

function dome(s: Solid, b: Building, top: number, size: number) {
  const r = Math.min(5, size * 0.27);
  const m = new THREE.Matrix4();
  s.paint('#f1f2ec').add(new THREE.CylinderGeometry(r * 1.02, r * 1.02, r * 0.5, 18), m.makeTranslation(b.x, top + r * 0.25, b.z));
  s.paint(['#2f7d5b', '#c9a23a', '#3a78a8', '#9aa3a6'][Math.floor(Math.abs(b.x)) % 4], KIND.plain);
  s.add(new THREE.LatheGeometry([[1, 0], [1.06, 0.25], [0.98, 0.6], [0.7, 0.95], [0.32, 1.2], [0.06, 1.38], [0.02, 1.7]].map(([a, h]) => new THREE.Vector2(a * r, h * r)), 18), m.makeTranslation(b.x, top + r * 0.5, b.z));
  if (size < 9) return;
  s.paint('#f1f2ec').add(new THREE.CylinderGeometry(0.7, 0.9, b.h + 9, 8), m.makeTranslation(b.p[0], top - b.h / 2 + 4.5, b.p[1]));
  s.add(new THREE.CylinderGeometry(1.3, 0.8, 0.9, 8), m.makeTranslation(b.p[0], top + 7, b.p[1]));
  s.paint('#c9a23a').add(new THREE.ConeGeometry(1, 2.4, 8), m.makeTranslation(b.p[0], top + 10.2, b.p[1]));
}

/** Gelora Bung Karno: stands under a ring of roof, open over the pitch. */
function bowl(s: Solid, b: Building, y: number) {
  let R = 0;
  for (let i = 0; i < b.p.length; i += 2) R = Math.max(R, Math.hypot(b.p[i] - b.x, b.p[i + 1] - b.z));
  const m = new THREE.Matrix4().makeTranslation(b.x, y, b.z);
  const ring = (p: number[][], color: string, kind: number = KIND.plain) => s.paint(color, kind, 0.3, 30).add(new THREE.LatheGeometry(p.map(([r, h]) => new THREE.Vector2(r * R, h)), 56), m);
  ring([[0.93, 0], [0.96, 26]], '#dcdad2');
  ring([[1.02, 27], [0.93, 34], [0.6, 30], [0.6, 28.5], [0.93, 31], [1.02, 27]], '#e9e9e6', KIND.metal);
  ring([[0.42, 2], [0.93, 24]], '#b0353a');
  s.paint('#3f8a38').add(new THREE.CircleGeometry(R * 0.42, 40).rotateX(-Math.PI / 2), m.clone().setPosition(b.x, y + 1, b.z));
  s.paint('#c9ccca');
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    s.box(b.x + Math.cos(a) * R * 0.99, y, b.z + Math.sin(a) * R * 0.99, 1.1, 28, 1.1, -a);
  }
}

/** Wisma 46: white grid, blue glass sail behind, and the pen nib on top. */
function pen(s: Solid, b: Building, y: number) {
  const { x, z } = b;
  const yaw = 0.12;
  s.paint('#d9dcd8', KIND.hall, 0.4, 16).box(x, y, z, 62, 15, 48, yaw);
  s.paint('#eceeea', KIND.flats, 0.2, 190).box(x, y, z, 30, 186, 30, yaw);
  s.paint('#4f7fa8', KIND.glass, 0.1, 216);
  const [c, n] = [Math.cos(yaw), Math.sin(yaw)];
  const at = (a: number, h: number, d: number) => [x + a * c + d * n, y + h, z - a * n + d * c];
  // The sail curves up past the roof to a point.
  const prof: number[][] = [[17, 0], [17, 172], [15, 196], [9, 214], [1, 226]];
  for (let i = 0; i + 1 < prof.length; i++) {
    const [[a0, h0], [a1, h1]] = [prof[i], prof[i + 1]];
    for (const d of [-9, 9]) {
      const q = [at(-a0, h0, d), at(a0, h0, d), at(a1, h1, d), at(-a1, h1, d)];
      s.quad(...((d > 0 ? q : [q[1], q[0], q[3], q[2]]) as [number[], number[], number[], number[]]), a0 * 2, h0, h1);
    }
    for (const e of [-1, 1]) s.quad(at(e * a0, h0, e * 9), at(e * a0, h0, -e * 9), at(e * a1, h1, -e * 9), at(e * a1, h1, e * 9), 18, h0, h1);
  }
  s.paint('#e8eaea').add(new THREE.CylinderGeometry(0.15, 1, 36, 8), new THREE.Matrix4().makeTranslation(x, y + 243, z));
}
