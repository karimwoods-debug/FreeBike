import * as THREE from 'three';
import { mulberry32 } from './route';

/**
 * Tiny procedurally painted textures (64x64 / 128x32). Low resolution +
 * mipmapped linear filtering is the classic PS2-era look and keeps GPU
 * memory use negligible.
 */
function canvasTex(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  paint(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 1; // anything more costs ~25% of the frame on weak GPUs; see WorldOptions.roadSharpness
  return tex;
}

function speckle(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number, base: number[], spread: number, n: number) {
  const rnd = mulberry32(seed);
  ctx.fillStyle = `rgb(${base.join(',')})`;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const k = (rnd() - 0.5) * spread;
    ctx.fillStyle = `rgb(${base.map((c) => Math.max(0, Math.min(255, Math.round(c + k)))).join(',')})`;
    const s = rnd() < 0.8 ? 1 : 2;
    ctx.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h), s, s);
  }
}

export function makeRoadTexture(kind: 'asphalt' | 'dirt' = 'asphalt') {
  // u across the road (0..1), v along (one tile = 8 m).
  if (kind === 'dirt') {
    return canvasTex(64, 64, (ctx) => {
      speckle(ctx, 64, 64, 9, [214, 186, 132], 46, 1800);
      // Darker wheel ruts and grassy edges.
      ctx.fillStyle = 'rgba(150,120,80,0.35)';
      ctx.fillRect(16, 0, 6, 64);
      ctx.fillRect(42, 0, 6, 64);
      ctx.fillStyle = '#6cbf4a';
      for (let y = 0; y < 64; y += 2) {
        ctx.fillRect(0, y, 2 + ((y * 7) % 3), 2);
        ctx.fillRect(62 - ((y * 5) % 3), y, 3, 2);
      }
    });
  }
  return canvasTex(128, 128, (ctx) => {
    speckle(ctx, 128, 128, 3, [96, 97, 104], 34, 6000);
    // Smooth wheel tracks, darker oil line and a few tar-sealed cracks.
    for (const x of [22, 46, 74, 98]) {
      const g = ctx.createLinearGradient(x - 7, 0, x + 7, 0);
      g.addColorStop(0, 'rgba(60,60,68,0)');
      g.addColorStop(0.5, 'rgba(60,60,68,0.35)');
      g.addColorStop(1, 'rgba(60,60,68,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 7, 0, 14, 128);
    }
    const rnd = mulberry32(12);
    ctx.strokeStyle = 'rgba(38,38,44,0.55)';
    for (let i = 0; i < 3; i++) {
      let x = 12 + rnd() * 100;
      let y = 10 + rnd() * 70;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 6; k++) ctx.lineTo((x += (rnd() - 0.5) * 14), (y += rnd() * 9));
      ctx.stroke();
    }
    ctx.fillStyle = '#e9e9e2';
    ctx.fillRect(5, 0, 3, 128); // edge lines
    ctx.fillRect(120, 0, 3, 128);
    ctx.fillStyle = '#f2d24b';
    ctx.fillRect(62, 0, 4, 72); // centre dash
  });
}

/** Neutral grass: multiplied by the terrain's vertex colours. */
export function makeGrassTexture() {
  return canvasTex(128, 128, (ctx) => {
    speckle(ctx, 128, 128, 11, [200, 200, 200], 60, 3000);
    const rnd = mulberry32(17);
    for (let i = 0; i < 1500; i++) {
      const v = 130 + Math.floor(rnd() * 125);
      ctx.strokeStyle = `rgba(${v},${v},${Math.round(v * 0.92)},0.6)`;
      const x = rnd() * 128;
      const y = rnd() * 128;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rnd() - 0.5) * 4, y - 2 - rnd() * 5);
      ctx.stroke();
    }
  });
}

/** Soft wave streaks for the lakes. */
export function makeRippleTexture() {
  return canvasTex(64, 64, (ctx) => {
    ctx.fillStyle = 'rgb(222,228,232)';
    ctx.fillRect(0, 0, 64, 64);
    const rnd = mulberry32(23);
    for (let i = 0; i < 46; i++) {
      ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(170,190,205,0.4)';
      const w = 6 + rnd() * 16;
      const x = rnd() * 64;
      const y = Math.floor(rnd() * 64);
      ctx.fillRect(x, y, w, 1);
      ctx.fillRect(x - 64, y, w, 1); // wrap
    }
  });
}

export function makeBannerTexture(text: string, bg: string, fg: string) {
  return canvasTex(
    512,
    64,
    (ctx) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 512, 64);
      ctx.fillStyle = fg;
      ctx.font = "italic 700 46px 'Barlow Condensed', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 34);
    },
    false,
  );
}
