// Beat map: every click position of a song, in seconds, plus which of them start a bar.
//   beats[i] = { t: seconds, d: 1 when the beat is the first of a bar, else 0 }
// Tempo is implied by the spacing (like a tempo map), bars by the d flags (like a meter map).
// All edit functions are pure: they return a new array and leave the input alone.

export const MIN_GAP = 0.04; // seconds, closest two beats may get

const clone = (beats) => beats.map((b) => ({ t: b.t, d: b.d }));

// Last index whose time is <= t, or -1 when t is before the first beat.
export function indexAt(beats, t) {
  let lo = 0;
  let hi = beats.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid].t <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export function nearestIndex(beats, t) {
  if (!beats.length) return -1;
  const i = indexAt(beats, t);
  if (i < 0) return 0;
  if (i >= beats.length - 1) return beats.length - 1;
  return t - beats[i].t <= beats[i + 1].t - t ? i : i + 1;
}

// Makes sure a map is usable: sorted, no beats closer than MIN_GAP, at least one bar start.
export function normalize(beats) {
  const sorted = clone(beats)
    .filter((b) => Number.isFinite(b.t) && b.t >= 0)
    .sort((a, b) => a.t - b.t);
  const out = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    if (last && b.t - last.t < MIN_GAP) {
      if (b.d) last.d = 1;
      continue;
    }
    out.push({ t: b.t, d: b.d ? 1 : 0 });
  }
  if (out.length && !out.some((b) => b.d)) out[0].d = 1;
  return out;
}

// Bar number and beat-in-bar for every beat. The first bar start is bar 1; beats before it
// are a pickup and count backwards (bar 0, -1, ...), like a pickup measure in a DAW.
export function numbering(beats) {
  const n = beats.length;
  const bar = new Int32Array(n);
  const beat = new Int32Array(n);
  const first = beats.findIndex((b) => b.d);
  if (first < 0) {
    for (let i = 0; i < n; i += 1) {
      bar[i] = 1;
      beat[i] = i + 1;
    }
    return { bar, beat };
  }
  let len = 4;
  for (let j = first + 1; j < n; j += 1) {
    if (beats[j].d) {
      len = j - first;
      break;
    }
  }
  for (let i = 0; i < first; i += 1) {
    const k = first - i; // 1 = the beat right before the first bar
    bar[i] = -Math.floor((k - 1) / len);
    beat[i] = len - ((k - 1) % len);
  }
  let cur = 0;
  let start = first;
  for (let i = first; i < n; i += 1) {
    if (beats[i].d && i !== first) {
      cur += 1;
      start = i;
    }
    bar[i] = cur + 1;
    beat[i] = i - start + 1;
  }
  return { bar, beat };
}

// Clicks per minute between beat i and the next one (the previous one for the last beat).
export function bpmAt(beats, i) {
  if (beats.length < 2) return 0;
  const j = Math.max(0, Math.min(beats.length - 2, i));
  const gap = beats[j + 1].t - beats[j].t;
  return gap > 0 ? 60 / gap : 0;
}

// Meter changes as a list: [{ bar, beats, index }], one entry whenever the bar length changes.
export function meterSections(beats) {
  const starts = [];
  beats.forEach((b, i) => {
    if (b.d) starts.push(i);
  });
  if (starts.length < 2) return [];
  const { bar } = numbering(beats);
  const out = [];
  for (let k = 0; k + 1 < starts.length; k += 1) {
    const len = starts[k + 1] - starts[k];
    const prev = out[out.length - 1];
    if (!prev || prev.beats !== len) out.push({ bar: bar[starts[k]], beats: len, index: starts[k] });
  }
  return out;
}

export function moveBeat(beats, i, t) {
  const out = clone(beats);
  const lo = i > 0 ? out[i - 1].t + MIN_GAP : 0;
  const hi = i < out.length - 1 ? out[i + 1].t - MIN_GAP : Infinity;
  out[i].t = Math.min(hi, Math.max(lo, t));
  return out;
}

export function insertBeat(beats, t, d = 0) {
  const at = indexAt(beats, t);
  if (at >= 0 && t - beats[at].t < MIN_GAP) return { beats, index: at };
  if (at + 1 < beats.length && beats[at + 1].t - t < MIN_GAP) return { beats, index: at + 1 };
  const out = clone(beats);
  out.splice(at + 1, 0, { t: Math.max(0, t), d });
  return { beats: out, index: at + 1 };
}

// Removing a bar start hands the bar start to the next beat so the bar structure survives.
export function deleteBeat(beats, i) {
  if (beats.length <= 2) return beats;
  const out = clone(beats);
  const [gone] = out.splice(i, 1);
  if (gone.d && out[i]) out[i].d = 1;
  return normalize(out);
}

export function toggleDownbeat(beats, i) {
  const out = clone(beats);
  out[i].d = out[i].d ? 0 : 1;
  return normalize(out);
}

// Starts regular bars of n beats at beat index `from`, up to (not including) `to`.
// The beat at `to` becomes a bar start so everything after keeps its own bars.
export function rebar(beats, from, n, to = beats.length) {
  const out = clone(beats);
  const end = Math.min(to, out.length);
  for (let i = from; i < end; i += 1) out[i].d = (i - from) % n === 0 ? 1 : 0;
  if (end < out.length) out[end].d = 1;
  return out;
}

export function shiftAll(beats, dt) {
  return normalize(beats.map((b) => ({ t: b.t + dt, d: b.d })));
}

// Twice as many clicks: a new beat halfway between each pair.
export function doubleBeats(beats) {
  const out = [];
  beats.forEach((b, i) => {
    out.push({ t: b.t, d: b.d });
    if (i + 1 < beats.length) out.push({ t: (b.t + beats[i + 1].t) / 2, d: 0 });
  });
  return out;
}

// Half as many clicks: keeps every other beat (parity 0 keeps indexes 0, 2, 4, ...).
export function halveBeats(beats, parity = 0) {
  const out = [];
  let carry = 0;
  beats.forEach((b, i) => {
    if ((i & 1) === parity) {
      out.push({ t: b.t, d: b.d || carry ? 1 : 0 });
      carry = 0;
    } else if (b.d) carry = 1;
  });
  return normalize(out);
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Constant tempo: robust straight-line fit of beat time against beat number.
export function fitSteady(beats) {
  const n = beats.length;
  if (n < 3) return beats;
  let use = beats.map((_, i) => i);
  let a = 0;
  let b = 0;
  for (let pass = 0; pass < 3; pass += 1) {
    const m = use.length;
    const mx = use.reduce((s, i) => s + i, 0) / m;
    const my = use.reduce((s, i) => s + beats[i].t, 0) / m;
    let sxx = 0;
    let sxy = 0;
    for (const i of use) {
      sxx += (i - mx) ** 2;
      sxy += (i - mx) * (beats[i].t - my);
    }
    b = sxx ? sxy / sxx : 0.5;
    a = my - b * mx;
    const res = beats.map((x, i) => Math.abs(x.t - (a + b * i)));
    const limit = Math.max(0.02, 3 * 1.4826 * median(res));
    const next = res.map((r, i) => (r <= limit ? i : -1)).filter((i) => i >= 0);
    if (next.length < 3 || next.length === use.length) break;
    use = next;
  }
  return normalize(beats.map((x, i) => ({ t: Math.max(0, a + b * i), d: x.d })));
}

// Removes jitter but keeps tempo drift: every beat becomes the local straight-line fit
// of the beats around it (k on each side).
export function smoothBeats(beats, k = 3) {
  const n = beats.length;
  if (n < 2 * k + 1) return beats;
  const out = clone(beats);
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - k);
    const hi = Math.min(n - 1, i + k);
    const m = hi - lo + 1;
    let mx = 0;
    let my = 0;
    for (let j = lo; j <= hi; j += 1) {
      mx += j;
      my += beats[j].t;
    }
    mx /= m;
    my /= m;
    let sxx = 0;
    let sxy = 0;
    for (let j = lo; j <= hi; j += 1) {
      sxx += (j - mx) ** 2;
      sxy += (j - mx) * (beats[j].t - my);
    }
    out[i].t = sxx ? my + (sxy / sxx) * (i - mx) : beats[i].t;
  }
  return normalize(out);
}

// Moves each beat to the strongest onset within +-win seconds when there is a clear one.
// env: onset strength per block, hop: seconds per block (a block's onset sits at its middle).
export function snapToOnsets(beats, env, hop, win = 0.04) {
  if (!env.length) return beats;
  const out = clone(beats);
  const span = Math.max(1, Math.round(win / hop));
  for (let i = 0; i < out.length; i += 1) {
    const c = Math.round(out[i].t / hop - 0.5);
    const lo = Math.max(0, c - span);
    const hi = Math.min(env.length - 1, c + span);
    let best = -1;
    let bestV = 0;
    let sum = 0;
    for (let f = lo; f <= hi; f += 1) {
      sum += env[f];
      if (env[f] > bestV) {
        bestV = env[f];
        best = f;
      }
    }
    const mean = sum / (hi - lo + 1);
    if (best >= 0 && bestV > 2.5 * mean) out[i].t = (best + 0.5) * hop;
  }
  for (let i = 1; i < out.length; i += 1) {
    if (out[i].t - out[i - 1].t < MIN_GAP) out[i].t = out[i - 1].t + MIN_GAP;
  }
  return out;
}

// Onset strength from a mono signal: how much the level rises from one short block to the next.
export function onsetEnvelope(samples, sr, hop = 64) {
  const blocks = Math.floor(samples.length / hop);
  const env = new Float32Array(blocks);
  let prev = 0;
  for (let f = 0; f < blocks; f += 1) {
    let e = 0;
    for (let i = f * hop, end = i + hop; i < end; i += 1) e += samples[i] * samples[i];
    e = Math.sqrt(e / hop);
    env[f] = Math.max(0, e - prev);
    prev = e;
  }
  return { env, hop: hop / sr };
}

// Continues the grid to the start and end of the song with the neighbouring tempo.
export function extendGrid(beats, duration) {
  if (beats.length < 4) return beats;
  const gaps = beats.slice(1).map((b, i) => b.t - beats[i].t);
  const head = median(gaps.slice(0, 8));
  const tail = median(gaps.slice(-8));
  const starts = [];
  beats.forEach((b, i) => {
    if (b.d) starts.push(i);
  });
  const firstLen = starts.length > 1 ? starts[1] - starts[0] : 4;
  const lastLen = starts.length > 1 ? starts[starts.length - 1] - starts[starts.length - 2] : 4;
  const front = [];
  for (let t = beats[0].t - head; t >= -0.001 && head > 0.05; t -= head) front.unshift({ t: Math.max(0, t), d: 0 });
  const back = [];
  for (let t = beats[beats.length - 1].t + tail; t < duration - 0.05 && tail > 0.05; t += tail) back.push({ t, d: 0 });
  const merged = [...front, ...clone(beats), ...back];
  const f0 = front.length + (starts.length ? starts[0] : 0);
  for (let i = 0; i < f0; i += 1) merged[i].d = (f0 - i) % firstLen === 0 ? 1 : 0;
  const l0 = front.length + (starts.length ? starts[starts.length - 1] : 0);
  for (let i = l0 + 1; i < merged.length; i += 1) merged[i].d = (i - l0) % lastLen === 0 ? 1 : 0;
  return normalize(merged);
}
