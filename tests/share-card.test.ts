import { describe, expect, it } from 'vitest';
import { cardData, cardFileName, profileOf } from '../src/ui/share-card';
import { Recorder, type Sample } from '../src/recorder';

const ride = (n: number, f: (t: number) => Partial<Sample> = () => ({})): Sample[] =>
  Array.from({ length: n }, (_, t) => ({ t, power: 200, speed: 8, distance: (t + 1) * 8, altitude: 100, ...f(t) }));

describe('share card', () => {
  it('sums up a ride in metric', () => {
    const d = cardData({ samples: ride(3600, (t) => ({ cadence: 90, hr: 150, speed: t === 10 ? 12 : 8 })), startedAt: new Date('2027-01-02T00:30:00Z'), route: 'Lakeside Loop', units: 'metric', elevationGainM: 212, kj: 720 });
    expect(d.main.map((s) => s.value + s.unit)).toEqual(['28.80km', '1:00:00', '28.8km/h']);
    const by = Object.fromEntries(d.more.map((s) => [s.label, s.value + ' ' + s.unit]));
    expect(by['Avg power']).toBe('200 W');
    expect(by['Elevation']).toBe('212 m');
    expect(by['Cadence']).toBe('90 rpm');
    expect(by['Avg heart rate']).toBe('150 bpm');
    expect(by['Max speed']).toBe('43.2 km/h');
    expect(d.more.length).toBe(6);
    expect(d.route).toBe('Lakeside Loop');
  });

  it('leaves out sensors the rider did not have and marks on-screen power', () => {
    const d = cardData({ samples: ride(600), startedAt: new Date(), route: '', units: 'imperial', elevationGainM: 10, kj: 120, sim: true });
    const labels = d.more.map((s) => s.label);
    expect(labels).not.toContain('Cadence');
    expect(labels).not.toContain('Avg heart rate');
    expect(labels).toContain('Work');
    expect(d.more[0].unit).toBe('W*');
    expect(d.main[0].unit).toBe('mi');
    expect(d.main[2].unit).toBe('mph');
    expect(d.more.find((s) => s.label === 'Elevation')!.value).toBe('33');
    expect(d.route).toBe('Free ride');
    expect(d.sim).toBe(true);
  });

  it('spaces the profile by distance', () => {
    // Slow up a climb (250 s), fast down (150 s): the top sits at 1000 m of 2800, not at 62% of the time.
    const s: Sample[] = [];
    let d = 0;
    for (let t = 0; t < 400; t++) {
      const up = d < 1000;
      d += up ? 4 : 12;
      s.push({ t, power: 200, speed: up ? 4 : 12, distance: d, altitude: up ? d / 10 : 100 - (d - 1000) / 10 });
    }
    const p = profileOf(s, 101);
    expect(p.length).toBe(101);
    const top = p.indexOf(Math.max(...p));
    expect(top).toBeGreaterThan(33);
    expect(top).toBeLessThan(39);
  });

  it('copes with very short rides', () => {
    expect(profileOf([])).toEqual([]);
    const d = cardData({ samples: [], startedAt: new Date(), route: 'x', units: 'metric', elevationGainM: 0, kj: 0 });
    expect(d.main[0].value).toBe('0.00');
    expect(cardFileName(new Date('2027-01-02T10:00:00Z'), 'story')).toBe('poly-pedal-2027-01-02-story.png');
  });
});

describe('TCX for Strava', () => {
  it('keeps the TCX v2 order in the lap and a full device record', () => {
    const r = new Recorder();
    for (let t = 0; t < 60; t++) r.add({ t, power: 180, cadence: 85, hr: 130 + (t % 10), speed: 8 + (t === 5 ? 2 : 0), distance: t * 8, altitude: 50 });
    const tcx = r.toTcx();
    const order = ['<TotalTimeSeconds>', '<DistanceMeters>', '<MaximumSpeed>10.00', '<Calories>', '<AverageHeartRateBpm>', '<MaximumHeartRateBpm><Value>139', '<Intensity>', '<TriggerMethod>', '<Track>'];
    const at = order.map((tag) => tcx.indexOf(tag));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(tcx).toMatch(/<Creator xsi:type="Device_t"[^>]*><Name>Poly Pedal<\/Name><UnitId>0<\/UnitId><ProductID>0<\/ProductID><Version>/);
    expect(tcx.startsWith('<?xml')).toBe(true);
  });
});
