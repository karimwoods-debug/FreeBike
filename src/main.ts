import './style.css';
import { DeviceManager } from './ble/devices';
import { Game, CAMERA_MODES } from './game';
import { Route, ROUTES } from './world/route';
import { loadSettings, saveSettings, Settings, SPEED_RESPONSE } from './settings';
import { WORKOUTS, Workout, workoutDuration, workoutStateAt } from './workouts';
import { Recorder, download, loadHistory, saveToHistory } from './recorder';
import { Minimap, Profile, drawWorkoutChart, fmtDist, fmtSpeed, fmtTime } from './ui/hud';
import { AudioEngine } from './audio';
import { KeepAwake } from './keep-awake';
import { isRiding } from './sim/virtual-power';
import { Chase, CHASE, CHASE_LEVELS, type ChaseLevel } from './sim/chase';
import { SettingsPanel, type Tab } from './ui/settings-panel';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const settings: Settings = loadSettings();
const devices = new DeviceManager();
devices.setConfig(settings.sensors);
const audio = new AudioEngine(settings.audio);
const awake = new KeepAwake();
const updateAwake = () => awake.set(settings.keepScreenOn === 'always' || (settings.keepScreenOn === 'ride' && !!ride));
awake.onChange(renderAwakeStatus);
let selectedRoute = 0;
let selectedWorkout: Workout = WORKOUTS[0];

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
function applySettings(s: Settings) {
  saveSettings(s);
  devices.setConfig(s.sensors);
  audio.apply(s.audio);
  updateAwake();
  applyHud();
  if (ride) {
    ride.game.params = { ...ride.game.params, riderKg: s.riderKg, bikeKg: s.bikeKg };
    ride.game.inertia = SPEED_RESPONSE[s.speedResponse];
    ride.game.applyVideo(s.video);
    $('m-dist-u').textContent = s.units === 'metric' ? 'km' : 'mi';
    $('m-speed-u').textContent = s.units === 'metric' ? 'km/h' : 'mph';
  } else {
    renderChoices();
    renderHistory();
  }
}

const panel = new SettingsPanel(settings, devices, audio, applySettings, pairFlow);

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

function renderDevices() {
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

function renderChoices() {
  const rl = $('route-list');
  rl.innerHTML = '';
  ROUTES.forEach((def, i) => {
    const r = new Route(def);
    const b = document.createElement('button');
    b.className = `choice${i === selectedRoute ? ' selected' : ''}`;
    const dist = settings.units === 'metric' ? `${(r.length / 1000).toFixed(1)} km` : `${(r.length / 1609.344).toFixed(1)} mi`;
    const asc = settings.units === 'metric' ? `${Math.round(r.totalAscent())} m` : `${Math.round(r.totalAscent() * 3.281)} ft`;
    b.innerHTML = `<b>${def.name}${def.theme === 'critter' ? ' 🐾' : ''}</b><small>${dist} lap · ${asc} climbing${def.description ? ` · ${def.description}` : ''}</small>`;
    b.onclick = () => {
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

const isChaseSelected = () => ROUTES[selectedRoute].theme === 'critter' && settings.critterMode === 'chase';

/** Play-mode picker, shown for creature routes. */
function renderModes() {
  const critter = ROUTES[selectedRoute].theme === 'critter';
  $('mode-box').classList.toggle('hidden', !critter);
  const chase = isChaseSelected();
  $('workout-card').classList.toggle('off', chase);
  $('workout-off').classList.toggle('hidden', !chase);
  if (!critter) return;
  const ml = $('mode-list');
  ml.innerHTML = '';
  const modes = [
    { id: 'explore', name: '🐾 Explore', desc: 'Ride at your own pace and befriend the creatures.' },
    { id: 'chase', name: '🏃 Critter Chase', desc: 'Every minute or so a stampede chases you. Stay ahead until it gives up, or get caught!' },
  ] as const;
  for (const m of modes) {
    const b = document.createElement('button');
    b.className = `choice${settings.critterMode === m.id ? ' selected' : ''}`;
    b.innerHTML = `<b>${m.name}</b><small>${m.desc}</small>`;
    b.onclick = () => {
      settings.critterMode = m.id;
      saveSettings(settings);
      renderChoices();
    };
    ml.appendChild(b);
  }
  const lv = $('chase-level');
  lv.classList.toggle('hidden', !chase);
  lv.innerHTML = '<span>Difficulty</span>';
  for (const [id, L] of Object.entries(CHASE_LEVELS) as [ChaseLevel, (typeof CHASE_LEVELS)[ChaseLevel]][]) {
    const b = document.createElement('button');
    b.className = settings.chaseLevel === id ? 'selected' : '';
    b.textContent = L.label;
    b.title = `Herd starts at ${Math.round(L.start * 100)}% of your FTP and gets faster each wave`;
    b.onclick = () => {
      settings.chaseLevel = id;
      saveSettings(settings);
      renderModes();
    };
    lv.appendChild(b);
  }
}

function renderHistory() {
  const h = loadHistory();
  const el = $('history');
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
  $('menu-settings-btn').onclick = () => openSettings('game');
  devices.onChange(renderDevices);
  setInterval(() => {
    if (!$('menu').classList.contains('hidden')) renderDevices();
  }, 700);
  renderDevices();
  renderChoices();
  renderHistory();
  applyHud();
  $('start-btn').onclick = startRide;
}

// ---------------------------------------------------------------- ride ----

interface Ride {
  game: Game;
  recorder: Recorder;
  workout: Workout;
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

async function startRide() {
  audio.unlock();
  const sim = $<HTMLInputElement>('sim-toggle').checked || devices.devices.length === 0;
  const canEstimate = settings.sensors.virtualPower && (devices.hasCapability('cadence') || devices.hasCapability('speed'));
  if (!sim && !devices.hasCapability('power') && !canEstimate) {
    const msg = settings.sensors.virtualPower
      ? 'No trainer, power meter or speed/cadence sensor is connected, so your rider will not move. Ride anyway?'
      : 'No trainer or power meter is connected and Virtual power is off (Settings → Sensors), so your rider will not move. Ride anyway?';
    if (!confirm(msg)) return;
  }
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('start-btn').textContent = 'Loading world…';
  // Give the browser a frame to paint before world generation.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  const route = new Route(ROUTES[selectedRoute]);
  const chaseMode = isChaseSelected();
  const game = new Game($<HTMLCanvasElement>('scene'), route, settings.video, {
    jersey: settings.jersey,
    botCount: settings.botCount,
    riderKg: settings.riderKg,
  });
  game.params = { ...game.params, riderKg: settings.riderKg, bikeKg: settings.bikeKg };
  game.inertia = SPEED_RESPONSE[settings.speedResponse];

  ride = {
    game,
    recorder: new Recorder(),
    workout: chaseMode ? WORKOUTS[0] : selectedWorkout,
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
    lap: 0,
    raf: 0,
    lastFrame: 0,
    noticeUntil: 0,
    frames: 0,
    fpsT: performance.now(),
    wkIndex: -1,
    wkBeep: -1,
    chase: chaseMode ? new Chase(settings.chaseLevel, settings.ftp) : null,
    caughtEnd: 0,
  };
  if (chaseMode) game.addChasePack();
  $('chase-bar').classList.toggle('hidden', !chaseMode);
  $('sim-controls').classList.toggle('hidden', !sim);
  const critters = game.world.critters;
  $('critter-badge').classList.toggle('hidden', !critters);
  $('critter-count').textContent = '0';
  $('critter-total').textContent = String(critters?.total ?? 0);
  $('workout-box').classList.toggle('hidden', !ride.workout.intervals.length);
  $('m-dist-u').textContent = settings.units === 'metric' ? 'km' : 'mi';
  $('m-speed-u').textContent = settings.units === 'metric' ? 'km/h' : 'mph';
  $('start-btn').textContent = 'Start ride ▶';
  applyHud();
  updateAwake();
  try {
    await document.documentElement.requestFullscreen?.();
  } catch {
    /* user may deny */
  }
  game.resize();
  notice(chaseMode ? `${route.def.name} · Critter Chase (${CHASE_LEVELS[settings.chaseLevel].label})` : route.def.name, 2500);
  let last = performance.now();
  const loop = (now: number) => {
    if (!ride) return;
    ride.raf = requestAnimationFrame(loop);
    // Optional frame-rate cap (saves battery / heat on phones).
    const cap = settings.video.fpsCap;
    if (cap && now - ride.lastFrame < 1000 / cap - 2) return;
    ride.lastFrame = now;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    tick(dt, now);
  };
  ride.raf = requestAnimationFrame(loop);
}

function currentInputs(r: Ride, target: number | null) {
  if (r.sim) {
    if (target !== null) r.simWatts = target; // simulated ERG
    const power = Math.max(0, r.simWatts + (r.simWatts > 0 ? Math.sin(r.time * 1.3) * 4 : 0));
    r.simHr += (Math.min(192, 60 + power * 0.42) - r.simHr) * 0.01;
    return {
      power,
      cadence: power > 0 ? 86 + Math.sin(r.time * 0.4) * 4 : 0,
      hr: Math.round(r.simHr) as number | undefined,
      wheelKmh: undefined as number | undefined,
      estimated: false,
    };
  }
  const rd = devices.readings();
  return {
    power: rd.power ?? 0,
    cadence: rd.cadence ?? 0,
    hr: rd.heartRate,
    wheelKmh: rd.speedKmh,
    estimated: rd.powerSource === 'speed' || rd.powerSource === 'cadence',
  };
}

function tick(dt: number, now: number) {
  const r = ride!;
  const g = r.game;
  const units = settings.units;
  const wk = r.workout.intervals.length ? workoutStateAt(r.workout, r.time, settings.ftp) : null;
  const target = wk && !wk.done ? wk.target : null;

  if (!r.paused) {
    const inp = currentInputs(r, target);
    g.update(dt, inp.power, inp.cadence, r.time + dt);

    // Auto-pause: clock and recording stop while stopped and not pedalling.
    // Any sign of riding counts: power, cadence, a turning wheel sensor or
    // virtual speed (so cadence/speed-only setups never get stuck paused).
    const still = !isRiding({ ...inp, virtualSpeed: g.player.speed });
    r.stillFor = still ? r.stillFor + dt : 0;
    const wasAuto = r.autoPaused;
    // During a stampede the clock never stops: stopping means getting caught.
    const chaseOn = !!r.chase?.active;
    r.autoPaused = settings.autoPause && !chaseOn && still && (r.stillFor > 2 || r.time === 0);
    if (r.autoPaused && !wasAuto) {
      const noPower = !r.sim && !devices.hasCapability('power') && !settings.sensors.virtualPower;
      notice(noPower ? 'Auto-paused · no power source (enable Virtual power in Sensors)' : 'Auto-paused · start pedalling', 0);
    }
    if (!r.autoPaused && wasAuto) $('notice').classList.add('hidden');

    if (!r.autoPaused) r.time += dt;

    // Trainer control once per second: ERG for workouts, SIM (grade) otherwise.
    if (!r.sim && r.time - r.lastTrainer >= 1) {
      r.lastTrainer = r.time;
      if (target !== null) devices.setTargetPower(target);
      else devices.setGrade(g.route.gradeAt(g.player.distance) * settings.trainerDifficulty);
    }

    // 1 Hz recording.
    if (!r.autoPaused && r.time - r.lastSample >= 1) {
      r.lastSample += 1;
      r.powerHist.push(inp.power);
      r.recorder.add({
        t: Math.round(r.time),
        power: Math.round(inp.power),
        cadence: inp.cadence ? Math.round(inp.cadence) : undefined,
        hr: inp.hr,
        speed: g.player.speed,
        distance: g.player.distance,
        altitude: g.route.heightAt(g.player.distance),
      });
    }

    if (r.chase) {
      updateChase(r, dt);
      if (!ride) return; // caught: the ride just ended
    }

    // Creatures befriended this frame.
    for (const ev of g.events.splice(0)) {
      $('critter-count').textContent = String(ev.count);
      notice(ev.count === ev.total ? `You befriended every creature! 🎉` : `You befriended ${/^[aeiou]/i.test(ev.name) ? 'an' : 'a'} ${ev.name}! (${ev.count}/${ev.total})`, 2500, 'friend');
      audio.befriend();
    }

    const lap = Math.floor(g.player.distance / g.route.length);
    if (lap > r.lap) {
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
    audio.update(dt, g.player.speed, inp.cadence, false);

    // ---- HUD ----
    const n = Math.max(1, settings.powerSmoothing);
    const pw = n === 1 ? [inp.power] : [...r.powerHist.slice(-(n - 1)), inp.power];
    const pAvg = pw.reduce((a, b) => a + b, 0) / pw.length;
    const avg = r.powerHist.length ? r.powerHist.reduce((a, b) => a + b, 0) / r.powerHist.length : 0;
    $('m-time').textContent = fmtTime(r.time);
    $('m-dist').textContent = fmtDist(g.player.distance, units);
    $('m-speed').textContent = fmtSpeed(g.player.speed, units);
    $('m-power').textContent = String(Math.round(pAvg));
    $('m-avg').textContent = `${inp.estimated ? '(est.) ' : ''}· avg ${Math.round(avg)}`;
    $('m-cad').textContent = inp.cadence ? String(Math.round(inp.cadence)) : '--';
    $('m-hr').textContent = inp.hr ? String(inp.hr) : '--';
    $('m-grade').textContent = `${g.route.gradeAt(g.player.distance).toFixed(1)}%`;
    $('draft').classList.toggle('hidden', g.player.drafting < 0.15);
    if (r.sim) $('sim-watts').textContent = `${Math.round(r.simWatts)} W`;

    if (wk) {
      $('wk-name').textContent = wk.done ? 'Workout complete 🎉' : wk.label;
      $('wk-remaining').textContent = wk.done ? '' : fmtTime(wk.intervalRemaining);
      $('wk-target').textContent = target !== null ? String(target) : '--';
      if (r.frames % 10 === 0) drawWorkoutChart($<HTMLCanvasElement>('wk-chart'), r.workout, settings.ftp, r.time);
    }
    if (r.frames % 3 === 0) {
      if (settings.hud.minimap) r.minimap.draw(g);
      if (settings.hud.profile) {
        const elev = g.route.heightAt(g.player.distance);
        r.profile.draw(g.player.distance, units === 'metric' ? `${Math.round(elev)} m` : `${Math.round(elev * 3.281)} ft`);
      }
    }
    if (settings.hud.standings && r.frames % 15 === 0) {
      $('standings').innerHTML = g
        .standings()
        .map((s) => {
          const gap = s.isPlayer ? '' : `${s.gap > 0 ? '+' : ''}${Math.round(s.gap)} m`;
          return `<div class="${s.isPlayer ? 'me' : ''}"><span>${s.name}</span><span>${gap}</span></div>`;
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

  r.frames++;
  if (now - r.fpsT > 1000) {
    const st = g.stats();
    $('fps').textContent = `${r.frames} fps · ${st.calls} draws · ${(st.triangles / 1000).toFixed(0)}k tris`;
    r.frames = 0;
    r.fpsT = now;
  }
}

function updateChase(r: Ride, dt: number) {
  const c = r.chase!;
  const g = r.game;
  // The herd waits while auto-paused (before the first pedal stroke too).
  if (!r.autoPaused || c.phase === 'caught') {
    for (const ev of c.update(dt, g.player, (d) => g.route.gradeAt(d), g.params)) {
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
        r.caughtEnd = 3;
      }
    }
  }
  g.pullbackTarget = c.phase === 'chase' || c.phase === 'caught' ? 1 : 0;
  g.pack?.update(dt, c.packDistance, c.packSpeed, c.packVisible);
  if (c.packVisible) audio.packSteps(dt, c.gap, c.packSpeed);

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

function setPaused(p: boolean) {
  if (!ride) return;
  ride.paused = p;
  if (p) {
    renderAwakeStatus();
    const s = ride.recorder.summary();
    const imperial = settings.units === 'imperial';
    $('pause-stats').innerHTML = [
      [fmtTime(ride.time), 'time'],
      [`${fmtDist(ride.game.player.distance, settings.units)} ${imperial ? 'mi' : 'km'}`, 'distance'],
      [`${s.avgPower} W`, 'avg power'],
    ]
      .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`)
      .join('');
  } else if (panel.isOpen) {
    panel.close();
  }
  $('pause').classList.toggle('hidden', !p || panel.isOpen);
}

function endRide() {
  if (!ride) return;
  if (panel.isOpen) panel.close();
  cancelAnimationFrame(ride.raf);
  audio.update(0, 0, 0, true);
  const s = ride.recorder.summary();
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
  ]
    .map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`)
    .join('');
  const c = ride.chase;
  $('summary-title').textContent = !c
    ? 'Ride complete'
    : c.phase === 'caught'
      ? `Caught by stampede ${c.wave}! 🐾`
      : `Critter Chase: ${c.escaped} escaped 🏆`;
  $('pause').classList.add('hidden');
  $('notice').classList.add('hidden');
  $('chase-bar').classList.add('hidden');
  $('summary').classList.remove('hidden');
  const rec = ride.recorder;
  $('export-btn').onclick = () => {
    const name = `freebike-${rec.startedAt.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.tcx`;
    download(name, rec.toTcx());
  };
  ride.game.dispose();
  ride = null;
  updateAwake();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
}

$('menu-btn').onclick = () => {
  $('summary').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menu').classList.remove('hidden');
  renderHistory();
};
$('again-btn').onclick = () => {
  $('summary').classList.add('hidden');
  startRide();
};
$('pause-btn').onclick = () => setPaused(!ride?.paused);
$('resume-btn').onclick = () => setPaused(false);
$('pause-settings-btn').onclick = () => openSettings('game');
$('pause-sensors-btn').onclick = () => openSettings('sensors');
$('pause-end-btn').onclick = () => {
  if (confirm('End ride?')) endRide();
};
$('end-btn').onclick = () => {
  if (confirm('End ride?')) endRide();
};
$('cam-btn').onclick = cycleCamera;
$('sim-up').onclick = () => ride && (ride.simWatts = Math.min(1500, ride.simWatts + 25));
$('sim-down').onclick = () => ride && (ride.simWatts = Math.max(0, ride.simWatts - 25));

function cycleCamera() {
  if (!ride) return;
  const g = ride.game;
  g.cameraMode = CAMERA_MODES[(CAMERA_MODES.indexOf(g.cameraMode) + 1) % CAMERA_MODES.length];
}

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
  if (e.key === 'Escape') {
    if (panel.isOpen) panel.close();
    else if (ride) setPaused(!ride.paused);
    return;
  }
  if (!ride || panel.isOpen) return;
  if (e.key === 'ArrowUp') ride.simWatts = Math.min(1500, ride.simWatts + (e.shiftKey ? 50 : 10));
  else if (e.key === 'ArrowDown') ride.simWatts = Math.max(0, ride.simWatts - (e.shiftKey ? 50 : 10));
  else if (e.key === 'c' || e.key === 'C') cycleCamera();
  else if (e.key === ' ') {
    setPaused(!ride.paused);
    e.preventDefault();
  }
});
window.addEventListener('resize', () => ride?.game.resize());
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') {
    audio.suspend();
    return;
  }
  if (ride) audio.unlock();
  // KeepAwake re-acquires the screen wake lock by itself on return.
});

// ------------------------------------------------------------- offline ----
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW registration failed', e));
  });
}

initMenu();
updateAwake();
