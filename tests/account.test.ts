import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Account, type Firebase, type Host } from '../src/cloud/account';
import { merge, parseSave, readPrefs, type CloudSave, type Link, type Progress } from '../src/cloud/merge';
import { DEFAULT_SETTINGS } from '../src/settings';
import { buy, deposit, newGarage, item } from '../src/shop';

const ride = (id: string) => ({ id, start: id, durationS: 60, distanceM: 1000, avgPower: 100, maxPower: 200, normalizedPower: 110, elevationGainM: 1, kj: 6 });
const fresh = (): Progress => ({ garage: newGarage(250), prefs: readPrefs(DEFAULT_SETTINGS), history: [] });

/** Stands in for the online database, shared by several devices. */
class Cloud {
  text = new Map<string, string>();
  loseAnswer = false;
  save = (uid: string) => parseSave(this.text.get(uid)!);
  push = async (p: Progress, link: Link): Promise<CloudSave> => {
    const cur = this.text.get(link.uid);
    const out = merge(p, link, cur ? parseSave(cur) : null);
    this.text.set(link.uid, JSON.stringify(out));
    if (this.loseAnswer) throw new Error('timeout');
    return JSON.parse(JSON.stringify(out));
  };
}

class Phone {
  store = new Map<string, string>();
  p = fresh();
  riding = false;
  account: Account;
  private tell: (u: never) => void = () => undefined;
  constructor(cloud: Cloud) {
    const host: Host = { read: () => structuredClone(this.p), write: (p) => (this.p = structuredClone(p)), busy: () => this.riding };
    const fb = { ready: async () => null, onUser: (f: never) => ((this.tell = f), () => undefined), push: cloud.push, leave: async () => this.tell(null as never) };
    this.account = new Account(host, async () => fb as unknown as Firebase);
  }
  use() {
    vi.stubGlobal('localStorage', { getItem: (k: string) => this.store.get(k) ?? null, setItem: (k: string, v: string) => this.store.set(k, v), removeItem: (k: string) => this.store.delete(k) });
  }
  async sync() {
    this.use();
    await this.account.syncNow();
  }
  async signIn(uid: string) {
    this.use();
    await this.account.connect();
    this.tell({ uid, name: uid, email: '' } as never);
    await this.account.syncNow();
  }
}

describe('account sync', () => {
  let cloud: Cloud, a: Phone, b: Phone;
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true });
    cloud = new Cloud();
    a = new Phone(cloud);
    b = new Phone(cloud);
  });

  it('brings progress to a second device, with one welcome gift', async () => {
    deposit(a.p.garage, 1000);
    a.p.history = [ride('2026-01-01')];
    a.p.prefs.ftp = 260;
    await a.signIn('kim');
    await b.signIn('kim');
    expect(b.p.garage.credits).toBe(1250);
    expect(b.p.prefs.ftp).toBe(260);
    expect(b.p.history).toHaveLength(1);
  });

  it('adds up rides done offline on both, however often it syncs', async () => {
    await a.signIn('kim');
    await b.signIn('kim');
    deposit(a.p.garage, 100);
    deposit(b.p.garage, 30);
    a.p.history.unshift(ride('2026-01-02'));
    b.p.history.unshift(ride('2026-01-03'));
    for (const x of [a, b, a, a, b, b, a]) await x.sync();
    for (const x of [a, b]) {
      expect(x.p.garage.credits).toBe(380);
      expect(x.p.garage.earned).toBe(380);
      expect(x.p.history.map((r) => r.id)).toEqual(['2026-01-03', '2026-01-02']);
    }
  });

  it('does not count a ride twice when the answer gets lost', async () => {
    cloud.loseAnswer = true;
    deposit(a.p.garage, 100);
    await a.signIn('kim');
    expect(a.account.sync).toBe('waiting');
    await a.sync();
    cloud.loseAnswer = false;
    await a.sync();
    expect(a.p.garage.credits).toBe(350);
    cloud.loseAnswer = true;
    deposit(a.p.garage, 50);
    await a.sync();
    deposit(a.p.garage, 5);
    cloud.loseAnswer = false;
    await a.sync();
    expect(a.p.garage.credits).toBe(405);
    expect(cloud.save('kim').garage.credits).toBe(405);
  });

  it('charges an item bought on two devices once and keeps purchases from both', async () => {
    deposit(a.p.garage, 20000);
    await a.signIn('kim');
    await b.signIn('kim');
    buy(a.p.garage, 'flamingo');
    buy(b.p.garage, 'flamingo');
    buy(b.p.garage, 'nightshift');
    for (const x of [a, b, a]) await x.sync();
    expect(a.p.garage.credits).toBe(20250 - item('flamingo').price - item('nightshift').price);
    expect(a.p.garage.owned).toEqual(expect.arrayContaining(['flamingo', 'nightshift']));
    expect(a.p.garage.equipped.kit).toBe('nightshift');
  });

  it('keeps a setting changed here over an older one online', async () => {
    await a.signIn('kim');
    await b.signIn('kim');
    a.p.prefs.riderKg = 68;
    await a.sync();
    await b.sync();
    expect(b.p.prefs.riderKg).toBe(68);
  });

  it('never mixes two people on one device', async () => {
    deposit(a.p.garage, 500);
    await a.signIn('kim');
    await a.account.signOut();
    deposit(a.p.garage, 7); // still kim's
    await a.signIn('lee');
    expect(a.p.garage.credits).toBe(250);
    expect(cloud.save('lee').garage.credits).toBe(250);
    await a.account.signOut();
    await a.signIn('kim');
    expect(a.p.garage.credits).toBe(757);
    expect(cloud.save('kim').garage.credits).toBe(757);
  });

  it('changes nothing during a ride', async () => {
    await a.signIn('kim');
    deposit(a.p.garage, 10);
    a.riding = true;
    await a.sync();
    expect(cloud.save('kim').garage.credits).toBe(250);
  });

  it('leaves a save from a newer app alone, and keeps items it does not know', async () => {
    await a.signIn('kim');
    const s = cloud.save('kim');
    s.garage.owned.push('jetpack');
    cloud.text.set('kim', JSON.stringify(s));
    deposit(a.p.garage, 10);
    await a.sync();
    expect(cloud.save('kim').garage.owned).toContain('jetpack');
    expect(a.p.garage.owned).not.toContain('jetpack');
    const newer = JSON.stringify({ ...s, v: 2 });
    cloud.text.set('kim', newer);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await a.sync();
    expect(cloud.text.get('kim')).toBe(newer);
    expect(a.account.sync).toBe('failed');
  });
});
