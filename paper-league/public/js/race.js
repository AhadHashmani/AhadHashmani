/**
 * Paper Grand Prix on the big screen.
 *
 * One canvas split into as many views as there are racers: each racer gets a
 * camera, its own pseudo-3D road and its own HUD, so four people on four phones
 * are looking at the same race from four seats. With one phone the empty seats
 * are filled by paper rivals, which keeps the mode playable solo.
 *
 * The road is drawn the old arcade way — bands of ground projected through a
 * single focal length, with the curvature integrated as you look further ahead.
 * Everything is a flat polygon on paper, but the palette, props and lighting
 * are borrowed wholesale from the loudest kart racers: a rainbow circuit, a
 * volcano with lava seams, and a peppermint track.
 *
 * Powerups are drawn as paper theatre: a wrecking ball on a chain, a cone of
 * flame that chars a rival from the tail forward, and a shredder that turns a
 * plane into confetti.
 */
import { RaceRun, RACE, ITEMS, TRACKS } from '/shared/race.js';
import { MotionReader } from '/shared/motion.js';
import { PALETTES } from './avatar.js';

const INK = '#232733';
const PAPER = '#f8f2e2';
const ACCENT = '#e4572e';

const RAINBOW = ['#f5a3a3', '#f6c78e', '#f5e79b', '#a8d8a0', '#9cc7e8', '#b5a6e0'];

function folded(ctx, pts, fill, stroke = 'rgba(35,39,51,0.42)', width = 1) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export class RaceGame {
  constructor({ canvas, socket, players = [], track = 'rainbow', onEnd }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socket;
    this.onEnd = onEnd;
    this.trackId = TRACKS.some((t) => t.id === track) ? track : 'rainbow';

    this.run = new RaceRun({
      players,
      track: this.trackId,
      onEvent: (e) => this.handleEvent(e),
    });
    this.track = this.run.track;

    this.readers = new Map();
    this.tilts = new Map();
    this.lastPacket = new Map();
    this.keys = { left: false, right: false };
    this.mouseTilt = 0;
    this.useMouse = false;

    this.particles = [];
    this.floaters = [];
    this.flash = 0;
    this.shake = 0;
    this.time = 0;
    this.raf = null;
    this.lastFrame = 0;
    this.ended = false;
    this.overShown = false;
    this.audio = null;
    this.overlay = { count: null, value: 0, lap: 0, lapUntil: 0 };
    this.standingsUntil = 0;

    this.bind();
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    requestAnimationFrame(() => this.resize());
    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  bind() {
    this.onKeyDown = (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = true;
      else if (k === 'arrowright' || k === 'd') this.keys.right = true;
      else if (k === ' ' || k === 'enter') { e.preventDefault(); this.boost(0); }
      else if (k === 'f' || k === 'shift') { e.preventDefault(); this.useItem(0); }
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = false;
      else if (k === 'arrowright' || k === 'd') this.keys.right = false;
    };
    this.onMouseMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseTilt = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.useMouse = true;
    };
    this.onMouseDown = (e) => {
      if (e.target !== this.canvas) return;
      this.onMouseMove(e);
      this.boost(0);
    };
    this.onResize = () => this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('resize', this.onResize);

    /** Each phone steers its own seat: the relay stamps the packet with a slot. */
    this.onMotion = (sample) => {
      if (!sample || typeof sample.slot !== 'number') return;
      const slot = sample.slot;
      let reader = this.readers.get(slot);
      if (!reader) {
        reader = new MotionReader();
        this.readers.set(slot, reader);
      }
      const now = performance.now();
      this.lastPacket.set(slot, now);
      const { tilt, swing } = reader.update(sample, now);
      this.tilts.set(slot, tilt);
      if (swing) this.boost(slot);
    };
    this.onCommand = (cmd) => {
      if (!cmd || typeof cmd.slot !== 'number') return;
      if (cmd.type === 'button' && cmd.button === 'A') this.boost(cmd.slot);
      else if (cmd.type === 'button' && cmd.button === 'B') this.useItem(cmd.slot);
      else if (cmd.type === 'swing') this.boost(cmd.slot);
    };
    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(320, Math.round(rect.width));
    this.h = Math.max(240, Math.round(rect.height));
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  steerOf(racer) {
    if (racer.human) {
      if (this.keys.left) return -1;
      if (this.keys.right) return 1;
      const live = performance.now() - (this.lastPacket.get(racer.slot) || 0) < 900;
      if (live) return this.tilts.get(racer.slot) ?? 0;
      // A lone screen still races: the mouse is a steering wheel.
      if (this.useMouse) return this.mouseTilt;
      return 0;
    }
    return this.run.input.get(racer.slot)?.steer ?? 0;
  }

  boost(slot) {
    if (this.ended) return;
    this.unlockAudio();
    this.run.boost(slot);
    if (slot === 0) this.shake = Math.max(this.shake, 3);
  }

  useItem(slot) {
    if (this.ended) return;
    this.unlockAudio();
    this.run.useItem(slot);
  }

  /* ── events ────────────────────────────────────────────────────────────── */

  handleEvent(e) {
    if (e.type === 'go') {
      this.sound('go');
      this.overlay.count = 'GO';
      this.overlay.value = 0.8;
    } else if (e.type === 'count') {
      this.sound('count', e.value);
      this.overlay.count = String(e.value);
      this.overlay.value = 1;
    } else if (e.type === 'box') {
      if (e.slot === 0) this.sound('box');
      this.float(e.racer, `${ITEMS[e.item]?.icon || '?'} ${ITEMS[e.item]?.label || e.item}`, '#3d5a9b');
      this.socket?.emit('command', { type: 'item', item: e.item, target: e.slot });
    } else if (e.type === 'item') {
      if (e.slot === 0) this.sound(e.item === 'flame' ? 'flame' : 'item');
      this.float(e.racer, ITEMS[e.item]?.label || e.item, ACCENT);
      this.socket?.emit('command', { type: 'item', item: null, target: e.slot });
    } else if (e.type === 'burn') {
      this.sound('burn');
      this.flash = Math.max(this.flash, 0.22);
      this.float(e.racer, 'BURNT', ACCENT);
      this.ashBurst(e.racer, 26);
    } else if (e.type === 'smack') {
      this.sound('smack');
      this.shake = Math.max(this.shake, 9);
      this.float(e.racer, 'BONK', '#c8556a');
      this.ashBurst(e.racer, 14);
    } else if (e.type === 'shred') {
      this.sound('shred');
      this.float(e.racer, 'SHREDDED', '#5c6b7a');
      this.ashBurst(e.racer, 30);
    } else if (e.type === 'lap') {
      if (e.slot === 0) this.sound('lap');
      this.overlay.lap = e.lap;
      this.overlay.lapUntil = this.time + 1.6;
    } else if (e.type === 'finish') {
      this.sound('finish');
    } else if (e.type === 'over') {
      this.ended = true;
      this.overShown = true;
    } else if (e.type === 'boost') {
      if (e.slot === 0) this.sound('boost');
    }
  }

  /** A word that pops over a racer and drifts up. */
  float(racer, text, color) {
    this.floaters.push({ slot: racer.slot, text, color, life: 1.5, max: 1.5 });
  }

  ashBurst(racer, count) {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 200;
      this.particles.push({
        slot: racer.slot,
        x: 0, y: 0,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 60,
        life: 0.5 + Math.random() * 0.9,
        max: 1.4,
        size: 2 + Math.random() * 5,
        color: i % 4 === 0 ? '#f2a63f' : i % 4 === 1 ? ACCENT : '#3b3b40',
        spin: Math.random() * 6,
        ash: true,
      });
    }
  }

  /* ── audio ─────────────────────────────────────────────────────────────── */

  unlockAudio() {
    if (this.audio) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.audio = new Ctx();
  }

  sound(kind, n = 1) {
    const ctx = this.audio;
    if (!ctx || ctx.state !== 'running') {
      if (ctx) ctx.resume();
      return;
    }
    const t0 = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.connect(gain);
    const sweep = (type, from, to, dur, vol) => {
      osc.type = type;
      osc.frequency.setValueAtTime(from, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.02);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    };
    if (kind === 'count') sweep('square', 300 + n * 40, 320 + n * 40, 0.08, 0.05);
    else if (kind === 'go') sweep('square', 620, 940, 0.26, 0.09);
    else if (kind === 'box') sweep('triangle', 480, 900, 0.14, 0.07);
    else if (kind === 'item') sweep('sawtooth', 220, 520, 0.18, 0.06);
    else if (kind === 'flame') sweep('sawtooth', 140, 60, 0.5, 0.08);
    else if (kind === 'burn') sweep('sawtooth', 300, 90, 0.55, 0.07);
    else if (kind === 'smack') sweep('square', 180, 70, 0.22, 0.1);
    else if (kind === 'shred') sweep('sawtooth', 700, 240, 0.3, 0.05);
    else if (kind === 'lap') sweep('triangle', 520, 780, 0.3, 0.08);
    else if (kind === 'finish') sweep('triangle', 520, 1040, 0.6, 0.09);
    else if (kind === 'boost') sweep('sawtooth', 200, 640, 0.22, 0.05);
  }

  /* ── loop ──────────────────────────────────────────────────────────────── */

  loop(now) {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;

    for (const racer of this.run.racers) {
      if (racer.human) this.run.setSteer(racer.slot, this.steerOf(racer));
    }
    if (!this.ended) this.run.step(dt);

    this.flash = Math.max(0, this.flash - dt * 2.4);
    this.shake = Math.max(0, this.shake - dt * 22);
    this.overlay.value = Math.max(0, this.overlay.value - dt);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.ash ? 210 : 120) * dt;
      p.vx *= 0.99;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0).slice(-220);
    for (const f of this.floaters) f.life -= dt;
    this.floaters = this.floaters.filter((f) => f.life > 0);

    this.draw();

    if (this.ended && this.overShown && this.onEnd) {
      this.overShown = false;
      const summary = this.run.summary(0);
      setTimeout(() => {
        if (this.onEnd) this.onEnd(summary);
        this.onEnd = null;
      }, 2400);
    }
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── layout ────────────────────────────────────────────────────────────── */

  layout() {
    const n = this.run.racers.length;
    const { w, h } = this;
    if (n <= 1) return [{ x: 0, y: 0, w, h }];
    if (n === 2) {
      return w / h > 1.15
        ? [{ x: 0, y: 0, w: w / 2, h }, { x: w / 2, y: 0, w: w / 2, h }]
        : [{ x: 0, y: 0, w, h: h / 2 }, { x: 0, y: h / 2, w, h: h / 2 }];
    }
    const hw = w / 2;
    const hh = h / 2;
    return [
      { x: 0, y: 0, w: hw, h: hh },
      { x: hw, y: 0, w: hw, h: hh },
      { x: 0, y: hh, w: hw, h: hh },
      { x: hw, y: hh, w: hw, h: hh },
    ];
  }

  /* ── drawing ───────────────────────────────────────────────────────────── */

  draw() {
    const { ctx, w, h } = this;
    ctx.save();
    if (this.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }
    ctx.fillStyle = '#1c1f28';
    ctx.fillRect(0, 0, w, h);

    const rects = this.layout();
    this.run.racers.forEach((racer, i) => {
      const rect = rects[i];
      if (!rect) return;
      this.drawView(racer, rect, i);
    });

    // A seat with no racer holds the running order instead of empty paper.
    if (this.run.racers.length === 3) {
      this.drawStandingsCard({ x: w / 2, y: h / 2, w: w / 2, h: h / 2 });
    }
    ctx.restore();

    this.drawOverlay();
    this.drawParticles();
    this.drawFloaters();
    if (this.flash > 0) {
      ctx.save();
      ctx.globalAlpha = this.flash;
      ctx.fillStyle = '#ffd9a0';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  drawView(racer, rect, index) {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.translate(rect.x, rect.y);

    const near = this.roadSamples(racer, rect.w, rect.h);
    this.drawSky(racer, rect.w, rect.h);
    this.drawGround(racer, near, rect.w, rect.h);
    this.drawRoad(racer, near, rect.w, rect.h);
    this.drawProps(racer, near, rect.w, rect.h);
    this.drawItemBoxes(racer, near, rect.w, rect.h);
    this.drawRivals(racer, near, rect.w, rect.h);
    this.drawOwnPlane(racer, rect.w, rect.h);
    this.drawViewHud(racer, rect.w, rect.h, index);
    ctx.restore();

    // Hard paper frame between seats.
    ctx.save();
    ctx.strokeStyle = 'rgba(20,22,28,0.9)';
    ctx.lineWidth = 4;
    ctx.strokeRect(rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4);
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.x + 6, rect.y + 6, rect.w - 12, rect.h - 12);
    ctx.restore();
  }

  /**
   * Project the road ahead into screen space.
   *
   * `off` is the integrated curvature between the camera and each depth, so a
   * corner bends the road across the view. Depth samples are squared so the
   * near road gets the pixels and the far road still reaches the horizon.
   */
  roadSamples(cam, w, h) {
    const horizon = h * 0.47;
    const N = 44;
    const samples = [];
    let off = 0;
    let prev = 0.9;
    // The road is drawn from a camera that refuses to leave the shoulder. A
    // racer four metres into the grass still needs to see the road they left.
    const camX = clamp(cam.x, -RACE.halfWidth * 0.8, RACE.halfWidth * 0.8);
    for (let i = 1; i <= N; i += 1) {
      const t = i / N;
      // The nearest band starts four metres out. Starting at the camera makes
      // the first band twenty times magnified, which turns lane paint into
      // screen-wide white slabs and every stripe into a colour field.
      const d = 3 + Math.pow(t, 1.9) * 209;
      const span = d - prev;
      off += this.curveTerm(cam.s + prev + span * 0.5) * span * 1.15;
      prev = d;
      const scale = (h * 0.9) / d;
      samples.push({
        d,
        off,
        x: w / 2 + (off - camX) * scale,
        // The nearest band has to run off the bottom of the view, or the racer
        // appears to be parked on the grass beside the road.
        y: horizon + (h * 1.5) / d,
        hw: RACE.halfWidth * scale,
        scale,
      });
    }
    return { samples, horizon, w, h };
  }

  curveTerm(s) {
    // Mirrors the physics, in the opposite sign: the road bends one way and the
    // racer is pushed out of the corner the other.
    return -curveOf(s);
  }

  drawSky(racer, w, h) {
    const { ctx } = this;
    const p = this.track.sky;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, p[0]);
    g.addColorStop(0.55, p[1]);
    g.addColorStop(1, p[2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    const horizon = h * 0.47;
    if (this.track.motif === 'rainbow') {
      const drift = (racer.s * 1.6) % (w * 0.7);
      ctx.save();
      ctx.globalAlpha = 0.42;
      for (let band = 0; band < 6; band += 1) {
        ctx.beginPath();
        ctx.arc(w * 0.5 - drift + w * 0.3, horizon + 10, w * (0.24 - band * 0.028) + 24, Math.PI, Math.PI * 2);
        ctx.lineWidth = Math.max(5, w * 0.017);
        ctx.strokeStyle = RAINBOW[band];
        ctx.stroke();
      }
      ctx.restore();
      this.paperCloud(w * 0.22 + ((racer.s * 2.2) % w), horizon - h * 0.22, Math.min(w, h) * 0.06);
    } else if (this.track.motif === 'volcano') {
      const haze = ctx.createRadialGradient(w / 2, horizon, 4, w / 2, horizon, w * 0.6);
      haze.addColorStop(0, 'rgba(242,129,60,0.55)');
      haze.addColorStop(1, 'rgba(242,129,60,0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, w, h);
      for (let i = -1; i < 4; i += 1) {
        const x = i * w * 0.4 - ((racer.s * 3) % (w * 0.4));
        folded(ctx, [[x, horizon + 6], [x + w * 0.16, horizon - h * 0.3], [x + w * 0.32, horizon + 6]], '#4a2f3a', 'rgba(20,16,22,0.5)', 1.5);
        folded(ctx, [[x + w * 0.13, horizon - h * 0.22], [x + w * 0.16, horizon - h * 0.3], [x + w * 0.2, horizon - h * 0.2]], '#f2813c', null);
      }
      // Falling paper embers.
      ctx.save();
      for (let i = 0; i < 14; i += 1) {
        const t = (this.time * 22 + i * 37) % (h * 0.6);
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = i % 3 ? '#f2a63f' : ACCENT;
        const x = ((i * 97) % w) + Math.sin(this.time + i) * 8;
        folded(ctx, [[x, t], [x + 4, t + 6], [x - 3, t + 5]], ctx.fillStyle, null);
      }
      ctx.restore();
    } else {
      ctx.save();
      ctx.globalAlpha = 0.5;
      for (let i = 0; i < 5; i += 1) {
        const x = ((i * w * 0.24) - ((racer.s * 2.4) % (w * 0.24)));
        ctx.fillStyle = i % 2 ? '#f9b6c5' : '#fdd9a8';
        ctx.beginPath();
        ctx.arc(x, horizon - h * 0.14, w * 0.05, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      // A folded candy cane on the horizon.
      const cx = w * 0.78;
      ctx.save();
      ctx.strokeStyle = '#c8556a';
      ctx.lineWidth = Math.max(3, w * 0.008);
      ctx.beginPath();
      ctx.arc(cx, horizon - h * 0.16, w * 0.05, Math.PI, Math.PI * 2.2);
      ctx.stroke();
      ctx.restore();
    }
  }

  paperCloud(x, y, size) {
    const { ctx } = this;
    folded(ctx, [
      [x - size, y + size * 0.5], [x - size * 0.6, y - size * 0.2], [x, y + size * 0.1],
      [x + size * 0.7, y - size * 0.3], [x + size, y + size * 0.55], [x, y + size * 0.7],
    ], '#fdfaf2', 'rgba(35,39,51,0.16)', 1);
  }

  drawGround(racer, { samples, horizon }, w, h) {
    const { ctx } = this;
    const terrain = this.track.terrain;
    ctx.fillStyle = terrain;
    ctx.fillRect(0, horizon, w, h - horizon);
    for (let i = samples.length - 1; i >= 1; i -= 1) {
      const far = samples[i];
      const near = samples[i - 1];
      const wide = (p) => Math.max(p.hw * 5, w * 1.4);
      folded(ctx, [
        [far.x - wide(far), far.y], [far.x + wide(far), far.y],
        [near.x + wide(near), near.y], [near.x - wide(near), near.y],
      ], i % 2 ? terrain : this.shade(terrain, 0.9), null);
    }

    // Haze at the horizon: without it the ground is a flat slab of colour.
    const hz = ctx.createLinearGradient(0, horizon, 0, horizon + h * 0.14);
    hz.addColorStop(0, 'rgba(255,248,232,0.55)');
    hz.addColorStop(1, 'rgba(255,248,232,0)');
    ctx.fillStyle = hz;
    ctx.fillRect(0, horizon, w, h * 0.14);
  }

  shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const r = clamp(Math.round(((n >> 16) & 255) * k), 0, 255);
    const g = clamp(Math.round(((n >> 8) & 255) * k), 0, 255);
    const b = clamp(Math.round((n & 255) * k), 0, 255);
    return `rgb(${r},${g},${b})`;
  }

  /**
   * The road, band by band.
   *
   * Every width here is in metres and multiplied by the band's projection
   * scale, so rails and lane creases keep the same real width as they come at
   * the camera. Sizing them off the road's pixel width instead makes a near
   * band a screen-wide slab, which is what a first pass at this looked like.
   */
  drawRoad(racer, { samples }, w, h) {
    const { ctx } = this;
    const rainbow = this.track.motif === 'rainbow';
    const motif = this.track.motif;
    // A slightly stronger lane line on cream tarmac keeps the speed readable.
    const paint = rainbow ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.8)';

    for (let i = samples.length - 1; i >= 1; i -= 1) {
      const far = samples[i];
      const near = samples[i - 1];
      const band = Math.floor((racer.s + far.d) / 6);
      const stripe = band % 2;
      let fill = this.track.road[stripe];
      // The rainbow circuit is cream tarmac with rainbow rumble strips, not
      // striped asphalt: a pastel road swallows the planes and reads as carpet.
      if (rainbow) fill = stripe ? '#f4e8cd' : '#e9d9b6';
      else if (motif === 'candy') fill = stripe ? '#fff6f8' : '#ffdbe5';
      else if (motif === 'volcano') fill = stripe ? '#4a3f52' : '#382f3f';

      folded(ctx, [
        [far.x - far.hw, far.y], [far.x + far.hw, far.y],
        [near.x + near.hw, near.y], [near.x - near.hw, near.y],
      ], fill, null);

      // Rumble strips: half a metre of alternating paper at each rail.
      const eFar = 0.6 * far.scale;
      const eNear = 0.6 * near.scale;
      const rumble = rainbow
        ? RAINBOW[band % RAINBOW.length]
        : stripe
          ? this.track.edge
          : (motif === 'candy' ? '#ffffff' : motif === 'volcano' ? '#f2a63f' : '#f6efdd');
      for (const side of [-1, 1]) {
        folded(ctx, [
          [far.x + side * far.hw, far.y],
          [far.x + side * (far.hw - eFar), far.y],
          [near.x + side * (near.hw - eNear), near.y],
          [near.x + side * near.hw, near.y],
        ], rumble, null);
      }

      // Dashed lane paint, in metres. A short dash at the near band is about
      // ten pixels wide; a long one is a wall.
      if (stripe === 0) {
        for (const lane of [-2.7, 0, 2.7]) {
          const lf = 0.085 * far.scale;
          const ln = 0.085 * near.scale;
          folded(ctx, [
            [far.x + lane * far.scale - lf, far.y], [far.x + lane * far.scale + lf, far.y],
            [near.x + lane * near.scale + ln, near.y], [near.x + lane * near.scale - ln, near.y],
          ], motif === 'volcano' ? 'rgba(255,220,160,0.5)' : paint, null);
        }
      }

      // A crisp ink line where the tarmac meets the rumble, so bands read as a
      // surface with an edge instead of a stack of colour strips.
      for (const side of [-1, 1]) {
        const ef = 0.05 * far.scale;
        const en = 0.05 * near.scale;
        folded(ctx, [
          [far.x + side * far.hw, far.y],
          [far.x + side * far.hw + side * ef, far.y],
          [near.x + side * near.hw + side * en, near.y],
          [near.x + side * near.hw, near.y],
        ], 'rgba(24,20,26,0.35)', null);
      }

      if (motif === 'volcano' && i % 5 === 0) {
        // Lava seams on the shoulders, drawn wide so they read from far away.
        const lwFar = 3.4 * far.scale;
        const lwNear = 3.4 * near.scale;
        for (const side of [-1, 1]) {
          folded(ctx, [
            [far.x + side * (far.hw + 0.7 * far.scale), far.y],
            [far.x + side * (far.hw + 0.7 * far.scale + lwFar), far.y],
            [near.x + side * (near.hw + 0.7 * near.scale + lwNear), near.y],
            [near.x + side * (near.hw + 0.7 * near.scale), near.y],
          ], '#f2813c', null);
        }
      }
    }

    // A single ink crease where the world meets the road.
    ctx.save();
    ctx.strokeStyle = 'rgba(20,22,28,0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, samples[samples.length - 1].y);
    ctx.lineTo(w, samples[samples.length - 1].y);
    ctx.stroke();
    ctx.restore();
  }

  /** Road offset and scale at a specific distance ahead, from the sample list. */
  project(near, ds) {
    const { samples } = near;
    let idx = 0;
    while (idx < samples.length - 1 && samples[idx].d < ds) idx += 1;
    const a = samples[Math.max(0, idx - 1)];
    const b = samples[idx];
    const span = Math.max(0.001, b.d - a.d);
    const k = clamp((ds - a.d) / span, 0, 1);
    return {
      x: lerp(a.x, b.x, k),
      y: lerp(a.y, b.y, k),
      scale: lerp(a.scale, b.scale, k),
      hw: lerp(a.hw, b.hw, k),
    };
  }

  drawProps(racer, near, w, h) {
    const { ctx } = this;
    const spacing = 96;
    const base = Math.floor(racer.s / spacing);
    for (let k = base; k < base + 3; k += 1) {
      const ds = k * spacing + 40 - racer.s;
      if (ds < 2 || ds > 190) continue;
      const p = this.project(near, ds);
      const tall = p.scale * 3.6;
      ctx.save();
      ctx.globalAlpha = clamp(1 - ds / 210, 0.15, 1);

      // A chevron board on the outside of the corner. These are the most
      // reliable speed cue the road has: they arrive, they pass, they repeat.
      const side = this.curveTerm(racer.s + ds) > 0 ? 1 : -1;
      const bx = p.x + side * p.hw * 1.42;
      const bw = p.scale * 1.5;
      const bh = p.scale * 1.1;
      if (bw > 3 && ds < 150) {
        folded(ctx, [[bx - bw * 0.5, p.y], [bx - bw * 0.5, p.y - bh], [bx + bw * 0.5, p.y - bh], [bx + bw * 0.5, p.y]], '#fdf7e6', 'rgba(35,39,51,0.35)', 1);
        ctx.save();
        ctx.beginPath();
        ctx.rect(bx - bw * 0.5, p.y - bh, bw, bh);
        ctx.clip();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = Math.max(1.2, bw * 0.16);
        for (let c = 0; c < 3; c += 1) {
          const cx = bx - bw * 0.4 + c * bw * 0.3;
          ctx.beginPath();
          ctx.moveTo(cx, p.y - bh * 0.72);
          ctx.lineTo(cx - side * -bw * 0.12, p.y - bh * 0.5);
          ctx.lineTo(cx, p.y - bh * 0.28);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (this.track.motif === 'rainbow') {
        // A paper arch, one colour per ring.
        const colors = RAINBOW;
        for (let c = 0; c < colors.length; c += 1) {
          ctx.strokeStyle = colors[c];
          ctx.lineWidth = Math.max(1.2, p.scale * 0.16);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.hw * (1.16 + c * 0.06), Math.PI, Math.PI * 2);
          ctx.stroke();
        }
      } else if (this.track.motif === 'volcano') {
        folded(ctx, [[p.x - p.hw * 1.4, p.y], [p.x - p.hw * 1.2, p.y - tall], [p.x - p.hw * 0.9, p.y]], '#4a2f3a', 'rgba(20,16,22,0.4)', 1);
        folded(ctx, [[p.x + p.hw * 0.9, p.y], [p.x + p.hw * 1.2, p.y - tall * 1.3], [p.x + p.hw * 1.45, p.y]], '#4a2f3a', 'rgba(20,16,22,0.4)', 1);
      } else {
        // Folded lollipops.
        for (const side of [-1, 1]) {
          const x = p.x + side * p.hw * 1.35;
          ctx.strokeStyle = '#fff6f8';
          ctx.lineWidth = Math.max(1, p.scale * 0.08);
          ctx.beginPath();
          ctx.moveTo(x, p.y);
          ctx.lineTo(x, p.y - tall);
          ctx.stroke();
          folded(ctx, [[x, p.y - tall - 8], [x + 12, p.y - tall + 6], [x, p.y - tall + 20], [x - 12, p.y - tall + 6]], side > 0 ? '#f9b6c5' : '#fdd9a8', 'rgba(35,39,51,0.3)', 1);
        }
      }
      ctx.restore();
    }
  }

  drawItemBoxes(racer, near, w, h) {
    const { ctx } = this;
    for (const box of this.run.boxes) {
      const ds = box.s - racer.s;
      if (ds < 1 || ds > 170) continue;
      if (this.run.t - box.takenAt < 9) continue;
      const p = this.project(near, ds);
      const size = Math.max(3, p.scale * 0.85);
      const x = p.x + box.x * p.scale;
      const y = p.y - size * 1.1;
      const bob = Math.sin(this.time * 3 + box.id) * size * 0.18;
      const tilt = Math.sin(this.time * 1.7 + box.id) * 0.14;
      ctx.save();
      ctx.translate(x, y + bob);
      ctx.rotate(tilt);
      ctx.globalAlpha = clamp(1 - ds / 200, 0.35, 1);
      folded(ctx, [[-size, -size], [0, -size * 1.35], [size, -size], [size, size], [0, size * 1.35], [-size, size]], '#fff8e8', 'rgba(35,39,51,0.55)', Math.max(1, size * 0.1));
      folded(ctx, [[-size * 0.55, -size * 0.55], [0, -size * 0.85], [size * 0.55, -size * 0.55], [0, size * 0.85]], this.track.accent, null);
      ctx.fillStyle = '#fffdf6';
      ctx.font = `800 ${Math.max(6, size * 1.1)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('?', 0, size * 0.35);
      ctx.restore();
    }
  }

  drawRivals(racer, near, w, h) {
    const mine = racer.s;
    const others = this.run.racers
      .filter((r) => r !== racer)
      .map((r) => ({ r, ds: r.s - mine }))
      .filter((o) => o.ds > 6 && o.ds < 175)
      .sort((a, b) => b.ds - a.ds);

    for (const { r, ds } of others) {
      const p = this.project(near, Math.max(1, ds));
      const x = p.x + r.x * p.scale;
      const size = clamp(p.scale * 0.5, 6, 120);
      const y = p.y - size * 0.45;
      const burning = this.run.t < r.burnUntil;
      const stunned = this.run.t < r.stunUntil;
      ctxSave(this.ctx, () => {
        this.ctx.globalAlpha = clamp(1 - ds / 210, 0.2, 1);
        this.planeSprite(x, y, size, r, { burning, stunned });
        this.ctx.fillStyle = 'rgba(248,242,226,0.92)';
        this.ctx.font = `700 ${Math.max(6, size * 0.3)}px ui-sans-serif, system-ui, sans-serif`;
        this.ctx.textAlign = 'center';
        this.ctx.fillText(r.name.slice(0, 9), x, y - size * 0.85);
      });

      // The chain: a wrecking ball on a swinging tether.
      if (this.run.t < r.ballUntil) {
        const swing = Math.sin(this.run.t * 7.2) * 2.8;
        const bp = this.project(near, Math.max(1, ds + 1.2));
        const bx = bp.x + (r.x + swing) * bp.scale;
        const by = bp.y - bp.scale * 1.5;
        this.ctx.save();
        this.ctx.strokeStyle = 'rgba(35,39,51,0.7)';
        this.ctx.lineWidth = Math.max(1, size * 0.05);
        this.ctx.beginPath();
        this.ctx.moveTo(x, y - size * 0.2);
        this.ctx.lineTo(bx, by);
        this.ctx.stroke();
        folded(this.ctx, [[bx, by - size * 0.32], [bx + size * 0.32, by], [bx, by + size * 0.32], [bx - size * 0.32, by]], '#5c6b7a', INK, Math.max(1, size * 0.06));
        this.ctx.restore();
      }

      // A live flamethrower, aimed down the road ahead of the rival.
      if (this.run.t < r.flameUntil) {
        const tip = this.project(near, Math.max(1, ds + 11));
        const tx = tip.x + r.x * tip.scale;
        const ty = tip.y - tip.scale * 0.6;
        this.ctx.save();
        this.ctx.globalAlpha = 0.85;
        folded(this.ctx, [[x - size * 0.2, y], [tx, ty], [x + size * 0.2, y]], '#f2a63f', 'rgba(228,87,46,0.6)', 1);
        folded(this.ctx, [[x - size * 0.1, y], [tx, ty * 0.999 + 2], [x + size * 0.1, y]], '#ffd27a', null);
        this.ctx.restore();
      }
    }
  }

  drawOwnPlane(racer, w, h) {
    const { ctx } = this;
    const size = Math.min(w, h) * 0.19;
    const bob = Math.sin(this.time * 7 + racer.bobPhase) * size * 0.03;
    const lean = this.steerOf(racer);
    const burning = this.run.t < racer.burnUntil;
    const stunned = this.run.t < racer.stunUntil;
    this.planeSprite(w / 2 + lean * size * 0.18, h * 0.82 + bob, size, racer, { burning, stunned, own: true });

    // Flamethrower cone from our own nose.
    if (this.run.t < racer.flameUntil) {
      const t = this.time * 14;
      ctx.save();
      for (let i = 0; i < 5; i += 1) {
        const spread = (i - 2) * size * 0.12;
        const length = size * (1.6 + Math.sin(t + i) * 0.25);
        folded(ctx, [
          [w / 2 + spread * 0.4, h * 0.78],
          [w / 2 + spread, h * 0.78 - length],
          [w / 2 + spread * 0.5 + size * 0.09, h * 0.8 - length * 0.55],
        ], i % 3 === 0 ? '#ffd27a' : i % 3 === 1 ? '#f2813c' : ACCENT, 'rgba(35,39,51,0.15)', 1);
      }
      ctx.restore();
    }

    if (this.run.t < racer.ballUntil) {
      const swing = Math.sin(this.run.t * 7.2) * size * 0.55;
      const bx = w / 2 + swing;
      const by = h * 0.72 + Math.abs(swing) * 0.25;
      ctx.save();
      ctx.strokeStyle = 'rgba(35,39,51,0.8)';
      ctx.lineWidth = Math.max(1.5, size * 0.05);
      ctx.beginPath();
      ctx.moveTo(w / 2, h * 0.8 - size * 0.2);
      ctx.lineTo(bx, by);
      ctx.stroke();
      folded(ctx, [[bx, by - size * 0.3], [bx + size * 0.3, by], [bx, by + size * 0.3], [bx - size * 0.3, by]], '#5c6b7a', INK, 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(bx, by, size * 0.17, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * One paper plane. Burning is a four-stage read: charred fill, flame tongues
   * along the leading edge, embers, then a curl of ash where the wing was.
   */
  planeSprite(x, y, size, racer, { burning = false, stunned = false, own = false, mirror = false } = {}) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    if (stunned) ctx.rotate(Math.sin(this.time * 26) * 0.35);
    if (mirror) ctx.scale(-1, -1);
    ctx.scale(size / 100, size / 100);

    // Every racer flies their own stock, so four planes in four corners are
    // four different colours instead of four identical white darts.
    const pal = PALETTES[(racer.avatar?.palette ?? 0) % PALETTES.length];
    const paper = burning ? '#2f2a2a' : pal.paper;
    const shade = burning ? '#463736' : pal.shade;
    const ink = burning ? '#1a1616' : INK;
    const accent = burning ? '#8a3b22' : pal.accent;

    // Wings first, then the fuselage over them.
    folded(ctx, [[-6, -8], [-96, 40], [-78, 58], [0, 34]], shade, ink, 3);
    folded(ctx, [[6, -8], [96, 40], [78, 58], [0, 34]], burning ? '#3a2f2d' : pal.paper, ink, 3);
    folded(ctx, [[0, -66], [20, 24], [0, 62], [-20, 24]], paper, ink, 3.5);
    folded(ctx, [[-4, -56], [-34, -22], [34, -22], [4, -56]], burning ? '#332b2a' : shade, ink, 2.4);
    folded(ctx, [[0, -66], [6, -14], [0, 62], [-6, -14]], accent, 'rgba(35,39,51,0.25)', 1.6);

    if (burning) {
      const t = this.time * 13;

      // The sheet is eaten from the outside in: scorch rings creep toward the
      // nose, each one a little hotter than the last.
      for (let i = 0; i < 3; i += 1) {
        const k = (i + 1) / 4;
        folded(ctx, [
          [-74 + k * 26, 30 - k * 6], [0, 24 - k * 12], [74 - k * 26, 30 - k * 6], [0, 48 - k * 8],
        ], `rgba(24,16,14,${0.3 + k * 0.24})`, null);
      }

      // Hot seams: a bright ember line where the next fold is about to go.
      ctx.globalAlpha = 0.85;
      for (let i = 0; i < 2; i += 1) {
        const y = 18 + i * 16 + Math.sin(t + i) * 3;
        folded(ctx, [[-52 + i * 8, y], [0, y - 6], [52 - i * 8, y], [0, y + 6]], i ? '#f2813c' : '#ffe6a8', null);
      }
      ctx.globalAlpha = 1;

      // Flames: long tongues off the tail and both wing roots, each with a
      // white-hot core so the fire reads even when the plane is 20 px wide.
      for (let i = 0; i < 10; i += 1) {
        const a = -Math.PI * 0.95 + (i / 9) * Math.PI * 1.9;
        const flick = 0.55 + Math.sin(t * 1.5 + i * 1.9) * 0.45;
        const r0 = 40 + (i % 3) * 8;
        const tip = r0 + 42 + 52 * flick;
        const bx = Math.cos(a) * r0;
        const by = Math.sin(a) * r0 * 0.72 + 16;
        folded(ctx, [
          [bx, by],
          [Math.cos(a + 0.17) * (r0 + 10), Math.sin(a + 0.17) * (r0 + 10) * 0.72 + 16],
          [Math.cos(a + 0.08) * tip, Math.sin(a + 0.08) * tip * 0.8 + 16],
        ], i % 3 === 0 ? '#ffe6a8' : i % 3 === 1 ? '#f2813c' : ACCENT, null);
      }

      // Smoke: folded grey wedges climbing off the wreck.
      for (let i = 0; i < 3; i += 1) {
        const rise = ((this.time * 34 + i * 30) % 70);
        const px = -22 + i * 22 + Math.sin(t * 0.6 + i) * 10;
        const py = -44 - rise;
        ctx.globalAlpha = 0.5 - rise / 160;
        folded(ctx, [[px, py], [px + 14, py - 8], [px + 26, py + 2], [px + 12, py + 9]], '#6b6462', null);
      }
      ctx.globalAlpha = 1;

      // Ash flakes falling away from the burn.
      if (!own) {
        ctx.globalAlpha = 0.8;
        for (let i = 0; i < 6; i += 1) {
          const px = -70 + ((this.time * 46 + i * 23) % 140);
          const py = -60 - ((this.time * 52 + i * 19) % 80);
          folded(ctx, [[px, py], [px + 5, py + 4], [px - 3, py + 6]], i % 2 ? '#4b4140' : '#8a5a3a', null);
        }
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  drawViewHud(racer, w, h, index) {
    const { ctx } = this;
    const table = this.run.standings();
    const mine = table.find((r) => r.slot === racer.slot);
    const place = mine ? mine.place : this.run.racers.indexOf(racer) + 1;
    const pad = Math.max(10, w * 0.016);
    const size = Math.max(8, Math.round(Math.min(w, h) * 0.028));

    ctx.save();
    // A scrim behind the bottom line: white paper text on a rainbow road is
    // unreadable without it.
    const grad = ctx.createLinearGradient(0, h - size * 3.2, 0, h);
    grad.addColorStop(0, 'rgba(20,22,28,0)');
    grad.addColorStop(1, 'rgba(20,22,28,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h - size * 3.2, w, size * 3.2);
    ctx.textAlign = 'left';
    // Seat tag.
    const tag = racer.human
      ? (index === 0 ? 'YOU' : `P${index + 1} · ${racer.name.toUpperCase()}`)
      : `CPU · ${racer.name.toUpperCase()}`;
    ctx.font = `800 ${Math.max(8, size * 0.86)}px ui-sans-serif, system-ui, sans-serif`;
    const tw = ctx.measureText(tag).width + pad * 2;
    ctx.fillStyle = racer.human ? 'rgba(35,39,51,0.86)' : 'rgba(248,242,226,0.92)';
    ctx.fillRect(pad, pad, tw, size * 1.7);
    ctx.fillStyle = racer.human ? PAPER : INK;
    ctx.fillText(tag, pad + pad * 0.55, pad + size * 1.18);

    // Position: a dark paper chip, so it reads against a pale sky.
    const placeText = `${place}${['st', 'nd', 'rd', 'th'][Math.min(3, place - 1)]}`;
    ctx.font = `800 ${size * 1.7}px ui-sans-serif, system-ui, sans-serif`;
    const pw = ctx.measureText(placeText).width + pad * 1.6;
    const ph = size * 2.3;
    ctx.fillStyle = place === 1 ? 'rgba(255,201,77,0.95)' : 'rgba(35,39,51,0.82)';
    ctx.beginPath();
    ctx.roundRect(w - pad - pw, pad, pw, ph, size * 0.5);
    ctx.fill();
    ctx.textAlign = 'right';
    ctx.fillStyle = place === 1 ? INK : PAPER;
    ctx.fillText(placeText, w - pad - pad * 0.55, pad + size * 1.62);

    // Lap + speed along the bottom.
    ctx.textAlign = 'left';
    ctx.font = `800 ${size * 0.9}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(248,242,226,0.94)';
    ctx.fillText(`LAP ${Math.min(this.run.laps, racer.lap)}/${this.run.laps}`, pad, h - pad);
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(racer.v * 3.6)} KM/H`, w - pad, h - pad);

    // Item slot: a paper envelope under the position, so it never sits on the
    // speed readout.
    const iw = size * 3.4;
    const ih = size * 2;
    const ix = w - pad - iw;
    const iy = pad + size * 2.7;
    folded(ctx, [[ix, iy], [ix + iw, iy], [ix + iw, iy + ih], [ix, iy + ih]], 'rgba(248,242,226,0.92)', 'rgba(35,39,51,0.5)', 1.4);
    const item = racer.item ? ITEMS[racer.item] : null;
    ctx.textAlign = 'center';
    ctx.fillStyle = item ? ACCENT : 'rgba(35,39,51,0.26)';
    ctx.font = `800 ${size * 1}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(item ? item.icon : '·', ix + iw / 2, iy + size * 0.95);
    ctx.font = `700 ${Math.max(6, size * 0.52)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = item ? INK : 'rgba(35,39,51,0.28)';
    ctx.fillText(item ? item.label.toUpperCase() : 'EMPTY', ix + iw / 2, iy + size * 1.7);

    // Off-road warning: the grass is slow and the phone should say why.
    if (this.run.state === 'racing' && Math.abs(racer.x) > RACE.halfWidth - 0.35) {
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,240,210,0.95)';
      ctx.font = `800 ${size * 0.95}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText('OFF THE FOLD', w / 2, h - pad - size * 2.6);
    }

    // Burn warning.
    if (this.run.t < racer.burnUntil) {
      ctx.fillStyle = 'rgba(228,87,46,0.9)';
      ctx.font = `800 ${size * 0.9}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('BURNING', w / 2, h - pad - size * 2.4);
    }
    ctx.restore();
  }

  drawStandingsCard(rect) {
    const { ctx } = this;
    const pad = 18;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.fillStyle = '#20232d';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = PAPER;
    ctx.font = `700 ${Math.max(10, rect.w * 0.03)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText('RUNNING ORDER', rect.x + pad, rect.y + pad + 12);
    const rows = this.run.standings();
    rows.forEach((r, i) => {
      const y = rect.y + pad + 42 + i * 26;
      ctx.fillStyle = r.place === 1 ? '#ffd27a' : 'rgba(248,242,226,0.88)';
      ctx.font = `700 ${Math.max(9, rect.w * 0.026)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(`${r.place}. ${r.name}${r.human ? ' (you)' : ''}`, rect.x + pad, y);
      ctx.fillStyle = 'rgba(248,242,226,0.5)';
      ctx.font = `600 ${Math.max(8, rect.w * 0.022)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(`LAP ${r.lap}`, rect.x + rect.w - pad - 40, y);
    });
    const tip = 'ITEM on your phone · swing to boost';
    ctx.fillStyle = 'rgba(248,242,226,0.45)';
    ctx.font = `600 ${Math.max(8, rect.w * 0.02)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(tip, rect.x + pad, rect.y + rect.h - pad);
    ctx.restore();
  }

  drawOverlay() {
    const { ctx, w, h } = this;
    if (this.overlay.value > 0 && this.overlay.count) {
      const k = clamp(this.overlay.value, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.fillStyle = PAPER;
      ctx.shadowColor = 'rgba(0,0,0,0.4)';
      ctx.shadowBlur = 20;
      ctx.font = `800 ${Math.min(w, h) * (this.overlay.count === 'GO' ? 0.16 : 0.2)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(this.overlay.count, w / 2, h * 0.55);
      ctx.restore();
    }
    if (this.overlay.lapUntil > this.time) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = PAPER;
      ctx.font = `800 ${Math.min(w, h) * 0.06}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillText(`LAP ${this.overlay.lap}`, w / 2, h * 0.16);
      ctx.restore();
    }
    if (this.ended) {
      const rows = this.run.standings();
      const boxW = Math.min(w * 0.8, 520);
      const boxH = 90 + rows.length * 26;
      const bx = (w - boxW) / 2;
      const by = (h - boxH) / 2;
      ctx.save();
      ctx.globalAlpha = 0.94;
      ctx.fillStyle = '#20232d';
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.fillStyle = ACCENT;
      ctx.font = '800 12px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('FINISH', w / 2, by + 30);
      ctx.fillStyle = PAPER;
      ctx.font = '700 20px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(rows[0]?.name ? `${rows[0].name} takes the fold` : 'Race over', w / 2, by + 58);
      rows.forEach((r, i) => {
        ctx.textAlign = 'left';
        ctx.font = `${r.slot === 0 ? '800' : '600'} 14px ui-sans-serif, system-ui, sans-serif`;
        ctx.fillStyle = r.slot === 0 ? '#ffd27a' : 'rgba(248,242,226,0.8)';
        ctx.fillText(`${r.place}. ${r.name}`, bx + 26, by + 88 + i * 26);
        ctx.textAlign = 'right';
        ctx.fillText(`LAP ${r.lap}`, bx + boxW - 26, by + 88 + i * 26);
      });
      ctx.restore();
    }
  }

  drawParticles() {
    const { ctx } = this;
    const rects = this.layout();
    for (const p of this.particles) {
      const rect = rects[this.run.racers.findIndex((r) => r.slot === p.slot)] || rects[0];
      if (!rect) continue;
      const origin = this.particleOrigin(p.slot, rect);
      if (!origin) continue;
      ctx.save();
      ctx.translate(origin.x + p.x, origin.y + p.y);
      ctx.rotate(p.spin + (1 - p.life) * 5);
      ctx.globalAlpha = clamp(p.life * 1.4, 0, 1);
      folded(ctx, [[0, -p.size], [p.size, p.size * 0.8], [-p.size, p.size * 0.8]], p.color, null);
      ctx.restore();
    }
  }

  particleOrigin(slot, rect) {
    const racer = this.run.racers.find((r) => r.slot === slot);
    if (!racer) return null;
    if (racer === this.run.racers[0] && this.layout().length === 1) {
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h * 0.78 };
    }
    if (racer.human || racer.slot === 0) {
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h * 0.78 };
    }
    // A rival that is ahead of the camera on screen; fall back to its seat.
    return { x: rect.x + rect.w / 2, y: rect.y + rect.h * 0.62 };
  }

  drawFloaters() {
    const { ctx } = this;
    const rects = this.layout();
    for (const f of this.floaters) {
      const idx = this.run.racers.findIndex((r) => r.slot === f.slot);
      const rect = rects[idx];
      if (!rect) continue;
      const k = 1 - f.life / f.max;
      ctx.save();
      ctx.globalAlpha = clamp(f.life / f.max, 0, 1);
      ctx.textAlign = 'center';
      ctx.fillStyle = f.color;
      ctx.strokeStyle = 'rgba(248,242,226,0.9)';
      ctx.lineWidth = 3;
      const size = Math.max(12, rect.w * 0.045);
      ctx.font = `800 ${size}px ui-sans-serif, system-ui, sans-serif`;
      const x = rect.x + rect.w / 2;
      const y = rect.y + rect.h * (0.56 - k * 0.2);
      ctx.strokeText(f.text, x, y);
      ctx.fillText(f.text, x, y);
      ctx.restore();
    }
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('resize', this.onResize);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    this.observer?.disconnect();
    if (this.audio) this.audio.close().catch(() => {});
  }
}

function ctxSave(ctx, fn) {
  ctx.save();
  fn();
  ctx.restore();
}

/** The renderer's copy of the physics curve, kept in one place. */
function curveOf(s) {
  return Math.sin(s / 128) * 0.85 + Math.sin(s / 46 + 1.1) * 0.28;
}
