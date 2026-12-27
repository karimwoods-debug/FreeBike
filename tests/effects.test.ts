// @ts-expect-error: Node built-in (the app itself has no Node types)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SFX } from '../src/sfx';
import type { Synth } from '../src/synth';
import { ChasePack, CritterField, SPECIES } from '../src/world/critters';
import { Effects } from '../src/world/effects';
import { racePools } from '../src/world/race-vfx';
import { filterTriangles } from '../src/world/rider';
import { ROUTES, Route } from '../src/world/route';

const route = new Route(ROUTES[3]);

describe('particles', () => {
  it('never keeps more than the pool holds, and clears up after itself', () => {
    const fx = new Effects();
    for (let i = 0; i < 40; i++) fx.emit('star', 0, 0, 0, { n: 30, color: '#ffffff', life: 0.5 });
    expect(fx.count).toBeLessThanOrEqual(420);
    fx.update(0.016, 600);
    expect(fx.points.visible).toBe(true);
    expect((fx.points.geometry.attributes.position.array as Float32Array).every(Number.isFinite)).toBe(true);
    for (let i = 0; i < 60; i++) fx.update(0.05, 600);
    expect(fx.count).toBe(0);
    expect(fx.points.visible).toBe(false);
  });
});

describe('Item Race effects', () => {
  it('draw nothing when idle and never overrun their buffers', () => {
    const pools = racePools({ value: 0 }, 1);
    const m = new THREE.Matrix4();
    const c = new THREE.Color('#ff0000');
    for (const p of Object.values(pools)) {
      expect(p.mesh.count).toBe(0);
      for (let i = 0; i < 500; i++) p.add(m, c, 1);
      expect(p.mesh.count).toBe(p.mesh.instanceMatrix.count);
      p.begin();
      expect(p.mesh.count).toBe(0);
    }
  });
});

describe('the herd', () => {
  const mats = (p: ChasePack) => p.group.children.flatMap((m) => {
    const im = m as THREE.InstancedMesh;
    return Array.from({ length: im.count }, (_, i) => {
      const x = new THREE.Matrix4();
      im.getMatrixAt(i, x);
      return new THREE.Vector3().setFromMatrixPosition(x);
    });
  });

  it('reports footfalls while running and nothing when hidden', () => {
    const pack = new ChasePack(route);
    let steps = 0;
    for (let i = 0; i < 60; i++) {
      pack.update(1 / 30, 500 + i * 0.3, 9, true, { distance: 520 + i * 0.3, lane: 0, caught: false });
      steps += pack.landings.length;
      for (const l of pack.landings) expect(SPECIES[l.species]).toBeDefined();
    }
    expect(steps).toBeGreaterThan(10);
    pack.update(1 / 30, 500, 9, false);
    expect(pack.landings.length).toBe(0);
    expect(pack.group.visible).toBe(false);
  });

  it('dances in a ring around a caught rider without standing on them', () => {
    const pack = new ChasePack(route);
    for (let i = 0; i < 90; i++) pack.update(1 / 30, 599, 0, true, { distance: 600, lane: 0, caught: true });
    const r = route.pointAt(600);
    for (const p of mats(pack)) {
      const d = Math.hypot(p.x - r.x, p.z - r.z);
      expect(d).toBeGreaterThan(2.5);
      expect(d).toBeLessThan(6);
    }
  });

  it('says who was befriended and where', () => {
    const field = new CritterField(route, 20, () => 0, -100);
    const target = (field as unknown as { critters: { home: THREE.Vector3; species: number }[] }).critters[0];
    const evs = [];
    for (let i = 0; i < 120; i++) evs.push(...field.update(1 / 30, i / 30, target.home));
    expect(evs.length).toBeGreaterThan(0);
    for (const e of evs) {
      expect(SPECIES[e.species].name).toBe(e.name);
      expect(Number.isFinite(e.at.x + e.at.y + e.at.z)).toBe(true);
    }
  });
});

describe('sounds', () => {
  it('only asks for values Web Audio accepts', () => {
    let voices = 0;
    const check = (t: number, o: { f: number; to?: number; dur: number; vol?: number }) => {
      voices++;
      expect(t).toBeGreaterThanOrEqual(1);
      expect(o.f).toBeGreaterThan(0);
      if (o.to !== undefined) expect(o.to).toBeGreaterThan(0);
      expect(o.dur).toBeGreaterThan(0);
      expect(o.vol ?? 0.3).toBeGreaterThan(0);
    };
    const s = { tone: check, noise: check } as unknown as Synth;
    for (let i = 0; i < 5; i++) {
      SFX.critter(s, 1, i, 0, 0.5);
      SFX.befriend(s, 1, i);
      SFX.step(s, 1, i, 0, 0.5);
    }
    for (const heat of [0, 0.5, 1]) for (let i = 0; i < 64; i++) SFX.beat(s, 1, i, heat);
    for (const f of [SFX.chaseWarning, SFX.chaseStart, SFX.escaped, SFX.caught, SFX.countdown, SFX.raceGo, SFX.shoot, SFX.shield, SFX.blocked, SFX.splat, SFX.slip, SFX.hit]) f(s, 1);
    SFX.pickup(s, 1, 0.9);
    SFX.boost(s, 1, 4);
    SFX.incoming(s, 1, 1);
    for (const p of [1, 2, 5]) SFX.finish(s, 1, p);
    expect(voices).toBeGreaterThan(200);
  });
});

describe('hijab', () => {
  it('is worn by both women and nobody else', () => {
    const b = readFileSync('src/ultra/assets/people.glb');
    const names: string[] = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()).nodes.map((n: { name: string }) => n.name);
    for (const who of ['amara', 'elin']) expect(names.some((n) => n.startsWith(`${who}_hijab`))).toBe(true);
    for (const who of ['mateo', 'kenji']) expect(names.some((n) => n.startsWith(`${who}_hijab`))).toBe(false);
  });
});

describe('first-person view', () => {
  it('cuts out part of a mesh without touching the original', () => {
    const g = new THREE.BoxGeometry(2, 2, 2);
    const before = Array.from(g.attributes.position.array);
    const p = g.attributes.position;
    const top = filterTriangles(g, (v) => p.getY(v) > 0, (_, at) => at.setY(5));
    expect(top.index!.count).toBe(6);
    expect(top.attributes.position.count).toBe(4);
    expect(top.attributes.uv.count).toBe(4);
    for (let i = 0; i < 4; i++) expect(top.attributes.position.getY(i)).toBe(5);
    expect(Array.from(g.attributes.position.array)).toEqual(before);
  });
});
