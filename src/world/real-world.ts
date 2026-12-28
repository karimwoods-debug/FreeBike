import * as THREE from 'three';
import type { Route } from './route';
import { World, type WorldOptions } from './world';
import { RealLand } from './real';
import { LAND, type RealData } from './real-data';
import { realSurfaces, simpleGround, type RealStyle } from './real-materials';
import { makeGrassTexture } from './textures';

export interface RealOptions extends WorldOptions {
  data: RealData;
}

/** A real road in the everyday (low-poly) look. */
export class RealWorld extends World {
  // `declare`: the base constructor calls our build methods before field initialisers would run.
  declare private real: RealLand;

  constructor(route: Route, opts: RealOptions) {
    super(route, opts);
  }

  protected override buildTerrain() {
    const g = this.theme.terrain;
    const c = (s: string) => new THREE.Color(s);
    const [grass, dry, rock] = [c(g.grass), c(g.dry), c(g.rock)];
    const town = c(this.route.def.real!.id === 'jakarta' ? '#8d877b' : '#7d8455');
    const field = c('#8a9a4a');
    const out = new THREE.Color();
    const seen = new THREE.Color();
    const tex = this.track(makeGrassTexture());
    const { road, solid } = realSurfaces();
    const style: RealStyle = {
      ultra: false, ground: simpleGround(tex), road, solid,
      tint(o, land, n, steep, sat) {
        out.copy(land === LAND.town ? town : land === LAND.fields ? field : grass).lerp(dry, Math.max(0, Math.min(0.7, n + 0.1)));
        if (land === LAND.town && n > 0.05) out.lerp(grass, Math.min(0.6, n * 2));
        if (land === LAND.forest) out.multiplyScalar(0.72);
        if (sat && land !== LAND.tea) out.lerp(seen.setRGB(sat[0] / 255, sat[1] / 255, sat[2] / 255, THREE.SRGBColorSpace).multiplyScalar(2.1), 0.3);
        out.lerp(rock, steep * 0.6).toArray(o);
      },
      sign: (map) => new THREE.MeshLambertMaterial({ map }),
    };
    for (const m of [style.ground, road, solid]) this.track(m);
    this.real = this.track(new RealLand(this.route, (this.opts as RealOptions).data, style, this.noise));
    this.real.build();
    this.scene.add(this.real.group);
  }
  protected override buildRoad() {}
  protected override buildWater() {}
  protected override buildHouses() {}
  protected override buildRocks() {}
  protected override buildMountains() {}
  protected override buildMarkers() {}
  protected override buildTufts() {}
  protected override buildArches() {}

  protected override scatter(rnd: () => number, _min: number, max: number) {
    const p = this.real.treeSpot(rnd, Math.min(max, 420))?.p ?? null;
    // Pines grow high up only.
    return p && this.planting === 'pine_hi' && p.y < 1050 ? null : p;
  }

  override terrainHeight(x: number, z: number) {
    return this.real.height(x, z);
  }

  override updateView(camera: THREE.Camera, playerDistance: number, viewDistance: number) {
    this.real.update(camera.position.x, camera.position.z, Math.min(viewDistance, 1000), performance.now() / 1000);
    super.updateView(camera, playerDistance, Math.min(viewDistance, 1100));
  }
}
