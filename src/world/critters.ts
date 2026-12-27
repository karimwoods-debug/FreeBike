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

/** A richer way to draw critters (used by Ultra). */
export interface CritterStyle {
  /** Round shapes instead of facets, with `gloss` (1 = wet and shiny, 0 = fur), `shell` and `skin` attributes for layered fur. */
  smooth: boolean;
  material: THREE.Material;
}

/** True while building geometry for a smooth style. */
let smooth = false;
/** Eyes, noses, cheeks and so on of the critter being built: fur stays short around them. */
let features: THREE.Sphere[] = [];
/** Pale belly patches: the coat around them is kept from growing over them. */
const PATCHES = new Set(['#f3f7d8', '#ffd6e8']);
let patches: { center: THREE.Vector3; size: THREE.Vector3; color: THREE.Color }[] = [];
/** Eyes, beaks and the water critter shine; everything else is fur. */
const GLOSSY = new Set(['#1b1b22', '#ffffff', '#5ec8ff', '#b8ecff', '#3aa8f0', '#ffc83a']);

const SHELLS = 6;
const FUR_LENGTH = 0.055;

/** Wrap a part in thin shells that the style's material turns into fur; `skin` is where each strand grows from. */
function furry(g: THREE.BufferGeometry, shiny: boolean) {
  const n = g.attributes.position.count;
  const layers = shiny || n < 1000 ? 0 : SHELLS;
  if (!layers) {
    g.computeBoundingSphere();
    if (g.boundingSphere!.radius < 0.16) features.push(g.boundingSphere!.clone());
  }
  const parts = Array.from({ length: layers + 1 }, (_, k) => {
    const s = k ? g.clone() : g;
    s.setAttribute('skin', g.attributes.position.clone());
    s.setAttribute('gloss', new THREE.BufferAttribute(new Float32Array(n).fill(shiny ? 1 : 0), 1));
    s.setAttribute('shell', new THREE.BufferAttribute(new Float32Array(n).fill(k / SHELLS), 1));
    const p = s.attributes.position;
    const d = g.attributes.normal;
    const out = (k / SHELLS) * FUR_LENGTH;
    // Strands droop a little towards the tip.
    for (let i = 0; k && i < n; i++) p.setXYZ(i, p.getX(i) + d.getX(i) * out, p.getY(i) + d.getY(i) * out - (out * out) / FUR_LENGTH * 0.35, p.getZ(i) + d.getZ(i) * out);
    return s;
  });
  return parts.length > 1 ? mergeGeometries(parts)! : g;
}

function trimFur(g: THREE.BufferGeometry) {
  const { position: p, skin, shell, color, gloss } = g.attributes;
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(skin, i);
    // Dye the coat over a belly patch, so the two blend instead of poking through each other.
    for (const b of patches) {
      if (gloss.getX(i) || v.z < b.center.z) continue;
      const d = Math.hypot((v.x - b.center.x) / b.size.x, (v.y - b.center.y) / b.size.y);
      c.fromBufferAttribute(color, i).lerp(b.color, 1 - THREE.MathUtils.smoothstep(d, 0.75, 1.0));
      color.setXYZ(i, c.r, c.g, c.b);
    }
    if (!shell.getX(i)) continue;
    let k = 1;
    for (const f of features) k = Math.min(k, THREE.MathUtils.smoothstep(v.distanceTo(f.center) - f.radius, 0.02, 0.13));
    p.setXYZ(i, v.x + (p.getX(i) - v.x) * k, v.y + (p.getY(i) - v.y) * k, v.z + (p.getZ(i) - v.z) * k);
  }
}

function buildSpecies(sp: Species, style?: CritterStyle) {
  smooth = !!style?.smooth;
  features = [];
  patches = [];
  const geo = sp.build();
  smooth = false;
  if (style?.smooth) trimFur(geo);
  return geo;
}

/** How a body part moves: legs run, wings flap, ears flop, tails wag, eyes blink. */
type Limb = 'leg' | 'wing' | 'ear' | 'tail' | 'eye';
const LIMBS: Limb[] = ['leg', 'wing', 'ear', 'tail', 'eye'];
interface Joint {
  as: Limb;
  /** Point it turns around. */
  at: V3;
  /** Legs and ears: timing offset. Wings: which side (-1 or 1). */
  k?: number;
}

/**
 * Vertex step for critter materials. `anim` is per critter: hop phase, how
 * hard it is running (0 to 1) and how open its eyes are.
 */
export const LIMB_GLSL = {
  declare: 'attribute vec4 limb; attribute float limbK; attribute vec3 anim;',
  move: `if ( limb.w > 0.5 ) {
    vec3 q = transformed - limb.xyz;
    float run = anim.y, a;
    if ( limb.w < 1.5 ) { a = sin( anim.x * 2.0 + limbK ) * ( 0.12 + 0.95 * run ); float c = cos( a ), s = sin( a ); q.yz = vec2( c * q.y - s * q.z, s * q.y + c * q.z ); }
    else if ( limb.w < 2.5 ) { a = limbK * ( 0.15 + 0.35 * run + sin( anim.x * 4.0 ) * ( 0.12 + 0.6 * run ) ); float c = cos( a ), s = sin( a ); q.xy = vec2( c * q.x - s * q.y, s * q.x + c * q.y ); }
    else if ( limb.w < 3.5 ) { a = - 0.5 * run + sin( anim.x * 2.0 - 1.1 + limbK ) * ( 0.1 + 0.32 * run ); a *= 0.4 + max( q.y, 0.0 ); float c = cos( a ), s = sin( a ); q.yz = vec2( c * q.y - s * q.z, s * q.y + c * q.z ); }
    else if ( limb.w < 4.5 ) { a = sin( anim.x * 4.0 ) * 0.5; float c = cos( a ), s = sin( a ); q.xz = vec2( c * q.x + s * q.z, - s * q.x + c * q.z ); }
    else q.y *= max( 0.08, anim.z );
    transformed = limb.xyz + q;
  }`,
};

/** The simple graphics' critter material, with moving limbs. */
function plainMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${LIMB_GLSL.declare}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${LIMB_GLSL.move}`);
  };
  m.customProgramCacheKey = () => 'critter';
  return m;
}

/** One species, drawn many times, each with its own `anim`. */
function herdMesh(sp: Species, mat: THREE.Material, n: number, style?: CritterStyle) {
  const geo = buildSpecies(sp, style);
  geo.setAttribute('anim', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage));
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
  mesh.count = 0;
  mesh.castShadow = mesh.receiveShadow = !!style;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; // instances move; bounds are cheap to skip
  return mesh;
}

/** Eyes shut for a moment every few seconds. */
function blink(t: number) {
  const k = ((t % 3.7) + 3.7) % 3.7;
  return k < 0.16 ? Math.abs(k - 0.08) / 0.08 : 1;
}

/** Height (0 to 1) and stretch over one hop: squashed on landing, long on the way up. */
function hopShape(phase: number) {
  const hop = Math.abs(Math.sin(phase));
  const up = Math.sin(phase) * Math.cos(phase) > 0;
  return { hop, squash: 0.8 + 0.34 * Math.min(1, hop * 2.6) - (up ? 0 : 0.06) - hop * 0.08 };
}

function part(g: THREE.BufferGeometry, color: string, p: V3 = [0, 0, 0], s: V3 = [1, 1, 1], r: V3 = [0, 0, 0], joint?: Joint) {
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
  const limb = new Float32Array(n * 4);
  if (joint) for (let i = 0; i < n; i++) limb.set([...joint.at, LIMBS.indexOf(joint.as) + 1], i * 4);
  ng.setAttribute('limb', new THREE.BufferAttribute(limb, 4));
  ng.setAttribute('limbK', new THREE.BufferAttribute(new Float32Array(n).fill(joint?.k ?? 0), 1));
  if (smooth && PATCHES.has(color)) {
    ng.computeBoundingBox();
    const b = ng.boundingBox!;
    patches.push({ center: b.getCenter(new THREE.Vector3()), size: b.getSize(new THREE.Vector3()).multiplyScalar(0.5), color: c });
  }
  return smooth ? furry(ng, GLOSSY.has(color)) : ng;
}

const ball = (r: number, detail = 1) => new THREE.IcosahedronGeometry(r, smooth ? (r > 0.2 ? 4 : r > 0.08 ? 3 : 2) : detail);
const cone = (r: number, h: number, seg = 6) => smooth ? softCone(r, h) : new THREE.ConeGeometry(r, h, seg);
const cyl = (r: number, h: number) => new THREE.CylinderGeometry(r, r, h, smooth ? 14 : 6);
/** A cone with a rounded tip and bulging sides, for ears, tails and flames. */
function softCone(r: number, h: number) {
  const pts = Array.from({ length: 11 }, (_, i) => new THREE.Vector2(r * Math.pow(Math.cos((i / 10) * Math.PI * 0.5), 0.75), (i / 10 - 0.5) * h));
  return new THREE.LatheGeometry(pts, 14);
}

/** Eyes with a white highlight, facing +Z. */
function eyes(x: number, y: number, z: number, size = 0.07): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const lid: Joint = { as: 'eye', at: [sx * x, y, z] };
    out.push(part(ball(size, 1), '#1b1b22', [sx * x, y, z], undefined, undefined, lid));
    out.push(part(ball(size * 0.35, 0), '#ffffff', [sx * x + size * 0.3, y + size * 0.35, z + size * 0.7], undefined, undefined, lid));
  }
  return out;
}

export interface Species {
  name: string;
  build: () => THREE.BufferGeometry;
  /** How it runs: hop height, hops per second, rocking and swaying. */
  gait: { hop: number; hz: number; pitch: number; roll: number };
}

export const SPECIES: Species[] = [
  {
    name: 'Leafhop',
    gait: { hop: 1.25, hz: 0.9, pitch: 0.3, roll: 0.05 },
    build: () =>
      mergeGeometries([
        part(ball(0.45), '#7bd65a', [0, 0.45, 0], [1, 0.92, 1]),
        part(ball(0.28), '#f3f7d8', [0, 0.36, 0.25], [1, 1, 0.6]),
        part(cone(0.12, 0.72), '#3fae3a', [-0.17, 1.07, -0.02], [1, 1, 0.45], [0, 0, 0.28], { as: 'ear', at: [-0.17, 0.8, 0], k: 0 }),
        part(cone(0.12, 0.72), '#3fae3a', [0.17, 1.07, -0.02], [1, 1, 0.45], [0, 0, -0.28], { as: 'ear', at: [0.17, 0.8, 0], k: 0.5 }),
        part(ball(0.05, 0), '#ff8fa8', [-0.27, 0.5, 0.33]),
        part(ball(0.05, 0), '#ff8fa8', [0.27, 0.5, 0.33]),
        part(ball(0.12, 0), '#4fae36', [-0.2, 0.07, 0.18], [1, 0.5, 1.4], undefined, { as: 'leg', at: [-0.2, 0.34, 0.05] }),
        part(ball(0.12, 0), '#4fae36', [0.2, 0.07, 0.18], [1, 0.5, 1.4], undefined, { as: 'leg', at: [0.2, 0.34, 0.05] }),
        part(ball(0.1, 0), '#ffffff', [0, 0.42, -0.44], undefined, undefined, { as: 'tail', at: [0, 0.42, -0.2] }),
        ...eyes(0.15, 0.62, 0.38),
      ])!,
  },
  {
    name: 'Emberpup',
    gait: { hop: 0.7, hz: 1.15, pitch: 0.42, roll: 0.04 },
    build: () =>
      mergeGeometries([
        part(ball(0.4), '#f07a2a', [0, 0.48, -0.05], [0.9, 0.8, 1.25]),
        part(ball(0.32), '#f58a3a', [0, 0.88, 0.36]),
        part(ball(0.13, 0), '#fff1d6', [0, 0.8, 0.62], [1, 0.8, 1]),
        part(ball(0.035, 0), '#1b1b22', [0, 0.84, 0.74]),
        part(cone(0.11, 0.32, 4), '#d85a1a', [-0.16, 1.2, 0.32], [1, 1, 0.6], [0, 0, 0.25], { as: 'ear', at: [-0.16, 1.08, 0.32], k: 0 }),
        part(cone(0.11, 0.32, 4), '#d85a1a', [0.16, 1.2, 0.32], [1, 1, 0.6], [0, 0, -0.25], { as: 'ear', at: [0.16, 1.08, 0.32], k: 0.4 }),
        part(cone(0.17, 0.62), '#ffd23a', [0, 0.78, -0.6], [1, 1, 1], [-0.7, 0, 0], { as: 'tail', at: [0, 0.6, -0.4] }),
        part(cone(0.1, 0.4), '#ff4a2a', [0, 0.85, -0.64], [1, 1, 1], [-0.7, 0, 0], { as: 'tail', at: [0, 0.6, -0.4] }),
        ...[-1, 1].flatMap((sx) => [
          part(cyl(0.06, 0.3), '#a8461a', [sx * 0.17, 0.15, 0.25], undefined, undefined, { as: 'leg', at: [sx * 0.17, 0.32, 0.25], k: sx * 0.35 }),
          part(cyl(0.06, 0.3), '#a8461a', [sx * 0.17, 0.15, -0.32], undefined, undefined, { as: 'leg', at: [sx * 0.17, 0.32, -0.32], k: Math.PI * 0.8 + sx * 0.35 }),
        ]),
        ...eyes(0.13, 0.95, 0.6, 0.06),
      ])!,
  },
  {
    name: 'Bubblet',
    gait: { hop: 1.05, hz: 0.85, pitch: 0.2, roll: 0.2 },
    build: () =>
      mergeGeometries([
        part(ball(0.5), '#5ec8ff', [0, 0.46, 0], [1, 0.85, 1]),
        part(ball(0.32), '#b8ecff', [0, 0.36, 0.2], [1, 0.8, 0.7]),
        part(new THREE.TorusGeometry(0.12, 0.045, smooth ? 10 : 4, smooth ? 24 : 8), '#3aa8f0', [0, 0.96, 0], [1, 1, 1], [0, Math.PI / 2, 0]),
        part(ball(0.16, 0), '#3aa8f0', [-0.5, 0.35, 0], [0.5, 0.9, 1.3], [0, 0, 0.5], { as: 'wing', at: [-0.42, 0.4, 0], k: -1 }),
        part(ball(0.16, 0), '#3aa8f0', [0.5, 0.35, 0], [0.5, 0.9, 1.3], [0, 0, -0.5], { as: 'wing', at: [0.42, 0.4, 0], k: 1 }),
        part(ball(0.11, 1), '#ffffff', [-0.17, 0.56, 0.4]),
        part(ball(0.11, 1), '#ffffff', [0.17, 0.56, 0.4]),
        ...eyes(0.17, 0.56, 0.47, 0.065),
      ])!,
  },
  {
    name: 'Puffwing',
    gait: { hop: 1.5, hz: 0.75, pitch: 0.15, roll: 0.14 },
    build: () =>
      mergeGeometries([
        part(ball(0.42), '#ff9fc8', [0, 0.55, 0]),
        part(ball(0.26), '#ffd6e8', [0, 0.45, 0.24], [1, 1, 0.6]),
        part(ball(0.26, 0), '#ff7fb2', [-0.44, 0.6, -0.05], [0.3, 0.65, 1], [0, 0, 0.6], { as: 'wing', at: [-0.36, 0.7, -0.05], k: -1 }),
        part(ball(0.26, 0), '#ff7fb2', [0.44, 0.6, -0.05], [0.3, 0.65, 1], [0, 0, -0.6], { as: 'wing', at: [0.36, 0.7, -0.05], k: 1 }),
        part(cone(0.08, 0.2, 4), '#ffc83a', [0, 0.56, 0.48], [1, 1, 1], [Math.PI / 2, 0, 0]),
        part(cone(0.05, 0.22, 4), '#ff7fb2', [-0.07, 1.0, 0], [1, 1, 1], [0, 0, 0.3]),
        part(cone(0.05, 0.25, 4), '#ff7fb2', [0, 1.02, 0.02]),
        part(cone(0.05, 0.22, 4), '#ff7fb2', [0.07, 1.0, 0], [1, 1, 1], [0, 0, -0.3]),
        part(ball(0.08, 0), '#ffa23a', [-0.14, 0.12, 0.08], [1, 0.5, 1.3], undefined, { as: 'leg', at: [-0.14, 0.4, 0], k: 0 }),
        part(ball(0.08, 0), '#ffa23a', [0.14, 0.12, 0.08], [1, 0.5, 1.3], undefined, { as: 'leg', at: [0.14, 0.4, 0], k: 2.6 }),
        ...eyes(0.14, 0.68, 0.36),
      ])!,
  },
  {
    name: 'Mossback',
    gait: { hop: 0.35, hz: 1.35, pitch: 0.12, roll: 0.16 },
    build: () =>
      mergeGeometries([
        part(ball(0.5), '#5a9a3a', [0, 0.36, -0.05], [1, 0.62, 1.15]),
        part(ball(0.5), '#d6b47a', [0, 0.22, -0.05], [1.05, 0.3, 1.2]),
        part(ball(0.22), '#d6b47a', [0, 0.36, 0.62]),
        part(ball(0.09, 0), '#ffe14a', [0, 0.7, -0.05]),
        part(ball(0.06, 0), '#ff6a8a', [0.12, 0.66, 0.1]),
        part(ball(0.06, 0), '#ffffff', [-0.13, 0.65, -0.18]),
        ...[-1, 1].flatMap((sx) => [
          part(cyl(0.08, 0.22), '#c49a5a', [sx * 0.33, 0.1, 0.32], undefined, undefined, { as: 'leg', at: [sx * 0.33, 0.26, 0.32], k: sx > 0 ? 0 : Math.PI }),
          part(cyl(0.08, 0.22), '#c49a5a', [sx * 0.33, 0.1, -0.4], undefined, undefined, { as: 'leg', at: [sx * 0.33, 0.26, -0.4], k: sx > 0 ? Math.PI : 0 }),
        ]),
        ...eyes(0.1, 0.44, 0.78, 0.05),
      ])!,
  },
];

export const BEFRIEND_RADIUS = 16;
const WATCH_RADIUS = 45;

interface Critter {
  species: number;
  home: THREE.Vector3;
  pos: THREE.Vector3;
  target: THREE.Vector3;
  heading: number;
  phase: number;
  nextMove: number;
  nextCall: number;
  run: number;
  befriended: boolean;
  celebrate: number;
  scale: number;
}

export interface BefriendEvent {
  name: string;
  count: number;
  total: number;
  species: number;
  at: { x: number; y: number; z: number };
}

/** A critter said something, or its feet hit the ground. */
export interface CritterSound {
  species: number;
  at: { x: number; y: number; z: number };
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
  /** Chirps since last drained. */
  readonly calls: CritterSound[] = [];

  constructor(route: Route, count: number, heightAt: (x: number, z: number) => number, minY: number, style?: CritterStyle) {
    this.rnd = mulberry32(route.def.seed + 7000);
    const rnd = this.rnd;
    const mat = style?.material ?? plainMaterial();
    if (!style) this.disposables.push(mat); // a style's owner disposes of it
    const perSpecies = SPECIES.map(() => 0);
    const placed: Critter[] = [];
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
        nextCall: 0.3,
        run: 0,
        befriended: false,
        celebrate: 0,
        scale: 1.35 + rnd() * 0.45,
      });
    }
    SPECIES.forEach((sp, i) => {
      const mesh = herdMesh(sp, mat, perSpecies[i], style);
      this.disposables.push(mesh.geometry, mesh);
      this.meshes.push(mesh);
      this.group.add(mesh);
    });
    this.critters = placed;
    this.update(0, 0, new THREE.Vector3(1e9, 0, 1e9));
  }

  get total() {
    return this.critters.length;
  }

  /** Animate; returns creatures befriended this frame. */
  update(dt: number, t: number, player: THREE.Vector3): BefriendEvent[] {
    const events: BefriendEvent[] = [];
    for (const mesh of this.meshes) mesh.count = 0;
    for (const c of this.critters) {
      const dx = player.x - c.pos.x;
      const dz = player.z - c.pos.z;
      const dist = Math.hypot(dx, dz);
      let hopH = 0.08;
      let hopHz = 0.6;
      let run = 0;

      if (!c.befriended && dist < BEFRIEND_RADIUS) {
        c.befriended = true;
        c.celebrate = 1.6;
        this.befriended++;
        events.push({ name: SPECIES[c.species].name, count: this.befriended, total: this.total, species: c.species, at: { x: c.pos.x, y: c.home.y + 1.2, z: c.pos.z } });
      }

      if (c.celebrate > 0) {
        c.celebrate -= dt;
        c.heading += dt * 9; // happy spin
        hopH = 1.1;
        hopHz = 1.6;
        run = 1;
      } else if (dist < WATCH_RADIUS) {
        // Turn to watch the rider, bouncing with excitement.
        const want = Math.atan2(dx, dz);
        let diff = want - c.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        c.heading += diff * Math.min(1, dt * 5);
        hopH = c.befriended ? 0.45 : 0.3;
        hopHz = 2.2;
        run = 0.55;
        c.nextCall -= dt;
        if (c.nextCall <= 0) {
          c.nextCall = 1.5 + this.rnd() * 3;
          this.calls.push({ species: c.species, at: { x: c.pos.x, y: c.home.y, z: c.pos.z } });
        }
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
          run = 0.4;
        }
      } else {
        continue; // too far away to see: not drawn
      }

      c.phase += dt * hopHz * Math.PI;
      c.run += (run - c.run) * Math.min(1, dt * 6);
      const { hop, squash: full } = hopShape(c.phase);
      const squash = 1 + (full - 1) * (0.25 + 0.75 * c.run);
      this.p.set(c.pos.x, c.home.y + hop * hopH, c.pos.z);
      this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, c.heading);
      this.s.set(c.scale / Math.sqrt(squash), c.scale * squash, c.scale / Math.sqrt(squash));
      this.m.compose(this.p, this.q, this.s);
      const mesh = this.meshes[c.species];
      const anim = mesh.geometry.attributes.anim as THREE.InstancedBufferAttribute;
      anim.setXYZ(mesh.count, c.phase, c.run, c.celebrate > 0 ? 0.15 : blink(t + c.scale * 90));
      anim.needsUpdate = true;
      mesh.setMatrixAt(mesh.count++, this.m);
    }
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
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
 * behind the rider, each species with its own gait. One InstancedMesh per
 * species, with a slight red tint.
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
  private v = new THREE.Vector3();

  constructor(
    private route: Route,
    count = 8,
    style?: CritterStyle,
  ) {
    const rnd = mulberry32(route.def.seed + 9100);
    const mat = style?.material ?? plainMaterial();
    if (!style) this.disposables.push(mat); // a style's owner disposes of it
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
      const mesh = herdMesh(sp, mat, per[i], style);
      this.disposables.push(mesh.geometry, mesh);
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

  /** Feet that hit the road since last drained. */
  readonly landings: CritterSound[] = [];
  private swarm = 0;
  private clock = 0;

  /**
   * Place the herd with its front at route distance `front`. `rider` is who
   * they are after: they lunge when close, and dance around them once caught.
   */
  update(dt: number, front: number, speed: number, visible: boolean, rider?: { distance: number; lane: number; caught: boolean }) {
    this.group.visible = visible;
    this.landings.length = 0;
    if (!visible) {
      this.swarm = 0;
      return;
    }
    const route = this.route;
    this.clock += dt;
    const run = Math.min(1, speed / 6);
    this.swarm += ((rider?.caught ? 1 : 0) - this.swarm) * (1 - Math.exp(-dt * 3));
    const gap = rider ? rider.distance - front : 99;
    const eager = rider?.caught ? 0 : THREE.MathUtils.clamp(1 - gap / 14, 0, 1) * run;
    this.members.forEach((c, i) => {
      const gait = SPECIES[c.species].gait;
      const hz = Math.max(1.4 + speed * 0.2, this.swarm * 3) * gait.hz;
      const before = Math.floor(c.phase / Math.PI);
      c.phase += dt * hz * Math.PI;
      const { hop, squash } = hopShape(c.phase);
      const landed = Math.floor(c.phase / Math.PI) !== before;

      // The front runners leap at the rider when they are nearly there.
      const lunge = c.back < 3 ? eager * (0.5 + 0.5 * Math.sin(this.clock * 3 + c.wobble)) : 0;
      const d = front - c.back + lunge * 1.6;
      const pt = route.pointAt(d, this.tmp);
      const hd = route.headingAt(d);
      const turn = Math.atan2(Math.sin(route.headingAt(d + 6) - hd), Math.cos(route.headingAt(d + 6) - hd));
      const lat = c.lateral + Math.sin(c.wobble + c.phase * 0.15) * 0.45;
      const high = (0.12 + 0.55 * run) * gait.hop + lunge * 0.5;
      this.p.set(pt.x + Math.cos(hd) * lat, pt.y + 0.05 + hop * high, pt.z - Math.sin(hd) * lat);
      let yaw = hd + Math.sin(c.wobble + c.phase * 0.5) * 0.15;
      if (this.swarm > 0.01 && rider) {
        // Caught: a ring of happy critters bouncing around the rider.
        const a = this.clock * 0.9 + (i / this.members.length) * Math.PI * 2;
        const at = route.pointAt(rider.distance, this.tmp);
        const h2 = route.headingAt(rider.distance);
        const R = 3.4 + (i % 2) * 0.9;
        const x = at.x + Math.cos(h2) * rider.lane + Math.sin(a) * R;
        const z = at.z - Math.sin(h2) * rider.lane + Math.cos(a) * R;
        const to = Math.atan2(-Math.sin(a), -Math.cos(a)) - yaw;
        this.p.lerp(this.v.set(x, at.y + 0.05 + hop * 1.1 * gait.hop, z), this.swarm);
        yaw += Math.atan2(Math.sin(to), Math.cos(to)) * this.swarm;
      }
      // Nose up on take-off, down to land; lean into bends; roll from foot to foot.
      const pitch = -Math.cos(c.phase) * Math.sign(Math.sin(c.phase)) * gait.pitch * run + 0.12 * run;
      this.e.set(pitch, yaw, Math.sin(c.phase) * gait.roll * (0.4 + run) - turn * 2.2 * run);
      this.q.setFromEuler(this.e);
      const k = 1 + (squash - 1) * (0.35 + 0.65 * run);
      this.s.set(c.scale / Math.sqrt(k), c.scale * k, c.scale / Math.sqrt(k));
      this.m.compose(this.p, this.q, this.s);
      const mesh = this.meshes[c.species];
      mesh.setMatrixAt(c.slot, this.m);
      const tired = speed < 3 && !rider?.caught; // out of breath: eyes shut
      (mesh.geometry.attributes.anim as THREE.InstancedBufferAttribute).setXYZ(c.slot, c.phase, Math.max(run, this.swarm * 0.8), tired ? 0.15 : blink(this.clock + c.wobble));
      if (landed) this.landings.push({ species: c.species, at: { x: this.p.x, y: this.p.y, z: this.p.z } });
    });
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.attributes.anim.needsUpdate = true;
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
