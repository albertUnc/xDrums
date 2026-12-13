// Library tab: add songs (up to three tracks each), browse, queue, playlists.
import * as lib from '../library.js';
import { playQueue } from '../state.js';
import { esc, fmtSize, icons, toast } from '../ui.js';

const SLOTS = [
  ['click', 'Click track', 'metronome / count-in'],
  ['song', 'Drumless song', 'main track, required'],
  ['drums', 'Drums only', 'optional'],
];

export function render(el) {
  let songs = [];
  let lists = [];
  let cached = new Set();
  let openList = null;

  el.innerHTML = `
    <section class="library">
      <details class="panel" id="l-add">
        <summary>${icons.plus} Add a song</summary>
        <form id="l-form" class="form">
          <input id="l-name" type="text" placeholder="Song name" autocomplete="off" required>
          ${SLOTS.map(
            ([k, label, hint]) => `
            <label class="file"><span><b>${label}</b><small>${hint}</small></span>
              <input type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg" data-file="${k}">
              <em data-file-name="${k}">Choose file</em>
            </label>`,
          ).join('')}
          <button class="btn primary" type="submit">Add to library</button>
        </form>
        <p class="hint">Only have the normal song? <a class="link" href="#generate">Generate the three tracks</a> from it.</p>
      </details>
      <h2>Songs</h2>
      <div id="l-songs" class="list"></div>
      <h2>Playlists <button class="chip" id="l-newlist">${icons.plus} New</button></h2>
      <div id="l-lists" class="list"></div>
    </section>`;

  const $ = (id) => el.querySelector(id);
  const songById = (id) => songs.find((s) => s.id === id);

  const badge = (song, kind) => {
    const t = song.tracks[kind];
    if (!t) return `<span class="badge off">${lib.KIND_LABEL[kind][0]}</span>`;
    const local = cached.has(`${song.id}/${kind}`);
    const cls = local ? 'ok' : t.cloud ? 'cloud' : 'ok';
    return `<span class="badge ${cls}" title="${esc(t.name)} · ${fmtSize(t.size)}${local ? '' : ' · in cloud'}">${lib.KIND_LABEL[kind][0]}</span>`;
  };

  const uploadBar = (song) => {
    const p = lib.progress[song.id];
    if (!p) return '';
    const vals = Object.values(p);
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    return `<div class="bar"><i style="width:${Math.round(avg * 100)}%"></i></div>`;
  };

  const drawSongs = () => {
    $('#l-songs').innerHTML = songs.length
      ? songs
          .map(
            (s) => `
        <div class="item" data-id="${s.id}">
          <button class="icon-btn small" data-act="play" aria-label="Play ${esc(s.name)}">${icons.play}</button>
          <div class="grow"><b>${esc(s.name)}</b>
            <div class="badges">${lib.KINDS.map((k) => badge(s, k)).join('')}
              ${lib.currentUid() ? `<span class="sync">${s.synced ? icons.cloud : '…'}</span>` : ''}</div>
            ${uploadBar(s)}
          </div>
          <button class="icon-btn small" data-act="rename" aria-label="Rename">${icons.edit}</button>
          <button class="icon-btn small" data-act="add" aria-label="Add to playlist">${icons.plus}</button>
          <button class="icon-btn small danger" data-act="delete" aria-label="Delete">${icons.trash}</button>
        </div>`,
          )
          .join('')
      : '<p class="empty">No songs yet. Add one above.</p>';
  };

  const drawLists = () => {
    $('#l-lists').innerHTML = lists.length
      ? lists
          .map((l) => {
            const items = l.songIds.map(songById).filter(Boolean);
            return `
        <div class="item col" data-list="${l.id}">
          <div class="line">
            <button class="icon-btn small" data-lact="play" aria-label="Play playlist">${icons.play}</button>
            <div class="grow" data-lact="toggle"><b>${esc(l.name)}</b><small>${items.length} songs</small></div>
            <button class="icon-btn small danger" data-lact="delete" aria-label="Delete playlist">${icons.trash}</button>
          </div>
          ${
            openList === l.id
              ? `<ol class="sublist">${items
                  .map((s, i) => `<li>${esc(s.name)}<button class="chip" data-lact="remove" data-i="${i}">Remove</button></li>`)
                  .join('') || '<li class="empty">Empty</li>'}</ol>`
              : ''
          }
        </div>`;
          })
          .join('')
      : '<p class="empty">No playlists yet.</p>';
  };

  async function refresh() {
    [songs, lists, cached] = await Promise.all([lib.listSongs(), lib.getPlaylists(), lib.cachedKeys()]);
    drawSongs();
    drawLists();
  }

  el.querySelectorAll('[data-file]').forEach((input) =>
    input.addEventListener('change', () => {
      el.querySelector(`[data-file-name="${input.dataset.file}"]`).textContent = input.files[0] ? input.files[0].name : 'Choose file';
    }),
  );

  $('#l-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const files = {};
    el.querySelectorAll('[data-file]').forEach((i) => {
      if (i.files[0]) files[i.dataset.file] = i.files[0];
    });
    if (!files.song) return toast('Add the drumless song track', true);
    await lib.addSong($('#l-name').value.trim() || files.song.name.replace(/\.[^.]+$/, ''), files);
    e.target.reset();
    el.querySelectorAll('[data-file-name]').forEach((n) => (n.textContent = 'Choose file'));
    $('#l-add').open = false;
    toast('Song added');
  });

  $('#l-songs').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const song = songById(btn.closest('.item').dataset.id);
    if (btn.dataset.act === 'play') {
      const index = songs.indexOf(song);
      playQueue(songs, index);
      location.hash = '#player';
    } else if (btn.dataset.act === 'rename') {
      const name = prompt('Song name', song.name);
      if (name && name.trim()) lib.renameSong(song.id, name.trim());
    } else if (btn.dataset.act === 'delete') {
      if (confirm(`Delete "${song.name}"${lib.currentUid() ? ' from all your devices' : ''}?`)) lib.deleteSong(song.id);
    } else if (btn.dataset.act === 'add') {
      if (!lists.length) return toast('Create a playlist first', true);
      const pick = prompt(`Add to which playlist?\n${lists.map((l, i) => `${i + 1}. ${l.name}`).join('\n')}`, '1');
      const list = lists[parseInt(pick, 10) - 1];
      if (!list) return;
      if (list.songIds.includes(song.id)) return toast('Already in that playlist');
      await lib.savePlaylists(lists.map((l) => (l === list ? { ...l, songIds: [...l.songIds, song.id] } : l)));
      toast(`Added to ${list.name}`);
    }
  });

  $('#l-newlist').addEventListener('click', async () => {
    const name = prompt('Playlist name');
    if (name && name.trim()) await lib.savePlaylists([...lists, { id: crypto.randomUUID(), name: name.trim(), songIds: [] }]);
  });

  $('#l-lists').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-lact]');
    if (!btn) return;
    const list = lists.find((l) => l.id === btn.closest('[data-list]').dataset.list);
    const act = btn.dataset.lact;
    if (act === 'toggle') {
      openList = openList === list.id ? null : list.id;
      drawLists();
    } else if (act === 'play') {
      const items = list.songIds.map(songById).filter(Boolean);
      if (!items.length) return toast('This playlist is empty', true);
      playQueue(items, 0);
      location.hash = '#player';
    } else if (act === 'delete') {
      if (confirm(`Delete playlist "${list.name}"? The songs stay in your library.`)) {
        await lib.savePlaylists(lists.filter((l) => l !== list));
      }
    } else if (act === 'remove') {
      const i = parseInt(btn.dataset.i, 10);
      await lib.savePlaylists(lists.map((l) => (l === list ? { ...l, songIds: l.songIds.filter((_, n) => n !== i) } : l)));
    }
  });

  const onChange = () => refresh();
  lib.libEvents.addEventListener('changed', onChange);
  lib.libEvents.addEventListener('progress', drawSongs);
  refresh();
  return () => {
    lib.libEvents.removeEventListener('changed', onChange);
    lib.libEvents.removeEventListener('progress', drawSongs);
  };
}
