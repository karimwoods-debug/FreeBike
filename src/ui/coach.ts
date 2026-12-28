/** The Coach tab: choose a goal, see today's session and the week, and watch the progress. */
import { GOALS, readCoach, SESSIONS, sessionMinutes, tests, weekOf, weekTotals, type Goal, type Session } from '../coach';
import type { RideSummary } from '../recorder';
import type { Settings } from '../settings';
import { drawWorkoutChart } from './hud';

interface Host {
  settings: Settings;
  history(): RideSummary[];
  estimated(): boolean;
  save(): void;
  /** Today's session changed. */
  changed(): void;
}

const EFFORTS = ['Easy', 'Brisk', 'Hard'];

export class CoachUI {
  private editing = false;
  /** Session picked by hand, by its place in the week. */
  private picked: number | null = null;

  constructor(private root: HTMLElement, private host: Host) {}

  /** What the Start button rides, or null without a plan. */
  session(): Session | null {
    const c = this.host.settings.coach;
    if (!c.on || this.editing) return null;
    const w = this.week();
    return w.sessions[this.picked ?? w.next] ?? null;
  }

  private week() {
    return weekOf(this.host.settings.coach, this.host.history(), new Date(), this.host.estimated());
  }

  render() {
    this.root.replaceChildren(...(this.host.settings.coach.on && !this.editing ? this.plan() : this.setup()));
    const canvas = this.root.querySelector('canvas');
    const s = this.session();
    if (canvas && s) drawWorkoutChart(canvas, s.workout, 100, 0);
    this.host.changed();
  }

  // --------------------------------------------------------------- setup --

  private setup(): HTMLElement[] {
    const c = this.host.settings.coach;
    const set = (p: Partial<typeof c>) => {
      Object.assign(c, readCoach({ ...c, ...p }));
      this.host.save();
      this.render();
    };
    const goal = card(c.on ? 'Your plan' : 'What do you want to get better at?');
    const list = el('div', 'choice-list');
    for (const g of Object.keys(GOALS) as Goal[]) {
      const b = el('button', `choice${c.goal === g ? ' selected' : ''}`);
      b.append(el('b', '', GOALS[g].name), el('small', '', GOALS[g].desc));
      b.onclick = () => set({ goal: g });
      list.append(b);
    }
    goal.append(list);

    const time = card('How much time do you have?');
    time.append(
      seg('Rides a week', c.days, [2, 3, 4, 5, 6].map((n) => [n, String(n)]), (days) => set({ days })),
      seg('Each ride', c.minutes, [30, 45, 60, 90].map((n) => [n, `${n} min`]), (minutes) => set({ minutes })),
    );

    const hr = card('Heart rate (optional)');
    const row = el('label', 'coach-hr');
    const input = el('input') as HTMLInputElement;
    Object.assign(input, { type: 'number', min: '120', max: '230', inputMode: 'numeric', placeholder: 'not set', value: c.hrMax ? String(c.hrMax) : '' });
    input.onchange = () => {
      const v = Math.round(Number(input.value));
      set({ hrMax: v >= 120 && v <= 230 ? v : 0 });
    };
    row.append(el('span', '', 'Your maximum heart rate'), input);
    const seen = Math.max(0, ...this.host.history().filter((r) => !r.sim).map((r) => r.maxHr ?? 0));
    hr.append(
      row,
      el('p', 'hint', `With a heart-rate strap, or a watch that can broadcast heart rate over Bluetooth, the coach also tells you when to ease off. 220 minus your age is a rough guess.${seen > 120 ? ` The highest in your rides so far is ${seen}.` : ''} No sensor? Leave it empty and go by feel.`),
    );

    const go = el('button', 'btn primary', c.on ? 'Done' : 'Make my plan');
    go.onclick = () => {
      this.editing = false;
      this.picked = null;
      set(c.on ? {} : { on: true, start: new Date().toISOString() });
      this.root.closest('.panels')!.scrollTop = 0;
    };
    const buttons = el('div', 'row');
    buttons.append(go);
    if (c.on) {
      const stop = el('button', 'btn danger', 'Stop the plan');
      stop.onclick = () => {
        if (!confirm('Stop your training plan? Your rides stay in the history.')) return;
        this.editing = false;
        set({ on: false });
      };
      buttons.append(stop);
    }
    return [goal, time, hr, buttons, el('p', 'hint', 'New to exercise, or a heart or other health problem? Ask a doctor before doing hard intervals.')];
  }

  // ---------------------------------------------------------------- plan --

  private plan(): HTMLElement[] {
    const c = this.host.settings.coach;
    const w = this.week();
    if (this.picked !== null && !w.sessions[this.picked]) this.picked = null;
    const at = this.picked ?? w.next;
    const s = w.sessions[at];

    const today = card(s ? (this.picked === null ? 'Next session' : 'Your pick') : 'Week complete');
    today.classList.add('coach-today');
    if (s) {
      const head = el('div', 'coach-head');
      head.append(el('b', '', s.workout.name), el('span', '', sessionMinutes(s.workout)));
      const canvas = el('canvas') as HTMLCanvasElement;
      canvas.width = 640;
      canvas.height = 110;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Effort over time: ${s.workout.name}`);
      today.append(head, canvas, el('p', '', SESSIONS[s.kind].why));
      if (s.kind === 'test' && this.host.estimated()) today.append(el('p', 'hint', 'Keep the same gear and resistance in the test and in every session after it. Your power is worked out from your pedalling, so a different gear would change the result.'));
    }
    if (this.picked === null) today.append(el('p', 'coach-note', w.note));

    const week = card(`Week ${w.no + 1}${w.easy ? ', easier' : ''}`);
    const list = el('div', 'coach-week');
    w.sessions.forEach((x, i) => {
      const b = el('button', `${i === at ? 'selected' : ''}${x.done ? ' done' : ''}`);
      b.append(el('i', '', x.done ? '✓' : String(i + 1)), el('b', '', SESSIONS[x.kind].name), el('small', '', x.done ? 'done' : sessionMinutes(x.workout)));
      b.onclick = () => {
        this.picked = i === w.next ? null : i;
        this.render();
        this.root.closest('.panels')!.scrollTop = 0;
      };
      list.append(b);
    });
    const edit = el('button', 'btn', 'Change plan');
    edit.onclick = () => {
      this.editing = true;
      this.render();
      this.root.closest('.panels')!.scrollTop = 0;
    };
    const row = el('div', 'row');
    row.append(edit);
    week.append(el('p', 'hint', `${GOALS[c.goal].name}, ${c.days} rides a week. Tap a session to ride it instead.`), list, row);
    return [today, week, this.progress()];
  }

  private progress(): HTMLElement {
    const h = this.host.history();
    const box = card('Progress');
    const t = tests(h);
    const tiles = el('div', 'coach-tiles');
    const tile = (v: string, l: string) => {
      const d = el('div');
      d.append(el('b', '', v), el('small', '', l));
      tiles.append(d);
    };
    const first = t[0]?.ftp;
    const last = t[t.length - 1]?.ftp;
    tile(`${this.host.settings.ftp} W`, last ? 'fitness level (FTP)' : 'fitness level, not tested yet');
    if (t.length > 1) tile(`${last >= first ? '+' : '−'}${Math.abs(Math.round(((last - first) / first) * 100))}%`, `since ${day(new Date(t[0].at))}`);
    const weeks = weekTotals(h, new Date());
    const mins = weeks.map((w) => w.z.map((x) => x / 60));
    tile(`${Math.round(mins[7].reduce((a, b) => a + b, 0))} min`, 'this week');
    box.append(tiles);
    if (!mins.some((m) => m.some((x) => x >= 1))) {
      box.append(el('p', 'hint', 'Your weekly riding time will show here after your first ride with sensors.'));
      return box;
    }
    box.append(this.chart(weeks.map((w) => w.from), mins));
    return box;
  }

  /** Minutes a week, stacked by effort, with a caption that reads out the touched week. */
  private chart(from: Date[], mins: number[][]): HTMLElement {
    const fig = el('figure', 'coach-chart');
    const legend = el('div', 'coach-legend');
    EFFORTS.forEach((n, i) => {
      const s = el('span', '', n);
      s.prepend(el('i', `z${i}`));
      legend.append(s);
    });
    const total = (m: number[]) => m.reduce((a, b) => a + b, 0);
    const top = Math.max(...mins.map(total));
    const step = [15, 30, 60, 120, 240, 480].find((x) => top / x <= 3) ?? 960;
    const max = Math.ceil(top / step) * step;
    const plot = el('div', 'coach-plot');
    for (let v = step; v <= max; v += step) {
      const g = el('div', 'grid', v >= 60 && step % 60 === 0 ? `${v / 60} h` : `${v} min`);
      g.style.bottom = `${(v / max) * 100}%`;
      plot.append(g);
    }
    const read = el('figcaption', 'hint');
    const tell = (i: number) => {
      read.textContent = `Week of ${day(from[i])}: ${EFFORTS.map((n, k) => `${n.toLowerCase()} ${Math.round(mins[i][k])} min`).join(', ')}.`;
      plot.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i));
    };
    mins.forEach((m, i) => {
      const b = el('button');
      b.setAttribute('aria-label', `Week of ${day(from[i])}, ${Math.round(total(m))} minutes`);
      const bar = el('span', 'bar');
      for (const k of [2, 1, 0]) {
        if (m[k] < 0.5) continue;
        const part = el('i', `z${k}`);
        part.style.height = `${(m[k] / max) * 100}%`;
        bar.append(part);
      }
      b.append(bar, el('small', '', day(from[i])));
      b.onpointerenter = b.onfocus = b.onclick = () => tell(i);
      plot.append(b);
    });
    fig.append(el('div', 'hint', 'Riding time each week'), legend, plot, read);
    tell(Math.max(...mins.map((m, i) => (total(m) >= 1 ? i : 0))));
    return fig;
  }
}

const day = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
function card(title: string) {
  const c = el('section', 'card');
  c.append(el('h2', '', title));
  return c;
}
function seg<T extends number>(label: string, value: T, options: (T | string)[][], set: (v: T) => void) {
  const row = el('div', 'seg');
  row.append(el('span', '', label));
  for (const [v, text] of options) {
    const b = el('button', v === value ? 'selected' : '', String(text));
    b.onclick = () => set(v as T);
    row.append(b);
  }
  return row;
}
