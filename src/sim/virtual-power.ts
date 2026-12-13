/**
 * Estimated ("virtual") power for riders without a power meter or smart
 * trainer, the same idea as Zwift's zPower:
 *  - with a wheel-speed sensor on a classic trainer, power follows the
 *    trainer's resistance curve (watts as a function of wheel speed);
 *  - with only a cadence sensor, a rough estimate from cadence scaled to a
 *    user-set effort level.
 */
export type TrainerCurve = 'fluid' | 'magnetic' | 'wind' | 'rollers';

export const TRAINER_CURVES: Record<TrainerCurve, { label: string; watts: (kmh: number) => number }> = {
  // Published curve for a typical fluid trainer (Kurt Kinetic Road Machine).
  fluid: {
    label: 'Fluid trainer',
    watts: (kmh) => {
      const mph = kmh / 1.609344;
      return 5.24482 * mph + 0.019168 * mph ** 3;
    },
  },
  // Mid-resistance magnetic trainer: mostly linear with a little quadratic term.
  magnetic: { label: 'Magnetic trainer (mid resistance)', watts: (kmh) => 4.0 * kmh + 0.08 * kmh ** 2 },
  // Fan / wind trainers: strongly cubic.
  wind: { label: 'Wind / fan trainer', watts: (kmh) => 1.5 * kmh + 0.0075 * kmh ** 3 },
  // Rollers: very light resistance.
  rollers: { label: 'Rollers', watts: (kmh) => 2.2 * kmh + 0.012 * kmh ** 2 },
};

export function powerFromSpeed(kmh: number, curve: TrainerCurve, scale = 1): number {
  if (!(kmh > 0.5)) return 0;
  return Math.max(0, TRAINER_CURVES[curve].watts(kmh) * scale);
}

/**
 * Cadence-only estimate: `wattsAt90` at 90 rpm, scaling roughly with
 * cadence^2.5 (pedalling faster in the same gear is much harder).
 */
export function powerFromCadence(rpm: number, wattsAt90: number): number {
  if (!(rpm > 10)) return 0;
  return Math.max(0, wattsAt90 * Math.pow(rpm / 90, 2.5));
}

/**
 * Auto-pause activity check. Any sign of riding counts, so setups without a
 * power source (cadence / speed sensors only) never get stuck auto-paused.
 */
export function isRiding(i: { power: number; cadence: number; wheelKmh?: number; virtualSpeed: number }): boolean {
  return i.power >= 1 || i.cadence >= 1 || (i.wheelKmh ?? 0) > 1 || i.virtualSpeed >= 0.5;
}
