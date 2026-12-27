import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32, type Route } from '../world/route';
import { ROAD_HALF_WIDTH, World, type WorldOptions } from '../world/world';
import { sway } from '../world/fields';
import { shadowTexture } from '../world/rider';
import type { UltraPack } from './pack';
import { modernize, patch, PERTURB, surface } from './materials';
import { ultraSunDirection } from './renderer';

export interface UltraOptions extends WorldOptions {
  pack: UltraPack;
}

/** Cross-section of the verge: metres from the road centre -> [height above road, gravel amount]. */
const VERGE: [number, number, number][] = [[3.98, 0.03, 1], [4.7, 0.0, 1], [5.4, -0.1, 0.55], [6.6, -0.34, 0], [8.4, -0.6, 0], [10.5, -0.8, 0]];

function vergeHeight(off: number) {
  for (let i = 1; i < VERGE.length; i++) {
    const [x1, y1] = VERGE[i];
    if (off < x1) {
      const [x0, y0] = VERGE[i - 1];
      return Math.max(-0.6, y0 + ((y1 - y0) * (off - x0)) / (x1 - x0));
    }
  }
  return -0.6;
}

/** Plants and soil barely shine; without this, low sun bleaches them. */
const DULL = 'outgoingLight -= totalSpecular * 0.85;\n';

const GROUND_NOISE = `
float gHash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); }
float gNoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( gHash( i ), gHash( i + vec2( 1, 0 ) ), f.x ), mix( gHash( i + vec2( 0, 1 ) ), gHash( i + 1.0 ), f.x ), f.y ); }`;

interface TreeKind {
  name: string;
  /** Model size in metres before scaling. */
  scale: number;
  hi: THREE.InstancedMesh[];
  hiCount: number;
}
interface Tree {
  kind: number;
  m: THREE.Matrix4;
  x: number;
  y: number;
  z: number;
  size: number;
  spin: number;
  tint: THREE.Color;
  /** Placement of the soft shadow used beyond the shadow map. */
  blob: Float32Array;
}

const NEAR_TREES = 46;
const GRASS_AHEAD = 10; // 10 m slots
const GRASS_SLOTS = 12;
const GRASS_PER_SLOT = 620;

/** Lakeside Loop rebuilt with textures, real vegetation and lit materials, on the same route and terrain. */
export class UltraWorld extends World {
  // `declare`: the base constructor calls our build methods before field initialisers would run.
  declare private terrainMat: THREE.MeshStandardMaterial;
  declare private chunks: { mesh: THREE.Mesh; levels: THREE.BufferGeometry[]; x: number; z: number }[];
  declare private kinds: TreeKind[];
  declare private trees: Tree[];
  declare private cards: THREE.InstancedMesh;
  declare private blobs: THREE.InstancedMesh;
  declare private grass: THREE.InstancedMesh;
  declare private grassSlots: Int32Array;
  declare private waterTime: THREE.IUniform<number>;
  declare private viewKey: string;
  declare private cardAtlas: { color: THREE.WebGLRenderTarget; normal: THREE.WebGLRenderTarget } | undefined;

  constructor(route: Route, opts: UltraOptions) {
    super(route, opts);
    this.scene.background = null;
    this.scene.fog = new THREE.FogExp2('#8fb0d0', 0.00042);
    for (const m of modernize(this.scene)) this.track(m);
  }

  private get pack() {
    return (this.opts as UltraOptions).pack;
  }

  protected override buildLights() {
    this.sunDir.copy(ultraSunDirection());
    const sun = new THREE.DirectionalLight('#ffe9c8', 4.6);
    this.scene.add(sun);
    return sun;
  }

  protected override buildSky() {} // drawn by UltraRenderer, which also lights the scene with it
  protected override buildClouds() {} // part of the sky photo
  protected override buildRocks(count: number) {
    const t = this.pack.tex;
    const rnd = mulberry32(this.route.def.seed + 2000);
    // Rounded, chipped boulders from a noisy sphere.
    const geo = new THREE.IcosahedronGeometry(1, 5);
    const p = geo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const n = this.noise(v.x * 1.3 + 7, v.y * 1.3 + v.z * 0.9, 3) * 0.55 + Math.abs(this.noise(v.x * 2.7, v.z * 2.7 + v.y, 2)) * 0.25;
      v.multiplyScalar(0.85 + n);
      v.y *= 0.7;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    boxUv(geo, 1);
    const mat = this.track(surface(t.rock, t.rock_n, { key: 'rock', tint: false, bump: 1.4 }));
    this.track(geo);
    const mats: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion();
    for (let i = 0; i < count; i++) {
      const at = this.scatter(rnd, ROAD_HALF_WIDTH + 4, 260);
      if (!at) continue;
      const k = 0.25 + rnd() * rnd() * 1.6;
      mats.push(new THREE.Matrix4().compose(at, q.setFromEuler(new THREE.Euler(rnd() * 0.4, rnd() * 6, rnd() * 0.4)), new THREE.Vector3(k * (1 + rnd() * 0.5), k, k)));
    }
    // Chunked by stretch of road so hidden boulders cost nothing.
    const groups = new Map<string, THREE.Matrix4[]>();
    for (const m of mats) {
      const key = `${Math.floor(m.elements[12] / 160)},${Math.floor(m.elements[14] / 160)}`;
      groups.set(key, [...(groups.get(key) ?? []), m]);
    }
    for (const g of groups.values()) {
      const mesh = this.track(new THREE.InstancedMesh(geo, mat, g.length));
      g.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.computeBoundingSphere();
      mesh.castShadow = mesh.receiveShadow = true;
      this.far.push({ o: mesh, r: 260 + mesh.boundingSphere!.radius });
      this.scene.add(mesh);
    }
  }
  /** Things hidden beyond a distance. */
  declare private farList: { o: THREE.Mesh; r: number }[];
  private get far() {
    return (this.farList ??= []);
  }

  // ------------------------------------------------------------- ground --

  protected override buildTerrain() {
    const t = this.pack.tex;
    this.terrainMat = this.track(
      patch(new THREE.MeshStandardMaterial({ vertexColors: true }), {
        key: 'ground',
        uniforms: { tGrass: { value: t.grass }, tGrassN: { value: t.grass_n }, tMeadow: { value: t.meadow }, tRock: { value: t.rock }, tRockN: { value: t.rock_n }, tGravel: { value: t.gravel }, tGravelN: { value: t.gravel_n } },
        common: 'varying vec3 vWorld;',
        vertex: 'vWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;',
        fragCommon: `uniform sampler2D tGrass, tGrassN, tMeadow, tRock, tRockN, tGravel, tGravelN; ${GROUND_NOISE} ${PERTURB}`,
        // vColor: r = rock, g = dry meadow, b = gravel / shore.
        color: `
          vec2 p = vWorld.xz;
          float dist = length( vViewPosition );
          float far = smoothstep( 14.0, 90.0, dist );
          float macro = gNoise( p / 31.0 ) * 0.6 + gNoise( p / 9.0 ) * 0.4;
          vec3 g1 = texture2D( tGrass, p / 2.2 ).rgb;
          vec3 g2 = texture2D( tGrass, p.yx / 13.0 ).rgb;
          vec3 grass = mix( g1, g2, 0.35 + 0.4 * far ) * vec3( 0.98, 1.1, 0.68 ) * ( 0.75 + 0.6 * macro );
          vec3 mead = mix( texture2D( tMeadow, p / 3.1 ).rgb, texture2D( tMeadow, p.yx / 17.0 ).rgb, 0.4 ) * vec3( 1.05, 1.1, 0.72 );
          float wM = smoothstep( 0.35, 0.75, vColor.g + ( macro - 0.5 ) * 0.9 ) * 0.8;
          vec3 c = mix( grass, mead, wM );
          vec4 nr = vec4( texture2D( tGrassN, p / 2.2 ).rgb, 1.0 );
          float wR = smoothstep( 0.35, 0.65, vColor.r + ( macro - 0.5 ) * 0.35 );
          if ( wR > 0.01 ) {
            vec2 rp = vec2( p.x + p.y, vWorld.y * 1.4 ) / 9.0;
            c = mix( c, texture2D( tRock, rp ).rgb * 0.95, wR );
            nr = mix( nr, texture2D( tRockN, rp ), wR );
          }
          float gv = texture2D( tGravel, p / 1.7 ).g;
          float wG = smoothstep( 0.3, 0.7, vColor.b + ( gv - 0.35 ) * 0.7 + ( macro - 0.5 ) * 0.3 );
          if ( wG > 0.01 ) {
            c = mix( c, texture2D( tGravel, p / 1.7 ).rgb * vec3( 0.74, 0.69, 0.6 ), wG );
            nr = mix( nr, texture2D( tGravelN, p / 1.7 ), wG );
          }
          diffuseColor.rgb = c;`,
        rough: 'roughnessFactor = clamp( nr.b * 1.15 + 0.12, 0.55, 1.0 );',
        normal: 'normal = bendNormal( normal, - vViewPosition, p, ( nr.xy * 2.0 - 1.0 ) * ( 1.0 - 0.75 * far ) );',
        light: DULL,
      }),
    );

    const b = this.bounds();
    const N = 32; // cells per chunk side
    const step = Math.max(11, Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 440);
    const span = N * step;
    const nx = Math.ceil((b.maxX - b.minX) / span);
    const nz = Math.ceil((b.maxZ - b.minZ) / span);
    const VX = nx * N + 1;
    const VZ = nz * N + 1;
    const H = new Float32Array(VX * VZ);
    for (let j = 0; j < VZ; j++) for (let i = 0; i < VX; i++) H[j * VX + i] = this.terrainHeight(b.minX + i * step, b.minZ + j * step);
    const h = (i: number, j: number) => H[Math.min(VZ - 1, Math.max(0, j)) * VX + Math.min(VX - 1, Math.max(0, i))];

    // Index lists shared by all chunks: full, half, quarter and eighth detail, each with a skirt to hide seams.
    const W = N + 3; // one extra ring for the skirt
    const levels = [1, 2, 4, 8].map((s) => {
      const line = [0, ...Array.from({ length: N / s + 1 }, (_, i) => i * s + 1), N + 2];
      const idx: number[] = [];
      for (let j = 0; j < line.length - 1; j++) {
        for (let i = 0; i < line.length - 1; i++) {
          const a = line[j] * W + line[i];
          const a1 = line[j] * W + line[i + 1];
          const c = line[j + 1] * W + line[i];
          const c1 = line[j + 1] * W + line[i + 1];
          idx.push(a, c, a1, a1, c, c1);
        }
      }
      return new THREE.BufferAttribute(new Uint16Array(idx), 1);
    });
    this.chunks = [];
    const n = new THREE.Vector3();
    for (let cj = 0; cj < nz; cj++) {
      for (let ci = 0; ci < nx; ci++) {
        const pos = new Float32Array(W * W * 3);
        const nor = new Float32Array(W * W * 3);
        const col = new Float32Array(W * W * 3);
        for (let j = 0; j < W; j++) {
          for (let i = 0; i < W; i++) {
            const skirt = i === 0 || j === 0 || i === W - 1 || j === W - 1;
            const gi = ci * N + Math.min(N, Math.max(0, i - 1));
            const gj = cj * N + Math.min(N, Math.max(0, j - 1));
            const x = b.minX + gi * step;
            const z = b.minZ + gj * step;
            const y = h(gi, gj);
            const o = (j * W + i) * 3;
            pos.set([x, skirt ? y - 9 : y, z], o);
            n.set(h(gi - 1, gj) - h(gi + 1, gj), 2 * step, h(gi, gj - 1) - h(gi, gj + 1)).normalize();
            nor.set([n.x, n.y, n.z], o);
            const steep = THREE.MathUtils.smoothstep(1 - n.y, 0.1, 0.26);
            const high = THREE.MathUtils.smoothstep(y - this.route.maxY, 40, 110);
            const shore = 1 - THREE.MathUtils.smoothstep(y - this.waterLevel, 0.2, 1.5);
            col.set([Math.max(steep, high), 0.5 + this.noise(x / 120, z / 120, 2) * 0.9, shore], o);
          }
        }
        const geos = levels.map((index) => {
          const g = this.track(new THREE.BufferGeometry());
          g.setIndex(index);
          return g;
        });
        const attrs = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), color: new THREE.BufferAttribute(col, 3) };
        for (const g of geos) for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
        geos[0].computeBoundingSphere();
        for (const g of geos) g.boundingSphere = geos[0].boundingSphere;
        const mesh = new THREE.Mesh(geos[3], this.terrainMat);
        mesh.name = 'terrain';
        mesh.receiveShadow = true;
        this.scene.add(mesh);
        this.chunks.push({ mesh, levels: geos, x: b.minX + (ci + 0.5) * span, z: b.minZ + (cj + 0.5) * span });
      }
    }
  }

  protected override buildRoad() {
    const r = this.route;
    const t = this.pack.tex;
    const n = r.count;
    const at = (i: number) => {
      const d = (i % n) * r.step;
      const p = r.pointAt(d);
      const hd = r.headingAt(d);
      return { x: p.x, y: p.y, z: p.z, rx: Math.cos(hd), rz: -Math.sin(hd) };
    };
    /** Sweep a cross-section along the road, in stretches so off-screen ones are skipped. */
    const sweep = (cross: [number, number, number][], mat: THREE.Material, name: string, uv: boolean) => {
      const SPAN = 100;
      for (let s = 0; s < n; s += SPAN) {
        const e = Math.min(n, s + SPAN);
        const pos: number[] = [];
        const col: number[] = [];
        const uvs: number[] = [];
        const idx: number[] = [];
        const k = cross.length;
        for (let i = s; i <= e; i++) {
          const p = at(i);
          for (const [off, dy, gravel] of cross) {
            pos.push(p.x + p.rx * off, p.y + dy, p.z + p.rz * off);
            if (uv) uvs.push(off, i * r.step);
            else col.push(0, 0.35, gravel);
          }
          if (i < e) {
            const a = (i - s) * k;
            for (let c = 0; c < k - 1; c++) idx.push(a + c, a + c + k, a + c + 1, a + c + 1, a + c + k, a + c + k + 1);
          }
        }
        const g = this.track(new THREE.BufferGeometry());
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        else g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.name = name;
        m.receiveShadow = true;
        this.scene.add(m);
      }
    };
    const road = this.track(
      patch(new THREE.MeshStandardMaterial(), {
        key: 'road',
        uniforms: { tMap: { value: t.asphalt }, tNrm: { value: t.asphalt_n } },
        common: 'varying vec2 vRoad;',
        vertex: 'vRoad = uv;',
        fragCommon: `uniform sampler2D tMap, tNrm; ${GROUND_NOISE} ${PERTURB}
          float band( float d, float w ) { float a = fwidth( d ) + 0.004; return 1.0 - smoothstep( w - a, w + a, abs( d ) ); }`,
        color: `
          vec2 q = vRoad / 2.4;
          vec4 nr = texture2D( tNrm, q );
          float wear = gNoise( vRoad * vec2( 0.9, 0.11 ) );
          float fine = gNoise( vRoad * 7.0 );
          vec3 c = mix( texture2D( tMap, q ).rgb, texture2D( tMap, vRoad.yx / 9.0 ).rgb, 0.35 );
          c = pow( c, vec3( 0.8 ) ) * vec3( 0.78, 0.755, 0.72 ) * ( 0.78 + 0.4 * wear );
          // Darker, polished wheel tracks in each lane.
          float track = band( abs( abs( vRoad.x ) - 2.0 ) - 0.75, 0.24 );
          c *= 1.0 - 0.14 * smoothstep( 0.0, 1.0, track );
          // Tar-sealed cracks.
          float crack = abs( gNoise( vRoad * vec2( 0.34, 0.05 ) + 40.0 ) - 0.5 );
          float seal = ( 1.0 - smoothstep( 0.0, 0.006, crack ) ) * step( 0.66, gNoise( vRoad * 0.05 + 9.0 ) );
          c *= 1.0 - 0.4 * seal;
          // Painted lines, scuffed.
          float dash = step( fract( vRoad.y / 9.0 ), 0.36 );
          float paint = max( band( abs( vRoad.x ) - 3.62, 0.06 ), band( vRoad.x, 0.06 ) * dash );
          paint *= smoothstep( 0.12, 0.42, fine * 0.55 + wear * 0.5 + 0.08 );
          c = mix( c, vec3( 0.72, 0.72, 0.69 ), paint * 0.92 );
          // Dust and grit at the edges.
          float edge = smoothstep( 3.7, 4.0, abs( vRoad.x ) + ( fine - 0.5 ) * 0.25 );
          c = mix( c, vec3( 0.3, 0.27, 0.22 ), edge * 0.7 );
          diffuseColor.rgb = c;`,
        rough: 'roughnessFactor = clamp( nr.b * 0.95 - 0.10 * track - 0.2 * seal - 0.1 * paint, 0.35, 1.0 );',
        normal: 'normal = bendNormal( normal, - vViewPosition, vRoad, ( nr.xy * 2.0 - 1.0 ) * ( 1.0 - 0.6 * paint ) );',
      }),
    );
    // Slightly crowned, like a real road.
    sweep([[-4, 0.03, 0], [-2, 0.05, 0], [0, 0.055, 0], [2, 0.05, 0], [4, 0.03, 0]], road, 'road', true);
    sweep([...VERGE].reverse().map(([o, y, g]): [number, number, number] => [-o, y, g]), this.terrainMat, 'verge', false);
    sweep(VERGE, this.terrainMat, 'verge', false);
  }

  protected override buildWater() {
    this.waterTime = { value: 0 };
    const mat = this.track(
      patch(new THREE.MeshStandardMaterial({ color: '#0a3440', roughness: 0.1, transparent: true, opacity: 0.93, envMapIntensity: 1.1 }), {
        key: 'water',
        uniforms: { uT: this.waterTime },
        common: 'varying vec3 vWorld;',
        vertex: 'vWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;',
        fragCommon: `uniform float uT; ${GROUND_NOISE}
          vec2 wave( vec2 p ) { float e = 0.12; float a = gNoise( p ); return vec2( gNoise( p + vec2( e, 0.0 ) ) - a, gNoise( p + vec2( 0.0, e ) ) - a ) / e; }`,
        normal: `
          float calm = 1.0 / ( 1.0 + length( vViewPosition ) * 0.035 );
          vec2 w = wave( vWorld.xz * 0.55 + vec2( uT * 0.5, uT * 0.22 ) ) * 0.5 + wave( vWorld.xz * 1.7 - vec2( uT * 0.45, uT * 0.8 ) ) * 0.3 + wave( vWorld.zx * 0.13 + uT * 0.12 ) * 0.7;
          normal = normalize( ( viewMatrix * vec4( normalize( vec3( - w.x * 0.14 * calm, 1.0, - w.y * 0.14 * calm ) ), 0.0 ) ).xyz );`,
      }),
    );
    const water = new THREE.Mesh(this.track(new THREE.PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2)), mat);
    water.position.y = this.waterLevel;
    water.name = 'water';
    this.scene.add(water);
  }

  protected override buildMountains() {
    // A continuous range instead of separate cones: ridged noise on a ring.
    const t = this.pack.tex;
    const A = 360;
    const B = 26;
    const R = this.route.def.radius * 1.6 + 1900;
    const pos: number[] = [];
    const col: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const f = (x: number, z: number) => {
      let s = 0;
      let amp = 0.55;
      let q = 1 / 950;
      for (let o = 0; o < 5; o++) {
        const v = 1 - Math.abs(this.noise(x * q + o * 17, z * q - o * 9, 1));
        s += v * v * amp;
        amp *= 0.48;
        q *= 2.05;
      }
      return s;
    };
    const hgt: number[] = [];
    for (let j = 0; j <= B; j++) {
      for (let i = 0; i <= A; i++) {
        const a = ((i % A) / A) * Math.PI * 2;
        const k = j / B;
        const r = R + k * 2300;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const env = Math.sin(Math.min(1, k * 1.35) * Math.PI * 0.5) * (0.55 + 0.6 * (0.5 + 0.5 * this.noise(Math.cos(a) * 2.2 + 50, Math.sin(a) * 2.2, 2)));
        const y = this.route.minY - 60 + Math.max(0, f(x, z) - 0.32) * 1500 * env;
        hgt.push(y);
        pos.push(x, y, z);
        uv.push(x / 260, z / 260 + y / 200);
      }
    }
    for (let j = 0; j < B; j++) {
      for (let i = 0; i < A; i++) {
        const a = j * (A + 1) + i;
        idx.push(a, a + 1, a + A + 1, a + 1, a + A + 2, a + A + 1);
      }
    }
    const geo = this.track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const nor = geo.attributes.normal;
    const forest = new THREE.Color(0.1, 0.17, 0.08);
    const rock = new THREE.Color(0.95, 0.92, 0.88);
    const snow = new THREE.Color(3.2, 3.3, 3.5);
    const c = new THREE.Color();
    for (let i = 0; i < hgt.length; i++) {
      const y = hgt[i] - this.route.minY;
      const flat = nor.getY(i);
      const jitter = this.noise(pos[i * 3] / 130, pos[i * 3 + 2] / 130, 2) * 90;
      c.copy(forest).multiplyScalar(1.6).lerp(rock, THREE.MathUtils.smoothstep(y + jitter + (1 - flat) * 160, 230, 380));
      c.lerp(snow, THREE.MathUtils.smoothstep(y + jitter + (flat - 0.7) * 260, 470, 600));
      col.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mat = this.track(surface(t.rock, t.rock_n, { bump: 1.6 }));
    // Enough haze for distance, but the peaks must stay visible.
    const fog = mat.onBeforeCompile;
    mat.onBeforeCompile = (s, r) => {
      fog.call(mat, s, r);
      s.fragmentShader = s.fragmentShader.replace('#include <fog_fragment>', 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, 0.4 + 0.25 * smoothstep( 2500.0, 6500.0, vFogDepth ) );');
    };
    mat.customProgramCacheKey = () => 'ultra-mountains';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'mountains';
    this.scene.add(mesh);
  }

  // ------------------------------------------------------------- houses --

  protected override buildHouses() {
    const rnd = mulberry32(this.route.def.seed + 4000);
    const t = this.pack.tex;
    const { walls } = this.theme.houses;
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const buckets = new Map<string, THREE.BufferGeometry[]>();
    const tint = new THREE.Color();
    for (let v = 0; v < 5; v++) {
      const d = (v + 0.25 + rnd() * 0.5) * (this.route.length / 5);
      const n = 5 + Math.floor(rnd() * 4);
      let made = 0;
      for (let i = 0; i < n * 3 && made < n; i++) {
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
        const name = made === 0 && v % 2 === 0 ? 'house_chapel' : rnd() < 0.55 ? 'house_chalet' : 'house_cottage';
        const at = new THREE.Matrix4().compose(
          pos,
          new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-side * Math.cos(hd), side * Math.sin(hd)) + (rnd() - 0.5) * 0.3),
          new THREE.Vector3(1, 1, 1).multiplyScalar(0.9 + rnd() * 0.2),
        );
        const wall = pick(walls);
        const roof = rnd() < 0.6 ? 'roof' : 'slate';
        for (const prim of this.pack.models.get(name)!) {
          const g = prim.geo.clone();
          boxUv(g, prim.mat === 'roof' ? 0.5 : 0.42);
          const kind = prim.mat === 'roof' ? roof : prim.mat;
          tint.set(kind === 'wall' ? wall : kind === 'leaf' ? '#4f7a2c' : kind === 'glass' ? '#26333c' : kind === 'dark' ? '#1c2024' : '#ffffff');
          const col = g.attributes.color.array as Float32Array;
          for (let k = 0; k < col.length; k += 3) {
            const ao = col[k];
            col.set([tint.r * ao, tint.g * ao, tint.b * ao], k);
          }
          g.applyMatrix4(at);
          const key = `${v}|${kind}`;
          buckets.set(key, [...(buckets.get(key) ?? []), g]);
        }
        made++;
      }
    }
    const S = (n: string, o = {}) => this.track(surface(t[n], t[`${n}_n`], o));
    const mats: Record<string, THREE.Material> = {
      wall: S('plaster'), roof: S('roof', { bump: 1.6 }), slate: S('slate', { bump: 1.6 }), stone: S('stone', { bump: 1.3 }), wood: S('planks', { bump: 1.4 }),
      glass: this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.35 })),
    };
    const plain = this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
    for (const [key, parts] of buckets) {
      const g = this.track(mergeGeometries(parts)!);
      for (const p of parts) p.dispose();
      const mesh = new THREE.Mesh(g, mats[key.split('|')[1]] ?? plain);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  // -------------------------------------------------------------- trees --

  protected override buildTrees(count: number) {
    const rnd = mulberry32(this.route.def.seed + 1000);
    const t = this.pack.tex;
    const wind = `
      #ifdef USE_INSTANCING
        vec3 at = instanceMatrix[ 3 ].xyz;
        float gust = sin( uWind * 1.3 + at.x * 0.13 + at.z * 0.17 ) + 0.5 * sin( uWind * 2.9 + at.x );
        transformed.xz += vec2( 1.0, 0.6 ) * gust * position.y * position.y * 0.0009;
        LEAF
      #endif`;
    const leaf = this.track(
      patch(new THREE.MeshStandardMaterial({ map: t.leaves, vertexColors: true, roughness: 0.62, side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: true, envMapIntensity: 0.8 }), {
        key: 'leaf',
        uniforms: { uWind: sway, uSun: { value: this.sunDir } },
        vertexCommon: 'uniform float uWind;',
        vertex: wind.replace('LEAF', 'transformed += 0.035 * sin( uWind * vec3( 3.1, 4.3, 3.7 ) + position.yzx * 3.0 );'),
        fragCommon: 'uniform vec3 uSun;',
        normal: 'normal = normalize( vNormal );', // soft crown normals, the same from both sides
        // Sunlight shining through the leaves when looking towards the sun.
        light: `${DULL}vec3 sunV = normalize( ( viewMatrix * vec4( uSun, 0.0 ) ).xyz );
          float through = pow( saturate( dot( - normalize( vViewPosition ), sunV ) * 0.6 + 0.4 ), 2.0 );
          outgoingLight += diffuseColor.rgb * vec3( 1.1, 1.25, 0.35 ) * through * 0.75;`,
      }),
    );
    const barkMat = (name: string) =>
      this.track(
        patch(new THREE.MeshStandardMaterial({ vertexColors: false }), {
          key: 'bark',
          uniforms: { tMap: { value: t[`bark_${name}`] }, tNrm: { value: t[`bark_${name}_n`] }, uWind: sway },
          common: 'varying vec2 vSurf;',
          vertexCommon: 'uniform float uWind;',
          vertex: `vSurf = uv;${wind.replace('LEAF', '')}`,
          fragCommon: `uniform sampler2D tMap, tNrm; ${PERTURB}`,
          color: 'vec4 nr = texture2D( tNrm, vSurf ); diffuseColor.rgb *= texture2D( tMap, vSurf ).rgb * vec3( 1.0, 0.94, 0.88 );',
          rough: 'roughnessFactor = clamp( nr.b, 0.4, 1.0 );',
          normal: 'normal = bendNormal( normal, - vViewPosition, vSurf, ( nr.xy * 2.0 - 1.0 ) * 1.3 );',
        }),
      );
    const barks = { oak: barkMat('oak'), birch: barkMat('birch'), pine: barkMat('pine') };
    const defs: [string, keyof typeof barks, number, number][] = [
      // model, bark, share of trees, base scale
      ['oak_1', 'oak', 0.2, 1], ['oak_2', 'oak', 0.16, 1], ['aspen_1', 'birch', 0.18, 1], ['pine_1', 'pine', 0.15, 1], ['pine_2', 'pine', 0.13, 1], ['bush_1', 'oak', 0.18, 1],
    ];
    this.kinds = defs.map(([name, bark, , scale]) => {
      const hi = this.pack.trees.get(name)!.map((p) => {
        const m = this.track(new THREE.InstancedMesh(p.geo, p.mat === 'bark' ? barks[bark] : leaf, 90));
        if (p.mat !== 'bark') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(90 * 3).fill(1), 3);
        m.frustumCulled = false;
        m.castShadow = m.receiveShadow = true;
        m.count = 0;
        this.scene.add(m);
        return m;
      });
      return { name, scale, hi, hiCount: 0 };
    });

    // Woods and clearings: trees gather where the noise is high.
    this.trees = [];
    const pines = (x: number, z: number) => this.noise(x / 260 + 90, z / 260, 2);
    for (let i = 0; i < count * 1.6 && this.trees.length < count; i++) {
      const p = this.scatter(rnd, ROAD_HALF_WIDTH + 7, 620);
      if (!p) continue;
      const wood = this.noise(p.x / 110 + 30, p.z / 110 - 12, 2);
      if (wood < -0.12 + rnd() * 0.25 && rnd() < 0.8) continue;
      let roll = rnd();
      let kind = 0;
      const piney = pines(p.x, p.z) > 0.02;
      if (roll < 0.17) kind = 5;
      else if (piney) kind = rnd() < 0.5 ? 3 : 4;
      else kind = (roll = rnd()) < 0.38 ? 0 : roll < 0.7 ? 1 : 2;
      const k = kind === 5 ? 0.7 + rnd() * 0.8 : 1 + rnd() * 0.75;
      const spin = rnd() * Math.PI * 2;
      const size = this.kinds[kind].scale * k;
      const q = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, spin);
      p.y -= 0.12;
      const l = 0.8 + rnd() * 0.4;
      this.trees.push({
        kind, x: p.x, y: p.y, z: p.z, size, spin,
        m: new THREE.Matrix4().compose(p, q, new THREE.Vector3(size, size * (0.92 + rnd() * 0.2), size)),
        blob: this.blobMatrix(p, size * (kind === 5 ? 1.5 : kind > 2 ? 2.2 : 3.4)),
        tint: new THREE.Color(l * (0.9 + rnd() * 0.35), l, l * (0.8 + rnd() * 0.25)),
      });
    }
    this.viewKey = '';
  }

  private blobMatrix(p: THREE.Vector3, r: number) {
    // Lies on the slope, stretched away from the sun.
    const away = new THREE.Vector3(-this.sunDir.x, 0, -this.sunDir.z).normalize();
    const c = p.clone().addScaledVector(away, r * 0.8);
    const h = (x: number, z: number) => this.terrainHeight(x, z);
    const n = new THREE.Vector3(h(c.x - 6, c.z) - h(c.x + 6, c.z), 12, h(c.x, c.z - 6) - h(c.x, c.z + 6)).normalize();
    const z = away.addScaledVector(n, -away.dot(n)).normalize();
    const x = new THREE.Vector3().crossVectors(n, z);
    c.y = h(c.x, c.z) + 0.25;
    return new Float32Array(new THREE.Matrix4().makeBasis(x.multiplyScalar(r), n, z.multiplyScalar(r * 1.7)).setPosition(c).elements);
  }

  /** Photograph every tree once (colour and normals) for the flat stand-ins used in the distance. */
  prepare(renderer: THREE.WebGLRenderer) {
    const CELL = 256;
    const n = this.kinds.length;
    const target = (nearest: boolean) => {
      const t = new THREE.WebGLRenderTarget(CELL * n, CELL, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 4 });
      if (!nearest) t.texture.colorSpace = THREE.NoColorSpace;
      return t;
    };
    const color = target(false);
    const normal = target(false);
    this.cardAtlas = { color, normal };
    this.track(color);
    this.track(normal);
    const boxes: THREE.Vector4[] = []; // half-width, bottom, top
    const scene = new THREE.Scene();
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -20, 20);
    const old = { tone: renderer.toneMapping, auto: renderer.autoClear, color: new THREE.Color(), alpha: renderer.getClearAlpha() };
    renderer.getClearColor(old.color);
    renderer.autoClear = false;
    for (const pass of ['color', 'normal'] as const) {
      const rt = pass === 'color' ? color : normal;
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0, 0);
      renderer.clear();
      this.kinds.forEach((k, i) => {
        const box = new THREE.Box3();
        const group = new THREE.Group();
        for (const m of k.hi) {
          m.geometry.computeBoundingBox();
          box.union(m.geometry.boundingBox!);
          const src = m.material as THREE.MeshStandardMaterial;
          const isLeaf = !!src.map;
          const map = isLeaf ? src.map! : this.pack.tex[`bark_${['oak', 'oak', 'birch', 'pine', 'pine', 'oak'][i]}`];
          const mat = new THREE.ShaderMaterial({
            side: THREE.DoubleSide,
            uniforms: { tMap: { value: map } },
            vertexShader: `attribute vec3 color; varying vec2 vUv; varying vec3 vN; varying vec3 vC; void main() { vUv = uv; vN = normal; vC = ${isLeaf ? 'color' : 'vec3( 1.0 )'}; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
            fragmentShader: `uniform sampler2D tMap; varying vec2 vUv; varying vec3 vN; varying vec3 vC;
              void main() { vec4 t = texture2D( tMap, vUv ); ${isLeaf ? 'if ( t.a < 0.35 ) discard;' : ''}
              ${pass === 'color' ? 'gl_FragColor = vec4( sqrt( t.rgb * vC ), 1.0 );' : 'gl_FragColor = vec4( normalize( vN ) * 0.5 + 0.5, 1.0 );'} }`,
          });
          group.add(new THREE.Mesh(m.geometry, mat));
        }
        const half = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) * 1.02;
        boxes[i] = new THREE.Vector4(half, Math.min(0, box.min.y), box.max.y * 1.02, 0);
        cam.left = -half;
        cam.right = half;
        cam.bottom = boxes[i].y;
        cam.top = boxes[i].z;
        cam.updateProjectionMatrix();
        rt.viewport.set(CELL * i + 2, 0, CELL - 4, CELL);
        renderer.setRenderTarget(rt);
        scene.add(group);
        renderer.render(scene, cam);
        scene.remove(group);
        for (const c of group.children) ((c as THREE.Mesh).material as THREE.Material).dispose();
      });
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(old.color, old.alpha);
    renderer.autoClear = old.auto;

    const geo = this.track(new THREE.PlaneGeometry(1, 1));
    const mat = this.track(
      patch(new THREE.MeshStandardMaterial({ roughness: 0.75, alphaTest: 0.3, alphaToCoverage: true, envMapIntensity: 0.8 }), {
        key: 'cards',
        uniforms: { tCol: { value: color.texture }, tNor: { value: normal.texture }, uBox: { value: boxes }, uSun: { value: this.sunDir } },
        common: 'varying vec2 vCard; varying vec3 vRight; varying vec3 vToward;',
        vertexCommon: `uniform vec4 uBox[ ${n} ];`,
        // Instance matrix columns: [size, kind, -, -] in x, position in w.
        vertex: `
          vec3 at = instanceMatrix[ 3 ].xyz;
          float size = instanceMatrix[ 0 ].x;
          int kind = int( instanceMatrix[ 0 ].y + 0.5 );
          vec4 bx = uBox[ kind ];
          vec3 toCam = cameraPosition - at; toCam.y = 0.0; toCam = normalize( toCam );
          vec3 rightW = vec3( toCam.z, 0.0, - toCam.x );
          float flip = instanceMatrix[ 0 ].z;
          vec3 wp = at + size * ( rightW * position.x * 2.0 * bx.x + vec3( 0.0, mix( bx.y, bx.z, position.y + 0.5 ), 0.0 ) );
          vCard = vec2( ( float( kind ) + ( position.x * flip + 0.5 ) * 0.984 + 0.008 ) / ${n}.0, position.y + 0.5 );
          vRight = ( viewMatrix * vec4( rightW * flip, 0.0 ) ).xyz;
          vToward = ( viewMatrix * vec4( toCam, 0.0 ) ).xyz;`,
        fragCommon: 'uniform sampler2D tCol, tNor; uniform vec3 uSun;',
        color: `vec4 card = texture2D( tCol, vCard ); // Cleared to zero, so edges and small mips are premultiplied: divide coverage back out.
          card.rgb /= max( card.a, 0.02 ); diffuseColor.rgb *= card.rgb * card.rgb * vColor.rgb * vec3( 0.8, 0.72, 0.76 ); diffuseColor.a = card.a * 1.25;`,
        normal: `vec4 ct = texture2D( tNor, vCard ); vec3 cn = ct.xyz / max( ct.a, 0.02 ) * 2.0 - 1.0;
          vec3 upV = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
          normal = normalize( vRight * cn.x + upV * cn.y + vToward * max( cn.z, 0.15 ) );`,
        light: `${DULL}vec3 sunV = normalize( ( viewMatrix * vec4( uSun, 0.0 ) ).xyz );
          float through = pow( saturate( dot( - normalize( vViewPosition ), sunV ) * 0.6 + 0.4 ), 2.0 );
          outgoingLight += diffuseColor.rgb * vec3( 1.1, 1.25, 0.35 ) * through * 0.4;`,
      }),
    );
    const base = mat.onBeforeCompile;
    mat.onBeforeCompile = (s, r) => {
      base.call(mat, s, r);
      // `wp` is already in world space: skip the usual instance transform.
      s.vertexShader = s.vertexShader.replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4( wp, 1.0 ); gl_Position = projectionMatrix * mvPosition;').replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4( wp, 1.0 );');
    };
    const mesh = this.track(new THREE.InstancedMesh(geo, mat, this.trees.length));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.trees.length * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.cards = mesh;
    this.scene.add(mesh);

    const blobMat = this.track(new THREE.MeshBasicMaterial({ map: this.track(shadowTexture()), color: '#0c1420', transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    this.blobs = this.track(new THREE.InstancedMesh(this.track(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)), blobMat, 500));
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.frustumCulled = false;
    this.blobs.count = 0;
    this.scene.add(this.blobs);
    this.viewKey = '';
  }

  private updateTrees(camera: THREE.PerspectiveCamera, viewDistance: number) {
    if (!this.cards) return;
    const e = camera.matrixWorld.elements;
    const len = Math.hypot(e[8], e[10]) || 1;
    const dx = -e[8] / len;
    const dz = -e[10] / len;
    const key = `${Math.round(e[12] / 2)},${Math.round(e[14] / 2)},${Math.round(Math.atan2(dx, dz) * 14)}`;
    if (key === this.viewKey) return;
    this.viewKey = key;
    const cos = Math.cos(Math.min(3, Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.25));
    for (const k of this.kinds) k.hiCount = 0;
    let n = 0;
    let b = 0;
    const B = this.blobs.instanceMatrix.array as Float32Array;
    const M = this.cards.instanceMatrix.array as Float32Array;
    const C = this.cards.instanceColor!.array as Float32Array;
    const far2 = viewDistance * viewDistance;
    for (const t of this.trees) {
      const x = t.x - e[12];
      const z = t.z - e[14];
      const d2 = x * x + z * z;
      if (d2 > far2) continue;
      const ahead = x * dx + z * dz;
      const k = this.kinds[t.kind];
      if (d2 < NEAR_TREES * NEAR_TREES && k.hiCount < 90) {
        // Keep the ones just behind: their shadows fall into view.
        if (ahead < -14) continue;
        const i = k.hiCount++;
        for (const m of k.hi) {
          m.setMatrixAt(i, t.m);
          if (m.instanceColor) m.setColorAt(i, t.tint);
        }
        continue;
      }
      if (ahead < cos * Math.sqrt(d2)) continue;
      if (d2 < 130000 && b < 500) B.set(t.blob, b++ * 16);
      M.set([t.size, t.kind, t.spin > 3 ? 1 : -1, 0, 0, 1, 0, 0, 0, 0, 1, 0, t.x, t.y, t.z, 1], n * 16);
      C.set([t.tint.r, t.tint.g, t.tint.b], n * 3);
      n++;
    }
    this.cards.count = n;
    this.blobs.count = b;
    for (const [a, s, n] of [[this.cards.instanceMatrix, 16, this.cards.count], [this.cards.instanceColor!, 3, this.cards.count], [this.blobs.instanceMatrix, 16, b]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * s);
      a.needsUpdate = true;
    }
    for (const k of this.kinds) {
      for (const m of k.hi) {
        m.count = k.hiCount;
        m.visible = k.hiCount > 0;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    }
  }

  // -------------------------------------------------------------- grass --

  /** Thick grass beside the road: 10 m slots recycled as the rider moves. */
  protected override buildTufts() {
    const rnd = mulberry32(5);
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    // One clump: a handful of curved blades, three triangles each.
    for (let b = 0; b < 7; b++) {
      const a = rnd() * 6.28;
      const r = Math.sqrt(rnd()) * 0.17;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const f = rnd() * 6.28;
      const w = 0.011 + rnd() * 0.007;
      const h = 0.2 + rnd() * 0.2;
      const lean = 0.05 + rnd() * 0.13;
      const sx = Math.cos(f) * w;
      const sz = Math.sin(f) * w;
      const lx = -Math.sin(f) * lean;
      const lz = Math.cos(f) * lean;
      const o = pos.length / 3;
      pos.push(cx - sx, 0, cz - sz, cx + sx, 0, cz + sz, cx - sx * 0.8 + lx * 0.35, h * 0.55, cz - sz * 0.8 + lz * 0.35, cx + sx * 0.8 + lx * 0.35, h * 0.55, cz + sz * 0.8 + lz * 0.35, cx + lx, h, cz + lz);
      for (let k = 0; k < 5; k++) nor.push(lx * 1.5, 1, lz * 1.5);
      idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3, o + 2, o + 3, o + 4);
    }
    const geo = this.track(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setIndex(idx);
    const mat = this.track(
      patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.7, envMapIntensity: 0.8 }), {
        key: 'grass',
        uniforms: { uWind: sway, uSun: { value: this.sunDir } },
        common: 'varying float vH;',
        vertexCommon: 'uniform float uWind;',
        vertex: `
          vH = position.y / 0.4;
          vec3 at = instanceMatrix[ 3 ].xyz;
          float d = distance( cameraPosition, at );
          transformed *= 1.0 - smoothstep( 45.0, 92.0, d );
          transformed.xz *= 1.0 + d * 0.035; // fewer pixels per blade far away: make them wider
          float gust = sin( uWind * 1.7 + at.x * 0.23 + at.z * 0.31 ) + 0.6 * sin( uWind * 4.1 + at.x * 1.7 );
          transformed.xz += vec2( 1.0, 0.6 ) * gust * vH * vH * 0.045;`,
        fragCommon: 'uniform vec3 uSun;',
        color: 'diffuseColor.rgb *= vColor.rgb * mix( 0.38, 1.25, saturate( vH ) );',
        normal: 'normal = normalize( vNormal );',
        light: `${DULL}vec3 sunV = normalize( ( viewMatrix * vec4( uSun, 0.0 ) ).xyz );
          float through = pow( saturate( dot( - normalize( vViewPosition ), sunV ) * 0.6 + 0.4 ), 2.0 );
          outgoingLight += diffuseColor.rgb * vec3( 1.1, 1.2, 0.3 ) * through * vH * 0.8;`,
      }),
    );
    const n = GRASS_SLOTS * GRASS_PER_SLOT;
    this.grass = this.track(new THREE.InstancedMesh(geo, mat, n));
    this.grass.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.grass.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.grass.frustumCulled = false;
    this.grass.receiveShadow = true;
    this.grassSlots = new Int32Array(GRASS_SLOTS).fill(-999);
    this.scene.add(this.grass);
  }

  private updateGrass(d: number) {
    if (!this.grass) return;
    const total = Math.floor(this.route.length / 10);
    const here = Math.floor(d / 10);
    const { instanceMatrix: im, instanceColor: ic } = this.grass;
    im.clearUpdateRanges();
    ic!.clearUpdateRanges();
    for (let s = here - 1; s < here + GRASS_AHEAD; s++) {
      const slot = ((s % GRASS_SLOTS) + GRASS_SLOTS) % GRASS_SLOTS;
      const seg = ((s % total) + total) % total;
      if (this.grassSlots[slot] === seg) continue;
      this.grassSlots[slot] = seg;
      this.fillGrass(slot * GRASS_PER_SLOT, seg);
      im.addUpdateRange(slot * GRASS_PER_SLOT * 16, GRASS_PER_SLOT * 16);
      ic!.addUpdateRange(slot * GRASS_PER_SLOT * 3, GRASS_PER_SLOT * 3);
      im.needsUpdate = true;
      ic!.needsUpdate = true;
    }
  }

  private fillGrass(first: number, seg: number) {
    const rnd = mulberry32(this.route.def.seed * 977 + seg);
    const M = this.grass.instanceMatrix.array as Float32Array;
    const C = this.grass.instanceColor!.array as Float32Array;
    const last = this.route.length - Math.floor(this.route.length / 10) * 10;
    const span = 10 + (seg === Math.floor(this.route.length / 10) - 1 ? last : 0);
    for (let i = first; i < first + GRASS_PER_SLOT; i++) {
      const d = seg * 10 + rnd() * span;
      const p = this.route.pointAt(d);
      const hd = this.route.headingAt(d);
      const u = rnd();
      const off = 5 + u * u * 17 + rnd() * 0.6;
      const side = rnd() < 0.5 ? -1 : 1;
      const x = p.x + Math.cos(hd) * off * side;
      const z = p.z - Math.sin(hd) * off * side;
      const patchy = this.noise(x / 7, z / 7, 2);
      let k = (0.75 + rnd() * 0.7 + patchy * 0.6) * (off < 6 ? 0.6 : 1) * (1 + off * 0.02);
      if (this.houses.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < 36)) k = 0;
      const a = rnd() * 6.28;
      const c = Math.cos(a) * k;
      const s = Math.sin(a) * k;
      M.set([c * 1.5, 0, -s * 1.5, 0, 0, k, 0, 0, s * 1.5, 0, c * 1.5, 0, x, p.y + vergeHeight(off) - 0.02, z, 1], i * 16);
      const dry = Math.max(0, Math.min(1, 0.35 + patchy * 0.8 + (rnd() - 0.5) * 0.5));
      const l = 0.8 + rnd() * 0.45;
      C.set([(0.095 + dry * 0.12) * l, (0.165 + dry * 0.05) * l, (0.04 + dry * 0.025) * l], i * 3);
    }
  }

  // -------------------------------------------------------------- frame --

  override update(dt: number, t: number, player: THREE.Vector3) {
    this.waterTime.value = t % 3600;
    return super.update(dt, t, player);
  }

  override updateView(camera: THREE.Camera, playerDistance: number, viewDistance: number) {
    super.updateView(camera, playerDistance, viewDistance);
    const { x, z } = camera.position;
    for (const c of this.chunks) {
      const d = Math.max(Math.abs(c.x - x), Math.abs(c.z - z));
      const g = c.levels[d < 420 ? 0 : d < 900 ? 1 : d < 1700 ? 2 : 3];
      if (c.mesh.geometry !== g) c.mesh.geometry = g;
    }
    for (const f of this.far) {
      const s = (f.o as unknown as THREE.InstancedMesh).boundingSphere!.center;
      f.o.visible = Math.hypot(s.x - x, s.z - z) < f.r;
    }
    this.updateTrees(camera as THREE.PerspectiveCamera, Math.min(viewDistance, 1500));
    this.updateGrass(playerDistance);
  }
}

/** Texture coordinates from the dominant axis of each face normal, in metres * scale. */
function boxUv(g: THREE.BufferGeometry, scale: number) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const az = Math.abs(n.getZ(i));
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    if (ay > 0.85) uv.set([x * scale, z * scale], i * 2);
    // Sloped faces (roofs) follow the slope so tiles keep their size.
    else if (ax > az) uv.set([z * scale, -(y * scale) / Math.max(0.35, Math.hypot(ax, az))], i * 2);
    else uv.set([x * scale, -(y * scale) / Math.max(0.35, Math.hypot(ax, az))], i * 2);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
