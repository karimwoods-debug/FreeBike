import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, type Route } from './route';

/**
 * Original low-poly creatures that live along the road in Critter Valley.
 * Each species is one merged, vertex-coloured geometry drawn as an
 * InstancedMesh (one draw call per species). They hop around their home
 * spot, turn to watch the rider approach, and celebrate when befriended
 * (ride within BEFRIEND_RADIUS).
 */

type V3 = [number, number, number];

function part(g: THREE.BufferGeometry, color: string, p: V3 = [0, 0, 0], s: V3 = [1, 1, 1], r: V3 = [0, 0, 0]) {
  g.scale(...s);
  g.rotateX(r[0]);
  g.rotateY(r[1]);
  g.rotateZ(r[2]);
  g.translate(...p);
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = ng.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return ng;
}

const ball = (r: number, detail = 1) => new THREE.IcosahedronGeometry(r, detail);
const cone = (r: number, h: number, seg = 6) => new THREE.ConeGeometry(r, h, seg);
const cyl = (r: number, h: number) => new THREE.CylinderGeometry(r, r, h, 6);

/** Eyes with a white highlight, facing +Z. */
function eyes(x: number, y: number, z: number, size = 0.07): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    out.push(part(ball(size, 1), '#1b1b22', [sx * x, y, z]));
    out.push(part(ball(size * 0.35, 0), '#ffffff', [sx * x + size * 0.3, y + size * 0.35, z + size * 0.7]));
  }
  return out;
}

export interface Species {
  name: string;
  build: () => THREE.BufferGeometry;
}

export const SPECIES: Species[] = [
  {
    name: 'Leafhop',
    build: () =>
      mergeGeometries([
        part(ball(0.45), '#7bd65a', [0, 0.45, 0], [1, 0.92, 1]),
        part(ball(0.28), '#f3f7d8', [0, 0.36, 0.25], [1, 1, 0.6]),
        part(cone(0.12, 0.72), '#3fae3a', [-0.17, 1.07, -0.02], [1, 1, 0.45], [0, 0, 0.28]),
        part(cone(0.12, 0.72), '#3fae3a', [0.17, 1.07, -0.02], [1, 1, 0.45], [0, 0, -0.28]),
        part(ball(0.05, 0), '#ff8fa8', [-0.27, 0.5, 0.33]),
        part(ball(0.05, 0), '#ff8fa8', [0.27, 0.5, 0.33]),
        part(ball(0.12, 0), '#4fae36', [-0.2, 0.07, 0.18], [1, 0.5, 1.4]),
        part(ball(0.12, 0), '#4fae36', [0.2, 0.07, 0.18], [1, 0.5, 1.4]),
        part(ball(0.1, 0), '#ffffff', [0, 0.42, -0.44]),
        ...eyes(0.15, 0.62, 0.38),
      ])!,
  },
  {
    name: 'Emberpup',
    build: () =>
      mergeGeometries([
        part(ball(0.4), '#f07a2a', [0, 0.48, -0.05], [0.9, 0.8, 1.25]),
        part(ball(0.32), '#f58a3a', [0, 0.88, 0.36]),
        part(ball(0.13, 0), '#fff1d6', [0, 0.8, 0.62], [1, 0.8, 1]),
        part(ball(0.035, 0), '#1b1b22', [0, 0.84, 0.74]),
        part(cone(0.11, 0.32, 4), '#d85a1a', [-0.16, 1.2, 0.32], [1, 1, 0.6], [0, 0, 0.25]),
        part(cone(0.11, 0.32, 4), '#d85a1a', [0.16, 1.2, 0.32], [1, 1, 0.6], [0, 0, -0.25]),
        part(cone(0.17, 0.62), '#ffd23a', [0, 0.78, -0.6], [1, 1, 1], [-0.7, 0, 0]),
        part(cone(0.1, 0.4), '#ff4a2a', [0, 0.85, -0.64], [1, 1, 1], [-0.7, 0, 0]),
        ...[-1, 1].flatMap((sx) => [
          part(cyl(0.06, 0.3), '#a8461a', [sx * 0.17, 0.15, 0.25]),
          part(cyl(0.06, 0.3), '#a8461a', [sx * 0.17, 0.15, -0.32]),
        ]),
        ...eyes(0.13, 0.95, 0.6, 0.06),
      ])!,
  },
  {
    name: 'Bubblet',
    build: () =>
      mergeGeometries([
        part(ball(0.5), '#5ec8ff', [0, 0.46, 0], [1, 0.85, 1]),
        part(ball(0.32), '#b8ecff', [0, 0.36, 0.2], [1, 0.8, 0.7]),
        part(new THREE.TorusGeometry(0.12, 0.045, 4, 8), '#3aa8f0', [0, 0.96, 0], [1, 1, 1], [0, Math.PI / 2, 0]),
        part(ball(0.16, 0), '#3aa8f0', [-0.5, 0.35, 0], [0.5, 0.9, 1.3], [0, 0, 0.5]),
        part(ball(0.16, 0), '#3aa8f0', [0.5, 0.35, 0], [0.5, 0.9, 1.3], [0, 0, -0.5]),
        part(ball(0.11, 1), '#ffffff', [-0.17, 0.56, 0.4]),
        part(ball(0.11, 1), '#ffffff', [0.17, 0.56, 0.4]),
        ...eyes(0.17, 0.56, 0.47, 0.065),
      ])!,
  },
  {
    name: 'Puffwing',
    build: () =>
      mergeGeometries([
        part(ball(0.42), '#ff9fc8', [0, 0.55, 0]),
        part(ball(0.26), '#ffd6e8', [0, 0.45, 0.24], [1, 1, 0.6]),
        part(ball(0.26, 0), '#ff7fb2', [-0.44, 0.6, -0.05], [0.3, 0.65, 1], [0, 0, 0.6]),
        part(ball(0.26, 0), '#ff7fb2', [0.44, 0.6, -0.05], [0.3, 0.65, 1], [0, 0, -0.6]),
        part(cone(0.08, 0.2, 4), '#ffc83a', [0, 0.56, 0.48], [1, 1, 1], [Math.PI / 2, 0, 0]),
        part(cone(0.05, 0.22, 4), '#ff7fb2', [-0.07, 1.0, 0], [1, 1, 1], [0, 0, 0.3]),
        part(cone(0.05, 0.25, 4), '#ff7fb2', [0, 1.02, 0.02]),
        part(cone(0.05, 0.22, 4), '#ff7fb2', [0.07, 1.0, 0], [1, 1, 1], [0, 0, -0.3]),
        part(ball(0.08, 0), '#ffa23a', [-0.14, 0.12, 0.08], [1, 0.5, 1.3]),
        part(ball(0.08, 0), '#ffa23a', [0.14, 0.12, 0.08], [1, 0.5, 1.3]),
        ...eyes(0.14, 0.68, 0.36),
      ])!,
  },
  {
    name: 'Mossback',
    build: () =>
      mergeGeometries([
        part(ball(0.5), '#5a9a3a', [0, 0.36, -0.05], [1, 0.62, 1.15]),
        part(ball(0.5), '#d6b47a', [0, 0.22, -0.05], [1.05, 0.3, 1.2]),
        part(ball(0.22), '#d6b47a', [0, 0.36, 0.62]),
        part(ball(0.09, 0), '#ffe14a', [0, 0.7, -0.05]),
        part(ball(0.06, 0), '#ff6a8a', [0.12, 0.66, 0.1]),
        part(ball(0.06, 0), '#ffffff', [-0.13, 0.65, -0.18]),
        ...[-1, 1].flatMap((sx) => [
          part(cyl(0.08, 0.22), '#c49a5a', [sx * 0.33, 0.1, 0.32]),
          part(cyl(0.08, 0.22), '#c49a5a', [sx * 0.33, 0.1, -0.4]),
        ]),
        ...eyes(0.1, 0.44, 0.78, 0.05),
      ])!,
  },
];

export const BEFRIEND_RADIUS = 16;
const WATCH_RADIUS = 45;

interface Critter {
  species: number;
  slot: number;
  home: THREE.Vector3;
  pos: THREE.Vector3;
  target: THREE.Vector3;
  heading: number;
  phase: number;
  nextMove: number;
  befriended: boolean;
  celebrate: number;
  scale: number;
}

export interface BefriendEvent {
  name: string;
  count: number;
  total: number;
}

export class CritterField {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private critters: Critter[] = [];
  private disposables: { dispose(): void }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private rnd: () => number;
  befriended = 0;

  constructor(route: Route, count: number, heightAt: (x: number, z: number) => number, minY: number) {
    this.rnd = mulberry32(route.def.seed + 7000);
    const rnd = this.rnd;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.disposables.push(mat);
    const perSpecies = SPECIES.map(() => 0);
    const placed: Omit<Critter, 'slot'>[] = [];
    for (let i = 0; i < count; i++) {
      const d = ((i + 0.2 + rnd() * 0.6) / count) * route.length;
      const p = route.pointAt(d);
      const hd = route.headingAt(d);
      const side = rnd() < 0.5 ? -1 : 1;
      const off = 6 + rnd() * 4; // 2–6 m beyond the road edge
      const x = p.x + Math.cos(hd) * off * side;
      const z = p.z - Math.sin(hd) * off * side;
      const y = heightAt(x, z);
      if (y < minY) continue; // in the lake
      const species = Math.floor(rnd() * SPECIES.length);
      perSpecies[species]++;
      const home = new THREE.Vector3(x, y, z);
      placed.push({
        species,
        home,
        pos: home.clone(),
        target: home.clone(),
        heading: rnd() * Math.PI * 2,
        phase: rnd() * 10,
        nextMove: rnd() * 4,
        befriended: false,
        celebrate: 0,
        scale: 1.35 + rnd() * 0.45,
      });
    }
    SPECIES.forEach((sp, i) => {
      const geo = sp.build();
      this.disposables.push(geo);
      const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, perSpecies[i]));
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; // instances move; bounds are cheap to skip
      this.meshes.push(mesh);
      this.group.add(mesh);
    });
    for (const c of placed) {
      const mesh = this.meshes[c.species];
      this.critters.push({ ...c, slot: mesh.count });
      mesh.count++;
    }
    this.update(0, 0, new THREE.Vector3(1e9, 0, 1e9));
  }

  get total() {
    return this.critters.length;
  }

  /** Animate; returns creatures befriended this frame. */
  update(dt: number, t: number, player: THREE.Vector3): BefriendEvent[] {
    const events: BefriendEvent[] = [];
    for (const c of this.critters) {
      const dx = player.x - c.pos.x;
      const dz = player.z - c.pos.z;
      const dist = Math.hypot(dx, dz);
      let hopH = 0.08;
      let hopHz = 0.6;

      if (!c.befriended && dist < BEFRIEND_RADIUS) {
        c.befriended = true;
        c.celebrate = 1.6;
        this.befriended++;
        events.push({ name: SPECIES[c.species].name, count: this.befriended, total: this.total });
      }

      if (c.celebrate > 0) {
        c.celebrate -= dt;
        c.heading += dt * 9; // happy spin
        hopH = 0.9;
        hopHz = 1.6;
      } else if (dist < WATCH_RADIUS) {
        // Turn to watch the rider, bouncing with excitement.
        const want = Math.atan2(dx, dz);
        let diff = want - c.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        c.heading += diff * Math.min(1, dt * 5);
        hopH = c.befriended ? 0.45 : 0.3;
        hopHz = 2.2;
      } else if (dist < 600) {
        // Idle: wander around home with little hops.
        c.nextMove -= dt;
        if (c.nextMove <= 0) {
          const a = this.rnd() * Math.PI * 2;
          const r = this.rnd() * 3.5;
          c.target.set(c.home.x + Math.cos(a) * r, c.home.y, c.home.z + Math.sin(a) * r);
          c.nextMove = 2 + this.rnd() * 4;
        }
        const tx = c.target.x - c.pos.x;
        const tz = c.target.z - c.pos.z;
        const td = Math.hypot(tx, tz);
        if (td > 0.1) {
          const want = Math.atan2(tx, tz);
          let diff = want - c.heading;
          diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          c.heading += diff * Math.min(1, dt * 4);
          const step = Math.min(td, dt * 1.4);
          c.pos.x += (tx / td) * step;
          c.pos.z += (tz / td) * step;
          hopH = 0.25;
          hopHz = 1.8;
        }
      } else {
        continue; // far away: leave the matrix as is
      }

      c.phase += dt * hopHz * Math.PI;
      const hop = Math.abs(Math.sin(c.phase));
      const squash = 1 + 0.12 * (hop - 0.5);
      this.p.set(c.pos.x, c.home.y + hop * hopH, c.pos.z);
      this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, c.heading);
      this.s.set(c.scale / Math.sqrt(squash), c.scale * squash, c.scale / Math.sqrt(squash));
      this.m.compose(this.p, this.q, this.s);
      this.meshes[c.species].setMatrixAt(c.slot, this.m);
    }
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
    void t;
    return events;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}

interface PackMember {
  species: number;
  slot: number;
  lateral: number; // metres from the road centre (+ = right)
  back: number; // metres behind the pack front
  phase: number;
  scale: number;
  wobble: number;
}

/**
 * The stampede for Critter Chase: a small herd running down the road
 * behind the rider. One InstancedMesh per species, a slight red tint and
 * big hurried hops.
 */
export class ChasePack {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private members: PackMember[] = [];
  private disposables: { dispose(): void }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private tmp = { x: 0, y: 0, z: 0 };

  constructor(
    private route: Route,
    count = 8,
  ) {
    const rnd = mulberry32(route.def.seed + 9100);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.disposables.push(mat);
    const per = SPECIES.map(() => 0);
    const picks: Omit<PackMember, 'slot'>[] = [];
    for (let i = 0; i < count; i++) {
      const species = i < SPECIES.length ? i : Math.floor(rnd() * SPECIES.length);
      per[species]++;
      picks.push({
        species,
        lateral: -3 + rnd() * 6,
        back: i === 0 ? 0 : 0.8 + rnd() * 7,
        phase: rnd() * 10,
        scale: 1.3 + rnd() * 0.4,
        wobble: rnd() * 10,
      });
    }
    const tint = new THREE.Color(1, 0.78, 0.74);
    SPECIES.forEach((sp, i) => {
      const geo = sp.build();
      this.disposables.push(geo);
      const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, per[i]));
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    });
    for (const p of picks) {
      const mesh = this.meshes[p.species];
      mesh.setColorAt(mesh.count, tint);
      this.members.push({ ...p, slot: mesh.count });
      mesh.count++;
    }
    for (const mesh of this.meshes) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.visible = false;
  }

  /** Place the herd with its front at route distance `front`. */
  update(dt: number, front: number, speed: number, visible: boolean) {
    this.group.visible = visible;
    if (!visible) return;
    const route = this.route;
    const hz = 1.6 + speed * 0.22; // hops per second grow with speed
    for (const c of this.members) {
      const d = front - c.back;
      const pt = route.pointAt(d, this.tmp);
      const hd = route.headingAt(d);
      const lat = c.lateral + Math.sin(c.wobble + c.phase * 0.15) * 0.4;
      c.phase += dt * hz * Math.PI;
      const hop = Math.abs(Math.sin(c.phase));
      const squash = 1 + 0.16 * (hop - 0.5);
      this.p.set(pt.x + Math.cos(hd) * lat, pt.y + 0.05 + hop * (speed > 1 ? 0.6 : 0.15), pt.z - Math.sin(hd) * lat);
      // Lean forward mid-hop like they're in a hurry.
      this.e.set(0.25 * hop, hd + Math.sin(c.wobble + c.phase * 0.5) * 0.15, 0);
      this.q.setFromEuler(this.e);
      this.s.set(c.scale / Math.sqrt(squash), c.scale * squash, c.scale / Math.sqrt(squash));
      this.m.compose(this.p, this.q, this.s);
      this.meshes[c.species].setMatrixAt(c.slot, this.m);
    }
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
