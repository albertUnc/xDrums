// Network-first for the app's own files so updates show up right away; the cache is only the offline fallback.
const CACHE = 'xdrums-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/config.js', 'js/db.js', 'js/cloud.js', 'js/library.js', 'js/engine.js',
  'js/metronome.js', 'js/spotify.js', 'js/state.js', 'js/ui.js',
  'js/views/player.js', 'js/views/library.js', 'js/views/generate.js', 'js/views/metronome.js', 'js/views/spotify.js', 'js/views/account.js',
  'js/gen/audio.js', 'js/gen/beatmap.js', 'js/gen/beats.js', 'js/gen/click.js', 'js/gen/editor.js', 'js/gen/export.js',
  'js/gen/models.js', 'js/gen/player.js', 'js/gen/separate.js', 'js/gen/timeline.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('index.html'))),
  );
});
