/** Hand-made versions of the places everybody knows. */
import * as THREE from 'three';
import { KIND } from './real-materials';
import type { RealLand } from './real';
import type { Solid } from './solid';

export interface Marks {
  monas?: [number, number];
  hi?: number;
  attaawun?: [number, number];
}

const at = (x: number, y: number, z: number, turn = 0) => new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z);
const lathe = (p: number[][], n: number) => new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), n);

export function landmark(s: Solid, m: Marks, land: RealLand) {
  if (m.monas) monas(s, ...m.monas, land);
  if (m.hi) welcome(s, m.hi >> 1, land);
  if (m.attaawun) attaawun(s, ...m.attaawun, land);
}

/** The National Monument, 132 m with its gilded flame. */
function monas(s: Solid, x: number, z: number, land: RealLand) {
  const y = land.height(x, z);
  const R2 = Math.SQRT2; // four-sided lathes: radius to the corner
  s.paint('#cfc9bb').add(lathe([[0, 0.6], [60, 0.6], [62, 0]].reverse(), 48), at(x, y, z));
  s.paint('#f0ece2');
  const square = (p: number[][]) => s.add(lathe(p.map(([r, h]) => [r * R2, h]), 4).toNonIndexed(), at(x, y, z, Math.PI / 4));
  const flat = (p: number[][]) => {
    for (let i = 0; i + 1 < p.length; i++) square([p[i], p[i + 1]]);
  };
  // The cup, then the shaft growing out of it, and the lookout.
  flat([[9, 0], [7.5, 3], [9, 7], [13.5, 12], [20.5, 16], [22.5, 17], [22.5, 18.6], [21.5, 18.6], [21.5, 17.6], [7, 17.6]]);
  flat([[7, 17.6], [5.2, 24], [4.1, 36], [3.4, 55], [2.9, 78], [2.6, 104], [3.2, 108], [5.5, 111], [5.5, 115], [0, 115.3]]);
  s.paint('#3a4348', KIND.glass, 0.4, 4);
  square([[5.55, 112], [5.55, 114.2]]);
  // The flame: a twisting teardrop of gilded bronze.
  s.paint('#f0b52c', KIND.gold);
  const g = lathe([[0.4, 0], [2.4, 1.6], [3.3, 4], [3, 7], [1.9, 10], [0.8, 12.6], [0, 14.5]], 14);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const h = p.getY(i);
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const r = Math.hypot(p.getX(i), p.getZ(i)) * (1 + 0.18 * Math.sin(a * 5 + h * 0.5));
    p.setXYZ(i, Math.cos(a) * r + Math.sin(h * 0.42) * 0.7, h, Math.sin(a) * r);
  }
  g.computeVertexNormals();
  s.add(g, at(x, y + 115.2, z));
}

/** Bundaran HI: the pool, the fountains and the pair waving from their column. */
function welcome(s: Solid, i: number, land: RealLand) {
  const { x, y, z, yaw } = land.beside(i, 0);
  s.paint('#b8b2a6').add(lathe([[13.6, 0], [13.6, 0.9], [12.8, 0.9], [12.8, 0.4]].reverse(), 48), at(x, y, z));
  s.paint('#3f8fa3', KIND.water).add(new THREE.CircleGeometry(12.9, 48).rotateX(-Math.PI / 2), at(x, y + 0.62, z));
  s.paint('#eef6f8');
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * Math.PI * 2;
    const far = k % 2 ? 10.6 : 7.6;
    s.add(new THREE.ConeGeometry(0.28, k % 2 ? 2.6 : 4.4, 6, 1, true), at(x + Math.cos(a) * far, y + 0.6 + (k % 2 ? 1.3 : 2.2), z + Math.sin(a) * far));
  }
  s.paint('#8f8a82').add(lathe([[4.2, 0], [4.2, 1.6], [3.2, 2]].reverse(), 24), at(x, y, z));
  s.paint('#5d5a56');
  for (const o of [-1.1, 1.1]) {
    const p = land.beside(i, o);
    s.box(p.x, y + 1.9, p.z, 1.3, 14, 1.5, yaw);
  }
  s.box(x, y + 15.8, z, 4.4, 0.8, 2.8, yaw);
  // Two bronze figures, arms up, facing the way everybody arrives.
  s.paint('#5e4a2e', KIND.gold);
  for (const o of [-1, 1]) {
    const p = land.beside(i, o * 1.05);
    const limb = (dx: number, h: number, len: number, r: number, lean: number) => {
      const m = new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeRotationZ(lean));
      m.setPosition(p.x + Math.cos(yaw) * dx, y + 16.6 + h, p.z - Math.sin(yaw) * dx);
      s.add(new THREE.CapsuleGeometry(r, len, 4, 8), m);
    };
    limb(-0.24, 1.1, 1.7, 0.24, 0);
    limb(0.24, 1.1, 1.7, 0.24, 0);
    limb(0, 2.9, 1.3, 0.46, 0);
    limb(0, 4.5, 0.2, 0.32, 0);
    limb(o * 0.75, 4.6, 1.8, 0.15, -o * 0.45);
    limb(-o * 0.6, 2.9, 1.4, 0.15, -o * 0.3);
  }
}

/** Masjid Atta'awun, on the last bends below the pass. */
function attaawun(s: Solid, x: number, z: number, land: RealLand) {
  const r = land.road(x, z);
  // Keep clear of the road.
  const l = land.line;
  const out = Math.max(0, r.w + 26 - r.d);
  const [dx, dz] = [(x - l.x[r.i]) / (r.d || 1), (z - l.z[r.i]) / (r.d || 1)];
  x += dx * out;
  z += dz * out;
  const y = land.height(x, z);
  const yaw = Math.atan2(-l.lz[r.i], l.lx[r.i]);
  s.paint('#ece8dc').box(x, y - 5, z, 34, 11, 34, yaw);
  s.paint('#dfe6e2', KIND.glass, 0.2, 6).box(x, y + 1, z, 30, 7, 34.6, yaw);
  s.paint('#f2efe6').box(x, y + 6, z, 36, 1, 36, yaw);
  s.paint('#35806e', KIND.tiles, 0.3);
  for (const [w0, w1, y0, y1] of [[17, 9, 7, 12], [8.4, 4.4, 13.5, 17]]) s.add(lathe([[w0 * Math.SQRT2, y0], [w1 * Math.SQRT2, y1]], 4).toNonIndexed(), at(x, y, z, yaw + Math.PI / 4));
  s.paint('#f2efe6').box(x, y + 11.5, z, 15, 2.4, 15, yaw);
  s.paint('#c9a23a', KIND.gold).add(lathe([[4.4, 0], [4.6, 1.2], [4, 3], [2.6, 4.8], [1, 6.1], [0.12, 7], [0.1, 9]], 20), at(x, y + 17, z));
  const [mx, mz] = [x + dx * 14 + l.lz[r.i] * 14, z + dz * 14 - l.lx[r.i] * 14];
  s.paint('#ece8dc').add(new THREE.CylinderGeometry(1.5, 1.9, 34, 8), at(mx, y + 12, mz));
  s.add(new THREE.CylinderGeometry(2.6, 1.6, 2, 8), at(mx, y + 28, mz));
  s.paint('#35806e').add(new THREE.ConeGeometry(1.9, 6, 8), at(mx, y + 32, mz));
}

/** Two MRT trains, forever passing each other. */
export function train(land: RealLand, mat: THREE.Material) {
  const [from, to] = land.route.def.real!.file.viaduct!;
  const CARS = 6;
  const s = new Shape();
  const one = s.car();
  const mesh = new THREE.InstancedMesh(one, mat, CARS * 2);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.name = 'train';
  const m = new THREE.Matrix4();
  const len = to - from - 160;
  const run = (t: number) => {
    for (let k = 0; k < 2; k++) {
      const way = k ? -1 : 1;
      // 13 m/s, with a rest out of sight at each end.
      const head = ((t * 13 + k * len * 0.45) % (len + 400)) - 200;
      const pos = way > 0 ? from + head : to - head;
      for (let c = 0; c < CARS; c++) {
        const d = pos - way * c * 20.3;
        const i = Math.round(Math.min(to, Math.max(from, d)) / 2);
        const f = d / 2 - i;
        const p = land.beside(i, way * 2.15);
        const l = land.line;
        const hidden = d < from + 10 || d > to - 10;
        // The forward direction is (-lz, lx).
        m.makeRotationY(p.yaw + (way > 0 ? 0 : Math.PI)).setPosition(p.x - l.lz[i] * f * 2, p.y + 9.6 + 1.6, p.z + l.lx[i] * f * 2);
        if (hidden) m.scale(new THREE.Vector3(0, 0, 0));
        mesh.setMatrixAt(k * CARS + c, m);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  return { mesh, run };
}

class Shape {
  /** One carriage, 20 m along z: silver with a blue band and dark windows. */
  car(): THREE.BufferGeometry {
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const uv: number[] = [];
    const f: number[] = [];
    const box = (w: number, h: number, d: number, y: number, z: number, color: string, kind: number) => {
      const g = new THREE.BoxGeometry(w, h, d).translate(0, y + h / 2, z).toNonIndexed();
      pos.push(...g.attributes.position.array);
      nor.push(...g.attributes.normal.array);
      const c = new THREE.Color(color);
      for (let i = 0; i < g.attributes.position.count; i++) {
        col.push(c.r, c.g, c.b);
        uv.push(pos[pos.length - 1], 0);
        f.push(kind, 0, 0);
      }
      g.dispose();
    };
    box(2.9, 3.3, 19.8, 0.5, 0, '#c9ced2', KIND.plain);
    box(2.94, 0.45, 19.6, 1.05, 0, '#1d3f94', KIND.plain);
    for (let k = -2; k <= 2; k++) box(2.96, 1.05, 2.6, 1.9, k * 3.8, '#1a2228', KIND.gold);
    box(2.2, 0.35, 16, 3.75, 0, '#8d9498', KIND.plain);
    const g = new THREE.BufferGeometry();
    for (const [n, a, k] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['uv', uv, 2], ['aF', f, 3]] as const) g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    return g;
  }
}
