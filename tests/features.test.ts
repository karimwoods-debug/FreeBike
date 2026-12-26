import { describe, expect, it } from 'vitest';
import {
  CpsCommand,
  describeFtmsStatus,
  FtmsSpinDown,
  hex,
  parseCpsFeatures,
  parseCscFeatures,
  parseFtmsFeatures,
} from '../src/ble/parsers';
import { loadSettings, DEFAULT_SETTINGS } from '../src/settings';

const dv = (bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);
const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

describe('feature parsing', () => {
  it('FTMS features: ERG, SIM, resistance, spin-down', () => {
    const machine = (1 << 1) | (1 << 14);
    const targets = (1 << 2) | (1 << 3) | (1 << 13) | (1 << 15);
    const f = parseFtmsFeatures(dv([...u32(machine), ...u32(targets)]));
    expect(f.power && f.simulation && f.resistance && f.spinDown).toBe(true);
    expect(f.machine).toEqual(['cadence', 'power']);
    expect(f.targets).toContain('spin-down');
  });
  it('FTMS features without target bits', () => {
    const f = parseFtmsFeatures(dv(u32(1 << 14)));
    expect(f.power).toBe(false);
    expect(f.spinDown).toBe(false);
  });
  it('CPS features: offset compensation + crank length', () => {
    const f = parseCpsFeatures(dv(u32((1 << 3) | (1 << 9) | (1 << 12))));
    expect(f.crankData && f.offsetCompensation && f.crankLengthAdjust).toBe(true);
    expect(f.wheelData).toBe(false);
  });
  it('CSC features', () => {
    expect(parseCscFeatures(dv([0x02, 0x00]))).toEqual(['crank revolutions (cadence)']);
    expect(parseCscFeatures(dv([0x03, 0x00])).length).toBe(2);
  });
});

describe('status, commands, hex', () => {
  it('describes spin-down status', () => {
    expect(describeFtmsStatus(dv([0x14, 0x04]))).toMatch(/Stop pedalling/);
    expect(describeFtmsStatus(dv([0x14, 0x02]))).toMatch(/successful/);
    expect(describeFtmsStatus(dv([0x08, 0xc8, 0x00]))).toBe('Target power 200 W');
    expect(describeFtmsStatus(dv([0xff]))).toMatch(/permission/);
  });
  it('parses spin-down targets', () => {
    expect(FtmsSpinDown.parseTargets(dv([0x80, 0x13, 0x01, 0xd0, 0x07, 0x80, 0x0c]))).toEqual({ low: 20, high: 32 });
    expect(FtmsSpinDown.parseTargets(dv([0x80, 0x13, 0x01]))).toBeNull();
  });
  it('encodes crank length in half millimetres', () => {
    expect([...CpsCommand.setCrankLength(172.5)]).toEqual([0x04, 345 & 0xff, 345 >> 8]);
  });
  it('formats hex', () => {
    expect(hex(dv([0x02, 0xab, 0x0f]))).toBe('02 ab 0f');
  });
});

describe('settings migration', () => {
  it('upgrades v0.1 flat settings', () => {
    const store: Record<string, string> = {
      'freebike.settings.v1': JSON.stringify({ riderKg: 80, quality: 'low', bots: false, units: 'imperial' }),
    };
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => void (store[k] = v),
    } as Storage;
    const s = loadSettings();
    expect(s.riderKg).toBe(80);
    expect(s.units).toBe('imperial');
    expect(s.botCount).toBe(0);
    expect(s.video.preset).toBe('low');
    expect(s.video.renderHeight).toBe(360);
    expect(s.sensors.wheelCircumferenceMm).toBe(DEFAULT_SETTINGS.sensors.wheelCircumferenceMm);
    expect(s.audio.master).toBe(DEFAULT_SETTINGS.audio.master);
  });

  it('moves the old PS2 default to smooth once, but keeps a deliberate PS2 choice', () => {
    let saved = JSON.stringify({ video: { preset: 'ps2', renderHeight: 448, pixelated: true } });
    (globalThis as unknown as { localStorage: Storage }).localStorage = { getItem: () => saved } as unknown as Storage;
    expect(loadSettings().video).toMatchObject({ preset: 'smooth', renderHeight: 600, adaptive: true });
    saved = JSON.stringify({ video: { preset: 'ps2', renderHeight: 448, pixelated: true, adaptive: true } });
    expect(loadSettings().video).toMatchObject({ preset: 'ps2', renderHeight: 448, pixelated: true });
  });
});
