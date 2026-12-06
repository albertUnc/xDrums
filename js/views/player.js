// Player tab: transport, timeline, A-B loop, speed, live track switches, count-in.
import { engine, on, player, settings, saveSettings, startPlayback, step } from '../state.js';
import { KINDS, KIND_LABEL } from '../library.js';
import { fmtTime, parseTime, icons } from '../ui.js';

const TRACK_HINT = { click: 'metronome track', song: 'song without drums', drums: 'isolated drums' };

export function render(el) {
  el.innerHTML = `
    <section class="player">
      <div class="now">
        <div class="title" id="p-title"></div>
        <div class="sub" id="p-sub"></div>
      </div>
      <div class="timeline">
        <input id="p-cur" class="time-input" value="0:00" aria-label="Position (m:ss)">
        <input id="p-seek" type="range" min="0" max="1000" value="0" aria-label="Seek">
        <span id="p-rem" class="time">-0:00</span>
      </div>
      <div class="ab">
        <button class="chip" id="p-a">A <span id="p-a-t">–</span></button>
        <button class="chip" id="p-b">B <span id="p-b-t">–</span></button>
        <button class="chip toggle" id="p-loop">${icons.loop} Loop</button>
        <button class="chip" id="p-clear">Clear</button>
      </div>
      <div class="transport">
        <button class="icon-btn" id="p-prev" aria-label="Previous">${icons.prev}</button>
        <button class="icon-btn" id="p-restart" aria-label="Restart">${icons.restart}</button>
        <button class="icon-btn big" id="p-play" aria-label="Play or pause"></button>
        <button class="icon-btn" id="p-next" aria-label="Next">${icons.next}</button>
      </div>
      <div class="tracks">
        ${KINDS.map(
          (k) => `
          <div class="track" data-kind="${k}">
            <button class="switch" data-switch="${k}" aria-pressed="true"><span class="knob"></span></button>
            <div class="track-info"><b>${KIND_LABEL[k]}</b><small>${TRACK_HINT[k]}</small></div>
            <input type="range" min="0" max="100" value="100" data-vol="${k}" aria-label="${KIND_LABEL[k]} volume">
          </div>`,
        ).join('')}
      </div>
      <div class="panel">
        <div class="row">
          <label for="p-speed">Speed</label>
          <input id="p-speed" type="range" min="50" max="150" value="100">
          <input id="p-speed-n" class="num" type="number" min="25" max="200" value="100" inputmode="numeric">
          <span class="unit">%</span>
          <button class="chip" id="p-speed-reset">Reset</button>
        </div>
        <div class="row">
          <label class="check"><input type="checkbox" id="p-countin"> Count-in</label>
          <select id="p-bars"><option value="1">1 bar</option><option value="2">2 bars</option></select>
          <span class="hint" id="p-ci-hint"></span>
        </div>
      </div>
    </section>`;

  const $ = (id) => el.querySelector(id);
  const seek = $('#p-seek');
  let dragging = false;

  const syncSong = () => {
    $('#p-title').textContent = player.loading ? 'Loading…' : player.song ? player.song.name : 'No song loaded';
    $('#p-sub').textContent = player.song
      ? player.queue.length > 1
        ? `${player.index + 1} of ${player.queue.length} in queue`
        : 'Single song'
      : 'Pick a song in the Library tab';
    for (const k of KINDS) {
      const loaded = engine.tracks[k].loaded;
      const row = el.querySelector(`.track[data-kind="${k}"]`);
      row.classList.toggle('missing', !loaded);
      row.querySelector('[data-switch]').disabled = !loaded;
      row.querySelector('[data-vol]').disabled = !loaded;
    }
    $('#p-play').disabled = !engine.hasAudio;
    $('#p-prev').disabled = player.index <= 0;
    $('#p-next').disabled = player.index < 0 || player.index >= player.queue.length - 1;
    $('#p-ci-hint').textContent = "uses the metronome tab's tempo and signature";
  };
  const syncPlay = () => ($('#p-play').innerHTML = engine.playing ? icons.pause : icons.play);
  const syncMix = () => {
    for (const k of KINDS) {
      const t = engine.tracks[k];
      const sw = el.querySelector(`[data-switch="${k}"]`);
      sw.setAttribute('aria-pressed', String(!t.muted));
      el.querySelector(`[data-vol="${k}"]`).value = Math.round(t.volume * 100);
    }
  };
  const syncLoop = () => {
    const { a, b, on: active } = engine.loop;
    $('#p-a-t').textContent = a === null ? '–' : fmtTime(a);
    $('#p-b-t').textContent = b === null ? '–' : fmtTime(b);
    $('#p-loop').classList.toggle('active', active);
  };
  const syncTime = () => {
    const d = engine.duration;
    const pos = engine.position;
    if (!dragging) seek.value = d ? Math.round((pos / d) * 1000) : 0;
    if (document.activeElement !== $('#p-cur')) $('#p-cur').value = fmtTime(pos);
    $('#p-rem').textContent = `-${fmtTime(Math.max(0, d - pos))}`;
  };
  const syncRate = () => {
    const pct = Math.round(engine.rate * 100);
    $('#p-speed').value = pct;
    $('#p-speed-n').value = pct;
  };

  syncSong();
  syncPlay();
  syncMix();
  syncLoop();
  syncTime();
  syncRate();
  $('#p-countin').checked = settings.countIn;
  $('#p-bars').value = String(settings.countInBars);

  seek.addEventListener('input', () => {
    dragging = true;
    $('#p-cur').value = fmtTime((seek.value / 1000) * engine.duration);
  });
  seek.addEventListener('change', () => {
    engine.seek((seek.value / 1000) * engine.duration);
    dragging = false;
  });
  $('#p-cur').addEventListener('change', (e) => {
    const t = parseTime(e.target.value);
    if (t !== null) engine.seek(t);
    e.target.blur();
    syncTime();
  });
  $('#p-play').addEventListener('click', () => (engine.playing ? engine.pause() : startPlayback()));
  $('#p-restart').addEventListener('click', () => engine.seek(engine.loop.on ? engine.loop.a : 0));
  $('#p-prev').addEventListener('click', () => step(-1));
  $('#p-next').addEventListener('click', () => step(1));
  $('#p-a').addEventListener('click', () => engine.setLoopPoint('a', engine.position));
  $('#p-b').addEventListener('click', () => engine.setLoopPoint('b', engine.position));
  $('#p-loop').addEventListener('click', () => engine.setLoopOn(!engine.loop.on));
  $('#p-clear').addEventListener('click', () => engine.clearLoop());
  el.querySelectorAll('[data-switch]').forEach((b) =>
    b.addEventListener('click', () => engine.setMuted(b.dataset.switch, !engine.tracks[b.dataset.switch].muted)),
  );
  el.querySelectorAll('[data-vol]').forEach((r) =>
    r.addEventListener('input', () => engine.setVolume(r.dataset.vol, r.value / 100)),
  );
  $('#p-speed').addEventListener('input', (e) => engine.setRate(e.target.value / 100));
  $('#p-speed-n').addEventListener('change', (e) => engine.setRate((parseInt(e.target.value, 10) || 100) / 100));
  $('#p-speed-reset').addEventListener('click', () => engine.setRate(1));
  $('#p-countin').addEventListener('change', (e) => {
    settings.countIn = e.target.checked;
    saveSettings();
  });
  $('#p-bars').addEventListener('change', (e) => {
    settings.countInBars = parseInt(e.target.value, 10);
    saveSettings();
  });

  const subs = [
    on('song', syncSong),
    ...['loaded', 'state', 'time', 'mix', 'rate', 'loop'].map((n) => {
      const fn = { loaded: syncSong, state: syncPlay, time: syncTime, mix: syncMix, rate: syncRate, loop: syncLoop }[n];
      engine.addEventListener(n, fn);
      return () => engine.removeEventListener(n, fn);
    }),
  ];
  return () => subs.forEach((off) => off());
}
