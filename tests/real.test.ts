// @ts-expect-error tests run in Node; the app's types do not include it
import { readFileSync } from 'node:fs';
// @ts-expect-error same
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { openRideId, openRideSeed } from '../src/cloud/peer';
import { Pedalling } from '../src/sim/pedalling';
import { parseReal, sampleGrid } from '../src/world/real-data';
import { Route, ROUTES } from '../src/world/route';

const real = ROUTES.filter((r) => r.real);
const load = (id: string) => {
  const b = gunzipSync(readFileSync(new URL(`../src/real/${id}.bin`, import.meta.url)));
  return parseReal(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};

describe.each(real)('$name', (def) => {
  const route = new Route(def);
  const data = load(def.real!.id);
  it('is one closed lap without jumps or impossible slopes', () => {
    let last = route.pointAt(0);
    let worst = 0;
    for (let d = 5; d <= route.length; d += 5) {
      const p = route.pointAt(d % route.length);
      expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(5.6);
      worst = Math.max(worst, Math.abs(p.y - last.y) / 5);
      last = p;
    }
    expect(worst).toBeLessThan(0.15);
  });
  it('knows where it is on the real road, both ways', () => {
    for (const [, at] of def.real!.part ? [['', def.real!.part[0] + 300] as const] : def.real!.file.stops.slice(0, -1)) {
      const out = route.place(route.reach(at));
      expect(out.back).toBe(false);
      expect(Math.abs(out.at - at)).toBeLessThan(5);
      const home = route.place(route.length - route.reach(at));
      expect(home.back).toBe(true);
      expect(Math.abs(home.at - at)).toBeLessThan(90);
    }
  });
  it('has land under the road and buildings beside it', () => {
    const l = route.line!;
    let off = 0;
    for (let i = 0; i < l.n; i += 50) off = Math.max(off, Math.abs(sampleGrid(data.near, l.x[i], l.z[i]) - l.y[i]));
    expect(off).toBeLessThan(40);
    expect(data.buildings.length).toBeGreaterThan(4000);
    // Corners and the middle of each wall stay off the road.
    const cells = new Map<string, number[]>();
    for (let i = 0; i < l.n; i++) {
      const k = `${Math.floor(l.x[i] / 40)},${Math.floor(l.z[i] / 40)}`;
      cells.set(k, [...(cells.get(k) ?? []), i]);
    }
    let onRoad = 0;
    for (const { p } of data.buildings) {
      let hit = false;
      for (let a = 0; a < p.length; a += 2) {
        const b = (a + 2) % p.length;
        for (const t of [0, 0.5]) {
          const [x, z] = [p[a] + (p[b] - p[a]) * t, p[a + 1] + (p[b + 1] - p[a + 1]) * t];
          for (const i of cells.get(`${Math.floor(x / 40)},${Math.floor(z / 40)}`) ?? []) hit ||= Math.hypot(l.x[i] - x, l.z[i] - z) < l.w[i];
        }
      }
      if (hit) onRoad++;
    }
    expect(onRoad).toBe(0);
    expect(data.extra.signs.length).toBeGreaterThan(900);
    expect(data.extra.streets.length).toBeGreaterThan(1000);
    for (const b of data.buildings) {
      expect(b.h).toBeGreaterThanOrEqual(1);
      expect(Number.isFinite(b.x + b.z)).toBe(true);
    }
  });
});

describe('open rides', () => {
  it('have ids the database accepts, for every map', () => {
    expect(new Set(ROUTES.map((r) => r.seed)).size).toBe(ROUTES.length);
    for (const r of ROUTES) {
      const id = openRideId(r.seed, 12);
      expect(id.length).toBeGreaterThanOrEqual(16);
      expect(id.length).toBeLessThanOrEqual(24);
      expect(openRideSeed(id)).toBe(r.seed);
      expect(r.name.length).toBeLessThanOrEqual(40);
    }
    expect(openRideSeed('K7PMQ4K7PMQ4K7PMQ4')).toBeNull();
  });
});

describe('legs', () => {
  it('turn as soon as there is power, before the sensor has counted a full turn', () => {
    const p = new Pedalling();
    let rpm = 0;
    for (let i = 0; i < 12; i++) rpm = p.update(1 / 30, 120, 0, 2, true);
    expect(rpm).toBeGreaterThan(30);
  });
  it('follow the sensor, and rest when coasting', () => {
    const p = new Pedalling();
    let rpm = 0;
    for (let i = 0; i < 120; i++) rpm = p.update(1 / 30, 150, 84, 8, true);
    expect(rpm).toBeCloseTo(84, 0);
    for (let i = 0; i < 120; i++) rpm = p.update(1 / 30, 0, 0, 8, true);
    expect(rpm).toBeLessThan(2);
  });
});
