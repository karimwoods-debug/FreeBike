/** Other people's riders: what comes over the wire, and how they move between updates. */
import { ITEMS, type ItemKind } from '../shop';
import { HIJABI, type RiderLook } from '../world/rider';

/** One position update. */
export interface Pos {
  /** Metres along the route, laps included. */
  d: number;
  /** Speed, m/s. */
  v: number;
  /** Watts. */
  w: number;
  /** Cadence, rpm. */
  c: number;
  /** Server time, ms. */
  t: number;
}

export const MAX_RIDERS = 8;

/** Open rides anybody can join: one numbered set per map, so everyone finds the same ones. */
export const openRideId = (seed: number, n: number) => `open-ride-${String(seed).padStart(4, '0')}-${String(n).padStart(2, '0')}`;
export const openRideSeed = (id: string) => {
  const m = id.match(/^open-ride-(\d{4})-\d\d$/);
  return m ? Number(m[1]) : null;
};

/** Riders this person never wants to see, kept on this device. */
const HIDDEN = 'freebike.hidden.v1';
export function hiddenRiders(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((u) => typeof u === 'string') : []);
  } catch {
    return new Set();
  }
}
export function hideRider(uid: string, hide = true) {
  const all = hiddenRiders();
  if (hide) all.add(uid);
  else all.delete(uid);
  localStorage.setItem(HIDDEN, JSON.stringify([...all].slice(-500)));
}

/** Side of the road by joining place, so nobody rides inside somebody else. */
const LANES = [1.4, 0.1, 2.5, -1.2, 0.75, -2.3, 1.95, -0.55];
/** Everybody works this out from the same list, so all screens agree. */
export const laneOf = (uid: string, all: string[]) => LANES[Math.max(0, [...all].sort().indexOf(uid)) % LANES.length];

/** Silent for this long: treated as gone until they are heard again. */
export const AWAY_MS = 12000;

export class PeerMotion {
  d = NaN;
  v = 0;
  private last: Pos | null = null;

  /** `now` is server time in ms. */
  update(pos: Pos, now: number, dt: number) {
    const age = Math.max(0, now - pos.t) / 1000;
    // Ride on at the last known speed for a while, then coast to a stop.
    const goal = pos.d + pos.v * Math.min(age, 3);
    const v = age > 3 ? 0 : pos.v;
    if (!(Math.abs(goal - this.d) < 40)) {
      this.d = goal;
      this.v = v;
    } else {
      const next = this.d + v * dt + (goal - this.d - v * dt) * (1 - Math.exp(-dt * 2.5));
      this.v += (v - this.v) * (1 - Math.exp(-dt * 4));
      this.d = Math.max(this.d, next); // bikes don't roll backwards
    }
    this.last = pos;
  }

  away(now: number) {
    return !this.last || now - this.last.t > AWAY_MS;
  }
}

export interface PeerLook extends RiderLook {
  person: string;
}

export const packLook = (l: RiderLook, person: string) => JSON.stringify([l.bike, l.wheels, l.helmet, l.kit, l.paint ?? 0, l.jersey, person]);

/** Written by somebody else's app, so nothing in it is taken on trust. */
export function readLook(text: unknown): PeerLook {
  let a: unknown[] = [];
  try {
    const o = JSON.parse(String(text));
    if (Array.isArray(o)) a = o;
  } catch {
    /* defaults */
  }
  const pick = (kind: ItemKind, id: unknown, def: string) => ITEMS.find((i) => i.kind === kind && i.id === id)?.id ?? def;
  const bike = pick('bike', a[0], 'heritage');
  const paint = ITEMS.find((i) => i.id === bike)!.paints?.[a[4] as number] ? (a[4] as number) : 0;
  const person = ['mateo', 'amara', 'kenji', 'elin'].find((p) => p === a[6]) ?? 'mateo';
  return {
    bike,
    wheels: pick('wheels', a[1], 'stock'),
    helmet: pick('helmet', a[2], 'vento'),
    kit: pick('kit', a[3], 'club'),
    paint,
    jersey: /^#[0-9a-f]{6}$/i.test(String(a[5])) ? String(a[5]) : '#2c7be5',
    person,
    hijab: HIJABI.has(person),
  };
}

export function readPos(o: unknown): Pos | null {
  const p = o as Pos;
  if (!p || ![p.d, p.v, p.w, p.c, p.t].every((n) => typeof n === 'number' && isFinite(n))) return null;
  const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));
  return { d: clamp(p.d, 1e7), v: clamp(p.v, 40), w: clamp(p.w, 3000), c: clamp(p.c, 250), t: p.t };
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
export const makeCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => ALPHABET[n % 32]).join('');
/** What somebody typed or pasted, as a friend code; '' if it can't be one. */
export function cleanCode(text: string) {
  const c = (text.match(/#friend=(\w+)/)?.[1] ?? text).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z2-9]{6}$/.test(c) ? c : '';
}
export const cleanName = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim() || 'Rider';
