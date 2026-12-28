/**
 * Visual themes for routes. The default is the alpine look; "critter" is a
 * bright, cheerful creature-filled overworld (original design).
 */
export type ThemeId = 'alpine' | 'critter' | 'puncak' | 'jakarta';

export interface Theme {
  id: ThemeId;
  sky: { top: string; horizon: string };
  hemi: { sky: string; ground: string; intensity: number };
  sun: { color: string; intensity: number };
  terrain: { grass: string; dry: string; rock: string; snow: string; sand: string; hillAmp: number; snow_: boolean };
  road: 'asphalt' | 'dirt';
  shoulder: string;
  water: string;
  trees: { pineShare: number; pine: [string, string]; leafy: string; leafyRound: boolean; trunk: string };
  mountains: { rock: string; peak: string; heightScale: number; rounded: boolean };
  houses: { walls: string[]; roofs: string[] };
  arches: { start: string; startBg: string; startFg: string; summit: string; summitBg: string };
  clouds: string;
  extras: { flowers: number; tallGrass: number; critters: number; windmill: boolean };
}

const ALPINE: Theme = {
    id: 'alpine',
    sky: { top: '#3f7fc8', horizon: '#9cc7e8' },
    hemi: { sky: '#dfefff', ground: '#4a5a2a', intensity: 1.6 },
    sun: { color: '#fff3d6', intensity: 2.2 },
    terrain: { grass: '#6f9a3a', dry: '#a5a35a', rock: '#8a8478', snow: '#f4f6f8', sand: '#d8c890', hillAmp: 140, snow_: true },
    road: 'asphalt',
    shoulder: '#9c8d6c',
    water: '#3b78a8',
    trees: { pineShare: 0.6, pine: ['#2f5d34', '#3a6e3c'], leafy: '#5d8a35', leafyRound: false, trunk: '#6b4a2f' },
    mountains: { rock: '#6d7a8c', peak: '#f5f7fa', heightScale: 1, rounded: false },
    houses: { walls: ['#e8dcc0', '#d9b48f', '#f2efe6', '#c9d6df'], roofs: ['#8b3a2b', '#5a4a3a', '#3d4f63'] },
    arches: { start: 'START / FINISH', startBg: '#1b1b1b', startFg: '#ffffff', summit: 'KOM', summitBg: '#c8102e' },
    clouds: '#f4f8fc',
    extras: { flowers: 0, tallGrass: 0, critters: 0, windmill: false },
  };

export const THEMES: Record<ThemeId, Theme> = {
  alpine: ALPINE,
  puncak: {
    ...ALPINE,
    id: 'puncak',
    sky: { top: '#4a86c4', horizon: '#c3dbe4' },
    hemi: { sky: '#e6f3f5', ground: '#40602a', intensity: 1.7 },
    terrain: { ...ALPINE.terrain, grass: '#55862f', dry: '#7f9a45', rock: '#6f6a55', snow_: false },
    trees: { pineShare: 0.35, pine: ['#2f6335', '#3c7440'], leafy: '#4a8a33', leafyRound: true, trunk: '#5f4630' },
    arches: { start: 'CIAWI', startBg: '#0b6b3a', startFg: '#ffffff', summit: 'PUNCAK PASS · 1.450 m', summitBg: '#0b6b3a' },
  },
  jakarta: {
    ...ALPINE,
    id: 'jakarta',
    sky: { top: '#5b93c6', horizon: '#d3dee0' },
    hemi: { sky: '#eef4f6', ground: '#6a6658', intensity: 1.75 },
    sun: { color: '#fff0d2', intensity: 2.1 },
    terrain: { ...ALPINE.terrain, grass: '#628f3c', dry: '#98a052', snow_: false },
    trees: { pineShare: 0, pine: ['#2f6335', '#3c7440'], leafy: '#4a8432', leafyRound: true, trunk: '#6a5238' },
    arches: { start: 'CINERE', startBg: '#0b4f9c', startFg: '#ffffff', summit: 'MONAS', summitBg: '#c8102e' },
  },
  critter: {
    id: 'critter',
    sky: { top: '#3d9cf5', horizon: '#c4ecff' },
    hemi: { sky: '#f2fbff', ground: '#5f8f3a', intensity: 1.9 },
    sun: { color: '#fff6dc', intensity: 2.0 },
    terrain: { grass: '#57c241', dry: '#9bd957', rock: '#c2a578', snow: '#7fd06a', sand: '#f2dc8c', hillAmp: 80, snow_: false },
    road: 'dirt',
    shoulder: '#b99a62',
    water: '#3fa7e8',
    trees: { pineShare: 0.3, pine: ['#2e8b57', '#3aa866'], leafy: '#3fb83a', leafyRound: true, trunk: '#8a5a33' },
    mountains: { rock: '#4f9e5c', peak: '#86cf6c', heightScale: 0.55, rounded: true },
    houses: { walls: ['#fbf6ea', '#f4ead2', '#ffffff', '#f6e2c4'], roofs: ['#e0453a', '#3a7be0', '#f0a030', '#3fae5a', '#9a5ad0'] },
    arches: { start: 'CRITTER VALLEY', startBg: '#2f9e44', startFg: '#fffbe6', summit: 'HILLTOP', summitBg: '#f08c00' },
    clouds: '#ffffff',
    extras: { flowers: 2600, tallGrass: 1400, critters: 36, windmill: true },
  },
};
