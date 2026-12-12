// Multi-track player. Three media elements (click, drumless song, drums) are kept in sync
// and mixed through Web Audio so each one can be muted or re-leveled while playing.
// Speed changes keep the pitch (media elements time-stretch natively).
export const KINDS = ['click', 'song', 'drums'];
const MASTER_ORDER = ['song', 'drums', 'click'];
const DRIFT_LIMIT = 0.04; // seconds a track may drift from the master before it is corrected

export class Engine extends EventTarget {
  constructor() {
    super();
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'playback' });
    this.master = this.ctx.createGain();
    this.stream = this.ctx.createMediaStreamDestination();
    this.bridgeEl = new Audio();
    this.bridgeEl.srcObject = this.stream.stream;
    this.bridgeEl.setAttribute('playsinline', '');
    this.bridge = false;
    this.held = false; // true while something other than the tracks (the metronome) needs the output
    this.tracks = {};
    for (const kind of KINDS) {
      const el = new Audio();
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      const gain = this.ctx.createGain();
      this.ctx.createMediaElementSource(el).connect(gain);
      gain.connect(this.master);
      this.tracks[kind] = { el, gain, url: null, loaded: false, muted: false, volume: 1 };
    }
    this.rate = 1;
    this.loop = { a: null, b: null, on: false };
    this.playing = false;
    this.setBridge(true);
    setInterval(() => this.tick(), 40);
  }

  // The bridge routes the mix through one ordinary <audio> element. Mobile browsers keep
  // playing such an element when the screen turns off, while a bare AudioContext is suspended.
  setBridge(on) {
    this.master.disconnect();
    this.bridge = on;
    this.master.connect(on ? this.stream : this.ctx.destination);
    if (!on) this.bridgeEl.pause();
    else if (this.playing) this.bridgeEl.play().catch(() => {});
  }

  ensureOutput() {
    if (this.bridge) this.bridgeEl.play().catch(() => this.setBridge(false));
  }

  holdOutput(on) {
    this.held = on;
    if (on) this.ensureOutput();
    else if (!this.playing) this.bridgeEl.pause();
  }

  get masterKind() {
    return MASTER_ORDER.find((k) => this.tracks[k].loaded) || null;
  }

  get hasAudio() {
    return this.masterKind !== null;
  }

  get duration() {
    const k = this.masterKind;
    const d = k ? this.tracks[k].el.duration : 0;
    return Number.isFinite(d) ? d : 0;
  }

  get position() {
    const k = this.masterKind;
    return k ? this.tracks[k].el.currentTime : 0;
  }

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  async load(blobs) {
    this.pause();
    this.loop = { a: null, b: null, on: false };
    const waits = [];
    for (const kind of KINDS) {
      const t = this.tracks[kind];
      if (t.url) URL.revokeObjectURL(t.url);
      t.url = null;
      t.loaded = false;
      if (blobs[kind]) {
        t.url = URL.createObjectURL(blobs[kind]);
        t.el.src = t.url;
        t.el.playbackRate = this.rate;
        t.el.preservesPitch = true;
        t.loaded = true;
        waits.push(
          new Promise((resolve, reject) => {
            t.el.onloadedmetadata = resolve;
            t.el.onerror = () => reject(new Error(`Could not decode the ${kind} track`));
          }),
        );
      } else {
        t.el.removeAttribute('src');
        t.el.load();
      }
    }
    await Promise.all(waits);
    this.emit('loaded');
  }

  async play() {
    if (!this.hasAudio) return;
    await this.ctx.resume();
    const pos = this.position;
    const active = KINDS.filter((k) => this.tracks[k].loaded);
    for (const k of active) this.tracks[k].el.currentTime = pos;
    this.playing = true;
    if (this.bridge) this.bridgeEl.play().catch(() => this.setBridge(false));
    await Promise.all(active.map((k) => this.tracks[k].el.play()));
    this.emit('state');
  }

  pause() {
    this.playing = false;
    for (const kind of KINDS) this.tracks[kind].el.pause();
    if (!this.held) this.bridgeEl.pause();
    this.emit('state');
  }

  toggle() {
    return this.playing ? this.pause() : this.play();
  }

  seek(seconds) {
    const t = Math.max(0, Math.min(seconds, this.duration || seconds));
    for (const kind of KINDS) if (this.tracks[kind].loaded) this.tracks[kind].el.currentTime = t;
    this.emit('time');
  }

  setMuted(kind, muted) {
    const t = this.tracks[kind];
    t.muted = muted;
    t.gain.gain.setTargetAtTime(muted ? 0 : t.volume, this.ctx.currentTime, 0.01);
    this.emit('mix');
  }

  setVolume(kind, volume) {
    const t = this.tracks[kind];
    t.volume = volume;
    if (!t.muted) t.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.01);
    this.emit('mix');
  }

  setRate(rate) {
    this.rate = Math.max(0.25, Math.min(2, rate));
    for (const kind of KINDS) {
      const el = this.tracks[kind].el;
      el.playbackRate = this.rate;
      el.preservesPitch = true;
    }
    this.emit('rate');
  }

  setLoopPoint(which, seconds) {
    this.loop[which] = seconds;
    if (this.loop.a !== null && this.loop.b !== null && this.loop.b < this.loop.a) {
      [this.loop.a, this.loop.b] = [this.loop.b, this.loop.a];
    }
    this.emit('loop');
  }

  setLoopOn(on) {
    this.loop.on = on && this.loop.a !== null && this.loop.b !== null;
    this.emit('loop');
  }

  clearLoop() {
    this.loop = { a: null, b: null, on: false };
    this.emit('loop');
  }

  tick() {
    if (!this.playing) return;
    const masterKind = this.masterKind;
    if (!masterKind) return;
    const master = this.tracks[masterKind].el;
    let pos = master.currentTime;
    if (this.loop.on && pos >= this.loop.b) {
      this.seek(this.loop.a);
      pos = this.loop.a;
    } else if (master.ended) {
      this.pause();
      this.emit('ended');
      return;
    }
    for (const kind of KINDS) {
      const t = this.tracks[kind];
      if (!t.loaded || kind === masterKind || t.el.ended) continue;
      if (Math.abs(t.el.currentTime - pos) > DRIFT_LIMIT) t.el.currentTime = pos;
    }
    this.emit('time');
  }
}
