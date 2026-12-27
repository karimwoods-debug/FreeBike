import * as THREE from 'three';
import type { Route } from './route';
import { RACE, type Race, type RaceEvent } from '../sim/race';
import type { Effects } from './effects';
import { LOOK, racePools } from './race-vfx';
import type { RiderState } from '../game';

/**
 * Item Race scenery: rows of crystals in columns of light, burning seeds with
 * a lock-on marker, bubbling slime, shield bubbles, turbo flames and a
 * chequered finish banner. Everything is instanced; bursts and trails of
 * particles go through the shared Effects.
 */
const BOX_LANES = [-2.6, 0, 2.6];
/** Crystals show from this far ahead, metres. */
const BOX_SIGHT = 420;

/** An expanding ring or a flash, carried along with whoever caused it. */
interface Wave {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  hd: number;
  age: number; life: number; size: number;
  color: string;
  look: number;
  flat: boolean;
  slope: number;
}
interface Shard {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  floor: number; age: number; size: number; hue: number; spin: number;
}
/** A patch of burning tyre track. */
interface Burn { x: number; y: number; z: number; hd: number; slope: number; age: number; seed: number }

export class RaceProps {
  readonly group = new THREE.Group();
  private pools: ReturnType<typeof racePools>;
  private shields: THREE.InstancedMesh;
  private disposables: { dispose(): void }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private tmp = { x: 0, y: 0, z: 0 };
  private clock = { value: 0 };
  /** When each rider's bubble appeared. */
  private shieldAt: number[] = [];
  /** Time each box row was last ridden through by the player. */
  private popped: number[];

  private c = new THREE.Color();
  /** Tilt of the road where things are being placed, radians. */
  private slope = 0;
  private waves: Wave[] = [];
  private shards: Shard[] = [];
  private burns: Burn[] = [];
  /** Metres each rider had ridden at their last patch of fire. */
  private burnAt: number[] = [];
  /** Turbo, 0 to 1 per rider, eased. */
  private heat: number[] = [];
  private streaks = Array.from({ length: 30 }, () => ({ x: 0, y: 0, z: -99, len: 1 }));

  /** `gain` lifts glowing colours for the Ultra preset's brighter light. */
  constructor(
    private route: Route,
    private race: Race,
    gain = 1,
  ) {
    this.pools = racePools(this.clock, gain);
    for (const p of Object.values(this.pools)) {
      this.group.add(p.mesh);
      this.disposables.push(p);
    }
    this.popped = race.boxes.map(() => -99);

    // Soap bubble: clear in the middle, rainbow at the edge.
    const shieldGeo = new THREE.IcosahedronGeometry(1.15, 5);
    const shieldMat = new THREE.ShaderMaterial({
      uniforms: { uT: this.clock },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `uniform float uT; varying vec3 vN, vV, vP;
        void main() {
          vP = position;
          vec3 q = position * ( 1.0 + 0.035 * sin( position.y * 5.0 + uT * 7.0 ) + 0.025 * sin( position.x * 6.0 - uT * 5.0 ) );
          vec4 p = modelViewMatrix * instanceMatrix * vec4( q, 1.0 );
          vN = normalize( mat3( modelViewMatrix ) * mat3( instanceMatrix ) * normal ); vV = normalize( - p.xyz );
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `uniform float uT; varying vec3 vN, vV, vP;
        void main() {
          float f = 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) );
          vec3 film = 0.6 + 0.4 * cos( 6.2831 * ( f * 1.3 + vP.y * 0.35 + uT * 0.15 + vec3( 0.0, 0.33, 0.67 ) ) );
          float shine = smoothstep( 0.93, 0.99, dot( normalize( vN ), normalize( vec3( -0.4, 0.75, 0.55 ) ) ) );
          gl_FragColor = vec4( mix( vec3( 0.45, 0.85, 1.0 ), film, 0.55 ) * 1.25 + shine, 0.1 + 0.75 * pow( f, 2.2 ) + shine * 0.8 );
          #include <colorspace_fragment>
        }`,
    });
    this.shields = new THREE.InstancedMesh(shieldGeo, shieldMat, 8);

    this.shields.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shields.frustumCulled = false;
    this.group.add(this.shields);
    this.disposables.push(shieldGeo, shieldMat, this.shields);
    this.group.add(this.finishBanner());
  }

  private finishBanner(): THREE.Group {
    const g = new THREE.Group();
    const d = this.race.distance;
    const pt = this.route.pointAt(d);
    const hd = this.route.headingAt(d);
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 16;
    const ctx = cv.getContext('2d')!;
    for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) {
      ctx.fillStyle = (x + y) % 2 ? '#111' : '#fff';
      ctx.fillRect(x * 8, y * 8, 8, 8);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    const bannerMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.1), bannerMat);
    banner.position.y = 4.2;
    const poleMat = new THREE.MeshLambertMaterial({ color: '#dddddd' });
    const poleGeo = new THREE.CylinderGeometry(0.12, 0.12, 4.8, 6);
    for (const x of [-4.5, 4.5]) {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(x, 2.4, 0);
      g.add(pole);
    }
    // A chequered stripe on the road.
    const line = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 1), new THREE.MeshBasicMaterial({ map: tex }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.08;
    g.add(banner, line);
    g.position.set(pt.x, pt.y, pt.z);
    // Local +Z points along the road, so the banner (in the XY plane) spans it.
    g.rotation.y = hd;
    this.disposables.push(tex, bannerMat, banner.geometry, poleMat, poleGeo, line.geometry, line.material as THREE.Material);
    return g;
  }

  private place(d: number, lane: number, y: number) {
    const pt = this.route.pointAt(d, this.tmp);
    const hd = this.route.headingAt(d);
    this.slope = Math.atan(this.route.gradeAt(d) / 100);
    this.p.set(pt.x + Math.cos(hd) * lane, pt.y + y, pt.z - Math.sin(hd) * lane);
    return hd;
  }

  /** Bursts for something that just happened. */
  onEvent(ev: RaceEvent, riders: RiderState[], fx: Effects) {
    if (!('who' in ev)) return;
    const o = riders[ev.who]?.model.root;
    if (!o) return;
    const { x, y, z } = o.position;
    const hd = this.route.headingAt(riders[ev.who].distance);
    const speed = riders[ev.who].speed;
    const [sx, sz] = [Math.sin(hd), Math.cos(hd)];
    /** Keep up with the rider for a while. */
    const along = (k: number, up: number): [number, number, number] => [sx * speed * k, up, sz * speed * k];
    const RAINBOW = ['#ff5c7a', '#ffb13a', '#fff05c', '#5cf08a', '#5cc8ff', '#c07aff'];
    const slope = Math.atan(this.route.gradeAt(riders[ev.who].distance) / 100);
    const wave = (size: number, life: number, color: string, look = LOOK.ring, flat = false, up = 1, k = 0.9) =>
      this.waves.push({ x, y: y + (flat ? 0.1 : up), z, vx: sx * speed * k, vy: Math.tan(slope) * speed * k, vz: sz * speed * k, hd, age: 0, life, size, color, look, flat, slope });
    const act = (kind: NonNullable<RiderState['act']>['kind']) => (riders[ev.who].act = { kind, age: 0 });
    switch (ev.type) {
      case 'pickup':
        act('pop');
        wave(2.6, 0.45, '#ffb8ff');
        wave(2.2, 0.2, '#ffffff', LOOK.glow);
        for (let i = 0; i < (riders[ev.who].isPlayer ? 22 : 9); i++) {
          if (this.shards.length >= 70) this.shards.shift();
          const [a, out] = [Math.random() * Math.PI * 2, 1.5 + Math.random() * 3.5];
          this.shards.push({ x, y: y + 1.3, z, vx: sx * speed * 1.05 + Math.sin(a) * out, vy: 2 + Math.random() * 3.5, vz: sz * speed * 1.05 + Math.cos(a) * out, floor: y + 0.06, age: 0, size: 0.09 + Math.random() * 0.13, hue: Math.random(), spin: 6 + Math.random() * 14 });
        }
        fx.emit('spark', x, y + 1.4, z, { n: 14, color: RAINBOW, size: 0.5, life: 0.7, v: along(0.9, 1.5), spread: 3.4, gravity: 5 });
        fx.emit('star', x, y + 1.4, z, { n: 10, color: RAINBOW, size: 0.26, life: 0.9, v: along(0.9, 2), spread: 3, gravity: 6 });
        break;
      case 'use':
        act(ev.item === 'boost' ? 'launch' : ev.item === 'shot' ? 'throw' : ev.item === 'slick' ? 'flick' : 'pop');
        if (ev.item === 'boost') {
          wave(4.2, 0.5, '#ff8a1f', LOOK.ring, true, 0, 0.2);
          wave(2.6, 0.28, '#ffb040', LOOK.glow, false, 0.5, 0.5);
        } else if (ev.item === 'shot') wave(1.5, 0.3, '#ffa040', LOOK.ring, false, 1.1, 1.3);
        else if (ev.item === 'shield') wave(2.7, 0.5, '#6fe0ff');
        else wave(2.8, 0.5, '#b040ff', LOOK.ring, true, 0, 0);
        if (ev.item === 'boost') fx.emit('puff', x - sx * 0.7, y + 0.4, z - sz * 0.7, { n: 12, color: ['#ffd23a', '#ff8a1f', '#ffffff'], size: 0.6, grow: 2.2, life: 0.5, v: along(0.3, 0.8), spread: 1.8 });
        else if (ev.item === 'shot') fx.emit('puff', x + sx, y + 1, z + sz, { n: 7, color: ['#ffffff', '#ffd9a0'], size: 0.4, grow: 2.4, life: 0.4, v: along(1.1, 0.5), spread: 1.2, alpha: 0.7 });
        else if (ev.item === 'shield') fx.emit('drop', x, y + 1, z, { n: 14, color: ['#9fe8ff', '#d6f6ff'], size: 0.2, life: 0.8, v: along(1, 1), spread: 1.6, scatter: 0.8 });
        else fx.emit('drop', x - sx * 1.5, y + 0.3, z - sz * 1.5, { n: 16, color: ['#b060e8', '#8a3cc4', '#d49aff'], size: 0.24, life: 0.8, v: [0, 2.4, 0], spread: 1.8, gravity: 9 });
        break;
      case 'hit':
        if (ev.blocked) {
          wave(3.4, 0.45, '#8fe9ff');
          wave(2.4, 0.18, '#e8fbff', LOOK.glow);
        } else if (ev.item === 'slick') wave(3.4, 0.55, '#b040ff', LOOK.ring, true, 0, 0.3);
        else {
          wave(3.6, 0.22, '#fff0c0', LOOK.glow, false, 0.9, 0.6);
          wave(4.4, 0.5, '#ff9030', LOOK.ring, false, 0.9, 0.5);
          wave(5.5, 0.6, '#ff6020', LOOK.ring, true, 0, 0.4);
        }
        if (ev.blocked) fx.emit('drop', x, y + 1, z, { n: 26, color: ['#9fe8ff', '#ffffff', '#d3b8ff'], size: 0.22, life: 0.8, v: along(0.9, 1.2), spread: 3.2, scatter: 0.9, gravity: 4 });
        else if (ev.item === 'slick') fx.emit('drop', x, y + 0.2, z, { n: 24, color: ['#b060e8', '#8a3cc4', '#d49aff'], size: 0.24, life: 0.8, v: along(0.7, 2.6), spread: 2.4, gravity: 9 });
        else {
          fx.emit('spark', x, y + 1, z, { n: 14, color: ['#fff3b0', '#ffb13a'], size: 0.7, life: 0.45, v: along(0.6, 1), spread: 5 });
          fx.emit('puff', x, y + 0.8, z, { n: 9, color: ['#ffe2b8', '#e0a35c', '#ffffff'], size: 0.7, grow: 2.6, life: 0.7, v: along(0.5, 0.8), spread: 1.8, alpha: 0.7 });
          fx.emit('star', x, y + 1.4, z, { n: 9, color: ['#ffe14a', '#fff3b0'], size: 0.34, life: 1, v: along(0.6, 3), spread: 2.8, gravity: 7 });
        }
        break;
      case 'finish':
        act('cheer');
        wave(6, 0.9, '#fff0a0', LOOK.ring, false, 1.5);
        for (const side of [-3.6, 0, 3.6]) fx.emit('confetti', x + sz * side + sx * 5, y + 4.2, z - sx * side + sz * 5, { n: 34, color: RAINBOW, size: 0.2, life: 3, v: along(0.25, 2.4), spread: 3, gravity: 2.4, scatter: 0.8 });
        break;
    }
  }

  /** Trails and twinkles that go on for as long as their cause does. */
  private trails(t: number, dt: number, riders: RiderState[], fx: Effects) {
    const often = (perSecond: number) => Math.random() < dt * perSecond;
    for (const sh of this.race.shots) {
      this.place(sh.d - 0.4, sh.lane, 1.1);
      if (often(50)) fx.emit('puff', this.p.x, this.p.y, this.p.z, { color: ['#5a4a44', '#7a6a60'], size: 0.4, grow: 2.6, life: 0.7, spread: 0.3, alpha: 0.35 });
      if (often(20)) fx.emit('star', this.p.x, this.p.y, this.p.z, { color: '#fff3b0', size: 0.2, life: 0.5, spread: 0.9 });
    }
    this.race.states.forEach((st, i) => {
      const r = riders[i];
      if (!r || st.stunT <= 0 || st.finish !== null) return;
      // Seeing stars.
      const p = r.model.root.position;
      if (often(16)) {
        const a = t * 7;
        const hd = this.route.headingAt(r.distance);
        fx.emit('star', p.x + Math.sin(a) * 0.45, p.y + 2, p.z + Math.cos(a) * 0.45, { color: ['#ffe14a', '#ffffff'], size: 0.24, life: 0.45, v: [Math.sin(hd) * r.speed, 0, Math.cos(hd) * r.speed], spread: 0.1, scatter: 0.02 });
      }
    });
    // Crystals twinkle as you ride up to them.
    const me = riders.find((r) => r.isPlayer);
    const next = me && this.race.boxes.find((d) => d > me.distance && d < me.distance + 70);
    if (next && often(9)) {
      this.place(next, BOX_LANES[Math.floor(Math.random() * 3)], 1.5);
      fx.emit('spark', this.p.x, this.p.y, this.p.z, { color: ['#ffffff', '#ffe9ff', '#d8f6ff'], size: 0.5, life: 0.5, spread: 0.2, scatter: 0.8 });
    }
  }

  update(t: number, riders: RiderState[], fx?: Effects, dt = 0) {
    this.clock.value = t % 600;
    if (fx) this.trails(t, dt, riders, fx);
    const race = this.race;
    const player = race.states[race.playerIndex];
    const me = riders.find((r) => r.isPlayer);
    const P = this.pools;
    for (const p of Object.values(P)) p.begin();
    // Crystals: spin and bob in a column of light; the row the player just rode through pops and respawns.
    race.boxes.forEach((d, row) => {
      if (player && player.nextBox > row && this.popped[row] < 0 && player.rider.distance - d < 30) this.popped[row] = t;
      const since = t - this.popped[row];
      const back = Math.max(0, since - 2);
      const scale = since < 0.12 ? 1 - since / 0.12 : since < 2 ? 0 : 1 - Math.exp(-back * 5) * Math.cos(back * 11);
      if (since > 2.4 && this.popped[row] >= 0 && player && player.rider.distance - d > 30) this.popped[row] = -99;
      const ahead = me ? d - me.distance : 0;
      if (ahead > BOX_SIGHT || ahead < -40 || scale <= 0.01) return;
      const seen = 1 - Math.max(0, ahead / BOX_SIGHT) ** 2;
      BOX_LANES.forEach((lane, k) => {
        const hue = (row * 0.21 + k * 0.33) % 1;
        const hd = this.place(d, lane, 1.5 + Math.sin(t * 2 + row + k) * 0.2);
        const ground = this.p.y - 1.4 - Math.sin(t * 2 + row + k) * 0.2;
        this.set(hd + t * 1.8 + k, 0.12, 0, 0.85 * scale, 1.2 * scale, 0.85 * scale);
        P.crystal.add(this.m, this.c.set('#ffffff'), 1, hue);
        this.c.setHSL(hue, 1, 0.6);
        this.p.y = ground;
        this.set(0, 0, 0, 0.8, 3.4 * scale, 0.8);
        P.beam.add(this.m, this.c, 0.5 * seen, k * 3 + row);
        const beat = (t * 0.8 + k * 0.33) % 1;
        this.flat(hd, 0.5 + beat * 1.3, 0.5 + beat * 1.3);
        P.quad.add(this.m, this.c, (1 - beat) * 0.8 * seen, LOOK.ring, 0, 0, 0.6);
      });
    });

    race.shots.forEach((sh, i) => {
      const hd = this.place(sh.d, sh.lane, 1.05 + Math.sin(t * 11 + i) * 0.1);
      const y = this.p.y;
      this.set(hd, t * 14, t * 5, 0.32, 0.32, 0.32);
      P.orb.add(this.m, this.c.set('#ff5a10'), 1);
      for (const [w, len, col] of [[0.95, 3.4, '#ff4a08'], [0.5, 2, '#ffc040']] as const) {
        this.set(hd, 0, 0, w, w, len);
        P.flame.add(this.m, this.c.set(col), 1, i + w * 9, 1);
      }
      this.set(0, 0, 0, 1.5, 1.5, 1.5);
      P.quad.add(this.m, this.c.set('#ff8020'), 0.6 + Math.sin(t * 40) * 0.12, LOOK.glow, 0, 1);
      this.p.y = y - 0.95;
      this.flat(hd, 1.5, 2.4);
      P.quad.add(this.m, this.c.set('#ff7a20'), 0.7, LOOK.glow);
      // Lock-on marker, closing in with the seed.
      const prey = riders[sh.target];
      if (prey && race.states[sh.target].finish === null) {
        const near = Math.max(0, Math.min(1, 1 - (prey.distance - sh.d) / 80));
        const o = prey.model.root.position;
        this.p.set(o.x, o.y + 0.95, o.z);
        const size = 2.6 - 1.2 * near;
        this.set(0, 0, 0, size, size, size);
        P.quad.add(this.m, this.c.set(prey.isPlayer ? '#ff2a1a' : '#ffb020'), 0.75 + 0.25 * Math.sin(t * (10 + 25 * near)), LOOK.target, t * (1.5 + 5 * near), 1);
      }
    });

    race.slicks.forEach((sl, i) => {
      if (me && Math.abs(sl.d - me.distance) > 300) return;
      const hd = this.place(sl.d, sl.lane * 0.3, 0.1);
      // Splashes out, overshoots, then keeps quivering.
      const age = RACE.slickLife - sl.life;
      const wob = (1 - Math.exp(-age * 5) * Math.cos(age * 13)) * (1 + Math.sin(t * 3 + i) * 0.04) * Math.min(1, sl.life);
      this.set(hd, -this.slope, 0, 2.7 * wob, 1, 1.8 * wob);
      P.goo.add(this.m, this.c.set('#ffffff'), 1, (sl.d * 1.7) % 17);
    });

    this.turbo(t, dt, riders);
    this.debris(dt);
    for (const p of Object.values(P)) p.end();

    let n = 0;
    race.states.forEach((st, i) => {
      if (st.shieldT <= 0) this.shieldAt[i] = -1;
      if (st.shieldT <= 0 || n >= 8) return;
      if (!(this.shieldAt[i] >= 0)) this.shieldAt[i] = t;
      const pos = riders[i]?.model.root.position;
      if (!pos) return;
      this.p.set(pos.x, pos.y + 1.0, pos.z);
      this.q.identity();
      const age = t - this.shieldAt[i];
      // Blown up like a bubble; flickers when it is about to run out.
      const pulse = (1 - Math.exp(-age * 6) * Math.cos(age * 14)) * (st.shieldT < 2 ? 1 + Math.sin(t * 24) * 0.06 : 1);
      this.s.set(pulse, pulse * 1.05, pulse * 1.25);
      this.m.compose(this.p, this.q, this.s);
      this.shields.setMatrixAt(n++, this.m);
    });
    this.shields.count = n;
    this.shields.instanceMatrix.needsUpdate = true;
  }

  /** Matrix at `p`: yaw, pitch, roll, then size. */
  private set(yaw: number, pitch: number, roll: number, x: number, y: number, z: number) {
    this.m.compose(this.p, this.q.setFromEuler(this.e.set(pitch, yaw, roll)), this.s.set(x, y, z));
  }

  /** The same for a sprite lying on the road. */
  private flat(yaw: number, x: number, z: number) {
    this.set(yaw, -Math.PI / 2 - this.slope, 0, x, z, 1);
  }

  /** Jets, burning tyre tracks and rushing air for everyone on turbo. */
  private turbo(t: number, dt: number, riders: RiderState[]) {
    const P = this.pools;
    riders.forEach((r, i) => {
      const on = r.powerAdd > 0;
      this.heat[i] = (this.heat[i] ?? 0) + ((on ? 1 : 0) - (this.heat[i] ?? 0)) * (1 - Math.exp(-dt * (on ? 12 : 5)));
      const h = this.heat[i];
      if (h < 0.03) return;
      this.slope = Math.atan(this.route.gradeAt(r.distance) / 100);
      const o = r.model.root;
      const hd = this.route.headingAt(r.distance);
      const [sx, sz] = [Math.sin(hd), Math.cos(hd)];
      const surge = 1 + 0.5 * Math.max(0, 1 - (r.act?.kind === 'launch' ? r.act.age : 9) / 0.6);
      for (const side of [-1, 1]) {
        this.p.set(o.position.x - sx * 0.62 + sz * side * 0.17, o.position.y + 0.42, o.position.z - sz * 0.62 - sx * side * 0.17);
        this.set(hd + side * 0.07, 0.24, 0, 0.62 * h, 0.62 * h, 2.3 * h * surge);
        P.flame.add(this.m, this.c.set('#ff4a00'), h, i * 5 + side, 1);
        this.set(hd + side * 0.07, 0.24, 0, 0.32 * h, 0.32 * h, 1.3 * h * surge);
        P.flame.add(this.m, this.c.set('#38b6ff'), h, i * 5 + side + 2, 1);
        // The heart of the jet, which is what you see from straight behind.
        const flick = (0.62 + 0.1 * Math.sin(t * 47 + side * 2 + i)) * h * surge;
        this.p.set(this.p.x - sx * 0.35, this.p.y + 0.04, this.p.z - sz * 0.35);
        this.set(0, 0, 0, flick, flick, flick);
        P.quad.add(this.m, this.c.set('#ff5a08'), 1.5 * h, LOOK.glow, 0, 1);
        this.set(0, 0, 0, flick * 0.5, flick * 0.5, flick * 0.5);
        P.quad.add(this.m, this.c.set('#ffd060'), 1.6 * h, LOOK.glow, 0, 1);
      }
      this.p.set(o.position.x - sx * 1.1, o.position.y + 0.08, o.position.z - sz * 1.1);
      this.flat(hd, 1.6, 2.6);
      P.quad.add(this.m, this.c.set('#ff7a18'), 0.75 * h, LOOK.glow);
      if (on && dt > 0 && Math.abs(r.distance - (this.burnAt[i] ?? -99)) > 0.8) {
        this.burnAt[i] = r.distance;
        if (this.burns.length >= 80) this.burns.shift();
        this.burns.push({ x: o.position.x - sx * 0.5, y: o.position.y + 0.06, z: o.position.z - sz * 0.5, hd, slope: this.slope, age: 0, seed: Math.random() * 20 });
      }
      if (!r.isPlayer) return;
      // Air rushing past the player.
      for (const s of this.streaks) {
        s.z -= dt * 55;
        if (s.z < -7) {
          const a = Math.random() * Math.PI * 1.2 - 0.3;
          const R = 2.4 + Math.random() * 3.2;
          Object.assign(s, { x: Math.cos(a) * R, y: Math.max(0.4, 1.2 + Math.sin(a) * R * 0.8), z: 8 + Math.random() * 34, len: 2 + Math.random() * 3.5 });
        }
        this.p.set(o.position.x + sx * s.z + sz * s.x, o.position.y + s.y, o.position.z + sz * s.z - sx * s.x);
        this.set(hd, 0, 0, 0.028, 0.028, s.len);
        P.flame.add(this.m, this.c.set('#cfeaff'), 0.75 * h, 0, 0);
      }
    });
  }

  /** Rings, flashes, shards and dying fire. */
  private debris(dt: number) {
    const P = this.pools;
    this.waves = this.waves.filter((w) => (w.age += dt) < w.life);
    for (const w of this.waves) {
      const k = w.age / w.life;
      w.x += w.vx * dt;
      w.y += w.vy * dt;
      w.z += w.vz * dt;
      this.slope = w.slope;
      this.p.set(w.x, w.y, w.z);
      const size = w.size * (w.look === LOOK.glow ? 1 - k * 0.3 : 1 - (1 - k) ** 3);
      if (w.flat) this.flat(w.hd, size, size);
      else this.set(0, 0, 0, size, size, size);
      P.quad.add(this.m, this.c.set(w.color), (1 - k) ** 1.3 * 1.6, w.look, 0, w.flat ? 0 : 1, k);
    }
    this.burns = this.burns.filter((b) => (b.age += dt) < 1.5);
    for (const b of this.burns) {
      const k = b.age / 1.5;
      this.p.set(b.x, b.y, b.z);
      this.slope = b.slope;
      this.flat(b.hd, 0.46 * (1 - k * 0.6), 0.85);
      P.quad.add(this.m, this.c.set(k < 0.4 ? '#ff7a10' : '#ff3a05'), (1 - k) * 1.2, LOOK.fire, b.seed, 0, k);
    }
    this.shards = this.shards.filter((s) => (s.age += dt) < 1.6);
    for (const s of this.shards) {
      s.vy -= 11 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < s.floor) {
        s.y = s.floor;
        s.vy *= -0.45;
        s.vx *= 0.75;
        s.vz *= 0.75;
      }
      const size = s.size * Math.min(1, (1.6 - s.age) * 3);
      this.p.set(s.x, s.y, s.z);
      this.set(s.age * s.spin, s.age * s.spin * 0.7, 0, size, size * 1.7, size * 0.6);
      P.shard.add(this.m, this.c.set('#ffffff'), 1, s.hue);
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
