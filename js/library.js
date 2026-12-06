// Song and playlist library. Local copy lives in IndexedDB (works offline);
// when signed in, songs are mirrored to the cloud and pulled on other devices.
import { dbFor } from './db.js';
import * as cloud from './cloud.js';

export const KINDS = ['click', 'song', 'drums'];
export const KIND_LABEL = { click: 'Click', song: 'Drumless', drums: 'Drums' };
export const libEvents = new EventTarget();
export const progress = {}; // songId -> { kind: 0..1 } while uploading

const emit = (name, detail) => libEvents.dispatchEvent(new CustomEvent(name, { detail }));
let uid = null;
const db = () => dbFor(uid || 'guest');
const blobKey = (id, kind) => `${id}/${kind}`;

const pushing = new Set();

export const currentUid = () => uid;

export function setUser(user) {
  uid = user ? user.uid : null;
  emit('changed');
}

export async function listSongs() {
  const songs = await db().all('songs');
  return songs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export const getSong = (id) => db().get('songs', id);

export async function cachedKeys() {
  return new Set(await db().keys('blobs'));
}

export async function addSong(name, files) {
  const id = crypto.randomUUID();
  const tracks = {};
  for (const kind of KINDS) {
    const f = files[kind];
    if (!f) continue;
    await db().put('blobs', f, blobKey(id, kind));
    tracks[kind] = { name: f.name, size: f.size, type: f.type, cloud: false };
  }
  const now = Date.now();
  const song = { id, name, createdAt: now, updatedAt: now, synced: false, tracks };
  await db().put('songs', song);
  emit('changed');
  if (uid) pushSong(id);
  return song;
}

export async function renameSong(id, name) {
  const song = await getSong(id);
  if (!song) return;
  song.name = name;
  song.updatedAt = Date.now();
  await db().put('songs', song);
  emit('changed');
  if (uid && song.synced) cloud.putSong(uid, publicMeta(song)).catch((e) => emit('error', e));
}

function publicMeta(song) {
  const tracks = {};
  for (const [kind, t] of Object.entries(song.tracks)) tracks[kind] = { name: t.name, size: t.size, type: t.type };
  return { id: song.id, name: song.name, createdAt: song.createdAt, updatedAt: song.updatedAt, tracks };
}

// Uploads every track that is not in the cloud yet, then publishes the song's metadata.
export async function pushSong(id) {
  const owner = uid;
  if (!owner || pushing.has(id)) return;
  pushing.add(id);
  try {
    const song = await getSong(id);
    if (!song) return;
    progress[id] = progress[id] || {};
    for (const kind of Object.keys(song.tracks)) {
      if (song.tracks[kind].cloud) continue;
      const blob = await db().get('blobs', blobKey(id, kind));
      if (!blob) continue;
      await cloud.uploadTrack(owner, id, kind, blob, (p) => {
        progress[id][kind] = p;
        emit('progress', { id });
      });
      song.tracks[kind].cloud = true;
      await db().put('songs', song);
    }
    await cloud.putSong(owner, publicMeta(song));
    song.synced = true;
    await db().put('songs', song);
  } catch (e) {
    emit('error', e);
  } finally {
    pushing.delete(id);
    delete progress[id];
    emit('changed');
  }
}

export async function getTrackBlob(song, kind) {
  const cached = await db().get('blobs', blobKey(song.id, kind));
  if (cached) return cached;
  if (uid && song.tracks[kind] && song.tracks[kind].cloud) {
    const blob = await cloud.downloadTrack(uid, song.id, kind);
    await db().put('blobs', blob, blobKey(song.id, kind));
    emit('changed');
    return blob;
  }
  return null;
}

async function removeLocal(song) {
  for (const kind of Object.keys(song.tracks)) await db().del('blobs', blobKey(song.id, kind));
  await db().del('songs', song.id);
}

export async function deleteSong(id) {
  const song = await getSong(id);
  if (!song) return;
  await removeLocal(song);
  const lists = await getPlaylists();
  if (lists.some((l) => l.songIds.includes(id))) {
    await savePlaylists(lists.map((l) => ({ ...l, songIds: l.songIds.filter((s) => s !== id) })));
  }
  emit('changed');
  if (uid && song.synced) cloud.deleteSong(uid, song).catch((e) => emit('error', e));
}

export async function getPlaylists() {
  const rec = await db().get('kv', 'playlists');
  return rec ? rec.items : [];
}

export async function savePlaylists(items) {
  const rec = { items, updatedAt: Date.now() };
  await db().put('kv', rec, 'playlists');
  emit('changed');
  if (uid) cloud.setPlaylists(uid, rec).catch((e) => emit('error', e));
}

async function syncPlaylists() {
  const remote = await cloud.getPlaylists(uid);
  const local = await db().get('kv', 'playlists');
  if (remote && (!local || remote.updatedAt > local.updatedAt)) await db().put('kv', remote, 'playlists');
  else if (local && (!remote || local.updatedAt > remote.updatedAt)) await cloud.setPlaylists(uid, local);
}

// Pulls the account's songs, removes songs deleted elsewhere, pushes anything not uploaded yet.
export async function syncDown() {
  if (!uid) return;
  try {
    const remote = await cloud.listSongs(uid);
    const remoteIds = new Set(remote.map((r) => r.id));
    const local = await listSongs();
    const localById = new Map(local.map((s) => [s.id, s]));

    for (const r of remote) {
      const mine = localById.get(r.id);
      if (!mine) {
        const tracks = {};
        for (const [kind, t] of Object.entries(r.tracks || {})) tracks[kind] = { ...t, cloud: true };
        await db().put('songs', { ...r, synced: true, tracks });
      } else if ((r.updatedAt || 0) > (mine.updatedAt || 0)) {
        await db().put('songs', { ...mine, name: r.name, updatedAt: r.updatedAt });
      }
    }
    for (const s of local) {
      if (s.synced && !remoteIds.has(s.id)) await removeLocal(s);
      else if (!s.synced) pushSong(s.id);
    }
    await syncPlaylists();
  } catch (e) {
    emit('error', e);
  }
  emit('changed');
}

// Copies songs made while signed out into the current account.
export async function importGuest() {
  if (!uid) return 0;
  const guest = dbFor('guest');
  const songs = await guest.all('songs');
  let count = 0;
  for (const s of songs) {
    if (await getSong(s.id)) continue;
    for (const kind of Object.keys(s.tracks)) {
      const blob = await guest.get('blobs', blobKey(s.id, kind));
      if (blob) await db().put('blobs', blob, blobKey(s.id, kind));
    }
    const tracks = {};
    for (const [kind, t] of Object.entries(s.tracks)) tracks[kind] = { ...t, cloud: false };
    await db().put('songs', { ...s, synced: false, tracks });
    pushSong(s.id);
    count += 1;
  }
  emit('changed');
  return count;
}

export async function guestSongCount() {
  return (await dbFor('guest').all('songs')).length;
}
