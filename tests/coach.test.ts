import { describe, expect, it } from 'vitest';
import { buildSession, Coach, DEFAULT_COACH, levelOf, monday, readCoach, SESSIONS, spell, testResult, weekOf, weekTotals, type CoachLog, type CoachPlan, type Goal, type SessionKind } from '../src/coach';
import { readPrefs } from '../src/cloud/merge';
import { zones, type RideSummary } from '../src/recorder';
import { DEFAULT_SETTINGS } from '../src/settings';
import { workoutDuration, workoutStateAt } from '../src/workouts';

const start = new Date(2026, 0, 5, 8); // a Monday
const at = (d: number, h = 18) => new Date(2026, 0, 5 + d, h);
const plan = (p: Partial<CoachPlan> = {}): CoachPlan => ({ ...DEFAULT_COACH, on: true, start: start.toISOString(), ...p });
const ride = (t: Date, coach?: CoachLog, more: Partial<RideSummary> = {}): RideSummary => ({
  id: t.toISOString(), start: t.toISOString(), durationS: 2700, distanceM: 20000, avgPower: 140, maxPower: 300, normalizedPower: 150, elevationGainM: 100, kj: 400, z: [2000, 500, 200], coach, ...more,
});
const good = (k: SessionKind): CoachLog => ({ k, s: 0.95, d: 1, b: 1 });
const KINDS = Object.keys(SESSIONS) as SessionKind[];

describe('sessions', () => {
  it('fit the time given, at every level', () => {
    for (const k of KINDS) for (const m of [21, 30, 45, 60, 90]) for (let lv = -3; lv <= 8; lv++) {
      if (k === 'test') continue;
      const w = buildSession(k, m, lv);
      const min = workoutDuration(w) / 60;
      const want = k === 'recovery' ? 30 : k === 'long' ? m * 1.4 : Math.max(30, m);
      expect(min, `${k} ${m} ${lv}`).toBeLessThanOrEqual(want + 3);
      if (k !== 'recovery') expect(min, `${k} ${m} ${lv}`).toBeGreaterThan(want - 5);
      for (const i of w.intervals) {
        expect(i.seconds).toBeGreaterThan(0);
        expect(i.from).toBeGreaterThan(0.35);
        expect(i.from).toBeLessThan(1.3);
      }
    }
  });
  it('get harder with the level', () => {
    const load = (k: SessionKind, lv: number) => buildSession(k, 60, lv).intervals.reduce((a, i) => a + i.seconds * i.from ** 4, 0);
    for (const k of ['endurance', 'tempo', 'sweetspot', 'threshold', 'vo2', 'bursts'] as const) expect(load(k, 6), k).toBeGreaterThan(load(k, 0));
  });
});

describe('plan', () => {
  it('never has hard sessions side by side, and eases off every fourth week', () => {
    for (const goal of ['endurance', 'pace', 'vo2'] as Goal[]) for (let days = 2; days <= 6; days++) for (let wk = 0; wk < 8; wk++) {
      const w = weekOf(plan({ goal, days }), [], at(wk * 7), false);
      expect(w.sessions).toHaveLength(days);
      const hard = w.sessions.map((s) => SESSIONS[s.kind].hard);
      expect(hard.some((h, i) => h && hard[i + 1]), `${goal} ${days} ${wk}`).toBe(false);
      expect(w.easy).toBe(wk % 4 === 3);
      expect(w.sessions[0].kind === 'test').toBe(wk % 4 === 0);
      if (w.easy) expect(hard).not.toContain(true);
    }
  });
  it('ticks off what was ridden and rests after a hard day', () => {
    const p = plan({ goal: 'pace', days: 3 });
    const h = [ride(at(0), good('test'), { ftp: 210 })];
    let w = weekOf(p, h, at(1, 8), false);
    expect(w.sessions.map((s) => s.done)).toEqual([true, false, false]);
    expect(w.sessions[w.next].kind).toBe('endurance');
    h.push(ride(at(2), good('threshold')));
    w = weekOf(p, h, at(3), false);
    expect(w.sessions[w.next].kind).toBe('endurance');
    h.push(ride(at(4), good('endurance')));
    expect(weekOf(p, h, at(5), false).next).toBe(-1);
    // Simulator and unfinished rides do not count.
    expect(weekOf(p, [ride(at(0), good('test'), { sim: true })], at(1), false).next).toBe(0);
    expect(weekOf(p, [ride(at(0), { ...good('test'), d: 0.3 })], at(1), false).next).toBe(0);
  });
  it('asks for fewer rides when it begins late in the week', () => {
    expect(weekOf(plan({ days: 5, start: at(4, 8).toISOString() }), [], at(4), false).sessions).toHaveLength(3);
    expect(weekOf(plan({ days: 5, start: at(4, 8).toISOString() }), [], at(8), false).sessions).toHaveLength(5);
  });
  it('raises the level for a rider who manages, lowers it for one who struggles or stops', () => {
    const run = (log: (k: SessionKind) => CoachLog) => {
      const p = plan({ goal: 'vo2', days: 3 });
      const h: RideSummary[] = [];
      for (let d = 0; d < 28; d += 2) {
        const w = weekOf(p, h, at(d), false);
        if (w.next >= 0) h.push(ride(at(d), log(w.sessions[w.next].kind)));
      }
      return { p, h, level: levelOf(h, p, at(28)) };
    };
    const able = run(good);
    expect(able.level).toBeGreaterThan(2);
    expect(run((k) => ({ ...good(k), s: 0.3, f: 'hard' })).level).toBeLessThan(0);
    expect(levelOf(able.h, able.p, at(60))).toBeLessThan(able.level);
    expect(levelOf([...able.h, ride(at(29), good('test'), { ftp: 230 })], able.p, at(30))).toBe(0);
  });
  it('totals riding time by week', () => {
    const t = weekTotals([ride(at(0)), ride(at(6)), ride(at(7)), ride(at(8), undefined, { sim: true })], at(9));
    expect(t).toHaveLength(8);
    expect(t[6].z).toEqual([4000, 1000, 400]);
    expect(t[7].z).toEqual([2000, 500, 200]);
    expect(monday(at(6)).getDate()).toBe(5);
    expect(zones(Array(100).fill(100).concat(Array(300).fill(300)), 200)[2]).toBeGreaterThan(280);
  });
  it('survives odd saved values, and saves without a coach', () => {
    expect(readCoach({ on: 1, goal: 'x', days: 99, minutes: NaN, start: 'no', hrMax: '9' })).toEqual({ ...DEFAULT_COACH, days: 6 });
    const mine = plan({ goal: 'vo2' });
    expect(readPrefs({ ftp: 250 }, { ...readPrefs(DEFAULT_SETTINGS), coach: mine }).coach).toEqual(mine);
  });
});

/** Rides a session second by second. */
function go(kind: SessionKind, power: (target: number, t: number) => number, o: { est?: boolean; hr?: number; hrMax?: number; steer?: boolean } = {}) {
  const ftp = 200;
  const w = buildSession(kind, 45, 0, o.est);
  const c = new Coach(w, kind, o.hrMax ?? 0);
  const said: string[] = [];
  const log: { power: number; interval: number }[] = [];
  let t = 0;
  for (let skip = 0; t < 7200; t += 0.25) {
    const st = workoutStateAt(w, t + skip, ftp);
    const p = st.done ? 0 : power(st.target, t);
    const cue = c.update(0.25, st, p, o.hr, st.done || st.free ? null : { watts: st.target }, o.steer ?? true);
    if (cue.say) said.push(cue.say);
    if (cue.stop) {
      skip += st.intervalRemaining + 0.01;
      for (let i = st.index + 1; w.intervals[i].effort !== 'cool'; i++) skip += w.intervals[i].seconds;
    }
    if (st.done) break;
    if (t % 1 === 0) log.push({ power: p, interval: st.index });
  }
  return { w, c, said, log, t, ftp: testResult(w, log) };
}

describe('coach', () => {
  it('praises a ride on target and scores it', () => {
    const r = go('sweetspot', (x) => x);
    expect(r.c.score).toBeGreaterThan(0.95);
    expect(r.said.some((s) => /Ease off|A bit more/.test(s))).toBe(false);
    expect(r.said[0]).toContain('Warm-up. 10 minutes.');
    expect(r.said[r.said.length - 1]).toContain('complete');
  });
  it('corrects without nagging, and not when the trainer holds the power', () => {
    const low = go('endurance', (x) => x * 0.7);
    const n = low.said.filter((s) => s.startsWith('A bit more')).length;
    expect(n).toBeGreaterThan(2);
    expect(n).toBeLessThan(10);
    expect(low.c.score).toBeLessThan(0.1);
    expect(go('endurance', (x) => x * 1.4).said.some((s) => s.startsWith('Ease off'))).toBe(true);
    expect(go('endurance', (x) => x * 0.7, { steer: false }).said.some((s) => s.startsWith('A bit more'))).toBe(false);
  });
  it('uses heart rate only when a maximum is known', () => {
    expect(go('endurance', (x) => x, { hr: 170, hrMax: 185 }).said.some((s) => s.includes('heart rate is 170'))).toBe(true);
    expect(go('endurance', (x) => x, { hr: 170, hrMax: 185 }).said.filter((s) => s.includes('heart rate is')).length).toBeLessThan(10);
    expect(go('endurance', (x) => x, { hr: 170 }).said.some((s) => s.includes('heart rate is'))).toBe(false);
    expect(go('endurance', (x) => x, { hr: 135, hrMax: 185 }).said.some((s) => s.includes('heart rate is'))).toBe(false);
  });
  it('ends a ramp test at the limit and finds the level', () => {
    const r = go('test', (x) => Math.min(x, x > 290 ? 150 : x));
    expect(r.said.some((s) => s.includes('your limit'))).toBe(true);
    expect(r.t / 60).toBeLessThan(35);
    expect(r.ftp).toBeGreaterThan(195);
    expect(r.ftp).toBeLessThan(225);
    expect(go('test', (x) => (x > 104 ? 0 : x)).ftp).toBeNull();
  });
  it('takes 90% of the steady test when power is estimated', () => {
    expect(go('test', () => 180, { est: true }).ftp).toBe(162);
  });
  it('speaks lengths naturally', () => {
    expect([30, 60, 150, 480].map(spell)).toEqual(['30 seconds', '1 minute', '2 and a half minutes', '8 minutes']);
  });
});
