import film from '../assets/true-dawn.mp4?url';

/**
 * The True Dawn Interactive film, shown each time the app starts. The app builds itself behind it.
 *
 * It never holds the app up: a missing file, an error or a slow line goes straight on. Browsers allow its
 * sound only in an installed app or after a tap; elsewhere it plays silently. A tap or a key skips it.
 */
const SKIP_AFTER = 1500;
const PATIENCE = 5000;
const FLAG = 'freebike.splash.skip';

/** Call before the app reloads itself, so that the film isn't shown twice in a row. */
export function skipNextSplash() {
  try {
    sessionStorage.setItem(FLAG, '1');
  } catch {
    // Private mode: they see it again.
  }
}

function wanted() {
  let again = null;
  try {
    again = sessionStorage.getItem(FLAG);
    sessionStorage.removeItem(FLAG);
  } catch {
    // See above.
  }
  // Test robots see it only when asked.
  return !again && (!navigator.webdriver || /[?&]splash\b/.test(location.search));
}

/** Resolves when the film is over or skipped, as the cover starts to lift. */
export function playSplash(volume: number): Promise<void> {
  const cover = document.getElementById('splash')!;
  if (!wanted()) {
    cover.remove();
    return Promise.resolve();
  }
  return new Promise((done) => {
    const v = document.createElement('video');
    v.playsInline = true;
    v.disablePictureInPicture = true;
    v.preload = 'auto';
    v.volume = Math.min(1, Math.max(0, volume));
    v.muted = volume <= 0;
    cover.prepend(v);
    let url = '';
    let began = 0;
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(guard);
      window.removeEventListener('keydown', skip, true);
      v.pause();
      cover.classList.add('done');
      setTimeout(() => {
        cover.remove();
        if (url) URL.revokeObjectURL(url);
      }, 650);
      done();
    };
    const skip = (e: Event) => {
      if (e instanceof KeyboardEvent && !['Enter', ' ', 'Escape'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (began && performance.now() - began > SKIP_AFTER) end();
    };
    let guard = setTimeout(end, PATIENCE);
    v.onplaying = () => {
      if (began) return;
      began = performance.now();
      cover.classList.add('on');
      clearTimeout(guard);
      guard = setTimeout(end, Math.min(30, (v.duration || 12) + 4) * 1000);
    };
    v.onended = v.onerror = end;
    cover.addEventListener('click', skip);
    window.addEventListener('keydown', skip, true);
    // Whole file first: the offline copy can't serve parts of it, which video tags ask for.
    fetch(film)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => {
        if (over) return;
        v.src = url = URL.createObjectURL(b);
        return v.play().catch(() => {
          v.muted = true;
          return v.play();
        });
      })
      .catch(end);
  });
}
