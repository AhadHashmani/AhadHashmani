/**
 * Flight on the big screen.
 *
 * A paper plane, a corridor of burning hoops, and a camera that sits so close
 * behind the tail you can read the creases. The whole scene is folded paper:
 * the mountains are two-tone facets, the clouds are lumps with a lit side, the
 * fields under the wings are patchwork quads, and everything is projected
 * through one focal length so it all agrees about depth.
 *
 * The course carries the furniture a kart racer would: boost pads laid off the
 * racing line, floating item boxes, sector banners, a course ribbon that shows
 * where the gates are, chevrons painted into the air toward the next gate, and
 * a speedometer that swings when a pad lands. Steering is the phone's tilt,
 * swinging is the boost, and the fold button changes what the paper is.
 */
import { FlightRun, FLIGHT, SECTORS, PICKUPS, GATES_PER_SECTOR, MODES, MORPH_TIME } from '/shared/flight.js';
import { MotionReader } from '/shared/motion.js';
import { Floaters } from './juice.js';
import {
  facet, shade, mix, withAlpha, glow, panel, chevron, paperGrain, creaseLine,
} from './paper.js';

const INK = '#252a36';
const PAPER = '#fbf6e8';
const ACCENT = '#f1652f';
const GOLD = '#ffc65c';
const BLUE = '#3f6fb5';
const FONT = '"Baloo 2", ui-rounded, "Segoe UI", system-ui, sans-serif';

/** Each sector owns a sky, and the sky cross-fades when the sector changes. */
const SKIES = {
  dawn: ['#86bde4', '#ffd6b2', '#fff0dc'],
  day: ['#7cc9ee', '#bfe6f6', '#eef6ef'],
  noon: ['#4fb4e6', '#9bd9f2', '#e6f5ef'],
  storm: ['#55617a', '#8d9caf', '#cdd6dc'],
  sunset: ['#6f59a8', '#ff9a63', '#ffd7a8'],
  night: ['#232746', '#42456b', '#8d80a0'],
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export class FlightGame {
  constructor({ canvas, socket, avatar, onEnd }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socket;
    this.avatar = avatar || null;
    this.onEnd = onEnd;

    this.run = new FlightRun({ onEvent: (e) => this.handleEvent(e), countdown: 3.2 });
    // A QA hook, off unless asked for: ?debug=1&gates=20 starts the run in a
    // later sector so the water and land courses can be inspected directly.
    const debugParams = new URLSearchParams(location.search);
    if (debugParams.has('gates')) {
      const gates = Math.max(0, Number(debugParams.get('gates')) || 0);
      this.run.ringsPassed = gates;
      this.run.sectorIndex = Math.floor(gates / GATES_PER_SECTOR) % SECTORS.length;
    }
    if (debugParams.has('debug')) window.__paperFlight = this;
    this.reader = new MotionReader();
    this.keys = { left: false, right: false };
    this.mouseTilt = 0;
    this.lastPacket = 0;
    this.time = 0;

    this.particles = [];
    this.sparks = [];
    this.trail = [];
    this.clouds = [];
    this.islands = [];
    this.birds = [];
    this.flash = 0;
    this.shake = 0;
    this.overTimer = 0;
    this.ended = false;
    this.audio = null;
    this.raf = null;
    this.lastFrame = 0;

    this.paused = false;
    this.floaters = new Floaters();
    this.morphShards = [];
    this.itemPulse = 0;
    this.camRoll = 0;
    this.whiskers = 0;
    this.banner = { text: '', sub: '', until: 0 };
    this.comboPop = { value: 0, until: 0 };
    this.toast = { text: '', color: ACCENT, until: 0 };
    this.sector = 0;
    this.skyFrom = SKIES.dawn;
    this.skyTo = SKIES.dawn;
    this.skyMix = 1;
    this.landing = 0;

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
      else if (k === ' ' || k === 'enter') { e.preventDefault(); this.boost(); }
      else if (k === 'f') { e.preventDefault(); this.fold(); }
      else if (k === 'e') { e.preventDefault(); this.useItem(); }
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = false;
      else if (k === 'arrowright' || k === 'd') this.keys.right = false;
    };
    this.onMouseMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseTilt = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    };
    this.onMouseDown = (e) => {
      if (e.target !== this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const p = this.pauseRect;
      if (p && px >= p.x - 4 && px <= p.x + p.w + 4 && py >= p.y - 4 && py <= p.y + p.h + 4) {
        window.dispatchEvent(new Event('paper:pause'));
        return;
      }
      this.onMouseMove(e);
      this.boost();
    };
    this.onResize = () => this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('resize', this.onResize);

    this.onMotion = (sample) => {
      const now = performance.now();
      this.lastPacket = now;
      const { tilt, swing } = this.reader.update(sample, now);
      // A swing is the boost: the same gesture that hits a ball punches the
      // paper plane through the next gate.
      if (swing) this.boost();
      this.motionTilt = tilt;
    };
    this.onCommand = (cmd) => {
      if (!cmd) return;
      if (cmd.type === 'button' && cmd.button === 'A') this.boost();
      else if (cmd.type === 'button' && cmd.button === 'B') this.fold();
      else if (cmd.type === 'swing') this.boost();
      else if (cmd.type === 'fold') this.fold();
      else if (cmd.type === 'use' || cmd.button === 'C') this.useItem();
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
    this.dpr = dpr;
    this.horizon = this.h * 0.42;
    this.f = this.h * 1.16;
    this.makeClouds();
    this.makeIslands();
    this.makeBirds();
  }

  phoneLive() {
    return performance.now() - this.lastPacket < 900;
  }

  currentTilt() {
    if (this.keys.left) return -1;
    if (this.keys.right) return 1;
    if (this.phoneLive()) return this.motionTilt ?? this.reader.tilt;
    return this.mouseTilt;
  }

  boost() {
    if (this.ended) return;
    this.unlockAudio();
    this.run.boost();
    this.shake = Math.max(this.shake, 3);
  }

  /**
   * Re-fold mid-run. The shape changes what the run costs and what it pays, so
   * the phone gets told which fold is in the air.
   */
  fold() {
    if (this.ended) return null;
    this.unlockAudio();
    const form = this.run.fold();
    if (!form) return null;
    this.sound('fold');
    this.shake = Math.max(this.shake, 5);
    this.socket?.emit('command', { type: 'form', form, target: 0 });
    return form;
  }

  /** Spend the held stapler or clip. */
  useItem() {
    if (this.ended) return null;
    const id = this.run.useItem();
    if (!id) return null;
    this.unlockAudio();
    this.sound(id === 'stapler' ? 'staple' : 'clip');
    this.shake = Math.max(this.shake, id === 'stapler' ? 6 : 3);
    this.socket?.emit('command', { type: 'item', item: id, target: 0 });
    return id;
  }

  /** One shared projection: metres and a depth, in and out as screen pixels. */
  project(x, y, z) {
    const d = z + 7.5;
    if (d < 0.6) return null;
    const s = this.f / d;
    const plane = this.run.plane;
    return {
      x: this.w / 2 + (x - plane.x) * s,
      y: this.horizon - (y - plane.y * 0.8) * s,
      s,
      d,
    };
  }

  /* ── events ────────────────────────────────────────────────────────────── */

  handleEvent(e) {
    if (e.type === 'ring') {
      this.burst(e.ring, e.boosting);
      // A gate you only just fit through is the best moment in the game, so it
      // gets its own name and its own noise.
      const mouth = FLIGHT.ringRadius * this.run.currentForm().mouth;
      if (e.offset > mouth * 0.7) {
        this.whiskers += 1;
        const p = this.project(e.ring.x, e.ring.y, Math.max(e.ring.z, 0.1));
        if (p) this.floaters.add(p.x, p.y - 40, 'WHISKER!', { color: GOLD, size: 22, life: 1 });
        this.toast = { text: `WHISKER ×${this.whiskers}`, color: GOLD, until: this.time + 1.2 };
        this.sound('pad');
        this.shake = Math.max(this.shake, 3);
      }
      this.flash = Math.max(this.flash, e.boosting ? 0.4 : 0.22);
      this.sound('ring', e.combo);
      this.feedback(e.boosting ? 'perfect' : 'hit');
      if (e.combo > 1) this.comboPop = { value: e.combo, until: this.time + 1.1 };
    } else if (e.type === 'miss') {
      this.shake = 12;
      this.sound('miss');
      this.feedback('miss');
    } else if (e.type === 'boost') {
      this.sound('boost');
    } else if (e.type === 'fold') {
      this.shake = Math.max(this.shake, 4);
    } else if (e.type === 'pad') {
      this.sound('pad');
      this.shake = Math.max(this.shake, 5);
      this.flash = Math.max(this.flash, 0.18);
      this.toast = { text: 'TAILWIND +80', color: GOLD, until: this.time + 1.3 };
      this.sparkBurst(e.pad, GOLD, 16);
    } else if (e.type === 'box') {
      this.sound('box');
      const info = PICKUPS[e.reward] || PICKUPS.points;
      this.toast = { text: `${info.label.toUpperCase()} · ${info.blurb}`, color: BLUE, until: this.time + 1.5 };
      this.sparkBurst(e.box, BLUE, 22);
      this.flash = Math.max(this.flash, 0.2);
    } else if (e.type === 'morph') {
      this.sound('morph');
      this.shake = Math.max(this.shake, 8);
      this.flash = Math.max(this.flash, 0.3);
      const label = MODES[e.to]?.label || 'Fold';
      this.banner = { text: label.toUpperCase(), sub: e.to === 'water' ? 'Folding into a hull' : e.to === 'land' ? 'Folding into wheels' : 'Wings out', until: this.time + 2 };
      this.toast = { text: `FOLD → ${label.toUpperCase()}`, color: GOLD, until: this.time + 1.6 };
      // Paper shards thrown off by the fold, from the plane's position.
      const px = this.w / 2;
      const py = this.h * 0.63;
      for (let i = 0; i < 34; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const speed = 80 + Math.random() * 360;
        this.morphShards.push({
          x: px, y: py, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 40,
          life: 0.5 + Math.random() * 0.7, size: 3 + Math.random() * 7,
          spin: Math.random() * 6, color: i % 3 ? PAPER : GOLD,
        });
      }
    } else if (e.type === 'bump') {
      this.sound('bump');
      this.shake = Math.max(this.shake, 9);
      this.toast = { text: 'BUMP!', color: ACCENT, until: this.time + 0.9 };
      const p = this.project(this.run.plane.x, this.run.plane.y, 2);
      if (p) {
        this.floaters.add(p.x + (e.dir || 1) * 60, p.y - 40, 'BUMP', { color: ACCENT, size: 20, life: 0.8 });
        for (let i = 0; i < 12; i += 1) {
          const a = Math.random() * Math.PI * 2;
          this.particles.push({ x: p.x, y: p.y, vx: Math.cos(a) * 220, vy: Math.sin(a) * 220, life: 0.5, max: 0.6, size: 3 + Math.random() * 5, color: i % 2 ? PAPER : ACCENT, spin: Math.random() * 6 });
        }
      }
      this.feedback('miss');
    } else if (e.type === 'staple') {
      this.sound('staple');
      this.shake = Math.max(this.shake, 5);
      this.toast = { text: 'STAPLED TO THE SKY', color: BLUE, until: this.time + 1.4 };
      const p = this.project(e.rival.x, e.rival.y, Math.max(1, e.rival.z));
      if (p) this.floaters.add(p.x, p.y - 40, '+150', { color: GOLD, size: 18, life: 0.9 });
    } else if (e.type === 'clip') {
      this.sound('clip');
      this.toast = { text: 'WING CLIPPED', color: BLUE, until: this.time + 1.4 };
    } else if (e.type === 'item') {
      this.itemPulse = 1;
      this.sound('box');
    } else if (e.type === 'fire' || e.type === 'drop') {
      this.sound(e.item === 'stapler' ? 'staple' : 'clip');
      this.shake = Math.max(this.shake, 4);
    } else if (e.type === 'sector') {
      this.banner = {
        text: e.sector.name.toUpperCase(),
        sub: `SECTOR ${e.sector.index + 1} · GATES ${this.run.ringsPassed}`,
        until: this.time + 3,
      };
      this.skyFrom = this.skyTo;
      this.skyTo = SKIES[e.sector.sky] || SKIES.day;
      this.skyMix = 0;
      this.sound('sector');
    } else if (e.type === 'count') {
      this.sound('count', e.value);
    } else if (e.type === 'go') {
      this.sound('go');
      this.banner = { text: 'FOLD!', sub: 'Tilt to bank · swing to boost', until: this.time + 1.4 };
    } else if (e.type === 'over') {
      this.ended = true;
      this.overTimer = 1.2;
    }
  }

  burst(ring, boosting) {
    const p = this.project(ring.x, ring.y, Math.max(ring.z, 0.1));
    if (!p) return;
    const count = boosting ? 22 : 14;
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const speed = 140 + Math.random() * 320;
      this.particles.push({
        x: p.x, y: p.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 60,
        life: 0.5 + Math.random() * 0.6,
        max: 1.1,
        size: 3 + Math.random() * 6,
        color: i % 3 === 0 ? ACCENT : i % 3 === 1 ? GOLD : PAPER,
        spin: Math.random() * 6,
      });
    }
  }

  /** Pickup sparks: bright, brief, and in the pickup's own colour. */
  sparkBurst(item, color, count) {
    const p = this.project(item.x, item.y ?? 0, Math.max(item.z, 0.4));
    if (!p) return;
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const speed = 120 + Math.random() * 300;
      this.sparks.push({
        x: p.x, y: p.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: 0.35 + Math.random() * 0.45,
        size: 2 + Math.random() * 3,
        color,
      });
    }
  }

  feedback(kind) {
    if (kind === 'miss') {
      this.socket?.emit('feedback', { type: 'slice', combo: 0, slot: 0 });
      return;
    }
    this.socket?.emit('feedback', { type: kind === 'perfect' ? 'slice' : 'hit', combo: 1, slot: 0 });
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
    if (kind === 'ring') {
      const base = 520 + Math.min(6, n) * 60;
      sweep('triangle', base, base * 1.6, 0.14, 0.12);
    } else if (kind === 'fold') {
      sweep('triangle', 340, 760, 0.1, 0.09);
    } else if (kind === 'boost') {
      sweep('sawtooth', 180, 620, 0.24, 0.06);
    } else if (kind === 'pad') {
      sweep('triangle', 620, 980, 0.2, 0.09);
    } else if (kind === 'box') {
      sweep('square', 480, 720, 0.12, 0.05);
    } else if (kind === 'sector') {
      sweep('triangle', 420, 640, 0.5, 0.07);
    } else if (kind === 'count') {
      sweep('square', 300 + n * 40, 320 + n * 40, 0.08, 0.05);
    } else if (kind === 'go') {
      sweep('square', 620, 940, 0.26, 0.08);
    } else if (kind === 'staple') {
      sweep('square', 1400, 240, 0.1, 0.08);
    } else if (kind === 'clip') {
      sweep('triangle', 900, 1600, 0.09, 0.06);
    } else if (kind === 'morph') {
      sweep('triangle', 300, 900, 0.45, 0.09);
    } else if (kind === 'bump') {
      sweep('sawtooth', 200, 60, 0.18, 0.1);
    } else {
      sweep('sine', 300, 90, 0.32, 0.13);
    }
  }

  /* ── loop ──────────────────────────────────────────────────────────────── */

  loop(now) {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    if (this.paused) {
      this.draw();
      this.raf = requestAnimationFrame(this.loop);
      return;
    }
    this.time += dt;

    if (!this.ended) {
      this.run.setTilt(this.currentTilt());
      this.run.step(dt);
      this.clouds.forEach((c) => {
        c.z -= this.run.speed * dt * 0.55;
        // Clouds turn back well before the camera: a wedge at z = 0 fills the
        // whole screen and reads as a grey wall, not weather.
        if (c.z < 24) this.recycleCloud(c);
      });
      this.islands.forEach((i) => {
        i.z -= this.run.speed * dt * 0.16;
        if (i.z < 40) this.recycleIsland(i);
      });
    } else if (this.overTimer > 0) {
      this.overTimer -= dt;
      if (this.overTimer <= 0 && this.onEnd) {
        this.onEnd(this.run.summary());
        this.onEnd = null;
      }
    }

    this.skyMix = Math.min(1, this.skyMix + dt * 0.5);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.shake = Math.max(0, this.shake - dt * 26);
    this.floaters.update(dt);

    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 340 * dt;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0).slice(-180);

    for (const s of this.sparks) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.94;
      s.vy *= 0.94;
      s.life -= dt;
    }
    this.sparks = this.sparks.filter((s) => s.life > 0).slice(-120);

    for (const sh of this.morphShards) {
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.vy += 260 * dt;
      sh.vx *= 0.97;
      sh.life -= dt;
    }
    this.morphShards = this.morphShards.filter((s) => s.life > 0).slice(-80);
    this.itemPulse = Math.max(0, this.itemPulse - dt * 2.2);

    // The plume lives in the corridor behind the plane, not on the canvas: each
    // puff drifts back toward the camera at the run's speed.
    if (!this.ended) {
      this.trail.push({ x: this.run.plane.x, y: this.run.plane.y, z: 0.4, life: 0.8, roll: this.run.plane.roll });
    }
    for (const t of this.trail) {
      t.z -= this.run.speed * 1.6 * dt;
      t.life -= dt * 1.6;
    }
    this.trail = this.trail.filter((t) => t.life > 0 && t.z > -6).slice(-30);

    this.birds.forEach((b) => {
      b.z -= this.run.speed * dt * 0.9;
      b.phase += dt * 8;
      if (b.z < 18) {
        b.z = 150 + Math.random() * 90;
        b.x = (Math.random() * 2 - 1) * 9;
        b.y = 2 + Math.random() * 5;
      }
    });

    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── scene construction ────────────────────────────────────────────────── */

  makeClouds() {
    const count = 18;
    this.clouds = Array.from({ length: count }, (_, i) => ({
      x: (Math.random() * 2 - 1) * 13,
      y: 1.2 + Math.random() * 7.2,
      z: 40 + (i / count) * 210 + Math.random() * 8,
      scale: 0.8 + Math.random() * 1.5,
      tone: Math.random(),
      seed: Math.random() * 10,
    }));
  }

  recycleCloud(c) {
    c.z += 232 + Math.random() * 60;
    c.x = (Math.random() * 2 - 1) * 13;
    c.y = 1.2 + Math.random() * 7.2;
    c.scale = 0.8 + Math.random() * 1.5;
    c.tone = Math.random();
  }

  /** Floating paper islands: a landmark on the horizon that proves you moved. */
  makeIslands() {
    this.islands = Array.from({ length: 5 }, (_, i) => ({
      x: (Math.random() * 2 - 1) * 16,
      y: -2.4 + Math.random() * 1.6,
      z: 90 + i * 46 + Math.random() * 20,
      size: 4 + Math.random() * 5,
      spin: Math.random() * 6,
    }));
  }

  recycleIsland(i) {
    i.z += 230;
    i.x = (Math.random() * 2 - 1) * 16;
    i.size = 4 + Math.random() * 5;
  }

  /** A few folded birds riding the same wind, to keep the middle distance busy. */
  makeBirds() {
    this.birds = Array.from({ length: 7 }, () => ({
      x: (Math.random() * 2 - 1) * 9,
      y: 1.8 + Math.random() * 4.5,
      z: 40 + Math.random() * 170,
      phase: Math.random() * 6,
    }));
  }

  /* ── drawing ───────────────────────────────────────────────────────────── */

  draw() {
    const { ctx, w, h } = this;
    // Start every frame from a known transform: a stray save in any scene
    // helper must never leak into the HUD or the next frame.
    ctx.setTransform(this.dpr || 1, 0, 0, this.dpr || 1, 0, 0);
    ctx.save();
    if (this.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }

    // The camera banks with the plane. A rotation of a few degrees is enough to
    // make a flat drawing feel like it is leaning into the turn, and the tiny
    // boost zoom adds a sense of speed without moving anything.
    this.camRoll += (this.run.plane.roll * 0.055 - this.camRoll) * 0.12;
    const zoom = 1 + (this.run.boosting ? 0.016 : 0) + Math.min(0.012, this.run.speed / 12000);
    if (Math.abs(this.camRoll) > 0.0005 || zoom !== 1) {
      ctx.translate(w / 2, h * 0.55);
      ctx.rotate(this.camRoll);
      ctx.scale(zoom, zoom);
      ctx.translate(-w / 2, -h * 0.55);
    }

    this.drawSky();
    this.drawHaze();
    this.drawIslands();
    this.drawMountains();
    this.drawTerrain();

    const sortedClouds = [...this.clouds].sort((a, b) => b.z - a.z);
    for (const c of sortedClouds) this.drawCloud(c);
    this.drawBirds();

    this.drawRivals();

    const rings = [...this.run.rings].sort((a, b) => b.z - a.z);
    for (const ring of rings) this.drawRing(ring);

    // Course furniture shares the corridor with the gates, so it sorts with
    // them: a pad behind a gate must not paint over it.
    const furniture = [
      ...this.run.pads.map((p) => ({ kind: 'pad', item: p })),
      ...this.run.boxes.map((b) => ({ kind: 'box', item: b })),
    ].sort((a, b) => b.item.z - a.item.z);
    for (const f of furniture) {
      if (f.item.z < 1 || f.item.z > 150) continue;
      if (f.kind === 'pad') this.drawPad(f.item);
      else this.drawBox(f.item);
    }

    this.drawClips();
    this.drawStaples();
    this.drawGuide();
    this.drawTrail();
    this.drawPlane();
    this.drawParticles();
    this.drawSparkles();
    this.floaters.draw(ctx);
    ctx.restore();

    this.drawVignette();
    this.drawHud();
    this.drawBanner();
    this.drawCountdown();
    this.drawFlash();
  }

  skyColors() {
    const t = clamp(this.skyMix, 0, 1);
    return this.skyTo.map((c, i) => mix(this.skyFrom[i], c, t));
  }

  drawSky() {
    const { ctx, w, h } = this;
    const [top, mid, low] = this.skyColors();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, top);
    g.addColorStop(0.52, mid);
    g.addColorStop(1, low);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    const sector = this.run.sector();
    const night = sector.sky === 'night';
    const sunX = w * 0.76;
    const sunY = this.horizon - h * 0.27;
    const r = Math.min(w, h) * 0.062;

    // Sun rays, folded like everything else. They only show when the sky is
    // bright enough to justify them.
    if (!night) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.translate(sunX, sunY);
      ctx.rotate(this.time * 0.04);
      for (let i = 0; i < 14; i += 1) {
        const a = (i / 14) * Math.PI * 2;
        const len = r * (3.4 + Math.sin(this.time * 0.6 + i) * 0.5);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a - 0.03) * r, Math.sin(a - 0.03) * r);
        ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        ctx.lineTo(Math.cos(a + 0.03) * r, Math.sin(a + 0.03) * r);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,246,214,0.5)';
        ctx.fill();
      }
      ctx.restore();
    }

    glow(ctx, sunX, sunY, r * 2.3, night ? '#cfd6ff' : '#ffeab4', night ? 0.22 : 0.32);

    // The sun itself is a folded disc: twelve facets, alternating tone.
    const facets = 12;
    for (let i = 0; i < facets; i += 1) {
      const a0 = (i / facets) * Math.PI * 2;
      const a1 = ((i + 1) / facets) * Math.PI * 2;
      facet(ctx, [
        [sunX, sunY],
        [sunX + Math.cos(a0) * r, sunY + Math.sin(a0) * r],
        [sunX + Math.cos(a1) * r, sunY + Math.sin(a1) * r],
      ], {
        fill: night ? (i % 2 ? '#e9ecff' : '#dfe3fb') : (i % 2 ? '#fff6d8' : '#ffe9b0'),
        ink: null,
      });
    }

    if (night) {
      // A scatter of paper stars, fixed to the sky by depth so they drift slowly.
      for (let i = 0; i < 40; i += 1) {
        const x = ((i * 733) % 1000) / 1000 * w;
        const y = ((i * 389) % 1000) / 1000 * this.horizon * 0.9;
        const tw = 0.4 + Math.sin(this.time * 2 + i) * 0.3;
        ctx.fillStyle = `rgba(255,250,230,${tw})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }

  /** A warm band of light on the horizon, which hides the join to the fields. */
  /**
   * Haze does the altitude work: a warm band at the horizon plus a pale wash
   * over the ground, so the fields read as a long way down and the sky keeps
   * the top two thirds of the frame.
   */
  drawHaze() {
    const { ctx, w, h } = this;
    const band = ctx.createLinearGradient(0, this.horizon - h * 0.26, 0, this.horizon + h * 0.02);
    band.addColorStop(0, withAlpha('#ffffff', 0));
    band.addColorStop(0.62, withAlpha('#fff3d8', 0.3));
    band.addColorStop(1, withAlpha('#fff6e2', 0.62));
    ctx.fillStyle = band;
    ctx.fillRect(0, this.horizon - h * 0.26, w, h * 0.28);

    const wash = ctx.createLinearGradient(0, this.horizon, 0, h);
    wash.addColorStop(0, 'rgba(255,248,232,0.72)');
    wash.addColorStop(0.35, 'rgba(255,248,232,0.34)');
    wash.addColorStop(1, 'rgba(255,248,232,0.06)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, this.horizon, w, h - this.horizon);

    // A low deck of paper clouds under the wing, so the eye reads height even
    // when the fields below are flat.
    const drift = (this.run.travelled * 5) % (w + 260);
    for (let i = 0; i < 7; i += 1) {
      const x = ((i * (w / 6) - drift) % (w + 260)) - 60;
      const y = this.horizon + h * 0.05 + (i % 3) * h * 0.035;
      const s = 22 + (i % 4) * 14;
      ctx.save();
      ctx.globalAlpha = 0.5;
      facet(ctx, [
        [x - s * 2.2, y + s * 0.35], [x - s, y - s * 0.3], [x, y + s * 0.1],
        [x + s * 1.2, y - s * 0.25], [x + s * 2.1, y + s * 0.4], [x, y + s * 0.6],
      ], { fill: '#fffdf6', ink: null, lit: '#ffffff', dim: '#efe8d8' });
      ctx.restore();
    }
  }

  drawIslands() {
    const { ctx } = this;
    for (const i of this.islands) {
      const p = this.project(i.x, i.y, i.z);
      if (!p || i.z < 30) continue;
      const s = p.s * i.size * 0.06;
      const alpha = clamp(1 - i.z / 300, 0.12, 0.7);
      ctx.save();
      ctx.globalAlpha = alpha;
      // Rock underneath.
      facet(ctx, [
        [p.x - s * 2.4, p.y],
        [p.x - s * 0.8, p.y + s * 2.6],
        [p.x + s * 0.2, p.y + s * 1.4],
        [p.x + s * 2.4, p.y + s * 0.3],
      ], { fill: '#b9a893', ink: null, lit: '#d6c6b2', dim: '#8f8072' });
      // The grassy top plate.
      facet(ctx, [
        [p.x - s * 2.6, p.y],
        [p.x - s * 0.9, p.y - s * 0.75],
        [p.x + s * 1.6, p.y - s * 0.6],
        [p.x + s * 2.6, p.y + s * 0.2],
      ], { fill: '#a9c48d', ink: null, lit: '#cfe0b0', dim: '#7f9c6a' });
      // One folded tree.
      facet(ctx, [
        [p.x - s * 0.2, p.y - s * 0.6],
        [p.x + s * 0.5, p.y - s * 1.9],
        [p.x + s * 1.1, p.y - s * 0.55],
      ], { fill: '#6f8f5f', ink: null, lit: '#93ad7a', dim: '#54724a' });
      ctx.restore();
    }
  }

  /** Two folded mountain ranges on the horizon, scrolling by very slowly. */
  drawMountains() {
    const { ctx, w, h } = this;
    const drift = (this.run.travelled * 1.4) % (w + 200);
    const base = this.horizon + 4;
    const range = (color, lit, dim, height, speed, alpha, seed) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      for (let i = -1; i < 6; i += 1) {
        const x = i * (w * 0.32) - drift * speed;
        const peak = base - height * (0.7 + Math.sin(i * 2.3 + seed) * 0.3);
        // One face lit, one in shade: the crease down the middle is the point.
        facet(ctx, [[x, base], [x + w * 0.16, peak], [x + w * 0.165, base]], {
          fill: lit, ink: null, lit: shade(lit, 1.12), dim: lit,
        });
        facet(ctx, [[x + w * 0.16, peak], [x + w * 0.32, base], [x + w * 0.165, base]], {
          fill: dim, ink: null, lit: dim, dim: shade(dim, 0.86),
        });
        // Snow on the tallest peaks.
        if (height > h * 0.1 && i % 2 === 0) {
          facet(ctx, [
            [x + w * 0.16, peak],
            [x + w * 0.195, peak + height * 0.22],
            [x + w * 0.16, peak + height * 0.3],
            [x + w * 0.125, peak + height * 0.2],
          ], { fill: '#fdfbf4', ink: null, lit: '#ffffff', dim: '#e6e2d6' });
        }
      }
      ctx.restore();
    };
    range('#a9bda4', '#c2d3ba', '#8ea889', h * 0.13, 0.32, 0.85, 1.2);
    range('#c6d6bd', '#dde9d2', '#a9bda4', h * 0.085, 0.62, 0.95, 3.4);
  }

  /**
   * The sea of paper clouds under the wings.
   *
   * Fields below a plane read as a lawn; cloud tops read as altitude. Six rows
   * of puffs, each row further away and smaller, scrolling toward the viewer at
   * its own rate, give the corridor a floor, a sense of height and — most
   * importantly — speed.
   */
  drawCloudSea() {
    const { ctx, w, h } = this;
    const base = this.horizon + 2;

    // A ribbon of distant, hazy land on the horizon line.
    for (let i = -1; i < 5; i += 1) {
      const x = i * (w * 0.3) - ((this.run.travelled * 0.7) % (w * 0.3));
      facet(ctx, [[x, base], [x + w * 0.12, base - h * 0.028], [x + w * 0.3, base]], {
        fill: '#c3cfb6', ink: null, lit: '#d8e1cc', dim: '#aebda2',
      });
    }

    // The gaps between clouds are pale haze, not water: a saturated blue here
    // turns the deck into a lake.
    const gap = ctx.createLinearGradient(0, base, 0, h);
    gap.addColorStop(0, '#e7eff3');
    gap.addColorStop(0.5, '#dbe8ee');
    gap.addColorStop(1, '#c9dae2');
    ctx.fillStyle = gap;
    ctx.fillRect(0, base, w, h - base);

    // A stacked deck: each band is a continuous scalloped sheet, and nearer
    // sheets cover the far ones. Scattered puffs read as debris; one unbroken
    // deck reads as a floor of cloud.
    const rows = 8;
    const travel = this.run.travelled * 4;
    for (let r = 0; r < rows; r += 1) {
      const t = (r + ((travel / 90) % 1)) / rows;
      const y = base + Math.pow(t, 1.85) * (h - base) * 1.08;
      const bandH = (h - base) * (0.03 + t * 0.17);
      const scallop = w * (0.07 + t * 0.2);
      const shift = (travel * (12 + t * 70)) % scallop;
      this.cloudBand(y, bandH, scallop, shift, 0.6 + t * 0.4);
    }
  }

  /** One continuous sheet of cloud, its top edge a row of soft folds. */
  cloudBand(y, bandH, scallop, shift, alpha) {
    const { ctx, w } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(-scallop, y);
    for (let x = -scallop; x < w + scallop; x += scallop) {
      const sx = x - shift;
      ctx.quadraticCurveTo(sx + scallop * 0.5, y - bandH * 0.95, sx + scallop, y);
    }
    ctx.lineTo(w + scallop, y + bandH * 4);
    ctx.lineTo(-scallop, y + bandH * 4);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, y - bandH, 0, y + bandH);
    g.addColorStop(0, '#fffef9');
    g.addColorStop(0.5, '#f7f3e8');
    g.addColorStop(1, '#dbd8cb');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(150,168,178,0.22)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  drawCloud(c) {
    const p = this.project(c.x, c.y, c.z);
    if (!p || c.z < 22) return;
    const s = p.s * c.scale * 0.05;
    const ctx = this.ctx;
    const alpha = clamp(1 - c.z / 300, 0.15, 1);
    const lit = c.tone > 0.5 ? '#fffdf6' : '#fdf8ec';
    ctx.save();
    ctx.globalAlpha = alpha;
    // Under-shadow: the lump has a belly.
    facet(ctx, [
      [p.x - s * 5.2, p.y + s * 0.4],
      [p.x - s * 1.6, p.y + s * 2.4],
      [p.x + s * 2.4, p.y + s * 2.1],
      [p.x + s * 5.4, p.y + s * 0.5],
    ], { fill: '#d8d6cf', ink: null, lit: '#e6e4dc', dim: '#c6c3ba' });
    facet(ctx, [
      [p.x - s * 5.6, p.y + s * 0.6],
      [p.x - s * 3.1, p.y - s * 1.5],
      [p.x - s * 0.4, p.y - s * 0.1],
      [p.x + s * 2.1, p.y - s * 2.1],
      [p.x + s * 5.2, p.y - s * 0.2],
      [p.x + s * 4.2, p.y + s * 1.3],
      [p.x - s * 4.2, p.y + s * 1.4],
    ], { fill: lit, ink: 'rgba(35,39,51,0.1)', width: Math.max(0.7, s * 0.1), lit: '#ffffff', dim: '#e8e2d2' });
    // Fold seams across the lump.
    ctx.globalAlpha = alpha * 0.5;
    creaseLine(ctx, p.x - s * 2.4, p.y + s * 0.3, p.x + s * 1.8, p.y + s * 1.1, { alpha: 0.5, width: 1 });
    ctx.restore();
  }

  drawBirds() {
    const { ctx } = this;
    for (const b of this.birds) {
      const p = this.project(b.x, b.y, b.z);
      if (!p || b.z < 20) continue;
      const s = p.s * 0.05;
      const flap = Math.sin(b.phase) * s * 0.6;
      ctx.save();
      ctx.globalAlpha = clamp(1 - b.z / 220, 0.1, 0.8);
      facet(ctx, [
        [p.x - s * 2, p.y - flap],
        [p.x, p.y + s * 0.4],
        [p.x - s * 0.2, p.y - flap * 0.2],
      ], { fill: '#4a5162', ink: null });
      facet(ctx, [
        [p.x + s * 2, p.y - flap],
        [p.x, p.y + s * 0.4],
        [p.x + s * 0.2, p.y - flap * 0.2],
      ], { fill: '#5c6376', ink: null });
      ctx.restore();
    }
  }

  /* ── course ────────────────────────────────────────────────────────────── */

  drawRing(ring) {
    const { ctx, w, h } = this;
    // A gate level with the camera fills the screen with paper; close enough to
    // fly through, it stops being drawn rather than ballooning over the HUD.
    if (ring.z < 4.5) return;
    const c = this.project(ring.x, ring.y, ring.z);
    if (!c || c.s < 1) return;

    const next = this.run.nextRing() === ring;
    // Radius floor in pixels (a far gate cannot shrink to a pinprick) and a
    // ceiling (a near gate cannot swallow the screen).
    const outer = Math.min(Math.max(9, FLIGHT.ringRadius * c.s), Math.min(w, h) * 0.34);
    const inner = outer * 0.68;
    const sides = 12;
    const spin = this.time * 0.22 + ring.id * 0.3;
    const pass = ring.passed && ring.hit;
    const missed = ring.passed && !ring.hit;
    const close = clamp(1 - ring.z / 60, 0, 1);

    // Halo: the gate is a light source, which is what makes it findable against
    // a bright sky.
    glow(ctx, c.x, c.y, outer * (next ? 2.6 : 1.8), pass ? GOLD : missed ? '#9aa0a8' : next ? ACCENT : '#f4d9a8', next ? 0.4 : 0.22);

    for (let i = 0; i < sides; i += 1) {
      const a0 = (i / sides) * Math.PI * 2 + spin;
      const a1 = ((i + 1) / sides) * Math.PI * 2 + spin;
      const o0 = [c.x + Math.cos(a0) * outer, c.y + Math.sin(a0) * outer];
      const o1 = [c.x + Math.cos(a1) * outer, c.y + Math.sin(a1) * outer];
      const i0 = [c.x + Math.cos(a0) * inner, c.y + Math.sin(a0) * inner];
      const i1 = [c.x + Math.cos(a1) * inner, c.y + Math.sin(a1) * inner];
      // The next gate is ember-orange so it never gets lost in the sky; gates
      // behind it are pale paper. Alternating facets hold the light.
      const base = pass
        ? (i % 2 ? '#ffd79a' : '#ffb968')
        : missed
          ? (i % 2 ? '#c9c3b6' : '#ada79a')
          : next
            ? (i % 2 ? '#ffb27a' : '#f07a3d')
            : (i % 2 ? '#fdf6e6' : '#e8d9ba');
      facet(ctx, [o0, o1, i1, i0], {
        fill: base,
        ink: 'rgba(35,39,51,0.4)',
        width: Math.max(0.8, c.s * 0.012),
        lit: shade(base, 1.12),
        dim: shade(base, 0.82),
      });
    }

    // Bright rim on the panel faces the light.
    if (!ring.passed) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(c.x, c.y, outer, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(next ? '#ffd9b0' : '#ffffff', next ? 0.9 : 0.4);
      ctx.lineWidth = Math.max(2, c.s * 0.02);
      ctx.stroke();
      ctx.restore();
    }

    // Paper flames licking inward from the mouth of the gate.
    if (!ring.passed) {
      const t = this.time * 8 + ring.id;
      for (let i = 0; i < sides; i += 2) {
        const a = (i / sides) * Math.PI * 2 + spin;
        const flicker = 0.55 + Math.sin(t + i) * 0.3;
        const tip = inner * (1 - 0.36 * flicker);
        const spread = 0.16 + close * 0.04;
        facet(ctx, [
          [c.x + Math.cos(a - spread) * inner, c.y + Math.sin(a - spread) * inner],
          [c.x + Math.cos(a + spread) * inner, c.y + Math.sin(a + spread) * inner],
          [c.x + Math.cos(a) * tip, c.y + Math.sin(a) * tip],
        ], { fill: i % 4 === 0 ? ACCENT : '#f6a53f', ink: 'rgba(35,39,51,0.16)', lit: '#ffd27a', dim: '#e2743a' });
      }
    }

    // The current fold's mouth is drawn on the gate, so a ball visibly eats
    // more of the ring than a crane does.
    const mouth = FLIGHT.ringRadius * this.run.currentForm().mouth;
    if (!ring.passed && Math.abs(mouth - FLIGHT.ringRadius) > 0.02) {
      ctx.beginPath();
      ctx.setLineDash([5, 5]);
      ctx.arc(c.x, c.y, mouth * c.s, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = Math.max(1, c.s * 0.012);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Gate number: a small paper tag under the next gate, so a long run has
    // something to count.
    if (next && ring.z > 6) {
      const tag = `${this.run.ringsPassed + 1}`;
      ctx.save();
      ctx.font = `800 ${Math.max(9, c.s * 0.06)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(37,42,54,0.55)';
      ctx.fillText(tag, c.x, c.y + outer + Math.max(11, c.s * 0.075));
      ctx.restore();
    }
  }

  /** A boost pad: a lit plate with chevrons running toward the plane. */
  drawPad(pad) {
    if (pad.used) return;
    const p = this.project(pad.x, pad.y, pad.z);
    if (!p) return;
    const { ctx } = this;
    const half = 1.15 * p.s;
    const depth = 0.75 * p.s;
    const alpha = clamp(1 - pad.z / 90, 0.2, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    glow(ctx, p.x, p.y, half * 2.2, GOLD, 0.34);
    facet(ctx, [
      [p.x - half, p.y + depth * 0.35],
      [p.x, p.y - depth * 0.35],
      [p.x + half, p.y + depth * 0.35],
      [p.x, p.y + depth * 1.1],
    ], { fill: '#ffd489', ink: 'rgba(80,52,20,0.45)', width: Math.max(1, p.s * 0.01), lit: '#fff0c4', dim: '#e8a843' });

    const cycle = (this.time * 2.4) % 1;
    for (let i = 0; i < 3; i += 1) {
      const k = (i + cycle) / 3;
      const y = p.y + depth * (0.9 - k * 0.55);
      const w2 = half * (1 - k * 0.4);
      chevron(ctx, p.x, y, w2 * 0.3, -Math.PI / 2, '#7a4a12', { alpha: 0.65 * (1 - k * 0.5), width: Math.max(2, p.s * 0.014) });
    }
    ctx.restore();
  }

  /** An item box: a folded cube with a question mark, spinning slowly. */
  drawBox(box) {
    if (box.used) return;
    const p = this.project(box.x, box.y, box.z);
    if (!p) return;
    const { ctx } = this;
    const size = clamp(p.s * 0.12, 4, 70) * (0.9 + Math.sin(this.time * 3 + box.z) * 0.06);
    const bob = Math.sin(this.time * 2.2 + box.z * 0.3) * size * 0.12;
    const spin = Math.sin(this.time * 1.4 + box.z) * 0.35;
    const x = p.x;
    const y = p.y + bob;
    const alpha = clamp(1 - box.z / 110, 0.2, 1);
          const tint = box.reward === 'boost' ? GOLD
        : box.reward === 'fold' ? '#9fd6a4'
          : box.reward === 'stapler' ? '#ff9a6c'
            : box.reward === 'clip' ? '#a8c4ec'
              : '#9fc4f0';

    ctx.save();
    ctx.globalAlpha = alpha;
    glow(ctx, x, y, size * 2.6, tint, 0.3);
    ctx.translate(x, y);
    ctx.rotate(spin);
    // Top face.
    facet(ctx, [[-size, -size * 0.9], [0, -size * 1.55], [size, -size * 0.9], [0, -size * 0.25]], {
      fill: '#fffaf0', ink: 'rgba(35,39,51,0.45)', width: Math.max(1, size * 0.08), lit: '#ffffff', dim: '#efe6d2',
    });
    // Front face.
    facet(ctx, [[-size, -size * 0.9], [0, -size * 0.25], [0, size * 1.3], [-size, size * 0.6]], {
      fill: tint, ink: 'rgba(35,39,51,0.45)', width: Math.max(1, size * 0.08), lit: shade(tint, 1.18), dim: shade(tint, 0.8),
    });
    // Side face.
    facet(ctx, [[size, -size * 0.9], [0, -size * 0.25], [0, size * 1.3], [size, size * 0.6]], {
      fill: shade(tint, 0.86), ink: 'rgba(35,39,51,0.45)', width: Math.max(1, size * 0.08),
    });
    if (size > 9) {
      ctx.fillStyle = 'rgba(37,42,54,0.7)';
      ctx.font = `800 ${size * 0.95}px ${FONT}`;
      ctx.textAlign = 'center';
      const glyph = box.reward === 'boost' ? '»'
        : box.reward === 'fold' ? '⌁'
          : box.reward === 'stapler' ? '⊓'
            : box.reward === 'clip' ? 'Ͻ'
              : '+';
      ctx.fillText(glyph, 0, size * 0.6);
    }
    ctx.restore();
  }

  /** Chevrons painted in the air between the plane and the next gate. */
  drawGuide() {
    const { ctx } = this;
    const guide = this.run.guide();
    if (guide.dz < 4) return;
    const plane = this.run.plane;
    for (let i = 1; i <= 3; i += 1) {
      const k = i / 4;
      const z = guide.dz * k;
      const p = this.project(plane.x + guide.dx * k, plane.y + guide.dy * k, z);
      if (!p) continue;
      const size = clamp(p.s * 0.13, 4, 26);
      const alpha = 0.16 + (i / 4) * 0.22;
      // Point the chevron along the path, in screen space.
      const ahead = this.project(plane.x + guide.dx * (k + 0.1), plane.y + guide.dy * (k + 0.1), guide.dz * (k + 0.1));
      const angle = ahead ? Math.atan2(ahead.y - p.y, ahead.x - p.x) : -Math.PI / 2;
      chevron(ctx, p.x, p.y, size, angle, '#ffffff', { alpha, width: Math.max(2, size * 0.22) });
    }
  }

  drawTrail() {
    const { ctx } = this;
    for (const t of this.trail) {
      const p = this.project(t.x, t.y, t.z);
      if (!p) continue;
      const size = Math.max(1.5, p.s * 0.06 * t.life);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(t.roll * 0.5 + (1 - t.life) * 3);
      ctx.globalAlpha = Math.min(0.5, t.life * 0.7);
      facet(ctx, [[0, -size], [size, size * 0.8], [-size, size * 0.8]], { fill: PAPER, ink: null, lit: '#ffffff', dim: '#e2d6bc' });
      ctx.restore();
    }
  }

  /**
   * The world under the run. Air keeps the cloud deck; water sectors get a sea
   * with glitter, crests, islands and boats; land sectors get farmland, hedges,
   * a road with traffic and a little town. The palette follows the sky so the
   * two always agree about the time of day.
   */
  drawTerrain() {
    const mode = this.run.mode;
    if (mode === 'air') {
      this.drawCloudSea();
      return;
    }
    const { ctx, w, h } = this;
    const base = this.horizon;
    const night = this.run.sector().sky === 'night';
    const storm = this.run.sector().sky === 'storm';

    // Distant shoreline, then the element itself.
    ctx.save();
    if (mode === 'water') {
      const sea = ctx.createLinearGradient(0, base, 0, h);
      sea.addColorStop(0, night ? '#2a3d5c' : storm ? '#59777f' : '#8fd0e0');
      sea.addColorStop(0.45, night ? '#22334f' : storm ? '#456a76' : '#4f9fc4');
      sea.addColorStop(1, night ? '#16233c' : storm ? '#2f4c58' : '#2b7397');
      ctx.fillStyle = sea;
      ctx.fillRect(0, base, w, h - base);

      // Sun glitter, a column of broken ellipses under the sun.
      const sunX = w * 0.76;
      const travel = this.run.travelled;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i += 1) {
        const t = i / 26;
        const y = base + Math.pow(t, 1.7) * (h - base) * 1.02;
        const wob = Math.sin(travel * 0.6 + i * 1.7) * (8 + t * 26);
        ctx.globalAlpha = (1 - t) * (night ? 0.18 : 0.5);
        ctx.fillStyle = night ? '#cfd8ff' : '#fff3c4';
        ctx.beginPath();
        ctx.ellipse(sunX + wob, y, 3 + t * 12, 1.4 + t * 3.4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Long swells, nearer rows bigger and faster.
      for (let row = 0; row < 9; row += 1) {
        const t = (row + ((travel * 3) % 1)) / 9;
        const y = base + Math.pow(t, 1.8) * (h - base) * 1.05;
        const amp = 1 + t * 9;
        ctx.globalAlpha = 0.14 + t * 0.22;
        ctx.strokeStyle = night ? '#9fb8dd' : '#dff6ff';
        ctx.lineWidth = 1 + t * 2.4;
        ctx.beginPath();
        for (let x = -20; x < w + 40; x += 28) {
          const y2 = y + Math.sin(x * 0.03 + travel * 2 + row) * amp;
          if (x === -20) ctx.moveTo(x, y2);
          else ctx.lineTo(x, y2);
        }
        ctx.stroke();
      }
      // Foam dashes near the camera.
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = '#ffffff';
      for (let i = 0; i < 5; i += 1) {
        const y = h - (i + 1) * 16 - ((travel * 12) % 16);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(((i * 233) % w), y);
        ctx.lineTo(((i * 233) % w) + 60 + i * 18, y - 3);
        ctx.stroke();
      }
      // A couple of folded sailboats, far apart and tiny.
      for (let i = 0; i < 3; i += 1) {
        const bx = ((i * 0.37 + 0.12) * w + Math.sin(travel * 0.2 + i) * 12) % w;
        const by = base + (0.16 + i * 0.13) * (h - base);
        const s = 5 + i * 3;
        facet(ctx, [[bx - s * 1.6, by], [bx + s * 1.6, by], [bx + s * 1.1, by + s * 0.6], [bx - s * 1.1, by + s * 0.6]], { fill: '#fdf6e6', ink: 'rgba(35,39,51,0.35)', width: 1, lit: '#ffffff', dim: '#e2d5b8' });
        facet(ctx, [[bx, by], [bx, by - s * 2.4], [bx + s * 1.3, by - s * 0.2]], { fill: '#fffaf0', ink: 'rgba(35,39,51,0.3)', width: 1, lit: '#ffffff', dim: '#e7dcc6' });
      }
      ctx.restore();
      return;
    }

    // Land: a patchwork of fields with hedgerows, a river, a road and a town.
    const land = ctx.createLinearGradient(0, base, 0, h);
    land.addColorStop(0, night ? '#2c3b3f' : storm ? '#5f6f57' : '#b9d39b');
    land.addColorStop(0.5, night ? '#243332' : storm ? '#4f6149' : '#93bf7d');
    land.addColorStop(1, night ? '#1d2a2a' : storm ? '#40513d' : '#79aa66');
    ctx.fillStyle = land;
    ctx.fillRect(0, base, w, h - base);

    const cols = 14;
    const rows = 10;
    const travel = this.run.travelled * 0.9;
    const rowY = (t) => base + Math.pow(t, 1.85) * (h - base) * 1.04;

    ctx.save();
    // Farmland from above: a grid that narrows into the horizon. Each row has
    // its own perspective width, so the fields converge instead of reading as
    // horizontal bands.
    for (let r = 0; r < rows; r += 1) {
      const t0 = (r + 0.5) / (rows + 1);
      const t1 = (r + 1.5) / (rows + 1);
      const y0 = rowY(t0);
      const y1 = rowY(t1);
      if (y1 - y0 < 2) continue;
      const persp = 0.32 + t0 * 1.5;
      const cell = (w * 1.35) / cols;
      const drift = ((travel * (0.5 + t0 * 1.6)) % (cell * 2)) - cell;
      for (let c = -2; c <= cols + 2; c += 1) {
        const cx0 = w / 2 + (c - cols / 2) * cell * persp - drift;
        const cx1 = cx0 + cell * persp + 0.6;
        if (cx1 < -20 || cx0 > w + 20) continue;
        const seed = Math.abs((r * 13 + c * 7 + 99) % 9);
        const palette = night
          ? ['#2f4438', '#37493c', '#294039', '#3d4d3b', '#334736']
          : storm
            ? ['#5f7350', '#6b7d55', '#546b47', '#77855a', '#4d6242']
            : ['#a9cd82', '#c3da96', '#8fbd72', '#d6dfa2', '#7fb268', '#b7d18a'];
        const fill = palette[seed % palette.length];
        facet(ctx, [[cx0, y0], [cx1, y0 - 1], [cx1, y1], [cx0, y1 + 1]], {
          fill, ink: null, lit: shade(fill, 1.05), dim: shade(fill, 0.94),
        });
        // Hedgerow along the top edge of some fields. One line is enough to
        // turn a colour tile into a field with a boundary.
        if ((seed + r) % 3 === 0) {
          ctx.strokeStyle = night ? 'rgba(130,160,120,0.28)' : 'rgba(58,90,52,0.4)';
          ctx.lineWidth = 0.8 + t0 * 3;
          ctx.beginPath();
          ctx.moveTo(cx0, y0);
          ctx.lineTo(cx1, y0 - 1);
          ctx.stroke();
        }
      }
    }

    // A river cutting across the middle distance, narrow and winding.
    const riverY = rowY(0.34);
    const riverW = 5 + (h - base) * 0.022;
    ctx.beginPath();
    ctx.moveTo(-40, riverY);
    for (let x = -40; x < w + 80; x += 50) {
      ctx.quadraticCurveTo(x + 25, riverY - 10 + Math.sin(x * 0.012 + travel) * 5, x + 50, riverY);
    }
    ctx.lineTo(w + 80, riverY + riverW);
    for (let x = w + 80; x > -40; x -= 50) {
      ctx.quadraticCurveTo(x - 25, riverY + riverW - 5, x - 50, riverY + riverW);
    }
    ctx.closePath();
    ctx.fillStyle = night ? '#2d4763' : '#7fc4d8';
    ctx.fill();
    ctx.strokeStyle = night ? 'rgba(190,215,255,0.25)' : 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Road with a dashed centre line and a few folded cars, near the camera.
    const roadY = rowY(0.72);
    const roadW = 12 + (h - base) * 0.045;
    ctx.fillStyle = night ? '#3a3b44' : storm ? '#545962' : '#cfcab9';
    ctx.beginPath();
    ctx.moveTo(-20, roadY);
    ctx.lineTo(w + 20, roadY - 5);
    ctx.lineTo(w + 20, roadY + roadW - 4);
    ctx.lineTo(-20, roadY + roadW);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = night ? 'rgba(250,240,210,0.35)' : 'rgba(250,246,232,0.9)';
    ctx.lineWidth = Math.max(1.2, roadW * 0.05);
    ctx.setLineDash([12, 11]);
    ctx.beginPath();
    ctx.moveTo(-20, roadY + roadW * 0.5);
    ctx.lineTo(w + 20, roadY + roadW * 0.5 - 4);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 4; i += 1) {
      const carX = ((i * 0.27 + 0.1) * w + travel * 30 * (i % 2 ? 1 : -1)) % (w + 80) - 40;
      const carY = roadY + roadW * (i % 2 ? 0.28 : 0.62);
      const s = 2 + (h - base) * 0.0028;
      facet(ctx, [[carX - s * 2, carY], [carX + s * 2, carY], [carX + s * 1.6, carY - s * 1.2], [carX - s * 1.6, carY - s * 1.2]], {
        fill: ['#e4572e', '#3f6fb5', '#fdf6e6', '#6f8f5f'][i % 4], ink: 'rgba(35,39,51,0.4)', width: 1,
      });
    }

    // A town: little folded roofs and one windmill, near the horizon.
    const townY = rowY(0.24);
    for (let i = 0; i < 7; i += 1) {
      const bx = ((i * 0.15 + 0.05) * w + Math.sin(i) * 20) % w;
      const s = 4 + (i % 3) * 2.4;
      facet(ctx, [[bx - s, townY], [bx + s, townY], [bx + s, townY - s * 0.9], [bx - s, townY - s * 0.9]], { fill: '#f2e8d2', ink: 'rgba(35,39,51,0.35)', width: 1, lit: '#fffaf0', dim: '#dccdb0' });
      facet(ctx, [[bx - s * 1.2, townY - s * 0.9], [bx, townY - s * 1.8], [bx + s * 1.2, townY - s * 0.9]], { fill: night ? '#6c4b5c' : '#c96a4a', ink: 'rgba(35,39,51,0.4)', width: 1, lit: '#e98a68', dim: '#9e4a30' });
    }
    const millX = w * 0.82;
    facet(ctx, [[millX - 3, townY], [millX + 3, townY], [millX + 2, townY - 22], [millX - 2, townY - 22]], { fill: '#efe3c8', ink: 'rgba(35,39,51,0.4)', width: 1 });
    ctx.save();
    ctx.translate(millX, townY - 22);
    ctx.rotate(travel * 0.08);
    for (let i = 0; i < 4; i += 1) {
      ctx.rotate(Math.PI / 2);
      facet(ctx, [[0, 0], [4, -13], [7, -12], [2, 0]], { fill: '#fdf6e6', ink: 'rgba(35,39,51,0.35)', width: 1 });
    }
    ctx.restore();
    ctx.restore();
    ctx.restore();
  }

  /** Rival paper planes sharing the lane, with their pins and clips drawn on. */
  drawRivals() {
    const { ctx } = this;
    const colors = ['#e4572e', '#3f6fb5', '#6f8f5f'];
    for (const [i, r] of this.run.rivals.entries()) {
      const p = this.project(r.x, r.y, Math.max(0.6, r.z));
      if (!p || r.z > 190) continue;
      const s = clamp(p.s * 0.05, 2, 60);
      const pinned = this.run.t < r.stapledUntil;
      const clipped = this.run.t < r.clippedUntil;
      const color = colors[i % colors.length];

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.sin(this.time * 1.8 + r.phase) * 0.12 + (clipped ? r.clipSide * 0.35 : 0));
      // A folded dart seen from behind: two wings and a tail.
      facet(ctx, [[0, -s * 1.4], [s * 1.9, s * 0.9], [0, s * 0.35], [-s * 1.9, s * 0.9]], {
        fill: '#fbf3df', ink: 'rgba(35,39,51,0.55)', width: Math.max(1, s * 0.12), lit: '#ffffff', dim: '#dfd0ae',
      });
      facet(ctx, [[0, s * 0.1], [s * 0.8, s * 0.9], [0, s * 0.6], [-s * 0.8, s * 0.9]], {
        fill: color, ink: 'rgba(35,39,51,0.4)', width: Math.max(1, s * 0.1), lit: shade(color, 1.2), dim: shade(color, 0.8),
      });
      if (pinned) {
        // Pinned: a huge staple through the fuselage, with a chain to the side.
        ctx.strokeStyle = '#c9d2dc';
        ctx.lineWidth = Math.max(2, s * 0.28);
        ctx.beginPath();
        ctx.moveTo(-s * 0.9, -s * 1.2);
        ctx.lineTo(s * 0.9, -s * 1.2);
        ctx.lineTo(s * 0.9, s * 0.2);
        ctx.moveTo(-s * 0.9, -s * 1.2);
        ctx.lineTo(-s * 0.9, s * 0.2);
        ctx.stroke();
        ctx.setLineDash([3, 5]);
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(201,210,220,0.7)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo((r.x > 0 ? 1 : -1) * 240, -s * 3);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (clipped) {
        ctx.strokeStyle = '#d7e2ea';
        ctx.lineWidth = Math.max(1.4, s * 0.16);
        ctx.beginPath();
        ctx.ellipse((r.clipSide || 1) * s * 1.4, s * 0.35, s * 0.5, s * 0.9, 0.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // A name tag, so a rival is a who and not a what.
      if (p.s > 22) {
        ctx.save();
        ctx.fillStyle = 'rgba(253,246,231,0.9)';
        ctx.font = `800 ${Math.max(8, s * 0.4)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(pinned ? 'STAPLED' : clipped ? 'CLIPPED' : `RIVAL ${i + 1}`, p.x, p.y - s * 1.9);
        ctx.restore();
      }
    }
  }

  drawStaples() {
    const { ctx } = this;
    for (const s of this.run.staples) {
      const p = this.project(s.x, s.y, Math.max(0.4, s.z));
      if (!p) continue;
      const size = clamp(p.s * 0.02, 2, 26);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(-0.1);
      ctx.strokeStyle = '#e8eef6';
      ctx.lineWidth = Math.max(1.4, size * 0.35);
      ctx.globalAlpha = clamp(s.life * 2, 0, 1);
      ctx.beginPath();
      ctx.moveTo(-size, -size);
      ctx.lineTo(size, -size);
      ctx.lineTo(size, size);
      ctx.moveTo(-size, -size);
      ctx.lineTo(-size, size);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawClips() {
    const { ctx } = this;
    for (const c of this.run.clips) {
      const p = this.project(c.x, c.y ?? 0, Math.max(0.4, c.z));
      if (!p) continue;
      const size = clamp(p.s * 0.03, 2, 34);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.strokeStyle = '#dfe8f2';
      ctx.lineWidth = Math.max(1.2, size * 0.16);
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.5, size, 0.3, 0, Math.PI * 2);
      ctx.ellipse(size * 0.4, size * 0.2, size * 0.34, size * 0.7, 0.3, 0.6, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // Morph shards: the paper thrown off by a fold.
    for (const sh of this.morphShards) {
      ctx.save();
      ctx.translate(sh.x, sh.y);
      ctx.rotate(sh.spin + (1 - sh.life) * 6);
      ctx.globalAlpha = clamp(sh.life * 1.6, 0, 1);
      facet(ctx, [[0, -sh.size], [sh.size, sh.size * 0.8], [-sh.size, sh.size * 0.8]], { fill: sh.color, ink: null });
      ctx.restore();
    }
  }

  drawPlane() {
    const { ctx, w, h } = this;
    const plane = this.run.plane;
    const form = this.run.currentForm();
    const s = Math.min(w, h) / 940;
    const bob = Math.sin(this.time * 2.4) * 2.4;
    const tilt = plane.roll;

    // A soft shadow on the cloud deck below: it sells the altitude.
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = '#5f7b88';
    ctx.beginPath();
    ctx.ellipse(w / 2 + tilt * 120, h * 0.88, 170 * s, 18 * s, 0, 0, Math.PI * 2);
    ctx.filter = 'blur(10px)';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(w / 2, h * 0.63 + bob);
    ctx.rotate(tilt * 0.55);
    ctx.scale(s, s);
    // While a fold is running the plane becomes paper for the new shape. Once
    // the new body has taken over, the airframe is gone rather than a ghost.
    const hidden = this.run.mode !== 'air' && this.run.morph > 0.55;
    ctx.globalAlpha = hidden ? 0 : this.run.mode === 'air'
      ? (this.run.modeFrom === 'air' ? 1 : this.run.morph)
      : 1 - this.run.morph * 0.94;

    if (form.id === 'ball') {
      // A crumpled ball: faceted, lumpy, and much harder to aim.
      const spin = this.time * 1.4 + this.run.folds;
      const n = 10;
      const pts = [];
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * Math.PI * 2 + spin;
        const r = 82 + Math.sin(i * 2.4 + this.time * 3) * 13;
        pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.94 + 10]);
      }
      facet(ctx, pts, { fill: '#f7ecd4', ink: INK, width: 4, shadow: 12, lit: '#fffdf4', dim: '#d8c9a8' });
      for (let i = 0; i < n; i += 1) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        facet(ctx, [[0, 12], a, b], {
          fill: i % 3 === 0 ? '#fdf6e6' : i % 3 === 1 ? '#efe1c2' : '#e4d3ae',
          ink: 'rgba(35,39,51,0.3)',
          width: 2,
          lit: '#fffaf0',
          dim: '#cdbb96',
        });
      }
      // A sticker crease, so the ball still has a front.
      facet(ctx, [[-30, -26], [20, -46], [40, 12], [-10, 30]], {
        fill: '#fff9ec', ink: 'rgba(35,39,51,0.34)', width: 2, lit: '#ffffff', dim: '#e8dcc0',
      });
    } else if (form.id === 'crane') {
      // A long-necked crane, wings locked back for the dive.
      facet(ctx, [[-10, 30], [-244, 92], [-200, 134], [0, 68]], { fill: '#ecdfc0', ink: INK, width: 3.5, lit: '#fbf3dd', dim: '#cdbc97' });
      facet(ctx, [[10, 30], [244, 92], [200, 134], [0, 68]], { fill: '#fdf7e8', ink: INK, width: 3.5, lit: '#ffffff', dim: '#e6d9bb' });
      // Feather folds along each wing.
      for (let i = 0; i < 3; i += 1) {
        const k = 0.3 + i * 0.2;
        facet(ctx, [[-244 * k, 92 * k], [-200 * (k + 0.1), 134 * (k + 0.1)], [0, 68]], {
          fill: i % 2 ? 'rgba(255,255,255,0.28)' : 'rgba(35,39,51,0.05)', ink: null,
        });
      }
      facet(ctx, [[0, 120], [32, 22], [28, -56], [-28, -56], [-32, 22]], { fill: '#fbf6e8', ink: INK, width: 4, shadow: 10, lit: '#ffffff', dim: '#e2d4b4' });
      facet(ctx, [[6, -56], [56, -158], [76, -148], [28, -48]], { fill: '#fdf8ec', ink: INK, width: 3, lit: '#ffffff', dim: '#e6d9bb' });
      facet(ctx, [[70, -164], [124, -134], [76, -134]], { fill: ACCENT, ink: INK, width: 2.6, lit: '#ff9a6c', dim: '#c94a1f' });
      facet(ctx, [[-8, -40], [-102, -102], [-60, -46]], { fill: '#e7dcc4', ink: INK, width: 2.6, lit: '#f6ecd6', dim: '#cbbd9e' });
      facet(ctx, [[0, 116], [13, 34], [0, -62], [-13, 34]], { fill: ACCENT, ink: 'rgba(35,39,51,0.24)', width: 2, lit: '#ff8f5f', dim: '#c4471c' });
    } else {
      // Dart: a long fuselage with wings swept back and a lit leading edge.
      facet(ctx, [[0, -128], [36, 44], [0, 104], [-36, 44]], { fill: '#fdf8ea', ink: INK, width: 4, shadow: 12, lit: '#ffffff', dim: '#e4d6b7' });
      facet(ctx, [[-7, -12], [-224, 84], [-186, 124], [0, 74]], { fill: '#ebdfc0', ink: INK, width: 3.5, lit: '#fbf2da', dim: '#cbbb96' });
      facet(ctx, [[7, -12], [224, 84], [186, 124], [0, 74]], { fill: '#fefaf0', ink: INK, width: 3.5, lit: '#ffffff', dim: '#e8dabc' });
      // Wing folds: two creases per wing, the thing that reads as folded paper.
      // Keep whatever fade the body is running, or the change of element looks
      // like two planes on top of each other.
      const bodyAlpha = ctx.globalAlpha;
      ctx.globalAlpha = bodyAlpha * 0.5;
      creaseLine(ctx, 7, -10, 150, 92, { alpha: 0.7, width: 1.5 });
      creaseLine(ctx, -7, -10, -150, 92, { alpha: 0.7, width: 1.5 });
      ctx.globalAlpha = bodyAlpha;
      facet(ctx, [[-6, -100], [-76, -44], [76, -44], [6, -100]], { fill: '#f8f2e2', ink: INK, width: 3, lit: '#ffffff', dim: '#e0d2b2' });
      facet(ctx, [[0, -128], [11, -32], [0, 104], [-11, -32]], { fill: ACCENT, ink: 'rgba(35,39,51,0.22)', width: 2, lit: '#ff9060', dim: '#c4471c' });
    }
    ctx.restore();

    // Water and land bodies: the plane has folded into a hull or a kart. They
    // are drawn on top of the fading airframe, so the change reads as a fold.
    if (this.run.mode !== 'air') {
      this.drawCraft(this.run.mode, s, bob, tilt);
    } else if (this.run.morph < 0.99 && this.run.modeFrom !== 'air') {
      this.drawCraft(this.run.modeFrom, s, bob, tilt, 1 - this.run.morph);
    }

    // The dashboard pennant with the player's name, tied to the tail.
    if (this.avatar) {
      ctx.save();
      ctx.translate(w / 2 - 96 + bob * 0.3, h * 0.64 - 12 - 34 * Math.sin(plane.roll * 0.3));
      ctx.rotate(plane.roll * 0.3);
      facet(ctx, [[-10, -9], [10, -9], [10, 7], [0, 14], [-10, 7]], {
        fill: '#fdf8ea', ink: 'rgba(35,39,51,0.5)', width: 1.4, lit: '#ffffff', dim: '#e3d5b6',
      });
      ctx.fillStyle = INK;
      ctx.font = `800 8px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText((this.avatar.name || 'You').slice(0, 4).toUpperCase(), 0, 4);
      ctx.restore();
    }

    // Speed streaks, only while the boost is lit. They start at the edges and
    // run outward, so they read as the frame being stretched past you rather
    // than as rain falling in front of the plane.
    if (this.run.boosting) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < 14; i += 1) {
        const side = i % 2 ? 1 : -1;
        const x = w / 2 + side * (w * 0.26 + Math.random() * w * 0.2);
        const y = h * 0.16 + Math.random() * h * 0.66;
        const dx = x - w / 2;
        const dy = y - h * 0.55;
        const len = 18 + Math.random() * 44;
        ctx.globalAlpha = 0.15 + Math.random() * 0.3;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2 + Math.random();
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (dx / Math.hypot(dx, dy)) * len, y + (dy / Math.hypot(dx, dy)) * len);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** The folded boat or kart the plane becomes, with the fold running through. */
  drawCraft(mode, s, bob, tilt, alphaOverride = null) {
    const { ctx, w, h } = this;
    const alpha = alphaOverride ?? (mode === 'air' ? 0 : this.run.morph);
    if (alpha <= 0.01) return;
    const k = this.run.morph;
    const press = 0.55 + k * 0.45;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(w / 2, h * 0.63 + bob);
    ctx.rotate(tilt * 0.4);
    ctx.scale(s, s * press);

    if (mode === 'water') {
      // A folded paper boat: a hull, a sail and a crease down the middle.
      const wake = Math.sin(this.time * 3) * 3;
      facet(ctx, [[-250, 46], [250, 46], [170, 110], [-170, 110]], {
        fill: '#fdf7e8', ink: INK, width: 4, lit: '#ffffff', dim: '#e3d5b5', shadow: 12,
      });
      facet(ctx, [[-250, 46], [250, 46], [220, 74], [-220, 74]], {
        fill: ACCENT, ink: 'rgba(35,39,51,0.35)', width: 2.4, lit: '#ff9a6c', dim: '#c4471c',
      });
      facet(ctx, [[-8, 40], [-8, -150], [130, 30]], {
        fill: '#fbf4e2', ink: INK, width: 3.4, lit: '#ffffff', dim: '#e6d8b8',
      });
      facet(ctx, [[10, 40], [10, -96], [-120, 30]], {
        fill: '#efe3c8', ink: INK, width: 3.2, lit: '#fdf6e6', dim: '#cbbb98',
      });
      creaseLine(ctx, 0, -148, 0, 44, { alpha: 0.5, width: 1.6 });
      // Wake, in two curls behind the hull.
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 3;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 150, 104);
        ctx.quadraticCurveTo(side * 230, 120 + wake, side * 320, 108);
        ctx.stroke();
      }
    } else if (mode === 'land') {
      // A folded kart: a wedge body, four paper wheels and a spoiler.
      facet(ctx, [[-200, 60], [200, 60], [150, -40], [-150, -40]], {
        fill: '#fdf7e8', ink: INK, width: 4, lit: '#ffffff', dim: '#e3d5b5', shadow: 12,
      });
      facet(ctx, [[-150, -40], [150, -40], [96, -96], [-96, -96]], {
        fill: ACCENT, ink: 'rgba(35,39,51,0.4)', width: 3, lit: '#ff9a6c', dim: '#c4471c',
      });
      facet(ctx, [[-210, -96], [210, -96], [180, -128], [-180, -128]], {
        fill: '#efe2c6', ink: INK, width: 3, lit: '#fff8ea', dim: '#cdbd9a',
      });
      for (const [wx, wy, r] of [[-160, 66, 34], [160, 66, 34], [-160, 8, 26], [160, 8, 26]]) {
        const spin = this.time * 16;
        const pts = [];
        for (let i = 0; i < 8; i += 1) {
          const a = (i / 8) * Math.PI * 2 + spin;
          pts.push([wx + Math.cos(a) * r, wy + Math.sin(a) * r * 0.9]);
        }
        facet(ctx, pts, { fill: '#f4ecd8', ink: INK, width: 3, lit: '#ffffff', dim: '#d6c8a8' });
        facet(ctx, [[wx - r * 0.3, wy], [wx, wy - r * 0.3], [wx + r * 0.3, wy], [wx, wy + r * 0.3]], {
          fill: '#c9bda2', ink: 'rgba(35,39,51,0.3)', width: 1.6,
        });
      }
      creaseLine(ctx, 0, -126, 0, 62, { alpha: 0.45, width: 1.6 });
    }
    ctx.restore();
  }

  drawParticles() {
    const { ctx } = this;
    for (const p of this.particles) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin + (1 - p.life) * 5);
      ctx.globalAlpha = clamp(p.life * 1.4, 0, 1);
      facet(ctx, [[0, -p.size], [p.size, p.size * 0.8], [-p.size, p.size * 0.8]], {
        fill: p.color, ink: null,
      });
      ctx.restore();
    }
  }

  drawSparkles() {
    const { ctx } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of this.sparks) {
      ctx.globalAlpha = clamp(s.life * 2, 0, 1);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawVignette() {
    const { ctx, w, h } = this;
    const g = ctx.createRadialGradient(w / 2, h * 0.55, Math.min(w, h) * 0.3, w / 2, h * 0.55, Math.max(w, h) * 0.78);
    g.addColorStop(0, 'rgba(20,18,26,0)');
    g.addColorStop(1, 'rgba(20,18,26,0.32)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    paperGrain(ctx, 0, 0, w, h, 0.25);
  }

  /* ── HUD ───────────────────────────────────────────────────────────────── */

  drawHud() {
    const { ctx, w, h } = this;
    const run = this.run;
    const u = clamp(Math.min(w, h) / 900, 0.66, 1.5);
    const pad = 18 * u;

    /* score, top left */
    panel(ctx, pad, pad, 190 * u, 84 * u, { fill: 'rgba(253,249,240,0.94)', ink: 'rgba(37,42,54,0.5)', radius: 16 * u, shadowY: 5 * u });
    ctx.textAlign = 'left';
    ctx.fillStyle = ACCENT;
    ctx.font = `800 ${11 * u}px ${FONT}`;
    ctx.fillText('SCORE', pad + 16 * u, pad + 26 * u);
    ctx.fillStyle = INK;
    ctx.font = `800 ${38 * u}px ${FONT}`;
    ctx.fillText(String(run.score), pad + 16 * u, pad + 66 * u);
    if (run.combo > 1) {
      ctx.fillStyle = '#3f6fb5';
      ctx.font = `800 ${12 * u}px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(`×${run.combo}`, pad + 174 * u, pad + 66 * u);
      ctx.textAlign = 'left';
    }

    /* gates + lives, top right */
    const gw = 168 * u;
    panel(ctx, w - pad - gw, pad, gw, 84 * u, { fill: 'rgba(253,249,240,0.94)', ink: 'rgba(37,42,54,0.5)', radius: 16 * u, shadowY: 5 * u });
    ctx.textAlign = 'right';
    ctx.fillStyle = '#3f6fb5';
    ctx.font = `800 ${11 * u}px ${FONT}`;
    ctx.fillText('GATES', w - pad - 16 * u, pad + 26 * u);
    ctx.fillStyle = INK;
    ctx.font = `800 ${34 * u}px ${FONT}`;
    ctx.fillText(String(run.ringsPassed), w - pad - 16 * u, pad + 62 * u);
    // Lives: folded paper darts, lit while they last.
    for (let i = 0; i < FLIGHT.lives; i += 1) {
      const alive = i < run.lives;
      const x = w - pad - gw + 26 * u + i * 24 * u;
      const y = pad + 68 * u;
      facet(ctx, [[x, y - 9 * u], [x + 10 * u, y + 6 * u], [x - 10 * u, y + 6 * u]], {
        fill: alive ? ACCENT : 'rgba(37,42,54,0.16)',
        ink: alive ? 'rgba(37,42,54,0.35)' : null,
        width: 1,
        lit: alive ? '#ff9a6c' : null,
        dim: alive ? '#c4471c' : null,
      });
    }

    /* pause, under the score card: the gates card and the course ribbon
       already own the right edge on narrow screens. */
    this.pauseRect = { x: pad, y: pad + 92 * u, w: 34 * u, h: 34 * u };
    panel(ctx, this.pauseRect.x, this.pauseRect.y, 34 * u, 34 * u, { fill: 'rgba(253,249,240,0.9)', ink: 'rgba(37,42,54,0.55)', radius: 10 * u, shadowY: 3 * u });
    ctx.fillStyle = INK;
    ctx.fillRect(this.pauseRect.x + 11 * u, this.pauseRect.y + 10 * u, 4 * u, 14 * u);
    ctx.fillRect(this.pauseRect.x + 20 * u, this.pauseRect.y + 10 * u, 4 * u, 14 * u);

    /* course ribbon, right edge: where the gates are and where you are */
    this.drawCourseRibbon(w - pad - 44 * u, pad + 96 * u, 32 * u, Math.min(h * 0.3, 230 * u), u);

    /* sector strip, top centre */
    const sector = run.sector();
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(37,42,54,0.75)';
    ctx.font = `800 ${12 * u}px ${FONT}`;
    ctx.fillText(`SECTOR ${sector.index + 1} · ${sector.name.toUpperCase()}`, w / 2, pad + 20 * u);
    // Gate progress through the current gate: the ring fills as you approach.
    const pw = 190 * u;
    const prog = run.gateProgress();
    ctx.fillStyle = 'rgba(37,42,54,0.18)';
    ctx.beginPath();
    ctx.roundRect(w / 2 - pw / 2, pad + 30 * u, pw, 8 * u, 4 * u);
    ctx.fill();
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.roundRect(w / 2 - pw / 2, pad + 30 * u, Math.max(6 * u, pw * prog), 8 * u, 4 * u);
    ctx.fill();
    // Ten gate pips for the sector.
    for (let i = 0; i < GATES_PER_SECTOR; i += 1) {
      const done = i < run.ringsPassed % GATES_PER_SECTOR;
      const x = w / 2 - pw / 2 + (i / (GATES_PER_SECTOR - 1)) * pw;
      ctx.fillStyle = done ? '#3f6fb5' : 'rgba(37,42,54,0.2)';
      ctx.beginPath();
      ctx.arc(x, pad + 52 * u, 2.6 * u, 0, Math.PI * 2);
      ctx.fill();
    }

    /* speedometer, bottom left */
    this.drawSpeedo(pad + 62 * u, h - pad - 62 * u, 54 * u, u);

    /* boost meter, beside the speedo so neither sits on the other */
    const bw = 132 * u;
    const bx = pad + 132 * u;
    const by = h - pad - 18 * u;
    ctx.fillStyle = 'rgba(37,42,54,0.16)';
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 10 * u, 5 * u);
    ctx.fill();
    const boostLeft = clamp((run.boostUntil - run.t) / 1.9, 0, 1);
    if (boostLeft > 0) {
      const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      g.addColorStop(0, GOLD);
      g.addColorStop(1, ACCENT);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw * boostLeft, 10 * u, 5 * u);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(37,42,54,0.6)';
    ctx.font = `800 ${9 * u}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('BOOST', bx, by - 6 * u);

    /* fold card, bottom right */
    const form = run.currentForm();
    const fw = 196 * u;
    const fh = 74 * u;
    const fx = w - pad - fw;
    const fy = h - pad - fh;
    panel(ctx, fx, fy, fw, fh, { fill: 'rgba(37,42,54,0.86)', ink: 'rgba(253,249,240,0.35)', radius: 16 * u, shadowY: 4 * u });
    const cool = clamp((run.t - run.foldAt) / 1.1, 0, 1);
    ctx.textAlign = 'left';
    ctx.fillStyle = GOLD;
    ctx.font = `800 ${10 * u}px ${FONT}`;
    ctx.fillText('FOLD · B', fx + 16 * u, fy + 22 * u);
    ctx.fillStyle = '#fdf9f0';
    ctx.font = `800 ${17 * u}px ${FONT}`;
    ctx.fillText(form.label.toUpperCase(), fx + 16 * u, fy + 43 * u);
    ctx.fillStyle = 'rgba(253,249,240,0.62)';
    ctx.font = `600 ${10 * u}px ${FONT}`;
    ctx.fillText(form.blurb, fx + 16 * u, fy + 60 * u);
    // Surface strip: the run changes element at sector boundaries, and this is
    // where the player can see it without looking away from the gates.
    const mode = MODES[run.mode] || MODES.air;
    panel(ctx, fx, fy - 40 * u, fw, 32 * u, { fill: 'rgba(37,42,54,0.78)', ink: 'rgba(253,249,240,0.28)', radius: 10 * u, shadowY: 2 * u });
    ctx.textAlign = 'left';
    ctx.fillStyle = GOLD;
    ctx.font = `800 ${9 * u}px ${FONT}`;
    ctx.fillText('SURFACE', fx + 12 * u, fy - 26 * u);
    ctx.fillStyle = '#fdf9f0';
    ctx.font = `800 ${11 * u}px ${FONT}`;
    ctx.fillText(`${mode.label.toUpperCase()} · ${mode.blurb.toUpperCase()}`, fx + 12 * u, fy - 14 * u);

    // Item slots: what you are carrying from the boxes.
    const slots = FLIGHT.itemSlots;
    const sw = 40 * u;
    for (let i = 0; i < slots; i += 1) {
      const id = run.inventory[i];
      const x = w / 2 - (slots * (sw + 8 * u)) / 2 + i * (sw + 8 * u);
      const y = h - pad - 48 * u;
      panel(ctx, x, y, sw, sw, {
        fill: id ? 'rgba(37,42,54,0.9)' : 'rgba(37,42,54,0.35)',
        ink: id ? PICKUPS[id]?.color || GOLD : 'rgba(253,249,240,0.2)',
        radius: 10 * u,
        shadowY: 3 * u,
      });
      ctx.textAlign = 'center';
      if (id === 'stapler') {
        ctx.strokeStyle = '#ff9a6c';
        ctx.lineWidth = 2.4 * u;
        ctx.strokeRect(x + 12 * u, y + 15 * u, 16 * u, 9 * u);
        ctx.beginPath();
        ctx.moveTo(x + 15 * u, y + 24 * u);
        ctx.lineTo(x + 15 * u, y + 30 * u);
        ctx.stroke();
      } else if (id === 'clip') {
        ctx.strokeStyle = '#a8c4ec';
        ctx.lineWidth = 2 * u;
        ctx.beginPath();
        ctx.ellipse(x + sw / 2, y + sw / 2, 6 * u, 10 * u, 0.3, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(253,249,240,0.3)';
        ctx.font = `800 ${11 * u}px ${FONT}`;
        ctx.fillText('—', x + sw / 2, y + sw * 0.62);
      }
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(37,42,54,0.6)';
    ctx.font = `800 ${8.5 * u}px ${FONT}`;
    ctx.fillText('E · USE', w / 2, h - pad - 63 * u);

    // Cooldown ring.
    const cxr = fx + fw - 26 * u;
    const cyr = fy + fh / 2;
    ctx.strokeStyle = 'rgba(253,249,240,0.2)';
    ctx.lineWidth = 3 * u;
    ctx.beginPath();
    ctx.arc(cxr, cyr, 13 * u, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = cool >= 1 ? GOLD : 'rgba(253,249,240,0.75)';
    ctx.beginPath();
    ctx.arc(cxr, cyr, 13 * u, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cool);
    ctx.stroke();

    /* toast for pads and boxes */
    if (this.toast.until > this.time) {
      const k = clamp((this.toast.until - this.time) / 0.4, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.fillStyle = this.toast.color;
      ctx.font = `800 ${16 * u}px ${FONT}`;
      ctx.fillText(this.toast.text, w / 2, h * 0.72);
      ctx.restore();
    }
  }

  /**
   * A vertical slice of the course: the plane at the bottom, gates above it,
   * pads and boxes as small ticks. This is the navigation instrument — it says
   * which way the next gate is before the gate is on screen.
   */
  drawCourseRibbon(x, y, w2, h2, u) {
    const { ctx } = this;
    const run = this.run;
    panel(ctx, x, y, w2, h2, { fill: 'rgba(37,42,54,0.72)', ink: 'rgba(253,249,240,0.28)', radius: 12 * u, shadowY: 3 * u });
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w2, h2, 12 * u);
    ctx.clip();

    // Range shown: about five gates ahead.
    const span = FLIGHT.spacing * 5;
    const midX = x + w2 / 2;
    const planeY = y + h2 - 16 * u;
    ctx.strokeStyle = 'rgba(253,249,240,0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(midX, y + 8 * u);
    ctx.lineTo(midX, planeY);
    ctx.stroke();

    for (const ring of run.rings) {
      const k = ring.z / span;
      if (ring.z < -4 || k > 1) continue;
      const ry = planeY - k * (h2 - 24 * u);
      const rx = midX + clamp((ring.x - run.plane.x) / FLIGHT.trackHalf, -1, 1) * (w2 * 0.3);
      const next = run.nextRing() === ring;
      ctx.fillStyle = ring.passed ? 'rgba(253,249,240,0.2)' : next ? ACCENT : 'rgba(253,249,240,0.8)';
      ctx.beginPath();
      ctx.arc(rx, ry, (next ? 4.4 : 2.8) * u, 0, Math.PI * 2);
      ctx.fill();
      if (next) {
        ctx.strokeStyle = withAlpha(ACCENT, 0.5);
        ctx.lineWidth = 2 * u;
        ctx.beginPath();
        ctx.arc(rx, ry, 8 * u, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    for (const pad of run.pads) {
      const k = pad.z / span;
      if (pad.z < 0 || k > 1) continue;
      const ry = planeY - k * (h2 - 24 * u);
      const rx = midX + clamp((pad.x - run.plane.x) / FLIGHT.trackHalf, -1, 1) * (w2 * 0.3);
      ctx.fillStyle = GOLD;
      ctx.fillRect(rx - 3 * u, ry - 1.2 * u, 6 * u, 2.4 * u);
    }
    for (const box of run.boxes) {
      const k = box.z / span;
      if (box.z < 0 || k > 1) continue;
      const ry = planeY - k * (h2 - 24 * u);
      const rx = midX + clamp((box.x - run.plane.x) / FLIGHT.trackHalf, -1, 1) * (w2 * 0.3);
      ctx.fillStyle = '#9fc4f0';
      ctx.fillRect(rx - 2.4 * u, ry - 2.4 * u, 4.8 * u, 4.8 * u);
    }

    // The plane, as a dart at the bottom.
    facet(ctx, [[midX, planeY - 9 * u], [midX + 7 * u, planeY + 5 * u], [midX, planeY + 2 * u], [midX - 7 * u, planeY + 5 * u]], {
      fill: PAPER, ink: 'rgba(37,42,54,0.4)', width: 1,
    });
    ctx.restore();
    ctx.fillStyle = 'rgba(253,249,240,0.55)';
    ctx.font = `800 ${8 * u}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('COURSE', x + w2 / 2, y + 12 * u);
  }

  drawSpeedo(cx, cy, r, u) {
    const { ctx } = this;
    const run = this.run;
    const max = FLIGHT.maxSpeed * 1.35;
    const k = clamp(run.speed / max, 0, 1);
    panel(ctx, cx - r - 8 * u, cy - r - 8 * u, r * 2 + 16 * u, r * 2 + 16 * u, { fill: 'rgba(253,249,240,0.9)', ink: 'rgba(37,42,54,0.45)', radius: 18 * u, shadowY: 4 * u });
    // Dial arc.
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(37,42,54,0.14)';
    ctx.lineWidth = 8 * u;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.8, Math.PI * 0.78, Math.PI * 2.22);
    ctx.stroke();
    ctx.strokeStyle = run.boosting ? GOLD : ACCENT;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.8, Math.PI * 0.78, Math.PI * 0.78 + (Math.PI * 1.44) * k);
    ctx.stroke();
    // Ticks.
    for (let i = 0; i <= 6; i += 1) {
      const a = Math.PI * 0.78 + (Math.PI * 1.44) * (i / 6);
      ctx.strokeStyle = 'rgba(37,42,54,0.28)';
      ctx.lineWidth = 1.2 * u;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 0.66, cy + Math.sin(a) * r * 0.66);
      ctx.lineTo(cx + Math.cos(a) * r * 0.56, cy + Math.sin(a) * r * 0.56);
      ctx.stroke();
    }
    // Needle.
    const a = Math.PI * 0.78 + (Math.PI * 1.44) * k;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.6 * u;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(a) * 6 * u, cy - Math.sin(a) * 6 * u);
    ctx.lineTo(cx + Math.cos(a) * r * 0.6, cy + Math.sin(a) * r * 0.6);
    ctx.stroke();
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.4 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = `800 ${19 * u}px ${FONT}`;
    ctx.fillText(String(Math.round(run.speed * 3.6)), cx, cy + r * 0.42);
    ctx.fillStyle = 'rgba(37,42,54,0.55)';
    ctx.font = `800 ${8 * u}px ${FONT}`;
    ctx.fillText('KM/H', cx, cy + r * 0.62);
  }

  drawBanner() {
    if (this.banner.until <= this.time) return;
    const { ctx, w, h } = this;
    const u = clamp(Math.min(w, h) / 900, 0.66, 1.5);
    const left = this.banner.until - this.time;
    const k = clamp(Math.min(left, 3 - left) * 2.2, 0, 1);
    ctx.save();
    ctx.globalAlpha = k;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(253,249,240,0.92)';
    const tw = Math.min(w * 0.8, 620 * u);
    ctx.beginPath();
    ctx.roundRect(w / 2 - tw / 2, h * 0.2, tw, 78 * u, 18 * u);
    ctx.fill();
    ctx.fillStyle = ACCENT;
    ctx.font = `800 ${27 * u}px ${FONT}`;
    ctx.fillText(this.banner.text, w / 2, h * 0.2 + 40 * u);
    ctx.fillStyle = 'rgba(37,42,54,0.6)';
    ctx.font = `700 ${11 * u}px ${FONT}`;
    ctx.fillText(this.banner.sub, w / 2, h * 0.2 + 61 * u);
    ctx.restore();
  }

  drawCountdown() {
    const { ctx, w, h } = this;
    if (this.run.state === 'countdown') {
      const n = Math.max(1, Math.ceil(this.run.countdownLeft));
      const frac = this.run.countdownLeft % 1;
      const scale = 1 + (1 - frac) * 0.18;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.translate(w / 2, h * 0.36);
      ctx.scale(scale, scale);
      ctx.fillStyle = 'rgba(253,249,240,0.96)';
      ctx.strokeStyle = 'rgba(37,42,54,0.3)';
      ctx.lineWidth = 5;
      ctx.font = `800 ${Math.min(w, h) * 0.15}px ${FONT}`;
      ctx.strokeText(String(n), 0, Math.min(w, h) * 0.05);
      ctx.fillText(String(n), 0, Math.min(w, h) * 0.05);
      ctx.restore();
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(253,249,240,0.9)';
      ctx.font = `800 ${Math.min(w, h) * 0.025}px ${FONT}`;
      ctx.fillText('TILT TO BANK · SWING TO BOOST', w / 2, h * 0.78);
      ctx.restore();
      return;
    }
    if (this.comboPop.until > this.time) {
      const k = clamp((this.comboPop.until - this.time) / 0.5, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.fillStyle = GOLD;
      ctx.strokeStyle = 'rgba(37,42,54,0.4)';
      ctx.lineWidth = 5;
      ctx.font = `800 ${Math.min(w, h) * 0.07}px ${FONT}`;
      ctx.strokeText(`COMBO ×${this.comboPop.value}`, w / 2, h * 0.34);
      ctx.fillText(`COMBO ×${this.comboPop.value}`, w / 2, h * 0.34);
      ctx.restore();
    }
  }

  drawFlash() {
    if (this.flash <= 0) return;
    const { ctx, w, h } = this;
    ctx.save();
    ctx.globalAlpha = this.flash * 0.8;
    ctx.fillStyle = '#fff6df';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  setPaused(on) {
    this.paused = Boolean(on);
    if (!this.paused) this.lastFrame = performance.now();
  }

  /** The phone's second screen: score, gates and lives at a glance. */
  hud() {
    const run = this.run;
    return {
      game: 'flight',
      big: String(run.score),
      small: `${run.ringsPassed} gates`,
      detail: `${run.sector().name} · ${run.lives} ${run.lives === 1 ? 'life' : 'lives'}`,
      progress: run.gateProgress ? run.gateProgress() : 0,
      combo: run.combo,
      lives: run.lives,
      mode: run.mode,
      items: [...run.inventory],
      bumps: run.bumps,
      live: this.phoneLive(),
    };
  }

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
