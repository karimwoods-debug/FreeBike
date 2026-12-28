import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const commit = () => {
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'local';
  }
};

/**
 * Emits a service worker that precaches every built file so the app runs
 * fully offline after the first load (and when installed as a PWA).
 */
function offlineServiceWorker(): Plugin {
  return {
    name: 'freebike-offline-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      // The Ultra pack downloads only when that preset is used, into its own cache (src/ultra/pack.ts).
      const ultra = Object.values(bundle)
        .filter((f) => f.type === 'asset' && f.originalFileNames.some((n) => n.includes('src/ultra/assets/')))
        .map((f) => f.fileName);
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !ultra.includes(f));
      const publicFiles = ['manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];
      const assets = ['./', ...[...files, ...publicFiles].map((f) => `./${f}`)];
      const version = Date.now().toString(36);
      const sw = `// Generated at build time.
const CACHE = 'freebike-${version}';
const ASSETS = ${JSON.stringify(assets)};
const ULTRA = ${JSON.stringify(ultra.map((f) => `/${f}`))};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'freebike-ultra').map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (ULTRA.some((f) => new URL(e.request.url).pathname.endsWith(f))) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true, ignoreVary: true }).then((hit) =>
      hit || fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }).catch(() => caches.match('./')),
    ),
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
    },
  };
}

export default defineConfig({
  base: './',
  // Shown on the menu and the About screen (src/version.ts). Raise "version" in package.json with each release.
  define: {
    __VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version),
    __COMMIT__: JSON.stringify(commit()),
    __BUILT__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [offlineServiceWorker()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 800,
  },
});
