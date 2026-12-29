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
import { FlightRun, FLIGHT, SECTORS, PICKUPS, GATES_PER_SECTOR, MODES, MORPH_HANDOFF } from '/AhadHashmani/shared/flight.js';
import { MotionReader } from '/AhadHashmani/shared/motion.js';
import { deathQuip } from '/AhadHashmani/shared/quips.js';
import { Floaters } from './juice.js';
import { drawAvatar, actionPose } from './avatar.js';
import { Hinge } from './paper-motion.js';
import { FoldFx } from './fold/fx.js';
import { PaperGrade } from './fold/forge.js';
import { drawRidge, ridgeHeights } from './fold/terrain.js';
import {
  facet, shade, mix, withAlpha, glow, panel, chevron, creaseLine,
} from './paper.js';

const INK = '#252a36';
const PAPER = '#fbf6e8';
const ACCENT = '#f1652f';
const GOLD = '#ffc65c';
const BLUE = '#3f6fb5';
const FONT = '"Baloo 2", ui-rounded, "Segoe UI", system-ui, sans-serif';

function wrapText(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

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
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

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
    // The paper effects and the horizon's new noise ridge.
    this.fold = new FoldFx({ seed: 29, limit: 600 });
    this.gradeFx = new PaperGrade({ seed: 31, grain: 0.12, vignette: 0.16, leak: 0.05 });
    this.skyRidge = ridgeHeights({ count: 96, seed: 12, frequency: 1.4, bias: 0.5, amplitude: 0.32 });
    this.morphShards = [];
    this.thrust = [];
    this.spray = [];
    this.fxClock = 0;
    this.itemPulse = 0;
    // Chase rig state. The camera is sprung against the hull instead of
    // bolted to it: position, height and roll all lag by a few frames, and the
    // fold briefly orbits to a three-quarter view. Adapted from Contril's
    // damped chase camera (src/camera/chaseCamera.ts) and tidewater's
    // velocity-led camera feel.
    this.camRoll = 0;
    this.camX = 0;
    this.camVX = 0;
    this.camY = 0;
    this.camVY = 0;
    this.camOrbit = 0;
    this.camZoom = 1;
    this.craftOffset = 0;
    this.foldCue = { text: '', sub: '', until: 0 };
    this.touchdown = null;
    this.wakeKick = 0;
    this.wakeTrail = [];
    // The airframe's bank is a paper hinge with a little follow-through, not a
    // raw copy of the input roll.
    this.planeHinge = new Hinge({ rest: 0, stiffness: 190, length: 0.34, damping: 0.68, limit: 1.2 });
    this.whiskers = 0;
    this.banner = { text: '', sub: '', until: 0 };
    this.comboPop = { value: 0, until: 0 };
    this.toast = { text: '', color: ACCENT, until: 0 };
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
      else if (k === 'f') { e.preventDefault(); this.cycleForm(); }
      else if (k === 'e') { e.preventDefault(); this.useItem(); }
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (['arrowleft', 'a', 'arrowright', 'd'].includes(k)) this.mouseTilt = 0;
      if (k === 'arrowleft' || k === 'a') this.keys.left = false;
      else if (k === 'arrowright' || k === 'd') this.keys.right = false;
    };
    // Touch steers while held. Release to centre instead of keeping the
    // last synthetic mouse position, which used to send the plane off-course.
    this.previousTouchAction = this.canvas.style.touchAction;
    this.canvas.style.touchAction = 'none';
    this.releaseTouch = (e) => {
      if (e.pointerType === 'touch' && e.isPrimary) this.mouseTilt = 0;
    };
    this.onPointerMove = (e) => {
      if (!e.isPrimary || e.target !== this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseTilt = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    };
    this.onPointerDown = (e) => {
      if (!e.isPrimary || e.target !== this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const p = this.pauseRect;
      if (p && px >= p.x - 4 && px <= p.x + p.w + 4 && py >= p.y - 4 && py <= p.y + p.h + 4) {
        window.dispatchEvent(new Event('paper:pause'));
        return;
      }
      if (e.pointerType === 'touch') this.canvas.setPointerCapture(e.pointerId);
      this.onPointerMove(e);
      this.boost();
    };
    this.onResize = () => this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('lostpointercapture', this.releaseTouch);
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
      else if (cmd.type === 'button' && cmd.button === 'B') this.cycleForm();
      else if (cmd.type === 'swing') this.boost();
      else if (cmd.type === 'fold') this.cycleForm();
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
  cycleForm() {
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

  /** The fixed screen scale of the craft art. */
  craftScale() {
    return Math.min(this.w, this.h) / (this.w < 520 ? 760 : 940);
  }

  /** Where the hull sits on screen after the spring chase. The fold orbit moves
   *  the world around the craft, not the craft itself, so the three-quarter
   *  beat cannot push the hull off the edge in portrait. */
  craftScreenX() {
    return this.w / 2 + ((this.run.plane.x - this.camX) * this.f) / 7.5;
  }

  /** One shared projection: metres and a depth, in and out as screen pixels. */
  project(x, y, z) {
    const d = z + 7.5;
    if (d < 0.6) return null;
    const s = this.f / d;
    // The camera trails the hull laterally and vertically. That small lag is
    // what lets the bow swing inside the frame through a turn; a projection
    // pinned to plane.x made every corner look like the world rotated instead.
    return {
      x: this.w / 2 + (x - (this.camX + this.camOrbit)) * s,
      y: this.horizon - (y - this.camY) * s,
      s,
      d,
    };
  }

  /* ── events ────────────────────────────────────────────────────────────── */

  handleEvent(e) {
    if (e.type === 'ring') {
      this.burst(e.ring, e.boosting);
      // A hoop that folds shut behind the plane gets a full crease burst, not
      // just the old particle spray.
      const gate = this.project(e.ring.x, e.ring.y, Math.max(e.ring.z, 0.1));
      if (gate) {
        this.fold.burst(e.boosting ? 'creaseBoom' : 'starPop', gate.x, gate.y, {
          scale: clamp(gate.s * 0.9, 0.7, 2.4), amount: e.boosting ? 1.25 : 0.8,
        });
        this.gradeFx.punch({
          flash: e.boosting ? 0.2 : 0.08,
          streaks: e.boosting ? 0.9 : 0.35,
          ink: 0.14,
          registration: e.boosting ? 0.5 : 0.2,
        });
      }
      // A gate you only just fit through is the best moment in the game, so it
      // gets its own name and its own noise.
      const mouth = this.run.mode === 'water'
        ? this.run.gateMouth()
        : FLIGHT.ringRadius * this.run.currentForm().mouth;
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
      if (e.skim === 2) {
        this.wakeKick = 1;
        this.toast = { text: 'DOUBLE SKIM · BOOST!', color: GOLD, until: this.time + FLIGHT.skimBoost };
        this.sound('boost');
      }
      this.feedback(e.boosting || e.skim === 2 ? 'perfect' : 'hit');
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
      const pp = this.project(e.pad.x, e.pad.y ?? 0, Math.max(e.pad.z, 0.4));
      if (pp) this.fold.burst('starPop', pp.x, pp.y, { scale: 1, amount: 1, tint: GOLD });
    } else if (e.type === 'box') {
      this.sound('box');
      const info = PICKUPS[e.reward] || PICKUPS.points;
      this.toast = { text: `${info.label.toUpperCase()} · ${info.blurb}`, color: BLUE, until: this.time + 1.5 };
      this.sparkBurst(e.box, BLUE, 22);
      this.flash = Math.max(this.flash, 0.2);
      const bp = this.project(e.box.x, e.box.y ?? 1, Math.max(e.box.z, 0.4));
      if (bp) this.fold.burst('starPop', bp.x, bp.y, { scale: 1.1, amount: 1.1, tint: GOLD });
    } else if (e.type === 'morph') {
      this.sound('morph');
      this.shake = Math.max(this.shake, 8);
      this.flash = Math.max(this.flash, 0.22);
      const label = MODES[e.to]?.label || 'Fold';
      // A small cue beside the HUD, not a card over the middle of the fold.
      this.foldCue = {
        text: `FOLDING TO ${label.toUpperCase()}`,
        sub: MODES[e.from].label.toUpperCase() + ' → ' + label.toUpperCase(),
        until: this.time + 1.5,
      };
      this.touchdown = { from: e.from, to: e.to, done: false };
      // A small crease burst, not a wall of paper: the fold itself has to read.
      this.fold.burst('tornado', this.w / 2, this.h * 0.58, { scale: 0.9, amount: 0.3 });
      this.gradeFx.punch({ flash: 0.16, streaks: 0.52, registration: 0.45 });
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
        this.fold.burst('inkSplat', p.x, p.y, { scale: 0.8, amount: 0.8, tint: '#2a2b3d' });
        this.fold.burst('dust', p.x, p.y, { scale: 0.9 });
        this.gradeFx.punch({ flash: 0.12, color: '#f2d7c6', ink: 0.45, registration: 0.3 });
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
      this.fold.burst('confetti', this.w / 2, this.h * 0.16, { amount: 2.4, scale: 1.3 });
      this.fold.burst('paperFirework', this.w * 0.34, this.h * 0.26, { amount: 1.2 });
      this.fold.burst('paperFirework', this.w * 0.7, this.h * 0.22, { amount: 1.2 });
      this.gradeFx.punch({ flash: 0.32, color: '#ffeccb', streaks: 1, ink: 0.3, registration: 0.6 });
      // A run with no sheets left is a death too, not just a score screen.
      const quip = deathQuip();
      this.toast = { text: quip, color: ACCENT, until: this.time + 3.2 };
      this.socket?.emit('feedback', { type: 'death', quip, victim: 'You', killer: null, multi: 0, target: 0 });
    }
  }

  /** The frame the hull touches the water: splash, first wake and handoff. */
  triggerTouchdown() {
    if (!this.touchdown) return;
    this.touchdown.done = true;
    this.wakeKick = 1;
    // The handoff cue replaces the fold cue; showing both at once reads like
    // two different events are happening on the same frame.
    this.foldCue.until = 0;
    const x = this.craftScreenX();
    const y = this.h * 0.63 + 62;
    if (this.touchdown.to === 'water') {
      this.sound('splash');
      this.shake = Math.max(this.shake, 7);
      this.flash = Math.max(this.flash, 0.14);
      for (let i = 0; i < 34; i += 1) {
        const a = Math.random() * Math.PI * 2;
        const spread = 120 + Math.random() * 260;
        // Throw the droplets out past the hull, not under it. The hull is
        // opaque and drawn after the spray; an inboard splash is invisible.
        const dist = 170 + Math.random() * 140;
        this.spray.push({
          x: x + Math.cos(a) * dist,
          y: y - 6 + Math.sin(a) * 26,
          vx: Math.cos(a) * spread,
          vy: -60 - Math.random() * 210,
          life: 0.38 + Math.random() * 0.45,
          max: 0.83,
          size: 3 + Math.random() * 8,
        });
      }
      this.fold.burst('confetti', x, y - 20, { scale: 0.9, amount: 0.8, tint: '#dff6ff' });
      this.toast.until = 0;
    } else {
      this.shake = Math.max(this.shake, 4);
      this.toast = { text: `${MODES[this.touchdown.to]?.label.toUpperCase() || 'FOLD'} READY`, color: GOLD, until: this.time + 1.1 };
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
    } else if (kind === 'splash') {
      sweep('sine', 220, 70, 0.32, 0.14);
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

    this.planeHinge.step(this.run.plane.roll, dt);
    this.skyMix = Math.min(1, this.skyMix + dt * 0.5);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    this.shake = Math.max(0, this.shake - dt * 26);

    // Spring chase rig, adapted from Contril's chaseCamera.ts: damp the
    // lateral/vertical follow and bias the roll target toward the velocity
    // heading. The fold adds a short three-quarter orbit that decays to zero.
    const foldP = clamp(this.run.morph, 0, 1);
    const threeQ = Math.sin(Math.PI * foldP);
    const plane = this.run.plane;
    this.camVX += ((plane.x - this.camX) * 25 - this.camVX * 8.6) * dt;
    this.camX += this.camVX * dt;
    this.camVY += ((plane.y * 0.8 - this.camY) * 18 - this.camVY * 7.4) * dt;
    this.camY += this.camVY * dt;
    this.camOrbit = damp(this.camOrbit, -0.72 * threeQ, 9, dt);
    this.camRoll = damp(this.camRoll, plane.roll * 0.055 + threeQ * 0.045, 7, dt);
    const zoomTarget = 1 + (this.run.boosting ? 0.016 : 0) + Math.min(0.012, this.run.speed / 12000) + threeQ * 0.055;
    this.camZoom = damp(this.camZoom, zoomTarget, 8, dt);
    this.wakeKick = Math.max(0, this.wakeKick - dt * 1.7);

    // Touchdown is a real instant inside the morph, not the start of the
    // event: the hull is fully pressed out of the sheet by this point. The
    // splash, first wake and control handoff all fire on the same frame.
    if (this.touchdown && !this.touchdown.done && this.run.morph >= MORPH_HANDOFF) {
      this.triggerTouchdown();
    }
    this.floaters.update(dt);
    this.fold.update(dt, { floor: this.h * 0.95, width: this.w, height: this.h });
    this.gradeFx.update(dt);
    this.gradeFx.streaks = Math.max(
      this.gradeFx.streaks,
      clamp((this.run.speed - 105) / 420, 0, 0.22) + (this.run.boosting ? 0.25 : 0),
    );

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

    // Engine plume and water spray: the craft's contact with its element. They
    // live in screen space behind the body, so a fold never leaves them
    // stranded in the old one.
    this.fxClock += dt;
    if (this.fxClock >= 0.024) {
      this.fxClock = 0;
      const px = this.w / 2;
      const py = this.h * 0.63;
      if (this.run.boosting) {
        for (let i = 0; i < 3; i += 1) {
          this.thrust.push({
            x: px + (Math.random() - 0.5) * 44,
            y: py + 48 + Math.random() * 16,
            vx: (Math.random() - 0.5) * 70,
            vy: 90 + Math.random() * 130,
            life: 0.24 + Math.random() * 0.24,
            max: 0.48,
            size: 5 + Math.random() * 9,
            color: i === 0 ? '#ffd166' : i === 1 ? '#ff8a3d' : '#e4572e',
          });
        }
      }
      if (this.run.mode === 'water' && this.run.speed > 40) {
        for (let i = 0; i < 2; i += 1) {
          this.spray.push({
            x: px + (Math.random() - 0.5) * 120,
            y: py + 62,
            vx: (Math.random() - 0.5) * 220,
            vy: -40 - Math.random() * 120,
            life: 0.34 + Math.random() * 0.32,
            max: 0.66,
            size: 3 + Math.random() * 7,
          });
        }
      } else if (this.run.mode === 'land' && this.run.speed > 40) {
        for (let i = 0; i < 2; i += 1) {
          this.spray.push({
            x: px + (Math.random() - 0.5) * 130,
            y: py + 70,
            vx: (Math.random() - 0.5) * 150,
            vy: -20 - Math.random() * 60,
            life: 0.28 + Math.random() * 0.24,
            max: 0.52,
            size: 4 + Math.random() * 8,
            dust: true,
          });
        }
      }
    }
    for (const f of this.thrust) {
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vx *= 0.94;
      f.life -= dt;
    }
    for (const s of this.spray) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.97;
      s.vy += 540 * dt;
      s.life -= dt;
    }
    this.thrust = this.thrust.filter((f) => f.life > 0).slice(-80);
    this.spray = this.spray.filter((s) => s.life > 0).slice(-60);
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

    // The camera banks and zooms with the run. `camRoll` and `camZoom` are
    // integrated in loop(), so their motion is frame-rate independent; the
    // old direct update here ran faster on a 144 Hz screen.
    if (Math.abs(this.camRoll) > 0.0005 || this.camZoom !== 1) {
      ctx.translate(w / 2, h * 0.55);
      ctx.rotate(this.camRoll);
      ctx.scale(this.camZoom, this.camZoom);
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
    // The hull and its engine spray share the sprung camera offset. The
    // gates and scenery already use project(); only the fixed-centre vehicle
    // helpers need the extra translation.
    this.craftOffset = this.craftScreenX() - w / 2;
    ctx.save();
    ctx.translate(this.craftOffset, 0);
    this.drawCraftFx();
    this.drawAircraft();
    ctx.restore();
    this.drawParticles();
    this.drawSparkles();
    this.floaters.draw(ctx);
    ctx.restore();

    this.fold.draw(ctx);
    // The Forge grade already lays the vignette and grain; a second pass made
    // the sky muddy and the HUD sit on two different grains.
    this.gradeFx.draw(ctx, w, h, { source: this.canvas });
    this.drawFlightHud();
    this.drawBanner();
    this.drawCountdown();
    this.drawFlightCinematic();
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

    // A third, much further range drawn from FastNoise-style ridges. It is
    // only a silhouette, but it gives the two hand-folded ranges something to
    // stand in front of, and it parallaxes slower than anything else.
    const farDrift = (this.run.travelled * 0.12) % w;
    for (const offset of [-farDrift, w - farDrift]) {
      drawRidge(ctx, { heights: this.skyRidge, shade: 0.04 }, {
        w, h, baseline: base + 1, height: h * 0.085, offset,
        fill: '#dbe7ea', ink: null, lineWidth: 1,
      });
    }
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

  /**
   * Water gates are two folded channel buoys, not a floating hoop. The pair
   * marks a clear gap; the active pair has an ink outline and the later gates
   * deliberately sit back. This replaces the air ring on the water leg while
   * keeping the exact same pass test in the rules.
   */
  drawWaterGate(ring) {
    const { ctx } = this;
    if (ring.z < 4.5) return;
    const next = this.run.nextRing() === ring;
    const passed = ring.passed && ring.hit;
    const missed = ring.passed && !ring.hit;
    const form = this.run.currentForm();
    // A channel, not a slalom pole: the hull itself must fit between the two
    // markers with visible water on both sides, even in the close chase view.
    const half = this.run.gateHalfWidth(form);
    const baseY = ring.y - 0.6;
    const left = this.project(ring.x - half, baseY, ring.z);
    const right = this.project(ring.x + half, baseY, ring.z);
    const centre = this.project(ring.x, baseY, ring.z);
    if (!left || !right || !centre || centre.s < 0.8) return;
    const alpha = passed ? 0.5 : missed ? 0.35 : next ? 1 : 0.58;
    const scale = clamp(centre.s * 0.6, 0.5, 2.4);
    const ink = next ? 'rgba(35,39,51,0.9)' : 'rgba(35,39,51,0.42)';
    // The buoys sit at the true projected gate, not at a screen-space floor.
    // gateHalfWidth() is 2.9x the hull's half-width in world units and the
    // scoring mouth is 1.9x, so the opening already contains the boat at the
    // gate's depth; the mother-of-pearl stripe is what makes that gap read at
    // 70 m. Widening the painted pair to the near-camera hull would flatten
    // the corridor and make every gate look the same distance away.
    const halfPx = half * centre.s;
    const leftMark = { ...left, x: centre.x - halfPx };
    const rightMark = { ...right, x: centre.x + halfPx };

    ctx.save();
    ctx.globalAlpha = alpha;
    // Two short foam streaks outside the pair make the gap read as a channel.
    if (!passed) {
      ctx.save();
      ctx.strokeStyle = next ? 'rgba(255,250,238,0.58)' : 'rgba(255,250,238,0.22)';
      ctx.lineWidth = Math.max(1, scale * 1.1);
      for (const p of [leftMark, rightMark]) {
        ctx.beginPath();
        ctx.moveTo(p.x + (p.x < centre.x ? -10 : 10) * scale, p.y + 4 * scale);
        ctx.quadraticCurveTo(p.x + (p.x < centre.x ? -18 : 18) * scale, p.y + 10 * scale, p.x + (p.x < centre.x ? -28 : 28) * scale, p.y + 7 * scale);
        ctx.stroke();
      }
      ctx.restore();
    }

    // The active pair carries a waterline stripe between its inside edges: a
    // low, feathered band lying on the water, not a line across the mouth. It
    // fades out before it reaches either buoy and never rises above the water,
    // so the opening still reads as an open channel from a distance and in a
    // turn. Later gates keep a plain pair and stay quiet.
    const buoyHalf = Math.max(10, 0.9 * centre.s);
    const buoyHigh = Math.max(20, 1.4 * centre.s);
    const innerLeft = leftMark.x + buoyHalf * 0.94;
    const innerRight = rightMark.x - buoyHalf * 0.94;
    if (next && innerRight - innerLeft > 6) {
      const waterY = (left.y + right.y) / 2 + buoyHigh * 0.02;
      const stripeH = Math.max(1.2, scale * 1.25);
      const stripe = ctx.createLinearGradient(innerLeft, 0, innerRight, 0);
      stripe.addColorStop(0, 'rgba(255,250,238,0)');
      stripe.addColorStop(0.14, 'rgba(255,250,238,0.3)');
      stripe.addColorStop(0.5, 'rgba(255,250,238,0.52)');
      stripe.addColorStop(0.86, 'rgba(255,250,238,0.3)');
      stripe.addColorStop(1, 'rgba(255,250,238,0)');
      ctx.fillStyle = stripe;
      ctx.fillRect(innerLeft, waterY - stripeH * 0.5, innerRight - innerLeft, stripeH);
      // A darker underside makes the band sit on the surface instead of
      // floating over it like a HUD rule.
      ctx.fillStyle = 'rgba(22,64,82,0.24)';
      ctx.fillRect(innerLeft, waterY + stripeH * 0.45, innerRight - innerLeft, Math.max(0.8, stripeH * 0.55));
      // Each tip spans the actual centre-pass window at this depth.
      const tip = FLIGHT.skimRadius * centre.s;
      for (let i = 0; i < 2; i++) {
        const y = waterY + tip * (.06 + i * .35);
        const x = centre.x;
        facet(ctx, [[x-tip,y], [x,y-tip*.24], [x+tip,y], [x+tip,y+tip*.2],
          [x,y-tip*.04], [x-tip,y+tip*.2]], {
          fill: this.run.skim ? GOLD : '#74fff9', ink: '#12556b', width: 1.5,
          lit: '#fffdf2', dim: this.run.skim ? '#e28c25' : '#1abebc',
        });
      }
      // Two short ticks mark the inside edge of each buoy without closing the
      // gap into a ring.
      ctx.strokeStyle = 'rgba(255,250,238,0.42)';
      ctx.lineWidth = Math.max(0.8, scale * 0.7);
      for (const x of [innerLeft, innerRight]) {
        ctx.beginPath();
        ctx.moveTo(x, waterY - stripeH * 1.5);
        ctx.lineTo(x, waterY + stripeH * 1.1);
        ctx.stroke();
      }
    }

    for (const [side, p] of [[-1, leftMark], [1, rightMark]]) {
      // At 80 m the marker is only a few screen pixels tall. Give it a
      // readable minimum and a tall fin; a channel buoy has to be visible
      // before you are close enough to see its folds.
      const hgt = Math.max(20, 1.4 * p.s);
      const hw = Math.max(10, 0.9 * p.s);
      // Reflection: a darker folded echo under each buoy.
      ctx.save();
      ctx.globalAlpha = alpha * 0.24;
      ctx.fillStyle = '#1c5069';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + hgt * 0.13, hw * 1.15, Math.max(1.5, hgt * 0.1), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Base raft, then the folded pyramid. The pair reads as channel markers.
      facet(ctx, [[p.x - hw, p.y], [p.x + hw, p.y], [p.x + hw * 0.82, p.y + hgt * 0.17], [p.x - hw * 0.82, p.y + hgt * 0.17]], {
        fill: next ? '#f3dcb4' : '#d6c6a8', ink, width: Math.max(1, scale * 0.9), lit: '#fff8e9', dim: '#c5ac82',
      });
      const body = next ? '#ff7a48' : '#d9c6a4';
      const bodyDim = next ? '#d9542c' : '#b8a582';
      facet(ctx, [[p.x - hw * 0.9, p.y], [p.x, p.y - hgt * 0.2], [p.x, p.y + hgt * 0.85], [p.x - hw * 0.58, p.y + hgt * 0.2]], {
        fill: next ? '#ff9a6b' : '#e4d3b4', ink, width: Math.max(0.9, scale * 0.65), lit: '#ffc09b', dim: bodyDim,
      });
      facet(ctx, [[p.x + hw * 0.9, p.y], [p.x, p.y - hgt * 0.2], [p.x, p.y + hgt * 0.85], [p.x + hw * 0.58, p.y + hgt * 0.2]], {
        fill: body, ink, width: Math.max(0.9, scale * 0.65), lit: '#ffac82', dim: bodyDim,
      });
      // A small folded cream cap, not a mast: the pair must read as low channel
      // buoys rather than two distant figures.
      facet(ctx, [[p.x - hw * 0.5, p.y - hgt * 0.18], [p.x, p.y - hgt * 0.5], [p.x + hw * 0.5, p.y - hgt * 0.18]], {
        fill: passed ? '#ffd79a' : next ? '#fff4dc' : '#cfc0a2',
        ink, width: Math.max(0.9, scale * 0.8), lit: '#fff9ec', dim: '#d8c6a4',
      });
      if (next) {
        ctx.strokeStyle = 'rgba(255,250,238,0.8)';
        ctx.lineWidth = Math.max(0.8, scale * 0.7);
        ctx.beginPath();
        ctx.moveTo(p.x - hw, p.y);
        ctx.lineTo(p.x, p.y + hgt * 0.17);
        ctx.lineTo(p.x + hw, p.y);
        ctx.stroke();
      }
    }

    if (next) {
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,250,238,0.7)';
      ctx.font = `800 ${Math.max(8, centre.s * 0.055)}px ${FONT}`;
      ctx.fillText(`${this.run.ringsPassed + 1}`, centre.x, centre.y + Math.max(19, scale * 16));
    }
    ctx.restore();
  }

  drawRing(ring) {
    const { ctx, w, h } = this;
    // A gate level with the camera fills the screen with paper; close enough to
    // fly through, it stops being drawn rather than ballooning over the HUD.
    if (ring.z < 4.5) return;
    if (this.run.mode === 'water') { this.drawWaterGate(ring); return; }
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

  /** Boost flame and the spray thrown up by a hull or wheels. */
  drawCraftFx() {
    const { ctx } = this;
    if (!this.thrust.length && !this.spray.length && !this.run.boosting) return;
    // A saturated, normal-alpha flame tongue off the tail while the boost is
    // lit. Additive blending washed out to a white cloud over the pale sky;
    // the ink edge keeps the orange reading against the clouds.
    if (this.run.boosting && this.run.mode !== 'water') {
      const tilt = this.planeHinge.angle || 0;
      const bob = Math.sin(this.time * 2.2) * 2.4;
      const bx = this.w / 2 + tilt * 90;
      const by = this.h * 0.63 + 46 + bob;
      const flick = 0.86 + Math.sin(this.time * 31) * 0.1 + Math.sin(this.time * 17.3) * 0.06;
      ctx.save();
      ctx.translate(bx, by);
      const flame = (w, len, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-w, 0);
        ctx.quadraticCurveTo(-w * 0.4, len * 0.42 * flick, 0, len * flick);
        ctx.quadraticCurveTo(w * 0.4, len * 0.42 * flick, w, 0);
        ctx.closePath();
        ctx.fill();
      };
      flame(26, 84, '#e4572e');
      ctx.strokeStyle = 'rgba(86, 32, 16, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      flame(16, 62, '#ff8a3d');
      flame(7, 38, '#ffd166');
      ctx.restore();
    }
    ctx.save();
    for (const f of this.thrust) {
      const k = Math.max(0, f.life / f.max);
      ctx.globalAlpha = k * 0.62;
      ctx.fillStyle = f.color;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y, f.size * (0.5 + k * 0.7), f.size * (0.9 + k * 0.9), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.save();
    for (const s of this.spray) {
      const k = Math.max(0, s.life / s.max);
      ctx.globalAlpha = k * (s.dust ? 0.4 : 0.7);
      ctx.fillStyle = s.dust ? '#d8c7a4' : '#e9fbff';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (0.4 + k * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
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
   * Layered paper banks, reeds and one small dock at the edge of the channel.
   * They are deliberately outside the centre third: near objects are here for
   * speed parallax and to make the bow's motion legible, not to crowd the gate.
   */
  drawWaterBanks(ctx, base, h, travel, night, storm) {
    const { w } = this;
    if (w < 260) return;
    const deep = night ? '#253b3f' : storm ? '#52695b' : '#7fa56f';
    const mid = night ? '#34504a' : storm ? '#698169' : '#a9c184';
    const light = night ? '#6f8b76' : storm ? '#90a27d' : '#d4dfaa';
    const edgeInk = night ? 'rgba(200,220,210,0.16)' : 'rgba(42,43,61,0.28)';
    const drift = Math.sin(travel * 0.16) * 2;

    // Far bank: three paper contours per side, each a little nearer and paler.
    for (const side of [-1, 1]) {
      const anchor = side < 0 ? 0 : w;
      for (let layer = 0; layer < 3; layer += 1) {
        const inset = w * (0.028 + layer * 0.022);
        const x = side < 0 ? inset : w - inset;
        const reach = w * (0.1 + layer * 0.018);
        const y = base + h * (0.12 + layer * 0.055) + drift;
        ctx.beginPath();
        ctx.moveTo(anchor, y - h * 0.02);
        ctx.lineTo(x + side * reach * 0.55, y - h * 0.008);
        ctx.lineTo(x + side * reach, y + h * 0.028);
        ctx.lineTo(anchor, y + h * 0.05);
        ctx.closePath();
        ctx.fillStyle = [deep, mid, light][layer];
        ctx.globalAlpha = 0.78 - layer * 0.12;
        ctx.fill();
        ctx.strokeStyle = edgeInk;
        ctx.lineWidth = 1;
        ctx.stroke();
        // A few folded roof/fold marks read as a village on the bank.
        if (layer === 2) {
          for (let i = 0; i < 3; i += 1) {
            const hx = anchor + side * w * (0.025 + i * 0.018);
            const hy = y + h * 0.016;
            facet(ctx, [[hx - 4, hy], [hx + 4, hy], [hx + 2.5, hy - 5], [hx - 3, hy - 5]], {
              fill: '#f5ead2', ink: 'rgba(42,43,61,0.3)', width: 0.8,
            });
          }
        }
      }
    }
    ctx.globalAlpha = 1;

    // Near left bank: a broad wedge that gives the foreground a fixed edge.
    const leftReach = w * (w < 620 ? 0.16 : 0.22);
    const bankGrad = ctx.createLinearGradient(0, h * 0.62, 0, h);
    bankGrad.addColorStop(0, mid);
    bankGrad.addColorStop(1, deep);
    ctx.beginPath();
    ctx.moveTo(-10, base + h * 0.2);
    ctx.quadraticCurveTo(leftReach * 0.72, h * 0.66, leftReach, h * 0.78);
    ctx.lineTo(leftReach * 0.88, h * 1.02);
    ctx.lineTo(-10, h * 1.02);
    ctx.closePath();
    ctx.fillStyle = bankGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.42)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Cut-paper contour on the bank.
    ctx.beginPath();
    ctx.moveTo(0, h * 0.72);
    ctx.quadraticCurveTo(leftReach * 0.48, h * 0.79, leftReach * 0.78, h * 0.86);
    ctx.strokeStyle = 'rgba(255,250,238,0.26)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Reeds along the near bank: flat blades, dark at the root and pale at the tip.
    for (let i = 0; i < 10; i += 1) {
      const rx = w * (0.018 + i * 0.014) + drift * 0.3;
      const ry = h * (0.79 + (i % 3) * 0.035);
      const rh = h * (0.06 + (i % 4) * 0.018);
      const lean = Math.sin(travel * 1.3 + i) * 2.4;
      facet(ctx, [[rx - 2.2, ry], [rx + 2.2, ry], [rx + lean + 0.8, ry - rh], [rx + lean - 1.4, ry - rh]], {
        fill: i % 3 === 0 ? light : mid, ink: 'rgba(35,39,51,0.28)', width: 0.7,
      });
    }

    // One low dock at the right edge, only where there is room for it. The
    // posts are fixed in screen space and the water flows past them.
    if (w >= 620) {
      const dx = w * 0.88;
      const dy = h * 0.81;
      const dw = w * 0.16;
      facet(ctx, [[dx, dy], [w + 10, dy - h * 0.025], [w + 10, dy + h * 0.032], [dx - 4, dy + h * 0.02]], {
        fill: '#d8bf96', ink: 'rgba(42,43,61,0.55)', width: 1.8, lit: '#f5e7c8', dim: '#ad9068', shadow: 5,
      });
      ctx.strokeStyle = 'rgba(42,43,61,0.34)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 5; i += 1) {
        const t = i / 5;
        ctx.beginPath();
        ctx.moveTo(lerp(dx, w, t), dy - 4 + t * 3);
        ctx.lineTo(lerp(dx, w, t) + 2, dy + h * 0.023 + t * 3);
        ctx.stroke();
      }
      for (const px of [dx + 4, dx + dw * 0.5, w - 8]) {
        ctx.strokeStyle = '#6d5a43';
        ctx.lineWidth = Math.max(2, w * 0.003);
        ctx.beginPath();
        ctx.moveTo(px, dy + h * 0.018);
        ctx.lineTo(px, dy + h * 0.09);
        ctx.stroke();
      }
      // A couple of barrels on the dock.
      for (let i = 0; i < 2; i += 1) {
        const bx = dx + dw * (0.28 + i * 0.2);
        const by = dy + h * 0.006;
        facet(ctx, [[bx - 5, by], [bx + 5, by], [bx + 4, by - 9], [bx - 4, by - 9]], {
          fill: i ? '#2c8f9e' : '#d46a41', ink: 'rgba(42,43,61,0.5)', width: 1,
        });
      }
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
      // Folded sailboats and scraps live at the edges of the channel. The
      // racing line down the middle stays clear, so a marker or a wake is
      // never read as scenery.
      for (let i = 0; i < 3; i += 1) {
        const edge = [0.045, 0.955, 0.84][i];
        const bx = edge * w + Math.sin(travel * 0.2 + i) * 8;
        const by = base + (0.13 + i * 0.11) * (h - base);
        const s = 4 + i * 2.2;
        facet(ctx, [[bx - s * 1.6, by], [bx + s * 1.6, by], [bx + s * 1.1, by + s * 0.6], [bx - s * 1.1, by + s * 0.6]], { fill: '#fdf6e6', ink: 'rgba(35,39,51,0.32)', width: 1, lit: '#ffffff', dim: '#e2d5b8' });
        facet(ctx, [[bx, by], [bx, by - s * 2.3], [bx + s * 1.2, by - s * 0.2]], { fill: '#fffaf0', ink: 'rgba(35,39,51,0.28)', width: 1, lit: '#ffffff', dim: '#e7dcc6' });
      }
      this.drawWaterBanks(ctx, base, h, travel, night, storm);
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
        let tagSize = Math.max(8, s * 0.4);
        ctx.font = `800 ${tagSize}px ${FONT}`;
        ctx.textAlign = 'center';
        const tag = pinned ? 'STAPLED' : clipped ? 'CLIPPED' : (r.name || `RIVAL ${i + 1}`);
        let tagWidth = ctx.measureText(tag).width;
        const maxTagWidth = Math.max(100, this.w * 0.62);
        if (tagWidth > maxTagWidth) {
          tagSize = Math.max(6, tagSize * (maxTagWidth / tagWidth));
          ctx.font = `800 ${tagSize}px ${FONT}`;
          tagWidth = ctx.measureText(tag).width;
        }
        ctx.fillText(tag, p.x, p.y - s * 1.9);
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

  /* ── HUD ───────────────────────────────────────────────────────────────── */

  /**
   * The aircraft itself. Seen from over the tail, so the wings, engines,
   * canopy and fin do the silhouette work. It is still folded paper, but it
   * reads as a jet first and a paper dart second.
   */
  drawAircraft() {
    const { ctx, w, h } = this;
    const plane = this.run.plane;
    // Portrait has far less horizontal room to establish the course, so the
    // hull is drawn a little larger there; the chase framing still leaves the
    // whole bow and both wake ribbons in shot.
    const s = this.craftScale();
    const bob = Math.sin(this.time * 2.4) * 2.4;
    const tilt = this.planeHinge.angle;

    // A soft shadow on the cloud deck below: it sells the altitude.
    ctx.save();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = '#4d6b78';
    ctx.filter = 'blur(12px)';
    ctx.beginPath();
    ctx.ellipse(w / 2 + tilt * 145, h * 0.88, 190 * s, 20 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.filter = 'none';
    ctx.restore();

    const transitioning = this.run.morph < 0.999 && this.run.modeFrom !== this.run.mode;
    if (transitioning) {
      this.drawMorphingCraft(s, bob, tilt);
    } else if (this.run.mode === 'air') {
      ctx.save();
      ctx.translate(w / 2, h * 0.63 + bob);
      ctx.rotate(tilt * 0.55);
      ctx.scale(s, s);
      this.drawPaperJet(ctx, 1);
      ctx.restore();
    } else {
      this.drawCraftModel(this.run.mode, s, bob, tilt);
    }

    // A dash pennant on the tail, tied to the airframe's roll.
    if (this.avatar && !transitioning && this.run.mode === 'air') {
      ctx.save();
      ctx.translate(w / 2 - 112 * s + bob * 0.25, h * 0.63 - 8 * s - 28 * s * Math.sin(plane.roll * 0.3));
      ctx.rotate(plane.roll * 0.32);
      facet(ctx, [[-12 * s, -10 * s], [12 * s, -10 * s], [12 * s, 8 * s], [0, 16 * s], [-12 * s, 8 * s]], {
        fill: '#fdf8ea', ink: 'rgba(35,39,51,0.48)', width: 1.4, lit: '#ffffff', dim: '#e3d5b6', shadow: 4,
      });
      ctx.fillStyle = INK;
      ctx.font = `800 ${9 * s}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText((this.avatar.name || 'You').slice(0, 4).toUpperCase(), 0, 5 * s);
      ctx.restore();
    }

    if (this.run.boosting) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < 16; i += 1) {
        const side = i % 2 ? 1 : -1;
        const x = w / 2 + side * (w * 0.27 + Math.random() * w * 0.2);
        const y = h * 0.14 + Math.random() * h * 0.66;
        const dx = x - w / 2;
        const dy = y - h * 0.55;
        const len = 22 + Math.random() * 58;
        ctx.globalAlpha = 0.12 + Math.random() * 0.3;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2 + Math.random() * 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (dx / Math.hypot(dx, dy)) * len, y + (dy / Math.hypot(dx, dy)) * len);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /**
   * The plane-to-boat change is one origami fold, not a cross-fade. The wings
   * sweep around their roots, the airframe collapses to a flat paper hull,
   * and the new hull presses open from that same sheet. No two translucent
   * vehicles are ever stacked on top of each other.
   */
  drawMorphingCraft(s, bob, tilt) {
    const { ctx, w, h } = this;
    const { mode, modeFrom, morph } = this.run;
    const p = clamp(morph, 0, 1);
    const cx = w / 2;
    const cy = h * 0.63 + bob;
    const smooth = (v) => v * v * (3 - 2 * v);
    const foldIn = 0.38;
    const foldOut = MORPH_HANDOFF;

    const opening = p >= foldOut;
    if (p >= foldIn) this.drawFoldSheet(p, cx, cy, s);
    if (p >= foldIn && !opening) return;

    const shape = opening ? mode : modeFrom;
    const folded = opening ? 1 - smooth((p - foldOut) / (1 - foldOut)) : smooth(p / foldIn);
    ctx.save();
    ctx.translate(cx, cy);
    if (shape === 'air') {
      ctx.rotate(tilt * 0.55);
      const size = opening ? s * (1 - 0.1 * folded) : s;
      ctx.scale(size, size);
      this.drawPaperJet(ctx, 1, folded);
    } else {
      ctx.scale(1 - 0.22 * folded, 1 - 0.58 * folded);
      ctx.translate(-cx, -cy);
      this.drawCraftModel(shape, s, bob, tilt, 1);
    }
    ctx.restore();
  }

  /**
   * The actual sheet between the two vehicles. This is an explicit crease
   * graph rather than a cross-fade: the wings hinge up around their roots, the
   * nose panel tucks down over the forebody, and the two side panels rotate in
   * until they lock into the hull. The stamp stays on the port panel through
   * every stage, which is what lets the eye follow one piece of paper.
   * The sequential fold-angle treatment follows OrigamiSimulator's crease /
   * fold-angle model, rebuilt here as opaque canvas facets.
   */
  drawFoldSheet(p, cx, cy, s) {
    const alpha = p < 0.36 ? 0 : p <= MORPH_HANDOFF ? 1 : clamp(1 - (p - MORPH_HANDOFF) / 0.08, 0, 1);
    if (alpha <= 0.001) return;
    const { ctx } = this;
    const fold = clamp((p - 0.36) / 0.22, 0, 1);
    const smooth = (v) => v * v * (3 - 2 * v);
    const wing = smooth(clamp((fold - 0.04) / 1.08, 0, 1));
    const nose = smooth(clamp((fold - 0.1) / 0.82, 0, 1));
    const lock = smooth(clamp((fold - 0.42) / 0.58, 0, 1));
    const view = Math.sin(Math.PI * p);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.05 + view * 0.1);
    // A tabletop three-quarter view during the crease. The stronger shear and
    // the starboard wall below are what turn the flat sheet into a hull the
    // camera is looking across, rather than a top-down diagram.
    ctx.transform(1, 0, 0.5 * view, 0.86, 0, 0);
    ctx.globalAlpha = alpha;

    // Tabletop shadow.
    ctx.save();
    ctx.scale(1, 0.28);
    ctx.fillStyle = 'rgba(20,28,40,0.26)';
    ctx.beginPath();
    ctx.ellipse(0, 42 * s, 228 * s, 54 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Port wing. It hinges at the root and sweeps down along the future
    // chine; the outboard panel is still the same printed paper.
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * 22 * s, 4 * s);
      ctx.rotate(side * wing * 0.58);
      ctx.scale(1 - wing * 0.18, 1 - wing * 0.1);
      facet(ctx, [[0, 0], [side * 198 * s, 38 * s], [side * 158 * s, 112 * s], [side * 6 * s, 76 * s]], {
        fill: side < 0 ? '#efe3c8' : '#faf0dc', ink: INK, width: 2.6,
        lit: side < 0 ? '#fff6e2' : '#ffffff', dim: side < 0 ? '#d2bf98' : '#dfcfad', shadow: 5,
      });
      creaseLine(ctx, side * 24 * s, 19 * s, side * 168 * s, 68 * s, { alpha: 0.55, width: 1.5 * s });
      creaseLine(ctx, side * 14 * s, 50 * s, side * 144 * s, 99 * s, { alpha: 0.3, width: 1.1 * s });
      if (side < 0) {
        // The same league roundel that rides the jet wing and the boat foredeck.
        this.drawFoldStamp(ctx, -150 * s, 66 * s, 14 * s, -0.14 + wing * 0.36);
      }
      ctx.restore();
    }

    // The hull deck, pressed out from the sheet. It is deliberately narrower
    // than the wings so the fold reads as one sheet closing, not two cards
    // crossing.
    facet(ctx, [[0, -94 * s], [72 * s, -2 * s], [96 * s, 40 * s], [64 * s, 108 * s], [0, 126 * s], [-64 * s, 108 * s], [-96 * s, 40 * s], [-72 * s, -2 * s]], {
      fill: '#fdf8eb', ink: INK, width: 3.2, lit: '#ffffff', dim: '#dfd0ae', shadow: 7,
    });
    // Port/starboard deck facets.
    facet(ctx, [[0, -94 * s], [-72 * s, -2 * s], [-96 * s, 40 * s], [-64 * s, 108 * s], [0, 126 * s], [0, -94 * s]], {
      fill: '#ece0c8', ink: 'rgba(35,39,51,0.2)', width: 1.1, lit: '#f8eed8', dim: '#ccbc9d',
    });
    facet(ctx, [[0, -94 * s], [72 * s, -2 * s], [96 * s, 40 * s], [64 * s, 108 * s], [0, 126 * s]], {
      fill: '#f7edda', ink: 'rgba(35,39,51,0.2)', width: 1.1, lit: '#fff8e9', dim: '#dccfb0',
    });

    // Starboard wall: the side of the paper hull that the three-quarter camera
    // can actually see. Without it the fold reads as a flat diagram.
    const wall = 20 * s * (0.7 + view * 0.5);
    facet(ctx, [
      [96 * s, 40 * s],
      [64 * s, 108 * s],
      [0, 126 * s],
      [0, 126 * s + wall],
      [66 * s, 108 * s + wall * 0.82],
      [101 * s, 40 * s + wall * 0.35],
    ], {
      fill: '#d8c6a3', ink: 'rgba(35,39,51,0.6)', width: 1.8,
      lit: '#eee0c4', dim: '#bda983', shadow: 3,
    });
    facet(ctx, [[97 * s, 41 * s], [66 * s, 108 * s], [0, 126 * s], [0, 126 * s + wall * 0.22], [67 * s, 108 * s + wall * 0.18]], {
      fill: 'rgba(255,106,61,0.52)', ink: null,
    });

    // Side panels lock along the chines: two narrow strips, hinged outward,
    // roll in against the hull as the fold completes.
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * (96 - lock * 34) * s, 40 * s);
      ctx.rotate(side * (0.2 + lock * 0.48));
      facet(ctx, [[0, 0], [side * 28 * s, -6 * s], [side * 22 * s, 72 * s], [0, 66 * s]], {
        fill: side < 0 ? '#dfcda9' : '#edddbd', ink: 'rgba(35,39,51,0.7)', width: 2,
        lit: '#fff6e2', dim: '#bda983', shadow: 3,
      });
      ctx.restore();
    }

    // Nose flap tucks down over the foredeck. Its tip lands on the centre
    // crease, which becomes the boat's stem.
    const noseTip = (-94 + nose * 74) * s;
    const noseW = 58 * s * (1 - nose * 0.22);
    ctx.save();
    ctx.fillStyle = 'rgba(20,28,40,0.16)';
    ctx.beginPath();
    ctx.ellipse(0, 8 * s, noseW * 1.12, 24 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    facet(ctx, [[0, noseTip], [noseW, 8 * s], [noseW * 0.64, 36 * s], [0, 50 * s], [-noseW * 0.64, 36 * s], [-noseW, 8 * s]], {
      fill: nose > 0.55 ? '#f6ead2' : '#fffaf0', ink: INK, width: 2.4,
      lit: '#ffffff', dim: '#ddcba6', shadow: 3,
    });
    creaseLine(ctx, 0, noseTip, 0, 50 * s, { alpha: 0.65, width: 1.4 * s });
    ctx.restore();

    // A glint travels along the pressure line as the nose locks.
    if (this.run.mode === 'water') {
      const y = (-100 + fold * 230) * s;
      const shine = ctx.createLinearGradient(0, y - 22 * s, 0, y + 22 * s);
      shine.addColorStop(0, '#fffdf000');
      shine.addColorStop(.5, '#fffdf0dc');
      shine.addColorStop(1, '#fffdf000');
      ctx.fillStyle = shine;
      ctx.fillRect(-52 * s, y - 22 * s, 104 * s, 44 * s);
    }
    // The main crease graph: stem, keel, chine and both wing roots.
    ctx.strokeStyle = `rgba(255,106,61,${0.4 + lock * 0.28})`;
    ctx.lineWidth = 2.4 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -94 * s);
    ctx.lineTo(0, 126 * s);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(35,39,51,0.34)';
    ctx.lineWidth = 1.1 * s;
    ctx.beginPath();
    ctx.moveTo(-96 * s, 40 * s); ctx.lineTo(0, 58 * s); ctx.lineTo(96 * s, 40 * s);
    ctx.moveTo(-64 * s, 108 * s); ctx.lineTo(64 * s, 108 * s);
    ctx.stroke();
    // A folded racing stripe runs bow to stern on the same panel.
    facet(ctx, [[-8 * s, -82 * s], [8 * s, -82 * s], [7 * s, 124 * s], [-7 * s, 124 * s]], {
      fill: `rgba(255,106,61,${0.55 + lock * 0.25})`, ink: null,
    });
    ctx.restore();
  }

  /** The single paper-league roundel carried by every stage of the fold. */
  drawFoldStamp(ctx, x, y, r, rot = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = ACCENT;
    ctx.strokeStyle = 'rgba(35,39,51,0.72)';
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,250,238,0.92)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ACCENT;
    ctx.font = `900 ${r * 0.8}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('PL', 0, r * 0.05);
    ctx.strokeStyle = 'rgba(255,250,238,0.62)';
    ctx.lineWidth = Math.max(0.8, r * 0.08);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, -0.4, 1.5);
    ctx.stroke();
    ctx.restore();
  }

  drawPaperJet(ctx, alpha = 1, fold = 0) {
    ctx.save();
    ctx.globalAlpha = alpha;
    const accent = ACCENT;
    const wingFold = clamp(fold, 0, 1);

    // Wings hinge at their roots. During a morph they sweep in and flatten;
    // the same panels become the sides of the hull before the sheet closes.
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * 26, -22);
      ctx.rotate(side * wingFold * 0.38);
      ctx.scale(1 - wingFold * 0.62, 1 - wingFold * 0.18);
      ctx.translate(-side * 26, 22);
      facet(ctx, [[side * 26, -22], [side * 248, 68], [side * 206, 104], [side * 18, 52]], {
        fill: side > 0 ? '#fdf8eb' : '#eadfc4',
        ink: INK,
        width: 3.6,
        lit: side > 0 ? '#ffffff' : '#fbf2db',
        dim: side > 0 ? '#e5d7b8' : '#cbbd9e',
        shadow: 9,
      });
      facet(ctx, [[side * 248, 68], [side * 206, 104], [side * 216, 82], [side * 238, 74]], {
        fill: side > 0 ? '#fffaf0' : '#fdf7e8',
        ink: 'rgba(35,39,51,0.4)',
        width: 1.7,
        lit: '#ffffff',
        dim: side > 0 ? '#eadcbe' : '#e8dabc',
      });
      creaseLine(ctx, side * 34, -12, side * 208, 78, { alpha: 0.58, width: 1.8 });
      creaseLine(ctx, side * 76, 14, side * 216, 88, { alpha: 0.32, width: 1.2 });
      ctx.restore();
    }

    // The league roundel rides the port wing through jet, sheet and hull.
    this.drawFoldStamp(ctx, -152, 58, 13, -0.12);

    // Tailplane and its elevators.
    facet(ctx, [[-8, 64], [-132, 84], [-126, 98], [0, 84]], {
      fill: '#e7d9bb', ink: INK, width: 2.4, lit: '#f6ecd5', dim: '#c9b995',
    });
    facet(ctx, [[8, 64], [132, 84], [126, 98], [0, 84]], {
      fill: '#f7edda', ink: INK, width: 2.4, lit: '#fff8e9', dim: '#dccfb0',
    });

    // Fuselage: a tapered, faceted body with the nose far ahead.
    facet(ctx, [[-26, -28], [26, -28], [40, 24], [20, 92], [-20, 92], [-40, 24]], {
      fill: '#fdf9ed', ink: INK, width: 3.4, lit: '#ffffff', dim: '#e0d2b4', shadow: 11,
    });
    facet(ctx, [[-26, -28], [-10, -40], [8, 78], [-20, 92], [-40, 24]], {
      fill: '#e9dcc0', ink: 'rgba(35,39,51,0.28)', width: 1.2, lit: '#f7ecd6', dim: '#cbbb99',
    });
    facet(ctx, [[14, -34], [28, -18], [22, 40], [8, 30]], {
      fill: '#fefaf1', ink: 'rgba(35,39,51,0.18)', width: 1, lit: '#ffffff', dim: '#ece0c8',
    });

    // Canopy: dark glass, divided by a frame.
    facet(ctx, [[-19, -35], [10, -39], [22, -5], [-13, -7]], {
      fill: '#3a4b62', ink: INK, width: 2.2, lit: '#6986a0', dim: '#243342',
    });
    facet(ctx, [[-9, -36], [7, -38], [10, -17], [-6, -18]], {
      fill: 'rgba(205,231,242,0.42)', ink: 'rgba(255,253,247,0.4)', width: 1.2, lit: 'rgba(255,255,255,0.72)', dim: 'rgba(137,180,201,0.2)',
    });
    creaseLine(ctx, -1, -36, 4, -8, { alpha: 0.6, width: 1.5 });

    // Vertical fin, with a bright leading edge and a small tail light.
    facet(ctx, [[-7, 76], [0, 4], [13, 22], [10, 80]], {
      fill: '#f8eedb', ink: INK, width: 2.8, lit: '#ffffff', dim: '#d9cbaa',
    });
    facet(ctx, [[0, 4], [13, 22], [10, 80], [0, 68]], {
      fill: accent, ink: 'rgba(35,39,51,0.28)', width: 1.4, lit: '#ff9b6f', dim: '#bf3e1b',
    });
    ctx.fillStyle = '#ff4d4d';
    ctx.beginPath();
    ctx.arc(5, 10, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Engines under the wing roots. Paper nacelles, dark intakes.
    for (const side of [-1, 1]) {
      const x = side * 88;
      facet(ctx, [[x - 25, 18], [x + 25, 18], [x + 18, 70], [x - 18, 70]], {
        fill: '#f1e5cd', ink: INK, width: 2.2, lit: '#fffaf0', dim: '#cbbb99', shadow: 4,
      });
      facet(ctx, [[x - 21, 18], [x + 21, 18], [x + 17, 28], [x - 17, 28]], {
        fill: '#2f3b4b', ink: 'rgba(35,39,51,0.4)', width: 1.2, lit: '#5d748b', dim: '#1d2937',
      });
      // A bright fan face inside the intake.
      ctx.save();
      ctx.translate(x, 23);
      for (let i = 0; i < 6; i += 1) {
        ctx.rotate(Math.PI / 3);
        facet(ctx, [[-2, -7], [2, -7], [1, 0], [-1, 0]], { fill: '#dfe8ef', ink: null });
      }
      ctx.restore();
      facet(ctx, [[x - 16, 58], [x + 16, 58], [x + 18, 72], [x - 18, 72]], {
        fill: '#3b4657', ink: 'rgba(35,39,51,0.5)', width: 1.4, lit: '#8294a8', dim: '#202b38',
      });
      if (this.run.boosting) {
        glow(ctx, x, 63, 24, '#ffb457', 0.4);
      }
    }

    // Livery: a paper stripe and a warm nose cone.
    facet(ctx, [[-38, 13], [38, 13], [32, 23], [-32, 23]], {
      fill: accent, ink: 'rgba(35,39,51,0.26)', width: 1.2, lit: '#ff986b', dim: '#c3411e',
    });
    facet(ctx, [[-18, -58], [18, -58], [14, -38], [-14, -38]], {
      fill: '#ff6a3d', ink: 'rgba(35,39,51,0.4)', width: 1.6, lit: '#ffb28a', dim: '#d5441f',
    });

    // Navigation lights: red left, green right.
    ctx.fillStyle = '#e34b4b';
    ctx.beginPath(); ctx.arc(-232, 79, 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5ed6a3';
    ctx.beginPath(); ctx.arc(232, 79, 4.2, 0, Math.PI * 2); ctx.fill();
    // A small paper flag on the fin.
    ctx.strokeStyle = 'rgba(35,39,51,0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(3, 16); ctx.lineTo(3, -2);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.moveTo(3, -2); ctx.lineTo(31, 3); ctx.lineTo(3, 9); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  /**
   * Two paper wake ribbons. The inner ribbon is the transom wash, the outer
   * one the divergent wave; both grow with speed, and the outside ribbon of a
   * turn is wider and stronger. At displacement speed they collapse to almost
   * nothing, so the boat can idle without dragging a permanent white carpet.
   * The ribbon idea follows dgreenheck/tidewater's WakeSim and Contril's foam
   * ribbons, rebuilt as flat ink and paper for this canvas renderer.
   */
  drawWaterWake(ctx, power, tilt) {
    const kick = this.wakeKick || 0;
    if (power < 0.015 && kick < 0.03) return;
    const turn = clamp(tilt, -1, 1);
    const outerSide = turn === 0 ? 1 : -Math.sign(turn);
    const time = this.time;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const side of [-1, 1]) {
      const outer = side === outerSide;
      const strength = (outer ? 1.25 : 0.9) * (0.35 + power * 0.65) + kick * 0.5;
      const len = 42 + power * (outer ? 230 : 180) + kick * 50;
      const startX = side * (44 + (outer ? 18 : 0));
      const startY = 66;
      const sweep = turn * len * (outer ? 0.4 : 0.26) + Math.sin(time * 5 + side) * 2.5 * power;
      const endX = side * (80 + len * 0.34) + sweep;
      const endY = startY + len;
      const startW = 6 + power * 5 + kick * 4;
      const endW = (outer ? 28 : 18) + power * (outer ? 32 : 22) + kick * 8;
      const c1x = startX + side * (26 + power * 34);
      const c1y = startY + len * 0.24;
      const c2x = endX - side * (4 + len * 0.04);
      const c2y = startY + len * 0.62;
      const grad = ctx.createLinearGradient(startX, startY, endX, endY);
      grad.addColorStop(0, `rgba(255,255,255,${0.7 * strength})`);
      grad.addColorStop(0.4, `rgba(230,250,253,${0.48 * strength})`);
      grad.addColorStop(1, 'rgba(205,240,247,0)');
      // A torn paper ribbon: narrow at the transom, widening and fraying as it
      // trails astern. The outer ribbon of a turn is both longer and broader.
      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(startX - side * startW * 0.3, startY);
      ctx.bezierCurveTo(c1x - side * startW * 0.2, c1y, c2x - endW * 0.5, c2y, endX - endW * 0.5, endY);
      ctx.quadraticCurveTo(endX + side * 2, endY + 5, endX + endW * 0.5, endY - 1);
      ctx.bezierCurveTo(c2x + endW * 0.5, c2y, c1x + side * startW * 0.8, c1y, startX + side * startW * 0.55, startY + 2);
      ctx.closePath();
      ctx.fill();
      // Printed edge and a bright core, so it belongs to the same cut-paper
      // world as the hull instead of reading as a soft spray texture.
      ctx.strokeStyle = `rgba(255,253,247,${0.5 * strength})`;
      ctx.lineWidth = Math.max(1, 1.2 * strength);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,253,247,${0.5 * strength})`;
      ctx.lineWidth = Math.max(1.4, startW * 0.3);
      ctx.beginPath();
      ctx.moveTo(startX + side * startW * 0.1, startY + 2);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, endX, endY - 2);
      ctx.stroke();
      // Broken foam flecks along the torn edge. They thin out with age.
      const flecks = Math.round(2 + power * 8 + kick * 3);
      for (let i = 0; i < flecks; i += 1) {
        const t = (i + 0.35) / flecks;
        const fx = startX + (endX - startX) * t + side * (8 + power * 12) * Math.sin(t * Math.PI);
        const fy = startY + len * t * 0.92;
        ctx.globalAlpha = (outer ? 0.68 : 0.52) * (1 - t) * strength;
        ctx.fillStyle = '#fffdf7';
        ctx.beginPath();
        ctx.ellipse(fx, fy, 3 + power * 7 * (1 - t), 1.4 + power * 2.4, turn * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // The churn right under the transom, keyed to the same power and to the
    // touchdown kick so the first wake appears on the splash frame.
    ctx.globalAlpha = 0.25 + power * 0.45 + kick * 0.2;
    ctx.fillStyle = '#fffdf7';
    ctx.beginPath();
    ctx.ellipse(0, 88, 48 + power * 30 + kick * 32, 8 + power * 5 + kick * 4, 0, 0, Math.PI * 2);
    ctx.fill();
    // The touchdown crown: three hard paper rings and a fan of shards at the
    // waterline. This is the visual half of the splash, keyed to wakeKick so
    // it fires on the exact handoff frame and then collapses into the wake.
    if (kick > 0.03) {
      ctx.globalAlpha = clamp(kick * 1.15, 0, 0.95);
      ctx.strokeStyle = '#fffdf7';
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i += 1) {
        const spread = 210 + i * 44 + (1 - kick) * 24;
        const rise = 22 + i * 12;
        ctx.lineWidth = 3.2 - i * 0.7;
        ctx.beginPath();
        ctx.ellipse(0, 78 - i * 3, spread, 12 + i * 5, 0, Math.PI + 0.25, Math.PI * 2 - 0.25);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-spread * 0.72, 70);
        ctx.quadraticCurveTo(-spread * 0.95, 66 - rise * 0.3, -spread * 1.06, 58 - rise);
        ctx.moveTo(spread * 0.72, 70);
        ctx.quadraticCurveTo(spread * 0.95, 66 - rise * 0.3, spread * 1.06, 58 - rise);
        ctx.stroke();
      }
      for (let i = 0; i < 9; i += 1) {
        const a = -Math.PI * 0.9 + (i / 8) * Math.PI * 0.8;
        const dist = 190 + (i % 3) * 44;
        const sx = Math.cos(a) * dist;
        const sy = 45 + Math.sin(a) * 30;
        const size = 5 + (i % 4) * 4;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(a + 0.4);
        facet(ctx, [[0, -size], [size * 0.9, size * 0.75], [-size * 0.5, size * 0.55]], {
          fill: '#fffdf7', ink: 'rgba(37,68,77,0.18)', width: 0.8,
        });
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /**
   * The folded boat or kart. This replaces the old paper boat sail with a
   * proper deep-V speedboat: a pointed bow, a wraparound cockpit, a windshield,
   * an outboard motor and a wake that launches off the stern.
   */
  drawCraftModel(mode, s, bob, tilt, alphaOverride = null) {
    const { ctx, w, h } = this;
    const alpha = alphaOverride ?? (mode === 'air' ? 0 : this.run.morph);
    if (alpha <= 0.01) return;
    const k = this.run.morph;
    const press = 0.58 + k * 0.42;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(w / 2, h * 0.63 + bob);
    // Keep the bow readable through a turn. The camera supplies the lean; the
    // hull only heels a little, so its point never rotates out of silhouette.
    ctx.rotate(tilt * 0.26);
    ctx.translate(tilt * 5, 0);
    ctx.scale(s, s * press);

    if (mode === 'water') {
      const wakePower = clamp((this.run.speed - 10) / 28, 0, 1);
      const kick = clamp(this.wakeKick || 0, 0, 1);
      this.drawWaterWake(ctx, wakePower, tilt);

      // Bow spray: a fan of flat paper shards where the stem meets the water.
      // The outside bow throws more when the hull heels into a turn.
      const sprayPower = clamp(wakePower * 0.8 + kick * 0.4, 0, 1);
      if (sprayPower > 0.04) {
        for (const side of [-1, 1]) {
          const outer = side === (tilt >= 0 ? -1 : 1);
          const fan = (outer ? 6 : 4) * (0.4 + sprayPower);
          for (let i = 0; i < fan; i += 1) {
            const t = i / Math.max(1, fan - 1);
            const sx = side * (150 + t * 52);
            const sy = 18 + t * 44;
            const size = 3 + t * 8 * (0.5 + sprayPower);
            ctx.save();
            ctx.translate(sx, sy);
            ctx.rotate(side * (0.25 + t * 0.5) + tilt * 0.3);
            ctx.globalAlpha = (0.3 + sprayPower * 0.45) * (1 - t * 0.45);
            facet(ctx, [[0, -size], [size * 0.8, size * 0.9], [-size * 0.45, size * 0.65]], {
              fill: '#fffdf7', ink: 'rgba(37,68,77,0.18)', width: 0.8,
            });
            ctx.restore();
          }
        }
        ctx.globalAlpha = 1;
      }

      // Dark underside and a real waterline: the hull sits in the water rather
      // than being pasted on top of it. The low band is the keel shadow; the
      // pale stripe is the boot stripe at the design waterline.
      facet(ctx, [[-204, 34], [204, 34], [168, 100], [0, 136], [-168, 100]], {
        fill: '#1f2b3b', ink: 'rgba(24,31,44,0.82)', width: 2.2, lit: '#34455a', dim: '#111823', shadow: 5,
      });
      facet(ctx, [[-208, 42], [208, 42], [196, 55], [0, 134], [-196, 55]], {
        fill: '#2c8f9e', ink: 'rgba(17,51,58,0.4)', width: 1.2, lit: '#55b7c0', dim: '#1c626c',
      });

      // Hull: stern nearest, bow away, deep-V sides.
      facet(ctx, [[-196, 24], [196, 24], [164, 84], [0, 122], [-164, 84]], {
        fill: '#f7edda', ink: INK, width: 4, lit: '#ffffff', dim: '#dfcfad', shadow: 14,
      });
      facet(ctx, [[-196, 24], [-164, 84], [0, 122], [-56, 44]], {
        fill: '#d7e6ea', ink: 'rgba(35,39,51,0.28)', width: 1.6, lit: '#eff9fb', dim: '#aec4ca',
      });
      facet(ctx, [[196, 24], [164, 84], [0, 122], [56, 44]], {
        fill: '#fdf7e8', ink: 'rgba(35,39,51,0.3)', width: 1.6, lit: '#ffffff', dim: '#e3d6b6',
      });
      // A low, wide planing foredeck. The old tall wedge read as a sail; this
      // has a broad base, a short centre ridge and a cleat at the point.
      facet(ctx, [[-124, 28], [-38, -38], [0, -48], [38, -38], [124, 28]], {
        fill: '#fdf9ed', ink: INK, width: 3.2, lit: '#ffffff', dim: '#e3d8bc',
      });
      // The centre crease runs from the stem through the foredeck and into the
      // cockpit well; a second pair of chine lines gives the flat paper a V.
      ctx.strokeStyle = 'rgba(35,39,51,0.5)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(0, -46); ctx.lineTo(0, 96);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(35,39,51,0.24)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-150, 34); ctx.quadraticCurveTo(-82, 52, -56, 88);
      ctx.moveTo(150, 34); ctx.quadraticCurveTo(82, 52, 56, 88);
      ctx.stroke();
      // Boot stripe: an unbroken white line at the waterline.
      ctx.strokeStyle = 'rgba(255,250,238,0.82)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-202, 38); ctx.quadraticCurveTo(0, 48, 202, 38);
      ctx.stroke();
      facet(ctx, [[-124, 28], [0, -48], [0, 52]], {
        fill: '#ece0c8', ink: 'rgba(35,39,51,0.18)', width: 1, lit: '#f8eed8', dim: '#ccbc9d',
      });
      facet(ctx, [[-5, -47], [5, -47], [10, 30], [-10, 30]], {
        fill: '#f7ecd6', ink: 'rgba(35,39,51,0.16)', width: 0.8, lit: '#ffffff', dim: '#d8c8a8',
      });
      ctx.strokeStyle = 'rgba(35,39,51,0.45)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-8, -40); ctx.lineTo(0, -46); ctx.lineTo(8, -40);
      ctx.stroke();
      // The same port-panel stamp survives the fold, now printed on the
      // foredeck beside the racing stripe.
      this.drawFoldStamp(ctx, -92, -7, 13, -0.1);
      // A teal racing stripe and the hull number.
      facet(ctx, [[-206, 36], [206, 36], [194, 52], [-194, 52]], {
        fill: '#2c8f9e', ink: 'rgba(35,39,51,0.25)', width: 1, lit: '#59bac4', dim: '#1f6e79',
      });
      // Cockpit: a dark wraparound well with a paper windshield.
      facet(ctx, [[-84, 8], [84, 8], [100, 34], [-100, 34]], {
        fill: '#2c3348', ink: INK, width: 2, lit: '#4f5c78', dim: '#1d2233',
      });
      facet(ctx, [[-76, 12], [76, 12], [90, 30], [-90, 30]], {
        fill: '#3f5a6e', ink: 'rgba(35,39,51,0.24)', width: 1.1, lit: '#82a6ba', dim: '#243948',
      });
      // Two seats and a wheel.
      for (const side of [-1, 1]) {
        facet(ctx, [[side * 18 - 12, 17], [side * 18 + 12, 17], [side * 18 + 15, 29], [side * 18 - 15, 29]], {
          fill: '#ff6a3d', ink: 'rgba(35,39,51,0.28)', width: 1, lit: '#ff9b74', dim: '#bb3f1d',
        });
      }
      ctx.strokeStyle = 'rgba(255,253,247,0.8)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 37, 8, 0, Math.PI * 2);
      ctx.stroke();
      // Low wraparound windshield ahead of the driver, plus side quarter-windows.
      facet(ctx, [[-70, -2], [70, -2], [82, 10], [50, 16], [-50, 16], [-82, 10]], {
        fill: 'rgba(205,235,245,0.42)', ink: 'rgba(255,253,247,0.7)', width: 1.4, lit: 'rgba(255,255,255,0.72)', dim: 'rgba(137,190,205,0.2)',
      });
      facet(ctx, [[-88, 32], [-106, 48], [-42, 38], [-28, 31]], {
        fill: 'rgba(195,232,243,0.34)', ink: 'rgba(255,253,247,0.6)', width: 1.2, lit: 'rgba(255,255,255,0.65)', dim: 'rgba(137,190,205,0.18)',
      });
      facet(ctx, [[88, 32], [106, 48], [42, 38], [28, 31]], {
        fill: 'rgba(220,244,250,0.3)', ink: 'rgba(255,253,247,0.55)', width: 1.2, lit: 'rgba(255,255,255,0.65)', dim: 'rgba(137,190,205,0.16)',
      });
      // A visible driver makes it a boat, not an empty folded shell. The same
      // jointed athlete, printed colour and back emblem included, folds down
      // into the cockpit. Draw after the glass and clip below the gunwale so
      // the head and shoulders rise above the screen at gameplay scale.
      if (this.avatar) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(-120, -220, 240, 212);
        ctx.clip();
        ctx.translate(0, 22);
        ctx.scale(38, -38);
        const pose = actionPose('pilot', this.time * 0.7, {
          yaw: Math.PI * 0.88,
          racket: false,
          lean: clamp(0.14 + tilt * 0.22, -0.18, 0.3),
          crouch: 0.42,
          armR: 0.58,
          elbowR: 1.25,
          armL: 0.58,
          elbowL: 1.25,
        });
        drawAvatar(ctx, this.avatar, pose, 38, false);
        ctx.restore();
      } else {
        ctx.fillStyle = '#e8bd91';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.ellipse(0, 2, 8, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        facet(ctx, [[-15, 8], [15, 8], [12, 22], [-12, 22]], {
          fill: '#ff6a3d', ink: INK, width: 1.3, lit: '#ff9d76', dim: '#bd3e1c',
        });
      }
      // Outboard motor and prop wash.
      facet(ctx, [[-34, 72], [34, 72], [28, 132], [-28, 132]], {
        fill: '#eff2f5', ink: INK, width: 2.4, lit: '#ffffff', dim: '#c7d0d9',
      });
      facet(ctx, [[-28, 76], [28, 76], [24, 88], [-24, 88]], {
        fill: '#2f3b4b', ink: 'rgba(35,39,51,0.4)', width: 1.2, lit: '#647c93', dim: '#1d2937',
      });
      if (kick) {
        glow(ctx, 0, 134, 38, '#ffe5a3', 0.3);
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-20, 136); ctx.lineTo(0, 158 + Math.sin(this.time * 20) * 4); ctx.lineTo(20, 136);
        ctx.stroke();
      }
      // Navigation lights on the bow, and a wake splash when landing.
      ctx.fillStyle = '#e34b4b';
      ctx.beginPath(); ctx.arc(-159, 51, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#5ed6a3';
      ctx.beginPath(); ctx.arc(159, 51, 4, 0, Math.PI * 2); ctx.fill();
      if (k < 0.98) {
        ctx.save();
        ctx.globalAlpha = (1 - k) * 0.55;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(0, 92, 150 * k + 30, 26, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    } else if (mode === 'land') {
      // A kart with a wedge nose, a race seat, a wheel and a rear wing.
      facet(ctx, [[-196, 58], [196, 58], [144, -30], [-144, -30]], {
        fill: '#fdf7e7', ink: INK, width: 4, lit: '#ffffff', dim: '#e3d5b5', shadow: 12,
      });
      facet(ctx, [[-144, -30], [144, -30], [96, -86], [-96, -86]], {
        fill: '#ff6a3d', ink: 'rgba(35,39,51,0.32)', width: 4, lit: '#ff9c73', dim: '#c3421d',
      });
      facet(ctx, [[-204, -88], [204, -88], [174, -120], [-174, -120]], {
        fill: '#eff0e6', ink: INK, width: 3, lit: '#ffffff', dim: '#c9cdc0',
      });
      for (const side of [-1, 1]) {
        const x = side * 168;
        facet(ctx, [[x - 22, -96], [x + 22, -96], [x + 18, -54], [x - 18, -54]], {
          fill: '#2f3b4b', ink: INK, width: 2, lit: '#5d748b', dim: '#1d2937',
        });
      }
      for (const [wx, wy, r] of [[-158, 60, 36], [158, 60, 36], [-158, 2, 27], [158, 2, 27]]) {
        const spin = this.time * 18;
        const pts = [];
        for (let i = 0; i < 10; i += 1) {
          const a = (i / 10) * Math.PI * 2 + spin;
          pts.push([wx + Math.cos(a) * r, wy + Math.sin(a) * r * 0.9]);
        }
        facet(ctx, pts, { fill: '#f2e8d3', ink: INK, width: 2.4, lit: '#ffffff', dim: '#d2c4a8' });
        facet(ctx, [[wx - r * 0.3, wy], [wx, wy - r * 0.3], [wx + r * 0.3, wy], [wx, wy + r * 0.3]], {
          fill: '#c9bda2', ink: 'rgba(35,39,51,0.28)', width: 1.2,
        });
      }
      facet(ctx, [[-56, 8], [56, 8], [46, 52], [-46, 52]], {
        fill: '#2c3348', ink: INK, width: 2, lit: '#56657e', dim: '#1b2030',
      });
      facet(ctx, [[-46, 12], [46, 12], [38, 40], [-38, 40]], {
        fill: '#ff6a3d', ink: 'rgba(35,39,51,0.25)', width: 1.2, lit: '#ff9770', dim: '#bf3b1a',
      });
      ctx.strokeStyle = 'rgba(255,253,247,0.75)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 18, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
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

  /**
   * The in-race HUD. A single glass cockpit: identity and score on the left,
   * sector progress at the top, lives on the right, speed and boost along the
   * bottom, and the current paper form in the corner. The course ribbon stays
   * as the navigation instrument.
   */
  drawFlightHud() {
    const { ctx, w, h } = this;
    const run = this.run;
    const u = Math.min(w / 510, clamp(h / 635, .74, 1.5));
    const pad = 16 * u;
    const sector = run.sector();
    const form = run.currentForm();
    const mode = MODES[run.mode] || MODES.air;
    // Until the hull actually touches down, the active HUD describes the form
    // you can still fly. At the touchdown frame it swaps to BOAT and the
    // control legend changes with it.
    const handoff = run.morph >= MORPH_HANDOFF || run.mode === run.modeFrom;
    const surface = handoff ? mode : (MODES[run.modeFrom] || mode);

    if (this.paused) {
      ctx.save();
      ctx.fillStyle = 'rgba(18,24,36,0.56)';
      ctx.fillRect(0, 0, w, h);
      const bw = Math.min(w * 0.7, 340 * u);
      const bh = 170 * u;
      panel(ctx, w / 2 - bw / 2, h / 2 - bh / 2, bw, bh, {
        fill: 'rgba(250,247,238,0.97)', ink: 'rgba(30,36,52,0.65)', radius: 20 * u, shadowY: 10 * u,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = ACCENT;
      ctx.font = `900 ${22 * u}px ${FONT}`;
      ctx.fillText('PAUSED', w / 2, h / 2 - 38 * u);
      ctx.fillStyle = 'rgba(30,36,52,0.62)';
      ctx.font = `700 ${11 * u}px ${FONT}`;
      ctx.fillText('PAUSE AGAIN TO FLY', w / 2, h / 2 - 10 * u);
      ctx.fillText('PHONE TILT BANKS · SWING BOOSTS · F FOLDS', w / 2, h / 2 + 22 * u);
      ctx.restore();
      return;
    }

    /* header: identity, score, lives */
    const leftW = 196 * u;
    const rightW = 104 * u;
    panel(ctx, pad, pad, leftW, 74 * u, {
      fill: 'rgba(24,30,44,0.78)', ink: 'rgba(255,250,238,0.22)', radius: 15 * u, shadowY: 4 * u,
    });
    ctx.save();
    // Paper kite mark.
    ctx.translate(pad + 18 * u, pad + 20 * u);
    facet(ctx, [[0, -7 * u], [9 * u, 0], [0, 8 * u], [-9 * u, 0]], {
      fill: GOLD, ink: 'rgba(35,39,51,0.45)', width: 1.2, lit: '#fff0b8', dim: '#cf981f',
    });
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,250,238,0.58)';
    ctx.font = `800 ${11 * u}px ${FONT}`;
    ctx.fillText('FLIGHT', pad + 34 * u, pad + 24 * u);
    ctx.fillStyle = '#fffaf0';
    ctx.font = `900 ${14 * u}px ${FONT}`;
    ctx.fillText(`LAP ${sector.lap + 1}`, pad + 16 * u, pad + 50 * u);

    const scoreW = 84 * u;
    panel(ctx, pad + leftW - scoreW - 8 * u, pad + 10 * u, scoreW, 54 * u, {
      fill: 'rgba(255,250,238,0.08)', ink: 'rgba(255,250,238,0.12)', radius: 10 * u, shadowY: 0,
    });
    ctx.fillStyle = 'rgba(255,250,238,0.5)';
    ctx.font = `800 ${11 * u}px ${FONT}`;
    ctx.fillText('SCORE', pad + leftW - scoreW, pad + 25 * u);
    ctx.fillStyle = GOLD;
    ctx.font = `900 ${24 * u}px ${FONT}`;
    ctx.fillText(String(run.score), pad + leftW - scoreW, pad + 52 * u, scoreW - 16*u);

    /* centre: sector progress */
    const centreX = pad + leftW + 8 * u;
    const centreW = Math.max(100 * u, w - pad * 2 - leftW - rightW - 16 * u);
    panel(ctx, centreX, pad, centreW, 58 * u, {
      fill: 'rgba(24,30,44,0.7)', ink: 'rgba(255,250,238,0.18)', radius: 14 * u, shadowY: 3 * u,
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,250,238,0.68)';
    ctx.font = `900 ${13 * u}px ${FONT}`;
    const gateText = `GATE ${run.ringsPassed + 1}`;
    ctx.fillText(centreW < 265*u ? gateText : `${sector.name.toUpperCase()} · ${gateText}`,
      centreX + centreW / 2, pad + 20 * u, centreW - 12*u);
    const pipY = pad + 32 * u;
    for (let i = 0; i < GATES_PER_SECTOR; i += 1) {
      const done = i < run.ringsPassed % GATES_PER_SECTOR;
      const x = centreX + centreW * (0.12 + (i / Math.max(1, GATES_PER_SECTOR - 1)) * 0.76);
      ctx.fillStyle = done ? GOLD : 'rgba(255,250,238,0.18)';
      ctx.beginPath();
      ctx.arc(x, pipY, 3.2 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,250,238,0.14)';
    ctx.beginPath();
    ctx.roundRect(centreX + centreW * 0.08, pad + 44 * u, centreW * 0.84, 6 * u, 3 * u);
    ctx.fill();
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.roundRect(centreX + centreW * 0.08, pad + 44 * u, Math.max(6 * u, centreW * 0.84 * run.gateProgress()), 6 * u, 3 * u);
    ctx.fill();

    /* right: lives and mode */
    const rightX = w - pad - rightW;
    panel(ctx, rightX, pad, rightW, 74 * u, {
      fill: 'rgba(24,30,44,0.78)', ink: 'rgba(255,250,238,0.22)', radius: 15 * u, shadowY: 4 * u,
    });
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,250,238,0.55)';
    ctx.font = `800 ${8.5 * u}px ${FONT}`;
    ctx.fillText('SHEETS', w - pad - 12 * u, pad + 17 * u);
    for (let i = 0; i < FLIGHT.lives; i += 1) {
      const alive = i < run.lives;
      const x = w - pad - 12 * u - i * 18 * u;
      const y = pad + 32 * u;
      facet(ctx, [[x, y - 8 * u], [x + 10 * u, y], [x, y + 8 * u], [x - 10 * u, y]], {
        fill: alive ? GOLD : 'rgba(255,250,238,0.12)',
        ink: 'rgba(255,250,238,0.24)', width: 1,
        lit: alive ? '#fff1bd' : null,
        dim: alive ? '#c98b18' : null,
      });
    }
    ctx.fillStyle = handoff ? 'rgba(255,250,238,0.68)' : GOLD;
    ctx.font = `800 ${8.5 * u}px ${FONT}`;
    ctx.fillStyle = '#fffaf0';
    ctx.font = `900 ${15 * u}px ${FONT}`;
    ctx.fillText(surface.label.toUpperCase(), w - pad - 12 * u, pad + 61 * u);

    /* course ribbon, right side */
    this.drawCourseRibbon(w - pad - 36 * u, pad + 84 * u, 30 * u, Math.min(h * 0.29, 230 * u), u);

    /* speed and boost, bottom left */
    this.drawSpeedo(pad + 48 * u, h - pad - 52 * u, 43 * u, u);
    const boostX = pad + 102 * u;
    const boostY = h - pad - 20 * u;
    const boostW = Math.min(w / 2 - boostX - 48 * u, 178 * u);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,250,238,0.65)';
    ctx.font = `800 ${8 * u}px ${FONT}`;
    ctx.fillText('BOOST', boostX, boostY - 7 * u);
    ctx.fillStyle = 'rgba(24,30,44,0.5)';
    ctx.beginPath();
    ctx.roundRect(boostX, boostY, boostW, 8 * u, 4 * u);
    ctx.fill();
    const boostLeft = clamp((run.boostUntil - run.t) / 1.9, 0, 1);
    if (boostLeft > 0) {
      const gradient = ctx.createLinearGradient(boostX, 0, boostX + boostW, 0);
      gradient.addColorStop(0, GOLD);
      gradient.addColorStop(1, ACCENT);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.roundRect(boostX, boostY, boostW * boostLeft, 8 * u, 4 * u);
      ctx.fill();
    }

    /* item slots, bottom centre */
    const slots = FLIGHT.itemSlots;
    const slot = 34 * u;
    const slotGap = 7 * u;
    const itemsX = w / 2 - (slots * slot + (slots - 1) * slotGap) / 2;
    const itemsY = h - pad - 42 * u;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,250,238,0.82)';
    ctx.font = `800 ${9.5 * u}px ${FONT}`;
    ctx.fillText('ITEMS · E TO USE', w / 2, itemsY - 10 * u);
    for (let i = 0; i < slots; i += 1) {
      const id = run.inventory[i];
      const x = itemsX + i * (slot + slotGap);
      panel(ctx, x, itemsY, slot, slot, {
        fill: id ? 'rgba(24,30,44,0.88)' : 'rgba(24,30,44,0.36)',
        ink: id ? (PICKUPS[id]?.color || GOLD) : 'rgba(255,250,238,0.16)',
        radius: 9 * u,
        shadowY: 2 * u,
      });
      ctx.textAlign = 'center';
      if (id === 'stapler') {
        // A wide U-shaped staple, not a pause icon.
        ctx.strokeStyle = '#ff9a6c';
        ctx.lineWidth = 2 * u;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x + 10 * u, itemsY + 14 * u);
        ctx.lineTo(x + 24 * u, itemsY + 14 * u);
        ctx.lineTo(x + 24 * u, itemsY + 23 * u);
        ctx.moveTo(x + 10 * u, itemsY + 14 * u);
        ctx.lineTo(x + 10 * u, itemsY + 23 * u);
        ctx.stroke();
      } else if (id === 'clip') {
        ctx.strokeStyle = '#a8c4ec';
        ctx.lineWidth = 1.8 * u;
        ctx.beginPath();
        ctx.ellipse(x + slot / 2, itemsY + slot / 2, 5 * u, 8 * u, 0.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(x + slot / 2 + 2 * u, itemsY + slot / 2, 3 * u, 6 * u, 0.3, 0.4, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(255,250,238,0.28)';
        ctx.lineWidth = 1.4 * u;
        ctx.beginPath();
        ctx.moveTo(x + slot / 2 - 4 * u, itemsY + slot / 2);
        ctx.lineTo(x + slot / 2 + 4 * u, itemsY + slot / 2);
        ctx.moveTo(x + slot / 2, itemsY + slot / 2 - 4 * u);
        ctx.lineTo(x + slot / 2, itemsY + slot / 2 + 4 * u);
        ctx.stroke();
      }
    }

    /* fold card, bottom right */
    const fw = Math.min(w / 2 - pad - 50 * u, 220 * u);
    const fh = 68 * u;
    const fx = w - pad - fw;
    const fy = h - pad - fh;
    panel(ctx, fx, fy, fw, fh, {
      fill: 'rgba(24,30,44,0.82)', ink: 'rgba(255,250,238,0.22)', radius: 15 * u, shadowY: 4 * u,
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = GOLD;
    ctx.font = `800 ${9 * u}px ${FONT}`;
    ctx.fillText('LOADOUT · F', fx + 14 * u, fy + 20 * u);
    ctx.fillStyle = '#fffaf0';
    ctx.font = `900 ${16 * u}px ${FONT}`;
    ctx.fillText(form.label.toUpperCase(), fx + 14 * u, fy + 40 * u);
    ctx.fillStyle = 'rgba(255,250,238,0.55)';
    ctx.font = `800 ${10.5 * u}px ${FONT}`;
    const control = !this.phoneLive() && navigator.maxTouchPoints ? 'DRAG TO STEER · TAP TO BOOST' : surface.id === 'water'
      ? 'TILT STEERS · SWING BOOSTS'
      : surface.id === 'land'
        ? 'TILT DRIVES · SWING BOOSTS'
        : 'TILT BANKS · SWING BOOSTS';
    ctx.fillText(control, fx + 14 * u, fy + 55 * u, fw - 28 * u);
    if (surface.id === 'water' && run.state === 'flying') {
      const ready = run.skim === 1;
      const y = h - pad - 109 * u;
      const width = Math.min(w - 34, 274 * u);
      panel(ctx, (w-width)/2, y-20*u, width, 32*u, {
        fill: '#10394bef', ink: ready ? GOLD : '#74fff9', radius: 9*u, shadowY: 3*u,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = ready ? GOLD : '#affff5';
      ctx.font = `900 ${14*u}px ${FONT}`;
      ctx.fillText(ready ? '1 / 2   •   ONE MORE FOR BOOST' : 'CENTER 2 GATES FOR BOOST', w/2, y+u, width - 14*u);
    }

    /* small fold cue, parked just under the progress panel */
    if (this.foldCue.until > this.time) {
      const cueLeft = this.foldCue.until - this.time;
      const cueK = clamp(Math.min(cueLeft, 1.5 - cueLeft) * 3.2, 0, 1);
      const cw = Math.min(w * 0.7, 236 * u);
      const ch = 39 * u;
      const cx0 = w / 2 - cw / 2;
      const cy0 = pad + 70 * u;
      ctx.save();
      ctx.globalAlpha = cueK;
      panel(ctx, cx0, cy0, cw, ch, {
        fill: 'rgba(24,30,44,0.9)', ink: 'rgba(255,201,77,0.48)', radius: 12 * u, shadowY: 3 * u,
      });
      ctx.fillStyle = GOLD;
      ctx.font = `900 ${10.5 * u}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(this.foldCue.text, w / 2, cy0 + 17 * u);
      ctx.fillStyle = 'rgba(255,250,238,0.58)';
      ctx.font = `800 ${7.5 * u}px ${FONT}`;
      ctx.fillText(this.foldCue.sub, w / 2, cy0 + 29 * u);
      ctx.restore();
    }

    /* pause button */
    this.pauseRect = { x: pad, y: pad + 82 * u, w: 32 * u, h: 32 * u };
    panel(ctx, this.pauseRect.x, this.pauseRect.y, 32 * u, 32 * u, {
      fill: 'rgba(24,30,44,0.7)', ink: 'rgba(255,250,238,0.2)', radius: 9 * u, shadowY: 2 * u,
    });
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(this.pauseRect.x + 10 * u, this.pauseRect.y + 9 * u, 3.5 * u, 14 * u);
    ctx.fillRect(this.pauseRect.x + 18 * u, this.pauseRect.y + 9 * u, 3.5 * u, 14 * u);

    /* toast, parked under the HUD so it never covers the splash or the hull */
    if (this.toast.until > this.time && this.foldCue.until <= this.time) {
      const k = clamp((this.toast.until - this.time) / 0.42, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.font = `800 ${16 * u}px ${FONT}`;
      const lines = wrapText(ctx, this.toast.text, w * 0.72, 2);
      const textW = Math.max(...lines.map((line) => ctx.measureText(line).width));
      const lineH = 18 * u;
      const boxH = lines.length * lineH + 12 * u;
      const ty = Math.max(h * 0.165, pad + 89 * u);
      panel(ctx, w / 2 - textW / 2 - 13 * u, ty - 17 * u, textW + 26 * u, boxH, {
        fill: 'rgba(24,30,44,0.8)', ink: 'rgba(255,250,238,0.28)', radius: 10 * u, shadowY: 2 * u,
      });
      ctx.fillStyle = this.toast.color;
      lines.forEach((line, i) => ctx.fillText(line, w / 2, ty + i * lineH));
      ctx.restore();
    }
    if (this.comboPop.until > this.time) {
      const k = clamp((this.comboPop.until - this.time) / 0.5, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      ctx.fillStyle = GOLD;
      ctx.font = `900 ${28 * u}px ${FONT}`;
      ctx.fillText(`×${this.comboPop.value}`, w / 2, h * 0.58);
      ctx.restore();
    }
  }

  /** A short title card during the start countdown. */
  drawFlightCinematic() {
    if (this.run.state !== 'countdown') return;
    const { ctx, w, h } = this;
    const left = Math.max(0, this.run.countdownLeft || 0);
    const fade = clamp(left / 0.35, 0, 1);
    const u = clamp(Math.min(w, h) / 900, 0.7, 1.5);
    ctx.save();
    ctx.globalAlpha = fade;
    // Widescreen letterbox bars, not an opaque overlay.
    ctx.fillStyle = 'rgba(17,23,34,0.7)';
    ctx.fillRect(0, 0, w, h * 0.052);
    ctx.fillRect(0, h * 0.948, w, h * 0.052);
    ctx.fillStyle = 'rgba(255,250,238,0.4)';
    ctx.fillRect(0, h * 0.052, w, 1);
    ctx.fillRect(0, h * 0.948, w, 1);

    ctx.textAlign = 'left';
    ctx.fillStyle = GOLD;
    ctx.font = `800 ${8 * u}px ${FONT}`;
    ctx.fillText('PAPER LEAGUE PRESENTS', w * 0.075, h * 0.145);
    ctx.fillStyle = '#fffaf0';
    ctx.font = `900 ${Math.min(w * 0.075, h * 0.105)}px ${FONT}`;
    ctx.fillText('FLIGHT', w * 0.07, h * 0.24);
    ctx.fillStyle = 'rgba(255,250,238,0.66)';
    ctx.font = `800 ${Math.min(w * 0.022, h * 0.028)}px ${FONT}`;
    ctx.fillText('THE FOLD RUN · BANK WITH YOUR PHONE', w * 0.075, h * 0.29);

    ctx.fillStyle = 'rgba(255,250,238,0.55)';
    ctx.font = `700 ${Math.min(w * 0.015, h * 0.018)}px ${FONT}`;
    ctx.fillText('TILT TO BANK  ·  SWING TO BOOST  ·  F TO FOLD', w * 0.075, h * 0.913);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,250,238,0.38)';
    ctx.fillText('BURNING GATES · PAPER RIVALS · ONE SHOT PER SHEET', w * 0.925, h * 0.913);
    ctx.restore();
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
      skim: run.skim,
      items: [...run.inventory],
      bumps: run.bumps,
      live: this.phoneLive(),
    };
  }

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('lostpointercapture', this.releaseTouch);
    window.removeEventListener('resize', this.onResize);
    this.canvas.style.touchAction = this.previousTouchAction;
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    this.observer?.disconnect();
    if (this.audio) this.audio.close().catch(() => {});
  }
}
