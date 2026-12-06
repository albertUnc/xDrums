// Spotify: PKCE login (no client secret, safe for a static site), Web API calls, and the
// Web Playback SDK, which turns this browser tab into a Spotify Connect device (Premium only).
import { spotifyConfig } from './config.js';

const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const STORE = 'xdrums.spotify';
const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-playback-state',
  'user-modify-playback-state',
].join(' ');

export const spotifyEvents = new EventTarget();
const emit = (name, detail) => spotifyEvents.dispatchEvent(new CustomEvent(name, { detail }));

let tokens = JSON.parse(localStorage.getItem(STORE) || 'null');
let player = null;
let deviceId = null;
export const playback = { paused: true, position: 0, duration: 0, track: null, stamp: 0 };

export const configured = () => Boolean(spotifyConfig.clientId);
export const connected = () => Boolean(tokens);
export const redirectUri = () => location.origin + location.pathname;
export const sdkDeviceId = () => deviceId;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function randomString(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function login() {
  const verifier = randomString(64);
  localStorage.setItem(`${STORE}.verifier`, verifier);
  const params = new URLSearchParams({
    client_id: spotifyConfig.clientId,
    response_type: 'code',
    redirect_uri: redirectUri(),
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
  });
  location.href = `${ACCOUNTS}/authorize?${params}`;
}

export function logout() {
  tokens = null;
  localStorage.removeItem(STORE);
  if (player) player.disconnect();
  player = null;
  deviceId = null;
  emit('state');
}

async function tokenRequest(body) {
  const res = await fetch(`${ACCOUNTS}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: spotifyConfig.clientId, ...body }),
  });
  if (!res.ok) throw new Error('Spotify login failed');
  const json = await res.json();
  tokens = {
    access: json.access_token,
    refresh: json.refresh_token || (tokens && tokens.refresh),
    expires: Date.now() + json.expires_in * 1000 - 30000,
  };
  localStorage.setItem(STORE, JSON.stringify(tokens));
}

// Call once on startup: finishes the login if Spotify just redirected back here.
export async function handleRedirect() {
  const query = new URLSearchParams(location.search);
  if (!query.has('code') && !query.has('error')) return null;
  const code = query.get('code');
  history.replaceState({}, '', location.pathname + location.hash);
  if (!code) return { error: query.get('error') };
  try {
    await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
      code_verifier: localStorage.getItem(`${STORE}.verifier`),
    });
    return { ok: true };
  } catch (e) {
    return { error: e.message };
  }
}

async function accessToken() {
  if (!tokens) return null;
  if (Date.now() > tokens.expires) await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh });
  return tokens.access;
}

async function api(path, options = {}) {
  const token = await accessToken();
  if (!token) throw new Error('Not connected to Spotify');
  const res = await fetch(API + path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 401) {
    logout();
    throw new Error('Spotify session expired');
  }
  if (res.status === 204 || res.status === 202) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error((json && json.error && json.error.message) || `Spotify error ${res.status}`);
  return json;
}

export const me = () => api('/me');
export const devices = async () => (await api('/me/player/devices')).devices;
export const search = async (q) => (await api(`/search?type=track&limit=20&q=${encodeURIComponent(q)}`)).tracks.items;

export async function playlists() {
  const out = [];
  let url = '/me/playlists?limit=50';
  while (url && out.length < 200) {
    const page = await api(url);
    out.push(...page.items.filter(Boolean));
    url = page.next ? page.next.replace(API, '') : null;
  }
  return out;
}

// Spotify renamed the playlist "tracks" endpoint to "items" for newer apps.
export async function playlistTracks(id) {
  let page;
  try {
    page = await api(`/playlists/${id}/items?limit=100`);
  } catch (e) {
    page = await api(`/playlists/${id}/tracks?limit=100`);
  }
  return page.items.map((row) => row.item || row.track).filter((t) => t && t.uri && t.type !== 'episode');
}

export async function play(body, device) {
  const target = device || deviceId;
  await api(`/me/player/play${target ? `?device_id=${target}` : ''}`, { method: 'PUT', body });
}

export const pause = () => api('/me/player/pause', { method: 'PUT' });
export const resume = () => api('/me/player/play', { method: 'PUT' });
export const seek = (ms) => api(`/me/player/seek?position_ms=${Math.round(ms)}`, { method: 'PUT' });
export const transfer = (id) => api('/me/player', { method: 'PUT', body: { device_ids: [id], play: true } });

export function livePosition() {
  return playback.paused ? playback.position : playback.position + (Date.now() - playback.stamp);
}

function loadSdk() {
  return new Promise((resolve, reject) => {
    if (window.Spotify) return resolve();
    window.onSpotifyWebPlaybackSDKReady = resolve;
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    s.onerror = () => reject(new Error('Could not load the Spotify player'));
    document.head.appendChild(s);
  });
}

// Creates the in-browser Spotify device. Must be triggered by a click on phones.
export async function startPlayer() {
  if (player || !tokens) return;
  await loadSdk();
  player = new window.Spotify.Player({
    name: 'xDrums',
    getOAuthToken: (cb) => accessToken().then(cb),
    volume: 0.8,
  });
  player.addListener('ready', (e) => {
    deviceId = e.device_id;
    emit('ready');
  });
  player.addListener('not_ready', () => {
    deviceId = null;
    emit('ready');
  });
  player.addListener('player_state_changed', (s) => {
    if (!s) return;
    playback.paused = s.paused;
    playback.position = s.position;
    playback.duration = s.duration;
    playback.track = s.track_window.current_track;
    playback.stamp = Date.now();
    emit('state');
  });
  for (const type of ['initialization_error', 'authentication_error', 'account_error', 'playback_error']) {
    player.addListener(type, (e) => emit('error', new Error(`${type}: ${e.message}`)));
  }
  await player.connect();
  if (player.activateElement) player.activateElement();
}
