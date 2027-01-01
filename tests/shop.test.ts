// @ts-expect-error: Node built-in (the app itself has no Node types)
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EARN, ITEMS, buy, deposit, earnings, equip, item, loadGarage, newGarage, perkText, saveGarage, withGear } from '../src/shop';
import { DEFAULT_PARAMS, steadySpeed } from '../src/sim/physics';

const ride = { durationS: 3600, distanceM: 30000, elevationGainM: 300, kj: 720 };

describe('shop', () => {
  it('buys, equips and refuses what you cannot afford', () => {
    const g = newGarage(1000);
    expect(buy(g, 'slipstream')).toBe('poor');
    expect(g.equipped.bike).toBe('heritage');
    expect(buy(g, 'trailhand')).toBe('ok');
    expect(g.credits).toBe(100);
    expect(g.equipped.bike).toBe('trailhand');
    expect(buy(g, 'trailhand')).toBe('owned');
    expect(g.credits).toBe(100);
    expect(equip(g, 'comet')).toBe(false);
    expect(equip(g, 'heritage')).toBe(true);
  });

  it('a different bike comes on its own wheels; re-equipping the same one keeps yours', () => {
    const g = newGarage(10000);
    buy(g, 'deep');
    equip(g, 'heritage');
    expect(g.equipped.wheels).toBe('deep');
    buy(g, 'ridgeline');
    expect(g.equipped.wheels).toBe('stock');
  });

  it('gear changes speed a little, in the right direction', () => {
    const base = { ...DEFAULT_PARAMS };
    const on = (bike: string, surface: 'asphalt' | 'dirt' = 'asphalt') => withGear(base, { ...newGarage().equipped, bike }, surface);
    const v = (p: typeof base, grade: number) => steadySpeed(200, grade, p);
    expect(withGear(base, newGarage().equipped, 'asphalt')).toEqual(base);
    expect(v(on('chrono'), 0)).toBeGreaterThan(v(on('ridgeline'), 0));
    expect(v(on('ridgeline'), 8)).toBeGreaterThan(v(on('chrono'), 8));
    expect(v(on('trailhand', 'dirt'), 0)).toBeGreaterThan(v(base, 0));
    expect(v(on('trailhand', 'asphalt'), 0)).toBeLessThan(v(base, 0));
    // The cheap gravel bike is the one for dirt, ahead of the dearer road bikes.
    expect(v(on('trailhand', 'dirt'), 0)).toBeGreaterThan(v(on('slipstream', 'dirt'), 0));
    // The Comet is the best all-rounder, but each specialist still beats it at its own job.
    expect(v(on('chrono'), 0)).toBeGreaterThan(v(on('comet'), 0));
    expect(v(on('ridgeline'), 6)).toBeGreaterThan(v(on('comet'), 6));
    expect(v(on('comet'), 0)).toBeGreaterThan(v(on('slipstream'), 0));
    expect(v(on('comet'), 6)).toBeGreaterThan(v(on('slipstream'), 6));
    // Even the best of everything stays under 10%: legs matter more than credits.
    const best = withGear(base, { bike: 'chrono', wheels: 'disc', helmet: 'teardrop', kit: 'leader' }, 'asphalt');
    expect(v(best, 0) / v(base, 0)).toBeLessThan(1.1);
  });

  it('every item is complete and every model it names exists in the GLB', () => {
    const glb = readFileSync('src/assets/freebike.glb');
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    const names = new Set(json.nodes.map((n: { name: string }) => n.name));
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
    for (const i of ITEMS) for (const m of [i.model, i.front, i.rear]) if (m) expect(names, `${i.id}: ${m}`).toContain(m);
    for (const b of ITEMS.filter((x) => x.kind === 'bike')) expect(b.model && b.front && b.rear && b.paints?.length).toBeTruthy();
    for (const h of ITEMS.filter((x) => x.kind === 'helmet')) expect(h.model).toBeTruthy();
  });

  it('describes perks', () => {
    expect(perkText(item('trailhand').perks)).toEqual(['+0.2 kg', '−40% drag on dirt', '+3% drag on tarmac']);
    expect(perkText(item('heritage').perks)).toEqual([]);
  });
});

describe('earning credits', () => {
  it('pays for distance, climbing and work', () => {
    const e = earnings({ ride, sensorShare: 1 });
    expect(e.total).toBe(1200 + 90 + 360);
    expect(e.reduced).toBe(false);
  });
  it('simulated power earns a quarter, mixed rides in between', () => {
    const full = earnings({ ride, sensorShare: 1 }).total;
    expect(earnings({ ride, sensorShare: 0 }).total / full).toBeCloseTo(EARN.simShare, 2);
    expect(earnings({ ride, sensorShare: 0.5 }).total / full).toBeCloseTo(0.625, 2);
  });
  it('pays game bonuses, but not for unfinished races or debug shortcuts', () => {
    const base = earnings({ ride, sensorShare: 1 }).total;
    const race = { place: 1 as number | null, distanceM: 3000, level: 'normal' as const, hits: 2 };
    expect(earnings({ ride, sensorShare: 1, race }).total - base).toBe(170);
    expect(earnings({ ride, sensorShare: 1, race: { ...race, place: null } }).total).toBe(base);
    expect(earnings({ ride, sensorShare: 1, chase: { escaped: 3, level: 'hard' } }).total - base).toBe(420);
    const cheat = earnings({ ride, sensorShare: 1, race, cheated: true, skippedM: 10000 });
    expect(cheat.total).toBe(800 + 360);
  });
  it('ignores rides too short to be saved', () => {
    expect(earnings({ ride: { ...ride, durationS: 10 }, sensorShare: 1 }).total).toBe(0);
  });
});

describe('garage storage', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  });
  it('welcomes new riders once and credits earlier rides', () => {
    const history = [{ distanceM: 10000 }] as never;
    const g = loadGarage(history);
    expect(g.credits).toBe(650);
    buy(g, 'casquette');
    saveGarage(g);
    const again = loadGarage(history);
    expect(again.credits).toBe(350);
    expect(again.equipped.helmet).toBe('casquette');
  });
  it('survives corrupt or tampered data', () => {
    localStorage.setItem('freebike.garage.v1', JSON.stringify({ credits: 'lots', owned: ['nope', 'comet'], equipped: { bike: 'chrono', helmet: 'crown' }, paint: { comet: 99 } }));
    const g = loadGarage();
    expect(g.credits).toBe(0);
    expect(g.owned).toContain('comet');
    expect(g.equipped.bike).toBe('heritage');
    expect(g.paint).toEqual({});
    localStorage.setItem('freebike.garage.v1', '{oops');
    expect(loadGarage().credits).toBe(250);
    deposit(g, 100);
    expect(g.credits).toBe(100);
  });
});
