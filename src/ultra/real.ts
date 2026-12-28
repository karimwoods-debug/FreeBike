import * as THREE from 'three';
import type { Route } from '../world/route';
import { RealLand } from '../world/real';
import { LAND, type RealData } from '../world/real-data';
import { realSurfaces, type RealStyle } from '../world/real-materials';
import { UltraWorld, type UltraOptions } from './world';

/** A real road in the Ultra look: the same land and buildings, with textures, real light and full trees. */
export class UltraRealWorld extends UltraWorld {
  declare private real: RealLand;

  constructor(route: Route, opts: UltraOptions & { data: RealData }) {
    super(route, opts);
    // No lake: out of sight, so the mirror picture is never drawn.
    this.water.position.y = -5000;
    this.water.visible = false;
  }

  protected override buildTerrain() {
    this.terrainMat = this.groundMaterial();
    this.chunks = [];
    const t = this.pack.tex;
    const { road, solid } = realSurfaces(t as unknown as Parameters<typeof realSurfaces>[0], !!this.mood.wet);
    const city = this.route.def.real!.id === 'jakarta';
    const style: RealStyle = {
      ultra: true, ground: this.terrainMat, road, solid,
      tint(o, land, n, steep) {
        o[0] = steep * 0.8;
        o[1] = land === LAND.fields ? 1 : land === LAND.forest ? 0.1 : 0.35 + n * 0.8;
        o[2] = land === LAND.town ? (city ? 0.42 : 0.3) + n * (city ? 0.9 : 0.35) : 0;
      },
      sign: (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.5 }),
    };
    this.track(road);
    this.track(solid);
    this.real = this.track(new RealLand(this.route, (this.opts as unknown as { data: RealData }).data, style, this.noise));
    this.real.build();
    this.scene.add(this.real.group);
  }
  protected override buildRoad() {}
  protected override buildHouses() {}
  protected override buildRocks() {}
  protected override buildMountains() {}
  protected override buildMarkers() {}
  protected override buildArches() {}
  protected override buildTufts() {
    if (this.route.def.real!.id !== 'jakarta') super.buildTufts();
  }

  /** Pines grow high up only. */
  protected override piney(p: THREE.Vector3, wood: boolean) {
    return this.route.def.real!.id === 'puncak' && wood && p.y > 1050;
  }

  protected override scatter(rnd: () => number, _min: number, max: number) {
    return this.real.treeSpot(rnd, Math.min(max, 420))?.p ?? null;
  }

  override terrainHeight(x: number, z: number) {
    return this.real.height(x, z);
  }

  protected override blade(d: number, side: number, off: number) {
    const { at, back } = this.route.place(d);
    const i = Math.round(at / 2);
    const l = this.real.line;
    // Beyond the shoulder, on our side (or across the road).
    const p = this.real.beside(i, (back ? -side : side) * (l.w[i] + off - 3.4));
    const land = this.real.land(p.x, p.z);
    const k = this.real.built(p.x, p.z) || land === LAND.tea ? 0 : land === LAND.town ? 0.45 : 1;
    return { x: p.x, y: this.real.height(p.x, p.z) - 0.03, z: p.z, k };
  }

  override updateView(camera: THREE.Camera, playerDistance: number, viewDistance: number) {
    this.real.update(camera.position.x, camera.position.z, Math.min(viewDistance, 1000), performance.now() / 1000);
    super.updateView(camera, playerDistance, Math.min(viewDistance, 1200));
  }
}
