import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import modelsUrl from '../assets/freebike.glb?url';

/**
 * The Blender-made model library (tools/blender/build_models.py): one GLB with
 * every bike, rider part and scenery piece. Parts have no textures: each face
 * belongs to a named material ("paint", "jersey", "leaf"...) that is coloured
 * here, multiplied by the ambient occlusion baked into its vertices. The result
 * is plain vertex-coloured geometry, so anything can be merged into one draw call.
 */
interface Prim {
  mat: string;
  geo: THREE.BufferGeometry; // position, normal, ao
}

const library = new Map<string, Prim[]>();
let loading: Promise<void> | null = null;

export function loadModels(): Promise<void> {
  loading ??= fetch(modelsUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`3D models: HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then(parseModels)
    .catch((e) => {
      loading = null; // allow a retry
      throw e;
    });
  return loading;
}

export async function parseModels(data: ArrayBuffer): Promise<void> {
  const gltf = await new GLTFLoader().parseAsync(data, '');
  gltf.scene.updateMatrixWorld(true);
  for (const node of gltf.scene.children) {
    const prims: Prim[] = [];
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) prims.push({ mat: (m.material as THREE.Material).name, geo: unpack(m) });
    });
    library.set(node.name, prims);
  }
}

/** Quantized attributes -> plain floats with the node transform applied. */
function unpack(mesh: THREE.Mesh): THREE.BufferGeometry {
  const src = mesh.geometry;
  const n = src.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const ao = new Float32Array(n);
  const { position: P, normal: N, color: C } = src.attributes;
  for (let i = 0; i < n; i++) {
    pos.set([P.getX(i), P.getY(i), P.getZ(i)], i * 3);
    nor.set([N.getX(i), N.getY(i), N.getZ(i)], i * 3);
    ao[i] = C ? C.getX(i) : 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
  g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: n }, (_, i) => i));
  g.applyMatrix4(mesh.matrixWorld);
  return g;
}

export type Palette = Record<string, string>;

/** Default colours; callers override the ones they care about. */
const DEFAULTS: Palette = {
  paint: '#d8452c', paint2: '#f4efe2', metal: '#c3cad0', dark: '#23282d', tyre: '#1a1b1d', rim: '#2c3238', tape: '#262b30',
  gum: '#a9713f', bag: '#5c6b45', glow: '#38f2d0', bottle: '#e9eef2', jersey: '#e8452c', jersey2: '#f7f3ea', skin: '#dca27c',
  shorts: '#20242a', sock: '#f7f3ea', shoe: '#f2f2f0', hair: '#4a3022', lens: '#1c2a36', shell: '#f5f5f2', accent: '#e8452c',
  bark: '#6b4a2f', leaf: '#5d8a35', pine: '#2f5d34', pine2: '#3f7540', rock: '#8f8a80', stone: '#9a948a', wall: '#efe6d2',
  roof: '#8b3a2b', wood: '#7a5233', glass: '#5f8093', post: '#f4f4f0', red: '#d23a2e', grass: '#7ba444', mountain: '#6d7a8c',
};
/** How shiny each material is (0..1), stored in the vertex alpha of glossy bakes. */
const GLOSS: Record<string, number> = {
  paint: 0.9, paint2: 0.75, metal: 1, rim: 0.7, lens: 1, shell: 0.75, accent: 0.6, bottle: 0.4, shoe: 0.35, dark: 0.3, glow: 0.5, jersey: 0.06, jersey2: 0.06, skin: 0.1, shorts: 0.12,
};

/** Merge named parts into one vertex-coloured geometry (one draw call). */
export function bake(
  parts: { name: string; at?: THREE.Matrix4 }[],
  colors: Palette = {},
  gloss = false,
): THREE.BufferGeometry {
  const out: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  for (const { name, at } of parts) {
    const prims = library.get(name);
    if (!prims) throw new Error(`Unknown model "${name}"`);
    for (const p of prims) {
      const g = p.geo.clone();
      const ao = g.attributes.ao.array;
      g.deleteAttribute('ao');
      c.set(colors[p.mat] ?? DEFAULTS[p.mat] ?? '#ff00ff');
      if (p.mat === 'glow') c.multiplyScalar(1.7);
      const size = gloss ? 4 : 3;
      const col = new Float32Array(ao.length * size);
      for (let i = 0; i < ao.length; i++) {
        col[i * size] = c.r * ao[i];
        col[i * size + 1] = c.g * ao[i];
        col[i * size + 2] = c.b * ao[i];
        if (gloss) col[i * size + 3] = (GLOSS[p.mat] ?? 0) * ao[i];
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, size));
      if (at) g.applyMatrix4(at);
      out.push(g);
    }
  }
  const merged = mergeGeometries(out)!;
  for (const g of out) g.dispose();
  return merged;
}

/**
 * Glossy vertex-coloured material for bikes and riders. Vertex alpha is the
 * gloss: it scales the sun highlight and a cheap fake sky reflection, so paint
 * and metal shine while cloth and skin stay matte. No environment map needed.
 */
export function glossMaterial(): THREE.MeshPhongMaterial {
  const m = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: '#8a8a8a' });
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vColor.rgb;')
      .replace('#include <specularmap_fragment>', 'float specularStrength = vColor.a;')
      .replace(
        '#include <opaque_fragment>',
        `vec3 eye = normalize( vViewPosition );
        vec3 upV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
        float facing = 1.0 - saturate( dot( normal, eye ) );
        float skyward = smoothstep( -0.15, 0.6, dot( reflect( -eye, normal ), upV ) );
        outgoingLight += vec3( 0.62, 0.78, 0.92 ) * skyward * vColor.a * ( 0.06 + 0.5 * facing * facing * facing );
        #include <opaque_fragment>`,
      );
  };
  return m;
}
