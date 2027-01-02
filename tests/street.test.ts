// @ts-expect-error tests run in Node; the app's types do not include it
import { readFileSync } from 'node:fs';
// @ts-expect-error same
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseReal } from '../src/world/real-data';
import { Route, ROUTES } from '../src/world/route';
import { RealLand } from '../src/world/real';
import type { RealStyle } from '../src/world/real-materials';

const def = ROUTES.find((r) => r.name === 'Cisarua street test')!;
const [from, to] = def.real!.part!;
const route = new Route(def);
const z = gunzipSync(readFileSync('src/real/puncak.bin'));
const data = parseReal(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
const l = route.line!;
const style = { ultra: false, solid: new THREE.MeshBasicMaterial() } as unknown as RealStyle;
// Private parts are reached on purpose: these check what the rider sees from the saddle.
const land = new RealLand(route, data, style, () => 0) as unknown as {
  road: RealLand['road'];
  block(list: typeof data.buildings): THREE.Mesh | null;
  streets: { ways: { x: number[]; z: number[]; lift: number }[]; top(x: number, z: number, lift: number): number };
};

/** Measured the slow way: square to the road, between any two samples near `i`. */
function square(x: number, zz: number, i: number) {
  let [best, k, t] = [Infinity, 0, 0];
  for (let j = Math.max(0, i - 40); j < Math.min(l.n - 1, i + 40); j++) {
    const [dx, dz] = [l.x[j + 1] - l.x[j], l.z[j + 1] - l.z[j]];
    const u = Math.max(0, Math.min(1, ((x - l.x[j]) * dx + (zz - l.z[j]) * dz) / (dx * dx + dz * dz)));
    const d = Math.hypot(x - l.x[j] - dx * u, zz - l.z[j] - dz * u);
    if (d < best) [best, k, t] = [d, j, u];
  }
  return { edge: best - (l.w[k] + (l.w[k + 1] - l.w[k]) * t), y: l.y[k] + (l.y[k + 1] - l.y[k]) * t };
}

describe('Cisarua street test', () => {
  it('measures the way to the road square to it', () => {
    for (let i = from >> 1; i < to >> 1; i += 7) {
      for (const off of [-11, -7.3, 4.6, 9.9]) {
        const [x, zz] = [l.x[i] + l.lx[i] * off + 0.7, l.z[i] + l.lz[i] * off - 0.4];
        const r = land.road(x, zz);
        const q = square(x, zz, r.i);
        expect(Math.abs(r.d - r.w - q.edge)).toBeLessThan(0.02);
        expect(Math.abs(r.top - q.y)).toBeLessThan(0.02);
      }
    }
  });

  it('keeps walls, gates, awnings and porches off the road', () => {
    let n = 0;
    for (const b of data.buildings) {
      const r = land.road(b.x, b.z);
      if (r.d > 60 || r.i * 2 < from || r.i * 2 > to) continue;
      const m = land.block([b]);
      if (!m) continue;
      n++;
      const p = m.geometry.getAttribute('position').array;
      for (let k = 0; k < p.length; k += 3) {
        const q = square(p[k], p[k + 2], r.i);
        const up = p[k + 1] - q.y;
        // Under the road surface is hidden; tree tops may lean over the kerb.
        if (up > 0.15 && up < 5) expect(q.edge, `house at ${b.x.toFixed(0)}, ${b.z.toFixed(0)}`).toBeGreaterThan(0);
      }
    }
    expect(n).toBeGreaterThan(150);
  });

  it('meets side streets with the kerb, without a step', () => {
    let n = 0;
    for (const w of land.streets.ways)
      for (let k = 0; k < w.x.length; k++) {
        const r = land.road(w.x[k], w.z[k]);
        if (r.d > r.w + 4 || r.i * 2 < from || r.i * 2 > to) continue;
        const q = square(w.x[k], w.z[k], r.i);
        const town = r.w > 7.5;
        const kerb = town ? 0.2 : 0.1;
        // The pavement as the road draws it.
        const walk = q.edge < 0.3 ? kerb : kerb + ((town ? kerb : -0.35) - kerb) * Math.min(1, (q.edge - 0.3) / 2.6);
        const y = land.streets.top(w.x[k], w.z[k], w.lift) - q.y;
        if (q.edge < -0.35) expect(y).toBeLessThan(0); // under the main road
        else if (q.edge > 0.05) {
          expect(y - walk).toBeGreaterThan(0);
          expect(y - walk).toBeLessThan(0.15);
        }
        n++;
      }
    expect(n).toBeGreaterThan(40);
  });
});
