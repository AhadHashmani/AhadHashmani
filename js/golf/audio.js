/**
 * Paper League Golf — procedural sound. Nothing loads from the network; every
 * sound is synthesised, follows a real game event and is rate-limited so
 * bounces never chatter. The context starts only from a player gesture.
 */

export class GolfAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.8;       // sound effects
    this.musicVolume = 0.45; // background music, set independently
    this.muted = false;
    this.lastImpact = 0;
    this.loops = {};
    this.available = true;
    try {
      const v = Number(localStorage.getItem('golf:volume'));
      if (Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem('golf:volume') !== null) this.volume = v;
      this.muted = localStorage.getItem('golf:muted') === '1';
      const mv = localStorage.getItem('golf:music');
      if (mv !== null && Number.isFinite(Number(mv))) this.musicVolume = Math.max(0, Math.min(1, Number(mv)));
    } catch { /* storage unavailable: defaults */ }
  }

  /** Call from a pointer/key handler. */
  unlock() {
    if (!this.available) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) { this.available = false; return; }
        this.ctx = new AC();
        this.out = this.ctx.createGain();
        this.out.connect(this.ctx.destination);
        // Two independent buses: effects (`master`, kept for every existing call) and music.
        this.master = this.ctx.createGain();
        this.master.connect(this.out);
        this.musicBus = this.ctx.createGain();
        this.musicBus.connect(this.out);
        this.noiseBuf = this._noiseBuffer();
        this._applyVolume();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.available = false;
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    try { localStorage.setItem('golf:volume', String(this.volume)); } catch { /* ignore */ }
    this._applyVolume();
  }

  setMuted(m) {
    this.muted = Boolean(m);
    try { localStorage.setItem('golf:muted', this.muted ? '1' : '0'); } catch { /* ignore */ }
    this._applyVolume();
  }

  setMusicVolume(v) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    try { localStorage.setItem('golf:music', String(this.musicVolume)); } catch { /* ignore */ }
    this._applyVolume();
  }

  _applyVolume() {
    if (!this.ctx) return;
    this.out.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.02);
    this.master.gain.setTargetAtTime(this.volume * 0.7, this.ctx.currentTime, 0.02);
    this.musicBus.gain.setTargetAtTime(this.musicVolume * 0.6, this.ctx.currentTime, 0.05);
  }

  /** Light office-lounge background loop on the music bus (separate volume). */
  music(on) {
    if (!this.ready) return;
    if (on && !this.loops.music) {
      const out = this.ctx.createGain(); out.gain.value = 0; out.connect(this.musicBus);
      out.gain.setTargetAtTime(1, this.ctx.currentTime, 1.2);
      const prog = [[220, 277.2, 329.6, 415.3], [196, 246.9, 293.7, 370], [174.6, 220, 261.6, 329.6], [196, 246.9, 293.7, 349.2]];
      const bass = [110, 98, 87.3, 98];
      let step = 0;
      const play = () => {
        const i = step % prog.length;
        prog[i].forEach((f, k) => this._tone(f, 2.1, { type: 'sine', gain: 0.022, attack: 0.3, delay: k * 0.03, out }));
        this._tone(bass[i], 0.5, { type: 'triangle', gain: 0.05, out });
        this._tone(bass[i], 0.4, { type: 'triangle', gain: 0.035, delay: 1.1, out });
        if (step % 2) [0, 0.55, 1.1, 1.65].forEach((d, k) => this._tone(prog[i][(k + step) % 4] * 2, 0.18, { type: 'triangle', gain: 0.014, delay: d, out }));
        step += 1;
      };
      play();
      const timer = setInterval(play, 2200);
      this.loops.music = { out, timer };
    } else if (!on && this.loops.music) {
      const m = this.loops.music;
      clearInterval(m.timer);
      m.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
      setTimeout(() => { try { m.out.disconnect(); } catch { /* gone */ } }, 1500);
      this.loops.music = null;
    }
  }

  get ready() { return Boolean(this.ctx && this.ctx.state === 'running'); }

  _noiseBuffer() {
    const len = this.ctx.sampleRate * 1.5;
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i += 1) d[i] = Math.random() * 2 - 1;
    return b;
  }

  _tone(freq, dur, { type = 'sine', gain = 0.3, attack = 0.004, slide = 0, delay = 0, out = this.master } = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + 0.05);
  }

  _noise(dur, { freq = 1200, q = 1, gain = 0.3, type = 'bandpass', delay = 0, attack = 0.003 } = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  rustle(k = 1) { this._noise(0.12 * k + 0.05, { freq: 3200, q: 0.7, gain: 0.08 * k }); this._noise(0.08, { freq: 5200, q: 1.2, gain: 0.05 * k, delay: 0.05 }); }
  whoosh(power) { this._noise(0.18 + power * 0.1, { freq: 900 + power * 1400, q: 0.6, gain: 0.05 + power * 0.08, attack: 0.06 }); }

  /** Club meets ball: a crisp paper "tock" scaled by the strike. */
  contact(power, club) {
    const p = Math.max(0.1, Math.min(1.1, power));
    if (club === 'putter') {
      this._tone(520, 0.08, { type: 'triangle', gain: 0.12 + p * 0.1 });
      this._noise(0.05, { freq: 2600, q: 2, gain: 0.06 });
      return;
    }
    const note = { driver: 340, iron: 560, loft: 425, wedge: 285 }[club] || 440;
    this._tone(note, 0.09, { type: 'triangle', gain: 0.18 + p * 0.18, slide: -120 });
    this._noise(0.07, { freq: 2200 + p * 1500, q: 1.4, gain: 0.12 + p * 0.12 });
    this._noise(0.16, { freq: 6000, q: 0.5, gain: 0.03 + p * 0.04, delay: 0.02 });
  }

  impact(sound, strength) {
    if (!this.ready) return;
    const now = performance.now();
    if (now - this.lastImpact < 70 || strength < 0.9) return;
    this.lastImpact = now;
    const s = Math.min(1, strength / 10);
    const map = {
      soft: [180, 700], hard: [520, 2200], wood: [330, 1300], paper: [260, 3200], metal: [880, 3800], plastic: [600, 2600],
    }[sound] || [300, 1500];
    this._tone(map[0], 0.07, { type: sound === 'metal' ? 'square' : 'triangle', gain: 0.04 + s * 0.12 });
    this._noise(0.05 + s * 0.04, { freq: map[1], q: 1.3, gain: 0.03 + s * 0.1 });
    if (sound === 'metal') this._tone(map[0] * 2.7, 0.25, { gain: 0.02 + s * 0.05, delay: 0.01 });
  }

  /** A restrained rolling hiss whose level follows the ball speed. */
  roll(speed, sound) {
    if (!this.ready) return;
    if (!this.loops.roll) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf; src.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 600;
      const g = this.ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(this.master); src.start();
      this.loops.roll = { src, f, g };
    }
    const l = this.loops.roll;
    const k = Math.min(1, speed / 8);
    const base = sound === 'hard' || sound === 'wood' || sound === 'metal' ? 900 : 420;
    l.f.frequency.setTargetAtTime(base + k * 700, this.ctx.currentTime, 0.05);
    l.g.gain.setTargetAtTime(speed > 0.15 ? 0.02 + k * 0.05 : 0, this.ctx.currentTime, 0.06);
  }

  stopRoll() {
    if (this.loops.roll && this.ctx) this.loops.roll.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
  }

  cup() {
    this._noise(0.05, { freq: 1800, q: 3, gain: 0.12 });
    [0, 0.07, 0.13, 0.18].forEach((d, i) => this._tone(700 - i * 90, 0.06, { type: 'triangle', gain: 0.12 - i * 0.02, delay: d }));
    this._tone(180, 0.22, { gain: 0.2, delay: 0.22, slide: -60 });
  }

  celebrate(big = false) {
    const notes = big ? [523, 659, 784, 1047, 1319] : [523, 659, 784];
    notes.forEach((n, i) => this._tone(n, 0.22, { type: 'triangle', gain: 0.1, delay: 0.25 + i * 0.09 }));
  }

  penalty() { this._tone(330, 0.18, { type: 'square', gain: 0.06 }); this._tone(247, 0.3, { type: 'square', gain: 0.06, delay: 0.16 }); }
  ui() { this._tone(880, 0.05, { type: 'triangle', gain: 0.06 }); }
  turn() { this._tone(660, 0.07, { type: 'triangle', gain: 0.06 }); this._tone(990, 0.09, { type: 'triangle', gain: 0.05, delay: 0.07 }); }

  ding() {
    for (const [f, d] of [[1318, 0], [1046, 0.38]]) {
      this._tone(f, 1.4, { gain: 0.16, delay: d, attack: 0.002 });
      this._tone(f * 2.76, 0.6, { gain: 0.03, delay: d });
    }
  }

  jolt() { this._tone(60, 0.35, { type: 'sawtooth', gain: 0.12, slide: -20 }); this._noise(0.25, { freq: 300, q: 0.8, gain: 0.12 }); }

  doors() { this._noise(1.2, { freq: 500, q: 0.6, gain: 0.05, attack: 0.2 }); this._tone(90, 1.1, { type: 'sawtooth', gain: 0.025, attack: 0.2 }); }

  /** Mechanical hum + gentle elevator music while the doors are shut. */
  elevator(on) {
    if (!this.ready) return;
    if (on && !this.loops.elevator) {
      const out = this.ctx.createGain(); out.gain.value = 0; out.connect(this.musicBus);
      const hum = this.ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 55;
      const hf = this.ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 180;
      const hg = this.ctx.createGain(); hg.gain.value = 0.05;
      hum.connect(hf); hf.connect(hg); hg.connect(out); hum.start();
      out.gain.setTargetAtTime(1, this.ctx.currentTime, 0.4);
      // A soft four-chord loop.
      const chords = [[261.6, 329.6, 392], [220, 277.2, 329.6], [246.9, 311.1, 370], [196, 246.9, 293.7]];
      let step = 0;
      const play = () => {
        const ch = chords[step % chords.length];
        ch.forEach((f, i) => this._tone(f, 1.6, { type: 'sine', gain: 0.028, attack: 0.25, delay: i * 0.05, out }));
        this._tone(ch[0] * 2, 0.4, { type: 'triangle', gain: 0.02, delay: 0.8, out });
        step += 1;
      };
      play();
      const timer = setInterval(play, 1700);
      this.loops.elevator = { out, hum, timer };
    } else if (!on && this.loops.elevator) {
      const e = this.loops.elevator;
      clearInterval(e.timer);
      e.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
      setTimeout(() => { try { e.hum.stop(); e.out.disconnect(); } catch { /* already gone */ } }, 900);
      this.loops.elevator = null;
    }
  }

  /** Quiet office ambience: air handling and the odd distant keyboard. */
  ambience(on) {
    if (!this.ready) return;
    if (on && !this.loops.amb) {
      const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260;
      const g = this.ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(this.master); src.start();
      g.gain.setTargetAtTime(0.035, this.ctx.currentTime, 1);
      const timer = setInterval(() => {
        if (Math.random() < 0.45) for (let i = 0; i < 3 + Math.random() * 5; i += 1) this._noise(0.02, { freq: 3000, q: 4, gain: 0.008, delay: i * (0.08 + Math.random() * 0.06) });
      }, 2600);
      this.loops.amb = { src, g, timer };
    } else if (!on && this.loops.amb) {
      const a = this.loops.amb;
      clearInterval(a.timer);
      a.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
      setTimeout(() => { try { a.src.stop(); } catch { /* gone */ } }, 600);
      this.loops.amb = null;
    }
  }

  perk() { [660, 880, 1320].forEach((f, i) => this._tone(f, 0.18, { type: 'triangle', gain: 0.09, delay: i * 0.07 })); this._noise(0.3, { freq: 4000, q: 0.6, gain: 0.04, delay: 0.1 }); }
  promotion() { [523, 784, 1047, 1568].forEach((f, i) => this._tone(f, 0.3, { type: 'sine', gain: 0.08, delay: i * 0.09 })); }
  arm() { this._tone(740, 0.05, { type: 'square', gain: 0.03 }); }
  sticker() { this._tone(990, 0.06, { type: 'triangle', gain: 0.04 }); this._tone(1320, 0.05, { type: 'triangle', gain: 0.03, delay: 0.05 }); }
  wallTap() { this._noise(0.04, { freq: 2400, q: 2, gain: 0.05 }); }

  stopAll() {
    this.stopRoll();
    this.elevator(false);
    this.ambience(false);
    this.music(false);
  }

  dispose() {
    this.stopAll();
    for (const k of Object.keys(this.loops)) {
      const l = this.loops[k];
      if (l?.timer) clearInterval(l.timer);
    }
    try { this.loops.roll?.src.stop(); } catch { /* gone */ }
    this.loops = {};
    try { this.ctx?.close(); } catch { /* gone */ }
    this.ctx = null;
  }
}
