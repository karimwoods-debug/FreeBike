/**
 * Combines the progress on this device with the progress saved online.
 * Any number of devices can ride offline and sync later, in any order, and a
 * sync can be repeated safely: credits are neither lost nor counted twice.
 */
import { readCoach } from '../coach';
import { HISTORY_MAX, type RideSummary } from '../recorder';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import { WELCOME, item, type Garage } from '../shop';

/** Settings that describe the rider, not the phone or its sensors. */
const PREFS = [
  'riderKg', 'bikeKg', 'ftp', 'trainerDifficulty', 'units', 'botCount', 'jersey', 'person', 'powerSmoothing',
  'autoPause', 'speedResponse', 'playMode', 'chaseLevel', 'raceLevel', 'raceLength', 'coach',
] as const;
export type Prefs = Pick<Settings, (typeof PREFS)[number]>;

/** The rider settings out of `s`; anything missing or of the wrong type comes from `fallback`. */
export function readPrefs(s: Partial<Settings>, fallback: Prefs = DEFAULT_SETTINGS): Prefs {
  const p = Object.fromEntries(PREFS.map((k) => [k, typeof s[k] === typeof fallback[k] ? s[k] : fallback[k]])) as unknown as Prefs;
  // Saves from before the coach have none, which must not switch this one off.
  return { ...p, coach: readCoach(s.coach, fallback.coach) };
}

export interface Progress {
  garage: Garage;
  prefs: Prefs;
  history: RideSummary[];
}

/** What is stored online. */
export interface CloudSave extends Progress {
  v: 1;
  /** Per device: how many of its credits are already in `garage`. */
  seen: Record<string, number>;
}

/** This device's tie to one account, and how things stood after the last sync. */
export interface Link {
  uid: string;
  device: string;
  /** Lifetime credits shown here after the last sync. */
  earned: number;
  /** Credits this device had brought in by then. */
  brought: number;
  gear: string;
  prefs: string;
}

const gearOf = (g: Garage) => JSON.stringify([g.equipped, g.paint]);

/** For a device that has never synced with this account. The welcome gift is only given once. */
export function newLink(uid: string, device: string, p: Progress): Link {
  return { uid, device, earned: WELCOME, brought: 0, gear: gearOf(p.garage), prefs: JSON.stringify(p.prefs) };
}

const brought = (p: Progress, link: Link) => link.brought + Math.max(0, p.garage.earned - link.earned);

export function merge(local: Progress, link: Link, remote: CloudSave | null): CloudSave {
  const mine = brought(local, link);
  if (!remote) return { v: 1, ...local, history: joinHistory(local.history, []), seen: { [link.device]: mine } };
  const fresh = Math.max(0, mine - (remote.seen[link.device] ?? 0));
  // Only items the account lacks are paid for, so one bought on two devices is charged once.
  const bought = local.garage.owned.filter((id) => !remote.garage.owned.includes(id));
  const cost = bought.reduce((a, id) => a + item(id).price, 0);
  const gear = gearOf(local.garage) !== link.gear ? local.garage : remote.garage;
  return {
    v: 1,
    garage: {
      credits: Math.max(0, remote.garage.credits + fresh - cost),
      earned: remote.garage.earned + fresh,
      owned: [...remote.garage.owned, ...bought],
      equipped: gear.equipped,
      paint: gear.paint,
    },
    prefs: JSON.stringify(local.prefs) !== link.prefs ? local.prefs : remote.prefs,
    history: joinHistory(local.history, remote.history),
    seen: { ...remote.seen, [link.device]: Math.max(mine, remote.seen[link.device] ?? 0) },
  };
}

/** The link after `now` (what this device shows once the merged save is applied). */
export function settle(link: Link, before: Progress, now: Progress): Link {
  return { ...link, earned: now.garage.earned, brought: brought(before, link), gear: gearOf(now.garage), prefs: JSON.stringify(now.prefs) };
}

function joinHistory(a: RideSummary[], b: RideSummary[]) {
  const byId = new Map([...b, ...a].map((r) => [r.id, r]));
  return [...byId.values()].sort((x, y) => (x.start < y.start ? 1 : -1)).slice(0, HISTORY_MAX);
}

/** Reads the stored text. Throws on anything this version can't handle, so it is never overwritten. */
export function parseSave(text: string): CloudSave {
  const o = JSON.parse(text) as CloudSave;
  if (o.v !== 1) throw new Error('newer-version');
  if (!o.garage || !Array.isArray(o.garage.owned) || !isFinite(o.garage.credits) || !isFinite(o.garage.earned) || !Array.isArray(o.history) || !o.seen) throw new Error('unreadable-save');
  return o;
}
