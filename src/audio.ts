import type { AudioSettings } from './settings';
import { SFX } from './sfx';
import { Synth } from './synth';

/**
 * Tiny procedural sound engine (Web Audio, zero audio files):
 *  - wind: filtered noise, louder and brighter with speed
 *  - road rumble: low-passed noise following speed
 *  - freewheel ticking while coasting
 *  - interval countdown beeps, interval-change and lap chimes, UI click
 *  - game sounds (sfx.ts), the herd's rumble and the chase drums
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
  private rumble?: GainNode;
  private synth?: Synth;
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
    // Many sounds can overlap: soften the peaks instead of clipping.
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -10;
    limit.ratio.value = 8;
    limit.release.value = 0.15;
    this.master.connect(limit).connect(ctx.destination);
    this.ambience = ctx.createGain();
    this.ambience.connect(this.master);
    this.effects = ctx.createGain();
    this.effects.connect(this.master);
    this.synth = new Synth(ctx, this.effects);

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

    // The herd's hooves in the distance.
    const herd = ctx.createBufferSource();
    herd.buffer = brown;
    herd.loop = true;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 260; // high enough for phone speakers
    this.rumble = ctx.createGain();
    this.rumble.gain.value = 0;
    herd.connect(low).connect(this.rumble).connect(this.effects);
    herd.start();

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
    if (paused) this.herdGone();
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

  /** The coach's voice: the phone's own, so it needs no download and mostly works offline. */
  say(text: string) {
    const s = this.settings;
    if (!s.coachVoice || s.muted || !s.master || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
    const voice = voices.find((v) => v.localService && v.default) ?? voices.find((v) => v.localService);
    if (voice) u.voice = voice;
    u.volume = Math.min(1, s.master * 1.2);
    // The newest cue matters; an older one still waiting does not.
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
  hush() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  lap() {
    this.tone(660, 0.25, 0, 'triangle');
    this.tone(880, 0.25, 0.12, 'triangle');
    this.tone(1320, 0.5, 0.24, 'triangle');
  }

  /** Play one of the game sounds now. */
  private play(f: (s: Synth, t: number) => void) {
    if (this.ctx && this.synth) f(this.synth, this.ctx.currentTime + 0.01);
  }

  // `pan`: -1 left to 1 right. `vol`: 0 to 1, fading with distance.
  befriend(species: number, pan = 0) {
    this.play((s, t) => SFX.befriend(s, t, species, pan));
  }
  critter(species: number, pan: number, vol: number) {
    if (vol > 0.03) this.play((s, t) => SFX.critter(s, t, species, pan, vol));
  }

  /** Item Race: a crystal shatters and the item wheel spins for `dur` seconds. */
  itemRoll(dur: number) {
    this.play((s, t) => SFX.pickup(s, t, dur));
  }
  raceCount() {
    this.play(SFX.countdown);
  }
  raceGo() {
    this.play(SFX.raceGo);
  }
  boost(dur: number) {
    this.play((s, t) => SFX.boost(s, t, dur));
  }
  shoot(pan = 0) {
    this.play((s, t) => SFX.shoot(s, t, pan));
  }
  shield() {
    this.play(SFX.shield);
  }
  splat() {
    this.play(SFX.splat);
  }
  slip(you: boolean, pan = 0) {
    this.play((s, t) => SFX.slip(s, t, pan, you ? 1 : 0.5));
  }
  /** Something hit you (or you hit someone, quieter). */
  hit(you: boolean, pan = 0) {
    this.play((s, t) => SFX.hit(s, t, pan, you ? 1 : 0.5, you));
  }
  blocked(pan = 0) {
    this.play((s, t) => SFX.blocked(s, t, pan));
  }
  overtake(up: boolean) {
    this.play((s, t) => SFX.overtake(s, t, up));
  }
  finish(place: number) {
    this.play((s, t) => SFX.finish(s, t, place));
  }

  private warnIn = 0;
  /** Beeps while a seed homes in on you; `gap` in metres, or null when there is none. */
  incoming(dt: number, gap: number | null) {
    if (gap === null) {
      this.warnIn = 0;
      return;
    }
    this.warnIn -= dt;
    if (this.warnIn > 0) return;
    const near = Math.min(1, Math.max(0, 1 - gap / 90));
    this.warnIn = 0.34 - 0.25 * near;
    this.play((s, t) => SFX.incoming(s, t, near));
  }

  /** Critter Chase: the herd is getting restless. */
  chaseWarning() {
    this.play(SFX.chaseWarning);
  }
  /** Critter Chase: here they come! */
  chaseStart() {
    this.play(SFX.chaseStart);
  }
  escaped() {
    this.play(SFX.escaped);
  }
  caught() {
    this.play(SFX.caught);
  }

  private stepsLeft = 0;
  /** A critter's feet hit the road. */
  footstep(species: number, pan: number, vol: number) {
    if (vol < 0.05 || this.stepsLeft < 1) return;
    this.stepsLeft--;
    this.play((s, t) => SFX.step(s, t, species, pan, vol));
  }

  private beatAt = 0;
  private beatN = 0;
  /** Every frame of a chase. `gap` in metres; `drums` while the herd is after you. */
  herd(dt: number, gap: number, speed: number, drums: boolean) {
    this.stepsLeft = Math.min(4, this.stepsLeft + dt * 22); // at most 22 footfalls a second
    if (!this.ctx || !this.rumble) return;
    const near = Math.min(1, Math.max(0, 1 - Math.max(0, gap) / 45));
    this.rumble.gain.setTargetAtTime(Math.min(1, speed / 5) * (0.25 + 1.1 * near * near), this.ctx.currentTime, 0.15);
    if (!drums) {
      this.beatAt = 0;
      return;
    }
    // Drums are queued a little ahead so they stay steady when frames are not.
    const now = this.ctx.currentTime;
    if (this.beatAt < now) {
      if (now - this.beatAt > 0.3) this.beatN = 0;
      this.beatAt = now + 0.05;
    }
    while (this.beatAt < now + 0.16) {
      SFX.beat(this.synth!, this.beatAt, this.beatN++, near);
      this.beatAt += 60 / (126 + 40 * near) / 4;
    }
  }
  herdGone() {
    this.beatAt = 0;
    if (this.ctx) this.rumble?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
  }

  click() {
    this.tone(1200, 0.05, 0, 'sine', 0.15);
  }

  /** Play a short sample of everything (for the audio settings "Test" button). */
  test() {
    this.unlock();
    this.lap();
    this.play((x, t) => [0, 1, 2, 3, 4].forEach((i) => SFX.critter(x, t + 0.9 + i * 0.35, i, (i - 2) * 0.4)));
  }

  suspend() {
    this.ctx?.suspend().catch(() => undefined);
  }
}
