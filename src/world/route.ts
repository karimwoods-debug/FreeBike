/**
 * Procedurally generated closed-loop route. All geometry is derived from a
 * seed so the same world is produced every time with zero asset downloads.
 */
import type { ThemeId } from './theme';
import { decodeLine, lapOf, type RealFile, type RealLine } from './line';
import puncak from '../real/puncak.json';
import jakarta from '../real/jakarta.json';

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RoutePoint {
  x: number;
  y: number;
  z: number;
}

export type UltraMood = 'lake' | 'forest' | 'alpine' | 'critter' | 'puncak' | 'jakarta' | 'cisarua';
export type RealId = 'puncak' | 'jakarta';

export interface RouteDef {
  name: string;
  seed: number;
  radius: number; // rough loop radius in metres
  hilliness: number; // multiplier on elevation amplitude
  theme?: ThemeId;
  description?: string;
  /** Look of the Ultra version (src/ultra/moods.ts). Without one, Ultra rides use High scenery. */
  ultra?: UltraMood;
  /** A real road, there and back, instead of a made-up loop. */
  real?: {
    id: RealId;
    file: RealFile;
    start: string;
    /** Only this stretch of the road, from and to in metres. */
    part?: [number, number];
    /** Where the detailed houses stand (src/world/facade.ts). */
    fine?: [number, number];
    /** Detailed houses all the way, in Ultra only. */
    fineUltra?: boolean;
  };
}

export const ROUTES: RouteDef[] = [
  { name: 'Lakeside Loop', seed: 7, radius: 900, hilliness: 0.6, ultra: 'lake' },
  { name: 'Pine Ridge Circuit', seed: 21, radius: 1300, hilliness: 1.0, ultra: 'forest' },
  { name: 'Alpine Grinder', seed: 99, radius: 1600, hilliness: 1.5, ultra: 'alpine' },
  {
    name: 'Critter Valley',
    seed: 151,
    radius: 1000,
    hilliness: 0.7,
    theme: 'critter',
    ultra: 'critter',
    description: 'Bright meadows full of friendly creatures. Ride close to befriend them!',
  },
  {
    name: 'Ciawi – Puncak Pass',
    seed: 611,
    radius: 9000,
    hilliness: 1,
    theme: 'puncak',
    ultra: 'puncak',
    description: 'The real Jalan Raya Puncak: 24 km up through Cisarua and the tea fields to the pass, then all the way back down.',
    real: { id: 'puncak', file: puncak as unknown as RealFile, start: 'Ciawi', fineUltra: true },
  },
  {
    name: 'Cinere – Monas',
    seed: 62,
    radius: 9000,
    hilliness: 0,
    theme: 'jakarta',
    ultra: 'jakarta',
    description: 'The real way into town: Fatmawati under the MRT, Blok M, Sudirman, Bundaran HI and Thamrin to Monas, and back.',
    real: { id: 'jakarta', file: jakarta as unknown as RealFile, start: 'Cinere', fineUltra: true },
  },
  {
    name: 'Cisarua street test',
    seed: 613,
    radius: 9000,
    hilliness: 1,
    theme: 'puncak',
    ultra: 'cisarua',
    description: 'A trial of new, detailed houses: 300 m of them in the middle, with the old kind before and after to compare.',
    real: { id: 'puncak', file: puncak as unknown as RealFile, start: 'Cisarua', part: [11100, 12000], fine: [11400, 11700] },
  },
];

/** Places to set off from; a short stretch has none of its own. */
export const stopsOf = (r: NonNullable<RouteDef['real']>) => (r.part ? [] : r.file.stops);

const lines = new Map<RealId, RealLine>();

export class Route {
  /** Sample spacing along the road, metres. */
  readonly step = 2;
  readonly xs!: Float32Array;
  readonly ys!: Float32Array;
  readonly zs!: Float32Array;
  readonly length: number;
  readonly count: number;
  readonly minY: number;
  readonly maxY: number;
  /** Real roads: the road itself, one way, and how far along it each sample of the lap is. */
  readonly line?: RealLine;
  private along?: Float32Array;

  constructor(readonly def: RouteDef) {
    if (def.real) {
      const { id, file } = def.real;
      if (!lines.has(id)) lines.set(id, decodeLine(file));
      const line = (this.line = lines.get(id)!);
      const lap = lapOf(line, def.real.part);
      const n = lap.x.length;
      const cum = [0];
      for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(lap.x[i % n] - lap.x[i - 1], lap.z[i % n] - lap.z[i - 1]));
      this.count = Math.floor(cum[n] / this.step);
      this.length = this.count * this.step;
      const scale = cum[n] / this.length;
      const [xs, ys, zs, along] = [0, 0, 0, 0].map(() => new Float32Array(this.count));
      let j = 0;
      for (let i = 0; i < this.count; i++) {
        const d = i * this.step * scale;
        while (j < n - 1 && cum[j + 1] < d) j++;
        const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
        const k = (j + 1) % n;
        xs[i] = lap.x[j] + (lap.x[k] - lap.x[j]) * f;
        ys[i] = lap.y[j] + (lap.y[k] - lap.y[j]) * f;
        zs[i] = lap.z[j] + (lap.z[k] - lap.z[j]) * f;
        along[i] = lap.at[j] + (lap.at[k] - lap.at[j]) * f;
      }
      Object.assign(this, { xs, ys, zs, along });
      this.minY = ys.reduce((a, b) => Math.min(a, b));
      this.maxY = ys.reduce((a, b) => Math.max(a, b));
      return;
    }
    const rnd = mulberry32(def.seed);
    const ph = Array.from({ length: 8 }, () => rnd() * Math.PI * 2);
    const amp = [0.22 + rnd() * 0.1, 0.1 + rnd() * 0.08, 0.04 + rnd() * 0.04];

    // 1. Dense polar curve -> arc-length table.
    const N = 4000;
    const px: number[] = [];
    const pz: number[] = [];
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2;
      const r =
        def.radius *
        (1 + amp[0] * Math.sin(2 * t + ph[0]) + amp[1] * Math.sin(3 * t + ph[1]) + amp[2] * Math.sin(5 * t + ph[2]));
      px.push(Math.cos(t) * r);
      pz.push(Math.sin(t) * r);
    }
    const cum = [0];
    for (let i = 1; i <= N; i++) cum.push(cum[i - 1] + Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]));
    const total = cum[N];

    // 2. Resample at uniform spacing.
    this.count = Math.floor(total / this.step);
    this.length = this.count * this.step;
    this.xs = new Float32Array(this.count);
    this.ys = new Float32Array(this.count);
    this.zs = new Float32Array(this.count);
    let j = 0;
    const scale = total / this.length;
    for (let i = 0; i < this.count; i++) {
      const d = i * this.step * scale;
      while (j < N - 1 && cum[j + 1] < d) j++;
      const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
      this.xs[i] = px[j] + (px[j + 1] - px[j]) * f;
      this.zs[i] = pz[j] + (pz[j + 1] - pz[j]) * f;
    }

    // 3. Periodic elevation profile (loop closes because every term is periodic).
    //    Each harmonic is scaled so its max gradient stays sensible.
    const L = this.length;
    const harmonics = [1, 2, 3, 5, 8];
    const maxGradeEach = [0.025, 0.025, 0.02, 0.015, 0.012].map((g) => g * def.hilliness);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const s = (i * this.step) / L;
      let y = 0;
      for (let k = 0; k < harmonics.length; k++) {
        const n = harmonics[k];
        const a = (maxGradeEach[k] * L) / (2 * Math.PI * n);
        y += a * Math.sin(2 * Math.PI * n * s + ph[3 + k]);
      }
      this.ys[i] = y;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    // Lift so the lowest point is at 20 m.
    for (let i = 0; i < this.count; i++) this.ys[i] += 20 - minY;
    this.minY = 20;
    this.maxY = maxY - minY + 20;
  }

  private idx(i: number) {
    return ((i % this.count) + this.count) % this.count;
  }

  wrap(d: number): number {
    return ((d % this.length) + this.length) % this.length;
  }

  /** Position on the centre line at distance d (wraps around). */
  pointAt(d: number, out: RoutePoint = { x: 0, y: 0, z: 0 }): RoutePoint {
    const f = this.wrap(d) / this.step;
    const i = Math.floor(f);
    const t = f - i;
    const a = this.idx(i);
    const b = this.idx(i + 1);
    out.x = this.xs[a] + (this.xs[b] - this.xs[a]) * t;
    out.y = this.ys[a] + (this.ys[b] - this.ys[a]) * t;
    out.z = this.zs[a] + (this.zs[b] - this.zs[a]) * t;
    return out;
  }

  /** Real roads: metres from the start along the road, and whether we are riding back. */
  place(d: number): { at: number; back: boolean } {
    const i = Math.floor(this.wrap(d) / this.step) % this.count;
    return { at: this.along?.[i] ?? i * this.step, back: i * this.step > this.length / 2 };
  }

  /** Lap distance at which a place on the way out is reached. */
  reach(at: number): number {
    let lo = 0;
    let hi = this.count >> 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.along![mid] < at) lo = mid + 1;
      else hi = mid;
    }
    return lo * this.step;
  }

  heightAt(d: number): number {
    return this.pointAt(d).y;
  }

  /** Heading angle (radians, atan2 of x/z direction) at distance d. */
  headingAt(d: number): number {
    const a = this.pointAt(d - 3);
    const b = this.pointAt(d + 3);
    return Math.atan2(b.x - a.x, b.z - a.z);
  }

  /** Smoothed grade in percent at distance d. */
  gradeAt(d: number): number {
    const span = 10;
    return ((this.heightAt(d + span) - this.heightAt(d - span)) / (2 * span)) * 100;
  }

  /** Total climbing on one lap, metres. */
  totalAscent(): number {
    let g = 0;
    for (let i = 0; i < this.count; i++) {
      const dy = this.ys[this.idx(i + 1)] - this.ys[i];
      if (dy > 0) g += dy;
    }
    return g;
  }

  /** Distance of the highest point (for the KOM banner). */
  summitDistance(): number {
    let best = 0;
    for (let i = 1; i < this.count; i++) if (this.ys[i] > this.ys[best]) best = i;
    return best * this.step;
  }
}
