import { skipNextSplash } from './splash';
import { BUILT, COMMIT, VERSION, type Updates } from '../version';

export type InfoTab = 'help' | 'about';

const REPO = 'https://github.com/karimwoods-debug/FreeBike';
const link = (url: string, text: string) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
const topic = (title: string, body: string) => `<details name="help"><summary>${title}</summary><div>${body}</div></details>`;

const HELP = `
<section class="set-section"><h3>Your first ride</h3><ol>
  <li>Wake your sensor by turning the pedals, then tap <b>Sensors</b> and <b>+ Pair sensor</b>.</li>
  <li>Tap <b>Ride</b> and choose a route and a play mode.</li>
  <li>Tap <b>Start ride</b> and pedal.</li>
</ol><p>No sensor yet? Turn on <b>Use the simulator</b> under Sensors and ride with the on-screen buttons.</p></section>
<section class="set-section"><h3>Topics</h3>
${topic('My sensor does not show up', `<ul>
  <li>Turn on Bluetooth. On older Android phones, turn on Location as well.</li>
  <li>Pedal for a few seconds: most sensors sleep when still.</li>
  <li>Close other cycling apps. Many sensors talk to only one app at a time.</li>
  <li>Use Chrome on Android, or Chrome or Edge on a computer. On iPhone and iPad, use the Bluefy browser.</li>
  <li>If it connects but shows no numbers, open <b>Sensors</b>, then <b>Details &amp; calibration</b> to see what it sends.</li></ul>`)}
${topic('I only have a cadence sensor', `<p>That works. Poly Pedal estimates your power from how fast you pedal, and marks it <b>(est.)</b>. It cannot feel your gear or resistance, so keep those the same from ride to ride.</p>
  <p>If the estimate feels too high or low, change <b>Cadence-only effort</b> in Settings → Sensors.</p>`)}
${topic('Heart rate', `<p>Optional. Pair a chest strap or armband like any other sensor. Some watches can also send heart rate over Bluetooth, if they have a heart-rate broadcast setting.</p>`)}
${topic('Buttons during a ride', `<ul>
  <li>🎥 changes the camera, ❚❚ pauses and ■ ends the ride.</li>
  <li>With auto-pause on, the clock stops when you stop, and starts again when you pedal.</li>
  <li>If your sensors go quiet, on-screen power buttons appear until they are back.</li>
  <li>Keyboard: Space pauses, C changes the camera, F uses an item, ↑ and ↓ change on-screen power, S sprints.</li></ul>`)}
${topic('Play modes', `<ul>
  <li><b>Free ride</b>: your own pace, with pacer bots or a workout.</li>
  <li><b>Ride with friends</b>: friends join you on the road. Needs an account and internet.</li>
  <li><b>Open ride</b>: ride with anyone on the same road. Needs an account and internet.</li>
  <li><b>Item Race</b>: race the bots. Ride through the crystals to get an item, then tap <b>USE</b>.</li>
  <li><b>Critter Chase</b>: only in Critter Valley. Stay ahead of the stampede.</li></ul>`)}
${topic('The coach', `<p>Open <b>Coach</b>, choose a goal and how often you want to ride, and follow the plan. It starts with a fitness test, which sets the level for every session after it.</p>
  <p>Too hard or too easy? Tap <b>Easier</b> or <b>Harder</b> during the session. You can turn the voice off in Settings → Audio.</p>`)}
${topic('Credits and the Garage', `<p>Every ride earns credits for distance, climbing and work, with bonuses in the games. Spend them on bikes and gear in the Garage. On-screen power earns a quarter.</p>`)}
${topic('It runs slowly or gets hot', `<p>In Settings → Video, choose the <b>Smooth</b> or <b>Low</b> preset. <b>Ultra</b> is for newer phones and downloads about 11 MB once.</p>`)}
${topic('Install it and ride offline', `<p>In Chrome, open the ⋮ menu and choose <b>Add to Home screen</b> or <b>Install app</b>. After the first start, riding works without internet. Only accounts, friends and open rides need it.</p>`)}
${topic('Save and share my rides', `<p>Rides are kept in <b>History</b>. At the end of a ride, tap <b>Export .TCX</b> for a file that Strava, Garmin Connect and others can read.</p>
  <p>Clearing the browser's data deletes what is on the phone. Sign in to keep a copy online.</p>`)}
</section>
<p class="hint">Indoor training is hard work. Stop if you feel dizzy, unwell or in pain, and ask a doctor before hard training if you have a health condition.</p>`;

const ABOUT = `
<div class="about-head"><img src="icon.svg" alt="" width="64" height="64" /><div><b class="logo">Poly<span>Pedal</span></b><p>Version ${VERSION}</p><small>Built ${BUILT} · ${COMMIT}</small></div></div>
<div class="row"><button id="update-btn" class="btn">Check for updates</button><span id="update-msg" role="status"></span></div>
<section class="set-section"><h3>What it is</h3><p>An indoor cycling game for your own bike and Bluetooth sensors. It is light enough for ordinary phones and works offline.</p></section>
<section class="set-section"><h3>Developed by</h3><p><b>True Dawn Interactive</b><br />Website: ${link('https://truedawn.web.id/', 'truedawn.web.id')}<br />Email: <a href="mailto:karim@truedawn.web.id">karim@truedawn.web.id</a></p></section>
<section class="set-section"><h3>Your data</h3><p>Without an account, your rides and settings stay on this device. If you sign in, a copy of your credits, bikes, rides and rider settings is kept online, and only you can see it.</p>
<p>In shared rides, others see your rider name, bike, kit, speed and power. You can delete your account and its online data from the account screen.</p></section>
<section class="set-section"><h3>Thanks to</h3><ul>
  <li>Real roads: map data © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors')}, Overture Maps Foundation, Google Open Buildings, and Terrain Tiles by Mapzen / Tilezen. Contains modified Copernicus Sentinel data.</li>
  <li>Vehicles: untitled.vvti, boiled fish, Han66st, Alvin.Woodly, ProPolyModels, DevanirGrau, PhamDucDuy, graphix and Aleksandr Sagidullin (${link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')}, changed for the game). Food cart and market stall: Roblox-short-skill (MIT).</li>
  <li>Ultra graphics: MakeHuman, vrm-avatar-maker, ambientCG and Poly Haven (CC0), and EZ-Tree by Daniel Greenheck (MIT).</li>
  <li>Built with three.js (MIT) and Firebase (Apache 2.0). Menu font: Barlow Condensed (SIL Open Font License).</li></ul>
<p>${link(`${REPO}/blob/main/THIRD_PARTY.md`, 'All sources and licences')}</p></section>
<p class="hint">Shop, vehicle and sensor names belong to their owners, who are not connected with Poly Pedal.</p>`;

/** The Help and About screen, from the menu or the pause screen. */
export class InfoPanel {
  private root = document.createElement('div');
  private body: HTMLElement;
  private onClose?: () => void;

  constructor(private updates: Updates, private riding: () => boolean) {
    this.root.className = 'screen overlay settings info hidden';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Help and about');
    this.root.innerHTML = `<div class="settings-panel"><header class="settings-head"><h2>Poly Pedal</h2><button class="btn primary">Done</button></header>
      <nav class="tabs"><button class="tab" data-tab="help">Help</button><button class="tab" data-tab="about">About</button></nav><div class="settings-body"></div></div>`;
    this.body = this.root.querySelector('.settings-body')!;
    this.root.querySelector<HTMLElement>('header .btn')!.onclick = () => this.close();
    for (const b of this.root.querySelectorAll<HTMLElement>('.tab')) b.onclick = () => this.show(b.dataset.tab as InfoTab);
    this.root.onclick = (e) => {
      if (e.target === this.root) this.close();
    };
    document.body.append(this.root);
  }

  get isOpen() {
    return !this.root.classList.contains('hidden');
  }

  open(tab: InfoTab, onClose?: () => void) {
    this.onClose = onClose;
    this.root.classList.remove('hidden');
    this.show(tab);
  }

  close() {
    this.root.classList.add('hidden');
    this.onClose?.();
    this.onClose = undefined;
  }

  private show(tab: InfoTab) {
    for (const b of this.root.querySelectorAll<HTMLElement>('.tab')) b.classList.toggle('active', b.dataset.tab === tab);
    this.body.innerHTML = tab === 'help' ? HELP : ABOUT;
    this.body.scrollTop = 0;
    if (tab === 'about') this.wireUpdates();
  }

  private wireUpdates() {
    const btn = this.body.querySelector<HTMLButtonElement>('#update-btn')!;
    const msg = this.body.querySelector<HTMLElement>('#update-msg')!;
    const ready = () => {
      msg.textContent = this.riding() ? 'A new version is ready. It starts the next time you open the app.' : 'A new version is ready.';
      btn.classList.toggle('hidden', this.riding());
      btn.disabled = false;
      btn.textContent = 'Restart now';
      btn.onclick = () => {
        skipNextSplash();
        location.reload();
      };
    };
    if (this.updates.ready) return ready();
    btn.onclick = async () => {
      btn.disabled = true;
      msg.textContent = 'Checking…';
      const s = await this.updates.check();
      if (s === 'ready') return ready();
      btn.disabled = false;
      msg.textContent =
        s === 'latest' ? 'You have the latest version.' : s === 'offline' ? 'Could not check. Are you online?' : 'This browser gets the latest version each time you open the page.';
    };
  }
}
