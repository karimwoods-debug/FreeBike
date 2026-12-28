/** Filled in by vite.config.ts: the version from package.json, and the commit and day of the build. */
declare const __VERSION__: string;
declare const __COMMIT__: string;
declare const __BUILT__: string;

export const VERSION = __VERSION__;
export const COMMIT = __COMMIT__;
export const BUILT = __BUILT__;

export type UpdateState = 'ready' | 'latest' | 'offline' | 'unsupported';

/** Watches the offline copy of the app for a newer version. A new one is used from the next start. */
export class Updates {
  ready = false;
  private had = false;

  constructor(private onReady: () => void) {}

  start() {
    if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
    const sw = navigator.serviceWorker;
    // On the very first visit the offline copy is this same version.
    this.had = !!sw.controller;
    sw.addEventListener('controllerchange', () => {
      if (this.had) {
        this.ready = true;
        this.onReady();
      }
      this.had = true;
    });
    window.addEventListener('load', () => {
      sw.register('./sw.js').catch((e) => console.warn('SW registration failed', e));
    });
  }

  async check(): Promise<UpdateState> {
    if (this.ready) return 'ready';
    if (!navigator.onLine) return 'offline';
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) return 'unsupported';
    try {
      await reg.update();
    } catch {
      return 'offline';
    }
    const next = reg.installing ?? reg.waiting;
    if (!next) return this.ready ? 'ready' : 'latest';
    // Download it; a failed download ends as "redundant".
    const ok = await new Promise<boolean>((done) => {
      const see = () => {
        if (next.state === 'activated') done(true);
        else if (next.state === 'redundant') done(false);
      };
      next.addEventListener('statechange', see);
      see();
    });
    if (!ok) return 'offline';
    this.ready = true;
    this.onReady();
    return 'ready';
  }
}
