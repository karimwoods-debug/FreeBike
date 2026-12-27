// @ts-expect-error: Node built-in (the app itself has no Node types)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VIDEO_PRESETS, loadSettings } from '../src/settings';
import { ITEMS } from '../src/shop';
import { InstancedMesh, Vector3 } from 'three';
import { MOODS } from '../src/ultra/moods';
import { CritterField } from '../src/world/critters';
import { ROUTES, Route } from '../src/world/route';

const DIR = 'src/ultra/assets/';
const PEOPLE = ['mateo', 'amara', 'kenji', 'elin'];

/** Node names and extras straight from a GLB's JSON chunk. */
function nodes(file: string): { name: string; extras?: Record<string, unknown> }[] {
  const b = readFileSync(DIR + file);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()).nodes;
}

describe('Ultra preset', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is opt-in: only its own preset turns it on, and old saves stay without it', () => {
    for (const [id, p] of Object.entries(VIDEO_PRESETS)) expect(p.ultra).toBe(id === 'ultra');
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ video: { preset: 'high', adaptive: true, renderHeight: 0 } }) });
    const s = loadSettings();
    expect(s.video.preset).toBe('high');
    expect(s.video.ultra).toBe(false);
    expect(s.person).toBe('mateo');
  });

  it('gives every route its own mood', () => {
    const moods = ROUTES.map((r) => r.ultra);
    expect(new Set(moods).size).toBe(ROUTES.length);
    for (const m of moods) {
      expect(MOODS[m!]).toBeDefined();
      // Outside this range the stretched sky photo would fold over itself.
      expect(MOODS[m!].elevation).toBeGreaterThanOrEqual(29);
      expect(MOODS[m!].elevation).toBeLessThanOrEqual(48);
    }
  });

  it('snows on the Alpine pass, but not down at the lake', () => {
    const r = new Route(ROUTES.find((x) => x.ultra === 'alpine')!);
    expect(r.maxY).toBeGreaterThan(MOODS.alpine.snowLine + 12);
    expect(r.minY).toBeLessThan(MOODS.alpine.snowLine - 100);
  });

  it('draws only nearby critters, and still befriends them', () => {
    const route = new Route(ROUTES.find((x) => x.ultra === 'critter')!);
    const field = new CritterField(route, 36, () => 30, 0);
    const drawn = () => field.group.children.reduce((a, m) => a + (m as InstancedMesh).count, 0);
    expect(field.total).toBe(36);
    expect(drawn()).toBe(0);
    let friends = 0;
    for (let d = 0; d < 400; d += 5) friends += field.update(0.1, 0, new Vector3().copy(route.pointAt(route.length / 2 + d) as Vector3)).length;
    expect(drawn()).toBeGreaterThan(0);
    expect(drawn()).toBeLessThan(36);
    expect(friends).toBeGreaterThan(0);
    expect(field.befriended).toBe(friends);
  });

  it('has a model for every bike, wheel and helmet in the shop', () => {
    const have = new Set(nodes('bikes.glb').map((n) => n.name));
    for (const i of ITEMS) for (const m of [i.model, i.front, i.rear]) if (m) expect(have, `${i.id}: ${m}`).toContain(m);
  });

  it('has a full body, light version, textures and leg measurements for every rider', () => {
    const all = nodes('people.glb');
    const names = new Set(all.map((n) => n.name));
    for (const id of PEOPLE) {
      for (const part of ['skin', 'cloth', 'hair', 'eye']) for (const lo of ['', '_lo']) expect(names).toContain(`${id}_${part}${lo}`);
      for (const bone of ['head', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR']) expect(names).toContain(`${id}_${bone}`);
      const x = all.find((n) => n.name === id)!.extras as { thigh: number; shin: number; eye: string };
      // Legs must reach the bottom of the pedal stroke (0.75 m from the hip) with the knee still bent.
      expect(x.thigh + x.shin).toBeGreaterThan(0.77);
      for (const f of [`skin_${id}`, `hair_${id}`, `eye_${x.eye}`]) expect(existsSync(`${DIR}${f}.webp`)).toBe(true);
    }
  });

  it('stays a reasonable download', () => {
    const total = readdirSync(DIR).reduce((a: number, f: string) => a + statSync(DIR + f).size, 0);
    expect(total).toBeLessThan(11e6);
  });
});
