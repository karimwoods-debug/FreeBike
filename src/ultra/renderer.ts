import * as THREE from 'three';
import type { UltraPack } from './pack';
import type { UltraWorld } from './world';
import { moverAlpha } from './materials';

const PHOTO_SUN_U = 0.5947;

/** Look up the sky photo by direction. Low angles are stretched so its sun (48 degrees up) matches ours. */
const skyGlsl = (sunDir: THREE.Vector3) => {
  const up = THREE.MathUtils.radToDeg(Math.asin(sunDir.y));
  return `
uniform sampler2D tSky; uniform float uTurn; uniform vec3 uSkyTint;
vec3 skyColor( vec3 d ) {
  float e = degrees( asin( clamp( d.y, 0.0, 1.0 ) ) );
  e = e + ${((48 - up) / (up * (90 - up))).toFixed(6)} * e * ( 90.0 - e );
  vec2 uv = vec2( atan( d.z, d.x ) / 6.2831853 + uTurn, ( 90.0 - e ) / 180.0 * 1024.0 / 528.0 );
  uv.y = clamp( uv.y, 0.002, 0.965 );
  return pow( textureLod( tSky, uv, 0.0 ).rgb, vec3( 2.4 ) ) * 6.0 * uSkyTint;
}`;
};

/** Layer of the things the lake reflects. */
export const MIRRORED = 1;

/**
 * Ground-truth ambient occlusion at half size: how much of the sky is hidden by
 * nearby surfaces. Steps are packed close in, so it catches both small gaps
 * (15 cm) and the space under things (1 m). Writes occlusion and distance.
 */
const AO_GLSL = `uniform sampler2D tDepth; uniform vec2 uPx, uLens;
  // Read whole depth pixels and place each at its own centre, or flat ground shades itself.
  vec3 at( vec2 uv ) {
    ivec2 size = textureSize( tDepth, 0 );
    ivec2 i = clamp( ivec2( uv * vec2( size ) + 0.25 ), ivec2( 0 ), size - 1 );
    float z = 2700.0 / ( 9000.0 - texelFetch( tDepth, i, 0 ).r * 8999.7 );
    return vec3( ( ( vec2( i ) + 0.5 ) / vec2( size ) * 2.0 - 1.0 ) * uLens * z, - z );
  }
  void main() {
    vec3 p = at( vUv );
    float z = - p.z;
    float fade = 1.0 - smoothstep( 30.0, 60.0, z );
    if ( fade <= 0.0 ) { gl_FragColor = vec4( 1.0, z, 0.0, 1.0 ); return; }
    // Surface direction from the flatter neighbour on each axis.
    vec3 l = p - at( vUv - vec2( uPx.x, 0.0 ) ), r = at( vUv + vec2( uPx.x, 0.0 ) ) - p;
    vec3 b = p - at( vUv - vec2( 0.0, uPx.y ) ), t = at( vUv + vec2( 0.0, uPx.y ) ) - p;
    vec3 n = normalize( cross( vUv.x > uPx.x && ( abs( l.z ) < abs( r.z ) || vUv.x + uPx.x > 1.0 ) ? l : r, vUv.y > uPx.y && ( abs( b.z ) < abs( t.z ) || vUv.y + uPx.y > 1.0 ) ? b : t ) );
    vec3 v = normalize( - p );
    vec2 cell = mod( floor( gl_FragCoord.xy ), 4.0 );
    float turn = fract( ( cell.x + cell.y * 4.0 ) * 0.4375 + cell.y * 0.0625 );
    float jit = fract( ( cell.x * 3.0 + cell.y * 5.0 ) * 0.25 + 0.125 );
    const float R = 1.0;
    vec2 reach = min( R / z, 0.35 ) / uLens * 0.5;
    float ao = 0.0;
    for ( int s = 0; s < 2; s ++ ) {
      float phi = ( float( s ) + turn ) * 1.5707963;
      vec2 d = vec2( cos( phi ), sin( phi ) );
      vec3 dir = vec3( d, 0.0 );
      vec3 flat_ = dir - v * dot( dir, v );
      vec3 axis = normalize( cross( dir, v ) );
      vec3 pn = n - axis * dot( n, axis );
      float len = length( pn );
      float cosN = clamp( dot( pn, v ) / max( len, 1e-4 ), 0.0, 1.0 );
      float g = sign( dot( flat_, pn ) ) * acos( cosN );
      vec2 top = vec2( -1.0 );
      for ( int i = 0; i < 4; i ++ ) {
        float k = ( float( i ) + 0.35 + 0.65 * jit ) / 4.0;
        vec2 o = d * reach * k * k + d * uPx;
        for ( int side = 0; side < 2; side ++ ) {
          vec3 q = at( vUv + ( side == 0 ? - o : o ) ) - p;
          float len2 = length( q );
          float h = mix( dot( q, v ) / max( len2, 1e-4 ), -1.0, smoothstep( 0.4, 1.0, len2 / R ) );
          top[ side ] = max( top[ side ], h );
        }
      }
      float h0 = g + max( - acos( top.x ) - g, -1.5707963 );
      float h1 = g + min( acos( top.y ) - g, 1.5707963 );
      ao += len * 0.25 * ( - cos( 2.0 * h0 - g ) + cosN + 2.0 * h0 * sin( g ) - cos( 2.0 * h1 - g ) + cosN + 2.0 * h1 * sin( g ) );
    }
    ao = pow( clamp( ao * 0.5, 0.0, 1.0 ), 1.15 );
    gl_FragColor = vec4( mix( 1.0, ao, fade ), z, 0.0, 1.0 );
  }`;

/** Asks the GPU whether any lake pixel was visible, so the mirror picture is only drawn when it will be seen. */
class WaterSeen {
  private gl: WebGL2RenderingContext;
  private query: WebGLQuery | null;
  private state: 'idle' | 'counting' | 'waiting' = 'idle';
  private seen = true;

  constructor(renderer: THREE.WebGLRenderer, water: THREE.Mesh) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.query = this.gl.createQuery();
    water.onBeforeRender = () => {
      this.poll();
      if (this.state !== 'idle' || !this.query) return;
      this.gl.beginQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE, this.query);
      this.state = 'counting';
    };
    water.onAfterRender = () => {
      if (this.state !== 'counting') return;
      this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      this.state = 'waiting';
    };
  }

  private poll() {
    if (this.state !== 'waiting' || !this.gl.getQueryParameter(this.query!, this.gl.QUERY_RESULT_AVAILABLE)) return;
    this.seen = !!this.gl.getQueryParameter(this.query!, this.gl.QUERY_RESULT);
    this.state = 'idle';
  }

  visible() {
    this.poll();
    return this.seen;
  }

  dispose() {
    this.gl.deleteQuery(this.query);
    this.query = null;
  }
}

const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

/**
 * Draws an Ultra frame: 4x antialiased HDR scene, then glow, light shafts,
 * motion blur and film-style colour in a handful of cheap passes.
 */
export class UltraRenderer {
  readonly sunDir: THREE.Vector3;
  private main: THREE.WebGLRenderTarget;
  private mips: THREE.WebGLRenderTarget[] = [];
  private shafts: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private env?: THREE.WebGLRenderTarget;
  private skyMat: THREE.ShaderMaterial;
  private mats: Record<'bright' | 'down' | 'add' | 'shafts' | 'ao' | 'aoBlur' | 'final', THREE.ShaderMaterial>;
  private prevVP = new THREE.Matrix4();
  private first = true;
  private lastTime = 0;
  private sunV = new THREE.Vector3();
  private size = new THREE.Vector2();
  /** Colours of the haze looking away from and towards the sun. */
  private hazeCool = new THREE.Color();
  private hazeWarm = new THREE.Color();
  private mirror: THREE.WebGLRenderTarget;
  private mirrorCam = new THREE.PerspectiveCamera();
  private waterSeen: WaterSeen;
  private ao: THREE.WebGLRenderTarget[] = [];
  /** Set when the device can't keep up: drops lake reflections and ambient occlusion. */
  economy = false;
  /** Scales motion blur (0 = off). */
  blur = 1;

  private scene: THREE.Scene;
  private sun: THREE.DirectionalLight;

  constructor(private renderer: THREE.WebGLRenderer, pack: UltraPack, private world: UltraWorld) {
    const { scene, sun, sunDir, mood } = world;
    this.scene = scene;
    this.sun = sun;
    this.sunDir = sunDir;
    this.hazeCool.fromArray(mood.hazeCool);
    this.hazeWarm.fromArray(mood.hazeWarm);
    renderer.info.autoReset = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const half = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    const type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.main = new THREE.WebGLRenderTarget(4, 4, { type, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    for (let i = 0; i < 4; i++) this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false }));
    this.shafts = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });
    this.mirror = new THREE.WebGLRenderTarget(4, 4, { type });
    world.reflection.tMirror.value = this.mirror.texture;
    this.waterSeen = new WaterSeen(renderer, world.water);
    for (let i = 0; i < 2; i++) this.ao.push(new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));

    // Sky dome, and the same sky as the light that fills every shadow and reflection.
    const sky = pack.tex.sky;
    sky.wrapT = THREE.ClampToEdgeWrapping;
    sky.generateMipmaps = false;
    sky.minFilter = THREE.LinearFilter;
    const uniforms = { tSky: { value: sky }, uTurn: { value: skyTurn(sunDir) }, uSkyTint: { value: new THREE.Vector3(...mood.sky) }, sunDir: { value: sunDir }, uHazeC: { value: this.hazeCool }, uHazeW: { value: this.hazeWarm } };
    const vertexShader = DOME;
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms, vertexShader,
      fragmentShader: `${skyGlsl(sunDir)} uniform vec3 sunDir, uHazeC, uHazeW; varying vec3 vDir;
        void main() {
          vec3 d = normalize( vDir );
          vec3 c = skyColor( d ) * 1.25;
          float s = max( dot( d, sunDir ), 0.0 );
          // Sink the horizon into the same haze that covers the hills.
          vec3 haze = mix( uHazeC, uHazeW, pow( s, 4.0 ) );
          c = mix( haze, c, smoothstep( -0.02, 0.2, d.y ) );
          c += vec3( 1.0, 0.9, 0.72 ) * ( 0.12 * pow( s, 24.0 ) + 14.0 * smoothstep( 0.9996, 0.99985, s ) );
          gl_FragColor = vec4( c, 1.0 );
        }`,
    });
    const dome = new THREE.SphereGeometry(6000, 32, 16);
    const mesh = new THREE.Mesh(dome, this.skyMat);
    mesh.name = 'sky';
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    mesh.layers.enable(MIRRORED);
    scene.add(mesh);

    this.env = skyLight(renderer, pack, sunDir, mood.sky);
    scene.environment = this.env.texture;

    // One shadow map that follows the rider.
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 2.2;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    const c = sun.shadow.camera;
    c.left = c.bottom = -SHADOW_HALF;
    c.right = c.top = SHADOW_HALF;
    c.near = 1;
    c.far = 260;
    c.updateProjectionMatrix();
    scene.add(sun.target);

    const pass = (fragmentShader: string, u: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader: FULL, fragmentShader: `varying vec2 vUv;\n${fragmentShader}`, uniforms: u, depthTest: false, depthWrite: false, toneMapped: false });
    const src = () => ({ tSrc: { value: null as THREE.Texture | null }, uPx: { value: new THREE.Vector2() } });
    const FILTER = `uniform sampler2D tSrc; uniform vec2 uPx;
      vec3 box( vec2 uv, float r ) { return 0.25 * ( texture2D( tSrc, uv + uPx * vec2( -r, -r ) ).rgb + texture2D( tSrc, uv + uPx * vec2( r, -r ) ).rgb + texture2D( tSrc, uv + uPx * vec2( -r, r ) ).rgb + texture2D( tSrc, uv + uPx * vec2( r, r ) ).rgb ); }`;
    const BLUR = `${FILTER} void main() { gl_FragColor = vec4( box( vUv, 1.0 ), 1.0 ); }`;
    this.mats = {
      // Bright parts only, at quarter size. Alpha keeps "is this sky" for the shafts.
      bright: pass(`${FILTER} uniform sampler2D tDepth;
        void main() {
          vec3 c = min( box( vUv, 1.0 ), vec3( 12.0 ) );
          float l = max( c.r, max( c.g, c.b ) );
          gl_FragColor = vec4( c * smoothstep( 1.0, 2.6, l ), step( 0.99999, texture2D( tDepth, vUv ).r ) );
        }`, { ...src(), tDepth: { value: this.main.depthTexture } }),
      down: pass(BLUR, src()),
      add: Object.assign(pass(BLUR, src()), { blending: THREE.AdditiveBlending, transparent: true }),
      shafts: pass(`uniform sampler2D tSrc; uniform vec2 uSun; uniform float uOn;
        void main() {
          vec2 stp = ( uSun - vUv ) / 14.0 * 0.8;
          float jit = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
          vec2 p = vUv + stp * jit;
          float a = 0.0;
          for ( int i = 0; i < 14; i ++ ) { a += p.y > 1.0 ? 1.0 : texture2D( tSrc, p ).a * step( 0.0, p.y ); // above the picture is open sky
            p += stp; }
          float near = 1.0 - smoothstep( 0.0, 0.9, distance( vUv, uSun ) );
          gl_FragColor = vec4( vec3( 1.0, 0.82, 0.58 ) * a / 14.0 * near * near * uOn, 1.0 );
        }`, { tSrc: { value: null }, uSun: { value: new THREE.Vector2() }, uOn: { value: 0 } }),
      ao: pass(AO_GLSL, { tDepth: { value: this.main.depthTexture }, uPx: { value: new THREE.Vector2() }, uLens: { value: new THREE.Vector2() } }),
      // Average the 4x4 noise pattern away, but never across a depth edge.
      aoBlur: pass(`uniform sampler2D tSrc; uniform vec2 uPx;
        void main() {
          vec2 here = texture2D( tSrc, vUv ).rg;
          float sum = 0.0, w = 0.0;
          for ( int y = -2; y < 2; y ++ ) for ( int x = -2; x < 2; x ++ ) {
            vec2 s = texture2D( tSrc, vUv + ( vec2( x, y ) + 0.5 ) * uPx ).rg;
            float k = max( 0.0, 1.0 - abs( s.g - here.g ) / ( 0.04 * here.g + 0.05 ) );
            sum += s.r * k; w += k;
          }
          gl_FragColor = vec4( w > 0.0 ? sum / w : here.r, here.g, 0.0, 1.0 );
        }`, src()),
      final: pass(`uniform sampler2D tSrc, tDepth, tBloom, tShafts, tAo; uniform vec2 uAoPx, uMist; uniform float uAo, uSat; uniform vec3 uCool, uWarm; uniform mat4 uReproject; uniform float uBlur, uMistY, uTime; uniform vec2 uPx;
        uniform mat4 uInvVP; uniform vec3 uEye, uSunDir, uHazeC, uHazeW;
        float hash( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); }
        float noise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), f.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + 1.0 ), f.x ), f.y ); }
        // Mist lying on the lake: thickest at the water, thinning with height, summed exactly along the view ray.
        vec3 mist( vec3 c, float depth ) {
          vec4 w = uInvVP * vec4( vec3( vUv, depth ) * 2.0 - 1.0, 1.0 );
          vec3 ray = w.xyz / w.w - uEye;
          float far = length( ray );
          vec3 dir = ray / far;
          float dist = min( far, 3500.0 );
          float k = dir.y / uMist.x;
          float t = abs( k * dist ) < 1e-3 ? dist : ( 1.0 - exp( - clamp( k * dist, -30.0, 30.0 ) ) ) / k;
          float amount = uMist.y * exp( - max( uEye.y - uMistY, 0.0 ) / uMist.x ) * t;
          // Patchy near the ground; evened out looking up, where one far sample would smear into streaks.
          vec2 at = ( uEye + dir * dist ).xz + uTime * vec2( 2.2, 1.3 );
          float patchy = 0.45 + 1.1 * ( 0.6 * noise( at / 170.0 ) + 0.4 * noise( at / 61.0 ) );
          amount *= mix( patchy, 1.0, smoothstep( 0.0, 0.04, dir.y ) );
          float s = max( dot( dir, uSunDir ), 0.0 );
          return mix( c, mix( uHazeC, uHazeW, pow( s, 3.0 ) ) * 1.25, 0.8 * ( 1.0 - exp( - amount ) ) );
        }
        vec3 aces( vec3 v ) {
          v = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * v;
          v = ( v * ( v + 0.0245786 ) - 0.000090537 ) / ( v * ( 0.983729 * v + 0.4329510 ) + 0.238081 );
          return clamp( mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 ) * v, 0.0, 1.0 );
        }
        void main() {
          vec4 here = texture2D( tSrc, vUv );
          vec3 c = here.rgb;
          float rnd = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
          // Motion blur: where was this bit of scenery a moment ago? Riders (alpha 0) stay sharp.
          if ( uBlur > 0.0 && here.a > 0.5 ) {
            vec4 was = uReproject * vec4( vec3( vUv, texture2D( tDepth, vUv ).r ) * 2.0 - 1.0, 1.0 );
            vec2 v = ( vUv - ( was.xy / was.w * 0.5 + 0.5 ) ) * uBlur;
            float l = length( v );
            v *= min( 1.0, 0.03 / max( l, 1e-5 ) );
            if ( l > uPx.x ) {
              float w = 1.0;
              for ( int i = 0; i < 5; i ++ ) {
                vec4 s = texture2D( tSrc, vUv + v * ( ( float( i ) + rnd ) / 5.0 - 0.5 ) );
                float k = step( 0.5, s.a );
                c += s.rgb * k;
                w += k;
              }
              c /= w;
            }
          }
          float depth = texture2D( tDepth, vUv ).r;
          if ( uAo > 0.0 ) {
            // Of the four nearest half-size samples, take the one on the same surface.
            float z = 2700.0 / ( 9000.0 - depth * 8999.7 );
            float ao = 1.0, best = 1e9;
            for ( int i = 0; i < 4; i ++ ) {
              vec2 s = texture2D( tAo, vUv + ( vec2( i & 1, i >> 1 ) - 0.5 ) * uAoPx ).rg;
              float e = abs( s.g - z );
              if ( e < best ) { best = e; ao = s.r; }
            }
            // It hides sky light, so sunlit surfaces keep most of their brightness.
            float lit = smoothstep( 0.2, 1.0, max( c.r, max( c.g, c.b ) ) );
            // Grass blades hide each other everywhere: ease off on greenery, which is shaded at the roots already.
            float leafy = smoothstep( 0.0, 0.25, ( c.g - max( c.r * 1.02, c.b ) ) / max( c.g, 1e-3 ) );
            c *= mix( 1.0, mix( ao, 1.0, max( lit * 0.65, leafy * 0.7 ) ), uAo );
          }
          c = mist( c, depth );
          c += texture2D( tBloom, vUv ).rgb * 0.055 + texture2D( tShafts, vUv ).rgb * 0.4;
          vec2 q = vUv - 0.5;
          c *= 1.0 - dot( q, q ) * 0.42;
          c = aces( c * 1.02 );
          // Grade: warm highlights, cool shadows, a touch more colour.
          float y = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
          c = mix( vec3( y ), c, uSat );
          c *= mix( uCool, uWarm, smoothstep( 0.05, 0.75, y ) );
          gl_FragColor = vec4( max( c, 0.0 ), 1.0 );
          #include <colorspace_fragment>
          gl_FragColor.rgb += ( rnd - 0.5 ) / 255.0;
        }`, {
        tSrc: { value: this.main.texture }, tDepth: { value: this.main.depthTexture }, tBloom: { value: this.mips[0].texture }, tShafts: { value: this.shafts.texture },
        uReproject: { value: new THREE.Matrix4() }, uBlur: { value: 0 }, uPx: { value: new THREE.Vector2() },
        uInvVP: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uSunDir: { value: sunDir }, uHazeC: { value: this.hazeCool }, uHazeW: { value: this.hazeWarm },
        uMistY: { value: world.waterLevel }, uMist: { value: new THREE.Vector2(mood.mist.height, mood.mist.density) }, uTime: { value: 0 },
        tAo: { value: this.ao[1].texture }, uAoPx: { value: new THREE.Vector2() }, uAo: { value: 1 },
        uSat: { value: mood.grade.saturation }, uCool: { value: new THREE.Vector3(...mood.grade.shadows) }, uWarm: { value: new THREE.Vector3(...mood.grade.lights) },
      }),
    };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mats.final);
    this.quad.frustumCulled = false;
  }

  private resize() {
    this.renderer.getDrawingBufferSize(this.size);
    const { x: w, y: h } = this.size;
    if (this.main.width === w && this.main.height === h) return;
    this.main.setSize(w, h);
    this.mips.forEach((m, i) => m.setSize(Math.max(2, w >> (i + 2)), Math.max(2, h >> (i + 2))));
    this.shafts.setSize(Math.max(2, w >> 3), Math.max(2, h >> 3));
    this.mirror.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
    for (const a of this.ao) a.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
    this.first = true;
  }

  private draw(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null, src?: THREE.WebGLRenderTarget) {
    if (src) {
      mat.uniforms.tSrc.value = src.texture;
      mat.uniforms.uPx?.value.set(1 / src.width, 1 / src.height);
    }
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quad, this.cam);
  }

  /** Aim the shadow map at the stretch of road in view, snapped to whole texels so edges don't crawl. */
  private aimShadow(camera: THREE.PerspectiveCamera, focus: THREE.Vector3) {
    const fwd = camera.getWorldDirection(this.sunV);
    fwd.y = 0;
    fwd.normalize();
    const c = focus.clone().addScaledVector(fwd, SHADOW_HALF * 0.62);
    const right = new THREE.Vector3(0, 1, 0).cross(this.sunDir).normalize();
    const up = this.sunDir.clone().cross(right);
    const texel = (SHADOW_HALF * 2) / 2048;
    const snap = (a: THREE.Vector3) => {
      const d = c.dot(a);
      c.addScaledVector(a, Math.round(d / texel) * texel - d);
    };
    snap(right);
    snap(up);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(this.sunDir, 130);
    this.sun.target.updateMatrixWorld();
  }

  render(camera: THREE.PerspectiveCamera, focus: THREE.Vector3) {
    const r = this.renderer;
    this.resize();
    r.info.reset();
    moverAlpha.value = 0;
    this.aimShadow(camera, focus);

    // Haze turns golden when riding towards the sun.
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const facing = Math.max(0, dir.x * this.sunDir.x + dir.z * this.sunDir.z);
    (this.scene.fog as THREE.FogExp2).color.copy(this.hazeCool).lerp(this.hazeWarm, facing * facing * 0.45);

    const mirrored = !this.economy && this.waterSeen.visible();
    if (mirrored) this.drawMirror(camera);
    this.world.reflection.uMirror.value = mirrored ? 1 : 0;

    r.setRenderTarget(this.main);
    r.render(this.scene, camera);

    if (!this.economy) {
      const a = this.mats.ao.uniforms;
      a.uPx.value.set(1 / this.ao[0].width, 1 / this.ao[0].height);
      a.uLens.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
      this.draw(this.mats.ao, this.ao[0]);
      this.draw(this.mats.aoBlur, this.ao[1], this.ao[0]);
    }

    this.draw(this.mats.bright, this.mips[0], this.main);
    // Sun position on screen, for the shafts.
    const s = this.sunV.copy(camera.position).addScaledVector(this.sunDir, 1000).project(camera);
    const inFront = dir.dot(this.sunDir) > 0.1;
    const off = Math.max(Math.abs(s.x), Math.abs(s.y));
    const su = this.mats.shafts.uniforms;
    su.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
    su.uOn.value = inFront ? THREE.MathUtils.clamp(2.2 - off * 1.2, 0, 1) : 0;
    this.draw(this.mats.shafts, this.shafts, this.mips[0]);
    for (let i = 1; i < 4; i++) this.draw(this.mats.down, this.mips[i], this.mips[i - 1]);
    for (let i = 3; i > 0; i--) this.addUp(this.mips[i], this.mips[i - 1]);

    const f = this.mats.final.uniforms;
    f.uAo.value = this.economy ? 0 : 1;
    f.uAoPx.value.set(1 / this.ao[1].width, 1 / this.ao[1].height);
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    f.uInvVP.value.copy(vp).invert();
    f.uReproject.value.copy(f.uInvVP.value).premultiply(this.prevVP);
    f.uEye.value.copy(camera.position);
    const now = performance.now();
    f.uTime.value = (now / 1000) % 3600;
    // Same shutter time at any frame rate (1/90 s), and none after a pause or jump.
    const ms = now - this.lastTime;
    f.uBlur.value = this.first || ms > 200 ? 0 : (Math.min(1, 11 / Math.max(ms, 1)) * this.blur);
    f.uPx.value.set(1 / this.main.width, 1 / this.main.height);
    this.lastTime = now;
    this.prevVP.copy(vp);
    this.first = false;
    this.draw(this.mats.final, null);
  }

  /** The scene upside down, seen from below the lake, for the water to show. */
  private drawMirror(camera: THREE.PerspectiveCamera) {
    const r = this.renderer;
    const level = this.world.waterLevel;
    const m = this.mirrorCam;
    const p = camera.position;
    const fwd = camera.getWorldDirection(new THREE.Vector3());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    m.position.set(p.x, 2 * level - p.y, p.z);
    m.up.set(up.x, -up.y, up.z);
    m.lookAt(p.x + fwd.x, m.position.y - fwd.y, p.z + fwd.z);
    m.layers.set(MIRRORED);
    m.updateMatrixWorld();
    m.projectionMatrix.copy(camera.projectionMatrix);
    // World position -> place in the mirror picture.
    this.world.reflection.uMirrorM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    // Tilt the near plane onto the water, so the lake bed doesn't block the view (Lengyel's oblique clipping).
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(level - 0.05)).applyMatrix4(m.matrixWorldInverse);
    const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = m.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    c.multiplyScalar(2 / c.dot(q));
    e[2] = c.x;
    e[6] = c.y;
    e[10] = c.z + 1;
    e[14] = c.w;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();

    r.shadowMap.autoUpdate = false; // last frame's shadows are fine down there
    r.setRenderTarget(this.mirror);
    r.render(this.scene, m);
    r.shadowMap.autoUpdate = true;
  }

  private addUp(from: THREE.WebGLRenderTarget, onto: THREE.WebGLRenderTarget) {
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.draw(this.mats.add, onto, from);
    this.renderer.autoClear = auto;
  }

  dispose() {
    for (const t of [this.main, this.shafts, this.mirror, ...this.ao, ...this.mips]) t.dispose();
    this.waterSeen.dispose();
    this.main.depthTexture?.dispose();
    this.env?.dispose();
    this.skyMat.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.quad.geometry.dispose();
    this.sun.shadow.dispose();
  }
}

const skyTurn = (sunDir: THREE.Vector3) => PHOTO_SUN_U - Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2);
const DOME = 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }';

/** The sky photo as a light source: fills shadows and shows up in reflections. */
export function skyLight(renderer: THREE.WebGLRenderer, pack: UltraPack, sunDir: THREE.Vector3, tint: [number, number, number] = [1, 1, 1]): THREE.WebGLRenderTarget {
  const uniforms = { tSky: { value: pack.tex.sky }, uTurn: { value: skyTurn(sunDir) }, uSkyTint: { value: new THREE.Vector3(...tint) } };
  const vertexShader = DOME;
  const probe = new THREE.Scene();
  const probeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms, vertexShader,
    fragmentShader: `${skyGlsl(sunDir)} varying vec3 vDir;
      void main() {
        vec3 d = normalize( vDir );
        vec3 ground = vec3( 0.16, 0.19, 0.09 );
        gl_FragColor = vec4( mix( ground, skyColor( d ) * 1.25, smoothstep( -0.06, 0.04, d.y ) ), 1.0 );
      }`,
  });
  const probeGeo = new THREE.SphereGeometry(10, 32, 16);
  probe.add(new THREE.Mesh(probeGeo, probeMat));
  const gen = new THREE.PMREMGenerator(renderer);
  const env = gen.fromScene(probe, 0, 0.1, 100);
  gen.dispose();
  probeMat.dispose();
  probeGeo.dispose();
  return env;
}

/** Half the width (m) of the area with real shadows. */
export const SHADOW_HALF = 36;

export function ultraSunDirection(elevation = 34): THREE.Vector3 {
  const e = THREE.MathUtils.degToRad(elevation);
  const h = new THREE.Vector2(0.55, 0.35).normalize();
  return new THREE.Vector3(h.x * Math.cos(e), Math.sin(e), h.y * Math.cos(e));
}
