/**
 * Chain minimarkets on their mapped footprints: lit fascia in the chain's colours, open bright shop,
 * posters, terrace. Colours and plain lettering only; no logos.
 */
import * as THREE from 'three';
import { mulberry32 } from './route';
import type { Building, Sign } from './real-data';
import { KIND } from './real-materials';
import { ac, tank } from './props';
import { GOODS, lid, shade, Side, skin, type Hole } from './facade';
import type { Site } from './buildings';
import type { Solid } from './solid';

export interface Chain {
  name: string;
  /** Sign board and its letters. */
  board: string;
  ink: string;
  fascia: string;
  /** Stripes under the board, top to bottom. */
  stripes: string[];
  accent: string;
}
const C = (name: string, board: string, ink: string, fascia: string, stripes: string[], accent: string): Chain => ({ name, board, ink, fascia, stripes, accent });
const CHAINS: [RegExp, Chain][] = [
  [/^indomaret/i, C('Indomaret', '#f8f8f4', '#1c4da1', '#f4f4ef', ['#1c4da1', '#e02a2c', '#f7c71e'], '#1c4da1')],
  [/^alfamart/i, C('Alfamart', '#f8f8f4', '#d8222a', '#d8222a', ['#f7c71e', '#1f57a6'], '#d8222a')],
  [/^alfamidi/i, C('Alfamidi', '#f8f8f4', '#d8222a', '#f7c71e', ['#d8222a', '#1f57a6'], '#1f57a6')],
  [/^family ?mart/i, C('FamilyMart', '#f8f8f4', '#0b8f4d', '#f8f8f4', ['#0b9a50', '#f8f8f4', '#1a7fc4'], '#0b9a50')],
  [/^lawson/i, C('LAWSON', '#1c72b8', '#ffffff', '#1c72b8', ['#f8f8f4', '#e26a9c', '#f8f8f4'], '#1c72b8')],
];
/** The chain a mapped name belongs to; the map's longer names carry the branch's place too. */
export const chainOf = (name: string): Chain | null => CHAINS.find(([r]) => r.test(name))?.[1] ?? null;
const PLAIN = C('', '#f8f8f4', '#2a6f8f', '#e9ecea', ['#2a6f8f', '#6fb0a8'], '#2a6f8f');

/** Height of the middle of the board above the floor, and how far it stands out from the wall. */
export const BOARD = { up: 3.98, out: 1.16 };

/** `sign` is where the map puts the shop's name; without one the shop looks at the road. */
export function raiseMart(s: Solid, b: Building, site: Site, sign: Sign | null, far = false) {
  const chain = (sign && chainOf(sign[6])) || PLAIN;
  const rnd = mulberry32(Math.round(b.x * 7 + b.z * 13));
  const n = b.p.length / 2;
  const H = Math.max(5, b.h);
  const { y } = site;
  const sides: Side[] = [];
  let front = 0;
  let best = -Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ex, ez] = [b.p[j * 2] - b.p[i * 2], b.p[j * 2 + 1] - b.p[i * 2 + 1]];
    const L = Math.hypot(ex, ez);
    if (L < 0.05) continue;
    const side = new Side(s, b.p[i * 2], y, b.p[i * 2 + 1], ex / L, ez / L, L);
    let score = ((-ez * site.tx + ex * site.tz) / L) * Math.min(L, 20);
    if (sign) {
      const [a, out] = onto(side, sign);
      score = -Math.abs(out) - Math.max(0, -a, a - L);
    }
    if (score > best) [best, front] = [score, sides.length];
    sides.push(side);
  }
  const f = sides[front];
  if (!f) return;
  const W = Math.min(f.L, 13);
  const mid = sign ? Math.min(f.L - W / 2, Math.max(W / 2, onto(f, sign)[0])) : f.L / 2;
  const [c0, c1] = [mid - W / 2, mid + W / 2];
  const wall = '#eeeeea';

  // A glass front in bays; the door slides in the middle one.
  const holes: Hole[] = [];
  const bays = Math.max(1, Math.round(W / 2.3));
  for (let k = 0; k < bays; k++) {
    const [a0, a1] = [c0 + (k / bays) * W + 0.09, c0 + ((k + 1) / bays) * W - 0.09];
    if (a1 - a0 > 0.5) holes.push({ a0, a1, v0: 0.18, v1: 2.95, type: 'shop', depth: 0 });
  }
  for (const side of sides) {
    skin(side, H, side === f ? holes : [], () => s.paint(wall, side === f ? KIND.plain : KIND.wall, 0.4, H), side === f ? [] : [0.5]);
    s.paint('#77736a', KIND.wall, 0.4, 0);
    side.panel(0, side.L, -6, 0);
    s.paint(shade(wall, 0.85));
    side.box(-0.05, side.L + 0.05, H - 0.04, H + 0.08, -0.2, 0.06);
  }
  s.paint('#8b8c8a', KIND.roof, 0.3, H);
  lid(s, b.p, y + H - 0.1);
  if (rnd() < 0.7) tank(s, b.x, y + H - 0.1, b.z, '#d9772b');

  // One bright room behind all the bays.
  let area = 0;
  for (let i = 0; i < n; i++) area += b.p[i * 2] * b.p[((i + 1) % n) * 2 + 1] - b.p[((i + 1) % n) * 2] * b.p[i * 2 + 1];
  const D = Math.max(1.6, Math.min(4.2, (Math.abs(area) / 2 / f.L) * 0.7));
  const [r0, r1] = [c0 + 0.09, c1 - 0.09];
  const [lo, hi] = [0.18, 2.95];
  s.paint('#8d9492');
  f.panel(r0, r1, lo, hi, -D);
  s.paint('#7c8381');
  s.quad(f.at(r0, lo, 0), f.at(r0, lo, -D), f.at(r0, hi, -D), f.at(r0, hi, 0), D, lo, hi);
  s.quad(f.at(r1, lo, -D), f.at(r1, lo, 0), f.at(r1, hi, 0), f.at(r1, hi, -D), D, lo, hi);
  s.paint('#a9aca8');
  f.flat(r0, r1, lo, -D, 0);
  s.paint('#8b908e');
  f.flat(r0, r1, hi, -D, 0);
  s.paint('#fdfdf6', KIND.glow);
  for (let a = r0 + 0.7; a < r1 - 0.6; a += 1.9) f.flat(a, a + 0.9, hi - 0.03, -D * 0.72, -D * 0.72 + 0.3);
  const stock = (a0: number, a1: number, out: number, top: number) => {
    s.paint('#6f726f');
    f.panel(a0, a1, lo, top, out - 0.02);
    for (let up = lo + 0.12; up < top - 0.25; up += 0.36) {
      for (let a = a0 + 0.04; a < a1 - 0.12; ) {
        const g = Math.min(a1 - a - 0.03, 0.14 + rnd() * (far ? 1 : 0.24));
        s.paint(new THREE.Color(GOODS[Math.floor(rnd() * GOODS.length)]).lerp(new THREE.Color('#a9a498'), 0.35).multiplyScalar(0.34 + rnd() * 0.26));
        f.panel(a, a + g, up, up + 0.2 + rnd() * 0.1, out);
        a += g + 0.02;
      }
    }
  };
  // Coolers along the back wall, two rows of shelves before them, and the till to one side.
  stock(r0 + 0.1, r1 - 0.1, -D + 0.3, 2.2);
  s.paint(chain.accent);
  f.panel(r0 + 0.1, r1 - 0.1, 2.25, 2.5, -D + 0.32);
  const till = rnd() < 0.5;
  const [t0, t1] = till ? [r0 + 0.1, r0 + W * 0.3] : [r1 - W * 0.3, r1 - 0.1];
  if (D > 2.4) stock(till ? t1 + 0.5 : r0 + 0.3, till ? r1 - 0.3 : t0 - 0.5, -D * 0.55, 1.45);
  s.paint(chain.accent);
  f.box(t0, t1, lo, 1.05, -1.35, -0.85);
  s.paint('#e8e8e4');
  f.box(t0, t1, 1.05, 1.1, -1.4, -0.8);

  // Frames, and posters stuck low on the glass.
  s.paint('#c9cdcd');
  for (let k = 0; k <= bays; k++) {
    const a = c0 + (k / bays) * W;
    f.box(Math.max(0, a - 0.09), Math.min(f.L, a + 0.09), 0.1, hi, 0, 0.06, false);
  }
  f.box(c0, c1, 2.2, 2.27, -0.02, 0.05);
  const door = Math.floor(bays / 2);
  for (let k = 0; k < bays; k++) {
    if (k === door) continue;
    const h = holes[k];
    if (!h) continue;
    s.paint(chain.accent);
    f.panel(h.a0, h.a1, 0.18, 0.42, 0.01);
    if (far) continue;
    for (let a = h.a0 + 0.08; a < h.a1 - 0.5; a += 0.62) {
      if (rnd() < 0.3) continue;
      s.paint(['#f4d43a', '#f7f5ee', '#e23b34', '#f7f5ee', '#3a8fd0'][Math.floor(rnd() * 5)]);
      f.panel(a, a + 0.5, 0.5, 1.2, 0.012);
      s.paint(['#d8222a', '#1c4da1', '#f4d43a', '#2f9a54'][Math.floor(rnd() * 4)]);
      f.panel(a + 0.06, a + 0.44, 0.92, 1.13, 0.016);
      s.paint(GOODS[Math.floor(rnd() * GOODS.length)]);
      f.panel(a + 0.12, a + 0.36, 0.58, 0.86, 0.016);
    }
  }

  // The light box over the front.
  s.paint(chain.fascia);
  f.box(c0, c1, 3.1, 4.72, 0, 1.08);
  let v = 3.1 + 0.13 * chain.stripes.length;
  for (const c of chain.stripes) {
    s.paint(c);
    f.box(c0 - 0.01, c1 + 0.01, v - 0.13, v, 0, 1.1, false);
    v -= 0.13;
  }
  s.paint('#fdfdf6', KIND.glow);
  for (let a = c0 + 0.8; a < c1 - 0.6; a += 1.8) f.flat(a, a + 0.35, 3.09, 0.4, 0.6);

  // Tiled terrace with a step, bins, ice-cream chest and gas rack.
  const out = Math.min(1.7, Math.max(0.5, site.d - 2.8));
  s.paint('#b9b4a8', KIND.paving, 0.2, 30);
  f.box(c0, c1, -0.4, 0.16, 0, out, false);
  s.paint('#f2c81e');
  f.panel(c0, c1, 0.09, 0.15, out + 0.005);
  if (out > 1.2) {
    s.paint('#e9ecec');
    f.box(c0 + 0.3, c0 + 1.5, 0.16, 0.95, 0.15, 0.75);
    s.paint(['#d8222a', '#1c72b8'][Math.floor(rnd() * 2)]);
    f.panel(c0 + 0.34, c0 + 1.46, 0.3, 0.8, 0.76);
    if (W > 6) {
      s.paint('#3f8f4a');
      for (const a of [0.3, 0.68, 1.06]) f.box(c1 - a - 0.3, c1 - a, 0.18, 0.7, 0.2, 0.5);
      s.paint('#5b6166');
      f.box(c1 - 1.45, c1 - 0.25, 0.75, 0.8, 0.12, 0.6);
    }
  }
  // Paved forecourt with parking lines.
  const court = Math.max(0, Math.min(site.d - 2.6, 13));
  if (court > out + 0.5) {
    s.paint('#8f8d88', KIND.paving, 0.6, 30);
    s.quad(f.at(c0 - 1, 0.04, court), f.at(c1 + 1, 0.04, court), f.at(c1 + 1, 0.07, out), f.at(c0 - 1, 0.07, out), W + 2, 0, court - out);
    s.paint('#d9d9d2');
    if (court > 5) for (let a = c0; a <= c1 + 0.01; a += 2.6) s.quad(f.at(a, 0.075, 5), f.at(a + 0.1, 0.075, 5), f.at(a + 0.1, 0.085, out + 0.2), f.at(a, 0.085, out + 0.2), 0.1, 0, 3);
  }
  if (H > 6) for (const a of [c0 + 1, c0 + 2.2]) if (a < c1) {
    const p = f.at(a, 0, 0.2);
    ac(s, p[0], p[2], y + 5.1, f.yaw);
  }
}

/** Metres along a wall, and out from it, of a mapped sign. */
export function onto(f: Side, g: Sign): [number, number] {
  const [dx, dz] = [g[0] / 10 - f.x, g[1] / 10 - f.z];
  return [dx * f.dx + dz * f.dz, -dx * f.dz + dz * f.dx];
}

/** The minimarket signs, each with the low building whose wall it hangs on. */
export function martSigns(buildings: Building[], signs: Sign[]): Map<Building, Sign> {
  const out = new Map<Building, Sign>();
  const mine = signs.filter((g) => chainOf(g[6]) && g[4] < 2);
  for (const g of mine) {
    const [x, z] = [g[0] / 10, g[1] / 10];
    let best: Building | null = null;
    let near = 1.5;
    for (const b of buildings) {
      if (b.h > 14 || Math.abs(b.x - x) > 60 || Math.abs(b.z - z) > 60) continue;
      for (let i = 0; i < b.p.length; i += 2) {
        const j = (i + 2) % b.p.length;
        const [ex, ez] = [b.p[j] - b.p[i], b.p[j + 1] - b.p[i + 1]];
        const t = Math.min(1, Math.max(0, ((x - b.p[i]) * ex + (z - b.p[i + 1]) * ez) / (ex * ex + ez * ez || 1)));
        const d = Math.hypot(b.p[i] + ex * t - x, b.p[i + 1] + ez * t - z);
        if (d < near) [near, best] = [d, b];
      }
    }
    if (best && !out.has(best)) out.set(best, g);
  }
  return out;
}
