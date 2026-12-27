import * as THREE from 'three';
import type { UltraPack } from './pack';
import { moverAlpha } from './materials';

/** Height of the sun in the sky (degrees); the photo's own sun is at 48. */
const SUN_ELEVATION = 34;
const PHOTO_SUN_U = 0.5947;

/** Look up the sky photo by direction. Low angles are stretched so its sun matches ours. */
const SKY_GLSL = `
uniform sampler2D tSky; uniform float uTurn;
vec3 skyColor( vec3 d ) {
  float e = degrees( asin( clamp( d.y, 0.0, 1.0 ) ) );
  e = e + ${((48 - SUN_ELEVATION) / (SUN_ELEVATION * (90 - SUN_ELEVATION))).toFixed(6)} * e * ( 90.0 - e );
  vec2 uv = vec2( atan( d.z, d.x ) / 6.2831853 + uTurn, ( 90.0 - e ) / 180.0 * 1024.0 / 528.0 );
  uv.y = clamp( uv.y, 0.002, 0.965 );
  return pow( textureLod( tSky, uv, 0.0 ).rgb, vec3( 2.4 ) ) * 6.0;
}`;

/** Lake mist: height (m) over which it thins out, and density per metre at the water. */
const MIST_H = 7;
const MIST_D = 0.009;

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
  private mats: Record<'bright' | 'down' | 'add' | 'shafts' | 'final', THREE.ShaderMaterial>;
  private prevVP = new THREE.Matrix4();
  private first = true;
  private lastTime = 0;
  private sunV = new THREE.Vector3();
  private size = new THREE.Vector2();
  /** Colours of the haze looking away from and towards the sun. */
  private hazeCool = new THREE.Color(0.46, 0.6, 0.78);
  private hazeWarm = new THREE.Color(0.95, 0.86, 0.72);
  /** Scales motion blur (0 = off). */
  blur = 1;

  constructor(private renderer: THREE.WebGLRenderer, pack: UltraPack, private scene: THREE.Scene, private sun: THREE.DirectionalLight, sunDir: THREE.Vector3, waterLevel: number) {
    this.sunDir = sunDir;
    renderer.info.autoReset = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const half = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    const type = half ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.main = new THREE.WebGLRenderTarget(4, 4, { type, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    for (let i = 0; i < 4; i++) this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false }));
    this.shafts = new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false });

    // Sky dome, and the same sky as the light that fills every shadow and reflection.
    const sky = pack.tex.sky;
    sky.wrapT = THREE.ClampToEdgeWrapping;
    sky.generateMipmaps = false;
    sky.minFilter = THREE.LinearFilter;
    const uniforms = { tSky: { value: sky }, uTurn: { value: skyTurn(sunDir) }, sunDir: { value: sunDir }, uHazeC: { value: this.hazeCool }, uHazeW: { value: this.hazeWarm } };
    const vertexShader = DOME;
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms, vertexShader,
      fragmentShader: `${SKY_GLSL} uniform vec3 sunDir, uHazeC, uHazeW; varying vec3 vDir;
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
    scene.add(mesh);

    this.env = skyLight(renderer, pack, sunDir);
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
          for ( int i = 0; i < 14; i ++ ) { a += texture2D( tSrc, p ).a * step( 0.0, p.y ) * step( p.y, 1.0 ); p += stp; }
          float near = 1.0 - smoothstep( 0.0, 0.9, distance( vUv, uSun ) );
          gl_FragColor = vec4( vec3( 1.0, 0.82, 0.58 ) * a / 14.0 * near * near * uOn, 1.0 );
        }`, { tSrc: { value: null }, uSun: { value: new THREE.Vector2() }, uOn: { value: 0 } }),
      final: pass(`uniform sampler2D tSrc, tDepth, tBloom, tShafts; uniform mat4 uReproject; uniform float uBlur, uMistY, uTime; uniform vec2 uPx;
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
          float k = dir.y / ${MIST_H.toFixed(1)};
          float t = abs( k * dist ) < 1e-3 ? dist : ( 1.0 - exp( - clamp( k * dist, -30.0, 30.0 ) ) ) / k;
          float amount = ${MIST_D} * exp( - max( uEye.y - uMistY, 0.0 ) / ${MIST_H.toFixed(1)} ) * t;
          vec2 at = ( uEye + dir * dist ).xz + uTime * vec2( 2.2, 1.3 );
          amount *= 0.45 + 1.1 * ( 0.6 * noise( at / 170.0 ) + 0.4 * noise( at / 61.0 ) );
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
          c = mist( c, texture2D( tDepth, vUv ).r );
          c += texture2D( tBloom, vUv ).rgb * 0.055 + texture2D( tShafts, vUv ).rgb * 0.4;
          vec2 q = vUv - 0.5;
          c *= 1.0 - dot( q, q ) * 0.42;
          c = aces( c * 1.02 );
          // Grade: warm highlights, cool shadows, a touch more colour.
          float y = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
          c = mix( vec3( y ), c, 1.1 );
          c *= mix( vec3( 0.97, 1.0, 1.05 ), vec3( 1.03, 1.0, 0.96 ), smoothstep( 0.05, 0.75, y ) );
          gl_FragColor = vec4( max( c, 0.0 ), 1.0 );
          #include <colorspace_fragment>
          gl_FragColor.rgb += ( rnd - 0.5 ) / 255.0;
        }`, {
        tSrc: { value: this.main.texture }, tDepth: { value: this.main.depthTexture }, tBloom: { value: this.mips[0].texture }, tShafts: { value: this.shafts.texture },
        uReproject: { value: new THREE.Matrix4() }, uBlur: { value: 0 }, uPx: { value: new THREE.Vector2() },
        uInvVP: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uSunDir: { value: sunDir }, uHazeC: { value: this.hazeCool }, uHazeW: { value: this.hazeWarm },
        uMistY: { value: waterLevel }, uTime: { value: 0 },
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

    r.setRenderTarget(this.main);
    r.render(this.scene, camera);

    this.draw(this.mats.bright, this.mips[0], this.main);
    // Sun position on screen, for the shafts.
    const s = this.sunV.copy(camera.position).addScaledVector(this.sunDir, 1000).project(camera);
    const inFront = dir.dot(this.sunDir) > 0.1;
    const off = Math.max(Math.abs(s.x), Math.abs(s.y));
    const su = this.mats.shafts.uniforms;
    su.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
    su.uOn.value = inFront ? THREE.MathUtils.clamp(2 - off, 0, 1) : 0;
    this.draw(this.mats.shafts, this.shafts, this.mips[0]);
    for (let i = 1; i < 4; i++) this.draw(this.mats.down, this.mips[i], this.mips[i - 1]);
    for (let i = 3; i > 0; i--) this.addUp(this.mips[i], this.mips[i - 1]);

    const f = this.mats.final.uniforms;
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

  private addUp(from: THREE.WebGLRenderTarget, onto: THREE.WebGLRenderTarget) {
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.draw(this.mats.add, onto, from);
    this.renderer.autoClear = auto;
  }

  dispose() {
    for (const t of [this.main, this.shafts, ...this.mips]) t.dispose();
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
export function skyLight(renderer: THREE.WebGLRenderer, pack: UltraPack, sunDir: THREE.Vector3): THREE.WebGLRenderTarget {
  const uniforms = { tSky: { value: pack.tex.sky }, uTurn: { value: skyTurn(sunDir) } };
  const vertexShader = DOME;
  const probe = new THREE.Scene();
  const probeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms, vertexShader,
    fragmentShader: `${SKY_GLSL} varying vec3 vDir;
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

export function ultraSunDirection(): THREE.Vector3 {
  const e = THREE.MathUtils.degToRad(SUN_ELEVATION);
  const h = new THREE.Vector2(0.55, 0.35).normalize();
  return new THREE.Vector3(h.x * Math.cos(e), Math.sin(e), h.y * Math.cos(e));
}
