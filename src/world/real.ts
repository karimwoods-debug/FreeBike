/**
 * The world around a real road. Far too big to build in one go, so land, road and buildings
 * come and go in tiles around the rider, a few milliseconds of work per frame.
 */
import * as THREE from 'three';
import { mulberry32, type Route } from './route';
import type { RealLine } from './line';
import { LAND, rgb, sampleGrid, USE, type Building, type RealData, type Sign } from './real-data';
import { KIND, horizonMaterial, type RealStyle } from './real-materials';
import { landmark, train, type Marks } from './landmarks';
import { Solid } from './solid';
import { fits, raiseFine, shrub } from './facade';
import { raise } from './buildings';
import { isRuko, raiseRuko, rukoBits, size } from './ruko';
import { martSigns, raiseMart } from './minimart';
import { Streets } from './streets';
import { banana } from './props';
import { Fleet, type Parked } from './vehicles';
import { shadowTexture } from './rider';
import { objects, frontage, signPieces } from './roadside';

const TILE = 320;
const BLOCK = 100; // buildings and side streets come in smaller helpings than land
const SPAN = 100; // samples of the line (200 m)

export interface Piece {
  x: number;
  z: number;
  r: number;
  /** Only shown this close (shop signs). */
  reach?: number;
  build(): (THREE.Object3D | null)[];
  live: THREE.Object3D[] | null;
  /** Closer versions; this one hides while they are all there. */
  close?: Piece[];
  /** Built bit by bit instead, over as many frames as it takes. */
  slow?(): Generator<void, THREE.Object3D | null>;
}

export class RealLand {
  readonly group = new THREE.Group();
  readonly line: RealLine;
  private pieces: Piece[] = [];
  private fleet!: Fleet;
  private cells = new Map<number, number[]>();
  private taken: Uint8Array;
  private box: { x: number; z: number; w: number; h: number };
  private job: { p: Piece; run: Generator<void, THREE.Object3D | null> } | null = null;
  private last = { x: Infinity, z: Infinity, done: false };
  private coarse!: { geo: THREE.BufferGeometry; quads: { x: number; z: number; idx: number[] }[]; key: string };
  private owned: { dispose(): void }[] = [];
  private trains: ((t: number) => void) | null = null;
  readonly city: boolean;
  private streets: Streets;
  private icons: Map<Building, string>;
  private named = new Set<number>();
  /** Chain minimarkets by building, with their mapped sign. */
  private marts: Map<Building, Sign>;
  /** From where to where the houses are detailed, metres; null: nowhere. */
  private stretch: [number, number] | null;
  /** Samples of the line with houses at the roadside: drains and garden shrubs belong there. */
  private lived: Uint8Array;
  /** Where side streets come in, or a barrier stands: no drain there. Bit 1 left (-1), bit 2 right. */
  private mouths: Uint8Array;

  constructor(readonly route: Route, readonly data: RealData, private style: RealStyle, private noise: (x: number, y: number, oct?: number) => number) {
    this.line = route.line!;
    this.city = route.def.real!.id === 'jakarta';
    const l = this.line;
    for (let i = 0; i < l.n; i += 3) {
      const k = this.key(l.x[i], l.z[i]);
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    }
    const g = data.near;
    this.box = { x: g.x, z: g.z, w: Math.ceil(((g.nx - 1) * g.cell) / 4), h: Math.ceil(((g.nz - 1) * g.cell) / 4) };
    this.taken = new Uint8Array(Math.ceil((this.box.w * this.box.h) / 8));
    for (const b of data.buildings) this.occupy(b);
    const def = route.def.real!;
    this.stretch = def.fine ?? (style.ultra && def.fineUltra ? [0, Infinity] : null);
    this.lived = new Uint8Array(l.n);
    this.mouths = new Uint8Array(l.n);
    if (this.stretch) for (const b of data.buildings) {
      const r = this.road(b.x, b.z);
      if (r.d < r.w + 18) this.lived.fill(1, Math.max(0, r.i - 12), r.i + 13);
    }
    this.icons = new Map(data.extra.icons.map(([name, i]) => [data.buildings[i], name]));
    this.marts = martSigns(data.buildings, data.extra.signs);
    for (const g of this.marts.values()) this.claim(g[0] / 10 + Math.sin(g[2] / 100) * 6, g[1] / 10 + Math.cos(g[2] / 100) * 6, 7);
    for (const g of data.extra.signs) this.named.add(this.spot(g[0] / 10, g[1] / 10));
    this.streets = new Streets(this, data.extra);
    if (this.stretch) this.streets.each((x, z, half) => {
      const r = this.road(x, z);
      if (r.d > r.w + 5) return;
      const side = (x - l.x[r.i]) * l.lx[r.i] + (z - l.z[r.i]) * l.lz[r.i];
      const bit = Math.abs(side) < 1.5 ? 3 : side < 0 ? 1 : 2;
      const n = Math.ceil((half + 1.2) / 2);
      for (let i = Math.max(0, r.i - n); i <= Math.min(l.n - 1, r.i + n); i++) this.mouths[i] |= bit;
    });
    this.group.name = 'real';
  }

  /** Separate from the constructor: trees are planted in between. */
  build() {
    const blob = this.style.ultra ? null : shadowTexture();
    if (blob) this.owned.push(blob);
    this.fleet = new Fleet(this.style.ultra, blob);
    this.owned.push(this.fleet);
    this.group.add(this.fleet.group);
    this.horizon();
    this.tiles();
    this.spans();
    this.towers();
    const marks = this.route.def.real!.file.marks as unknown as Marks;
    const s = new Solid();
    landmark(s, marks, this);
    this.keep(s.mesh(this.style.solid));
    this.signs();
    const decks = new Solid();
    this.streets.decks(decks);
    this.keep(decks.mesh(this.style.solid));
    this.pieces.push(...signPieces(this, this.data.extra, this.style, new Set(this.marts.values())));
    if (this.route.def.real!.file.viaduct) {
      const t = train(this, this.style.solid);
      this.keep(t.mesh);
      this.trains = t.run;
    }
  }

  private keep(o: THREE.Object3D | null) {
    if (!o) return;
    this.group.add(o);
    o.traverse((m) => {
      const g = (m as THREE.Mesh).geometry;
      if (g) this.owned.push(g);
    });
  }

  private spot(x: number, z: number) {
    return Math.floor(x / 5) * 100003 + Math.floor(z / 5);
  }
  private hasName(b: Building) {
    for (let i = 0; i < b.p.length; i += 2) {
      const j = (i + 2) % b.p.length;
      for (let t = 0; t <= 1; t += 0.2) if (this.named.has(this.spot(b.p[i] + (b.p[j] - b.p[i]) * t, b.p[i + 1] + (b.p[j + 1] - b.p[i + 1]) * t))) return true;
    }
    return false;
  }

  private key(x: number, z: number) {
    return (Math.floor(x / 110) + 2000) * 5000 + Math.floor(z / 110) + 2000;
  }

  /**
   * Distance to the middle of the road, its half-width there, the land's height (eased between
   * bends), the nearest sample, and the height of the road itself at the nearest point.
   */
  road(x: number, z: number): { d: number; w: number; y: number; i: number; top: number } {
    const l = this.line;
    let best = Infinity;
    let bi = -1;
    let sw = 0;
    let sy = 0;
    for (let dx = -110; dx <= 110; dx += 110) {
      for (let dz = -110; dz <= 110; dz += 110) {
        const c = this.cells.get(this.key(x + dx, z + dz));
        if (!c) continue;
        for (const i of c) {
          const d2 = (l.x[i] - x) ** 2 + (l.z[i] - z) ** 2;
          if (d2 < best) {
            best = d2;
            bi = i;
          }
          // Between two bends the land settles at a height between theirs.
          const k = 1 / (d2 + 6) ** 2;
          sw += k;
          sy += k * l.y[i];
        }
      }
    }
    if (bi < 0) return { d: Infinity, w: 0, y: 0, i: 0, top: 0 };
    // The cells hold every third sample, up to 3 m off along the road: measure square to the road
    // between its neighbours instead, or houses and streets think they have room they do not.
    let [pd, pk, pt] = [Infinity, bi, 0];
    for (let k = Math.max(0, bi - 3); k < Math.min(l.n - 1, bi + 3); k++) {
      const [dx, dz] = [l.x[k + 1] - l.x[k], l.z[k + 1] - l.z[k]];
      const t = Math.min(1, Math.max(0, ((x - l.x[k]) * dx + (z - l.z[k]) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - l.x[k] - dx * t, z - l.z[k] - dz * t);
      if (d < pd) [pd, pk, pt] = [d, k, t];
    }
    if (pd === Infinity) return { d: Math.sqrt(best), w: l.w[bi], y: sy / sw, i: bi, top: l.y[bi] };
    const j = Math.min(l.n - 1, pk + 1);
    return { d: pd, w: l.w[pk] + (l.w[j] - l.w[pk]) * pt, y: sy / sw, i: pt > 0.5 ? j : pk, top: l.y[pk] + (l.y[j] - l.y[pk]) * pt };
  }

  /** The ground as walked on: river beds are cut into it. */
  height(x: number, z: number): number {
    return this.level(x, z) - this.streets.bed(x, z);
  }
  level(x: number, z: number): number {
    const nat = sampleGrid(this.data.near, x, z);
    const r = this.road(x, z);
    const flat = r.w + 15;
    if (r.d > flat + 60) return nat;
    const y = r.y - 0.6;
    if (r.d < flat) return y;
    return y + (nat - y) * THREE.MathUtils.smoothstep(r.d, flat, flat + 60);
  }

  land(x: number, z: number): number {
    const g = this.data.land;
    const i = Math.round((x - g.x) / g.cell);
    const j = Math.round((z - g.z) / g.cell);
    return i < 0 || j < 0 || i >= g.nx || j >= g.nz ? (this.city ? LAND.town : LAND.forest) : g.c[j * g.nx + i];
  }

  /** Mark a disc as taken, so no tree or bush grows there. */
  claim(x: number, z: number, r: number) {
    const B = this.box;
    for (let j = Math.floor((z - r - B.z) / 4); j <= (z + r - B.z) / 4; j++)
      for (let i = Math.floor((x - r - B.x) / 4); i <= (x + r - B.x) / 4; i++) {
        if (i < 0 || j < 0 || i >= B.w || j >= B.h) continue;
        const k = j * B.w + i;
        this.taken[k >> 3] |= 1 << (k & 7);
      }
  }

  private occupy(b: Building) {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < b.p.length; i += 2) {
      x0 = Math.min(x0, b.p[i]);
      x1 = Math.max(x1, b.p[i]);
      z0 = Math.min(z0, b.p[i + 1]);
      z1 = Math.max(z1, b.p[i + 1]);
    }
    const { x, z, w, h } = this.box;
    const c = (v: number, max: number) => Math.min(max, Math.max(0, v));
    for (let j = c(Math.floor((z0 - 1 - z) / 4), h); j <= c(Math.floor((z1 + 1 - z) / 4), h - 1); j++)
      for (let i = c(Math.floor((x0 - 1 - x) / 4), w); i <= c(Math.floor((x1 + 1 - x) / 4), w - 1); i++) {
        const k = j * w + i;
        this.taken[k >> 3] |= 1 << (k & 7);
      }
  }
  built(x: number, z: number): boolean {
    const i = Math.floor((x - this.box.x) / 4);
    const j = Math.floor((z - this.box.z) / 4);
    if (i < 0 || j < 0 || i >= this.box.w || j >= this.box.h) return true;
    const k = j * this.box.w + i;
    return !!(this.taken[k >> 3] & (1 << (k & 7)));
  }

  /** The open square around Monas; a wider one keeps most trees out of the view. */
  private square(x: number, z: number, wide: number) {
    const m = (this.route.def.real!.file.marks as unknown as Marks).monas;
    if (!m) return false;
    const d = Math.hypot(x - m[0], z - m[1]);
    return d < 480 || (wide > 1 && d < 900 && (Math.round(x * 3 + z) & 7) > 0);
  }

  /** A spot for a tree: woods where the map has woods, street trees in town. */
  treeSpot(rnd: () => number, reach: number): { p: THREE.Vector3; i: number } | null {
    const l = this.line;
    for (let tries = 0; tries < 24; tries++) {
      const i = Math.floor(rnd() * l.n);
      const side = rnd() < 0.5 ? -1 : 1;
      const street = l.w[i] > 7 && rnd() < 0.62;
      // Few trees were left along the shops when the MRT line was built; that also keeps the fronts in view.
      const via = this.route.def.real!.file.viaduct;
      if (street && this.stretch && via && i * 2 > via[0] && i * 2 < via[1] && this.lived[i] && rnd() < 0.8) continue;
      const off = side * (l.w[i] + (street ? 2.2 + rnd() * 1.2 : 5 + rnd() ** (this.city ? 1.7 : 2.4) * reach));
      const x = l.x[i] + l.lx[i] * off + (street ? 0 : (rnd() - 0.5) * 60);
      const z = l.z[i] + l.lz[i] * off + (street ? 0 : (rnd() - 0.5) * 60);
      if (this.built(x, z) || this.square(x, z, 1.5)) continue;
      const r = this.road(x, z);
      if (r.d < r.w + 2) continue;
      if (!street) {
        const kind = this.land(x, z);
        const odds = [0.4, 1, 0.05, this.city ? 0.3 : 0.7, 0.2, 0.5][kind] ?? 0.3;
        if (r.d < r.w + 4 || rnd() > odds) continue;
      }
      return { p: new THREE.Vector3(x, street ? r.y + 0.15 : this.height(x, z), z), i };
    }
    return null;
  }

  // -------------------------------------------------------------- land --

  /** Rough land everywhere; the detailed tiles near the rider take its place. */
  private horizon() {
    const { near, far } = this.data;
    const mat = horizonMaterial(this.style.ultra);
    this.owned.push(mat);
    const c = new THREE.Color();
    const green = this.city ? ['#7d8a5a', '#8b8878'] : ['#3d6b2c', '#527a3a'];
    const shade = (y: number, x: number, z: number, land: number) => {
      const n = this.noise(x / 420, z / 420, 3) * 0.5 + 0.5;
      c.set(green[0]).lerp(new THREE.Color(green[1]), n);
      if (land === LAND.tea) c.set('#5c8a2e');
      if (land === LAND.town && this.city) c.set('#8a7f72').lerp(new THREE.Color('#9b5a40'), n * 0.45);
      // Volcanoes: forest most of the way, bare rock at the top.
      c.lerp(new THREE.Color('#5d5a50'), THREE.MathUtils.smoothstep(y, 2650, 2950));
      return c.multiplyScalar(0.8 + 0.3 * n);
    };
    const mesh = (g: { x: number; z: number; cell: number; nx: number; nz: number; h: Float32Array }, step: number, drop: number, skip: (x: number, z: number) => boolean) => {
      const nx = Math.floor((g.nx - 1) / step) + 1;
      const nz = Math.floor((g.nz - 1) / step) + 1;
      const pos = new Float32Array(nx * nz * 3);
      const col = new Float32Array(nx * nz * 3);
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          const x = g.x + i * step * g.cell;
          const z = g.z + j * step * g.cell;
          const y = g.h[j * step * g.nx + i * step];
          pos.set([x, y - drop, z], (j * nx + i) * 3);
          shade(y, x, z, skip === none ? this.land(x, z) : LAND.forest).toArray(col, (j * nx + i) * 3);
        }
      const quads: { x: number; z: number; idx: number[] }[] = [];
      for (let j = 0; j < nz - 1; j++)
        for (let i = 0; i < nx - 1; i++) {
          const x = g.x + (i + 0.5) * step * g.cell;
          const z = g.z + (j + 0.5) * step * g.cell;
          const a = j * nx + i;
          if (!skip(x, z)) quads.push({ x, z, idx: [a, a + nx, a + 1, a + 1, a + nx, a + nx + 1] });
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(quads.flatMap((q) => q.idx));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      this.keep(m);
      return { geo, quads, key: '' };
    };
    const none = () => false;
    this.coarse = mesh(near, Math.max(1, Math.round(160 / near.cell)), 3, none);
    const [x1, z1] = [near.x + (near.nx - 1) * near.cell, near.z + (near.nz - 1) * near.cell];
    if (this.city) {
      // Flat city beyond the map.
      const cell = 1500;
      const n = 31;
      const [ox, oz] = [(near.x + x1) / 2 - 15 * cell, (near.z + z1) / 2 - 15 * cell];
      const h = Float32Array.from({ length: n * n }, (_, k) => sampleGrid(near, ox + (k % n) * cell, oz + Math.floor(k / n) * cell));
      mesh({ x: ox, z: oz, cell, nx: n, nz: n, h }, 1, 16, (x, z) => x > near.x + 750 && x < x1 - 750 && z > near.z + 750 && z < z1 - 750);
    } else mesh(far, 1, 14, (x, z) => x > near.x + 250 && x < x1 - 250 && z > near.z + 250 && z < z1 - 250);
  }

  private tiles() {
    const { near } = this.data;
    const byBlock = new Map<string, Building[]>();
    for (const b of this.data.buildings) {
      if (b.h > 60) continue; // always drawn, see towers()
      const k = `${Math.floor(b.x / BLOCK)},${Math.floor(b.z / BLOCK)}`;
      const list = byBlock.get(k);
      if (list) list.push(b);
      else byBlock.set(k, [b]);
    }
    for (const k of this.streets.blocks(BLOCK)) if (!byBlock.has(k)) byBlock.set(k, []);
    for (const [k, list] of byBlock) {
      const [i, j] = k.split(',').map(Number);
      const at = { x: (i + 0.5) * BLOCK, z: (j + 0.5) * BLOCK, r: BLOCK * 0.71 };
      const detailed = (b: Building) => {
        const r = this.road(b.x, b.z);
        return r.d < 120 && this.fine(r.i);
      };
      if (!list.some(detailed)) {
        this.pieces.push({ ...at, live: null, build: () => [this.block(list, k)] });
        continue;
      }
      // Detailed houses: a simple version for the distance, and near the rider a few at a time.
      const row = [...list].sort((a, b) => this.road(a.x, a.z).i - this.road(b.x, b.z).i);
      const close: Piece[] = [];
      for (let n = 0; n < row.length; n += 6) {
        const some = row.slice(n, n + 6);
        close.push({ ...at, live: null, reach: 120, slow: () => this.blockOf(some, n ? undefined : k, 'near'), build: () => [] });
      }
      this.pieces.push(...close, { ...at, live: null, close, slow: () => this.blockOf(list, k, 'far'), build: () => [] });
    }
    const [x1, z1] = [near.x + (near.nx - 1) * near.cell, near.z + (near.nz - 1) * near.cell];
    for (let j = Math.ceil(near.z / TILE); (j + 1) * TILE < z1; j++)
      for (let i = Math.ceil(near.x / TILE); (i + 1) * TILE < x1; i++) {
        this.pieces.push({ x: (i + 0.5) * TILE, z: (j + 0.5) * TILE, r: TILE * 0.71, live: null, build: () => [this.ground(i * TILE, j * TILE)] });
      }
  }

  private ground(x0: number, z0: number) {
    const mid = this.road(x0 + TILE / 2, z0 + TILE / 2);
    let close = mid.d < 300;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) close ||= this.road(x0 + a * TILE, z0 + b * TILE).d < 105;
    const N = close ? 32 : 8;
    const step = TILE / N;
    const W = N + 3; // one ring more on each side, first for normals, then as a skirt
    const h = new Float32Array(W * W);
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) h[j * W + i] = this.height(x0 + (i - 1) * step, z0 + (j - 1) * step);
    const pos = new Float32Array(W * W * 3);
    const nor = new Float32Array(W * W * 3);
    const col = new Float32Array(W * W * 3);
    const uv = new Float32Array(W * W * 2);
    const tea = new Float32Array(W * W);
    const c = [0, 0, 0];
    const n = new THREE.Vector3();
    for (let j = 0; j < W; j++)
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        const [ci, cj] = [Math.min(W - 2, Math.max(1, i)), Math.min(W - 2, Math.max(1, j))];
        const skirt = ci !== i || cj !== j;
        const q = cj * W + ci;
        const [x, z] = [x0 + (ci - 1) * step, z0 + (cj - 1) * step];
        pos.set([x, h[q] - (skirt ? 10 : 0), z], k * 3);
        n.set(h[q - 1] - h[q + 1], 2 * step, h[q - W] - h[q + W]).normalize();
        nor.set([n.x, n.y, n.z], k * 3);
        const land = this.land(x, z);
        this.style.tint(c, land, this.noise(x / 90, z / 90, 2), THREE.MathUtils.smoothstep(1 - n.y, 0.16, 0.34), this.seen(x, z));
        col.set(c, k * 3);
        uv.set([x / 6, z / 6], k * 2);
        tea[k] = land === LAND.tea && !this.nearRoad(x, z) ? 1 : 0;
      }
    const idx: number[] = [];
    for (let j = 0; j < W - 1; j++)
      for (let i = 0; i < W - 1; i++) {
        const a = j * W + i;
        idx.push(a, a + W, a + 1, a + 1, a + W, a + W + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aTea', new THREE.BufferAttribute(tea, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.style.ground);
    m.receiveShadow = true;
    m.name = 'terrain';
    return m;
  }

  /** Ground colour in the satellite picture. */
  private seen(x: number, z: number): [number, number, number] {
    const g = this.data.near;
    const at = (v: number, max: number) => Math.min(max - 1.001, Math.max(0, v));
    const [u, v] = [at((x - g.x) / g.cell, g.nx), at((z - g.z) / g.cell, g.nz)];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const o: [number, number, number] = [0, 0, 0];
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const c = rgb(this.data.sat[(j + b) * g.nx + i + a]);
      const k = (a ? u - i : 1 - u + i) * (b ? v - j : 1 - v + j);
      for (let q = 0; q < 3; q++) o[q] += c[q] * k;
    }
    return o;
  }

  private nearRoad(x: number, z: number) {
    const r = this.road(x, z);
    return r.d < r.w + 7;
  }

  // --------------------------------------------------------- buildings --

  /** Is sample i of the line in the stretch with detailed houses? */
  private fine(i: number) {
    const f = this.stretch;
    return !!f && i * 2 >= f[0] && i * 2 < f[1];
  }

  private street(i: number) {
    // City streets have pavements instead.
    return this.fine(i) && this.lived[i] === 1 && (!this.city || this.line.w[i] <= 7.5);
  }

  private block(list: Building[], key?: string) {
    const run = this.blockOf(list, key);
    for (;;) {
      const r = run.next();
      if (r.done) return r.value;
    }
  }

  private *blockOf(list: Building[], key?: string, look?: 'near' | 'far'): Generator<void, THREE.Object3D | null> {
    const s = new Solid();
    const lot: Parked[] = [];
    if (key) this.streets.paint(s, key);
    if (look) yield;
    for (const b of list) {
      const r = this.road(b.x, b.z);
      const l = this.line;
      const far = r.d === Infinity;
      // Which way the road is: square to it, not to the nearest sample.
      const side = far ? 1 : Math.sign((b.x - l.x[r.i]) * l.lx[r.i] + (b.z - l.z[r.i]) * l.lz[r.i]) || 1;
      const [tx, tz] = far ? [1, 0] : [-side * l.lx[r.i], -side * l.lz[r.i]];
      // Distance from the road's edge to the nearest wall, and the ground there. Walls, gates and
      // awnings in front of the house are kept within it.
      let near = Infinity;
      let at = [b.x, b.z];
      if (r.d < 120) for (let i = 0; i < b.p.length; i += 2) {
        const j = (i + 2) % b.p.length;
        for (const t of [0, 0.25, 0.5, 0.75]) {
          const p = [b.p[i] + (b.p[j] - b.p[i]) * t, b.p[i + 1] + (b.p[j + 1] - b.p[i + 1]) * t];
          const q = this.road(p[0], p[1]);
          if (q.d - q.w < near) [near, at] = [q.d - q.w, p];
        }
      }
      else if (r.d < 250) for (let i = 0; i < b.p.length; i += 2) {
        const j = (i + 2) % b.p.length;
        const p = [(b.p[i] + b.p[j]) / 2, (b.p[i + 1] + b.p[j + 1]) / 2];
        const d = r.d - (p[0] - b.x) * tx - (p[1] - b.z) * tz - r.w;
        if (d < near) [near, at] = [d, p];
      }
      const y = near < 45 ? this.level(at[0], at[1]) + 0.12 : Math.max(this.level(b.x, b.z), this.level(b.p[0], b.p[1]) - 1.5);
      const site = { y, d: near, tx, tz, city: this.city, icon: this.icons.get(b), named: near < 45 && this.hasName(b) };
      const fine = this.fine(r.i) && fits(b, site) && !(this.city && size(b.p) > 700);
      const mart = this.marts.get(b);
      if (b.h < 14 && (near < 95 ? mart || (near < 45 && b.kind === USE.minimart) : false)) raiseMart(s, b, site, mart ?? null, look === 'far');
      else if (this.fine(r.i) && isRuko(b, site)) {
        if (look) yield* rukoBits(s, b, site, look === 'far');
        else raiseRuko(s, b, site);
      }
      else if (fine) raiseFine(s, b, site, look === 'far');
      else raise(s, b, site);
      if (near < 22) frontage(s, lot, b, site, this);
      else if (near > (this.style.ultra ? 70 : 30) && near < 260 && b.h < 14) this.garden(s, b);
      if (look) yield;
    }
    const m = s.mesh(this.style.solid);
    // The far version stays loaded, so it alone parks the vehicles.
    if (m && look !== 'near') m.userData.lot = lot;
    return m;
  }

  /** Fruit trees and bananas between the houses behind the street. */
  private garden(s: Solid, b: Building) {
    const rnd = mulberry32(Math.round(b.x * 11 + b.z * 17));
    for (let k = this.city ? 1 : 2; k > 0; k--) {
      const a = rnd() * 6.283;
      const d = Math.hypot(b.p[0] - b.x, b.p[1] - b.z) + 1.5 + rnd() * 5;
      const [x, z] = [b.x + Math.cos(a) * d, b.z + Math.sin(a) * d];
      if (this.built(x, z)) continue;
      const y = this.height(x, z);
      if (rnd() < 0.2) {
        banana(s, x, y, z, a);
        continue;
      }
      const r = 1.6 + rnd() * 1.7;
      s.paint('#5b4a36').box(x, y - 0.5, z, 0.25, 3, 0.25, a);
      this.bush(s, x, y + 1.6 + rnd(), z, r, r * 1.5, ['#3f6d2a', '#4c7a2a', '#35602c', '#5d8a35'][Math.floor(rnd() * 4)], rnd);
    }
  }

  private towers() {
    // The skyline shows from afar: a few big meshes, always there.
    const tall = this.data.buildings.filter((b) => b.h > 60).sort((a, b) => a.z - b.z);
    for (let i = 0; i < tall.length; i += 40) this.keep(this.block(tall.slice(i, i + 40)));
  }

  // -------------------------------------------------------------- road --

  private spans() {
    const l = this.line;
    for (let a = 0; a < l.n - 1; a += SPAN) {
      const b = Math.min(l.n - 1, a + SPAN);
      const m = (a + b) >> 1;
      this.pieces.push({ x: l.x[m], z: l.z[m], r: b - a + 30, live: null, build: () => [this.surface(a, b), this.roadside(a, b)] });
    }
  }

  private surface(a: number, b: number) {
    const l = this.line;
    const pos: number[] = [];
    const uv: number[] = [];
    const kind: number[] = [];
    const idx: number[] = [];
    let rows = 0;
    const K = 14;
    const via = this.route.def.real!.file.viaduct;
    const row = (i: number, lx: number, lz: number, along: number, half: boolean) => {
      const [w, sh] = [l.w[i], l.s[i]];
      const m = Math.max(0, 2 * sh - w);
      const town = w > 7.5 ? 1 : 0;
      const k = town ? 0.2 : 0.1;
      const isle = m > 0.4 ? 0.28 : 0.06;
      const cross = [
        [-w - 3.6, -1.1], [-w - 2.9, town ? k : -0.35], [-w - 0.3, k], [-w - 0.02, k], [-w, 0.02], [-m - 0.02, 0.05], [-m, isle],
        [m, isle], [m + 0.02, 0.05], [w, 0.02], [w + 0.02, k], [w + 0.3, k], [w + 2.9, town ? k : -0.35], [w + 3.6, -1.1],
      ];
      for (const [off, dy] of cross) {
        const o = half ? Math.max(0, off) : off;
        pos.push(l.x[i] + lx * o, l.y[i] + (half && off < 0 ? isle : dy), l.z[i] + lz * o);
        uv.push(o, along);
        kind.push(w, sh, via && i * 2 > via[1] && i * 2 < (l.n - 90) * 2 ? 2 : town);
      }
      if (rows++) {
        const p = (rows - 2) * K;
        for (let c = 0; c < K - 1; c++) idx.push(p + c, p + c + K, p + c + 1, p + c + 1, p + c + K, p + c + K + 1);
      }
    };
    for (let i = a; ; i = Math.min(b, i + 2)) {
      row(i, l.lx[i], l.lz[i], i * 2, false);
      if (i === b) break;
    }
    // Round both ends of the road.
    for (const [end, dir] of [[0, -1], [l.n - 1, 1]] as const) {
      if (end !== (dir < 0 ? a : b)) continue;
      rows = 0;
      const first = pos.length / 3;
      const from = idx.length;
      for (let k = 0; k <= 20; k++) {
        const t = (k / 20) * Math.PI;
        const [c, s] = [Math.cos(t) * dir, Math.sin(t) * dir];
        row(end, l.lx[end] * c - l.lz[end] * s, l.lz[end] * c + l.lx[end] * s, (k / 20) * Math.PI * l.s[end], true);
      }
      for (let k = from; k < idx.length; k++) idx[k] += first;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aRoad', new THREE.Float32BufferAttribute(kind, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.style.road);
    m.receiveShadow = true;
    m.name = 'road';
    return m;
  }

  /** A point beside the road: `off` metres left of the middle. */
  beside(i: number, off: number): { x: number; y: number; z: number; yaw: number } {
    const l = this.line;
    return { x: l.x[i] + l.lx[i] * off, y: l.y[i], z: l.z[i] + l.lz[i] * off, yaw: Math.atan2(-l.lz[i], l.lx[i]) };
  }

  /** Lamps, wires, barriers, tea and bushes, all in one mesh per stretch. */
  private roadside(a: number, b: number) {
    const l = this.line;
    const s = new Solid();
    const rnd = mulberry32(a + 77);
    const m4 = new THREE.Matrix4();
    const pole = (x: number, y: number, z: number, h: number, r: number) => s.add(new THREE.CylinderGeometry(r * 0.7, r, h, 6, 1, true), m4.makeTranslation(x, y + h / 2, z));
    const via = this.route.def.real!.file.viaduct;
    const under = (i: number) => !!via && i * 2 > via[0] && i * 2 < via[1];
    for (let i = a - (a % 18) + 18; i < b; i += 18) {
      const w = l.w[i];
      const free = (side: number, off: number) => {
        const q = this.beside(i, side * off);
        return !this.built(q.x, q.z);
      };
      if (w > 7.5) {
        // Twin street lamps.
        for (const side of [-1, 1]) {
          if (!free(side, w + 0.9)) continue;
          const p = this.beside(i, side * (w + 0.9));
          s.paint('#4a5054');
          pole(p.x, p.y, p.z, 9, 0.11);
          const q = this.beside(i, side * (w - 0.6));
          s.box(q.x, q.y + 8.95, q.z, 3.1, 0.12, 0.12, p.yaw);
          s.paint('#e8e6da').box(q.x, q.y + 8.8, q.z, 0.9, 0.14, 0.3, p.yaw);
        }
      } else {
        // Concrete power poles on one side, with sagging wires to the next.
        const p = this.beside(i, w + 1.7);
        s.paint('#8c8880');
        pole(p.x, p.y - 0.4, p.z, 9.5, 0.16);
        s.paint('#5a5650').box(p.x, p.y + 8.2, p.z, 1.7, 0.1, 0.1, p.yaw);
        const j = Math.min(l.n - 1, i + 18);
        const n = this.beside(j, l.w[j] + 1.7);
        s.paint('#1c1c1e');
        for (const o of [-0.7, 0, 0.7]) {
          let last: number[] | null = null;
          for (let k = 0; k <= 5; k++) {
            const t = k / 5;
            const y = p.y + (n.y - p.y) * t + 8.3 - 4 * t * (1 - t) * 0.7;
            const v = [p.x + (n.x - p.x) * t + l.lx[i] * o, y, p.z + (n.z - p.z) * t + l.lz[i] * o];
            if (last) s.quad(last, v, [v[0], v[1] + 0.03, v[2]], [last[0], last[1] + 0.03, last[2]], 1, 0, 1);
            last = v;
          }
        }
      }
    }
    for (let i = a; i < b; i += 2) {
      const w = l.w[i];
      for (const side of [-1, 1]) {
        // Steel barrier wherever the ground drops away.
        const p = this.beside(i, side * (w + 0.75));
        if (this.steep(i, side)) {
          const q = this.beside(Math.min(l.n - 1, i + 2), side * (l.w[Math.min(l.n - 1, i + 2)] + 0.75));
          s.paint('#a8aeb0');
          s.quad([p.x, p.y + 0.42, p.z], [q.x, q.y + 0.42, q.z], [q.x, q.y + 0.76, q.z], [p.x, p.y + 0.76, p.z], 4, 0, 0.3);
          s.paint('#7c8284').box(p.x, p.y - 0.2, p.z, 0.1, 0.9, 0.1, p.yaw);
        }
        // Clipped tea beside the road, bushes elsewhere.
        for (let k = 0; k < 3; k++) {
          const off = w + 4.5 + rnd() ** 1.5 * 34;
          const q = this.beside(i, side * off);
          const [x, z] = [q.x + (rnd() - 0.5) * 3, q.z + (rnd() - 0.5) * 3];
          if (this.built(x, z)) continue;
          const land = this.land(x, z);
          const r = this.road(x, z);
          if (r.d < r.w + 4) continue;
          if (land === LAND.tea) this.bush(s, x, this.height(x, z), z, 1.3 + rnd() * 0.9, 0.85, rnd() < 0.5 ? '#6d9a2c' : '#5d8c28', rnd);
          else if (this.street(i)) {
            if (rnd() < 0.4) shrub(s, x, this.height(x, z), z, 0.5 + rnd() * 0.7, 0.8 + rnd() * 0.9, rnd, rnd() < 0.3 ? '#d6317a' : '', 44, 1.6);
          } else if (land !== LAND.town ? rnd() < 0.55 : off > w + 6 && rnd() < (this.city ? 0.08 : 0.4)) this.bush(s, x, this.height(x, z), z, 0.5 + rnd() * 1.1, 0.7 + rnd() * 0.8, ['#4c7a2a', '#5f8f34', '#3f6d2e', '#7a9a3c'][Math.floor(rnd() * 4)], rnd);
        }
      }
      // Hedge and trees-to-be along a planted middle.
      const isle = 2 * l.s[i] - w;
      if (isle > 1.5 && isle < 8 && !under(i) && i % 4 === 0) {
        const p = this.beside(i, 0);
        if (this.stretch) shrub(s, p.x, p.y + 0.15, p.z, Math.min(1.3, isle * 0.36), 1.1, rnd, i % 24 ? '' : '#d6317a', 230, 0.95);
        else this.bush(s, p.x, p.y + 0.2, p.z, Math.min(1.5, isle * 0.4), 0.9, i % 24 ? '#4c7a2a' : '#b8476a', rnd);
      }
    }
    this.drains(s, a, b, rnd);
    objects(s, this, this.data.extra, a, b);
    if (via) this.viaduct(s, a, b, via);
    return s.mesh(this.style.solid);
  }

  /** Does the ground drop away beside the road, so that it has a barrier? */
  private steep(i: number, side: number) {
    const l = this.line;
    const off = side * (l.w[i] + 32);
    return l.w[i] < 7.5 && l.y[i] - sampleGrid(this.data.near, l.x[i] + l.lx[i] * off, l.z[i] + l.lz[i] * off) > 5;
  }

  /** Open concrete drains along the kerb, bridged by slabs, with weeds and ferns. */
  private drains(s: Solid, a: number, b: number, rnd: () => number) {
    for (let i = a; i < b; i++) {
      if (!this.street(i)) continue;
      for (const side of [-1, 1]) {
        if (this.mouths[i] & (side < 0 ? 1 : 2) || this.steep(i & ~1, side)) continue;
        const w = [this.line.w[i], this.line.w[i + 1]];
        const at = (k: number, off: number, up: number) => {
          const p = this.beside(i + k, side * (w[k] + off));
          return [p.x, p.y + up, p.z];
        };
        const strip = (o0: number, u0: number, o1: number, u1: number, v: number) => s.quad(at(0, o0, u0), at(0, o1, u1), at(1, o1, u1), at(1, o0, u0), Math.abs(o1 - o0) + Math.abs(u1 - u0), v, v + 2);
        const cover = rnd() < 0.3;
        s.paint('#8a877e', KIND.paving, 0.4, 1e4);
        strip(0.42, 0.02, 0.42, 0.2, i * 2);
        strip(0.42, 0.2, 0.58, 0.2, i * 2);
        strip(1.12, 0.2, 1.3, 0.2, i * 2);
        strip(1.3, 0.2, 1.3, -0.1, i * 2);
        if (cover) strip(0.55, 0.23, 1.15, 0.23, i * 2);
        else {
          s.paint('#5a564c');
          strip(0.58, 0.2, 0.6, 0.05, 0);
          strip(1.1, 0.05, 1.12, 0.2, 0);
          s.paint('#1a1d18', KIND.water);
          strip(0.58, 0.06, 1.12, 0.06, 0);
        }
        if (rnd() < 0.4) {
          const p = this.beside(i, side * (w[0] + 1.5 + rnd() * 0.7));
          if (!this.built(p.x, p.z)) shrub(s, p.x, p.y - 0.05, p.z, 0.25 + rnd() * 0.35, 0.35 + rnd() * 0.5, rnd, rnd() < 0.25 ? '#d6317a' : '', 20, 1.3);
        }
      }
    }
  }

  private bush(s: Solid, x: number, y: number, z: number, r: number, h: number, color: string, rnd: () => number) {
    s.paint(color, KIND.leaf);
    const N = 7;
    const turn = rnd() * 6;
    const ring = (k: number, up: number) => Array.from({ length: N }, (_, i) => {
      const a = turn + (i / N) * Math.PI * 2;
      const q = r * k * (0.85 + rnd() * 0.3);
      return [x + Math.cos(a) * q, y + up * h, z + Math.sin(a) * q];
    });
    const rings = [ring(0.8, -0.15), ring(1, 0.5), ring(0.62, 0.92)];
    const put = (p: number[]) => {
      const [nx, ny, nz] = [(p[0] - x) / r, 0.35 + (p[1] - y) / h, (p[2] - z) / r];
      const len = Math.hypot(nx, ny, nz) || 1;
      s.vert(p[0], p[1], p[2], nx / len, ny / len, nz / len, p[0] + p[2] * 0.7, p[1] + p[2] * 0.7);
    };
    for (let k = 0; k < 2; k++)
      for (let i = 0; i < N; i++) {
        const [a, b, c, d] = [rings[k][i], rings[k][(i + 1) % N], rings[k + 1][(i + 1) % N], rings[k + 1][i]];
        for (const p of [a, c, b, a, d, c]) put(p);
      }
    const top = [x, y + h, z];
    for (let i = 0; i < N; i++) for (const p of [rings[2][i], top, rings[2][(i + 1) % N]]) put(p);
  }

  /** The MRT line on its concrete viaduct over the road, with stations. */
  private viaduct(s: Solid, a: number, b: number, [from, to]: number[]) {
    const l = this.line;
    const lo = Math.max(a, from >> 1);
    const hi = Math.min(b, to >> 1);
    if (hi <= lo) return;
    const Y = 9.6;
    const cross = [[-4.6, 1.5], [-4.6, 1.2], [-2.2, 0], [2.2, 0], [4.6, 1.2], [4.6, 1.5], [4.6, 2.5], [4.4, 2.5], [4.4, 1.6], [-4.4, 1.6], [-4.4, 2.5], [-4.6, 2.5]];
    s.paint('#b9b4aa', KIND.roof, 0.3);
    for (let i = lo; i < hi; i = Math.min(hi, i + 4)) {
      const j = Math.min(hi, i + 4);
      const at = (q: number, [off, up]: number[]) => {
        const p = this.beside(q, off);
        return [p.x, p.y + Y + up, p.z];
      };
      for (let k = 0; k < cross.length; k++) {
        const [c, d] = [cross[k], cross[(k + 1) % cross.length]];
        s.quad(at(i, d), at(i, c), at(j, c), at(j, d), 1, i * 2, j * 2);
      }
    }
    for (let i = lo - (lo % 15) + 15; i < hi; i += 15) {
      const p = this.beside(i, 0);
      s.paint('#aaa59b', KIND.roof, 0.6);
      s.add(new THREE.CylinderGeometry(0.85, 0.85, Y - 0.8, 14, 1, true), new THREE.Matrix4().makeTranslation(p.x, p.y + (Y - 0.8) / 2, p.z));
      s.add(new THREE.CylinderGeometry(2.3, 0.85, 1.6, 14, 1, true).scale(1, 1, 0.8), new THREE.Matrix4().makeRotationY(p.yaw).setPosition(p.x, p.y + Y - 0.8, p.z));
    }
    for (const [, at] of this.route.def.real!.file.stations ?? []) {
      // 130 m of platforms, side walls and a curved roof, built in 10 m bays.
      const mid = Math.max((from >> 1) + 34, at >> 1);
      for (let i = Math.max(lo, mid - 32); i < Math.min(hi, mid + 32); i += 5) {
        const p = this.beside(i, 0);
        s.paint('#c9c5bc', KIND.roof, 0.2);
        s.box(p.x, p.y + Y - 0.6, p.z, 17.5, 1.2, 10.4, p.yaw);
        for (const side of [-1, 1]) {
          const q = this.beside(i, side * 8.6);
          s.paint('#d8dadb', KIND.plain).box(q.x, q.y + Y + 0.5, q.z, 0.2, 2.6, 10.3, p.yaw);
          s.paint('#1d3f94').box(q.x, q.y + Y + 1.5, q.z, 0.3, 0.5, 10.3, p.yaw);
          s.paint('#8d9498').box(q.x, q.y + Y + 3, q.z, 0.3, 3.2, 0.3, p.yaw);
        }
        s.paint('#dfe3e6');
        let last: number[] | null = null;
        for (let k = 0; k <= 8; k++) {
          const t = -1 + k / 4;
          const c = this.beside(i, t * 9.6);
          const [fx, fz] = [-l.lz[i] * 5.2, l.lx[i] * 5.2];
          const y = c.y + Y + 6 + 2.2 * (1 - t * t);
          const v = [c.x, y, c.z];
          if (last) s.quad([last[0] - fx, last[1], last[2] - fz], [v[0] - fx, v[1], v[2] - fz], [v[0] + fx, v[1], v[2] + fz], [last[0] + fx, last[1], last[2] + fz], 2.4, 0, 10);
          last = v;
        }
      }
    }
  }

  /** Green direction signs over the road, a little before each place. */
  private signs() {
    const { stops } = this.route.def.real!.file;
    const s = new Solid();
    const geo = new THREE.PlaneGeometry(1, 1);
    this.owned.push(geo);
    const put = (at: number, text: string, sub: string, back: boolean) => {
      const i = Math.max(2, Math.min(this.line.n - 3, Math.round(at / 2)));
      const w = this.line.w[i];
      const dir = back ? -1 : 1;
      // Hung from a pole at the kerb, over the left half of the road.
      const post = this.beside(i, dir * (w + 0.8));
      const mid = this.beside(i, dir * (w - 3.4));
      s.paint('#8d9498').add(new THREE.CylinderGeometry(0.13, 0.16, 7.4, 8), new THREE.Matrix4().makeTranslation(post.x, post.y + 3.7, post.z));
      const arm = this.beside(i, dir * (w - 2.8));
      s.box(arm.x, arm.y + 6.9, arm.z, 7.2, 0.16, 0.16, post.yaw);
      const mat = this.style.sign(signTexture(text, sub));
      this.owned.push(mat, (mat as THREE.MeshLambertMaterial).map!);
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(5.6, 1.9, 1);
      m.position.set(mid.x, mid.y + 6.1, mid.z);
      // Facing whoever is coming.
      const l = this.line;
      m.rotation.y = Math.atan2(l.lz[i] * dir, -l.lx[i] * dir);
      this.group.add(m);
      s.paint('#7d8588').box(mid.x + -m.getWorldDirection(new THREE.Vector3()).x * 0.08, mid.y + 5.15, mid.z - m.getWorldDirection(new THREE.Vector3()).z * 0.08, 5.6, 1.9, 0.06, post.yaw);
    };
    const all: [string, number][] = [[this.route.def.real!.start, 0], ...stops];
    for (let k = 1; k < all.length; k++) {
      const [there, back] = [all[k], all[k - 1]];
      const gap = there[1] - back[1];
      const ahead = Math.min(500, gap * 0.4);
      put(there[1] - ahead, there[0], `${Math.round(ahead / 50) * 50} m`, false);
      put(back[1] + ahead, back[0], `${Math.round(ahead / 50) * 50} m`, true);
      if (gap > 2500) {
        put(back[1] + gap * 0.3, there[0], `${((gap * 0.7) / 1000).toFixed(1).replace('.', ',')} km`, false);
        put(there[1] - gap * 0.3, back[0], `${((gap * 0.7) / 1000).toFixed(1).replace('.', ',')} km`, true);
      }
    }
    this.keep(s.mesh(this.style.solid));
  }

  // -------------------------------------------------------------- live --

  /** Bring pieces near (x, z) to life. The first call builds everything needed at once. */
  update(x: number, z: number, reach: number, t: number) {
    this.trains?.(t);
    this.stream(x, z, reach);
    this.fleet.update(x, z);
  }

  private stream(x: number, z: number, reach: number) {
    const L = this.last;
    const first = L.x === Infinity;
    if (!first && L.done && Math.hypot(x - L.x, z - L.z) < 12) return;
    const t0 = performance.now();
    const want: { p: Piece; d: number }[] = [];
    let changed = false;
    for (const p of this.pieces) {
      const d = Math.hypot(p.x - x, p.z - z) - p.r;
      const reachP = Math.min(reach, p.reach ?? reach);
      if (!p.live && d < reachP) want.push({ p, d });
      else if (p.live && d > reachP + (p.reach && p.slow ? 40 : 160)) {
        for (const o of p.live) {
          this.group.remove(o);
          if (o.userData.lot) this.fleet.remove(o.userData.lot);
          release(o as THREE.Mesh);
        }
        p.live = null;
        changed = true;
      }
    }
    want.sort((a, b) => a.d - b.d);
    let n = 0;
    for (const { p } of want) {
      if (!first && performance.now() - t0 > 4) break;
      if (p.slow) {
        // Go on with the one begun earlier, or start this one.
        if (this.job?.p !== p) this.job = { p, run: p.slow() };
        let r = this.job.run.next();
        while (!r.done && (first || performance.now() - t0 < 4)) r = this.job.run.next();
        if (!r.done) break;
        this.job = null;
        p.live = r.value ? [r.value] : [];
      } else p.live = p.build().filter((o) => !!o);
      for (const o of p.live) {
        this.group.add(o);
        if (o.userData.lot) this.fleet.add(o.userData.lot);
      }
      changed = true;
      n++;
    }
    L.x = x;
    L.z = z;
    L.done = n === want.length;
    if (changed) for (const p of this.pieces) if (p.close && p.live) for (const o of p.live) o.visible = !p.close.every((q) => q.live);
    // Closer versions wait unseen until all of them are there.
    if (changed) for (const p of this.pieces) if (p.close) for (const q of p.close) for (const o of q.live ?? []) o.visible = p.close.every((c) => c.live);
    if (changed && L.done) this.thin();
  }

  /** Leave the rough land out where detailed tiles stand. */
  private thin() {
    const live = new Set(this.pieces.filter((p) => p.live && p.r === TILE * 0.71).map((p) => `${Math.floor(p.x / TILE)},${Math.floor(p.z / TILE)}`));
    const covered = (x: number, z: number) => live.has(`${Math.floor(x / TILE)},${Math.floor(z / TILE)}`);
    const h = 82;
    const idx: number[] = [];
    for (const q of this.coarse.quads) if (!(covered(q.x - h, q.z - h) && covered(q.x + h, q.z - h) && covered(q.x - h, q.z + h) && covered(q.x + h, q.z + h))) idx.push(...q.idx);
    this.coarse.geo.setIndex(idx);
  }

  dispose() {
    for (const p of this.pieces) for (const o of p.live ?? []) release(o as THREE.Mesh);
    for (const o of this.owned) o.dispose();
  }
}

/** Shop signs carry their own picture; everything else shares its material. */
function release(m: THREE.Mesh) {
  m.geometry.dispose();
  if (m.name !== 'names') return;
  const mat = m.material as THREE.MeshLambertMaterial;
  mat.map!.dispose();
  mat.dispose();
}

function signTexture(text: string, sub: string) {
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 130;
  const x = c.getContext('2d')!;
  x.fillStyle = '#0a6b45';
  x.fillRect(0, 0, 384, 130);
  x.strokeStyle = '#fff';
  x.lineWidth = 5;
  x.strokeRect(7, 7, 370, 116);
  x.fillStyle = '#fff';
  x.textBaseline = 'middle';
  let size = 54;
  do x.font = `700 ${size}px 'Barlow Condensed', sans-serif`;
  while (x.measureText(text).width > 300 && (size -= 3) > 20);
  x.fillText(text, 26, 46);
  x.font = "600 36px 'Barlow Condensed', sans-serif";
  x.fillText(sub, 26, 95);
  x.font = '700 60px sans-serif';
  x.fillText('↑', 326, 72);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
