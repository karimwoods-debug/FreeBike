import { DEFAULT_COACH, readCoach, type CoachPlan } from './coach';
import { DEFAULT_SENSOR_CONFIG, type SensorConfig } from './ble/devices';

export type Preset = 'smooth' | 'ps2' | 'low' | 'high' | 'ultra' | 'custom';
export type Units = 'metric' | 'imperial';
export type Scenery = 'low' | 'medium' | 'high';
export type SpeedResponse = 'realistic' | 'responsive' | 'arcade';

/** Inertia multiplier per speed-response setting. */
export const SPEED_RESPONSE: Record<SpeedResponse, number> = { realistic: 1, responsive: 0.4, arcade: 0.2 };

export type KeepScreenOn = 'ride' | 'always' | 'off';
/** 'free' = free ride (Explore on creature routes); 'chase' only on creature routes. */
export type PlayMode = 'free' | 'friends' | 'open' | 'race' | 'chase';

export type CameraModeSetting = 'chase' | 'far' | 'side' | 'first';

export interface VideoSettings {
  preset: Preset;
  /** Internal render height in pixels; 0 = native resolution. */
  renderHeight: number;
  /** Chunky nearest-neighbour upscaling (PS2 look) vs smooth. */
  pixelated: boolean;
  /** Fog far distance in metres. */
  viewDistance: number;
  fov: number;
  /** 0 = unlimited (display refresh rate). */
  fpsCap: number;
  /** Terrain detail + tree count. Applies on the next ride. */
  scenery: Scenery;
  /** Textured, fully lit graphics on routes that support them (needs a one-time download). */
  ultra: boolean;
  /** Lower the resolution automatically when frames get slow. */
  adaptive: boolean;
  camera: CameraModeSetting;
}

export interface AudioSettings {
  muted: boolean;
  master: number; // 0..1
  ambience: number; // wind / road / freewheel
  effects: number; // beeps, chimes
  intervalBeeps: boolean;
  /** Speak the coach's cues aloud. */
  coachVoice: boolean;
}

export interface HudSettings {
  minimap: boolean;
  standings: boolean;
  profile: boolean;
  fps: boolean;
}

export interface Settings {
  riderKg: number;
  bikeKg: number;
  ftp: number;
  /** Fraction (0..1) of the real grade sent to the trainer, like Zwift's trainer difficulty. */
  trainerDifficulty: number;
  units: Units;
  botCount: number;
  jersey: string;
  /** Which rider you are in Ultra graphics (src/ultra/pack.ts PEOPLE). */
  person: string;
  /** Seconds of power averaging shown in the HUD. */
  powerSmoothing: number;
  /** Stop the clock when not pedalling and stopped. */
  autoPause: boolean;
  /** How quickly the virtual speed follows power changes. */
  speedResponse: SpeedResponse;
  /** Stop the phone screen from sleeping. */
  keepScreenOn: KeepScreenOn;
  playMode: PlayMode;
  chaseLevel: 'easy' | 'normal' | 'hard';
  raceLevel: 'easy' | 'normal' | 'hard';
  /** Item Race length in metres; 0 = one full lap. */
  raceLength: number;
  /** Show the 🐞 debug panel during rides. */
  debugTools: boolean;
  coach: CoachPlan;
  hud: HudSettings;
  video: VideoSettings;
  audio: AudioSettings;
  sensors: SensorConfig;
}

const KEY = 'freebike.settings.v1';

export const VIDEO_PRESETS: Record<Exclude<Preset, 'custom'>, Omit<VideoSettings, 'preset' | 'fov' | 'camera'>> = {
  smooth: { renderHeight: 600, pixelated: false, viewDistance: 2200, fpsCap: 60, scenery: 'medium', adaptive: true, ultra: false },
  ps2: { renderHeight: 448, pixelated: true, viewDistance: 2200, fpsCap: 60, scenery: 'medium', adaptive: true, ultra: false },
  low: { renderHeight: 360, pixelated: true, viewDistance: 1400, fpsCap: 30, scenery: 'low', adaptive: true, ultra: false },
  high: { renderHeight: 0, pixelated: false, viewDistance: 3000, fpsCap: 0, scenery: 'high', adaptive: true, ultra: false },
  ultra: { renderHeight: 720, pixelated: false, viewDistance: 3000, fpsCap: 30, scenery: 'high', adaptive: true, ultra: true },
};

export const DEFAULT_SETTINGS: Settings = {
  riderKg: 75,
  bikeKg: 9,
  ftp: 200,
  trainerDifficulty: 0.5,
  units: 'metric',
  botCount: 4,
  jersey: '#e8452c',
  person: 'mateo',
  powerSmoothing: 3,
  autoPause: true,
  speedResponse: 'responsive',
  keepScreenOn: 'ride',
  playMode: 'free',
  raceLevel: 'normal',
  raceLength: 3000,
  chaseLevel: 'normal',
  debugTools: false,
  coach: DEFAULT_COACH,
  hud: { minimap: true, standings: true, profile: true, fps: false },
  video: { preset: 'smooth', fov: 62, camera: 'chase', ...VIDEO_PRESETS.smooth },
  audio: { muted: false, master: 0.8, ambience: 0.6, effects: 0.8, intervalBeeps: true, coachVoice: true },
  sensors: structuredClone(DEFAULT_SENSOR_CONFIG),
};

export function loadSettings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return s;
    const o = JSON.parse(raw);
    // v0.1 flat fields
    if (typeof o.quality === 'string' && o.quality in VIDEO_PRESETS) {
      s.video = { ...s.video, preset: o.quality, ...VIDEO_PRESETS[o.quality as keyof typeof VIDEO_PRESETS] };
    }
    if (typeof o.bots === 'boolean' && o.botCount === undefined) s.botCount = o.bots ? 4 : 0;
    for (const k of ['riderKg', 'bikeKg', 'ftp', 'trainerDifficulty', 'units', 'botCount', 'jersey', 'person', 'powerSmoothing', 'autoPause', 'speedResponse', 'keepScreenOn', 'playMode', 'chaseLevel', 'raceLevel', 'raceLength', 'debugTools'] as const) {
      if (o[k] !== undefined) (s as unknown as Record<string, unknown>)[k] = o[k];
    }
    if (o.playMode === undefined && o.critterMode === 'chase') s.playMode = 'chase'; // v0.5
    s.coach = readCoach(o.coach);
    Object.assign(s.hud, o.hud);
    Object.assign(s.video, o.video);
    // v0.9 made "smooth" the default. Saves from before it carry no `adaptive`
    // flag, and "ps2" was simply the old default, so move those along once.
    if (o.video && o.video.adaptive === undefined && o.video.preset === 'ps2') Object.assign(s.video, { preset: 'smooth', ...VIDEO_PRESETS.smooth });
    Object.assign(s.audio, o.audio);
    if (o.sensors) {
      Object.assign(s.sensors, { ...o.sensors, sources: { ...s.sensors.sources, ...o.sensors.sources } });
    }
  } catch {
    /* ignore corrupt settings */
  }
  return s;
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
