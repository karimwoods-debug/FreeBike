/**
 * The detailed Indonesian street house: walls with real openings, shop interiors, balconies, deep eaves,
 * trim, awnings, plants and clutter, all fitted to the building's own footprint.
 */
import * as THREE from 'three';
import { mulberry32 } from './route';
import { USE, type Building } from './real-data';
import { KIND } from './real-materials';
import { ac, tank } from './props';
import type { Site } from './buildings';
import type { Solid } from './solid';

type V3 = [number, number, number];
type Rnd = () => number;

const WALLS = ['#d9a23c', '#c8705c', '#4f9089', '#a6c7a2', '#93b7c8', '#eadfc2', '#dc9a97', '#efebdf', '#b9623f', '#e6cf8e', '#efebdf', '#d8cbb0'];
/** Quieter paint for homes in the city. */
const CITY = ['#efebdf', '#eadfc2', '#e2dccb', '#d8cbb0', '#dfe3de', '#cfdad2', '#e8cfae', '#c9d5da', '#e9c9b4', '#efebdf'];
const TRIMS = ['#f2efe4', '#f2efe4', '#2f5d4a', '#5a3a26', '#27496b', '#7c2f28'];
const WOODS = ['#6b4a30', '#7d5a3a', '#4e3a2a', '#8a6b48'];
export const CLOTH = ['#2c5f8a', '#a8322c', '#2f7a4a', '#c98a1e', '#7a8084'];
export const GOODS = ['#b8382e', '#e0a52a', '#2f6aa8', '#e9e4d6', '#3d8a4e', '#d9702a', '#7a4a86', '#dcd6c0', '#c8503f', '#5aa0b0'];
const GREENS = ['#3f6d2a', '#4c7a2a', '#35602c', '#6a9438'];

/** One side of a building, seen from outside: `a` metres along it, `up` from the floor, `out` towards the viewer. */
export class Side {
  readonly yaw: number;
  constructor(readonly s: Solid, readonly x: number, readonly y: number, readonly z: number, readonly dx: number, readonly dz: number, readonly L: number) {
    this.yaw = Math.atan2(-dz, dx);
  }
  at(a: number, up: number, out: number): V3 {
    return [this.x + this.dx * a - this.dz * out, this.y + up, this.z + this.dz * a + this.dx * out];
  }
  /** Flat panel facing out. */
  panel(a0: number, a1: number, v0: number, v1: number, out = 0, u0 = a0, uv0 = v0) {
    this.s.quad(this.at(a0, v0, out), this.at(a1, v0, out), this.at(a1, v1, out), this.at(a0, v1, out), a1 - a0, uv0, uv0 + v1 - v0, u0);
  }
  /** Slab seen from below or above. */
  flat(a0: number, a1: number, up: number, o0: number, o1: number) {
    this.s.quad(this.at(a0, up, o1), this.at(a1, up, o1), this.at(a1, up, o0), this.at(a0, up, o0), a1 - a0, 0, o1 - o0, a0);
  }
  /** Box between two corners; the side against the wall is left out. */
  box(a0: number, a1: number, v0: number, v1: number, o0: number, o1: number, bottom = true) {
    const { s } = this;
    this.panel(a0, a1, v0, v1, o1);
    s.quad(this.at(a1, v0, o1), this.at(a1, v0, o0), this.at(a1, v1, o0), this.at(a1, v1, o1), o1 - o0, v0, v1);
    s.quad(this.at(a0, v0, o0), this.at(a0, v0, o1), this.at(a0, v1, o1), this.at(a0, v1, o0), o1 - o0, v0, v1);
    this.flat(a0, a1, v1, o0, o1);
    if (bottom) this.flat(a0, a1, v0, o0, o1);
  }
}

export interface Hole {
  a0: number;
  a1: number;
  v0: number;
  v1: number;
  type: 'win' | 'door' | 'shop' | 'shutter' | 'vent';
  depth: number;
}

export const shade = (c: THREE.ColorRepresentation, k: number) => new THREE.Color(c).multiplyScalar(k);

/** Straight outward offset of a footprint; corners too sharp for it are cut short. */
function grow(p: ArrayLike<number>, d: number): number[] {
  const n = p.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const [h, j] = [(i + n - 1) % n, (i + 1) % n];
    const [ax, az] = [p[i * 2] - p[h * 2], p[i * 2 + 1] - p[h * 2 + 1]];
    const [bx, bz] = [p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]];
    const [la, lb] = [Math.hypot(ax, az) || 1, Math.hypot(bx, bz) || 1];
    const [mx, mz] = [-az / la - bz / lb, ax / la + bx / lb];
    const k = d / Math.max(0.55, (mx * mx + mz * mz) / 2);
    out.push(p[i * 2] + mx * k, p[i * 2 + 1] + mz * k);
  }
  return out;
}

/** The smallest rectangle around a footprint, wound like it. */
export function rectAround(p: ArrayLike<number>): { q: number[]; fill: number } {
  let best = { q: [] as number[], area: Infinity };
  const n = p.length / 2;
  let own = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    own += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    const [ex, ez] = [p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]];
    const l = Math.hypot(ex, ez);
    if (l < 0.5) continue;
    const [ux, uz] = [ex / l, ez / l];
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < n; k++) {
      const a = p[k * 2] * ux + p[k * 2 + 1] * uz;
      const b = -p[k * 2] * uz + p[k * 2 + 1] * ux;
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (area >= best.area) continue;
    const c = (a: number, b: number) => [a * ux - b * uz, a * uz + b * ux];
    best = { q: [...c(a0, b0), ...c(a1, b0), ...c(a1, b1), ...c(a0, b1)], area };
  }
  if (own < 0) best.q = [0, 3, 2, 1].flatMap((k) => [best.q[k * 2], best.q[k * 2 + 1]]);
  return { q: best.q, fill: Math.abs(own) / 2 / best.area };
}

/** Leaves and flowers on nothing: reads as a shrub from the saddle. */
export function shrub(s: Solid, x: number, y: number, z: number, r: number, h: number, rnd: Rnd, flower = '', count = 46, leafy = 1) {
  const leaf = GREENS[Math.floor(rnd() * GREENS.length)];
  for (let i = 0; i < count; i++) {
    const [a, t] = [rnd() * 6.283, Math.acos(1 - 1.7 * rnd())];
    const k = 0.62 + 0.38 * rnd();
    const n: V3 = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
    const c: V3 = [x + n[0] * r * k, y + h * (0.42 + 0.55 * n[1] * k), z + n[2] * r * k];
    const bloom = flower && n[1] > -0.2 && rnd() < 0.42;
    s.paint(shade(bloom ? flower : leaf, (0.7 + 0.8 * k * (0.55 + 0.45 * n[1])) * (0.8 + rnd() * 0.4)), KIND.plain);
    const size = Math.min(1.1, 0.35 + r * 0.75) * leafy;
    const w = (bloom ? 0.08 : 0.07) * size;
    const l = (bloom ? 0.09 : 0.15) * size;
    const b = rnd() * 6.283;
    // Along the surface, tilted at random.
    const u: V3 = [Math.cos(b) * l, (rnd() - 0.35) * l, Math.sin(b) * l];
    const v: V3 = [-Math.sin(b) * w, (rnd() - 0.5) * w, Math.cos(b) * w];
    // Faces outwards, so that it catches the light.
    const turned = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] < 0 ? -1 : 1;
    for (const [p, t_] of [[-1, 0], [0, -1], [1, 0], [-1, 0], [1, 0], [0, 1]]) {
      const q = t_ * turned;
      s.vert(c[0] + u[0] * p + v[0] * q, c[1] + u[1] * p + v[1] * q, c[2] + u[2] * p + v[2] * q, n[0], Math.max(0.35, n[1]), n[2], 0, 0);
    }
  }
}

function pot(s: Solid, p: V3, rnd: Rnd) {
  s.paint(['#9c5234', '#d8d3c6', '#2f3a40', '#8a8780'][Math.floor(rnd() * 4)]);
  s.box(p[0], p[1], p[2], 0.3, 0.3, 0.3, rnd() * 1.5);
  shrub(s, p[0], p[1] + 0.25, p[2], 0.24 + rnd() * 0.12, 0.5 + rnd() * 0.5, rnd, rnd() < 0.3 ? '#d8437a' : '', 26);
}

/** Which buildings the kit can do; the rest keep the plain version. */
export const fits = (b: Building, site: Site) => b.h < 14 && site.d < 45 && !site.icon && ([USE.any, USE.shop, USE.food, USE.hotel, USE.office, USE.civic] as number[]).includes(b.kind);

/** `far`: the same house without what can't be seen from 130 m away. */
export function raiseFine(s: Solid, b: Building, site: Site, far = false) {
  const id = Math.round(b.x * 7 + b.z * 13);
  const rnd = mulberry32(id);
  // Its own dice for each part, so that both versions come out alike.
  const top = mulberry32(id + 1);
  const inner_ = mulberry32(id + 2);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const n = b.p.length / 2;
  const { y } = site;
  const seed = rnd();
  const rect = rectAround(b.p);
  const area = Math.max(12, 0.5 * Math.abs(b.p.reduce((v, _, i) => (i % 2 ? v : v + b.p[i] * b.p[(i + 3) % (n * 2)] - b.p[(i + 2) % (n * 2)] * b.p[i + 1]), 0)));
  const shop = site.d < 26 && (site.named || b.kind === USE.shop || b.kind === USE.food || (b.kind === USE.any && area > 38 && site.d < 11 && rnd() < 0.8));
  const big = area > 700;
  const wall = pick(site.city ? CITY : WALLS);
  const trim = pick(TRIMS);
  const wood = pick(WOODS);
  const boards = !site.city && !shop && !big && rnd() < 0.36;

  // The mapped height is the top of the building, so the roof comes out of it.
  const pitched = !big && rect.fill > 0.72 && !(shop && b.h > 7.4 && rnd() < 0.6);
  const q = rect.q;
  const short = Math.min(Math.hypot(q[2] - q[0], q[3] - q[1]), Math.hypot(q[4] - q[2], q[5] - q[3]));
  const rise = pitched ? Math.min(3.6, short * 0.3) : 0;
  const floor1 = shop ? 4.4 : 3.2;
  const H = pitched ? Math.max(shop ? 4.45 : 3.05, b.h - rise * 0.75) : Math.max(shop ? 4.6 : 3.4, b.h);
  const storeys = H > floor1 + 2.5 ? 1 + Math.max(1, Math.round((H - floor1) / 3.1)) : 1;
  const high = storeys > 1 ? (H - floor1) / (storeys - 1) : 0;

  let street = -1;
  let most = 0;
  const sides: { side: Side; face: number }[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ex, ez] = [b.p[j * 2] - b.p[i * 2], b.p[j * 2 + 1] - b.p[i * 2 + 1]];
    const L = Math.hypot(ex, ez);
    if (L < 0.05) continue;
    const side = new Side(s, b.p[i * 2], y, b.p[i * 2 + 1], ex / L, ez / L, L);
    const face = (-ez * site.tx + ex * site.tz) / L;
    sides.push({ side, face });
    if (face * Math.min(L, 20) > most) {
      most = face * Math.min(L, 20);
      street = sides.length - 1;
    }
  }
  const depth = Math.min(2.6, (area / Math.max(4, sides[Math.max(0, street)]?.side.L ?? 4)) * 0.6);

  for (const [k, { side, face }] of sides.entries()) {
    const front = k === street || (face > 0.55 && side.L > 3);
    const seen = face > -0.35 && site.d < 26;
    const holes: Hole[] = [];
    if (front && shop) {
      const bays = Math.max(1, Math.round(side.L / 3.9));
      for (let c = 0; c < bays; c++) {
        const [a0, a1] = [(c / bays) * side.L + 0.22, ((c + 1) / bays) * side.L - 0.22];
        if (a1 - a0 < 1) continue;
        const open = rnd() < 0.62;
        holes.push({ a0, a1, v0: 0.12, v1: 2.85, type: open ? 'shop' : 'shutter', depth: open ? depth : 0.16 });
      }
    } else if (front) {
      // A door with windows either side.
      const door = side.L * (0.35 + rnd() * 0.3);
      if (side.L > 2.2) holes.push({ a0: door - 0.48, a1: door + 0.48, v0: 0.02, v1: 2.15, type: 'door', depth: 0.14 });
      windows(holes, side.L, 0.95, 2.2, rnd, 1);
    } else if (seen) windows(holes, side.L, 1.05, 2.2, rnd, 0.55);
    if (seen) for (let f = 1; f < storeys; f++) {
      const v = floor1 + (f - 1) * high;
      if (front && f === 1 && side.L > 3.4) {
        const door = side.L * (0.3 + rnd() * 0.4);
        holes.push({ a0: door - 0.45, a1: door + 0.45, v0: v + 0.12, v1: v + 2.15, type: 'door', depth: 0.14 });
      }
      windows(holes, side.L, v + 0.85, Math.min(v + 2.15, H - 0.35), rnd, front ? 1 : 0.5);
    }
    if (front && shop && storeys === 1 && H > 5.4) for (let a = 0.9; a + 0.9 < side.L; a += 1.9) holes.push({ a0: a, a1: a + 0.8, v0: H - 0.85, v1: H - 0.45, type: 'vent', depth: 0.1 });

    const upper = boards || (storeys > 1 && !shop && seed < 0.5);
    skin(side, H, far ? [] : holes, (v) => {
      if (v < 0.75 && !shop) s.paint(shade(trim === '#f2efe4' ? wall : trim, 0.55), KIND.plaster, seed, H);
      else if (upper && (boards || v >= floor1)) s.paint(wall, KIND.boards, seed, H);
      else s.paint(wall, KIND.plaster, seed, H);
    }, [shop ? -1 : 0.75, storeys > 1 ? floor1 : -1]);
    s.paint('#77736a', KIND.plaster, seed, 30);
    side.panel(0, side.L, -6, 0);
    if (!seen) continue;
    if (far) {
      for (const h of holes) blank(side, h, trim, wood);
      continue;
    }
    for (const h of holes) opening(side, h, { trim, wood, wall, rnd: inner_, food: b.kind === USE.food });
    // Corner boards and a band at each floor.
    if (upper || !shop) {
      s.paint(shade(trim, 0.92));
      for (const a of [0, side.L - 0.12]) side.box(a, a + 0.12, 0, H - 0.05, 0, 0.035, false);
    }
    for (let f = 1; f < storeys; f++) {
      s.paint(shade(trim, 0.9));
      side.box(0, side.L, floor1 + (f - 1) * high - 0.14, floor1 + (f - 1) * high, 0, 0.07);
    }
    // Rain pipe down the side.
    if (!front && side.L > 3) {
      s.paint('#a9a69c');
      side.box(side.L - 0.42, side.L - 0.32, 0, H - 0.1, 0.02, 0.12, false);
    }
  }

  // ------------------------------------------------------------- roof --
  const tight = shop && H < 5.2; // the sign hangs just under the eaves
  if (pitched) {
    const clay = new THREE.Color(['#a9583a', '#9c4f36', '#8a4a38', '#b0643f'][Math.floor(top() * 4)]);
    const sheet = top() < 0.22;
    roof(s, rect.q, y + H, rise, tight ? 0.45 : 0.85, sheet ? ['#7f8a8e', '#6f4a3c', '#54697a'][Math.floor(top() * 3)] : clay, sheet ? KIND.metal : KIND.clay, seed, seed < 0.55, { wall, trim });
  } else {
    const parapet = 0.75;
    const inner = grow(b.p, -0.18);
    s.paint('#8b867c', KIND.roof, seed, b.h);
    lid(s, b.p, y + H - parapet);
    for (const { side } of sides) {
      s.paint(shade(trim, 0.88));
      side.box(-0.06, side.L + 0.06, H - 0.02, H + 0.1, -0.2, 0.09);
      side.box(0, side.L, H - parapet - 0.12, H - parapet, 0, 0.12);
    }
    s.paint(shade(wall, 0.7), KIND.plaster, seed, 30);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      s.quad([inner[j * 2], y + H - parapet, inner[j * 2 + 1]], [inner[i * 2], y + H - parapet, inner[i * 2 + 1]], [inner[i * 2], y + H, inner[i * 2 + 1]], [inner[j * 2], y + H, inner[j * 2 + 1]], 4, 0, parapet);
    }
    if (top() < 0.8) tank(s, b.x + (top() - 0.5) * 2, y + H - parapet, b.z + (top() - 0.5) * 2, top() < 0.6 ? '#d9772b' : '#2f6fa8');
  }

  const f = street < 0 ? null : sides[street].side;
  if (!f || f.L < 2.6 || site.d > 40) return;
  yard(f, { site, shop, H, storeys, floor1, trim, wood, wall, id, seed, tight, far });
}

function windows(holes: Hole[], L: number, v0: number, v1: number, rnd: Rnd, odds: number) {
  if (v1 - v0 < 0.7) return;
  const bays = Math.floor(L / 2.6);
  for (let c = 0; c < bays; c++) {
    const w = 0.55 + rnd() * 0.25;
    const m = ((c + 0.5) / bays) * L;
    if (rnd() > odds || holes.some((h) => h.a0 < m + w + 0.3 && h.a1 > m - w - 0.3 && h.v0 < v1 && h.v1 > v0)) continue;
    holes.push({ a0: m - w, a1: m + w, v0, v1, type: 'win', depth: 0.13 });
  }
}

/** The wall itself, cut around its openings. */
export function skin(side: Side, H: number, holes: Hole[], paint: (v: number) => void, bands: number[]) {
  const rows = [...new Set([0, H, ...bands.filter((v) => v > 0 && v < H), ...holes.flatMap((h) => [h.v0, h.v1])])].sort((a, b) => a - b);
  for (let r = 0; r + 1 < rows.length; r++) {
    const [v0, v1] = [rows[r], rows[r + 1]];
    if (v1 - v0 < 0.005) continue;
    paint(v0 + 0.001);
    let a = 0;
    for (const h of holes.filter((o) => o.v0 < v1 - 0.004 && o.v1 > v0 + 0.004).sort((p, q) => p.a0 - q.a0)) {
      if (h.a0 > a) side.panel(a, h.a0, v0, v1);
      a = Math.max(a, h.a1);
    }
    if (a < side.L) side.panel(a, side.L, v0, v1);
  }
}

/** An opening as seen from afar: a flat panel. */
export function blank(f: Side, h: Hole, trim: string, wood: string) {
  const { s } = f;
  if (h.type === 'win') {
    s.paint(trim);
    f.panel(h.a0 - 0.08, h.a1 + 0.08, h.v0 - 0.09, h.v1 + 0.08, 0.02);
  }
  s.paint(h.type === 'door' ? shade(wood, 0.8) : h.type === 'shutter' ? '#7f8482' : '#2e2d2a');
  f.panel(h.a0, h.a1, h.v0, h.v1, 0.04);
}

export function opening(f: Side, h: Hole, o: { trim: string; wood: string; wall: string; rnd: Rnd; food: boolean }) {
  const { s } = f;
  const { a0, a1, v0, v1, depth } = h;
  const { rnd } = o;
  const w = a1 - a0;
  // The thickness of the wall, darker the deeper in.
  s.paint(shade(o.wall, 0.62), KIND.plaster, 0.3, 30);
  const reveal = h.type === 'shop' ? 0.2 : depth;
  s.quad(f.at(a0, v0, 0), f.at(a0, v0, -reveal), f.at(a0, v1, -reveal), f.at(a0, v1, 0), reveal, v0, v1);
  s.quad(f.at(a1, v0, -reveal), f.at(a1, v0, 0), f.at(a1, v1, 0), f.at(a1, v1, -reveal), reveal, v0, v1);
  s.paint(shade(o.wall, 0.4));
  f.flat(a0, a1, v1, -reveal, 0);
  s.paint(shade(o.wall, 0.85));
  f.flat(a0, a1, v0, -reveal, 0);

  if (h.type === 'win') {
    s.paint('#ffffff', KIND.pane, rnd(), Math.floor(rnd() * 4));
    f.panel(a0, a1, v0, v1, -depth, 0, 0);
    s.paint(o.trim);
    const t = 0.08;
    f.box(a0 - t, a1 + t, v1, v1 + t, 0, 0.05);
    f.box(a0 - t, a0, v0, v1, 0, 0.05, false);
    f.box(a1, a1 + t, v0, v1, 0, 0.05, false);
    f.box(a0 - 0.14, a1 + 0.14, v0 - 0.09, v0, 0, 0.13);
    f.box(a0 + w / 2 - 0.025, a0 + w / 2 + 0.025, v0, v1, -depth, -depth + 0.05, false);
    const r = rnd();
    if (r < 0.3) {
      // Shutters folded back against the wall.
      s.paint(o.trim === '#f2efe4' ? o.wood : o.trim, KIND.louvre);
      f.box(a0 - t - w * 0.48, a0 - t - 0.02, v0, v1, 0, 0.05);
      f.box(a1 + t + 0.02, a1 + t + w * 0.48, v0, v1, 0, 0.05);
    } else if (r < 0.55) {
      // Little sheet roof over it.
      s.paint(CLOTH[Math.floor(rnd() * CLOTH.length)], KIND.metal);
      s.quad(f.at(a0 - 0.2, v1 + 0.12, 0.6), f.at(a1 + 0.2, v1 + 0.12, 0.6), f.at(a1 + 0.2, v1 + 0.42, 0.02), f.at(a0 - 0.2, v1 + 0.42, 0.02), w + 0.4, 0, 0.6);
    }
  } else if (h.type === 'door') {
    s.paint(o.wood, KIND.panel, rnd(), v1 - v0);
    f.panel(a0, a1, v0, v1, -depth, 0, 0);
    s.paint(o.trim);
    f.box(a0 - 0.08, a1 + 0.08, v1, v1 + 0.09, 0, 0.05);
    f.box(a0 - 0.08, a0, v0, v1, 0, 0.05, false);
    f.box(a1, a1 + 0.08, v0, v1, 0, 0.05, false);
  } else if (h.type === 'vent') {
    s.paint('#4a4640', KIND.louvre);
    f.panel(a0, a1, v0, v1, -depth);
  } else if (h.type === 'shutter') {
    s.paint(['#8d9294', '#7f8b90', '#5f7f8f', '#8f8a7c', '#a3a39c'][Math.floor(rnd() * 5)], KIND.roller, rnd());
    f.panel(a0, a1, v0, v1, -depth);
    s.paint('#5d6366');
    f.box(a0, a1, v1 - 0.22, v1, -depth, 0);
  } else {
    // A room one can look into: floor, walls, stock on shelves, counter, tube light.
    const D = depth;
    const wallC = ['#cfd6cc', '#c9c0a8', '#a9bcc0', '#d3c3b2'][Math.floor(rnd() * 4)];
    s.paint(shade(wallC, 0.42));
    f.panel(a0, a1, v0, v1, -D);
    s.paint(shade(wallC, 0.3));
    s.quad(f.at(a0, v0, -reveal), f.at(a0, v0, -D), f.at(a0, v1, -D), f.at(a0, v1, -reveal), D, v0, v1);
    s.quad(f.at(a1, v0, -D), f.at(a1, v0, -reveal), f.at(a1, v1, -reveal), f.at(a1, v1, -D), D, v0, v1);
    s.paint('#2a2724');
    f.flat(a0, a1, v1, -D, -reveal);
    s.paint('#6e6458', KIND.roof, 0.4);
    f.flat(a0, a1, v0, -D, -reveal);
    s.paint('#fff4d8', KIND.glow);
    const m = (a0 + a1) / 2;
    f.box(m - 0.6, m + 0.6, v1 - 0.2, v1 - 0.15, -D * 0.55, -D * 0.55 + 0.05);
    if (!o.food || rnd() < 0.4) {
      for (let up = v0 + 0.35; up < v1 - 0.55; up += 0.48) {
        s.paint(shade(o.wood, 0.55));
        f.box(a0 + 0.1, a1 - 0.1, up - 0.03, up, -D, -D + 0.38);
        for (let a = a0 + 0.14; a < a1 - 0.3; ) {
          const g = 0.16 + rnd() * 0.42;
          const tall = 0.16 + rnd() * 0.22;
          if (rnd() < 0.86) {
            s.paint(shade(GOODS[Math.floor(rnd() * GOODS.length)], 0.26 + rnd() * 0.26));
            const e = Math.min(a + g, a1 - 0.12);
            f.panel(a, e, up, up + tall, -D + 0.34);
            f.flat(a, e, up + tall, -D + 0.05, -D + 0.34);
          }
          a += g + 0.03;
        }
      }
    } else {
      // Eating place: tables with stools.
      for (let a = a0 + 0.7; a < a1 - 0.5; a += 1.5) {
        s.paint(shade('#d8d2c0', 0.7));
        f.box(a - 0.4, a + 0.4, v0 + 0.7, v0 + 0.75, -D * 0.75, -D * 0.4);
        s.paint(shade('#b8382e', 0.7));
        for (const e of [-0.32, 0.32]) f.box(a + e - 0.14, a + e + 0.14, v0, v0 + 0.44, -D * 0.34, -D * 0.34 + 0.28, false);
      }
    }
    // Counter or glass case at the front.
    if (rnd() < 0.75) {
      const [c0, c1] = rnd() < 0.5 ? [a0 + 0.05, a0 + w * 0.55] : [a0 + w * 0.45, a1 - 0.05];
      s.paint(shade(GOODS[Math.floor(rnd() * GOODS.length)], 0.7));
      f.box(c0, c1, v0, v0 + 0.55, -0.75, -0.3, false);
      s.paint('#ffffff', KIND.pane, 0.2, 9);
      f.box(c0, c1, v0 + 0.55, v0 + 1.0, -0.72, -0.33, false);
    }
    // Sachets and snacks hung in strips from the lintel.
    for (let a = a0 + 0.2; a < a1 - 0.2; a += 0.2 + rnd() * 0.25) {
      if (rnd() < 0.45) continue;
      s.paint(shade(GOODS[Math.floor(rnd() * GOODS.length)], 0.85));
      const l = 0.25 + rnd() * 0.45;
      f.panel(a, a + 0.11, v1 - l, v1 - 0.02, -0.16);
    }
  }
}

export function lid(s: Solid, p: ArrayLike<number>, y: number, down = false) {
  const pts = Array.from({ length: p.length / 2 }, (_, i) => new THREE.Vector2(p[i * 2], -p[i * 2 + 1]));
  for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) {
    const v = (down ? [t[2], t[1], t[0]] : t).map((q) => [p[q * 2], y, p[q * 2 + 1]]);
    s.tri(v[0], v[1], v[2], v.flatMap((q) => [q[0], q[2]]));
  }
}

/** Tiled or sheet roof on a rectangle: gabled or hipped, with eaves, soffit, fascia, gutter and ridge caps. */
function roof(s: Solid, q: number[], top: number, rise: number, eave: number, color: THREE.ColorRepresentation, kind: number, seed: number, gable: boolean, o: { wall: string; trim: string }) {
  const edge = (i: number) => Math.hypot(q[((i + 1) % 4) * 2] - q[(i % 4) * 2], q[((i + 1) % 4) * 2 + 1] - q[(i % 4) * 2 + 1]);
  const o0 = edge(0) >= edge(1) ? 0 : 1;
  const base = [0, 1, 2, 3].map((i) => [q[((o0 + i) % 4) * 2], q[((o0 + i) % 4) * 2 + 1]]);
  const [long, short] = [edge(o0), edge(o0 + 1)];
  const ux = [(base[1][0] - base[0][0]) / long, (base[1][1] - base[0][1]) / long];
  const uz = [(base[2][0] - base[1][0]) / short, (base[2][1] - base[1][1]) / short];
  const c = [(base[0][0] + base[2][0]) / 2, (base[0][1] + base[2][1]) / 2];
  /** Along the ridge, across it, up. */
  const P = (a: number, b: number, up: number): V3 => [c[0] + ux[0] * a + uz[0] * b, top + up, c[1] + ux[1] * a + uz[1] * b];
  const tan = rise / (short / 2);
  const drop = eave * tan;
  const [A, B] = [long / 2 + (gable ? Math.min(0.55, eave) : eave), short / 2 + eave];
  const ridge = gable ? A : Math.max(0.2, long / 2 - short / 2);
  const slope = Math.hypot(B, rise + drop);
  const t = 0.05;
  s.paint(color, kind, seed);
  for (const e of [-1, 1]) {
    const v = [P(-A * e, -B * e, t - drop), P(A * e, -B * e, t - drop), P(ridge * e, 0, rise + t), P(-ridge * e, 0, rise + t)];
    // Texture runs straight up the slope whatever its outline.
    s.tri(v[0], v[1], v[2], [0, 0, 2 * A, 0, A + ridge, slope]);
    s.tri(v[0], v[2], v[3], [0, 0, A + ridge, slope, A - ridge, slope]);
    if (!gable) s.tri(P(A * e, -B * e, t - drop), P(A * e, B * e, t - drop), P(ridge * e, 0, rise + t), [0, 0, 2 * B, 0, B, Math.hypot(A - ridge, rise + drop)]);
    else {
      s.paint(o.wall, KIND.boards, seed, 30);
      s.tri(P((long / 2) * e, (-short / 2) * e, 0), P((long / 2) * e, (short / 2) * e, 0), P((long / 2) * e, 0, rise), [0, 4, short, 4, short / 2, 4 + rise]);
      // Barge boards along the gable.
      s.paint(o.trim);
      for (const d of [-1, 1]) {
        const [p, r] = [P(A * e, B * d, t - drop), P(A * e, 0, rise + t)];
        s.quad([p[0], p[1] - 0.2, p[2]], [r[0], r[1] - 0.2, r[2]], [r[0], r[1] + 0.03, r[2]], [p[0], p[1] + 0.03, p[2]], slope, 0, 0.2);
      }
      s.paint(color, kind, seed);
    }
  }
  // Underside in shadow, then the board and gutter along its edge.
  s.paint(shade(o.trim, 0.36));
  if (gable) for (const e of [-1, 1]) s.quad(P(-A, B * e, -drop - 0.02), P(A, B * e, -drop - 0.02), P(A, 0, rise - 0.02), P(-A, 0, rise - 0.02), 1, 0, 1);
  else {
    const [a, b] = [long / 2, short / 2];
    const ring = [[-A, -B, -a, -b], [A, -B, a, -b], [A, B, a, b], [-A, B, -a, b]];
    for (let i = 0; i < 4; i++) {
      const [p, r] = [ring[i], ring[(i + 1) % 4]];
      s.quad(P(p[0], p[1], -drop), P(r[0], r[1], -drop), P(r[2], r[3], -drop * 0.6), P(p[2], p[3], -drop * 0.6), 1, 0, 1);
    }
  }
  const lip = (a0: number, b0: number, a1: number, b1: number) => {
    const [p, r] = [P(a0, b0, -drop), P(a1, b1, -drop)];
    s.paint(shade(o.trim, 0.95));
    s.quad([p[0], p[1] - 0.17, p[2]], [r[0], r[1] - 0.17, r[2]], [r[0], r[1] + 0.07, r[2]], [p[0], p[1] + 0.07, p[2]], 1, 0, 0.2);
  };
  lip(-A, -B, A, -B);
  lip(A, B, -A, B);
  if (!gable) {
    lip(A, -B, A, B);
    lip(-A, B, -A, -B);
  }
  // Ridge and hip caps.
  s.paint(shade(color, 0.8), KIND.plain);
  const cap = (p: V3, r: V3) => {
    const d = [r[0] - p[0], r[2] - p[2]];
    const l = Math.hypot(d[0], d[1]) || 1;
    const [w, h] = [0.13, 0.09];
    const n = [(-d[1] / l) * w, (d[0] / l) * w];
    for (const e of [-1, 1]) s.quad([p[0] + n[0] * e, p[1] - 0.03, p[2] + n[1] * e], [r[0] + n[0] * e, r[1] - 0.03, r[2] + n[1] * e], [r[0], r[1] + h, r[2]], [p[0], p[1] + h, p[2]], l, 0, w);
  };
  cap(P(-ridge, 0, rise + t), P(ridge, 0, rise + t));
  if (!gable) for (const [e, d] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) cap(P(A * e, B * d, t - drop), P(ridge * e, 0, rise + t));
}

interface Yard {
  site: Site;
  shop: boolean;
  H: number;
  storeys: number;
  floor1: number;
  trim: string;
  wood: string;
  wall: string;
  id: number;
  seed: number;
  tight: boolean;
  far: boolean;
}

/** Everything between the front wall and the street. */
function yard(f: Side, o: Yard) {
  const { s, L } = f;
  const { site, shop, storeys, floor1, trim, wood, seed, far } = o;
  const [shape, rnd] = [mulberry32(o.id + 3), mulberry32(o.id + 4)];
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const room = site.d - 2.7; // free ground before the verge
  const pave = Math.max(0.6, Math.min(room, shop ? 13 : 3.2));

  s.paint(['#8f8b82', '#7f7b74', '#9a8f84', '#a0776a'][Math.floor(shape() * 4)], KIND.paving, seed, 30);
  s.quad(f.at(-0.5, 0.05, pave), f.at(L + 0.5, 0.05, pave), f.at(L + 0.5, 0.1, 0), f.at(-0.5, 0.1, 0), L + 1, 0, pave);
  s.paint('#5f5b54');
  s.quad(f.at(-0.5, -0.5, pave), f.at(L + 0.5, -0.5, pave), f.at(L + 0.5, 0.05, pave), f.at(-0.5, 0.05, pave), L, 0, 0.5);

  const rail = (a0: number, a1: number, up: number, out: number, tall: number) => {
    s.paint(trim);
    f.box(a0, a1, up + tall - 0.07, up + tall, out - 0.05, out + 0.03);
    f.box(a0, a1, up + 0.1, up + 0.15, out - 0.03, out + 0.02);
    if (far) return;
    s.paint(shade(trim, 0.85));
    for (let a = a0 + 0.1; a < a1; a += 0.19) f.panel(a, a + 0.05, up + 0.15, up + tall - 0.07, out);
  };
  const post = (a: number, out: number, v0: number, v1: number, r: number, c: THREE.ColorRepresentation) => {
    if (far) {
      s.paint(c);
      return f.panel(a - r, a + r, v0, v1, out);
    }
    s.paint(c);
    f.box(a - r, a + r, v0, v1, out - r, out + r, false);
    f.box(a - r * 1.5, a + r * 1.5, v0, v0 + 0.14, out - r * 1.5, out + r * 1.5, false);
    f.box(a - r * 1.45, a + r * 1.45, v1 - 0.1, v1, out - r * 1.45, out + r * 1.45);
  };

  let covered = 0;
  if (storeys > 1 && L > 3 && shape() < (shop ? 0.65 : 0.85)) {
    // Balcony, on posts where there is room for them.
    const out = Math.min(room > 1.3 ? 1.35 : 0.8, 1.35);
    const up = floor1 + 0.02;
    s.paint(shade(trim, 0.75), KIND.plaster, seed, 30);
    f.box(0, L, up - 0.16, up, 0, out);
    s.paint(shade(o.wall, 0.33));
    f.flat(0.02, L - 0.02, up - 0.165, 0, out - 0.02);
    rail(0.05, L - 0.05, up, out - 0.08, 0.95);
    if (room > 1.2) {
      const m = Math.max(2, Math.round(L / 3.4) + 1);
      for (let k = 0; k < m; k++) post(0.16 + (k / (m - 1)) * (L - 0.32), out - 0.14, 0.08, up - 0.16, 0.1, trim);
    }
    covered = out;
    // Washing on the rail.
    if (!far && rnd() < 0.6) for (let a = L * 0.2; a < L * 0.75; a += 0.55 + rnd() * 0.3) {
      s.paint(pick([...GOODS, '#e9e4d6', '#8fb0c4']));
      f.panel(a, a + 0.42, up + 0.35, up + 0.93, out - 0.02);
    }
  }
  if (shop) {
    const bays = Math.max(1, Math.round(L / 3.9));
    // Piers between the shops carry the wall colour's trim up to the sign.
    s.paint(shade(trim, 0.88));
    for (let k = 0; k <= bays; k++) f.box(Math.max(0, (k / bays) * L - 0.17), Math.min(L, (k / bays) * L + 0.17), 0, 3.05, 0, 0.07, false);
    f.box(0, L, 3.02, 3.14, 0, 0.1);
    for (let k = 0; k < bays; k++) {
      const [a0, a1] = [(k / bays) * L + 0.08, ((k + 1) / bays) * L - 0.08];
      if (covered < 1 && shape() < 0.78) awning(f, a0, a1, Math.min(Math.max(1.1, room), 1.2 + shape() * 0.9), room, CLOTH[Math.floor(shape() * CLOTH.length)], wood, shape, far);
      if (far) continue;
      if (room > 1.2) clutter(f, a0, a1, Math.min(room - 0.3, 1.9), rnd);
      if (storeys > 1 && rnd() < 0.5) ac(s, ...place(f, a0 + 0.8, covered ? 0.18 : 0.2), f.y + floor1 + 2.2, f.yaw);
    }
  } else {
    if (room > 2.1 && !covered) {
      // Veranda: raised floor, posts and its own lean-to roof.
      const out = Math.min(2, room - 0.2);
      const [a0, a1] = L < 6 ? [0, L] : seed < 0.5 ? [0, L * 0.6] : [L * 0.4, L];
      s.paint('#a89a88', KIND.paving, seed, 30);
      f.box(a0, a1, 0.05, 0.3, 0, out, false);
      s.paint('#8d8478');
      const m = (a0 + a1) / 2;
      f.box(m - 0.7, m + 0.7, 0.05, 0.17, out, out + 0.32, false);
      const [hi, lo] = [2.78, 2.42];
      s.paint('#9a5038', KIND.clay, seed);
      s.quad(f.at(a0 - 0.2, lo, out + 0.3), f.at(a1 + 0.2, lo, out + 0.3), f.at(a1 + 0.2, hi, 0), f.at(a0 - 0.2, hi, 0), a1 - a0 + 0.4, 0, out + 0.35);
      s.paint(shade(trim, 0.34));
      s.quad(f.at(a0 - 0.2, lo - 0.05, out + 0.3), f.at(a1 + 0.2, lo - 0.05, out + 0.3), f.at(a1 + 0.2, hi - 0.05, 0), f.at(a0 - 0.2, hi - 0.05, 0), 1, 0, 1);
      s.paint(trim);
      f.panel(a0 - 0.2, a1 + 0.2, lo - 0.14, lo + 0.02, out + 0.31);
      const k = Math.max(2, Math.round((a1 - a0) / 2.4) + 1);
      for (let i = 0; i < k; i++) post(a0 + 0.12 + (i / (k - 1)) * (a1 - a0 - 0.24), out - 0.12, 0.3, lo - 0.02, 0.07, trim);
      if (!far && rnd() < 0.6) {
        rail(a0 + 0.15, m - 0.75, 0.3, out - 0.12, 0.7);
        rail(m + 0.75, a1 - 0.15, 0.3, out - 0.12, 0.7);
      }
      // Two chairs.
      s.paint(pick(['#2f6a4a', '#b8382e', '#e9e4d6', wood]));
      for (const e of far ? [] : [0.7, 1.9]) if (a0 + e + 0.5 < a1) {
        f.box(a0 + e, a0 + e + 0.45, 0.66, 0.72, 0.35, 0.8);
        f.box(a0 + e, a0 + e + 0.45, 0.72, 1.15, 0.3, 0.35);
        for (const [p, q] of [[0.02, 0.38], [0.4, 0.38], [0.02, 0.76], [0.4, 0.76]]) f.panel(a0 + e + p, a0 + e + p + 0.04, 0.3, 0.68, q);
      }
      covered = out;
    }
    if (room > 3.4) fence(f, Math.min(room, 5.5), o);
    for (let k = 0, m = far ? 0 : 2 + Math.floor(rnd() * 5); k < m; k++) {
      const a = rnd() * L;
      pot(s, f.at(a, 0.06, Math.min(room, covered + 0.35 + rnd() * 0.4)), rnd);
    }
  }
}
const place = (f: Side, a: number, out: number): [number, number] => {
  const p = f.at(a, 0, out);
  return [p[0], p[2]];
};

/** Sheet or canvas roof over the shop front, on struts or on posts. */
export function awning(f: Side, a0: number, a1: number, out: number, room: number, color: string, wood: string, rnd: Rnd, far: boolean) {
  const { s } = f;
  const [hi, lo] = [3.0, 2.55];
  const cloth = rnd() < 0.45;
  s.paint(color, cloth ? KIND.plain : KIND.metal, rnd());
  s.quad(f.at(a0, lo, out), f.at(a1, lo, out), f.at(a1, hi, 0.05), f.at(a0, hi, 0.05), a1 - a0, 0, out);
  s.paint(shade(color, 0.34));
  s.quad(f.at(a0, lo - 0.03, out), f.at(a1, lo - 0.03, out), f.at(a1, hi - 0.03, 0.05), f.at(a0, hi - 0.03, 0.05), 1, 0, 1);
  if (far) return;
  if (cloth) {
    // Scalloped edge in two colours.
    const m = Math.max(3, Math.round((a1 - a0) / 0.3));
    for (let k = 0; k < m; k++) {
      const [p, q] = [a0 + ((a1 - a0) * k) / m, a0 + ((a1 - a0) * (k + 1)) / m];
      s.paint(k % 2 ? '#ece6d8' : color);
      s.tri(f.at(p, lo, out), f.at((p + q) / 2, lo - 0.26, out), f.at(q, lo, out), [0, 0, 0, 1, 1, 1]);
      s.quad(f.at(p, lo - 0.12, out), f.at(q, lo - 0.12, out), f.at(q, lo, out), f.at(p, lo, out), 0.3, 0, 0.1);
    }
  } else {
    s.paint(shade(color, 0.8));
    f.panel(a0, a1, lo - 0.14, lo + 0.02, out);
  }
  const posts = out > 1.4 && room > 1.5;
  s.paint(posts ? wood : '#5b6166');
  for (const a of [a0 + 0.08, a1 - 0.08]) {
    if (posts) f.box(a - 0.04, a + 0.04, 0.06, lo, out - 0.14, out - 0.06, false);
    else s.quad(f.at(a, 2.05, 0.03), f.at(a, 2.1, 0.03), f.at(a, lo + 0.02, out - 0.05), f.at(a, lo - 0.03, out - 0.05), 1, 0, 0.05);
  }
}

/** Crates, sacks, gas bottles, water jugs, stools and plants by the door. */
export function clutter(f: Side, a0: number, a1: number, out: number, rnd: Rnd) {
  const { s } = f;
  const y = 0.08;
  for (let a = a0 + 0.3; a < a1 - 0.3; a += 0.45 + rnd() * 0.9) {
    const r = rnd();
    const o = 0.35 + rnd() * Math.max(0.1, out - 0.8) * 0.5;
    if (r < 0.2) {
      s.paint(GOODS[Math.floor(rnd() * GOODS.length)]);
      for (let k = 0, m = 1 + Math.floor(rnd() * 3); k < m; k++) f.box(a - 0.21, a + 0.21, y + k * 0.29, y + k * 0.29 + 0.26, o - 0.17, o + 0.17);
    } else if (r < 0.34) {
      const p = f.at(a, y, o);
      s.paint('#4f9a4a').add(new THREE.CylinderGeometry(0.15, 0.16, 0.36, 8, 1, true), new THREE.Matrix4().makeTranslation(p[0], p[1] + 0.18, p[2]));
      s.add(new THREE.ConeGeometry(0.15, 0.1, 8, 1, true), new THREE.Matrix4().makeTranslation(p[0], p[1] + 0.41, p[2]));
    } else if (r < 0.46) {
      const p = f.at(a, y, o);
      s.paint('#7fb4d0', KIND.plain).add(new THREE.CylinderGeometry(0.14, 0.14, 0.4, 8), new THREE.Matrix4().makeTranslation(p[0], p[1] + 0.2, p[2]));
    } else if (r < 0.6) {
      s.paint(['#b8382e', '#2f6aa8', '#2f7a4a'][Math.floor(rnd() * 3)]);
      f.box(a - 0.15, a + 0.15, y + 0.4, y + 0.44, o - 0.15, o + 0.15);
      for (const [p, q] of [[-0.14, -0.14], [0.1, -0.14], [-0.14, 0.14], [0.1, 0.14]]) f.panel(a + p, a + p + 0.04, y, y + 0.4, o + q);
    } else if (r < 0.78) pot(s, f.at(a, y, o), rnd);
  }
}

/** Low wall with pillars, iron bars and a gate. */
function fence(f: Side, out: number, o: Yard) {
  const { s, L } = f;
  const { trim, seed, far } = o;
  const rnd = mulberry32(o.id + 5);
  const gate = L * (seed < 0.5 ? 0.66 : 0.32);
  const [g0, g1] = [gate - 1.4, gate + 1.4];
  const run = (a0: number, a1: number) => {
    if (a1 - a0 < 0.4) return;
    s.paint(shade(o.wall, 0.8), KIND.plaster, seed, 30);
    f.box(a0, a1, -0.6, 0.55, out - 0.08, out + 0.08, false);
    s.paint(shade(trim, 0.9));
    f.box(a0, a1, 0.55, 0.61, out - 0.11, out + 0.11);
    if (far) return;
    s.paint('#33393c');
    f.box(a0, a1, 1.12, 1.16, out - 0.015, out + 0.015);
    for (let a = a0 + 0.12; a < a1; a += 0.17) f.panel(a, a + 0.022, 0.6, 1.25, out);
  };
  run(-0.6, g0 - 0.2);
  run(g1 + 0.2, L + 0.6);
  for (const a of [-0.6, g0 - 0.2, g1 + 0.2, L + 0.6]) {
    s.paint(shade(o.wall, 0.85), KIND.plaster, seed, 30);
    f.box(a - 0.16, a + 0.16, -0.6, 1.4, out - 0.16, out + 0.16, false);
    s.paint(trim);
    f.box(a - 0.2, a + 0.2, 1.4, 1.48, out - 0.2, out + 0.2);
  }
  s.paint(['#2b2e30', '#4a3a2c', '#2f4a5a', '#3a5a44'][Math.floor(rnd() * 4)]);
  const half = rnd() < 0.4 ? g0 + 1.4 : g1; // sometimes left half open
  f.box(g0, half, 0.12, 0.2, out - 0.02, out + 0.02);
  f.box(g0, half, 1.3, 1.36, out - 0.02, out + 0.02);
  f.panel(g0, half, 0.2, 0.72, out);
  if (!far) for (let a = g0; a < half; a += 0.15) f.panel(a, a + 0.03, 0.72, 1.45, out);
  // Bougainvillea spilling over the wall.
  const bloom = ['#d6317a', '#c9307f', '#e2742e', '#e9e2ea'][Math.floor(rnd() * 4)];
  for (let k = 0; k < 2 + L / 4; k++) {
    const a = -0.4 + rnd() * (L + 0.8);
    if (a > g0 - 0.5 && a < g1 + 0.5) continue;
    const p = f.at(a, 0.1, out - 0.45);
    shrub(s, p[0], p[1], p[2], 0.55 + rnd() * 0.45, 1.3 + rnd() * 0.7, rnd, rnd() < 0.7 ? bloom : '', far ? 12 : 60, far ? 2.6 : 1.25);
  }
}
