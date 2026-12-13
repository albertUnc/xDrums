// Generate tab: turn one normal song into the three xDrums tracks (click, drumless, drums only).
// Everything runs in the browser: HTDemucs separates the drums, Beat This! finds the beats,
// then the beat editor lets you fix the click grid before the tracks go to the library.
import { buildPeaks, decodeFile, SR, toMono22k } from '../gen/audio.js';
import { detectBeats } from '../gen/beats.js';
import { onsetEnvelope, snapToOnsets } from '../gen/beatmap.js';
import { mountEditor } from '../gen/editor.js';
import { clearModels, getModel, loadDemucsLib, loadOrt, modelStatus, providerOrder, runWithFallback, webgpuAvailable, MODELS } from '../gen/models.js';
import { Cancelled, separateDrums } from '../gen/separate.js';
import { esc, toast } from '../ui.js';

const MAX_MINUTES = 20;
const STEPS = [
  ['decode', 'Read the song'],
  ['models', 'Get the AI models (first time only)'],
  ['separate', 'Separate the drums'],
  ['beats', 'Find the beats'],
];
const mb = (n) => `${(n / 1e6).toFixed(0)} MB`;

// Lives at module level so leaving the tab neither stops a running job nor loses the edit.
const G = {
  phase: 'idle', // idle | working | edit
  file: null,
  name: '',
  opts: { backend: 'auto', source: 'mix', snap: true },
  step: '',
  done: new Set(),
  frac: 0,
  msg: '',
  error: '',
  cancel: false,
  session: null,
  notify: null, // set by the mounted view
};

const emit = (kind) => G.notify && G.notify(kind);
const setPhase = (phase) => {
  G.phase = phase;
  emit('phase');
};
const progress = (frac, msg) => {
  G.frac = frac;
  if (msg !== undefined) G.msg = msg;
  emit('progress');
};
const startStep = (key, msg = '') => {
  if (G.step && G.step !== key) G.done.add(G.step);
  G.step = key;
  G.frac = 0;
  G.msg = msg;
  emit('steps');
};
const stopIfCancelled = () => {
  if (G.cancel) throw new Cancelled();
};

function toAudioBuffer(left, right, length) {
  const buf = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: SR });
  buf.copyToChannel(left, 0);
  buf.copyToChannel(right, 1);
  return buf;
}

async function loadModels(keys, label) {
  const out = {};
  for (const key of keys) {
    out[key] = await getModel(key, (l, t) => {
      stopIfCancelled();
      progress(l / t, `${label}${MODELS[key].label}: ${mb(l)} of ${mb(t)}`);
    });
  }
  return out;
}

// Beat detection + optional alignment to the drum hits. Used by the first run and by "Re-detect".
async function findBeats(session, source) {
  const ort = await loadOrt();
  const m = await loadModels(['logmel', 'beat'], 'Downloading · ');
  const order = await providerOrder(G.opts.backend);
  const audio = source === 'drums' ? session.mono22.drums : session.mono22.mix;
  let beats = await runWithFallback(order, (provider) => detectBeats({
    ort,
    logmel: m.logmel,
    beat: m.beat,
    provider,
    audio,
    shouldCancel: () => G.cancel,
    onProgress: ({ done, total }) => progress(done / total, `Beat tracking ${done} of ${total}`),
  }));
  if (!beats.length) throw new Error('No beats were found in this song. You can still add beats by hand in the editor.');
  if (G.opts.snap) {
    session.onsets = session.onsets || onsetEnvelope(session.mono22.drums, 22050, 64);
    beats = snapToOnsets(beats, session.onsets.env, session.onsets.hop, 0.04);
  }
  return beats;
}

async function generate() {
  const file = G.file;
  G.cancel = false;
  G.error = '';
  G.step = '';
  G.done = new Set();
  setPhase('working');
  try {
    startStep('decode', 'Decoding…');
    const audio = await decodeFile(file);
    if (audio.length / SR > MAX_MINUTES * 60) throw new Error(`Songs longer than ${MAX_MINUTES} minutes are not supported.`);
    if (audio.length / SR < 3) throw new Error('This audio is too short.');
    const mix22 = await toMono22k(audio.left, audio.right);
    stopIfCancelled();

    startStep('models', 'Loading the AI runtime…');
    const [ort, demucs] = await Promise.all([loadOrt(), loadDemucsLib()]);
    const model = (await loadModels(['demucs'], 'Downloading · ')).demucs;
    stopIfCancelled();

    startStep('separate', 'Starting…');
    const order = await providerOrder(G.opts.backend);
    const t0 = Date.now();
    const sep = await runWithFallback(
      order,
      (provider) => {
        G.usedGpu = provider === 'webgpu';
        return separateDrums({
          ort,
          demucs,
          model,
          provider,
          left: audio.left,
          right: audio.right,
          shouldCancel: () => G.cancel,
          onProgress: ({ done, total }) => {
            const left = ((Date.now() - t0) / done) * (total - done);
            progress(done / total, `Part ${done} of ${total} · about ${left > 90000 ? `${Math.round(left / 60000)} min` : `${Math.round(left / 1000)} s`} left${G.usedGpu ? '' : ' (CPU mode, slow)'}`);
          },
        });
      },
      (provider, e) => {
        progress(0, `The graphics card could not run the model (${String(e.message || e).slice(0, 80)}). Trying the CPU, which is much slower…`);
      },
    );
    stopIfCancelled();

    const length = audio.length;
    const drums = toAudioBuffer(sep.drums.left, sep.drums.right, length);
    const rest = toAudioBuffer(sep.rest.left, sep.rest.right, length);
    const peaks = { drums: buildPeaks(sep.drums.left, sep.drums.right), rest: buildPeaks(sep.rest.left, sep.rest.right) };
    const drums22 = await toMono22k(sep.drums.left, sep.drums.right);

    startStep('beats', 'Loading…');
    const session = {
      name: G.name,
      length,
      sr: SR,
      drums,
      rest,
      peaks,
      mono22: { mix: mix22, drums: drums22 },
      beats: [],
      detectSource: G.opts.source,
    };
    session.beats = await findBeats(session, G.opts.source);
    G.done.add('beats');
    G.session = session;
    G.file = null;
    setPhase('edit');
  } catch (e) {
    if (e instanceof Cancelled || e.name === 'Cancelled') toast('Cancelled');
    else {
      console.error(e);
      G.error = e.message || String(e);
    }
    setPhase('idle');
  }
}

const hooks = {
  async redetect(source) {
    G.cancel = false;
    return findBeats(G.session, source);
  },
  onSaved() {
    G.session = null;
    G.name = '';
    setPhase('idle');
    location.hash = '#library';
  },
  discard() {
    G.session = null;
    setPhase('idle');
  },
};

export function render(el) {
  let cleanup = null;

  const idle = () => {
    el.innerHTML = `
      <section class="gen">
        ${G.error ? `<div class="error-box">${esc(G.error)}</div>` : ''}
        <div class="panel">
          <h2>Generate tracks from one song</h2>
          <p class="hint">Pick a normal song. xDrums splits it into a drumless track and a drums-only track, then finds the
            beats to build a click that follows the band. You can fix the click in an editor before saving. Everything runs
            on this device, nothing is uploaded.</p>
          <form id="g-form" class="form">
            <label class="file"><span><b>Song</b><small>mp3, wav, flac, m4a, ogg</small></span>
              <input type="file" id="g-file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg">
              <em id="g-file-name">${G.file ? esc(G.file.name) : 'Choose file'}</em></label>
            <input id="g-name" type="text" placeholder="Song name" autocomplete="off" value="${esc(G.name)}">
            <details class="adv">
              <summary>Options</summary>
              <div class="row"><label for="g-backend">Processor</label>
                <select id="g-backend"><option value="auto">Automatic</option><option value="gpu">Graphics card (fast)</option><option value="cpu">CPU only (slow)</option></select></div>
              <div class="row"><label for="g-source">Find beats in</label>
                <select id="g-source"><option value="mix">Full mix</option><option value="drums">Drums only</option></select></div>
              <label class="check"><input type="checkbox" id="g-snap"> Align beats to drum hits</label>
            </details>
            <button class="btn primary" type="submit">Generate</button>
          </form>
          <p class="hint" id="g-env"></p>
        </div>
        <div class="panel">
          <div class="row between"><span id="g-models" class="hint" style="margin:0"></span>
            <button class="chip" id="g-clear" hidden>Remove downloads</button></div>
        </div>
      </section>`;
    const $ = (id) => el.querySelector(id);
    $('#g-backend').value = G.opts.backend;
    $('#g-source').value = G.opts.source;
    $('#g-snap').checked = G.opts.snap;
    $('#g-file').addEventListener('change', (e) => {
      G.file = e.target.files[0] || null;
      $('#g-file-name').textContent = G.file ? G.file.name : 'Choose file';
      if (G.file && !$('#g-name').value.trim()) {
        G.name = G.file.name.replace(/\.[^.]+$/, '');
        $('#g-name').value = G.name;
      }
    });
    $('#g-name').addEventListener('input', (e) => (G.name = e.target.value));
    $('#g-backend').addEventListener('change', (e) => (G.opts.backend = e.target.value));
    $('#g-source').addEventListener('change', (e) => (G.opts.source = e.target.value));
    $('#g-snap').addEventListener('change', (e) => (G.opts.snap = e.target.checked));
    $('#g-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!G.file) return toast('Choose a song first', true);
      G.name = $('#g-name').value.trim() || G.file.name.replace(/\.[^.]+$/, '');
      generate();
    });
    webgpuAvailable().then((ok) => {
      const box = $('#g-env');
      if (box) {
        box.textContent = ok
          ? 'Graphics acceleration (WebGPU) is available: a song takes a few minutes.'
          : 'WebGPU is not available in this browser, so the CPU would be used: roughly 15 seconds of waiting per second of music (about an hour for a 4-minute song). Use a recent Chrome or Edge with WebGPU enabled.';
      }
    });
    const showModels = () =>
      modelStatus().then((s) => {
        const label = $('#g-models');
        if (!label) return;
        label.textContent = s.cached === s.total ? `AI models downloaded (${mb(s.bytes)}).` : `AI models are downloaded on first use (about ${mb(Object.values(MODELS).reduce((a, m) => a + m.size, 0))}).`;
        $('#g-clear').hidden = s.cached === 0;
      });
    showModels();
    $('#g-clear').addEventListener('click', async () => {
      await clearModels();
      toast('Downloaded models removed');
      showModels();
    });
  };

  const working = () => {
    el.innerHTML = `
      <section class="gen">
        <div class="panel">
          <h2>Working on “${esc(G.name)}”</h2>
          <ol class="steps" id="g-steps"></ol>
          <div class="bar big"><i id="g-bar" style="width:0%"></i></div>
          <p class="hint" id="g-msg"></p>
          <button class="btn" id="g-cancel">Cancel</button>
          <p class="hint">You can switch to another tab while this runs, just keep the page open.</p>
        </div>
      </section>`;
    el.querySelector('#g-cancel').addEventListener('click', () => {
      G.cancel = true;
      progress(G.frac, 'Cancelling…');
    });
    drawSteps();
    drawProgress();
  };

  const drawSteps = () => {
    const ol = el.querySelector('#g-steps');
    if (!ol) return;
    ol.innerHTML = STEPS.map(([k, label]) => `<li class="${G.done.has(k) ? 'done' : G.step === k ? 'active' : ''}">${esc(label)}</li>`).join('');
    drawProgress();
  };

  const drawProgress = () => {
    const bar = el.querySelector('#g-bar');
    if (!bar) return;
    bar.style.width = `${Math.round(G.frac * 100)}%`;
    el.querySelector('#g-msg').textContent = G.msg;
  };

  const mount = () => {
    if (cleanup) cleanup();
    cleanup = null;
    el.replaceChildren();
    if (G.phase === 'edit' && G.session) cleanup = mountEditor(el, G.session, hooks);
    else if (G.phase === 'working') working();
    else idle();
  };

  G.notify = (kind) => {
    if (kind === 'phase') mount();
    else if (kind === 'steps') drawSteps();
    else if (kind === 'progress') drawProgress();
  };
  mount();
  return () => {
    G.notify = null;
    if (cleanup) cleanup();
  };
}
