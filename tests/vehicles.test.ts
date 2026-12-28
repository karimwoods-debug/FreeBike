// @ts-expect-error tests run in Node; the app's types do not include it
import { readFileSync } from 'node:fs';
// @ts-expect-error same
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

interface Head { id: string; lod: number; size: number[]; nv: number; ni: number; p: number; i: number }
function read(file: string) {
  const b = gunzipSync(readFileSync(file));
  const n = b.readUInt32LE(0);
  return { b, at: 4 + n, head: JSON.parse(b.subarray(4, 4 + n).toString()) as Head[] };
}

describe('vehicle models', () => {
  const lo = read('src/vehicles/vehicles.bin');
  const hi = read('src/ultra/assets/vehicles.bin');

  it('every vehicle that can be parked has all three levels of detail', () => {
    const src = readFileSync('src/world/roadside.ts', 'utf8');
    const used = [...src.matchAll(/(?:BIKES|CARS): VehicleId\[\] = \[(.*?)\]/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((q) => q[1])).concat('bakso', 'lapak');
    expect(used.length).toBeGreaterThan(15);
    for (const id of new Set(used)) {
      expect(hi.head.some((h) => h.id === id && h.lod === 0), id).toBe(true);
      for (const l of [1, 2]) expect(lo.head.some((h) => h.id === id && h.lod === l), id).toBe(true);
    }
  });

  it('models are life size, stand on the ground and stay light', () => {
    for (const f of [lo, hi])
      for (const h of f.head) {
        const y = Array.from({ length: h.nv }, (_, i) => (f.b.readInt16LE(f.at + h.p + (h.nv + i) * 2) * 8) / 32767);
        expect(Math.abs(Math.min(...y)), h.id).toBeLessThan(0.15);
        expect(Math.max(...y), h.id).toBeGreaterThan(0.8);
        expect(h.size[2], h.id).toBeGreaterThan(1.4);
        expect(h.size[2], h.id).toBeLessThan(5);
        expect(h.ni / 3, h.id).toBeLessThanOrEqual([8100, 3500, 1600][h.lod]);
        for (let i = 0; i < h.ni; i++) if (f.b.readUInt16LE(f.at + h.i + i * 2) >= h.nv) throw new Error(h.id);
      }
  });
});
