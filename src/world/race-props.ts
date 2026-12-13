import * as THREE from 'three';
import type { Route } from './route';
import type { Race } from '../sim/race';
import type { RiderState } from '../game';

/**
 * Item Race scenery: rows of spinning item crystals across the road, seed
 * shots in flight, slime puddles, shield bubbles and a chequered finish
 * banner. Everything is instanced (5 extra draw calls in total).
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

    const shieldGeo = new THREE.IcosahedronGeometry(1.15, 1);
    const shieldMat = new THREE.MeshBasicMaterial({ color: '#7fdcff', transparent: true, opacity: 0.3, depthWrite: false });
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

  update(t: number, riders: RiderState[]) {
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
      this.s.setScalar(1);
      this.m.compose(this.p, this.q, this.s);
      this.shots.setMatrixAt(i, this.m);
    }
    this.shots.instanceMatrix.needsUpdate = true;

    this.slicks.count = Math.min(MAX_SLICKS, race.slicks.length);
    for (let i = 0; i < this.slicks.count; i++) {
      const sl = race.slicks[i];
      const hd = this.place(sl.d, sl.lane * 0.3, 0.1);
      this.q.setFromEuler(this.e.set(0, hd, 0));
      const wob = 1 + Math.sin(t * 3 + i) * 0.06;
      this.s.set(1.6 * wob, 1, wob);
      this.m.compose(this.p, this.q, this.s);
      this.slicks.setMatrixAt(i, this.m);
    }
    this.slicks.instanceMatrix.needsUpdate = true;

    let n = 0;
    race.states.forEach((st, i) => {
      if (st.shieldT <= 0 || n >= 8) return;
      const pos = riders[i]?.model.root.position;
      if (!pos) return;
      this.p.set(pos.x, pos.y + 1.0, pos.z);
      this.q.identity();
      const pulse = 1 + Math.sin(t * 6) * 0.04;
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
