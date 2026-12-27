import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { item } from '../shop';
import { hijabColor, kitColors, shadowTexture, type RiderLook, type RiderView, dropElbow, filterTriangles } from '../world/rider';
import { bakePbr, PEOPLE, type UltraPack } from './pack';
import { paintMaterial, patch, PERTURB } from './materials';

const AXLE_Y = 0.34;
const REAR_Z = -0.5;
const FRONT_Z = 0.52;
const CRANK = 0.17;
/** Centre the helmet models were built around. */
const HELMET = new THREE.Vector3(0, 1.585, 0.405);

interface Leg {
  thigh: THREE.Bone;
  shin: THREE.Bone;
  foot: THREE.Bone;
  phase: number;
}

/**
 * The Ultra rider: a MakeHuman body in a sculpted riding pose, skinned to a few
 * bones. Legs pedal with two-bone IK, the head looks around and stays level.
 */
export class UltraRider implements RiderView {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private wheels: THREE.Mesh[] = [];
  private crank: THREE.Mesh;
  private legs: Leg[] = [];
  private head?: THREE.Bone;
  private helmet?: THREE.Object3D;
  private hi: THREE.Object3D[] = [];
  private lo: THREE.Object3D[] = [];
  private detail = true;
  private crankAngle = 0;
  private wheelAngle = 0;
  private clock = Math.random() * 50;
  private owned: { dispose(): void }[] = [];
  private paint = paintMaterial();
  private dims = { hipY: 0.985, hipZ: -0.165, thigh: 0.43, shin: 0.43, thigh0: 0, shin0: 0 };

  constructor(private pack: UltraPack, look: RiderLook, opts: { rider?: boolean; shadow?: boolean; person?: string; menu?: boolean } = {}) {
    this.root.add(this.body);
    this.owned.push(this.paint);
    const bike = item(look.bike);
    const wheels = item(look.wheels);
    const [paint, paint2] = bike.paints![look.paint ?? 0] ?? bike.paints![0];
    const kit = kitColors(look);
    const colors = { ...kit, paint, paint2 };
    this.part([bike.model!], colors);
    const front = this.part([wheels.front ?? bike.front!], colors);
    const rear = this.part([wheels.rear ?? bike.rear!], colors);
    front.position.set(0, AXLE_Y, FRONT_Z);
    rear.position.set(0, AXLE_Y, REAR_Z);
    this.wheels = [front, rear];
    this.crank = this.part(['crank'], colors);
    this.crank.position.set(0, 0.3, 0);

    if (opts.rider ?? true) this.addPerson(look, kit, opts.person || PEOPLE[0].id, !!opts.menu);
    if (opts.shadow ?? true) this.addContactShadow();
    this.pose();
  }

  private part(names: string[], colors: Record<string, string>, parent: THREE.Object3D = this.body) {
    const g = bakePbr(this.pack, names, colors);
    this.owned.push(g);
    const m = new THREE.Mesh(g, this.paint);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private addPerson(look: RiderLook, kit: Record<string, string>, id: string, menu: boolean) {
    const src = this.pack.people.scene.getObjectByName(id) ?? this.pack.people.scene.getObjectByName(PEOPLE[0].id)!;
    const info = src.userData as { hip: number[]; knee: number[]; ankle: number[]; thigh: number; shin: number; helmet: number[]; pitch: number; eye: string };
    const who = cloneSkinned(src);
    this.body.add(who);
    const mats = this.personMaterials(src.name, info.eye, kit, menu);
    who.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      const [, kind, lo] = m.name.split('_');
      m.material = mats[kind as keyof typeof mats];
      m.frustumCulled = false; // bounds of a skinned mesh are costly, and riders are near the camera
      m.receiveShadow = true;
      m.castShadow = kind !== 'hair' && kind !== 'eye';
      m.visible = !lo;
      (lo ? this.lo : this.hi).push(m);
    });
    const bone = (n: string) => who.getObjectByName(`${src.name}_${n}`) as THREE.Bone;
    this.dims = {
      hipY: info.hip[1], hipZ: info.hip[2], thigh: info.thigh, shin: info.shin,
      thigh0: Math.atan2(info.knee[2] - info.hip[2], info.hip[1] - info.knee[1]),
      shin0: Math.atan2(info.ankle[2] - info.knee[2], info.knee[1] - info.ankle[1]),
    };
    for (const [s, phase] of [['L', 0], ['R', Math.PI]] as const) {
      const leg: Leg = { thigh: bone(`thigh${s}`), shin: bone(`shin${s}`), foot: bone(`foot${s}`), phase };
      this.legs.push(leg);
      const shoe = this.part(['foot'], kit, leg.foot);
      shoe.position.set(0, -0.075, 0.07);
    }
    // The helmet rides on the head bone, tipped like the head it was fitted to.
    this.head = bone('head');
    const helmet = item(look.helmet);
    const mount = new THREE.Group();
    const at = new THREE.Vector3();
    for (let b: THREE.Object3D | null = this.head; b && b !== who; b = b.parent) at.add(b.position);
    // The models were made for a rounder head: a little smaller fits these.
    mount.position.fromArray(info.helmet).sub(at);
    mount.rotation.x = THREE.MathUtils.degToRad(info.pitch);
    mount.scale.set(0.93, 0.93, 0.95);
    this.head.add(mount);
    this.helmet = mount;
    const shell = this.part([helmet.model!], { ...helmet.colors, ...(look.helmetColor ? { shell: look.helmetColor } : {}) }, mount);
    shell.position.copy(HELMET).negate();
  }

  private personMaterials(id: string, eye: string, kit: Record<string, string>, menu: boolean) {
    const t = this.pack.tex;
    const skin = patch(new THREE.MeshStandardMaterial({ map: t[`skin_${id}`], vertexColors: true, roughness: 0.52, envMapIntensity: 0.9 }), {
      key: 'skin',
      color: 'float ao = vColor.r; diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( ao, ao * ao, ao * ao ), 0.75 ) ;',
      // Light bleeding through skin: a warm lift along the shadow edge.
      light: `float wrap = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
        outgoingLight += diffuseColor.rgb * vec3( 0.32, 0.09, 0.05 ) * ao * ( 0.35 + wrap * 0.5 );`,
      mover: true,
    });
    const col = (k: string, d: string) => ({ value: new THREE.Color(kit[k] ?? d) });
    const cloth = patch(new THREE.MeshStandardMaterial({ map: t.kit, vertexColors: true, roughness: 0.72, side: THREE.DoubleSide }), {
      key: 'cloth',
      uniforms: {
        tNrm: { value: t.kit_n }, uJersey: col('jersey', '#e8452c'), uJersey2: col('jersey2', '#f7f3ea'), uShorts: col('shorts', '#17191e'), uSock: col('sock', '#f7f3ea'),
      },
      fragCommon: `uniform sampler2D tNrm; uniform vec3 uJersey, uJersey2, uShorts, uSock; ${PERTURB}`,
      color: `
        float ao = vColor.r;
        float region = floor( vColor.g * 8.0 + 0.5 );
        vec3 kit = sampledDiffuseColor.rgb;
        vec3 main = region < 0.5 ? uJersey : region < 1.5 ? uShorts : region < 2.5 ? uSock : vec3( 0.02, 0.022, 0.026 );
        vec3 second = region < 0.5 ? uJersey2 : uJersey;
        vec3 cl = region < 2.5 ? mix( main, second, smoothstep( 0.35, 0.65, kit.r ) ) : main;
        cl = mix( cl, vec3( 0.02 ), kit.b * 0.8 );
        diffuseColor.rgb = cl * ao * ( 0.45 + 1.1 * kit.g );
        vec4 nr = texture2D( tNrm, vMapUv );`,
      rough: 'roughnessFactor = region > 0.5 && region < 1.5 ? 0.55 : 0.78;',
      normal: 'normal = bendNormal( normal, - vViewPosition, vMapUv, nr.xy * 2.0 - 1.0 );',
      // Fabric fuzz catches the light at grazing angles.
      light: 'float rim = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ); outgoingLight += diffuseColor.rgb * rim * rim * rim * 0.45 * ao;',
      mover: true,
    });
    const eyeMat = patch(new THREE.MeshStandardMaterial({ map: t[`eye_${eye}`], roughness: 0.08 }), { key: 'eye', mover: true });
    const hair = patch(new THREE.MeshStandardMaterial({ map: t[`hair_${id}`], vertexColors: true, roughness: 0.6, side: THREE.DoubleSide, transparent: true, forceSinglePass: true, alphaTest: 0.12,
      // Blend normally, but in a ride keep the "moving thing" mark of the skin underneath.
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: menu ? THREE.OneFactor : THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }), {
      key: 'hair',
      color: 'diffuseColor.rgb *= vColor.r;',
    });
    // The hijab: matte jersey knit in a deeper shade of the kit.
    const hijab = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, color: hijabColor(kit) }), {
      key: 'hijab',
      color: 'float ao = vColor.r; diffuseColor.rgb *= ao;',
      light: 'float rim = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ); outgoingLight += diffuseColor.rgb * rim * rim * rim * 0.3 * ao;',
      mover: true,
    });
    this.owned.push(skin, cloth, eyeMat, hair, hijab);
    return { skin, cloth, eye: eyeMat, hair, hijab };
  }

  /** Soft darkening right under the tyres, where the shadow map runs out of detail. */
  private addContactShadow() {
    const tex = shadowTexture();
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const geo = new THREE.PlaneGeometry(0.5, 2.1).rotateX(-Math.PI / 2);
    this.owned.push(tex, mat, geo);
    const s = new THREE.Mesh(geo, mat);
    s.position.y = 0.012;
    this.root.add(s);
  }

  private own?: { whole: { mesh: THREE.SkinnedMesh; mat: THREE.Material | THREE.Material[] }[]; limbs: THREE.Mesh[]; ghost: THREE.Material };

  /** The whole body stays as a shadow on the road while only forearms and hands are drawn. */
  setFirstPerson(on: boolean) {
    if (!this.own) {
      if (!on || !this.hi.length) return;
      this.root.updateMatrixWorld(true);
      const inv = this.body.matrixWorld.clone().invert();
      const toBody = (m: THREE.SkinnedMesh, v: number, at: THREE.Vector3) => m.getVertexPosition(v, at).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      const ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      this.owned.push(ghost);
      const whole = (this.hi as THREE.SkinnedMesh[]).map((mesh) => ({ mesh, mat: mesh.material }));
      const limbs = whole.filter(({ mesh }) => ['skin', 'cloth'].includes(mesh.name.split('_')[1])).map(({ mesh, mat }) => {
        const at = new THREE.Vector3();
        // Bare arms below the sleeve, and the gloves on the bars.
        const gloves = mesh.name.split('_')[1] === 'cloth';
        const geo = filterTriangles(mesh.geometry, (v) => {
          const { x, y, z } = toBody(mesh, v, at);
          return Math.abs(x) > 0.12 && y > 0.84 && y < 1.15 && z > (gloves ? 0.42 : 0.16);
        }, (v, at) => dropElbow(toBody(mesh, v, at)));
        geo.deleteAttribute('skinIndex');
        geo.deleteAttribute('skinWeight');
        this.owned.push(geo);
        // Arms never move against the bike, so a plain mesh will do. No shadows on it:
        // this close, the body's own shadow map shows as a weave.
        const m = new THREE.Mesh(geo, mat);
        m.frustumCulled = false;
        this.body.add(m);
        return m;
      });
      this.own = { whole, limbs, ghost };
    }
    for (const { mesh, mat } of this.own.whole) mesh.material = on ? this.own.ghost : mat;
    for (const m of this.own.limbs) m.visible = on;
    if (this.helmet) this.helmet.visible = !on;
  }

  /** Swap to the light meshes when the rider is far from the camera. */
  setDetail(near: boolean) {
    if (near === this.detail) return;
    this.detail = near;
    for (const m of this.hi) m.visible = near;
    for (const m of this.lo) m.visible = !near;
  }

  update(dt: number, cadenceRpm: number, speed: number) {
    this.clock += dt;
    this.crankAngle += (cadenceRpm / 60) * Math.PI * 2 * dt;
    this.wheelAngle += (speed / AXLE_Y) * dt;
    for (const w of this.wheels) w.rotation.x = this.wheelAngle;
    this.crank.rotation.x = this.crankAngle;
    const effort = Math.min(1, cadenceRpm / 60);
    const sway = Math.sin(this.crankAngle) * 0.022 * effort;
    this.body.rotation.z = sway;
    if (this.head) {
      // Eyes on the road: cancel the sway, nod a little, glance around now and then.
      const t = this.clock;
      const glance = Math.max(0, Math.sin(t * 0.37) - 0.82) * 3.2 * Math.sin(t * 0.11 + 1);
      this.head.rotation.set(Math.sin(this.crankAngle * 2) * 0.012 * effort + Math.sin(t * 0.9) * 0.012, glance + Math.sin(t * 0.53) * 0.03, -sway * 0.9);
    }
    this.pose();
  }

  private pose() {
    const { hipY, hipZ, thigh, shin, thigh0, shin0 } = this.dims;
    for (const leg of this.legs) {
      const a = this.crankAngle + leg.phase;
      const py = 0.3 - Math.cos(a) * CRANK;
      const pz = -Math.sin(a) * CRANK;
      const tilt = 0.12 - 0.16 * Math.sin(a);
      const ay = py + 0.036 + 0.075 * Math.cos(tilt) + 0.07 * Math.sin(tilt);
      const az = pz - 0.03 - 0.07 * Math.cos(tilt) + 0.075 * Math.sin(tilt);
      const dy = ay - hipY;
      const dz = az - hipZ;
      const dist = Math.min(Math.hypot(dy, dz), thigh + shin - 0.001);
      const bend = Math.acos((thigh * thigh + dist * dist - shin * shin) / (2 * thigh * dist));
      const th = Math.atan2(dz, -dy) + bend;
      const ky = hipY - Math.cos(th) * thigh;
      const kz = hipZ + Math.sin(th) * thigh;
      const sh = Math.atan2(az - kz, ky - ay);
      const r1 = thigh0 - th;
      const r2 = shin0 - sh;
      leg.thigh.rotation.x = r1;
      leg.shin.rotation.x = r2 - r1;
      leg.foot.rotation.x = tilt - r2;
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => (o as THREE.SkinnedMesh).skeleton?.dispose());
    for (const o of this.owned) o.dispose();
  }
}
