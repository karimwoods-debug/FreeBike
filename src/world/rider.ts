import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bake, glossMaterial, type Palette } from './models';
import { item } from '../shop';

/**
 * Cyclist + bike assembled from the Blender parts, with pedalling legs driven
 * by two-bone IK, rotating wheels, and a bit of body sway. About 10 draw calls.
 * Local +Z is forward, +Y is up.
 */
export interface RiderLook {
  /** Shop item ids. */
  bike: string;
  wheels: string;
  helmet: string;
  kit: string;
  /** Paint index of the bike. */
  paint?: number;
  /** Jersey colour of the free club kit. */
  jersey: string;
  helmetColor?: string;
  skin?: string;
  hair?: string;
  /** Wears a hijab (the simple graphics; Ultra riders have theirs modelled). */
  hijab?: boolean;
}

/** Riders who wear a hijab. */
export const HIJABI = new Set(['amara', 'elin']);

const AXLE_Y = 0.34;
const REAR_Z = -0.5;
const FRONT_Z = 0.52;
const HIP = { x: 0.085, y: 0.985, z: -0.165 };
const THIGH = 0.435;
const SHIN = 0.425;
const CRANK = 0.17;

let material: THREE.MeshPhongMaterial | null = null;
let shadowMat: THREE.MeshBasicMaterial | null = null;
let shadowGeo: THREE.PlaneGeometry | null = null;

/** Soft dark blob; far cheaper than a shadow map. */
export function shadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.45, 'rgba(0,0,0,0.62)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function kitColors(look: RiderLook): Palette {
  return item(look.kit).colors ?? { jersey: look.jersey };
}

/** A deeper shade of the jersey, so it goes with every kit. */
export function hijabColor(kit: Palette): THREE.Color {
  const c = new THREE.Color(kit.jersey ?? '#e8452c');
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  return c.setHSL(hsl.h, Math.min(hsl.s, 0.8), Math.min(0.24, Math.max(0.1, hsl.l * 0.42)));
}

/** What the game needs from a rider, whichever graphics preset drew it. */
export interface RiderView {
  readonly root: THREE.Group;
  update(dt: number, cadenceRpm: number, speed: number): void;
  setDetail?(near: boolean): void;
  /** Seen through the rider's own eyes: only forearms, hands and bike are drawn. */
  setFirstPerson(on: boolean): void;
  dispose(): void;
}

/** First person: bend an arm down behind the wrist, so it leaves the picture at a lower corner. */
export function dropElbow(at: THREE.Vector3) {
  const back = Math.max(0, 0.47 - at.z);
  at.set(at.x + Math.sign(at.x) * back * 0.35, at.y - back * 1.3, at.z - back * 0.6);
}

/** A copy of `g` with only the triangles whose corners all pass `keep`; `move` may shift those corners. */
export function filterTriangles(g: THREE.BufferGeometry, keep: (vertex: number) => boolean, move?: (vertex: number, at: THREE.Vector3) => void): THREE.BufferGeometry {
  const idx = g.index!;
  const map = new Map<number, number>();
  const index: number[] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const t = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    if (!t.every(keep)) continue;
    for (const v of t) {
      if (!map.has(v)) map.set(v, map.size);
      index.push(map.get(v)!);
    }
  }
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) {
    const src = a as THREE.BufferAttribute;
    const size = src.itemSize;
    const data = new (src.array.constructor as Float32ArrayConstructor)(map.size * size);
    const b = new THREE.BufferAttribute(data, size, src.normalized);
    for (const [v, n] of map) for (let k = 0; k < size; k++) b.setComponent(n, k, src.getComponent(v, k));
    out.setAttribute(name, b);
  }
  if (move) {
    const at = new THREE.Vector3();
    const moved = new THREE.BufferAttribute(new Float32Array(map.size * 3), 3); // packed positions could not hold the new range
    for (const [v, n] of map) {
      move(v, at.fromBufferAttribute(out.attributes.position, n));
      moved.setXYZ(n, at.x, at.y, at.z);
    }
    out.setAttribute('position', moved);
  }
  out.setIndex(index);
  return out;
}

interface Leg {
  thigh: THREE.Mesh;
  shin: THREE.Mesh;
  foot: THREE.Mesh;
  side: number;
}

export class RiderModel implements RiderView {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private wheels: THREE.Mesh[] = [];
  private legs: Leg[] = [];
  private crank: THREE.Mesh;
  private crankAngle = 0;
  private wheelAngle = 0;
  private geos: THREE.BufferGeometry[] = [];
  private still?: THREE.Mesh;
  private bikeVerts = 0;
  private views: THREE.BufferGeometry[] = [];

  /** `rider: false` builds just the bike (shop display). */
  constructor(look: RiderLook, opts: { rider?: boolean; shadow?: boolean } = {}) {
    const rider = opts.rider ?? true;
    material ??= glossMaterial();
    this.root.add(this.body);

    const bike = item(look.bike);
    const wheels = item(look.wheels);
    const [paint, paint2] = bike.paints![look.paint ?? 0] ?? bike.paints![0];
    const helmet = item(look.helmet);
    const colors: Palette = { paint, paint2, ...kitColors(look) };
    if (look.skin) colors.skin = look.skin;
    if (look.hair) colors.hair = look.hair;

    this.bikeVerts = this.mesh([bike.model!], colors).geometry.attributes.position.count;
    if (rider) {
      if (look.hijab) colors.hair = `#${hijabColor(colors).getHexString()}`;
      this.mesh(['rider_body'], colors);
      if (look.hijab) this.body.add(this.hijab(colors.hair));
      this.mesh([helmet.model!], { ...helmet.colors, ...(look.helmetColor ? { shell: look.helmetColor } : {}) });
      this.mergeStatic();
    }
    const front = this.mesh([wheels.front ?? bike.front!], colors);
    const rear = this.mesh([wheels.rear ?? bike.rear!], colors);
    front.position.set(0, AXLE_Y, FRONT_Z);
    rear.position.set(0, AXLE_Y, REAR_Z);
    this.wheels = [front, rear];
    this.crank = this.mesh(['crank'], colors);
    this.crank.position.set(0, 0.3, 0);

    if (rider) {
      const parts = ['thigh', 'shin', 'foot'].map((n) => this.geometry([n], colors));
      for (const side of [-1, 1]) {
        const [thigh, shin, foot] = parts.map((g) => new THREE.Mesh(g, material!));
        this.body.add(thigh, shin, foot);
        this.legs.push({ thigh, shin, foot, side });
      }
    }
    if (opts.shadow ?? true) {
      shadowMat ??= new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      shadowGeo ??= new THREE.PlaneGeometry(1.05, 2.3).rotateX(-Math.PI / 2);
      const s = new THREE.Mesh(shadowGeo, shadowMat);
      s.position.set(-0.06, 0.012, -0.02);
      this.root.add(s);
    }
    this.pose();
  }

  private geometry(names: string[], colors: Palette) {
    const g = bake(names.map((name) => ({ name })), colors, true);
    this.geos.push(g);
    return g;
  }

  private mesh(names: string[], colors: Palette) {
    const m = new THREE.Mesh(this.geometry(names, colors), material!);
    this.body.add(m);
    return m;
  }

  /** A hood with an oval face opening, down over the collar. */
  private hijab(color: string) {
    // y, z, half width, half depth, tilt, half angle of the opening
    const rings = [
      [1.61, 0.405, 0.05, 0.06, 0, 0], [1.585, 0.405, 0.074, 0.088, 0, 0.6], [1.56, 0.408, 0.088, 0.1, 0, 0.95], [1.535, 0.411, 0.096, 0.104, 0, 1], [1.5, 0.413, 0.091, 0.1, 0.05, 1],
      [1.468, 0.41, 0.071, 0.088, 0.2, 0.8], [1.452, 0.392, 0.07, 0.074, 0.15, 0], [1.43, 0.356, 0.073, 0.072, 0.4, 0], [1.4, 0.332, 0.09, 0.076, 0.7, 0], [1.368, 0.29, 0.128, 0.09, 0.85, 0], [1.342, 0.265, 0.145, 0.098, 0.9, 0],
    ];
    const cols = 16;
    const pos: number[] = [];
    const idx: number[] = [];
    rings.forEach(([y, z, w, d, tilt, open], i) => {
      for (let c = 0; c <= cols; c++) {
        const a = open + (Math.PI * 2 - open * 2) * (c / cols);
        const f = Math.cos(a) * d;
        pos.push(Math.sin(a) * w, y - f * Math.sin(tilt), z + f * Math.cos(tilt));
        if (i && c < cols) {
          const [p, q] = [(i - 1) * (cols + 1) + c, i * (cols + 1) + c];
          idx.push(p, q, p + 1, q, q + 1, p + 1);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const c = new THREE.Color(color);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: pos.length / 3 }, () => [c.r, c.g, c.b, 0.05]).flat(), 4));
    this.geos.push(g);
    return new THREE.Mesh(g, material!);
  }

  /** Frame, torso and helmet use different palettes but never move apart: one mesh. */
  private mergeStatic() {
    const meshes = this.body.children as THREE.Mesh[];
    const merged = mergeGeometries(meshes.map((m) => m.geometry))!;
    for (const m of [...meshes]) {
      this.body.remove(m);
      m.geometry.dispose();
    }
    this.geos = [merged];
    this.still = new THREE.Mesh(merged, material!);
    this.body.add(this.still);
  }

  setFirstPerson(on: boolean) {
    if (!this.still) return;
    if (!this.views.length) {
      if (!on) return;
      const p = this.still.geometry.attributes.position;
      const arm = (v: number) => Math.abs(p.getX(v)) > 0.13 && p.getY(v) < 1.3 && p.getZ(v) > 0.2;
      const g = filterTriangles(this.still.geometry, (v) => v < this.bikeVerts || arm(v), (v, at) => {
        if (v >= this.bikeVerts) dropElbow(at);
      });
      this.views = [this.still.geometry, g];
      this.geos.push(this.views[1]);
    }
    this.still.geometry = this.views[on ? 1 : 0];
  }

  /** Advance animation by dt using cadence (rpm) and road speed (m/s). */
  update(dt: number, cadenceRpm: number, speed: number) {
    this.crankAngle += (cadenceRpm / 60) * Math.PI * 2 * dt;
    this.wheelAngle += (speed / AXLE_Y) * dt;
    for (const w of this.wheels) w.rotation.x = this.wheelAngle;
    this.crank.rotation.x = this.crankAngle;
    // Slight side-to-side rock at higher cadence/effort.
    this.body.rotation.z = Math.sin(this.crankAngle) * 0.025 * Math.min(1, cadenceRpm / 60);
    this.pose();
  }

  private pose() {
    for (const leg of this.legs) {
      const a = this.crankAngle + (leg.side > 0 ? 0 : Math.PI);
      const x = leg.side * 0.115;
      // Pedal spindle, then the ankle above and behind it (toes dip on the upstroke).
      const py = 0.3 - Math.cos(a) * CRANK;
      const pz = -Math.sin(a) * CRANK;
      const tilt = 0.12 - 0.16 * Math.sin(a);
      leg.foot.position.set(x, py + 0.036, pz - 0.03);
      leg.foot.rotation.x = tilt;
      const ay = py + 0.036 + 0.075 * Math.cos(tilt) + 0.07 * Math.sin(tilt);
      const az = pz - 0.03 - 0.07 * Math.cos(tilt) + 0.075 * Math.sin(tilt);
      // Two-bone IK in the leg's plane: knee always forward.
      const dy = ay - HIP.y;
      const dz = az - HIP.z;
      const dist = Math.min(Math.hypot(dy, dz), THIGH + SHIN - 0.001);
      const alpha = Math.acos((THIGH * THIGH + dist * dist - SHIN * SHIN) / (2 * THIGH * dist));
      const th = Math.atan2(dz, -dy) + alpha;
      const ky = HIP.y - Math.cos(th) * THIGH;
      const kz = HIP.z + Math.sin(th) * THIGH;
      const hx = leg.side * HIP.x;
      leg.thigh.position.set(hx, HIP.y, HIP.z);
      leg.thigh.rotation.x = Math.atan2(kz - HIP.z, ky - HIP.y);
      leg.thigh.rotation.z = 0;
      leg.thigh.scale.y = THIGH;
      leg.shin.position.set(x, ky, kz);
      leg.shin.rotation.x = Math.atan2(az - kz, ay - ky);
      leg.shin.scale.y = SHIN;
    }
  }

  dispose() {
    this.root.removeFromParent();
    for (const g of this.geos) g.dispose();
  }
}
