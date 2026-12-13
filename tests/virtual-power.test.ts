import { describe, expect, it } from 'vitest';
import { isRiding, powerFromCadence, powerFromSpeed } from '../src/sim/virtual-power';

describe('virtual power', () => {
  it('fluid trainer curve gives realistic watts', () => {
    const w = powerFromSpeed(30, 'fluid');
    expect(w).toBeGreaterThan(180);
    expect(w).toBeLessThan(260);
    expect(powerFromSpeed(0, 'fluid')).toBe(0);
  });
  it('curves increase with speed and scale with resistance', () => {
    for (const c of ['fluid', 'magnetic', 'wind', 'rollers'] as const) {
      expect(powerFromSpeed(35, c)).toBeGreaterThan(powerFromSpeed(20, c));
    }
    expect(powerFromSpeed(25, 'magnetic', 1.5)).toBeCloseTo(powerFromSpeed(25, 'magnetic') * 1.5);
  });
  it('cadence estimate hits the configured value at 90 rpm', () => {
    expect(powerFromCadence(90, 150)).toBeCloseTo(150);
    expect(powerFromCadence(60, 150)).toBeLessThan(80);
    expect(powerFromCadence(0, 150)).toBe(0);
  });
});

describe('auto-pause activity', () => {
  const idle = { power: 0, cadence: 0, wheelKmh: undefined, virtualSpeed: 0 };
  it('is still when nothing moves', () => expect(isRiding(idle)).toBe(false));
  it('cadence alone counts as riding (cadence-sensor-only setups)', () => {
    expect(isRiding({ ...idle, cadence: 80 })).toBe(true);
  });
  it('wheel speed alone counts as riding', () => expect(isRiding({ ...idle, wheelKmh: 20 })).toBe(true));
  it('power or virtual speed count as riding', () => {
    expect(isRiding({ ...idle, power: 120 })).toBe(true);
    expect(isRiding({ ...idle, virtualSpeed: 3 })).toBe(true);
  });
});
