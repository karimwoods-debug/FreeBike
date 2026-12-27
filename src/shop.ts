/**
 * Credits, the garage and the shop. Pure logic (no DOM, no three.js) so it can
 * be unit-tested; everything is stored on the device.
 */
import type { RiderParams } from './sim/physics';
import type { RideSummary } from './recorder';

export type ItemKind = 'bike' | 'wheels' | 'helmet' | 'kit';
export type Surface = 'asphalt' | 'dirt';

/** Small, additive changes to the physics model. */
export interface Perks {
  kg?: number;
  cda?: number;
  /** Rolling resistance change as a fraction (-0.1 = 10% less), per surface. */
  asphalt?: number;
  dirt?: number;
}

export interface ShopItem {
  id: string;
  kind: ItemKind;
  name: string;
  price: number;
  blurb: string;
  perks?: Perks;
  /** Blender model name(s); see src/world/models.ts. */
  model?: string;
  front?: string;
  rear?: string;
  /** Colours: bikes offer several paints [main, second]; others have one set. */
  paints?: [string, string][];
  colors?: Record<string, string>;
}

export const ITEMS: ShopItem[] = [
  // ---- bikes: each has its own frame, wheels and character
  { id: 'heritage', kind: 'bike', name: 'Heritage Steel', price: 0, model: 'bike_classic', front: 'wheel_classic_f', rear: 'wheel_classic_r', blurb: 'Slim steel tubes and gum tape. Everyone starts here.', paints: [['#c8382a', '#f4efe2'], ['#1f5f8b', '#f4efe2'], ['#2f7d4f', '#f2d24b'], ['#e9e2d0', '#c8382a']] },
  { id: 'trailhand', kind: 'bike', name: 'Trailhand', price: 900, model: 'bike_gravel', front: 'wheel_gravel_f', rear: 'wheel_gravel_r', blurb: 'Knobbly tyres and packed bags. At home on Critter Valley dirt.', perks: { kg: 0.4, asphalt: 0.05, dirt: -0.25 }, paints: [['#c9793a', '#f4efe2'], ['#5f7f6b', '#f4efe2'], ['#3d4a5c', '#f2b705'], ['#e3d6bd', '#5c6b45']] },
  { id: 'ridgeline', kind: 'bike', name: 'Ridgeline SL', price: 2400, model: 'bike_climber', front: 'wheel_climber_f', rear: 'wheel_climber_r', blurb: 'Featherweight climber for the Alpine Grinder.', perks: { kg: -2.2, cda: -0.003 }, paints: [['#f1f3f2', '#e8452c'], ['#1d2a3a', '#58c4e8'], ['#e94f7c', '#fff3e6'], ['#8fd3c8', '#1d2a3a']] },
  { id: 'slipstream', kind: 'bike', name: 'Slipstream', price: 3600, model: 'bike_aero', front: 'wheel_aero_f', rear: 'wheel_aero_r', blurb: 'Deep tubes, deep wheels. Made for flat-out item races.', perks: { kg: -0.8, cda: -0.018 }, paints: [['#1656c9', '#f4f6f8'], ['#14181d', '#ff5a3c'], ['#ffc72c', '#14181d'], ['#d9dee3', '#1656c9']] },
  { id: 'chrono', kind: 'bike', name: 'Chrono TT', price: 5600, model: 'bike_tt', front: 'wheel_tt_f', rear: 'wheel_tt_r', blurb: 'Solid rear disc and long extensions. Fastest on the flat, heavy uphill.', perks: { kg: 0.6, cda: -0.034 }, paints: [['#14181d', '#ffd23f'], ['#f4f6f8', '#e8452c'], ['#6a35c9', '#38f2d0'], ['#0f6e5c', '#f4efe2']] },
  { id: 'comet', kind: 'bike', name: 'Comet', price: 9000, model: 'bike_comet', front: 'wheel_comet_f', rear: 'wheel_comet_f', blurb: 'Hubless wheels, glowing seams. Nobody knows who built it.', perks: { kg: -1.6, cda: -0.028, asphalt: -0.08, dirt: -0.08 }, paints: [['#20233f', '#6a5cff'], ['#f3f4fa', '#ff4fa3'], ['#3a0f2e', '#ff8a3c'], ['#0e3b43', '#b8f26b']] },
  // ---- wheels
  { id: 'stock', kind: 'wheels', name: 'Stock wheels', price: 0, blurb: 'The set your bike came with.' },
  { id: 'feather', kind: 'wheels', name: 'Feather 25', price: 1200, front: 'wheel_climber_f', rear: 'wheel_climber_r', blurb: 'Shallow, light rims.', perks: { kg: -0.5 } },
  { id: 'deep', kind: 'wheels', name: 'Deep 60', price: 1800, front: 'wheel_aero_f', rear: 'wheel_aero_r', blurb: 'Tall carbon rims that slice the wind.', perks: { kg: 0.1, cda: -0.007 } },
  { id: 'disc', kind: 'wheels', name: 'Full Disc', price: 3000, front: 'wheel_aero_f', rear: 'wheel_tt_r', blurb: 'A solid rear disc with that whoomp-whoomp sound.', perks: { kg: 0.4, cda: -0.011 } },
  { id: 'halo', kind: 'wheels', name: 'Halo', price: 4200, front: 'wheel_comet_f', rear: 'wheel_comet_f', blurb: 'Hubless light rings. Very smooth, very showy.', perks: { cda: -0.006, asphalt: -0.06, dirt: -0.06 } },
  // ---- helmets
  { id: 'vento', kind: 'helmet', name: 'Vento', price: 0, model: 'helmet_road', blurb: 'Light and airy road helmet.', colors: { shell: '#f5f5f2', accent: '#e8452c' } },
  { id: 'casquette', kind: 'helmet', name: 'Casquette', price: 300, model: 'helmet_cap', blurb: 'Cotton cap with a short peak. Indoor riding only!', colors: { shell: '#ffd23f', accent: '#1d2a3a' } },
  { id: 'critter-ears', kind: 'helmet', name: 'Critter Ears', price: 800, model: 'helmet_ears', blurb: 'Blend in with the herd. The herd is not fooled.', colors: { shell: '#e2914a', accent: '#ffd9c2' } },
  { id: 'teardrop', kind: 'helmet', name: 'Teardrop', price: 1800, model: 'helmet_aero', blurb: 'Time-trial shell with a built-in visor.', perks: { cda: -0.005 }, colors: { shell: '#f5f5f2', accent: '#1656c9' } },
  { id: 'crown', kind: 'helmet', name: 'Hill Crown', price: 5000, model: 'helmet_crown', blurb: 'For riders who own the climb.', colors: { shell: '#7a1f3d', accent: '#f5bd2e', glow: '#ff4f6d' } },
  // ---- kits
  { id: 'club', kind: 'kit', name: 'Club kit', price: 0, blurb: 'Pick any jersey colour.' },
  { id: 'hillside', kind: 'kit', name: 'Hillside', price: 400, blurb: 'Forest green with mustard trim.', colors: { jersey: '#2f6b4a', jersey2: '#f0b429', shorts: '#1d2a22', sock: '#f0b429', shoe: '#f2f2f0' } },
  { id: 'seabreeze', kind: 'kit', name: 'Sea Breeze', price: 600, blurb: 'Cool aqua and navy.', colors: { jersey: '#59c3c9', jersey2: '#1d3557', shorts: '#1d3557', sock: '#f7f3ea', shoe: '#1d3557' } },
  { id: 'flamingo', kind: 'kit', name: 'Flamingo', price: 900, blurb: 'Loud pink, white shoes, no regrets.', colors: { jersey: '#ff5f8f', jersey2: '#fff1e0', shorts: '#5a1f3a', sock: '#ff5f8f', shoe: '#ffffff' } },
  { id: 'nightshift', kind: 'kit', name: 'Night Shift', price: 1400, blurb: 'Black with electric lime.', colors: { jersey: '#1a1d24', jersey2: '#c6ff3d', shorts: '#14161a', sock: '#c6ff3d', shoe: '#c6ff3d' } },
  { id: 'leader', kind: 'kit', name: "Leader's Yellow", price: 3000, blurb: 'The one everybody chases.', colors: { jersey: '#ffd23f', jersey2: '#ffffff', shorts: '#23262b', sock: '#ffd23f', shoe: '#ffffff' } },
];

const byId = new Map(ITEMS.map((i) => [i.id, i]));
export const item = (id: string): ShopItem => byId.get(id)!;
const STARTERS: Record<ItemKind, string> = { bike: 'heritage', wheels: 'stock', helmet: 'vento', kit: 'club' };

export interface Garage {
  credits: number;
  /** Lifetime total, for bragging. */
  earned: number;
  owned: string[];
  equipped: Record<ItemKind, string>;
  /** Paint index per bike id. */
  paint: Record<string, number>;
}

export function newGarage(credits = 0): Garage {
  return { credits, earned: credits, owned: Object.values(STARTERS), equipped: { ...STARTERS }, paint: {} };
}

export type BuyResult = 'ok' | 'owned' | 'poor';

export function buy(g: Garage, id: string): BuyResult {
  if (g.owned.includes(id)) return 'owned';
  const it = item(id);
  if (g.credits < it.price) return 'poor';
  g.credits -= it.price;
  g.owned.push(id);
  equip(g, id);
  return 'ok';
}

export function equip(g: Garage, id: string): boolean {
  if (!g.owned.includes(id)) return false;
  const { kind } = item(id);
  // Another bike arrives on its own wheels, exactly as the shop shows it.
  if (kind === 'bike' && g.equipped.bike !== id) g.equipped.wheels = STARTERS.wheels;
  g.equipped[kind] = id;
  return true;
}

/** Physics with the equipped gear applied on top of the rider's own numbers. */
export function withGear(base: RiderParams, equipped: Garage['equipped'], surface: Surface): RiderParams {
  let { bikeKg, cda } = base;
  let roll = 1;
  for (const id of Object.values(equipped)) {
    const p = item(id).perks;
    if (!p) continue;
    bikeKg += p.kg ?? 0;
    cda += p.cda ?? 0;
    roll += p[surface] ?? 0;
  }
  return { ...base, bikeKg: Math.max(4, bikeKg), cda: Math.max(0.2, cda), crr: base.crr * Math.max(0.5, roll) };
}

/** Short, honest description of what an item changes. */
export function perkText(p?: Perks): string[] {
  if (!p) return [];
  const pct = (v: number) => `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}%`;
  const out: string[] = [];
  if (p.kg) out.push(`${p.kg > 0 ? '+' : '−'}${Math.abs(p.kg)} kg`);
  if (p.cda) out.push(`${pct(p.cda / 0.32)} air drag`);
  if (p.asphalt !== undefined && p.asphalt === p.dirt) out.push(`${pct(p.asphalt)} rolling drag`);
  else {
    if (p.dirt) out.push(`${pct(p.dirt)} drag on dirt`);
    if (p.asphalt) out.push(`${pct(p.asphalt)} drag on tarmac`);
  }
  return out;
}

// ------------------------------------------------------------- earning ----

export const EARN = {
  perKm: 40,
  perClimbM: 0.3,
  perKj: 0.5,
  racePlace: [300, 200, 120, 60, 30],
  raceHit: 10,
  stampede: 100,
  critter: 15,
  allCritters: 300,
  workout: 150,
  level: { easy: 0.75, normal: 1, hard: 1.4 },
  /** Simulator / on-screen power earns this share. */
  simShare: 0.25,
  minSeconds: 10,
};

export interface EarnInput {
  ride: Pick<RideSummary, 'durationS' | 'distanceM' | 'elevationGainM' | 'kj'>;
  /** 0..1 share of the ride driven by real sensors. */
  sensorShare: number;
  /** Debug shortcuts were used: no game bonuses, skipped metres don't count. */
  cheated?: boolean;
  skippedM?: number;
  race?: { place: number | null; distanceM: number; level: keyof typeof EARN.level; hits: number };
  chase?: { escaped: number; level: keyof typeof EARN.level };
  critters?: { befriended: number; total: number };
  workoutDone?: boolean;
}

export interface Earnings {
  total: number;
  lines: { label: string; credits: number }[];
  /** True when the simulator share reduced the payout. */
  reduced: boolean;
}

export function earnings(e: EarnInput): Earnings {
  const none: Earnings = { total: 0, lines: [], reduced: false };
  if (e.ride.durationS <= EARN.minSeconds) return none;
  const share = Math.max(0, Math.min(1, e.sensorShare));
  const mult = share + (1 - share) * EARN.simShare;
  const lines: Earnings['lines'] = [];
  const add = (label: string, v: number) => {
    const credits = Math.round(v * mult);
    if (credits > 0) lines.push({ label, credits });
  };
  add('Distance', (Math.max(0, e.ride.distanceM - (e.skippedM ?? 0)) / 1000) * EARN.perKm);
  if (!e.cheated) add('Climbing', e.ride.elevationGainM * EARN.perClimbM);
  add('Work', e.ride.kj * EARN.perKj);
  if (!e.cheated) {
    if (e.race?.place) {
      const len = Math.max(1, Math.min(3, e.race.distanceM / 3000));
      add(`Race: place ${e.race.place}`, (EARN.racePlace[e.race.place - 1] ?? 0) * len * EARN.level[e.race.level]);
      add('Hits landed', e.race.hits * EARN.raceHit);
    }
    if (e.chase) add('Stampedes escaped', e.chase.escaped * EARN.stampede * EARN.level[e.chase.level]);
    if (e.critters) {
      add('Creatures befriended', e.critters.befriended * EARN.critter);
      if (e.critters.total > 0 && e.critters.befriended >= e.critters.total) add('All creatures!', EARN.allCritters);
    }
    if (e.workoutDone) add('Workout completed', EARN.workout);
  }
  return { total: lines.reduce((a, l) => a + l.credits, 0), lines, reduced: mult < 0.995 };
}

export function deposit(g: Garage, credits: number) {
  g.credits += credits;
  g.earned += credits;
}

// ------------------------------------------------------------- storage ----

const KEY = 'freebike.garage.v1';

export const WELCOME = 250;

/** First run: a welcome gift, plus something for rides done before the shop existed. */
export function welcomeCredits(history: RideSummary[]): number {
  const km = history.reduce((a, r) => a + (r.distanceM || 0), 0) / 1000;
  return WELCOME + Math.min(2000, Math.round(km * EARN.perKm));
}

export function loadGarage(history: RideSummary[] = []): Garage {
  let o: Partial<Garage> | null = null;
  try {
    o = JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    /* corrupt: start fresh */
  }
  if (!o || typeof o !== 'object') {
    const g = newGarage(welcomeCredits(history));
    saveGarage(g);
    return g;
  }
  return readGarage(o);
}

/** Garage from saved data that may be damaged or from another version of the app. */
export function readGarage(o: Partial<Garage>): Garage {
  const num = (v: unknown) => (typeof v === 'number' && isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const g = newGarage();
  g.credits = num(o.credits);
  g.earned = Math.max(g.credits, num(o.earned));
  if (Array.isArray(o.owned)) for (const id of o.owned) if (byId.has(id) && !g.owned.includes(id)) g.owned.push(id);
  for (const kind of ['bike', 'wheels', 'helmet', 'kit'] as const) {
    const id = o.equipped?.[kind];
    if (id && byId.get(id)?.kind === kind) equip(g, id);
  }
  for (const [id, i] of Object.entries(o.paint ?? {})) if (byId.get(id)?.paints?.[i]) g.paint[id] = i;
  return g;
}

export function saveGarage(g: Garage) {
  try {
    localStorage.setItem(KEY, JSON.stringify(g));
  } catch {
    /* storage full or blocked */
  }
}
