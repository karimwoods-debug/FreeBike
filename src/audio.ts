import type { AudioSettings } from './settings';

/**
 * Tiny procedural sound engine (Web Audio, zero audio files):
 *  - wind: filtered noise, louder and brighter with speed
 *  - road rumble: low-passed noise following speed
 *  - freewheel ticking while coasting
 *  - interval countdown beeps, interval-change and lap chimes, UI click
 */
export class AudioEngine {
  private ctx?: AudioContext;
  private master?: GainNode;
  private ambience?: GainNode;
  private effects?: GainNode;
  private windGain?: GainNode;
  private windFilter?: BiquadFilterNode;
  private roadGain?: GainNode;
  private clickBuf?: AudioBuffer;
  private tickPhase = 0;
  private settings: AudioSettings;

  constructor(settings: AudioSettings) {
    this.settings = { ...settings };
  }

  /** Must be called from a user gesture (browser autoplay rules). */
  unlock() {
    if (!this.ctx) this.build();
    if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => undefined);
  }

  private build() {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.ambience = ctx.createGain();
    this.ambience.connect(this.master);
    this.effects = ctx.createGain();
    this.effects.connect(this.master);

    // 2 s of white noise, looped.
    const len = ctx.sampleRate * 2;
    const noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // Brown-ish noise for road rumble.
    const brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const b = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      b[i] = last * 3.5;
    }

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noise;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 0.6;
    this.windFilter.frequency.value = 400;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.ambience);
    windSrc.start();

    const roadSrc = ctx.createBufferSource();
    roadSrc.buffer = brown;
    roadSrc.loop = true;
    const roadFilter = ctx.createBiquadFilter();
    roadFilter.type = 'lowpass';
    roadFilter.frequency.value = 180;
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0;
    roadSrc.connect(roadFilter).connect(this.roadGain).connect(this.ambience);
    roadSrc.start();

    // Short click for freewheel pawls.
    const cl = Math.floor(ctx.sampleRate * 0.004);
    this.clickBuf = ctx.createBuffer(1, cl, ctx.sampleRate);
    const c = this.clickBuf.getChannelData(0);
    for (let i = 0; i < cl; i++) c[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / cl, 3);

    this.apply(this.settings);
  }

  apply(s: AudioSettings) {
    this.settings = { ...s };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master!.gain.setTargetAtTime(s.muted ? 0 : s.master, t, 0.05);
    this.ambience!.gain.setTargetAtTime(s.ambience, t, 0.05);
    this.effects!.gain.setTargetAtTime(s.effects, t, 0.05);
  }

  /** Per frame: speed m/s, cadence rpm. */
  update(dt: number, speed: number, cadence: number, paused: boolean) {
    if (!this.ctx || !this.windGain) return;
    const t = this.ctx.currentTime;
    const s = paused ? 0 : speed;
    const k = Math.min(1, s / 16);
    this.windGain.gain.setTargetAtTime(0.5 * k * k, t, 0.3);
    this.windFilter!.frequency.setTargetAtTime(250 + 1400 * k, t, 0.3);
    this.roadGain!.gain.setTargetAtTime(0.35 * Math.min(1, s / 10), t, 0.3);

    // Freewheel: ticks when rolling but not pedalling.
    if (!paused && s > 1 && cadence < 5 && this.clickBuf) {
      const rate = Math.min(45, (s / 2.1) * 18); // ~18 pawl clicks per wheel revolution, capped
      this.tickPhase += rate * dt;
      let n = 0;
      while (this.tickPhase >= 1 && n < 4) {
        this.tickPhase -= 1;
        const src = this.ctx.createBufferSource();
        src.buffer = this.clickBuf;
        const g = this.ctx.createGain();
        g.gain.value = 0.25;
        src.connect(g).connect(this.ambience!);
        src.start(t + (n * 1) / Math.max(rate, 1));
        n++;
      }
    } else {
      this.tickPhase = 0;
    }
  }

  private tone(freq: number, dur: number, when = 0, type: OscillatorType = 'sine', vol = 0.4) {
    if (!this.ctx || !this.effects) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.effects);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Countdown beep (3-2-1) before an interval change. */
  countdown() {
    if (this.settings.intervalBeeps) this.tone(880, 0.15, 0, 'square', 0.15);
  }

  /** New interval started. */
  intervalStart() {
    if (!this.settings.intervalBeeps) return;
    this.tone(1320, 0.35, 0, 'square', 0.18);
  }

  lap() {
    this.tone(660, 0.25, 0, 'triangle');
    this.tone(880, 0.25, 0.12, 'triangle');
    this.tone(1320, 0.5, 0.24, 'triangle');
  }

  /** Cheerful arpeggio when a creature is befriended. */
  befriend() {
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.18, i * 0.07, 'square', 0.12));
  }

  /** Pitch glide (for item sounds). */
  private sweep(f0: number, f1: number, dur: number, type: OscillatorType = 'square', vol = 0.15, when = 0) {
    if (!this.ctx || !this.effects) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.effects);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Item Race: slot machine ticking, then a ding. */
  itemRoll(dur: number) {
    const n = Math.floor(dur / 0.08);
    for (let i = 0; i < n; i++) this.tone(600 + (i % 3) * 200, 0.03, i * 0.08, 'square', 0.06);
    this.tone(1568, 0.25, dur, 'triangle', 0.25);
  }

  raceGo() {
    this.tone(1760, 0.5, 0, 'square', 0.18);
  }

  boost() {
    this.sweep(200, 1400, 0.5, 'sawtooth', 0.12);
  }

  shoot() {
    this.sweep(1400, 300, 0.25, 'square', 0.12);
  }

  shield() {
    this.sweep(400, 900, 0.35, 'sine', 0.25);
    this.sweep(600, 1300, 0.35, 'sine', 0.15, 0.05);
  }

  splat() {
    this.sweep(300, 80, 0.3, 'triangle', 0.3);
  }

  /** Something hit you (or you hit someone, quieter). */
  hit(you: boolean) {
    this.sweep(you ? 500 : 900, you ? 60 : 200, you ? 0.5 : 0.25, 'square', you ? 0.22 : 0.1);
  }

  blocked() {
    this.tone(1200, 0.12, 0, 'triangle', 0.2);
    this.tone(1600, 0.2, 0.08, 'triangle', 0.2);
  }

  /** Critter Chase: the herd is getting restless. */
  chaseWarning() {
    this.tone(220, 0.35, 0, 'sawtooth', 0.12);
    this.tone(185, 0.5, 0.3, 'sawtooth', 0.12);
  }

  /** Critter Chase: here they come! */
  chaseStart() {
    [330, 440, 660].forEach((f, i) => this.tone(f, 0.22, i * 0.09, 'sawtooth', 0.13));
  }

  escaped() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.22, i * 0.08, 'triangle', 0.3));
  }

  caught() {
    [440, 370, 311, 262].forEach((f, i) => this.tone(f, 0.3, i * 0.16, 'square', 0.14));
  }

  private stepPhase = 0;
  /** Patter of little feet: louder and faster as the herd closes in. */
  packSteps(dt: number, gap: number, speed: number) {
    if (!this.ctx) return;
    const rate = 5 + speed * 0.35;
    this.stepPhase += rate * dt;
    if (this.stepPhase < 1) return;
    this.stepPhase %= 1;
    const near = Math.max(0, 1 - Math.abs(gap) / 60);
    if (near <= 0) return;
    this.tone(70 + Math.random() * 40, 0.07, 0, 'triangle', 0.35 * near * near);
  }

  click() {
    this.tone(1200, 0.05, 0, 'sine', 0.15);
  }

  /** Play a short sample of everything (for the audio settings "Test" button). */
  test() {
    this.unlock();
    this.lap();
  }

  suspend() {
    this.ctx?.suspend().catch(() => undefined);
  }
}
