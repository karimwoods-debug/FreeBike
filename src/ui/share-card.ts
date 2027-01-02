import type { Sample } from '../recorder';

/**
 * A ride's result as a picture to share, for Instagram Stories (9:16) or a feed post (4:5).
 * Drawn on a 2D canvas, in Poly Pedal's own look: big numbers, route name, elevation profile.
 */

export type CardSize = 'story' | 'post';
export const CARD_SIZES: Record<CardSize, { w: number; h: number }> = {
  story: { w: 1080, h: 1920 },
  post: { w: 1080, h: 1350 },
};

export interface CardStat {
  value: string;
  unit: string;
  label: string;
}

export interface CardData {
  route: string;
  /** Race place, chase result and so on; empty for a plain ride. */
  headline: string;
  date: string;
  main: CardStat[];
  more: CardStat[];
  /** Altitude along the ride, evenly spaced by distance. */
  profile: number[];
  /** Power came mostly from the on-screen controls. */
  sim: boolean;
}

export interface CardInput {
  samples: Sample[];
  startedAt: Date;
  route: string;
  headline?: string;
  units: 'metric' | 'imperial';
  elevationGainM: number;
  kj: number;
  sim?: boolean;
  locale?: string;
}

const fmtClock = (s: number) => {
  s = Math.round(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/** Evenly spaced by distance, so a long climb takes the room it took on the road. */
export function profileOf(samples: Sample[], points = 120): number[] {
  if (samples.length < 2) return samples.map((s) => s.altitude);
  const d0 = samples[0].distance;
  const d1 = samples[samples.length - 1].distance;
  if (d1 - d0 < 1) return [samples[0].altitude, samples[samples.length - 1].altitude];
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < points; i++) {
    const d = d0 + ((d1 - d0) * i) / (points - 1);
    while (j < samples.length - 2 && samples[j + 1].distance < d) j++;
    const a = samples[j];
    const b = samples[j + 1];
    const f = b.distance > a.distance ? Math.min(1, Math.max(0, (d - a.distance) / (b.distance - a.distance))) : 0;
    out.push(a.altitude + (b.altitude - a.altitude) * f);
  }
  return out;
}

export function cardData(inp: CardInput): CardData {
  const s = inp.samples;
  const n = s.length;
  const imperial = inp.units === 'imperial';
  const dist = n ? s[n - 1].distance : 0;
  const speeds = s.map((x) => x.speed);
  const avgSpeed = n ? dist / n : 0;
  const maxSpeed = n ? Math.max(...speeds) : 0;
  const powers = s.map((x) => x.power);
  const avgPower = n ? Math.round(powers.reduce((a, b) => a + b, 0) / n) : 0;
  const maxPower = n ? Math.max(...powers) : 0;
  const cads = s.map((x) => x.cadence ?? 0).filter((c) => c > 0);
  const hrs = s.map((x) => x.hr ?? 0).filter((h) => h > 0);
  const avg = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
  const kmh = (ms: number) => (imperial ? ms * 2.23694 : ms * 3.6).toFixed(1);
  const sp = imperial ? 'mph' : 'km/h';
  const pw = inp.sim ? 'W*' : 'W';
  const main: CardStat[] = [
    { value: (imperial ? dist / 1609.344 : dist / 1000).toFixed(2), unit: imperial ? 'mi' : 'km', label: 'Distance' },
    { value: fmtClock(n), unit: '', label: 'Time' },
    { value: kmh(avgSpeed), unit: sp, label: 'Avg speed' },
  ];
  const more: CardStat[] = [
    { value: `${avgPower}`, unit: pw, label: 'Avg power' },
    { value: `${maxPower}`, unit: pw, label: 'Max power' },
    { value: `${Math.round(imperial ? inp.elevationGainM * 3.281 : inp.elevationGainM)}`, unit: imperial ? 'ft' : 'm', label: 'Elevation' },
  ];
  if (cads.length > n * 0.2) more.push({ value: `${avg(cads)}`, unit: 'rpm', label: 'Cadence' });
  if (hrs.length > n * 0.2) more.push({ value: `${avg(hrs)}`, unit: 'bpm', label: 'Avg heart rate' });
  more.push({ value: kmh(maxSpeed), unit: sp, label: 'Max speed' });
  if (more.length < 6) more.push({ value: `${inp.kj}`, unit: 'kJ', label: 'Work' });
  return {
    route: inp.route || 'Free ride',
    headline: inp.headline ?? '',
    date: inp.startedAt.toLocaleDateString(inp.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    main,
    more: more.slice(0, 6),
    profile: profileOf(s),
    sim: !!inp.sim,
  };
}

/** What drawCard needs of a canvas; the browser's and node canvas libraries both fit. */
type Ctx = CanvasRenderingContext2D;
type Img = CanvasImageSource & { width: number; height: number };

const C = {
  bg: '#0b2526',
  bg2: '#123435',
  text: '#f3f6ee',
  muted: '#9dbab5',
  accent: '#ffd23f',
  accent2: '#8fd8cd',
  coral: '#ff7a55',
};
const FONT = "'Barlow Condensed', 'Arial Narrow', sans-serif";

function cover(ctx: Ctx, img: Img, w: number, h: number) {
  const k = Math.max(w / img.width, h / img.height);
  const iw = img.width * k;
  const ih = img.height * k;
  ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
}

/** Low-poly hills, for a card with no picture behind it. */
function hills(ctx: Ctx, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#1d5a57');
  g.addColorStop(0.55, C.bg2);
  g.addColorStop(1, C.bg);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const layers: [string, number[]][] = [
    ['#1f4d4a', [0, 0.42, 0.18, 0.3, 0.34, 0.37, 0.52, 0.24, 0.7, 0.33, 0.86, 0.27, 1, 0.36]],
    ['#173f3e', [0, 0.5, 0.14, 0.44, 0.3, 0.49, 0.47, 0.38, 0.63, 0.47, 0.8, 0.41, 1, 0.48]],
    ['#123435', [0, 0.58, 0.2, 0.53, 0.42, 0.57, 0.6, 0.5, 0.78, 0.56, 1, 0.52]],
  ];
  for (const [col, pts] of layers) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < pts.length; i += 2) ctx.lineTo(pts[i] * w, pts[i + 1] * h);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  }
  // Sun.
  ctx.fillStyle = 'rgba(255, 210, 63, 0.9)';
  ctx.beginPath();
  ctx.arc(w * 0.76, h * 0.17, w * 0.07, 0, Math.PI * 2);
  ctx.fill();
}

function fitText(ctx: Ctx, text: string, font: (px: number) => string, px: number, maxW: number, minPx: number): number {
  while (px > minPx) {
    ctx.font = font(px);
    if (ctx.measureText(text).width <= maxW) break;
    px -= 4;
  }
  ctx.font = font(px);
  return px;
}

function stat(ctx: Ctx, s: CardStat, x: number, y: number, valuePx: number, labelPx: number, maxW: number) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.muted;
  ctx.font = `500 ${labelPx}px ${FONT}`;
  ctx.fillText(s.label.toUpperCase(), x, y - valuePx * 0.92);
  const vpx = fitText(ctx, s.value + (s.unit ? ' ' + s.unit : ''), (p) => `italic 700 ${p}px ${FONT}`, valuePx, maxW, valuePx * 0.6);
  ctx.font = `italic 700 ${vpx}px ${FONT}`;
  ctx.fillStyle = C.text;
  ctx.fillText(s.value, x, y);
  if (s.unit) {
    const vw = ctx.measureText(s.value).width;
    ctx.font = `600 ${Math.round(vpx * 0.45)}px ${FONT}`;
    ctx.fillStyle = C.accent2;
    ctx.fillText(s.unit, x + vw + vpx * 0.12, y);
  }
}

function profile(ctx: Ctx, pts: number[], x: number, y: number, w: number, h: number) {
  if (pts.length < 2) return;
  let lo = Math.min(...pts);
  let hi = Math.max(...pts);
  // A flat ride should look flat, not like a mountain of noise.
  if (hi - lo < 30) {
    const mid = (hi + lo) / 2;
    lo = mid - 15;
    hi = mid + 15;
  }
  const px = (i: number) => x + (w * i) / (pts.length - 1);
  const py = (a: number) => y + h - ((a - lo) / (hi - lo)) * h * 0.9;
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(255, 210, 63, 0.55)');
  g.addColorStop(1, 'rgba(255, 210, 63, 0.03)');
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  pts.forEach((a, i) => ctx.lineTo(px(i), py(a)));
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.beginPath();
  pts.forEach((a, i) => (i ? ctx.lineTo(px(i), py(a)) : ctx.moveTo(px(i), py(a))));
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export interface DrawOptions {
  size: CardSize;
  /** Picture behind the numbers: the ride's last frame or the rider's own photo. */
  photo?: Img | null;
  icon?: Img | null;
}

export function drawCard(ctx: Ctx, d: CardData, o: DrawOptions) {
  const { w, h } = CARD_SIZES[o.size];
  const story = o.size === 'story';
  const m = 72;
  // Instagram lays its own buttons over the top and bottom of a story.
  const top = story ? 210 : 64;
  const bottom = story ? h - 250 : h - 60;
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  if (o.photo) {
    cover(ctx, o.photo, w, h);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(11, 37, 38, 0.55)');
    g.addColorStop(0.18, 'rgba(11, 37, 38, 0)');
    g.addColorStop(story ? 0.42 : 0.3, 'rgba(11, 37, 38, 0.25)');
    g.addColorStop(story ? 0.6 : 0.55, 'rgba(11, 37, 38, 0.88)');
    g.addColorStop(1, 'rgba(11, 37, 38, 0.97)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else hills(ctx, w, h);

  // Header: icon and name.
  const iconS = 92;
  if (o.icon) {
    ctx.save();
    roundRect(ctx, m, top, iconS, iconS, 20);
    ctx.clip();
    ctx.drawImage(o.icon, m, top, iconS, iconS);
    ctx.restore();
  }
  const tx = o.icon ? m + iconS + 24 : m;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.text;
  ctx.font = `italic 700 62px ${FONT}`;
  ctx.fillText('POLY PEDAL', tx, top + 56);
  ctx.fillStyle = C.accent2;
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText(`VIRTUAL RIDE  ·  ${d.date.toUpperCase()}`, tx, top + 90);

  // From the bottom up.
  let y = bottom;
  ctx.fillStyle = C.muted;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText('polypedal.truedawn.web.id', m, y);
  ctx.textAlign = 'right';
  ctx.fillText(d.sim ? '*on-screen power  ·  TRUEDAWN' : 'A TRUEDAWN GAME', w - m, y);
  ctx.textAlign = 'left';
  y -= 44;

  const profH = story ? 170 : 110;
  profile(ctx, d.profile, m, y - profH, w - m * 2, profH);
  y -= profH + (story ? 70 : 50);

  const more = story ? d.more : d.more.slice(0, 3);
  const cols = 3;
  const colW = (w - m * 2) / cols;
  const rowH = story ? 150 : 132;
  const rows = Math.ceil(more.length / cols);
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = 0; c < cols; c++) {
      const s = more[r * cols + c];
      if (s) stat(ctx, s, m + c * colW, y, story ? 64 : 58, 28, colW - 16);
    }
    y -= rowH;
  }
  // Divider.
  ctx.fillStyle = 'rgba(143, 216, 205, 0.35)';
  ctx.fillRect(m, y + rowH - (story ? 112 : 104), w - m * 2, 3);
  y -= story ? 36 : 28;

  for (let c = 0; c < 3; c++) {
    const s = d.main[c];
    if (s) stat(ctx, s, m + c * colW, y, story ? 104 : 90, 30, colW - 16);
  }
  y -= story ? 160 : 140;

  // Route name, up to two lines, and what happened.
  if (d.headline) {
    ctx.fillStyle = C.accent;
    ctx.font = `600 ${story ? 44 : 38}px ${FONT}`;
    ctx.fillText(d.headline, m, y);
    y -= story ? 70 : 60;
  }
  const rpx = fitText(ctx, d.route, (p) => `italic 700 ${p}px ${FONT}`, story ? 116 : 96, w - m * 2, 64);
  ctx.fillStyle = C.text;
  ctx.font = `italic 700 ${rpx}px ${FONT}`;
  ctx.fillText(d.route, m, y);
  ctx.restore();
}

export const cardFileName = (start: Date, size: CardSize) =>
  `poly-pedal-${start.toISOString().slice(0, 10)}-${size}.png`;
