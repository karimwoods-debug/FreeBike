import { describe, expect, it } from 'vitest';
// @ts-expect-error tests run in Node; the app's types do not include it
import { readFileSync } from 'node:fs';
// @ts-expect-error see above
import { gunzipSync } from 'node:zlib';
import { chainOf, martSigns, raiseMart } from '../src/world/minimart';
import { parseReal } from '../src/world/real-data';
import { Solid } from '../src/world/solid';

describe('minimarkets', () => {
  it('knows the chains, and only by the start of the name', () => {
    expect(chainOf('Alfamart Raya Cisarua')?.name).toBe('Alfamart');
    expect(chainOf('Family Mart Haji Nawi')?.name).toBe('FamilyMart');
    expect(chainOf('Alfa Teknindo Perdana')).toBeNull();
    expect(chainOf('Mie Ayam Alfamidi PD Labu')).toBeNull();
  });
  for (const id of ['puncak', 'jakarta']) it(`stand under their mapped signs in ${id}`, () => {
    const z = gunzipSync(readFileSync(`src/real/${id}.bin`));
    const d = parseReal(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
    const marts = martSigns(d.buildings, d.extra.signs);
    expect(marts.size).toBeGreaterThan(12);
    for (const [b, g] of marts) for (const far of [false, true]) {
      const s = new Solid();
      raiseMart(s, b, { y: 0, d: 9, tx: 1, tz: 0, city: false, named: true }, g, far);
      expect(s.pos.length).toBeGreaterThan(900);
      expect(s.pos.length / 9).toBeLessThan(3000);
      expect([...s.pos, ...s.nor, ...s.uv].every(Number.isFinite)).toBe(true);
    }
  });
});
