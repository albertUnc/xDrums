// Shared application state: one audio engine, one metronome, the play queue and settings.
import { Engine } from './engine.js';
import { Metronome } from './metronome.js';
import { getTrackBlob, KINDS } from './library.js';
import { toast } from './ui.js';

export const engine = new Engine();
export const metro = new Metronome(engine.ctx, engine.master);
metro.onRunChange = (running) => engine.holdOutput(running);
export const bus = new EventTarget();
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = (name, fn) => {
  const handler = (e) => fn(e.detail);
  bus.addEventListener(name, handler);
  return () => bus.removeEventListener(name, handler);
};

const SETTINGS_KEY = 'xdrums.settings';
export const settings = { countIn: false, countInBars: 1, bridge: true, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
export function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  engine.setBridge(settings.bridge);
}
engine.setBridge(settings.bridge);

export const app = { user: null };
export const player = { queue: [], index: -1, song: null, loading: false };

export async function loadSong(song) {
  player.loading = true;
  emit('song');
  try {
    const blobs = {};
    for (const kind of KINDS) {
      if (song.tracks[kind]) {
        toast(`Loading ${song.name}…`);
        blobs[kind] = await getTrackBlob(song, kind);
      }
    }
    await engine.load(blobs);
    player.song = song;
    updateMediaSession();
  } catch (e) {
    toast(e.message, true);
  } finally {
    player.loading = false;
    emit('song');
  }
}

export async function playQueue(songs, index = 0, autoplay = true) {
  player.queue = songs;
  player.index = index;
  await loadSong(songs[index]);
  if (autoplay) await startPlayback();
}

export async function startPlayback() {
  if (!engine.hasAudio) return;
  if (settings.countIn && engine.position < 0.5) {
    await engine.ctx.resume();
    const finished = await metro.start({ bars: settings.countInBars });
    if (!finished) return;
  }
  await engine.play();
}

export async function step(delta) {
  const next = player.index + delta;
  if (next < 0 || next >= player.queue.length) return false;
  player.index = next;
  const wasPlaying = engine.playing;
  await loadSong(player.queue[next]);
  if (wasPlaying || delta > 0) await startPlayback();
  return true;
}

engine.addEventListener('ended', () => step(1));

function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: player.song ? player.song.name : 'xDrums', artist: 'xDrums' });
  const handlers = {
    play: () => startPlayback(),
    pause: () => engine.pause(),
    previoustrack: () => step(-1),
    nexttrack: () => step(1),
    seekto: (d) => engine.seek(d.seekTime),
  };
  for (const [action, fn] of Object.entries(handlers)) {
    try {
      navigator.mediaSession.setActionHandler(action, fn);
    } catch (e) {
      /* action not supported on this browser */
    }
  }
}

engine.addEventListener('state', () => {
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = engine.playing ? 'playing' : 'paused';
});
