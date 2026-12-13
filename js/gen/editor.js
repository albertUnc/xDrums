// Beat editor: the timeline, preview transport and the tools that fix the click grid.
import * as bm from './beatmap.js';
import { Timeline, LANES, RULER_H } from './timeline.js';
import { Auditioner } from './player.js';
import { DEFAULT_CLICK, SOUNDS } from './click.js';
import { FORMATS, saveToLibrary } from './export.js';
import { engine } from '../state.js';
import { esc, icons, toast } from '../ui.js';

const defaultLane = () => ({ vol: 1, mute: false, solo: false });

function makeState(session) {
  return {
    session,
    beats: session.beats,
    sel: -1,
    undo: [],
    redo: [],
    click: { ...DEFAULT_CLICK },
    lane: { click: defaultLane(), rest: defaultLane(), drums: defaultLane() },
    view: { start: 0, pps: 60 },
    pos: 0,
    follow: true,
    source: session.detectSource || 'mix',
  };
}

const fmtTime = (t) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};

export function mountEditor(el, session, hooks) {
  const st = (session.ed = session.ed || makeState(session));
  st.session = session;
  const player = new Auditioner(st);

  el.innerHTML = `
    <section class="editor">
      <div class="ed-top">
        <button class="icon-btn small" data-a="rewind" aria-label="Back to start">${icons.prev}</button>
        <button class="icon-btn big" id="e-play" data-a="play" aria-label="Play">${icons.play}</button>
        <div class="ed-read"><b id="e-pos">1:1</b><small>bar : beat</small></div>
        <div class="ed-read"><b id="e-bpm">0</b><small>clicks/min</small></div>
        <div class="ed-read"><b id="e-time">0:00.0</b><small>time</small></div>
      </div>
      <div class="ed-bar2">
        <button class="chip" data-a="undo" id="e-undo">Undo</button>
        <button class="chip" data-a="redo" id="e-redo">Redo</button>
        <span class="grow"></span>
        <button class="chip" data-a="zoom-out" aria-label="Zoom out">−</button>
        <button class="chip" data-a="zoom-in" aria-label="Zoom in">+</button>
        <button class="chip" data-a="fit">Fit</button>
        <label class="check"><input type="checkbox" id="e-follow"> Follow</label>
      </div>
      <div class="ed-wrap">
        <div class="ed-gutter" id="e-gutter"></div>
        <div class="ed-canvas" id="e-canvas"></div>
      </div>
      <div class="ed-over" id="e-over"></div>
      <div class="ed-info" id="e-info"></div>
      <div class="ed-meters" id="e-meters"></div>
      <p class="hint">Drag a beat to move it, drag empty space to pan, tap to place the playhead, Ctrl + wheel to zoom.
        Keys: Space play, I add a beat, D bar start, Delete remove, [ ] select, arrows nudge, 1 2 3 mute lanes.</p>

      <div id="e-tools">
      <details class="panel" open>
        <summary>Beats and bars</summary>
        <div class="chips">
          <button class="chip" data-a="insert">Add beat at playhead</button>
          <button class="chip" data-a="delete">Delete beat</button>
          <button class="chip" data-a="downbeat">Bar start on/off</button>
          <button class="chip" data-a="tohead">Move beat to playhead</button>
          <button class="chip" data-a="preview">Preview here</button>
        </div>
        <div class="row"><label for="e-bar">Beats per bar</label>
          <input id="e-bar" class="num" type="number" min="1" max="32" value="4">
          <button class="chip" data-a="bar-one">This bar</button>
          <button class="chip" data-a="bar-end">From here to end</button></div>
        <p class="hint">Bars start at the selected beat (or the beat nearest the playhead).</p>
      </details>

      <details class="panel">
        <summary>Tempo and alignment</summary>
        <div class="chips">
          <button class="chip" data-a="double">Double clicks</button>
          <button class="chip" data-a="halve">Halve clicks</button>
          <button class="chip" data-a="snap">Align to drum hits</button>
          <button class="chip" data-a="smooth">Smooth jitter</button>
          <button class="chip" data-a="steady">Steady tempo</button>
          <button class="chip" data-a="extend">Fill to start / end</button>
        </div>
        <div class="row"><label for="e-shift">Shift all</label>
          <input id="e-shift" class="num" type="number" min="1" max="500" value="10"> <span class="unit">ms</span>
          <button class="chip" data-a="shift-">Earlier</button>
          <button class="chip" data-a="shift+">Later</button></div>
        <div class="row"><label for="e-src">Detect from</label>
          <select id="e-src"><option value="mix">Full mix</option><option value="drums">Drums only</option></select>
          <button class="btn" data-a="redetect">Re-detect beats</button></div>
        <p class="hint">Steady tempo makes one constant tempo, for songs recorded to a click. Smooth jitter keeps tempo drift.</p>
      </details>

      <details class="panel">
        <summary>Click sound</summary>
        <div class="row"><label for="e-sound">Sound</label><select id="e-sound">
          ${Object.entries(SOUNDS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
        <div class="row"><label for="e-strong">Bar start</label><input id="e-strong" type="range" min="0" max="1" step="0.05"></div>
        <div class="row"><label for="e-weak">Other beats</label><input id="e-weak" type="range" min="0" max="1" step="0.05"></div>
        <div class="row"><label for="e-sub">Subdivide</label><select id="e-sub">
          <option value="1">Off</option><option value="2">2 per beat</option><option value="3">3 per beat</option><option value="4">4 per beat</option></select></div>
        <p class="hint">Like a DAW metronome: it follows the tempo map, the first beat of each bar gets the strong sound.</p>
      </details>

      <details class="panel" open>
        <summary>Add to library</summary>
        <div class="form">
          <input id="e-name" type="text" placeholder="Song name" autocomplete="off">
          <select id="e-fmt">${Object.entries(FORMATS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select>
          <button class="btn primary" data-a="save" id="e-save">Add to library</button>
          <div class="bar" id="e-saveprog" hidden><i></i></div>
          <button class="chip" data-a="discard">Discard and start over</button>
        </div>
      </details>
      </div>
    </section>`;

  const root = el.querySelector('.editor');
  const $ = (id) => root.querySelector(id);
  const tl = new Timeline($('#e-canvas'), st, {
    onSelect: (i) => select(i),
    onSeek: (t) => seek(t),
    onLiveEdit: () => {
      updateInfo();
    },
    onCommitMove: (base) => {
      st.undo.push(base);
      if (st.undo.length > 100) st.undo.shift();
      st.redo = [];
      refresh();
    },
  });
  tl.attachOverview($('#e-over'));

  // lane controls next to the canvas
  let top = RULER_H;
  $('#e-gutter').innerHTML = `<div class="ed-ruler-label" style="height:${RULER_H}px">bars<br>time</div>${LANES.map((l) => {
    const html = `<div class="ed-lane" style="height:${l.h}px" data-lane="${l.key}">
      <b>${l.label}</b>
      <div class="ms"><button class="mini" data-m="${l.key}" aria-pressed="false" aria-label="Mute ${l.label}">M</button>
      <button class="mini" data-s="${l.key}" aria-pressed="false" aria-label="Solo ${l.label}">S</button></div>
      <input type="range" min="0" max="1.5" step="0.05" value="1" data-v="${l.key}" aria-label="${l.label} volume"></div>`;
    top += l.h;
    return html;
  }).join('')}`;

  // ---- state helpers ----
  const clampSel = (i) => (i >= 0 && i < st.beats.length ? i : -1);
  const target = () => (st.sel >= 0 ? st.sel : Math.max(0, bm.nearestIndex(st.beats, st.pos)));

  function refresh() {
    st.sel = clampSel(st.sel);
    tl.invalidateBeats();
    updateInfo();
    updateMeters();
    readouts();
    $('#e-undo').disabled = !st.undo.length;
    $('#e-redo').disabled = !st.redo.length;
  }

  function commit(next, sel = st.sel) {
    if (next === st.beats) return;
    st.undo.push(st.beats);
    if (st.undo.length > 100) st.undo.shift();
    st.redo = [];
    st.beats = next;
    st.sel = sel;
    refresh();
  }

  function select(i) {
    st.sel = clampSel(i);
    tl.invalidate();
    updateInfo();
  }

  function seek(t) {
    st.pos = Math.max(0, Math.min(tl.duration(), t));
    player.seek(st.pos);
    tl.invalidate();
    readouts();
  }

  function updateInfo() {
    const beats = st.beats;
    const num = tl.numbers();
    if (st.sel >= 0 && st.sel < beats.length) {
      const i = st.sel;
      $('#e-info').innerHTML = `<b>Beat ${i + 1}</b> of ${beats.length} · bar ${num.bar[i]}, beat ${num.beat[i]}${beats[i].d ? ' (bar start)' : ''} · ${bm.bpmAt(beats, i).toFixed(1)} clicks/min · ${beats[i].t.toFixed(3)} s`;
    } else {
      const bars = beats.filter((b) => b.d).length;
      const gaps = [];
      for (let i = 0; i + 1 < beats.length; i += 1) gaps.push(bm.bpmAt(beats, i));
      gaps.sort((a, b) => a - b);
      const med = gaps.length ? gaps[gaps.length >> 1] : 0;
      $('#e-info').textContent = `${beats.length} beats · ${bars} bars · typically ${med.toFixed(1)} clicks/min. Tap a beat to select it.`;
    }
  }

  function updateMeters() {
    const sections = bm.meterSections(st.beats);
    $('#e-meters').innerHTML = sections.length
      ? `<small>Bar lengths:</small> ${sections
          .slice(0, 24)
          .map((s) => `<button class="chip" data-meter="${s.index}">bar ${s.bar} · ${s.beats}</button>`)
          .join('')}${sections.length > 24 ? ' …' : ''}`
      : '';
  }

  function readouts() {
    const beats = st.beats;
    const i = bm.indexAt(beats, st.pos);
    const num = tl.numbers();
    $('#e-pos').textContent = i >= 0 ? `${num.bar[i]} : ${num.beat[i]}` : '– : –';
    $('#e-bpm').textContent = beats.length > 1 ? bm.bpmAt(beats, Math.max(0, i)).toFixed(1) : '0';
    $('#e-time').textContent = fmtTime(st.pos);
  }

  function setPlayIcon() {
    $('#e-play').innerHTML = player.playing ? icons.pause : icons.play;
    $('#e-play').setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  }

  player.onStop = () => {
    setPlayIcon();
    st.pos = player.position();
  };

  async function togglePlay() {
    if (engine.playing) engine.pause();
    if (player.playing) player.pause();
    else await player.play(st.pos);
    setPlayIcon();
  }

  let raf = 0;
  const frame = () => {
    if (player.playing) {
      st.pos = player.position();
      if (st.follow) tl.reveal(st.pos);
      tl.invalidate();
      readouts();
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  // ---- tool actions ----
  const need = (cond, msg) => {
    if (!cond) toast(msg, true);
    return cond;
  };
  const barSize = () => Math.max(1, Math.min(32, parseInt($('#e-bar').value, 10) || 4));

  const actions = {
    play: togglePlay,
    rewind: () => {
      seek(0);
      tl.reveal(0, true);
    },
    undo: () => {
      if (!st.undo.length) return;
      st.redo.push(st.beats);
      st.beats = st.undo.pop();
      refresh();
    },
    redo: () => {
      if (!st.redo.length) return;
      st.undo.push(st.beats);
      st.beats = st.redo.pop();
      refresh();
    },
    'zoom-in': () => tl.zoomBy(1.6),
    'zoom-out': () => tl.zoomBy(1 / 1.6),
    fit: () => tl.fitAll(),
    insert: () => {
      const r = bm.insertBeat(st.beats, st.pos, 0);
      if (r.beats === st.beats) return toast('There is already a beat here');
      commit(r.beats, r.index);
    },
    delete: () => {
      if (!need(st.sel >= 0, 'Select a beat first')) return;
      commit(bm.deleteBeat(st.beats, st.sel), Math.min(st.sel, st.beats.length - 2));
    },
    downbeat: () => commit(bm.toggleDownbeat(st.beats, target()), target()),
    tohead: () => {
      if (!need(st.sel >= 0, 'Select a beat first')) return;
      commit(bm.moveBeat(st.beats, st.sel, st.pos));
    },
    preview: () => {
      const i = target();
      const from = Math.max(0, st.beats[i].t - 1.5);
      st.pos = from;
      tl.reveal(from);
      player.play(from, from + 6).then(setPlayIcon);
    },
    'bar-one': () => {
      const i = target();
      commit(bm.rebar(st.beats, i, barSize(), i + barSize()), i);
    },
    'bar-end': () => commit(bm.rebar(st.beats, target(), barSize()), target()),
    double: () => commit(bm.doubleBeats(st.beats), -1),
    halve: () => commit(bm.halveBeats(st.beats, (st.sel >= 0 ? st.sel : Math.max(0, st.beats.findIndex((b) => b.d))) & 1), -1),
    snap: () => {
      const s = st.session;
      s.onsets = s.onsets || bm.onsetEnvelope(s.mono22.drums, 22050, 64);
      const next = bm.snapToOnsets(st.beats, s.onsets.env, s.onsets.hop, 0.04);
      const moved = next.filter((b, i) => Math.abs(b.t - st.beats[i].t) > 0.0005).length;
      commit(next);
      toast(`Aligned ${moved} of ${next.length} beats to drum hits`);
    },
    smooth: () => commit(bm.smoothBeats(st.beats, 3)),
    steady: () => commit(bm.fitSteady(st.beats)),
    extend: () => commit(bm.extendGrid(st.beats, tl.duration())),
    'shift-': () => commit(bm.shiftAll(st.beats, -(Number($('#e-shift').value) || 10) / 1000)),
    'shift+': () => commit(bm.shiftAll(st.beats, (Number($('#e-shift').value) || 10) / 1000)),
    redetect: async () => {
      st.source = $('#e-src').value;
      setBusy(true, 'Detecting beats…');
      try {
        const next = await hooks.redetect(st.source);
        if (next && next.length) {
          commit(next, -1);
          toast(`Found ${next.length} beats`);
        }
      } catch (e) {
        if (e.name !== 'Cancelled') toast(e.message || 'Beat detection failed', true);
      } finally {
        setBusy(false);
      }
    },
    save: async () => {
      const name = $('#e-name').value.trim() || session.name;
      const prog = $('#e-saveprog');
      prog.hidden = false;
      setBusy(true, 'Encoding…');
      try {
        await saveToLibrary(st.session, st.beats, st.click, { name, format: $('#e-fmt').value }, (p) => {
          prog.firstElementChild.style.width = `${Math.round(p * 100)}%`;
        });
        toast('Added to your library');
        hooks.onSaved();
      } catch (e) {
        toast(e.message || 'Could not save the song', true);
      } finally {
        prog.hidden = true;
        setBusy(false);
      }
    },
    discard: () => {
      if (confirm('Discard this song and its edits?')) hooks.discard();
    },
  };

  function setBusy(on, label) {
    $('#e-tools').classList.toggle('busy', on);
    root.querySelectorAll('[data-a]').forEach((b) => (b.disabled = on && b.dataset.a !== 'play'));
    if (label) $('#e-info').textContent = label;
    if (!on) refresh();
  }

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-a]');
    if (btn && actions[btn.dataset.a]) {
      btn.blur(); // so Space keeps meaning play/pause instead of "press this button again"
      actions[btn.dataset.a]();
      return;
    }
    const meter = e.target.closest('[data-meter]');
    if (meter) {
      const i = Number(meter.dataset.meter);
      select(i);
      seek(st.beats[i].t);
      tl.reveal(st.beats[i].t, true);
      return;
    }
    const m = e.target.closest('[data-m]');
    const s = e.target.closest('[data-s]');
    if (m || s) {
      const key = (m || s).dataset.m || (m || s).dataset.s;
      st.lane[key][m ? 'mute' : 'solo'] = !st.lane[key][m ? 'mute' : 'solo'];
      syncLanes();
    }
  });

  root.addEventListener('input', (e) => {
    const v = e.target.closest('[data-v]');
    if (v) {
      st.lane[v.dataset.v].vol = Number(v.value);
      player.applyLanes();
    }
  });

  function syncLanes() {
    for (const key of Object.keys(st.lane)) {
      root.querySelector(`[data-m="${key}"]`).setAttribute('aria-pressed', String(st.lane[key].mute));
      root.querySelector(`[data-s="${key}"]`).setAttribute('aria-pressed', String(st.lane[key].solo));
      root.querySelector(`[data-v="${key}"]`).value = st.lane[key].vol;
    }
    player.applyLanes();
    tl.invalidate();
  }

  // click sound controls
  $('#e-sound').value = st.click.sound;
  $('#e-strong').value = st.click.strong;
  $('#e-weak').value = st.click.weak;
  $('#e-sub').value = String(st.click.sub);
  $('#e-src').value = st.source;
  $('#e-name').value = session.name;
  $('#e-follow').checked = st.follow;
  $('#e-follow').addEventListener('change', (e) => (st.follow = e.target.checked));
  const clickChanged = () => {
    st.click = { ...st.click, sound: $('#e-sound').value, strong: Number($('#e-strong').value), weak: Number($('#e-weak').value), sub: Number($('#e-sub').value) };
    player.rebuildClick();
  };
  ['#e-sound', '#e-strong', '#e-weak', '#e-sub'].forEach((id) => $(id).addEventListener('input', clickChanged));

  // keyboard (captured before the player tab's shortcuts see it)
  const onKey = (e) => {
    if (!root.isConnected || (e.target.closest && e.target.closest('input[type=text], input[type=number], select, textarea'))) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (mod && key === 'z') actions[e.shiftKey ? 'redo' : 'undo']();
    else if (mod && key === 'y') actions.redo();
    else if (mod || e.altKey) handled = false;
    else if (key === ' ') togglePlay();
    else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const dir = key === 'ArrowLeft' ? -1 : 1;
      if (st.sel >= 0) {
        const step = (e.shiftKey ? 0.001 : 0.005) * dir;
        st.undo.push(st.beats);
        st.redo = [];
        st.beats = bm.moveBeat(st.beats, st.sel, st.beats[st.sel].t + step);
        refresh();
      } else seek(st.pos + dir * (e.shiftKey ? 10 : 2));
    } else if (key === 'Delete' || key === 'Backspace') actions.delete();
    else if (key === 'i') actions.insert();
    else if (key === 'd') actions.downbeat();
    else if (key === '[' || key === ']') {
      const next = key === '[' ? target() - 1 : target() + 1;
      if (next >= 0 && next < st.beats.length) {
        select(next);
        tl.reveal(st.beats[next].t);
      }
    } else if (key === '+' || key === '=') actions['zoom-in']();
    else if (key === '-') actions['zoom-out']();
    else if (key === 'Home') actions.rewind();
    else if (key === '1' || key === '2' || key === '3') {
      const lane = LANES[Number(key) - 1].key;
      st.lane[lane].mute = !st.lane[lane].mute;
      syncLanes();
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  const onKeyUp = (e) => {
    if (root.isConnected && e.key === ' ' && !(e.target.closest && e.target.closest('input, select, textarea'))) e.preventDefault();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);

  syncLanes();
  setPlayIcon();
  refresh();
  if (!st.fitted) {
    st.view.pps = Math.max(30, Math.min(90, tl.w / 15)); // about 15 seconds across
    st.fitted = true;
  }
  tl.clampView();
  tl.reveal(st.pos);

  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKeyUp, true);
    cancelAnimationFrame(raf);
    st.pos = player.position();
    player.destroy();
    tl.destroy();
  };
}
