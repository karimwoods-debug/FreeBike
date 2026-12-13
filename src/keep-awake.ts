/**
 * Keeps the phone screen on.
 *
 * 1. Screen Wake Lock API (Chrome 84+ on Android). It is dropped whenever the
 *    page is hidden and can be refused by the system (e.g. Battery Saver), so
 *    we re-request it on visibility changes, on its 'release' event and on
 *    the next tap.
 * 2. Fallback: a tiny, muted, looping video fed from a canvas stream. Mobile
 *    browsers keep the display awake while a video is playing (the trick
 *    NoSleep-style libraries use), and this needs no media files.
 */
export type AwakeStatus = 'off' | 'wakelock' | 'video' | 'failed';

export class KeepAwake {
  private wanted = false;
  private sentinel?: WakeLockSentinel;
  private video?: HTMLVideoElement;
  private tickTimer = 0;
  private requesting = false;
  private listeners = new Set<(s: AwakeStatus) => void>();
  status: AwakeStatus = 'off';

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (this.wanted && document.visibilityState === 'visible') this.acquire();
    });
    // Some browsers only allow video playback / wake lock after a gesture.
    const retry = () => {
      if (this.wanted && this.status !== 'wakelock') this.acquire();
    };
    window.addEventListener('pointerdown', retry, { passive: true });
    window.addEventListener('keydown', retry);
  }

  onChange(fn: (s: AwakeStatus) => void) {
    this.listeners.add(fn);
  }

  private setStatus(s: AwakeStatus) {
    if (s === this.status) return;
    this.status = s;
    for (const l of this.listeners) l(s);
  }

  /** Turn keep-awake on or off. */
  set(on: boolean) {
    if (on === this.wanted) {
      if (on && this.status !== 'wakelock') this.acquire();
      return;
    }
    this.wanted = on;
    if (on) this.acquire();
    else this.releaseAll();
  }

  private async acquire() {
    if (!this.wanted || this.requesting || document.visibilityState !== 'visible') return;
    this.requesting = true;
    try {
      if ('wakeLock' in navigator && navigator.wakeLock) {
        try {
          if (!this.sentinel || this.sentinel.released) {
            const sentinel = await navigator.wakeLock.request('screen');
            if (!this.wanted) {
              // Turned off while we were waiting.
              sentinel.release().catch(() => undefined);
              return;
            }
            this.sentinel = sentinel;
            this.sentinel.addEventListener('release', () => {
              this.sentinel = undefined;
              if (this.wanted && document.visibilityState === 'visible') {
                // Dropped by the system while visible: try again, else fall back.
                setTimeout(() => this.acquire(), 500);
              } else if (this.status === 'wakelock') {
                this.setStatus('off');
              }
            });
          }
          this.stopVideo();
          this.setStatus('wakelock');
          return;
        } catch (e) {
          console.warn('Screen wake lock refused, using video fallback', e);
        }
      }
      if (this.wanted) await this.startVideo();
    } finally {
      this.requesting = false;
    }
  }

  private async startVideo() {
    try {
      if (!this.video) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 2;
        const ctx = canvas.getContext('2d')!;
        const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(1);
        if (!stream) throw new Error('captureStream unsupported');
        const v = document.createElement('video');
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.setAttribute('playsinline', '');
        v.setAttribute('aria-hidden', 'true');
        v.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
        v.srcObject = stream;
        document.body.append(v);
        this.video = v;
        // Keep frames flowing so the video counts as playing.
        let n = 0;
        this.tickTimer = window.setInterval(() => {
          ctx.fillStyle = n++ % 2 ? '#000' : '#010101';
          ctx.fillRect(0, 0, 2, 2);
        }, 1000);
      }
      await this.video.play();
      if (!this.wanted) {
        this.stopVideo();
        return;
      }
      this.setStatus('video');
    } catch (e) {
      console.warn('Keep-awake video fallback failed', e);
      this.setStatus('failed');
    }
  }

  private stopVideo() {
    if (!this.video) return;
    clearInterval(this.tickTimer);
    this.video.pause();
    this.video.srcObject = null;
    this.video.remove();
    this.video = undefined;
  }

  private releaseAll() {
    this.sentinel?.release().catch(() => undefined);
    this.sentinel = undefined;
    this.stopVideo();
    this.setStatus('off');
  }
}
