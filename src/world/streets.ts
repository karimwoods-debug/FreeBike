/** The real side streets, rivers and flyovers around a road, draped over the land. */
import * as THREE from 'three';
import { KIND } from './real-materials';
import type { Extra } from './real-data';
import type { RealLand } from './real';
import type { Solid } from './solid';

interface Way {
  half: number;
  x: number[];
  z: number[];
  /** Tiny lift per street, so crossing streets do not flicker. */
  lift: number;
}

const CELL = 60;
const STEP = 8;

/** Evenly spaced points along a map line given in half metres. */
function trace(v: number[], from: number, step: number): { x: number[]; z: number[] } {
  const x = [v[from] / 2];
  const z = [v[from + 1] / 2];
  for (let i = from + 2; i < v.length; i += 2) {
    const [a, b] = [x[x.length - 1], z[z.length - 1]];
    const [c, d] = [v[i] / 2, v[i + 1] / 2];
    const n = Math.max(1, Math.round(Math.hypot(c - a, d - b) / step));
    for (let k = 1; k <= n; k++) {
      x.push(a + ((c - a) * k) / n);
      z.push(b + ((d - b) * k) / n);
    }
  }
  return { x, z };
}

function across(w: { x: number[]; z: number[] }, i: number): [number, number] {
  const [a, b] = [Math.max(0, i - 1), Math.min(w.x.length - 1, i + 1)];
  const [dx, dz] = [w.x[b] - w.x[a], w.z[b] - w.z[a]];
  const n = Math.hypot(dx, dz) || 1;
  return [dz / n, -dx / n];
}

export class Streets {
  private ways: Way[];
  private rivers: Way[];
  private wet = new Map<number, [Way, number][]>();
  private parts = new Map<string, [Way, number][]>();
  private flow = new Map<string, [Way, number][]>();

  constructor(private land: RealLand, private extra: Extra) {
    this.rivers = extra.water.map((v) => ({ half: v[0] / 4, lift: 0, ...trace(v, 1, 12) }));
    for (const w of this.rivers) for (let i = 0; i < w.x.length; i++) {
      const k = this.key(w.x[i], w.z[i]);
      const c = this.wet.get(k);
      if (c) c.push([w, i]);
      else this.wet.set(k, [[w, i]]);
      land.claim(w.x[i], w.z[i], w.half + 4);
    }
    // Finer steps close to the main road, where the street climbs over the kerb.
    this.ways = extra.streets.map((v, n) => ({ half: v[0] / 4, lift: (n % 7) * 0.011, ...trace(v, 1, STEP) }));
    for (const w of this.ways) {
      const [x, z]: number[][] = [[w.x[0]], [w.z[0]]];
      for (let i = 1; i < w.x.length; i++) {
        const m = land.road((w.x[i] + w.x[i - 1]) / 2, (w.z[i] + w.z[i - 1]) / 2);
        const n = m.d < m.w + 14 ? 4 : 1;
        for (let k = 1; k <= n; k++) {
          x.push(w.x[i - 1] + ((w.x[i] - w.x[i - 1]) * k) / n);
          z.push(w.z[i - 1] + ((w.z[i] - w.z[i - 1]) * k) / n);
        }
      }
      w.x = x;
      w.z = z;
      for (let i = 0; i < x.length; i++) land.claim(x[i], z[i], w.half);
    }
  }

  /** Calls back with every point of a side street, and half its width. */
  each(f: (x: number, z: number, half: number) => void) {
    for (const w of this.ways) for (let i = 0; i < w.x.length; i++) f(w.x[i], w.z[i], w.half);
  }

  private key(x: number, z: number) {
    return (Math.floor(x / CELL) + 3000) * 6000 + Math.floor(z / CELL) + 3000;
  }

  /** How deep the ground is cut by a river here. */
  bed(x: number, z: number): number {
    if (!this.wet) return 0;
    let cut = 0;
    for (let a = -CELL; a <= CELL; a += CELL)
      for (let b = -CELL; b <= CELL; b += CELL)
        for (const [w, i] of this.wet.get(this.key(x + a, z + b)) ?? []) {
          const d = Math.hypot(w.x[i] - x, w.z[i] - z);
          cut = Math.max(cut, 4.2 * (1 - THREE.MathUtils.smoothstep(d, w.half + 2, w.half + 13)));
        }
    return cut;
  }

  /** Sorts everything into blocks; returns their names. */
  blocks(size: number): Iterable<string> {
    const sort = (list: Way[], into: Map<string, [Way, number][]>) => {
      for (const w of list) for (let i = 0; i + 1 < w.x.length; i++) {
        const k = `${Math.floor(w.x[i] / size)},${Math.floor(w.z[i] / size)}`;
        const c = into.get(k);
        if (c) c.push([w, i]);
        else into.set(k, [[w, i]]);
      }
    };
    sort(this.ways, this.parts);
    sort(this.rivers, this.flow);
    return new Set([...this.parts.keys(), ...this.flow.keys()]);
  }

  /**
   * Street level: just under the main road on it, on its kerb and pavement where it meets it, then
   * down to the land. Measured from the road's own height there, not the land's, which is eased
   * between bends and can be most of a metre off beside the road.
   */
  top(x: number, z: number, lift: number): number {
    const land = this.land.level(x, z) + 0.16 + lift;
    const r = this.land.road(x, z);
    if (r.d > r.w + 12) return land;
    // The pavement as the road draws it (see RealLand.surface): kerb top, then down to the verge.
    const town = r.w > 7.5;
    const kerb = town ? 0.2 : 0.1;
    const o = r.d - r.w;
    const walk = o < 0.3 ? kerb : kerb + ((town ? kerb : -0.35) - kerb) * Math.min(1, (o - 0.3) / 2.6);
    const y = r.top + (o < -0.3 ? -0.12 : walk + 0.03) + lift;
    return y + (land - y) * THREE.MathUtils.smoothstep(o, 2.9, 10);
  }

  paint(s: Solid, key: string) {
    const strip = (w: Way, i: number, half: number, y: (x: number, z: number) => number) => {
      const row = (k: number) => {
        const [nx, nz] = across(w, k);
        return [half, 0, -half].map((o) => {
          const [x, z] = [w.x[k] + nx * o, w.z[k] + nz * o];
          return [x, y(x, z), z];
        });
      };
      const [p, q] = [row(i), row(i + 1)];
      const v0 = i * STEP;
      for (const c of [0, 1]) {
        const [u0, u1] = [(1 - c) * half, -c * half];
        s.tri(p[c], q[c], q[c + 1], [u0, v0, u0, v0 + STEP, u1, v0 + STEP]);
        s.tri(p[c], q[c + 1], p[c + 1], [u0, v0, u1, v0 + STEP, u1, v0]);
      }
    };
    for (const [w, i] of this.parts.get(key) ?? []) {
      s.paint('#ffffff', KIND.street, 0.5, w.half);
      strip(w, i, w.half, (x, z) => this.top(x, z, w.lift));
    }
    for (const [w, i] of this.flow.get(key) ?? []) {
      s.paint(this.land.city ? '#5d5a44' : '#6b7560', KIND.water);
      strip(w, i, w.half + 6, (x, z) => this.land.level(x, z) - 3.2);
    }
  }

  /** Flyovers and the light railway, on piers. */
  decks(s: Solid) {
    for (const [lev, wide, ...v] of this.extra.decks) {
      const w = trace(v, 0, 14);
      const n = w.x.length;
      const rail = lev === 2 && wide === 2;
      const half = rail ? 4.4 : wide / 2 + 0.6;
      const H = 6.2 + (lev - 1) * 5.6;
      const ramp = Math.min((n - 1) * 0.45, 9);
      const y = w.x.map((_, i) => {
        const r = this.land.road(w.x[i], w.z[i]);
        const t = rail ? 1 : THREE.MathUtils.smoothstep(Math.min(i, n - 1 - i), 0, ramp);
        const over = r.d === Infinity ? 0 : 6.2 * (1 - THREE.MathUtils.smoothstep(r.d, r.w + 6, r.w + 60));
        return this.land.level(w.x[i], w.z[i]) + Math.max(H * t, over) + 0.3;
      });
      const at = (i: number, o: number, up: number) => {
        const [nx, nz] = across(w, i);
        return [w.x[i] + nx * o, y[i] + up, w.z[i] + nz * o];
      };
      for (let i = 0; i + 1 < n; i++) {
        const side = (o0: number, u0: number, o1: number, u1: number) => s.quad(at(i, o0, u0), at(i + 1, o0, u0), at(i + 1, o1, u1), at(i, o1, u1), 14, 0, 1);
        s.paint('#ffffff', KIND.street, 0.5, half);
        s.tri(at(i, half, 0), at(i + 1, half, 0), at(i + 1, -half, 0), [half, i * 14, half, i * 14 + 14, -half, i * 14 + 14]);
        s.tri(at(i, half, 0), at(i + 1, -half, 0), at(i, -half, 0), [half, i * 14, -half, i * 14 + 14, -half, i * 14]);
        s.paint('#b3aea4', KIND.roof, 0.4);
        side(half + 0.3, 0.9, half, 0.9);
        side(-half, 0.9, -half - 0.3, 0.9);
        side(half, 0.9, half, 0);
        side(-half, 0, -half, 0.9);
        side(half * 0.55, -1.7, half + 0.3, 0.9);
        side(-half - 0.3, 0.9, -half * 0.55, -1.7);
        side(-half * 0.55, -1.7, half * 0.55, -1.7);
        const ground = this.land.level(w.x[i], w.z[i]);
        const r = this.land.road(w.x[i], w.z[i]);
        if (i % 2 === 0 && y[i] - ground > 4 && (r.d > r.w + 1.5 || r.d < 0.8)) {
          const h = y[i] - 1.7 - ground;
          s.add(new THREE.CylinderGeometry(0.9, 0.9, h + 1, 10, 1, true), new THREE.Matrix4().makeTranslation(w.x[i], ground + h / 2 - 0.5, w.z[i]));
        }
      }
    }
  }
}
