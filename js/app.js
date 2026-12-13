// App shell: tab routing, sign-in state, keyboard shortcuts, service worker.
import { onUser, cloudConfigured } from './cloud.js';
import * as lib from './library.js';
import * as sp from './spotify.js';
import { app, engine, startPlayback, step } from './state.js';
import { icons, toast } from './ui.js';
import * as playerView from './views/player.js';
import * as libraryView from './views/library.js';
import * as generateView from './views/generate.js';
import * as spotifyView from './views/spotify.js';
import * as metronomeView from './views/metronome.js';
import * as accountView from './views/account.js';

const TABS = [
  ['player', 'Player', icons.player, playerView],
  ['library', 'Library', icons.library, libraryView],
  ['generate', 'Generate', icons.generate, generateView],
  ['metronome', 'Metronome', icons.metronome, metronomeView],
  ['spotify', 'Spotify', icons.spotify, spotifyView],
  ['account', 'Account', icons.account, accountView],
];

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
let cleanup = null;

tabs.innerHTML = TABS.map(([id, label, icon]) => `<a href="#${id}" data-tab="${id}">${icon}<span>${label}</span></a>`).join('');

function route() {
  const id = (location.hash || '#player').slice(1);
  const tab = TABS.find((t) => t[0] === id) || TABS[0];
  if (cleanup) cleanup();
  view.replaceChildren();
  view.scrollTop = 0;
  cleanup = tab[3].render(view) || null;
  tabs.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab[0]));
  document.getElementById('app').classList.toggle('wide', tab[0] === 'generate');
}

function updateStatus() {
  const el = document.getElementById('status');
  el.textContent = !cloudConfigured() ? 'Local' : app.user ? 'Synced' : 'Guest';
  el.classList.toggle('on', Boolean(app.user));
}

window.addEventListener('hashchange', route);

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  const handlers = {
    ' ': () => (engine.playing ? engine.pause() : startPlayback()),
    ArrowLeft: () => engine.seek(engine.position - 5),
    ArrowRight: () => engine.seek(engine.position + 5),
    '1': () => engine.setMuted('click', !engine.tracks.click.muted),
    '2': () => engine.setMuted('song', !engine.tracks.song.muted),
    '3': () => engine.setMuted('drums', !engine.tracks.drums.muted),
    l: () => engine.setLoopOn(!engine.loop.on),
    '[': () => engine.setLoopPoint('a', engine.position),
    ']': () => engine.setLoopPoint('b', engine.position),
    n: () => step(1),
    p: () => step(-1),
  };
  const fn = handlers[e.key];
  if (fn) {
    e.preventDefault();
    fn();
  }
});

lib.libEvents.addEventListener('error', (e) => toast(e.detail.message || 'Sync problem', true));

async function start() {
  const result = await sp.handleRedirect();
  if (result && result.error) toast(`Spotify: ${result.error}`, true);
  if (result && result.ok) location.hash = '#spotify';
  route();
  updateStatus();
  await onUser(async (user) => {
    app.user = user;
    lib.setUser(user);
    updateStatus();
    window.dispatchEvent(new Event('xdrums-user'));
    if (user) await lib.syncDown();
  });
}

start();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
