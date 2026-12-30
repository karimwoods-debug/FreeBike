/**
 * Optional account. Everything works without one; with one, progress is kept
 * online too. Nothing here loads or connects until somebody opens the account
 * window or has signed in before.
 */
import { newGarage, readGarage, WELCOME } from '../shop';
import { DEFAULT_SETTINGS } from '../settings';
import { newLink, readPrefs, settle, type Link, type Progress } from './merge';
import type { User } from './firebase';

export type Firebase = Pick<typeof import('./firebase'), 'ready' | 'onUser' | 'google' | 'signIn' | 'signUp' | 'rename' | 'resetPassword' | 'leave' | 'push' | 'deleteAccount'>;

export interface Host {
  read(): Progress;
  write(p: Progress): void;
  /** True during a ride: nothing may change under the rider. */
  busy(): boolean;
}

const LINK = 'freebike.account.v1';
const PARKED = 'freebike.parked.v1.';
const ON = 'freebike.signedin.v1';

interface Parked {
  link: Link;
  progress: Progress;
}

const get = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
};
const put = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

export type SyncState = 'idle' | 'syncing' | 'saved' | 'waiting' | 'failed';

export class Account {
  user: User | null = null;
  sync: SyncState = 'idle';
  /** Why the last sync failed. */
  problem = '';
  private watchers: (() => void)[] = [];
  private fb: Firebase | null = null;
  private loading: Promise<Firebase> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private host: Host,
    private load: () => Promise<Firebase> = () => import('./firebase'),
  ) {}

  watch(f: () => void) {
    this.watchers.push(f);
  }
  private onChange() {
    for (const f of this.watchers) f();
  }

  /** Signed in last time, even if that can't be confirmed yet. */
  get expected() {
    return !!get(ON);
  }

  /** At app start: only does something for people who have signed in before. */
  start() {
    if (this.expected) this.connect().catch(() => this.set('waiting'));
  }

  connect(): Promise<Firebase> {
    this.loading ??= this.load().then(
      async (fb) => {
        this.setUser(await fb.ready());
        fb.onUser((u) => this.setUser(u));
        return (this.fb = fb);
      },
      (e) => {
        this.loading = null;
        throw e;
      },
    );
    return this.loading;
  }

  private setUser(u: User | null) {
    const changed = u?.uid !== this.user?.uid;
    this.user = u;
    if (u) put(ON, 1);
    else localStorage.removeItem(ON);
    if (changed) {
      this.set('idle');
      if (u) void this.syncNow();
    } else this.onChange();
  }

  private set(s: SyncState, problem = '') {
    this.sync = s;
    this.problem = problem;
    this.onChange();
  }

  /** Something was earned, bought or changed: save it online shortly. */
  touch(delay = 2500) {
    if (!this.user) {
      if (this.expected && !this.fb) this.start();
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), delay);
  }

  /** Never rejects: the outcome is in `sync`. */
  syncNow(): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run() {
    do {
      this.again = false;
      const uid = this.user?.uid;
      if (!uid || !this.fb && !(await this.loading)) return;
      if (this.host.busy()) return; // endRide calls touch()
      this.set('syncing');
      try {
        const link = this.linkFor(uid);
        const before = this.host.read();
        const snapshot = JSON.stringify(before);
        const saved = await (this.fb ?? (await this.loading!)).push(before, link);
        if (this.user?.uid !== uid) return;
        if (this.host.busy()) return this.set('idle');
        // Changed while we were talking: go round again. Repeating is safe.
        if (JSON.stringify(this.host.read()) !== snapshot) {
          this.again = true;
          continue;
        }
        const now: Progress = { garage: readGarage(saved.garage), prefs: readPrefs(saved.prefs, before.prefs), history: saved.history };
        this.host.write(now);
        put(LINK, settle(link, before, now));
        this.set('saved');
      } catch (e) {
        const msg = (e as Error).message;
        if (msg === 'timeout' || !navigator.onLine) this.set('waiting');
        else {
          console.warn('Sync failed', e);
          this.set('failed', msg === 'newer-version' ? 'Your account was used with a newer version of Poly Pedal. Close and reopen the app to update.' : 'Could not save online. Your progress is safe on this device.');
        }
        return;
      }
    } while (this.again);
  }

  /** The tie between this device and `uid`. Another person's progress is put aside, never mixed in. */
  private linkFor(uid: string): Link {
    const link = get<Link>(LINK);
    if (link?.uid === uid) return link;
    if (link) {
      put(PARKED + link.uid, { link, progress: this.host.read() } satisfies Parked);
      const mine = get<Parked>(PARKED + uid);
      this.host.write(mine?.progress ?? { garage: newGarage(WELCOME), prefs: readPrefs(DEFAULT_SETTINGS), history: [] });
      if (mine) {
        put(LINK, mine.link);
        localStorage.removeItem(PARKED + uid);
        return mine.link;
      }
    }
    const fresh = newLink(uid, crypto.randomUUID(), this.host.read());
    put(LINK, fresh);
    return fresh;
  }

  /** Progress stays on this device and keeps counting for the same account. */
  async signOut() {
    await this.syncNow();
    await (await this.connect()).leave();
  }

  async deleteAccount() {
    await this.running;
    await (await this.connect()).deleteAccount();
    localStorage.removeItem(LINK);
  }
}

