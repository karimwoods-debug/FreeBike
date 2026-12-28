/**
 * Parked cars, vans, buses and motorbikes: real models by hobby modellers (THIRD_PARTY.md), simplified by
 * tools/vehicles/build.mjs. Every copy of a model shares its shape, so a full street costs a few draw calls.
 */
import * as THREE from 'three';
import loUrl from '../vehicles/vehicles.bin?url';
import atlasUrl from '../vehicles/vehicles.webp?url';

export type VehicleId =
  | 'innova' | 'krista' | 'karimun' | 'xenia' | 'hiace' | 'carry' | 'kijangpu' | 'l300'
  | 'vario' | 'pcx' | 'mxking' | 'vespa' | 'cub' | 'bakso' | 'lapak';

interface Head {
  id: VehicleId;
  lod: number;
  size: [number, number, number];
  nv: number;
  ni: number;
  p: number;
  n: number;
  c: number;
  u: number;
  i: number;
}
interface Shape {
  size: [number, number, number];
  lods: (THREE.BufferGeometry | undefined)[];
}

const shapes = new Map<VehicleId, Shape>();
let atlas: THREE.Texture | null = null;
let loading: Promise<void> | null = null;

/** Undo the byte-plane order that makes the file small. */
function weave<T extends Int8Array | Uint8Array | Int16Array | Uint16Array>(a: T, w: number): T {
  const o = a.slice() as T;
  const n = a.length / w;
  for (let k = 0; k < w; k++) for (let i = 0; i < n; i++) o[i * w + k] = a[k * n + i];
  return o;
}

async function unzip(r: Blob): Promise<ArrayBuffer> {
  return new Response(r.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** Adds the models in a file; the Ultra pack brings the finest shapes. */
export async function addVehicles(file: Blob): Promise<void> {
  const buf = await unzip(file);
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Head[];
  const at = 4 + n;
  for (const h of head) {
    const g = new THREE.BufferGeometry();
    // Stored in steps of 8 m / 32767.
    const p = weave(new Int16Array(buf, at + h.p, h.nv * 3), 3);
    const pos = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) pos[i] = (p[i] * 8) / 32767;
    const c = weave(new Uint8Array(buf, at + h.c, h.nv * 4), 4);
    const col = new Float32Array(h.nv * 3);
    const kind = new Uint8Array(h.nv);
    for (let i = 0; i < h.nv; i++) {
      for (let k = 0; k < 3; k++) col[i * 3 + k] = (c[i * 4 + k] / 255) ** 2;
      kind[i] = c[i * 4 + 3];
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(weave(new Int8Array(buf, at + h.n, h.nv * 3), 3), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    g.setAttribute('uv', new THREE.BufferAttribute(weave(new Uint16Array(buf, at + h.u, h.nv * 2), 2), 2, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, at + h.i, h.ni).slice(), 1));
    let s = shapes.get(h.id);
    if (!s) shapes.set(h.id, (s = { size: h.size, lods: [] }));
    s.lods[h.lod] = g;
  }
}

export function loadVehicles(): Promise<void> {
  loading ??= (async () => {
    const [bin, pic] = await Promise.all([loUrl, atlasUrl].map(async (u) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`vehicles: HTTP ${r.status}`);
      return r.blob();
    }));
    const map = new THREE.Texture(await createImageBitmap(pic, { colorSpaceConversion: 'none' }));
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    map.needsUpdate = true;
    await addVehicles(bin);
    atlas = map;
  })().catch((e) => {
    loading = null; // allow a retry
    throw e;
  });
  return loading;
}

const PAINT = /* glsl */ `
#include <color_pars_vertex>
attribute float aKind;
varying float vKind;`;
/** Only the bodywork takes the copy's own colour, not tyres, glass or lamps. */
const TINT = /* glsl */ `
vColor.rgb = color;
#ifdef USE_INSTANCING_COLOR
if ( aKind > 0.5 && aKind < 1.5 ) vColor.rgb *= instanceColor.rgb;
#endif
vKind = aKind;`;

function vehicleMaterial(ultra: boolean) {
  const m = ultra ? new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <color_pars_vertex>', PAINT).replace('#include <color_vertex>', TINT);
    s.fragmentShader = s.fragmentShader.replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying float vKind;');
    if (ultra)
      s.fragmentShader = s.fragmentShader
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vKind < 0.5 ? 0.75 : vKind < 1.5 ? 0.28 : vKind < 2.5 ? 0.16 : 0.3;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vKind > 2.5 ? 0.85 : vKind > 0.5 && vKind < 1.5 ? 0.15 : 0.0;');
    // Without real reflections, glass and paint still catch some sky.
    else
      s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
float sky_ = max( 0.0, dot( normalize( vNormal ), normalize( ( viewMatrix * vec4( 0.2, 1.0, 0.1, 0.0 ) ).xyz ) ) );
outgoingLight += vec3( 0.55, 0.68, 0.8 ) * ( vKind > 2.5 ? 0.16 : vKind > 1.5 ? 0.09 + 0.3 * sky_ * sky_ : vKind > 0.5 ? 0.1 * sky_ * sky_ : 0.0 );
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `vehicle${ultra}`;
  return m;
}

export interface Parked {
  id: VehicleId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  color: string;
}
const NEAR = [16, 55, 230];

/** Draws the parked vehicles around the rider, finer the closer they are. */
export class Fleet {
  readonly group = new THREE.Group();
  private mat: THREE.Material;
  private shade: { mesh: THREE.InstancedMesh; mat: THREE.Material } | null = null;
  private meshes = new Map<string, THREE.InstancedMesh>();
  private lots = new Set<Parked[]>();
  private at = { x: Infinity, z: Infinity };

  constructor(private ultra: boolean, blob: THREE.Texture | null) {
    this.mat = vehicleMaterial(ultra);
    this.group.name = 'fleet';
    if (blob) {
      const mat = new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat, 256);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.shade = { mesh, mat };
      this.group.add(mesh);
    }
  }

  add(lot: Parked[]) {
    if (!lot.length) return;
    this.lots.add(lot);
    this.at.x = Infinity;
  }
  remove(lot: Parked[]) {
    if (this.lots.delete(lot)) this.at.x = Infinity;
  }

  update(x: number, z: number) {
    if (Math.hypot(x - this.at.x, z - this.at.z) < 4) return;
    this.at = { x, z };
    const want = new Map<string, Parked[]>();
    let blobs = 0;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = THREE.Object3D.DEFAULT_UP;
    for (const lot of this.lots)
      for (const v of lot) {
        const d = Math.hypot(v.x - x, v.z - z);
        const big = shapes.get(v.id)?.size[2] ?? 0;
        if (d > (big > 2.5 ? NEAR[2] : NEAR[2] * 0.6)) continue;
        const k = `${v.id}/${d < NEAR[0] ? 0 : d < (big > 2.5 ? NEAR[1] : NEAR[1] * 0.6) ? 1 : 2}`;
        const list = want.get(k);
        if (list) list.push(v);
        else want.set(k, [v]);
        if (this.shade && d < 90 && blobs < 256) {
          const s = shapes.get(v.id)!.size;
          m.compose(new THREE.Vector3(v.x, v.y + 0.04, v.z), q.setFromAxisAngle(up, v.yaw), new THREE.Vector3(s[0] * 1.5, 1, s[2] * 1.25));
          this.shade.mesh.setMatrixAt(blobs++, m);
        }
      }
    if (this.shade) {
      this.shade.mesh.count = blobs;
      this.shade.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const [k, mesh] of this.meshes) if (!want.has(k)) mesh.visible = false;
    const one = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    for (const [k, list] of want) {
      const [id, lod] = k.split('/') as [VehicleId, string];
      const shape = shapes.get(id);
      const geo = shape && (shape.lods[+lod] ?? shape.lods[1]);
      if (!geo) continue;
      let mesh = this.meshes.get(k);
      if (!mesh || mesh.instanceMatrix.count < list.length) {
        if (mesh) {
          this.group.remove(mesh);
          mesh.dispose();
        }
        mesh = new THREE.InstancedMesh(geo, this.mat, Math.ceil(list.length / 8) * 8);
        mesh.setColorAt(0, c);
        mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = this.ultra;
        this.meshes.set(k, mesh);
        this.group.add(mesh);
      }
      mesh.visible = true;
      mesh.count = list.length;
      list.forEach((v, i) => {
        mesh.setMatrixAt(i, m.compose(p.set(v.x, v.y, v.z), q.setFromAxisAngle(up, v.yaw), one));
        mesh.setColorAt(i, c.set(v.color));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }

  dispose() {
    // Shared shapes stay loaded; whoever draws them next uploads them again.
    for (const s of shapes.values()) for (const g of s.lods) g?.dispose();
    atlas?.dispose();
    for (const m of this.meshes.values()) m.dispose();
    this.mat.dispose();
    if (this.shade) {
      this.shade.mesh.geometry.dispose();
      this.shade.mesh.dispose();
      this.shade.mat.dispose();
    }
  }
}
