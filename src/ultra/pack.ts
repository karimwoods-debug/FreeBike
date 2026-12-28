import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { addVehicles } from '../world/vehicles';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The Ultra asset pack: textures, trees, riders, detailed bikes and parked vehicles (~11 MB).
 * It is not part of the normal offline install. It downloads once, when Ultra
 * is first used, into its own cache that app updates leave alone.
 */
const urls = import.meta.glob<string>('./assets/*', { eager: true, query: '?url', import: 'default' });
const CACHE = 'freebike-ultra'; // also named in vite.config.ts (service worker)
/** For the progress bar until every response has reported its size. */
const APPROX_BYTES = 10.67e6;

export const PEOPLE = [
  { id: 'mateo', name: 'Mateo' },
  { id: 'amara', name: 'Amara' },
  { id: 'kenji', name: 'Kenji' },
  { id: 'elin', name: 'Elin' },
] as const;

export interface Prim {
  mat: string;
  geo: THREE.BufferGeometry;
}

export interface UltraPack {
  tex: Record<string, THREE.Texture>;
  people: GLTF;
  trees: Map<string, Prim[]>;
  models: Map<string, Prim[]>;
}

/** Colour maps; everything else holds plain numbers. */
const isColour = (n: string) => !n.endsWith('_n') && n !== 'kit' && n !== 'sky';

let loading: Promise<UltraPack> | null = null;
let ready: UltraPack | null = null;

export function loadUltra(onProgress?: (fraction: number) => void): Promise<UltraPack> {
  if (ready) return Promise.resolve(ready);
  loading ??= load(onProgress).then(
    (p) => (ready = p),
    (e) => {
      loading = null; // allow a retry
      throw e;
    },
  );
  return loading;
}

async function load(onProgress?: (fraction: number) => void): Promise<UltraPack> {
  const cache = 'caches' in globalThis ? await caches.open(CACHE).catch(() => null) : null;
  const names = Object.keys(urls);
  let got = 0;
  const files = new Map<string, Blob>();
  const queue = [...names];
  const worker = async () => {
    for (let path = queue.shift(); path; path = queue.shift()) {
      const url = urls[path];
      const inline = url.startsWith('data:');
      let res = inline ? undefined : await cache?.match(url);
      if (!res) {
        res = await fetch(url);
        // A captive portal or a missing file answers with a web page.
        if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(`HTTP ${res.status}`);
        if (cache && !inline) await cache.put(url, res.clone()).catch(() => undefined);
      }
      const blob = await res.blob();
      got += blob.size;
      onProgress?.(Math.min(0.99, got / APPROX_BYTES));
      files.set(path.replace('./assets/', ''), blob);
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  if (cache) {
    const keep = new Set(names.map((n) => new URL(urls[n], location.href).href));
    for (const r of await cache.keys()) if (!keep.has(r.url)) await cache.delete(r);
  }

  const glb = async (name: string) => new GLTFLoader().parseAsync(await files.get(name)!.arrayBuffer(), '');
  const tex: UltraPack['tex'] = {};
  const images = [...files].filter(([n]) => n.endsWith('.webp')).map(async ([file, blob]) => {
    const name = file.replace('.webp', '');
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const t = new THREE.Texture(bitmap);
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (isColour(name)) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    tex[name] = t;
  });
  const [people, trees, models] = await Promise.all([glb('people.glb'), glb('trees.glb'), glb('bikes.glb'), ...images, addVehicles(files.get('vehicles.bin')!)]);
  onProgress?.(1);
  return { tex, people, trees: collect(trees as GLTF), models: collect(models as GLTF) } as UltraPack;
}

/**
 * Free the pack's copies in graphics memory when a ride ends. The data itself
 * stays loaded, and whoever draws it next uploads it again.
 */
export function releaseGpu(pack: UltraPack) {
  for (const t of Object.values(pack.tex)) t.dispose();
  for (const lib of [pack.trees, pack.models]) for (const prims of lib.values()) for (const p of prims) p.geo.dispose();
  pack.people.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
}

function collect(gltf: GLTF) {
  const out = new Map<string, Prim[]>();
  gltf.scene.updateMatrixWorld(true);
  for (const node of gltf.scene.children) {
    const prims: Prim[] = [];
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) prims.push({ mat: (m.material as THREE.Material).name, geo: flatten(m) });
    });
    out.set(node.name, prims);
  }
  return out;
}

/** Quantized attributes to plain floats, node transform applied. */
export function flatten(mesh: THREE.Mesh): THREE.BufferGeometry {
  const src = mesh.geometry;
  const n = src.attributes.position.count;
  const g = new THREE.BufferGeometry();
  for (const [from, to, size] of [['position', 'position', 3], ['normal', 'normal', 3], ['uv', 'uv', 2], ['color', 'color', 3]] as const) {
    const a = src.attributes[from];
    if (!a) continue;
    const out = new Float32Array(n * size);
    for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
    g.setAttribute(to, new THREE.BufferAttribute(out, size));
  }
  g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: n }, (_, i) => i));
  return g.applyMatrix4(mesh.matrixWorld);
}

/** Colour, roughness and metalness of the bike and prop materials. */
const PBR: Record<string, [string, number, number]> = {
  paint: ['#d8452c', 0.42, 0.3], paint2: ['#f4efe2', 0.45, 0.1], metal: ['#c3cad0', 0.24, 1], dark: ['#1c2024', 0.5, 0.1], tyre: ['#17181a', 0.85, 0],
  rim: ['#1d2125', 0.3, 0.35], tape: ['#202428', 0.8, 0], gum: ['#8d5a32', 0.8, 0], bag: ['#4a5638', 0.9, 0], glow: ['#38f2d0', 0.4, 0], bottle: ['#d8dde0', 0.35, 0],
  shoe: ['#ececea', 0.35, 0], shell: ['#f5f5f2', 0.25, 0], accent: ['#e8452c', 0.3, 0], lens: ['#12181f', 0.08, 0.6], jersey: ['#e8452c', 0.8, 0], jersey2: ['#f7f3ea', 0.8, 0],
  sock: ['#f2eee4', 0.9, 0], shorts: ['#181b20', 0.7, 0], skin: ['#dca27c', 0.6, 0], hair: ['#4a3022', 0.7, 0],
};

/** Lacquered parts: these get a clear coat over the colour. */
const COATED = new Set(['paint', 'paint2']);

/** Merge parts of the detailed library into one geometry with `color` and `surf` (roughness, metalness, clear coat). */
export function bakePbr(pack: UltraPack, names: string[], colors: Record<string, string> = {}): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  for (const name of names) {
    const prims = pack.models.get(name);
    if (!prims) throw new Error(`Unknown Ultra model "${name}"`);
    for (const p of prims) {
      const g = p.geo.clone();
      g.deleteAttribute('uv');
      const [def, rough, metal] = PBR[p.mat] ?? ['#ff00ff', 0.7, 0];
      const coat = COATED.has(p.mat) ? 1 : 0;
      c.set(colors[p.mat] ?? def);
      if (p.mat === 'glow') c.multiplyScalar(4);
      const col = g.attributes.color.array as Float32Array;
      const surf = new Float32Array(col.length);
      for (let i = 0; i < col.length; i += 3) {
        const ao = col[i];
        col[i] = c.r * ao;
        col[i + 1] = c.g * ao;
        col[i + 2] = c.b * ao;
        surf[i] = rough;
        surf[i + 1] = metal;
        surf[i + 2] = coat;
      }
      g.setAttribute('surf', new THREE.BufferAttribute(surf, 3));
      parts.push(g);
    }
  }
  const out = mergeGeometries(parts)!;
  for (const g of parts) g.dispose();
  if (names[0] in HEM) evenHem(out, HEM[names[0]]);
  return out;
}

/** Height above the brow line where each helmet's shell should end. */
const HEM: Record<string, number> = { helmet_road: 0, helmet_cap: 0.022, helmet_ears: 0.018, helmet_crown: 0.022 };

/** Pull the ragged lower edge of a helmet shell up to one clean line, clear of the forehead. */
function evenHem(g: THREE.BufferGeometry, lift: number) {
  const p = g.attributes.position;
  const rough = Math.fround(PBR.shell[1]);
  for (let i = 0; i < p.count; i++) {
    if (g.attributes.surf.getX(i) !== rough) continue;
    const line = 1.565 - (p.getZ(i) - 0.405) * 0.12 + lift;
    if (p.getY(i) < line && p.getY(i) > line - 0.05) p.setY(i, line);
  }
}
