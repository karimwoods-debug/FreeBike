/**
 * Bluetooth LE device manager.
 *
 * Talks only standard Bluetooth SIG profiles, which is what Magene
 * (T300 / T110 trainers, P505 / PES power meters, S3+ speed/cadence,
 * H64 / H303 HR straps) and most other brands implement:
 *
 *  - FTMS  0x1826 smart trainer (data + ERG / SIM control + spin-down)
 *  - CPS   0x1818 power meter (+ zero offset / crank length)
 *  - CSC   0x1816 speed / cadence sensor
 *  - HRS   0x180D heart-rate monitor
 *  - DIS   0x180A device information, BAS 0x180F battery (read when present)
 */
import {
  CPS_RESULT,
  CpsCommand,
  FTMS_RESULT,
  FtmsCommand,
  FtmsSpinDown,
  RevolutionRate,
  describeFtmsStatus,
  hex,
  parseCpsFeatures,
  parseCsc,
  parseCscFeatures,
  parseCyclingPower,
  parseFtmsFeatures,
  parseHeartRate,
  parseIndoorBikeData,
} from './parsers';
import { powerFromCadence, powerFromSpeed, type TrainerCurve } from '../sim/virtual-power';

const FTMS = 0x1826;
const CPS = 0x1818;
const CSC = 0x1816;
const HRS = 0x180d;
const DIS = 0x180a;
const BAS = 0x180f;

const INDOOR_BIKE_DATA = 0x2ad2;
const FTMS_FEATURE = 0x2acc;
const FTMS_CONTROL_POINT = 0x2ad9;
const FTMS_STATUS = 0x2ada;
const FTMS_RESISTANCE_RANGE = 0x2ad6;
const CYCLING_POWER_MEASUREMENT = 0x2a63;
const CYCLING_POWER_FEATURE = 0x2a65;
const CYCLING_POWER_CONTROL_POINT = 0x2a66;
const CSC_MEASUREMENT = 0x2a5b;
const CSC_FEATURE = 0x2a5c;
const HEART_RATE_MEASUREMENT = 0x2a37;
const BATTERY_LEVEL = 0x2a19;
const DIS_FIELDS: [number, keyof DeviceInfo][] = [
  [0x2a29, 'manufacturer'],
  [0x2a24, 'model'],
  [0x2a25, 'serial'],
  [0x2a27, 'hardware'],
  [0x2a26, 'firmware'],
  [0x2a28, 'software'],
];

export type Capability = 'trainer' | 'power' | 'cadence' | 'speed' | 'hr';
export type Metric = 'power' | 'cadence' | 'hr' | 'speed';

export interface SensorReadings {
  power?: number;
  cadence?: number;
  heartRate?: number;
  /** Speed reported by trainer / wheel sensor, km/h (informational only). */
  speedKmh?: number;
  /** Where `power` came from: a real device or a virtual-power estimate. */
  powerSource?: 'device' | 'speed' | 'cadence';
}

/** Numeric reading keys (everything except the power-source tag). */
type ReadingKey = 'power' | 'cadence' | 'heartRate' | 'speedKmh';

export interface DeviceInfo {
  manufacturer?: string;
  model?: string;
  serial?: string;
  hardware?: string;
  firmware?: string;
  software?: string;
}

export interface RawPacket {
  t: number;
  source: string;
  hex: string;
}

export interface DeviceSupport {
  erg: boolean;
  sim: boolean;
  resistance: boolean;
  spinDown: boolean;
  offsetCompensation: boolean;
  crankLength: boolean;
}

export interface ConnectedDevice {
  id: string;
  name: string;
  caps: Set<Capability>;
  profiles: string[];
  status: 'connecting' | 'connected' | 'reconnecting' | 'disconnected';
  readings: SensorReadings;
  lastUpdate: Record<string, number>;
  info: DeviceInfo;
  battery?: number;
  features: string[];
  support: DeviceSupport;
  packets: number;
  rateHz: number;
  lastPacket: number;
  raw: RawPacket[];
  log: { t: number; msg: string }[];
  /** Last ERG / SIM / resistance command sent to this trainer. */
  trainerState?: string;
  resistanceRange?: { min: number; max: number };
  crankLengthMm?: number;
  spinDownTarget?: { low: number; high: number };
}

/** Tunables the user can change in the sensor settings. */
export interface SensorConfig {
  wheelCircumferenceMm: number;
  /** Multiplier applied to every power reading (1 = as reported). */
  powerScale: number;
  /** Cadence drops to 0 after this long without a new crank revolution. */
  cadenceTimeoutS: number;
  /** Number of readings averaged for cadence (1 = raw). */
  cadenceSmoothing: number;
  /** Which device supplies each metric, or 'auto'. */
  sources: Record<Metric, string>;
  /** Estimate power from speed / cadence when no power meter or smart trainer is connected. */
  virtualPower: boolean;
  /** Resistance curve of a classic (non-smart) trainer, used with a speed sensor. */
  trainerCurve: TrainerCurve;
  /** Multiplier on the trainer curve (resistance setting). */
  virtualScale: number;
  /** Cadence-only estimate: watts at 90 rpm. */
  cadenceWatts90: number;
}

export const DEFAULT_SENSOR_CONFIG: SensorConfig = {
  wheelCircumferenceMm: 2105,
  powerScale: 1,
  cadenceTimeoutS: 3,
  cadenceSmoothing: 2,
  sources: { power: 'auto', cadence: 'auto', hr: 'auto', speed: 'auto' },
  virtualPower: true,
  trainerCurve: 'fluid',
  virtualScale: 1,
  cadenceWatts90: 150,
};

type Listener = () => void;

interface DeviceHandle {
  info: ConnectedDevice;
  device: BluetoothDevice;
  controlPoint?: BluetoothRemoteGATTCharacteristic;
  cpsControlPoint?: BluetoothRemoteGATTCharacteristic;
  crankRate: RevolutionRate;
  wheelRate: RevolutionRate;
  cscWheelRate: RevolutionRate;
  cadenceHist: number[];
  rateWindow: number[];
  wantConnected: boolean;
  writeQueue: Promise<unknown>;
  pending: Map<string, (dv: DataView) => void>;
}

const STALE_MS = 4000;
const RAW_KEEP = 12;
const LOG_KEEP = 20;

export class DeviceManager {
  private handles = new Map<string, DeviceHandle>();
  private listeners = new Set<Listener>();
  private lastTrainerCmd = '';
  config: SensorConfig = structuredClone(DEFAULT_SENSOR_CONFIG);

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  get devices(): ConnectedDevice[] {
    return [...this.handles.values()].map((h) => h.info);
  }

  device(id: string): ConnectedDevice | undefined {
    return this.handles.get(id)?.info;
  }

  setConfig(c: SensorConfig) {
    this.config = structuredClone(c);
    for (const h of this.handles.values()) {
      h.crankRate.staleMs = c.cadenceTimeoutS * 1000;
    }
  }

  /** Opens the browser device chooser and connects to whatever is picked. */
  async pair(): Promise<void> {
    if (!DeviceManager.isSupported()) {
      throw new Error(
        'Web Bluetooth is not available. Use Chrome on Android / desktop over HTTPS or localhost.',
      );
    }
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FTMS] }, { services: [CPS] }, { services: [CSC] }, { services: [HRS] }],
      optionalServices: [FTMS, CPS, CSC, HRS, DIS, BAS],
    });
    if (this.handles.has(device.id)) {
      const h = this.handles.get(device.id)!;
      h.wantConnected = true;
      await this.connect(h);
      return;
    }
    const handle: DeviceHandle = {
      info: {
        id: device.id,
        name: device.name || 'Unknown sensor',
        caps: new Set(),
        profiles: [],
        status: 'connecting',
        readings: {},
        lastUpdate: {},
        info: {},
        features: [],
        support: { erg: false, sim: false, resistance: false, spinDown: false, offsetCompensation: false, crankLength: false },
        packets: 0,
        rateHz: 0,
        lastPacket: 0,
        raw: [],
        log: [],
      },
      device,
      crankRate: new RevolutionRate(1024, 0xffff, this.config.cadenceTimeoutS * 1000, 60),
      wheelRate: new RevolutionRate(2048, 0xffffffff),
      cscWheelRate: new RevolutionRate(1024, 0xffffffff),
      cadenceHist: [],
      rateWindow: [],
      wantConnected: true,
      writeQueue: Promise.resolve(),
      pending: new Map(),
    };
    this.handles.set(device.id, handle);
    device.addEventListener('gattserverdisconnected', () => this.onDisconnected(handle));
    this.emit();
    await this.connect(handle);
  }

  async remove(id: string): Promise<void> {
    const h = this.handles.get(id);
    if (!h) return;
    h.wantConnected = false;
    try {
      h.device.gatt?.disconnect();
    } catch {
      /* ignore */
    }
    this.handles.delete(id);
    for (const m of Object.keys(this.config.sources) as Metric[]) {
      if (this.config.sources[m] === id) this.config.sources[m] = 'auto';
    }
    this.emit();
  }

  /** Manually reconnect a device that gave up reconnecting. */
  async reconnect(id: string): Promise<void> {
    const h = this.handles.get(id);
    if (!h) return;
    h.wantConnected = true;
    await this.connect(h);
  }

  private logMsg(h: DeviceHandle, msg: string) {
    h.info.log.unshift({ t: Date.now(), msg });
    if (h.info.log.length > LOG_KEEP) h.info.log.length = LOG_KEEP;
    this.emit();
  }

  private packet(h: DeviceHandle, source: string, dv: DataView) {
    const now = performance.now();
    h.info.packets++;
    h.info.lastPacket = now;
    h.rateWindow.push(now);
    while (h.rateWindow.length && now - h.rateWindow[0] > 5000) h.rateWindow.shift();
    h.info.rateHz = h.rateWindow.length / 5;
    h.info.raw.unshift({ t: Date.now(), source, hex: hex(dv) });
    if (h.info.raw.length > RAW_KEEP) h.info.raw.length = RAW_KEEP;
  }

  private async onDisconnected(h: DeviceHandle) {
    h.controlPoint = undefined;
    h.cpsControlPoint = undefined;
    if (!h.wantConnected) return;
    h.info.status = 'reconnecting';
    this.logMsg(h, 'Connection lost, reconnecting…');
    for (let attempt = 0; attempt < 8 && h.wantConnected; attempt++) {
      await new Promise((r) => setTimeout(r, 1000 + attempt * 1500));
      try {
        await this.connect(h);
        return;
      } catch {
        /* retry */
      }
    }
    h.info.status = 'disconnected';
    this.logMsg(h, 'Gave up reconnecting. Wake the sensor and press Reconnect.');
  }

  private async readValue(svc: BluetoothRemoteGATTService, uuid: number): Promise<DataView | undefined> {
    try {
      const ch = await svc.getCharacteristic(uuid);
      return await ch.readValue();
    } catch {
      return undefined;
    }
  }

  private async connect(h: DeviceHandle) {
    h.info.status = h.info.status === 'reconnecting' ? 'reconnecting' : 'connecting';
    this.emit();
    const server = await h.device.gatt!.connect();
    const services = await server.getPrimaryServices();
    const uuids = new Set(services.map((s) => s.uuid));
    const has = (n: number) => uuids.has(BluetoothUUID.getService(n));
    h.info.caps.clear();
    h.info.profiles = [];
    h.info.features = [];
    const sup = h.info.support;

    // A trainer exposing FTMS: prefer that for power + control.
    if (has(FTMS)) {
      h.info.profiles.push('FTMS (smart trainer)');
      const svc = await server.getPrimaryService(FTMS);
      const feat = await this.readValue(svc, FTMS_FEATURE);
      if (feat && feat.byteLength >= 4) {
        const f = parseFtmsFeatures(feat);
        h.info.features.push(...f.machine.map((x) => `reports ${x}`), ...f.targets.map((x) => `control: ${x}`));
        sup.erg = f.power;
        sup.sim = f.simulation;
        sup.resistance = f.resistance;
        sup.spinDown = f.spinDown;
      } else {
        // No feature characteristic: assume the common set.
        sup.erg = sup.sim = sup.resistance = true;
      }
      const range = await this.readValue(svc, FTMS_RESISTANCE_RANGE);
      if (range && range.byteLength >= 4) {
        h.info.resistanceRange = { min: range.getInt16(0, true) / 10, max: range.getInt16(2, true) / 10 };
      }
      try {
        const data = await svc.getCharacteristic(INDOOR_BIKE_DATA);
        data.addEventListener('characteristicvaluechanged', (e) =>
          this.onIndoorBikeData(h, (e.target as BluetoothRemoteGATTCharacteristic).value!),
        );
        await data.startNotifications();
        h.info.caps.add('trainer');
        h.info.caps.add('power');
      } catch (err) {
        console.warn('FTMS indoor bike data unavailable', err);
      }
      try {
        const st = await svc.getCharacteristic(FTMS_STATUS);
        st.addEventListener('characteristicvaluechanged', (e) => {
          const v = (e.target as BluetoothRemoteGATTCharacteristic).value!;
          this.packet(h, 'ftms status', v);
          this.logMsg(h, describeFtmsStatus(v));
        });
        await st.startNotifications();
      } catch {
        /* optional */
      }
      try {
        const cp = await svc.getCharacteristic(FTMS_CONTROL_POINT);
        cp.addEventListener('characteristicvaluechanged', (e) => {
          const v = (e.target as BluetoothRemoteGATTCharacteristic).value!;
          this.packet(h, 'ftms control', v);
          if (v.getUint8(0) !== 0x80) return;
          const op = v.getUint8(1);
          const res = v.getUint8(2);
          const waiter = h.pending.get(`ftms:${op}`);
          if (waiter) {
            h.pending.delete(`ftms:${op}`);
            waiter(v);
          } else if (res !== 0x01) {
            this.logMsg(h, `Trainer refused command 0x${op.toString(16)}: ${FTMS_RESULT[res] ?? res}`);
          }
        });
        await cp.startNotifications(); // indications must be on before writes
        h.controlPoint = cp;
        await this.write(h, h.controlPoint, FtmsCommand.requestControl());
        await this.write(h, h.controlPoint, FtmsCommand.start());
        this.lastTrainerCmd = '';
      } catch (err) {
        console.warn('FTMS control point unavailable', err);
        this.logMsg(h, 'Trainer control point unavailable: ERG/SIM disabled');
      }
    }

    // Cycling power. Skip it on FTMS trainers that already gave us power to
    // avoid double-counting (many trainers expose both).
    if (has(CPS)) {
      h.info.profiles.push('Cycling Power');
      const svc = await server.getPrimaryService(CPS);
      const feat = await this.readValue(svc, CYCLING_POWER_FEATURE);
      if (feat && feat.byteLength >= 4) {
        const f = parseCpsFeatures(feat);
        h.info.features.push(...f.list.map((x) => `power meter: ${x}`));
        sup.offsetCompensation = f.offsetCompensation;
        sup.crankLength = f.crankLengthAdjust;
      }
      if (!h.info.caps.has('trainer')) {
        const ch = await svc.getCharacteristic(CYCLING_POWER_MEASUREMENT);
        ch.addEventListener('characteristicvaluechanged', (e) =>
          this.onCyclingPower(h, (e.target as BluetoothRemoteGATTCharacteristic).value!),
        );
        await ch.startNotifications();
        h.info.caps.add('power');
      }
      if (sup.offsetCompensation || sup.crankLength) {
        try {
          const cp = await svc.getCharacteristic(CYCLING_POWER_CONTROL_POINT);
          cp.addEventListener('characteristicvaluechanged', (e) => {
            const v = (e.target as BluetoothRemoteGATTCharacteristic).value!;
            this.packet(h, 'power control', v);
            if (v.getUint8(0) !== 0x20) return;
            const waiter = h.pending.get(`cps:${v.getUint8(1)}`);
            if (waiter) {
              h.pending.delete(`cps:${v.getUint8(1)}`);
              waiter(v);
            }
          });
          await cp.startNotifications();
          h.cpsControlPoint = cp;
          if (sup.crankLength) this.readCrankLength(h).catch(() => undefined);
        } catch {
          sup.offsetCompensation = sup.crankLength = false;
        }
      }
    }

    if (has(CSC)) {
      h.info.profiles.push('Speed & Cadence (CSC)');
      const svc = await server.getPrimaryService(CSC);
      const feat = await this.readValue(svc, CSC_FEATURE);
      if (feat && feat.byteLength >= 2) {
        h.info.features.push(...parseCscFeatures(feat).map((x) => `sensor: ${x}`));
        // Register capabilities now, not on the first reading, so a sensor
        // that's still asleep is already known as a cadence / speed source.
        const f = feat.getUint16(0, true);
        if (f & 1) h.info.caps.add('speed');
        if (f & 2) h.info.caps.add('cadence');
      } else {
        h.info.caps.add('cadence');
      }
      const ch = await svc.getCharacteristic(CSC_MEASUREMENT);
      ch.addEventListener('characteristicvaluechanged', (e) =>
        this.onCsc(h, (e.target as BluetoothRemoteGATTCharacteristic).value!),
      );
      await ch.startNotifications();
    }

    if (has(HRS)) {
      h.info.profiles.push('Heart Rate');
      const svc = await server.getPrimaryService(HRS);
      const ch = await svc.getCharacteristic(HEART_RATE_MEASUREMENT);
      ch.addEventListener('characteristicvaluechanged', (e) => {
        const v = (e.target as BluetoothRemoteGATTCharacteristic).value!;
        this.packet(h, 'heart rate', v);
        this.set(h, 'heartRate', parseHeartRate(v));
      });
      await ch.startNotifications();
      h.info.caps.add('hr');
    }

    if (has(DIS)) {
      const svc = await server.getPrimaryService(DIS);
      const dec = new TextDecoder();
      for (const [uuid, key] of DIS_FIELDS) {
        const v = await this.readValue(svc, uuid);
        if (v && v.byteLength) h.info.info[key] = dec.decode(v).replace(/\0+$/, '').trim();
      }
    }

    if (has(BAS)) {
      const svc = await server.getPrimaryService(BAS);
      try {
        const ch = await svc.getCharacteristic(BATTERY_LEVEL);
        h.info.battery = (await ch.readValue()).getUint8(0);
        ch.addEventListener('characteristicvaluechanged', (e) => {
          h.info.battery = (e.target as BluetoothRemoteGATTCharacteristic).value!.getUint8(0);
          this.emit();
        });
        await ch.startNotifications().catch(() => undefined);
      } catch {
        /* optional */
      }
    }

    h.info.status = 'connected';
    this.logMsg(h, `Connected: ${h.info.profiles.join(', ') || 'no known profiles'}`);
  }

  private set(h: DeviceHandle, key: ReadingKey, value: number) {
    h.info.readings[key] = value;
    h.info.lastUpdate[key] = performance.now();
  }

  private setCadence(h: DeviceHandle, rpm: number) {
    // Averaging with the zeros of a standstill would make every start sluggish.
    if (rpm > 0 && !h.cadenceHist.at(-1)) h.cadenceHist.length = 0;
    h.cadenceHist.push(rpm);
    const n = Math.max(1, Math.round(this.config.cadenceSmoothing));
    while (h.cadenceHist.length > n) h.cadenceHist.shift();
    this.set(h, 'cadence', h.cadenceHist.reduce((a, b) => a + b, 0) / h.cadenceHist.length);
    h.info.caps.add('cadence');
  }

  private wheelKmh(rpm: number) {
    return (rpm * (this.config.wheelCircumferenceMm / 1000) * 60) / 1000;
  }

  private onIndoorBikeData(h: DeviceHandle, dv: DataView) {
    this.packet(h, 'indoor bike data', dv);
    const d = parseIndoorBikeData(dv);
    if (d.power !== undefined) this.set(h, 'power', Math.max(0, d.power));
    if (d.cadence !== undefined) this.setCadence(h, d.cadence);
    if (d.speedKmh !== undefined) this.set(h, 'speedKmh', d.speedKmh);
    if (d.heartRate) {
      this.set(h, 'heartRate', d.heartRate);
      h.info.caps.add('hr');
    }
  }

  private onCyclingPower(h: DeviceHandle, dv: DataView) {
    this.packet(h, 'cycling power', dv);
    const now = performance.now();
    const d = parseCyclingPower(dv);
    this.set(h, 'power', Math.max(0, d.power));
    if (d.crank) this.setCadence(h, h.crankRate.update(d.crank.revs, d.crank.time, now));
    if (d.wheel) {
      this.set(h, 'speedKmh', this.wheelKmh(h.wheelRate.update(d.wheel.revs, d.wheel.time, now)));
    }
  }

  private onCsc(h: DeviceHandle, dv: DataView) {
    this.packet(h, 'speed/cadence', dv);
    const now = performance.now();
    const d = parseCsc(dv);
    if (d.crank) this.setCadence(h, h.crankRate.update(d.crank.revs, d.crank.time, now));
    if (d.wheel) {
      this.set(h, 'speedKmh', this.wheelKmh(h.cscWheelRate.update(d.wheel.revs, d.wheel.time, now)));
      h.info.caps.add('speed');
    }
  }

  /**
   * Merged readings across all devices. A device chosen explicitly in the
   * sensor settings wins; otherwise dedicated sensors beat trainer-reported
   * values (power meter > trainer power, CSC/PM cadence > trainer cadence,
   * strap HR > trainer HR).
   */
  readings(): SensorReadings {
    const now = performance.now();
    const out: SensorReadings = {};
    // Coasting crank sensors stop notifying; decay cadence to zero.
    for (const h of this.handles.values()) {
      if (!h.info.caps.has('trainer') && h.info.readings.cadence !== undefined && h.crankRate.current(now) === 0) {
        h.info.readings.cadence = 0;
        h.cadenceHist.length = 0;
      }
    }
    const pick = (key: ReadingKey, metric: Metric) => {
      const forced = this.config.sources[metric];
      let best: { score: number; value: number } | undefined;
      for (const h of this.handles.values()) {
        const v = h.info.readings[key];
        const t = h.info.lastUpdate[key];
        if (v === undefined || t === undefined || now - t > STALE_MS) continue;
        if (forced !== 'auto' && forced !== h.info.id && this.handles.has(forced)) continue;
        const score = h.info.caps.has('trainer') ? 0 : 1;
        if (!best || score > best.score) best = { score, value: v };
      }
      if (best) out[key] = best.value;
    };
    pick('power', 'power');
    pick('cadence', 'cadence');
    pick('heartRate', 'hr');
    pick('speedKmh', 'speed');
    if (out.power !== undefined) {
      out.power *= this.config.powerScale;
      out.powerSource = 'device';
    } else if (this.config.virtualPower) {
      // No power meter / smart trainer: estimate (wheel speed beats cadence).
      if (out.speedKmh !== undefined) {
        out.power = powerFromSpeed(out.speedKmh, this.config.trainerCurve, this.config.virtualScale);
        out.powerSource = 'speed';
      } else if (out.cadence !== undefined) {
        out.power = powerFromCadence(out.cadence, this.config.cadenceWatts90);
        out.powerSource = 'cadence';
      }
    }
    return out;
  }

  /** Devices able to supply a metric (for the source selector). */
  sourcesFor(metric: Metric): ConnectedDevice[] {
    const key: ReadingKey = metric === 'hr' ? 'heartRate' : metric === 'speed' ? 'speedKmh' : metric;
    return this.devices.filter((d) => d.readings[key] !== undefined || d.caps.has(metric === 'speed' ? 'speed' : (metric as Capability)));
  }

  hasTrainerControl(): boolean {
    for (const h of this.handles.values()) if (h.controlPoint) return true;
    return false;
  }

  hasCapability(cap: Capability): boolean {
    for (const h of this.handles.values()) {
      // A sensor that is briefly reconnecting still counts.
      if (h.info.status !== 'disconnected' && h.info.caps.has(cap)) return true;
    }
    return false;
  }

  /** ERG mode: hold the given wattage. */
  setTargetPower(watts: number) {
    this.sendTrainer(`erg:${Math.round(watts)}`, `ERG ${Math.round(watts)} W`, FtmsCommand.setTargetPower(watts));
  }

  /** SIM mode: grade in percent (already scaled by trainer difficulty). */
  setGrade(gradePct: number) {
    const g = Math.round(gradePct * 10) / 10;
    this.sendTrainer(`sim:${g}`, `SIM ${g.toFixed(1)}%`, FtmsCommand.setSimulation(g));
  }

  private sendTrainer(key: string, label: string, cmd: Uint8Array) {
    if (key === this.lastTrainerCmd) return;
    this.lastTrainerCmd = key;
    for (const h of this.handles.values()) {
      if (!h.controlPoint) continue;
      h.info.trainerState = label;
      this.write(h, h.controlPoint, cmd).catch((e) => console.warn('trainer write failed', e));
    }
  }

  // ---------------------------------------------------------- calibration --

  private handle(id: string): DeviceHandle {
    const h = this.handles.get(id);
    if (!h) throw new Error('Device not connected');
    return h;
  }

  /** Manual resistance (0..100 %) for testing a trainer from the settings screen. */
  async testResistance(id: string, pct: number) {
    const h = this.handle(id);
    if (!h.controlPoint) throw new Error('Trainer control not available');
    this.lastTrainerCmd = ''; // let ERG/SIM take over again when riding resumes
    const range = h.info.resistanceRange;
    // Map 0..100 % onto the trainer's advertised range when we know it.
    const level = range ? range.min + ((range.max - range.min) * pct) / 100 : pct;
    // FTMS 1.0 used a uint8 (0.1 resolution) parameter; later revisions use
    // sint16. Use sint16 only when the trainer's advertised range needs it.
    let cmd: Uint8Array;
    if (range && range.max * 10 > 255) {
      const v = Math.round(level * 10);
      cmd = new Uint8Array([0x04, v & 0xff, (v >> 8) & 0xff]);
    } else {
      cmd = new Uint8Array([0x04, range ? Math.max(0, Math.min(255, Math.round(level * 10))) : Math.round(pct * 2.54)]);
    }
    h.info.trainerState = `Resistance ${Math.round(pct)}%`;
    const res = await this.request(h, h.controlPoint, cmd, 'ftms:4');
    this.checkFtms(h, res, 'Set resistance');
  }

  async testErg(id: string, watts: number) {
    const h = this.handle(id);
    if (!h.controlPoint) throw new Error('Trainer control not available');
    this.lastTrainerCmd = '';
    h.info.trainerState = `ERG ${Math.round(watts)} W`;
    const res = await this.request(h, h.controlPoint, FtmsCommand.setTargetPower(watts), 'ftms:5');
    this.checkFtms(h, res, 'Set target power');
  }

  async resetTrainer(id: string) {
    const h = this.handle(id);
    if (!h.controlPoint) throw new Error('Trainer control not available');
    const res = await this.request(h, h.controlPoint, FtmsCommand.reset(), 'ftms:1');
    this.checkFtms(h, res, 'Reset');
    // A reset drops control; ask for it again.
    await this.request(h, h.controlPoint, FtmsCommand.requestControl(), 'ftms:0').catch(() => undefined);
    await this.write(h, h.controlPoint, FtmsCommand.start());
    this.lastTrainerCmd = '';
  }

  /**
   * FTMS spin-down calibration. Returns the target speed window; progress
   * arrives as log messages from the trainer's status characteristic.
   */
  async startSpinDown(id: string): Promise<{ low: number; high: number } | null> {
    const h = this.handle(id);
    if (!h.controlPoint) throw new Error('Trainer control not available');
    this.lastTrainerCmd = '';
    const res = await this.request(h, h.controlPoint, FtmsSpinDown.start(), 'ftms:19');
    this.checkFtms(h, res, 'Spin-down');
    const t = FtmsSpinDown.parseTargets(res);
    h.info.spinDownTarget = t ?? undefined;
    this.logMsg(
      h,
      t
        ? `Spin-down: pedal up to ${t.high.toFixed(0)} km/h, then stop pedalling and let it coast.`
        : 'Spin-down started: follow the trainer instructions.',
    );
    return t;
  }

  /** Power meter zero-offset calibration. Do it with cranks unloaded (no feet on the pedals). */
  async zeroOffset(id: string): Promise<number | undefined> {
    const h = this.handle(id);
    if (!h.cpsControlPoint) throw new Error('Zero offset not supported by this device');
    const res = await this.request(h, h.cpsControlPoint, CpsCommand.requestOffsetCompensation(), 'cps:12', 15000);
    const code = res.getUint8(2);
    if (code !== 1) throw new Error(`Zero offset failed: ${CPS_RESULT[code] ?? code}`);
    const offset = res.byteLength >= 5 ? res.getInt16(3, true) : undefined;
    this.logMsg(h, `Zero offset done${offset !== undefined ? ` (offset ${offset})` : ''}`);
    return offset;
  }

  private async readCrankLength(h: DeviceHandle) {
    const res = await this.request(h, h.cpsControlPoint!, CpsCommand.getCrankLength(), 'cps:5');
    if (res.getUint8(2) === 1 && res.byteLength >= 5) {
      h.info.crankLengthMm = res.getUint16(3, true) / 2;
      this.emit();
    }
  }

  async setCrankLength(id: string, mm: number) {
    const h = this.handle(id);
    if (!h.cpsControlPoint) throw new Error('Crank length setting not supported by this device');
    const res = await this.request(h, h.cpsControlPoint, CpsCommand.setCrankLength(mm), 'cps:4');
    const code = res.getUint8(2);
    if (code !== 1) throw new Error(`Set crank length failed: ${CPS_RESULT[code] ?? code}`);
    h.info.crankLengthMm = mm;
    this.logMsg(h, `Crank length set to ${mm} mm`);
  }

  private checkFtms(h: DeviceHandle, res: DataView, what: string) {
    const code = res.getUint8(2);
    if (code !== 1) {
      const msg = `${what}: ${FTMS_RESULT[code] ?? `error ${code}`}`;
      this.logMsg(h, msg);
      throw new Error(msg);
    }
    this.logMsg(h, `${what}: OK`);
  }

  /** Write to a control point and wait for its indication response. */
  private request(
    h: DeviceHandle,
    cp: BluetoothRemoteGATTCharacteristic,
    data: Uint8Array,
    key: string,
    timeoutMs = 5000,
  ): Promise<DataView> {
    return new Promise<DataView>((resolve, reject) => {
      const timer = setTimeout(() => {
        h.pending.delete(key);
        reject(new Error('No response from device'));
      }, timeoutMs);
      h.pending.set(key, (dv) => {
        clearTimeout(timer);
        resolve(dv);
      });
      this.write(h, cp, data).catch((e) => {
        clearTimeout(timer);
        h.pending.delete(key);
        reject(e);
      });
    });
  }

  private write(h: DeviceHandle, cp: BluetoothRemoteGATTCharacteristic, data: Uint8Array): Promise<unknown> {
    // GATT operations must not overlap; serialise them per device.
    const p = h.writeQueue
      .catch(() => undefined)
      .then(() => {
        const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
        return cp.writeValueWithResponse ? cp.writeValueWithResponse(buf) : cp.writeValue(buf);
      });
    h.writeQueue = p;
    return p;
  }
}
