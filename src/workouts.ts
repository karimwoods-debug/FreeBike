/** Structured workouts, expressed relative to FTP. */
export interface Interval {
  seconds: number;
  /** Fraction of FTP at the start of the interval. */
  from: number;
  /** Fraction of FTP at the end (ramps); defaults to `from`. */
  to?: number;
  label?: string;
  /** What it should feel like (drives the coach's words). */
  effort?: Effort;
  /** Ride as you like: no target, and the trainer follows the road. */
  free?: boolean;
}
export type Effort = 'warm' | 'easy' | 'endurance' | 'tempo' | 'sweet' | 'threshold' | 'vo2' | 'ramp' | 'max' | 'cool';

export interface Workout {
  id: string;
  name: string;
  description: string;
  intervals: Interval[];
}

const rep = (n: number, block: Interval[]): Interval[] => Array.from({ length: n }, () => block).flat();

export const WORKOUTS: Workout[] = [
  {
    id: 'free',
    name: 'Free ride',
    description: 'Just ride. Trainer follows the road gradient (SIM mode).',
    intervals: [],
  },
  {
    id: 'endurance45',
    name: 'Endurance 45',
    description: '45 min steady zone 2 with a short warm-up and cool-down.',
    intervals: [
      { seconds: 300, from: 0.45, to: 0.65, label: 'Warm-up', effort: 'warm' },
      { seconds: 2100, from: 0.68, label: 'Endurance', effort: 'endurance' },
      { seconds: 300, from: 0.6, to: 0.4, label: 'Cool-down', effort: 'cool' },
    ],
  },
  {
    id: 'sweetspot3x10',
    name: 'Sweet Spot 3×10',
    description: '3 × 10 min at 90% FTP, 5 min recoveries.',
    intervals: [
      { seconds: 600, from: 0.45, to: 0.75, label: 'Warm-up', effort: 'warm' },
      ...rep(3, [
        { seconds: 600, from: 0.9, label: 'Sweet spot', effort: 'sweet' },
        { seconds: 300, from: 0.5, label: 'Recover', effort: 'easy' },
      ]),
      { seconds: 300, from: 0.5, to: 0.4, label: 'Cool-down', effort: 'cool' },
    ],
  },
  {
    id: 'vo2-5x3',
    name: 'VO2max 5×3',
    description: '5 × 3 min at 115% FTP, 3 min recoveries.',
    intervals: [
      { seconds: 600, from: 0.45, to: 0.75, label: 'Warm-up', effort: 'warm' },
      ...rep(5, [
        { seconds: 180, from: 1.15, label: 'VO2max', effort: 'vo2' },
        { seconds: 180, from: 0.5, label: 'Recover', effort: 'easy' },
      ]),
      { seconds: 300, from: 0.5, to: 0.4, label: 'Cool-down', effort: 'cool' },
    ],
  },
  {
    id: 'ramp',
    name: 'Ramp test',
    description: '+20 W per minute from 100 W until you stop. Sets your FTP from your best minute.',
    intervals: [
      { seconds: 300, from: 0.4, to: 0.5, label: 'Warm-up', effort: 'warm' },
      // Absolute wattages are handled in `targetAt` via negative "from".
      ...Array.from({ length: 30 }, (_, i) => ({ seconds: 60, from: -(100 + i * 20), label: `Ramp ${100 + i * 20} W`, effort: 'ramp' as const })),
    ],
  },
];

export function workoutDuration(w: Workout): number {
  return w.intervals.reduce((a, i) => a + i.seconds, 0);
}

export interface WorkoutState {
  index: number;
  intervalElapsed: number;
  intervalRemaining: number;
  target: number;
  label: string;
  done: boolean;
  free?: boolean;
}

/** Target power (W) at time t seconds into the workout. */
export function workoutStateAt(w: Workout, t: number, ftp: number): WorkoutState {
  let acc = 0;
  for (let i = 0; i < w.intervals.length; i++) {
    const iv = w.intervals[i];
    if (t < acc + iv.seconds) {
      const e = t - acc;
      const watts = (frac: number) => (frac < 0 ? -frac : frac * ftp);
      const a = watts(iv.from);
      const b = watts(iv.to ?? iv.from);
      return {
        index: i,
        intervalElapsed: e,
        intervalRemaining: iv.seconds - e,
        target: Math.round(a + (b - a) * (e / iv.seconds)),
        label: iv.label ?? '',
        done: false,
        free: iv.free,
      };
    }
    acc += iv.seconds;
  }
  return { index: w.intervals.length, intervalElapsed: 0, intervalRemaining: 0, target: 0, label: 'Done', done: true };
}
