// Supabase wrapper (Auth, Postgres, Storage), loaded lazily from the CDN so the app
// still works with no build step. Every row and file is scoped to the signed-in user.
import { supabaseConfig } from './config.js';

const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
const BUCKET = 'songs';
let client = null;

export const cloudConfigured = () => Boolean(supabaseConfig.url && supabaseConfig.anonKey);

export async function initCloud() {
  if (!cloudConfigured()) return null;
  if (client) return client;
  const { createClient } = await import(SDK);
  client = createClient(supabaseConfig.url, supabaseConfig.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}

const toUser = (session) =>
  session && session.user
    ? { uid: session.user.id, email: session.user.email, name: (session.user.user_metadata || {}).full_name || null }
    : null;

export async function onUser(cb) {
  const sb = await initCloud();
  if (!sb) return cb(null);
  let last = null;
  const notify = (session) => {
    const user = toUser(session);
    const id = user ? user.uid : null;
    if (id === last) return;
    last = id;
    cb(user);
  };
  const { data } = await sb.auth.getSession();
  notify(data.session);
  sb.auth.onAuthStateChange((_event, session) => notify(session));
}

function check({ error }) {
  if (error) throw error;
}

export async function signInEmail(email, password) {
  const sb = await initCloud();
  check(await sb.auth.signInWithPassword({ email, password }));
}

export async function signUpEmail(email, password) {
  const sb = await initCloud();
  const res = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  check(res);
  if (!res.data.session) throw new Error('Check your email and confirm the address, then sign in.');
}

export async function resetPassword(email) {
  const sb = await initCloud();
  check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
}

export async function signOutUser() {
  const sb = await initCloud();
  check(await sb.auth.signOut());
}

const path = (uid, songId, kind) => `${uid}/${songId}/${kind}`;

export async function listSongs(uid) {
  const sb = await initCloud();
  const res = await sb.from('songs').select('meta').eq('user_id', uid);
  check(res);
  return res.data.map((row) => row.meta);
}

export async function putSong(uid, meta) {
  const sb = await initCloud();
  check(await sb.from('songs').upsert({ id: meta.id, user_id: uid, meta }));
}

// Uses a raw request instead of the SDK so the browser can report upload progress.
export async function uploadTrack(uid, songId, kind, blob, onProgress) {
  const sb = await initCloud();
  const { data } = await sb.auth.getSession();
  if (!data.session) throw new Error('Not signed in');
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${supabaseConfig.url}/storage/v1/object/${BUCKET}/${path(uid, songId, kind)}`);
    xhr.setRequestHeader('Authorization', `Bearer ${data.session.access_token}`);
    xhr.setRequestHeader('apikey', supabaseConfig.anonKey);
    xhr.setRequestHeader('x-upsert', 'true');
    xhr.setRequestHeader('Content-Type', blob.type || 'audio/mpeg');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = `Upload failed (${xhr.status})`;
      try {
        message = JSON.parse(xhr.responseText).message || message;
      } catch (e) {
        /* keep the status message */
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error('Upload failed (network)'));
    xhr.send(blob);
  });
}

export async function downloadTrack(uid, songId, kind) {
  const sb = await initCloud();
  const res = await sb.storage.from(BUCKET).download(path(uid, songId, kind));
  check(res);
  return res.data;
}

export async function deleteSong(uid, song) {
  const sb = await initCloud();
  const files = Object.keys(song.tracks || {}).map((kind) => path(uid, song.id, kind));
  if (files.length) check(await sb.storage.from(BUCKET).remove(files));
  check(await sb.from('songs').delete().eq('id', song.id).eq('user_id', uid));
}

export async function getPlaylists(uid) {
  const sb = await initCloud();
  const res = await sb.from('playlists').select('data').eq('user_id', uid).maybeSingle();
  check(res);
  return res.data ? res.data.data : null;
}

export async function setPlaylists(uid, data) {
  const sb = await initCloud();
  check(await sb.from('playlists').upsert({ user_id: uid, data }));
}
