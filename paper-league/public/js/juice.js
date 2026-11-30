/**
 * Feel.
 *
 * The rules of a game are not what makes it feel good to play — the feedback
 * is. This module is the feedback layer for every scene in Paper League:
 *
 *   Camera   trauma-driven shake and a slow handheld drift
 *   Clock    hitstop and slow motion, in wall-clock seconds
 *   Debris   paper shards, dust, sparks and confetti
 *   Floaters text that pops and drifts up
 *   Sfx      a small synthesiser with pitch jitter, so repeats never grate
 *
 * Everything here is presentation only. A game can drop any of it and still
 * play the same; it just stops feeling like anything happened.
 */

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeInOutCubic = (t) => {
  const k = clamp(t, 0, 1);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
};
export const easeOutBack = (t) => {
  const k = clamp(t, 0, 1);
  const c = 1.70158;
  return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2);
};
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = (list) => list[Math.floor(Math.random() * list.length)];

/**
 * Screen shake with a trauma model: events add trauma, trauma decays, and the
 * offset is trauma squared so small bumps stay subtle and big ones hit hard.
 * The motion is a sum of incommensurate sines, which looks like a camera being
 * knocked rather than a random number generator being read.
 */
export class Camera {
  constructor({ max = 16, drift = 1.4 } = {}) {
    this.max = max;
    this.driftAmount = drift;
    this.trauma = 0;
    this.t = 0;
    this.x = 0;
    this.y = 0;
    this.rot = 0;
  }

  bump(amount = 0.35) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  update(dt) {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    const k = this.trauma * this.trauma;
    this.x = (Math.sin(this.t * 43.1) + Math.sin(this.t * 27.7) * 0.6) * this.max * k * 0.5;
    this.y = (Math.cos(this.t * 37.3) + Math.sin(this.t * 51.9) * 0.5) * this.max * k * 0.5;
    this.rot = Math.sin(this.t * 33.7) * 0.012 * k;
    // A permanent, almost invisible float keeps a static scene alive.
    this.x += Math.sin(this.t * 0.7) * this.driftAmount * 0.35;
    this.y += Math.cos(this.t * 0.53) * this.driftAmount * 0.25;
  }

  apply(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);
    if (this.rot) {
      ctx.translate(0, 0);
      ctx.rotate(this.rot);
    }
  }

  release(ctx) {
    ctx.restore();
  }
}

/**
 * Time, scaled.
 *
 * Hitstop is a few frames of zero: it is the single cheapest way to make a hit
 * read as contact instead of a pass-through. Slow motion is for the moments
 * that deserve to be watched.
 */
export class Clock {
  constructor() {
    this.freeze = 0;
    this.slowLeft = 0;
    this.slowScale = 0.4;
    this.realDt = 0;
  }

  hitstop(seconds = 0.05) {
    this.freeze = Math.max(this.freeze, seconds);
  }

  slowmo(scale = 0.4, seconds = 0.35) {
    this.slowScale = scale;
    this.slowLeft = Math.max(this.slowLeft, seconds);
  }

  /** Returns the scaled delta the simulation should advance by. */
  tick(dt) {
    this.realDt = dt;
    this.freeze = Math.max(0, this.freeze - dt);
    this.slowLeft = Math.max(0, this.slowLeft - dt);
    if (this.freeze > 0) return 0;
    return dt * (this.slowLeft > 0 ? this.slowScale : 1);
  }

  get slowed() {
    return this.freeze <= 0 && this.slowLeft > 0;
  }
}

/**
 * Paper debris.
 *
 * One particle is a small rotating polygon with gravity, drag and a lifetime.
 * The draw is deliberately flat: these are scraps of the same sheet as
 * everything else, not sparks from a different game.
 */
export class Debris {
  constructor(limit = 320) {
    this.items = [];
    this.limit = limit;
  }

  spawn(opts) {
    if (this.items.length > this.limit) this.items.shift();
    this.items.push({
      x: 0, y: 0, vx: 0, vy: 0,
      gravity: 240, drag: 0.99,
      life: 1, max: 1,
      size: 4, color: '#f8f2e2',
      spin: rand(-6, 6), rot: rand(0, 6.3),
      shape: 'shard', ...opts,
    });
  }

  burst(x, y, {
    count = 12, speed = 220, angle = -Math.PI / 2, spread = Math.PI * 2,
    colors = ['#f8f2e2'], size = [2, 6], life = [0.4, 0.9],
    gravity = 320, drag = 0.985, shape = 'shard',
  } = {}) {
    for (let i = 0; i < count; i += 1) {
      const a = angle + rand(-spread / 2, spread / 2);
      const v = speed * rand(0.45, 1.15);
      this.spawn({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: rand(life[0], life[1]),
        max: life[1],
        size: rand(size[0], size[1]),
        color: pick(colors),
        gravity,
        drag,
        shape,
      });
    }
  }

  /** A burst of confetti from the top of the screen, for a won match. */
  confetti(w, h, count = 90, colors = ['#ff6a3d', '#ffd45e', '#63c3e8', '#6fb267', '#e2668e', '#f8f2e2']) {
    for (let i = 0; i < count; i += 1) {
      this.spawn({
        x: rand(w * 0.1, w * 0.9),
        y: rand(-h * 0.3, h * 0.1),
        vx: rand(-90, 90),
        vy: rand(40, 160),
        gravity: 120,
        drag: 0.995,
        life: rand(1.6, 2.8),
        max: 2.8,
        size: rand(4, 9),
        color: pick(colors),
        spin: rand(-8, 8),
        shape: 'card',
      });
    }
  }

  update(dt) {
    for (const p of this.items) {
      p.vy += p.gravity * dt;
      p.vx *= Math.pow(p.drag, dt * 60);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      p.life -= dt;
    }
    this.items = this.items.filter((p) => p.life > 0);
  }

  draw(ctx, filter = null) {
    for (const p of this.items) {
      if (filter && !filter(p)) continue;
      const a = clamp(p.life / p.max, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'card') {
        ctx.fillRect(-p.size, -p.size * 0.6, p.size * 2, p.size * 1.2);
      } else if (p.shape === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size * 0.3);
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (2.2 - a), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size, p.size * 0.8);
        ctx.lineTo(-p.size, p.size * 0.7);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }
}

/** Short bits of text that rise and fade. */
export class Floaters {
  constructor() {
    this.items = [];
  }

  add(x, y, text, { color = '#2a2b3d', size = 22, life = 0.9, vy = -46, weight = 800, outline = 'rgba(255,253,246,0.9)' } = {}) {
    this.items.push({ x, y, text, color, size, life, max: life, vy, weight, outline });
  }

  update(dt) {
    for (const f of this.items) {
      f.y += f.vy * dt;
      f.vy *= 0.94;
      f.life -= dt;
    }
    this.items = this.items.filter((f) => f.life > 0);
  }

  draw(ctx) {
    for (const f of this.items) {
      const k = clamp(f.life / f.max, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.font = `${f.weight} ${f.size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.strokeStyle = f.outline;
      ctx.lineWidth = Math.max(2, f.size * 0.16);
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }
  }
}

/**
 * A tiny synthesiser.
 *
 * Every voice gets a few cents of random detune and a little timing jitter:
 * identical samples repeated ten times in a row is the fastest way to make a
 * game sound cheap.
 */
export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noise = null;
  }

  unlock() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    const len = Math.floor(this.ctx.sampleRate * 0.5);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  get ready() {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  resume() {
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume();
  }

  /** A pitched tone with an exponential sweep. */
  tone({ type = 'sine', from = 440, to = null, dur = 0.12, vol = 0.12, delay = 0, detune = 12 } = {}) {
    if (!this.ready) {
      this.resume();
      return;
    }
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.detune.value = rand(-detune, detune);
    osc.frequency.setValueAtTime(Math.max(20, from), t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** Filtered noise: a whoosh, a landing, a crowd. */
  whoosh({ dur = 0.3, vol = 0.12, from = 900, to = 240, delay = 0 } = {}) {
    if (!this.ready || !this.noise) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(from, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, to), t0 + dur);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  /** A two-note chime, used for scoring and menu confirmation. */
  chime(notes = [620, 930], { dur = 0.16, vol = 0.1 } = {}) {
    notes.forEach((n, i) => this.tone({ type: 'triangle', from: n, to: n * 1.02, dur, vol, delay: i * dur * 0.55 }));
  }

  close() {
    if (this.ctx) this.ctx.close().catch(() => {});
  }
}
