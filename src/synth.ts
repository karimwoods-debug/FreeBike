/** Everything a layered sound needs, on any audio context (live or offline). No audio files. */
export interface ToneOpts {
  f: number;
  /** Glide to this pitch. */
  to?: number;
  dur: number;
  vol?: number;
  type?: OscillatorType;
  attack?: number;
  /** -1 left to 1 right. */
  pan?: number;
  /** How much echo, 0 to 1. */
  wet?: number;
  /** Vibrato: speed in Hz and depth in Hz. */
  vib?: [number, number];
  /** FM: pitch ratio and strength. Adds bell or growl colour. */
  fm?: [number, number];
  /** Low-pass, Hz. */
  cut?: number;
}
export interface NoiseOpts {
  dur: number;
  f: number;
  to?: number;
  q?: number;
  type?: BiquadFilterType;
  vol?: number;
  attack?: number;
  pan?: number;
  wet?: number;
}

export class Synth {
  readonly noiseBuf: AudioBuffer;
  private room: ConvolverNode;
  private out: GainNode;

  constructor(
    readonly ctx: BaseAudioContext,
    dest: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 1.5;
    this.out.connect(dest);
    const rate = ctx.sampleRate;
    this.noiseBuf = ctx.createBuffer(1, rate * 2, rate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // A short open-air echo.
    const len = Math.floor(rate * 1.1);
    const ir = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const c = ir.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < len; i++) {
        low += (Math.random() * 2 - 1 - low) * 0.35;
        c[i] = low * Math.pow(1 - i / len, 3.2);
      }
    }
    this.room = ctx.createConvolver();
    this.room.buffer = ir;
    this.room.connect(this.out);
  }

  /** Envelope, pan and echo for one voice. */
  private voice(t: number, dur: number, vol: number, attack: number, pan = 0, wet = 0.15) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, attack + 0.02));
    let tail: AudioNode = g;
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      tail = g.connect(p);
    }
    tail.connect(this.out);
    if (wet > 0) {
      const send = this.ctx.createGain();
      send.gain.value = wet;
      tail.connect(send).connect(this.room);
    }
    return g;
  }

  tone(t: number, o: ToneOpts) {
    const end = t + o.dur + 0.05;
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    const mod = (hz: number, depth: number) => {
      const m = this.ctx.createOscillator();
      const k = this.ctx.createGain();
      m.frequency.value = hz;
      k.gain.setValueAtTime(depth, t);
      m.connect(k).connect(osc.frequency);
      m.start(t);
      m.stop(end);
      return k;
    };
    if (o.vib) mod(o.vib[0], o.vib[1]);
    if (o.fm) mod(o.f * o.fm[0], o.f * o.fm[1]).gain.exponentialRampToValueAtTime(0.01, t + o.dur);
    let node: AudioNode = osc;
    if (o.cut) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = o.cut;
      node = osc.connect(lp);
    }
    node.connect(this.voice(t, o.dur, o.vol ?? 0.3, o.attack ?? 0.006, o.pan, o.wet));
    osc.start(t);
    osc.stop(end);
  }

  noise(t: number, o: NoiseOpts) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.Q.value = o.q ?? 1;
    f.frequency.setValueAtTime(o.f, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    src.connect(f).connect(this.voice(t, o.dur, o.vol ?? 0.3, o.attack ?? 0.004, o.pan, o.wet));
    src.start(t, Math.random());
    src.stop(t + o.dur + 0.05);
  }
}
