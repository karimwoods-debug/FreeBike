/**
 * The coach: a goal and a few days a week become a plan that follows what you actually ride.
 * Everything here is worked out from the ride history, so it needs no storage of its own
 * beyond the goal, works offline, and is the same on every device that shares the history.
 */
import type { RideSummary } from './recorder';
import { workoutDuration, type Effort, type Interval, type Workout, type WorkoutState } from './workouts';

export type Goal = 'endurance' | 'pace' | 'vo2';
export type SessionKind = 'test' | 'recovery' | 'endurance' | 'long' | 'tempo' | 'sweetspot' | 'threshold' | 'vo2' | 'bursts';
export type Feel = 'easy' | 'right' | 'hard';

export interface CoachPlan {
  on: boolean;
  goal: Goal;
  days: number;
  minutes: number;
  /** ISO date the plan began. */
  start: string;
  /** Maximum heart rate; 0 = not known, so no heart-rate advice. */
  hrMax: number;
}
export const DEFAULT_COACH: CoachPlan = { on: false, goal: 'endurance', days: 3, minutes: 45, start: '', hrMax: 0 };

/** What a coached ride leaves in the history. */
export interface CoachLog {
  k: SessionKind;
  /** Share of the hard (or steady) part ridden on target. */
  s: number;
  /** Share of the planned time ridden. */
  d: number;
  /** Targets as set with Easier / Harder (1 = as planned). */
  b: number;
  f?: Feel;
}

export const GOALS: Record<Goal, { name: string; desc: string }> = {
  endurance: { name: 'Endurance and fat burning', desc: 'Longer, comfortable rides. Builds your base and gets your body used to burning fat.' },
  pace: { name: 'Faster pace', desc: 'Steady, fairly hard blocks. Raises the speed you can hold for a long time.' },
  vo2: { name: 'VO2max', desc: 'Short, hard efforts with rests between. Raises your top end.' },
};

export const SESSIONS: Record<SessionKind, { name: string; why: string; hard: boolean }> = {
  test: { name: 'Fitness test', why: 'Finds your level, so every session after it is set just right. Give it all you have at the end.', hard: true },
  recovery: { name: 'Easy spin', why: 'Very light. It helps your legs recover; going harder would only spoil the next session.', hard: false },
  endurance: { name: 'Endurance ride', why: 'Comfortable enough to talk. This is the effort where fat gives the largest share of your energy.', hard: false },
  long: { name: 'Long ride', why: 'The same easy effort for longer. The extra time is what builds stamina.', hard: false },
  tempo: { name: 'Tempo', why: 'Brisk but controlled. A bridge between easy riding and hard blocks.', hard: false },
  sweetspot: { name: 'Sweet spot', why: 'Just under your limit: a lot of gain for the tiredness it costs.', hard: true },
  threshold: { name: 'Threshold', why: 'Right at the hardest effort you could hold for about an hour. Pushes your steady pace up.', hard: true },
  vo2: { name: 'VO2max intervals', why: 'Hard efforts of a few minutes that make your heart and lungs work near their maximum.', hard: true },
  bursts: { name: 'Short bursts', why: '30 seconds hard, 30 seconds easy. Lots of time near your maximum, in bites you can manage.', hard: true },
};

/** Sessions of a week in order, by days a week. Never more than two hard ones, and never next to each other. */
const WEEKS: Record<Goal, SessionKind[][]> = {
  endurance: [['endurance'], ['endurance', 'long'], ['endurance', 'tempo', 'long'], ['endurance', 'tempo', 'endurance', 'long'], ['endurance', 'tempo', 'recovery', 'endurance', 'long'], ['endurance', 'tempo', 'recovery', 'sweetspot', 'endurance', 'long']],
  pace: [['sweetspot'], ['sweetspot', 'endurance'], ['sweetspot', 'endurance', 'threshold'], ['sweetspot', 'endurance', 'threshold', 'long'], ['sweetspot', 'endurance', 'threshold', 'recovery', 'long'], ['sweetspot', 'endurance', 'threshold', 'recovery', 'endurance', 'long']],
  vo2: [['vo2'], ['vo2', 'endurance'], ['vo2', 'endurance', 'bursts'], ['vo2', 'endurance', 'bursts', 'long'], ['vo2', 'endurance', 'bursts', 'recovery', 'long'], ['vo2', 'endurance', 'bursts', 'recovery', 'endurance', 'long']],
};

const DAY = 86400000;
/** Monday 00:00, local time. */
export function monday(t: Date): Date {
  return new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7));
}

const coached = (h: RideSummary[]) => h.filter((r) => r.coach && !r.sim);

/**
 * How far the sessions have moved up (or down) from the starting point, -3 to 8.
 * Good rides raise it, rides that were too much lower it, a break lowers it, a test starts afresh.
 */
export function levelOf(history: RideSummary[], plan: CoachPlan, now: Date): number {
  let level = 0;
  let last = 0;
  const rest = (t: number) => {
    const gap = last ? (t - last) / DAY : 0;
    if (gap > 10) level -= Math.min(3, Math.floor(gap / 10));
  };
  for (const r of coached(history).filter((r) => r.start >= plan.start).sort((a, b) => (a.start < b.start ? -1 : 1))) {
    const t = +new Date(r.start);
    rest(t);
    last = t;
    level = Math.max(-3, Math.min(8, level + change(r.coach!)));
    if (r.coach!.k === 'test' && r.ftp) level = 0;
  }
  rest(+now);
  return Math.max(-3, Math.min(8, level));
}

/** What one ride does to the level. */
export function change(c: CoachLog): number {
  if (c.k === 'test' || c.k === 'recovery') return 0;
  const hard = SESSIONS[c.k].hard;
  const poor = c.d < 0.6 || c.s < 0.45;
  if (poor && c.f === 'easy') return 0; // cut short, but not for lack of legs
  if (c.f === 'hard' || c.b < 0.93 || poor) return hard ? -1 : -0.5;
  if (c.d < 0.85 || c.s < 0.7) return 0;
  return (hard ? 1 : 0.5) + (c.f === 'easy' || c.b > 1.04 ? 0.5 : 0);
}

export interface Session {
  kind: SessionKind;
  workout: Workout;
  done: boolean;
}
export interface Week {
  /** Weeks since the plan began, from 0. */
  no: number;
  easy: boolean;
  sessions: Session[];
  /** Index of the session to ride next; -1 when the week is complete. */
  next: number;
  /** One line about today. */
  note: string;
}

export function weekOf(plan: CoachPlan, history: RideSummary[], now: Date, estimated: boolean): Week {
  const from = monday(now);
  const began = plan.start ? new Date(plan.start) : now;
  const no = Math.max(0, Math.round((+from - +monday(began)) / (7 * DAY)));
  const easy = no % 4 === 3;
  // Someone who starts on Thursday can't fit five rides in.
  const days = Math.max(1, Math.min(6, plan.days, no === 0 ? 7 - ((began.getDay() + 6) % 7) : 6));
  const kinds = WEEKS[plan.goal][days - 1].map((k): SessionKind => (easy && SESSIONS[k].hard ? 'tempo' : k));
  if (no % 4 === 0) kinds[0] = 'test';
  const level = levelOf(history, plan, now);
  const rides = coached(history).filter((r) => r.start >= plan.start);
  const left = rides.filter((r) => new Date(r.start) >= from && r.coach!.d >= 0.6).map((r) => r.coach!.k);
  const sessions = kinds.map((kind) => {
    const i = left.indexOf(kind);
    if (i >= 0) left.splice(i, 1);
    return { kind, done: i >= 0, workout: buildSession(kind, plan.minutes * (easy ? 0.7 : 1), level, estimated) };
  });

  let next = sessions.findIndex((s) => !s.done);
  const open = sessions.filter((s) => !s.done).length;
  const daysLeft = 7 - ((now.getDay() + 6) % 7);
  let note = easy ? 'An easier week, so your body can catch up and get stronger.' : `${open} ${open === 1 ? 'session' : 'sessions'} left this week.`;
  const last = rides.reduce<RideSummary | null>((a, r) => (!a || r.start > a.start ? r : a), null);
  const today = !!last && new Date(last.start).toDateString() === now.toDateString();
  if (next < 0) note = 'This week is complete. Rest, or ride just for fun.';
  else if (today) note = daysLeft > open ? 'You have trained today. Rest now, and ride the next one tomorrow or later.' : 'You have trained today. Another ride is fine if your legs feel good.';
  else if (last && last.coach!.d >= 0.6 && SESSIONS[last.coach!.k].hard && +now - +new Date(last.start) < 36 * 3600000 && SESSIONS[sessions[next].kind].hard) {
    const gentle = sessions.findIndex((s) => !s.done && !SESSIONS[s.kind].hard);
    if (gentle >= 0) {
      next = gentle;
      note = 'Your last ride was hard, so today is an easy one.';
    } else note = 'Your last ride was hard. A rest day first will do you more good.';
  } else if (last && (+now - +new Date(last.start)) / DAY > 10) note = 'Welcome back. The sessions are a little lighter after your break.';
  return { no, easy, sessions, next, note };
}

const five = (min: number) => Math.max(5, Math.round(min / 5) * 5);

/** The minute-by-minute session. `estimated`: power is guessed from cadence or speed, so the test is a steady effort. */
export function buildSession(kind: SessionKind, minutes: number, level: number, estimated = false): Workout {
  const lv = Math.max(-3, Math.min(8, Math.round(level)));
  const m = kind === 'recovery' ? Math.min(30, five(minutes)) : kind === 'long' ? Math.min(150, five(minutes * 1.4)) : five(Math.max(30, minutes));
  const hard = SESSIONS[kind].hard;
  const warm = kind === 'recovery' ? 3 : hard ? (m >= 45 ? 10 : 8) : 5;
  const cool = kind === 'recovery' ? 2 : 5;
  const work: Interval[] = [];
  const main = m - warm - cool;
  const add = (effort: Effort, min: number, from: number, label: string) => work.push({ seconds: Math.round(min * 60), from, label, effort });
  /** As many blocks of `on` minutes with `off` between as fit; the time left over is easy riding. */
  const sets = (on: number, off: number, max: number, effort: Effort, at: number, name: string) => {
    const n = Math.max(1, Math.min(max, Math.floor((main + off) / (on + off))));
    for (let i = 0; i < n; i++) {
      add(effort, on, at, n > 1 ? `${name} ${i + 1} of ${n}` : name);
      if (i < n - 1) add('easy', off, 0.52, 'Recover');
    }
    const rest = main - n * on - (n - 1) * off;
    if (rest >= 1) add('endurance', rest, 0.65, 'Steady');
  };
  switch (kind) {
    case 'recovery':
      add('easy', main, 0.52, 'Easy spin');
      break;
    case 'endurance':
    case 'long':
      for (let left = main, i = 0; left > 0; i++) {
        const b = left < 15 ? left : 10;
        add('endurance', b, (i % 2 ? 0.71 : 0.66) + Math.max(0, lv) * 0.004, i % 2 ? 'Steady' : 'Comfortable');
        left -= b;
      }
      break;
    case 'tempo':
      sets(Math.min(main, 8 + Math.max(0, lv)), 3, 3, 'tempo', 0.8 + lv * 0.004, 'Tempo');
      break;
    case 'sweetspot':
      sets(Math.min(main, 8 + Math.max(-2, lv)), 4, 4, 'sweet', 0.89 + lv * 0.004, 'Sweet spot');
      break;
    case 'threshold':
      sets(Math.min(main, 6 + Math.max(-2, Math.ceil(lv * 0.75))), 4, 4, 'threshold', 0.96 + lv * 0.005, 'Threshold');
      break;
    case 'vo2': {
      const on = 2.5 + Math.max(-1, Math.min(3, lv)) * 0.5;
      sets(on, on, 5, 'vo2', 1.1 + lv * 0.007, 'Hard');
      break;
    }
    case 'bursts': {
      const reps = 6 + Math.max(-2, Math.min(4, lv));
      const n = Math.max(1, Math.min(3, Math.floor((main + 4) / (reps + 4))));
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < reps; k++) {
          add('vo2', 0.5, 1.2 + lv * 0.006, `Burst ${k + 1} of ${reps}`);
          add('easy', 0.5, 0.5, 'Easy');
        }
        if (i < n - 1) add('easy', 4, 0.52, 'Recover');
      }
      const rest = main - n * reps - (n - 1) * 4;
      if (rest >= 1) add('endurance', rest, 0.65, 'Steady');
      break;
    }
    case 'test':
      if (estimated) work.push({ seconds: 480, from: 1.05, label: 'All-out, but steady', effort: 'max', free: true });
      else for (let i = 0; i < 20; i++) work.push({ seconds: 60, from: 0.5 + i * 0.06, label: `Step ${i + 1}`, effort: 'ramp' });
  }
  const info = SESSIONS[kind];
  const w: Workout = {
    id: `coach-${kind}`,
    name: info.name,
    description: info.why,
    intervals: [
      { seconds: warm * 60, from: 0.42, to: kind === 'recovery' ? 0.52 : kind === 'test' && !estimated ? 0.5 : 0.65, label: 'Warm-up', effort: 'warm' },
      ...work,
      { seconds: cool * 60, from: 0.5, to: 0.4, label: 'Cool-down', effort: 'cool' },
    ],
  };
  return w;
}

/** A ramp ends when you can't go on, so nobody rides all of it. */
export function sessionMinutes(w: Workout): string {
  const ramp = w.intervals.some((i) => i.effort === 'ramp');
  return ramp ? 'about 25 min' : `${Math.round(workoutDuration(w) / 60)} min`;
}

/**
 * New FTP from a finished test, or null when the ride can't tell.
 * Ramp: 75% of the best minute. Steady effort: 90% of its average, as it lasts only 8 minutes.
 */
export function testResult(w: Workout, powers: { power: number; interval: number }[]): number | null {
  const max = w.intervals.findIndex((i) => i.effort === 'max');
  let ftp = 0;
  if (max >= 0) {
    const p = powers.filter((s) => s.interval === max).map((s) => s.power);
    if (p.length < w.intervals[max].seconds * 0.95) return null;
    ftp = (p.reduce((a, b) => a + b, 0) / p.length) * 0.9;
  } else {
    const p = powers.filter((s) => w.intervals[s.interval]?.effort === 'ramp').map((s) => s.power);
    if (p.length < 180) return null;
    let sum = 0;
    let best = 0;
    p.forEach((x, i) => {
      sum += x - (i >= 60 ? p[i - 60] : 0);
      if (i >= 59) best = Math.max(best, sum / 60);
    });
    // Enough real riding, not a test that was dropped after a minute.
    if (p.filter((x) => x > best * 0.5).length < 180) return null;
    ftp = best * 0.75;
  }
  ftp = Math.round(ftp);
  return ftp >= 50 && ftp <= 600 ? ftp : null;
}

// ------------------------------------------------------------ during a ride --

/** What each effort feels like, and the heart rate it goes with (share of maximum). */
const FEEL: Record<Effort, { say: string; hr?: [number, number] }> = {
  warm: { say: 'Start gently and let your legs wake up.' },
  easy: { say: 'Easy now. Let your breathing settle.', hr: [0, 0.75] },
  endurance: { say: 'Comfortable effort. You should be able to talk.', hr: [0.62, 0.79] },
  tempo: { say: 'Brisk but under control. Short sentences only.', hr: [0.74, 0.87] },
  sweet: { say: 'Fairly hard, but you can keep it up.', hr: [0, 0.93] },
  threshold: { say: 'Hard and steady. Hold it right at your limit.', hr: [0, 0.96] },
  vo2: { say: 'Hard! Breathe deep and keep the legs turning.' },
  ramp: { say: 'It gets a little harder every minute. Go on for as long as you can.' },
  max: { say: 'Go as hard as you can hold to the end. Start a little below your best, then build.' },
  cool: { say: 'Well done. Spin easily and let your heart rate come down.' },
};

export interface Aim {
  watts: number;
  /** For riders whose power is worked out from cadence: the cadence that gives those watts. */
  rpm?: number;
}
export const aimText = (a: Aim) => (a.rpm ? `${a.rpm} rpm` : `${a.watts} watts`);

/** Watches one workout and speaks up when it helps. */
export class Coach {
  /** Seconds on target, and seconds that could have been, in the main part. */
  private hit = 0;
  private readonly planned: number;
  private avg = 0;
  private index = -1;
  private off = 0;
  private good = 0;
  private repeats = 0;
  private highHr = 0;
  private hrRepeats = 0;
  private quiet = 0;
  private said10 = false;
  private weak = 0;
  private finished = false;

  constructor(readonly workout: Workout, readonly kind: SessionKind | null, private hrMax: number) {
    this.planned = workout.intervals.filter((i) => scored(i)).reduce((a, i) => a + i.seconds, 0);
  }

  /** 0..1: how much of the main part was ridden on target. */
  get score() {
    return this.planned ? Math.min(1, this.hit / this.planned) : 1;
  }

  /**
   * One step. Returns what to say, if anything; `stop` means a ramp test is over.
   * `steer`: false when the trainer itself holds the power, so there is nothing to correct.
   */
  update(dt: number, st: WorkoutState, power: number, hr: number | undefined, aim: Aim | null, steer: boolean): { say?: string; stop?: boolean } {
    this.quiet -= dt;
    this.avg += (power - this.avg) * Math.min(1, dt / 6);
    if (st.done) {
      if (this.finished) return {};
      this.finished = true;
      return { say: 'Workout complete. Great ride!' };
    }
    const iv = this.workout.intervals[st.index];
    const effort = iv.effort;
    if (st.index !== this.index) {
      const first = this.index < 0 || this.workout.intervals[this.index]?.effort !== effort;
      this.index = st.index;
      this.off = this.highHr = this.weak = 0;
      this.said10 = false;
      this.quiet = 15;
      const t = spell(iv.seconds);
      const goal = aim && !iv.free ? ` Aim for ${aimText(aim)}.` : '';
      // Bursts and test steps come too fast for a speech each time.
      if (iv.seconds <= 60 && !first) return effort === 'ramp' && st.index % 3 === 0 ? { say: `Step up.${goal}` } : {};
      return { say: iv.seconds <= 60 ? `${iv.label}.${effort === 'ramp' ? ` ${FEEL.ramp.say}` : ''}` : `${iv.label}. ${t}.${goal}${first && effort ? ` ${FEEL[effort].say}` : ''}` };
    }
    // Watts guessed from cadence swing a lot with a few rpm, so they get more room.
    const [lo, hi] = aim?.rpm ? [0.8, 1.3] : [0.88, 1.18];
    if (scored(iv) && (iv.free || (this.avg > st.target * lo && this.avg < st.target * hi))) this.hit += dt;

    // A ramp test is over when the legs can no longer follow.
    if (effort === 'ramp' && st.index >= 4) {
      this.weak = this.avg < st.target * 0.8 ? this.weak + dt : 0;
      if (this.weak > 8) return { say: 'That is your limit. Great effort! Now spin easily.', stop: true };
    }

    const next = this.workout.intervals[st.index + 1];
    if (!this.said10 && iv.seconds > 60 && st.intervalRemaining <= 10) {
      this.said10 = true;
      this.quiet = 12;
      const push = effort === 'vo2' || effort === 'threshold' || effort === 'sweet' || effort === 'max';
      return { say: push ? 'Ten seconds left, hold on!' : next && next.effort !== 'cool' && next.effort !== 'easy' ? `Ten seconds. Next: ${next.label}.` : 'Ten seconds left.' };
    }

    // Heart rate drifts slowly, so only a lasting excess counts.
    const zone = effort && FEEL[effort].hr;
    if (hr && this.hrMax && zone) {
      this.highHr = hr > zone[1] * this.hrMax ? this.highHr + dt : 0;
      if (this.highHr > 30 && this.quiet <= 0) {
        this.quiet = 60 * 2 ** this.hrRepeats++;
        this.highHr = 0;
        return { say: `Your heart rate is ${hr}, a bit high for this part. Ease off a little.` };
      }
    }
    if (steer && aim && !iv.free && effort !== 'warm' && effort !== 'cool' && st.intervalElapsed > 15 && iv.seconds > 60) {
      const low = this.avg < st.target * lo;
      const high = this.avg > st.target * (effort === 'vo2' ? hi + 0.1 : hi);
      this.off = low || high ? this.off + dt : 0;
      this.good = low || high ? 0 : this.good + dt;
      if (this.good > 60) this.repeats = 0;
      if (this.off > 12 && this.quiet <= 0) {
        // Say it less and less: whoever can't or won't, knows by now.
        this.quiet = 45 * 2 ** this.repeats++;
        this.off = 0;
        return { say: high ? `Ease off a little. Aim for ${aimText(aim)}.` : `A bit more now. Aim for ${aimText(aim)}.` };
      }
    }
    if (iv.seconds >= 480 && this.quiet <= 0 && Math.abs(st.intervalElapsed - iv.seconds / 2) < 1) {
      this.quiet = 20;
      return { say: 'Halfway through this one. Looking good.' };
    }
    return {};
  }

  log(rideS: number, bias: number): CoachLog | undefined {
    if (!this.kind) return undefined;
    // A ramp test stops early by design.
    const whole = this.kind === 'test' ? 600 : workoutDuration(this.workout);
    return { k: this.kind, s: round2(this.kind === 'test' ? 1 : this.score), d: round2(Math.min(1, rideS / whole)), b: round2(bias) };
  }
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const scored = (i: Interval) => !!i.effort && i.effort !== 'warm' && i.effort !== 'cool' && i.effort !== 'easy' && i.effort !== 'ramp';

export function spell(s: number): string {
  if (s < 60) return `${s} seconds`;
  const m = Math.floor(s / 60);
  const min = `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  return s % 60 === 30 ? (m ? `${m} and a half minutes` : '30 seconds') : min;
}

// ----------------------------------------------------------------- progress --

export interface WeekTotal {
  from: Date;
  /** Seconds ridden easy, brisk and hard. */
  z: [number, number, number];
}
/** The last `n` weeks, oldest first. */
export function weekTotals(history: RideSummary[], now: Date, n = 8): WeekTotal[] {
  const first = monday(now);
  const out: WeekTotal[] = Array.from({ length: n }, (_, i) => ({ from: new Date(first.getFullYear(), first.getMonth(), first.getDate() - 7 * (n - 1 - i)), z: [0, 0, 0] }));
  for (const r of history) {
    if (!r.z || r.sim) continue;
    const at = +monday(new Date(r.start));
    const w = out.find((x) => +x.from === at);
    if (w) r.z.forEach((s, i) => (w.z[i] += s));
  }
  return out;
}

/** Fitness test results, oldest first. */
export const tests = (history: RideSummary[]) => history.filter((r) => r.ftp && !r.sim).map((r) => ({ at: r.start, ftp: r.ftp! })).reverse();

export function readCoach(o: unknown, fallback: CoachPlan = DEFAULT_COACH): CoachPlan {
  const p = { ...fallback, ...(o && typeof o === 'object' ? (o as Partial<CoachPlan>) : {}) };
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
  return {
    on: p.on === true,
    goal: p.goal in GOALS ? p.goal : 'endurance',
    days: num(p.days, 3, 2, 6),
    minutes: num(p.minutes, 45, 30, 90),
    start: typeof p.start === 'string' && !isNaN(+new Date(p.start)) ? p.start : '',
    hrMax: num(p.hrMax, 0, 0, 230),
  };
}
