// Splits a stereo song into "drums" and "everything else" with HTDemucs (ONNX Runtime).
// The model and its spectrogram helpers come from the demucs-web package; the loop is ours so it
// can keep only the two outputs we need (4 full-length stems would cost a lot of memory).
export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'Cancelled';
  }
}

export async function separateDrums({ ort, demucs, model, provider, left, right, onProgress, shouldCancel }) {
  const { CONSTANTS, prepareModelInput, standaloneMask, standaloneIspec } = demucs;
  const T = CONSTANTS.TRAINING_SAMPLES;
  const stride = Math.floor(T * (1 - CONSTANTS.SEGMENT_OVERLAP));
  const half = stride * 0.5;
  const N = left.length;
  const total = Math.max(1, Math.ceil(N / stride)); // one segment per stride, last one may be short

  const session = await ort.InferenceSession.create(model, {
    executionProviders: [provider],
    graphOptimizationLevel: 'basic',
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  try {
    const dL = new Float32Array(N);
    const dR = new Float32Array(N);
    const rL = new Float32Array(N);
    const rR = new Float32Array(N);
    const weight = new Float32Array(N);

    for (let start = 0, done = 0; start < N; start += stride, done += 1) {
      if (shouldCancel && shouldCancel()) throw new Cancelled();
      const len = Math.min(T, N - start);
      const segL = new Float32Array(T);
      const segR = new Float32Array(T);
      segL.set(left.subarray(start, start + len));
      segR.set(right.subarray(start, start + len));
      const input = prepareModelInput(segL, segR);

      const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input.waveform, [1, 2, T]) };
      if (session.inputNames.length > 1) {
        feeds[session.inputNames[1]] = new ort.Tensor('float32', input.magSpec, [1, 4, CONSTANTS.MODEL_SPEC_BINS, CONSTANTS.MODEL_SPEC_FRAMES]);
      }
      const result = await session.run(feeds);

      let time = null;
      let freq = null;
      for (const name of session.outputNames) {
        const t = result[name];
        if (t.dims.length === 4 && t.dims[2] === 2) time = t;
        else if (t.dims.length === 5 && t.dims[2] === 4) freq = t;
      }
      if (!time) throw new Error('Unexpected output from the separation model');
      const samples = time.dims[3];
      const specs = freq ? standaloneMask(freq.data) : null;

      const win = new Float32Array(len);
      for (let i = 0; i < len; i += 1) win[i] = Math.min((i + 1) / half, (len - i) / half, 1);

      for (let tr = 0; tr < 4; tr += 1) {
        const f = specs ? standaloneIspec(specs[tr], T) : null; // frequency branch back to a waveform
        const aL = tr === 0 ? dL : rL; // track 0 is drums; bass + other + vocals make the drumless mix
        const aR = tr === 0 ? dR : rR;
        const base = tr * 2 * samples;
        for (let i = 0; i < len; i += 1) {
          aL[start + i] += (time.data[base + i] + (f ? f.left[i] : 0)) * win[i];
          aR[start + i] += (time.data[base + samples + i] + (f ? f.right[i] : 0)) * win[i];
        }
      }
      for (let i = 0; i < len; i += 1) weight[start + i] += win[i];
      if (onProgress) onProgress({ done: done + 1, total });
    }

    for (let i = 0; i < N; i += 1) {
      const w = weight[i];
      if (w > 0) {
        dL[i] /= w;
        dR[i] /= w;
        rL[i] /= w;
        rR[i] /= w;
      }
    }
    return { drums: { left: dL, right: dR }, rest: { left: rL, right: rR } };
  } finally {
    if (session.release) await session.release();
  }
}
