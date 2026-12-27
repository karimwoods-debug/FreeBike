import { describe, expect, it } from 'vitest';
import { PeerMotion, cleanCode, cleanName, laneOf, makeCode, packLook, readLook, readPos } from '../src/cloud/peer';

describe('riding with friends', () => {
  it('moves a friend smoothly between two updates a second, close to where they are', () => {
    const m = new PeerMotion();
    const v = 9;
    let pos = { d: 100, v, w: 200, c: 85, t: 0 };
    let last = NaN;
    for (let ms = 0; ms < 20000; ms += 16) {
      // Updates every 500 ms arrive 80-280 ms late.
      const sent = Math.floor((ms - 80 - 200 * Math.abs(Math.sin(ms))) / 500) * 500;
      if (sent > pos.t) pos = { ...pos, d: 100 + (v * sent) / 1000, t: sent };
      m.update(pos, ms, 0.016);
      if (ms > 1000) {
        expect(m.d - last).toBeGreaterThanOrEqual(0);
        expect(m.d - last).toBeLessThan(0.3); // 0.144 is steady riding
        expect(Math.abs(m.d - (100 + (v * ms) / 1000))).toBeLessThan(1);
      }
      last = m.d;
    }
  });

  it('coasts to a stop and goes away when a friend falls silent, and catches up in one go', () => {
    const m = new PeerMotion();
    for (let ms = 0; ms < 15000; ms += 16) m.update({ d: 0, v: 10, w: 200, c: 85, t: 0 }, ms, 0.016);
    expect(m.d).toBeLessThan(40);
    expect(m.v).toBeLessThan(0.1);
    expect(m.away(15000)).toBe(true);
    m.update({ d: 900, v: 10, w: 200, c: 85, t: 15000 }, 15000, 0.016);
    expect(m.d).toBe(900);
    expect(m.away(15000)).toBe(false);
  });

  it('gives everyone their own side of the road, the same on every screen', () => {
    const all = ['z', 'b', 'q', 'a', 'm', 'c', 'x', 'k'];
    const lanes = all.map((u) => laneOf(u, all));
    expect(new Set(lanes).size).toBe(8);
    expect(laneOf('q', [...all].reverse())).toBe(laneOf('q', all));
  });

  it('takes nothing from others on trust', () => {
    const ok = { bike: 'slipstream', wheels: 'stock', helmet: 'vento', kit: 'flamingo', paint: 1, jersey: '#112233' };
    expect(readLook(packLook(ok, 'elin'))).toMatchObject({ ...ok, person: 'elin', hijab: true });
    expect(readLook('["<img>",{},null,5,99,"red;}","root"]')).toMatchObject({ bike: 'heritage', wheels: 'stock', helmet: 'vento', kit: 'club', paint: 0, person: 'mateo' });
    expect(readLook('nonsense').bike).toBe('heritage');
    expect(readPos({ d: 1, v: 1e9, w: -5, c: 1, t: 1 })).toMatchObject({ v: 40, w: 0 });
    expect(readPos({ d: 'x', v: 1, w: 1, c: 1, t: 1 })).toBeNull();
    expect(cleanName('  a\u202eb \n c' + 'x'.repeat(50))).toHaveLength(24);
    expect(cleanName('')).toBe('Rider');
  });

  it('reads friend codes however they are typed or pasted', () => {
    expect(cleanCode(makeCode())).toHaveLength(6);
    expect(cleanCode(' k7p-mq4 ')).toBe('K7PMQ4');
    expect(cleanCode('Add me: https://x.io/FreeBike/#friend=K7PMQ4')).toBe('K7PMQ4');
    expect(cleanCode('hello there')).toBe('');
  });
});
