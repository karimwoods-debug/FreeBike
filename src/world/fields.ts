import * as THREE from 'three';

/** Shared wind clock (seconds). */
export const sway = { value: 0 };

/** Lambert material whose instances lean in the wind, more the higher the vertex. */
function windMaterial(amount: number, params: THREE.MeshLambertMaterialParameters = {}) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, ...params });
  m.onBeforeCompile = (s) => {
    s.uniforms.uWind = sway;
    s.vertexShader = s.vertexShader.replace('#include <common>', 'uniform float uWind;\n#include <common>').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float gust = sin( uWind * 1.7 + instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17 ) + 0.5 * sin( uWind * 3.9 + instanceMatrix[3].x );
        transformed.xz += vec2( 1.0, 0.6 ) * gust * position.y * position.y * ${amount.toFixed(5)};
      #endif`,
    );
    // Two-sided blades keep their upward normals, so grass is lit like the ground it grows from.
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize( vNormal ); vec3 nonPerturbedNormal = normal;');
  };
  m.customProgramCacheKey = () => `wind${amount}`;
  return m;
}

function dynamic(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, color = true) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (color) {
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  mesh.count = 0;
  mesh.frustumCulled = false; // culled by hand below
  return mesh;
}

function upload(mesh: THREE.InstancedMesh, count: number) {
  mesh.count = count;
  mesh.visible = count > 0;
  if (!count) return;
  for (const [a, size] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]] as const) {
    if (!a) continue;
    a.clearUpdateRanges();
    a.addUpdateRange(0, count * size);
    a.needsUpdate = true;
  }
}

const NEAR_MAX = 400;

/**
 * Trees / rocks anywhere on the map. A few times a second it sorts instances
 * into: detailed model (close), simple model (far), or nothing (behind the
 * camera, or lost in the fog). Three draw calls however big the forest is.
 */
export class LodField {
  readonly group = new THREE.Group();
  private hi: THREE.InstancedMesh;
  private lo: THREE.InstancedMesh;
  private shadow: THREE.InstancedMesh | null = null;
  private mats: Float32Array;
  private cols: Float32Array;
  private radii: Float32Array;
  private n = 0;
  private lastPos = new THREE.Vector3(Infinity, 0, 0);
  private lastDir = new THREE.Vector3();
  private lastView = 0;
  private owned: { dispose(): void }[];

  constructor(hi: THREE.BufferGeometry, lo: THREE.BufferGeometry, capacity: number, private range: number, shadowTex: THREE.Texture | null) {
    this.mats = new Float32Array(capacity * 16);
    this.cols = new Float32Array(capacity * 3);
    this.radii = new Float32Array(capacity);
    const nearMat = windMaterial(shadowTex ? 0.0011 : 0);
    const farMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.hi = dynamic(hi, nearMat, Math.min(NEAR_MAX, capacity));
    this.lo = dynamic(lo, farMat, capacity);
    this.group.add(this.hi, this.lo);
    this.owned = [hi, lo, nearMat, farMat];
    if (shadowTex) {
      const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      this.shadow = dynamic(geo, mat, Math.min(NEAR_MAX, capacity), false);
      this.group.add(this.shadow);
      this.owned.push(geo, mat, shadowTex);
    }
  }

  add(m: THREE.Matrix4, tint: THREE.Color, shadowRadius: number) {
    m.toArray(this.mats, this.n * 16);
    tint.toArray(this.cols, this.n * 3);
    this.radii[this.n++] = shadowRadius;
  }

  update(camera: THREE.Camera, viewDistance: number) {
    const e = camera.matrixWorld.elements;
    const px = e[12];
    const pz = e[14];
    const len = Math.hypot(e[8], e[10]) || 1;
    const dx = -e[8] / len;
    const dz = -e[10] / len;
    const moved = (px - this.lastPos.x) ** 2 + (pz - this.lastPos.z) ** 2;
    if (moved < 9 && dx * this.lastDir.x + dz * this.lastDir.z > 0.996 && viewDistance === this.lastView) return;
    this.lastPos.set(px, 0, pz);
    this.lastDir.set(dx, 0, dz);
    this.lastView = viewDistance;

    const near2 = this.range * this.range;
    const far2 = viewDistance * viewDistance;
    // Half-angle of the view plus a margin for the camera turning between updates.
    const cam = camera as THREE.PerspectiveCamera;
    const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect) + 0.2;
    const cos = Math.cos(Math.min(Math.PI, half));
    const { mats, cols } = this;
    let h = 0;
    let l = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * 16;
      const x = mats[o + 12] - px;
      const z = mats[o + 14] - pz;
      const d2 = x * x + z * z;
      if (d2 > far2) continue;
      if (d2 > 400 && x * dx + z * dz < cos * Math.sqrt(d2)) continue;
      const close = d2 < near2 && h < NEAR_MAX;
      const mesh = close ? this.hi : this.lo;
      const k = close ? h++ : l++;
      const M = mesh.instanceMatrix.array as Float32Array;
      const C = mesh.instanceColor!.array as Float32Array;
      for (let j = 0; j < 16; j++) M[k * 16 + j] = mats[o + j];
      C[k * 3] = cols[i * 3];
      C[k * 3 + 1] = cols[i * 3 + 1];
      C[k * 3 + 2] = cols[i * 3 + 2];
      if (close && this.shadow) {
        const S = this.shadow.instanceMatrix.array as Float32Array;
        const r = this.radii[i];
        S.fill(0, k * 16, k * 16 + 16);
        S[k * 16] = S[k * 16 + 10] = r;
        S[k * 16 + 5] = S[k * 16 + 15] = 1;
        S[k * 16 + 12] = mats[o + 12] - r * 0.25;
        S[k * 16 + 13] = mats[o + 13] + 0.12;
        S[k * 16 + 14] = mats[o + 14] - r * 0.15;
      }
    }
    upload(this.hi, h);
    upload(this.lo, l);
    if (this.shadow) upload(this.shadow, h);
  }

  dispose() {
    for (const m of [this.hi, this.lo, this.shadow]) m?.dispose();
    for (const o of this.owned) o.dispose();
  }
}

/**
 * Small things along the road (grass, flowers, posts), sorted by route
 * distance so only the stretch around the rider is ever sent to the GPU.
 */
export class RoadsideField {
  readonly mesh: THREE.InstancedMesh;
  private mat: THREE.Material;
  private items: { d: number; m: Float32Array; c: [number, number, number] }[] | null = [];
  private ds = new Float32Array(0);
  private mats = new Float32Array(0);
  private cols = new Float32Array(0);
  private lastD = Infinity;

  constructor(private geo: THREE.BufferGeometry, private capacity: number, private length: number, private behind: number, private ahead: number, wind: boolean) {
    this.mat = windMaterial(wind ? 0.09 : 0, { side: THREE.DoubleSide });
    this.mesh = dynamic(geo, this.mat, 1);
  }

  add(d: number, m: THREE.Matrix4, tint?: THREE.Color) {
    this.items!.push({ d, m: new Float32Array(m.elements), c: tint ? [tint.r, tint.g, tint.b] : [1, 1, 1] });
  }

  finish() {
    const it = this.items!.sort((a, b) => a.d - b.d);
    this.items = null;
    this.capacity = it.length;
    this.ds = Float32Array.from(it, (x) => x.d);
    this.mats = new Float32Array(it.length * 16);
    this.cols = new Float32Array(it.length * 3);
    it.forEach((x, i) => {
      this.mats.set(x.m, i * 16);
      this.cols.set(x.c, i * 3);
    });
    // Room for the densest window.
    let max = 0;
    for (let d = 0; d < this.length; d += 10) max = Math.max(max, this.window(d).reduce((a, [s, e]) => a + e - s, 0));
    const n = Math.min(this.capacity, max + 64);
    this.mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16).setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
  }

  /** Index ranges covering [d+behind, d+ahead], wrapping at the lap line. */
  private window(d: number): [number, number][] {
    const L = this.length;
    const a = (((d + this.behind) % L) + L) % L;
    const b = a + (this.ahead - this.behind);
    return b <= L ? [[this.at(a), this.at(b)]] : [[this.at(a), this.ds.length], [0, this.at(b - L)]];
  }

  private at(d: number): number {
    let lo = 0;
    let hi = this.ds.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ds[mid] < d) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  update(d: number) {
    if (Math.abs(d - this.lastD) < 4) return;
    this.lastD = d;
    const M = this.mesh.instanceMatrix.array as Float32Array;
    const C = this.mesh.instanceColor!.array as Float32Array;
    const cap = this.mesh.instanceMatrix.count;
    let n = 0;
    for (const [s, e] of this.window(d)) {
      const end = Math.min(e, s + cap - n);
      M.set(this.mats.subarray(s * 16, end * 16), n * 16);
      C.set(this.cols.subarray(s * 3, end * 3), n * 3);
      n += end - s;
    }
    upload(this.mesh, n);
  }

  dispose() {
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
  }
}
