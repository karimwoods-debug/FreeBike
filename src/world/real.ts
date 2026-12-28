/**
 * The world around a real road. Far too big to build in one go, so land, road and buildings
 * come and go in tiles around the rider, a few milliseconds of work per frame.
 */
import * as THREE from 'three';
import { mulberry32, type Route } from './route';
import type { RealLine } from './line';
import { LAND, sampleGrid, type Building, type RealData } from './real-data';
import { KIND, horizonMaterial, type RealStyle } from './real-materials';
import { landmark, train, type Marks } from './landmarks';

const TILE = 320;
const SPAN = 100; // samples of the line (200 m)

/** Collects triangles for the "solid" material. */
export class Solid {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  f: number[] = [];
  color = new THREE.Color();
  kind: number = KIND.plain;
  seed = 0;
  height = 0;

  paint(color: THREE.ColorRepresentation, kind: number = KIND.plain, seed = 0, height = 0) {
    this.color.set(color);
    this.kind = kind;
    this.seed = seed;
    this.height = height;
    return this;
  }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(this.color.r, this.color.g, this.color.b);
    this.uv.push(u, v);
    this.f.push(this.kind, this.seed, this.height);
  }
  tri(a: number[], b: number[], c: number[], uv: number[]) {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    this.vert(a[0], a[1], a[2], nx, ny, nz, uv[0], uv[1]);
    this.vert(b[0], b[1], b[2], nx, ny, nz, uv[2], uv[3]);
    this.vert(c[0], c[1], c[2], nx, ny, nz, uv[4], uv[5]);
  }
  quad(a: number[], b: number[], c: number[], d: number[], u: number, v0: number, v1: number, u0 = 0) {
    this.tri(a, b, c, [u0, v0, u0 + u, v0, u0 + u, v1]);
    this.tri(a, c, d, [u0, v0, u0 + u, v1, u0, v1]);
  }
  /** Any three.js shape, placed by a matrix. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4) {
    const q = g.index ? g.toNonIndexed() : g;
    q.applyMatrix4(m);
    const [p, n] = [q.attributes.position, q.attributes.normal];
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      this.vert(x, y, z, n.getX(i), n.getY(i), n.getZ(i), x + z, y);
    }
    if (q !== g) q.dispose();
    g.dispose();
    return this;
  }
  /** Box standing on (x, y, z), turned to face `yaw`. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number) {
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const at = (a: number, b: number, up: number) => [x + a * c + b * s, y + up, z - a * s + b * c];
    const [p, q, r, t] = [at(-w / 2, d / 2, 0), at(w / 2, d / 2, 0), at(w / 2, -d / 2, 0), at(-w / 2, -d / 2, 0)];
    const [p1, q1, r1, t1] = [at(-w / 2, d / 2, h), at(w / 2, d / 2, h), at(w / 2, -d / 2, h), at(-w / 2, -d / 2, h)];
    this.quad(p, q, q1, p1, w, 0, h);
    this.quad(q, r, r1, q1, d, 0, h);
    this.quad(r, t, t1, r1, w, 0, h);
    this.quad(t, p, p1, t1, d, 0, h);
    this.quad(p1, q1, r1, t1, w, 0, d);
    return this;
  }
  mesh(mat: THREE.Material) {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aF', new THREE.Float32BufferAttribute(this.f, 3));
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
}

interface Piece {
  x: number;
  z: number;
  r: number;
  build(): (THREE.Object3D | null)[];
  live: THREE.Object3D[] | null;
}

const PAINTS = ['#e9e2d2', '#d8c8a8', '#f1efe8', '#c9d3cf', '#d9b9a0', '#b9c8d2', '#e3d38f', '#c4b7aa', '#a9c0a0', '#dcd8d0'];
const TILES = ['#8f3d22', '#7a3520', '#9c4a2a', '#6b3a2a', '#5a4438', '#7d4b35'];
const GLASS = ['#5d8296', '#4f6f86', '#7c8f94', '#3f6470', '#8a8272', '#55727a'];

export class RealLand {
  readonly group = new THREE.Group();
  readonly line: RealLine;
  private pieces: Piece[] = [];
  private cells = new Map<number, number[]>();
  private taken: Uint8Array;
  private box: { x: number; z: number; w: number; h: number };
  private last = { x: Infinity, z: Infinity, done: false };
  private coarse!: { geo: THREE.BufferGeometry; quads: { x: number; z: number; idx: number[] }[]; key: string };
  private owned: { dispose(): void }[] = [];
  private trains: ((t: number) => void) | null = null;
  private city: boolean;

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
    this.group.name = 'real';
  }

  /** Separate from the constructor: trees are planted in between. */
  build() {
    this.horizon();
    this.tiles();
    this.spans();
    this.towers();
    const marks = this.route.def.real!.file.marks as unknown as Marks;
    const s = new Solid();
    landmark(s, marks, this);
    this.keep(s.mesh(this.style.solid));
    this.signs();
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

  private key(x: number, z: number) {
    return (Math.floor(x / 110) + 2000) * 5000 + Math.floor(z / 110) + 2000;
  }

  /** Distance to the middle of the road, its half-width there, its height, and the nearest sample. */
  road(x: number, z: number): { d: number; w: number; y: number; i: number } {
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
    return bi < 0 ? { d: Infinity, w: 0, y: 0, i: 0 } : { d: Math.sqrt(best), w: l.w[bi], y: sy / sw, i: bi };
  }

  height(x: number, z: number): number {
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
      const off = side * (l.w[i] + (street ? 2.2 + rnd() * 1.2 : 5 + rnd() ** 1.7 * reach));
      const x = l.x[i] + l.lx[i] * off + (street ? 0 : (rnd() - 0.5) * 60);
      const z = l.z[i] + l.lz[i] * off + (street ? 0 : (rnd() - 0.5) * 60);
      if (this.built(x, z) || this.square(x, z, 1.5)) continue;
      const r = this.road(x, z);
      if (r.d < r.w + 2) continue;
      if (!street) {
        const kind = this.land(x, z);
        const odds = [0.4, 1, 0.05, this.city ? 0.18 : 0.4, 0.15, 0.5][kind] ?? 0.3;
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
    const byTile = new Map<string, Building[]>();
    for (const b of this.data.buildings) {
      if (b.h > 60) continue; // always drawn, see towers()
      const k = `${Math.floor(b.x / TILE)},${Math.floor(b.z / TILE)}`;
      const list = byTile.get(k);
      if (list) list.push(b);
      else byTile.set(k, [b]);
    }
    const [x1, z1] = [near.x + (near.nx - 1) * near.cell, near.z + (near.nz - 1) * near.cell];
    for (let j = Math.ceil(near.z / TILE); (j + 1) * TILE < z1; j++)
      for (let i = Math.ceil(near.x / TILE); (i + 1) * TILE < x1; i++) {
        const [x, z] = [(i + 0.5) * TILE, (j + 0.5) * TILE];
        this.pieces.push({ x, z, r: TILE * 0.71, live: null, build: () => [this.ground(i * TILE, j * TILE), this.block(byTile.get(`${i},${j}`), i * TILE, j * TILE)] });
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
        this.style.tint(c, land, this.noise(x / 90, z / 90, 2), THREE.MathUtils.smoothstep(1 - n.y, 0.16, 0.34));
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

  private nearRoad(x: number, z: number) {
    const r = this.road(x, z);
    return r.d < r.w + 7;
  }

  // --------------------------------------------------------- buildings --

  private block(list: Building[] = [], x0?: number, z0?: number) {
    const s = new Solid();
    for (const b of list) this.house(s, b);
    if (this.city && x0 !== undefined) this.lanes(s, x0, z0!);
    return s.mesh(this.style.solid);
  }

  /** The map file keeps only the bigger city buildings; small houses fill the back streets. */
  private lanes(s: Solid, x0: number, z0: number) {
    if (this.road(x0 + TILE / 2, z0 + TILE / 2).d > 330 && this.road(x0, z0).d > 330 && this.road(x0 + TILE, z0 + TILE).d > 330) return;
    const rnd = mulberry32(Math.round(x0 * 3 + z0 * 7));
    const turn = rnd() * 0.5 - 0.25;
    const [c, sn] = [Math.cos(turn), Math.sin(turn)];
    for (let a = 7; a < TILE; a += 14)
      for (let b = 8; b < TILE; b += 17) {
        if (rnd() < 0.2 || Math.floor(a / 14) % 5 === 4) continue;
        const [x, z] = [x0 + a + rnd() * 2, z0 + b + rnd() * 3];
        const [w, d] = [4 + rnd() * 2.2, 5 + rnd() * 2.6];
        if (this.land(x, z) !== LAND.town || this.square(x, z, 1)) continue;
        const r = this.road(x, z);
        if (r.d < r.w + 13 || r.d > 420) continue;
        const corner = ([p, q]: number[]) => [x + p * c + q * sn, z - p * sn + q * c];
        const box = [[-w, d], [w, d], [w, -d], [-w, -d]].map(corner);
        if (this.built(x, z) || box.some(([p, q]) => this.built(p, q))) continue;
        this.house(s, { p: new Float32Array(box.flat()), h: 3.6 + Math.floor(rnd() * 2.4) * 3.2, kind: 0, x, z });
      }
  }

  private towers() {
    // The skyline shows from afar: a few big meshes, always there.
    const tall = this.data.buildings.filter((b) => b.h > 60).sort((a, b) => a.z - b.z);
    for (let i = 0; i < tall.length; i += 40) this.keep(this.block(tall.slice(i, i + 40)));
  }

  private house(s: Solid, b: Building) {
    const rnd = mulberry32(Math.round(b.x * 7 + b.z * 13));
    const n = b.p.length / 2;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area += b.p[j * 2] * b.p[i * 2 + 1] - b.p[i * 2] * b.p[j * 2 + 1];
    }
    area = Math.abs(area) / 2;
    const r = this.road(b.x, b.z);
    const y = this.height(b.x, b.z) + 0.2;
    const seed = rnd();
    const front = r.d < r.w + 24 + Math.sqrt(area) / 2;
    const kind =
      b.kind === 1 ? KIND.house
      : b.kind === 2 || (area > 1500 && b.h < 32) ? KIND.hall
      : b.h > 60 ? (seed < 0.72 ? KIND.glass : KIND.flats)
      : b.h > 24 ? (seed < 0.5 ? KIND.glass : KIND.flats)
      : front && (this.city || area > 60) && b.h > 4.5 ? KIND.shop
      : KIND.house;
    const pick = (a: string[]) => a[Math.floor(rnd() * a.length)];
    const wall = b.kind === 1 ? '#f2f3ea' : kind === KIND.glass ? pick(GLASS) : kind === KIND.flats ? pick(PAINTS.slice(0, 4)) : pick(PAINTS);
    const top = y + b.h;
    const walls = (p: ArrayLike<number>, y0: number, y1: number, base: number) => {
      const m = p.length / 2;
      let u = 0;
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        const len = Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]);
        s.quad([p[i * 2], y0, p[i * 2 + 1]], [p[j * 2], y0, p[j * 2 + 1]], [p[j * 2], y1, p[j * 2 + 1]], [p[i * 2], y1, p[i * 2 + 1]], len, y0 - base, y1 - base, u);
        u += len;
      }
    };
    s.paint(wall, kind, seed, b.h);
    walls(b.p, y - 5, top, y);
    if (n === 4 && b.h < 14 && area < 900 && (this.city ? seed < 0.62 : seed < 0.86) && kind !== KIND.hall && b.kind !== 2) return this.pitched(s, b, top, pick(TILES), seed);
    // Flat roof with a parapet, and plant rooms or a crown on the tall ones.
    s.paint(b.h > 30 ? '#77787a' : '#8d8880', KIND.roof, seed, b.h);
    const shape = Array.from({ length: n }, (_, i) => new THREE.Vector2(b.p[i * 2], -b.p[i * 2 + 1]));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape, [])) {
      const v = [i, j, k].map((q) => [b.p[q * 2], top - 0.02, b.p[q * 2 + 1]]);
      s.tri(v[0], v[1], v[2], v.flatMap((q) => [q[0], q[2]]));
    }
    if (b.h > 14) {
      const scaled = (k: number) => Array.from(b.p, (v, i) => (i % 2 ? b.z + (v - b.z) * k : b.x + (v - b.x) * k));
      const steps = b.h > 170 ? [[0.8, 0.07], [0.5, 0.06], [0.2, 0.08]] : b.h > 60 ? [[0.72, 0.045]] : [[0.4, 0.09]];
      let base = top;
      for (const [k, share] of steps) {
        const p = scaled(k);
        s.paint(wall, b.h > 170 ? kind : KIND.plain, seed, b.h);
        walls(p, base - 0.1, base + b.h * share, y);
        base += b.h * share;
        s.paint('#77787a', KIND.roof, seed, b.h);
        for (const [i, j, q] of THREE.ShapeUtils.triangulateShape(shape, [])) {
          const v = [i, j, q].map((o) => [p[o * 2], base, p[o * 2 + 1]]);
          s.tri(v[0], v[1], v[2], v.flatMap((o) => [o[0], o[2]]));
        }
      }
    }
    if (b.kind === 1) this.dome(s, b, top, Math.sqrt(area));
  }

  private dome(s: Solid, b: Building, top: number, size: number) {
    const r = Math.min(4.5, size * 0.26);
    s.paint(['#2f7d5b', '#c9a23a', '#3a78a8'][Math.floor(Math.abs(b.x)) % 3], KIND.plain);
    s.add(new THREE.LatheGeometry([[1, 0], [1.06, 0.25], [0.98, 0.6], [0.7, 0.95], [0.32, 1.2], [0.06, 1.38], [0, 1.6]].map(([a, h]) => new THREE.Vector2(a * r, h * r)), 18), new THREE.Matrix4().makeTranslation(b.x, top, b.z));
    s.paint('#f2f3ea');
    s.add(new THREE.CylinderGeometry(0.7, 0.9, b.h + 9, 8), new THREE.Matrix4().makeTranslation(b.p[0], top - b.h / 2 + 4.5, b.p[1]));
    s.paint('#c9a23a');
    s.add(new THREE.ConeGeometry(1, 2.4, 8), new THREE.Matrix4().makeTranslation(b.p[0], top + 10.2, b.p[1]));
  }

  /** Tiled roof, hipped or gabled, with eaves. */
  private pitched(s: Solid, b: Building, top: number, color: string, seed: number) {
    const c = [0, 1, 2, 3].map((i) => {
      const [dx, dz] = [b.p[i * 2] - b.x, b.p[i * 2 + 1] - b.z];
      const k = 1 + 0.75 / Math.max(2, Math.hypot(dx, dz));
      return [b.x + dx * k, b.z + dz * k];
    });
    const len = (i: number) => Math.hypot(c[(i + 1) % 4][0] - c[i][0], c[(i + 1) % 4][1] - c[i][1]);
    const o = len(0) >= len(1) ? 0 : 1; // first long side
    const [long, short] = [len(o), len(o + 1)];
    const rise = Math.min(4.2, short * 0.32);
    const inset = Math.min(0.5, (short * (seed < 0.4 ? 0.5 : 0.06)) / long);
    const q = [0, 1, 2, 3].map((i) => c[(o + i) % 4]);
    const mid = (a: number[], d: number[]) => [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2];
    const [e0, e1] = [mid(q[0], q[3]), mid(q[1], q[2])];
    const ridge = (t: number) => [e0[0] + (e1[0] - e0[0]) * t, top + rise, e0[1] + (e1[1] - e0[1]) * t];
    const [r0, r1] = [ridge(inset), ridge(1 - inset)];
    const y = top - 0.15;
    const v = q.map(([x, z]) => [x, y, z]);
    const slope = Math.hypot(short / 2, rise);
    s.paint(color, KIND.tiles, seed, b.h);
    s.quad(v[0], v[1], r1, r0, long, 0, slope);
    s.quad(v[2], v[3], r0, r1, long, 0, slope);
    s.tri(v[1], v[2], r1, [0, 0, short, 0, short / 2, slope]);
    s.tri(v[3], v[0], r0, [0, 0, short, 0, short / 2, slope]);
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
      if (w > 7.5) {
        // Twin street lamps.
        for (const side of [-1, 1]) {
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
        const drop = l.y[i] - sampleGrid(this.data.near, l.x[i] + l.lx[i] * side * (w + 32), l.z[i] + l.lz[i] * side * (w + 32));
        if (w < 7.5 && drop > 5) {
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
          else if (land !== LAND.town ? rnd() < 0.55 : off > w + 6 && rnd() < (this.city ? 0.08 : 0.3)) this.bush(s, x, this.height(x, z), z, 0.5 + rnd() * 1.1, 0.7 + rnd() * 0.8, ['#4c7a2a', '#5f8f34', '#3f6d2e', '#7a9a3c'][Math.floor(rnd() * 4)], rnd);
        }
      }
      // Hedge and trees-to-be along a planted middle.
      const isle = 2 * l.s[i] - w;
      if (isle > 1.5 && isle < 8 && !under(i) && i % 4 === 0) {
        const p = this.beside(i, 0);
        this.bush(s, p.x, p.y + 0.2, p.z, Math.min(1.5, isle * 0.4), 0.9, i % 24 ? '#4c7a2a' : '#b8476a', rnd);
      }
    }
    if (via) this.viaduct(s, a, b, via);
    return s.mesh(this.style.solid);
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
    const L = this.last;
    const first = L.x === Infinity;
    if (!first && L.done && Math.hypot(x - L.x, z - L.z) < 12) return;
    const t0 = performance.now();
    const want: { p: Piece; d: number }[] = [];
    let changed = false;
    for (const p of this.pieces) {
      const d = Math.hypot(p.x - x, p.z - z) - p.r;
      if (!p.live && d < reach) want.push({ p, d });
      else if (p.live && d > reach + 160) {
        for (const o of p.live) {
          this.group.remove(o);
          (o as THREE.Mesh).geometry.dispose();
        }
        p.live = null;
        changed = true;
      }
    }
    want.sort((a, b) => a.d - b.d);
    let n = 0;
    for (const { p } of want) {
      if (!first && performance.now() - t0 > 4) break;
      p.live = p.build().filter((o) => !!o);
      for (const o of p.live) this.group.add(o);
      changed = true;
      n++;
    }
    L.x = x;
    L.z = z;
    L.done = n === want.length;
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
    for (const p of this.pieces) for (const o of p.live ?? []) (o as THREE.Mesh).geometry.dispose();
    for (const o of this.owned) o.dispose();
  }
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
