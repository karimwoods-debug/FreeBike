/**
 * Jakarta's street front: rows of shophouses (ruko), two to six floors on one mapped footprint, divided into
 * units. Each owner has a colour, a shop front and a way of doing the upper floors.
 */
import { mulberry32 } from './route';
import { USE, type Building } from './real-data';
import { KIND } from './real-materials';
import { ac, tank } from './props';
import { awning, blank, clutter, CLOTH, lid, opening, shade, Side, skin, type Hole } from './facade';
import type { Site } from './buildings';
import type { Solid } from './solid';

/** Floor to floor. Mapped signs hang at 3.7 m and every 3.5 m above it, so that is where the bands go. */
const FLOOR = 3.5;
const PALE = ['#efece2', '#e6dfce', '#dfe3e2', '#f3f1ea', '#d9cfba', '#e8d8c2', '#cfd8da', '#dcd6cc', '#e9e2c8'];
const BOLD = ['#c8a03c', '#5f8f8a', '#b5604a', '#7f9cb4', '#8a9a6a', '#a8433a', '#3f5f7c', '#d58a4a', '#56605f'];
const METAL = ['#3a3f42', '#c9cdcd', '#4b3a2e', '#e9e9e4'];
const PANELS = ['#8f979a', '#b8412f', '#2f5d86', '#d9a02e', '#4d5557', '#c7ccca', '#3f7a5a'];

export const size = (p: ArrayLike<number>) => {
  let a = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1];
  return Math.abs(a) / 2;
};

/** A shop or office building on a city street, short of a tower or a hall. */
export function isRuko(b: Building, site: Site) {
  if (!site.city || site.icon || site.d > 34 || b.h >= 24) return false;
  const a = size(b.p);
  if (a > 5000) return false;
  if (([USE.shop, USE.food, USE.office, USE.hotel] as number[]).includes(b.kind)) return true;
  return b.kind === USE.any && ((site.d < 26 && (site.named || a > 45)) || b.h >= 14);
}

type Top = 'windows' | 'strip' | 'balcony' | 'screen';

export function raiseRuko(s: Solid, b: Building, site: Site, far = false) {
  const run = rukoBits(s, b, site, far);
  while (!run.next().done);
}

/** One owner at a time. `far`: the same row without what can't be seen from 130 m away. */
export function* rukoBits(s: Solid, b: Building, site: Site, far = false): Generator<void, void> {
  const id = Math.round(b.x * 7 + b.z * 13);
  const row = mulberry32(id);
  const { y } = site;
  const n = b.p.length / 2;
  const H = Math.max(4.7, b.h);
  const floors = Math.max(1, Math.round((H - 0.9) / FLOOR));
  const base = PALE[Math.floor(row() * PALE.length)];
  const office = b.kind === USE.office || b.kind === USE.hotel;
  const common: Top = office ? (row() < 0.6 ? 'strip' : 'windows') : (['windows', 'windows', 'balcony', 'strip'] as const)[Math.floor(row() * 4)];
  const seed = row();

  const sides: { side: Side; face: number }[] = [];
  let main = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ex, ez] = [b.p[j * 2] - b.p[i * 2], b.p[j * 2 + 1] - b.p[i * 2 + 1]];
    const L = Math.hypot(ex, ez);
    if (L < 0.05) continue;
    const face = (-ez * site.tx + ex * site.tz) / L;
    sides.push({ side: new Side(s, b.p[i * 2], y, b.p[i * 2 + 1], ex / L, ez / L, L), face });
    if (face * Math.min(L, 20) > sides[main].face * Math.min(sides[main].side.L, 20)) main = sides.length - 1;
  }

  // Roof: slab behind a parapet, with tanks and the stair head.
  const parapet = 0.8;
  s.paint('#8b8982', KIND.roof, seed, H);
  lid(s, b.p, y + H - parapet);
  const area = size(b.p);
  for (let k = 0, m = Math.min(3, 1 + Math.floor(area / 160)); k < m; k++) {
    const [u, v] = [(row() - 0.5) * 0.5, (row() - 0.5) * 0.5];
    const c = Math.floor(row() * n) * 2;
    const [x, z] = [b.x + (b.p[c] - b.x) * Math.abs(u), b.z + (b.p[c + 1] - b.z) * Math.abs(v)];
    tank(s, x, y + H - parapet, z, row() < 0.6 ? '#d9772b' : '#2f6fa8');
  }
  if (floors > 1 && area > 60) {
    s.paint(shade(base, 0.85), KIND.wall, seed, 0).box(b.x, y + H - parapet, b.z, 2.6, 2.7, 3, sides[main]?.side.yaw ?? 0);
    s.paint('#7d7c78', KIND.roof).box(b.x, y + H - parapet + 2.7, b.z, 3, 0.15, 3.4, sides[main]?.side.yaw ?? 0);
  }

  for (const [k, { side, face }] of sides.entries()) {
    const front = (k === main || face > 0.55) && side.L > 2.6;
    s.paint('#77736a', KIND.wall, seed, 0);
    side.panel(0, side.L, -6, 0);
    if (front) {
      const units = Math.max(1, Math.round(side.L / 4.4));
      let last = '';
      for (let c = 0; c < units; c++) {
        const [p] = [side.at((c / units) * side.L, 0, 0)];
        const unit = new Side(s, p[0], y, p[2], side.dx, side.dz, side.L / units);
        last = shophouse(unit, { H, floors, base, common, last, id: id + k * 131 + c * 17, site, food: b.kind === USE.food, office, far });
        yield;
      }
      forecourt(side, site, seed);
      continue;
    }
    // Party walls: bare render, a few small windows where one can see them.
    const holes: Hole[] = [];
    const dice = mulberry32(id + 7 + k);
    if (face > -0.35) for (let f = 0; f < floors; f++) for (let a = 1.6; a + 1.4 < side.L; a += 3.4) if (dice() < 0.3) holes.push({ a0: a, a1: a + 0.8, v0: f * FLOOR + 1.5, v1: Math.min(H - 1, f * FLOOR + 2.5), type: 'win', depth: 0.1 });
    s.paint(shade(base, 0.92), seed < 0.25 ? KIND.plaster : KIND.wall, seed, seed < 0.25 ? H : 0);
    side.panel(0, side.L, 0, H);
    for (const h of holes) blank(side, h, '#c9c6bc', '#555555');
    s.paint(shade(base, 0.7), KIND.plaster, seed, 30);
    side.s.quad(side.at(side.L, H - parapet, -0.15), side.at(0, H - parapet, -0.15), side.at(0, H, -0.15), side.at(side.L, H, -0.15), side.L, 0, parapet);
    s.paint(shade(base, 0.8));
    side.box(0, side.L, H - 0.02, H + 0.06, -0.17, 0.04);
    if (!far && side.L > 4) {
      s.paint('#a9a69c');
      side.box(side.L - 0.5, side.L - 0.4, 0, H - 0.2, 0.02, 0.12, false);
    }
  }
}

interface Unit {
  H: number;
  floors: number;
  base: string;
  common: Top;
  last: string;
  id: number;
  site: Site;
  food: boolean;
  office: boolean;
  far: boolean;
}

/** One owner's strip of the front, ground to parapet. Returns its colour. */
function shophouse(f: Side, o: Unit): string {
  const { s, L } = f;
  const { H, floors, far, site } = o;
  const rnd = mulberry32(o.id);
  // Its own dice, as the far version leaves the details out.
  const small = mulberry32(o.id + 1);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const own = rnd();
  const wall = own < 0.42 ? o.base : own < 0.7 ? pick(PALE) : o.last && own < 0.76 ? o.last : pick(BOLD);
  const top: Top = rnd() < 0.62 ? o.common : (['windows', 'strip', 'balcony', 'screen'] as const)[Math.floor(rnd() * 4)];
  const frame = pick(METAL);
  const panel = pick(PANELS);
  const seed = rnd();
  const old = rnd() < 0.25;
  const room = site.d - 2.7;
  const trim = rnd() < 0.7 ? '#e8e5db' : shade(wall, 0.75).getStyle();

  // Ground floor: open shop, shutter, or a glass front in a metal frame.
  const ground = o.office ? 'glass' : (['open', 'open', 'shutter', 'glass', 'glass'] as const)[Math.floor(rnd() * 5)];
  const holes: Hole[] = [{ a0: 0.24, a1: L - 0.24, v0: 0.14, v1: 2.92, type: ground === 'shutter' ? 'shutter' : 'shop', depth: ground === 'shutter' ? 0.18 : 2.6 }];
  const paint = () => s.paint(wall, old ? KIND.plaster : KIND.wall, seed, old ? H : 0);
  skin(f, H, far ? [] : holes, paint, []);
  for (const h of holes) {
    if (far) blank(f, h, trim, '#555555');
    else opening(f, h, { trim, wood: '#6b5a48', wall, rnd: small, food: o.food });
  }
  if (ground === 'glass' && !far) {
    s.paint(frame);
    for (let k = 0, m = Math.max(2, Math.round(L / 1.3)); k <= m; k++) {
      const a = 0.24 + (k / m) * (L - 0.48);
      f.box(a - 0.03, a + 0.03, 0.14, 2.92, -0.1, -0.03, false);
    }
    f.box(0.24, L - 0.24, 2.2, 2.27, -0.1, -0.03);
    f.box(0.24, L - 0.24, 0.14, 0.24, -0.1, -0.03);
  }
  // Piers between owners, and the board where the name goes.
  s.paint(shade(trim, 0.94), KIND.wall, seed, 0);
  for (const a of [0, L - 0.2]) f.box(a, a + 0.2, 0, H - 0.05, 0, 0.16, false);
  s.paint(ground === 'glass' ? panel : shade(wall, 0.82));
  f.box(0.2, L - 0.2, 3.1, 4.28, 0, 0.2);

  for (let k = 1; k < floors; k++) {
    const v = k * FLOOR + 0.8; // floor level of this storey
    const [v0, v1] = [v + 0.45, Math.min(v + 2.25, H - 1)];
    if (v1 - v0 < 0.8) break;
    if (k > 1) {
      s.paint(shade(trim, 0.9));
      f.box(0.2, L - 0.2, v - 0.16, v, 0, 0.12);
    }
    const [a0, a1] = [0.55, L - 0.55];
    if (top === 'strip') {
      glazing(f, 0.36, L - 0.36, v0 - 0.15, v1 + 0.1, Math.max(2, Math.round(L / 1.1)), '#dfe5e4', frame, small, far);
    } else if (top === 'balcony' && a1 - a0 > 1.8) {
      const out = 0.85;
      glazing(f, a0, a1, v + 0.1, v1, 3, frame, frame, small, far);
      s.paint(shade(trim, 0.85));
      f.box(0.2, L - 0.2, v - 0.14, v, 0, out);
      s.paint(shade(wall, 0.35));
      f.flat(0.22, L - 0.22, v - 0.145, 0, out - 0.02);
      if (seed < 0.5) {
        paint();
        f.box(0.2, L - 0.2, v, v + 0.75, out - 0.12, out);
        s.paint(trim);
        f.box(0.2, L - 0.2, v + 0.75, v + 0.81, out - 0.15, out + 0.03);
      } else {
        s.paint(frame);
        f.box(0.2, L - 0.2, v + 0.88, v + 0.94, out - 0.07, out);
        if (!far) for (let a = 0.24; a < L - 0.2; a += 0.17) f.panel(a, a + 0.03, v, v + 0.88, out - 0.03);
      }
      if (!far && small() < 0.35) for (let a = 0.6; a < L - 1; a += 0.5 + small() * 0.3) {
        s.paint(CLOTH[Math.floor(small() * CLOTH.length)]);
        f.panel(a, a + 0.4, v + 0.3, v + 0.86, out + 0.02);
      }
    } else if (top === 'screen') {
      // Metal screen hung in front of the old windows.
      s.paint(panel, KIND.louvre, seed);
      f.box(0.5, L - 0.5, v0 - 0.35, v1 + 0.25, 0.1, 0.3);
      s.paint(frame);
      for (const a of [0.42, L - 0.5]) f.box(a, a + 0.08, v0 - 0.4, v1 + 0.3, 0.02, 0.34, false);
      f.box(0.42, L - 0.42, v1 + 0.25, v1 + 0.32, 0.02, 0.34);
    } else {
      const m = L > 3.6 ? 2 : 1;
      for (let c = 0; c < m; c++) {
        const [p, q] = [a0 + (c / m) * (a1 - a0) + 0.1, a0 + ((c + 1) / m) * (a1 - a0) - 0.1];
        glazing(f, p, q, v0, v1, 2, '#e9e7df', frame, small, far, seed < 0.45 ? Math.floor(seed * 8) : 9);
        // Concrete hood against sun and rain.
        if (seed > 0.3) {
          s.paint(shade(trim, 0.9));
          f.box(p - 0.12, q + 0.12, v1 + 0.08, v1 + 0.16, 0, 0.42);
        }
      }
    }
    if (rnd() < 0.55 && top !== 'screen') ac(s, ...flatAt(f, 0.8 + rnd() * (L - 1.6), top === 'balcony' ? 0.3 : 0.24), f.y + v - (top === 'balcony' ? -1.75 : 0.42), f.yaw);
  }

  // Parapet: some owners raised theirs, some set a strip of tiles on it.
  const extra = floors > 1 && rnd() < 0.3 ? 0.45 + rnd() * 0.5 : 0;
  paint();
  if (extra) {
    f.panel(0, L, H, H + extra);
    for (const [p, q] of [[0, 1], [1, 0]]) s.quad(f.at(p ? L : 0, H, q ? 0 : -0.15), f.at(p ? L : 0, H, q ? -0.15 : 0), f.at(p ? L : 0, H + extra, q ? -0.15 : 0), f.at(p ? L : 0, H + extra, q ? 0 : -0.15), 0.15, 0, extra);
  }
  s.paint(shade(wall, 0.7), KIND.plaster, seed, 30);
  s.quad(f.at(L, H - 0.8, -0.15), f.at(0, H - 0.8, -0.15), f.at(0, H + extra, -0.15), f.at(L, H + extra, -0.15), L, 0, 0.8 + extra);
  s.paint(shade(trim, 0.9));
  f.box(0, L, H + extra - 0.02, H + extra + 0.08, -0.18, 0.1);
  if (!extra && rnd() < 0.2) {
    s.paint('#9a5038', KIND.clay, seed);
    s.quad(f.at(0, H - 0.65, 0.75), f.at(L, H - 0.65, 0.75), f.at(L, H - 0.15, 0.02), f.at(0, H - 0.15, 0.02), L, 0, 0.9);
    s.paint(shade(trim, 0.34));
    s.quad(f.at(0, H - 0.7, 0.75), f.at(L, H - 0.7, 0.75), f.at(L, H - 0.2, 0.02), f.at(0, H - 0.2, 0.02), 1, 0, 1);
  }

  if (ground !== 'glass' && room > 0.9 && rnd() < 0.7) awning(f, 0.1, L - 0.1, Math.min(room, 1.3 + rnd() * 0.9), room, pick(CLOTH), '#5b6166', rnd, far);
  if (!far && ground !== 'glass' && room > 1.4) clutter(f, 0.2, L - 0.2, Math.min(room - 0.3, 1.6), small);
  return wall;
}

const flatAt = (f: Side, a: number, out: number): [number, number] => {
  const p = f.at(a, 0, out);
  return [p[0], p[2]];
};

/** Window with mullions, set into a frame that stands proud of the wall. */
function glazing(f: Side, a0: number, a1: number, v0: number, v1: number, bays: number, edge: string, frame: string, rnd: () => number, far: boolean, grille = 9) {
  const { s } = f;
  if (far) {
    s.paint(edge);
    f.panel(a0 - 0.07, a1 + 0.07, v0 - 0.07, v1 + 0.07, 0.03);
    s.paint('#2b3235');
    return f.panel(a0, a1, v0, v1, 0.06);
  }
  for (let k = 0; k < bays; k++) {
    s.paint('#ffffff', KIND.pane, rnd() * 0.75, grille);
    f.panel(a0 + (k / bays) * (a1 - a0), a0 + ((k + 1) / bays) * (a1 - a0), v0, v1, 0.02);
  }
  s.paint(edge);
  for (const [p, q] of [[a0 - 0.07, a0], [a1, a1 + 0.07]]) f.box(p, q, v0 - 0.07, v1 + 0.07, 0, 0.12, false);
  f.box(a0, a1, v1, v1 + 0.07, 0, 0.12);
  f.box(a0 - 0.1, a1 + 0.1, v0 - 0.1, v0, 0, 0.17);
  s.paint(frame);
  for (let k = 1; k < bays; k++) {
    const a = a0 + (k / bays) * (a1 - a0);
    f.box(a - 0.025, a + 0.025, v0, v1, 0.02, 0.07, false);
  }
  if (v1 - v0 > 1.5) f.box(a0, a1, v1 - 0.5, v1 - 0.45, 0.02, 0.06, false);
}

/** Paving from the wall to the pavement. */
function forecourt(f: Side, site: Site, seed: number) {
  const { s, L } = f;
  const out = Math.max(0.6, Math.min(site.d - 2.7, 13));
  s.paint(['#8f8b82', '#7f7b74', '#96918a', '#9c7a6c'][Math.floor(seed * 4)], KIND.paving, seed, 30);
  s.quad(f.at(-0.3, 0.05, out), f.at(L + 0.3, 0.05, out), f.at(L + 0.3, 0.1, 0), f.at(-0.3, 0.1, 0), L + 0.6, 0, out);
  s.paint('#5f5b54');
  s.quad(f.at(-0.3, -0.5, out), f.at(L + 0.3, -0.5, out), f.at(L + 0.3, 0.05, out), f.at(-0.3, 0.05, out), L, 0, 0.5);
}
