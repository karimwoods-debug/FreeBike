import * as THREE from 'three';
import { bake, loadModels } from '../world/models';
import { HIJABI, RiderModel, type RiderLook, type RiderView } from '../world/rider';
import type { UltraKit } from '../game';

export type StageView = 'hero' | 'bike' | 'wheels' | 'helmet' | 'kit' | 'face';

/** Camera orbit per view: target, distance, height angle, resting yaw. */
const VIEWS: Record<StageView, { y: number; z: number; dist: number; pitch: number; yaw: number; rider: boolean }> = {
  hero: { y: 0.88, z: 0, dist: 4.1, pitch: 0.1, yaw: 0.85, rider: true },
  bike: { y: 0.52, z: 0, dist: 3.0, pitch: 0.12, yaw: 1.15, rider: false },
  wheels: { y: 0.45, z: 0, dist: 2.7, pitch: 0.06, yaw: 1.35, rider: false },
  helmet: { y: 1.52, z: 0.35, dist: 1.25, pitch: 0.12, yaw: 0.8, rider: true },
  face: { y: 1.44, z: 0.32, dist: 0.95, pitch: 0.1, yaw: 0.7, rider: true },
  kit: { y: 1.05, z: 0.05, dist: 2.7, pitch: 0.1, yaw: 0.75, rider: true },
};

/**
 * The menu's showroom: your rider or bike turning on a podium. A small scene
 * (~8k triangles) capped at 30 fps, and fully stopped during rides.
 */
export class Stage {
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  private model?: RiderView;
  private ultra: UltraKit | null = null;
  private light?: THREE.WebGLRenderTarget;
  person = '';
  private podium?: THREE.Mesh;
  private view: StageView = 'hero';
  private cam = { ...VIEWS.hero };
  private spin = 0;
  private spinVel = 0;
  private drag: { id: number; x: number } | null = null;
  private raf = 0;
  private last = 0;
  private running = false;
  private look?: RiderLook;
  private key = '';
  /** Pixels covered by the top bar and the caption. */
  inset = { top: 0, bottom: 0 };

  private hemi = new THREE.HemisphereLight('#d9f1ee', '#5a4a3a', 1.7);

  constructor(private canvas: HTMLCanvasElement) {
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight('#ffe3b0', 2.6);
    sun.position.set(2.5, 4, 3);
    const rim = new THREE.DirectionalLight('#7fd6d0', 1.3);
    rim.position.set(-3, 2, -3);
    this.scene.add(sun, rim);

    canvas.addEventListener('pointerdown', (e) => {
      this.drag = { id: e.pointerId, x: e.clientX };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.drag?.id !== e.pointerId) return;
      const dx = (e.clientX - this.drag.x) * 0.011;
      this.drag.x = e.clientX;
      this.spin += dx;
      this.spinVel = dx * 30;
    });
    for (const ev of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(ev, () => (this.drag = null));
  }

  show(look: RiderLook, view: StageView) {
    this.look = look;
    if (view !== this.view) {
      this.spin = 0;
      this.spinVel = 0;
    }
    this.view = view;
    this.rebuild();
  }

  get isUltra() {
    return !!this.ultra;
  }

  /** Show the Ultra rider and bike (or go back to the standard ones). */
  setUltra(kit: UltraKit | null, person: string) {
    if (kit === this.ultra && person === this.person) return;
    this.ultra = kit;
    this.person = person;
    this.setupLight();
    this.rebuild();
  }

  private setupLight() {
    const r = this.renderer;
    if (!r) return;
    if (this.ultra) this.light ??= this.ultra.mod.skyLight(r, this.ultra.pack, this.ultra.mod.ultraSunDirection());
    this.scene.environment = this.ultra ? this.light!.texture : null;
    this.scene.environmentIntensity = 0.7;
    this.hemi.intensity = this.ultra ? 0.35 : 1.7;
    r.toneMapping = this.ultra ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    if (this.podium) (this.podium.material as THREE.Material).needsUpdate = true;
  }

  private make(look: RiderLook, opts: { rider: boolean; shadow?: boolean }, person = this.person): RiderView {
    return this.ultra ? new this.ultra.mod.UltraRider(this.ultra.pack, look, { ...opts, person, menu: true }) : new RiderModel({ ...look, hijab: HIJABI.has(person) }, opts);
  }

  private draw(cam: THREE.Camera) {
    if (this.ultra) this.ultra.mod.moverAlpha.value = 1;
    this.renderer!.render(this.scene, cam);
  }

  private rebuild() {
    if (!this.look || !this.podium) return;
    const rider = VIEWS[this.view].rider;
    const key = JSON.stringify([this.look, rider, this.isUltra, this.person]);
    if (key === this.key) return;
    this.key = key;
    this.model?.dispose();
    this.model = this.make(this.look, { rider });
    this.scene.add(this.model.root);
  }

  async start() {
    if (this.running) return;
    this.running = true;
    try {
      await loadModels();
    } catch (e) {
      this.running = false;
      throw e;
    }
    if (!this.running) return;
    this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    if (!this.podium) {
      this.podium = new THREE.Mesh(bake([{ name: 'podium' }], { dark: '#0c2524', wood: '#1d4a47' }), new THREE.MeshLambertMaterial({ vertexColors: true }));
      this.scene.add(this.podium);
    }
    this.setupLight();
    this.rebuild();
    cancelAnimationFrame(this.raf);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** A still of any look, as a data URL (null until the models are loaded). */
  thumbnail(look: RiderLook, view: StageView, person?: string): string | null {
    const r = this.renderer;
    if (!r || !this.podium || !this.running) return null;
    const W = 288;
    const H = 180;
    const v = VIEWS[view];
    const m = this.make(look, { rider: v.rider, shadow: false }, person);
    const live = this.model?.root;
    if (live) live.visible = false;
    this.podium.visible = false;
    this.scene.add(m.root);
    const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 40);
    const dist = v.dist * (view === 'helmet' ? 0.9 : 0.92);
    cam.position.set(Math.sin(v.yaw) * dist, v.y + v.pitch * dist, v.z + Math.cos(v.yaw) * dist);
    cam.lookAt(0, v.y, v.z);
    r.setPixelRatio(1);
    r.setSize(W, H, false);
    this.draw(cam);
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    out.getContext('2d')!.drawImage(r.domElement, 0, 0);
    m.dispose();
    if (live) live.visible = true;
    this.podium.visible = true;
    // The next frame restores the stage size; draw it now so nothing flickers.
    this.resize();
    this.draw(this.camera);
    return out.toDataURL('image/png');
  }

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    if (!w || !h || !this.renderer) return false;
    if (this.canvas.width !== Math.floor(w * ratio) || this.canvas.height !== Math.floor(h * ratio)) {
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
    }
    return true;
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    if (now - this.last < 31) return;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.resize() || !this.renderer) return;

    if (!this.drag) {
      this.spin += this.spinVel * dt;
      this.spinVel *= Math.exp(-dt * 3);
    }
    const k = 1 - Math.exp(-dt * 5);
    const v = VIEWS[this.view];
    for (const f of ['y', 'z', 'dist', 'pitch', 'yaw'] as const) this.cam[f] += (v[f] - this.cam[f]) * k;
    // Frame by the tighter axis so wide and tall stages both fit the bike.
    // Then centre it in the space between the top bar and the caption.
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const free = Math.max(120, h - this.inset.top - this.inset.bottom);
    const dist = this.cam.dist * Math.max(1, 1.15 / this.camera.aspect, Math.min(1.35, (h / free) * 0.88));
    this.camera.setViewOffset(w, h, 0, (this.inset.bottom - this.inset.top) * 0.5, w, h);
    const yaw = this.cam.yaw - this.spin + Math.sin(now / 4200) * 0.22;
    const c = Math.cos(this.cam.pitch) * dist;
    this.camera.position.set(Math.sin(yaw) * c, this.cam.y + Math.sin(this.cam.pitch) * dist, this.cam.z + Math.cos(yaw) * c);
    this.camera.lookAt(0, this.cam.y, this.cam.z);
    this.camera.updateProjectionMatrix();
    this.model?.update(dt, v.rider ? 62 : 0, v.rider ? 5 : 1.6);
    this.draw(this.camera);
  };
}
