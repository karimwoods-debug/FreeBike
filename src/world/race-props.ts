import * as THREE from 'three';
import type { Route } from './route';
import { RACE, type Race, type RaceEvent } from '../sim/race';
import type { Effects } from './effects';
import type { RiderState } from '../game';

/**
 * Item Race scenery: rows of spinning item crystals across the road, seed
 * shots in flight, slime puddles, shield bubbles and a chequered finish
 * banner. Everything is instanced (5 extra draw calls in total); bursts and
 * trails go through the shared Effects.
 */
const BOX_LANES = [-2.6, 0, 2.6];
const MAX_SHOTS = 24;
const MAX_SLICKS = 32;

export class RaceProps {
  readonly group = new THREE.Group();
  private boxes: THREE.InstancedMesh;
  private shots: THREE.InstancedMesh;
  private slicks: THREE.InstancedMesh;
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

  constructor(
    private route: Route,
    private race: Race,
  ) {
    // Item crystals: faceted, rainbow-tinted, a little see-through.
    const boxGeo = new THREE.OctahedronGeometry(0.9, 0);
    const boxMat = new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#553366', transparent: true, opacity: 0.88, flatShading: true });
    const n = race.boxes.length * BOX_LANES.length;
    this.boxes = new THREE.InstancedMesh(boxGeo, boxMat, Math.max(1, n));
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) this.boxes.setColorAt(i, c.setHSL((i * 0.13) % 1, 0.85, 0.6));
    this.popped = race.boxes.map(() => -99);

    const shotGeo = new THREE.IcosahedronGeometry(0.28, 0);
    const shotMat = new THREE.MeshBasicMaterial({ color: '#ff9a2a' });
    this.shots = new THREE.InstancedMesh(shotGeo, shotMat, MAX_SHOTS);

    const slickGeo = new THREE.CircleGeometry(1.5, 10);
    slickGeo.rotateX(-Math.PI / 2);
    const slickMat = new THREE.MeshLambertMaterial({ color: '#9b4dca', emissive: '#3a1050', transparent: true, opacity: 0.85 });
    this.slicks = new THREE.InstancedMesh(slickGeo, slickMat, MAX_SLICKS);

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

    for (const mesh of [this.boxes, this.shots, this.slicks, this.shields]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.disposables.push(boxGeo, boxMat, shotGeo, shotMat, slickGeo, slickMat, shieldGeo, shieldMat);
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
    switch (ev.type) {
      case 'pickup':
        fx.emit('spark', x, y + 1.4, z, { n: 14, color: RAINBOW, size: 0.5, life: 0.7, v: along(0.9, 1.5), spread: 3.4, gravity: 5 });
        fx.emit('star', x, y + 1.4, z, { n: 10, color: RAINBOW, size: 0.26, life: 0.9, v: along(0.9, 2), spread: 3, gravity: 6 });
        break;
      case 'use':
        if (ev.item === 'boost') fx.emit('puff', x - sx * 0.7, y + 0.4, z - sz * 0.7, { n: 12, color: ['#ffd23a', '#ff8a1f', '#ffffff'], size: 0.6, grow: 2.2, life: 0.5, v: along(0.3, 0.8), spread: 1.8 });
        else if (ev.item === 'shot') fx.emit('puff', x + sx, y + 1, z + sz, { n: 7, color: ['#ffffff', '#ffd9a0'], size: 0.4, grow: 2.4, life: 0.4, v: along(1.1, 0.5), spread: 1.2, alpha: 0.7 });
        else if (ev.item === 'shield') fx.emit('drop', x, y + 1, z, { n: 14, color: ['#9fe8ff', '#d6f6ff'], size: 0.2, life: 0.8, v: along(1, 1), spread: 1.6, scatter: 0.8 });
        else fx.emit('drop', x - sx * 1.5, y + 0.3, z - sz * 1.5, { n: 16, color: ['#b060e8', '#8a3cc4', '#d49aff'], size: 0.24, life: 0.8, v: [0, 2.4, 0], spread: 1.8, gravity: 9 });
        break;
      case 'hit':
        if (ev.blocked) fx.emit('drop', x, y + 1, z, { n: 26, color: ['#9fe8ff', '#ffffff', '#d3b8ff'], size: 0.22, life: 0.8, v: along(0.9, 1.2), spread: 3.2, scatter: 0.9, gravity: 4 });
        else if (ev.item === 'slick') fx.emit('drop', x, y + 0.2, z, { n: 24, color: ['#b060e8', '#8a3cc4', '#d49aff'], size: 0.24, life: 0.8, v: along(0.7, 2.6), spread: 2.4, gravity: 9 });
        else {
          fx.emit('spark', x, y + 1, z, { n: 14, color: ['#fff3b0', '#ffb13a'], size: 0.7, life: 0.45, v: along(0.6, 1), spread: 5 });
          fx.emit('puff', x, y + 0.8, z, { n: 9, color: ['#ffe2b8', '#e0a35c', '#ffffff'], size: 0.7, grow: 2.6, life: 0.7, v: along(0.5, 0.8), spread: 1.8, alpha: 0.7 });
          fx.emit('star', x, y + 1.4, z, { n: 9, color: ['#ffe14a', '#fff3b0'], size: 0.34, life: 1, v: along(0.6, 3), spread: 2.8, gravity: 7 });
        }
        break;
      case 'finish':
        for (const side of [-3.6, 0, 3.6]) fx.emit('confetti', x + sz * side + sx * 5, y + 4.2, z - sx * side + sz * 5, { n: 34, color: RAINBOW, size: 0.2, life: 3, v: along(0.25, 2.4), spread: 3, gravity: 2.4, scatter: 0.8 });
        break;
    }
  }

  /** Trails and twinkles that go on for as long as their cause does. */
  private trails(t: number, dt: number, riders: RiderState[], fx: Effects) {
    const often = (perSecond: number) => Math.random() < dt * perSecond;
    for (const sh of this.race.shots) {
      this.place(sh.d - 0.4, sh.lane, 1.1);
      if (often(50)) fx.emit('puff', this.p.x, this.p.y, this.p.z, { color: ['#ffb13a', '#ff7a1f', '#fff0b0'], size: 0.5, grow: 0.2, life: 0.4, spread: 0.3, alpha: 0.85 });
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
    // Boxes: spin and bob; the row the player just rode through pops and respawns.
    race.boxes.forEach((d, row) => {
      if (player && player.nextBox > row && this.popped[row] < 0 && player.rider.distance - d < 30) this.popped[row] = t;
      const since = t - this.popped[row];
      const scale = since < 0.25 ? 1 - since / 0.25 : since < 2 ? 0 : Math.min(1, (since - 2) / 0.4);
      if (since > 2.4 && this.popped[row] >= 0 && player && player.rider.distance - d > 30) this.popped[row] = -99;
      BOX_LANES.forEach((lane, k) => {
        const hd = this.place(d, lane, 1.5 + Math.sin(t * 2 + row + k) * 0.2);
        this.e.set(0.3, hd + t * 1.8 + k, 0);
        this.q.setFromEuler(this.e);
        const sc = (since < 0.25 ? 1 + since * 2 : 1) * scale;
        this.s.set(sc, sc, sc);
        this.m.compose(this.p, this.q, this.s);
        this.boxes.setMatrixAt(row * BOX_LANES.length + k, this.m);
      });
    });
    this.boxes.instanceMatrix.needsUpdate = true;

    this.shots.count = Math.min(MAX_SHOTS, race.shots.length);
    for (let i = 0; i < this.shots.count; i++) {
      const sh = race.shots[i];
      this.place(sh.d, sh.lane, 1.0 + Math.abs(Math.sin(t * 9 + i)) * 0.25);
      this.q.setFromEuler(this.e.set(t * 12, t * 9, 0));
      this.s.setScalar(1.15 + Math.sin(t * 25 + i) * 0.15);
      this.m.compose(this.p, this.q, this.s);
      this.shots.setMatrixAt(i, this.m);
    }
    this.shots.instanceMatrix.needsUpdate = true;

    this.slicks.count = Math.min(MAX_SLICKS, race.slicks.length);
    for (let i = 0; i < this.slicks.count; i++) {
      const sl = race.slicks[i];
      const hd = this.place(sl.d, sl.lane * 0.3, 0.1);
      this.q.setFromEuler(this.e.set(0, hd, 0));
      // Splashes out, overshoots, then keeps quivering.
      const age = RACE.slickLife - sl.life;
      const wob = (1 - Math.exp(-age * 5) * Math.cos(age * 13)) * (1 + Math.sin(t * 3 + i) * 0.06);
      this.s.set(1.6 * wob, 1, wob);
      this.m.compose(this.p, this.q, this.s);
      this.slicks.setMatrixAt(i, this.m);
    }
    this.slicks.instanceMatrix.needsUpdate = true;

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

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
