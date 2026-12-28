/** Land and buildings around a real road, from the files made by tools/real-routes/pack.py. */
import type { RealId } from './route';
import puncakUrl from '../real/puncak.bin?url';
import jakartaUrl from '../real/jakarta.bin?url';
import { loadVehicles } from './vehicles';

interface Grid {
  x: number;
  z: number;
  cell: number;
  nx: number;
  nz: number;
}
export interface HeightGrid extends Grid {
  h: Float32Array;
}
export interface Building {
  /** Corners x, z, anticlockwise seen from above. */
  p: Float32Array;
  h: number;
  /** What it is, see USE. */
  kind: number;
  /** Roof colour seen from above, 0..255 each. */
  roof: [number, number, number];
  x: number;
  z: number;
}
/** What a building is, as numbered in the file. */
export const USE = { any: 0, mosque: 1, stadium: 2, shop: 3, minimart: 4, fuel: 5, hotel: 6, office: 7, mall: 8, civic: 9, hospital: 10, church: 11, food: 12, flats: 13, canopy: 14 } as const;
/** x, z (0.1 m), facing (0.01 rad), width (0.1 m), storey, use, name. */
export type Sign = [number, number, number, number, number, number, string];
export interface Extra {
  icons: [string, number][];
  signs: Sign[];
  /** Distance along the road, side (1 left), use, name. */
  poles: [number, number, number, string][];
  /** Width, then x, z pairs, all in 0.5 m. */
  streets: number[][];
  water: number[][];
  /** Level (2 = rail when width is 2), width in m, then x, z pairs in 0.5 m. */
  decks: number[][];
  /** Type (0 crossing, 1 traffic light, 2 bus stop, 3 footbridge), distance, side, name. */
  objects: [number, number, number, string][];
}

/** What the ground is used for, as numbered in the file. */
export const LAND = { grass: 0, forest: 1, tea: 2, town: 3, fields: 4, park: 5 } as const;

export interface RealData {
  near: HeightGrid;
  far: HeightGrid;
  land: Grid & { c: Uint8Array };
  buildings: Building[];
  /** Ground colour from satellite pictures on the near grid, 5-6-5 bits. */
  sat: Uint16Array;
  extra: Extra;
}

export const rgb = (c: number): [number, number, number] => [(c >> 11) << 3, ((c >> 5) & 63) << 2, (c & 31) << 3];

export function parseReal(buf: ArrayBuffer): RealData {
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as { near: Grid; far: Grid; land: Grid; sizes: number[] };
  let o = 4 + n;
  const parts = head.sizes.map((size) => {
    const at = o;
    o += Math.ceil(size / 8) * 8;
    return [at, size] as const;
  });
  const heights = (g: Grid, [at]: readonly [number, number], q: number): HeightGrid => {
    const d = new Int16Array(buf, at, g.nx * g.nz);
    const h = new Float32Array(d.length);
    for (let j = 0; j < g.nz; j++) {
      let v = 0;
      for (let i = 0; i < g.nx; i++) h[j * g.nx + i] = (v += d[j * g.nx + i]) * q;
    }
    return { ...g, h };
  };
  const s = new Uint16Array(buf, parts[3][0], parts[3][1] / 2);
  const buildings: Building[] = [];
  for (let i = 0; i < s.length; ) {
    const k = s[i] & 255;
    const x0 = ((s[i + 3] << 16) | s[i + 4]) / 4;
    const z0 = ((s[i + 5] << 16) | s[i + 6]) / 4;
    const p = new Float32Array(k * 2);
    p[0] = x0;
    p[1] = z0;
    let [cx, cz] = [x0, z0];
    for (let c = 1; c < k; c++) {
      cx += p[c * 2] = x0 + ((s[i + 5 + c * 2] << 16) >> 16) / 4;
      cz += p[c * 2 + 1] = z0 + ((s[i + 6 + c * 2] << 16) >> 16) / 4;
    }
    buildings.push({ p, h: s[i + 1] / 10, kind: s[i] >> 8, roof: rgb(s[i + 2]), x: cx / k, z: cz / k });
    i += 5 + k * 2;
  }
  return { near: heights(head.near, parts[0], 0.1), far: heights(head.far, parts[1], 1), land: { ...head.land, c: new Uint8Array(buf, ...parts[2]) }, buildings,
    sat: new Uint16Array(buf, parts[4][0], parts[4][1] / 2), extra: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, ...parts[5]))) as Extra };
}

const loaded = new Map<RealId, Promise<RealData>>();
export function loadReal(id: RealId): Promise<RealData> {
  let p = loaded.get(id);
  if (!p) {
    p = (async () => {
      const [r] = await Promise.all([fetch(id === 'puncak' ? puncakUrl : jakartaUrl), loadVehicles()]);
      if (!r.ok) throw new Error(`map: HTTP ${r.status}`);
      return parseReal(await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    })();
    loaded.set(id, p);
    p.catch(() => loaded.delete(id)); // allow a retry
  }
  return p;
}

export function sampleGrid(g: HeightGrid, x: number, z: number): number {
  const fx = Math.min(g.nx - 1.001, Math.max(0, (x - g.x) / g.cell));
  const fz = Math.min(g.nz - 1.001, Math.max(0, (z - g.z) / g.cell));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const [u, v] = [fx - i, fz - j];
  const k = j * g.nx + i;
  return (g.h[k] * (1 - u) + g.h[k + 1] * u) * (1 - v) + (g.h[k + g.nx] * (1 - u) + g.h[k + g.nx + 1] * u) * v;
}
