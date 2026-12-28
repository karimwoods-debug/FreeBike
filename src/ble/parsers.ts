/**
 * Pure parsers for the standard Bluetooth SIG fitness profiles.
 * Kept free of any Web Bluetooth types so they can be unit tested.
 *
 *  - FTMS  Indoor Bike Data          (0x2AD2)
 *  - CPS   Cycling Power Measurement (0x2A63)
 *  - CSC   CSC Measurement           (0x2A5B)
 *  - HRS   Heart Rate Measurement    (0x2A37)
 */

export interface IndoorBikeData {
  speedKmh?: number;
  cadence?: number;
  distanceM?: number;
  resistance?: number;
  power?: number;
  heartRate?: number;
}

export function parseIndoorBikeData(dv: DataView): IndoorBikeData {
  const flags = dv.getUint16(0, true);
  let o = 2;
  const out: IndoorBikeData = {};
  // Bit 0 is "More Data": when it is 0 the instantaneous speed IS present.
  if ((flags & 0x0001) === 0) {
    out.speedKmh = dv.getUint16(o, true) / 100;
    o += 2;
  }
  if (flags & 0x0002) o += 2; // average speed
  if (flags & 0x0004) {
    out.cadence = dv.getUint16(o, true) / 2;
    o += 2;
  }
  if (flags & 0x0008) o += 2; // average cadence
  if (flags & 0x0010) {
    out.distanceM = dv.getUint16(o, true) | (dv.getUint8(o + 2) << 16);
    o += 3;
  }
  if (flags & 0x0020) {
    out.resistance = dv.getInt16(o, true);
    o += 2;
  }
  if (flags & 0x0040) {
    out.power = dv.getInt16(o, true);
    o += 2;
  }
  if (flags & 0x0080) o += 2; // average power
  if (flags & 0x0100) o += 5; // expended energy (total, per hour, per minute)
  if (flags & 0x0200) {
    out.heartRate = dv.getUint8(o);
    o += 1;
  }
  return out;
}

export interface CyclingPowerData {
  power: number;
  /** Cumulative crank revolutions + last event time (1/1024 s) if present. */
  crank?: { revs: number; time: number };
  /** Cumulative wheel revolutions + last event time (1/2048 s) if present. */
  wheel?: { revs: number; time: number };
}

export function parseCyclingPower(dv: DataView): CyclingPowerData {
  const flags = dv.getUint16(0, true);
  const power = dv.getInt16(2, true);
  let o = 4;
  const out: CyclingPowerData = { power };
  if (flags & 0x0001) o += 1; // pedal power balance
  if (flags & 0x0004) o += 2; // accumulated torque
  if (flags & 0x0010) {
    out.wheel = { revs: dv.getUint32(o, true), time: dv.getUint16(o + 4, true) };
    o += 6;
  }
  if (flags & 0x0020) {
    out.crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true) };
    o += 4;
  }
  return out;
}

export interface CscData {
  wheel?: { revs: number; time: number };
  crank?: { revs: number; time: number };
}

export function parseCsc(dv: DataView): CscData {
  const flags = dv.getUint8(0);
  let o = 1;
  const out: CscData = {};
  if (flags & 0x01) {
    out.wheel = { revs: dv.getUint32(o, true), time: dv.getUint16(o + 4, true) };
    o += 6;
  }
  if (flags & 0x02) {
    out.crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true) };
    o += 4;
  }
  return out;
}

export function parseHeartRate(dv: DataView): number {
  const flags = dv.getUint8(0);
  return flags & 0x01 ? dv.getUint16(1, true) : dv.getUint8(1);
}

/**
 * Turns cumulative revolution counters (crank or wheel) into a rate.
 * Handles 16-bit counter / event-time rollover and sensors that repeat the
 * same event while coasting.
 */
export class RevolutionRate {
  private lastRevs = -1;
  private lastTime = -1;
  private lastChangeMs = 0;
  private rpm = 0;

  constructor(
    private readonly timeUnit: number, // ticks per second (1024 or 2048)
    private readonly revMask: number = 0xffff,
    public staleMs = 3000,
    private readonly startRpm = 0,
  ) {}

  /** Feed a sample, returns revolutions per minute. */
  update(revs: number, time: number, nowMs: number): number {
    if (this.lastRevs >= 0) {
      const dRevs = (revs - this.lastRevs + this.revMask + 1) & this.revMask;
      const dTicks = (time - this.lastTime + 0x10000) & 0xffff;
      if (dRevs > 0 && dTicks > 0) {
        const r = (dRevs * 60 * this.timeUnit) / dTicks;
        // Setting off again: the time since the last turn is mostly standing still, which would
        // read as a crawl. Assume an easy pace until the next turn gives a true reading.
        if (this.startRpm && this.rpm === 0 && r < this.startRpm) this.rpm = this.startRpm;
        // Reject absurd spikes (e.g. after a long reconnect gap).
        else if (r < 250) this.rpm = r;
        this.lastChangeMs = nowMs;
      } else if (nowMs - this.lastChangeMs > this.staleMs) {
        this.rpm = 0;
      }
    } else {
      this.lastChangeMs = nowMs;
    }
    this.lastRevs = revs;
    this.lastTime = time;
    return this.rpm;
  }

  /** Call periodically so the rate drops to 0 when the sensor stops sending. */
  current(nowMs: number): number {
    if (nowMs - this.lastChangeMs > this.staleMs) this.rpm = 0;
    return this.rpm;
  }
}

/** Builds FTMS control point commands. */
export const FtmsCommand = {
  requestControl: () => new Uint8Array([0x00]),
  reset: () => new Uint8Array([0x01]),
  start: () => new Uint8Array([0x07]),
  setTargetPower(watts: number): Uint8Array {
    const w = Math.max(0, Math.min(2000, Math.round(watts)));
    return new Uint8Array([0x05, w & 0xff, (w >> 8) & 0xff]);
  },
  /** Resistance level in percent (0..100), FTMS unit is 0.1. */
  setTargetResistance(pct: number): Uint8Array {
    const r = Math.max(0, Math.min(255, Math.round(pct * 2.54)));
    return new Uint8Array([0x04, r]);
  },
  setSimulation(gradePct: number, crr = 0.004, cw = 0.51, windMs = 0): Uint8Array {
    const buf = new DataView(new ArrayBuffer(7));
    buf.setUint8(0, 0x11);
    buf.setInt16(1, Math.round(windMs * 1000), true);
    buf.setInt16(3, Math.round(Math.max(-40, Math.min(40, gradePct)) * 100), true);
    buf.setUint8(5, Math.max(0, Math.min(255, Math.round(crr * 10000))));
    buf.setUint8(6, Math.max(0, Math.min(255, Math.round(cw * 100))));
    return new Uint8Array(buf.buffer);
  },
};

// ---------------------------------------------------------------------------
// Feature / status / control-point helpers (used by the sensor settings UI).
// ---------------------------------------------------------------------------

export const hex = (dv: DataView) =>
  Array.from({ length: dv.byteLength }, (_, i) => dv.getUint8(i).toString(16).padStart(2, '0')).join(' ');

export interface FtmsFeatures {
  machine: string[];
  targets: string[];
  power: boolean;
  resistance: boolean;
  simulation: boolean;
  spinDown: boolean;
}

/** Fitness Machine Feature characteristic (0x2ACC): two uint32 bit fields. */
export function parseFtmsFeatures(dv: DataView): FtmsFeatures {
  const m = dv.getUint32(0, true);
  const t = dv.byteLength >= 8 ? dv.getUint32(4, true) : 0;
  const machineBits: [number, string][] = [
    [1, 'cadence'], [2, 'distance'], [7, 'resistance level'], [9, 'energy'], [10, 'heart rate'], [14, 'power'],
  ];
  const targetBits: [number, string][] = [
    [0, 'speed'], [1, 'incline'], [2, 'resistance'], [3, 'power (ERG)'], [13, 'simulation (SIM)'],
    [14, 'wheel circumference'], [15, 'spin-down'], [16, 'cadence'],
  ];
  return {
    machine: machineBits.filter(([b]) => m & (1 << b)).map(([, n]) => n),
    targets: targetBits.filter(([b]) => t & (1 << b)).map(([, n]) => n),
    power: !!(t & (1 << 3)),
    resistance: !!(t & (1 << 2)),
    simulation: !!(t & (1 << 13)),
    spinDown: !!(t & (1 << 15)),
  };
}

export interface CpsFeatures {
  list: string[];
  crankData: boolean;
  wheelData: boolean;
  offsetCompensation: boolean;
  crankLengthAdjust: boolean;
}

/** Cycling Power Feature characteristic (0x2A65). */
export function parseCpsFeatures(dv: DataView): CpsFeatures {
  const f = dv.getUint32(0, true);
  const bits: [number, string][] = [
    [0, 'pedal balance'], [1, 'torque'], [2, 'wheel revolutions'], [3, 'crank revolutions'],
    [7, 'accumulated energy'], [9, 'zero offset calibration'], [12, 'crank length setting'],
  ];
  return {
    list: bits.filter(([b]) => f & (1 << b)).map(([, n]) => n),
    wheelData: !!(f & (1 << 2)),
    crankData: !!(f & (1 << 3)),
    offsetCompensation: !!(f & (1 << 9)),
    crankLengthAdjust: !!(f & (1 << 12)),
  };
}

/** CSC Feature characteristic (0x2A5C). */
export function parseCscFeatures(dv: DataView): string[] {
  const f = dv.getUint16(0, true);
  const out: string[] = [];
  if (f & 1) out.push('wheel revolutions (speed)');
  if (f & 2) out.push('crank revolutions (cadence)');
  if (f & 4) out.push('multiple sensor locations');
  return out;
}

/** Human readable Fitness Machine Status (0x2ADA) notification. */
export function describeFtmsStatus(dv: DataView): string {
  const op = dv.getUint8(0);
  switch (op) {
    case 0x01: return 'Trainer reset';
    case 0x02: return 'Stopped / paused by user';
    case 0x04: return 'Started / resumed';
    case 0x07: return `Target resistance ${(dv.getUint8(1) / 10).toFixed(1)}`;
    case 0x08: return `Target power ${dv.getInt16(1, true)} W`;
    case 0x12: return `Simulation grade ${(dv.getInt16(3, true) / 100).toFixed(1)}%`;
    case 0x14: {
      const s = dv.getUint8(1);
      return (
        { 1: 'Spin-down requested', 2: 'Spin-down successful ✔', 3: 'Spin-down error ✘', 4: 'Stop pedalling now' } as Record<number, string>
      )[s] ?? `Spin-down status ${s}`;
    }
    case 0xff: return 'Control permission lost (another app took control?)';
    default: return `Status 0x${op.toString(16)}`;
  }
}

export const FTMS_RESULT: Record<number, string> = {
  1: 'success',
  2: 'not supported',
  3: 'invalid parameter',
  4: 'operation failed',
  5: 'control not permitted',
};

export const CPS_RESULT: Record<number, string> = {
  1: 'success',
  2: 'not supported',
  3: 'invalid parameter',
  4: 'operation failed',
};

export const FtmsSpinDown = {
  start: () => new Uint8Array([0x13, 0x01]),
  /** Response to start: [0x80, 0x13, result, lowSpeed u16 (0.01 km/h), highSpeed u16]. */
  parseTargets(dv: DataView): { low: number; high: number } | null {
    if (dv.byteLength < 7) return null;
    return { low: dv.getUint16(3, true) / 100, high: dv.getUint16(5, true) / 100 };
  },
};

export const CpsCommand = {
  requestOffsetCompensation: () => new Uint8Array([0x0c]),
  /** Crank length in millimetres (resolution 0.5 mm). */
  setCrankLength(mm: number): Uint8Array {
    const v = Math.round(mm * 2);
    return new Uint8Array([0x04, v & 0xff, (v >> 8) & 0xff]);
  },
  getCrankLength: () => new Uint8Array([0x05]),
};
