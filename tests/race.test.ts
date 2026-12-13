import { describe, expect, it } from 'vitest';
import { Race, RACE, type RaceEvent, type RaceRider } from '../src/sim/race';
import { DEFAULT_PARAMS, stepSpeed } from '../src/sim/physics';

const rider = (name: string, distance = 0, isPlayer = false): RaceRider => ({ name, isPlayer, distance, speed: 0, lane: 0, powerMult: 1, powerAdd: 0, wobble: 0 });

/** Step a race with simple physics: everyone pedals `watts[i]`. */
function run(race: Race, riders: RaceRider[], watts: number[], seconds: number, onEv?: (e: RaceEvent[]) => void) {
  const dt = 0.05;
  for (let t = 0; t < seconds; t += dt) {
    if (!race.held) {
      riders.forEach((r, i) => {
        r.speed = stepSpeed(r.speed, watts[i] * r.powerMult + r.powerAdd, 0, dt, DEFAULT_PARAMS, 1, 0.4);
        r.distance += r.speed * dt;
      });
    }
    const ev = race.update(dt);
    onEv?.(ev);
  }
}

describe('Item Race', () => {
  it('counts down 3-2-1, then GO, holding everyone until then', () => {
    const rs = [rider('You', 0, true), rider('Ana')];
    const race = new Race(rs, 3000, 200, () => 0.5);
    const evs: string[] = [];
    run(race, rs, [200, 200], RACE.countdown - 0.1, (e) => evs.push(...e.map((x) => (x.type === 'countdown' ? `${x.seconds}` : x.type))));
    expect(race.held).toBe(true);
    expect(rs[0].distance).toBe(0);
    run(race, rs, [200, 200], 0.2, (e) => evs.push(...e.map((x) => x.type)));
    expect(evs).toEqual(['3', '2', '1', 'go']);
    expect(race.held).toBe(false);
  });

  it('places boxes along the course and hands out items as riders pass', () => {
    const rs = [rider('You', 0, true)];
    const race = new Race(rs, 3000, 200, () => 0.1);
    expect(race.boxes[0]).toBe(RACE.firstBox);
    expect(race.boxes.at(-1)!).toBeLessThan(3000);
    const pickups: RaceEvent[] = [];
    run(race, rs, [250], 60, (e) => pickups.push(...e.filter((x) => x.type === 'pickup')));
    expect(pickups.length).toBe(1); // slot full: later boxes give nothing
    expect(race.states[0].item).not.toBeNull();
  });

  it('a seed shot stuns the rider ahead unless they have a shield', () => {
    const rs = [rider('You', 0, true), rider('Ana', 40)];
    const race = new Race(rs, 3000, 200, () => 0.5);
    race.phase = 'racing';
    rs.forEach((r) => (r.speed = 8));
    race.states[0].item = 'shot';
    const use = race.use(0);
    expect(use[0]).toMatchObject({ type: 'use', item: 'shot', target: 1 });
    const hits: RaceEvent[] = [];
    run(race, rs, [200, 200], 4, (e) => hits.push(...e.filter((x) => x.type === 'hit')));
    expect(hits[0]).toMatchObject({ type: 'hit', who: 1, by: 0, blocked: false });
    expect(race.states[0].landed).toBe(1);

    // Again, but Ana has a shield up.
    race.states[1].shieldT = 10;
    race.states[0].item = 'shot';
    race.use(0);
    const hits2: RaceEvent[] = [];
    run(race, rs, [200, 200], 4, (e) => hits2.push(...e.filter((x) => x.type === 'hit')));
    expect(hits2[0]).toMatchObject({ who: 1, blocked: true });
    expect(race.states[1].shieldT).toBe(0);
  });

  it('stun cuts power and speed; boost adds watts', () => {
    const rs = [rider('You', 0, true), rider('Ana', 30)];
    const race = new Race(rs, 3000, 200, () => 0.5);
    race.phase = 'racing';
    rs.forEach((r) => (r.speed = 10));
    race.states[0].item = 'boost';
    race.use(0);
    race.update(0.05);
    expect(rs[0].powerAdd).toBeCloseTo(RACE.boostFrac * 200);
    // Puddle dropped by Ana, ridden through by You.
    race.states[1].item = 'slick';
    race.use(1);
    const hits: RaceEvent[] = [];
    run(race, rs, [200, 200], 5, (e) => hits.push(...e.filter((x) => x.type === 'hit')));
    expect(hits[0]).toMatchObject({ who: 0, by: 1, item: 'slick' });
    expect(race.states[0].hitsTaken).toBe(1);
  });

  it('finish order and places; the race is done when the player finishes', () => {
    const rs = [rider('You', 0, true), rider('Ana'), rider('Ben')];
    const race = new Race(rs, 1500, 200, () => 0.99);
    const fin: RaceEvent[] = [];
    run(race, rs, [300, 150, 100], 400, (e) => fin.push(...e.filter((x) => x.type === 'finish')));
    expect(fin[0]).toMatchObject({ who: 0, place: 1 });
    expect(race.phase).toBe('done');
    expect(race.place(0)).toBe(1);
  });

  it('back markers get more boosts than the leader', () => {
    const rs = Array.from({ length: 5 }, (_, i) => rider(`R${i}`, 0, i === 0));
    let x = 0;
    const race = new Race(rs, 3000, 200, () => ((x = (x * 9301 + 49297) % 233280), x / 233280));
    const count = (place: number) => Array.from({ length: 2000 }, () => race.roll(place)).filter((k) => k === 'boost').length;
    expect(count(5)).toBeGreaterThan(count(1) * 2);
  });
});
