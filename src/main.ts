import './style.css';
import { DeviceManager } from './ble/devices';
import { BOT_DEFS, Game, CAMERA_MODES, type UltraKit } from './game';
import { Route, ROUTES, stopsOf } from './world/route';
import { loadReal, type RealData } from './world/real-data';
import { Pedalling } from './sim/pedalling';
import { loadSettings, saveSettings, Settings, SPEED_RESPONSE } from './settings';
import { WORKOUTS, Workout, workoutDuration, workoutStateAt } from './workouts';
import { change, Coach, SESSIONS, testResult, type Aim, type CoachLog, type SessionKind } from './coach';
import { CoachUI } from './ui/coach';
import { Recorder, download, loadHistory, saveToHistory, writeHistory, zones, type RideSummary } from './recorder';
import { Minimap, Profile, drawWorkoutChart, fmtDist, fmtSpeed, fmtTime } from './ui/hud';
import { AudioEngine } from './audio';
import { KeepAwake } from './keep-awake';
import { isRiding } from './sim/virtual-power';
import { Chase, CHASE, CHASE_LEVELS, type ChaseLevel } from './sim/chase';
import { Race, RACE, RACE_LEVELS, ITEMS, type RaceLevel, type RaceEvent } from './sim/race';
import { InfoPanel, type InfoTab } from './ui/info';
import { Updates, VERSION } from './version';
import { SettingsPanel, type Tab } from './ui/settings-panel';
import { ITEMS as SHOP, deposit, earnings, loadGarage, saveGarage, withGear } from './shop';
import { GarageUI, fmtCredits, lookOf } from './ui/garage';
import { AccountUI } from './ui/account';
import { openRideSeed } from './cloud/peer';
import { FriendsUI, esc, inviteText, rideUrl, share } from './ui/friends';
import { SharePanel, snapshot } from './ui/share-panel';
import { NameTags } from './ui/tags';
import { packLook } from './cloud/peer';
import type { Room } from './cloud/social';
import { Account } from './cloud/account';
import { readPrefs } from './cloud/merge';
import { playSplash } from './ui/splash';
import { TitleScene } from './ui/title';
import { Stage } from './ui/stage';
import { THEMES } from './world/theme';
import { loadModels } from './world/models';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const settings: Settings = loadSettings();
const devices = new DeviceManager();
devices.setConfig(settings.sensors);
const audio = new AudioEngine(settings.audio);
const garage = loadGarage(loadHistory());
const stage = new Stage($<HTMLCanvasElement>('stage'));
const garageUI = new GarageUI(garage, stage, { get: () => settings.jersey, set: (v) => (settings.jersey = v) }, () => save());

/** Keep the settings on this device and, for people with an account, online. */
function save() {
  saveSettings(settings);
  account.touch();
}

const account = new Account({
  read: () => structuredClone({ garage, prefs: readPrefs(settings), history: loadHistory() }),
  write: (p) => {
    const before = JSON.stringify([garage, readPrefs(settings)]);
    Object.assign(garage, structuredClone(p.garage));
    Object.assign(settings, p.prefs);
    saveGarage(garage);
    saveSettings(settings);
    writeHistory(p.history);
    if (JSON.stringify([garage, readPrefs(settings)]) !== before) {
      if (panel.isOpen) panel.close(); // it would still show the old values
      applySettings(settings, false);
      garageUI.render();
      renderChoices();
      if (menuTab === 'coach') coachUI.render();
    }
    renderHistory();
  },
  busy: () => !!ride || starting,
});
const accountUI = new AccountUI(account, $('account-btn'));
const sharePanel = new SharePanel();
const myLook = () => packLook(lookOf(garage, settings.jersey), settings.person);
const friendsUI = new FriendsUI(account, {
  look: myLook,
  routeName: (seed) => ROUTES.find((r) => r.seed === seed)?.name ?? '',
  // Later, as the first call comes before the menu exists.
  ready: () =>
    queueMicrotask(() => {
      if (!ride && settings.playMode === 'open') renderModes();
    }),
  signIn: () => accountUI.open(),
  ride: (join) => void startRide(join ? { join } : { create: true }),
  show: () => {
    if (!ride) openMenu('friends');
  },
});
window.addEventListener('online', () => account.touch(500));

const awake = new KeepAwake();
const updateAwake = () => awake.set(settings.keepScreenOn === 'always' || (settings.keepScreenOn === 'ride' && !!ride));
awake.onChange(renderAwakeStatus);
let selectedRoute = 0;
let selectedWorkout: Workout = WORKOUTS[0];
/** Power is worked out from cadence or wheel speed, not measured. */
const estimated = () => !devices.hasCapability('power') && settings.sensors.virtualPower && (devices.hasCapability('cadence') || devices.hasCapability('speed'));
const coachUI = new CoachUI($('coach'), {
  settings,
  history: loadHistory,
  estimated,
  save,
  changed: () => renderStartSub(),
});

/** Ultra assets once loaded, for rides and the menu's showroom. */
let ultraKit: UltraKit | null = null;
let ultraStatus = '';

/** The Ultra code and assets, or null if they can't be had right now (offline before the first download). */
async function getUltra(onProgress?: (f: number) => void): Promise<UltraKit | null> {
  if (ultraKit) return ultraKit;
  try {
    const mod = await import('./ultra');
    return (ultraKit = { mod, pack: await mod.loadUltra(onProgress) });
  } catch (e) {
    console.warn('Ultra graphics unavailable', e);
    return null;
  }
}

/** Fetch the Ultra pack as soon as the preset is on, and dress the menu to match. */
async function syncUltra() {
  if (!settings.video.ultra) {
    stage.setUltra(null, settings.person);
    return;
  }
  const say = (t: string) => {
    ultraStatus = t;
    const el = document.getElementById('ultra-status');
    if (el) el.textContent = t;
  };
  if (!ultraKit) {
    say('Downloading…');
    const kit = await getUltra((f) => say(`Downloading… ${Math.round(f * 100)}%`));
    if (!kit) {
      say('Download failed. Check your connection, then pick Ultra again.');
      return;
    }
    if (!settings.video.ultra) return;
  }
  say('Ready, also offline');
  stage.setUltra(ultraKit, settings.person);
  void title?.then((t) => t?.setUltra(ultraKit));
  panel.refreshVideo();
}

async function pairFlow() {
  audio.unlock();
  try {
    await devices.pair();
  } catch (e) {
    const msg = (e as Error).message || String(e);
    if (!/cancel/i.test(msg)) alert(`Could not connect: ${msg}`);
  }
}

/** Called by the settings panel after every change: save and apply live. */
function applySettings(s: Settings, store = true) {
  if (store) save();
  devices.setConfig(s.sensors);
  audio.apply(s.audio);
  updateAwake();
  applyHud();
  if (s.video.ultra !== stage.isUltra || (s.video.ultra && s.person !== stage.person)) void syncUltra();
  if (ride) {
    applyGear(ride.game);
    ride.game.inertia = SPEED_RESPONSE[s.speedResponse];
    ride.game.applyVideo(s.video);
    $('debug-btn').classList.toggle('hidden', !s.debugTools);
    if (!s.debugTools) $('debug-panel').classList.add('hidden');
    $('m-dist-u').textContent = s.units === 'metric' ? 'km' : 'mi';
    $('m-speed-u').textContent = s.units === 'metric' ? 'km/h' : 'mph';
  } else {
    renderChoices();
    renderHistory();
    garageUI.render();
  }
}

/** Rider's own numbers for everyone, plus the shop gear for the player only. */
function applyGear(g: Game) {
  g.baseParams = { ...g.baseParams, riderKg: settings.riderKg, bikeKg: settings.bikeKg };
  g.params = withGear(g.baseParams, garage.equipped, THEMES[g.route.def.theme ?? 'alpine'].road);
}

const panel = new SettingsPanel(settings, devices, audio, applySettings, pairFlow, {
  status: () => ultraStatus,
  people: () => ultraKit?.mod.PEOPLE.map((p) => ({ ...p, photo: stage.thumbnail(lookOf(garage, settings.jersey), 'face', p.id) })) ?? [],
});

const updates = new Updates(() => {
  $('info-btn').textContent = 'Update ready';
  $('info-btn').classList.add('ready');
});
const info = new InfoPanel(updates, () => !!ride);

function showInfo(tab: InfoTab) {
  const fromPause = !!ride;
  if (fromPause) $('pause').classList.add('hidden');
  info.open(tab, () => {
    if (fromPause && ride?.paused) $('pause').classList.remove('hidden');
  });
}

function openSettings(tab: Tab) {
  audio.unlock();
  const fromPause = !!ride;
  if (fromPause) $('pause').classList.add('hidden');
  panel.open(tab, () => {
    if (ride?.paused) $('pause').classList.remove('hidden');
    renderDevices();
  });
}

function renderAwakeStatus() {
  const el = document.getElementById('awake-status');
  if (!el) return;
  const st = awake.status;
  el.className = `awake-status ${st}`;
  el.textContent =
    st === 'wakelock' || st === 'video'
      ? '🔆 Screen kept on'
      : st === 'failed'
        ? '⚠ Screen may sleep. Turn off Battery Saver, or raise Settings → Display → Screen timeout.'
        : settings.keepScreenOn === 'off'
          ? 'Screen: phone decides (Settings → Game → Keep screen on)'
          : '';
}

function applyHud() {
  $('minimap').classList.toggle('hidden', !settings.hud.minimap);
  $('standings').classList.toggle('hidden', !settings.hud.standings);
  $('profile').parentElement!.classList.toggle('hidden', !settings.hud.profile);
  $('fps').classList.toggle('hidden', !settings.hud.fps);
}

// ---------------------------------------------------------------- menu ----

type MenuTab = 'ride' | 'coach' | 'garage' | 'friends' | 'sensors' | 'history';

let menuTab: MenuTab = 'ride';
function showTab(tab: MenuTab) {
  menuTab = tab;
  if (tab === 'coach') coachUI.render();
  renderStartSub();
  for (const b of document.querySelectorAll<HTMLElement>('#menu-tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const p of document.querySelectorAll<HTMLElement>('.panel')) p.classList.toggle('hidden', p.dataset.panel !== tab);
  document.querySelector('.panels')!.scrollTop = 0;
  garageUI.setOpen(tab === 'garage');
  // Who is out there now?
  if (tab === 'ride' && settings.playMode === 'open') queueMicrotask(renderModes);
}

/** The title screen's riders, while it is up. */
let title: Promise<TitleScene | null> | null = null;

/** `at` = how far the sun has risen already, 0..1. */
function openTitle(at: number, after: Promise<void> = Promise.resolve()) {
  stage.stop();
  for (const id of ['menu', 'summary', 'hud']) $(id).classList.add('hidden');
  $('title').classList.remove('hidden');
  const cast = [{ look: lookOf(garage, settings.jersey), person: settings.person }, ...BOT_DEFS];
  const mine = (title = TitleScene.create($('title'), cast, settings.video.scenery !== 'low').catch((e) => {
    // The buttons work without the picture.
    console.warn('Title scene unavailable', e);
    return null;
  }));
  void Promise.all([mine, after]).then(([t]) => {
    if (title !== mine || !t) return;
    if (settings.video.ultra) t.setUltra(ultraKit);
    if (document.visibilityState !== 'hidden') t.start(at);
    $('title').classList.add('up');
  });
}

function closeTitle() {
  $('title').classList.add('hidden');
  $('title').classList.remove('up');
  void title?.then((t) => t?.dispose());
  title = null;
}

function openMenu(tab: MenuTab = 'ride') {
  closeTitle();
  $('summary').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menu').classList.remove('hidden');
  renderHistory();
  showTab(tab);
  startStage();
}

function startStage() {
  // Without the showroom the menu still works, so a failure here only logs.
  stage.start().catch((e) => console.warn('Showroom unavailable', e));
}

/** One line on the Ride tab saying what will drive the rider. */
function renderSensorChip() {
  const n = devices.devices.filter((d) => d.status === 'connected').length;
  const sim = $<HTMLInputElement>('sim-toggle').checked || !devices.devices.length;
  const chip = $('sensor-chip');
  chip.className = `sensor-chip${!sim && n ? ' on' : ''}`;
  const text = sim ? 'No sensor in use: you will ride with the on-screen simulator' : n ? `${n} sensor${n > 1 ? 's' : ''} connected` : 'Connecting to your sensors…';
  const html = `${text}<span>${sim ? 'Pair one' : 'Details'}</span>`;
  if (chip.innerHTML !== html) chip.innerHTML = html;
  $('sensor-dot').classList.toggle('on', n > 0);
}

function renderDevices() {
  renderSensorChip();
  const list = $('device-list');
  const devs = devices.devices;
  if (!devs.length) {
    list.innerHTML = '<div class="hint">No sensors paired yet.</div>';
    return;
  }
  list.innerHTML = '';
  for (const d of devs) {
    const el = document.createElement('div');
    el.className = `device ${d.status}`;
    const r = d.readings;
    const live = [
      r.power !== undefined ? `${Math.round(r.power)} W` : '',
      r.cadence !== undefined ? `${Math.round(r.cadence)} rpm` : '',
      r.heartRate !== undefined ? `${r.heartRate} bpm` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const batt = d.battery !== undefined ? ` · 🔋${d.battery}%` : '';
    el.innerHTML = `<span class="dot"></span><span class="name"></span><span class="caps">${[...d.caps].join(', ') || d.status}${batt}</span><span class="live">${live}</span><button title="Forget">✕</button>`;
    el.querySelector('.name')!.textContent = d.name;
    el.querySelector('button')!.addEventListener('click', () => devices.remove(d.id));
    list.appendChild(el);
  }
}

/** Lap elevation as a silhouette (one vertical scale, so hills compare honestly; only real mountains get their own). */
function profileSvg(r: Route) {
  const N = 60;
  const tall = Math.max(190, r.maxY - r.minY);
  let d = 'M0 40';
  for (let i = 0; i <= N; i++) d += `L${((i / N) * 200).toFixed(1)} ${(37 - ((r.heightAt((i / N) * r.length * 0.9999) - r.minY) / tall) * 36).toFixed(1)}`;
  return `<svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><path d="${d}L200 40z"/></svg>`;
}

function renderStartSub() {
  const session = menuTab === 'coach' ? coachUI.session() : null;
  if (session) {
    $('start-sub').textContent = `${session.workout.name}, ${ROUTES[selectedRoute].name}`;
    return;
  }
  const mode = selectedMode();
  const names: Record<Mode, string> = { free: selectedWorkout.intervals.length ? selectedWorkout.name : 'Free ride', race: 'Item Race', chase: 'Critter Chase', friends: 'Ride with friends', open: 'Open ride' };
  $('start-sub').textContent = `${ROUTES[selectedRoute].name}, ${names[mode]}`;
}

const routes: Route[] = [];
/** Routes never change, and the real ones take a moment to work out. */
const routeOf = (i: number) => (routes[i] ??= new Route(ROUTES[i]));

/** Real roads: which place to set off from (index into its stops, -1 = the start). */
let setOff = -1;

function renderChoices() {
  const rl = $('route-list');
  rl.innerHTML = '';
  ROUTES.forEach((def, i) => {
    const r = routeOf(i);
    const b = document.createElement('button');
    b.className = `choice route${def.theme === 'critter' ? ' critter' : ''}${i === selectedRoute ? ' selected' : ''}`;
    const dist = settings.units === 'metric' ? `${(r.length / 1000).toFixed(1)} km` : `${(r.length / 1609.344).toFixed(1)} mi`;
    const asc = settings.units === 'metric' ? `${Math.round(r.totalAscent())} m` : `${Math.round(r.totalAscent() * 3.281)} ft`;
    b.innerHTML = `<b>${def.name}${def.theme === 'critter' ? ' 🐾' : ''}</b><small>${dist} ${def.real ? 'there and back' : 'lap'} · ${asc} climbing</small>${profileSvg(r)}`;
    if (def.description) b.title = def.description;
    b.onclick = () => {
      if (i !== selectedRoute) setOff = -1;
      selectedRoute = i;
      renderChoices();
    };
    rl.appendChild(b);
  });
  renderModes();
  const wl = $('workout-list');
  wl.innerHTML = '';
  for (const w of WORKOUTS) {
    const b = document.createElement('button');
    b.className = `choice${w === selectedWorkout ? ' selected' : ''}`;
    const dur = workoutDuration(w);
    b.innerHTML = `<b>${w.name}${dur ? ` · ${Math.round(dur / 60)} min` : ''}</b><small>${w.description}</small>`;
    b.onclick = () => {
      selectedWorkout = w;
      renderChoices();
    };
    wl.appendChild(b);
  }
}

type Mode = 'free' | 'friends' | 'open' | 'race' | 'chase';
/** The play mode that applies to the selected route. */
function selectedMode(): Mode {
  const critter = ROUTES[selectedRoute].theme === 'critter';
  const m = settings.playMode;
  return m === 'chase' && !critter ? 'free' : m;
}

function seg<T extends string | number>(label: string, value: T, options: [T, string, string?][], set: (v: T) => void) {
  const row = document.createElement('div');
  row.className = 'seg';
  row.innerHTML = `<span>${label}</span>`;
  for (const [v, text, title] of options) {
    const b = document.createElement('button');
    b.className = value === v ? 'selected' : '';
    b.textContent = text;
    if (title) b.title = title;
    b.onclick = () => {
      set(v);
      save();
      renderModes();
    };
    row.appendChild(b);
  }
  return row;
}

/** Play-mode picker (Free ride / Item Race, plus Critter Chase on creature routes). */
function renderModes() {
  renderStartSub();
  const critter = ROUTES[selectedRoute].theme === 'critter';
  const mode = selectedMode();
  $('workout-card').classList.toggle('off', mode !== 'free');
  $('workout-off').classList.toggle('hidden', mode === 'free');
  const ml = $('mode-list');
  ml.innerHTML = '';
  const modes: { id: Mode; name: string; desc: string }[] = [
    critter
      ? { id: 'free', name: '🐾 Explore', desc: 'Ride at your own pace and befriend the creatures.' }
      : { id: 'free', name: '🚴 Free ride', desc: 'Ride with the pacer bots, or follow a workout.' },
    { id: 'friends', name: '👥 Ride with friends', desc: 'Friends can join you on the road. You see each other ride live.' },
    { id: 'open', name: '🌍 Open ride', desc: 'Ride with anyone who is on this road right now, from anywhere.' },
    { id: 'race', name: '🏁 Item Race', desc: 'Race the bots to the finish. Ride through item boxes for power-ups and use them to boost, block, or knock rivals back!' },
  ];
  if (critter) modes.push({ id: 'chase', name: '🏃 Critter Chase', desc: 'Every minute or so a stampede chases you. Stay ahead until it gives up, or get caught!' });
  for (const m of modes) {
    const b = document.createElement('button');
    b.className = `choice${mode === m.id ? ' selected' : ''}`;
    b.innerHTML = `<b>${m.name}</b><small>${m.desc}</small>`;
    b.onclick = () => {
      settings.playMode = m.id;
      save();
      renderModes();
    };
    ml.appendChild(b);
  }
  const opts = $('mode-opts');
  opts.innerHTML = '';
  const real = ROUTES[selectedRoute].real;
  if (real && mode !== 'race') {
    const pick: [number, string][] = [[-1, real.start], ...stopsOf(real).map(([name], i): [number, string] => [i, name])];
    const row = seg('Set off from', setOff, pick, (v) => (setOff = v));
    row.classList.add('wrap');
    const credit = document.createElement('p');
    credit.className = 'hint';
    credit.innerHTML = 'Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>, Overture Maps Foundation, Google Open Buildings · contains modified Copernicus Sentinel data · vehicle models by untitled.vvti, boiled fish, Han66st, Alvin.Woodly, ProPolyModels, DevanirGrau, PhamDucDuy, graphix and Aleksandr Sagidullin (<a href="https://github.com/karimwoods-debug/FreeBike/blob/main/THIRD_PARTY.md" target="_blank" rel="noopener">sources</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>)';
    opts.append(row, credit);
  }
  if (mode === 'open') opts.append(openInfo());
  if (mode === 'chase') {
    opts.append(
      seg(
        'Difficulty',
        settings.chaseLevel,
        (Object.entries(CHASE_LEVELS) as [ChaseLevel, (typeof CHASE_LEVELS)[ChaseLevel]][]).map(([id, L]) => [id, L.label, `Herd starts at ${Math.round(L.start * 100)}% of your FTP and gets faster each wave`]),
        (v) => (settings.chaseLevel = v),
      ),
    );
  } else if (mode === 'race') {
    const lap = routeOf(selectedRoute).length;
    const km = (m: number) => (settings.units === 'metric' ? `${(m / 1000).toFixed(1)} km` : `${(m / 1609.344).toFixed(1)} mi`);
    opts.append(
      seg(
        'Rivals',
        settings.raceLevel,
        (Object.entries(RACE_LEVELS) as [RaceLevel, (typeof RACE_LEVELS)[RaceLevel]][]).map(([id, L]) => [id, L.label, `Bots ride at ${L.fracs.map((f) => Math.round(f * 100)).join(' / ')}% of your FTP`]),
        (v) => (settings.raceLevel = v),
      ),
      seg('Length', settings.raceLength, [[3000, km(3000)], [5000, km(5000)], [0, `Full lap · ${km(lap)}`]], (v) => (settings.raceLength = v)),
    );
  }
}

/** Who is out there, and what they will see of us. */
function openInfo() {
  const p = document.createElement('p');
  p.className = 'hint open-info';
  const social = friendsUI.social;
  if (!social?.ready) {
    p.textContent = account.expected ? 'Connecting…' : 'Sign in to ride with other people.';
    return p;
  }
  const count = document.createElement('b');
  count.textContent = 'Looking for riders…';
  p.append(count, ` Up to 8 ride together. They see your rider name (${social.name}), bike, kit, speed and power, nothing else. Change your name in the Friends tab.`);
  const { seed } = ROUTES[selectedRoute];
  social.countOpen(seed).then(
    (n) => (count.textContent = n ? `🟢 ${n} riding here now. You start beside them.` : 'Nobody here yet: start, and others can join you.'),
    () => (count.textContent = ''),
  );
  return p;
}

function renderHistory() {
  const h = loadHistory();
  const el = $('history');
  const sum = (f: (r: (typeof h)[number]) => number) => h.reduce((a, r) => a + (f(r) || 0), 0);
  $('totals').innerHTML = [
    [String(h.length), h.length === 1 ? 'ride' : 'rides'],
    [fmtDist(sum((r) => r.distanceM), settings.units), settings.units === 'metric' ? 'km' : 'mi'],
    [fmtCredits(Math.round(sum((r) => r.kj))), 'kJ of work'],
    [fmtCredits(garage.earned), 'credits earned'],
  ]
    .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`)
    .join('');
  if (!h.length) {
    el.innerHTML = '<div class="hint">No rides yet.</div>';
    return;
  }
  el.innerHTML = h
    .slice(0, 15)
    .map(
      (r) =>
        `<div class="ride"><span>${new Date(r.start).toLocaleDateString()} · ${fmtDist(r.distanceM, settings.units)} ${
          settings.units === 'metric' ? 'km' : 'mi'
        } · ${fmtTime(r.durationS)}</span><span>${r.avgPower} W avg · NP ${r.normalizedPower}</span></div>`,
    )
    .join('');
}

function initMenu() {
  if (!DeviceManager.isSupported()) {
    const w = $('bt-warning');
    w.textContent = window.isSecureContext
      ? 'Web Bluetooth is not available in this browser. Use Chrome (Android, Windows, macOS, ChromeOS) or Edge. On iOS use the Bluefy browser. Simulator mode still works.'
      : 'Bluetooth requires HTTPS or localhost. Simulator mode still works.';
    w.classList.remove('hidden');
    $<HTMLInputElement>('sim-toggle').checked = true;
  }
  $('pair-btn').onclick = pairFlow;
  $('sensor-details-btn').onclick = () => openSettings('sensors');
  $('version').textContent = `v${VERSION}`;
  $('info-btn').onclick = () => showInfo(updates.ready ? 'about' : 'help');
  $('menu-settings-btn').onclick = () => openSettings('game');
  devices.onChange(renderDevices);
  setInterval(() => {
    if (!$('menu').classList.contains('hidden')) renderDevices();
  }, 700);
  renderDevices();
  renderChoices();
  renderHistory();
  applyHud();
  $('start-btn').onclick = () => void startRide(menuTab === 'coach' && coachUI.session() ? { coach: coachUI.session()! } : {});
  $('sim-toggle').onchange = renderSensorChip;
  for (const b of document.querySelectorAll<HTMLElement>('#menu-tabs button')) b.onclick = () => showTab(b.dataset.tab as MenuTab);
  $('credits-chip').onclick = () => showTab('garage');
  $('sensor-chip').onclick = () => showTab('sensors');
  showTab('ride');
  $('title-version').textContent = `v${VERSION}`;
  $('title-ride').onclick = () => openMenu();
  for (const b of document.querySelectorAll<HTMLElement>('#title [data-go]')) b.onclick = () => openMenu(b.dataset.go as MenuTab);
  $('title-settings').onclick = () => {
    openMenu();
    openSettings('game');
  };
  $('title-help').onclick = () => showInfo('help');
  $('title-btn').onclick = $('summary-title-btn').onclick = () => openTitle(0.75);
}

// ---------------------------------------------------------------- ride ----

interface Ride {
  game: Game;
  recorder: Recorder;
  workout: Workout;
  /** The session of the plan being ridden, if any. */
  session: { kind: SessionKind; workout: Workout } | null;
  coach: Coach | null;
  /** Workout seconds jumped over. */
  wkSkip: number;
  /** Easier / Harder: multiplies the targets. */
  bias: number;
  wkPowers: { power: number; interval: number }[];
  minimap: Minimap;
  profile: Profile;
  time: number;
  paused: boolean;
  autoPaused: boolean;
  stillFor: number;
  sim: boolean;
  simWatts: number;
  simHr: number;
  powerHist: number[];
  lastSample: number;
  lastTrainer: number;
  lap: number;
  raf: number;
  lastFrame: number;
  noticeUntil: number;
  frames: number;
  fpsT: number;
  wkIndex: number;
  wkBeep: number;
  chase: Chase | null;
  /** Debug panel: on-screen power overrides the sensors. */
  forceManual: boolean;
  /** Sensors are paired but silent, so the on-screen controls took over. */
  fallback: boolean;
  noDataFor: number;
  hadData: boolean;
  /** ⚡ button (or S key) held. */
  sprint: boolean;
  /** What drives the rider right now (for the debug panel). */
  inputSource: string;
  race: Race | null;
  /** Seconds left before a finished race shows the summary. */
  raceEnd: number;
  /** Race place last frame that was announced, and when. */
  place: number;
  placeAt: number;
  /** Item slot "spinning" animation end (performance.now ms). */
  rollUntil: number;
  /** Riding time driven by real sensors / in total (for credits). */
  sensorS: number;
  rideS: number;
  /** Debug shortcuts used this ride. */
  cheated: boolean;
  skippedM: number;
  /** The shared ride, when riding with friends. */
  room: Room | null;
  lastSend: number;
  tags: NameTags;
  /** Last place passed on a real road. */
  stop: string;
  legs: Pedalling;
  /** Seconds left before a caught ride ends (Chase mode). */
  caughtEnd: number;
}

let ride: Ride | null = null;

function notice(text: string, ms = 3000, cls = '') {
  if (!ride) return;
  const n = $('notice');
  n.className = `notice${cls ? ` ${cls}` : ''}`;
  n.textContent = text;
  n.classList.remove('hidden');
  ride.noticeUntil = ms > 0 ? performance.now() + ms : 0;
}

let starting = false;

/** `group`: a shared ride to make or join. */
async function startRide(group: { join?: string; create?: boolean; open?: boolean; coach?: { kind: SessionKind; workout: Workout } } = {}) {
  audio.unlock();
  if (ride || starting) return;
  if (!group.join && !group.coach && selectedMode() === 'friends') group.create = true;
  if (!group.join && !group.create && !group.coach && selectedMode() === 'open') group.open = true;
  const social = friendsUI.social;
  if ((group.join || group.create || group.open) && !social?.ready) {
    openMenu('friends');
    if (!account.expected) accountUI.open();
    return;
  }
  const sim = $<HTMLInputElement>('sim-toggle').checked || devices.devices.length === 0;
  if (!sim && !devices.hasCapability('power')) {
    const sensor = devices.hasCapability('cadence') ? 'cadence' : devices.hasCapability('speed') ? 'speed' : '';
    if (!sensor) {
      if (!confirm('No trainer, power meter or speed/cadence sensor is connected, so your rider will not move. Ride anyway?')) return;
    } else if (!settings.sensors.virtualPower) {
      // Without an estimate the rider could never move, so offer the switch right here.
      if (!confirm(`Your ${sensor} sensor is connected, but it does not measure power. Estimate your power from it, so your rider moves?\n\nOK turns on "Estimate power" and starts the ride.`)) return;
      settings.sensors.virtualPower = true;
      applySettings(settings);
    }
  }
  starting = true;
  $('start-label').textContent = 'Loading…';
  let ultra: UltraKit | null = null;
  let real: RealData | null = null;
  let room: Room | null = null;
  try {
    if (group.join || group.create || group.open) {
      try {
        room = group.open ? await social!.joinOpen(ROUTES[selectedRoute].seed, myLook()) : group.join ? await social!.joinRoom(group.join, myLook()) : await social!.createRoom(ROUTES[selectedRoute].name, myLook());
      } catch (e) {
        const why = (e as Error).message;
        alert(why === 'ended' ? 'That ride has ended.' : why === 'full' ? 'That ride is full (8 riders).' : 'Could not reach the shared ride. Check your connection and try again.');
        return;
      }
      const i = ROUTES.findIndex((r) => r.name === room!.route);
      if (i < 0) {
        void room.leave();
        alert('That ride is on a map this version does not have. Close and reopen the app to update.');
        return;
      }
      selectedRoute = i;
      renderChoices();
    }
    await loadModels();
    const id = ROUTES[selectedRoute].real?.id;
    if (id) real = await loadReal(id);
    if (settings.video.ultra && ROUTES[selectedRoute].ultra) ultra = await getUltra((f) => ($('start-label').textContent = `Loading Ultra… ${Math.round(f * 100)}%`));
  } catch (e) {
    void room?.leave();
    alert(`Could not load the 3D models (${(e as Error).message}). Check your connection once, then try again.`);
    return;
  } finally {
    starting = false;
    $('start-label').textContent = 'Start ride ▶';
  }
  stage.stop();
  closeTitle();
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  // Give the browser a frame to paint before world generation.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  const route = routeOf(selectedRoute);
  const open = !!room && openRideSeed(room.id) !== null;
  const mode: Mode = open ? 'open' : room ? 'friends' : group.coach ? 'free' : selectedMode();
  const workout = group.coach?.workout ?? (mode === 'free' ? selectedWorkout : WORKOUTS[0]);
  const chaseMode = mode === 'chase';
  const raceMode = mode === 'race';
  const game = new Game($<HTMLCanvasElement>('scene'), route, settings.video, {
    look: lookOf(garage, settings.jersey),
    botCount: raceMode ? 4 : room && (!open || room.peers.size) ? 0 : settings.botCount,
    riderKg: settings.riderKg,
    ultra,
    person: settings.person,
    real,
  });
  if (route.def.real && setOff >= 0 && !raceMode) game.setOffFrom(route.reach(stopsOf(route.def.real)[setOff][1]));
  applyGear(game);
  game.inertia = SPEED_RESPONSE[settings.speedResponse];

  ride = {
    game,
    recorder: new Recorder(),
    workout,
    session: group.coach ?? null,
    coach: workout.intervals.length ? new Coach(workout, group.coach?.kind ?? null, settings.coach.hrMax) : null,
    wkSkip: 0,
    bias: 1,
    wkPowers: [],
    minimap: new Minimap($<HTMLCanvasElement>('minimap'), route),
    profile: new Profile($<HTMLCanvasElement>('profile'), route),
    time: 0,
    paused: false,
    autoPaused: false,
    stillFor: 0,
    sim,
    simWatts: Math.round((settings.ftp * 0.6) / 5) * 5,
    simHr: 70,
    powerHist: [],
    lastSample: 0,
    lastTrainer: -10,
    lap: Math.floor(game.startAt / route.length),
    stop: '',
    legs: new Pedalling(),
    raf: 0,
    lastFrame: 0,
    noticeUntil: 0,
    frames: 0,
    fpsT: performance.now(),
    wkIndex: -1,
    wkBeep: -1,
    chase: chaseMode ? new Chase(settings.chaseLevel, settings.ftp) : null,
    forceManual: false,
    fallback: false,
    noDataFor: 0,
    hadData: false,
    sprint: false,
    inputSource: sim ? 'simulator' : 'sensors',
    race: null,
    raceEnd: 0,
    place: 0,
    placeAt: 0,
    rollUntil: 0,
    caughtEnd: 0,
    sensorS: 0,
    rideS: 0,
    cheated: false,
    skippedM: 0,
    room,
    lastSend: 0,
    tags: new NameTags($('tags')),
  };
  if (room) {
    const names = new Map([...room.peers].map(([uid, p]) => [uid, p.name]));
    game.joinGroup(room);
    ride.lap = Math.floor(game.startAt / route.length);
    room.onPeers = () => {
      for (const [uid, p] of room.peers) if (!names.has(uid)) notice(`👋 ${p.name} joined the ride`, 3000);
      for (const [uid, name] of names) if (!room.peers.has(uid)) notice(`${name} left the ride`, 3000);
      names.clear();
      for (const [uid, p] of room.peers) names.set(uid, p.name);
      game.syncPeers();
      renderRiders();
    };
  }
  $('invite-btn').classList.toggle('hidden', !room);
  $('invite-btn').textContent = '👥 Invite friends';
  if (chaseMode) game.addChasePack();
  if (raceMode) {
    game.setupRace(RACE_LEVELS[settings.raceLevel].fracs, settings.ftp);
    const race = new Race([game.player, ...game.bots], settings.raceLength || route.length, settings.ftp);
    ride.race = race;
    $('race-fx').className = '';
    game.addRaceProps(race);
    game.hold = true;
  }
  $('race-box').classList.toggle('hidden', !raceMode);
  $('hud').classList.toggle('racing', raceMode);
  $('use-btn').classList.toggle('hidden', !raceMode);
  renderItemSlot();
  $('chase-bar').classList.toggle('hidden', !chaseMode);
  updateControls();
  $('debug-btn').classList.toggle('hidden', !settings.debugTools);
  $('debug-panel').classList.add('hidden');
  const critters = game.world.critters;
  $('critter-badge').classList.toggle('hidden', !critters);
  $('critter-count').textContent = '0';
  $('critter-total').textContent = String(critters?.total ?? 0);
  $('workout-box').classList.toggle('hidden', !ride.workout.intervals.length);
  $('wk-say').textContent = '';
  // A test measures you; moving its targets would spoil it.
  const test = workout.intervals.some((i) => i.effort === 'ramp' || i.effort === 'max');
  for (const id of ['wk-easier', 'wk-harder']) $(id).classList.toggle('hidden', test);
  $('m-dist-u').textContent = settings.units === 'metric' ? 'km' : 'mi';
  $('m-speed-u').textContent = settings.units === 'metric' ? 'km/h' : 'mph';
  applyHud();
  updateAwake();
  try {
    await document.documentElement.requestFullscreen?.();
  } catch {
    /* user may deny */
  }
  game.resize();
  const title =
    chaseMode
      ? `${route.def.name} · Critter Chase (${CHASE_LEVELS[settings.chaseLevel].label})`
      : ride.race
        ? `🏁 Item Race · ${fmtDist(ride.race.distance, settings.units)} ${settings.units === 'metric' ? 'km' : 'mi'} · get ready!`
        : room
          ? `${route.def.name} · ${room.peers.size ? `riding with ${[...room.peers.values()].map((p) => p.name).join(', ')}` : open ? 'nobody else here yet, others can join you' : 'friends can join you now'}`
          : route.def.name;
  // Say why an Ultra ride doesn't look like one.
  const why = !settings.video.ultra || ultra ? '' : ' · High graphics (Ultra could not be downloaded)';
  notice(title + why, why ? 5000 : 2500);
  let last = performance.now();
  let wasPaused = false;
  const loop = (now: number) => {
    if (!ride) return;
    ride.raf = requestAnimationFrame(loop);
    // Optional frame-rate cap (saves battery / heat on phones). While paused the
    // picture hardly changes, so ten frames a second is plenty.
    const paused = ride.paused;
    const cap = paused ? 10 : settings.video.fpsCap;
    const step = cap ? 1000 / cap : 0;
    if (cap && now - ride.lastFrame < step - 2) return;
    // Step the clock on by whole frames, not to "now": on a 90 Hz screen a 60 fps
    // cap then draws two frames in three (60 fps) instead of one in two (45 fps).
    ride.lastFrame = cap ? Math.max(ride.lastFrame + step, now - step) : now;
    const dt = Math.min(0.1, (now - last) / 1000);
    // Slow paused frames say nothing about how well the phone keeps up.
    if (!paused && !wasPaused) game.adaptResolution(now - last);
    wasPaused = paused;
    last = now;
    tick(dt, now);
  };
  ride.raf = requestAnimationFrame(loop);
}

/** Say where we are when riding past a known place on a real road. */
function passPlace(r: Ride) {
  const real = r.game.route.def.real;
  if (!real || r.race) return;
  const { at, back } = r.game.route.place(r.game.player.distance);
  const stops: [string, number][] = [[real.start, 0], ...stopsOf(real)];
  const here = stops.findIndex(([, d]) => Math.abs(d - at) < 25);
  if (here < 0) return;
  const key = `${here}${back}`;
  if (r.stop === key) return;
  const first = !r.stop;
  r.stop = key;
  if (first && r.game.ridden < 60) return;
  const end = here === stops.length - 1;
  if (end) return notice(`📍 ${stops[here][0]}! Now all the way back to ${real.start}.`, 5000);
  const next = stops[here + (back ? -1 : 1)];
  const km = (m: number) => `${fmtDist(m, settings.units)} ${settings.units === 'metric' ? 'km' : 'mi'}`;
  notice(`📍 ${stops[here][0]}${next ? ` · ${next[0]} in ${km(Math.abs(next[1] - at))}` : ''}`, 4000);
}

/** No sensor data for this long switches to the on-screen controls. */
const NO_DATA_FIRST_S = 5; // nothing received yet this ride
const NO_DATA_LOST_S = 15; // data stopped mid-ride (allow for long coasts)

/** Show the on-screen power controls when they drive the rider. */
function updateControls() {
  const r = ride;
  if (!r) return;
  const on = r.sim || r.fallback || r.forceManual;
  $('sim-controls').classList.toggle('hidden', !on);
  const tag = $('sim-tag');
  tag.className = `sim-tag${r.sim ? '' : r.forceManual ? ' manual' : ' nodata'}`;
  tag.textContent = r.sim ? 'SIMULATOR' : r.forceManual ? 'MANUAL POWER (debug)' : 'NO SENSOR DATA · ON-SCREEN POWER';
  $('dbg-manual').textContent = `Manual power: ${r.forceManual ? 'on' : 'off'}`;
  $('dbg-manual').classList.toggle('on', r.forceManual);
  $('dbg-manual').classList.toggle('hidden', r.sim);
}

function sprintWatts(r: Ride) {
  return Math.max(r.simWatts * 1.8, settings.ftp * 1.5);
}

function currentInputs(r: Ride, target: number | null, dt: number) {
  const rd = r.sim ? null : devices.readings();
  if (rd) {
    const hasData = rd.power !== undefined || rd.cadence !== undefined || rd.speedKmh !== undefined;
    if (hasData) r.hadData = true;
    r.noDataFor = hasData ? 0 : r.noDataFor + dt;
    const fallback = r.noDataFor > (r.hadData ? NO_DATA_LOST_S : NO_DATA_FIRST_S);
    if (fallback !== r.fallback) {
      r.fallback = fallback;
      r.simWatts = 0; // never push the rider with stale manual watts
      if (!r.forceManual) notice(fallback ? 'No sensor data · use the on-screen power controls' : 'Sensor data is back', 3500);
      updateControls();
    }
    if (!r.fallback && !r.forceManual) {
      r.inputSource = `sensors (${rd.powerSource ?? 'no power'})`;
      return {
        power: rd.power ?? 0,
        cadence: rd.cadence ?? 0,
        hr: rd.heartRate,
        wheelKmh: rd.speedKmh,
        estimated: rd.powerSource === 'speed' || rd.powerSource === 'cadence',
        source: rd.powerSource,
      };
    }
  }
  // Simulator / on-screen controls.
  if (target !== null && r.sim) r.simWatts = target; // simulated ERG
  const base = r.sprint ? sprintWatts(r) : r.simWatts;
  const power = Math.max(0, base + (base > 0 ? Math.sin(r.time * 1.3) * 4 : 0));
  r.simHr += (Math.min(192, 60 + power * 0.42) - r.simHr) * 0.01;
  r.inputSource = r.sim ? 'simulator' : r.forceManual ? 'manual (debug)' : 'on-screen (no sensor data)';
  return {
    power,
    cadence: power > 0 ? (r.sprint ? 105 : 86) + Math.sin(r.time * 0.4) * 4 : 0,
    // Only the simulator invents a heart rate; real rides keep the strap's (or none).
    hr: rd ? rd.heartRate : (Math.round(r.simHr) as number | undefined),
    wheelKmh: undefined as number | undefined,
    estimated: false,
    source: undefined as 'device' | 'speed' | 'cadence' | undefined,
  };
}

let sayUntil = 0;
function say(text: string) {
  $('wk-say').textContent = text;
  sayUntil = performance.now() + 7000;
  audio.say(text);
}

/** The target as this rider can follow it: with a cadence sensor only, watts are really a cadence. */
function aimFor(watts: number, cadenceOnly: boolean): Aim {
  if (!cadenceOnly) return { watts };
  return { watts, rpm: Math.round(Math.max(50, Math.min(125, 90 * Math.pow(watts / settings.sensors.cadenceWatts90, 0.4)))) };
}

/** Jump to the next part of the workout, or to the cool-down. */
function skipTo(r: Ride, to: 'next' | 'cool') {
  const st = workoutStateAt(r.workout, r.time + r.wkSkip, settings.ftp);
  if (st.done) return;
  r.wkSkip += st.intervalRemaining + 0.01;
  if (to === 'cool') for (let i = st.index + 1; i < r.workout.intervals.length && r.workout.intervals[i].effort !== 'cool'; i++) r.wkSkip += r.workout.intervals[i].seconds;
}
$('wk-skip').onclick = () => ride && skipTo(ride, 'next');
const shift = (by: number) => {
  if (!ride) return;
  ride.bias = Math.round(Math.max(0.7, Math.min(1.3, ride.bias + by)) * 100) / 100;
};
$('wk-easier').onclick = () => shift(-0.05);
$('wk-harder').onclick = () => shift(0.05);

let lastSession: Ride['session'] = null;

/** What the ride means for the plan: the log in the history, the fitness test, and how it felt. */
function finishCoach(r: Ride, s: RideSummary) {
  const box = $('summary-coach');
  box.replaceChildren();
  lastSession = r.session;
  s.z = zones(r.powerHist, settings.ftp);
  if (r.rideS > 0 && r.sensorS / r.rideS < 0.5) s.sim = true;
  if (!r.coach) return;
  const log = r.coach.log(r.rideS, r.bias);
  const p = document.createElement('p');
  box.append(p);
  const isTest = r.workout.intervals.some((i) => i.effort === 'ramp' || i.effort === 'max');
  if (s.sim) {
    p.textContent = log || isTest ? 'This ride used on-screen power, so it does not count for your plan or your fitness level.' : '';
    return;
  }
  if (isTest) {
    const ftp = testResult(r.workout, r.wkPowers);
    if (ftp) {
      const old = settings.ftp;
      s.ftp = ftp;
      settings.ftp = ftp;
      save();
      p.innerHTML = `<b>Your fitness level is now ${ftp} W</b>${old === ftp ? '' : ` (it was ${old} W)`}. All workouts follow it from now on.`;
      if (old !== ftp) {
        const undo = document.createElement('button');
        undo.className = 'btn small';
        undo.textContent = `Go back to ${old} W`;
        undo.onclick = () => {
          settings.ftp = old;
          save();
          delete s.ftp;
          saveToHistory(s);
          p.textContent = `Your fitness level stays at ${old} W.`;
          undo.remove();
        };
        box.append(undo);
      }
    } else p.textContent = 'The test was too short to set your fitness level. Try it again when you are fresh.';
  }
  if (!log) return;
  if (log.k === 'test' && !s.ftp) log.d = Math.min(log.d, 0.5);
  if (r.rideS < 300) {
    if (!isTest) p.textContent = 'Too short to count for your plan. The session is still waiting for you.';
    return;
  }
  s.coach = log;
  if (log.k === 'test') return;
  p.innerHTML = `<b>${SESSIONS[log.k].name}</b>: ${Math.round(log.d * 100)}% of the time ridden, ${Math.round(log.s * 100)}% of the main part on target.`;
  const ask = document.createElement('div');
  ask.className = 'seg';
  const next = document.createElement('small');
  const show = () => {
    const c = change(log);
    next.textContent = log.k === 'recovery' ? '' : c > 0 ? 'Next time will be a touch harder.' : c < 0 ? 'Next time will be a bit easier.' : 'Next time stays at this level.';
    for (const b of ask.querySelectorAll('button')) b.classList.toggle('selected', b.dataset.f === log.f);
  };
  ask.innerHTML = '<span>How did it feel?</span>';
  for (const [f, text] of [['easy', 'Too easy'], ['right', 'Just right'], ['hard', 'Too hard']] as [NonNullable<CoachLog['f']>, string][]) {
    const b = document.createElement('button');
    b.dataset.f = f;
    b.textContent = text;
    b.onclick = () => {
      log.f = f;
      saveToHistory(s);
      account.touch();
      show();
    };
    ask.append(b);
  }
  show();
  box.append(ask, next);
}

function tick(dt: number, now: number) {
  const r = ride!;
  const g = r.game;
  const units = settings.units;
  const wk = r.coach ? workoutStateAt(r.workout, r.time + r.wkSkip, settings.ftp * r.bias) : null;
  const target = wk && !wk.done && !wk.free ? wk.target : null;

  if (!r.paused) {
    const inp = currentInputs(r, target, dt);
    if (r.race) g.hold = r.race.held;
    g.update(dt, inp.power, inp.cadence, r.time + dt, r.legs.update(dt, inp.power, inp.cadence, g.player.speed, !r.sim && devices.hasCapability('cadence')));

    // Auto-pause: clock and recording stop while stopped and not pedalling.
    // Any sign of riding counts: power, cadence, a turning wheel sensor or
    // virtual speed (so cadence/speed-only setups never get stuck paused).
    const still = !isRiding({ ...inp, virtualSpeed: g.player.speed });
    r.stillFor = still ? r.stillFor + dt : 0;
    const wasAuto = r.autoPaused;
    // During a stampede the clock never stops: stopping means getting caught.
    // In Item Race the clock runs from the countdown to the finish line.
    const chaseOn = !!r.chase?.active || (!!r.race && r.race.phase !== 'done');
    r.autoPaused = settings.autoPause && !chaseOn && still && (r.stillFor > 2 || r.time === 0);
    if (r.autoPaused && !wasAuto) {
      const noPower = !r.sim && !devices.hasCapability('power') && !settings.sensors.virtualPower;
      notice(noPower ? 'Auto-paused · no power source (turn on Estimate power in Settings → Sensors)' : 'Auto-paused · start pedalling', 0);
    }
    if (!r.autoPaused && wasAuto) $('notice').classList.add('hidden');

    if (!r.autoPaused) {
      r.time += dt;
      r.rideS += dt;
      if (r.inputSource.startsWith('sensors')) r.sensorS += dt;
    }

    // Trainer control once per second: ERG for workouts, SIM (grade) otherwise.
    if (!r.sim && r.time - r.lastTrainer >= 1) {
      r.lastTrainer = r.time;
      if (target !== null) devices.setTargetPower(target);
      else devices.setGrade(g.route.gradeAt(g.player.distance) * settings.trainerDifficulty + (r.race?.gradeOffset() ?? 0));
    }

    // 1 Hz recording.
    if (!r.autoPaused && r.time - r.lastSample >= 1) {
      r.lastSample += 1;
      r.powerHist.push(inp.power);
      if (wk && !wk.done) r.wkPowers.push({ power: inp.power, interval: wk.index });
      r.recorder.add({
        t: Math.round(r.time),
        power: Math.round(inp.power),
        cadence: inp.cadence ? Math.round(inp.cadence) : undefined,
        hr: inp.hr,
        speed: g.player.speed,
        distance: g.ridden,
        altitude: g.route.heightAt(g.player.distance),
      });
    }

    if (r.chase) {
      updateChase(r, dt);
      if (!ride) return; // caught: the ride just ended
    }

    if (r.race) {
      updateRace(r, dt, now);
      if (!ride) return; // finished: the ride just ended
    }

    for (const c of g.world.critters?.calls.splice(0) ?? []) {
      const { pan, vol } = g.hear(c.at, 50);
      audio.critter(c.species, pan, vol * 0.7);
    }
    // Creatures befriended this frame.
    for (const ev of g.events.splice(0)) {
      $('critter-count').textContent = String(ev.count);
      notice(ev.count === ev.total ? `You befriended every creature! 🎉` : `You befriended ${/^[aeiou]/i.test(ev.name) ? 'an' : 'a'} ${ev.name}! (${ev.count}/${ev.total})`, 2500, 'friend');
      audio.befriend(ev.species, g.hear(ev.at).pan);
    }

    if (r.frames % 20 === 0) passPlace(r);
    const lap = Math.floor(g.player.distance / g.route.length);
    if (lap > r.lap && !r.race) {
      r.lap = lap;
      notice(`Lap ${lap} complete!`);
      audio.lap();
    }

    // Workout audio cues.
    if (wk && !wk.done) {
      if (r.wkIndex >= 0 && wk.index !== r.wkIndex) audio.intervalStart();
      r.wkIndex = wk.index;
      const sec = Math.ceil(wk.intervalRemaining);
      if (sec <= 3 && sec >= 1 && sec !== r.wkBeep && wk.index < r.workout.intervals.length - 1) {
        r.wkBeep = sec;
        audio.countdown();
      }
      if (sec > 3) r.wkBeep = -1;
    }
    const aim = target === null ? null : aimFor(target, inp.source === 'cadence');
    if (wk && r.coach && !r.autoPaused) {
      const erg = !r.sim && devices.hasTrainerControl();
      const cue = r.coach.update(dt, wk, inp.power, inp.hr, aim, !erg && !r.sim);
      if (cue.say) say(cue.say);
      if (cue.stop) skipTo(r, 'cool');
    }
    audio.update(dt, g.player.speed, inp.cadence, false);

    // ---- HUD ----
    const n = Math.max(1, settings.powerSmoothing);
    const pw = n === 1 ? [inp.power] : [...r.powerHist.slice(-(n - 1)), inp.power];
    const pAvg = pw.reduce((a, b) => a + b, 0) / pw.length;
    const avg = r.powerHist.length ? r.powerHist.reduce((a, b) => a + b, 0) / r.powerHist.length : 0;
    $('m-time').textContent = fmtTime(r.time);
    $('m-dist').textContent = fmtDist(g.ridden, units);
    $('m-speed').textContent = fmtSpeed(g.player.speed, units);
    $('m-power').textContent = String(Math.round(pAvg));
    $('m-avg').textContent = `${inp.estimated ? '(est.) ' : ''}· avg ${Math.round(avg)}`;
    $('m-cad').textContent = inp.cadence ? String(Math.round(inp.cadence)) : '--';
    $('m-hr').textContent = inp.hr ? String(inp.hr) : '--';
    $('m-grade').textContent = `${g.route.gradeAt(g.player.distance).toFixed(1)}%`;
    $('draft').classList.toggle('hidden', g.player.drafting < 0.15);
    $('sim-watts').textContent = `${Math.round(r.sprint ? sprintWatts(r) : r.simWatts)} W`;
    if (settings.debugTools && r.frames % 8 === 0 && !$('debug-panel').classList.contains('hidden')) renderDebug(r, inp);

    if (wk) {
      $('wk-name').textContent = wk.done ? 'Workout complete 🎉' : wk.label;
      $('wk-remaining').textContent = wk.done ? '' : fmtTime(wk.intervalRemaining);
      $('wk-target-label').textContent = aim ? 'Target' : 'Your pace';
      $('wk-target').textContent = aim ? String(aim.rpm ?? aim.watts) : '';
      $('wk-unit').textContent = `${aim ? (aim.rpm ? 'rpm' : 'W') : ''}${r.bias !== 1 ? ` (${Math.round(r.bias * 100)}%)` : ''}`;
      if (now > sayUntil) $('wk-say').textContent = '';
      if (r.frames % 10 === 0) drawWorkoutChart($<HTMLCanvasElement>('wk-chart'), r.workout, settings.ftp, r.time + r.wkSkip);
    }
    if (r.frames % 3 === 0) {
      if (settings.hud.minimap) r.minimap.draw(g);
      if (settings.hud.profile) {
        const elev = g.route.heightAt(g.player.distance);
        r.profile.draw(g.player.distance, units === 'metric' ? `${Math.round(elev)} m` : `${Math.round(elev * 3.281)} ft`);
      }
    }
    if (settings.hud.standings && r.frames % 15 === 0 && r.race) {
      const race = r.race;
      $('standings').innerHTML = race.states
        .map((st, i) => ({ st, place: race.place(i), gap: g.gap(st.rider.distance, g.player.distance) }))
        .sort((a, b) => a.place - b.place)
        .map(({ st, place, gap }) => {
          const right = st.finish !== null ? `🏁 ${fmtTime(st.finish)}` : st.rider.isPlayer ? '' : `${gap > 0 ? '+' : ''}${Math.round(gap)} m`;
          const fx = st.shieldT > 0 ? ' 🫧' : st.stunT > 0 ? ' 💫' : st.boostT > 0 ? ' ⚡' : '';
          return `<div class="${st.rider.isPlayer ? 'me' : ''}"><span>${place}. ${st.rider.name}${fx}</span><span>${right}</span></div>`;
        })
        .join('');
    } else if (settings.hud.standings && r.frames % 15 === 0) {
      $('standings').innerHTML = g
        .standings()
        .map((s) => {
          const gap = s.isPlayer ? '' : `${r.room ? `${Math.round(s.power)} W · ` : ''}${s.gap > 0 ? '+' : ''}${Math.round(s.gap)} m`;
          return `<div class="${s.isPlayer ? 'me' : ''}"><span>${esc(s.name)}</span><span>${gap}</span></div>`;
        })
        .join('');
    }
  } else {
    audio.update(dt, 0, 0, true);
  }
  if (r.noticeUntil && now > r.noticeUntil) {
    $('notice').classList.add('hidden');
    r.noticeUntil = 0;
  }
  g.render();
  if (r.room) {
    r.tags.update(g);
    // Twice a second while moving is plenty: everyone's app fills in between.
    const rolling = !r.paused && g.player.speed > 0.1;
    if (now - r.lastSend > (rolling ? 500 : 3000)) {
      r.lastSend = now;
      r.room.send({ d: g.player.distance, v: r.paused ? 0 : g.player.speed, w: r.paused ? 0 : g.player.power, c: g.player.cadence });
    }
  }

  r.frames++;
  if (now - r.fpsT > 1000) {
    const st = g.stats();
    $('fps').textContent = `${r.frames} fps · ${st.calls} draws · ${st.height}p · ${(st.triangles / 1000).toFixed(0)}k tris`;
    r.frames = 0;
    r.fpsT = now;
  }
}

function updateChase(r: Ride, dt: number) {
  const c = r.chase!;
  const g = r.game;
  // The herd waits while auto-paused (before the first pedal stroke too).
  if (!r.autoPaused || c.phase === 'caught') {
    for (const ev of c.update(dt, g.player, (d) => g.route.gradeAt(d), g.baseParams)) {
      if (ev.type === 'warning') {
        notice(`⚠ The critters are restless… stampede ${ev.wave} incoming!`, 2500, 'chase');
        audio.chaseWarning();
      } else if (ev.type === 'countdown') audio.countdown();
      else if (ev.type === 'start') {
        notice(`RUN! 🏃 Stay ahead for ${CHASE.duration} s`, 2000, 'chase');
        audio.chaseStart();
      } else if (ev.type === 'escaped') {
        notice(`Escaped stampede ${ev.wave}! 🎉`, 3000, 'good');
        audio.escaped();
      } else if (ev.type === 'caught') {
        notice(`Caught by the herd! 🐾`, 0, 'chase');
        audio.caught();
        g.shake = 1;
        r.caughtEnd = 3;
      }
    }
  }
  g.pullbackTarget = c.phase === 'chase' || c.phase === 'caught' ? 1 : 0;
  const steps = g.updatePack(dt, c.packDistance, c.packSpeed, c.packVisible, c.phase === 'caught');
  if (c.packVisible) {
    audio.herd(dt, c.gap, c.packSpeed, c.phase === 'chase');
    for (const l of steps) {
      const { pan, vol } = g.hear(l.at, 45);
      audio.footstep(l.species, pan, vol);
      if (Math.random() < 0.025) audio.critter(l.species, pan, vol * 0.6);
    }
  } else audio.herdGone();

  // HUD bar.
  const gap = c.gap;
  const danger = c.phase === 'chase' && gap < 12;
  const bar = $('chase-bar');
  bar.className = `chase-bar ${c.phase}${danger ? ' danger' : ''}`;
  const t = Math.max(0, Math.ceil(c.timer));
  const esc = c.escaped ? ` · 🏆 ${c.escaped}` : '';
  $('chase-text').textContent =
    c.phase === 'calm'
      ? `🐾 Calm… next stampede in ${fmtTime(t)}${esc}`
      : c.phase === 'warning'
        ? `⚠ Stampede ${c.wave} in ${t}…`
        : c.phase === 'chase'
          ? `RUN! ${t}s left · herd ${Math.max(0, Math.round(gap))} m behind`
          : c.phase === 'escaped'
            ? `Escaped! 🎉 ${c.escaped} so far`
            : 'Caught! 🐾';
  const span = CHASE.headStart * 1.6;
  const frac = c.phase === 'chase' || c.phase === 'caught' ? 1 - Math.min(span, Math.max(0, gap)) / span : 0;
  $('chase-pack').style.left = `calc(13px + (100% - 26px) * ${frac.toFixed(3)})`;

  if (r.caughtEnd > 0) {
    r.caughtEnd -= dt;
    if (r.caughtEnd <= 0) endRide();
  }
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

function raceName(race: Race, i: number) {
  return race.states[i]?.rider.isPlayer ? 'you' : race.states[i]?.rider.name ?? '?';
}

function updateRace(r: Ride, dt: number, now: number) {
  const race = r.race!;
  const g = r.game;
  const me = race.playerIndex;
  handleRaceEvents(r, race.update(dt));
  g.raceProps?.update(now / 1000, [g.player, ...g.bots], g.fx, dt);
  $('race-fx').classList.toggle('boost', race.states[me].boostT > 0);
  const shot = race.shots.find((x) => x.target === me);
  audio.incoming(dt, shot ? g.player.distance - shot.d : null);
  // Passed someone, or been passed (ignoring the shuffle off the start line).
  const place = race.place(me);
  if (race.phase === 'racing' && race.time > 6 && place !== r.place && now - r.placeAt > 1500) {
    if (r.place) {
      audio.overtake(place < r.place);
      const badge = $('race-place');
      badge.classList.remove('up', 'down');
      void badge.offsetWidth; // restart the animation
      badge.classList.add(place < r.place ? 'up' : 'down');
    }
    r.place = place;
    r.placeAt = now;
  }
  if (r.frames % 4 === 0) {
    const st = race.states[me];
    $('race-place').textContent = ordinal(race.place(me));
    $('race-of').textContent = `/${race.states.length}`;
    const left = Math.max(0, race.distance - g.player.distance);
    $('race-left').textContent =
      race.phase === 'countdown'
        ? 'Get ready…'
        : st.finish !== null
          ? `🏁 ${fmtTime(st.finish)}`
          : `${fmtDist(left, settings.units)} ${settings.units === 'metric' ? 'km' : 'mi'} to go`;
    renderItemSlot();
  }
  if (r.raceEnd > 0) {
    r.raceEnd -= dt;
    if (r.raceEnd <= 0) endRide();
  }
}

/** Colour round the edge of the screen for something that happened to the player. */
function screenFx(kind: 'hit' | 'slime' | 'pick' | 'pop') {
  const el = $('race-fx');
  el.classList.remove('hit', 'slime', 'pick', 'pop');
  void el.offsetWidth; // restart the animation
  el.classList.add(kind);
}

function handleRaceEvents(r: Ride, evs: RaceEvent[]) {
  const race = r.race!;
  const me = race.playerIndex;
  const g = r.game;
  const riders = [g.player, ...g.bots];
  const panOf = (i: number) => (riders[i] ? g.hear(riders[i].model.root.position).pan : 0);
  for (const ev of evs) {
    g.raceProps?.onEvent(ev, riders, g.fx);
    switch (ev.type) {
      case 'countdown':
        notice(String(ev.seconds), 900, 'big');
        audio.raceCount();
        break;
      case 'go':
        notice('GO! 🏁', 1200, 'big');
        audio.raceGo();
        break;
      case 'pickup':
        if (ev.who === me) {
          r.rollUntil = performance.now() + RACE.rollT * 1000;
          audio.itemRoll(RACE.rollT);
          screenFx('pick');
          renderItemSlot();
        }
        break;
      case 'use': {
        const item = ITEMS[ev.item];
        if (ev.who === me) {
          if (ev.item === 'boost') audio.boost(RACE.boostT);
          else if (ev.item === 'shot') audio.shoot();
          else if (ev.item === 'shield') audio.shield();
          else audio.splat();
          const tgt = ev.item === 'shot' ? (ev.target !== undefined ? ` → ${raceName(race, ev.target)}` : ' (nobody in range)') : '';
          notice(`${item.icon} ${item.name}!${tgt}`, 1500, 'item');
          if (ev.item === 'boost') r.lastTrainer = -10; // feel it on the trainer now
          renderItemSlot();
        } else if (ev.item === 'shot' && ev.target === me) {
          notice(`${item.icon} ${raceName(race, ev.who)} fired a ${item.name} at you!`, 1800, 'chase');
          audio.shoot(panOf(ev.who));
        }
        break;
      }
      case 'hit': {
        const item = ITEMS[ev.item];
        if (ev.who === me) {
          if (ev.blocked) {
            notice(`🫧 Shield blocked ${ev.by === me ? 'your own' : `${raceName(race, ev.by)}'s`} ${item.name}!`, 2000, 'good');
            audio.blocked();
            screenFx('pop');
          } else {
            const from = ev.by === me ? 'your own' : `${raceName(race, ev.by)}'s`;
            notice(ev.item === 'slick' ? `💫 Slipped in ${from} ${item.name}!` : `💥 Hit by ${from} ${item.name}!`, 2000, 'chase');
            screenFx(ev.item === 'slick' ? 'slime' : 'hit');
            if (ev.item === 'slick') audio.slip(true);
            else audio.hit(true);
            g.shake = ev.item === 'slick' ? 0.5 : 1;
            r.lastTrainer = -10;
          }
        } else if (ev.by === me) {
          const who = raceName(race, ev.who);
          notice(ev.blocked ? `🫧 ${who}'s shield blocked it` : ev.item === 'slick' ? `🟣 ${who} slipped in your puddle!` : `🎯 Your ${item.name} hit ${who}!`, 1800, ev.blocked ? '' : 'good');
          if (ev.blocked) audio.blocked(panOf(ev.who));
          else if (ev.item === 'slick') audio.slip(false, panOf(ev.who));
          else audio.hit(false, panOf(ev.who));
        }
        break;
      }
      case 'finish':
        if (ev.who === me) {
          notice(`🏁 You finished ${ordinal(ev.place)}!`, 0, ev.place === 1 ? 'good big' : 'big');
          audio.finish(ev.place);
          r.raceEnd = 4;
        } else if (race.states[me].finish === null) {
          notice(`🏁 ${raceName(race, ev.who)} finished ${ordinal(ev.place)}`, 1800);
        }
        break;
    }
  }
}

/** Item slot + USE button. */
function renderItemSlot() {
  const r = ride;
  if (!r?.race) return;
  const st = r.race.states[r.race.playerIndex];
  const icon = $('item-icon');
  const btn = $<HTMLButtonElement>('use-btn');
  const now = performance.now();
  if (now < r.rollUntil) {
    const icons = Object.values(ITEMS).map((x) => x.icon);
    icon.textContent = icons[Math.floor(now / 80) % icons.length];
    $('item-slot').className = 'item-slot rolling';
    btn.disabled = true;
    btn.textContent = '…';
    return;
  }
  const item = st.item ? ITEMS[st.item] : null;
  icon.textContent = item ? item.icon : '';
  $('item-slot').className = `item-slot${item ? ' ready' : ''}`;
  $('item-slot').title = item ? `${item.name}: ${item.desc}` : 'Ride through an item box';
  btn.disabled = !item || st.rolling > 0 || r.race.phase === 'countdown';
  btn.innerHTML = item ? `${item.icon}<small>USE</small>` : '<small>no item</small>';
}

function useItem() {
  const r = ride;
  if (!r?.race || r.paused) return;
  handleRaceEvents(r, r.race.use(r.race.playerIndex));
}

function renderDebug(r: Ride, inp: ReturnType<typeof currentInputs>) {
  const g = r.game;
  const rd = r.sim ? null : devices.readings();
  const f = (v: number | undefined, d = 0) => (v === undefined ? '--' : v.toFixed(d));
  const lines = [
    `input   ${r.inputSource}`,
    `used    ${f(inp.power)} W · ${f(inp.cadence)} rpm · HR ${f(inp.hr)}`,
  ];
  if (rd) {
    lines.push(`sensors ${f(rd.power)} W (${rd.powerSource ?? '-'}) · ${f(rd.cadence)} rpm · ${f(rd.speedKmh, 1)} km/h · HR ${f(rd.heartRate)}`);
    lines.push(`devices ${devices.devices.map((d) => `${d.name}:${d.status}`).join(', ') || 'none'} · no data ${r.noDataFor.toFixed(1)} s`);
  }
  lines.push(`rider   ${(g.player.speed * 3.6).toFixed(1)} km/h · ${g.player.distance.toFixed(0)} m · grade ${g.route.gradeAt(g.player.distance).toFixed(1)}%`);
  lines.push(`state   ${r.autoPaused ? 'auto-paused' : 'riding'} · still ${r.stillFor.toFixed(1)} s · draft ${(g.player.drafting * 100).toFixed(0)}%`);
  const c = r.chase;
  if (c) lines.push(`chase   ${c.phase} ${c.timer.toFixed(1)} s · wave ${c.wave} · gap ${c.packVisible ? c.gap.toFixed(1) : '--'} m · herd ${Math.round(c.packPower)} W ${(c.packSpeed * 3.6).toFixed(1)} km/h`);
  if (r.race) {
    const st = r.race.states[r.race.playerIndex];
    lines.push(`race    ${r.race.phase} ${r.race.time.toFixed(1)} s · item ${st.item ?? '-'} · boost ${st.boostT.toFixed(1)} stun ${st.stunT.toFixed(1)} shield ${st.shieldT.toFixed(1)} · shots ${r.race.shots.length} puddles ${r.race.slicks.length}`);
  }
  $('debug-info').textContent = lines.join('\n');
  $('dbg-item').classList.toggle('hidden', !r.race);
  $('dbg-stampede').classList.toggle('hidden', !c || c.phase !== 'calm');
  $('dbg-escape').classList.toggle('hidden', !c || c.phase !== 'chase');
}

function setPaused(p: boolean) {
  if (!ride) return;
  ride.paused = p;
  if (p) {
    renderAwakeStatus();
    renderRiders();
    const s = ride.recorder.summary();
    const imperial = settings.units === 'imperial';
    $('pause-stats').innerHTML = [
      [fmtTime(ride.time), 'time'],
      [`${fmtDist(ride.game.ridden, settings.units)} ${imperial ? 'mi' : 'km'}`, 'distance'],
      [`${s.avgPower} W`, 'avg power'],
    ]
      .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`)
      .join('');
  } else if (panel.isOpen) {
    panel.close();
  }
  $('pause').classList.toggle('hidden', !p || panel.isOpen);
}

function raceStats(r: Ride): string[][] {
  const race = r.race;
  if (!race) return [];
  const st = race.states[race.playerIndex];
  return [
    [st.finish !== null ? fmtTime(st.finish) : 'DNF', 'Race time'],
    [`${st.used}`, 'Items used'],
    [`${st.landed}`, 'Hits landed'],
    [`${st.hitsTaken}`, 'Times hit'],
  ];
}

/** Final order; riders still on course get a projected time. */
function raceResults(race: Race): string {
  const rows = race.states.map((st) => {
    const left = Math.max(0, race.distance - st.rider.distance);
    const t = st.finish ?? (st.rider.isPlayer ? Infinity : race.time + left / Math.max(3, st.rider.speed));
    return { st, t, projected: st.finish === null };
  });
  rows.sort((a, b) => a.t - b.t);
  return `<div class="race-results">${rows
    .map(
      (x, i) =>
        `<div class="${x.st.rider.isPlayer ? 'me' : ''}"><span>${i + 1}. ${x.st.rider.isPlayer ? 'You' : x.st.rider.name}</span><span>${
          x.t === Infinity ? 'DNF' : `${x.projected ? '~' : ''}${fmtTime(x.t)}`
        }</span></div>`,
    )
    .join('')}</div>`;
}

/** Credits for the ride that just ended: bank them and itemise them on the summary. */
function payOut(r: Ride, s: ReturnType<Recorder['summary']>) {
  const race = r.race;
  const me = race?.states[race.playerIndex];
  const critters = r.game.world.critters;
  const e = earnings({
    ride: s,
    sensorShare: r.rideS > 0 ? r.sensorS / r.rideS : 0,
    cheated: r.cheated,
    skippedM: r.skippedM,
    race: race && me ? { place: me.finish !== null ? race.place(race.playerIndex) : null, distanceM: race.distance, level: settings.raceLevel, hits: me.landed } : undefined,
    chase: r.chase ? { escaped: r.chase.escaped, level: settings.chaseLevel } : undefined,
    critters: critters ? { befriended: critters.befriended, total: critters.total } : undefined,
    workoutDone: r.workout.intervals.length > 0 && workoutStateAt(r.workout, r.time + r.wkSkip, settings.ftp).done && r.time > (r.workout.intervals.some((i) => i.effort === 'ramp') ? 600 : workoutDuration(r.workout) * 0.8),
  });
  const before = garage.credits;
  deposit(garage, e.total);
  saveGarage(garage);
  const el = $('summary-credits');
  if (!e.total) {
    el.innerHTML = '';
    return;
  }
  const treat = SHOP.filter((i) => !garage.owned.includes(i.id) && i.price > before && i.price <= garage.credits).pop();
  const notes = [
    treat ? `You can now afford the ${treat.name}.` : '',
    e.reduced ? 'Simulated power earns a quarter; ride with sensors for full credits.' : '',
    r.cheated ? 'Debug shortcuts were used, so no game bonuses.' : '',
  ].filter(Boolean);
  el.innerHTML = `<div class="total"><svg class="cog"><use href="#cog" /></svg>+${fmtCredits(e.total)}<small>${fmtCredits(garage.credits)} in the bank</small></div><ul>${e.lines
    .map((l) => `<li><span>${l.label}</span><span>+${fmtCredits(l.credits)}</span></li>`)
    .join('')}</ul>${notes.length ? `<p>${notes.join(' ')}</p>` : ''}`;
}

function endRide() {
  if (!ride) return;
  if (panel.isOpen) panel.close();
  cancelAnimationFrame(ride.raf);
  audio.update(0, 0, 0, true);
  const s = ride.recorder.summary();
  finishCoach(ride, s);
  if (s.durationS > 10) saveToHistory(s);
  const imperial = settings.units === 'imperial';
  $('summary-stats').innerHTML = [
    [fmtTime(s.durationS), 'Time'],
    [`${fmtDist(s.distanceM, settings.units)} ${imperial ? 'mi' : 'km'}`, 'Distance'],
    [`${s.avgPower} W`, 'Avg power'],
    [`${s.normalizedPower} W`, 'Normalized power'],
    [`${s.maxPower} W`, 'Max power'],
    [s.avgHr ? `${s.avgHr} bpm` : '--', 'Avg HR'],
    [imperial ? `${Math.round(s.elevationGainM * 3.281)} ft` : `${s.elevationGainM} m`, 'Elevation'],
    [`${s.kj} kJ`, 'Work'],
    ...(ride.game.world.critters ? [[`${ride.game.world.critters.befriended}/${ride.game.world.critters.total}`, 'Creatures befriended']] : []),
    ...(ride.chase ? [[`${ride.chase.escaped}`, 'Stampedes escaped']] : []),
    ...raceStats(ride),
  ]
    .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`)
    .join('');
  const c = ride.chase;
  const race = ride.race;
  const myFinish = race ? race.states[race.playerIndex].finish : null;
  $('summary-extra').innerHTML = race ? raceResults(race) : '';
  $('summary-title').textContent = race
    ? myFinish !== null
      ? `🏁 You finished ${ordinal(race.place(race.playerIndex))} of ${race.states.length}`
      : 'Race abandoned'
    : !c
    ? 'Ride complete'
    : c.phase === 'caught'
      ? `Caught by stampede ${c.wave}! 🐾`
      : `Critter Chase: ${c.escaped} escaped 🏆`;
  payOut(ride, s);
  $('pause').classList.add('hidden');
  $('notice').classList.add('hidden');
  $('chase-bar').classList.add('hidden');
  $('race-box').classList.add('hidden');
  $('use-btn').classList.add('hidden');
  $('summary').classList.remove('hidden');
  const rec = ride.recorder;
  $('export-btn').onclick = () => {
    const name = `poly-pedal-${rec.startedAt.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.tcx`;
    download(name, rec.toTcx());
  };
  // The last frame of the ride, for the share card. Must run straight after render().
  let scene: HTMLCanvasElement | null = null;
  try {
    ride.game.render();
    scene = snapshot(ride.game.canvas);
  } catch {
    scene = null;
  }
  const headline = ($('summary-title').textContent ?? '').replace(/[^\p{L}\p{N}\s:!,.'-]/gu, '').trim();
  sharePanel.setRide(
    {
      samples: rec.samples,
      startedAt: rec.startedAt,
      route: ride.game.route.def.name,
      headline: headline === 'Ride complete' ? '' : headline,
      units: settings.units,
      elevationGainM: s.elevationGainM,
      kj: s.kj,
      sim: ride.rideS > 0 ? ride.sensorS / ride.rideS < 0.5 : ride.sim,
      locale: navigator.language,
    },
    scene,
  );
  $('share-btn').classList.toggle('hidden', s.durationS < 10);
  $('share-btn').onclick = () => void sharePanel.open();
  void ride.room?.leave();
  $('tags').replaceChildren();
  ride.game.dispose();
  ride = null;
  account.touch(300);
  updateAwake();
  audio.hush();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
}

/** Pause menu: the others in this ride, to befriend or to hide. */
function renderRiders() {
  const box = $('pause-riders');
  const room = ride?.room;
  const social = friendsUI.social;
  box.classList.toggle('hidden', !room?.peers.size);
  box.replaceChildren();
  if (!room || !social) return;
  for (const p of room.peers.values()) {
    const row = document.createElement('div');
    row.className = 'friend';
    row.innerHTML = `<b>${esc(p.name)}</b>`;
    if (!social.friends.some((f) => f.uid === p.uid)) {
      const add = document.createElement('button');
      add.className = 'btn small';
      add.textContent = asked.has(p.uid) ? 'Request sent' : 'Add friend';
      add.disabled = asked.has(p.uid);
      add.onclick = async () => {
        add.disabled = true;
        try {
          const r = await social.ask(p.uid);
          asked.add(p.uid);
          add.textContent = r === 'sent' ? 'Request sent' : 'You are friends';
        } catch {
          add.textContent = 'Try again';
          add.disabled = false;
        }
      };
      const hide = document.createElement('button');
      hide.className = 'btn small';
      hide.textContent = 'Hide';
      hide.title = 'Never see this rider again on this device';
      hide.onclick = () => {
        if (confirm(`Hide ${p.name}? You will not see this rider again, on this device.`)) room.hide(p.uid);
      };
      row.append(add, hide);
    }
    box.append(row);
  }
}
const asked = new Set<string>();

$('invite-btn').onclick = async () => {
  if (ride?.room) $('invite-btn').textContent = (await share(inviteText, rideUrl(ride.room.id))) || '👥 Invite friends';
};
$('menu-btn').onclick = () => openMenu();
$('garage-btn').onclick = () => openMenu('garage');
$('again-btn').onclick = () => {
  $('summary').classList.add('hidden');
  startRide(lastSession ? { coach: lastSession } : {});
};
$('pause-btn').onclick = () => setPaused(!ride?.paused);
$('resume-btn').onclick = () => setPaused(false);
$('pause-settings-btn').onclick = () => openSettings('game');
$('pause-help-btn').onclick = () => showInfo('help');
$('pause-sensors-btn').onclick = () => openSettings('sensors');
$('pause-end-btn').onclick = () => {
  if (confirm('End ride?')) endRide();
};
$('end-btn').onclick = () => {
  if (confirm('End ride?')) endRide();
};
$('cam-btn').onclick = cycleCamera;
/** Tap to step, hold to keep stepping. */
function holdRepeat(id: string, step: number) {
  const btn = $(id);
  let timer = 0;
  const bump = () => ride && (ride.simWatts = Math.max(0, Math.min(1500, ride.simWatts + step)));
  const stop = () => {
    clearTimeout(timer);
    clearInterval(timer);
    timer = 0;
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    bump();
    stop();
    timer = window.setTimeout(() => (timer = window.setInterval(bump, 110)), 400);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
}
holdRepeat('sim-up', 25);
holdRepeat('sim-down', -25);
function setSprint(on: boolean) {
  if (!ride) return;
  ride.sprint = on;
  $('sim-sprint').classList.toggle('held', on);
}
$('sim-sprint').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  setSprint(true);
});
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('sim-sprint').addEventListener(ev, () => setSprint(false));
$('debug-btn').onclick = () => {
  $('debug-panel').classList.toggle('hidden');
};
$('dbg-manual').onclick = () => {
  if (!ride || ride.sim) return;
  ride.forceManual = !ride.forceManual;
  updateControls();
};
$('dbg-skip').onclick = () => {
  if (!ride) return;
  ride.game.player.distance += 500;
  ride.skippedM += 500;
  ride.cheated = true;
};
$('dbg-stampede').onclick = () => {
  const c = ride?.chase;
  if (ride && c?.phase === 'calm') {
    c.timer = 0.01;
    ride.cheated = true;
  }
};
let dbgItemIdx = 0;
$('dbg-item').onclick = () => {
  const r = ride;
  if (!r?.race) return;
  r.cheated = true;
  const st = r.race.states[r.race.playerIndex];
  st.item = (['boost', 'shot', 'shield', 'slick'] as const)[dbgItemIdx++ % 4];
  st.rolling = 0;
  renderItemSlot();
};
$('use-btn').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  useItem();
});
$('item-slot').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  useItem();
});
$('dbg-escape').onclick = () => {
  const c = ride?.chase;
  if (ride && c?.phase === 'chase') {
    c.timer = 0.01;
    ride.cheated = true;
  }
};

function cycleCamera() {
  if (!ride) return;
  const g = ride.game;
  g.cameraMode = CAMERA_MODES[(CAMERA_MODES.indexOf(g.cameraMode) + 1) % CAMERA_MODES.length];
}

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
  if (e.key === 'Escape') {
    if (accountUI.isOpen) accountUI.close();
    else if (info.isOpen) info.close();
    else if (panel.isOpen) panel.close();
    else if (ride) setPaused(!ride.paused);
    return;
  }
  if (!ride || panel.isOpen || info.isOpen) return;
  if (e.key === 'ArrowUp') ride.simWatts = Math.min(1500, ride.simWatts + (e.shiftKey ? 50 : 10));
  else if (e.key === 'ArrowDown') ride.simWatts = Math.max(0, ride.simWatts - (e.shiftKey ? 50 : 10));
  else if (e.key === 'c' || e.key === 'C') cycleCamera();
  else if (e.key === 's' || e.key === 'S') setSprint(true);
  else if (e.key === 'f' || e.key === 'F' || e.key === 'Enter') useItem();
  else if (e.key === ' ') {
    setPaused(!ride.paused);
    e.preventDefault();
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === 's' || e.key === 'S') setSprint(false);
});
window.addEventListener('resize', () => ride?.game.resize());
document.addEventListener('visibilitychange', async () => {
  void title?.then((t) => (document.visibilityState === 'hidden' ? t?.stop() : splashOver && t?.start(1)));
  if (!$('menu').classList.contains('hidden')) {
    if (document.visibilityState === 'hidden') stage.stop();
    else startStage();
  }
  if (document.visibilityState === 'hidden') {
    if (!ride && !starting) friendsUI.social?.pause();
    audio.suspend();
    return;
  }
  friendsUI.social?.resume();
  if (ride) audio.unlock();
  else account.touch(500);
  // KeepAwake re-acquires the screen wake lock by itself on return.
});

// ------------------------------------------------------------- offline ----
updates.start();

initMenu();
let splashOver = false;
const film = playSplash(settings.audio.muted ? 0 : settings.audio.master).then(() => void (splashOver = true));
openTitle(0, film);
account.start();
if (settings.video.ultra) void syncUltra();
updateAwake();
