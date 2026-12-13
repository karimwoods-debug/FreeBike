/**
 * Item Race: a kart-style race against the bots. Ride through item boxes to
 * get a random power-up, then use it to speed up, protect yourself or
 * knock rivals back. No steering needed: boxes span the road and items
 * aim themselves.
 *
 * Effects reach the physics through two per-rider knobs: `powerMult`
 * (scales pedal power, e.g. when stunned) and `powerAdd` (extra watts, e.g.
 * boost), plus direct speed cuts when hit.
 */

export type ItemKind = 'boost' | 'shot' | 'shield' | 'slick';

export const ITEMS: Record<ItemKind, { name: string; icon: string; desc: string }> = {
  boost: { name: 'Turbo Nectar', icon: '⚡', desc: 'a burst of extra power for a few seconds' },
  shot: { name: 'Seed Shot', icon: '🌰', desc: 'homes in on the next rider ahead' },
  shield: { name: 'Bubble Shield', icon: '🫧', desc: 'blocks the next hit' },
  slick: { name: 'Slime Puddle', icon: '🟣', desc: 'dropped behind you; whoever rides through it slips' },
};
export const ITEM_KINDS = Object.keys(ITEMS) as ItemKind[];

export const RACE = {
  countdown: 5,
  firstBox: 200,
  boxEvery: 450,
  /** Item can't be used while the slot is still "spinning". */
  rollT: 0.9,
  boostT: 4,
  /** Boost adds this fraction of FTP as extra watts. */
  boostFrac: 0.6,
  stunT: 2.2,
  slipT: 1.4,
  shieldT: 12,
  shotSpeed: 20,
  shotLife: 7,
  shotRange: 220,
  slickLife: 120,
};

export type RaceLevel = 'easy' | 'normal' | 'hard';
/** Bot power as fractions of the player's FTP. */
export const RACE_LEVELS: Record<RaceLevel, { fracs: number[]; label: string }> = {
  easy: { fracs: [0.58, 0.65, 0.72, 0.8], label: 'Easy' },
  normal: { fracs: [0.72, 0.8, 0.88, 0.96], label: 'Normal' },
  hard: { fracs: [0.85, 0.93, 1.0, 1.08], label: 'Hard' },
};

export interface RaceRider {
  name: string;
  isPlayer: boolean;
  distance: number;
  speed: number;
  lane: number;
  powerMult: number;
  powerAdd: number;
  wobble: number;
}

export interface RacerState {
  rider: RaceRider;
  item: ItemKind | null;
  rolling: number;
  heldFor: number;
  boostT: number;
  stunT: number;
  shieldT: number;
  nextBox: number;
  lastD: number;
  finish: number | null;
  ai: number;
  used: number;
  landed: number;
  hitsTaken: number;
}

export interface Shot {
  d: number;
  speed: number;
  owner: number;
  target: number;
  life: number;
  lane: number;
}

export interface Slick {
  d: number;
  owner: number;
  arm: number;
  life: number;
  lane: number;
}

export type RaceEvent =
  | { type: 'countdown'; seconds: number }
  | { type: 'go' }
  | { type: 'pickup'; who: number; item: ItemKind }
  | { type: 'use'; who: number; item: ItemKind; target?: number }
  | { type: 'hit'; who: number; by: number; item: ItemKind; blocked: boolean }
  | { type: 'finish'; who: number; place: number; time: number };

export class Race {
  phase: 'countdown' | 'racing' | 'done' = 'countdown';
  timer = RACE.countdown;
  time = 0;
  readonly states: RacerState[];
  readonly boxes: number[] = [];
  shots: Shot[] = [];
  slicks: Slick[] = [];
  finished = 0;
  private lastBeep = 99;

  constructor(
    riders: RaceRider[],
    public readonly distance: number,
    public ftp: number,
    private rnd: () => number = Math.random,
  ) {
    this.states = riders.map((rider) => ({
      rider,
      item: null,
      rolling: 0,
      heldFor: 0,
      boostT: 0,
      stunT: 0,
      shieldT: 0,
      nextBox: 0,
      lastD: rider.distance,
      finish: null,
      ai: 1 + rnd() * 2,
      used: 0,
      landed: 0,
      hitsTaken: 0,
    }));
    for (let d = RACE.firstBox; d < distance - 150; d += RACE.boxEvery) this.boxes.push(d);
  }

  get playerIndex(): number {
    return this.states.findIndex((s) => s.rider.isPlayer);
  }

  /** Riders are frozen on the start line during the countdown. */
  get held(): boolean {
    return this.phase === 'countdown';
  }

  /** 1-based race position: finishers by time, then by distance. */
  place(i: number): number {
    const me = this.states[i];
    let p = 1;
    for (const o of this.states) {
      if (o === me) continue;
      if (me.finish !== null) {
        if (o.finish !== null && o.finish < me.finish) p++;
      } else if (o.finish !== null || o.rider.distance > me.rider.distance) p++;
    }
    return p;
  }

  /** Extra gradient for the smart trainer so you *feel* boosts and hits. */
  gradeOffset(i = this.playerIndex): number {
    const s = this.states[i];
    return (s.stunT > 0 ? 4 : 0) + (s.boostT > 0 ? -3 : 0);
  }

  update(dt: number): RaceEvent[] {
    const ev: RaceEvent[] = [];
    if (this.phase === 'countdown') {
      this.timer -= dt;
      const s = Math.ceil(this.timer);
      if (s >= 1 && s <= 3 && s < this.lastBeep) {
        this.lastBeep = s;
        ev.push({ type: 'countdown', seconds: s });
      }
      if (this.timer <= 0) {
        this.phase = 'racing';
        ev.push({ type: 'go' });
      }
      for (const st of this.states) st.lastD = st.rider.distance;
      return ev;
    }
    this.time += dt;
    const player = this.states[this.playerIndex];

    this.states.forEach((st, i) => {
      const r = st.rider;
      st.boostT = Math.max(0, st.boostT - dt);
      st.stunT = Math.max(0, st.stunT - dt);
      st.shieldT = Math.max(0, st.shieldT - dt);
      st.rolling = Math.max(0, st.rolling - dt);
      if (st.item) st.heldFor += dt;

      // Item boxes.
      while (st.nextBox < this.boxes.length && r.distance >= this.boxes[st.nextBox]) {
        st.nextBox++;
        if (!st.item && st.finish === null) {
          st.item = this.roll(this.place(i));
          st.rolling = RACE.rollT;
          st.heldFor = 0;
          ev.push({ type: 'pickup', who: i, item: st.item });
        }
      }

      // Finish line.
      if (st.finish === null && r.distance >= this.distance) {
        st.finish = this.time;
        this.finished++;
        ev.push({ type: 'finish', who: i, place: this.finished, time: this.time });
        if (r.isPlayer) this.phase = 'done';
      }

      // Bots use their items with a little thought.
      if (!r.isPlayer && st.finish === null && st.item && st.rolling <= 0) {
        st.ai -= dt;
        if (st.ai <= 0) {
          st.ai = 0.5 + this.rnd() * 1.5;
          if (this.botWantsToUse(i)) ev.push(...this.use(i));
        }
      }

      // Rubber band: stragglers dig in, runaways ease off (bots only).
      let rubber = 1;
      if (!r.isPlayer && player) {
        const gap = r.distance - player.rider.distance;
        if (gap < -60) rubber = 1.12;
        else if (gap > 80) rubber = 0.93;
      }
      const cool = st.finish !== null && !r.isPlayer ? 0.55 : 1;
      r.powerMult = (st.stunT > 0 ? 0.3 : 1) * rubber * cool;
      r.powerAdd = st.boostT > 0 ? RACE.boostFrac * this.ftp : 0;
      r.wobble = st.stunT;
    });

    // Seed shots fly up the road towards their target.
    this.shots = this.shots.filter((s) => {
      s.d += s.speed * dt;
      s.life -= dt;
      const t = this.states[s.target];
      if (t) {
        s.lane += (t.rider.lane - s.lane) * Math.min(1, dt * 3);
        if (s.d >= t.rider.distance) {
          ev.push(this.hit(s.target, s.owner, 'shot'));
          return false;
        }
      }
      return s.life > 0;
    });

    // Slime puddles catch whoever rides over them.
    this.slicks = this.slicks.filter((sl) => {
      sl.life -= dt;
      sl.arm -= dt;
      for (let i = 0; i < this.states.length; i++) {
        const st = this.states[i];
        if (i === sl.owner && sl.arm > 0) continue;
        if (st.lastD < sl.d && st.rider.distance >= sl.d) {
          ev.push(this.hit(i, sl.owner, 'slick'));
          return false;
        }
      }
      return sl.life > 0;
    });

    for (const st of this.states) st.lastD = st.rider.distance;
    return ev;
  }

  /** Fire / activate rider i's item. */
  use(i: number): RaceEvent[] {
    const st = this.states[i];
    if (!st || !st.item || st.rolling > 0 || this.phase === 'countdown') return [];
    const item = st.item;
    const r = st.rider;
    st.item = null;
    st.used++;
    let target: number | undefined;
    switch (item) {
      case 'boost':
        st.boostT = RACE.boostT;
        break;
      case 'shield':
        st.shieldT = RACE.shieldT;
        break;
      case 'shot': {
        const t = this.nearestAhead(i, RACE.shotRange);
        target = t ?? undefined;
        this.shots.push({ d: r.distance + 1, speed: r.speed + RACE.shotSpeed, owner: i, target: t ?? -1, life: RACE.shotLife, lane: r.lane });
        break;
      }
      case 'slick':
        this.slicks.push({ d: r.distance - 3, owner: i, arm: 1.5, life: RACE.slickLife, lane: r.lane });
        break;
    }
    return [{ type: 'use', who: i, item, target }];
  }

  private hit(victim: number, by: number, item: ItemKind): RaceEvent {
    const st = this.states[victim];
    if (st.shieldT > 0) {
      st.shieldT = 0;
      return { type: 'hit', who: victim, by, item, blocked: true };
    }
    const slip = item === 'slick';
    st.stunT = slip ? RACE.slipT : RACE.stunT;
    st.rider.speed *= slip ? 0.8 : 0.6;
    st.boostT = 0;
    st.hitsTaken++;
    if (by !== victim) this.states[by].landed++;
    return { type: 'hit', who: victim, by, item, blocked: false };
  }

  private nearestAhead(i: number, range: number): number | null {
    const me = this.states[i].rider.distance;
    let best: number | null = null;
    let bestGap = Infinity;
    this.states.forEach((o, j) => {
      if (j === i || o.finish !== null) return;
      const gap = o.rider.distance - me;
      if (gap > 0 && gap < range && gap < bestGap) {
        bestGap = gap;
        best = j;
      }
    });
    return best;
  }

  private nearestBehind(i: number): number {
    const me = this.states[i].rider.distance;
    let best = Infinity;
    for (const o of this.states) {
      const gap = me - o.rider.distance;
      if (o.finish === null && gap > 0 && gap < best) best = gap;
    }
    return best;
  }

  private botWantsToUse(i: number): boolean {
    const st = this.states[i];
    switch (st.item) {
      case 'boost':
      case 'shield':
        return true;
      case 'shot': {
        const t = this.nearestAhead(i, 90);
        return t !== null || st.heldFor > 10;
      }
      case 'slick':
        return this.nearestBehind(i) < 30 || st.heldFor > 12;
      default:
        return false;
    }
  }

  /** Random item; riders further back get more boosts and shots. */
  roll(place: number): ItemKind {
    const n = this.states.length;
    const f = n > 1 ? (place - 1) / (n - 1) : 0;
    const w: Record<ItemKind, number> = { boost: 1 + 4 * f, shot: 2 + 2 * f, shield: 3 - 2 * f, slick: 4 - 4 * f };
    const total = ITEM_KINDS.reduce((a, k) => a + w[k], 0);
    let x = this.rnd() * total;
    for (const k of ITEM_KINDS) {
      x -= w[k];
      if (x < 0) return k;
    }
    return 'boost';
  }
}
