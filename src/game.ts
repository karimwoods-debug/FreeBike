import * as THREE from 'three';
import { Route } from './world/route';
import { World, type WorldOptions } from './world/world';
import { RealWorld } from './world/real-world';
import type { RealData } from './world/real-data';
import { HIJABI, RiderModel, type RiderLook, type RiderView } from './world/rider';
import type * as Ultra from './ultra';
import { ChasePack, type BefriendEvent } from './world/critters';
import { Effects } from './world/effects';
import { RaceProps } from './world/race-props';
import type { Race } from './sim/race';
import { DEFAULT_PARAMS, RiderParams, stepSpeed } from './sim/physics';
import type { Scenery, VideoSettings } from './settings';
import { PeerMotion, laneOf, type PeerLook, type Pos } from './cloud/peer';

export type CameraMode = 'chase' | 'far' | 'side' | 'first';
/** First-person eye in the bike's own space. `floor`: degrees below level at the bottom of the picture, just past the bars. `tip`: radians nose-up. */
const EYE = { y: 1.42, z: -0.12, floor: 43, tip: 0.17 };
export const CAMERA_MODES: CameraMode[] = ['chase', 'far', 'side', 'first'];

/** World detail per scenery level (applied when a ride starts). */
export const SCENERY: Record<Scenery, WorldOptions> = {
  low: { terrainStep: 40, trees: 700, detailRange: 35, grass: 0, roadSharpness: 1 },
  medium: { terrainStep: 28, trees: 1700, detailRange: 70, grass: 5, roadSharpness: 1 },
  high: { terrainStep: 20, trees: 3000, detailRange: 120, grass: 10, roadSharpness: 4 },
};

/** The Ultra module plus its downloaded assets. */
export interface UltraKit {
  mod: typeof Ultra;
  pack: Ultra.UltraPack;
}

export interface RiderState {
  name: string;
  distance: number; // total metres travelled (not wrapped)
  speed: number; // m/s
  power: number;
  cadence: number;
  model: RiderView;
  lane: number; // lateral offset, metres (+ = right)
  isPlayer: boolean;
  drafting: number; // 0..1 how much draft benefit
  /** Item Race effects: pedal-power multiplier, extra watts, stun wobble (s). */
  powerMult: number;
  powerAdd: number;
  wobble: number;
  /** Length of the current stun, for its animation. */
  stun?: number;
  /** False while a friend is out of touch and not drawn. */
  here?: boolean;
  /** What the bike is doing for show, and for how long. */
  act?: { kind: 'launch' | 'throw' | 'flick' | 'pop' | 'cheer'; age: number };
}

interface Bot extends RiderState {
  basePower: number;
  phase: number;
}

/** A friend in a shared ride. */
interface PeerRider extends RiderState {
  lookText: string;
  motion: PeerMotion;
  here: boolean;
}

/** The shared ride, as far as the road is concerned (src/cloud/social.ts Room). */
export interface Group {
  readonly uid: string;
  readonly peers: Map<string, { uid: string; name: string; look: PeerLook; lookText: string }>;
  readonly positions: Map<string, Pos>;
  now(): number;
}

export const BOT_DEFS: { person: string; name: string; wkg: number; look: RiderLook }[] = [
  { person: 'amara', name: 'Ana · 2.5 w/kg', wkg: 2.5, look: { bike: 'trailhand', wheels: 'stock', helmet: 'vento', kit: 'club', jersey: '#2c7be5', helmetColor: '#2c7be5', paint: 1, skin: '#8d5a3c', hair: '#1d1512' } },
  { person: 'mateo', name: 'Ben · 3.0 w/kg', wkg: 3.0, look: { bike: 'heritage', wheels: 'stock', helmet: 'casquette', kit: 'club', jersey: '#f2b705', paint: 1, skin: '#e8b48f', hair: '#a5622c' } },
  { person: 'kenji', name: 'Chen · 3.5 w/kg', wkg: 3.5, look: { bike: 'ridgeline', wheels: 'stock', helmet: 'vento', kit: 'club', jersey: '#22a36b', paint: 3, skin: '#dba67e', hair: '#17120f' } },
  { person: 'elin', name: 'Dara · 4.2 w/kg', wkg: 4.2, look: { bike: 'slipstream', wheels: 'stock', helmet: 'teardrop', kit: 'club', jersey: '#9b4dca', helmetColor: '#9b4dca', paint: 1, skin: '#5f3b28', hair: '#120c0a' } },
];

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly route: Route;
  /** Draws the frame in the Ultra preset; null otherwise. */
  private ultra: Ultra.UltraRenderer | null = null;
  readonly world: World;
  readonly player: RiderState;
  readonly bots: Bot[] = [];
  /** Friends riding along, by account id. */
  readonly peers = new Map<string, PeerRider>();
  group: Group | null = null;
  private makeRider: (look: RiderLook, person?: string) => RiderView;
  /** Where on the route the ride began; everything ridden counts from here. */
  startAt = 0;
  cameraMode: CameraMode = 'chase';
  /** The player's physics, gear included. */
  params: RiderParams = { ...DEFAULT_PARAMS };
  /** Same rider without shop gear: what bots and the critter herd ride with. */
  baseParams: RiderParams = { ...DEFAULT_PARAMS };
  /** Creature events since the HUD last drained them. */
  events: BefriendEvent[] = [];
  /** Acceleration inertia multiplier (speed-response setting). */
  inertia = 1;
  /** Critter Chase herd (only in Chase mode). */
  pack: ChasePack | null = null;
  /** Dust, hearts, stars and sparks. */
  readonly fx: Effects;
  /** 0..1: camera shake, fades by itself. */
  shake = 0;
  private kick = 0;
  private calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  /** 0..1: how far the chase camera pulls back (to show the herd behind). */
  pullbackTarget = 0;
  private pullback = 0;
  /** Item Race countdown: everyone waits on the start line. */
  hold = false;
  private time = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  /** Scratch vectors for updateCamera, so it makes no garbage each frame. */
  private camDesired = new THREE.Vector3();
  private camAim = new THREE.Vector3();
  private camInit = false;
  private tmp = { x: 0, y: 0, z: 0 };
  private frameTimes: number[] = [];
  /** True while the player is stopped and hasn't started pedalling again. */
  private stoppedHold = true;

  constructor(
    readonly canvas: HTMLCanvasElement,
    route: Route,
    private video: VideoSettings,
    private opts: { look: RiderLook; botCount: number; riderKg: number; ultra?: UltraKit | null; person?: string; real?: RealData | null },
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.3, 9000);
    this.route = route;
    const ultra = opts.ultra;
    const real = opts.real;
    // Real roads are 40 km there and back: more trees, spread along the way.
    const trees = SCENERY[video.scenery].trees * 3.5;
    if (ultra) {
      const world = real
        ? new ultra.mod.UltraRealWorld(route, { ...SCENERY.high, trees: route.def.real!.id === 'jakarta' ? 7500 : 12000, pack: ultra.pack, data: real })
        : new ultra.mod.UltraWorld(route, { ...SCENERY.high, trees: Math.round(route.length * 0.53), pack: ultra.pack });
      world.prepare(this.renderer);
      this.world = world;
      this.ultra = new ultra.mod.UltraRenderer(this.renderer, ultra.pack, world);
    } else this.world = real ? new RealWorld(route, { ...SCENERY[video.scenery], trees, data: real }) : new World(route, SCENERY[video.scenery]);
    const makeRider = this.makeRider = (look: RiderLook, person?: string): RiderView => (ultra ? new ultra.mod.UltraRider(ultra.pack, look, { person }) : new RiderModel({ ...look, hijab: HIJABI.has(person ?? '') }));
    this.fx = new Effects(ultra ? 1.7 : 1);
    this.world.scene.add(this.fx.points);

    const model = makeRider(opts.look, opts.person);
    this.world.scene.add(model.root);
    this.player = {
      name: 'You',
      distance: 0,
      speed: 0,
      power: 0,
      cadence: 0,
      model,
      lane: 1.4,
      isPlayer: true,
      drafting: 0,
      powerMult: 1,
      powerAdd: 0,
      wobble: 0,
    };

    {
      BOT_DEFS.slice(0, Math.max(0, Math.min(BOT_DEFS.length, opts.botCount))).forEach((b, i) => {
        const m = makeRider(b.look, b.person);
        this.world.scene.add(m.root);
        this.bots.push({
          name: b.name,
          distance: 15 + i * 12,
          speed: 6,
          power: 0,
          cadence: 88,
          model: m,
          lane: -1.4 + (i % 2) * 1.2,
          isPlayer: false,
          drafting: 0,
          powerMult: 1,
          powerAdd: 0,
          wobble: 0,
          basePower: b.wkg * opts.riderKg,
          phase: i * 1.7,
        });
      });
    }
    this.cameraMode = video.camera;
    this.applyVideo(video);
  }

  /** Metres ridden. */
  get ridden() {
    return this.player.distance - this.startAt;
  }

  /** Start somewhere along the road, pacer bots included. */
  setOffFrom(d: number) {
    this.startAt = this.player.distance = d;
    for (const b of this.bots) b.distance += d;
  }

  /** Join a shared ride: just behind whoever is on the road, at their speed. */
  joinGroup(group: Group) {
    this.group = group;
    this.syncPeers();
    const now = group.now();
    const on = [...group.positions.values()].filter((p) => now - p.t < 30000).sort((a, b) => b.t - a.t)[0];
    if (on) {
      this.startAt = this.player.distance = Math.max(0, on.d + on.v * Math.min(3, Math.max(0, (now - on.t) / 1000)) - 5);
      this.player.speed = on.v;
    }
    this.player.lane = this.laneFor(group.uid);
  }

  private laneFor(uid: string) {
    const g = this.group!;
    return laneOf(uid, [g.uid, ...g.peers.keys()]);
  }

  /** Bring the riders on the road in line with who is in the shared ride. */
  syncPeers() {
    const want = this.group?.peers ?? new Map();
    for (const [uid, r] of this.peers) {
      const w = want.get(uid);
      if (w && w.lookText === r.lookText) {
        r.name = w.name;
        continue;
      }
      r.model.dispose();
      this.peers.delete(uid);
    }
    for (const [uid, w] of want) {
      if (this.peers.has(uid)) continue;
      const model = this.makeRider(w.look, w.look.person);
      model.root.visible = false;
      this.world.scene.add(model.root);
      this.peers.set(uid, {
        name: w.name, lookText: w.lookText, motion: new PeerMotion(), here: false, model, lane: this.laneFor(uid),
        distance: 0, speed: 0, power: 0, cadence: 0, isPlayer: false, drafting: 0, powerMult: 1, powerAdd: 0, wobble: 0,
      });
    }
  }

  private movePeers(dt: number) {
    const g = this.group;
    if (!g) return;
    const now = g.now();
    const steer = (r: RiderState, lane: number) => (r.lane += Math.max(-dt, Math.min(dt, lane - r.lane)));
    steer(this.player, this.laneFor(g.uid));
    for (const [uid, r] of this.peers) {
      const pos = g.positions.get(uid);
      if (pos) {
        r.motion.update(pos, now, dt);
        r.distance = r.motion.d;
        r.speed = r.motion.v;
        r.power = pos.w;
        r.cadence = r.speed > 0.3 ? pos.c : 0;
        steer(r, this.laneFor(uid));
      }
      r.here = !!pos && !r.motion.away(now);
      r.model.root.visible = r.here;
    }
  }

  /** Line everyone up for an Item Race: bots ride at fractions of the player's FTP. */
  setupRace(fracs: number[], ftp: number) {
    const lanes = [-2.3, -1.1, 0.1, 2.6];
    this.player.distance = 0;
    this.player.speed = 0;
    this.player.lane = 1.3;
    this.bots.forEach((b, i) => {
      b.name = b.name.split(' ')[0];
      b.basePower = ftp * (fracs[i] ?? fracs[fracs.length - 1]);
      b.distance = i % 2 ? -2.5 : 0;
      b.speed = 0;
      b.lane = lanes[i % lanes.length];
    });
  }

  raceProps: RaceProps | null = null;
  addRaceProps(race: Race): RaceProps {
    this.raceProps = new RaceProps(this.route, race, this.opts.ultra ? 1.7 : 1);
    this.opts.ultra?.mod.modernize(this.raceProps.group);
    this.world.scene.add(this.raceProps.group);
    return this.raceProps;
  }

  addChasePack(): ChasePack {
    if (!this.pack) {
      this.pack = new ChasePack(this.route, 8, this.world.critterStyle());
      this.world.scene.add(this.pack.group);
    }
    return this.pack;
  }

  /** Live-apply video settings (scenery level only changes on the next ride). */
  applyVideo(v: VideoSettings) {
    this.video = { ...v };
    const fog = this.world.scene.fog;
    if (fog instanceof THREE.Fog) {
      fog.far = v.viewDistance;
      fog.near = Math.min(250, v.viewDistance * 0.15);
    }
    this.camera.fov = v.fov;
    this.resScale = 1;
    this.pace = { sum: 0, n: 0, good: 0, ceiling: 1 };
    this.canvas.style.imageRendering = v.pixelated ? 'pixelated' : 'auto';
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    let ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (this.video.renderHeight) ratio = Math.min(ratio, this.video.renderHeight / h);
    ratio *= this.resScale;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Dynamic resolution: 1 = the chosen render height, lower when the phone can't keep up. */
  private resScale = 1;
  private pace = { sum: 0, n: 0, good: 0, ceiling: 1 };

  /** Feed real frame times (ms). Sheds pixels before it drops frames; climbs back when there's headroom. */
  adaptResolution(frameMs: number) {
    if (!this.video.adaptive || frameMs > 250) return;
    const p = this.pace;
    p.sum += frameMs;
    if (++p.n < 60) return;
    const avg = p.sum / p.n;
    p.sum = p.n = 0;
    const cap = this.video.fpsCap;
    const goal = cap && cap < 60 ? 1000 / cap : 1000 / 50;
    if (avg > goal * 1.12 && this.resScale > 0.6) {
      p.ceiling = Math.max(0.6, this.resScale * 0.94); // this size was too much; don't bounce straight back
      this.resScale = Math.max(0.6, this.resScale * 0.86);
      p.good = 0;
      this.resize();
    } else if (avg < goal * 0.97 || (cap && cap < 60 && avg < goal * 1.05)) {
      if (++p.good >= 8 && this.resScale < p.ceiling) {
        this.resScale = Math.min(p.ceiling, this.resScale * 1.08);
        p.good = 0;
        this.resize();
      } else if (p.good >= 60) p.ceiling = 1; // long calm spell: allow another try
    } else p.good = 0;
  }

  /**
   * Advance simulation.
   * @param dt seconds
   * @param power player's power in watts
   * @param cadence player's cadence in rpm
   * @param legs how fast to draw the legs turning, rpm
   */
  update(dt: number, power: number, cadence: number, t: number, legs = cadence) {
    const p = this.player;
    p.power = power;
    p.cadence = legs;

    // Draft: being 0.5–10 m behind another rider cuts aero drag by up to ~30%.
    // One list per frame, not one per rider per step.
    const everyone = [this.player, ...this.bots, ...this.peers.values()];
    const draftFor = (r: RiderState) => {
      let best = 0;
      for (const o of everyone) {
        if (o.here === false) continue;
        if (o === r) continue;
        const gap = this.gap(o.distance, r.distance);
        if (gap > 0.5 && gap < 10) best = Math.max(best, 1 - (gap - 0.5) / 9.5);
      }
      return best;
    };

    if (p.speed < 0.05) this.stoppedHold = true;
    else if (power >= 1 || cadence >= 1) this.stoppedHold = false;
    this.time = t;
    const steps = this.hold ? 0 : Math.max(1, Math.ceil(dt / 0.05));
    if (this.hold) for (const r of [p, ...this.bots]) r.speed = 0;
    const h = dt / Math.max(1, steps);
    for (let s = 0; s < steps; s++) {
      p.drafting = draftFor(p);
      const grade = this.route.gradeAt(p.distance);
      p.speed = stepSpeed(p.speed, power * p.powerMult + p.powerAdd, grade, h, this.params, 1 - 0.3 * p.drafting, this.inertia);
      // Standing still without pedalling: hold the brakes so the rider doesn't
      // roll away downhill on their own (coasting once moving still works).
      if (power < 1 && cadence < 1 && p.speed < 0.6 && this.stoppedHold) p.speed = 0;
      p.distance += p.speed * h;

      for (const b of this.bots) {
        b.drafting = draftFor(b);
        const g = this.route.gradeAt(b.distance);
        // Bots push a bit harder uphill and ease off downhill, like humans.
        const surge = 1 + 0.06 * Math.sin(t * 0.05 + b.phase);
        b.power = Math.max(0, b.basePower * surge * (1 + Math.max(-0.6, Math.min(0.25, g * 0.04))) * b.powerMult + b.powerAdd);
        b.speed = stepSpeed(b.speed, b.power, g, h, this.baseParams, 1 - 0.3 * b.drafting, this.inertia);
        b.distance += b.speed * h;
        b.cadence = b.power > 20 ? 85 + Math.sin(t * 0.3 + b.phase) * 5 : 0;
      }
    }

    this.movePeers(dt);
    for (const r of everyone) this.placeRider(r, dt);
    for (const ev of this.world.update(dt, t, p.model.root.position)) {
      this.events.push(ev);
      const { x, y, z } = ev.at;
      this.fx.emit('heart', x, y, z, { n: 9, color: ['#ff5c8a', '#ff8fb0', '#ff3b6b'], size: 0.42, life: 1.5, v: [0, 1.7, 0], spread: 1.1, scatter: 0.5, gravity: 0.3 });
      this.fx.emit('star', x, y, z, { n: 8, color: ['#ffe14a', '#fff3b0'], size: 0.26, life: 1, v: [0, 2.4, 0], spread: 2.4, gravity: 3 });
    }
    this.boostTrails(dt);
    this.updateCamera(dt);
    this.fx.update(dt, this.renderer.domElement.height);
  }

  /** Where a sound comes from, seen from the camera: left/right and how loud. */
  hear(at: { x: number; z: number }, range = 40): { pan: number; vol: number } {
    const e = this.camera.matrixWorld.elements;
    const dx = at.x - this.camera.position.x;
    const dz = at.z - this.camera.position.z;
    const d = Math.hypot(dx, dz) || 1;
    return { pan: ((dx * e[0] + dz * e[2]) / d) * 0.8, vol: Math.max(0, 1 - d / range) ** 1.5 };
  }

  /** The stampede: dust under every landing, and a camera that feels it. Returns the footfalls. */
  updatePack(dt: number, front: number, speed: number, visible: boolean, caught: boolean) {
    const pack = this.pack;
    if (!pack) return [];
    pack.update(dt, front, speed, visible, { distance: this.player.distance, lane: this.player.lane, caught });
    const dust = this.world.theme.road === 'dirt' ? ['#d9bd8c', '#c9a873', '#e6d2a8'] : ['#c9c4ba', '#b5b0a6'];
    for (const l of pack.landings) {
      this.fx.emit('puff', l.at.x, l.at.y + 0.1, l.at.z, { n: 2, color: dust, size: 0.55, grow: 2.8, life: 0.75, v: [0, 0.6, 0], spread: 0.7, scatter: 0.25, alpha: 0.45 });
      if (caught && Math.random() < 0.3) this.fx.emit('heart', l.at.x, l.at.y + 1.6, l.at.z, { color: ['#ff5c8a', '#ff8fb0'], size: 0.35, life: 1.1, v: [0, 1.3, 0], spread: 0.4 });
    }
    const gap = this.player.distance - front;
    if (visible && !caught && speed > 2) this.shake = Math.max(this.shake, 0.32 * Math.max(0, 1 - gap / 16));
    return pack.landings;
  }

  private boostTrails(dt: number) {
    for (const r of [this.player, ...this.bots]) {
      if (r.powerAdd <= 0 || r.speed < 1) continue;
      const m = r.model.root;
      const hd = m.rotation.y;
      const [sx, sz] = [Math.sin(hd), Math.cos(hd)];
      if (Math.random() > dt * 60) continue;
      const [x, y, z] = [m.position.x - sx * 0.85, m.position.y + 0.38, m.position.z - sz * 0.85];
      this.fx.emit('spark', x, y, z, { color: ['#ff8a00', '#ffc21a', '#29c8ff'], size: 0.45, life: 0.7, v: [0, 0.8, 0], spread: 1.6 });
    }
  }

  /** Signed gap in metres from b to a along the loop (positive = a ahead). */
  gap(a: number, b: number): number {
    const L = this.route.length;
    let d = (a - b) % L;
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    return d;
  }

  private placeRider(r: RiderState, dt: number) {
    const route = this.route;
    const pt = route.pointAt(r.distance, this.tmp);
    const hd = route.headingAt(r.distance);
    const rx = Math.cos(hd);
    const rz = -Math.sin(hd);
    r.model.root.position.set(pt.x + rx * r.lane, pt.y + 0.05, pt.z + rz * r.lane);
    r.model.root.rotation.set(0, 0, 0);
    r.model.root.rotation.order = 'YXZ';
    r.model.root.rotation.y = hd;
    r.model.root.rotation.x = -Math.atan(route.gradeAt(r.distance) / 100);
    if (this.eyes(r)) {
      // Tipped up a little, so the bars clear the panels along the bottom of the screen.
      r.model.root.rotation.x -= EYE.tip;
      r.model.root.position.y += Math.sin(EYE.tip) * 0.5;
    }
    this.perform(r, dt);
    // A seed spins the bike right round twice with a big hop; slime makes the tail slide.
    if (r.wobble <= 0) r.stun = 0;
    else {
      if (!r.stun || r.wobble > r.stun) r.stun = r.wobble;
      const k = 1 - r.wobble / r.stun;
      const o = r.model.root;
      if (r.stun > 1.8) {
        const s = Math.min(1, k / 0.6);
        if (!this.calm && !this.eyes(r)) o.rotation.y += (1 - (1 - s) ** 2.2) * Math.PI * 4;
        // Two bounces, the second one smaller.
        o.position.y += k < 0.38 ? Math.sin((k / 0.38) * Math.PI) * 0.95 : k < 0.58 ? Math.sin(((k - 0.38) / 0.2) * Math.PI) * 0.25 : 0;
        o.rotation.z = Math.sin(k * 26) * 0.42 * (1 - k);
      } else {
        const swing = Math.sin(k * 15) * (1 - k);
        o.rotation.y += swing * 0.75;
        o.rotation.z = -swing * 0.42;
      }
    }
    r.model.update(dt, r.cadence, r.speed);
  }

  /** Are we looking through this rider's eyes? Then the bike must not swing round the camera. */
  private eyes(r: RiderState) {
    return r.isPlayer && this.cameraMode === 'first';
  }

  /** Bike tricks for item moments: wheelie, lunge, tail flick, hop. */
  private perform(r: RiderState, dt: number) {
    const a = r.act;
    if (!a) return;
    a.age += dt;
    const o = r.model.root;
    /** Smooth bump from 0 up to 1 and back over `len` seconds. */
    const bump = (len: number, from = 0) => (a.age > from && a.age < from + len ? Math.sin(((a.age - from) / len) * Math.PI) : 0);
    /** Lift the front (positive) or back wheel, turning about the one on the road. */
    const lift = (angle: number) => {
      o.rotation.x -= angle;
      o.position.y += Math.sin(Math.abs(angle)) * 0.51;
    };
    const small = this.eyes(r) ? 0.2 : this.calm ? 0.35 : 1;
    let done = 1;
    switch (a.kind) {
      case 'launch': // dip, big wheelie, slam down
        done = 1.5;
        lift((bump(1.1, 0.12) ** 0.7 * 0.62 - bump(0.22, 1.2) * 0.12) * small);
        o.rotation.z += Math.sin(a.age * 9) * 0.06 * bump(1.2);
        break;
      case 'throw': // wind up, then lunge
        done = 0.75;
        lift((bump(0.25) * 0.2 - bump(0.45, 0.2) * 0.34) * small);
        o.rotation.z -= bump(0.6) * 0.2;
        break;
      case 'flick': // tail out
        done = 0.8;
        o.rotation.y += (bump(0.4) - bump(0.4, 0.35) * 0.6) * 0.55 * small;
        o.rotation.z += bump(0.7) * 0.24;
        break;
      case 'pop': // bunny hop
        done = 0.6;
        o.position.y += bump(0.5) * 0.5 * small;
        o.rotation.x -= (bump(0.25) - bump(0.25, 0.25)) * 0.28 * small;
        break;
      case 'cheer': // victory wheelies, weaving
        done = 3.6;
        lift((bump(1.5, 0.1) + bump(1.5, 1.8)) * 0.55 * small);
        o.rotation.z += Math.sin(a.age * 6) * 0.16 * bump(3.6);
        break;
    }
    if (a.age >= done) r.act = undefined;
  }

  private updateCamera(dt: number) {
    const p = this.player;
    const route = this.route;
    const pp = p.model.root.position;
    const desired = this.camDesired;
    const look = this.camAim;
    const hd = route.headingAt(p.distance);
    const rx = Math.cos(hd);
    const rz = -Math.sin(hd);
    const ahead = route.pointAt(p.distance + 12);
    this.pullback += (this.pullbackTarget - this.pullback) * (1 - Math.exp(-dt * 1.5));
    const pb = this.pullback;
    p.model.setFirstPerson(this.cameraMode === 'first');
    switch (this.cameraMode) {
      case 'chase': {
        // In Critter Chase the camera rises and drops back to show the herd.
        const b = route.pointAt(p.distance - 5.5 - 10 * pb);
        desired.set(b.x + rx * p.lane, Math.max(b.y, pp.y) + 2.1 + 3.4 * pb, b.z + rz * p.lane);
        look.set(ahead.x + rx * p.lane * 0.5, ahead.y + 0.8 - 1.2 * pb, ahead.z + rz * p.lane * 0.5);
        break;
      }
      case 'far': {
        const b = route.pointAt(p.distance - 16);
        desired.set(b.x + rx * p.lane, Math.max(b.y, pp.y) + 6, b.z + rz * p.lane);
        look.set(pp.x, pp.y + 1, pp.z);
        break;
      }
      case 'side': {
        desired.set(pp.x + rx * 5, pp.y + 1.3, pp.z + rz * 5);
        look.set(pp.x, pp.y + 0.9, pp.z);
        break;
      }
      case 'first': {
        // From the saddle, a little further back than real eyes so the bars show.
        p.model.root.updateMatrixWorld();
        desired.set(0, EYE.y, EYE.z).applyMatrix4(p.model.root.matrixWorld);
        look.set(ahead.x + rx * p.lane, ahead.y + EYE.y, ahead.z + rz * p.lane);
        break;
      }
    }
    if (!this.camInit) {
      this.camPos.copy(desired);
      this.camLook.copy(look);
      this.camInit = true;
    }
    const k = this.cameraMode === 'first' ? 1 : 1 - Math.exp(-dt * 4);
    this.camPos.lerp(desired, k);
    this.camLook.lerp(look, this.cameraMode === 'first' ? 1 : 1 - Math.exp(-dt * 6));
    // Never let the chase camera dip below the terrain.
    const ground = this.world.terrainHeight(this.camPos.x, this.camPos.z) + 0.8;
    if (this.camPos.y < ground) this.camPos.y = ground;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    if (this.cameraMode === 'first') this.camera.rotateX(-THREE.MathUtils.degToRad(Math.max(0, EYE.floor - this.camera.fov / 2)));
    this.shake *= Math.exp(-dt * 4);
    if (this.shake > 0.005 && !this.calm) {
      const a = this.shake * 0.035;
      this.camera.rotateX(Math.sin(this.time * 61) * a);
      this.camera.rotateY(Math.sin(this.time * 47 + 1) * a);
      this.camera.rotateZ(Math.sin(this.time * 53 + 2) * a);
    }
    // Turbo widens the view, which reads as speed.
    this.kick += ((p.powerAdd > 0 && !this.calm ? 1 : 0) - this.kick) * (1 - Math.exp(-dt * (p.powerAdd > 0 ? 7 : 2.5)));
    const fov = this.video.fov + 13 * this.kick;
    if (Math.abs(this.camera.fov - fov) > 0.02) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    // Keep sky + sun centred on the camera.
    const sky = this.world.scene.getObjectByName('sky');
    if (sky) sky.position.copy(this.camPos);
    this.camera.updateMatrixWorld();
    this.world.updateView(this.camera, p.distance, this.video.viewDistance);
  }

  render() {
    const t0 = performance.now();
    if (this.ultra) {
      if (this.resScale < 0.7) this.ultra.economy = (this.world as Ultra.UltraWorld).economy = true;
      const eye = this.camera.position;
      for (const b of this.bots) b.model.setDetail?.(b.model.root.position.distanceToSquared(eye) < 81);
      for (const b of this.peers.values()) b.model.setDetail?.(b.model.root.position.distanceToSquared(eye) < 81);
      this.ultra.render(this.camera, this.player.model.root.position);
    } else this.renderer.render(this.world.scene, this.camera);
    this.frameTimes.push(performance.now() - t0);
    if (this.frameTimes.length > 60) this.frameTimes.shift();
  }

  stats() {
    const info = this.renderer.info.render;
    return { calls: info.calls, triangles: info.triangles, height: this.renderer.domElement.height };
  }

  /** Riders sorted by position relative to the player (for the HUD list). */
  standings(): { name: string; gap: number; isPlayer: boolean; power: number }[] {
    return [this.player, ...this.bots, ...[...this.peers.values()].filter((p) => p.here)]
      .map((r) => ({ name: r.name, gap: this.gap(r.distance, this.player.distance), isPlayer: r.isPlayer, power: r.power }))
      .sort((a, b) => b.gap - a.gap);
  }

  dispose() {
    for (const r of [this.player, ...this.bots, ...this.peers.values()]) r.model.dispose();
    this.pack?.dispose();
    this.fx.dispose();
    this.raceProps?.dispose();
    this.world.dispose();
    this.ultra?.dispose();
    if (this.opts.ultra) this.opts.ultra.mod.releaseGpu(this.opts.ultra.pack);
    this.renderer.dispose();
  }
}
