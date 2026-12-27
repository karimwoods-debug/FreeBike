import * as THREE from 'three';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** Fragment steps that Ultra materials can replace. */
interface Patch {
  key: string;
  uniforms?: Record<string, THREE.IUniform>;
  /** Declarations for both stages (varyings, uniforms). */
  common?: string;
  vertexCommon?: string;
  /** Vertex: runs after `transformed` exists (instance and world matrices available). */
  vertex?: string;
  /** Vertex: runs before normals are transformed. */
  vertexNormal?: string;
  fragCommon?: string;
  /** Replaces the vertex-colour step: edit diffuseColor. */
  color?: string;
  /** Sets roughnessFactor. */
  rough?: string;
  /** Sets metalnessFactor. */
  metal?: string;
  /** Edits material.clearcoat (physical materials only). */
  coat?: string;
  /** Runs once `normal` (view space) is known. */
  normal?: string;
  /** Edit outgoingLight. */
  light?: string;
  /** Marks moving things (riders) so motion blur leaves them sharp. */
  mover?: boolean;
}

/** Alpha written by moving things: 0 tells the ride's motion blur to skip them, 1 suits a plain canvas (menu). */
export const moverAlpha = { value: 0 };

export function patch(m: THREE.MeshStandardMaterial, p: Patch) {
  m.onBeforeCompile = (s: Shader) => {
    Object.assign(s.uniforms, p.uniforms, p.mover && { uMover: moverAlpha });
    const common = p.common ?? '';
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${common}\n${p.vertexCommon ?? ''}`);
    if (p.vertex) s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.vertex}`);
    if (p.vertexNormal) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${p.vertexNormal}`);
    let f = s.fragmentShader.replace('#include <common>', `#include <common>\n${common}\n${p.mover ? 'uniform float uMover;' : ''}\n${p.fragCommon ?? ''}`);
    if (p.color) f = f.replace('#include <color_fragment>', p.color);
    if (p.rough) f = f.replace('#include <roughnessmap_fragment>', `float roughnessFactor = roughness;\n${p.rough}`);
    if (p.metal) f = f.replace('#include <metalnessmap_fragment>', `float metalnessFactor = metalness;\n${p.metal}`);
    if (p.normal) f = f.replace('#include <normal_fragment_maps>', p.normal);
    if (p.coat) f = f.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${p.coat}`);
    if (p.light) f = f.replace('#include <opaque_fragment>', `${p.light}\n#include <opaque_fragment>`);
    if (p.mover) f = f.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = uMover;');
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `ultra-${p.key}`;
  return m;
}

/** Bend a view-space normal by a tangent-space one, deriving the tangent frame from any uv. */
export const PERTURB = `
vec3 bendNormal( vec3 n, vec3 view, vec2 uv, vec2 xy ) {
  vec3 q0 = dFdx( view ), q1 = dFdy( view );
  vec2 s0 = dFdx( uv ), s1 = dFdy( uv );
  vec3 q1p = cross( q1, n ), q0p = cross( n, q0 );
  vec3 T = q1p * s0.x + q0p * s1.x;
  vec3 B = q1p * s0.y + q0p * s1.y;
  float d = max( dot( T, T ), dot( B, B ) );
  float k = d == 0.0 ? 0.0 : inversesqrt( d );
  return normalize( n + ( T * xy.x - B * xy.y ) * k );
}`;

/** Textured surface using our packing: colour map + (normal x, normal y, roughness) map. */
export function surface(map: THREE.Texture, nrm: THREE.Texture, o: { key?: string; scale?: number; bump?: number; rough?: number; tint?: boolean; mover?: boolean; side?: THREE.Side } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: o.tint ?? true, side: o.side ?? THREE.FrontSide });
  return patch(m, {
    key: `surface${o.bump ?? 1}-${o.tint ?? true}-${!!o.mover}`,
    uniforms: { tMap: { value: map }, tNrm: { value: nrm }, uScale: { value: o.scale ?? 1 }, uRough: { value: o.rough ?? 1 } },
    common: 'varying vec2 vSurf; uniform float uScale;',
    vertex: 'vSurf = uv * uScale;',
    fragCommon: `uniform sampler2D tMap; uniform sampler2D tNrm; uniform float uRough; ${PERTURB}`,
    color: `vec4 nr = texture2D( tNrm, vSurf ); diffuseColor.rgb *= texture2D( tMap, vSurf ).rgb;
      #ifdef USE_COLOR
        diffuseColor.rgb *= vColor.rgb;
      #endif`,
    rough: 'roughnessFactor = clamp( nr.b * uRough, 0.05, 1.0 );',
    normal: `normal = bendNormal( normal, - vViewPosition, vSurf, ( nr.xy * 2.0 - 1.0 ) * ${(o.bump ?? 1).toFixed(2)} );`,
    mover: o.mover,
  });
}

/** Vertex-coloured material with roughness, metalness and clear coat per vertex (bikes, helmets). */
export function paintMaterial() {
  return patch(new THREE.MeshPhysicalMaterial({ vertexColors: true, side: THREE.FrontSide, envMapIntensity: 1.15, clearcoat: 1, clearcoatRoughness: 0.04 }), {
    key: 'paint',
    common: 'varying vec3 vSurf;',
    vertexCommon: 'attribute vec3 surf;',
    vertex: 'vSurf = surf;',
    rough: 'roughnessFactor = vSurf.x;',
    metal: 'metalnessFactor = vSurf.y;',
    coat: 'material.clearcoat *= vSurf.z; material.clearcoatF0 = vec3( 0.09 ); // a little stronger than real lacquer, to read at riding distance\n',
    mover: true,
  });
}

/** Turn the simple materials of shared props into lit ones, so they sit in the same light. */
export function modernize(root: THREE.Object3D) {
  const done = new Map<THREE.Material, THREE.Material>();
  const swap = (m: THREE.Material) => {
    const l = m as THREE.MeshLambertMaterial;
    if (!(l.isMeshLambertMaterial || (m as THREE.MeshPhongMaterial).isMeshPhongMaterial)) return m;
    let s = done.get(m) as THREE.MeshStandardMaterial | undefined;
    if (!s) {
      s = new THREE.MeshStandardMaterial({
        color: l.color, map: l.map, vertexColors: l.vertexColors, side: l.side, transparent: l.transparent, opacity: l.opacity,
        emissive: l.emissive, emissiveIntensity: l.emissiveIntensity, emissiveMap: l.emissiveMap, flatShading: l.flatShading, roughness: 0.6,
      });
      // Game items glow in their own colour, so they stand out in the bright sun.
      if (l.emissive?.getHex()) {
        Object.assign(s, { envMapIntensity: 0.4, opacity: Math.max(l.opacity, 0.94) });
        s.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            'totalEmissiveRadiance = diffuseColor.rgb * diffuseColor.rgb * 0.9;\ndiffuseColor.rgb *= diffuseColor.rgb * 0.6;',
          );
        };
        s.customProgramCacheKey = () => 'ultra-glow';
      }
      // Keep wind (and other shader changes) of the original.
      if (Object.hasOwn(m, 'onBeforeCompile')) {
        s.onBeforeCompile = m.onBeforeCompile;
        s.customProgramCacheKey = () => `ultra-${m.customProgramCacheKey()}`;
      }
      done.set(m, s);
    }
    return s;
  };
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    m.receiveShadow = true;
  });
  return [...done.values()];
}
