import type { ConnectedDevice, DeviceManager, Metric } from '../ble/devices';
import { DEFAULT_SENSOR_CONFIG } from '../ble/devices';
import type { AudioEngine } from '../audio';
import { DEFAULT_SETTINGS, VIDEO_PRESETS, type Preset, type Settings } from '../settings';
import { TRAINER_CURVES, type TrainerCurve } from '../sim/virtual-power';

export type Tab = 'sensors' | 'game' | 'video' | 'audio';

const TABS: [Tab, string][] = [
  ['sensors', 'Sensors'],
  ['game', 'Game'],
  ['video', 'Video'],
  ['audio', 'Audio'],
];

const WHEEL_PRESETS: [number, string][] = [
  [2096, '700×23c (2096 mm)'],
  [2105, '700×25c (2105 mm)'],
  [2136, '700×28c (2136 mm)'],
  [2146, '700×30c (2146 mm)'],
  [2155, '700×32c (2155 mm)'],
  [2224, '700×40c / gravel (2224 mm)'],
  [2083, '650b×47 (2083 mm)'],
  [2050, '26×2.1 MTB (2050 mm)'],
  [2180, '27.5×2.25 MTB (2180 mm)'],
  [2288, '29×2.2 MTB (2288 mm)'],
];

const METRIC_LABEL: Record<Metric, string> = { power: 'Power', cadence: 'Cadence', hr: 'Heart rate', speed: 'Wheel speed' };

/** Tiny DOM helper. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean> = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = String(v);
    else if (typeof v === 'boolean') {
      if (v) e.setAttribute(k, '');
    } else e.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined) e.append(c);
  return e;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export class SettingsPanel {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private tab: Tab = 'sensors';
  private onCloseCb?: () => void;
  private timer = 0;
  private deviceSig = '';
  private sourcesSig = '';
  /** Per-device last action result shown in its card. */
  private actionMsg = new Map<string, { text: string; error: boolean }>();

  constructor(
    private settings: Settings,
    private devices: DeviceManager,
    private audio: AudioEngine,
    private onChange: (s: Settings) => void,
    private onPair: () => Promise<void>,
    private ultra?: { status(): string; people(): { id: string; name: string; photo: string | null }[] },
  ) {
    this.root = el('div', { id: 'settings', class: 'screen overlay settings hidden', role: 'dialog', 'aria-label': 'Settings' });
    const tabs = el('nav', { class: 'tabs' });
    for (const [id, label] of TABS) {
      const b = el('button', { class: 'tab', 'data-tab': id }, label);
      b.onclick = () => this.show(id);
      tabs.append(b);
    }
    const done = el('button', { class: 'btn primary' }, 'Done');
    done.onclick = () => this.close();
    this.body = el('div', { class: 'settings-body' });
    this.root.append(
      el('div', { class: 'settings-panel' }, el('header', { class: 'settings-head' }, el('h2', {}, 'Settings'), done), tabs, this.body),
    );
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.close();
    });
    document.body.append(this.root);
    devices.onChange(() => {
      if (this.isOpen && this.tab === 'sensors') this.refreshSensors();
    });
  }

  get isOpen() {
    return !this.root.classList.contains('hidden');
  }

  open(tab: Tab = this.tab, onClose?: () => void) {
    this.onCloseCb = onClose;
    this.root.classList.remove('hidden');
    this.show(tab);
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      if (this.tab === 'sensors') this.refreshSensors();
    }, 500);
  }

  close() {
    this.root.classList.add('hidden');
    clearInterval(this.timer);
    const cb = this.onCloseCb;
    this.onCloseCb = undefined;
    cb?.();
  }

  private show(tab: Tab) {
    this.tab = tab;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.tab')) {
      b.classList.toggle('active', b.dataset.tab === tab);
    }
    this.body.innerHTML = '';
    this.deviceSig = '';
    this.sourcesSig = '';
    if (tab === 'sensors') this.renderSensors();
    else if (tab === 'game') this.renderGame();
    else if (tab === 'video') this.renderVideo();
    else this.renderAudio();
    this.body.scrollTop = 0;
  }

  private changed() {
    this.onChange(this.settings);
  }

  // ------------------------------------------------------------ controls --

  private section(title: string, ...children: (Node | null)[]) {
    return el('section', { class: 'set-section' }, el('h3', {}, title), ...children);
  }

  private row(label: string, control: Node, hint?: string) {
    return el('label', { class: 'set-row' }, el('span', { class: 'set-label' }, label, hint ? el('small', {}, hint) : null), control);
  }

  private number(value: number, min: number, max: number, step: number, set: (v: number) => void) {
    const i = el('input', { type: 'number', min, max, step, value });
    i.onchange = () => {
      const v = parseFloat(i.value);
      if (isFinite(v)) {
        const c = Math.max(min, Math.min(max, v));
        i.value = String(c);
        set(c);
        this.changed();
      }
    };
    return i;
  }

  private slider(value: number, min: number, max: number, step: number, fmt: (v: number) => string, set: (v: number) => void) {
    const out = el('output', {}, fmt(value));
    const i = el('input', { type: 'range', min, max, step, value });
    i.oninput = () => {
      const v = parseFloat(i.value);
      out.textContent = fmt(v);
      set(v);
      this.changed();
    };
    return el('span', { class: 'slider' }, i, out);
  }

  private toggle(value: boolean, set: (v: boolean) => void) {
    const i = el('input', { type: 'checkbox', class: 'switch', checked: value });
    i.onchange = () => {
      set(i.checked);
      this.changed();
    };
    return i;
  }

  private select<T extends string | number>(value: T, options: [T, string][], set: (v: T) => void) {
    const s = el('select');
    for (const [v, label] of options) s.append(el('option', { value: String(v), selected: v === value }, label));
    s.onchange = () => {
      const raw = s.value;
      const opt = options.find(([v]) => String(v) === raw);
      if (opt) {
        set(opt[0]);
        this.changed();
      }
    };
    return s;
  }

  private button(label: string, onClick: () => void | Promise<void>, cls = 'btn small') {
    const b = el('button', { class: cls }, label);
    b.onclick = async (e) => {
      e.preventDefault();
      b.disabled = true;
      try {
        await onClick();
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }

  // ------------------------------------------------------------- sensors --

  private renderSensors() {
    const pair = this.button('+ Pair sensor', async () => {
      try {
        await this.onPair();
      } finally {
        this.refreshSensors(true);
      }
    }, 'btn primary');
    const c = this.settings.sensors;
    const wheelOpts: [number, string][] = WHEEL_PRESETS.some(([v]) => v === c.wheelCircumferenceMm)
      ? WHEEL_PRESETS
      : [[c.wheelCircumferenceMm, `Custom (${c.wheelCircumferenceMm} mm)`], ...WHEEL_PRESETS];
    const customWheel = this.number(c.wheelCircumferenceMm, 1000, 3000, 1, (v) => (c.wheelCircumferenceMm = Math.round(v)));

    this.body.append(
      el('div', { class: 'set-actions' }, pair, el('span', { class: 'hint' }, 'Pair one device at a time. Wake sensors by spinning the cranks/wheel.')),
      el('div', { id: 'set-devices', class: 'set-devices' }),
      this.section('Data sources', el('p', { class: 'hint' }, 'Choose which device supplies each value. Auto prefers a dedicated sensor over the trainer.'), el('div', { id: 'set-sources' })),
      this.section(
        'Virtual power',
        el('p', { class: 'hint' }, 'No power meter or smart trainer? Power is estimated from your wheel-speed sensor (best) or cadence sensor, so you can still ride, climb and auto-pause correctly.'),
        this.row('Estimate power', this.toggle(c.virtualPower, (v) => (c.virtualPower = v)), 'Only used when no real power source is connected'),
        this.row('Trainer type', this.select<TrainerCurve>(c.trainerCurve, (Object.keys(TRAINER_CURVES) as TrainerCurve[]).map((k) => [k, TRAINER_CURVES[k].label]), (v) => (c.trainerCurve = v)), 'With a speed sensor on the rear wheel'),
        this.row('Trainer resistance', this.slider(c.virtualScale, 0.5, 2, 0.05, (v) => `×${v.toFixed(2)}`, (v) => (c.virtualScale = v)), 'Match your trainer\'s resistance setting'),
        this.row('Cadence-only effort', this.slider(c.cadenceWatts90, 50, 400, 10, (v) => `${v} W @ 90 rpm`, (v) => (c.cadenceWatts90 = v)), 'Used when there is only a cadence sensor'),
        el('div', { class: 'vp-live hint', id: 'vp-live' }),
      ),
      this.section(
        'Calibration',
        this.row('Wheel size', this.select(c.wheelCircumferenceMm, wheelOpts, (v) => {
          c.wheelCircumferenceMm = v;
          customWheel.value = String(v);
        }), 'Speed sensors only'),
        this.row('Wheel circumference (mm)', customWheel, 'Roll-out measurement or tyre sidewall'),
        this.row('Power correction', this.slider(c.powerScale, 0.8, 1.2, 0.01, (v) => `${v >= 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`, (v) => (c.powerScale = v)), 'If your trainer reads high/low vs a power meter'),
        this.row('Cadence smoothing', this.slider(c.cadenceSmoothing, 1, 6, 1, (v) => (v === 1 ? 'off' : `${v} readings`), (v) => (c.cadenceSmoothing = v)), 'Averages jumpy cadence sensors'),
        this.row('Cadence timeout', this.slider(c.cadenceTimeoutS, 1, 8, 0.5, (v) => `${v} s`, (v) => (c.cadenceTimeoutS = v)), 'Time without a pedal stroke before cadence shows 0'),
        el('div', { class: 'set-actions' }, this.button('Reset calibration', () => {
          this.settings.sensors = { ...structuredClone(DEFAULT_SENSOR_CONFIG), sources: this.settings.sensors.sources };
          this.changed();
          this.show('sensors');
        })),
      ),
    );
    this.refreshSensors(true);
  }

  private refreshSensors(force = false) {
    const box = this.body.querySelector<HTMLElement>('#set-devices');
    if (!box) return;
    const devs = this.devices.devices;
    const sig = devs
      .map((d) => `${d.id}|${d.status}|${d.profiles.join()}|${d.features.length}|${d.battery}|${JSON.stringify(d.info)}|${JSON.stringify(d.support)}|${d.crankLengthMm}|${!!d.resistanceRange}`)
      .join(';');
    if (force || sig !== this.deviceSig) {
      this.deviceSig = sig;
      // Keep open <details> sections open across rebuilds.
      const open = new Set([...box.querySelectorAll<HTMLDetailsElement>('details[open]')].map((d) => d.dataset.key));
      box.innerHTML = '';
      if (!devs.length) box.append(el('p', { class: 'hint empty' }, 'No sensors paired yet.'));
      for (const d of devs) box.append(this.deviceCard(d, open));
    }
    for (const d of devs) this.updateLive(d);
    this.renderSources(force);
    const vp = this.body.querySelector<HTMLElement>('#vp-live');
    if (vp) {
      const r = this.devices.readings();
      vp.textContent =
        r.powerSource === 'device'
          ? `Using real power: ${Math.round(r.power ?? 0)} W`
          : r.powerSource === 'speed'
            ? `Estimating ${Math.round(r.power ?? 0)} W from wheel speed (${(r.speedKmh ?? 0).toFixed(1)} km/h)`
            : r.powerSource === 'cadence'
              ? `Estimating ${Math.round(r.power ?? 0)} W from cadence (${Math.round(r.cadence ?? 0)} rpm)`
              : 'No power data right now. Start pedalling to see the estimate.';
    }
  }

  private renderSources(force: boolean) {
    const box = this.body.querySelector<HTMLElement>('#set-sources');
    if (!box) return;
    const metrics: Metric[] = ['power', 'cadence', 'hr', 'speed'];
    const opts = metrics.map((m) => this.devices.sourcesFor(m).map((d) => [d.id, d.name] as [string, string]));
    const sig = JSON.stringify(opts) + JSON.stringify(this.settings.sensors.sources);
    if (!force && sig === this.sourcesSig) return;
    this.sourcesSig = sig;
    box.innerHTML = '';
    metrics.forEach((m, i) => {
      const cur = this.settings.sensors.sources[m];
      const list: [string, string][] = [['auto', 'Auto'], ...opts[i]];
      if (cur !== 'auto' && !list.some(([id]) => id === cur)) list.push([cur, 'Saved device (not connected)']);
      box.append(this.row(METRIC_LABEL[m], this.select(cur, list, (v) => (this.settings.sensors.sources[m] = v))));
    });
  }

  private deviceCard(d: ConnectedDevice, open: Set<string | undefined>) {
    const id = d.id;
    const card = el('div', { class: `dev-card ${d.status}`, 'data-id': id });
    const battery = d.battery !== undefined ? el('span', { class: `battery${d.battery <= 20 ? ' low' : ''}` }, `🔋 ${d.battery}%`) : null;
    const forget = this.button('Forget', () => this.devices.remove(id), 'btn small ghost');
    const reconnect = d.status === 'disconnected' ? this.button('Reconnect', () => this.run(id, () => this.devices.reconnect(id))) : null;
    card.append(
      el('div', { class: 'dev-head' }, el('span', { class: 'dot' }), el('b', { class: 'dev-name' }, d.name), el('span', { class: 'dev-status' }, d.status), battery, reconnect, forget),
      el('div', { class: 'dev-live', 'data-live': id }),
    );

    const info = d.info;
    const facts: [string, string | undefined][] = [
      ['Profiles', d.profiles.join(', ')],
      ['Manufacturer', info.manufacturer],
      ['Model', info.model],
      ['Firmware', info.firmware],
      ['Hardware', info.hardware],
      ['Software', info.software],
      ['Serial', info.serial],
      ['Crank length', d.crankLengthMm ? `${d.crankLengthMm} mm` : undefined],
      ['Resistance range', d.resistanceRange ? `${d.resistanceRange.min} – ${d.resistanceRange.max}` : undefined],
    ];
    const dl = el('dl', { class: 'dev-facts' });
    for (const [k, v] of facts) if (v) dl.append(el('dt', {}, k), el('dd', {}, v));
    const details = el('details', { 'data-key': `${id}:info`, open: open.has(`${id}:info`) }, el('summary', {}, 'Device details'), dl);
    if (d.features.length) details.append(el('ul', { class: 'dev-features' }, ...d.features.map((f) => el('li', {}, f))));
    card.append(details);

    // --- Trainer tools ---
    const s = d.support;
    if (d.caps.has('trainer') && (s.resistance || s.erg || s.spinDown)) {
      const tools = el('div', { class: 'dev-tools' });
      if (s.resistance) {
        let pct = 30;
        tools.append(
          this.row('Test resistance', el('span', { class: 'inline' },
            this.slider(pct, 0, 100, 5, (v) => `${v}%`, (v) => (pct = v)),
            this.button('Apply', () => this.run(id, () => this.devices.testResistance(id, pct), `Resistance set to ${pct}%`)))),
        );
      }
      if (s.erg) {
        let watts = 150;
        const w = el('input', { type: 'number', min: 50, max: 1000, step: 10, value: watts });
        w.onchange = () => (watts = Math.max(0, parseFloat(w.value) || 0));
        tools.append(this.row('Test ERG (W)', el('span', { class: 'inline' }, w,
          this.button('Apply', () => this.run(id, () => this.devices.testErg(id, watts), `Holding ${watts} W`)))));
      }
      const btns = el('div', { class: 'set-actions' });
      if (s.spinDown) {
        btns.append(this.button('Spin-down calibration', () => this.run(id, async () => {
          const t = await this.devices.startSpinDown(id);
          return t ? `Pedal up to ${t.high.toFixed(0)} km/h, then stop pedalling and coast` : 'Spin-down started';
        })));
      }
      btns.append(this.button('Reset trainer', () => this.run(id, () => this.devices.resetTrainer(id), 'Trainer reset')));
      tools.append(btns);
      if (s.spinDown) {
        tools.append(el('p', { class: 'hint' }, 'Spin-down: warm up 10 min first. Start calibration, pedal past the target speed shown, then stop pedalling completely until the trainer reports success.'));
      }
      card.append(el('details', { 'data-key': `${id}:trainer`, open: open.has(`${id}:trainer`) }, el('summary', {}, 'Trainer control & calibration'), tools));
    }

    // --- Power meter tools ---
    if (s.offsetCompensation || s.crankLength) {
      const tools = el('div', { class: 'dev-tools' });
      if (s.offsetCompensation) {
        tools.append(
          el('div', { class: 'set-actions' }, this.button('Zero offset', () => this.run(id, async () => {
            const off = await this.devices.zeroOffset(id);
            return `Zero offset done${off !== undefined ? ` (offset ${off})` : ''}`;
          }))),
          el('p', { class: 'hint' }, 'Unclip, put the cranks vertical (6 o\'clock) and keep feet off the pedals while it runs.'),
        );
      }
      if (s.crankLength) {
        let mm = d.crankLengthMm ?? 172.5;
        const lengths: [number, string][] = [150, 155, 160, 165, 167.5, 170, 172.5, 175, 177.5, 180].map((v) => [v, `${v} mm`]);
        if (!lengths.some(([v]) => v === mm)) lengths.push([mm, `${mm} mm`]);
        const sel = el('select');
        for (const [v, l] of lengths) sel.append(el('option', { value: v, selected: v === mm }, l));
        sel.onchange = () => (mm = parseFloat(sel.value));
        tools.append(this.row('Crank length', el('span', { class: 'inline' }, sel,
          this.button('Set', () => this.run(id, () => this.devices.setCrankLength(id, mm), `Crank length ${mm} mm`)))));
      }
      card.append(el('details', { 'data-key': `${id}:pm`, open: open.has(`${id}:pm`) }, el('summary', {}, 'Power meter calibration'), tools));
    }

    const msg = this.actionMsg.get(id);
    card.append(el('div', { class: `dev-msg${msg?.error ? ' error' : ''}`, 'data-msg': id }, msg?.text ?? ''));
    card.append(
      el('details', { 'data-key': `${id}:log`, open: open.has(`${id}:log`) }, el('summary', {}, 'Event log & raw data'),
        el('div', { class: 'dev-log', 'data-log': id }), el('pre', { class: 'dev-raw', 'data-raw': id })),
    );
    return card;
  }

  /** Run a device action and show its result in the card. */
  private async run(id: string, fn: () => Promise<unknown>, okText?: string) {
    const set = (text: string, error: boolean) => {
      this.actionMsg.set(id, { text, error });
      const m = this.body.querySelector<HTMLElement>(`[data-msg="${CSS.escape(id)}"]`);
      if (m) {
        m.textContent = text;
        m.classList.toggle('error', error);
      }
    };
    set('Working…', false);
    try {
      const r = await fn();
      set(typeof r === 'string' ? r : okText ?? 'Done', false);
      this.audio.click();
    } catch (e) {
      set((e as Error).message || String(e), true);
    }
  }

  private updateLive(d: ConnectedDevice) {
    const q = (attr: string) => this.body.querySelector<HTMLElement>(`[${attr}="${CSS.escape(d.id)}"]`);
    const live = q('data-live');
    if (live) {
      const r = d.readings;
      const now = performance.now();
      const age = d.lastPacket ? (now - d.lastPacket) / 1000 : Infinity;
      const unitsImperial = this.settings.units === 'imperial';
      const parts: string[] = [];
      if (r.power !== undefined) parts.push(`<span><b>${Math.round(r.power)}</b> W</span>`);
      if (r.cadence !== undefined) parts.push(`<span><b>${Math.round(r.cadence)}</b> rpm</span>`);
      if (r.heartRate !== undefined) parts.push(`<span><b>${r.heartRate}</b> bpm</span>`);
      if (r.speedKmh !== undefined) {
        parts.push(`<span><b>${(unitsImperial ? r.speedKmh / 1.609 : r.speedKmh).toFixed(1)}</b> ${unitsImperial ? 'mph' : 'km/h'}</span>`);
      }
      if (d.trainerState) parts.push(`<span class="muted">${esc(d.trainerState)}</span>`);
      parts.push(
        `<span class="muted">${d.rateHz.toFixed(1)} Hz · ${d.packets} pkts · ${isFinite(age) ? `${age < 1 ? '<1' : Math.round(age)} s ago` : 'no data yet'}</span>`,
      );
      live.innerHTML = parts.join('');
      live.classList.toggle('stale', age > 5);
    }
    const log = q('data-log');
    if (log && log.closest('details')?.open) {
      log.innerHTML = d.log.length
        ? d.log.slice(0, 8).map((l) => `<div><time>${new Date(l.t).toLocaleTimeString()}</time> ${esc(l.msg)}</div>`).join('')
        : '<div class="muted">No events.</div>';
      const raw = q('data-raw');
      if (raw) raw.textContent = d.raw.map((p) => `${new Date(p.t).toLocaleTimeString()}  ${p.source.padEnd(16)} ${p.hex}`).join('\n') || 'No packets yet.';
    }
  }

  // ---------------------------------------------------------------- game --

  private renderGame() {
    const s = this.settings;
    const imperial = s.units === 'imperial';
    const kg = (v: number) => (imperial ? Math.round(v * 2.20462) : v);
    const fromKg = (v: number) => (imperial ? v / 2.20462 : v);
    this.body.append(
      this.section(
        'Rider',
        this.row(`Rider weight (${imperial ? 'lb' : 'kg'})`, this.number(kg(s.riderKg), imperial ? 66 : 30, imperial ? 440 : 200, 1, (v) => (s.riderKg = fromKg(v))), 'Affects climbing speed'),
        this.row(`Bike weight (${imperial ? 'lb' : 'kg'})`, this.number(kg(s.bikeKg), imperial ? 11 : 5, imperial ? 66 : 30, 0.5, (v) => (s.bikeKg = fromKg(v)))),
        this.row('FTP (W)', this.number(s.ftp, 50, 600, 1, (v) => (s.ftp = Math.round(v))), 'The hardest effort you could hold for about an hour. Workout targets follow it, and the coach\'s fitness test sets it for you.'),
        this.row('Jersey colour', (() => {
          const i = el('input', { type: 'color', value: s.jersey });
          i.onchange = () => {
            s.jersey = i.value;
            this.changed();
          };
          return i;
        })(), 'Club kit only; other kits are in the Garage'),
      ),
      this.section(
        'Riding',
        this.row('Trainer difficulty', this.slider(s.trainerDifficulty, 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => (s.trainerDifficulty = v)), 'How much of the road gradient the trainer simulates'),
        this.row('Units', this.select(s.units, [['metric', 'Metric (km, kg)'], ['imperial', 'Imperial (mi, lb)']], (v) => {
          s.units = v;
          this.show('game');
        })),
        this.row('Power display', this.select(s.powerSmoothing, [[1, 'Instant'], [3, '3 s average'], [5, '5 s average'], [10, '10 s average']], (v) => (s.powerSmoothing = v))),
        this.row('Speed response', this.select(s.speedResponse, [['realistic', 'Realistic (real-road inertia)'], ['responsive', 'Responsive (default)'], ['arcade', 'Arcade (instant)']], (v) => (s.speedResponse = v)), 'How fast your speed reacts when you pedal harder or ease off'),
        this.row('Auto-pause', this.toggle(s.autoPause, (v) => (s.autoPause = v)), 'Clock stops when you stop pedalling'),
        this.row('Keep screen on', this.select(s.keepScreenOn, [['ride', 'During rides'], ['always', 'Always (also menus & sensor setup)'], ['off', 'Off (phone decides)']], (v) => (s.keepScreenOn = v)), 'Stops the phone display sleeping'),
        this.row('Debug tools', this.toggle(s.debugTools, (v) => (s.debugTools = v)), 'Adds a 🐞 button in rides: live sensor values, manual power, skip ahead, trigger stampedes'),
        this.row('Pacer bots', this.select(s.botCount, [[0, 'None'], [1, '1'], [2, '2'], [3, '3'], [4, '4']], (v) => (s.botCount = v)), 'Next ride'),
      ),
      this.section(
        'HUD',
        this.row('Minimap', this.toggle(s.hud.minimap, (v) => (s.hud.minimap = v))),
        this.row('Rider list', this.toggle(s.hud.standings, (v) => (s.hud.standings = v))),
        this.row('Elevation profile', this.toggle(s.hud.profile, (v) => (s.hud.profile = v))),
        this.row('FPS / performance counter', this.toggle(s.hud.fps, (v) => (s.hud.fps = v))),
      ),
      el('div', { class: 'set-actions' }, this.button('Reset game settings', () => {
        const d = structuredClone(DEFAULT_SETTINGS);
        Object.assign(s, { riderKg: d.riderKg, bikeKg: d.bikeKg, ftp: d.ftp, trainerDifficulty: d.trainerDifficulty, powerSmoothing: d.powerSmoothing, autoPause: d.autoPause, speedResponse: d.speedResponse, keepScreenOn: d.keepScreenOn, botCount: d.botCount, hud: d.hud });
        this.changed();
        this.show('game');
      })),
    );
  }

  // --------------------------------------------------------------- video --

  /** Redraw the Video tab if it is showing (the Ultra download just finished). */
  refreshVideo() {
    if (this.isOpen && this.tab === 'video') this.show('video');
  }

  private ultraSection() {
    const s = this.settings;
    const status = el('span', { id: 'ultra-status' }, this.ultra?.status() ?? '');
    const faces = el('div', { class: 'faces' });
    for (const p of this.ultra?.people() ?? []) {
      const b = el('button', { class: `face${p.id === s.person ? ' selected' : ''}`, 'aria-pressed': String(p.id === s.person) }, p.photo ? el('img', { src: p.photo, alt: '' }) : null, p.name);
      b.onclick = () => {
        s.person = p.id;
        this.changed();
        for (const f of faces.children) {
          f.classList.toggle('selected', f === b);
          f.setAttribute('aria-pressed', String(f === b));
        }
      };
      faces.append(b);
    }
    return this.section(
      'Ultra',
      this.row('Graphics pack', status, 'Works on every route. Changes apply on the next ride.'),
      faces.childElementCount ? el('div', { class: 'set-row' }, el('span', { class: 'set-label' }, 'Your rider'), faces) : null,
    );
  }

  private renderVideo() {
    const v = this.settings.video;
    const custom = () => {
      v.preset = 'custom';
      const p = this.body.querySelector<HTMLSelectElement>('#video-preset');
      if (p) p.value = 'custom';
    };
    const presetSel = this.select<Preset>(v.preset, [['smooth', 'Smooth (600p, default)'], ['ps2', 'PS2 (448p, chunky pixels)'], ['low', 'Low (360p, 30 fps, old phones)'], ['high', 'High (native resolution)'], ['ultra', 'Ultra (newer phones, 11 MB download)'], ['custom', 'Custom']], (p) => {
      v.preset = p;
      if (p !== 'custom') Object.assign(v, VIDEO_PRESETS[p]);
      this.changed();
      this.show('video');
    });
    presetSel.id = 'video-preset';
    this.body.append(
      this.section('Preset', this.row('Graphics preset', presetSel)),
      v.ultra ? this.ultraSection() : '',
      this.section(
        'Display',
        this.row('Render resolution', this.select(v.renderHeight, [[360, '360p (fastest)'], [448, '448p (PS2)'], [540, '540p'], [600, '600p (smooth)'], [720, '720p'], [0, 'Native (sharpest)']], (x) => {
          v.renderHeight = x;
          custom();
        }), 'Lower = faster & cooler phone'),
        this.row('Automatic resolution', this.toggle(v.adaptive, (x) => {
          v.adaptive = x;
          custom();
        }), 'Drops a little sharpness instead of frames when the phone struggles'),
        this.row('Pixelated upscaling', this.toggle(v.pixelated, (x) => {
          v.pixelated = x;
          custom();
        }), 'Chunky retro pixels vs smooth'),
        this.row('Frame-rate cap', this.select(v.fpsCap, [[30, '30 fps (saves battery)'], [60, '60 fps'], [0, 'Unlimited']], (x) => {
          v.fpsCap = x;
          custom();
        })),
        this.row('View distance', this.slider(v.viewDistance, 800, 4000, 100, (x) => `${(x / 1000).toFixed(1)} km`, (x) => {
          v.viewDistance = x;
          custom();
        })),
        this.row('Field of view', this.slider(v.fov, 45, 90, 1, (x) => `${x}°`, (x) => (v.fov = x))),
      ),
      this.section(
        'World',
        this.row('Scenery detail', this.select(v.scenery, [['low', 'Low (700 trees, no grass)'], ['medium', 'Medium (1700 trees)'], ['high', 'High (3000 trees)']], (x) => {
          v.scenery = x;
          custom();
        }), 'Applies on the next ride'),
        this.row('Default camera', this.select(v.camera, [['chase', 'Chase'], ['far', 'High chase'], ['side', 'Side'], ['first', 'First person']], (x) => (v.camera = x))),
      ),
    );
  }

  // --------------------------------------------------------------- audio --

  private renderAudio() {
    const a = this.settings.audio;
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    this.body.append(
      this.section(
        'Volume',
        this.row('Mute all', this.toggle(a.muted, (x) => (a.muted = x))),
        this.row('Master', this.slider(a.master, 0, 1, 0.05, pct, (x) => (a.master = x))),
        this.row('Ambience', this.slider(a.ambience, 0, 1, 0.05, pct, (x) => (a.ambience = x)), 'Wind, road and freewheel sounds'),
        this.row('Effects', this.slider(a.effects, 0, 1, 0.05, pct, (x) => (a.effects = x)), 'Beeps and chimes'),
      ),
      this.section(
        'Cues',
        this.row('Workout interval beeps', this.toggle(a.intervalBeeps, (x) => (a.intervalBeeps = x)), '3-2-1 countdown before each interval'),
        this.row('Coach voice', this.toggle(a.coachVoice, (x) => (a.coachVoice = x)), 'Speaks during workouts, with your phone\'s own voice'),
        el('div', { class: 'set-actions' }, this.button('▶ Test sound', () => this.audio.test())),
      ),
    );
  }
}
