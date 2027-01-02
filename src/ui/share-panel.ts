import { CARD_SIZES, cardData, cardFileName, drawCard, type CardInput, type CardSize } from './share-card';

/**
 * The "Share ride" screen: a preview of the ride card, Story or Post size, and
 * what goes behind the numbers. Share hands the picture to the phone's share
 * sheet (Instagram, WhatsApp...); Save image downloads it.
 */

type Bg = 'scene' | 'plain' | 'photo';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** The 3D view as it is now. Call right after the game renders, before anything else draws. */
export function snapshot(src: HTMLCanvasElement, maxW = 1440): HTMLCanvasElement | null {
  if (!src.width || !src.height) return null;
  const k = Math.min(1, maxW / src.width);
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  // A blank frame (no WebGL picture kept) is all one colour: better no scene at all.
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  const step = Math.max(4, Math.floor(px.length / 4 / 500)) * 4;
  for (let i = step; i < px.length; i += step) if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) > 24) return c;
  return null;
}

let icon: Promise<HTMLImageElement | null> | null = null;
function loadIcon() {
  icon ??= new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = new URL('icon-192.png', document.baseURI).href;
  });
  return icon;
}

function loadPhoto(file: File): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = url;
  });
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export class SharePanel {
  private input: CardInput | null = null;
  private scene: HTMLCanvasElement | null = null;
  private photo: HTMLImageElement | null = null;
  private size: CardSize = 'story';
  private bg: Bg = 'scene';
  private blob: Blob | null = null;
  private previewUrl = '';
  private drawing = 0;
  private readonly canvas = document.createElement('canvas');

  constructor() {
    for (const b of $('share-size').querySelectorAll<HTMLButtonElement>('button'))
      b.onclick = () => {
        this.size = b.dataset.v as CardSize;
        void this.render();
      };
    for (const b of $('share-bg').querySelectorAll<HTMLButtonElement>('button'))
      b.onclick = () => {
        if (b.dataset.v === 'photo') $<HTMLInputElement>('share-photo').click();
        else {
          this.bg = b.dataset.v as Bg;
          void this.render();
        }
      };
    $<HTMLInputElement>('share-photo').onchange = async (e) => {
      const input = e.target as HTMLInputElement;
      const f = input.files?.[0];
      input.value = '';
      if (!f) return;
      const img = await loadPhoto(f);
      if (!img) return this.hint('That picture could not be opened. Try another one.');
      if (this.photo) URL.revokeObjectURL(this.photo.src);
      this.photo = img;
      this.bg = 'photo';
      void this.render();
    };
    $('share-go').onclick = () => void this.share();
    $('share-save').onclick = () => {
      if (this.blob && this.input) {
        saveBlob(this.blob, cardFileName(this.input.startedAt, this.size));
        this.hint('Saved to your downloads. Add it from your gallery in Instagram.');
      }
    };
    $('share-close').onclick = () => $('share').classList.add('hidden');
  }

  /** A new ride: forget the last one's pictures. */
  setRide(input: CardInput, scene: HTMLCanvasElement | null) {
    this.input = input;
    this.scene = scene;
    if (this.photo) URL.revokeObjectURL(this.photo.src);
    this.photo = null;
    this.bg = scene ? 'scene' : 'plain';
    this.blob = null;
  }

  async open() {
    if (!this.input) return;
    $('share').classList.remove('hidden');
    $('share-bg').querySelector<HTMLElement>('[data-v="scene"]')!.classList.toggle('hidden', !this.scene);
    this.hint('canShare' in navigator ? 'Share opens your share sheet. Pick Instagram, then Stories or Feed.' : 'Save the image, then add it from your gallery in Instagram.');
    await this.render();
  }

  private hint(t: string) {
    $('share-hint').textContent = t;
  }

  private async render() {
    if (!this.input) return;
    const n = ++this.drawing;
    for (const b of $('share-size').querySelectorAll<HTMLElement>('button')) b.classList.toggle('selected', b.dataset.v === this.size);
    for (const b of $('share-bg').querySelectorAll<HTMLElement>('button')) b.classList.toggle('selected', b.dataset.v === this.bg);
    $<HTMLButtonElement>('share-go').disabled = $<HTMLButtonElement>('share-save').disabled = true;
    await Promise.all([
      document.fonts?.load(`italic 700 60px 'Barlow Condensed'`),
      document.fonts?.load(`500 30px 'Barlow Condensed'`),
      document.fonts?.load(`700 30px 'Barlow Condensed'`),
    ]).catch(() => undefined);
    const ic = await loadIcon();
    if (n !== this.drawing) return;
    const { w, h } = CARD_SIZES[this.size];
    this.canvas.width = w;
    this.canvas.height = h;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return this.hint('This browser cannot draw the picture.');
    const photo = this.bg === 'scene' ? this.scene : this.bg === 'photo' ? this.photo : null;
    drawCard(ctx, cardData(this.input), { size: this.size, photo, icon: ic });
    const blob = await new Promise<Blob | null>((done) => this.canvas.toBlob(done, 'image/png'));
    if (n !== this.drawing || !blob) return;
    this.blob = blob;
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = URL.createObjectURL(blob);
    const img = $<HTMLImageElement>('share-preview');
    img.src = this.previewUrl;
    img.classList.toggle('post', this.size === 'post');
    $<HTMLButtonElement>('share-go').disabled = $<HTMLButtonElement>('share-save').disabled = false;
  }

  private async share() {
    if (!this.blob || !this.input) return;
    const file = new File([this.blob], cardFileName(this.input.startedAt, this.size), { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        // Files only: some apps, Instagram among them, drop a shared picture that comes with text.
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    saveBlob(this.blob, file.name);
    this.hint('Sharing is not available here, so the image was saved. Add it from your gallery in Instagram.');
  }
}
