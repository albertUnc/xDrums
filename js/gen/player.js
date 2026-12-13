// Preview playback for the beat editor: the drumless and drums-only tracks plus a live click
// that follows the beat map as it is edited, each lane with its own volume / mute / solo.
import { clickBank, clickEvents } from './click.js';

const AHEAD = 0.25; // seconds of clicks scheduled in advance

export class Auditioner {
  constructor(st) {
    this.st = st;
    this.ctx = new AudioContext({ sampleRate: st.session.sr });
    this.gain = {};
    for (const key of ['click', 'rest', 'drums']) {
      this.gain[key] = this.ctx.createGain();
      this.gain[key].connect(this.ctx.destination);
    }
    this.sources = [];
    this.pending = new Set();
    this.playing = false;
    this.offset = 0;
    this.t0 = 0;
    this.stopAt = null;
    this.rebuildClick();
    this.applyLanes();
  }

  get duration() {
    return this.st.session.length / this.st.session.sr;
  }

  rebuildClick() {
    this.bank = clickBank(this.ctx, this.st.click);
  }

  applyLanes() {
    const lane = this.st.lane;
    const anySolo = lane.click.solo || lane.rest.solo || lane.drums.solo;
    for (const key of ['click', 'rest', 'drums']) {
      const on = anySolo ? lane[key].solo : !lane[key].mute;
      this.gain[key].gain.value = on ? lane[key].vol : 0;
    }
  }

  position() {
    if (!this.playing) return this.offset;
    return Math.max(0, Math.min(this.duration, this.ctx.currentTime - this.t0));
  }

  async play(from = this.offset, stopAt = null) {
    this.halt();
    await this.ctx.resume();
    const start = Math.max(0, Math.min(this.duration - 0.01, from));
    const when = this.ctx.currentTime + 0.06;
    for (const key of ['rest', 'drums']) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.st.session[key];
      src.connect(this.gain[key]);
      src.start(when, start);
      this.sources.push(src);
    }
    this.t0 = when - start;
    this.nextFrom = start;
    this.stopAt = stopAt;
    this.playing = true;
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }

  tick() {
    if (!this.playing) return;
    const now = this.ctx.currentTime;
    const pos = now - this.t0;
    if (pos >= this.duration || (this.stopAt !== null && pos >= this.stopAt)) {
      this.pause(pos >= this.duration);
      if (this.onStop) this.onStop();
      return;
    }
    const horizon = pos + AHEAD;
    const events = clickEvents(this.st.beats, this.nextFrom, horizon, this.st.click.sub);
    for (const e of events) {
      const at = this.t0 + e.t;
      if (at < now - 0.005) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = this.bank[e.level];
      src.connect(this.gain.click);
      src.start(at);
      this.pending.add(src);
      src.onended = () => this.pending.delete(src);
    }
    this.nextFrom = horizon;
  }

  halt() {
    clearInterval(this.timer);
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    for (const s of this.pending) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.pending.clear();
  }

  pause(rewind = false) {
    if (this.playing) this.offset = rewind ? 0 : this.position();
    this.playing = false;
    this.halt();
  }

  seek(t) {
    const target = Math.max(0, Math.min(this.duration, t));
    if (this.playing) this.play(target, this.stopAt);
    else this.offset = target;
  }

  destroy() {
    this.pause();
    this.ctx.close();
  }
}
