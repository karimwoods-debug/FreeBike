import { describe, expect, it } from 'vitest';
// @ts-expect-error tests run in Node; the app's types do not include it
import { readFileSync } from 'node:fs';
// @ts-expect-error see above
import { gunzipSync } from 'node:zlib';
import type { Site } from '../src/world/buildings';
import { parseReal, type Building } from '../src/world/real-data';
import { isRuko, raiseRuko } from '../src/world/ruko';
import { Solid } from '../src/world/solid';

const z = gunzipSync(readFileSync('src/real/jakarta.bin'));
const data = parseReal(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
const site: Site = { y: 10, d: 9, tx: 1, tz: 0, city: true, named: true };
const all: Building[] = data.buildings.filter((b) => isRuko(b, site));
const some = all.filter((_, i) => i % 40 === 0);

describe('Jakarta shophouses', () => {
  it('are for low city buildings on the street only', () => {
    expect(some.length).toBeGreaterThan(50);
    const b = all[0];
    expect(isRuko(b, { ...site, city: false })).toBe(false);
    expect(isRuko(b, { ...site, d: 60 })).toBe(false);
    expect(isRuko({ ...b, h: 40 }, site)).toBe(false);
  });
  it('are whole, stay on their plot and look alike near and far', () => {
    for (const b of some) {
      const [near, far] = [new Solid(), new Solid()];
      raiseRuko(near, b, site);
      raiseRuko(far, b, site, true);
      let reach = 0;
      for (let i = 0; i < b.p.length; i += 2) reach = Math.max(reach, Math.hypot(b.p[i] - b.x, b.p[i + 1] - b.z));
      const top = [near, far].map((s) => {
        if (![s.pos, s.nor, s.uv].every((v) => v.every(Number.isFinite))) throw new Error(`building at ${b.x}, ${b.z}`);
        let up = 0;
        for (let i = 0; i < s.pos.length; i += 3) {
          up = Math.max(up, s.pos[i + 1]);
          if (Math.hypot(s.pos[i] - b.x, s.pos[i + 2] - b.z) > reach + 12) throw new Error(`off its plot at ${b.x}, ${b.z}`);
        }
        return up;
      });
      expect(Math.abs(top[0] - top[1])).toBeLessThan(0.05);
      expect(far.pos.length).toBeLessThan(near.pos.length);
    }
  });
});
