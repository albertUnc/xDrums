// Audio helpers for the Generate page: decoding, resampling, waveform peaks, WAV / MP3 export.
export const SR = 44100;
const LAME_URL = 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js';

// Decodes any audio file the browser understands to stereo Float32 at 44.1 kHz.
export async function decodeFile(file) {
  const data = await file.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: SR });
  try {
    const buf = await ctx.decodeAudioData(data);
    const left = new Float32Array(buf.getChannelData(0));
    const right = buf.numberOfChannels > 1 ? new Float32Array(buf.getChannelData(1)) : left;
    return { left, right, length: buf.length };
  } finally {
    ctx.close();
  }
}

// Mono mix at 22.05 kHz, the input of the beat tracker. The browser's resampler filters properly.
export async function toMono22k(left, right) {
  const len = Math.max(1, Math.ceil((left.length * 22050) / SR));
  const off = new OfflineAudioContext(1, len, 22050);
  const buf = off.createBuffer(2, left.length, SR);
  buf.copyToChannel(left, 0);
  buf.copyToChannel(right, 1);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return new Float32Array(out.getChannelData(0));
}

// Min/max waveform pyramid of the mono mix, for fast drawing at any zoom.
const SIZES = [32, 128, 512, 2048, 8192];
export function buildPeaks(left, right) {
  const n = left.length;
  const base = Math.ceil(n / SIZES[0]);
  let level = new Float32Array(base * 2);
  for (let b = 0; b < base; b += 1) {
    let mn = 1;
    let mx = -1;
    const end = Math.min(n, (b + 1) * SIZES[0]);
    for (let i = b * SIZES[0]; i < end; i += 1) {
      const v = (left[i] + right[i]) * 0.5;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    level[b * 2] = mn;
    level[b * 2 + 1] = mx;
  }
  const levels = [level];
  for (let l = 1; l < SIZES.length; l += 1) {
    const ratio = SIZES[l] / SIZES[l - 1];
    const prev = levels[l - 1];
    const count = Math.ceil(prev.length / 2 / ratio);
    const next = new Float32Array(count * 2);
    for (let b = 0; b < count; b += 1) {
      let mn = 1;
      let mx = -1;
      const end = Math.min(prev.length / 2, (b + 1) * ratio);
      for (let i = b * ratio; i < end; i += 1) {
        if (prev[i * 2] < mn) mn = prev[i * 2];
        if (prev[i * 2 + 1] > mx) mx = prev[i * 2 + 1];
      }
      next[b * 2] = mn;
      next[b * 2 + 1] = mx;
    }
    levels.push(next);
  }
  return { sizes: SIZES, levels };
}

export function encodeWav(channels, sr) {
  const n = channels[0].length;
  const ch = channels.length;
  const bytes = n * ch * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  const pcm = new Int16Array(buf, 44);
  for (let c = 0; c < ch; c += 1) {
    const src = channels[c];
    for (let i = 0; i < n; i += 1) {
      const s = src[i] < -1 ? -1 : src[i] > 1 ? 1 : src[i];
      pcm[i * ch + c] = s < 0 ? s * 32768 : s * 32767;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

let lamePromise = null;
function loadLame() {
  if (window.lamejs) return Promise.resolve(window.lamejs);
  if (!lamePromise) {
    lamePromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = LAME_URL;
      s.onload = () => (window.lamejs ? resolve(window.lamejs) : reject(new Error('MP3 encoder did not start')));
      s.onerror = () => {
        lamePromise = null;
        reject(new Error('Could not load the MP3 encoder (offline?). Choose WAV instead.'));
      };
      document.head.append(s);
    });
  }
  return lamePromise;
}

export async function encodeMp3(channels, sr, kbps, onProgress) {
  const lame = await loadLame();
  const n = channels[0].length;
  const enc = new lame.Mp3Encoder(channels.length, sr, kbps);
  const block = 1152 * 16;
  const toInt16 = (src, a, b) => {
    const out = new Int16Array(b - a);
    for (let i = 0; i < out.length; i += 1) {
      const s = src[a + i] < -1 ? -1 : src[a + i] > 1 ? 1 : src[a + i];
      out[i] = s < 0 ? s * 32768 : s * 32767;
    }
    return out;
  };
  const parts = [];
  for (let i = 0, k = 0; i < n; i += block, k += 1) {
    const end = Math.min(n, i + block);
    const l = toInt16(channels[0], i, end);
    const chunk = channels.length > 1 ? enc.encodeBuffer(l, toInt16(channels[1], i, end)) : enc.encodeBuffer(l);
    if (chunk.length) parts.push(chunk);
    if (k % 24 === 0) {
      if (onProgress) onProgress(i / n);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const tail = enc.flush();
  if (tail.length) parts.push(tail);
  return new Blob(parts, { type: 'audio/mpeg' });
}
