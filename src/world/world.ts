import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Route, mulberry32 } from './route';
import { makeBannerTexture, makeGrassTexture, makeRippleTexture, makeRoadTexture } from './textures';
import { THEMES, type Theme } from './theme';
import { CritterField, type BefriendEvent, type CritterStyle } from './critters';
import { bake } from './models';
import { LodField, RoadsideField, sway } from './fields';
import { shadowTexture } from './rider';

export const ROAD_HALF_WIDTH = 4;

/** Cheap value noise + fbm, deterministic. */
export function makeNoise(seed: number) {
  const rnd = mulberry32(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rnd() * 2 - 1;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const v = (x: number, y: number) => vals[perm[(x & 255) + perm[y & 255]]];
  const sm = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = sm(x - xi);
    const yf = sm(y - yi);
    const a = v(xi, yi) + (v(xi + 1, yi) - v(xi, yi)) * xf;
    const b = v(xi, yi + 1) + (v(xi + 1, yi + 1) - v(xi, yi + 1)) * xf;
    return a + (b - a) * yf;
  };
  return (x: number, y: number, oct = 4) => {
    let s = 0;
    let a = 1;
    let f = 1;
    let n = 0;
    for (let o = 0; o < oct; o++) {
      s += noise(x * f, y * f) * a;
      n += a;
      a *= 0.5;
      f *= 2.03;
    }
    return s / n;
  };
}

/** Spatial hash over the road samples for fast nearest-road queries. */
class RoadIndex {
  private cells = new Map<number, number[]>();
  constructor(private route: Route, private cell = 64) {
    for (let i = 0; i < route.count; i += 2) {
      const k = this.key(route.xs[i], route.zs[i]);
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push(i);
    }
  }
  private key(x: number, z: number) {
    return this.ckey(Math.floor(x / this.cell), Math.floor(z / this.cell));
  }
  private ckey(cx: number, cz: number) {
    return (cx + 5000) * 10000 + (cz + 5000);
  }
  /** Returns [distance, road height] of nearest road sample within ~2 cells, or [Infinity, NaN]. */
  nearest(x: number, z: number, rings = 2): [number, number] {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = Infinity;
    let bi = -1;
    for (let dx = -rings; dx <= rings; dx++) {
      for (let dz = -rings; dz <= rings; dz++) {
        const c = this.cells.get(this.ckey(cx + dx, cz + dz));
        if (!c) continue;
        for (const i of c) {
          const d = (this.route.xs[i] - x) ** 2 + (this.route.zs[i] - z) ** 2;
          if (d < best) {
            best = d;
            bi = i;
          }
        }
      }
    }
    return bi < 0 ? [Infinity, NaN] : [Math.sqrt(best), this.route.ys[bi]];
  }
}

export interface WorldOptions {
  /** Grid spacing of terrain (bigger = cheaper). */
  terrainStep: number;
  trees: number;
  /** Metres within which trees and rocks use their detailed model. */
  detailRange: number;
  /** Grass tufts per metre of road (only the stretch near the camera is drawn). */
  grass: number;
  /** Anisotropic filtering of the road texture (1 = off). */
  roadSharpness: number;
}

export class World {
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly waterLevel: number;
  protected noise: ReturnType<typeof makeNoise>;
  protected roadIndex: RoadIndex;
  protected disposables: { dispose(): void }[] = [];
  readonly theme: Theme;
  readonly critters?: CritterField;
  protected windmill?: THREE.Object3D;
  protected lods: LodField[] = [];
  protected roadside: RoadsideField[] = [];
  protected houses: THREE.Vector3[] = [];
  protected ripple?: THREE.Texture;
  /** Route sample the last scatter() point was placed around. */
  protected scatterAt = 0;
  readonly sunDir = new THREE.Vector3(0.55, 0.62, 0.35).normalize();

  constructor(readonly route: Route, protected readonly opts: WorldOptions) {
    this.theme = THEMES[route.def.theme ?? 'alpine'];
    const th = this.theme;
    this.noise = makeNoise(route.def.seed * 31 + 1);
    this.roadIndex = new RoadIndex(route);
    this.waterLevel = route.minY - (route.def.real ? 5000 : 6); // no lakes on real roads

    const skyColor = new THREE.Color(th.sky.horizon);
    this.scene.background = skyColor;
    this.scene.fog = new THREE.Fog(skyColor, 250, 2200);

    this.sun = this.buildLights();

    this.buildSky();
    this.buildTerrain(opts.terrainStep);
    this.buildRoad(opts.roadSharpness);
    this.buildWater();
    this.buildHouses(); // first, so trees keep out of the gardens
    this.buildTrees(opts.trees, opts.detailRange);
    this.buildRocks(Math.round(opts.trees / 5), opts.detailRange);
    this.buildMountains();
    this.buildArches();
    this.buildClouds();
    if (opts.grass) this.buildTufts(opts.grass);
    this.buildMarkers();
    // Extras scale with the scenery level (tree count is the proxy).
    const detail = Math.min(1.5, opts.trees / 1400);
    if (th.extras.flowers) this.buildFlowers(Math.round(th.extras.flowers * detail));
    if (th.extras.tallGrass) this.buildTallGrass(Math.round(th.extras.tallGrass * detail));
    if (th.extras.windmill) this.buildWindmill();
    if (th.extras.critters) {
      this.critters = new CritterField(route, th.extras.critters, (x, z) => this.terrainHeight(x, z), this.waterLevel + 1, this.critterStyle());
      this.scene.add(this.critters.group);
      this.track(this.critters);
    }
  }

  protected buildLights(): THREE.DirectionalLight {
    const th = this.theme;
    this.scene.add(new THREE.HemisphereLight(th.hemi.sky, th.hemi.ground, th.hemi.intensity));
    const sun = new THREE.DirectionalLight(th.sun.color, th.sun.intensity);
    sun.position.copy(this.sunDir).multiplyScalar(1000);
    this.scene.add(sun);
    return sun;
  }

  /** How critters are drawn here; undefined = the low-poly look. */
  critterStyle(): CritterStyle | undefined {
    return undefined;
  }

  /** Per-frame animation (creatures, windmill). Returns befriend events. */
  update(dt: number, t: number, player: THREE.Vector3): BefriendEvent[] {
    if (this.windmill) this.windmill.rotation.z += dt * 0.8;
    sway.value = t % 1000;
    if (this.ripple) this.ripple.offset.set((t * 0.012) % 1, (t * 0.02) % 1);
    return this.critters ? this.critters.update(dt, t, player) : [];
  }

  /** Pick what is worth drawing from here: detailed trees nearby, simple ones far away, nothing behind. */
  updateView(camera: THREE.Camera, playerDistance: number, viewDistance: number) {
    for (const l of this.lods) l.update(camera, viewDistance);
    for (const r of this.roadside) r.update(playerDistance);
  }

  protected track<T extends { dispose(): void }>(o: T): T {
    this.disposables.push(o);
    return o;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }

  /** Terrain height at world x,z (matches the mesh at the vertices). */
  terrainHeight(x: number, z: number): number {
    const [d, roadY] = this.roadIndex.nearest(x, z, 3);
    const n = this.noise(x / 700, z / 700, 4);
    const hills = n * this.theme.terrain.hillAmp + this.noise(x / 160, z / 160, 3) * 18;
    const base = this.route.minY + 8 + hills;
    if (!isFinite(d)) return base;
    // Flatten a corridor around the road (slightly below road level so the
    // coarse terrain grid never pokes through) and blend out to natural hills.
    const corridor = ROAD_HALF_WIDTH + 22;
    const flat = roadY - 0.6;
    if (d < corridor) return flat;
    const t = THREE.MathUtils.smoothstep(d, corridor, 180);
    return flat + (base - flat) * t;
  }

  protected bounds() {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < this.route.count; i++) {
      minX = Math.min(minX, this.route.xs[i]);
      maxX = Math.max(maxX, this.route.xs[i]);
      minZ = Math.min(minZ, this.route.zs[i]);
      maxZ = Math.max(maxZ, this.route.zs[i]);
    }
    const m = 1400;
    return { minX: minX - m, maxX: maxX + m, minZ: minZ - m, maxZ: maxZ + m };
  }

  protected buildSky() {
    // Drawn after everything solid, so only the visible sky costs fill rate.
    const geo = this.track(new THREE.SphereGeometry(6000, 24, 12));
    const mat = this.track(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: new THREE.Color(this.theme.sky.top) },
          horizon: { value: new THREE.Color(this.theme.sky.horizon) },
          glow: { value: new THREE.Color(this.theme.sun.color) },
          sunDir: { value: this.sunDir },
        },
        vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
        fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 glow; uniform vec3 sunDir; varying vec3 vDir;
          void main() {
            vec3 d = normalize( vDir );
            vec3 c = mix( horizon, top, pow( clamp( d.y * 1.35, 0.0, 1.0 ), 0.62 ) );
            float s = max( dot( d, sunDir ), 0.0 );
            c += glow * ( 0.16 * pow( s, 6.0 ) + 0.35 * pow( s, 90.0 ) );
            c = mix( c, vec3( 1.0, 0.98, 0.9 ), smoothstep( 0.9985, 0.9991, s ) );
            gl_FragColor = vec4( c, 1.0 );
            #include <colorspace_fragment>
          }`,
      }),
    );
    const sky = new THREE.Mesh(geo, mat);
    sky.renderOrder = 1;
    sky.frustumCulled = false;
    sky.name = 'sky';
    this.scene.add(sky);
  }

  protected buildTerrain(step: number) {
    const b = this.bounds();
    const w = b.maxX - b.minX;
    const h = b.maxZ - b.minZ;
    // Cap vertex count so huge routes stay cheap on phones.
    step = Math.max(step, Math.max(w, h) / 220);
    const nx = Math.ceil(w / step);
    const nz = Math.ceil(h / step);
    const vx = nx + 1;
    const vz = nz + 1;

    // 1. Sample the heightfield + vertex colours once for the whole grid.
    const H = new Float32Array(vx * vz);
    const C = new Float32Array(vx * vz * 3);
    const tt = this.theme.terrain;
    const grass = new THREE.Color(tt.grass);
    const dry = new THREE.Color(tt.dry);
    const rock = new THREE.Color(tt.rock);
    const snow = new THREE.Color(tt.snow);
    const sand = new THREE.Color(tt.sand);
    const c = new THREE.Color();
    for (let j = 0; j < vz; j++) {
      for (let i = 0; i < vx; i++) {
        const x = b.minX + i * step;
        const z = b.minZ + j * step;
        const y = this.terrainHeight(x, z);
        const k = j * vx + i;
        H[k] = y;
        const n = this.noise(x / 90, z / 90, 2);
        c.copy(grass).lerp(dry, Math.max(0, Math.min(1, n * 1.5 + 0.2)));
        const rel = y - this.route.maxY;
        if (rel > 20) c.lerp(rock, Math.min(1, (rel - 20) / 40));
        if (rel > 75 && tt.snow_) c.lerp(snow, Math.min(1, (rel - 75) / 20));
        if (y < this.waterLevel + 2) c.lerp(sand, 0.8);
        C[k * 3] = c.r;
        C[k * 3 + 1] = c.g;
        C[k * 3 + 2] = c.b;
      }
    }
    // Normals from central differences so chunk seams shade identically.
    const N = new Float32Array(vx * vz * 3);
    const v = new THREE.Vector3();
    for (let j = 0; j < vz; j++) {
      for (let i = 0; i < vx; i++) {
        const hl = H[j * vx + Math.max(0, i - 1)];
        const hr = H[j * vx + Math.min(vx - 1, i + 1)];
        const hd = H[Math.max(0, j - 1) * vx + i];
        const hu = H[Math.min(vz - 1, j + 1) * vx + i];
        v.set(hl - hr, 2 * step, hd - hu).normalize();
        N.set([v.x, v.y, v.z], (j * vx + i) * 3);
      }
    }

    // 2. Split into chunks so the GPU only draws what's in view.
    const tex = this.track(makeGrassTexture());
    const mat = this.track(new THREE.MeshLambertMaterial({ vertexColors: true, map: tex }));
    const CH = 32;
    for (let cj = 0; cj < nz; cj += CH) {
      for (let ci = 0; ci < nx; ci += CH) {
        const cw = Math.min(CH, nx - ci);
        const cd = Math.min(CH, nz - cj);
        const pos = new Float32Array((cw + 1) * (cd + 1) * 3);
        const col = new Float32Array((cw + 1) * (cd + 1) * 3);
        const nor = new Float32Array((cw + 1) * (cd + 1) * 3);
        const uv = new Float32Array((cw + 1) * (cd + 1) * 2);
        let o = 0;
        for (let j = 0; j <= cd; j++) {
          for (let i = 0; i <= cw; i++) {
            const gi = ci + i;
            const gj = cj + j;
            const k = gj * vx + gi;
            const x = b.minX + gi * step;
            const z = b.minZ + gj * step;
            pos.set([x, H[k], z], o * 3);
            col.set([C[k * 3], C[k * 3 + 1], C[k * 3 + 2]], o * 3);
            nor.set([N[k * 3], N[k * 3 + 1], N[k * 3 + 2]], o * 3);
            uv.set([x / 6, z / 6], o * 2);
            o++;
          }
        }
        const idx: number[] = [];
        for (let j = 0; j < cd; j++) {
          for (let i = 0; i < cw; i++) {
            const a0 = j * (cw + 1) + i;
            const a1 = a0 + 1;
            const b0 = a0 + cw + 1;
            const b1 = b0 + 1;
            idx.push(a0, b0, a1, a1, b0, b1);
          }
        }
        const geo = this.track(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setIndex(idx);
        geo.computeBoundingSphere();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'terrain';
        this.scene.add(mesh);
      }
    }
  }

  protected buildRoad(sharpness: number) {
    const r = this.route;
    const stride = 2; // every 4 m
    const n = Math.floor(r.count / stride);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const shoulderPos: number[] = [];
    const shoulderIdx: number[] = [];
    for (let k = 0; k <= n; k++) {
      const i = k === n ? 0 : k * stride; // the last quad closes the loop, whatever the sample count
      const d = i * r.step;
      const p = r.pointAt(d);
      const hd = r.headingAt(d);
      // Right vector perpendicular to heading in XZ.
      const rx = Math.cos(hd);
      const rz = -Math.sin(hd);
      const y = p.y + 0.05;
      pos.push(p.x - rx * ROAD_HALF_WIDTH, y, p.z - rz * ROAD_HALF_WIDTH, p.x + rx * ROAD_HALF_WIDTH, y, p.z + rz * ROAD_HALF_WIDTH);
      const v = (k * stride * r.step) / 8;
      uv.push(0, v, 1, v);
      const sw = ROAD_HALF_WIDTH + 1.2;
      shoulderPos.push(
        p.x - rx * sw, p.y - 0.15, p.z - rz * sw,
        p.x - rx * ROAD_HALF_WIDTH, y - 0.02, p.z - rz * ROAD_HALF_WIDTH,
        p.x + rx * ROAD_HALF_WIDTH, y - 0.02, p.z + rz * ROAD_HALF_WIDTH,
        p.x + rx * sw, p.y - 0.15, p.z + rz * sw,
      );
      if (k < n) {
        const a = k * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        const s = k * 4;
        shoulderIdx.push(s, s + 4, s + 1, s + 1, s + 4, s + 5, s + 2, s + 6, s + 3, s + 3, s + 6, s + 7);
      }
    }
    const geo = this.track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const tex = this.track(makeRoadTexture(this.theme.road));
    tex.anisotropy = sharpness;
    const mat = this.track(
      new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    const road = new THREE.Mesh(geo, mat);
    road.name = 'road';
    this.scene.add(road);

    const sg = this.track(new THREE.BufferGeometry());
    sg.setAttribute('position', new THREE.Float32BufferAttribute(shoulderPos, 3));
    sg.setIndex(shoulderIdx);
    sg.computeVertexNormals();
    const sm = this.track(new THREE.MeshLambertMaterial({ color: this.theme.shoulder, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    this.scene.add(new THREE.Mesh(sg, sm));
  }

  protected buildWater() {
    const geo = this.track(new THREE.PlaneGeometry(20000, 20000, 1, 1));
    geo.rotateX(-Math.PI / 2);
    this.ripple = this.track(makeRippleTexture());
    this.ripple.repeat.set(900, 900);
    const mat = this.track(new THREE.MeshPhongMaterial({ color: this.theme.water, map: this.ripple, specular: '#8fa6b0', shininess: 40, transparent: true, opacity: 0.88 }));
    const water = new THREE.Mesh(geo, mat);
    water.position.y = this.waterLevel;
    water.name = 'water';
    this.scene.add(water);
  }

  /** Random point on land, away from the road. */
  protected scatter(rnd: () => number, minRoad: number, maxRoad: number): THREE.Vector3 | null {
    const b = this.bounds();
    for (let tries = 0; tries < 30; tries++) {
      // Bias placement toward the road where the rider can see it.
      const i = Math.floor(rnd() * this.route.count);
      const ang = rnd() * Math.PI * 2;
      const dist = minRoad + Math.pow(rnd(), 1.6) * (maxRoad - minRoad);
      const x = this.route.xs[i] + Math.cos(ang) * dist;
      const z = this.route.zs[i] + Math.sin(ang) * dist;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const [d] = this.roadIndex.nearest(x, z, 1);
      if (d < minRoad) continue;
      const y = this.terrainHeight(x, z);
      if (y < this.waterLevel + 1.5) continue;
      if (y - this.route.maxY > 70) continue; // no trees above treeline
      if (this.houses.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < 81)) continue;
      this.scatterAt = i;
      return new THREE.Vector3(x, y, z);
    }
    return null;
  }

  /** The kind of tree scatter() is asked for. */
  declare protected planting: string;
  protected buildTrees(count: number, range: number) {
    const rnd = mulberry32(this.route.def.seed + 1000);
    const tr = this.theme.trees;
    const colors = { bark: tr.trunk, pine: tr.pine[0], pine2: tr.pine[1], leaf: tr.leafy };
    const make = (hi: string, lo: string, n: number) => {
      this.planting = hi;
      const field = this.lod(hi, lo, colors, n, range, true);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      const tint = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const p = this.scatter(rnd, ROAD_HALF_WIDTH + 6, 700);
        if (!p) continue;
        const k = 0.75 + rnd() * 0.85;
        s.set(k, k * (0.85 + rnd() * 0.4), k);
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rnd() * Math.PI * 2);
        // A little hue variety keeps the woods from looking cloned.
        const l = 0.85 + rnd() * 0.4;
        tint.setRGB(l * (0.92 + rnd() * 0.3), l, l * (0.85 + rnd() * 0.2));
        field.add(m.compose(p, q, s), tint, 2.2 * k);
      }
    };
    make('pine_hi', 'pine_lo', Math.round(count * tr.pineShare));
    make('leafy_hi', 'leafy_lo', Math.round(count * (1 - tr.pineShare)));
  }

  protected lod(hi: string, lo: string, colors: Record<string, string>, n: number, range: number, shadows: boolean) {
    const f = this.track(new LodField(bake([{ name: hi }], colors), bake([{ name: lo }], colors), n, range, shadows ? shadowTexture() : null));
    this.lods.push(f);
    this.scene.add(f.group);
    return f;
  }

  protected buildRocks(count: number, range: number) {
    const rnd = mulberry32(this.route.def.seed + 2000);
    const field = this.lod('rock', 'rock_lo', {}, count, range * 0.6, false);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const s = new THREE.Vector3();
    const tint = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const p = this.scatter(rnd, ROAD_HALF_WIDTH + 3, 400);
      if (!p) continue;
      const k = 0.35 + rnd() * rnd() * 2;
      s.set(k * (1 + rnd() * 0.6), k * 0.8, k);
      q.setFromEuler(e.set(rnd() * 0.3, rnd() * 6, rnd() * 0.3));
      field.add(m.compose(p, q, s), tint.setScalar(0.85 + rnd() * 0.3), 0);
    }
  }

  protected buildMountains() {
    // Distant ring of peaks, tinted towards the horizon like real aerial haze.
    const rnd = mulberry32(this.route.def.seed + 3000);
    const parts: THREE.BufferGeometry[] = [];
    const mt = this.theme.mountains;
    const rock = new THREE.Color(mt.rock);
    const snow = new THREE.Color(mt.peak);
    const haze = new THREE.Color(this.theme.sky.horizon);
    const R = this.route.def.radius * 1.6 + 2200;
    const shapes = ['mountain_a', 'mountain_b', 'mountain_c'].map((name) => bake([{ name }], { mountain: '#ffffff' }));
    const n = mt.rounded ? 40 : 30;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.12;
      const r = R + rnd() * 900;
      const hgt = (380 + rnd() * 650) * mt.heightScale;
      const rad = 620 + rnd() * 560;
      let g: THREE.BufferGeometry;
      if (mt.rounded) {
        g = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(rad * 1.2, hgt, rad * 1.2);
        g.deleteAttribute('uv');
      } else {
        g = shapes[i % 3].clone().rotateY(rnd() * 6.28).scale(rad, hgt, rad);
      }
      const p = g.attributes.position;
      const shade = g.attributes.color;
      const cols = new Float32Array(p.count * 3);
      const c = new THREE.Color();
      const line = 0.5 + rnd() * 0.12;
      const far = 0.3 + ((r - R) / 900) * 0.25;
      for (let v = 0; v < p.count; v++) {
        const y = p.getY(v) / hgt;
        c.copy(rock).lerp(snow, THREE.MathUtils.smoothstep(y, line - 0.04, line + 0.08));
        if (shade) c.multiplyScalar(0.55 + 0.55 * shade.getX(v));
        c.lerp(haze, Math.min(1, far + 0.5 * Math.max(0, 1 - y * 2.2)));
        cols.set([c.r, c.g, c.b], v * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      g.translate(Math.cos(a) * r, this.route.minY - 30, Math.sin(a) * r);
      parts.push(g);
    }
    for (const g of shapes) g.dispose();
    const geo = this.track(mergeGeometries(parts)!);
    const mat = this.track(new THREE.MeshLambertMaterial({ vertexColors: true, fog: false }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'mountains';
    this.scene.add(mesh);
  }

  protected buildArch(d: number, text: string, bg: string, fg: string) {
    const r = this.route;
    const p = r.pointAt(d);
    const hd = r.headingAt(d);
    const g = new THREE.Group();
    const frame = this.track(bake([{ name: 'gantry' }], { accent: bg }));
    g.add(new THREE.Mesh(frame, this.track(new THREE.MeshLambertMaterial({ vertexColors: true }))));
    const tex = this.track(makeBannerTexture(text, bg, fg));
    const side = this.track(new THREE.MeshLambertMaterial({ color: bg }));
    const face = this.track(new THREE.MeshLambertMaterial({ map: tex }));
    const banner = new THREE.Mesh(this.track(new THREE.BoxGeometry(2 * ROAD_HALF_WIDTH + 2.4, 1.45, 0.7)), [side, side, side, side, face, face]);
    banner.position.y = 5.85;
    g.add(banner);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = hd;
    this.scene.add(g);
  }

  protected buildArches() {
    const a = this.theme.arches;
    this.buildArch(0, a.start, a.startBg, a.startFg);
    this.buildArch(this.route.summitDistance(), a.summit, a.summitBg, '#ffffff');
  }

  protected buildHouses() {
    const rnd = mulberry32(this.route.def.seed + 4000);
    const { walls, roofs } = this.theme.houses;
    const alpine = this.theme.id === 'alpine';
    const mat = this.track(new THREE.MeshLambertMaterial({ vertexColors: true }));
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    // A few hamlets along the road, one mesh each, facing the street.
    for (let v = 0; v < 5; v++) {
      const d = (v + 0.25 + rnd() * 0.5) * (this.route.length / 5);
      const parts: THREE.BufferGeometry[] = [];
      const n = 5 + Math.floor(rnd() * 4);
      for (let i = 0; i < n * 3 && parts.length < n; i++) {
        const dd = d + (rnd() - 0.5) * 150;
        const p = this.route.pointAt(dd);
        const hd = this.route.headingAt(dd);
        const side = rnd() < 0.5 ? -1 : 1;
        const off = ROAD_HALF_WIDTH + 10 + rnd() * 16;
        const x = p.x + Math.cos(hd) * off * side;
        const z = p.z - Math.sin(hd) * off * side;
        if (this.houses.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < 196)) continue;
        if (this.roadIndex.nearest(x, z, 1)[0] < ROAD_HALF_WIDTH + 8) continue;
        const pos = new THREE.Vector3(x, this.terrainHeight(x, z), z);
        this.houses.push(pos);
        const first = parts.length === 0;
        const name = first && v % 2 === 0 ? 'house_chapel' : alpine && rnd() < 0.55 ? 'house_chalet' : 'house_cottage';
        const at = new THREE.Matrix4().compose(
          pos,
          new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-side * Math.cos(hd), side * Math.sin(hd)) + (rnd() - 0.5) * 0.3),
          new THREE.Vector3(1, 1, 1).multiplyScalar(0.9 + rnd() * 0.2),
        );
        parts.push(bake([{ name, at }], { wall: pick(walls), roof: pick(roofs), leaf: this.theme.trees.leafy }));
      }
      if (!parts.length) continue;
      const geo = this.track(mergeGeometries(parts)!);
      for (const g of parts) g.dispose();
      this.scene.add(new THREE.Mesh(geo, mat));
    }
  }

  /** Grass along the verge. */
  protected buildTufts(perMetre: number) {
    const rnd = mulberry32(this.route.def.seed + 7000);
    const r = this.route;
    const n = Math.round(r.length * perMetre);
    const field = this.roadsideField(bake([{ name: 'tuft' }], { grass: '#ffffff' }), n, -14, 85, true);
    const grass = new THREE.Color(this.theme.terrain.grass);
    const dry = new THREE.Color(this.theme.terrain.dry);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const d = rnd() * r.length;
      const p = r.pointAt(d);
      const hd = r.headingAt(d);
      const off = (rnd() < 0.5 ? -1 : 1) * (ROAD_HALF_WIDTH + 1.4 + rnd() * rnd() * 11);
      const k = 0.5 + rnd() * 0.65;
      s.set(k * 1.6, k, k * 1.6);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rnd() * 6.28);
      m.compose(new THREE.Vector3(p.x + Math.cos(hd) * off, p.y - 0.62, p.z - Math.sin(hd) * off), q, s);
      field.add(d, m, c.copy(grass).lerp(dry, rnd() * 0.7).multiplyScalar(0.8 + rnd() * 0.35));
    }
    field.finish();
  }

  /** Reflector posts every 50 m: cheap, and they make speed easy to feel. */
  protected buildMarkers() {
    if (this.theme.road !== 'asphalt') return;
    const r = this.route;
    const n = Math.floor(r.length / 50) * 2;
    const field = this.roadsideField(bake([{ name: 'marker' }]), n, -20, 320, false);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < n; i++) {
      const d = (i >> 1) * 50 + 25;
      const p = r.pointAt(d);
      const hd = r.headingAt(d);
      const off = (i % 2 ? 1 : -1) * (ROAD_HALF_WIDTH + 0.75);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, hd);
      field.add(d, m.compose(new THREE.Vector3(p.x + Math.cos(hd) * off, p.y - 0.05, p.z - Math.sin(hd) * off), q, one));
    }
    field.finish();
  }

  protected roadsideField(geo: THREE.BufferGeometry, n: number, behind: number, ahead: number, wind: boolean) {
    const f = this.track(new RoadsideField(geo, n, this.route.length, behind, ahead, wind));
    this.roadside.push(f);
    this.scene.add(f.mesh);
    return f;
  }

  protected buildClouds() {
    const rnd = mulberry32(this.route.def.seed + 5000);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 24; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 800 + rnd() * 3000;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const cy = this.route.maxY + 350 + rnd() * 250;
      for (let k = 0; k < 4; k++) {
        const s = 40 + rnd() * 60;
        const g = new THREE.IcosahedronGeometry(1, 1);
        g.scale(s * 1.6, s * 0.6, s);
        // Shade bottoms slightly blue-grey for volume without lighting cost.
        const pa = g.attributes.position;
        const col = new Float32Array(pa.count * 3);
        for (let v = 0; v < pa.count; v++) {
          const t = Math.max(0, Math.min(1, pa.getY(v) / (s * 0.6) * 0.5 + 0.5));
          col.set([0.66 + 0.34 * t, 0.75 + 0.25 * t, 0.86 + 0.14 * t], v * 3);
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.translate(cx + (rnd() - 0.5) * 160, cy + rnd() * 20, cz + (rnd() - 0.5) * 100);
        g.deleteAttribute('uv');
        parts.push(g);
      }
    }
    const geo = this.track(mergeGeometries(parts)!);
    const mat = this.track(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    this.scene.add(new THREE.Mesh(geo, mat));
  }

  protected flowerGeometry(): THREE.BufferGeometry {
    const stem = new THREE.ConeGeometry(0.03, 0.35, 3, 1, true).translate(0, 0.17, 0);
    const head = new THREE.OctahedronGeometry(0.13, 0).scale(1, 0.6, 1).translate(0, 0.38, 0);
    const parts = [stem, head].map((g, i) => {
      const ng = g.toNonIndexed();
      ng.deleteAttribute('uv');
      const c = new THREE.Color(i === 0 ? '#3f8f2a' : '#ffffff');
      const arr = new Float32Array(ng.attributes.position.count * 3);
      for (let k = 0; k < arr.length; k += 3) arr.set([c.r, c.g, c.b], k);
      ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return ng;
    });
    const geo = mergeGeometries(parts)!;
    geo.computeVertexNormals();
    return geo;
  }

  /** Instanced field of tiny flowers along the road (one draw call). */
  protected buildFlowers(count: number) {
    const rnd = mulberry32(this.route.def.seed + 6000);
    const field = this.roadsideField(this.flowerGeometry(), count, -40, 170, true);
    const palette = ['#ffffff', '#ffe14a', '#ff6a8a', '#ff9f43', '#b07cff', '#6ad1ff'].map((c) => new THREE.Color(c));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      // Clumps: a few flowers around a random spot near the road.
      const p = this.scatter(rnd, ROAD_HALF_WIDTH + 2.5, 60);
      if (!p) continue;
      const k = 0.8 + rnd() * 0.8;
      sc.set(k, k, k);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rnd() * 6.28);
      m.compose(p, q, sc);
      field.add(this.scatterAt * this.route.step, m, palette[Math.floor(rnd() * palette.length)]);
    }
    field.finish();
  }

  protected tallGrassGeometry(): THREE.BufferGeometry {
    const blades: THREE.BufferGeometry[] = [];
    for (let b = 0; b < 5; b++) {
      const a = (b / 5) * Math.PI * 2;
      const g = new THREE.ConeGeometry(0.16, 1.1 + (b % 2) * 0.35, 3, 1, true)
        .translate(0, 0.55, 0)
        .rotateZ((b % 2 ? 1 : -1) * 0.15)
        .translate(Math.cos(a) * 0.22, 0, Math.sin(a) * 0.22)
        .toNonIndexed();
      g.deleteAttribute('uv');
      blades.push(g);
    }
    const geo = mergeGeometries(blades)!;
    geo.computeVertexNormals();
    // Dark roots, bright tips.
    const root = new THREE.Color('#1d7a2c');
    const tip = new THREE.Color('#6fd04a');
    const cc = new THREE.Color();
    const gp = geo.attributes.position;
    const gc = new Float32Array(gp.count * 3);
    for (let i = 0; i < gp.count; i++) cc.copy(root).lerp(tip, Math.min(1, gp.getY(i) / 1.3)).toArray(gc, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(gc, 3));
    return geo;
  }

  /** Patches of tall grass where creatures like to hide. */
  protected buildTallGrass(count: number) {
    const rnd = mulberry32(this.route.def.seed + 6500);
    const field = this.roadsideField(this.tallGrassGeometry(), count, -45, 200, true);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const tint = new THREE.Color();
    let patchAt = 0;
    let patch: THREE.Vector3 | null = null;
    for (let i = 0; i < count; i++) {
      if (i % 25 === 0 || !patch) {
        patch = this.scatter(rnd, ROAD_HALF_WIDTH + 6, 45);
        patchAt = this.scatterAt * this.route.step;
      }
      if (!patch) continue;
      const x = patch.x + (rnd() - 0.5) * 9;
      const z = patch.z + (rnd() - 0.5) * 9;
      const [d] = this.roadIndex.nearest(x, z, 1);
      if (d < ROAD_HALF_WIDTH + 2) continue;
      const k = 0.8 + rnd() * 0.5;
      sc.set(k, k * (0.9 + rnd() * 0.4), k);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rnd() * 6.28);
      m.compose(new THREE.Vector3(x, this.terrainHeight(x, z) - 0.1, z), q, sc);
      tint.setScalar(0.85 + rnd() * 0.35);
      field.add(patchAt, m, tint);
    }
    field.finish();
  }

  /** A friendly windmill on a rise near the start, with turning sails. */
  protected buildWindmill() {
    const d = this.route.length * 0.04;
    const p = this.route.pointAt(d);
    const hd = this.route.headingAt(d);
    const off = ROAD_HALF_WIDTH + 28;
    const x = p.x - Math.cos(hd) * off;
    const z = p.z + Math.sin(hd) * off;
    const y = this.terrainHeight(x, z);
    const g = new THREE.Group();
    const wall = this.track(new THREE.MeshLambertMaterial({ color: '#fbf3e0', flatShading: true }));
    const roof = this.track(new THREE.MeshLambertMaterial({ color: '#e0453a', flatShading: true }));
    const sail = this.track(new THREE.MeshLambertMaterial({ color: '#fffdf5', flatShading: true, side: THREE.DoubleSide }));
    const tower = new THREE.Mesh(this.track(new THREE.CylinderGeometry(2.2, 3.4, 11, 8)), wall);
    tower.position.y = 5.5;
    const cap = new THREE.Mesh(this.track(new THREE.ConeGeometry(3, 3.4, 8)), roof);
    cap.position.y = 12.7;
    const door = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.4, 2.4, 0.3)), roof);
    door.position.set(0, 1.2, 3.1);
    const hub = new THREE.Group();
    hub.position.set(0, 10, 3);
    const bladeGeo = this.track(new THREE.BoxGeometry(1.4, 7, 0.12).translate(0, 3.8, 0));
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(bladeGeo, sail);
      b.rotation.z = (i * Math.PI) / 2;
      hub.add(b);
    }
    g.add(tower, cap, door, hub);
    g.position.set(x, y - 0.3, z);
    g.rotation.y = hd + Math.PI / 2; // sails face the road
    this.windmill = hub;
    this.scene.add(g);
  }
}
