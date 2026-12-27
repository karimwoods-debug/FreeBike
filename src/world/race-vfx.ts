import * as THREE from 'three';

/**
 * Shaded, animated pieces for Item Race: crystals, light beams, flames, glowing
 * seeds, slime, rings and shards. Each kind is one instanced draw call and
 * costs nothing while none are showing.
 */
const NOISE = `
float hash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); }
float noise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), f.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + 1.0 ), f.x ), f.y ); }`;

interface Kind {
  geo: THREE.BufferGeometry;
  max: number;
  /** 0 adds light, 1 hides what is behind; in between keeps fire coloured on a bright road. */
  cover: number;
  /** Changes `q` (local position) or `gl_Position`. */
  vert?: string;
  /** Sets `col` and `a`. Has vUv, vP (local), vN and vV (view space), vTint, vInfo and uT. */
  frag: string;
}

export class Pool {
  readonly mesh: THREE.InstancedMesh;
  private tint: THREE.InstancedBufferAttribute;
  private info: THREE.InstancedBufferAttribute;
  private mat: THREE.ShaderMaterial;

  constructor(private kind: Kind, clock: { value: number }, gain: number) {
    const dyn = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(kind.max * size), size).setUsage(THREE.DynamicDrawUsage);
    this.tint = dyn(4);
    this.info = dyn(4);
    kind.geo.setAttribute('tint', this.tint);
    kind.geo.setAttribute('info', this.info);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uT: clock, uGain: { value: gain } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // The picture's alpha stays as it is: Ultra uses it to tell riders from scenery.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      vertexShader: `attribute vec4 tint, info; uniform float uT; varying vec2 vUv; varying vec3 vP, vN, vV; varying vec4 vTint, vInfo; varying float vDown;
        void main() {
          vUv = uv; vP = position; vTint = tint; vInfo = info;
          vec3 q = position;
          vec4 mv;
          ${kind.vert ?? ''}
          mv = modelViewMatrix * instanceMatrix * vec4( q, 1.0 );
          #ifdef FACING
          if ( info.z > 0.5 ) mv = modelViewMatrix * instanceMatrix[3] + vec4( position.xy * length( instanceMatrix[0].xyz ), 0.0, 0.0 );
          // Rings and markers sit in front: same place on screen, but the road can't cut them off.
          if ( info.z > 0.5 ) mv.xyz *= info.x > 0.5 ? 0.3 : 0.75;
          #endif
          vN = normalize( mat3( modelViewMatrix ) * mat3( instanceMatrix ) * normal ); vV = normalize( - mv.xyz );
          // 1 when looking straight along the piece's length.
          vDown = abs( dot( normalize( mat3( modelViewMatrix ) * instanceMatrix[2].xyz ), vV ) );
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `uniform float uT, uGain; varying vec2 vUv; varying vec3 vP, vN, vV; varying vec4 vTint, vInfo; varying float vDown;
        ${NOISE}
        void main() {
          vec3 col = vTint.rgb; float a = 1.0, cover = ${kind.cover.toFixed(2)};
          ${kind.frag}
          a *= vTint.a;
          if ( a < 0.004 ) discard;
          a = min( a, 1.0 );
          gl_FragColor = vec4( col * uGain, 1.0 );
          #include <colorspace_fragment>
          gl_FragColor = vec4( gl_FragColor.rgb * a, a * cover );
        }`,
    });
    this.mesh = new THREE.InstancedMesh(kind.geo, this.mat, kind.max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = kind.cover < 0.95 ? 4 : 3;
    this.mesh.count = 0;
  }

  facing() {
    this.mat.defines = { FACING: 1 };
    return this;
  }

  begin() {
    this.mesh.count = 0;
  }

  add(m: THREE.Matrix4, c: THREE.Color, alpha: number, a = 0, b = 0, d = 0, e = 0) {
    const i = this.mesh.count;
    if (i >= this.kind.max) return;
    this.mesh.count++;
    this.mesh.setMatrixAt(i, m);
    this.tint.setXYZW(i, c.r, c.g, c.b, alpha);
    this.info.setXYZW(i, a, b, d, e);
  }

  end() {
    if (!this.mesh.count) return;
    this.mesh.instanceMatrix.needsUpdate = this.tint.needsUpdate = this.info.needsUpdate = true;
  }

  dispose() {
    this.kind.geo.dispose();
    this.mat.dispose();
    this.mesh.dispose();
  }
}

/** Cut gem: glowing edges, colours that slide across the faces. info.x = hue. */
const crystal = (): Kind => ({
  geo: new THREE.OctahedronGeometry(1, 0),
  max: 24,
  cover: 1,
  frag: `
    vec3 n = normalize( vN ); if ( ! gl_FrontFacing ) n = - n;
    float f = 1.0 - abs( dot( n, normalize( vV ) ) );
    vec3 ap = abs( vP ); float edge = 1.0 - smoothstep( 0.0, 0.07, min( ap.x, min( ap.y, ap.z ) ) );
    float band = vInfo.x + vP.y * 0.28 + f * 0.45 + uT * 0.12;
    vec3 film = 0.5 + 0.5 * cos( 6.2831 * ( band + vec3( 0.0, 0.33, 0.67 ) ) );
    float facet = 0.45 + 0.55 * max( 0.0, dot( n, normalize( vec3( -0.4, 0.8, 0.5 ) ) ) );
    float glint = smoothstep( 0.93, 1.0, sin( ( vP.x + vP.y * 1.7 + vP.z ) * 2.2 - uT * 3.0 ) );
    float core = smoothstep( 0.75, 0.0, length( vUv - 0.5 ) );
    col = mix( film * facet * 1.25, vec3( 1.0 ), max( edge * 0.85, glint * 0.6 ) ) + film * core * 0.25;
    a = clamp( 0.62 + f * 0.3 + edge, 0.0, 1.0 );`,
});

/** Column of light rising from the road. info.x = seed. */
const beam = (): Kind => {
  const geo = new THREE.CylinderGeometry(1, 1.15, 1, 20, 1, true).translate(0, 0.5, 0);
  return {
    geo,
    max: 30,
    cover: 0.35,
    frag: `
      float side = abs( dot( normalize( vN ), normalize( vV ) ) );
      float ray = 0.55 + 0.45 * noise( vec2( vUv.x * 26.0, uT * 0.7 + vInfo.x ) );
      float rise = smoothstep( 0.86, 1.0, sin( ( vUv.y * 2.0 - uT * 1.1 + vInfo.x ) * 6.2831 ) );
      a = pow( 1.0 - vUv.y, 1.6 ) * ( ray * smoothstep( 0.0, 0.5, side ) + rise * 0.7 );`,
  };
};

/** Jet of fire pointing backwards (local -Z). info.x = seed. */
const flame = (): Kind => ({
  geo: new THREE.ConeGeometry(0.5, 1, 14, 8, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5),
  max: 80,
  cover: 0.85,
  vert: `float k = - position.z; q.xy += vec2( sin( uT * 31.0 + k * 9.0 + info.x ), cos( uT * 27.0 + k * 8.0 + info.x * 2.0 ) ) * 0.16 * k * info.y;
    q.xy *= 1.0 + 0.25 * sin( k * 14.0 - uT * 38.0 + info.x ) * info.y;`,
  frag: `
    float k = - vP.z;
    float side = abs( dot( normalize( vN ), normalize( vV ) ) );
    float n = noise( vec2( vUv.x * 9.0 + vInfo.x, k * 5.0 - uT * 11.0 ) );
    a = smoothstep( 0.0, 0.16, k ) * pow( 1.0 - k, 0.9 ) * smoothstep( 0.0, 0.55, side ) * mix( 1.0, 0.35 + n, vInfo.y ) * 1.3 * ( 1.0 - smoothstep( 0.72, 0.93, vDown ) );
    col = mix( vec3( 1.0, 0.8, 0.3 ), vTint.rgb, smoothstep( 0.0, 0.3, k + n * 0.25 * vInfo.y ) );
    if ( vInfo.y < 0.5 ) { col = vTint.rgb; a = smoothstep( 0.0, 0.3, k ) * ( 1.0 - k ) * 0.7 * smoothstep( 0.0, 0.55, side ); cover = 0.0; }`,
});

/** Burning seed: white-hot cracks in an orange skin. */
const orb = (): Kind => ({
  geo: new THREE.IcosahedronGeometry(1, 3),
  max: 24,
  cover: 1,
  vert: 'q *= 1.0 + 0.1 * sin( position.x * 9.0 + uT * 16.0 ) * sin( position.y * 8.0 - uT * 13.0 );',
  frag: `
    float f = abs( dot( normalize( vN ), normalize( vV ) ) );
    float n = noise( vP.xy * 5.0 + uT * 3.0 ) * noise( vP.yz * 6.0 - uT * 2.0 ) * 2.4;
    col = mix( vTint.rgb, vec3( 1.0, 0.8, 0.25 ), clamp( n * 0.9 + pow( f, 4.0 ) * 0.45, 0.0, 1.0 ) ) * 1.15;`,
});

/** Slime: a wobbling glossy pool with bubbles that swell and pop. info.x = seed. */
const goo = (): Kind => ({
  geo: new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
  max: 32,
  cover: 1,
  frag: `
    vec2 p = vUv * 2.0 - 1.0; float an = atan( p.y, p.x ), r = length( p ), s = vInfo.x;
    float rim = 0.8 + 0.09 * sin( an * 3.0 + s ) + 0.05 * sin( an * 7.0 - uT * 1.7 + s ) + 0.03 * sin( an * 11.0 + uT * 2.3 );
    float d = rim - r;
    a = smoothstep( 0.0, 0.03, d ) * 0.96;
    float h = noise( p * 3.0 + uT * 0.5 + s ), hx = noise( p * 3.0 + vec2( 0.12, 0.0 ) + uT * 0.5 + s ), hy = noise( p * 3.0 + vec2( 0.0, 0.12 ) + uT * 0.5 + s );
    float lip = smoothstep( 0.16, 0.0, d );
    vec3 n = normalize( vec3( ( h - hx ) * 4.0 + p.x * lip * 1.6, 1.0, ( h - hy ) * 4.0 + p.y * lip * 1.6 ) );
    float shine = pow( max( 0.0, dot( n, normalize( vec3( -0.35, 0.8, 0.45 ) ) ) ), 26.0 );
    col = mix( vec3( 0.16, 0.02, 0.34 ), vec3( 0.55, 0.12, 0.95 ), h * 0.8 + 0.1 ) + vec3( 0.8, 0.25, 1.0 ) * lip * 0.55 + shine * vec3( 0.85, 0.75, 1.0 ) * 0.7;
    vec2 g = p * 3.2 + s, id = floor( g ); float born = hash( id + 3.0 ), age = fract( uT * ( 0.45 + born * 0.4 ) + born );
    float b = length( fract( g ) - 0.5 ), R = 0.36 * age * step( 0.35, born );
    col += vec3( 0.8, 0.45, 1.0 ) * ( smoothstep( 0.07, 0.0, abs( b - R ) ) * 0.8 + step( b, R ) * 0.12 ) * smoothstep( 1.0, 0.85, age ) * step( 0.02, R );`,
});

/** Flat sprites. info.x = look, info.y = angle or seed, info.z = 1 faces the camera, info.w = progress 0 to 1. */
export const LOOK = { glow: 0, ring: 1, target: 2, fire: 3 };
const quad = (): Kind => ({
  geo: new THREE.PlaneGeometry(2, 2),
  max: 190,
  cover: 0.8,
  frag: `
    vec2 p = vUv * 2.0 - 1.0; float r = length( p ), k = vInfo.x;
    if ( k < 0.5 ) { a = pow( max( 0.0, 1.0 - r ), 2.0 ); cover = 0.35; col = mix( col, vec3( 1.0 ), 0.3 * a * a ); }
    else if ( k < 1.5 ) { float w = mix( 0.42, 0.05, vInfo.w ), d = abs( r - ( 0.95 - w ) );
      a = smoothstep( w, 0.0, d ) * smoothstep( 1.0, 0.9, r ); a *= a; col = mix( col, vec3( 1.0 ), a * a * 0.35 ); }
    else if ( k < 2.5 ) {
      float c = cos( vInfo.y ), s = sin( vInfo.y ); p = mat2( c, -s, s, c ) * p; float an = atan( p.y, p.x );
      a = smoothstep( 0.05, 0.02, abs( r - 0.72 ) ) * step( 0.35, abs( sin( an * 2.0 ) ) );
      vec2 q = abs( p ); float tick = step( min( q.x, q.y ), 0.045 ) * step( 0.55, r ) * step( r, 0.95 );
      a = max( a, tick ) + 0.12 * smoothstep( 0.72, 0.5, r ); }
    else { float n = noise( vec2( p.x * 3.0 + vInfo.y, p.y * 2.0 - uT * 6.0 ) );
      a = smoothstep( 1.0, 0.1, abs( p.x ) + n * 0.55 ) * smoothstep( 1.0, 0.55, abs( p.y ) );
      col = mix( col, vec3( 1.0, 0.72, 0.15 ), a * ( 1.0 - vInfo.w ) ); }`,
});

/** Broken crystal. info.x = hue. */
const shard = (): Kind => ({
  geo: new THREE.TetrahedronGeometry(1, 0),
  max: 70,
  cover: 1,
  frag: `
    float l = 0.5 + 0.5 * abs( dot( normalize( vN ), normalize( vec3( -0.4, 0.8, 0.5 ) ) ) );
    vec3 film = 0.55 + 0.45 * cos( 6.2831 * ( vInfo.x + l * 0.4 + vec3( 0.0, 0.33, 0.67 ) ) );
    col = film * l * 1.3 + pow( l, 8.0 ) * 0.7; a = 0.92;`,
});

export function racePools(clock: { value: number }, gain: number) {
  const make = (k: Kind) => new Pool(k, clock, gain);
  return { goo: make(goo()), crystal: make(crystal()), shard: make(shard()), orb: make(orb()), beam: make(beam()), quad: make(quad()).facing(), flame: make(flame()) };
}
