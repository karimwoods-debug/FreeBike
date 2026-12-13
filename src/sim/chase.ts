import { stepSpeed, type RiderParams } from './physics';

/**
 * Critter Chase: every minute or so a stampede of critters starts behind the
 * rider. Stay ahead until the timer runs out to escape; let them reach you
 * and you're caught (the ride ends).
 *
 * The pack is simulated with the same physics as the rider, pushing a fixed
 * fraction of the rider's FTP, so it is fair on climbs and descents and
 * scales with fitness. Each wave is a little harder than the last.
 */

export type ChaseLevel = 'easy' | 'normal' | 'hard';

/** Pack effort as a fraction of FTP: first wave, increase per wave, cap. */
export const CHASE_LEVELS: Record<ChaseLevel, { start: number; step: number; max: number; label: string }> = {
  easy: { start: 0.55, step: 0.05, max: 0.9, label: 'Easy' },
  normal: { start: 0.7, step: 0.06, max: 1.05, label: 'Normal' },
  hard: { start: 0.85, step: 0.07, max: 1.25, label: 'Hard' },
};

export const CHASE = {
  /** Seconds of calm before the first stampede. */
  firstCalm: 30,
  calmMin: 50,
  calmMax: 90,
  /** Warning countdown before the pack appears. */
  warning: 5,
  /** Survive this long to escape. */
  duration: 35,
  /** Metres between the pack and the rider when the chase starts. */
  headStart: 35,
  /** Seconds the "escaped" state lasts while the pack drops back. */
  escapedShow: 5,
};

export type ChasePhase = 'calm' | 'warning' | 'chase' | 'escaped' | 'caught';

export type ChaseEvent =
  | { type: 'warning'; wave: number }
  | { type: 'countdown'; seconds: number }
  | { type: 'start'; wave: number; intensity: number }
  | { type: 'escaped'; wave: number }
  | { type: 'caught'; wave: number };

export class Chase {
  phase: ChasePhase = 'calm';
  /** Seconds left in the current phase. */
  timer = CHASE.firstCalm;
  /** Current (or last) wave, 1-based once the first warning fires. */
  wave = 0;
  escaped = 0;
  /** Front of the pack, in route metres (same scale as the rider's distance). */
  packDistance = -1e9;
  packSpeed = 0;
  packPower = 0;
  private playerDistance = 0;
  private lastBeep = 0;

  constructor(
    public level: ChaseLevel,
    public ftp: number,
    private rnd: () => number = Math.random,
  ) {}

  /** Pack effort for a wave, as a fraction of FTP. */
  intensity(wave = this.wave): number {
    const L = CHASE_LEVELS[this.level];
    return Math.min(L.max, L.start + L.step * Math.max(0, wave - 1));
  }

  /** Metres the rider is ahead of the pack (negative once overtaken). */
  get gap(): number {
    return this.playerDistance - this.packDistance;
  }

  /** Whether the pack is on the road (for drawing and sounds). */
  get packVisible(): boolean {
    return this.phase === 'chase' || this.phase === 'caught' || (this.phase === 'escaped' && this.gap < 150);
  }

  /** True while a stampede is coming or running (auto-pause is held off). */
  get active(): boolean {
    return this.phase === 'warning' || this.phase === 'chase';
  }

  update(
    dt: number,
    player: { distance: number; speed: number },
    gradeAt: (d: number) => number,
    params: RiderParams,
  ): ChaseEvent[] {
    const ev: ChaseEvent[] = [];
    this.playerDistance = player.distance;
    switch (this.phase) {
      case 'calm':
        this.timer -= dt;
        if (this.timer <= 0) {
          this.wave++;
          this.phase = 'warning';
          this.timer = CHASE.warning;
          this.lastBeep = Math.ceil(CHASE.warning) + 1;
          ev.push({ type: 'warning', wave: this.wave });
        }
        break;
      case 'warning': {
        this.timer -= dt;
        const s = Math.ceil(this.timer);
        if (s >= 1 && s <= 3 && s < this.lastBeep) {
          this.lastBeep = s;
          ev.push({ type: 'countdown', seconds: s });
        }
        if (this.timer <= 0) {
          this.phase = 'chase';
          this.timer = CHASE.duration;
          this.packDistance = player.distance - CHASE.headStart;
          this.packSpeed = Math.max(player.speed, 4);
          this.packPower = this.ftp * this.intensity();
          ev.push({ type: 'start', wave: this.wave, intensity: this.intensity() });
        }
        break;
      }
      case 'chase':
        this.stepPack(dt, gradeAt, params);
        this.timer -= dt;
        if (this.gap <= 0) {
          this.phase = 'caught';
          ev.push({ type: 'caught', wave: this.wave });
        } else if (this.timer <= 0) {
          this.escaped++;
          this.phase = 'escaped';
          this.timer = CHASE.escapedShow;
          this.packPower = 0; // they give up and roll to a stop
          ev.push({ type: 'escaped', wave: this.wave });
        }
        break;
      case 'escaped':
        this.stepPack(dt, gradeAt, params);
        this.timer -= dt;
        if (this.timer <= 0) {
          this.phase = 'calm';
          this.timer = CHASE.calmMin + this.rnd() * (CHASE.calmMax - CHASE.calmMin);
          this.packDistance = -1e9;
        }
        break;
      case 'caught':
        // The pack swarms past; the game decides when to end the ride.
        this.stepPack(dt, gradeAt, params);
        break;
    }
    return ev;
  }

  private stepPack(dt: number, gradeAt: (d: number) => number, params: RiderParams) {
    const steps = Math.max(1, Math.ceil(dt / 0.05));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      // Critters are nimble: quicker to accelerate than a bike.
      this.packSpeed = stepSpeed(this.packSpeed, this.packPower, gradeAt(this.packDistance), h, params, 1, 0.4);
      this.packDistance += this.packSpeed * h;
    }
  }
}
