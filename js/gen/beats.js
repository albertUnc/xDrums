// Beat and downbeat tracking with Beat This! (ONNX). Audio goes in as 22.05 kHz mono; a first
// model turns it into a log-mel spectrogram (50 frames/s), a second one gives beat and downbeat
// logits per frame. Chunking and peak picking follow the reference implementation.
import { Cancelled } from './separate.js';
import { nearestIndex, normalize } from './beatmap.js';

const FPS = 50;
const CHUNK = 1500; // frames the model takes at once
const BORDER = 6; // context frames dropped at chunk edges

export function pickPeaks(l) {
  const n = l.length;
  const raw = [];
  for (let i = 0; i < n; i += 1) {
    const v = l[i];
    if (v <= 0) continue;
    let top = true;
    for (let j = Math.max(0, i - 3), e = Math.min(n - 1, i + 3); j <= e; j += 1) {
      if (l[j] > v) {
        top = false;
        break;
      }
    }
    if (top) raw.push(i);
  }
  const out = [];
  let k = 0;
  while (k < raw.length) {
    let m = k;
    while (m + 1 < raw.length && raw[m + 1] - raw[m] <= 1) m += 1;
    if (m === k) {
      const i = raw[k];
      let pos = i;
      if (i > 0 && i < n - 1) {
        const a = l[i - 1];
        const b = l[i];
        const c = l[i + 1];
        const den = a - 2 * b + c;
        if (den < 0) pos = i + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)); // sub-frame refinement
      }
      out.push(pos);
    } else {
      let sum = 0;
      for (let q = k; q <= m; q += 1) sum += raw[q];
      out.push(sum / (m - k + 1));
    }
    k = m + 1;
  }
  return out;
}

// Turns beat / downbeat logits into a beat map.
export function logitsToBeats(beatLogits, downLogits) {
  const beatT = pickPeaks(beatLogits).map((f) => f / FPS);
  const beats = beatT.map((t) => ({ t, d: 0 }));
  if (!beats.length) return [];
  for (const f of pickPeaks(downLogits)) {
    const i = nearestIndex(beats, f / FPS);
    if (i >= 0) beats[i].d = 1;
  }
  return normalize(beats);
}

export async function detectBeats({ ort, logmel, beat, provider, audio, onProgress, shouldCancel }) {
  const melSession = await ort.InferenceSession.create(logmel, { executionProviders: [provider] });
  let spect;
  let frames;
  try {
    const out = await melSession.run({ [melSession.inputNames[0]]: new ort.Tensor('float32', audio, [audio.length]) });
    const t = out[melSession.outputNames[0]];
    frames = t.dims[t.dims.length - 2];
    spect = new Float32Array(t.data);
  } finally {
    if (melSession.release) await melSession.release();
  }
  if (frames < 100) throw new Error('This audio is too short to find beats in.');

  const session = await ort.InferenceSession.create(beat, { executionProviders: [provider] });
  try {
    const step = CHUNK - 2 * BORDER;
    const beatL = new Float32Array(frames);
    const downL = new Float32Array(frames);
    const cores = [];
    for (let core = 0; core < frames; core += step) cores.push(core);
    if (cores.length > 1 && frames - cores[cores.length - 1] < step / 4) cores[cores.length - 1] = Math.max(0, frames - step);
    let written = 0;
    for (let k = 0; k < cores.length; k += 1) {
      if (shouldCancel && shouldCancel()) throw new Cancelled();
      const core = cores[k];
      const coreEnd = Math.min(frames, core + step);
      const a = Math.max(0, core - BORDER);
      const b = Math.min(frames, coreEnd + BORDER);
      const input = spect.slice(a * 128, b * 128);
      const res = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, b - a, 128]) });
      const bt = (res.beat || res[session.outputNames[0]]).data;
      const dt = (res.downbeat || res[session.outputNames[1]]).data;
      for (let f = Math.max(core, written); f < coreEnd; f += 1) {
        beatL[f] = bt[f - a];
        downL[f] = dt[f - a];
      }
      written = Math.max(written, coreEnd);
      if (onProgress) onProgress({ done: k + 1, total: cores.length });
    }
    return logitsToBeats(beatL, downL);
  } finally {
    if (session.release) await session.release();
  }
}
