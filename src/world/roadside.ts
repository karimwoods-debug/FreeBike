/** What stands beside a real road: mapped crossings, lights, stops and bridges, shop names, and parked things. */
import * as THREE from 'three';
import { mulberry32 } from './route';
import { USE, type Building, type Extra, type Sign } from './real-data';
import type { RealStyle } from './real-materials';
import type { Piece, RealLand } from './real';
import type { Site } from './buildings';
import type { Solid } from './solid';
import { BOARD, chainOf } from './minimart';
import { banana, busStop, footbridge, palm, signal } from './props';
import type { Parked, VehicleId } from './vehicles';

/** Mapped objects between samples a and b of the line. */
export function objects(s: Solid, land: RealLand, extra: Extra, a: number, b: number) {
  const l = land.line;
  for (const [type, at, side] of extra.objects) {
    const i = Math.round(at / 2);
    if (i < a || i >= b || i < 3 || i > l.n - 4) continue;
    const w = l.w[i];
    if (type === 0) {
      s.paint('#dcdcd6');
      const isle = Math.max(0, 2 * l.s[i] - w);
      const [dx, dz] = [-l.lz[i] * 1.6, l.lx[i] * 1.6];
      for (let o = -w + 0.6; o < w - 0.4; o += 1.1) {
        if (Math.abs(o + 0.27) < isle + 0.3) continue;
        const [p, q] = [land.beside(i, o), land.beside(i, o + 0.55)];
        const y = p.y + 0.085;
        s.quad([q.x - dx, y, q.z - dz], [p.x - dx, y, p.z - dz], [p.x + dx, y, p.z + dz], [q.x + dx, y, q.z + dz], 0.55, 0, 3.2);
      }
    } else if (type === 1) {
      const [p, q] = [land.beside(i, w + 0.8), land.beside(i, -w - 0.8)];
      const arm = Math.min(4.5, w * 0.6);
      signal(s, p.x, p.y, p.z, p.yaw + Math.PI, arm);
      signal(s, q.x, q.y, q.z, p.yaw, arm);
    } else if (type === 2) {
      const p = land.beside(i, side * (w + 2.1));
      if (land.beside(i, 0).y > -99) busStop(s, p.x, p.y + 0.2, p.z, p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2));
    } else {
      const p = land.beside(i, 0);
      footbridge(s, p.x, p.y, p.z, p.yaw, w);
    }
  }
}

/** What stands at the kerb; the more often a name is listed, the more of them there are. */
const BIKES: VehicleId[] = ['vario', 'vario', 'vario', 'pcx', 'pcx', 'mxking', 'cub', 'vespa'];
const CARS: VehicleId[] = ['innova', 'innova', 'innova', 'xenia', 'xenia', 'xenia', 'krista', 'karimun', 'hiace', 'carry', 'kijangpu', 'l300'];
const PAINT = ['#e9eae8', '#e9eae8', '#b9bdc0', '#8f9498', '#2b2d30', '#2b2d30', '#7c1f22', '#28415f', '#8d8168'];
const BIKE_PAINT = ['#f0f0ee', '#c22a2c', '#2c2e31', '#2456a0', '#9aa0a4', '#7a1f2b'];

/** Bikes, cars, food carts and garden plants in front of a building: kinds and spots are ours, not mapped. */
export function frontage(s: Solid, lot: Parked[], b: Building, site: Site, land: RealLand) {
  if (site.d < 2.2 || site.icon) return;
  const rnd = mulberry32(Math.round(b.x * 3 - b.z * 5));
  const shop = site.named || b.kind === USE.shop || b.kind === USE.food || b.kind === USE.minimart;
  // Along the wall that looks at the road.
  let best = { v: 0, x0: 0, z0: 0, dx: 0, dz: 0, len: 0 };
  for (let i = 0; i < b.p.length; i += 2) {
    const j = (i + 2) % b.p.length;
    const [ex, ez] = [b.p[j] - b.p[i], b.p[j + 1] - b.p[i + 1]];
    const len = Math.hypot(ex, ez) || 1;
    const v = ((-ez * site.tx + ex * site.tz) / len) * Math.min(len, 20);
    if (v > best.v) best = { v, x0: b.p[i], z0: b.p[i + 1], dx: ex / len, dz: ez / len, len };
  }
  if (best.len < 3) return;
  const yaw = Math.atan2(-best.dz, best.dx);
  const put = (t: number, out: number, size: number): [number, number, number] | null => {
    const [x, z] = [best.x0 + best.dx * best.len * t - best.dz * out, best.z0 + best.dz * best.len * t + best.dx * out];
    const r = land.road(x, z);
    if (r.d < r.w + size) return null;
    return [x, land.level(x, z) + 0.05 + (r.d < r.w + 3.2 ? 0.7 : 0), z];
  };
  const park = (p: number[], turn: number, id: VehicleId, color: string) => lot.push({ id, x: p[0], y: p[1], z: p[2], yaw: turn, color });
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const bike = (p: number[], turn: number) => park(p, turn, pick(BIKES), pick(BIKE_PAINT));
  const car = (p: number[], turn: number) => park(p, turn, pick(CARS), pick(PAINT));
  if (shop) {
    const n = Math.min(6, Math.floor((best.len / 2.2) * rnd()));
    const start = rnd() * 0.5;
    for (let k = 0; k < n; k++) {
      const p = put(start + (k * 0.85) / best.len, 2.1, 1.3);
      if (p && start + (k * 0.85) / best.len < 0.98) bike(p, yaw + 0.25 + (rnd() - 0.5) * 0.2);
    }
    if (site.d > 7 && best.len > 6 && rnd() < 0.7) {
      const p = put(0.75, 4, 2.4);
      if (p) car(p, yaw + (rnd() < 0.5 ? 0 : Math.PI));
    } else if (rnd() < 0.16) {
      const p = put(0.8, 2.4, 2);
      if (p) park(p, yaw, rnd() < 0.6 ? 'bakso' : 'lapak', '#ffffff');
    }
  } else if (b.h < 12) {
    const p = put(rnd() < 0.5 ? 0.08 : 0.92, 2.6, 2.6);
    if (p && rnd() < 0.5) {
      if (rnd() < 0.55) banana(s, ...p, rnd() * 6);
      else palm(s, ...p, 5 + rnd() * 5, rnd() * 6);
    }
    if (site.d > 8 && rnd() < 0.25) {
      const q = put(0.5, 3.4, 3);
      if (q) car(q, yaw + Math.PI);
    }
  }
}

const LOOK: Record<number, [string, string][]> = {
  [USE.food]: [['#b3261e', '#fff3d6'], ['#f1c232', '#7a1712'], ['#1f6b3a', '#fff8df'], ['#f6f1e4', '#a3201a'], ['#3b2a20', '#f3d9a0']],
  [USE.minimart]: [['#f7f7f4', '#1f4f9e'], ['#f7f7f4', '#c8232a']],
  [USE.hotel]: [['#16324a', '#f2e3b8'], ['#f3efe4', '#5a3a1c'], ['#4a1d24', '#f4e6c4']],
  [USE.office]: [['#e9edf0', '#123f73'], ['#123f73', '#ffffff'], ['#0b5c56', '#ffffff']],
  [USE.fuel]: [['#f4f4f2', '#c8202c']],
  [USE.mosque]: [['#0f6a4a', '#ffffff']],
  [USE.civic]: [['#ecebe4', '#1b2f55'], ['#1b2f55', '#ffffff']],
  [USE.hospital]: [['#ffffff', '#0a7a5a'], ['#0a6a8a', '#ffffff']],
};
const PLAIN: [string, string][] = [['#1c4f9c', '#ffffff'], ['#c62f27', '#ffffff'], ['#f3c929', '#1b1b1b'], ['#f5f3ec', '#1c3d7a'], ['#1f7a43', '#ffffff'], ['#e8671f', '#ffffff'], ['#232629', '#f2f2f2'], ['#f5f3ec', '#b3261e']];

const [CW, CH] = [256, 64];
const COLS = 4;

/** The real names, painted per 160 m of road and only near the rider. Plain lettering, no logos. */
export function signPieces(land: RealLand, extra: Extra, style: RealStyle, marts: Set<Sign>): Piece[] {
  const groups = new Map<number, { wall: Sign[]; pole: Extra['poles'] }>();
  const at = (i: number) => {
    const k = Math.floor(i / 80);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { wall: [], pole: [] }));
    return g;
  };
  for (const g of extra.signs) {
    const r = land.road(g[0] / 10, g[1] / 10);
    if (r.d < 90) at(r.i).wall.push(g);
    // Minimarkets close to the road also have their name on a post at the kerb.
    const l = land.line;
    if (marts.has(g) && r.d < r.w + 26 && !extra.poles.some((p) => Math.abs(p[0] - r.i * 2) < 14)) at(r.i).pole.push([r.i * 2, Math.sign((g[0] / 10 - l.x[r.i]) * l.lx[r.i] + (g[1] / 10 - l.z[r.i]) * l.lz[r.i]) || 1, g[5], g[6]]);
  }
  for (const p of extra.poles) at(Math.round(p[0] / 2)).pole.push(p);
  const l = land.line;
  return [...groups].map(([k, g]) => {
    const m = Math.min(l.n - 1, k * 80 + 40);
    return { x: l.x[m], z: l.z[m], r: 100, reach: 260, live: null, build: () => [paintSigns(land, g.wall, g.pole, style, marts)] };
  });
}

function paintSigns(land: RealLand, wall: Sign[], pole: Extra['poles'], style: RealStyle, marts: Set<Sign>) {
  const total = wall.length + pole.length;
  const rows = Math.ceil(total / COLS);
  const c = document.createElement('canvas');
  c.width = CW * COLS;
  c.height = CH * rows;
  const x = c.getContext('2d')!;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  let n = 0;
  const cell = (name: string, use: number, ratio: number) => {
    const [cx, cy] = [(n % COLS) * CW, Math.floor(n / COLS) * CH];
    n++;
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    const set = LOOK[use] ?? PLAIN;
    const chain = chainOf(name);
    const [bg, ink] = chain ? [chain.board, chain.ink] : set[h % set.length];
    x.fillStyle = bg;
    x.fillRect(cx, cy, CW, CH);
    x.fillStyle = ink;
    x.globalAlpha = 0.35;
    x.fillRect(cx, cy + CH - 5, CW, 5);
    x.globalAlpha = 1;
    // Lettering drawn so that it looks right once stretched over the board.
    const text = chain ? chain.name : h % 3 ? name : name.toUpperCase();
    const size = chain ? 60 : 40;
    x.font = `${h % 5 < 2 ? 800 : 700} ${size}px 'Barlow Condensed', 'Arial Narrow', sans-serif`;
    const squash = CW / CH / ratio;
    const fit = Math.min(1, (CW * 0.92) / (x.measureText(text).width * squash));
    x.save();
    x.translate(cx + CW / 2, cy + CH / 2 - 1);
    x.scale(squash * fit, Math.max(fit, 0.55));
    x.fillText(text, 0, 0);
    x.restore();
    return [(cx + 1) / c.width, 1 - (cy + 1) / c.height, (cx + CW - 1) / c.width, 1 - (cy + CH - 1) / c.height];
  };
  const board = (px: number, py: number, pz: number, rot: number, w: number, h: number, t: number[]) => {
    const [nx, nz] = [Math.sin(rot), Math.cos(rot)];
    const at = (a: number, b: number) => [px + nz * a, py + b, pz - nx * a];
    const [p, q, r, s] = [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)];
    pos.push(...p, ...q, ...r, ...p, ...r, ...s);
    for (let i = 0; i < 6; i++) nor.push(nx, 0, nz);
    uv.push(t[0], t[3], t[2], t[3], t[2], t[1], t[0], t[3], t[2], t[1], t[0], t[1]);
  };
  for (const g of wall) {
    const [sx, sz, rot, wide, row, use, name] = g;
    const r = rot / 100;
    if (marts.has(g)) {
      // On the light box of the shop front.
      const w = Math.min(5.2, wide / 10);
      board(sx / 10 + Math.sin(r) * BOARD.out, land.level(sx / 10, sz / 10) + 0.12 + BOARD.up + 0.08, sz / 10 + Math.cos(r) * BOARD.out, r, w, 0.98, cell(name, use, w / 0.98));
      continue;
    }
    const big = use === USE.hotel || use === USE.office || use === USE.mall || use === USE.civic || use === USE.hospital || use === USE.mosque;
    const out = use === USE.minimart ? 1.15 : row || big ? 1.05 : 0.3;
    const w = wide / 10;
    const h = Math.min(big ? 1.5 : 1, Math.max(0.55, w / 3.4));
    const [px, pz] = [sx / 10 + Math.sin(r) * out, sz / 10 + Math.cos(r) * out];
    board(px, land.level(sx / 10, sz / 10) + 0.12 + (use === USE.minimart ? 4.02 : (big ? 5.4 : 3.68) + row * 3.5), pz, r, w, h, cell(name, use, w / h));
  }
  for (const [at, side, use, name] of pole) {
    const i = Math.max(1, Math.min(land.line.n - 2, Math.round(at / 2)));
    const p = land.beside(i, side * (land.line.w[i] + 2.5));
    const t = cell(name, use, 2.6);
    for (const [rot, d] of [[p.yaw, 0.05], [p.yaw + Math.PI, 0.05]]) board(p.x + Math.sin(rot) * d, p.y + 3.1, p.z + Math.cos(rot) * d, rot, 2.6, 1, t);
    // Its two legs, in the darkest corner of the board's own colour.
    for (const o of [-1, 1]) for (const rot of [p.yaw, p.yaw + Math.PI]) board(p.x + land.line.lx[i] * o, p.y + 1.2, p.z + land.line.lz[i] * o, rot, 0.09, 2.9, [t[0], t[1], t[0], t[1]]);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const m = new THREE.Mesh(g, style.sign(map));
  m.name = 'names';
  return m;
}
