import type { UltraMood } from '../world/route';

type RGB = [number, number, number];

/** What makes each Ultra route look like its own place. Colours are linear. */
export interface Mood {
  /** Sun height in degrees (29 to 48: the sky photo is stretched to match). */
  elevation: number;
  sun: string;
  sunPower: number;
  /** Tints the sky photo. */
  sky: RGB;
  /** Haze looking away from and towards the sun. */
  hazeCool: RGB;
  hazeWarm: RGB;
  fog: number;
  /** Mist: height (m) over which it thins out above the lake, and density per metre at the water. */
  mist: { height: number; density: number };
  /** Final colour grade. */
  grade: { saturation: number; shadows: RGB; lights: RGB };
  grass: RGB;
  /** Share of dry meadow in the grass, -1 to 1. */
  dry: number;
  /** Roadside blades: length and tint. */
  blades: number;
  bladeTint: RGB;
  /** Where pines take over from leafy trees (lower = more pines). */
  pines: number;
  leafTint: RGB;
  /** Height above which the ground is snowy. */
  snowLine: number;
  /** Peaks: height, how far the forest climbs (m), and where the snow starts (m). */
  peaks: { height: number; forest: number; snow: number; green: RGB };
  water: string;
  /** Rain has just stopped: shining roads and puddles. */
  wet?: boolean;
}

const LAKE: Mood = {
  elevation: 34, sun: '#ffe9c8', sunPower: 4.6, sky: [1, 1, 1],
  hazeCool: [0.46, 0.6, 0.78], hazeWarm: [0.95, 0.86, 0.72], fog: 0.00042,
  mist: { height: 7, density: 0.009 },
  grade: { saturation: 1.1, shadows: [0.97, 1, 1.05], lights: [1.03, 1, 0.96] },
  grass: [1, 1, 1], dry: 0, blades: 1, bladeTint: [1, 1, 1], pines: 0.02, leafTint: [1, 1, 1], snowLine: 1e5,
  peaks: { height: 1, forest: 230, snow: 470, green: [0.16, 0.272, 0.128] }, water: '#0a3440',
};

export const MOODS: Record<UltraMood, Mood> = {
  lake: LAKE,
  /** Deep pine woods in low golden light, mist in the valleys. */
  forest: {
    ...LAKE,
    elevation: 30, sun: '#ffd9a0', sunPower: 5.6, sky: [1.12, 1.05, 0.98],
    hazeCool: [0.44, 0.56, 0.66], hazeWarm: [1.05, 0.82, 0.54], fog: 0.0006,
    mist: { height: 12, density: 0.008 },
    grade: { saturation: 1.06, shadows: [0.94, 1.01, 1.04], lights: [1.06, 1, 0.91] },
    grass: [0.9, 0.98, 0.82], dry: 0.08, blades: 0.9, bladeTint: [0.9, 0.86, 0.8], pines: -0.3, leafTint: [1.05, 0.95, 0.8],
    peaks: { height: 0.8, forest: 420, snow: 640, green: [0.1, 0.19, 0.1] }, water: '#0a2c30',
  },
  /** A mountain pass: thin cold light, bare rock, snow at the top and cloud in the valley. */
  alpine: {
    ...LAKE,
    elevation: 44, sun: '#fff4e2', sunPower: 4.7, sky: [0.94, 1, 1.08],
    hazeCool: [0.5, 0.66, 0.9], hazeWarm: [0.92, 0.92, 0.9], fog: 0.0003,
    mist: { height: 20, density: 0.006 },
    grade: { saturation: 1.04, shadows: [0.94, 1, 1.09], lights: [1.01, 1, 0.99] },
    grass: [0.95, 0.92, 0.88], dry: 0.18, blades: 0.75, bladeTint: [1.05, 0.95, 0.85], pines: -0.22, leafTint: [0.9, 0.95, 0.9], snowLine: 180,
    peaks: { height: 1.55, forest: 150, snow: 330, green: [0.14, 0.2, 0.12] }, water: '#0b3f52',
  },
  /** Storybook meadows: high sun, fresh greens, round hills. */
  critter: {
    ...LAKE,
    elevation: 42, sun: '#fff0cf', sunPower: 4.8, sky: [0.94, 1.04, 1.1],
    hazeCool: [0.5, 0.72, 0.9], hazeWarm: [1, 0.93, 0.76], fog: 0.00036,
    mist: { height: 6, density: 0.006 },
    grade: { saturation: 1.12, shadows: [0.98, 1.01, 1.04], lights: [1.03, 1.01, 0.95] },
    grass: [1, 1.14, 0.86], dry: -0.22, blades: 0.95, bladeTint: [1, 1.24, 0.85], pines: 0.2, leafTint: [0.95, 1.12, 0.85],
    peaks: { height: 0.42, forest: 700, snow: 5000, green: [0.2, 0.42, 0.13] }, water: '#0b5068',
  },
  /** Tropical highlands: soft sun through humid air, deep greens. */
  puncak: {
    ...LAKE,
    elevation: 40, sun: '#ffeccb', sunPower: 4.5, sky: [0.98, 1.02, 1.03],
    hazeCool: [0.58, 0.7, 0.78], hazeWarm: [0.98, 0.93, 0.8], fog: 0.00055,
    grade: { saturation: 1.1, shadows: [0.97, 1.01, 1.02], lights: [1.03, 1.01, 0.95] },
    grass: [0.88, 1.08, 0.72], dry: -0.3, blades: 1.15, bladeTint: [0.9, 1.15, 0.75], pines: 0.28, leafTint: [0.82, 1.02, 0.72],
  },
  /** Late afternoon in the hills, just after rain. */
  cisarua: {
    ...LAKE,
    elevation: 29, sun: '#ffc27c', sunPower: 5.6, sky: [1.2, 0.98, 0.78],
    hazeCool: [0.66, 0.66, 0.64], hazeWarm: [1.15, 0.86, 0.54], fog: 0.0022,
    grade: { saturation: 1.05, shadows: [0.97, 1, 1.03], lights: [1.05, 1, 0.92] },
    grass: [0.85, 0.98, 0.7], dry: -0.2, blades: 1.2, bladeTint: [0.9, 1.05, 0.72], pines: 0.28, leafTint: [0.86, 0.98, 0.7],
    wet: true,
  },
  /** Big city in the late morning: warm, bright and hazy. */
  jakarta: {
    ...LAKE,
    elevation: 38, sun: '#ffe6bd', sunPower: 4.4, sky: [1.03, 1.02, 0.98],
    hazeCool: [0.66, 0.73, 0.78], hazeWarm: [1, 0.9, 0.74], fog: 0.00042,
    grade: { saturation: 1.06, shadows: [0.98, 1, 1.04], lights: [1.03, 1, 0.95] },
    grass: [0.92, 1.05, 0.75], dry: 0.05, pines: 9, leafTint: [0.8, 1, 0.7],
  },
};
