// Multi-lane timeline for the beat editor: a bar/time ruler, the click lane (beat grid + tempo
// curve), and the waveforms of the drumless and drums-only tracks, all on one shared time axis.
// Drag a beat to move it, drag empty space to pan, tap to move the playhead, ctrl+wheel to zoom.
import { indexAt, nearestIndex, numbering, bpmAt, moveBeat } from './beatmap.js';

export const RULER_H = 36;
export const LANES = [
  { key: 'click', label: 'Click', h: 78 },
  { key: 'rest', label: 'Drumless', h: 90 },
  { key: 'drums', label: 'Drums', h: 90 },
];
export const TOTAL_H = RULER_H + LANES.reduce((s, l) => s + l.h, 0);
const STEPS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
export const MIN_PPS = 3;
export const MAX_PPS = 2400;

const fmt = (t, fine) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${fine ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0')}`;
};

export class Timeline {
  constructor(host, st, hooks) {
    this.st = st;
    this.hooks = hooks;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'tl-canvas';
    this.canvas.style.height = `${TOTAL_H}px`;
    this.canvas.style.width = '100%';
    this.over = document.createElement('canvas');
    this.over.className = 'tl-over';
    host.append(this.canvas);
    this.overHost = null;
    this.ctx = this.canvas.getContext('2d');
    this.octx = this.over.getContext('2d');
    this.w = 300;
    this.dpr = window.devicePixelRatio || 1;
    this.dirty = true;
    this.numCache = null;
    this.numFor = null;
    this.drag = null;
    this.readColors();
    this.bind();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.loop = () => {
      if (this.dirty) this.paint();
      this.raf = requestAnimationFrame(this.loop);
    };
    this.raf = requestAnimationFrame(this.loop);
  }

  attachOverview(host) {
    host.append(this.over);
    this.overHost = host;
    this.ro.observe(host);
    this.resize();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.unbind();
    this.canvas.remove();
    this.over.remove();
  }

  readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    this.c = {
      bg: v('--bg', '#0e1014'),
      panel: v('--panel', '#171a21'),
      panel2: v('--panel-2', '#1e222b'),
      line: v('--line', '#2a2f3a'),
      text: v('--text', '#eceef2'),
      muted: v('--muted', '#8d95a5'),
      accent: v('--accent', '#ff6a3d'),
      accent2: v('--accent-2', '#ffb347'),
      blue: '#5b8def',
      sel: '#00a3ff',
    };
  }

  invalidate() {
    this.dirty = true;
  }

  invalidateBeats() {
    this.numCache = null;
    this.dirty = true;
  }

  get view() {
    return this.st.view;
  }

  duration() {
    return this.st.session.length / this.st.session.sr;
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.w = Math.max(200, Math.floor(rect.width));
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(TOTAL_H * this.dpr);
    if (this.overHost) {
      const ow = Math.max(200, Math.floor(this.overHost.getBoundingClientRect().width));
      this.over.width = Math.round(ow * this.dpr);
      this.over.height = Math.round(44 * this.dpr);
      this.over.style.width = '100%';
      this.over.style.height = '44px';
      this.ow = ow;
    }
    this.clampView();
    this.dirty = true;
  }

  clampView() {
    const v = this.view;
    v.pps = Math.max(MIN_PPS, Math.min(MAX_PPS, v.pps));
    const span = this.w / v.pps;
    const max = Math.max(0, this.duration() - span * 0.5);
    v.start = Math.max(0, Math.min(max, v.start));
  }

  timeAt(x) {
    return this.view.start + x / this.view.pps;
  }

  xAt(t) {
    return (t - this.view.start) * this.view.pps;
  }

  zoomBy(factor, anchorX = this.w / 2) {
    const v = this.view;
    const anchorT = this.timeAt(anchorX);
    v.pps = Math.max(MIN_PPS, Math.min(MAX_PPS, v.pps * factor));
    v.start = anchorT - anchorX / v.pps;
    this.clampView();
    this.dirty = true;
  }

  fitAll() {
    this.view.pps = Math.max(MIN_PPS, (this.w - 8) / Math.max(1, this.duration()));
    this.view.start = 0;
    this.clampView();
    this.dirty = true;
  }

  // Scrolls so that time t is visible; with `center` it lands in the middle.
  reveal(t, center = false) {
    const v = this.view;
    const span = this.w / v.pps;
    if (center || t < v.start || t > v.start + span * 0.92) v.start = t - span * (center ? 0.5 : 0.12);
    this.clampView();
    this.dirty = true;
  }

  numbers() {
    if (!this.numCache || this.numFor !== this.st.beats) {
      this.numCache = numbering(this.st.beats);
      this.numFor = this.st.beats;
    }
    return this.numCache;
  }

  // ---- interaction ----
  bind() {
    this.onDown = (e) => this.pointerDown(e);
    this.onMove = (e) => this.pointerMove(e);
    this.onUp = (e) => this.pointerUp(e);
    this.onWheel = (e) => this.wheel(e);
    this.canvas.addEventListener('pointerdown', this.onDown);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', this.onUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.onOverDown = (e) => this.overDown(e);
    this.onOverMove = (e) => {
      if (this.overDrag) this.overSet(e);
    };
    this.onOverUp = () => {
      this.overDrag = false;
    };
    this.over.addEventListener('pointerdown', this.onOverDown);
    this.over.addEventListener('pointermove', this.onOverMove);
    this.over.addEventListener('pointerup', this.onOverUp);
    this.over.addEventListener('pointercancel', this.onOverUp);
  }

  unbind() {
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  beatNear(x, tol) {
    const beats = this.st.beats;
    const i = nearestIndex(beats, this.timeAt(x));
    if (i < 0) return -1;
    return Math.abs(beats[i].t - this.timeAt(x)) * this.view.pps <= tol ? i : -1;
  }

  pointerDown(e) {
    if (e.button > 0) return;
    const { x, y } = this.local(e);
    const tol = e.pointerType === 'touch' ? 16 : 8;
    const hit = this.beatNear(x, tol);
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { x, y, start: this.view.start, beat: hit, base: this.st.beats, moved: false, inRuler: y < RULER_H && hit < 0 };
    if (hit >= 0) this.hooks.onSelect(hit);
  }

  pointerMove(e) {
    const { x, y } = this.local(e);
    const d = this.drag;
    if (!d) {
      this.canvas.style.cursor = this.beatNear(x, 8) >= 0 ? 'ew-resize' : 'default';
      return;
    }
    const dx = x - d.x;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    if (d.beat >= 0) {
      this.st.beats = moveBeat(d.base, d.beat, d.base[d.beat].t + dx / this.view.pps);
      this.invalidateBeats();
      this.hooks.onLiveEdit(d.beat);
    } else if (d.inRuler) {
      this.hooks.onSeek(Math.max(0, this.timeAt(x)));
    } else {
      this.view.start = d.start - dx / this.view.pps;
      this.clampView();
      this.dirty = true;
    }
  }

  pointerUp(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const { x } = this.local(e);
    if (d.moved && d.beat >= 0) this.hooks.onCommitMove(d.base, d.beat);
    else if (!d.moved) {
      if (d.beat < 0) {
        this.hooks.onSeek(Math.max(0, this.timeAt(x)));
        this.hooks.onSelect(-1);
      }
    }
  }

  wheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * 0.0025), this.local(e).x);
    } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      this.view.start += (e.shiftKey ? e.deltaY : e.deltaX) / this.view.pps;
      this.clampView();
      this.dirty = true;
    }
  }

  overSet(e) {
    const r = this.over.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    const span = this.w / this.view.pps;
    this.view.start = frac * this.duration() - span / 2;
    this.clampView();
    this.dirty = true;
  }

  overDown(e) {
    this.over.setPointerCapture(e.pointerId);
    this.overDrag = true;
    this.overSet(e);
  }

  // ---- drawing ----
  paint() {
    this.dirty = false;
    const { ctx, c, w } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, TOTAL_H);
    let y = RULER_H;
    LANES.forEach((lane, k) => {
      ctx.fillStyle = k % 2 ? c.panel2 : c.panel;
      ctx.fillRect(0, y, w, lane.h);
      y += lane.h;
    });
    ctx.fillStyle = c.panel2;
    ctx.fillRect(0, 0, w, RULER_H);
    const t0 = this.view.start;
    const t1 = t0 + w / this.view.pps;
    this.drawRuler(t0, t1);
    this.drawClickLane(t0, t1, RULER_H, LANES[0].h);
    this.drawWave(this.st.session.peaks.rest, RULER_H + LANES[0].h, LANES[1].h, c.blue, this.audible('rest'));
    this.drawWave(this.st.session.peaks.drums, RULER_H + LANES[0].h + LANES[1].h, LANES[2].h, c.accent2, this.audible('drums'));
    this.drawGridLines(t0, t1);
    this.drawPlayhead();
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    let ly = RULER_H;
    ctx.moveTo(0, ly + 0.5);
    ctx.lineTo(w, ly + 0.5);
    for (const lane of LANES) {
      ly += lane.h;
      ctx.moveTo(0, ly + 0.5);
      ctx.lineTo(w, ly + 0.5);
    }
    ctx.stroke();
    this.paintOverview();
  }

  audible(key) {
    const lane = this.st.lane;
    const anySolo = lane.click.solo || lane.rest.solo || lane.drums.solo;
    return anySolo ? lane[key].solo : !lane[key].mute;
  }

  drawRuler(t0, t1) {
    const { ctx, c, w } = this;
    const pps = this.view.pps;
    const step = STEPS.find((s) => s * pps >= 70) || 300;
    ctx.font = '10px system-ui, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = c.muted;
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let t = Math.ceil(t0 / step) * step; t < t1; t += step) {
      const x = Math.round((t - t0) * pps) + 0.5;
      ctx.moveTo(x, RULER_H - 7);
      ctx.lineTo(x, RULER_H);
      ctx.fillText(fmt(t, step < 1), x + 3, RULER_H - 3);
    }
    ctx.stroke();
    // bar numbers
    const beats = this.st.beats;
    const num = this.numbers();
    ctx.fillStyle = c.accent;
    ctx.font = 'bold 11px system-ui, sans-serif';
    let lastX = -100;
    for (let i = Math.max(0, indexAt(beats, t0 - 2)); i < beats.length && beats[i].t <= t1 + 1; i += 1) {
      if (!beats[i].d) continue;
      const x = (beats[i].t - t0) * pps;
      if (x < -20 || x > w) continue;
      ctx.fillRect(Math.round(x), 2, 1, 12);
      if (x - lastX >= 26) {
        ctx.fillText(String(num.bar[i]), x + 3, 12);
        lastX = x;
      }
    }
  }

  drawClickLane(t0, t1, y0, h) {
    const { ctx, c, w } = this;
    const pps = this.view.pps;
    const beats = this.st.beats;
    const num = this.numbers();
    const dim = this.audible('click') ? 1 : 0.4;
    ctx.globalAlpha = dim;
    // tempo curve
    if (beats.length > 2) {
      const bpms = this.bpmRange();
      ctx.strokeStyle = c.accent2;
      ctx.globalAlpha = 0.45 * dim;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      for (let i = Math.max(0, indexAt(beats, t0) - 1); i < beats.length && beats[i].t <= t1 + 1; i += 1) {
        const x = (beats[i].t - t0) * pps;
        const bpm = Math.max(bpms.lo, Math.min(bpms.hi, bpmAt(beats, i)));
        const yy = y0 + h - 8 - ((bpm - bpms.lo) / (bpms.hi - bpms.lo)) * (h - 30);
        if (started) {
          ctx.lineTo(x, yy);
        } else {
          ctx.moveTo(x, yy);
          started = true;
        }
      }
      ctx.stroke();
      ctx.globalAlpha = dim;
    }
    // beat ticks
    ctx.font = '10px system-ui, sans-serif';
    let lastLabel = -100;
    for (let i = Math.max(0, indexAt(beats, t0 - 1)); i < beats.length && beats[i].t <= t1 + 1; i += 1) {
      const b = beats[i];
      const x = (b.t - t0) * pps;
      if (x < -2 || x > w + 2) continue;
      const sel = i === this.st.sel;
      ctx.strokeStyle = sel ? c.sel : b.d ? c.accent : c.text;
      ctx.globalAlpha = (sel ? 1 : b.d ? 1 : 0.5) * dim;
      ctx.lineWidth = sel ? 3 : b.d ? 2.5 : 1.5;
      ctx.beginPath();
      const top = b.d ? y0 + 16 : y0 + 30;
      ctx.moveTo(Math.round(x) + 0.5, top);
      ctx.lineTo(Math.round(x) + 0.5, y0 + h - 4);
      ctx.stroke();
      if (sel) {
        ctx.fillStyle = c.sel;
        ctx.beginPath();
        ctx.arc(Math.round(x) + 0.5, top - 3, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (x - lastLabel >= 22) {
        ctx.globalAlpha = dim;
        ctx.fillStyle = b.d ? c.accent : c.muted;
        ctx.fillText(b.d ? `${num.bar[i]}` : `${num.beat[i]}`, x + 3, y0 + 12);
        lastLabel = x;
      }
    }
    ctx.globalAlpha = 1;
  }

  bpmRange() {
    const beats = this.st.beats;
    if (this.bpmFor !== beats) {
      const all = [];
      for (let i = 0; i + 1 < beats.length; i += 1) all.push(bpmAt(beats, i));
      all.sort((a, b) => a - b);
      const med = all[all.length >> 1] || 100;
      this.bpmCache = { lo: Math.max(20, med * 0.5), hi: med * 2 };
      this.bpmFor = beats;
    }
    return this.bpmCache;
  }

  drawWave(peaks, y0, h, color, audible) {
    const { ctx, w } = this;
    const sr = this.st.session.sr;
    const pps = this.view.pps;
    const spp = sr / pps; // samples per pixel
    let lvl = 0;
    for (let l = 0; l < peaks.sizes.length; l += 1) if (peaks.sizes[l] <= spp) lvl = l;
    const bs = peaks.sizes[lvl];
    const data = peaks.levels[lvl];
    const blocks = data.length / 2;
    const mid = y0 + h / 2;
    const amp = h / 2 - 3;
    ctx.fillStyle = color;
    ctx.globalAlpha = audible ? 0.9 : 0.3;
    for (let x = 0; x < w; x += 1) {
      const s0 = (this.view.start + x / pps) * sr;
      const b0 = Math.floor(s0 / bs);
      if (b0 >= blocks) break;
      const b1 = Math.min(blocks, Math.max(b0 + 1, Math.ceil((s0 + spp) / bs)));
      let mn = 1;
      let mx = -1;
      for (let b = Math.max(0, b0); b < b1; b += 1) {
        if (data[b * 2] < mn) mn = data[b * 2];
        if (data[b * 2 + 1] > mx) mx = data[b * 2 + 1];
      }
      if (mx < mn) continue;
      const top = mid - Math.min(1, mx) * amp;
      const bottom = mid - Math.max(-1, mn) * amp;
      ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
    }
    ctx.globalAlpha = 1;
  }

  drawGridLines(t0, t1) {
    const { ctx, c, w } = this;
    const pps = this.view.pps;
    const beats = this.st.beats;
    const y0 = RULER_H + LANES[0].h;
    ctx.lineWidth = 1;
    for (let i = Math.max(0, indexAt(beats, t0 - 1)); i < beats.length && beats[i].t <= t1 + 1; i += 1) {
      const b = beats[i];
      const x = Math.round((b.t - t0) * pps) + 0.5;
      if (x < -1 || x > w + 1) continue;
      const sel = i === this.st.sel;
      ctx.strokeStyle = sel ? c.sel : b.d ? c.accent : c.text;
      ctx.globalAlpha = sel ? 0.95 : b.d ? 0.75 : 0.22;
      ctx.lineWidth = sel ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, TOTAL_H);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  drawPlayhead() {
    const { ctx, c } = this;
    const x = Math.round(this.xAt(this.st.pos)) + 0.5;
    if (x < -2 || x > this.w + 2) return;
    ctx.strokeStyle = c.text;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TOTAL_H);
    ctx.stroke();
    ctx.fillStyle = c.text;
    ctx.beginPath();
    ctx.moveTo(x - 5, 0);
    ctx.lineTo(x + 5, 0);
    ctx.lineTo(x, 7);
    ctx.fill();
  }

  paintOverview() {
    if (!this.overHost || !this.ow) return;
    const { octx: o, c, ow } = this;
    const h = 44;
    o.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    o.clearRect(0, 0, ow, h);
    o.fillStyle = c.panel;
    o.fillRect(0, 0, ow, h);
    const dur = this.duration();
    const sr = this.st.session.sr;
    const draw = (peaks, color) => {
      const perPx = (dur * sr) / ow;
      let lvl = 0;
      for (let l = 0; l < peaks.sizes.length; l += 1) if (peaks.sizes[l] <= perPx) lvl = l;
      const data = peaks.levels[lvl];
      const bs = peaks.sizes[lvl];
      const blocks = data.length / 2;
      o.fillStyle = color;
      o.globalAlpha = 0.75;
      for (let x = 0; x < ow; x += 1) {
        const b0 = Math.floor(((x / ow) * dur * sr) / bs);
        const b1 = Math.min(blocks, Math.max(b0 + 1, Math.ceil((((x + 1) / ow) * dur * sr) / bs)));
        let mx = 0;
        for (let b = b0; b < b1; b += 1) mx = Math.max(mx, Math.abs(data[b * 2]), Math.abs(data[b * 2 + 1]));
        const hh = Math.min(1, mx) * (h / 2 - 2);
        o.fillRect(x, h / 2 - hh, 1, Math.max(1, hh * 2));
      }
      o.globalAlpha = 1;
    };
    draw(this.st.session.peaks.rest, c.blue);
    draw(this.st.session.peaks.drums, c.accent2);
    const x0 = (this.view.start / dur) * ow;
    const wv = Math.max(3, ((this.w / this.view.pps) / dur) * ow);
    o.globalAlpha = 0.14;
    o.fillStyle = c.text;
    o.fillRect(x0, 0, wv, h);
    o.globalAlpha = 1;
    o.strokeStyle = c.text;
    o.lineWidth = 1;
    o.strokeRect(x0 + 0.5, 0.5, wv, h - 1);
    o.fillStyle = c.accent;
    o.fillRect(Math.round((this.st.pos / dur) * ow), 0, 2, h);
  }
}
