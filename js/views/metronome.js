// Metronome tab: tempo, any time signature, per-beat accents, subdivisions, tap tempo.
import { metro } from '../state.js';
import { icons } from '../ui.js';

const UNITS = [1, 2, 4, 8, 16, 32];
const LEVEL_LABEL = ['off', 'beat', 'accent'];

export function render(el) {
  el.innerHTML = `
    <section class="metro">
      <div class="bpm-box">
        <button class="icon-btn" id="m-minus" aria-label="Slower">−</button>
        <div class="bpm"><input id="m-bpm" type="number" min="20" max="400" inputmode="numeric"><small>BPM (quarter notes)</small></div>
        <button class="icon-btn" id="m-plus" aria-label="Faster">+</button>
      </div>
      <input id="m-slider" type="range" min="20" max="300">
      <div class="beats" id="m-beats"></div>
      <div class="transport">
        <button class="chip" id="m-tap">Tap tempo</button>
        <button class="icon-btn big" id="m-play" aria-label="Start or stop"></button>
        <div class="vol"><label for="m-vol">Vol</label><input id="m-vol" type="range" min="0" max="100"></div>
      </div>
      <div class="panel">
        <div class="row">
          <label>Time signature</label>
          <input id="m-num" class="num" type="number" min="1" max="32" inputmode="numeric">
          <span class="unit">/</span>
          <select id="m-den">${UNITS.map((u) => `<option value="${u}">${u}</option>`).join('')}</select>
        </div>
        <div class="row">
          <label>Subdivision</label>
          <select id="m-sub">
            <option value="1">None (beats only)</option>
            <option value="2">Eighths (×2)</option>
            <option value="3">Triplets (×3)</option>
            <option value="4">Sixteenths (×4)</option>
          </select>
        </div>
        <p class="hint">Tap a beat to cycle: accent → beat → off. The bottom number sets the click: 4/4 clicks on every quarter note, 8/8 on every eighth note (twice as fast at the same BPM). The count-in uses the same tempo and signature.</p>
      </div>
    </section>`;

  const $ = (id) => el.querySelector(id);

  const drawBeats = () => {
    $('#m-beats').innerHTML = metro.accents
      .map((lvl, i) => `<button class="beat lvl${lvl}" data-i="${i}" aria-label="Beat ${i + 1}: ${LEVEL_LABEL[lvl]}"><span>${i + 1}</span></button>`)
      .join('');
  };
  const sync = () => {
    $('#m-bpm').value = metro.bpm;
    $('#m-slider').value = Math.min(300, metro.bpm);
    $('#m-num').value = metro.beats;
    $('#m-den').value = metro.unit;
    $('#m-sub').value = metro.sub;
    $('#m-vol').value = Math.round(metro.volume * 100);
    $('#m-play').innerHTML = metro.running ? icons.pause : icons.play;
    drawBeats();
  };

  const setBpm = (v) => {
    metro.setBpm(v);
    $('#m-bpm').value = metro.bpm;
    $('#m-slider').value = Math.min(300, metro.bpm);
  };

  $('#m-bpm').addEventListener('change', (e) => setBpm(parseInt(e.target.value, 10) || metro.bpm));
  $('#m-slider').addEventListener('input', (e) => setBpm(parseInt(e.target.value, 10)));
  $('#m-minus').addEventListener('click', () => setBpm(metro.bpm - 1));
  $('#m-plus').addEventListener('click', () => setBpm(metro.bpm + 1));
  $('#m-tap').addEventListener('click', () => {
    const bpm = metro.tap();
    if (bpm) setBpm(bpm);
  });
  $('#m-play').addEventListener('click', () => {
    if (metro.running) metro.stop();
    else metro.start();
    sync();
  });
  $('#m-vol').addEventListener('input', (e) => (metro.volume = e.target.value / 100));
  $('#m-num').addEventListener('change', (e) => {
    const n = Math.max(1, Math.min(32, parseInt(e.target.value, 10) || metro.beats));
    metro.setSignature(n, metro.unit);
    sync();
  });
  $('#m-den').addEventListener('change', (e) => {
    metro.setSignature(metro.beats, parseInt(e.target.value, 10));
    sync();
  });
  $('#m-sub').addEventListener('change', (e) => (metro.sub = parseInt(e.target.value, 10)));
  $('#m-beats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    metro.cycleAccent(parseInt(b.dataset.i, 10));
    drawBeats();
  });

  metro.onBeat = (beat) => {
    el.querySelectorAll('.beat').forEach((b) => b.classList.toggle('now', beat !== null && parseInt(b.dataset.i, 10) === beat));
    if (beat === null && el.isConnected) $('#m-play').innerHTML = metro.running ? icons.pause : icons.play;
  };
  sync();
  return () => {
    metro.onBeat = null;
  };
}
