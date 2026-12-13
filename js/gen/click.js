// Click sounds and rendering. Works like a DAW metronome that follows the tempo map: the first
// beat of every bar gets the strong sound, the other beats the weak one, and optional
// subdivisions are placed evenly between beats. The same code feeds live preview and export.
import { indexAt } from './beatmap.js';

export const SOUNDS = { beep: 'Beep', wood: 'Wood block', tick: 'Tick' };
export const DEFAULT_CLICK = { sound: 'beep', strong: 1, weak: 0.7, sub: 1, subVol: 0.35 };

// levels: 2 = bar start (strong), 1 = other beat (weak), 3 = subdivision
export function clickSamples(sound, level, sr) {
  const seconds = sound === 'tick' ? 0.03 : sound === 'wood' ? 0.05 : 0.06;
  const len = Math.round(sr * seconds);
  const out = new Float32Array(len);
  let seed = 12345 + level;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const freq = { beep: { 2: 1600, 1: 1000, 3: 700 }, wood: { 2: 1250, 1: 850, 3: 620 }, tick: { 2: 3200, 1: 2400, 3: 1800 } }[sound][level];
  let prevNoise = 0;
  for (let i = 0; i < len; i += 1) {
    const t = i / sr;
    if (sound === 'beep') {
      const attack = Math.min(1, t / 0.002);
      out[i] = Math.sin(2 * Math.PI * freq * t) * attack * Math.exp(-t / 0.012);
    } else if (sound === 'wood') {
      const body = Math.sin(2 * Math.PI * freq * t) + 0.45 * Math.sin(2 * Math.PI * freq * 2.4 * t);
      out[i] = body * Math.exp(-t / 0.007) * 0.7 + (t < 0.0015 ? rand() * 0.3 : 0);
    } else {
      const n = rand();
      const hp = n - prevNoise;
      prevNoise = n;
      out[i] = (hp * 0.5 + 0.5 * Math.sin(2 * Math.PI * freq * t)) * Math.exp(-t / 0.004);
    }
  }
  return out;
}

// Click events with time in [from, to), as { t, level }, for a beat map.
export function clickEvents(beats, from, to, sub = 1) {
  const out = [];
  if (!beats.length) return out;
  for (let i = Math.max(0, indexAt(beats, from)); i < beats.length; i += 1) {
    const b = beats[i];
    if (b.t >= to) break;
    if (b.t >= from) out.push({ t: b.t, level: b.d ? 2 : 1 });
    if (sub > 1 && i + 1 < beats.length) {
      const gap = beats[i + 1].t - b.t;
      for (let k = 1; k < sub; k += 1) {
        const t = b.t + (gap * k) / sub;
        if (t >= from && t < to) out.push({ t, level: 3 });
      }
    }
  }
  return out;
}

export function levelGain(opts, level) {
  return level === 2 ? opts.strong : level === 1 ? opts.weak : opts.subVol * opts.weak;
}

// Mono click track as samples, sample-aligned to the beat times.
export function renderClick(beats, opts, length, sr) {
  const out = new Float32Array(length);
  const bank = { 1: clickSamples(opts.sound, 1, sr), 2: clickSamples(opts.sound, 2, sr), 3: clickSamples(opts.sound, 3, sr) };
  for (const e of clickEvents(beats, 0, length / sr + 1, opts.sub)) {
    const pos = Math.round(e.t * sr);
    const s = bank[e.level];
    const g = levelGain(opts, e.level);
    for (let j = 0; j < s.length && pos + j < length; j += 1) out[pos + j] += s[j] * g;
  }
  let peak = 0;
  for (let i = 0; i < length; i += 1) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.98) {
    const k = 0.98 / peak;
    for (let i = 0; i < length; i += 1) out[i] *= k;
  }
  return out;
}

// AudioBuffers for live preview, one per level, with the volumes baked in.
export function clickBank(ctx, opts) {
  const bank = {};
  for (const level of [1, 2, 3]) {
    const samples = clickSamples(opts.sound, level, ctx.sampleRate);
    const g = levelGain(opts, level);
    const buf = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) data[i] = samples[i] * g;
    bank[level] = buf;
  }
  return bank;
}
