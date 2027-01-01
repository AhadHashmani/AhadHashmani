/**
 * Paper Grand Prix on the big screen.
 *
 * One canvas split into as many views as there are racers: each racer gets a
 * camera, its own stretch of circuit and its own HUD, so four people on four
 * phones are looking at the same race from four seats. With one phone the empty
 * seats are filled by paper rivals, which keeps the mode playable solo.
 *
 * The circuit is real. `shared/circuit.js` supplies a closed loop of centre-line
 * samples; this renderer projects them through the camera, so the road bends
 * exactly where the physics says it bends, and the minimap is the same shape.
 *
 * A lap is two vehicles:
 *   GLIDER the ramp launches you; wings out, rings to thread, cloud sea below
 *   BOAT   splashdown into the harbour; sail trimmed, buoys, lighthouse
 *
 * Everything is folded paper: the stands are folded card, the crowd are paper
 * dolls, the sea is creased tissue, the kart is a paper model with inked edges.
 */
import { RaceRun, RACE, ITEMS, TRACKS, LEGS, legAt, legProgress, DRIFT_TIERS, driftTierOf } from '/AhadHashmani/shared/race.js';
import { CIRCUIT } from '/AhadHashmani/shared/circuit.js';
import { MotionReader } from '/AhadHashmani/shared/motion.js';
import { PALETTES } from './avatar.js';
import { Hinge } from './paper-motion.js';
import { FoldFx } from './fold/fx.js';
import { PaperGrade } from './fold/forge.js';

const INK = '#252a36';
const PAPER = '#f8f2e2';
const ACCENT = '#e4572e';
const GOLD = '#ffc94d';
const FONT = '"Baloo 2", ui-rounded, system-ui, sans-serif';
const ITEM_SHORT = { ball: 'WRECKER', flame: 'FLAME', shredder: 'SHRED', jet: 'JET' };
const ITEM_COLOR = { ball: '#8fa3b8', flame: '#ff7a2e', shredder: '#e6e0d0', jet: '#6fc3ff' };
const ITEM_ROLL = ['ball', 'flame', 'shredder', 'jet'];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

function folded(ctx, pts, fill, stroke = 'rgba(35,39,51,0.42)', width = 1) {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function panel(ctx, x, y, w, h, { fill = PAPER, stroke = 'rgba(35,39,51,0.18)', radius = 10, shadow = 0 } = {}) {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  if (shadow) {
    ctx.shadowColor = 'rgba(20,22,30,0.28)';
    ctx.shadowBlur = shadow;
    ctx.shadowOffsetY = shadow * 0.35;
  }
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.restore();
}

function label(ctx, str, x, y, size, color, align = 'left', weight = 800) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.fillText(str, x, y);
}

/** Greedy word wrap for the death card; Canvas has no text layout of its own. */
function wrapText(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

export class RaceGame {
  constructor({ canvas, socket, players = [], track = 'harbour', onEnd }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socket;
    this.onEnd = onEnd;
    this.trackId = TRACKS.some((t) => t.id === track) ? track : 'harbour';

    this.run = new RaceRun({
      players,
      track: this.trackId,
      bigFold: true,
      onEvent: (e) => this.handleEvent(e),
    });
    this.track = this.run.track;
    this.closed = false;
    import('./regatta.js').then(({ makeRegatta }) => {
      if (!this.closed) this.regatta = makeRegatta(this.track);
    }).catch(() => { /* Canvas scenery remains available without WebGL. */ });

    this.readers = new Map();
    this.tilts = new Map();
    // One damped paper hinge per seat: the body rolls after the steering input
    // instead of snapping to it, which is what makes the karts feel like card.
    this.bodyHinges = new Map();
    this.reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.lastPacket = new Map();
    this.keys = { left: false, right: false, drift: false };
    this.mouseTilt = 0;
    this.useMouse = false;

    this.particles = [];
    this.sparks = [];
    this.floaters = [];
    // Foldverse effects and the print grade. The grade's speed lines follow the
    // fastest seat, so a four-way split still feels like one race.
    this.fold = new FoldFx({ seed: 37, limit: 620 });
    this.gradeFx = new PaperGrade({ seed: 41, grain: 0.13, vignette: 0.17, leak: 0.05 });
    this.flash = 0;
    this.shake = 0;
    this.time = 0;
    this.raf = null;
    this.lastFrame = 0;
    this.ended = false;
    this.overShown = false;
    this.audio = null;
    this.overlay = { count: null, value: 0, lap: 0, lapUntil: 0 };
    this.death = null;
    this.bigFold = null;
    this.bigFoldSnapshot = null;
    this.bigFoldSnapshotting = false;
    this.legBanner = { text: '', sub: '', until: 0, color: ACCENT };
    this.folds = new Map();
    this.legsSeen = new Map(this.run.racers.map((r) => [r.slot, r.leg]));
    this.legFlash = 0;
    this.map = CIRCUIT.mapPoints(0.1);
    this.mapLength = CIRCUIT.length;
    this.cache = new Map();
    this.cacheBytes = 0;
    this.vignettes = new Map();
    this.debug = new URLSearchParams(location.search).has('debug');
    this.fps = 60;
    this.frameMs = 16.7;
    // Read-only QA handle, like the flight mode's. Drop a grid onto a leg or
    // inspect a frame from the console without changing the game.
    window.__race = this;

    this.bind();
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    requestAnimationFrame(() => this.resize());
    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);

    // A QA hook: drop the grid straight onto the sky or the sea to look at a
    // leg without driving two minutes of tarmac. Never referenced by the game.
    const q = new URLSearchParams(location.search);
    const startLeg = LEGS.find((l) => l.id === q.get('leg'));
    if (startLeg) {
      this.run.racers.forEach((r, i) => {
        r.s = startLeg.from + 26 + i * 1.6;
        r.leg = startLeg.id;
      });
      this.legBanner = {
        text: `LEG ${LEGS.indexOf(startLeg) + 1} · ${startLeg.label.toUpperCase()}`,
        sub: startLeg.blurb,
        until: this.time + 2.6,
        color: startLeg.color,
      };
    }
    this.legsSeen = new Map(this.run.racers.map((r) => [r.slot, r.leg]));
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  bind() {
    this.onKeyDown = (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = true;
      else if (k === 'arrowright' || k === 'd') this.keys.right = true;
      else if (k === ' ' || k === 'enter') {
        e.preventDefault();
        this.boost(0);
      } else if (k === 'f' || k === 'shift') {
        e.preventDefault();
        this.useItem(0);
      } else if (k === 'f3') {
        e.preventDefault();
        this.debug = !this.debug;
      }
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = false;
      else if (k === 'arrowright' || k === 'd') this.keys.right = false;
    };
    this.previousTouchAction = this.canvas.style.touchAction;
    this.canvas.style.touchAction = 'none';
    this.releaseTouch = (e) => {
      if (e.isPrimary && e.pointerType !== 'mouse') this.mouseTilt = 0;
    };
    this.onPointerMove = (e) => {
      if (!e.isPrimary || e.pointerType !== 'mouse' && !this.canvas.hasPointerCapture(e.pointerId)) return;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseTilt = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
      this.useMouse = true;
    };
    this.onPointerDown = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const item = this.itemRect;
      if (item && e.clientX - rect.left >= item.x && e.clientY - rect.top <= item.bottom
          && e.clientX - rect.left <= item.right) {
        this.useItem(0);
        return;
      }
      if (e.pointerType !== 'mouse') this.canvas.setPointerCapture(e.pointerId);
      this.onPointerMove(e);
      this.boost(0);
    };
    this.onResize = () => this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('lostpointercapture', this.releaseTouch);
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
      this.tilts.set(slot, Number.isFinite(sample.steer) ? clamp(sample.steer, -1, 1) : tilt);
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
    this.dpr = dpr;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** A cached corner vignette: one gradient per viewport size, not per frame. */
  vignette(w, h) {
    const key = `${w}x${h}`;
    let c = this.vignettes.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(w / 2, h * 0.48, Math.min(w, h) * 0.3, w / 2, h * 0.52, Math.max(w, h) * 0.74);
    grad.addColorStop(0, 'rgba(8,6,14,0)');
    grad.addColorStop(0.64, 'rgba(8,6,14,0.05)');
    grad.addColorStop(1, 'rgba(8,6,14,0.38)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    this.vignettes.set(key, c);
    return c;
  }

  steerOf(racer) {
    if (!racer.human) return this.run.input.get(racer.slot)?.steer ?? 0;
    if (racer.slot === 0 && this.keys.left) return -1;
    if (racer.slot === 0 && this.keys.right) return 1;
    // A lost packet stream should coast back to centre, never hold a turn.
    const age = performance.now() - (this.lastPacket.get(racer.slot) ?? -Infinity);
    if (age < 450) return (this.tilts.get(racer.slot) ?? 0) * clamp((450 - age) / 250, 0, 1);
    // A lone screen still races: the mouse is a steering wheel.
    if (racer.slot === 0 && this.useMouse) return this.mouseTilt;
    return 0;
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

  /** The phone is the second screen: sheets left, place and lap. */
  hud() {
    const phase = this.run.bigFold?.phase;
    const folding = phase && phase !== 'idle' && phase !== 'done';
    // The relay broadcasts one HUD. Each phone picks its own seat even
    // while two players are on opposite sides of the shoreline.
    const seats = {};
    for (const { slot, place, human } of this.run.standings()) {
      if (!human) continue;
      const r = this.run.racer(slot);
      seats[slot] = {
        terrain: r.leg,
        item: r.item,
        big: folding ? 'CRANE' : `${Math.max(0, r.hp)}/${r.maxHp}`,
        small: folding ? 'THE BIG FOLD' : `${place}${['st', 'nd', 'rd', 'th'][Math.min(3, place - 1)]} · ${r.kills || 0} KO`,
        detail: folding ? 'hold the crease' : `lap ${r.lap}/${this.run.laps}`,
        progress: clamp((r.s - r.gridS) / (RACE.length * this.run.laps), 0, 1),
      };
    }
    return { game: 'race · gp', ...seats[0], seats };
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
      if (e.slot === 0) {
        this.shake = Math.max(this.shake, e.item === 'jet' ? 7 : 4);
        this.flash = Math.max(this.flash, 0.12);
        this.gradeFx.punch({ flash: 0.1, color: ITEM_COLOR[e.item], streaks: e.item === 'jet' ? 1 : 0.5, registration: 0.25 });
      }
      this.driftBurst(e.racer, ITEM_COLOR[e.item] || GOLD, 18);
      this.float(e.racer, ITEMS[e.item]?.label || e.item, ACCENT);
      this.socket?.emit('command', { type: 'item', item: null, target: e.slot });
    } else if (e.type === 'burn') {
      this.sound('burn');
      this.flash = Math.max(this.flash, 0.22);
      if (e.racer?.slot === 0) this.gradeFx.punch({ flash: 0.18, color: '#ffb070', ink: 0.2, registration: 0.4 });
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
      this.fold.burst('tornEdge', this.w / 2, this.h * 0.5, { scale: 1.1, amount: 0.7 });
      this.gradeFx.punch({ flash: 0.12, streaks: 0.8, ink: 0.2, registration: 0.35 });
    } else if (e.type === 'damage') {
      this.float(e.racer, `${e.hp}/${RACE.maxHp} SHEETS`, e.hp === 1 ? ACCENT : '#5c6b7a');
      if (e.hp === 1) this.shake = Math.max(this.shake, 4);
    } else if (e.type === 'death') {
      const killer = e.slot === null ? null : this.run.racer(e.slot)?.name;
      this.sound('shred');
      this.sound('smack');
      this.flash = Math.max(this.flash, 0.35);
      this.shake = Math.max(this.shake, 14);
      this.ashBurst(e.racer, 48);
      this.fold.burst('creaseBoom', this.w / 2, this.h * 0.54, { scale: 1.2, amount: 1.15 });
      this.fold.burst('inkSplat', this.w / 2, this.h * 0.54, { scale: 1.1, amount: 0.9 });
      this.fold.burst('paperFirework', this.w * 0.42, this.h * 0.36, { amount: 0.8 });
      this.gradeFx.punch({ flash: 0.22, color: '#ffd8c4', streaks: 1, ink: 0.55, registration: 0.7 });
      this.death = {
        quip: e.quip,
        victim: e.racer?.name || 'A racer',
        killer,
        multi: e.multi || 0,
        until: this.time + 4.2,
      };
      this.socket?.emit('feedback', {
        type: 'death', quip: e.quip, victim: this.death.victim, killer, multi: this.death.multi,
        target: Number.isInteger(e.victim) ? e.victim : null,
      });
    } else if (e.type === 'respawn') {
      if (e.slot === 0) this.float(e.racer, 'UNFOLDED', GOLD);
    } else if (e.type === 'lap') {
      if (e.slot === 0) this.sound('lap');
      this.overlay.lap = Math.min(this.run.laps, e.lap);
      this.overlay.lapUntil = this.time + 1.6;
    } else if (e.type === 'finish') {
      this.sound('finish');
      if (e.slot === 0) {
        const suffix = e.place === 1 ? 'st' : e.place === 2 ? 'nd' : e.place === 3 ? 'rd' : 'th';
        this.overlay.finish = `FINISH · ${e.place}${suffix}`;
        this.overlay.finishUntil = this.time + 3.2;
        this.fold.burst('confetti', this.w / 2, this.h * 0.14, { amount: 2.2, scale: 1.2 });
        this.gradeFx.punch({ flash: e.place === 1 ? 0.3 : 0.14, streaks: 1, registration: 0.5 });
      }
    } else if (e.type === 'over') {
      this.ended = true;
      this.overShown = true;
      this.fold.burst('confetti', this.w / 2, this.h * 0.12, { amount: 3, scale: 1.35 });
      this.fold.burst('paperFirework', this.w * 0.3, this.h * 0.3, { amount: 1.2 });
      this.fold.burst('paperFirework', this.w * 0.72, this.h * 0.24, { amount: 1.2 });
      this.gradeFx.punch({ flash: 0.34, streaks: 1, ink: 0.25, registration: 0.6 });
    } else if (e.type === 'boost') {
      if (e.slot === 0) this.sound('boost');
      if (e.slot === 0) {
        this.fold.burst('starPop', this.w / 2, this.h * 0.9, { amount: 0.8, tint: '#ffc94d' });
        this.gradeFx.punch({ flash: 0.08, streaks: 0.7 });
      }
    } else if (e.type === 'rocket') {
      if (e.slot === 0) {
        this.sound('boost');
        this.sound('drift');
        this.shake = Math.max(this.shake, 6);
        this.float(e.racer, 'ROCKET START', GOLD);
      }
      this.driftBurst(e.racer, GOLD, 18);
      this.fold.burst('starPop', this.w / 2, this.h * 0.88, { amount: 1, tint: '#ffc94d' });
    } else if (e.type === 'gate' && e.hit) {
      if (e.slot === 0) this.sound(e.turbo ? 'boost' : 'pad');
      if (e.racer.human) {
        this.driftBurst(e.racer, e.turbo ? GOLD : '#76ffde', e.turbo ? 24 : 8);
        if (e.turbo) this.float(e.racer, 'TRIPLE BOOST', GOLD);
      }
    } else if (e.type === 'pad') {
      if (e.slot === 0) {
        this.sound('pad');
        this.shake = Math.max(this.shake, 4);
        this.float(e.racer, 'PAD!', GOLD);
      }
      this.driftBurst(e.racer, GOLD, 12);
    } else if (e.type === 'drift') {
      if (e.slot === 0) this.sound('drift');
      const tier = e.tier || 0;
      const names = ['MINI-TURBO', 'TURBO', 'SUPER TURBO', 'ULTRA TURBO'];
      const color = tier >= 3 ? '#ff9de2' : tier === 2 ? '#7fc8ff' : '#ffd27a';
      this.float(e.racer, names[tier] || 'MINI-TURBO', color);
      this.driftBurst(e.racer, color, 10 + Math.round(e.power * 10) + tier * 4);
    } else if (e.type === 'draft') {
      if (e.slot === 0) this.sound('draft');
      this.float(e.racer, 'SLIPSTREAM', '#bfeaff');
    } else if (e.type === 'jump') {
      if (e.slot === 0) this.sound('jump');
      this.flash = Math.max(this.flash, 0.16);
      this.foldBurst(e.racer, 12);
      this.float(e.racer, 'FOLD!', GOLD);
    } else if (e.type === 'land') {
      if (e.slot === 0) this.sound('land');
      this.dustBurst(e.racer, e.air > 0.5 ? 24 : 12);
      this.float(e.racer, e.air > 0.5 ? 'BIG AIR' : 'NICE AIR', PAPER);
      if (e.slot === 0) this.shake = Math.max(this.shake, 3);
    } else if (e.type === 'bigfold') {
      this.handleBigFold(e);
    } else if (e.type === 'leg') {
      const leg = LEGS.find((l) => l.id === e.leg) || LEGS[0];
      this.folds.set(e.slot, { from: this.lastLegOf(e.slot), to: e.leg, t: 0.85, max: 0.85 });
      this.legsSeen.set(e.slot, e.leg);
      if (e.slot === 0) {
        this.sound('leg');
        this.legFlash = 0.55;
        this.legBanner = {
          text: `LEG ${LEGS.indexOf(leg) + 1} · ${leg.label.toUpperCase()}`,
          sub: leg.id === 'water' ? 'Turn hard, then center to boost' : 'Chain three rings for a boost',
          until: this.time + 2.1,
          color: leg.color,
        };
      }
    }
  }

  /**
   * The Big Fold is a short cinematic between the countdown and the next leg.
   * The simulation holds still; this method owns the paper theatre: a snapshot
   * of the old view folds away in strips, a new map sheet irons itself out,
   * then the four seats cross it as cranes.
   */
  handleBigFold(e) {
    if (e.phase === 'countdown') {
      this.bigFold = { phase: 'countdown', value: e.value ?? 3, total: e.total ?? 3, at: this.time };
      this.sound('count', e.value || 1);
      return;
    }
    if (e.phase === 'fold') {
      // Capture the last live frame without carrying HUD text into the folds.
      this.captureBigFoldSnapshot();
      this.bigFold = { phase: 'fold', at: this.time, duration: e.duration || 1.4 };
      this.shake = Math.max(this.shake, 10);
      this.sound('leg');
      this.sound('jump');
      return;
    }
    if (e.phase === 'flight') {
      this.bigFold = { phase: 'flight', at: this.time, duration: e.duration || 4.2 };
      this.sound('go');
      return;
    }
    if (e.phase === 'resume') {
      this.bigFold = { phase: 'resume', at: this.time, duration: e.duration || 0.9 };
      this.sound('leg');
      return;
    }
    if (e.phase === 'done') {
      this.bigFold = null;
      this.bigFoldSnapshot = null;
    }
  }

  captureBigFoldSnapshot() {
    const previous = this.bigFold;
    this.bigFold = null;
    this.bigFoldSnapshotting = true;
    try {
      this.draw();
      const snap = document.createElement('canvas');
      snap.width = this.canvas.width;
      snap.height = this.canvas.height;
      snap.getContext('2d').drawImage(this.canvas, 0, 0);
      this.bigFoldSnapshot = snap;
    } finally {
      this.bigFoldSnapshotting = false;
      this.bigFold = previous;
    }
  }

  drawBigFold() {
    const bf = this.bigFold;
    if (!bf) return;
    const { ctx, w, h } = this;
    const age = this.time - bf.at;

    if (bf.phase === 'countdown') {
      const size = Math.min(w * .054, h * .065, 42);
      const y = h * .23;
      panel(ctx,w/2-size*4.1,y-size*.94,size*8.2,size*1.85,
        {fill:'#202435eb',stroke:GOLD,radius:size*.32,shadow:0});
      label(ctx,'THE BIG FOLD',w/2-size*.65,y+size*.22,size*.73,PAPER,'center');
      label(ctx,String(bf.value),w/2+size*3.14,y+size*.42,size*1.23,GOLD,'center');
      return;
    }

    if (this.regatta && bf.phase !== 'resume') {
      const folding = bf.phase === 'fold';
      const t = clamp(age/bf.duration,0,1);
      const flight = folding ? 0 : t;
      const distance = this.run.racers[0].s + flight*74;
      if (this.regatta.draw(ctx,w,h,this.time,distance,false,0,flight)) {
        const snap = this.bigFoldSnapshot;
        if (folding && snap) {
          // Joined accordion pleats. The printed course remains on the
          // facets as the paper folds toward the centre and takes flight.
          const ease = t*t*(3-2*t);
          const width = w * (1 - ease*.99) / 10;
          const thickness = Math.sin(t*Math.PI)*h*.11;
          for (let i=0; i<10; i++) {
            const x = w/2 + (i-5)*width;
            const sign = i%2 ? 1 : -1;
            ctx.save();
            ctx.globalAlpha = clamp(4*(1-t),0,1);
            ctx.translate(x, h*(.5-ease*.28)-sign*thickness/2);
            ctx.transform(1, sign*thickness/width, 0, 1-ease*.62, 0, 0);
            ctx.drawImage(snap, i*snap.width/10,0,snap.width/10,snap.height,0,-h/2,width+.5,h);
            ctx.fillStyle = sign>0 ? '#311d42' : '#ffefbf';
            ctx.globalAlpha *= Math.sin(t*Math.PI)*.39;
            ctx.fillRect(0,-h/2,width,h);
            ctx.restore();
          }
        }
        const size = Math.min(w*.066,h*.078);
        ctx.save();
        ctx.globalAlpha = folding ? clamp((t-.55)*3,0,1) : clamp((1-flight)*5,0,1);
        ctx.fillStyle = '#201731';
        ctx.fillRect(0,0,w,h*.055);
        ctx.fillRect(0,h*.945,w,h*.055);
        ctx.shadowColor = '#231831';
        ctx.shadowBlur = 8;
        label(ctx,'THE BIG FOLD',w/2,h*.854,size,PAPER,'center');
        label(ctx,flight>.63 ? 'GET READY TO STEER' : this.track.name.toUpperCase(),
          w/2,h*.904,Math.max(12,size*.34),GOLD,'center');
        ctx.restore();
        return;
      }
    }

    if (bf.phase === 'fold') {
      const p = clamp(age / (bf.duration || 1.4), 0, 1);
      // The cinematic takes over the screen: the old world survives only as
      // the snapshot strips that are being folded away.
      ctx.fillStyle = '#1c1f28';
      ctx.fillRect(0, 0, w, h);
      // New sheet underneath: the old strips shrink and reveal the freshly
      // ironed course, including the next leg's colours.
      this.drawMapSheet(w * 0.06, h * 0.16, w * 0.88, h * 0.56, clamp((p - 0.12) / 0.45, 0, 1), p);
      const snap = this.bigFoldSnapshot;
      if (snap) {
        const strips = 12;
        const sw = w / strips;
        for (let i = 0; i < strips; i += 1) {
          const side = i < strips / 2 ? -1 : 1;
          const local = (i % (strips / 2)) / (strips / 2);
          const angle = p * Math.PI * (0.38 + local * 0.52);
          const sx = Math.cos(angle);
          const toward = -side * p * w * 0.26;
          const lift = side * Math.sin(angle) * h * 0.2 * (1 - local * 0.35);
          ctx.save();
          ctx.translate(i * sw + sw / 2 + toward, h / 2 + lift);
          ctx.rotate(side * p * 0.13);
          ctx.scale(Math.max(0.02, Math.abs(sx)), 1);
          ctx.globalAlpha = Math.max(0, 1 - p * 2.05);
          ctx.drawImage(snap, (i * snap.width) / strips, 0, snap.width / strips, snap.height, -sw / 2, -h / 2, sw, h);
          ctx.restore();
          // A scored edge on each fold, brightest before the sheet closes.
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - p * 1.8) * 0.65;
          ctx.strokeStyle = GOLD;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(i * sw, 0);
          ctx.lineTo(i * sw + Math.sin(this.time * 5 + i) * sw * 0.2, h);
          ctx.stroke();
          ctx.restore();
        }
        // The spine of the book: one hard crease down the middle.
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.8;
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, h);
        ctx.stroke();
        ctx.restore();
      }
      if (p > 0.52) {
        ctx.save();
        ctx.globalAlpha = Math.sin(clamp((p - 0.52) / 0.48, 0, 1) * Math.PI) * 0.5;
        ctx.fillStyle = '#fffdf4';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      panel(ctx, w * 0.24, h * 0.7, w * 0.52, h * 0.11, { fill: 'rgba(24,26,34,0.84)', radius: 12, stroke: GOLD, shadow: 0 });
      label(ctx, 'THE MAP IS FOLDING', w / 2, h * 0.75, Math.min(22, w * 0.048), PAPER, 'center');
      label(ctx, 'NEW CREASE · NEW LINE', w / 2, h * 0.783, Math.min(10, w * 0.021), 'rgba(248,242,226,0.65)', 'center', 700);
      return;
    }

    if (bf.phase === 'flight') {
      const p = clamp(age / (bf.duration || 4.2), 0, 1);
      // A clean paper sky: the race is not underneath the new sheet.
      const paperSky = ctx.createLinearGradient(0, 0, 0, h);
      paperSky.addColorStop(0, '#7fb9d6');
      paperSky.addColorStop(0.52, '#cfe6dc');
      paperSky.addColorStop(1, '#f8f2e2');
      ctx.fillStyle = paperSky;
      ctx.fillRect(0, 0, w, h);
      // A low sun and soft cloud bands keep the new map feeling like paper.
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      ctx.arc(w * 0.72, h * 0.16, Math.max(22, w * 0.07), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,253,244,0.7)';
      for (let i = 0; i < 3; i += 1) {
        ctx.beginPath();
        ctx.ellipse(w * (0.2 + i * 0.3), h * (0.22 + i * 0.035), w * 0.14, h * 0.014, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      this.drawMapSheet(w * 0.08, h * 0.44, w * 0.84, h * 0.3, 0.95, p);
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, 'rgba(37,42,54,0.12)');
      sky.addColorStop(0.58, 'rgba(24,26,34,0.03)');
      sky.addColorStop(1, 'rgba(24,26,34,0.45)');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      // Wind lines.
      ctx.save();
      ctx.strokeStyle = 'rgba(255,253,244,0.2)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 14; i += 1) {
        const yy = h * (0.14 + i * 0.032) + Math.sin(this.time * 2 + i) * 8;
        const xx = (this.time * 80 + i * 137) % (w + 160) - 80;
        ctx.beginPath();
        ctx.moveTo(xx, yy);
        ctx.lineTo(xx + 54 + (i % 3) * 20, yy);
        ctx.stroke();
      }
      ctx.restore();
      const colors = [ACCENT, '#3d5a9b', '#6f8f5f', '#ffc94d'];
      const cranes = Math.min(6, Math.max(1, this.run.racers.length));
      const craneTags = [];
      for (let i = 0; i < cranes; i += 1) {
        const x = w * (0.5 + (i - (cranes - 1) / 2) * 0.18) + Math.sin(this.time * 0.8 + i * 1.7) * w * 0.035;
        const y = h * (0.22 + (i % 2) * 0.13 + Math.sin(p * Math.PI) * 0.04) + Math.cos(this.time * 2.2 + i) * 8;
        const size = Math.min(104, w * 0.17);
        this.drawFoldCrane(x, y, size, colors[i % colors.length], i, i === 0);
        const raw = String(this.run.racers[i]?.name || `SEAT ${i + 1}`).replace(/["“”]/g, '').trim().split(/\s+/).filter(Boolean);
        const tag = raw.length > 1 ? `${raw[0]} ${raw[raw.length - 1][0]}.` : raw[0];
        craneTags.push({ text: tag.toUpperCase().slice(0, 16), x, y: y + size * 0.76 });
      }
      for (const tag of craneTags) {
        const fs = Math.max(8, w * 0.018);
        ctx.save();
        ctx.font = `800 ${fs}px ui-sans-serif, system-ui, sans-serif`;
        const tw = ctx.measureText(tag.text).width;
        panel(ctx, tag.x - tw / 2 - 7, tag.y, tw + 14, fs + 9, { fill: 'rgba(24,26,34,0.68)', radius: 5, stroke: 'rgba(255,201,77,0.55)', shadow: 0 });
        ctx.fillStyle = PAPER;
        ctx.textAlign = 'center';
        ctx.fillText(tag.text, tag.x, tag.y + fs + 1);
        ctx.restore();
      }
      panel(ctx, w * 0.25, h * 0.75, w * 0.5, h * 0.1, { fill: 'rgba(24,26,34,0.86)', radius: 12, stroke: GOLD, shadow: 0 });
      label(ctx, 'CRANE FLIGHT', w / 2, h * 0.795, Math.min(20, w * 0.043), GOLD, 'center');
      const flightLeft = Math.min(Math.max(1, Math.floor(bf.duration || 4.2)), Math.max(1, Math.ceil((1 - p) * (bf.duration || 4.2))));
      label(ctx, `FLIGHT ${flightLeft} · HOLD THE CREASE`, w / 2, h * 0.825, Math.min(10, w * 0.021), PAPER, 'center', 700);
      return;
    }

    if (bf.phase === 'resume') {
      const k = clamp(age / (bf.duration || 0.9), 0, 1);
      ctx.save();
      ctx.globalAlpha = (1 - k) * 0.78;
      ctx.fillStyle = '#fffdf4';
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = (1 - k);
      label(ctx, 'UNFOLD!', w / 2, h * 0.48, Math.min(54, w * 0.12), ACCENT, 'center');
      label(ctx, 'BACK ON THE LINE', w / 2, h * 0.54, Math.min(12, w * 0.025), '#252a36', 'center', 700);
      ctx.restore();
    }
  }

  /** The new course sheet: a folded-paper map that irons flat under the fold. */
  drawMapSheet(x, y, w, h, alpha, progress) {
    if (alpha <= 0.01) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate((1 - progress) * -0.08);
    ctx.scale(0.86 + progress * 0.14, 0.86 + progress * 0.14);
    ctx.translate(-w / 2, -h / 2);
    panel(ctx, 0, 0, w, h, { fill: 'rgba(248,242,226,0.96)', radius: 14, stroke: 'rgba(24,26,34,0.7)', shadow: 0 });
    // Faint score lines, like the back of a folded poster.
    ctx.strokeStyle = 'rgba(24,26,34,0.09)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo((w * i) / 4, 0);
      ctx.lineTo((w * i) / 4, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (h * i) / 4);
      ctx.lineTo(w, (h * i) / 4);
      ctx.stroke();
    }
    const pad = 12;
    // The new sheet is a new crease, not a screenshot of the old route: a
    // folded, track-specific figure is pressed into the paper. Harbour folds a
    // broad two-lobed sheet; Volcano folds a tighter three-lobed one.
    const seed = this.track?.id === 'volcano' ? 1.7 : this.track?.id === 'harbour' ? 0.6 : 1.1;
    const lobes = this.track?.id === 'volcano' ? 3 : 2;
    const routeLength = this.map[this.map.length - 1]?.s || RACE.length;
    const crease = Array.from({ length: 56 }, (_, i) => {
      const t = (i / 56) * Math.PI * 2;
      const x = 0.5 + Math.cos(t) * 0.36 + Math.sin(t * 2 + seed) * 0.035;
      const y = 0.5 + Math.sin(t * lobes) * 0.23 + Math.cos(t + seed) * 0.04;
      return { s: (i / 56) * routeLength, x: clamp(x, 0.04, 0.96), y: clamp(y, 0.04, 0.96) };
    });
    for (const leg of LEGS) {
      ctx.beginPath();
      let started = false;
      for (const p of crease) {
        if (p.s < leg.from || p.s >= leg.to) continue;
        const px = pad + p.x * (w - pad * 2);
        const py = pad + p.y * (h - pad * 2);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = leg.color;
      ctx.lineWidth = Math.max(2, w * 0.009);
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(228,87,46,0.8)';
    ctx.lineWidth = Math.max(1.5, w * 0.005);
    ctx.beginPath();
    ctx.moveTo(pad, h - pad);
    ctx.lineTo(w - pad, pad);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = 'rgba(24,26,34,0.55)';
    ctx.font = `800 ${Math.max(8, w * 0.025)}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('PAPER LEAGUE · NEW CREASE', pad, h - 10);
    ctx.restore();
  }

  /** A crane folded out of four facets, with the centre forming the flock. */
  drawFoldCrane(x, y, size, color, index, leader) {
    const { ctx } = this;
    const flap = Math.sin(this.time * 8 + index * 1.4) * 0.5 + 0.75;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(this.time * 0.9 + index) * 0.1);
    ctx.scale(leader ? 1 : 0.78, leader ? 1 : 0.78);
    // Wings.
    folded(ctx, [[0, -size * 0.08], [size * 0.82, -size * 0.42 * flap], [size * 0.3, size * 0.08], [size * 0.12, size * 0.16]], shade(color, 1.12));
    folded(ctx, [[0, -size * 0.08], [-size * 0.82, -size * 0.42 * flap], [-size * 0.3, size * 0.08], [-size * 0.12, size * 0.16]], shade(color, 0.82));
    // Body and tail.
    folded(ctx, [[0, -size * 0.2], [size * 0.17, 0], [0, size * 0.13], [-size * 0.17, 0]], '#fffdf4');
    folded(ctx, [[0, size * 0.08], [size * 0.38, size * 0.38], [0, size * 0.28], [-size * 0.38, size * 0.38]], shade(color, 0.9));
    // Long trailing legs, the silhouette that makes the fold read as a crane.
    folded(ctx, [[-size * 0.08, size * 0.17], [-size * 0.24, size * 0.7], [-size * 0.16, size * 0.72], [-size * 0.02, size * 0.2]], '#fffdf4', 'rgba(35,39,51,0.45)', 0.012);
    folded(ctx, [[size * 0.08, size * 0.17], [size * 0.28, size * 0.66], [size * 0.2, size * 0.69], [size * 0.02, size * 0.2]], '#fffdf4', 'rgba(35,39,51,0.45)', 0.012);
    // Neck and head.
    folded(ctx, [[size * 0.08, -size * 0.12], [size * 0.3, -size * 0.62], [size * 0.38, -size * 0.55], [size * 0.2, -size * 0.04]], '#fffdf4');
    folded(ctx, [[size * 0.3, -size * 0.62], [size * 0.48, -size * 0.67], [size * 0.38, -size * 0.53]], GOLD);
    ctx.restore();
  }

  lastLegOf(slot) {
    return this.legsSeen.get(slot) || LEGS[0].id;
  }

  /** A word that pops over a racer and drifts up. */
  float(racer, text, color) {
    this.floaters.push({ slot: racer.slot, text, color, life: 1.5, max: 1.5 });
  }

  ashBurst(racer, count) {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * TAU;
      const speed = 40 + Math.random() * 200;
      this.particles.push({
        slot: racer.slot,
        x: 0,
        y: 0,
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

  driftBurst(racer, color, count) {
    for (let i = 0; i < count; i += 1) {
      this.sparks.push({
        slot: racer.slot,
        x: (Math.random() - 0.5) * 60,
        y: 30 + Math.random() * 16,
        vx: (Math.random() - 0.5) * 140,
        vy: -40 - Math.random() * 120,
        life: 0.3 + Math.random() * 0.4,
        max: 0.7,
        size: 1.5 + Math.random() * 2.6,
        color,
      });
    }
  }

  /** White fold-lines snapping off the kart as it takes a ramp. */
  foldBurst(racer, count) {
    for (let i = 0; i < count; i += 1) {
      const side = i % 2 ? 1 : -1;
      this.sparks.push({
        slot: racer.slot,
        x: (Math.random() - 0.5) * 40,
        y: 10 + Math.random() * 24,
        vx: side * (40 + Math.random() * 120),
        vy: -80 - Math.random() * 140,
        life: 0.35 + Math.random() * 0.35,
        max: 0.7,
        size: 1.6 + Math.random() * 2.2,
        color: i % 3 ? '#fffdf4' : GOLD,
      });
    }
  }

  /** Paper dust where the kart lands. */
  dustBurst(racer, count) {
    const colors = ['#f8f2e2', '#e7dcc4', '#cfc4ac', this.track.edge];
    for (let i = 0; i < count; i += 1) {
      const side = i % 2 ? 1 : -1;
      this.sparks.push({
        slot: racer.slot,
        x: side * (12 + Math.random() * 34),
        y: 34 + Math.random() * 6,
        vx: side * (50 + Math.random() * 170),
        vy: -20 - Math.random() * 90,
        life: 0.35 + Math.random() * 0.4,
        max: 0.75,
        size: 2 + Math.random() * 3.4,
        color: colors[i % colors.length],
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
    else if (kind === 'pad') sweep('square', 240, 880, 0.18, 0.06);
    else if (kind === 'drift') sweep('triangle', 420, 980, 0.24, 0.06);
    else if (kind === 'draft') sweep('sine', 260, 620, 0.32, 0.035);
    else if (kind === 'leg') sweep('triangle', 300, 760, 0.4, 0.07);
    else if (kind === 'jump') sweep('triangle', 300, 960, 0.16, 0.07);
    else if (kind === 'land') sweep('sine', 190, 62, 0.16, 0.08);
  }

  /* ── loop ──────────────────────────────────────────────────────────────── */

  loop(now) {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.fps = this.fps * 0.9 + (1 / Math.max(dt, 1 / 240)) * 0.1;

    for (const racer of this.run.racers) {
      if (racer.human) this.run.setSteer(racer.slot, this.steerOf(racer));
    }
    if (!this.ended) this.run.step(dt);
    this.updateBodyHinges(dt);
    // Belt and braces: if a state change ever lands without its event, the
    // finish card and the result hand-off must still happen.
    if (this.run.state === 'over' && !this.ended) {
      this.ended = true;
      this.overShown = true;
    }

    for (const [slot, f] of this.folds) {
      f.t -= dt;
      if (f.t <= 0) this.folds.delete(slot);
    }

    this.flash = Math.max(0, this.flash - dt * 2.4);
    this.legFlash = Math.max(0, this.legFlash - dt * 1.8);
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
    for (const s of this.sparks) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 380 * dt;
      s.life -= dt;
    }
    this.sparks = this.sparks.filter((s) => s.life > 0).slice(-160);
    for (const f of this.floaters) f.life -= dt;
    this.floaters = this.floaters.filter((f) => f.life > 0);
    this.fold.update(dt, { floor: this.h * 0.94, width: this.w, height: this.h });
    this.gradeFx.update(dt);
    const fastest = Math.max(0, ...this.run.racers.map((r) => (r?.v || 0)));
    this.gradeFx.streaks = Math.max(this.gradeFx.streaks, clamp((fastest - 22) / 90, 0, 0.3));

    // The model only emits a count when the ceiled second changes, which
    // skips the opening 3. Painting the live countdown fixes that and keeps
    // the overlay honest even if a packet stalls.
    if (this.run.state === 'countdown') {
      this.overlay.count = String(Math.max(1, Math.ceil(this.run.countdown)));
      this.overlay.value = 1;
    }

    const drawStart = performance.now();
    this.draw();
    this.frameMs = this.frameMs * 0.85 + (performance.now() - drawStart) * 0.15;

    if (this.ended && this.overShown && this.onEnd) {
      this.overShown = false;
      const summary = this.run.summary(0);
      // RaceGame is the only mode with four independently controlled seats.
      // Send each seat its own result so a signed-in seat 1–3 gets a career too.
      summary.seats = this.run.racers
        .filter((r) => r.human)
        .map((r) => ({ slot: r.slot, result: this.run.summary(r.slot) }));
      setTimeout(() => {
        if (this.onEnd) this.onEnd(summary);
        this.onEnd = null;
      }, 2400);
    }
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── layout ────────────────────────────────────────────────────────────── */

  /** One camera per human seat. Bots race in the world, not on the sofa. */
  views() {
    const humans = this.run.racers.filter((r) => r.human);
    return humans.length ? humans : [this.run.racers[0]];
  }

  layout() {
    const n = this.views().length;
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

  bodyHingeFor(key) {
    let hinge = this.bodyHinges.get(key);
    if (!hinge) {
      hinge = new Hinge({ rest: 0, stiffness: 170, length: 0.3, damping: 0.7, limit: 1.2 });
      this.bodyHinges.set(key, hinge);
    }
    return hinge;
  }

  /** Advance every seat's paper body roll on the simulation clock. */
  updateBodyHinges(dt) {
    for (const racer of this.run.racers) {
      const key = racer?.slot ?? racer?.name ?? 'seat';
      // Human steering lives in the run's input map, not on the racer.
      const steer = racer.human ? this.run.input.get(racer.slot)?.steer : racer.steer;
      this.bodyHingeFor(key).step(steer ?? 0, dt);
    }
  }

  draw() {
    const { ctx, w, h } = this;
    ctx.setTransform(this.dpr || 1, 0, 0, this.dpr || 1, 0, 0);
    ctx.save();
    if (this.regatta && (this.bigFold?.phase === 'flight' || this.bigFold?.phase === 'fold')) {
      ctx.restore();
      this.drawBigFold();
      return;
    }
    if (this.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }
    ctx.fillStyle = '#1c1f28';
    ctx.fillRect(0, 0, w, h);

    const rects = this.layout();
    const views = this.views();
    views.forEach((racer, i) => {
      const rect = rects[i];
      if (!rect) return;
      this.drawView(racer, rect, i);
    });

    // A seat with no racer holds the running order instead of empty paper.
    if (views.length === 3 && !this.bigFoldSnapshotting && !this.bigFold) {
      this.drawStandingsCard({ x: w / 2, y: h / 2, w: w / 2, h: h / 2 });
    }
    ctx.restore();

    if (!this.bigFoldSnapshotting && !this.bigFold) {
      this.drawOverlay();
      this.drawFloaters();
    }
    this.drawParticles();
    this.fold.draw(ctx);
    this.drawBigFold();
    if (this.flash > 0 && !this.bigFoldSnapshotting) {
      ctx.save();
      ctx.globalAlpha = this.flash;
      ctx.fillStyle = '#ffd9a0';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    if (!this.bigFoldSnapshotting) {
      this.gradeFx.draw(ctx, w, h, { source: this.canvas });
      this.drawDebug();
    }
  }

  /** F3: the numbers a frame is actually made of. */
  drawDebug() {
    if (!this.debug) return;
    const { ctx, w, h } = this;
    // Two short lines in the bottom gutter: the speedo and minimap own the
    // corners, so the readout gets the space between them.
    const lines = [
      `FPS ${this.fps.toFixed(0)}  DRAW ${this.frameMs.toFixed(1)}ms  SIM ${this.run.t.toFixed(1)}s`,
      `RACERS ${this.run.racers.length}  VIEWS ${this.views().length}  P ${this.particles.length}  S ${this.sparks.length}  ${this.track.id.toUpperCase()}`,
    ];
    const fs = Math.max(8, Math.round(w * 0.021));
    const bw = Math.min(w * 0.62, Math.max(200, w * 0.3));
    const bh = lines.length * (fs + 3) + 8;
    const bx = (w - bw) / 2;
    const by = h - bh - 2;
    ctx.save();
    ctx.font = `600 ${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = 'rgba(12,14,20,0.82)';
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 4);
    ctx.fill();
    ctx.fillStyle = '#a8e6b8';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => ctx.fillText(line, bx + 8, by + 5 + i * (fs + 3)));
    ctx.restore();
  }

  drawView(racer, rect, index) {
    const hideHud = this.bigFoldSnapshotting || Boolean(this.bigFold && this.bigFold.phase !== 'done');
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    ctx.translate(rect.x, rect.y);

    const frame = this.frame(racer, rect.w, rect.h);
    // Roll the scenery around the vanishing point, keeping the HUD level.
    // Scale by the exact overscan needed for each split screen's aspect ratio.
    const hinge = this.bodyHingeFor(racer.slot).angle;
    const burst = Math.max((racer.boostAt ?? -99) + .9, racer.gateUntil ?? 0, racer.jetUntil ?? 0) - this.run.t;
    frame.turbo = clamp(burst * 3, 0, 1);
    const aspect = Math.max(rect.w / rect.h, rect.h / rect.w);
    const bank = this.reducedMotion?.matches ? 0 : -hinge * .058 / aspect;
    const zoom = 1 + Math.abs(Math.sin(bank)) * aspect + clamp((racer.v - 20) / 520, 0, 0.05);
    ctx.save();
    ctx.translate(rect.w / 2, rect.h / 2);
    ctx.rotate(bank);
    ctx.scale(zoom, zoom);
    ctx.translate(-rect.w / 2, -rect.h / 2);
    frame.lit = this.regatta?.draw(ctx,rect.w,rect.h,this.time,racer.s,
      frame.leg.id==='air',frame.samples[15].k);
    if (!frame.lit) this.drawSky(frame, racer);
    else this.drawSkyLife(frame);
    this.drawTrack(frame);
    this.drawCourseTape(frame);
    this.drawJumpRamps(frame);
    this.drawFences(frame);
    this.drawItemBoxes(frame);
    this.drawProps(frame);
    this.drawRivals(frame, racer);
    this.drawOwnVehicle(frame, racer);
    ctx.restore();
    ctx.drawImage(this.vignette(rect.w, rect.h), 0, 0, rect.w, rect.h);
    if (!hideHud) this.drawViewHud(racer, rect.w, rect.h, index, frame.turbo > 0);

    if (this.legFlash > 0) {
      ctx.save();
      ctx.globalAlpha = this.legFlash * 0.35;
      ctx.fillStyle = '#fffdf4';
      ctx.fillRect(0, 0, rect.w, rect.h);
      ctx.restore();
    }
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

  /* ── camera ────────────────────────────────────────────────────────────── */

  /**
   * Project the circuit ahead of one racer.
   *
   * The camera sits at the racer's distance around the lap, looking along the
   * track's tangent; each sample is rotated into that frame and scaled by
   * perspective. This means corners bend because the circuit bends, not because
   * a sine wave says so.
   */
  frame(racer, w, h) {
    const origin = CIRCUIT.pointAt(racer.s);
    const heading = origin.h;
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    const camX = racer.x;
    const leg = legAt(racer.s);
    const horizon = h * (leg.id === 'air' ? 0.5 : leg.id === 'water' ? 0.47 : 0.455);
    const N = 56;
    const samples = [];
    // The road's lateral offset is integrated from the camera along the lap,
    // using the real heading change. Projecting the raw world position instead
    // folds a hairpin back through the camera and throws a screen-sized band at
    // the viewer; integrating keeps a U-turn reading as a U-turn.
    let off = 0;
    let prev = 0;
    for (let i = 1; i <= N; i += 1) {
      const t = i / N;
      const d = 2 + Math.pow(t, 1.82) * 250;
      const span = d - prev;
      const mid = racer.s + (prev + d) * 0.5;
      const dh = wrapAngle(CIRCUIT.headingAt(mid) - heading);
      off += Math.sin(dh) * span;
      prev = d;
      const s = racer.s + d;
      const scale = h / d;
      samples.push({
        s,
        d,
        off,
        x: w / 2 + (off - camX) * scale,
        y: horizon + (h * 1.32) / d,
        scale,
        hw: RACE.halfWidth * scale,
        leg: legAt(s).id,
        k: CIRCUIT.curvatureAt(s),
      });
    }
    return { ctx: this.ctx, racer, camS: racer.s, origin, heading, cos, sin, camX, horizon, samples, w, h, leg, dist: 0 };
  }

  /** Project a point at a known distance around the lap, on the same offset. */
  projectS(frame, s) {
    const d = this.ahead(frame.camS, s);
    if (d < 1.5 || d > 248) return null;
    const samples = frame.samples;
    let i = 1;
    while (i < samples.length && samples[i].d < d) i += 1;
    const b = samples[Math.min(i, samples.length - 1)];
    const a = samples[Math.max(0, i - 1)];
    const k = clamp((d - a.d) / Math.max(0.001, b.d - a.d), 0, 1);
    const off = lerp(a.off, b.off, k);
    const scale = frame.h / d;
    return {
      s,
      d,
      off,
      x: frame.w / 2 + (off - frame.camX) * scale,
      y: frame.horizon + (frame.h * 1.32) / d,
      scale,
      hw: RACE.halfWidth * scale,
      leg: legAt(s).id,
      k: CIRCUIT.curvatureAt(s),
    };
  }

  ahead(from, to) {
    return ((to - from) % this.mapLength + this.mapLength) % this.mapLength;
  }

  /* ── sky ───────────────────────────────────────────────────────────────── */

  drawSky(frame, racer) {
    const { ctx } = this;
    const { w, h, horizon, leg } = frame;
    // The sheet of sky, the sun and its creases never change: paint once per
    // size and reuse. It is also the cheapest thing we can do for the frame.
    const scale = this.cacheScale(w, h);
    const skyKey = `sky:${w}x${h}@${scale}:${this.trackId}:${leg.id}`;
    const sky = this.cached(skyKey, w, h, (c) => this.paintSky(c, w, h, horizon, this.track.sky, leg.id), scale);
    ctx.drawImage(sky, 0, 0, w, h);

    const drift = racer.s * 0.7;
    // White paper clouds belong over a harbour; on the volcano they read as
    // snow on the peaks, so they become ash.
    const ash = this.track.motif === 'volcano';
    const puff = ash ? '#432e3c' : '#fdfaf2';
    const puffEdge = ash ? 'rgba(18,12,18,0.28)' : 'rgba(35,39,51,0.12)';
    this.cloud(w * 0.14 - ((drift * 0.5) % (w * 1.1)), horizon - h * 0.27, h * 0.058, 0.9, puff, puffEdge);
    this.cloud(w * 0.56 - ((drift * 0.3) % (w * 1.1)), horizon - h * 0.34, h * 0.04, 0.6, puff, puffEdge);
    this.cloud(w * 1.04 - ((drift * 0.42) % (w * 1.3)), horizon - h * 0.19, h * 0.068, 0.75, puff, puffEdge);

    if (leg.id === 'water') this.drawSeaHorizon(frame);
    else if (leg.id === 'air') this.drawCloudSea(frame);
    else {
      this.drawHills(frame);
      // On the run-up to the ramp, the horizon itself turns to cloud.
      const toRamp = this.ahead(frame.camS, LEGS[0].to);
      if (toRamp < 260) {
        const fade = clamp(1 - toRamp / 260, 0.2, 0.9);
        for (let i = 0; i < 5; i += 1) {
          this.cloud(w * (0.08 + i * 0.21), horizon + h * 0.009 + (i % 2) * h * 0.008, h * (0.028 + (i % 3) * 0.008), fade, puff, puffEdge);
        }
      }
    }
    this.drawSkyLife(frame);

    if (this.track.motif === 'rainbow') {
      ctx.save();
      ctx.globalAlpha = 0.5;
      for (let band = 0; band < 6; band += 1) {
        ctx.beginPath();
        ctx.arc(w * 0.5 - ((drift * 0.8) % (w * 0.7)), horizon + h * 0.02, h * (0.24 - band * 0.026) + 30, Math.PI, TAU);
        ctx.lineWidth = Math.max(4, h * 0.016);
        ctx.strokeStyle = ['#f5a3a3', '#f6c78e', '#f5e79b', '#a8d8a0', '#9cc7e8', '#b5a6e0'][band];
        ctx.stroke();
      }
      ctx.restore();
    } else if (this.track.motif === 'volcano') {
      // Three real peaks: a flat crater, a lit lava runnel down one flank and
      // a plume. Flat orange triangles read as traffic cones, not volcanoes.
      const driftX = (drift * 0.35) % w;
      for (let i = 0; i < 3; i += 1) {
        const x = ((i * w * 0.42 - driftX + w * 0.12) % (w + 240)) - 120;
        const base = horizon + 2;
        const peakY = horizon - h * (0.2 + (i % 2) * 0.05);
        const half = w * (0.11 + (i % 2) * 0.02);
        folded(ctx, [[x - half, base], [x - half * 0.18, peakY], [x + half * 0.18, peakY], [x + half, base]], '#4a2f3a', 'rgba(16,10,16,0.55)', 1.6);
        folded(ctx, [[x - half * 0.18, peakY], [x, peakY + h * 0.012], [x + half * 0.18, peakY]], '#f2813c', null);
        folded(ctx, [[x + half * 0.02, peakY + h * 0.004], [x + half * 0.2, base], [x + half * 0.34, base], [x + half * 0.09, peakY + h * 0.018]], 'rgba(242,129,60,0.7)', null);
        ctx.save();
        for (let k = 0; k < 3; k += 1) {
          ctx.globalAlpha = 0.16 - k * 0.03;
          ctx.fillStyle = '#2a1d26';
          ctx.beginPath();
          ctx.arc(x + Math.sin(this.time * 0.4 + k + i * 2) * 9, peakY - h * (0.025 + k * 0.018), h * (0.02 - k * 0.004), 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    } else if (this.track.motif === 'candy') {
      for (let i = 0; i < 4; i += 1) {
        const x = w * (0.12 + i * 0.26) - ((drift * 0.9) % (w * 0.26));
        ctx.save();
        ctx.strokeStyle = i % 2 ? '#c8556a' : '#8fc78f';
        ctx.lineWidth = Math.max(3, h * 0.008);
        ctx.beginPath();
        ctx.arc(x, horizon - h * 0.14, h * 0.045, Math.PI, TAU * 0.95);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  foldCircle(x, y, r) {
    const pts = [];
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU;
      const rr = r * (i % 2 ? 0.93 : 1);
      pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
    }
    return pts;
  }

  cloud(x, y, size, alpha = 1, fill = '#fdfaf2', stroke = 'rgba(35,39,51,0.12)') {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    folded(ctx, [
      [x - size, y + size * 0.5],
      [x - size * 0.62, y - size * 0.2],
      [x - size * 0.1, y + size * 0.05],
      [x + size * 0.45, y - size * 0.35],
      [x + size, y + size * 0.5],
      [x + size * 0.2, y + size * 0.68],
    ], fill, stroke, 1);
    ctx.restore();
  }

  /**
   * The harbour is a paper diorama: three cut-paper ridges, each on its own
   * parallax layer, with a fold facet in every face and a little town on the
   * near one. Cached per size because none of it changes but the offset.
   */
  drawHills(frame) {
    const { ctx, w, h, horizon } = frame;
    const scroll = frame.camS;
    const RH = Math.ceil(h * 0.46);
    const H = h;
    // The ridge shapes are the same on every circuit; the paper, the snow and
    // the town come from the track, so a volcano is not fronted by a harbour.
    const theme = this.track.scenery || {};
    const ridges = theme.ridges || [];
    const geometry = [
      { id: 'far', speed: 0.18, base: RH - H * 0.19, amp: H * 0.17, segments: 40, light: '#b9cfd8', edge: 'rgba(78,104,118,0.28)', f: [2, 5, 9], p: [0.9, 2.2, 0.4] },
      { id: 'mid', speed: 0.5, base: RH - H * 0.1, amp: H * 0.1, segments: 64, light: '#8fb07e', edge: 'rgba(52,76,46,0.3)', f: [3, 7, 11], p: [1.7, 0.3, 2.4] },
      { id: 'near', speed: 0.92, base: RH - H * 0.045, amp: H * 0.045, segments: 80, light: '#6f9a63', edge: 'rgba(42,62,36,0.34)', f: [2, 6, 10], p: [2.6, 1.2, 0.2] },
    ];
    for (let i = 0; i < geometry.length; i += 1) {
      const spec = { ...geometry[i], ...(ridges[i] || {}), townColours: theme };
      const scale = this.cacheScale(w, h);
      const strip = this.cached(`ridge:${w}x${RH}@${scale}:${this.trackId}:${spec.id}`, w, RH, (c) => this.paintRidge(c, w, RH, spec), scale);
      const off = ((scroll * spec.speed) % w + w) % w;
      const y = horizon - RH + 1;
      ctx.drawImage(strip, -off, y, w, RH);
      ctx.drawImage(strip, w - off, y, w, RH);
    }
  }

  /**
   * A canvas painted once and reused. The device pixel ratio is baked in so a
   * cached sky is as sharp as one drawn straight onto the main canvas.
   */
  /**
   * How sharp a cached layer may be before the view's working set (sky plus
   * three ridges) stops fitting the budget. Without this a 4K canvas holds
   * ~67 MB, the budget evicts a layer every frame and the ridges repaint
   * themselves forever.
   */
  cacheScale(w, h) {
    const dpr = this.dpr || 1;
    const pixels = w * h * 2.5;
    return Math.min(dpr, Math.max(0.5, Math.sqrt(96e6 / Math.max(1, pixels * 4))));
  }

  cached(key, w, h, paint, scale = this.dpr || 1) {
    let c = this.cache.get(key);
    if (c) {
      // Touch: eviction is least-recently-used, so the layers on screen now
      // are the last things a resize or a new split-screen can throw away.
      this.cache.delete(key);
      this.cache.set(key, c);
      return c;
    }
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const cc = c.getContext('2d');
    cc.scale(scale, scale);
    paint(cc);
    this.cache.set(key, c);
    this.cacheBytes += c.width * c.height * 4;
    // Retina full-screen layers are ~38 MB; a four-way split fits under this
    // with room to spare, and it still leaves a phone's canvas budget intact.
    while (this.cacheBytes > 96e6 && this.cache.size > 1) {
      const oldest = this.cache.keys().next().value;
      const gone = this.cache.get(oldest);
      this.cacheBytes -= gone.width * gone.height * 4;
      this.cache.delete(oldest);
    }
    return c;
  }

  paintSky(c, w, h, horizon, p, leg) {
    const g = c.createLinearGradient(0, 0, 0, horizon + h * 0.1);
    g.addColorStop(0, p[0]);
    g.addColorStop(0.62, p[1]);
    g.addColorStop(1, p[2]);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);

    // The sky is a sheet of paper too: three long creases and the pale facet
    // between two of them, just enough to say "folded" without reading as lines.
    c.save();
    c.strokeStyle = 'rgba(255,255,255,0.16)';
    c.lineWidth = 1.2;
    const folds = [[w * 0.02, w * 0.3], [w * 0.98, w * 0.52], [w * 0.44, w * 0.66]];
    for (const [x0, x1] of folds) {
      c.beginPath();
      c.moveTo(x0, -8);
      c.lineTo(x1, horizon + 6);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(w * 0.02, -8);
    c.lineTo(w * 0.3, horizon + 6);
    c.lineTo(w * 0.52, horizon + 6);
    c.lineTo(w * 0.98, -8);
    c.closePath();
    c.fillStyle = 'rgba(255,255,255,0.05)';
    c.fill();
    c.restore();

    // Sun: a folded medallion with stiff paper rays, high enough to clear the
    // mountain range that fronts it.
    const sunX = w * 0.73;
    const sunY = horizon - h * 0.36;
    const glowR = h * 0.24;
    const glow = c.createRadialGradient(sunX, sunY, 2, sunX, sunY, glowR);
    glow.addColorStop(0, 'rgba(255,246,214,0.8)');
    glow.addColorStop(0.4, 'rgba(255,240,196,0.26)');
    glow.addColorStop(1, 'rgba(255,240,196,0)');
    c.fillStyle = glow;
    c.fillRect(sunX - glowR, sunY - glowR, glowR * 2, glowR * 2);
    const r = h * 0.05;
    c.save();
    c.translate(sunX, sunY);
    c.fillStyle = 'rgba(255,246,206,0.2)';
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * TAU + 0.16;
      const len = r * (i % 2 ? 2.35 : 1.8);
      c.beginPath();
      c.moveTo(Math.cos(a - 0.05) * r * 1.18, Math.sin(a - 0.05) * r * 1.18);
      c.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      c.lineTo(Math.cos(a + 0.05) * r * 1.18, Math.sin(a + 0.05) * r * 1.18);
      c.closePath();
      c.fill();
    }
    c.restore();
    folded(c, this.foldCircle(sunX, sunY, r), 'rgba(255,244,206,0.96)', 'rgba(255,255,255,0.55)', 1.2);

    // A soft haze along the horizon so the sea or the cloud floor does not meet
    // the sky in a ruled line.
    if (leg === 'air' || leg === 'water') {
      const haze = c.createLinearGradient(0, horizon - h * 0.03, 0, horizon + h * 0.13);
      haze.addColorStop(0, 'rgba(255,250,238,0)');
      haze.addColorStop(0.4, 'rgba(255,250,238,0.6)');
      haze.addColorStop(1, 'rgba(255,250,238,0)');
      c.fillStyle = haze;
      c.fillRect(0, horizon - h * 0.03, w, h * 0.16);
    }
  }

  paintRidge(c, w, RH, spec) {
    // Few, long segments: a mountain folded from paper has straight flanks and
    // a sharp peak, not the smooth curve of a painted hill.
    const n = spec.segments || Math.max(32, Math.round(w / 7));
    const at = (x) => {
      const u = (x / w) * TAU;
      return spec.base - spec.amp * (Math.sin(u * spec.f[0] + spec.p[0]) * 0.55
        + Math.sin(u * spec.f[1] + spec.p[1]) * 0.3
        + Math.sin(u * spec.f[2] + spec.p[2]) * 0.15);
    };
    const pts = [];
    for (let i = 0; i <= n; i += 1) pts.push({ x: (i / n) * w, y: at((i / n) * w) });
    const path = new Path2D();
    path.moveTo(0, RH);
    path.lineTo(pts[0].x, pts[0].y);
    for (const pt of pts) path.lineTo(pt.x, pt.y);
    path.lineTo(w, RH);
    path.closePath();

    c.save();
    const grad = c.createLinearGradient(0, 0, 0, RH);
    grad.addColorStop(0, spec.light);
    grad.addColorStop(1, shade(spec.light, 0.9));
    c.fillStyle = grad;
    c.fill(path);
    // Each peak is one fold: the face turned to the sun catches the light and
    // the other falls into shadow. Broad triangles between peaks, never one
    // wedge per sample — that reads as corduroy, not paper.
    c.clip(path);
    for (let i = 1; i < n; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const d = pts[i + 1];
      if (b.y > a.y || b.y > d.y) continue;
      let right = i + 1;
      while (right < n && pts[right + 1] && pts[right + 1].y > pts[right].y) right += 1;
      let left = i - 1;
      while (left > 0 && pts[left - 1] && pts[left - 1].y > pts[left].y) left -= 1;
      const v = pts[Math.min(n, right)];
      const u = pts[Math.max(0, left)];
      c.beginPath();
      c.moveTo(b.x, b.y);
      c.lineTo(v.x, v.y);
      c.lineTo(b.x + (v.x - b.x) * 0.58, RH);
      c.closePath();
      c.fillStyle = 'rgba(255,255,255,0.13)';
      c.fill();
      c.beginPath();
      c.moveTo(b.x, b.y);
      c.lineTo(u.x, u.y);
      c.lineTo(b.x + (u.x - b.x) * 0.5, RH);
      c.closePath();
      c.fillStyle = 'rgba(30,44,38,0.1)';
      c.fill();
    }
    c.restore();
    // Stroke only the ridge, never the strip's vertical cut edges: a closed
    // stroke paints a 2 px border at x=0 and x=w that tiles a seam.
    c.strokeStyle = spec.edge;
    c.lineWidth = 1.4;
    c.lineJoin = 'round';
    const line = new Path2D();
    line.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i += 1) line.lineTo(pts[i].x, pts[i].y);
    c.stroke(line);

    if (spec.snow) {
      for (let i = 1; i < n; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        const d = pts[i + 1];
        if (b.y > spec.base - spec.amp * 0.42 || b.y > a.y || b.y > d.y) continue;
        const s = Math.max(6, spec.amp * 0.16);
        folded(c, [[b.x - s * 0.85, b.y + s * 1.1], [b.x - s * 0.3, b.y + s * 0.35], [b.x, b.y], [b.x + s * 0.3, b.y + s * 0.4], [b.x + s * 0.9, b.y + s * 1.15], [b.x + s * 0.25, b.y + s * 0.7], [b.x - s * 0.4, b.y + s * 0.65]], '#f6f8f3', 'rgba(70,92,104,0.16)', 0.7);
      }
    }

    if (spec.pines) {
      const pine = spec.pine || '#4f7748';
      for (let x = 14; x < w - 14; x += 36) {
        const px = x + ((x * 37) % 11) - 5;
        const y = at(px) + 3;
        if (y > RH - 8) continue;
        const ph = 9 + ((x * 17) % 10);
        c.strokeStyle = 'rgba(40,60,40,0.5)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(px, y);
        c.lineTo(px, y - ph * 0.35);
        c.stroke();
        folded(c, [[px, y - ph], [px + ph * 0.34, y - ph * 0.22], [px - ph * 0.34, y - ph * 0.22]], pine, 'rgba(32,48,32,0.45)', 0.7);
      }
    }

    if (spec.town) {
      const th = spec.townColours || {};
      const roof = th.roof || '#c96f5a';
      const wallA = th.wall || '#f7efdc';
      const wallB = th.wall2 || '#efe3c8';
      const trim = th.trim || 'rgba(53,63,80,0.55)';
      const spots = [0.07, 0.11, 0.15, 0.19, 0.26, 0.33, 0.52, 0.6, 0.67, 0.74, 0.87];
      for (let k = 0; k < spots.length; k += 1) {
        const x = w * spots[k];
        const y = at(x) + 5;
        if (y > RH - 2) continue;
        const bw = 10 + (k % 3) * 3;
        const bh = 13 + (k % 4) * 4;
        c.fillStyle = k % 2 ? wallA : wallB;
        c.fillRect(x - bw / 2, y - bh, bw, bh);
        folded(c, [[x - bw / 2 - 1.5, y - bh], [x, y - bh - 7], [x + bw / 2 + 1.5, y - bh]], roof, 'rgba(80,45,35,0.4)', 0.8);
        c.fillStyle = trim;
        c.fillRect(x - 2, y - bh + 4, 3, 3);
      }
      // A clock tower and a windmill give the skyline a landmark.
      const tx = w * 0.44;
      const ty = at(tx) + 5;
      c.fillStyle = wallA;
      c.fillRect(tx - 5.5, ty - 48, 11, 48);
      c.fillStyle = trim;
      c.fillRect(tx - 2, ty - 42, 4, 7);
      c.fillStyle = '#f8f2e2';
      c.beginPath();
      c.arc(tx, ty - 33, 3.8, 0, TAU);
      c.fill();
      c.strokeStyle = 'rgba(53,63,80,0.6)';
      c.lineWidth = 0.8;
      c.stroke();
      folded(c, [[tx - 7.5, ty - 48], [tx, ty - 61], [tx + 7.5, ty - 48]], roof, 'rgba(80,45,35,0.4)', 0.8);

      const wx = w * 0.78;
      const wy = at(wx) + 5;
      c.fillStyle = '#efe3c8';
      folded(c, [[wx - 6.5, wy], [wx + 6.5, wy], [wx + 3.6, wy - 32], [wx - 3.6, wy - 32]], wallB, 'rgba(80,65,45,0.45)', 0.8);
      c.save();
      c.translate(wx, wy - 33);
      c.strokeStyle = 'rgba(80,65,45,0.6)';
      c.lineWidth = 1.4;
      for (let i = 0; i < 4; i += 1) {
        const a = (i / 4) * TAU + 0.4;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(Math.cos(a) * 17, Math.sin(a) * 17);
        c.stroke();
        folded(c, [[Math.cos(a) * 16, Math.sin(a) * 16], [Math.cos(a + 0.36) * 14, Math.sin(a + 0.36) * 14], [Math.cos(a + 0.18) * 6, Math.sin(a + 0.18) * 6]], '#f8f2e2', 'rgba(80,65,45,0.35)', 0.6);
      }
      c.restore();
    }
  }

  /** Balloons, the crane and confetti: the life in an otherwise still diorama. */
  drawSkyLife(frame) {
    const { ctx, w, h, horizon } = frame;
    const t = this.time;
    const colours = (this.track.scenery && this.track.scenery.balloons) || [];
    const spots = [
      { x: 0.13, y: 0.3, s: 0.05, rate: 0.045, bob: 0.9 },
      { x: 0.33, y: 0.19, s: 0.032, rate: 0.07, bob: 1.3 },
      { x: 0.9, y: 0.31, s: 0.041, rate: 0.055, bob: 0.7 },
    ];
    for (let i = 0; i < colours.length && i < spots.length; i += 1) {
      const b = spots[i];
      const x = w * b.x + Math.sin(t * b.rate + b.x * 9) * w * 0.035;
      const y = horizon - h * b.y + Math.sin(t * b.bob + b.x * 5) * h * 0.006;
      this.drawBalloon(x, y, h * b.s, colours[i]);
    }

    const cx = w * (0.55 + Math.sin(t * 0.06) * 0.08);
    const cy = horizon - h * 0.31 + Math.sin(t * 0.6) * h * 0.008;
    this.drawCrane(cx, cy, h * 0.062, t);

    ctx.save();
    for (let i = 0; i < 9; i += 1) {
      const seed = i * 97.3;
      const x = ((seed * 3.1 + t * (6 + i * 2)) % (w + 40)) - 20;
      const y = (seed * 1.7 + t * (3 + i)) % (horizon - 24) + 12;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 0.6 + i);
      ctx.globalAlpha = 0.3;
      ctx.fillStyle = [this.track.accent, this.track.edge, this.track.sand, '#f8f2e2'][i % 4];
      ctx.fillRect(-2.5, -1.5, 5, 3);
      ctx.restore();
    }
    ctx.restore();
  }

  drawBalloon(x, y, s, color) {
    const { ctx } = this;
    const basketY = y + s * 1.05;
    ctx.strokeStyle = 'rgba(45,50,62,0.45)';
    ctx.lineWidth = Math.max(0.7, s * 0.035);
    for (const dx of [-0.3, 0, 0.3]) {
      ctx.beginPath();
      ctx.moveTo(x + dx * s * 0.55, y + s * 0.4);
      ctx.lineTo(x + dx * s * 0.6, basketY);
      ctx.stroke();
    }
    folded(ctx, [[x - s * 0.2, basketY], [x + s * 0.2, basketY], [x + s * 0.14, basketY + s * 0.26], [x - s * 0.14, basketY + s * 0.26]], '#a07a4e', 'rgba(45,50,62,0.5)', Math.max(0.6, s * 0.03));
    const top = y - s * 1.02;
    folded(ctx, [[x, top], [x - s * 0.56, y], [x - s * 0.34, y + s * 0.45], [x, y + s * 0.58]], shade(color, 0.8), 'rgba(45,50,62,0.5)', Math.max(0.6, s * 0.03));
    folded(ctx, [[x, top], [x + s * 0.56, y], [x + s * 0.34, y + s * 0.45], [x, y + s * 0.58]], color, 'rgba(45,50,62,0.5)', Math.max(0.6, s * 0.03));
    folded(ctx, [[x, top], [x + s * 0.1, y + s * 0.5], [x, y + s * 0.62], [x - s * 0.1, y + s * 0.5]], 'rgba(255,255,255,0.32)', null);
  }

  drawCrane(x, y, s, t) {
    const { ctx } = this;
    const flap = Math.sin(t * 2.1);
    const ink = 'rgba(35,39,51,0.7)';
    const lw = Math.max(0.8, s * 0.028);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.04 + Math.sin(t * 0.45) * 0.04);
    ctx.scale(-1, 1); // flying the same way as the camera, so it faces left
    folded(ctx, [[-s * 0.1, -s * 0.1], [-s * 0.55, -s * (0.6 + flap * 0.25)], [s * 0.42, -s * 0.16]], '#e7dfcd', ink, lw);
    folded(ctx, [[-s * 0.55, s * 0.02], [-s * 0.1, -s * 0.16], [s * 0.5, -s * 0.02], [s * 0.2, s * 0.18], [-s * 0.4, s * 0.16]], '#fbf7ea', ink, lw);
    folded(ctx, [[s * 0.4, -s * 0.04], [s * 0.98, -s * 0.36], [s * 1.02, -s * 0.3], [s * 0.5, s * 0.1]], '#fbf7ea', ink, lw);
    folded(ctx, [[s * 0.98, -s * 0.38], [s * 1.12, -s * 0.3], [s * 0.99, -s * 0.26]], '#c8556a', null);
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 0.7;
    for (const dy of [0, 0.06]) {
      ctx.beginPath();
      ctx.moveTo(-s * 0.5, s * 0.08 + s * dy);
      ctx.lineTo(-s * 0.95, s * 0.26 + s * dy);
      ctx.stroke();
    }
    folded(ctx, [[s * 0.02, -s * 0.02], [-s * 0.12, -s * (0.88 - flap * 0.38)], [s * 0.66, -s * 0.18]], '#fffdf6', ink, lw);
    folded(ctx, [[-s * 0.12, -s * (0.88 - flap * 0.38)], [s * 0.12, -s * 0.54], [s * 0.03, -s * 0.42]], 'rgba(35,39,51,0.72)', null);
    ctx.restore();
  }

  drawCloudSea(frame) {
    const { ctx, w, h, horizon } = frame;
    const scroll = frame.camS;
    // A blue-white floor far below the glider, not a flat white slab.
    const g = ctx.createLinearGradient(0, horizon, 0, h);
    g.addColorStop(0, '#c8e0f0');
    g.addColorStop(0.35, '#e2eff8');
    g.addColorStop(1, '#f6fafc');
    ctx.fillStyle = g;
    ctx.fillRect(0, horizon, w, h - horizon);
    const hz = ctx.createLinearGradient(0, horizon, 0, horizon + h * 0.09);
    hz.addColorStop(0, 'rgba(255,252,244,0.9)');
    hz.addColorStop(1, 'rgba(255,252,244,0)');
    ctx.fillStyle = hz;
    ctx.fillRect(0, horizon, w, h * 0.09);

    // Rows of cloud tops, each row closer and faster than the last.
    ctx.save();
    for (let row = 0; row < 4; row += 1) {
      const y = horizon + h * (0.035 + row * 0.062);
      const drift = scroll * (0.28 + row * 0.3);
      const step = w * (0.24 + row * 0.06);
      const size = h * (0.018 + row * 0.009);
      for (let i = -1; i < w / step + 2; i += 1) {
        const x = i * step - (drift % step);
        ctx.fillStyle = 'rgba(150,185,210,0.22)';
        ctx.beginPath();
        ctx.ellipse(x, y + size * 0.55, size * 1.8, size * 0.5, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = row === 0 ? 'rgba(255,255,255,0.94)' : '#ffffff';
        for (let k = 0; k < 3; k += 1) {
          ctx.beginPath();
          ctx.arc(x + (k - 1) * size * 0.8, y - (k === 1 ? size * 0.22 : 0), size * (k === 1 ? 1.05 : 0.78), 0, TAU);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // Paper islands drifting by, each with its own little tree line.
    for (let i = 0; i < 3; i += 1) {
      const x = ((i * w * 0.47 - scroll * 0.12) % (w + 240)) - 120;
      const y = horizon - h * 0.015 - (i % 2) * h * 0.03;
      const iw = w * (0.07 + i * 0.012);
      folded(ctx, [[x - iw, y], [x - iw * 0.45, y - iw * 0.12], [x + iw * 0.5, y - iw * 0.1], [x + iw, y + iw * 0.06], [x, y + iw * 0.14]], '#cbd9b0', 'rgba(35,39,51,0.18)', 1);
      folded(ctx, [[x - iw * 0.2, y - iw * 0.1], [x, y - iw * 0.42], [x + iw * 0.26, y - iw * 0.1]], '#6f9a5d', 'rgba(35,39,51,0.2)', 1);
    }

    // A folded sky-town riding a cloud bank, far off the bow.
    {
      const x = (((w * 0.22 - scroll * 0.1) % (w + 280)) + w + 280) % (w + 280) - 140;
      const y = horizon - h * 0.018;
      for (let i = 0; i < 3; i += 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.beginPath();
        ctx.arc(x + (i - 1) * 16, y + 3, 12 + (i === 1 ? 5 : 0), 0, TAU);
        ctx.fill();
      }
      for (let i = 0; i < 3; i += 1) {
        const tx = x + (i - 1) * 18;
        const th = h * (0.022 + (i === 1 ? 0.014 : 0));
        folded(ctx, [[tx - 4, y], [tx - 2.5, y - th], [tx + 2.5, y - th], [tx + 4, y]], '#f3ead6', 'rgba(60,60,70,0.3)', 0.6);
        folded(ctx, [[tx - 5, y - th], [tx, y - th - 6], [tx + 5, y - th]], '#2f7fa8', null);
        ctx.strokeStyle = 'rgba(53,63,80,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx, y - th - 6);
        ctx.lineTo(tx, y - th - 9);
        ctx.stroke();
      }
    }

    // Birds, high enough to be silhouettes.
    ctx.save();
    ctx.strokeStyle = 'rgba(52,62,80,0.4)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 4; i += 1) {
      const x = w * (0.2 + i * 0.17) + Math.sin(this.time * 0.7 + i) * 10;
      const y = horizon - h * (0.09 + (i % 2) * 0.04);
      ctx.beginPath();
      ctx.moveTo(x - 7, y);
      ctx.quadraticCurveTo(x - 2, y - 5, x, y);
      ctx.quadraticCurveTo(x + 2, y - 5, x + 7, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawSeaHorizon(frame) {
    const { ctx, w, h, horizon } = frame;
    const scroll = frame.camS;
    const g = ctx.createLinearGradient(0, horizon, 0, h);
    g.addColorStop(0, this.track.sea || '#3d8fae');
    g.addColorStop(1, '#1f6079');
    ctx.fillStyle = g;
    ctx.fillRect(0, horizon, w, h - horizon);
    // Sun path on the water.
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#ffe9b0';
    for (let i = 0; i < 8; i += 1) {
      const y = horizon + 6 + i * h * 0.018;
      const ww = w * (0.03 + i * 0.012);
      ctx.fillRect(w * 0.74 - ww / 2, y, ww, 1.6);
    }
    ctx.restore();
    // A far island with a lighthouse, and two boats on the horizon.
    ctx.save();
    ctx.globalAlpha = 0.7;
    folded(ctx, [[w * 0.58, horizon + 2], [w * 0.64, horizon - h * 0.035], [w * 0.7, horizon - h * 0.05], [w * 0.76, horizon - h * 0.02], [w * 0.81, horizon + 2]], '#7f9d7d', null);
    ctx.fillStyle = '#f6efe0';
    ctx.fillRect(w * 0.695, horizon - h * 0.088, Math.max(1.5, w * 0.004), h * 0.038);
    ctx.fillStyle = '#d9503f';
    ctx.fillRect(w * 0.695, horizon - h * 0.082, Math.max(1.5, w * 0.004), h * 0.008);
    ctx.fillStyle = 'rgba(255,235,170,0.9)';
    ctx.fillRect(w * 0.694, horizon - h * 0.09, Math.max(2, w * 0.006), h * 0.004);
    // A regatta, not two boats: sail colour and size read the distance.
    const boats = [
      [w * 0.24, 1, '#fffaf0', 0.4],
      [w * 0.39, 0.72, this.track.accent, 1.1],
      [w * 0.53, 0.55, this.track.edge, 1.8],
      [w * 0.67, 0.86, '#fffaf0', 0.8],
    ];
    for (const [fx, scale, sail, phase] of boats) {
      const bx = (((w * fx - scroll * 0.12) % (w + 120)) + w + 120) % (w + 120) - 60;
      const by = horizon - h * 0.004 + Math.sin(this.time * 0.8 + phase) * 1.3 * scale;
      folded(ctx, [[bx - 12 * scale, by], [bx + 12 * scale, by], [bx + 8 * scale, by + 4], [bx - 8 * scale, by + 4]], '#f8f2e2', 'rgba(35,39,51,0.16)', 0.6);
      folded(ctx, [[bx, by], [bx, by - 22 * scale], [bx + 14 * scale, by - 3]], sail, 'rgba(35,39,51,0.22)', 0.8);
      folded(ctx, [[bx, by], [bx, by - 20 * scale], [bx - 9 * scale, by - 3]], '#fffaf0', 'rgba(35,39,51,0.18)', 0.6);
      ctx.strokeStyle = 'rgba(53,63,80,0.5)';
      ctx.lineWidth = Math.max(0.7, scale);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx, by - 24 * scale);
      ctx.stroke();
    }

    // Headlands with palms, so the regatta has a coast to sail past.
    for (const [fx, iw] of [[0.14, 0.16], [0.9, 0.2]]) {
      const x = w * fx + Math.sin(scroll * 0.0016 + fx * 9) * w * 0.02;
      const base = horizon + 2;
      folded(ctx, [[x - w * iw * 0.5, base], [x - w * iw * 0.18, base - h * 0.03], [x + w * iw * 0.1, base - h * 0.05], [x + w * iw * 0.5, base]], '#6f8f74', 'rgba(50,70,55,0.3)', 0.8);
      ctx.strokeStyle = 'rgba(70,90,60,0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, base - h * 0.045);
      ctx.lineTo(x + 1, base - h * 0.078);
      ctx.stroke();
      folded(ctx, [[x + 1, base - h * 0.078], [x - 8, base - h * 0.09], [x + 1, base - h * 0.066]], '#4f7748', null);
      folded(ctx, [[x + 1, base - h * 0.078], [x + 9, base - h * 0.092], [x + 1, base - h * 0.062]], '#5c8252', null);
    }
    ctx.restore();

    // Gulls.
    ctx.save();
    ctx.strokeStyle = 'rgba(35,39,51,0.45)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 4; i += 1) {
      const x = w * (0.18 + i * 0.15) + Math.sin(this.time * 0.6 + i) * 8;
      const y = horizon - h * (0.1 + (i % 2) * 0.05);
      ctx.beginPath();
      ctx.moveTo(x - 6, y);
      ctx.quadraticCurveTo(x - 2, y - 4, x, y);
      ctx.quadraticCurveTo(x + 2, y - 4, x + 6, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ── track surface ─────────────────────────────────────────────────────── */

  drawTrack(frame) {
    const { ctx, w, h, samples, horizon } = frame;
    for (let i = samples.length - 1; i >= 1; i -= 1) {
      const far = samples[i];
      const near = samples[i - 1];
      this.drawBand(frame, far, near);
    }
    // The nearest band is stretched to the bottom edge so the road never
    // appears to stop under the kart.
    const first = samples[0];
    if (first && first.y < h + 8) {
      this.drawBand(frame, first, { ...first, y: h + 30, hw: first.hw * 1.12 });
    }

    // The lit coast has its own distance fog.
    if (frame.lit) return;
    // Haze at the horizon: without it the ground is a flat slab of colour.
    const hz = ctx.createLinearGradient(0, horizon, 0, horizon + h * 0.12);
    hz.addColorStop(0, 'rgba(255,248,232,0.2)');
    hz.addColorStop(1, 'rgba(255,248,232,0)');
    ctx.fillStyle = hz;
    ctx.fillRect(0, horizon, w, h * 0.12);
  }

  drawBand(frame, far, near) {
    const { ctx, w } = frame;
    const leg = far.leg;
    // far.y is higher up the screen than near.y; the other way round means a
    // degenerate sample and nothing worth filling.
    if (near.y <= far.y) return;

    if (leg === 'air') {
      this.drawAirBand(frame, far, near);
      return;
    }

    if (leg === 'water') {
      this.drawWaterBand(frame, far, near);
      return;
    }

    // ── grass, in wide bands that run off both sides ──
    const wide = (p) => Math.max(p.hw * 9, w * 1.8);
    ctx.fillStyle = Math.floor(far.s / 8) % 2 ? this.track.terrain : shade(this.track.terrain, 0.94);
    ctx.beginPath();
    ctx.moveTo(far.x - wide(far), far.y);
    ctx.lineTo(far.x + wide(far), far.y);
    ctx.lineTo(near.x + wide(near), near.y);
    ctx.lineTo(near.x - wide(near), near.y);
    ctx.closePath();
    ctx.fill();

    // ── tarmac ──
    const stripe = Math.floor(far.s / 7) % 2;
    folded(ctx, [
      [far.x - far.hw, far.y],
      [far.x + far.hw, far.y],
      [near.x + near.hw, near.y],
      [near.x - near.hw, near.y],
    ], stripe ? this.track.road[0] : this.track.road[1], null);

    // A subtle crown: the middle of the road catches a little more light, and
    // the two racing lines are worn a shade darker.
    folded(ctx, [
      [far.x - far.hw * 0.4, far.y],
      [far.x + far.hw * 0.4, far.y],
      [near.x + near.hw * 0.4, near.y],
      [near.x - near.hw * 0.4, near.y],
    ], 'rgba(255,255,255,0.04)', null);
    for (const lane of [-1.3, 1.3]) {
      folded(ctx, [
        [far.x + (lane - 0.35) * far.scale, far.y],
        [far.x + (lane + 0.35) * far.scale, far.y],
        [near.x + (lane + 0.35) * near.scale, near.y],
        [near.x + (lane - 0.35) * near.scale, near.y],
      ], 'rgba(20,22,28,0.05)', null);
    }

    // ── kerbs ──
    const kerb = 0.62;
    const kFar = kerb * far.scale;
    const kNear = kerb * near.scale;
    const kerbColor = Math.floor(far.s / 5) % 2 ? this.track.edge : '#f8f1e0';
    for (const side of [-1, 1]) {
      folded(ctx, [
        [far.x + side * far.hw, far.y],
        [far.x + side * (far.hw - kFar), far.y],
        [near.x + side * (near.hw - kNear), near.y],
        [near.x + side * near.hw, near.y],
      ], kerbColor, null);
    }

    // White edge line just inside the kerb.
    const lwFar = 0.12 * far.scale;
    const lwNear = 0.12 * near.scale;
    for (const side of [-1, 1]) {
      folded(ctx, [
        [far.x + side * (far.hw - kFar - lwFar), far.y],
        [far.x + side * (far.hw - kFar - lwFar * 2), far.y],
        [near.x + side * (near.hw - kNear - lwNear * 2), near.y],
        [near.x + side * (near.hw - kNear - lwNear), near.y],
      ], 'rgba(255,255,255,0.75)', null);
    }

    // Lane paint: three lanes, dashed, sized in metres so the dashes keep
    // their proportions all the way to the horizon.
    if (Math.floor(far.s / 9) % 2 === 0) {
      for (const lane of [-1.95, 0, 1.95]) {
        const dFar = 0.1 * far.scale;
        const dNear = 0.1 * near.scale;
        folded(ctx, [
          [far.x + lane * far.scale - dFar, far.y],
          [far.x + lane * far.scale + dFar, far.y],
          [near.x + lane * near.scale + dNear, near.y],
          [near.x + lane * near.scale - dNear, near.y],
        ], 'rgba(255,255,255,0.6)', null);
      }
    }
    // A thin dark seam where the tarmac meets the kerb.
    for (const side of [-1, 1]) {
      const sf = 0.06 * far.scale;
      const sn = 0.06 * near.scale;
      folded(ctx, [
        [far.x + side * (far.hw - kFar), far.y],
        [far.x + side * (far.hw - kFar - sf), far.y],
        [near.x + side * (near.hw - kNear - sn), near.y],
        [near.x + side * (near.hw - kNear), near.y],
      ], 'rgba(20,22,28,0.28)', null);
    }

    // Start / finish checkers wherever the band crosses a lap boundary.
    const lapFar = Math.floor(far.s / this.mapLength);
    const lapNear = Math.floor(near.s / this.mapLength);
    if (lapFar !== lapNear) {
      const cols = 12;
      const rows = 2;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const k0 = r / rows;
          const k1 = (r + 1) / rows;
          const x0 = far.x - far.hw + (c / cols) * far.hw * 2;
          const x1 = far.x - far.hw + ((c + 1) / cols) * far.hw * 2;
          const nx0 = near.x - near.hw + (c / cols) * near.hw * 2;
          const nx1 = near.x - near.hw + ((c + 1) / cols) * near.hw * 2;
          folded(ctx, [
            [x0 + (nx0 - x0) * k0, far.y + (near.y - far.y) * k0],
            [x1 + (nx1 - x1) * k0, far.y + (near.y - far.y) * k0],
            [x1 + (nx1 - x1) * k1, far.y + (near.y - far.y) * k1],
            [x0 + (nx0 - x0) * k1, far.y + (near.y - far.y) * k1],
          ], (r + c) % 2 ? '#f8f2e2' : '#252a36', null);
        }
      }
    }
  }

  drawAirBand(frame, far, near) {
    const { ctx } = frame;
    // No ground up here — just a faint dotted line marking the racing line.
    // The dots must be sized in pixels, not in road-widths: a near band's
    // half-width is thousands of pixels and turns a "puff" into a paper sail.
    if (far.d > 32 && Math.floor(far.s / 15) % 2 === 0) {
      const size = clamp(far.d * 0.016, 1.2, 4);
      folded(ctx, [
        [far.x, far.y - size],
        [far.x + size, far.y],
        [far.x, far.y + size],
        [far.x - size, far.y],
      ], 'rgba(255,253,244,0.55)', null);
    }
  }

  drawWaterBand(frame, far, near) {
    const { ctx, w } = frame;
    const wide = (p) => Math.max(p.hw * 9, w * 1.8);
    const sea = this.track.sea || '#3d8fae';
    ctx.fillStyle = frame.lit ? 'rgba(4,78,117,.09)' : Math.floor(far.s / 9) % 2 ? sea : shade(sea, 0.93);
    ctx.beginPath();
    ctx.moveTo(far.x - wide(far), far.y);
    ctx.lineTo(far.x + wide(far), far.y);
    ctx.lineTo(near.x + wide(near), near.y);
    ctx.lineTo(near.x - wide(near), near.y);
    ctx.closePath();
    ctx.fill();

    // Alternating facets catch the sun like the folds of blue tissue.
    const phase = Math.floor(far.s / 7);
    const foldX = Math.sin(phase * 2.31) * .41;
    folded(ctx, [[far.x-far.hw,far.y], [far.x+far.hw,far.y],
      [near.x+near.hw*foldX,near.y]], phase % 2 ? '#ffeab823' : '#062d5320', null);
    if (far.d > 4 && far.d < 85) {
      const glint = w * (.76 + Math.sin(far.s * 4) * .09);
      const length = near.scale * (.19 + .12 * Math.sin(this.time * 4 + far.s));
      folded(ctx, [[glint-length,far.y],[glint+length,far.y],[glint,Math.min(near.y,far.y+length*.23)]],
        'rgba(255,243,189,.42)', null);
    }

    // The channel: a calmer strip of water between two foam lines.
    folded(ctx, [
      [far.x - far.hw, far.y],
      [far.x + far.hw, far.y],
      [near.x + near.hw, near.y],
      [near.x - near.hw, near.y],
    ], 'rgba(255,255,255,0.1)', null);

    // A hairline of foam at each edge — wide enough to read, thin enough not
    // to look like a ski slope.
    for (const side of [-1, 1]) {
      const fw = 0.16 * far.scale;
      const nw = 0.16 * near.scale;
      folded(ctx, [
        [far.x + side * far.hw, far.y],
        [far.x + side * (far.hw - fw), far.y],
        [near.x + side * (near.hw - nw), near.y],
        [near.x + side * near.hw, near.y],
      ], 'rgba(255,255,255,0.75)', null);
    }

    // Crests, drawn small and often so the channel moves.
    if (Math.floor(far.s / 6) % 2 === 0) {
      const size = Math.max(1, Math.min(far.hw * 0.04, 9));
      ctx.save();
      ctx.globalAlpha = 0.32;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.8, Math.min(size * 0.3, 3));
      for (const off of [-0.5, 0.25]) {
        ctx.beginPath();
        ctx.moveTo(far.x + far.hw * off - size * 1.6, far.y);
        ctx.quadraticCurveTo(far.x + far.hw * off, far.y - size * 1.9, far.x + far.hw * off + size * 1.6, far.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Dashed centre line of the harbour channel.
    if (Math.floor(far.s / 8) % 2 === 0) {
      const dFar = 0.12 * far.scale;
      const dNear = 0.12 * near.scale;
      folded(ctx, [
        [far.x - dFar, far.y], [far.x + dFar, far.y],
        [near.x + dNear, near.y], [near.x - dNear, near.y],
      ], 'rgba(255,255,255,0.5)', null);
    }
  }

  // Strips of race tape mark the course even when the next hoop is around
  // a bend. Anchor each colour change to a world distance to avoid flicker.
  drawCourseTape(frame) {
    const { ctx, camS } = frame;
    const step = 6;
    const last = Math.floor((camS + 104) / step) * step;
    let far = this.projectS(frame, last + step);
    ctx.save();
    for (let s = last; s > camS - step; s -= step) {
      const near = this.projectS(frame, Math.max(s, camS + 2));
      if (!near || !far || near.d >= far.d) break;
      ctx.globalAlpha = clamp((102 - near.d) / 65, 0, .94);
      for (const side of [-1, 1]) {
        const x = near.x + side * near.hw, u = far.x + side * far.hw;
        if (Math.min(x, u) > frame.w + 40 || Math.max(x, u) < -40) continue;
        const y = near.y, v = far.y;
        const r = near.scale * .29, q = far.scale * .29;
        folded(ctx, [[u,v],[u+q*side,v],[x+r*side,y],[x,y]],
          s % (2 * step) ? this.track.edge : PAPER, null);
        folded(ctx, [[u,v],[x,y],[x,y+.42*r],[u,v+.42*q]], '#192c52ac', null);
      }
      far = near;
    }
    ctx.restore();
  }

  /* ── scenery ───────────────────────────────────────────────────────────── */

  /** A white trackside fence: posts every 13 m and two rails between them. */
  drawFences(frame) {
    const { ctx } = this;
    const step = 13;
    const start = Math.ceil(frame.camS / step) * step;
    for (let s = start; s < frame.camS + 190; s += step) {
      if (legAt(s).id !== 'road') continue;
      const a = this.projectS(frame, s);
      const b = this.projectS(frame, s + step);
      if (!a || !b || a.d < 3) continue;
      ctx.save();
      ctx.globalAlpha = clamp(1 - (a.d - 150) / 60, 0.12, 1);
      for (const side of [-1, 1]) {
        const ax = a.x + side * (a.hw + a.scale * 1.5);
        const bx = b.x + side * (b.hw + b.scale * 1.5);
        const ay = a.y - a.scale * 1.15;
        const by = b.y - b.scale * 1.15;
        ctx.strokeStyle = 'rgba(248,242,226,0.85)';
        ctx.lineWidth = Math.max(0.8, a.scale * 0.07);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(ax, ay + a.scale * 0.36);
        ctx.lineTo(bx, by + b.scale * 0.36);
        ctx.stroke();
        ctx.fillStyle = 'rgba(248,242,226,0.92)';
        ctx.fillRect(ax - a.scale * 0.05, ay, Math.max(1, a.scale * 0.1), a.scale * 1.25);
      }
      ctx.restore();
    }
  }

  drawPine(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * p.hw * 2.3;
    const hgt = p.scale * 5.6;
    if (hgt < 6) return;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 170) / 80, 0.12, 1);
    ctx.fillStyle = '#6b4f33';
    ctx.fillRect(x - p.scale * 0.1, p.y - hgt * 0.22, Math.max(1, p.scale * 0.2), hgt * 0.22);
    for (let i = 0; i < 3; i += 1) {
      const base = p.y - hgt * (0.18 + i * 0.26);
      const half = p.scale * (1.45 - i * 0.32);
      folded(ctx, [[x - half, base], [x, base - hgt * 0.36], [x + half, base]], i % 2 ? '#4f8450' : '#5e9560', 'rgba(35,39,51,0.18)', 1);
    }
    ctx.restore();
  }

  drawPad(frame, pad) {
    const p = this.projectS(frame, pad.s);
    if (!p) return;
    const { ctx } = this;
    const wdt = p.scale * 2.1;
    const hgt = p.scale * 2.6;
    if (hgt < 3) return;
    const x = p.x + pad.x * p.scale;
    ctx.save();
    ctx.globalAlpha = 0.9;
    for (let i = 0; i < 3; i += 1) {
      const y = p.y - i * hgt * 0.34;
      folded(ctx, [
        [x - wdt / 2, y],
        [x, y - hgt * 0.32],
        [x + wdt / 2, y],
        [x + wdt * 0.3, y - hgt * 0.02],
        [x, y - hgt * 0.2],
        [x - wdt * 0.3, y - hgt * 0.02],
      ], i === 0 ? '#ffd75e' : '#ffc94d', null);
    }
    ctx.restore();
  }

  drawHedge(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * (p.hw + p.scale * 0.85);
    const wdt = p.scale * 5.2;
    const hgt = p.scale * 0.85;
    if (hgt < 1.2) return;
    const base = p.y - p.scale * 0.08;
    const dark = shade(this.track.terrain, 0.78);
    const light = shade(this.track.terrain, 0.94);
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 150) / 80, 0.15, 1);
    folded(ctx, [[x - wdt / 2, base], [x - wdt * 0.34, base - hgt * 0.72], [x - wdt * 0.06, base - hgt * 1.05], [x + wdt * 0.3, base - hgt * 0.8], [x + wdt / 2, base]], dark, 'rgba(35,45,35,0.32)', 0.8);
    folded(ctx, [[x - wdt * 0.06, base - hgt * 1.05], [x + wdt * 0.3, base - hgt * 0.8], [x + wdt * 0.12, base - hgt * 0.55]], light, null);
    ctx.restore();
  }

  drawChevronBoard(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * p.hw * 1.55;
    const wdt = p.scale * 2.6;
    const hgt = p.scale * 1.25;
    if (hgt < 3) return;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 170) / 80, 0.12, 1);
    ctx.fillStyle = '#3a3244';
    ctx.fillRect(x - p.scale * 0.08, p.y - hgt * 0.4, Math.max(1, p.scale * 0.16), hgt * 0.4);
    folded(ctx, [[x - wdt / 2, p.y - hgt], [x + wdt / 2, p.y - hgt], [x + wdt / 2, p.y], [x - wdt / 2, p.y]], '#f8f2e2', 'rgba(35,39,51,0.4)', Math.max(0.6, p.scale * 0.05));
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = Math.max(1, hgt * 0.18);
    for (let i = 0; i < 3; i += 1) {
      const cx = x - wdt * 0.26 + i * wdt * 0.24;
      ctx.beginPath();
      ctx.moveTo(cx - side * wdt * 0.09, p.y - hgt * 0.72);
      ctx.lineTo(cx + side * wdt * 0.05, p.y - hgt * 0.5);
      ctx.lineTo(cx - side * wdt * 0.09, p.y - hgt * 0.28);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawProps(frame) {
    const props = [];
    const camS = frame.camS;
    const push = (s, d, draw) => {
      if (d > 2 && d < 250) props.push({ d, draw });
    };

    // Pop-up pinwheel islands above the clouds, then a spectator flotilla.
    for (let s = Math.ceil(camS / 42) * 42; s < camS + 145; s += 42) {
      const d = s - camS;
      const side = (s / 42) % 2 ? -1 : 1;
      if (d > 7) push(s, d, () => this.drawIsland(frame, s, side));
    }

    // Start gantry and the grandstands that line the main straight. They sit
    // on tarmac, so a boat looking back at the harbour must not see them
    // floating on the sea.
    // The line itself is under the start/finish arch. At the lights the
    // camera is inside it, so it appears on the approach — including the last
    // stretch of water, where the finish is already in sight.
    const archD = this.ahead(camS, 0);
    if (archD > 20 && archD < 240) push(0, archD, () => this.drawGantry(frame, 0, true));

    for (const s of frame.leg.id === 'road' ? [48, 66, 112, 164] : []) {
      const d = this.ahead(camS, s);
      if (d < 3 || d > 240) continue;
      if (s === 48) push(s, d, () => this.drawGantry(frame, s));
      else push(s, d, () => this.drawGrandstand(frame, s, s % 92 === 46 ? 1 : -1));
    }

    // The ramp at the end of the tarmac, and the quay where the sea ends.
    for (const leg of LEGS) {
      if (leg.id === 'road') {
        const d = this.ahead(camS, leg.to);
        if (d > 2 && d < 220) props.push({ d, draw: () => this.drawRamp(frame, leg.to) });
      }

      if (leg.id === 'air') {
        const d = this.ahead(camS, leg.to);
        if (d > 2 && d < 220) props.push({ d, draw: () => this.drawSplash(frame, leg.to) });
      }
    }

    // Fire pits along the verge. They are the loudest thing on the roadside
    // and they cost four polygons and a glow.
    const pitGap = this.track.motif === 'volcano' ? 58 : 84;
    for (let s = Math.ceil(camS / pitGap) * pitGap; s < camS + 220; s += pitGap) {
      if (legAt(s).id !== 'road') continue;
      push(s, this.ahead(camS, s), () => this.drawFirePit(frame, s, Math.round(s / pitGap) % 2 ? 1 : -1));
    }

    // Palms and advertising, only alongside the tarmac.
    for (let s = Math.ceil(camS / 38) * 38; s < camS + 240; s += 38) {
      const d = this.ahead(camS, s);
      if (legAt(s).id !== 'road') continue;
      if (this.track.motif === 'volcano') continue;
      if (s % 76 < 2) continue;
      push(s, d, () => this.drawPalm(frame, s, s % 76 < 38 ? 1 : -1));
    }
    for (let s = Math.ceil(camS / 72) * 72; s < camS + 240; s += 72) {
      const d = this.ahead(camS, s);
      if (legAt(s).id !== 'road') continue;
      push(s, d, () => this.drawBoard(frame, s, Math.round(s / 72) % 2 ? 1 : -1, Math.round(s / 72) % 3));
    }

    // Painted boost pads: the one bit of the track that gives something back.
    for (const pad of this.run.pads) {
      const d = this.ahead(camS, pad.s);
      if (d > 3 && d < 180) props.push({ d, draw: () => this.drawPad(frame, pad) });
    }

    // Low hedges break up the grass verge, alternating sides with gaps.
    for (let s = Math.ceil(camS / 46) * 46; s < camS + 210; s += 46) {
      const p = this.projectS(frame, s);
      if (!p || p.leg !== 'road') continue;
      if (Math.round(s / 46) % 3 === 0) continue;
      push(s, this.ahead(camS, s), () => this.drawHedge(frame, s, s % 92 < 46 ? 1 : -1));
    }

    // Tyre stacks lean on the outside of every real corner.
    for (let s = Math.ceil(camS / 26) * 26; s < camS + 220; s += 26) {
      const d = this.ahead(camS, s);
      const p = this.projectS(frame, s);
      if (!p || p.leg !== 'road' || Math.abs(p.k) < 0.023) continue;
      push(s, d, () => this.drawTyres(frame, s, -Math.sign(p.k)));
      if (Math.round(s / 26) % 2 === 0) {
        push(s, d, () => this.drawChevronBoard(frame, s, -Math.sign(p.k)));
      }
    }

    // Pines and palms behind the fence give the straights a skyline.
    for (let s = Math.ceil(camS / 47) * 47; s < camS + 240; s += 47) {
      if (legAt(s).id !== 'road') continue;
      push(s, this.ahead(camS, s), () => this.drawPine(frame, s, Math.round(s / 47) % 2 ? 1 : -1));
    }

    // Only show targets ahead on this racer's actual lap.
    for (const gate of this.run.gates) {
      const d = gate.s - camS;
      if (d > 3 && d < 165) props.push({ d, draw: () => this.drawGate(frame, gate) });
    }
    const water = LEGS.find((l) => l.id === 'water');
    for (let s = water.from + 24; s < water.to + 24; s += 44) {
      if (legAt(s).id !== 'water') continue;
      const d = this.ahead(camS, s);
      if (d > 2 && d < 220) props.push({ d, draw: () => this.drawBuoys(frame, s) });
    }
    {
      const lighthouse = water.from + 70;
      const d = this.ahead(camS, lighthouse);
      if (d > 45 && d < 240) props.push({ d, draw: () => this.drawLighthouse(frame, lighthouse) });
      const quay = water.to;
      const dq = this.ahead(camS, quay);
      if (dq > 2 && dq < 240) props.push({ d: dq, draw: () => this.drawQuay(frame, quay) });
    }

    props.sort((a, b) => b.d - a.d);
    for (const prop of props) prop.draw();
  }

  drawGantry(frame, s, finish = false) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const hw = p.hw * 1.28;
    const top = p.y - p.scale * 7.2;
    const post = Math.max(2, p.scale * 0.5);
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 150) / 120, 0.15, 1);

    for (const side of [-1, 1]) {
      ctx.fillStyle = '#2c3040';
      ctx.fillRect(p.x + side * hw - post / 2, top, post, p.y - top);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(p.x + side * hw - post / 2, top, post * 0.3, p.y - top);
    }
    // Banner with a checkered border and the league wordmark.
    const bh = Math.max(8, p.scale * 1.5);
    panel(ctx, p.x - hw, top, hw * 2, bh, { fill: '#2c3040', radius: 2, stroke: null, shadow: 0 });
    const check = Math.max(2, bh * 0.22);
    for (let c = 0; c < Math.floor((hw * 2) / check); c += 1) {
      if (c % 2 === 0) continue;
      ctx.fillStyle = c % 4 === 0 ? PAPER : '#e9ddc4';
      ctx.fillRect(p.x - hw + c * check, top + bh - check, check, check);
    }
    const fs = Math.max(6, bh * 0.58);
    label(ctx, finish ? 'FINISH' : 'PAPER LEAGUE', p.x, top + bh * 0.64, fs, PAPER, 'center');
    if (finish) { ctx.restore(); return; }
    // Five start lights.
    const lightR = Math.max(1.5, bh * 0.11);
    for (let i = 0; i < 5; i += 1) {
      const lx = p.x - lightR * 6 + i * lightR * 3;
      const ly = top - lightR * 1.8;
      ctx.beginPath();
      ctx.arc(lx, ly, lightR, 0, TAU);
      ctx.fillStyle = this.run.state === 'racing' ? '#6fe08c' : i < Math.ceil(this.run.countdown) ? '#ff5a4e' : '#4b4f5a';
      ctx.fill();
    }
    ctx.restore();
  }

  drawGrandstand(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * p.hw * 3.4;
    const wdt = p.scale * 22;
    const hgt = p.scale * 7;
    if (wdt < 8 || p.d < 14) return;
    const y = p.y;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 160) / 100, 0.15, 1);

    // The stepped card of the stand.
    const standFill = (this.track.scenery && this.track.scenery.wall2) || '#efe4cc';
    panel(ctx, x - wdt / 2, y - hgt, wdt, hgt, { fill: standFill, radius: Math.max(1, hgt * 0.04), stroke: 'rgba(35,39,51,0.18)', shadow: 0 });
    const rows = 5;
    for (let r = 0; r < rows; r += 1) {
      const ry = y - hgt + (r / rows) * hgt * 0.82;
      ctx.fillStyle = r % 2 ? 'rgba(37,42,54,0.1)' : 'rgba(37,42,54,0.04)';
      ctx.fillRect(x - wdt / 2, ry, wdt, (hgt / rows) * 0.82);
      // The crowd: little folded people, in team colours.
      const perRow = Math.max(6, Math.round(wdt / Math.max(2.5, p.scale * 0.42)));
      for (let c = 0; c < perRow; c += 1) {
        const cx = x - wdt / 2 + ((c + 0.5) / perRow) * wdt;
        const cy = ry + (hgt / rows) * 0.42;
        const size = Math.max(0.8, p.scale * 0.1);
        ctx.fillStyle = ['#e4572e', '#3f7fb5', '#f0c04a', '#6a9f5c', '#d9d3c4'][(c + r * 3 + Math.round(s)) % 5];
        ctx.beginPath();
        ctx.arc(cx, cy, size, 0, TAU);
        ctx.fill();
      }
    }
    // Roof and flags.
    ctx.fillStyle = '#c8556a';
    ctx.fillRect(x - wdt / 2 - p.scale * 0.3, y - hgt - p.scale * 0.5, wdt + p.scale * 0.6, Math.max(2, p.scale * 0.5));
    ctx.fillStyle = '#2c3040';
    ctx.fillRect(x - wdt / 2, y - hgt - p.scale * 0.5, wdt, Math.max(1, p.scale * 0.16));
    for (let f = 0; f < 3; f += 1) {
      const fx = x - wdt * 0.4 + f * wdt * 0.4;
      ctx.strokeStyle = 'rgba(37,42,54,0.5)';
      ctx.lineWidth = Math.max(0.6, p.scale * 0.05);
      ctx.beginPath();
      ctx.moveTo(fx, y - hgt - p.scale * 0.5);
      ctx.lineTo(fx, y - hgt - p.scale * 1.4);
      ctx.stroke();
      folded(ctx, [
        [fx, y - hgt - p.scale * 1.4],
        [fx + p.scale * 0.8, y - hgt - p.scale * 1.2],
        [fx, y - hgt - p.scale * 1.0],
      ], ['#e4572e', '#f0c04a', '#3f7fb5'][f], null);
    }
    ctx.restore();
  }

  drawPalm(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * p.hw * 1.55;
    const hgt = p.scale * 6.4;
    if (hgt < 6) return;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 180) / 90, 0.1, 1);
    ctx.strokeStyle = '#8a6a45';
    ctx.lineWidth = Math.max(1, p.scale * 0.22);
    ctx.beginPath();
    ctx.moveTo(x, p.y);
    ctx.quadraticCurveTo(x + side * p.scale * 0.35, p.y - hgt * 0.55, x + side * p.scale * 0.2, p.y - hgt);
    ctx.stroke();
    const tx = x + side * p.scale * 0.2;
    const ty = p.y - hgt;
    for (let i = 0; i < 6; i += 1) {
      const a = -Math.PI / 2 + (i / 5 - 0.5) * 2.4;
      const len = p.scale * (1.8 + (i % 2) * 0.5);
      folded(ctx, [
        [tx, ty],
        [tx + Math.cos(a) * len, ty + Math.sin(a) * len * 0.62],
        [tx + Math.cos(a + 0.35) * len * 0.55, ty + Math.sin(a + 0.35) * len * 0.4],
      ], i % 2 ? '#5f9e5c' : '#79b56c', 'rgba(35,39,51,0.15)', 1);
    }
    ctx.restore();
  }

  drawBoard(frame, s, side, variant) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * p.hw * 1.72;
    const wdt = p.scale * 3.4;
    const hgt = p.scale * 1.5;
    if (hgt < 3) return;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 180) / 90, 0.1, 1);
    ctx.fillStyle = '#3a3244';
    ctx.fillRect(x - p.scale * 0.12, p.y - hgt * 0.6, p.scale * 0.24, hgt * 0.6);
    const words = ['FOLD', 'STAPLE', 'CREASE'];
    folded(ctx, [[x - wdt / 2, p.y - hgt], [x + wdt / 2, p.y - hgt], [x + wdt / 2, p.y], [x - wdt / 2, p.y]], variant === 0 ? '#f4e3c4' : variant === 1 ? '#e4572e' : '#3f7fb5', 'rgba(35,39,51,0.4)', Math.max(0.6, p.scale * 0.05));
    label(ctx, words[variant], x, p.y - hgt * 0.32, Math.max(3, hgt * 0.4), variant === 1 ? PAPER : INK, 'center');
    ctx.restore();
  }

  drawTyres(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + side * (p.hw + p.scale * 1.0);
    const r = Math.max(1.5, p.scale * 0.55);
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 170) / 90, 0.12, 1);
    for (let i = 0; i < 3; i += 1) {
      const yy = p.y - r * 1.6 * i - r;
      ctx.beginPath();
      ctx.ellipse(x, yy, r, r * 0.72, 0, 0, TAU);
      ctx.fillStyle = i % 2 ? '#2b2b31' : '#36363d';
      ctx.fill();
      ctx.strokeStyle = '#e9ddc4';
      ctx.lineWidth = Math.max(0.5, r * 0.13);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawIsland(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx, w } = frame;
    const x = p.x + side * p.scale * 13;
    if (x < -5*p.scale || x > w + 5*p.scale) return;
    const sea = p.leg === 'water';
    const color = side > 0 ? this.track.edge : this.track.accent;
    ctx.save();
    ctx.translate(x, p.y + (sea ? 0 : p.scale * (2 + Math.sin(s)*1.4)));
    ctx.scale(p.scale, p.scale);
    ctx.globalAlpha = clamp((145 - p.d) / 70, 0, 1) * clamp((p.d - 7) / 14, 0, 1);
    if (sea) {
      ctx.translate(0, Math.sin(this.time * 2 + s) * .15);
      folded(ctx, [[-3,0],[2.8,0],[1.4,1.3],[-1.8,.65]], '#103a6345', null);
      folded(ctx, [[-3,-1.4],[2.8,-1.4],[1.6,0],[-2,0]], PAPER, INK, .065);
      folded(ctx, [[-3,-1.4],[1.6,0],[-2,0]], color, null);
      folded(ctx, [[-.4,-6],[-.4,-1.6],[2.3,-1.6]], color, INK, .065);
      folded(ctx, [[-.55,-5.4],[-.55,-1.6],[-2.6,-1.6]], PAPER, INK, .065);
      folded(ctx, [[-.4,-6],[-1.8,-5.8],[-.4,-5.42]], GOLD, INK, .04);
    } else {
      folded(ctx, [[-4,0],[4,0],[.6,2.8]], '#967358', INK, .06);
      folded(ctx, [[-4,0],[1,0],[.6,2.8]], '#d2ae7b', null);
      folded(ctx, [[-4,0],[-1,-1],[2,-.8],[4,0],[.5,.7]], '#8ac976', INK, .055);
      ctx.fillStyle = '#8c533b';
      ctx.fillRect(-.16,-5,.32,5);
      ctx.translate(0,-5);
      ctx.rotate(s + this.time * side * 1.4);
      for (let i=0; i<4; i++) {
        folded(ctx, [[0,0],[-2.8,-2.8],[0,-2.8]], i%2 ? color : PAPER, INK, .045);
        folded(ctx, [[0,0],[0,-2.8],[.95,-1.75]], i%2 ? PAPER : GOLD, INK, .045);
        ctx.rotate(TAU/4);
      }
    }
    ctx.restore();
  }

  drawGate(frame, gate) {
    const p = this.projectS(frame, gate.s);
    if (!p) return;
    const { ctx, racer, w } = frame;
    const water = gate.leg === 'water';
    const aligned = Math.abs(racer.x - gate.x) <= gate.radius;
    const active = this.run.nextGate(racer.s) === gate;
    const color = active && aligned ? '#5affa8' : GOLD;
    // Use the same lateral scale for the opening and its offset. A gentle
    // near clip keeps a missed target from sweeping across the whole screen.
    const r = gate.radius * p.scale;
    const x = p.x + gate.x * p.scale;
    if (x + r * 1.4 < 0 || x - r * 1.4 > w) return;
    const y = water ? p.y : p.y - r * 0.25;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = clamp((165 - p.d) / 60, 0, 1) * clamp((p.d - 3) / 5, 0, 1);
    ctx.scale(r, r);
    if (!water) {
      // Two layers of die-cut stock, with a broken highlight along the rim.
      ctx.scale(1, .83);
      for (const [radius, stroke, thickness] of [[1.08, INK, .22], [1.08, color, .157], [1.02, PAPER, .045]]) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = thickness;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, TAU);
        ctx.stroke();
      }
      ctx.setLineDash([.34, .51]);
      ctx.lineWidth = .075;
      ctx.strokeStyle = PAPER;
      ctx.lineDashOffset = this.time * .45;
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      // Flagged buoys are the width of the scoring channel, with a broken
      // reflection below each folded flag.
      for (const side of [-1,1]) {
        ctx.save();
        ctx.scale(side, 1);
        ctx.translate(1.09, .035 * Math.sin(this.time * 4 + side));
        folded(ctx, [[-.14,0],[.16,0],[.1,.47],[.02,.14],[-.04,.3]], 'rgba(255,245,171,.4)', null);
        folded(ctx, [[-.1,0],[0,-.74],[.15,0]], color, INK, .035);
        folded(ctx, [[0,-.75],[.47,-.58],[0,-.42]], color, INK, .032);
        folded(ctx, [[-.09,-.13],[.13,-.13],[.1,-.25],[-.07,-.25]], PAPER, null);
        ctx.restore();
      }
    }
    for (const dy of [0, .21]) {
      folded(ctx, [[-.52,dy],[0,dy-.21],[.52,dy],[.52,dy+.11],[0,dy-.08],[-.52,dy+.11]],
        color, INK, .026);
    }
    ctx.restore();
  }

  drawBuoys(frame, s) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const r = Math.max(1.4, p.scale * 0.36);
    for (const side of [-1, 1]) {
      const x = p.x + side * (p.hw + r * 1.5);
      ctx.save();
      ctx.globalAlpha = clamp(1 - (p.d - 170) / 80, 0.12, 1);
      folded(ctx, [
        [x, p.y - r * 2.4],
        [x + r * 0.8, p.y - r * 0.6],
        [x + r * 0.5, p.y],
        [x - r * 0.5, p.y],
        [x - r * 0.8, p.y - r * 0.6],
      ], side > 0 ? '#e4572e' : '#f3e3c6', 'rgba(35,39,51,0.4)', Math.max(0.5, r * 0.14));
      ctx.strokeStyle = 'rgba(37,42,54,0.45)';
      ctx.lineWidth = Math.max(0.5, r * 0.08);
      ctx.beginPath();
      ctx.moveTo(x, p.y - r * 2.4);
      ctx.lineTo(x, p.y - r * 3.4);
      ctx.stroke();
      ctx.fillStyle = GOLD;
      ctx.fillRect(x, p.y - r * 3.4, r * 0.9, r * 0.5);
      ctx.restore();
    }
  }

  drawLighthouse(frame, s) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + p.hw * 3.4;
    const hgt = p.scale * 13;
    const wdt = p.scale * 1.7;
    if (hgt < 8) return;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 180) / 90, 0.2, 1);
    // Rock.
    folded(ctx, [[x - wdt * 2.2, p.y], [x - wdt * 0.6, p.y - hgt * 0.32], [x + wdt * 1.4, p.y - hgt * 0.28], [x + wdt * 2.4, p.y]], '#6d6a63', 'rgba(20,22,28,0.3)', 1);
    // Tower with red bands.
    for (let i = 0; i < 5; i += 1) {
      const y0 = p.y - hgt * 0.3 - (i / 5) * hgt * 0.6;
      const y1 = p.y - hgt * 0.3 - ((i + 1) / 5) * hgt * 0.6;
      folded(ctx, [[x - wdt * 0.5, y0], [x + wdt * 0.5, y0], [x + wdt * 0.42, y1], [x - wdt * 0.42, y1]], i % 2 ? '#f4e6cd' : '#d9503f', null);
    }
    ctx.fillStyle = '#2c3040';
    ctx.fillRect(x - wdt * 0.55, p.y - hgt * 0.95, wdt * 1.1, hgt * 0.06);
    ctx.fillStyle = 'rgba(255,226,150,0.95)';
    ctx.fillRect(x - wdt * 0.3, p.y - hgt * 0.9, wdt * 0.6, hgt * 0.05);
    ctx.restore();
  }

  drawRamp(frame, s) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const hw = p.hw;
    const lip = p.y - p.scale * 2.8;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 190) / 80, 0.15, 1);

    // Clouds ahead of the lip, so the road dissolves into sky rather than
    // ending against a flat cream band.
    for (let i = 0; i < 4; i += 1) {
      this.cloud(p.x + (i - 1.5) * hw * 0.7, lip - p.scale * (0.5 + (i % 2) * 0.4), Math.max(6, p.scale * 1.2), 0.8);
    }

    // The deck, tilted away from the camera.
    folded(ctx, [
      [p.x - hw * 1.15, p.y],
      [p.x + hw * 1.15, p.y],
      [p.x + hw * 0.82, lip],
      [p.x - hw * 0.82, lip],
    ], '#e9dcc2', '#252a36', Math.max(1, p.scale * 0.06));
    // Chevrons running up the deck.
    for (let i = 0; i < 4; i += 1) {
      const k = (i + 0.5) / 4;
      const y = p.y + (lip - p.y) * k;
      const half = hw * (1.12 - k * 0.3);
      folded(ctx, [
        [p.x - half, y], [p.x, y - p.scale * 0.5], [p.x + half, y],
        [p.x + half * 0.75, y + p.scale * 0.12], [p.x, y - p.scale * 0.28], [p.x - half * 0.75, y + p.scale * 0.12],
      ], i % 2 ? '#e4572e' : '#ffd75e', null);
    }
    // Side rails.
    for (const side of [-1, 1]) {
      ctx.strokeStyle = '#2c3040';
      ctx.lineWidth = Math.max(1.5, p.scale * 0.22);
      ctx.beginPath();
      ctx.moveTo(p.x + side * hw * 1.18, p.y);
      ctx.lineTo(p.x + side * hw * 0.84, lip);
      ctx.stroke();
      for (let i = 0; i < 3; i += 1) {
        const k = (i + 0.5) / 3;
        ctx.fillStyle = '#f8f2e2';
        ctx.fillRect(p.x + side * hw * (1.18 - k * 0.34) - p.scale * 0.05, p.y + (lip - p.y) * k, Math.max(1, p.scale * 0.1), p.scale * 0.7);
      }
    }
    // Checkered lip.
    const check = Math.max(3, p.scale * 0.5);
    const lipH = Math.max(2, p.scale * 0.42);
    for (let i = 0; i < Math.floor((hw * 1.64) / check); i += 1) {
      ctx.fillStyle = i % 2 ? '#252a36' : '#f8f2e2';
      ctx.fillRect(p.x - hw * 0.82 + i * check, lip - lipH, check, lipH);
    }
    label(ctx, 'LAUNCH', p.x, lip - lipH - p.scale * 0.4, Math.max(5, p.scale * 0.6), PAPER, 'center');
    ctx.restore();
  }

  drawSplash(frame, s) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const r = p.hw * 1.5;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 190) / 80, 0.15, 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = Math.max(1.2, p.scale * 0.12);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r, r * 0.3, 0, 0, TAU);
    ctx.stroke();
    for (let i = 0; i < 7; i += 1) {
      const a = (i / 7) * TAU;
      folded(ctx, [
        [p.x + Math.cos(a) * r * 0.9, p.y + Math.sin(a) * r * 0.22],
        [p.x + Math.cos(a) * r * 1.2, p.y - p.scale * 1.4 - Math.sin(a) * p.scale * 0.4],
        [p.x + Math.cos(a) * r * 1.05, p.y + Math.sin(a) * r * 0.3],
      ], i % 2 ? 'rgba(255,255,255,0.8)' : 'rgba(220,245,250,0.65)', null);
    }
    ctx.restore();
  }

  drawQuay(frame, s) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const hw = p.hw;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (p.d - 190) / 80, 0.15, 1);
    // A stone harbour wall the sea runs into.
    ctx.fillStyle = '#b9ac93';
    ctx.fillRect(p.x - hw * 2.6, p.y - p.scale * 0.6, hw * 5.2, p.scale * 0.6);
    for (let i = 0; i < 16; i += 1) {
      ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.16)' : 'rgba(37,42,54,0.12)';
      ctx.fillRect(p.x - hw * 2.6 + i * (hw * 5.2 / 16), p.y - p.scale * 0.6, hw * 5.2 / 16, p.scale * 0.6);
    }
    ctx.fillStyle = '#e4572e';
    ctx.fillRect(p.x - hw * 2.6, p.y - p.scale * 0.72, hw * 5.2, Math.max(1, p.scale * 0.12));
    ctx.restore();
  }

  /**
   * The little jump ramps. A folded paper wedge laid across the lane, with a
   * chevron on the face; it is drawn on the road plane so the kart appears to
   * ride up it rather than through it.
   */
  drawJumpRamps(frame) {
    const { ctx } = this;
    for (const ramp of this.run.ramps) {
      const d = this.ahead(frame.camS, ramp.s);
      if (d < 1.5 || d > 170) continue;
      const near = this.projectS(frame, ramp.s - 1.2);
      const far = this.projectS(frame, ramp.s + 2.6);
      if (!near || !far) continue;
      const alpha = clamp(1 - (d - 120) / 50, 0.2, 1);
      const half = 2.7;
      const nx = near.x + ramp.x * near.scale;
      const fx = far.x + ramp.x * far.scale;
      const lift = far.scale * 0.62;
      ctx.save();
      ctx.globalAlpha = alpha;
      // The deck.
      folded(ctx, [
        [nx - half * near.scale, near.y],
        [nx + half * near.scale, near.y],
        [fx + half * far.scale, far.y - lift],
        [fx - half * far.scale, far.y - lift],
      ], this.track.accent, 'rgba(24,26,34,0.75)', 2);
      // Lit fold along the lip and the side cheeks.
      folded(ctx, [
        [fx - half * far.scale, far.y - lift],
        [fx + half * far.scale, far.y - lift],
        [fx + half * far.scale, far.y],
        [fx - half * far.scale, far.y],
      ], '#fff2c0', 'rgba(24,26,34,0.55)', 1.5);
      for (const side of [-1, 1]) {
        folded(ctx, [
          [nx + side * half * near.scale, near.y],
          [nx + side * half * near.scale, near.y + near.scale * 0.32],
          [fx + side * half * far.scale, far.y - lift + far.scale * 0.32],
          [fx + side * half * far.scale, far.y - lift],
        ], shade(this.track.accent, 0.8), 'rgba(24,26,34,0.6)', 1.2);
      }
      // Three chevrons up the face.
      for (let i = 0; i < 3; i += 1) {
        const t = 0.22 + i * 0.24;
        const y = near.y + (far.y - lift - near.y) * t;
        const cw = (near.scale + (far.scale - near.scale) * t) * 1.1;
        const cx = nx + (fx - nx) * t;
        ctx.strokeStyle = 'rgba(24,26,34,0.55)';
        ctx.lineWidth = Math.max(1.2, cw * 0.1);
        ctx.beginPath();
        ctx.moveTo(cx - cw, y + cw * 0.3);
        ctx.lineTo(cx, y - cw * 0.22);
        ctx.lineTo(cx + cw, y + cw * 0.3);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /**
   * A fire pit: a dark bowl, a glow, a stack of folded flames and a few embers
   * that rise and die. The flames are deterministic so they flicker without
   * allocating per frame.
   */
  drawFirePit(frame, s, side) {
    const p = this.projectS(frame, s);
    if (!p) return;
    const { ctx } = this;
    const d = this.ahead(frame.camS, s);
    const x = p.x + side * (p.hw + p.scale * 1.5);
    const y = p.y - p.scale * 0.04;
    const size = clamp(p.scale * 0.95, 2, 90);
    if (size < 2 || d < 2) return;
    const seed = s * 0.37;
    const flick = 0.78 + Math.sin(this.time * 7.4 + seed) * 0.14 + Math.sin(this.time * 13.1 + seed * 2) * 0.08;
    const big = this.track.motif === 'volcano' ? 1.35 : 1;
    ctx.save();
    ctx.globalAlpha = clamp(1 - (d - 150) / 70, 0.2, 1);

    // Glow first: a warm pool on the grass and a little on the asphalt.
    const rad = size * 4.2 * big;
    const g = ctx.createRadialGradient(x, y - size * 0.5, 0, x, y - size * 0.5, rad);
    g.addColorStop(0, 'rgba(255,196,90,0.5)');
    g.addColorStop(0.45, 'rgba(255,126,48,0.2)');
    g.addColorStop(1, 'rgba(255,90,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y - size * 0.5, rad, 0, TAU);
    ctx.fill();

    // Bowl and stones.
    ctx.beginPath();
    ctx.ellipse(x, y + size * 0.12, size * 1.25, size * 0.34, 0, 0, TAU);
    ctx.fillStyle = '#2a2329';
    ctx.fill();
    ctx.strokeStyle = 'rgba(18,14,18,0.7)';
    ctx.lineWidth = Math.max(1, size * 0.06);
    ctx.stroke();
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * TAU + 0.4;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * size * 1.05, y + size * 0.1 + Math.sin(a) * size * 0.24, size * 0.2, size * 0.12, a, 0, TAU);
      ctx.fillStyle = i % 2 ? '#6a5a52' : '#4a3f3c';
      ctx.fill();
    }

    // Flames: three curved tongues with a sway, not triangles (a triangle at
    // this size reads as a traffic cone).
    const h = size * 2.35 * big * flick;
    const sway = Math.sin(this.time * 5 + seed) * size * 0.16;
    const flame = (w, hh, color, drift, lean) => {
      ctx.beginPath();
      ctx.moveTo(x - w, y);
      ctx.bezierCurveTo(x - w * 0.95, y - hh * 0.35, x - w * 0.2 + drift, y - hh * 0.55, x + lean, y - hh);
      ctx.bezierCurveTo(x + w * 0.3 + drift, y - hh * 0.5, x + w * 0.95, y - hh * 0.28, x + w, y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    // A little lick off each side, so the silhouette is not a single candle.
    flame(size * 0.52, h * 0.55, this.track.edge, 0, sway * 0.4 - size * 0.9);
    flame(size * 0.46, h * 0.48, '#ff9b3d', 0, sway * 0.3 + size * 0.85);
    flame(size * 1.08, h, this.track.edge, sway * 0.4, sway);
    flame(size * 0.66, h * 0.68, '#ff9b3d', sway * 0.2, sway * 0.7);
    flame(size * 0.33, h * 0.38, '#ffe9a0', 0, sway * 0.4);

    // Embers.
    for (let i = 0; i < 3; i += 1) {
      const t = (this.time * 1.6 + i * 0.37 + seed) % 1;
      const ex = x + Math.sin(seed + i * 2.1) * size * 0.9 + Math.sin(this.time * 5 + i) * size * 0.2;
      const ey = y - size * 0.4 - t * h * 1.4;
      ctx.globalAlpha *= 0.8;
      ctx.fillStyle = i % 2 ? '#ffd27a' : this.track.edge;
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(0.8, size * 0.09 * (1 - t)), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ── objects on the course ─────────────────────────────────────────────── */

  drawItemBoxes(frame) {
    const { ctx } = this;
    for (const box of this.run.boxes) {
      const d = this.ahead(frame.camS, box.s);
      if (d < 2 || d > 190) continue;
      const since = this.run.t - box.takenAt;
      const p = this.projectS(frame, box.s);
      if (!p) continue;
      const size = clamp(p.scale * 0.95, 3.5, Math.min(frame.w, frame.h) * 0.06);
      const x = p.x + box.x * p.scale;
      const y = p.y - size * 1.7;
      // Just collected: the cube shatters into prism shards and a light ring.
      if (since >= 0 && since < 0.75) {
        this.drawBoxShatter(x, y, size, since / 0.75, box.id);
        continue;
      }
      if (since < 9) continue;
      if (d < 8) continue;
      const bob = Math.sin(this.time * 3 + box.id) * size * 0.22;
      const fade = clamp(1 - (d - 150) / 60, 0.25, 1);
      const hue = (this.time * 70 + box.id * 47) % 360;
      ctx.save();
      ctx.globalAlpha = fade;

      // A soft shadow on the cloud floor or the swell, so the cube floats.
      ctx.save();
      ctx.globalAlpha = fade * (0.18 + 0.06 * Math.sin(this.time * 3 + box.id));
      ctx.fillStyle = '#0b2e3c';
      ctx.beginPath();
      ctx.ellipse(x, p.y, size * (1.1 - bob / size * 0.2), size * 0.26, 0, 0, TAU);
      ctx.fill();
      ctx.restore();

      ctx.translate(x, y + bob);
      // A prism halo that breathes.
      const glowR = size * (3.2 + Math.sin(this.time * 4 + box.id) * 0.35);
      const halo = ctx.createRadialGradient(0, 0, size * 0.3, 0, 0, glowR);
      halo.addColorStop(0, `hsla(${hue},100%,80%,0.55)`);
      halo.addColorStop(0.5, `hsla(${(hue + 60) % 360},100%,70%,0.18)`);
      halo.addColorStop(1, `hsla(${(hue + 120) % 360},100%,70%,0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, glowR, 0, TAU);
      ctx.fill();

      // A real turning cube: eight corners rotated and projected, faces
      // painted back to front with a prism gradient and a lit edge.
      const ay = this.time * 1.7 + box.id;
      const ax = 0.55 + Math.sin(this.time * 1.3 + box.id) * 0.18;
      const ca = Math.cos(ay), sa = Math.sin(ay), cb = Math.cos(ax), sb = Math.sin(ax);
      const pt = (vx, vy, vz) => {
        const x1 = vx * ca + vz * sa;
        const z1 = -vx * sa + vz * ca;
        const y1 = vy * cb - z1 * sb;
        const z2 = vy * sb + z1 * cb;
        return [x1 * size * 0.78, -y1 * size * 0.78, z2];
      };
      const V = [[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map((v) => pt(...v));
      const FACES = [[4,5,6,7],[1,0,3,2],[5,1,2,6],[0,4,7,3],[7,6,2,3],[0,1,5,4]];
      const faces = FACES.map((f, i) => {
        const [a0, b0, c0] = [V[f[0]], V[f[1]], V[f[2]]];
        const nz = (b0[0] - a0[0]) * (c0[1] - a0[1]) - (b0[1] - a0[1]) * (c0[0] - a0[0]);
        const z = f.reduce((sum, k) => sum + V[k][2], 0) / 4;
        return { f, i, nz, z };
      }).filter((face) => face.nz < 0).sort((m, n) => m.z - n.z);
      for (const face of faces) {
        const pts = face.f.map((k) => V[k]);
        const light = clamp(0.55 + face.z * 0.35, 0.3, 1);
        const h0 = (hue + face.i * 40) % 360;
        const grad = ctx.createLinearGradient(pts[0][0], pts[0][1], pts[2][0], pts[2][1]);
        grad.addColorStop(0, `hsla(${h0},95%,${Math.round(58 + light * 22)}%,0.92)`);
        grad.addColorStop(1, `hsla(${(h0 + 70) % 360},95%,${Math.round(48 + light * 20)}%,0.92)`);
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < 4; k += 1) ctx.lineTo(pts[k][0], pts[k][1]);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(1, size * 0.09);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.stroke();
        // A "?" on each face that faces the camera squarely.
        if (face.z > 0.35) {
          const cx = pts.reduce((sum, q) => sum + q[0], 0) / 4;
          const cy = pts.reduce((sum, q) => sum + q[1], 0) / 4;
          ctx.save();
          ctx.globalAlpha *= clamp((face.z - 0.35) * 2, 0, 1);
          label(ctx, '?', cx, cy + size * 0.3, Math.max(5, size * 0.95), '#ffffff', 'center');
          ctx.restore();
        }
      }
      // A white glint sweeping over the top.
      const glint = (this.time * 0.8 + box.id * 0.21) % 1;
      if (glint < 0.25) {
        ctx.save();
        ctx.globalAlpha *= 1 - glint / 0.25;
        this.sparkle(ctx, size * 0.5, -size * 0.7, size * 0.55, '#ffffff');
        ctx.restore();
      }
      // Three orbiting sparkles.
      for (let k = 0; k < 3; k += 1) {
        const a = this.time * 2.4 + box.id + (k * TAU) / 3;
        const ox = Math.cos(a) * size * 1.7;
        const oy = Math.sin(a) * size * 0.55 - size * 0.1;
        if (Math.sin(a) < 0) ctx.globalAlpha = fade * 0.5;
        this.sparkle(ctx, ox, oy, size * 0.28, `hsl(${(hue + k * 120) % 360},100%,80%)`);
        ctx.globalAlpha = fade;
      }
      ctx.restore();
    }
  }

  /** A four-point star, for glints and orbiting sparkles. */
  sparkle(ctx, x, y, r, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.fill();
    ctx.restore();
  }

  /** A collected cube: prism shards fly out, a light ring opens, a flash. */
  drawBoxShatter(x, y, size, k, seed) {
    const { ctx } = this;
    const ease = 1 - (1 - k) * (1 - k);
    ctx.save();
    ctx.translate(x, y);
    // the flash
    if (k < 0.3) {
      const r = size * (1.4 + k * 6);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k / 0.3)})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
    }
    // the ring
    ctx.globalAlpha = 1 - k;
    ctx.lineWidth = Math.max(1, size * 0.22 * (1 - k));
    ctx.strokeStyle = `hsl(${(seed * 47 + k * 200) % 360},100%,75%)`;
    ctx.beginPath();
    ctx.ellipse(0, 0, size * (1 + ease * 4.5), size * (0.5 + ease * 2.2), 0, 0, TAU);
    ctx.stroke();
    // the shards
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU + seed;
      const dist = size * (0.4 + ease * (3 + (i % 3)));
      const sx = Math.cos(a) * dist;
      const sy = Math.sin(a) * dist * 0.75 + k * k * size * 3;
      const r = size * 0.42 * (1 - k * 0.7);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(a + k * 9);
      ctx.fillStyle = `hsl(${(seed * 47 + i * 30) % 360},95%,${60 + (i % 2) * 15}%)`;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.8, r * 0.6);
      ctx.lineTo(-r * 0.7, r * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  drawRivals(frame, racer) {
    const mine = racer.s;
    const others = this.run.racers
      .filter((r) => r !== racer && r.deadAt === null)
      .map((r) => ({ r, d: this.ahead(mine, r.s) }))
      .filter((o) => o.d > 2.6 && o.d < 190)
      .sort((a, b) => b.d - a.d);

    for (const { r, d } of others) {
      const p = this.projectS(frame, r.s);
      if (!p) continue;
      const x = p.x + r.x * p.scale;
      // A rival is 2.4 m wide. Capped, so a kart tucked under the camera does
      // not become a wall of paper across the screen.
      const size = clamp(p.scale * 1.2, 4, Math.min(frame.w, frame.h) * 0.17);
      const y = p.y - size * 0.55 - (r.y || 0) * size * 0.95;
      const leg = legAt(r.s);
      const fold = this.folds.get(r.slot);
      this.ctx.save();
      this.ctx.globalAlpha = clamp((d - 2.6) / 1.2, 0, 1) * clamp(1 - (d - 160) / 60, 0.2, 1);
      if ((r.y || 0) > 0.02 && leg.id === 'road' && !fold) this.drawAirFold(size, r, r.steer ?? 0, x, y);
      else this.vehicleSprite(leg.id, x, y, size, r, { fold, own: false, steer: r.steer ?? 0, drift: r.drift ?? 0 });
      // Name only the nearest opponent. Distant tags could hide a gate.
      if (r === others[others.length - 1].r && d < 55) {
        const tag = r.name.toUpperCase();
        const tagSize = clamp(size * .26, 10, 13);
        this.ctx.font = `700 ${tagSize}px ${FONT}`;
        const tw = this.ctx.measureText(tag).width;
        const tagY = y - size * 1.28 - tagSize - 8;
        if (tw + 8 < frame.w * .56 && tagY > frame.h * .2) {
          panel(this.ctx, x - tw / 2 - 4, tagY, tw + 8, tagSize + 6, {
            fill: 'rgba(248,242,226,0.92)', radius: 4, shadow: 0,
          });
          label(this.ctx, tag, x, tagY + tagSize + 1, tagSize, INK, 'center', 700);
        }
      }
      this.ctx.restore();

      // The weapons read from behind: a swung ball, a flame cone.
      if (this.run.t < r.ballUntil) this.drawBallTail(frame, r, size);
      if (this.run.t < r.flameUntil) this.drawFlame(frame, r, size);
    }
  }

  drawBallTail(frame, r, size) {
    const p = this.projectS(frame, r.s + 1.4);
    if (!p) return;
    const swing = Math.sin(this.run.t * 7.2) * 2.8;
    const bx = p.x + (r.x + swing) * p.scale;
    const by = p.y - p.scale * 1.4;
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = 'rgba(35,39,51,0.65)';
    ctx.lineWidth = Math.max(1, size * 0.06);
    ctx.beginPath();
    ctx.moveTo(p.x + r.x * p.scale, p.y - size * 0.6);
    ctx.lineTo(bx, by);
    ctx.stroke();
    folded(ctx, [[bx, by - size * 0.4], [bx + size * 0.4, by], [bx, by + size * 0.4], [bx - size * 0.4, by]], '#5c6b7a', INK, Math.max(1, size * 0.06));
    ctx.restore();
  }

  drawFlame(frame, r, size) {
    const p = this.projectS(frame, r.s + 9);
    if (!p) return;
    const { ctx } = this;
    const x = p.x + r.x * p.scale;
    const y = p.y - p.scale * 0.4;
    ctx.save();
    ctx.globalAlpha = 0.85;
    folded(ctx, [
      [p.x + r.x * p.scale - size * 0.25, p.y - size * 0.4],
      [x, y],
      [p.x + r.x * p.scale + size * 0.25, p.y - size * 0.4],
    ], '#f2a63f', 'rgba(228,87,46,0.6)', 1);
    ctx.restore();
  }

  /* ── vehicles ──────────────────────────────────────────────────────────── */

  drawOwnVehicle(frame, racer) {
    if (racer.deadAt !== null) return;
    const { ctx, w, h } = frame;
    const leg = legAt(racer.s);
    const size = Math.min(w, h) * (leg.id === 'air' ? 0.24 : leg.id === 'water' ? 0.26 : 0.235);
    const steer = this.steerOf(racer);
    const bob = Math.sin(this.time * 6 + racer.bobPhase) * size * 0.025;
    const air = racer.y || 0;
    const x = w / 2 + this.bodyHingeFor(racer.slot).angle * size * 0.16;
    const y = h * 0.82 + bob - air * size * 1.02;
    const fold = this.folds.get(racer.slot);

    // A ground shadow that tracks the kart, not the paper. A glider has no
    // ground to cast one onto; a boat gets a ripple instead.
    if (leg.id !== 'air') {
      ctx.save();
      const shadowK = clamp(1 - air / 2.6, 0.25, 1);
      ctx.globalAlpha = (leg.id === 'water' ? 0.16 : 0.25) * (0.5 + shadowK * 0.5);
      ctx.fillStyle = leg.id === 'water' ? '#0b2e3c' : '#10131a';
      ctx.beginPath();
      ctx.ellipse(w / 2 + steer * size * 0.12, h * 0.9, size * 0.7 * shadowK, size * 0.12 * shadowK, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Tapered streaks rush outward from the course ahead under turbo.
    const turbo = frame.turbo;
    if ((racer.v > 24 || turbo) && !this.reducedMotion?.matches) {
      ctx.save();
      const origin = frame.samples[15].x;
      const count = turbo ? 28 : 10;
      for (let i = 0; i < count; i++) {
        const side = i % 2 ? 1 : -1;
        const t = (this.time * (i < 10 ? 1.6 : 3.6) + i * .373) % 1;
        const xx = w / 2 + side * w * (.27 + .27 * t);
        const yy = h * (.5 + Math.sin(i*5.8) * (.19 + .32*t));
        const len = .09 + turbo * .27;
        const thickness = h * (.002 + turbo * .004);
        ctx.globalAlpha = Math.sin(t * Math.PI) * (i < 10 ? clamp((racer.v - 24) / 50, 0, .5) : turbo*.65);
        folded(ctx, [[xx,yy-thickness],[lerp(xx,origin,len),lerp(yy,frame.horizon,len)],[xx,yy+thickness]],
          turbo && i%3 === 0 ? '#63fff6' : PAPER, null);
      }
      ctx.restore();
    }

    if (racer.draft > 0.15) {
      const k = clamp(racer.draft, 0, 1);
      ctx.save();
      ctx.strokeStyle = '#d8f3ff';
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1, size * 0.012);
      ctx.globalAlpha = 0.14 + k * 0.38;
      for (let i = 0; i < 8; i += 1) {
        const side = i % 2 ? 1 : -1;
        const t = ((this.time * 1.6 + i * 0.13) % 1);
        const xx = w / 2 + side * w * (0.42 - t * 0.2);
        const yy = h * (0.24 + (i % 4) * 0.13);
        ctx.beginPath();
        ctx.moveTo(xx, yy);
        ctx.quadraticCurveTo(x + side * size * 0.5, y - size * (0.5 - t * 0.4), x + side * size * 0.12, y + size * 0.05);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (air > 0.02 && leg.id === 'road' && !fold) {
      this.drawAirFold(size, racer, steer, x, y);
    } else {
      this.vehicleSprite(leg.id, x, y, size, racer, {
        own: true,
        steer,
        fold,
        drift: racer.drift,
        boosting: turbo > 0,
        number: racer.slot + 1,
      });
    }

    const charge = driftTierOf(racer.drift);
    if (charge && !fold) {
      const spark = charge === 3 ? '#ff9de2' : charge === 2 ? '#7fc8ff' : GOLD;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 6 + charge * 4; i++) {
        const side = i%2 ? 1 : -1;
        const t = (this.time * 3 + i * .382) % 1;
        const px = x + size * (side * (.43 + t * .42) - steer * t * .25);
        const py = y + size * (.19 + .43*t - Math.sin(t*Math.PI) * .29 * Math.cos(i*3.7));
        const r = size * (.02 + .012*charge) * (1-t);
        ctx.globalAlpha = 1 - t;
        folded(ctx, [[px-r,py],[px,py-r*2],[px+r,py],[px,py+r]],spark,null);
      }
      ctx.restore();
    }

    if (this.run.t < racer.flameUntil) {
      // A roaring cone of fire thrown forward, with embers and heat shimmer.
      const left = clamp((racer.flameUntil - this.run.t) / RACE.flameTime, 0, 1);
      const reach = size * (1.7 + Math.sin(this.time * 18) * 0.08) * (0.6 + left * 0.4);
      const ox = w / 2;
      const oy = h * 0.84 - size * 0.1;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 9; i += 1) {
        const k = ((this.time * 2.6 + i / 9) % 1);
        const spread = (i - 4) * size * 0.05 * (0.4 + k);
        const cx = ox + spread + Math.sin(this.time * 13 + i) * size * 0.05;
        const cy = oy - reach * k;
        const r = size * (0.12 + k * 0.38);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, `rgba(255,${Math.round(240 - k * 120)},${Math.round(170 - k * 150)},${0.85 * (1 - k)})`);
        g.addColorStop(0.6, `rgba(255,${Math.round(120 - k * 60)},30,${0.5 * (1 - k)})`);
        g.addColorStop(1, 'rgba(255,60,20,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      ctx.save();
      for (let i = 0; i < 10; i += 1) {
        const k = ((this.time * 1.7 + i * 0.137) % 1);
        ctx.globalAlpha = 1 - k;
        ctx.fillStyle = i % 2 ? '#ffd27a' : '#ff8a3c';
        ctx.beginPath();
        ctx.arc(ox + Math.sin(i * 7.3 + this.time * 3) * size * 0.5 * k, oy - reach * (0.2 + k), Math.max(1, size * 0.025), 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    if (this.run.t < racer.ballUntil) {
      // A heavy steel ball on a link chain, with a motion smear on the swing.
      const phase = this.run.t * 7.2;
      const swing = Math.sin(phase) * size * 0.8;
      const vel = Math.cos(phase);
      const ax0 = w / 2;
      const ay0 = h * 0.84 - size * 0.22;
      const bx = w / 2 + swing;
      const by = h * 0.72 + Math.abs(swing) * 0.22;
      const br = size * 0.3;
      ctx.save();
      // smear
      for (let i = 1; i <= 4; i += 1) {
        const ps = Math.sin(phase - vel * i * 0.09) * size * 0.8;
        ctx.globalAlpha = 0.12 * (5 - i) / 4;
        ctx.fillStyle = '#5c6b7a';
        ctx.beginPath();
        ctx.arc(w / 2 + ps, h * 0.72 + Math.abs(ps) * 0.22, br, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // chain links
      const links = 7;
      ctx.lineWidth = Math.max(1.2, size * 0.022);
      ctx.strokeStyle = '#3a4250';
      for (let i = 0; i < links; i += 1) {
        const k = (i + 0.5) / links;
        const lx = ax0 + (bx - ax0) * k;
        const ly = ay0 + (by - ay0) * k;
        ctx.beginPath();
        ctx.ellipse(lx, ly, size * 0.03, size * 0.05, Math.atan2(by - ay0, bx - ax0) + Math.PI / 2 + (i % 2) * 1.2, 0, TAU);
        ctx.stroke();
      }
      // ball
      const g = ctx.createRadialGradient(bx - br * 0.35, by - br * 0.4, br * 0.1, bx, by, br);
      g.addColorStop(0, '#e8eef5');
      g.addColorStop(0.35, '#8fa3b8');
      g.addColorStop(1, '#2c3440');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, TAU);
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, size * 0.03);
      ctx.strokeStyle = INK;
      ctx.stroke();
      // spikes
      ctx.fillStyle = '#4a5563';
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * TAU + phase * 0.2;
        ctx.beginPath();
        ctx.moveTo(bx + Math.cos(a - 0.22) * br, by + Math.sin(a - 0.22) * br);
        ctx.lineTo(bx + Math.cos(a) * br * 1.35, by + Math.sin(a) * br * 1.35);
        ctx.lineTo(bx + Math.cos(a + 0.22) * br, by + Math.sin(a + 0.22) * br);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  vehicleSprite(leg, x, y, size, racer, { own = false, steer = 0, fold = null, drift = 0, boosting = false, number = 1 } = {}) {
    const { ctx } = this;
    const pal = PALETTES[(racer.avatar?.palette ?? 0) % PALETTES.length];
    ctx.save();
    ctx.translate(x, y);
    // The same vertices trace both directions of the fold, even on a
    // rival's camera. The keel swings up first, then the sail catches air.
    let hull = leg === 'water' ? 1 : 0;
    if (fold?.t > 0 && fold.from !== fold.to) {
      const k = fold.t / fold.max;
      hull = fold.to === 'water' ? 1 - k : k;
      hull = hull * hull * (3 - 2 * hull);
      ctx.translate(0, -Math.sin(hull * Math.PI) * size * .36);
    }
    const hingeKey = racer?.slot ?? racer?.name ?? 'seat';
    const bodySteer = this.bodyHingeFor(hingeKey).angle;
    if (leg === 'road') ctx.rotate(bodySteer * 0.045 + drift * 0.06);
    else ctx.rotate(bodySteer * lerp(.2, .11, hull) + hull * Math.sin(this.time * 2.4 + racer.bobPhase) * .025);

    // Hit: a spin-out with a hop, easing out over the stun.
    const hitAge = this.run.t - Math.max(racer.smackAt ?? -99, racer.shredAt ?? -99);
    if (hitAge >= 0 && hitAge < 0.95) {
      const k = hitAge / 0.95;
      ctx.translate(0, -Math.sin(k * Math.PI) * size * 0.32);
      ctx.rotate((1 - (1 - k) ** 3) * TAU * 2);
      const wob = 1 + Math.sin(k * 30) * 0.08 * (1 - k);
      ctx.scale(wob, 2 - wob);
    }

    // Squash and stretch: the sheet compresses on a landing and pulls long
    // under a boost. Presentation only; the physics never sees it.
    const boostAge = this.run.t - (racer.boostAt ?? -99);
    const landAge = this.time - (racer.landAt ?? -99);
    let sx = 1;
    let sy = 1;
    if (boostAge >= 0 && boostAge < 0.32) {
      const k = 1 - boostAge / 0.32;
      sx += k * 0.05;
      sy -= k * 0.04;
    }
    if (landAge >= 0 && landAge < 0.2) {
      const k = 1 - landAge / 0.2;
      sx += k * 0.12;
      sy -= k * 0.16;
    }
    if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
    this.drawForm(leg, size, pal, { own, steer, drift, boosting, number, hull });
    ctx.restore();
    this.drawStatusFx(x, y, size, racer);
  }

  /**
   * Everything that happens *to* a vehicle, drawn over it unrotated: an
   * impact burst and dizzy stars on a hit, flames and smoke while burning,
   * an afterburner on a jet, and a shockwave the moment a powerup fires.
   */
  drawStatusFx(x, y, size, racer) {
    const { ctx } = this;
    const t = this.run.t;
    if (racer.deadAt !== null) return;
    ctx.save();
    ctx.translate(x, y);

    // Jet fold: a blue-white afterburner and a pressure cone.
    if (t < (racer.jetUntil ?? -99)) {
      const left = clamp((racer.jetUntil - t) / RACE.jetTime, 0, 1);
      for (let i = 0; i < 3; i += 1) {
        const flick = 0.8 + Math.sin(this.time * 40 + i * 2) * 0.2;
        const len = size * (0.7 + i * 0.12) * flick;
        const gx = (i - 1) * size * 0.16;
        const g = ctx.createLinearGradient(gx, size * 0.2, gx, size * 0.2 + len);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.35, 'rgba(120,200,255,0.85)');
        g.addColorStop(1, 'rgba(60,120,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(gx - size * 0.07, size * 0.2);
        ctx.quadraticCurveTo(gx, size * 0.2 + len * 1.1, gx + size * 0.07, size * 0.2);
        ctx.fill();
      }
      ctx.globalAlpha = 0.35 * left;
      ctx.strokeStyle = '#bfe6ff';
      ctx.lineWidth = Math.max(1, size * 0.03);
      const cone = (this.time * 3) % 1;
      ctx.beginPath();
      ctx.ellipse(0, -size * 0.1, size * (0.6 + cone * 0.9), size * (0.25 + cone * 0.35), 0, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Burning: licking flames along the body and smoke rising off it.
    if (t < (racer.burnUntil ?? -99)) {
      for (let i = 0; i < 6; i += 1) {
        const fx = (i - 2.5) * size * 0.16;
        const h = size * (0.35 + 0.25 * Math.abs(Math.sin(this.time * 11 + i * 1.7)));
        const g = ctx.createLinearGradient(fx, 0, fx, -h);
        g.addColorStop(0, 'rgba(255,90,30,0.95)');
        g.addColorStop(0.5, 'rgba(255,170,40,0.85)');
        g.addColorStop(1, 'rgba(255,240,160,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(fx - size * 0.08, size * 0.05);
        ctx.quadraticCurveTo(fx - size * 0.06, -h * 0.5, fx + Math.sin(this.time * 9 + i) * size * 0.05, -h);
        ctx.quadraticCurveTo(fx + size * 0.06, -h * 0.5, fx + size * 0.08, size * 0.05);
        ctx.fill();
      }
      for (let i = 0; i < 4; i += 1) {
        const k = (this.time * 0.9 + i * 0.25) % 1;
        ctx.globalAlpha = 0.35 * (1 - k);
        ctx.fillStyle = '#4a4650';
        ctx.beginPath();
        ctx.arc((i - 1.5) * size * 0.15 + Math.sin(k * 6 + i) * size * 0.08, -size * (0.4 + k * 1.1), size * (0.08 + k * 0.18), 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Impact: a comic starburst and an ink ring, right on the hit.
    const hitAge = t - Math.max(racer.smackAt ?? -99, racer.shredAt ?? -99, racer.burnUntil !== undefined ? racer.burnUntil - RACE.burnTime : -99);
    if (hitAge >= 0 && hitAge < 0.45) {
      const k = hitAge / 0.45;
      const r = size * (0.5 + k * 0.9);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.rotate(k * 0.6);
      ctx.beginPath();
      for (let i = 0; i < 16; i += 1) {
        const a = (i / 16) * TAU;
        const rr = i % 2 ? r * 0.55 : r;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr * 0.8 - size * 0.2);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,248,220,0.9)';
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, size * 0.04);
      ctx.strokeStyle = ACCENT;
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = (1 - k) * 0.8;
      ctx.lineWidth = Math.max(1, size * 0.06 * (1 - k));
      ctx.strokeStyle = INK;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * (0.6 + k * 1.6), size * (0.25 + k * 0.6), 0, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Stunned: dizzy stars circling over the cockpit.
    if (t < (racer.stunUntil ?? -99) && racer.respawnAt === null) {
      for (let i = 0; i < 5; i += 1) {
        const a = this.time * 5 + (i * TAU) / 5;
        const sx = Math.cos(a) * size * 0.45;
        const sy = -size * 0.7 + Math.sin(a) * size * 0.12;
        ctx.globalAlpha = Math.sin(a) > 0 ? 1 : 0.55;
        this.star5(ctx, sx, sy, size * (0.07 + 0.02 * Math.sin(a)), i % 2 ? GOLD : '#fffdf4');
      }
      ctx.globalAlpha = 1;
    }

    // A powerup just fired: a shockwave in the item's colour, radial streaks,
    // and its icon punching up out of the vehicle.
    const useAge = t - (racer.usedAt ?? -99);
    if (useAge >= 0 && useAge < 0.7) {
      const k = useAge / 0.7;
      const color = ITEM_COLOR[racer.usedItem] || GOLD;
      const ease = 1 - (1 - k) ** 3;
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = Math.max(1.5, size * 0.1 * (1 - k));
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.ellipse(0, -size * 0.1, size * (0.4 + ease * 1.8), size * (0.2 + ease * 0.8), 0, 0, TAU);
      ctx.stroke();
      ctx.lineWidth = Math.max(1, size * 0.03);
      for (let i = 0; i < 10; i += 1) {
        const a = (i / 10) * TAU;
        const r0 = size * (0.5 + ease * 0.9);
        const r1 = r0 + size * 0.35 * (1 - k);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0 * 0.5 - size * 0.1);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1 * 0.5 - size * 0.1);
        ctx.stroke();
      }
      ctx.translate(0, -size * (0.6 + ease * 0.6));
      const pop = k < 0.25 ? k / 0.25 * 1.25 : 1.25 - (k - 0.25) * 0.4;
      this.drawItemIcon(racer.usedItem, 0, 0, size * 0.55 * pop);
      ctx.restore();
    }
    ctx.restore();
  }

  /** A five-point star. */
  star5(ctx, x, y, r, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.45 : r;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = Math.max(0.8, r * 0.18);
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
  }

  drawForm(leg, size, pal, { own, steer, drift, boosting, number, hull }) {
    const { ctx } = this;
    ctx.save();
    ctx.scale(size / 100, size / 100);
    if (leg === 'road') this.drawKart(pal, { steer, drift, boosting, number });
    else this.drawPaperCraft(pal, hull, steer, own, boosting, number);
    ctx.restore();

    if (own && boosting) {
      for (let i = 0; i < 3; i += 1) {
        const t = (this.time * 9 + i * 0.4) % 1;
        ctx.save();
        ctx.globalAlpha = 1 - t;
        folded(ctx, [
          [(-18 + i * 18) * (size / 100), (30 + t * 26) * (size / 100)],
          [(6 + i * 18) * (size / 100), (34 + t * 20) * (size / 100)],
          [(2 + i * 18) * (size / 100), (52 + t * 22) * (size / 100)],
        ], i % 2 ? '#ffd27a' : '#f2813c', null);
        ctx.restore();
      }
    }
  }

  /** Rear view of the kart: wide rear tyres, a paper body, a wing, a driver. */
  drawKart(pal, { steer = 0, drift = 0, boosting = false, number = 1 } = {}) {
    const { ctx } = this;
    const paper = pal.paper;
    const shade = pal.shade;
    const accent = pal.accent;

    // Rear tyres.
    for (const side of [-1, 1]) {
      const x = side * 66;
      panel(ctx, x - 15, 4, 30, 46, { fill: '#2a2a31', radius: 6, stroke: 'rgba(10,12,16,0.6)' });
      panel(ctx, x - 9, 10, 18, 30, { fill: '#3a3a44', radius: 4, stroke: null });
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x - 12, 8, 5, 26);
    }

    // Chassis and side pods.
    folded(ctx, [[-46, -10], [46, -10], [58, 40], [-58, 40]], paper, INK, 3);
    folded(ctx, [[-60, 8], [-44, 4], [-40, 34], [-58, 36]], accent, INK, 2);
    folded(ctx, [[60, 8], [44, 4], [40, 34], [58, 36]], accent, INK, 2);
    folded(ctx, [[-32, 6], [32, 6], [40, 40], [-40, 40]], shade, 'rgba(35,39,51,0.22)', 1.5);
    folded(ctx, [[-20, 16], [20, 16], [26, 38], [-26, 38]], 'rgba(35,39,51,0.16)', null);

    // A sheet, not a moulding: a centre crease, diagonal folds, folded corner
    // tabs and lit cut edges, so the kart reads as paper at chase distance.
    ctx.strokeStyle = 'rgba(35,39,51,0.22)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.lineTo(0, 40);
    for (const side of [-1, 1]) {
      ctx.moveTo(side * 44, -8);
      ctx.lineTo(side * 10, 22);
      ctx.moveTo(side * 58, 8);
      ctx.lineTo(side * 32, 34);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-46, -9);
    ctx.lineTo(46, -9);
    ctx.moveTo(-60, 8);
    ctx.lineTo(-44, 4);
    ctx.moveTo(60, 8);
    ctx.lineTo(44, 4);
    ctx.stroke();
    // Corner tabs: the bits of sheet you fold behind.
    folded(ctx, [[-46, -10], [-55, -2], [-46, 2]], shade, INK, 1.2);
    folded(ctx, [[46, -10], [55, -2], [46, 2]], shade, INK, 1.2);
    folded(ctx, [[-58, 34], [-67, 38], [-56, 42]], accent, INK, 1.2);
    folded(ctx, [[58, 34], [67, 38], [56, 42]], accent, INK, 1.2);
    // A sheet tab hanging off the rear valance.
    folded(ctx, [[-12, 40], [12, 40], [16, 50], [-16, 50]], shade, INK, 1.2);

    // Rear wing on two struts.
    ctx.fillRect(-42, -26, 5, 16);
    ctx.fillRect(37, -26, 5, 16);
    folded(ctx, [[-62, -34], [62, -34], [66, -22], [-66, -22]], accent, INK, 2.5);
    // The wing is two folded halves meeting on a crease, with a lit top sheet.
    folded(ctx, [[-62, -34], [0, -34], [0, -22], [-66, -22]], 'rgba(255,255,255,0.16)', null);
    ctx.strokeStyle = 'rgba(35,39,51,0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.lineTo(0, -17);
    ctx.stroke();
    folded(ctx, [[-66, -34], [-56, -34], [-56, -14], [-66, -22]], accent, INK, 2);
    folded(ctx, [[66, -34], [56, -34], [56, -14], [66, -22]], accent, INK, 2);
    folded(ctx, [[-70, -16], [-58, -20], [-56, -14], [-68, -10]], accent, INK, 1.2);
    folded(ctx, [[70, -16], [58, -20], [56, -14], [68, -10]], accent, INK, 1.2);

    // Engine block and exhausts.
    folded(ctx, [[-16, 6], [16, 6], [18, 24], [-18, 24]], '#3a3a44', INK, 1.5);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * 10, 27, 6, 4, 0, 0, TAU);
      ctx.fillStyle = '#1d1d22';
      ctx.fill();
    }

    // Driver: shoulders, helmet, a stripe in the team colour.
    folded(ctx, [[-22, -8], [22, -8], [26, 8], [-26, 8]], shade, INK, 2);
    // A fold in the driver's paper suit, and a lit edge on the roll hoop.
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-14, -6);
    ctx.lineTo(0, 6);
    ctx.lineTo(14, -6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -28, 17, 0, TAU);
    ctx.fillStyle = paper;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -28, 17, Math.PI * 0.15, Math.PI * 0.85);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.stroke();
    // Goggles.
    ctx.fillStyle = 'rgba(35,39,51,0.85)';
    ctx.beginPath();
    ctx.roundRect(-11, -26, 22, 7, 3);
    ctx.fill();

    // Number plate.
    ctx.fillStyle = PAPER;
    ctx.beginPath();
    ctx.roundRect(-11, 30, 22, 13, 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();
    label(ctx, String(number), 0, 40, 10, INK, 'center');

    if (drift > 0.2) {
      ctx.globalAlpha = 0.5 + drift * 0.4;
      for (let i = 0; i < 3; i += 1) {
        ctx.fillStyle = drift > 0.75 ? '#7fc8ff' : '#ffd27a';
        ctx.beginPath();
        ctx.arc(-70 - i * 4, 42 - i * 5 + Math.random() * 4, 2.4 - i * 0.4, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (boosting) {
      for (const side of [-1, 1]) {
        folded(ctx, [[side * 10, 30], [side * 4, 52], [side * 16, 46]], '#ffd27a', null);
      }
    }
  }

  /** Rear view of one sheet. The tips sweep in and the centre crease
   * becomes the sail. Both faces stay visible throughout the transition. */
  drawPaperCraft(pal, hull, steer, own, boosting, number) {
    const { ctx } = this;
    const { accent, paper } = pal;
    const peak = Math.sin(Math.PI * hull);
    const tip = lerp(94, 64, hull) - peak * 33;
    const edge = lerp(27, 4, hull) - peak * 37;
    const stern = lerp(10, 39, hull);
    const nose = lerp(-54, -30, hull);
    const seam = lerp(6, 24, hull);
    const sail = Math.max(0, (hull - .35) / .65);
    ctx.lineJoin = 'round';
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      const wing = [tip, edge];
      const root = [seam, stern];
      const corner = [tip * .69, edge + 12 + 17 * hull];
      if (own) {
        // Tapered contrails turn into a forked, curling wake on splashdown.
        const start = lerp(tip - 7, 42, hull);
        const out = start + 16 + hull * 52 - steer * side * 28;
        const tail = 87 + (boosting ? 60 : 0);
        const wake = ctx.createLinearGradient(0, edge, 0, tail);
        wake.addColorStop(0, boosting ? '#fff099' : '#ffffffd9');
        wake.addColorStop(1, 'rgba(255,255,255,0)');
        folded(ctx, [[start,edge],[out,tail],[out-9-hull*28,tail],[start-4,edge]], wake, null);
        if (hull > .5) {
          ctx.fillStyle = '#fffbea';
          for (let i=0; i<11; i++) {
            const age = (this.time * 1.6 + i*.37) % 1;
            const dx = (out - start) * age + Math.sin(i*38) * 13;
            const height = Math.sin(Math.PI * age) * (16 + 6 * (i%3) + peak * 42);
            const x = start + dx, y = 24 + age*59 - height;
            const r = (1-age) * (2 + i%3);
            folded(ctx, [[x,y-r],[x+r,y+r],[x-r,y]], '#fffbea', null);
          }
        }
      }
      const face = ctx.createLinearGradient(0, nose, tip, edge);
      face.addColorStop(0, '#fffdf5');
      face.addColorStop(1, side < 0 ? pal.shade : paper);
      folded(ctx, [[0,nose],wing,corner,root,[0,stern+6]], face, INK, 2.2);
      folded(ctx, [[0,nose],corner,root], side < 0 ? '#2934512e' : '#fffdf58c', '#26334a40', .9);
      folded(ctx, [root,corner,wing,[tip*.72,edge-4]], accent, INK, 1.2);
      folded(ctx, [root,corner,[tip*.72,edge-4]], '#21264233', null);
      folded(ctx, [wing,[tip-3,edge-17*(1-hull)],[tip-18,edge-10]], accent, INK, 1.4);
      // A two-colour wing stripe folds into the hull along the same crease.
      const stripe = (t) => [tip*t, lerp(nose, edge, t)];
      const fade = 1-hull;
      folded(ctx, [stripe(.26),stripe(.48),[tip*.53,edge-5], [tip*.38,edge-10]],accent,null);
      folded(ctx, [stripe(.50),stripe(.56),[tip*.6,edge-3],[tip*.55,edge-5]],INK,null);
      folded(ctx, [[0,nose],[seam,stern],[0,43]], side < 0 ? pal.shade : paper, INK, 1.4);
      if (own && side === 1 && fade > .1) {
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.arc(27*fade, -5, 9*fade, 0, TAU);
        ctx.fill();
        ctx.save();
        ctx.translate(27*fade, -5);
        ctx.scale(fade, fade);
        label(ctx, String(number).padStart(2,'0'), 0, 4, 10, PAPER, 'center');
        ctx.restore();
      }
      if (sail > 0) {
        const top = [-steer * side * 9 * sail, 13 - 71 * sail];
        folded(ctx, [top,[side * -steer * 3,16],[34*sail,20]], side < 0 ? paper : accent, INK, 1.7);
        folded(ctx, [[top[0]*.6,top[1]+31*sail],[13*sail+top[0]*.6,top[1]+31*sail],
          [17*sail+top[0]*.5,top[1]+40*sail],[top[0]*.5,top[1]+40*sail]],
          side === 1 ? PAPER : accent, null);
        if (side === 1) {
          folded(ctx, [top,[top[0],top[1]-15*sail],[top[0]+18*sail,top[1]-9*sail]], GOLD, INK, 1.2);
        }
      }
      ctx.restore();
    }
    if (own) {
      const y = 29 + hull * 4;
      const width = 5 + hull * 17;
      folded(ctx, [[-width,y-6],[width,y-6],[width*.77,y+6],[-width*.77,y+6]], INK, null);
      if (hull > .8) label(ctx, 'SAIL', 0, y+3, 8, PAPER, 'center');
      else folded(ctx, [[0,y-6],[4,y+6],[0,y+3],[-4,y+6]], accent, null);
    }
  }

  /**
   * The kart, folded up in mid-air: the same sheet as a dart, with the wheels
   * tucked and the wing tips folded back into the silhouette.
   */
  drawAirFold(size, racer, steer = 0, x = 0, y = 0) {
    const { ctx } = this;
    const pal = PALETTES[(racer.avatar?.palette ?? 0) % PALETTES.length];
    const t = clamp((racer.air || 0) / 0.62, 0, 1);
    const flap = Math.sin(this.time * 12 + (racer.bobPhase || 0)) * 0.04;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer * 0.12 + flap);
    ctx.scale(size / 100, size / 100);
    // Folded wings.
    folded(ctx, [[-6, -62], [-92, 22], [-46, 30], [0, 8]], pal.shade, INK, 3);
    folded(ctx, [[6, -62], [92, 22], [46, 30], [0, 8]], pal.paper, INK, 3);
    // Keel and centre crease.
    folded(ctx, [[-6, -66], [10, 4], [0, 46], [-10, 4]], pal.paper, INK, 3);
    folded(ctx, [[0, -60], [6, 4], [0, 44], [-6, 4]], pal.accent, null);
    // Lit leading edges.
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -60);
    ctx.lineTo(-88, 22);
    ctx.moveTo(0, -60);
    ctx.lineTo(88, 22);
    ctx.stroke();
    // Tucked wheels, still visible, still paper.
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * 28, 30, 11, 6, side * 0.35, 0, TAU);
      ctx.fillStyle = '#2a2a31';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // One fold-line across the sheet, dashed like a crease guide.
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(35,39,51,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-70, 16);
    ctx.lineTo(70, 16);
    ctx.stroke();
    ctx.setLineDash([]);
    // Air speed ticks.
    ctx.globalAlpha = 0.5 + (1 - t) * 0.3;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.moveTo(-96 - i * 8, 6 + i * 7);
      ctx.lineTo(-76 - i * 8, 8 + i * 7);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ── HUD ───────────────────────────────────────────────────────────────── */

  /**
   * The four pickup icons, drawn rather than typed. Same ink outline and flat
   * paper fills as everything else, so they read at HUD size on a TV and in a
   * four-up phone cell.
   */
  drawItemIcon(kind, x, y, size) {
    const { ctx } = this;
    if (!kind) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 100, size / 100);
    ctx.lineJoin = 'round';
    if (kind === 'ball') {
      // Chain first, then the spiked wrecking ball over it.
      ctx.strokeStyle = '#6c7a88';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, -48);
      ctx.lineTo(0, -22);
      ctx.stroke();
      for (const cy of [-46, -36]) {
        ctx.beginPath();
        ctx.arc(0, cy, 6, 0, TAU);
        ctx.stroke();
      }
      ctx.fillStyle = '#3b3f4a';
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * TAU;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 22, Math.sin(a) * 22 - 4);
        ctx.lineTo(Math.cos(a + 0.2) * 35, Math.sin(a + 0.2) * 35 - 4);
        ctx.lineTo(Math.cos(a - 0.2) * 35, Math.sin(a - 0.2) * 35 - 4);
        ctx.closePath();
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(0, -4, 27, 0, TAU);
      ctx.fillStyle = '#2f3440';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-8, -13, 9, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, -4, 20, Math.PI * 0.1, Math.PI * 0.55);
      ctx.stroke();
    } else if (kind === 'flame') {
      folded(ctx, [[0, -52], [-22, -16], [-27, 4], [0, 16], [27, 4], [22, -16]], ACCENT, INK, 3);
      folded(ctx, [[0, -34], [-12, -8], [-14, 6], [0, 12], [14, 6], [12, -8]], '#ff9b3d', null);
      folded(ctx, [[0, -18], [-6, 0], [-5, 8], [0, 10], [5, 8], [6, 0]], '#ffe9a0', null);
      for (let i = 0; i < 2; i += 1) {
        const side = i ? 1 : -1;
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(side * 36, -28 - i * 10, 3, 0, TAU);
        ctx.fill();
      }
    } else if (kind === 'shredder') {
      ctx.save();
      ctx.rotate(-0.1);
      folded(ctx, [[-30, -34], [30, -34], [34, 22], [-34, 22]], '#f8f2e2', INK, 3);
      // The teeth.
      for (let i = 0; i < 6; i += 1) {
        const sx = -26 + i * 10;
        ctx.fillStyle = i % 2 ? '#c9bfa8' : '#e7dcc4';
        ctx.fillRect(sx, 10, 7, 8);
      }
      // Shredded strips curling out of the bottom.
      for (let i = 0; i < 4; i += 1) {
        const sx = -24 + i * 14;
        folded(ctx, [[sx, 22], [sx + 8, 22], [sx + 12 + (i % 2) * 6, 40], [sx + 4, 36]], i % 2 ? ACCENT : '#f8f2e2', INK, 1.4);
      }
      ctx.strokeStyle = 'rgba(35,39,51,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-20, -24);
      ctx.lineTo(20, -24);
      ctx.stroke();
      ctx.restore();
    } else {
      // Jet: the paper dart, with the fold and three speed ticks.
      folded(ctx, [[0, -50], [40, 26], [0, 14], [-40, 26]], '#f8f2e2', INK, 3);
      folded(ctx, [[0, -50], [0, 14], [40, 26]], ACCENT, 'rgba(35,39,51,0.4)', 1.4);
      ctx.strokeStyle = 'rgba(35,39,51,0.4)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -50);
      ctx.lineTo(0, 14);
      ctx.stroke();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 3;
      for (let i = 0; i < 3; i += 1) {
        ctx.beginPath();
        ctx.moveTo(-50 - i * 7, -6 + i * 10);
        ctx.lineTo(-34 - i * 7, -4 + i * 10);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawViewHud(racer, w, h, index, turbo) {
    const { ctx } = this;
    const table = this.run.standings();
    const mine = table.find((r) => r.slot === racer.slot);
    const place = mine ? mine.place : this.run.racers.indexOf(racer) + 1;
    const pad = Math.max(7, Math.min(w, h) * 0.028);
    const size = Math.max(7, Math.round(Math.min(w, h) * 0.034));
    const leg = legAt(racer.s);
    const compact = w < 420 || h < 330;

    ctx.save();
    // Top scrim.
    const topFade = ctx.createLinearGradient(0, 0, 0, size * 3.4);
    topFade.addColorStop(0, 'rgba(20,22,28,0.45)');
    topFade.addColorStop(1, 'rgba(20,22,28,0)');
    ctx.fillStyle = topFade;
    ctx.fillRect(0, 0, w, size * 3.4);
    const botFade = ctx.createLinearGradient(0, h - size * 3.2, 0, h);
    botFade.addColorStop(0, 'rgba(20,22,28,0)');
    botFade.addColorStop(1, 'rgba(20,22,28,0.6)');
    ctx.fillStyle = botFade;
    ctx.fillRect(0, h - size * 3.2, w, size * 3.2);

    // Position.
    const placeText = `${place}${['st', 'nd', 'rd', 'th'][Math.min(3, place - 1)]}`;
    const pw = size * 2.85;
    const lapX = pad + pw + size * .4;
    const stripW = size * 7.2;
    const stripY = pad + size * 1.38;
    const tileW = stripW + pw + size * .8;
    panel(ctx, pad, pad, tileW, size * 3.92, {
      fill: '#16233ce8', radius: size * .5, stroke: null, shadow: 0,
    });
    panel(ctx, pad, pad, pw, size * 2.85, {
      fill: place === 1 ? GOLD : '#354b6e', radius: size * .5, stroke: null, shadow: 0,
    });
    label(ctx, placeText, pad + pw / 2, pad + size * 1.94, size * 1.46, place === 1 ? INK : PAPER, 'center');
    label(ctx, `LAP ${Math.min(this.run.laps, racer.lap)}/${this.run.laps}`, lapX, pad + size, size * .82, PAPER);
    const segW = (stripW - size * 0.25 * (LEGS.length - 1)) / LEGS.length;
    for (let i = 0; i < LEGS.length; i += 1) {
      const x = lapX + i * (segW + size * 0.25);
      const active = LEGS[i].id === leg.id;
      const done = LEGS.findIndex((l) => l.id === leg.id) > i;
      ctx.fillStyle = active ? LEGS[i].color : done ? 'rgba(248,242,226,0.6)' : 'rgba(20,22,28,0.45)';
      ctx.beginPath();
      ctx.roundRect(x, stripY, segW, Math.max(3, size * 0.34), size * 0.17);
      ctx.fill();
      if (active) {
        const prog = legProgress(racer.s);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.beginPath();
        ctx.roundRect(x, stripY, Math.max(2, segW * prog), Math.max(3, size * 0.34), size * 0.17);
        ctx.fill();
      }
      label(ctx, LEGS[i].tag, x + segW / 2, stripY + size * 1.24, Math.max(6, size * .68), active ? PAPER : '#b0bece', 'center', 700);
    }

    // Three sheets of health, drawn as little folded hearts.
    const hp = Math.max(0, Math.min(RACE.maxHp, Number(racer.hp ?? mine?.hp ?? RACE.maxHp)));
    const heartSize = size * .9;
    for (let i = 0; i < RACE.maxHp; i += 1) {
      label(ctx, '♥', lapX + stripW - (RACE.maxHp-i) * heartSize * 1.13, pad + size, heartSize, i < hp ? '#ffd27a' : 'rgba(248,242,226,0.28)', 'left');
    }

    // Item slot: a drawn icon, a spin while the slot rolls, and a pop on reveal.
    const iw = size * 4.2;
    const ih = size * 2.4;
    const ix = w - pad - iw;
    const iy = pad;
    if (index === 0) this.itemRect = { x: ix - 6, right: w, bottom: Math.max(48, iy + ih + 6) };
    const rolling = Boolean(racer.item) && this.run.t < racer.itemRevealAt;
    const shown = racer.item || null;
    const spinItem = ITEM_ROLL[Math.floor(this.run.t * 18) % ITEM_ROLL.length];
    const revealK = shown ? clamp((this.run.t - (racer.itemRevealAt - 0.55)) / 0.55, 0, 1) : 0;
    const pop = shown && !rolling ? 0.85 + Math.sin(revealK * Math.PI) * 0.28 : 1;
    panel(ctx, ix, iy, iw, ih, {
      fill: shown ? 'rgba(255,250,236,0.98)' : 'rgba(35,39,51,0.55)',
      radius: size * 0.45,
      stroke: shown ? this.track.accent : 'rgba(248,242,226,0.25)',
      shadow: shown ? size * 0.5 : 0,
    });
    if (shown) {
      const halo = ctx.createRadialGradient(ix + iw / 2, iy + ih * 0.44, 0, ix + iw / 2, iy + ih * 0.44, ih * 0.9);
      halo.addColorStop(0, 'rgba(255,214,122,0.55)');
      halo.addColorStop(1, 'rgba(255,214,122,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.roundRect(ix + 2, iy + 2, iw - 4, ih - 4, size * 0.4);
      ctx.fill();
    }
    ctx.save();
    ctx.translate(ix + iw / 2, iy + ih * 0.44);
    if (rolling) {
      ctx.rotate(Math.sin(this.run.t * 26) * 0.35);
      ctx.scale(0.7 + Math.abs(Math.cos(this.run.t * 26)) * 0.32, 1);
      this.drawItemIcon(spinItem, 0, 0, ih * 0.44);
    } else if (shown) {
      ctx.scale(pop, pop);
      this.drawItemIcon(shown, 0, 0, ih * 0.46);
    } else {
      label(ctx, '?', 0, ih * 0.16, size * 1.25, 'rgba(248,242,226,0.4)', 'center');
    }
    ctx.restore();
    label(ctx, rolling ? 'ROLLING' : shown ? ITEM_SHORT[shown] : 'ITEM', ix + iw / 2, iy + ih * 0.88, Math.max(5, size * 0.42), shown ? INK : 'rgba(248,242,226,0.45)', 'center', 700);

    // Speed, boost and the three actual charge thresholds share one dial.
    const dw = size * 4.45, dx = w - pad - dw;
    const dy = h - pad - size * 3.45;
    const tier = driftTierOf(racer.drift);
    const color = turbo ? '#69ffed' : tier === 3 ? '#ff9de2' : tier === 2 ? '#7fc8ff' : GOLD;
    panel(ctx, dx, dy, dw, size * 3.45, {
      fill:'#16233ce8', radius:size*.52, stroke:turbo || tier ? color : null, shadow:0,
    });
    const center = dx + dw/2;
    label(ctx, String(Math.round(racer.v * 3.6)), center, dy + size * 1.72, size * 1.88, turbo ? color : PAPER, 'center');
    const status = turbo ? 'TURBO' : tier ? 'DRIFT ' + tier : 'KM/H';
    label(ctx, status, center, dy + size * 2.43, size * .69, tier || turbo ? color : PAPER, 'center');
    const charge = racer.drift > .02;
    const limits = charge ? [...DRIFT_TIERS,1] : [.2,.4,.6,.8,1];
    let start = 0;
    for (const end of limits) {
      const sx = dx + size*.35 + start * (dw - size*.7);
      const length = (end-start) * (dw - size*.7) - 2;
      const fill = clamp(((charge ? racer.drift : racer.v/58) - start) / (end-start),0,1);
      ctx.fillStyle = '#51647b';
      ctx.fillRect(sx, dy + size*2.77, length, size*.27);
      ctx.fillStyle = color;
      ctx.fillRect(sx, dy + size*2.77, length*fill, size*.27);
      start = end;
    }

    // Minimap.
    const mapSize = Math.min(w * 0.23, h * 0.21, size * 6);
    this.drawMinimap(racer, pad, h - pad - mapSize, mapSize);

    // Steering guide stays in view around blind bends. Fill one diamond
    // for each hit in the current set of three, separately for every seat.
    const gate = this.run.nextGate(racer.s);
    if (gate && this.run.state === 'racing' && racer.finishedAt === null && racer.deadAt === null) {
      const dx = gate.x - racer.x;
      const aligned = Math.abs(dx) <= gate.radius;
      const onBoost = this.run.t < racer.gateUntil;
      const carve = leg.id === 'water' && racer.driftTier > 0;
      const hint = carve ? 'CENTER!' : onBoost && gate.s - racer.s > 47 ? 'TURBO' : (aligned ? '✓ ' : dx > 0 ? '▶ ' : '◀ ') + Math.ceil(gate.s - racer.s) + ' m';
      const unit = Math.min(w * .024, Math.max(7, size * .76));
      ctx.save();
      ctx.translate(w / 2, Math.min(h * .19, Math.max(h * .115, pad + size * 4.6)));
      panel(ctx, -unit * 4.65, -unit, unit * 9.3, unit * 2, {
        fill: 'rgba(21,34,57,.89)', radius: unit, shadow: 0, stroke: null,
      });
      for (let i = 0; i < 3; i++) {
        const x = unit * (-3.6 + i * 1.04);
        const r = unit * .43;
        folded(ctx, [[x-r,0],[x,-r],[x+r,0],[x,r]], onBoost || i < racer.chain % 3 ? GOLD : '#53677c', PAPER, .8);
      }
      label(ctx, hint, unit * 1.55, unit * .36, unit, aligned ? '#80ffce' : PAPER, 'center');
      ctx.restore();
    }

    // Off-road / surface warning.
    if (leg.id === 'water' && this.run.state === 'racing' && Math.abs(racer.x) > RACE.halfWidth - 0.35) {
      label(ctx, racer.x > 0 ? '◀ RETURN TO CHANNEL' : 'RETURN TO CHANNEL ▶', w / 2, h * 0.7, size * 0.95, '#ffe9b0', 'center');
    }
    if (this.run.t < racer.burnUntil) {
      label(ctx, 'BURNING', w / 2, h * 0.66, size * 0.9, ACCENT, 'center');
    }
    const lapT = Math.max(0, this.run.t - (racer.lapAt || 0));
    const mm = Math.floor(lapT / 60);
    const ss = (lapT % 60).toFixed(1).padStart(4, '0');
    const bottom = pad + size * 3.6;
    const who = compact ? `P${index + 1}` : racer.name.toUpperCase();
    ctx.fillStyle = PAPER;
    ctx.textAlign = 'left';
    ctx.font = `800 ${size * .73}px ${FONT}`;
    ctx.fillText(who, pad + size * .4, bottom, tileW * .51);
    label(ctx, `${mm}:${ss}`, pad + tileW - size * .4, bottom, size * .73, PAPER, 'right');
    ctx.restore();
  }

  drawMinimap(racer, x, y, size) {
    if (size < 40) return;
    const { ctx } = this;
    const pad = 6;
    panel(ctx, x, y, size, size, { fill: 'rgba(24,26,34,0.72)', radius: size * 0.08, stroke: 'rgba(248,242,226,0.22)' });
    const inner = size - pad * 2;
    const px = (p) => x + pad + p.x * inner;
    const py = (p) => y + pad + p.y * inner;

    for (const leg of LEGS) {
      ctx.beginPath();
      let started = false;
      for (const p of this.map) {
        if (p.s < leg.from || p.s >= leg.to) continue;
        if (!started) {
          ctx.moveTo(px(p), py(p));
          started = true;
        } else ctx.lineTo(px(p), py(p));
      }
      ctx.strokeStyle = leg.color;
      ctx.lineWidth = Math.max(2, size * 0.035);
      ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.9;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Start / finish tick.
    const start = this.map[0];
    ctx.beginPath();
    ctx.arc(px(start), py(start), Math.max(1.6, size * 0.022), 0, TAU);
    ctx.fillStyle = PAPER;
    ctx.fill();

    for (const r of this.run.racers) {
      const f = (r.s % this.mapLength) / this.mapLength;
      const idx = Math.min(this.map.length - 1, Math.floor(f * this.map.length));
      const p = this.map[idx];
      if (!p) continue;
      const big = r === racer;
      ctx.beginPath();
      ctx.arc(px(p), py(p), big ? Math.max(2.6, size * 0.038) : Math.max(1.8, size * 0.026), 0, TAU);
      ctx.fillStyle = big ? ACCENT : r.human ? PAPER : 'rgba(248,242,226,0.6)';
      ctx.fill();
      if (big) {
        ctx.strokeStyle = PAPER;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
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
    ctx.font = `700 ${Math.max(10, rect.w * 0.03)}px ${FONT}`;
    ctx.fillText('RUNNING ORDER', rect.x + pad, rect.y + pad + 12);
    const rows = this.run.standings();
    rows.forEach((r, i) => {
      const y = rect.y + pad + 42 + i * 26;
      ctx.fillStyle = r.place === 1 ? '#ffd27a' : 'rgba(248,242,226,0.88)';
      ctx.font = `700 ${Math.max(9, rect.w * 0.026)}px ${FONT}`;
      ctx.fillText(`${r.place}. ${r.name}${r.human ? ' (you)' : ''}`, rect.x + pad, y);
      ctx.fillStyle = 'rgba(248,242,226,0.5)';
      ctx.font = `600 ${Math.max(8, rect.w * 0.022)}px ${FONT}`;
      ctx.fillText(`${r.leg.toUpperCase()}`, rect.x + rect.w - pad - 42, y);
    });
    const tip = 'SWING boost · ITEM on your phone';
    ctx.fillStyle = 'rgba(248,242,226,0.45)';
    ctx.font = `600 ${Math.max(8, rect.w * 0.02)}px ${FONT}`;
    ctx.fillText(tip, rect.x + pad, rect.y + rect.h - pad);
    ctx.restore();
  }

  drawOverlay() {
    const { ctx, w, h } = this;
    if (this.death && this.time < this.death.until) {
      const left = this.death.until - this.time;
      const k = clamp(left / 0.35, 0, 1);
      const boxW = Math.min(w * 0.86, 540);
      const innerW = boxW - 28;
      let quipSize = Math.min(28, h * 0.046);
      let quipLines = [];
      // Fit the quip before sizing the card. A one-line 30px sentence runs
      // straight off a 432px phone-view race, which is exactly where the card
      // is most useful.
      for (; quipSize >= 15; quipSize -= 2) {
        ctx.font = `800 ${quipSize}px ${FONT}`;
        quipLines = wrapText(ctx, this.death.quip, innerW, 3);
        if (quipLines.length <= 3) break;
      }
      const boxH = Math.max(114, Math.min(h * 0.3, 72 + quipLines.length * quipSize * 1.08));
      const bx = (w - boxW) / 2;
      const by = h * 0.1;
      ctx.save();
      ctx.globalAlpha = k;
      panel(ctx, bx, by, boxW, boxH, { fill: 'rgba(24,26,34,0.94)', radius: 14, stroke: ACCENT, shadow: 0 });
      ctx.fillStyle = ACCENT;
      ctx.fillRect(bx, by, boxW, 5);
      label(ctx, 'SENT TO RECYCLING', w / 2, by + 24, Math.min(12, h * 0.022), 'rgba(248,242,226,0.62)', 'center', 800);
      quipLines.forEach((line, i) => {
        label(ctx, line, w / 2, by + 48 + i * quipSize * 1.08, quipSize, PAPER, 'center');
      });
      let byline = this.death.multi >= 3
        ? `${this.death.victim} ×${this.death.multi} — SHEET DISTURBER`
        : this.death.killer
          ? `${this.death.killer} folded ${this.death.victim}`
          : `${this.death.victim} ran out of sheet`;
      if (byline.length > 52) byline = `${byline.slice(0, 49)}…`;
      label(ctx, byline.toUpperCase(), w / 2, by + boxH - 14, Math.min(10, h * 0.018), 'rgba(248,242,226,0.58)', 'center', 700);
      ctx.restore();
    }
    if (this.run.state === 'countdown') {
      const fs = Math.min(21, w * .042, h * .04);
      panel(ctx, w/2 - fs*10.6, h*.64 - fs, fs*21.2, fs*2, { fill: INK, radius: fs, shadow: 0 });
      label(ctx, 'CHAIN THREE GATES FOR A BOOST', w/2, h*.64 + fs*.34, fs, PAPER, 'center');
    }
    if (this.overlay.value > 0 && this.overlay.count) {
      const k = clamp(this.overlay.value, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.textAlign = 'center';
      // A stroke instead of a shadow: a 20 px blur on 160 px type every frame
      // is one of the most expensive fills Canvas2D can do.
      ctx.font = `800 ${Math.min(w, h) * (this.overlay.count === 'GO' ? 0.16 : 0.2)}px ${FONT}`;
      ctx.strokeStyle = 'rgba(20,22,30,0.82)';
      ctx.lineWidth = Math.max(4, Math.min(w, h) * 0.018);
      ctx.strokeText(this.overlay.count, w / 2, h * 0.55);
      ctx.fillStyle = PAPER;
      ctx.fillText(this.overlay.count, w / 2, h * 0.55);
      ctx.restore();
    }

    // A leg call-out would sit on top of the finish call-out when the last
    // leg change and the line are close together.
    if (this.time < this.legBanner.until && this.overlay.finishUntil <= this.time) {
      const left = this.legBanner.until - this.time;
      const k = clamp(left / 0.6, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      const boxW = Math.min(w * 0.7, 560);
      const boxH = Math.min(h * 0.16, 108);
      panel(ctx, (w - boxW) / 2, h * 0.2, boxW, boxH, { fill: 'rgba(24,26,34,0.9)', radius: 14, stroke: '#f8f2e2', shadow: 0 });
      ctx.fillStyle = this.legBanner.color;
      ctx.fillRect((w - boxW) / 2, h * 0.2, boxW, 5);
      label(ctx, this.legBanner.text, w / 2, h * 0.2 + boxH * 0.52, Math.min(26, h * 0.045, boxW / 11), PAPER, 'center');
      label(ctx, this.legBanner.sub.toUpperCase(), w / 2, h * 0.2 + boxH * 0.8, Math.min(12, h * 0.022, boxW / 23), 'rgba(248,242,226,0.7)', 'center', 700);
      ctx.restore();
    }

    if (this.overlay.finishUntil > this.time) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.min(w, h) * 0.075}px ${FONT}`;
      ctx.lineWidth = Math.max(3, Math.min(w, h) * 0.009);
      ctx.strokeStyle = 'rgba(20,22,30,0.55)';
      ctx.strokeText(this.overlay.finish, w / 2, h * 0.26);
      ctx.fillStyle = GOLD;
      ctx.fillText(this.overlay.finish, w / 2, h * 0.26);
      ctx.restore();
    }
    if (this.overlay.lapUntil > this.time) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = PAPER;
      ctx.font = `800 ${Math.min(w, h) * 0.06}px ${FONT}`;
      ctx.fillText(this.overlay.lap >= this.run.laps ? 'FINAL LAP' : `LAP ${this.overlay.lap}`, w / 2, h * 0.16);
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
      ctx.font = `800 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('FINISH', w / 2, by + 30);
      ctx.fillStyle = PAPER;
      ctx.font = `700 20px ${FONT}`;
      const winner = rows[0]?.name;
      ctx.fillText(winner ? `${winner} ${winner === 'You' ? 'take' : 'takes'} the fold` : 'Race over', w / 2, by + 58);
      rows.forEach((r, i) => {
        ctx.textAlign = 'left';
        ctx.font = `${r.slot === 0 ? '800' : '600'} 14px ${FONT}`;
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
    const views = this.views();
    for (const p of this.particles) {
      const rect = rects[views.findIndex((r) => r.slot === p.slot)];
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
    for (const s of this.sparks) {
      const rect = rects[views.findIndex((r) => r.slot === s.slot)];
      if (!rect) continue;
      const origin = this.particleOrigin(s.slot, rect);
      if (!origin) continue;
      ctx.save();
      ctx.globalAlpha = clamp(s.life / s.max, 0, 1);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(origin.x + s.x, origin.y + s.y, s.size, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  particleOrigin(slot, rect) {
    const racer = this.run.racers.find((r) => r.slot === slot);
    if (!racer) return null;
    return { x: rect.x + rect.w / 2, y: rect.y + rect.h * 0.84 };
  }

  drawFloaters() {
    const { ctx } = this;
    const rects = this.layout();
    const views = this.views();
    for (const f of this.floaters) {
      const idx = views.findIndex((r) => r.slot === f.slot);
      const rect = rects[idx];
      if (!rect) continue;
      const k = 1 - f.life / f.max;
      ctx.save();
      ctx.globalAlpha = clamp(f.life / f.max, 0, 1);
      ctx.textAlign = 'center';
      const size = clamp(rect.w * 0.026, 11, 22);
      ctx.font = `800 ${size}px ${FONT}`;
      const x = rect.x + rect.w / 2;
      const y = rect.y + rect.h * (0.64 - k * 0.12);
      const tw = ctx.measureText(f.text).width;
      panel(ctx, x - tw / 2 - 8, y - size, tw + 16, size + 8, {
        fill: 'rgba(24,26,34,0.78)', radius: (size + 8) / 2, stroke: 'rgba(248,242,226,0.3)', shadow: 0,
      });
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, x, y);
      ctx.restore();
    }
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  destroy() {
    this.closed = true;
    this.regatta?.dispose();
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('lostpointercapture', this.releaseTouch);
    window.removeEventListener('resize', this.onResize);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    this.canvas.style.touchAction = this.previousTouchAction;
    this.observer?.disconnect();
    if (this.audio) this.audio.close().catch(() => {});
  }
}

function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

/** A darker or lighter paper tone, without a colour library. */
function shade(hex, k = 0.88) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(Math.round(((n >> 16) & 255) * k), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * k), 0, 255);
  const b = clamp(Math.round((n & 255) * k), 0, 255);
  return `rgb(${r},${g},${b})`;
}
