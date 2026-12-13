import { describe, expect, it } from 'vitest';
import { Chase, CHASE, type ChaseEvent, type ChaseLevel } from '../src/sim/chase';
import { DEFAULT_PARAMS, stepSpeed } from '../src/sim/physics';

/** Ride at a fixed fraction of FTP on the flat; returns what happened. */
function ride(level: ChaseLevel, frac: number, seconds = 600, grade = 0) {
  const ftp = 200;
  const c = new Chase(level, ftp, () => 0.5);
  let d = 0;
  let v = 8;
  const events: ChaseEvent[] = [];
  for (let t = 0; t < seconds; t += 0.05) {
    v = stepSpeed(v, ftp * frac, grade, 0.05, DEFAULT_PARAMS, 1, 0.4);
    d += v * 0.05;
    events.push(...c.update(0.05, { distance: d, speed: v }, () => grade, DEFAULT_PARAMS));
    if (c.phase === 'caught') break;
  }
  return { c, events };
}

describe('Critter Chase', () => {
  it('goes calm → warning (with 3-2-1) → chase', () => {
    const { events } = ride('normal', 1, CHASE.firstCalm + CHASE.warning + 1);
    const types = events.map((e) => (e.type === 'countdown' ? `c${e.seconds}` : e.type));
    expect(types).toEqual(['warning', 'c3', 'c2', 'c1', 'start']);
  });

  it('a strong rider escapes every wave; a soft-pedaller gets caught', () => {
    const strong = ride('normal', 1.0);
    expect(strong.c.phase).not.toBe('caught');
    expect(strong.c.escaped).toBeGreaterThanOrEqual(5);
    const weak = ride('normal', 0.5);
    expect(weak.c.phase).toBe('caught');
    expect(weak.c.wave).toBeLessThanOrEqual(2);
  });

  it('is fair on climbs too (pack uses the same physics)', () => {
    expect(ride('normal', 1.0, 300, 6).c.phase).not.toBe('caught');
    expect(ride('normal', 0.5, 300, 6).c.phase).toBe('caught');
  });

  it('harder levels and later waves push more power', () => {
    const e = new Chase('easy', 200);
    const h = new Chase('hard', 200);
    expect(h.intensity(1)).toBeGreaterThan(e.intensity(1));
    expect(e.intensity(3)).toBeGreaterThan(e.intensity(1));
    expect(h.intensity(99)).toBeLessThanOrEqual(1.25);
    // Riding at 80% FTP: survives longer on easy than on hard.
    expect(ride('easy', 0.8).c.escaped).toBeGreaterThan(ride('hard', 0.8).c.escaped);
  });

  it('stopping mid-chase gets you caught', () => {
    const c = new Chase('easy', 200, () => 0.5);
    const d = 0;
    for (let t = 0; t < CHASE.firstCalm + CHASE.warning + 0.1; t += 0.1) c.update(0.1, { distance: d, speed: 0 }, () => 0, DEFAULT_PARAMS);
    expect(c.phase).toBe('chase');
    for (let t = 0; t < CHASE.duration && c.phase === 'chase'; t += 0.1) c.update(0.1, { distance: d, speed: 0 }, () => 0, DEFAULT_PARAMS);
    expect(c.phase).toBe('caught');
  });
});
