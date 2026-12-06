// Spotify tab: connect, browse playlists, play in this browser, and layer a local
// song's click/drum tracks over a Spotify track.
import * as sp from '../spotify.js';
import * as lib from '../library.js';
import { engine, loadSong, startPlayback } from '../state.js';
import { esc, fmtTime, icons, toast } from '../ui.js';

export function render(el) {
  if (!sp.configured()) {
    el.innerHTML = `<section class="panel"><h2>Spotify not set up</h2>
      <p>Add your Spotify Client ID in <code>js/config.js</code> (see the README) to enable this tab.</p></section>`;
    return;
  }
  if (!sp.connected()) {
    el.innerHTML = `<section class="panel"><h2>Spotify</h2>
      <p>Sign in with your Premium account to browse your playlists and play them here.</p>
      <button class="btn primary" id="s-login">Connect Spotify</button>
      <p class="hint">Redirect URI to register: <code>${esc(sp.redirectUri())}</code></p></section>`;
    el.querySelector('#s-login').addEventListener('click', () => sp.login());
    return;
  }

  el.innerHTML = `
    <section class="spotify">
      <div class="panel">
        <div class="row between"><b id="s-user">Spotify</b><button class="link" id="s-out">Disconnect</button></div>
        <div class="row">
          <button class="btn" id="s-start">Use this browser as a speaker</button>
          <select id="s-dev"><option value="">Choose a device…</option></select>
        </div>
        <p class="hint" id="s-hint"></p>
      </div>
      <div class="panel now-sp" id="s-now" hidden>
        <div class="grow"><b id="s-title"></b><small id="s-artist"></small></div>
        <button class="icon-btn" id="s-pp" aria-label="Play or pause"></button>
        <input id="s-seek" type="range" min="0" max="1000" value="0">
        <span class="time" id="s-time"></span>
      </div>
      <div class="panel form">
        <h2>Layer drum tracks</h2>
        <p class="hint">Plays a song from your library (click and/or drums) in time with the Spotify track. Spotify's audio cannot be locked to ours sample-by-sample, so use the offset to line them up.</p>
        <select id="s-layer"><option value="">No layer</option></select>
        <div class="row"><label for="s-off">Offset</label><input id="s-off" class="num" type="number" value="0" step="10" inputmode="numeric"><span class="unit">ms</span></div>
      </div>
      <div class="panel form">
        <input id="s-q" type="search" placeholder="Search Spotify tracks">
        <div id="s-results" class="list"></div>
      </div>
      <h2>Your playlists</h2>
      <div id="s-lists" class="list"><p class="empty">Loading…</p></div>
      <div id="s-tracks" class="list"></div>
    </section>`;

  const $ = (id) => el.querySelector(id);
  let layerSong = null;
  let timer;

  const trackRow = (t, ctx) => `
    <div class="item" data-uri="${esc(t.uri)}" ${ctx ? `data-ctx="${esc(ctx)}"` : ''}>
      <button class="icon-btn small" data-play aria-label="Play">${icons.play}</button>
      <div class="grow"><b>${esc(t.name)}</b><small>${esc((t.artists || []).map((a) => a.name).join(', '))}</small></div>
    </div>`;

  async function playUri(uri, ctx) {
    try {
      if (!sp.sdkDeviceId() && !$('#s-dev').value) await ensurePlayer();
      const device = $('#s-dev').value || sp.sdkDeviceId() || undefined;
      const body = ctx ? { context_uri: ctx, offset: { uri } } : { uris: [uri] };
      await sp.play(body, device);
      if (layerSong) await startLayer();
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function ensurePlayer() {
    await sp.startPlayer();
    for (let i = 0; i < 30 && !sp.sdkDeviceId(); i++) await new Promise((r) => setTimeout(r, 200));
    if (!sp.sdkDeviceId()) throw new Error('This browser cannot play Spotify. Pick another device in the list.');
  }

  // Waits for Spotify to actually start, then starts the local tracks at the same position.
  async function startLayer() {
    for (let i = 0; i < 40 && sp.playback.paused; i++) await new Promise((r) => setTimeout(r, 100));
    const offset = parseInt($('#s-off').value, 10) || 0;
    engine.seek(Math.max(0, (sp.livePosition() + offset) / 1000));
    await startPlayback();
  }

  async function loadDevices() {
    try {
      const list = await sp.devices();
      $('#s-dev').innerHTML =
        '<option value="">Choose a device…</option>' + list.map((d) => `<option value="${d.id}">${esc(d.name)}${d.is_active ? ' (active)' : ''}</option>`).join('');
    } catch (e) {
      /* device list is optional */
    }
  }

  const drawNow = () => {
    const t = sp.playback.track;
    $('#s-now').hidden = !t;
    if (!t) return;
    $('#s-title').textContent = t.name;
    $('#s-artist').textContent = t.artists.map((a) => a.name).join(', ');
    $('#s-pp').innerHTML = sp.playback.paused ? icons.play : icons.pause;
  };
  const drawTime = () => {
    const d = sp.playback.duration;
    const p = sp.livePosition();
    if (document.activeElement !== $('#s-seek')) $('#s-seek').value = d ? Math.round((p / d) * 1000) : 0;
    $('#s-time').textContent = `${fmtTime(p / 1000)} / ${fmtTime(d / 1000)}`;
  };

  $('#s-out').addEventListener('click', () => {
    clearInterval(timer);
    sp.logout();
    render(el);
  });
  $('#s-start').addEventListener('click', async () => {
    try {
      await ensurePlayer();
      toast('This browser is ready as a Spotify speaker');
      loadDevices();
    } catch (e) {
      toast(e.message, true);
    }
  });
  $('#s-dev').addEventListener('change', async (e) => {
    if (e.target.value) await sp.transfer(e.target.value).catch((err) => toast(err.message, true));
  });
  $('#s-pp').addEventListener('click', async () => {
    try {
      if (sp.playback.paused) {
        await sp.resume();
        if (layerSong) await startLayer();
      } else {
        await sp.pause();
        engine.pause();
      }
    } catch (e) {
      toast(e.message, true);
    }
  });
  $('#s-seek').addEventListener('change', (e) => {
    const ms = (e.target.value / 1000) * sp.playback.duration;
    sp.seek(ms).catch((err) => toast(err.message, true));
    if (layerSong) engine.seek((ms + (parseInt($('#s-off').value, 10) || 0)) / 1000);
  });

  $('#s-layer').addEventListener('change', async (e) => {
    layerSong = e.target.value ? await lib.getSong(e.target.value) : null;
    if (layerSong) {
      await loadSong(layerSong);
      engine.setMuted('song', true);
      toast('Click and drums will play with Spotify. The drumless track is muted.');
    }
  });

  $('#s-q').addEventListener('change', async (e) => {
    const q = e.target.value.trim();
    if (!q) return ($('#s-results').innerHTML = '');
    try {
      $('#s-results').innerHTML = (await sp.search(q)).map((t) => trackRow(t)).join('');
    } catch (err) {
      toast(err.message, true);
    }
  });

  $('.spotify').addEventListener('click', async (e) => {
    const play = e.target.closest('[data-play]');
    if (play) {
      const row = play.closest('.item');
      return playUri(row.dataset.uri, row.dataset.ctx);
    }
    const pl = e.target.closest('[data-pl]');
    if (pl) {
      $('#s-tracks').innerHTML = '<p class="empty">Loading…</p>';
      try {
        const tracks = await sp.playlistTracks(pl.dataset.pl);
        $('#s-tracks').innerHTML = `<h2>${esc(pl.dataset.name)}</h2>` +
          (tracks.length ? tracks.map((t) => trackRow(t, `spotify:playlist:${pl.dataset.pl}`)).join('') : '<p class="empty">No tracks available (Spotify only shares tracks of playlists you own or collaborate on).</p>');
        $('#s-tracks').scrollIntoView({ behavior: 'smooth' });
      } catch (err) {
        $('#s-tracks').innerHTML = '';
        toast(err.message, true);
      }
    }
  });

  sp.me().then((u) => {
    $('#s-user').textContent = `Spotify: ${u.display_name || u.id}`;
    if (u.product && u.product !== 'premium') $('#s-hint').textContent = 'This account is not Premium. Spotify only allows in-app playback for Premium.';
  }).catch((e) => toast(e.message, true));
  sp.playlists().then((all) => {
    $('#s-lists').innerHTML = all.length
      ? all.map((p) => `<button class="item btn-row" data-pl="${p.id}" data-name="${esc(p.name)}"><div class="grow"><b>${esc(p.name)}</b></div></button>`).join('')
      : '<p class="empty">No playlists found.</p>';
  }).catch((e) => ($('#s-lists').innerHTML = `<p class="empty">${esc(e.message)}</p>`));
  lib.listSongs().then((songs) => {
    $('#s-layer').innerHTML += songs.filter((s) => s.tracks.click || s.tracks.drums).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  });
  loadDevices();

  sp.spotifyEvents.addEventListener('state', drawNow);
  sp.spotifyEvents.addEventListener('ready', loadDevices);
  sp.spotifyEvents.addEventListener('error', (e) => toast(e.detail.message, true));
  timer = setInterval(drawTime, 500);
  drawNow();
  return () => {
    clearInterval(timer);
    sp.spotifyEvents.removeEventListener('state', drawNow);
    sp.spotifyEvents.removeEventListener('ready', loadDevices);
  };
}
