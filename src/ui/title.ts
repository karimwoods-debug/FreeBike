import * as THREE from 'three';
import type { UltraKit } from '../game';
import { bake, loadModels } from '../world/models';
import { HIJABI, RiderModel, type RiderLook, type RiderView } from '../world/rider';
import { mulberry32 } from '../world/route';

export interface TitleRider {
  look: RiderLook;
  person?: string;
}

/** Length after which the roadside repeats, metres. */
const PERIOD = 180;
const COPIES = 3;
const SPEED = 10.5;
const ROAD = 3.4;
/** Where each rider sits: across the road and along it. The first is the player. */
const PLACES = [[-0.75, 1.5], [0.75, 0.2], [-0.8, -1.7], [0.7, -3.2], [-0.5, -5.2]];
const SUN = new THREE.Vector3(0.36, 0, -1).normalize();

const SKY = /* glsl */ `
  uniform float uDawn, uTime;
  uniform vec3 uSun, uHaze;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize( vDir );
    float h = max( d.y, 0.0 );
    vec3 night = mix( vec3( 0.013, 0.02, 0.03 ), vec3( 0.004, 0.006, 0.01 ), smoothstep( 0.0, 0.5, h ) );
    vec3 day = mix( uHaze, vec3( 0.12, 0.29, 0.33 ), smoothstep( 0.03, 0.3, h ) );
    day = mix( day, vec3( 0.022, 0.09, 0.125 ), smoothstep( 0.22, 0.75, h ) );
    vec3 c = mix( night, day, uDawn );
    float a = max( dot( d, uSun ), 0.0 );
    vec3 side = normalize( cross( uSun, vec3( 0.0, 1.0, 0.0 ) ) );
    vec3 off = d - uSun * a;
    float ang = atan( dot( off, cross( side, uSun ) ), dot( off, side ) );
    // Broad beams, like the sun on the studio's badge.
    float ray = smoothstep( -0.25, 0.65, sin( ang * 18.0 + uTime * 0.05 ) );
    float up = smoothstep( 0.0, 0.35, uDawn );
    c += vec3( 1.0, 0.42, 0.12 ) * pow( a, 7.0 ) * ( 0.3 + 0.13 * ray ) * up;
    c += vec3( 1.0, 0.62, 0.25 ) * pow( a, 90.0 ) * 0.7 * up;
    c = mix( c, vec3( 1.0, 0.8, 0.34 ), smoothstep( 0.99795, 0.9981, a ) * up );
    gl_FragColor = vec4( c, 1.0 );
    #include <colorspace_fragment>
  }`;

/** Height of the land beside the road; repeats every PERIOD. */
function land(x: number, z: number) {
  const a = Math.abs(x);
  const k = (Math.PI * 2 * z) / PERIOD;
  const roll = Math.sin(k + x * 0.05) * 0.5 + Math.sin(k * 3 + x * 0.09) * 0.3 + Math.sin(k * 5 - x * 0.16) * 0.2;
  const out = THREE.MathUtils.smoothstep(a, ROAD + 1, 85);
  return -0.08 - 0.25 * THREE.MathUtils.smoothstep(a, ROAD + 0.4, ROAD + 2.5) + out * (9 + 7 * roll) + THREE.MathUtils.smoothstep(a, 6, 20) * roll * 0.8;
}

/** The title screen's picture: a group of riders on a mountain road as the sun comes up. */
export class TitleScene {
  private canvas = document.createElement('canvas');
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.1, 900);
  private fog = new THREE.Fog('#000', 18, 330);
  private sky: THREE.ShaderMaterial;
  private sun = new THREE.DirectionalLight('#ffb066', 0);
  private hemi = new THREE.HemisphereLight('#a9d4da', '#5d4a38', 0);
  private fill = new THREE.DirectionalLight('#bfe0e6', 0);
  private strips: THREE.Group[] = [];
  private ridges: THREE.MeshBasicMaterial[] = [];
  private riders: { model: RiderView; rpm: number; phase: number }[] = [];
  private owned: { dispose(): void }[] = [];
  private light?: THREE.WebGLRenderTarget;
  private ultra: UltraKit | null = null;
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private time = 0;
  private dawn = 0;
  private way = 0;
  private raf = 0;
  private last = 0;
  private ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  private slow = { n: 0, t: 0 };
  private gone = false;

  private constructor(private host: HTMLElement, private cast: TitleRider[], private shadows: boolean) {
    this.host.prepend(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.shadowMap.enabled = shadows;
    this.sky = new THREE.ShaderMaterial({
      uniforms: { uDawn: { value: 0 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector3() }, uHaze: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: SKY, side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.build();
    this.setRiders();
  }

  /** Builds the scene; nothing is drawn until `start`. */
  static async create(host: HTMLElement, cast: TitleRider[], shadows: boolean) {
    await loadModels();
    return new TitleScene(host, cast, shadows);
  }

  private keep<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  private build() {
    const { scene } = this;
    scene.fog = this.fog;
    const dome = new THREE.Mesh(this.keep(new THREE.SphereGeometry(800, 32, 20)), this.keep(this.sky));
    dome.renderOrder = -10;
    scene.add(dome, this.sun, this.sun.target, this.hemi, this.fill);
    this.fill.position.set(-5, 4, 8);
    if (this.shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(1024, 1024);
      Object.assign(this.sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -5, near: 1, far: 60 });
      this.sun.shadow.bias = -0.002;
      this.sun.shadow.normalBias = 0.02;
    }

    // Mountains, paler with distance. They are too far off to be seen moving.
    const rnd = mulberry32(5);
    for (const [r, low, high, seed] of [[620, 26, 62, 1], [430, 12, 36, 2], [270, 3, 19, 3]]) {
      const n = 160;
      const pos: number[] = [];
      const top = (i: number) => {
        const a = ((i % n) / n) * Math.PI * 2;
        const v = 0.5 + 0.25 * Math.sin(a * 5 + seed * 2.1) + 0.15 * Math.sin(a * 13 + seed) + 0.1 * Math.sin(a * 31 + seed * 4) + 0.06 * Math.sin(a * 67 + seed);
        return low + (high - low) * v;
      };
      const at = (i: number) => [Math.sin((i / n) * Math.PI * 2) * r, Math.cos((i / n) * Math.PI * 2) * r];
      for (let i = 0; i < n; i++) {
        const [[x0, z0], [x1, z1]] = [at(i), at(i + 1)];
        pos.push(x0, -30, z0, x0, top(i), z0, x1, top(i + 1), z1, x0, -30, z0, x1, top(i + 1), z1, x1, -30, z1);
      }
      const g = this.keep(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const m = this.keep(new THREE.MeshBasicMaterial({ fog: false, side: THREE.DoubleSide }));
      this.ridges.push(m);
      scene.add(new THREE.Mesh(g, m));
    }

    // One stretch of land with its trees, shown several times over.
    const xs = [3.4, 4.4, 6, 9, 13, 19, 27, 38, 52, 70, 95, 130];
    const cols = [...xs.map((x) => -x).reverse(), ...xs];
    const rows = 45;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const c = new THREE.Color();
    for (let j = 0; j <= rows; j++) for (const x of cols) {
      const z = (j / rows) * PERIOD;
      const wob = Math.abs(x) > 5 && Math.abs(x) < 120 ? Math.sin(((j % rows) * 7.3 + x) * 2.1) * 1.2 : 0;
      pos.push(x + wob, land(x + wob, z), z);
      c.set('#55723a').lerp(new THREE.Color('#8a7a3c'), 0.5 + 0.5 * Math.sin(((j % rows) / rows) * Math.PI * 6 + x * 0.3));
      if (Math.abs(x) < 4) c.set('#7d6f55');
      col.push(c.r, c.g, c.b);
    }
    const w = cols.length;
    for (let j = 0; j < rows; j++) for (let i = 0; i < w - 1; i++) {
      if (i === xs.length - 1) continue; // the road
      const a = j * w + i;
      idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
    const ground = this.keep(new THREE.BufferGeometry());
    ground.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ground.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    ground.setIndex(idx);
    ground.computeVertexNormals();
    const cloth = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true }));

    const tar = this.keep(this.asphalt());
    const road = this.keep(new THREE.PlaneGeometry(ROAD * 2 + 0.1, PERIOD).rotateX(-Math.PI / 2).translate(0, 0, PERIOD / 2));
    const roadMat = this.keep(new THREE.MeshPhongMaterial({ map: tar, shininess: 18, specular: '#3a2c20' }));

    const plant = (name: string, n: number, near: number, far: number, size: [number, number], colors: Record<string, string>) => {
      const g = this.keep(bake([{ name }], colors));
      const list = Array.from({ length: n }, () => {
        const side = rnd() < 0.5 ? -1 : 1;
        const x = side * (near + (far - near) * rnd() ** 1.6);
        const z = rnd() * PERIOD;
        const s = size[0] + (size[1] - size[0]) * rnd();
        return new THREE.Matrix4().compose(new THREE.Vector3(x, land(x, z) - 0.1, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(s, s * (0.9 + rnd() * 0.3), s));
      });
      return { g, list };
    };
    const kinds = [
      plant('pine_hi', 46, 11, 70, [0.8, 1.5], { pine: '#2c5636', pine2: '#3f6f3c' }),
      plant('pine_lo', 110, 45, 125, [1, 1.8], { pine: '#2c5636', pine2: '#3f6f3c' }),
      plant('leafy_hi', 9, 10, 40, [0.7, 1.1], { leaf: '#8a8a35' }),
      plant('tuft', 150, 4.6, 13, [0.8, 1.7], { grass: '#9a9a4c' }),
      plant('rock', 16, 5.5, 30, [0.3, 1.1], {}),
    ];
    // Marker posts at even distances give the eye something to feel the speed by.
    kinds.push({ g: this.keep(bake([{ name: 'marker' }])), list: Array.from({ length: 24 }, (_, i) => new THREE.Matrix4().makeTranslation(i % 2 ? -4 : 4, -0.1, (Math.floor(i / 2) + 0.5) * (PERIOD / 12))) });
    for (let k = 0; k < COPIES; k++) {
      const g = new THREE.Group();
      const lane = new THREE.Mesh(road, roadMat);
      lane.receiveShadow = true;
      const soil = new THREE.Mesh(ground, cloth);
      soil.receiveShadow = true;
      g.add(lane, soil);
      for (const t of kinds) {
        const m = new THREE.InstancedMesh(t.g, cloth, t.list.length);
        t.list.forEach((q, i) => m.setMatrixAt(i, q));
        this.keep(m);
        g.add(m);
      }
      this.strips.push(g);
      scene.add(g);
    }
  }

  private asphalt() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const x = c.getContext('2d')!;
    x.fillStyle = '#54555a';
    x.fillRect(0, 0, 256, 512);
    const rnd = mulberry32(9);
    for (let i = 0; i < 9000; i++) {
      x.fillStyle = rnd() < 0.5 ? 'rgba(20,20,24,.22)' : 'rgba(190,185,175,.13)';
      x.fillRect(rnd() * 256, rnd() * 512, 1 + rnd() * 2, 1 + rnd() * 3);
    }
    x.fillStyle = '#e9e4d4';
    x.fillRect(9, 0, 5, 512);
    x.fillRect(242, 0, 5, 512);
    x.fillRect(125, 90, 6, 210);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, PERIOD / 9);
    t.anisotropy = 4;
    return t;
  }

  /** Show the Ultra riders once their files are there. */
  setUltra(kit: UltraKit | null) {
    if (this.gone || kit === this.ultra) return;
    this.ultra = kit;
    this.setRiders();
  }

  private setRiders() {
    for (const r of this.riders) r.model.dispose();
    const { ultra } = this;
    if (ultra) {
      this.light ??= ultra.mod.skyLight(this.renderer, ultra.pack, ultra.mod.ultraSunDirection());
      this.scene.environment = this.light.texture;
    } else this.scene.environment = null;
    this.riders = this.cast.slice(0, PLACES.length).map(({ look, person }, i) => {
      const shadow = !this.shadows;
      const model = ultra
        ? new ultra.mod.UltraRider(ultra.pack, look, { person, shadow, menu: true })
        : new RiderModel({ ...look, hijab: HIJABI.has(person ?? '') }, { shadow });
      if (this.shadows) model.root.traverse((o) => (o.castShadow = !(o as THREE.Mesh).isMesh || !((o as THREE.Mesh).material as THREE.Material).transparent));
      this.scene.add(model.root);
      // Not in step with each other.
      model.update(i * 0.137, 90, SPEED);
      return { model, rpm: 82 + ((i * 5) % 13), phase: i * 1.9 };
    });
  }

  /** Bring up the sun. `at` = how far it has risen already, 0..1. */
  start(at = 0) {
    this.dawn = this.calm ? 1 : at;
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    this.draw(0);
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const ms = now - this.last;
    if (ms < 31) return;
    this.last = now;
    // Too much for this phone: fewer pixels, then simpler shadows.
    this.slow.t += Math.min(ms, 200);
    if (++this.slow.n === 45) {
      if (this.slow.t / 45 > 48) {
        if (this.ratio > 0.75) this.ratio *= 0.75;
        else if (this.shadows) {
          this.shadows = this.sun.castShadow = false;
          this.setRiders(); // with a soft spot under each bike instead
        }
      }
      this.slow = { n: 0, t: 0 };
    }
    this.draw(Math.min(0.1, ms / 1000));
  };

  private draw(dt: number) {
    const { canvas, camera, renderer } = this;
    const [w, h] = [this.host.clientWidth, this.host.clientHeight];
    if (!w || !h) return;
    if (canvas.width !== Math.floor(w * this.ratio) || canvas.height !== Math.floor(h * this.ratio)) {
      renderer.setPixelRatio(this.ratio);
      renderer.setSize(w, h, false);
    }
    this.time += dt;
    this.dawn = Math.min(1, this.dawn + dt / 5.5);
    this.light_();

    this.way = (this.way + SPEED * dt) % PERIOD;
    this.strips.forEach((g, k) => (g.position.z = (k - COPIES + 1) * PERIOD - this.way));
    this.riders.forEach(({ model, rpm, phase }, i) => {
      const t = this.time * 0.35 + phase;
      const [x, z] = PLACES[i];
      model.root.position.set(x + Math.sin(t) * 0.12, 0, z + Math.sin(t * 0.7 + 1) * 0.28);
      model.root.rotation.y = Math.cos(t) * 0.02;
      model.update(dt, rpm + Math.sin(t) * 3, SPEED);
    });

    // In front of the group and to one side, drifting slowly around it.
    const tall = w / h < 0.9;
    const s = this.calm ? 0 : this.time;
    const yaw = -0.52 + Math.sin(s * 0.09) * 0.2;
    const dist = (tall ? 13 : 8.8) + Math.sin(s * 0.13) * 0.7;
    camera.aspect = w / h;
    camera.fov = tall ? 40 : 34;
    camera.position.set(Math.sin(yaw) * dist, 1.15 + Math.sin(s * 0.11) * 0.2, 0.6 + Math.cos(yaw) * dist);
    camera.lookAt(0, 1, 0);
    // Room for the words: on the left, or above and below on an upright phone.
    camera.setViewOffset(w, h, tall ? -w * 0.05 : -w * 0.17, tall ? h * 0.06 : -h * 0.05, w, h);
    camera.updateProjectionMatrix();
    if (this.ultra) this.ultra.mod.moverAlpha.value = 1;
    renderer.render(this.scene, camera);
  }

  private light_() {
    const e = this.dawn * this.dawn * (3 - 2 * this.dawn);
    const height = THREE.MathUtils.lerp(-0.06, 0.15, e);
    const u = this.sky.uniforms;
    u.uDawn.value = e;
    u.uTime.value = this.time;
    u.uSun.value.copy(SUN).setY(height).normalize();
    const haze = (u.uHaze.value as THREE.Color).setRGB(0.72, 0.42, 0.2);
    this.fog.color.setRGB(0.012, 0.018, 0.026).lerp(haze, e * 0.8);
    const dark = new THREE.Color('#0d3438').multiplyScalar(0.15 + 0.85 * e);
    this.ridges.forEach((m, i) => m.color.copy(this.fog.color).lerp(dark, [0.42, 0.66, 0.86][i]));
    // Light a little steeper than the sun looks, or the shadows would never end.
    this.sun.position.copy(SUN).setY(0.34).multiplyScalar(24);
    this.sun.intensity = 4.6 * e;
    this.hemi.intensity = 0.05 + (this.ultra ? 0.7 : 1.5) * e;
    this.fill.intensity = 0.04 + 0.9 * e;
    this.scene.environmentIntensity = 0.6 * e;
  }

  dispose() {
    this.gone = true;
    this.stop();
    for (const r of this.riders) r.model.dispose();
    for (const o of this.owned) o.dispose();
    this.light?.dispose();
    this.sun.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
