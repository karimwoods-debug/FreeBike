import { describe, expect, it } from 'vitest';
// @ts-expect-error tests run in Node; the app's types do not include it
import { readFileSync } from 'node:fs';
// @ts-expect-error see above
import { gunzipSync } from 'node:zlib';
import { fits, raiseFine, rectAround } from '../src/world/facade';
import type { Site } from '../src/world/buildings';
import { parseReal, type Building } from '../src/world/real-data';
import { Route, ROUTES, stopsOf } from '../src/world/route';
import { Solid } from '../src/world/solid';

const def = ROUTES.find((r) => r.real?.fine)!;
const route = new Route(def);
const z = gunzipSync(readFileSync('src/real/puncak.bin'));
const data = parseReal(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
const l = route.line!;
const [from, to] = def.real!.fine!;
/** Every building the stretch rebuilds, with a stand-in for its site. */
const homes: [Building, Site][] = [];
for (const b of data.buildings) {
  let [d, i] = [Infinity, 0];
  for (let k = from >> 1; k < to >> 1; k += 2) {
    const e = Math.hypot(l.x[k] - b.x, l.z[k] - b.z);
    if (e < d) [d, i] = [e, k];
  }
  const site = { y: 100, d: d - 12, tx: (l.x[i] - b.x) / d, tz: (l.z[i] - b.z) / d, city: false, named: b.x % 2 > 1 };
  if (d < 50 && fits(b, site)) homes.push([b, site]);
}

describe('detailed street houses', () => {
  it('stand on their footprints, whole and finite, near and far', () => {
    expect(homes.length).toBeGreaterThan(25);
    for (const [b, site] of homes) {
      const [near, far] = [new Solid(), new Solid()];
      raiseFine(near, b, site);
      raiseFine(far, b, site, true);
      for (const s of [near, far]) {
        expect(s.pos.every(Number.isFinite) && s.nor.every(Number.isFinite) && s.uv.every(Number.isFinite)).toBe(true);
        expect(s.f.length).toBe(s.pos.length);
        let reach = 0;
        for (let i = 0; i < b.p.length; i += 2) reach = Math.max(reach, Math.hypot(b.p[i] - b.x, b.p[i + 1] - b.z));
        for (let i = 0; i < s.pos.length; i += 3) expect(Math.hypot(s.pos[i] - b.x, s.pos[i + 2] - b.z)).toBeLessThan(reach * 1.5 + 18);
      }
      expect(far.pos.length).toBeLessThan(near.pos.length);
      expect(near.pos.length / 9).toBeLessThan(20000);
      // Same outline: swapping one for the other must not jump.
      const top = (s: Solid) => s.pos.reduce((m, v, i) => (i % 3 === 1 ? Math.max(m, v) : m), 0);
      expect(Math.abs(top(near) - top(far))).toBeLessThan(0.05);
    }
  });
  it('are sound all along the pass road, which has them in Ultra', () => {
    expect(ROUTES.filter((r) => r.real?.fineUltra).map((r) => r.name)).toEqual(['Ciawi – Puncak Pass', 'Cinere – Monas']);
    let n = 0;
    for (const b of data.buildings) {
      const site = { y: 100, d: 9, tx: 1, tz: 0, city: false, named: b.x % 2 > 1 };
      if (!fits(b, site) || Math.round(b.x) % 5) continue;
      const s = new Solid();
      raiseFine(s, b, site, true);
      if (s.pos.length < 300 || !s.pos.every(Number.isFinite) || !s.nor.every(Number.isFinite)) throw new Error(`house at ${b.x}, ${b.z}`);
      n++;
    }
    expect(n).toBeGreaterThan(500);
  });
  it('finds the rectangle around a turned footprint, wound the same way', () => {
    const c = Math.SQRT1_2;
    const p = [[0, 0], [8, 0], [8, 4], [0, 4]].flatMap(([a, b]) => [a * c - b * c, a * c + b * c]);
    for (const q of [p, [3, 2, 1, 0].flatMap((k) => [p[k * 2], p[k * 2 + 1]])]) {
      const r = rectAround(q);
      expect(r.fill).toBeCloseTo(1);
      const area = (v: number[]) => v.reduce((s, _, i) => (i % 2 ? s : s + v[i] * v[(i + 3) % 8] - v[(i + 2) % 8] * v[i + 1]), 0) / 2;
      expect(area(r.q)).toBeCloseTo(area(q));
    }
  });
  it('rides a short closed lap on the real road', () => {
    expect(route.length).toBeGreaterThan(1750);
    expect(route.length).toBeLessThan(1900);
    const [a, b] = def.real!.part!;
    for (let d = 0; d < route.length; d += 20) {
      const { at } = route.place(d);
      expect(at).toBeGreaterThanOrEqual(a - 2);
      expect(at).toBeLessThanOrEqual(b + 2);
    }
    const [p, q] = [route.pointAt(0), route.pointAt(route.length - 0.01)];
    expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeLessThan(1);
    expect(stopsOf(def.real!)).toEqual([]);
  });
});
