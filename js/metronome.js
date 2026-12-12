// Metronome with any time signature. A look-ahead scheduler places clicks on the audio
// clock, so timing stays steady even when the UI thread is busy.
// bpm always counts quarter notes. The bottom number of the signature sets the click unit:
// 4/4 at 100 clicks 100 times a minute, 8/8 at 100 clicks 200 times (eighth notes).
const LOOKAHEAD = 0.12; // seconds scheduled in advance
const INTERVAL = 25; // ms between scheduler runs

export function defaultAccents(beats, unit) {
  const accents = Array(beats).fill(1);
  const group = unit === 8 && beats % 3 === 0 ? 3 : beats;
  for (let i = 0; i < beats; i += group) accents[i] = 2;
  return accents;
}

export class Metronome {
  constructor(ctx, out) {
    this.ctx = ctx;
    this.out = out;
    this.bpm = 100;
    this.beats = 4;
    this.unit = 4;
    this.sub = 1;
    this.volume = 0.8;
    this.accents = defaultAccents(4, 4); // 0 silent, 1 normal, 2 accent
    this.running = false;
    this.onBeat = null;
    this.onRunChange = null; // called with true/false when clicking starts or ends
    this.queue = [];
    this.taps = [];
  }

  setSignature(beats, unit) {
    this.beats = beats;
    this.unit = unit;
    this.accents = defaultAccents(beats, unit);
  }

  setBpm(bpm) {
    this.bpm = Math.max(20, Math.min(400, Math.round(bpm)));
  }

  cycleAccent(index) {
    this.accents[index] = (this.accents[index] + 1) % 3;
  }

  // Starts clicking. With opts.bars set, plays that many bars and resolves when they end.
  start(opts = {}) {
    this.stop();
    this.ctx.resume();
    this.running = true;
    if (this.onRunChange) this.onRunChange(true);
    this.beatIndex = 0;
    this.subIndex = 0;
    this.nextTime = this.ctx.currentTime + 0.06;
    this.ticksLeft = opts.bars ? opts.bars * this.beats * this.sub : Infinity;
    this.queue = [];
    this.timer = setInterval(() => this.schedule(), INTERVAL);
    this.schedule();
    this.raf = requestAnimationFrame(() => this.paint());
    return new Promise((resolve) => {
      this.finish = resolve;
    });
  }

  stop() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    const wasRunning = this.running;
    this.running = false;
    this.queue = [];
    if (wasRunning && this.onRunChange) this.onRunChange(false);
    if (this.onBeat) this.onBeat(null);
    if (this.finish) {
      this.finish(false);
      this.finish = null;
    }
  }

  schedule() {
    while (this.running && this.nextTime < this.ctx.currentTime + LOOKAHEAD) {
      if (this.ticksLeft <= 0) {
        const wait = Math.max(0, (this.nextTime - this.ctx.currentTime) * 1000);
        clearInterval(this.timer);
        setTimeout(() => {
          if (!this.running) return;
          this.running = false;
          if (this.onRunChange) this.onRunChange(false);
          if (this.onBeat) this.onBeat(null);
          if (this.finish) this.finish(true);
          this.finish = null;
        }, wait);
        return;
      }
      const level = this.subIndex === 0 ? this.accents[this.beatIndex] : 3;
      if (level > 0) this.click(this.nextTime, level);
      this.queue.push({ time: this.nextTime, beat: this.beatIndex, sub: this.subIndex });
      this.ticksLeft -= 1;
      this.nextTime += this.tickLength();
      this.subIndex += 1;
      if (this.subIndex >= this.sub) {
        this.subIndex = 0;
        this.beatIndex = (this.beatIndex + 1) % this.beats;
      }
    }
  }

  // Seconds between clicks: one quarter note is 60/bpm, the unit note is 4/unit of that.
  tickLength() {
    return ((60 / this.bpm) * (4 / this.unit)) / this.sub;
  }

  click(time, level) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.value = { 1: 1000, 2: 1600, 3: 700 }[level];
    const peak = this.volume * (level === 3 ? 0.4 : 1);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(gain);
    gain.connect(this.out);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  paint() {
    while (this.queue.length && this.queue[0].time <= this.ctx.currentTime) {
      const tick = this.queue.shift();
      if (this.onBeat && tick.sub === 0) this.onBeat(tick.beat);
    }
    if (this.running || this.queue.length) this.raf = requestAnimationFrame(() => this.paint());
  }

  // Tap tempo: average of the last few intervals between taps.
  tap() {
    const now = performance.now();
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = [];
    this.taps.push(now);
    this.taps = this.taps.slice(-6);
    if (this.taps.length < 2) return null;
    const gaps = this.taps.slice(1).map((t, i) => t - this.taps[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    this.setBpm(60000 / avg);
    return this.bpm;
  }
}
