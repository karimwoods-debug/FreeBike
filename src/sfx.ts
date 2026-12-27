import type { Synth } from './synth';

/**
 * The game's sounds. Each one layers a few tones and noises, starting at `t`
 * seconds on the synth's clock.
 */
type Sound = (s: Synth, t: number, pan?: number, vol?: number) => void;

/** Critter voices, in the order of SPECIES. */
const VOICES: Sound[] = [
  // Leafhop: a springy squeak.
  (s, t, pan = 0, v = 1) => {
    s.tone(t, { f: 620, to: 1500, dur: 0.11, vol: 0.2 * v, type: 'triangle', pan, vib: [38, 40] });
    s.tone(t + 0.1, { f: 1350, to: 900, dur: 0.12, vol: 0.14 * v, type: 'triangle', pan });
  },
  // Emberpup: two quick yips.
  (s, t, pan = 0, v = 1) => {
    for (const [d, f] of [[0, 520], [0.15, 610]]) {
      s.tone(t + d, { f, to: f * 1.7, dur: 0.05, vol: 0.16 * v, type: 'sawtooth', cut: 2400, pan });
      s.tone(t + d + 0.045, { f: f * 1.7, to: f * 0.8, dur: 0.08, vol: 0.2 * v, type: 'sawtooth', cut: 1900, pan });
      s.noise(t + d, { f: 1500, dur: 0.06, vol: 0.09 * v, pan });
    }
  },
  // Bubblet: round bloops.
  (s, t, pan = 0, v = 1) => {
    for (const [d, f] of [[0, 260], [0.09, 340], [0.17, 450]]) s.tone(t + d, { f, to: f * 2.3, dur: 0.09, vol: 0.28 * v, pan });
  },
  // Puffwing: a trilled tweet.
  (s, t, pan = 0, v = 1) => {
    s.tone(t, { f: 2100, to: 2900, dur: 0.09, vol: 0.12 * v, pan, wet: 0.3 });
    s.tone(t + 0.1, { f: 2700, to: 2200, dur: 0.22, vol: 0.13 * v, vib: [26, 260], pan, wet: 0.3 });
  },
  // Mossback: a deep, sleepy croak.
  (s, t, pan = 0, v = 1) => {
    s.tone(t, { f: 130, to: 95, dur: 0.32, vol: 0.32 * v, type: 'sawtooth', cut: 620, vib: [31, 26], attack: 0.03, pan });
    s.tone(t, { f: 262, to: 190, dur: 0.28, vol: 0.12 * v, type: 'triangle', vib: [31, 40], pan });
  },
];

const sparkle = (s: Synth, t: number, base: number, n = 5, vol = 0.07) => {
  const scale = [1, 1.25, 1.5, 2, 2.5, 3];
  for (let i = 0; i < n; i++) s.tone(t + i * 0.055, { f: base * scale[i % 6], dur: 0.35, vol, fm: [3.01, 0.6], pan: i % 2 ? 0.35 : -0.35, wet: 0.4 });
};

export const SFX = {
  critter(s: Synth, t: number, species: number, pan = 0, vol = 1) {
    VOICES[species % VOICES.length](s, t, pan, vol * 1.5);
  },
  befriend(s: Synth, t: number, species: number, pan = 0) {
    VOICES[species % VOICES.length](s, t, pan, 1.6);
    sparkle(s, t + 0.16, 1047, 6, 0.12);
    s.tone(t + 0.16, { f: 523, dur: 0.5, vol: 0.12, type: 'triangle', wet: 0.3 });
    s.tone(t + 0.27, { f: 784, dur: 0.6, vol: 0.12, type: 'triangle', wet: 0.3 });
  },

  // ------------------------------------------------------- critter chase
  chaseWarning(s: Synth, t: number) {
    // The ground trembles, twigs snap, something growls behind you.
    s.noise(t, { f: 90, to: 380, type: 'lowpass', dur: 2.6, attack: 1.4, vol: 0.6, wet: 0.2 });
    for (const d of [0.25, 1.05]) {
      s.tone(t + d, { f: 98, to: 73, dur: 0.75, attack: 0.09, vol: 0.24, type: 'sawtooth', cut: 520, vib: [23, 14], wet: 0.4 });
      s.tone(t + d, { f: 147, to: 110, dur: 0.7, attack: 0.09, vol: 0.13, type: 'sawtooth', cut: 700, vib: [19, 12], wet: 0.4 });
    }
    for (const d of [0.1, 0.62, 0.9, 1.7]) s.noise(t + d, { f: 2400 + d * 700, dur: 0.035, q: 3, vol: 0.18, pan: d < 0.8 ? -0.5 : 0.5 });
  },
  chaseStart(s: Synth, t: number) {
    // Drums, a war horn, and every critter shouting at once.
    [0, 0.11, 0.22, 0.44].forEach((d, i) => {
      s.tone(t + d, { f: 150, to: 45, dur: 0.24, vol: 0.5, wet: 0.2 });
      s.noise(t + d, { f: 220, type: 'lowpass', dur: 0.09, vol: 0.3 + i * 0.05 });
    });
    for (const [f, v] of [[220, 0.13], [330, 0.1], [440, 0.07]]) s.tone(t + 0.44, { f: f * 0.94, to: f, dur: 0.95, attack: 0.06, vol: v, type: 'sawtooth', cut: 1500, vib: [6, 4], wet: 0.45 });
    VOICES.forEach((v, i) => v(s, t + 0.5 + i * 0.09, (i - 2) * 0.4, 0.75));
  },
  /** One paw or hoof on the road. */
  step(s: Synth, t: number, species: number, pan: number, vol: number) {
    const heavy = species === 4 ? 1.4 : species === 3 ? 0.55 : 1;
    s.tone(t, { f: 105 / heavy + Math.random() * 25, to: 42, dur: 0.09, vol: 0.34 * vol * heavy, pan, wet: 0.06 });
    // The knock above the thump is what a phone speaker can play.
    s.noise(t, { f: 380 + Math.random() * 260, dur: 0.05, q: 1, vol: 0.4 * vol * heavy, pan, wet: 0 });
    s.noise(t, { f: 1500 + Math.random() * 700, dur: 0.03, q: 0.8, vol: 0.1 * vol, pan, wet: 0 });
  },
  /** One sixteenth of the chase drums. `heat` 0 to 1 = how close the herd is. */
  beat(s: Synth, t: number, i: number, heat: number) {
    const k = i % 16;
    if (k % 4 === 0 || (heat > 0.6 && k % 4 === 3)) s.tone(t, { f: 125, to: 42, dur: 0.17, vol: 0.34 + 0.14 * heat, wet: 0.03 });
    if (k % 4 === 0) s.noise(t, { f: 420, dur: 0.05, q: 0.9, vol: 0.3 + 0.12 * heat, wet: 0.03 });
    if (k % 8 === 4) s.noise(t, { f: 1700, dur: 0.1, q: 0.7, vol: 0.12 + 0.05 * heat, wet: 0.15 });
    if (k % 2 === 0 || heat > 0.45) s.noise(t, { f: 7800, type: 'highpass', dur: 0.03, vol: 0.035 + 0.03 * heat, pan: k % 4 ? 0.3 : -0.3, wet: 0 });
    const line = [0, 0, 7, 0, 0, 3, 0, 5, 0, 0, 7, 0, 8, 7, 5, 3];
    if (k % 2 === 0 || heat > 0.7) s.tone(t, { f: 55 * Math.pow(2, (line[k] + (i % 64 >= 48 ? 1 : 0)) / 12), dur: 0.13, vol: 0.17 + 0.05 * heat, type: 'sawtooth', cut: 380 + 900 * heat, wet: 0.03 });
    if (heat > 0.55 && k % 8 === 0) s.tone(t, { f: 440, to: 466, dur: 0.3, vol: 0.05 * heat, type: 'sawtooth', cut: 1800, vib: [9, 8], wet: 0.4 });
  },
  escaped(s: Synth, t: number) {
    [523, 659, 784, 1047].forEach((f, i) => {
      s.tone(t + i * 0.1, { f, dur: i === 3 ? 0.9 : 0.2, vol: 0.2, type: 'triangle', wet: 0.35 });
      s.tone(t + i * 0.1, { f: f / 2, dur: i === 3 ? 0.8 : 0.18, vol: 0.1, type: 'sawtooth', cut: 1400, wet: 0.35 });
    });
    sparkle(s, t + 0.42, 1568, 6, 0.06);
    // The herd gives up with a disappointed "aww".
    for (const [f, p] of [[330, -0.5], [392, 0.4], [262, 0]]) s.tone(t + 0.95, { f, to: f * 0.62, dur: 0.75, attack: 0.09, vol: 0.09, type: 'sawtooth', cut: 900, vib: [6, 7], pan: p, wet: 0.35 });
  },
  caught(s: Synth, t: number) {
    // A soft tumble, a slide whistle, then giggles all round.
    s.tone(t, { f: 900, to: 160, dur: 0.55, vol: 0.18, type: 'triangle', vib: [9, 25], wet: 0.25 });
    [0.42, 0.54, 0.63, 0.75].forEach((d, i) => {
      s.tone(t + d, { f: 130 - i * 14, to: 48, dur: 0.17, vol: 0.42, pan: (i - 1.5) * 0.35 });
      s.noise(t + d, { f: 520, type: 'lowpass', dur: 0.12, vol: 0.22, pan: (i - 1.5) * 0.35 });
    });
    for (let i = 0; i < 9; i++) VOICES[i % 5](s, t + 0.9 + i * 0.17, Math.sin(i * 2.4) * 0.8, 0.65);
  },

  // ----------------------------------------------------------- item race
  countdown(s: Synth, t: number) {
    s.tone(t, { f: 587, dur: 0.28, vol: 0.22, type: 'square', cut: 2200, wet: 0.3 });
    s.tone(t, { f: 294, dur: 0.24, vol: 0.18, type: 'triangle', wet: 0.3 });
  },
  raceGo(s: Synth, t: number) {
    for (const f of [587, 740, 880, 1175]) s.tone(t, { f, dur: 0.85, vol: 0.12, type: 'square', cut: 3000, wet: 0.35 });
    s.tone(t, { f: 150, to: 40, dur: 0.35, vol: 0.5 });
    s.noise(t, { f: 900, to: 5200, dur: 0.7, vol: 0.14, attack: 0.08, wet: 0.3 });
  },
  /** Crystal shatters, then the item wheel slows to a stop after `dur` seconds. */
  pickup(s: Synth, t: number, dur: number) {
    s.noise(t, { f: 5200, type: 'highpass', dur: 0.16, vol: 0.17, wet: 0.4 });
    for (let i = 0; i < 6; i++) s.tone(t + i * 0.018, { f: 1900 + Math.random() * 2600, dur: 0.28, vol: 0.05, fm: [2.76, 1], pan: Math.random() * 1.6 - 0.8, wet: 0.5 });
    const n = 12;
    for (let i = 0; i < n; i++) s.tone(t + 0.06 + (dur - 0.06) * Math.pow(i / n, 1.5), { f: 660 + (i % 4) * 165, dur: 0.045, vol: 0.09, type: 'square', cut: 2600, wet: 0.05 });
    for (const f of [1047, 1319, 1568]) s.tone(t + dur, { f, dur: 0.45, vol: 0.1, type: 'triangle', wet: 0.4 });
  },
  /** Kick, then a jet for `dur` seconds that winds down. */
  boost(s: Synth, t: number, dur: number) {
    s.tone(t, { f: 90, to: 38, dur: 0.4, vol: 0.5, wet: 0.2 });
    s.noise(t, { f: 350, to: 3400, dur: 0.55, q: 0.9, vol: 0.38, attack: 0.03, wet: 0.25 });
    s.noise(t + 0.25, { f: 1900, to: 650, dur: dur - 0.25, q: 0.6, vol: 0.2, attack: 0.3, wet: 0.1 });
    s.tone(t, { f: 110, to: 420, dur: 0.7, vol: 0.15, type: 'sawtooth', cut: 1500 });
    s.tone(t + 0.6, { f: 420, to: 150, dur: dur - 0.6, vol: 0.07, type: 'sawtooth', cut: 1100, vib: [14, 9], attack: 0.1 });
  },
  shoot(s: Synth, t: number, pan = 0) {
    s.noise(t, { f: 700, to: 180, dur: 0.14, vol: 0.4, type: 'lowpass', pan });
    s.tone(t, { f: 260, to: 70, dur: 0.16, vol: 0.4, pan });
    s.tone(t + 0.05, { f: 2300, to: 780, dur: 0.75, vol: 0.09, vib: [17, 60], pan, wet: 0.35 });
  },
  /** A seed is homing in on you: quicker and higher as it nears. */
  incoming(s: Synth, t: number, near: number) {
    s.tone(t, { f: 880 + 700 * near, dur: 0.08, vol: 0.16 + 0.1 * near, type: 'square', cut: 2800, wet: 0.05 });
  },
  shield(s: Synth, t: number) {
    s.tone(t, { f: 180, to: 760, dur: 0.38, vol: 0.28, wet: 0.35 });
    s.tone(t + 0.06, { f: 540, to: 1500, dur: 0.4, vol: 0.12, vib: [12, 40], wet: 0.45 });
    sparkle(s, t + 0.25, 1319, 4, 0.045);
  },
  /** The bubble takes the hit: boing, then pop. */
  blocked(s: Synth, t: number, pan = 0) {
    s.tone(t, { f: 210, to: 520, dur: 0.2, vol: 0.32, vib: [24, 60], pan, wet: 0.3 });
    s.noise(t + 0.15, { f: 2600, dur: 0.05, q: 0.7, vol: 0.32, pan, wet: 0.4 });
    s.tone(t + 0.15, { f: 1100, to: 2300, dur: 0.08, vol: 0.16, pan, wet: 0.4 });
  },
  splat(s: Synth, t: number, pan = 0) {
    s.noise(t, { f: 1400, to: 260, dur: 0.24, q: 2.2, vol: 0.42, pan });
    for (const [d, f] of [[0.03, 300], [0.12, 210], [0.2, 330]]) s.tone(t + d, { f, to: f * 0.45, dur: 0.12, vol: 0.22, pan });
  },
  /** Tyres sliding through slime. */
  slip(s: Synth, t: number, pan = 0, vol = 1) {
    s.noise(t, { f: 1500, to: 700, dur: 0.75, q: 5, vol: 0.4 * vol, attack: 0.04, pan });
    s.tone(t, { f: 980, to: 520, dur: 0.6, vol: 0.09 * vol, type: 'sawtooth', cut: 2000, vib: [27, 90], pan });
    SFX.splat(s, t, pan);
  },
  /** Struck by a seed: crunch, then dizzy birds. */
  hit(s: Synth, t: number, pan = 0, vol = 1, you = true) {
    s.noise(t, { f: 1200, to: 160, type: 'lowpass', dur: 0.24, vol: 0.62 * vol, pan });
    s.tone(t, { f: 190, to: 40, dur: 0.3, vol: 0.5 * vol, pan });
    s.noise(t, { f: 3600, dur: 0.05, vol: 0.24 * vol, pan });
    if (!you) return s.tone(t + 0.08, { f: 988, dur: 0.4, vol: 0.12, fm: [2, 0.5], wet: 0.4 });
    s.tone(t + 0.1, { f: 760, to: 210, dur: 0.6, vol: 0.13, type: 'triangle', vib: [8, 45] });
    for (let i = 0; i < 7; i++) s.tone(t + 0.55 + i * 0.19, { f: i % 2 ? 2250 : 1900, to: i % 2 ? 2600 : 2200, dur: 0.1, vol: 0.05, pan: Math.sin(i * 1.7) * 0.8, wet: 0.3 });
  },
  overtake(s: Synth, t: number, up: boolean) {
    for (const [i, f] of (up ? [659, 988] : [494, 370]).entries()) s.tone(t + i * 0.08, { f, dur: 0.18, vol: 0.26, type: 'triangle', wet: 0.25 });
  },
  /** Crowd and fanfare; grander for the podium. */
  finish(s: Synth, t: number, place: number) {
    s.noise(t, { f: 1100, dur: 3.2, q: 0.5, vol: 0.2, attack: 0.5, wet: 0.35 });
    s.noise(t + 0.3, { f: 2300, dur: 2.6, q: 1.2, vol: 0.09, attack: 0.5, pan: 0.4, wet: 0.35 });
    const notes = place === 1 ? [392, 523, 659, 784, 659, 1047] : place <= 3 ? [392, 523, 659, 784] : [523, 494, 523];
    notes.forEach((f, i) => {
      const last = i === notes.length - 1;
      for (const [k, v] of [[1, 0.15], [0.5, 0.1], [1.5, last ? 0.07 : 0]]) if (v) s.tone(t + i * 0.14, { f: f * k, dur: last ? 1.3 : 0.2, vol: v, type: 'sawtooth', cut: 2200, vib: last ? [5.5, 5] : undefined, wet: 0.35 });
    });
    if (place === 1) sparkle(s, t + 0.9, 1568, 6, 0.06);
  },
};
