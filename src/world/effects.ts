import * as THREE from 'three';

/** Puffs of dust, hearts, stars and sparks. One draw call however many there are. */
export type Sprite = 'puff' | 'heart' | 'star' | 'spark' | 'drop' | 'confetti';
const SHAPES: Sprite[] = ['puff', 'heart', 'star', 'spark', 'drop', 'confetti'];
const MAX = 420;

export interface Burst {
  n?: number;
  color: string | string[];
  /** Metres across. */
  size?: number;
  /** Seconds. */
  life?: number;
  /** Base velocity, plus a random push up to `spread` m/s in every direction. */
  v?: [number, number, number];
  spread?: number;
  /** m/s², positive = falls. */
  gravity?: number;
  /** Size at the end of its life, relative to the start. */
  grow?: number;
  alpha?: number;
  /** Random offset of the starting point, metres. */
  scatter?: number;
}

interface P {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  r: number; g: number; b: number;
  size: number; grow: number; alpha: number;
  age: number; life: number; gravity: number;
  shape: number; spin: number; rot: number;
}

export class Effects {
  readonly points: THREE.Points;
  private live: P[] = [];
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private info = new Float32Array(MAX * 3);
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;
  private c = new THREE.Color();

  /** `gain` lifts the colours for the Ultra preset's brighter light. */
  constructor(gain = 1) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('tint', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('info', new THREE.BufferAttribute(this.info, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uView: { value: 600 }, uGain: { value: gain } },
      transparent: true,
      depthWrite: false,
      // Leave the picture's alpha alone: Ultra uses it to tell riders from scenery.
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `
        attribute vec4 tint; attribute vec3 info; uniform float uView; varying vec4 vTint; varying vec2 vInfo;
        void main() {
          vTint = tint; vInfo = info.yz;
          vec4 p = modelViewMatrix * vec4( position, 1.0 );
          // A little nearer than it is, so the road doesn't slice puffs in half.
          gl_Position = projectionMatrix * vec4( p.xyz * 0.82, 1.0 );
          gl_PointSize = clamp( info.x * projectionMatrix[1][1] * uView * 0.5 / max( 0.1, - p.z ), 1.0, 220.0 );
          vTint.a *= smoothstep( 0.5, 1.6, - p.z );
        }`,
      fragmentShader: `
        varying vec4 vTint; varying vec2 vInfo; uniform float uGain;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float c = cos( vInfo.y ), s = sin( vInfo.y );
          p = mat2( c, -s, s, c ) * p; p.y = - p.y;
          float a, k = vInfo.x; vec3 col = vTint.rgb;
          if ( k < 0.5 ) { a = 1.0 - smoothstep( 0.1, 1.0, length( p ) ); a *= a; }
          else if ( k < 1.5 ) {
            vec2 q = vec2( abs( p.x ), p.y + 0.15 ) * 1.18;
            float d = q.x * q.x + pow( q.y - 0.72 * sqrt( q.x + 0.001 ), 2.0 ) - 0.62;
            a = 1.0 - smoothstep( -0.06, 0.06, d ); col += 0.35 * smoothstep( 0.5, 0.0, distance( p, vec2( -0.35, 0.35 ) ) );
          } else if ( k < 2.5 ) {
            float an = atan( p.x, p.y ), r = length( p );
            float e = abs( fract( an / 1.2566 + 0.5 ) - 0.5 ) * 2.0;
            a = 1.0 - smoothstep( -0.05, 0.05, r - mix( 0.95, 0.42, e ) );
          } else if ( k < 3.5 ) { float r = length( p ); a = pow( max( 0.0, 1.0 - r ), 2.0 ) + max( 0.0, 1.0 - abs( p.x * p.y ) * 60.0 - r ) * 0.8; col = mix( col, vec3( 1.0 ), 0.5 * smoothstep( 0.4, 0.0, r ) ); }
          else if ( k < 4.5 ) { float r = length( p ); a = ( 1.0 - smoothstep( 0.8, 0.95, r ) ) * mix( 0.55, 1.0, r ); col += 0.5 * smoothstep( 0.35, 0.1, distance( p, vec2( -0.3, 0.35 ) ) ); }
          else { a = step( abs( p.x ), 0.75 ) * step( abs( p.y ), 0.4 ); }
          a *= vTint.a;
          if ( a < 0.01 ) discard;
          gl_FragColor = vec4( col * uGain, min( a, 1.0 ) );
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  get count() {
    return this.live.length;
  }

  emit(shape: Sprite, x: number, y: number, z: number, o: Burst) {
    const colors = Array.isArray(o.color) ? o.color : [o.color];
    const spread = o.spread ?? 1;
    const life = o.life ?? 0.8;
    const r = () => Math.random() * 2 - 1;
    for (let i = 0; i < (o.n ?? 1); i++) {
      if (this.live.length >= MAX) this.live.shift();
      this.c.set(colors[Math.floor(Math.random() * colors.length)]);
      const sc = o.scatter ?? 0.1;
      const upright = shape === 'heart' || shape === 'puff';
      this.live.push({
        x: x + r() * sc, y: y + r() * sc, z: z + r() * sc,
        vx: (o.v?.[0] ?? 0) + r() * spread, vy: (o.v?.[1] ?? 0) + r() * spread, vz: (o.v?.[2] ?? 0) + r() * spread,
        r: this.c.r, g: this.c.g, b: this.c.b,
        size: (o.size ?? 0.3) * (0.7 + Math.random() * 0.6), grow: o.grow ?? 1, alpha: o.alpha ?? 1,
        age: 0, life: life * (0.7 + Math.random() * 0.6), gravity: o.gravity ?? 0,
        shape: SHAPES.indexOf(shape), spin: upright ? 0 : r() * 6, rot: upright ? r() * 0.3 : r() * 3,
      });
    }
  }

  update(dt: number, viewHeight: number) {
    this.mat.uniforms.uView.value = viewHeight;
    let n = 0;
    for (const p of this.live) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.vy -= p.gravity * dt;
      const drag = Math.exp(-dt * 1.6);
      p.vx *= drag;
      p.vz *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      this.live[n] = p;
      const k = p.age / p.life;
      this.pos.set([p.x, p.y, p.z], n * 3);
      this.col.set([p.r, p.g, p.b, p.alpha * Math.min(1, (1 - k) * 2.2) * Math.min(1, p.age * 30)], n * 4);
      this.info.set([p.size * (1 + (p.grow - 1) * k), p.shape, p.rot], n * 3);
      n++;
    }
    this.live.length = n;
    this.geo.setDrawRange(0, n);
    for (const a of Object.values(this.geo.attributes)) (a as THREE.BufferAttribute).needsUpdate = true;
    this.points.visible = n > 0;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
