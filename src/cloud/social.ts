/** Friends, who is online, and shared rides. Loaded with the rest of Firebase, only for signed-in people. */
import { get, onDisconnect, onValue, ref, remove, serverTimestamp, set, update, type Unsubscribe } from 'firebase/database';
import { db, hold } from './firebase';
import { MAX_RIDERS, cleanName, hiddenRiders, hideRider, makeCode, openRideId, openRideSeed, readLook, readPos, type PeerLook, type Pos } from './peer';

export interface Person {
  uid: string;
  name: string;
}
export interface Friend extends Person {
  online: boolean;
  /** The shared ride they are in, if any. */
  room: string;
  route: string;
}
export interface Peer extends Person {
  look: PeerLook;
  /** Changes when the look does. */
  lookText: string;
}

const at = (path: string) => ref(db, path);

export class Social {
  name = '';
  code = '';
  friends: Friend[] = [];
  requests: Person[] = [];
  ready = false;
  connected = false;
  problem = false;
  room: Room | null = null;
  private skew = 0;
  private look = '';
  private closed = false;
  private subs: Unsubscribe[] = [];
  private friendSubs = new Map<string, Unsubscribe>();
  private known = new Map<string, Friend>();
  private release: (() => void) | null = null;

  constructor(
    readonly uid: string,
    private suggested: string,
    private onChange: () => void,
  ) {}

  /** Server clock, ms. */
  now() {
    return Date.now() + this.skew;
  }

  async start(look: string) {
    this.look = look;
    this.resume();
    this.subs.push(
      onValue(at('.info/serverTimeOffset'), (s) => (this.skew = Number(s.val()) || 0)),
      onValue(at('.info/connected'), (s) => {
        this.connected = s.val() === true;
        if (this.connected && this.ready) void this.announce();
        if (this.connected) void this.room?.enter();
        this.onChange();
      }),
    );
    try {
      await this.profile();
      if (this.closed) return;
      this.ready = true;
      await this.announce();
      this.subs.push(
        onValue(at(`friends/${this.uid}`), (s) => this.follow(Object.keys(s.val() ?? {})), () => this.fail()),
        onValue(at(`requests/${this.uid}`), (s) => void this.incoming(Object.keys(s.val() ?? {})), () => this.fail()),
      );
    } catch (e) {
      console.warn('Friends unavailable', e);
      this.fail();
    }
    this.onChange();
  }

  private fail() {
    this.problem = true;
    this.onChange();
  }

  stop() {
    this.closed = true;
    this.pause();
    for (const f of [...this.subs, ...this.friendSubs.values()]) f();
  }

  /** The app went to the background: friends see us go offline. */
  pause() {
    this.release?.();
    this.release = null;
  }
  resume() {
    if (!this.closed) this.release ??= hold();
  }

  private async profile() {
    const me = (await get(at(`people/${this.uid}`))).val() as { name: string; code: string } | null;
    this.name = cleanName(me?.name ?? this.suggested);
    if (me) this.code = me.code;
    else {
      for (let i = 0; ; i++) {
        this.code = makeCode();
        try {
          await set(at(`codes/${this.code}`), this.uid);
          break;
        } catch (e) {
          if (i > 3) throw e; // the odds of four taken codes in a row are nil: something else is wrong
        }
      }
    }
    await this.publish();
  }

  private publish() {
    return set(at(`people/${this.uid}`), { name: this.name, code: this.code, look: this.look });
  }

  async rename(name: string) {
    this.name = cleanName(name);
    await this.publish();
    this.onChange();
  }

  /** Tell friends what we are up to; the server clears it when the connection drops. */
  private async announce() {
    const me = at(`online/${this.uid}`);
    await onDisconnect(me).remove();
    await set(me, { at: serverTimestamp(), ...(this.room ? { room: this.room.id, route: this.room.route } : {}) });
  }

  private follow(ids: string[]) {
    for (const [id, off] of this.friendSubs) {
      if (ids.includes(id)) continue;
      off();
      this.friendSubs.delete(id);
      this.known.delete(id);
    }
    for (const id of ids) {
      if (this.friendSubs.has(id)) continue;
      const f: Friend = { uid: id, name: '', online: false, room: '', route: '' };
      this.known.set(id, f);
      const lost = () => {
        this.known.delete(id);
        this.listFriends();
      };
      const a = onValue(at(`people/${id}`), (s) => {
        f.name = s.exists() ? cleanName(s.val().name) : '';
        this.listFriends();
      }, lost);
      const b = onValue(at(`online/${id}`), (s) => {
        const o = s.val();
        f.online = !!o;
        f.room = typeof o?.room === 'string' ? o.room : '';
        f.route = typeof o?.route === 'string' ? o.route : '';
        this.listFriends();
      }, lost);
      this.friendSubs.set(id, () => (a(), b()));
    }
    this.listFriends();
  }

  private listFriends() {
    const rank = (f: Friend) => (f.room ? 0 : f.online ? 1 : 2);
    this.friends = [...this.known.values()].filter((f) => f.name).sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
    this.onChange();
  }

  private async incoming(ids: string[]) {
    const people = await Promise.all(ids.map((uid) => get(at(`people/${uid}`)).then((s) => (s.exists() ? { uid, name: cleanName(s.val().name) } : null), () => null)));
    this.requests = people.filter((p) => !!p);
    this.onChange();
  }

  /** Returns what happened, for the person who typed the code. */
  async add(code: string): Promise<'sent' | 'friends' | 'already' | 'self' | 'unknown'> {
    const uid = (await get(at(`codes/${code}`))).val() as string | null;
    if (!uid) return 'unknown';
    return this.ask(uid);
  }

  async ask(uid: string): Promise<'sent' | 'friends' | 'already' | 'self'> {
    if (uid === this.uid) return 'self';
    if (this.known.has(uid)) return 'already';
    if (this.requests.some((r) => r.uid === uid)) {
      await this.accept(uid);
      return 'friends';
    }
    await set(at(`requests/${uid}/${this.uid}`), serverTimestamp());
    return 'sent';
  }

  accept(uid: string) {
    return update(at('/'), { [`friends/${this.uid}/${uid}`]: true, [`friends/${uid}/${this.uid}`]: true, [`requests/${this.uid}/${uid}`]: null });
  }
  decline(uid: string) {
    return remove(at(`requests/${this.uid}/${uid}`));
  }
  unfriend(uid: string) {
    return update(at('/'), { [`friends/${this.uid}/${uid}`]: null, [`friends/${uid}/${this.uid}`]: null });
  }

  // ------------------------------------------------------ shared rides ----

  async createRoom(route: string, look: string): Promise<Room> {
    const id = makeCode() + makeCode() + makeCode();
    return this.enterRoom(id, route, look);
  }

  /** Throws Error('ended') or Error('full'). */
  async joinRoom(id: string, look: string): Promise<Room> {
    const room = (await get(at(`rooms/${id}`))).val();
    const open = openRideSeed(id) !== null;
    // Rides left open by a crash are forgotten after a day. Open rides are always there.
    if (!open && (!room?.info || this.now() - room.info.at > 86400_000)) throw new Error('ended');
    if (Object.keys(room?.riders ?? {}).filter((u) => u !== this.uid).length >= MAX_RIDERS - 1) throw new Error('full');
    return this.enterRoom(id, open ? this.routeName(openRideSeed(id)!) : String(room.info.route), look);
  }

  /** Name of the map with this number; set by the app, which knows the maps. */
  routeName: (seed: number) => string = () => '';

  /** The first open ride on this map with room for one more. */
  async joinOpen(seed: number, look: string): Promise<Room> {
    for (let n = 1; n < 100; n++) {
      try {
        return await this.joinRoom(openRideId(seed, n), look);
      } catch (e) {
        if ((e as Error).message !== 'full') throw e;
      }
    }
    throw new Error('full');
  }

  /** How many are riding on this map in open rides, not counting ourselves. */
  async countOpen(seed: number): Promise<number> {
    let all = 0;
    for (let n = 1; n < 20; n++) {
      const riders = Object.keys((await get(at(`rooms/${openRideId(seed, n)}/riders`))).val() ?? {}).filter((u) => u !== this.uid);
      all += riders.length;
      if (riders.length < MAX_RIDERS - 1) break; // new riders go here before a further one opens
    }
    return all;
  }

  private async enterRoom(id: string, route: string, look: string) {
    await this.room?.leave();
    this.look = look;
    const room = new Room(this, id, route, look);
    await room.open();
    this.room = room;
    void this.announce();
    void this.publish();
    return room;
  }

  left(room: Room) {
    if (this.room !== room) return;
    this.room = null;
    if (this.connected) void this.announce();
  }

  /** Everything about this person that others can see. */
  static async erase(uid: string) {
    const [me, friends] = await Promise.all([get(at(`people/${uid}`)), get(at(`friends/${uid}`))]);
    const gone: Record<string, null> = { [`people/${uid}`]: null, [`online/${uid}`]: null, [`requests/${uid}`]: null, [`friends/${uid}`]: null };
    if (me.exists()) gone[`codes/${me.val().code}`] = null;
    for (const f of Object.keys(friends.val() ?? {})) gone[`friends/${f}/${uid}`] = null;
    await update(at('/'), gone);
  }
}

export class Room {
  peers = new Map<string, Peer>();
  positions = new Map<string, Pos>();
  onPeers: () => void = () => undefined;
  private subs: Unsubscribe[] = [];
  private isOpen = false;
  private hidden = hiddenRiders();
  private riders: [string, { name: string; look: string }][] = [];

  constructor(
    private social: Social,
    readonly id: string,
    readonly route: string,
    private look: string,
  ) {}

  get uid() {
    return this.social.uid;
  }
  now() {
    return this.social.now();
  }

  private path = (part: string) => at(`rooms/${this.id}/${part}`);

  async open() {
    this.isOpen = true;
    await this.enter();
    // Have everyone's place on the road before the ride starts.
    this.readPositions((await get(this.path('pos'))).val());
    this.subs.push(
      onValue(this.path('riders'), (s) => {
        this.riders = Object.entries((s.val() ?? {}) as Record<string, { name: string; look: string }>);
        this.listPeers();
      }, () => undefined),
      onValue(this.path('pos'), (s) => this.readPositions(s.val()), () => undefined),
    );
  }

  private listPeers() {
    const seen = this.riders.filter(([uid]) => uid !== this.uid && !this.hidden.has(uid)).slice(0, MAX_RIDERS - 1);
    this.peers = new Map(seen.map(([uid, r]) => [uid, { uid, name: cleanName(r.name), look: readLook(r.look), lookText: String(r.look) }]));
    this.onPeers();
  }

  /** Take somebody out of view, now and in later rides on this device. */
  hide(uid: string) {
    hideRider(uid);
    this.hidden.add(uid);
    this.positions.delete(uid);
    this.listPeers();
  }

  private readPositions(val: Record<string, unknown> | null) {
    this.positions.clear();
    for (const [uid, o] of Object.entries(val ?? {})) {
      const p = readPos(o);
      if (p && uid !== this.uid && !this.hidden.has(uid)) this.positions.set(uid, p);
    }
  }

  /** Also after a dropped connection, when the server has taken us off the list. */
  async enter() {
    if (!this.isOpen) return;
    // Not there yet, or tidied away while our connection was down.
    const info = this.path('info');
    if (!(await get(info)).exists()) await set(info, { host: this.uid, route: this.route, at: serverTimestamp() }).catch(() => undefined);
    const mine = [this.path(`riders/${this.uid}`), this.path(`pos/${this.uid}`)];
    await Promise.all(mine.map((r) => onDisconnect(r).remove()));
    await set(mine[0], { name: this.social.name, look: this.look });
  }

  send(p: Omit<Pos, 't'>) {
    if (!this.isOpen || !this.social.connected) return;
    const r = (n: number, k: number) => Math.round(n * k) / k;
    set(this.path(`pos/${this.uid}`), { d: r(p.d, 10), v: r(p.v, 100), w: Math.round(p.w), c: Math.round(p.c), t: serverTimestamp() }).catch(() => undefined);
  }

  async leave() {
    if (!this.isOpen) return;
    this.isOpen = false;
    for (const f of this.subs) f();
    this.social.left(this);
    if (!this.social.connected) return; // the server has already done it
    try {
      await update(at(`rooms/${this.id}`), { [`riders/${this.uid}`]: null, [`pos/${this.uid}`]: null });
      if (this.riders.every(([uid]) => uid === this.uid)) await remove(at(`rooms/${this.id}`));
    } catch {
      /* somebody joined just now: the ride stays */
    }
  }
}
