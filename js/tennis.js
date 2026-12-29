/**
 * Tennis on the big screen.
 *
 * The rules live in /shared/tennis.js and know nothing about pixels; this file
 * owns the camera, the paper, the input and the noise. The court is projected
 * with a small pinhole camera computed once per resize, so everything drawn in
 * metres lands in the right place at any window size.
 */
import { TennisMatch, COURT, SHOTS, SHOT_ORDER, POWERUPS } from '/AhadHashmani/shared/tennis.js';
import { MotionReader, strokeFromSwing, shotFromGesture } from '/AhadHashmani/shared/motion.js';
import { drawAvatar, idlePose, swingPose, actionPose, paletteOf } from './avatar.js';

/** How long a struck ball's drawing blends from the strings onto its flight. */
const HIT_HANDOFF_SECONDS = 0.12;
import { glow } from './paper.js';
import { Camera, Clock, Debris, Floaters, Sfx, clamp, easeOutBack, rand } from './juice.js';
import { FoldFx } from './fold/fx.js';
import { PaperGrade } from './fold/forge.js';
import { createFlock, updateFlock, drawFlock } from './fold/birds.js';
import { TENNIS_ARENAS, canChangeTennisCourt, makeTennisCourtChange, tennisCourtLift, drawTennisCourtChange } from './fold/tennis-court.js';

// Solved numerically for a 16:9 view: the near baseline sits just off the
// bottom edge, the far baseline high on the screen, and the whole court fits
// the width at 64%.
const CAM = { h: 8, z: -24, pitch: 0.34, focal: 2.05 };

const INK = '#232733';
const PAPER = '#f8f2e2';
const ACCENT = '#e4572e';
const GOLD = '#ffc94d';

/** A score bug has one line, not a phone book; keep the surname initial. */
function compactName(name) {
  const parts = String(name || '').replace(/["“”]/g, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0].toUpperCase();
  return `${parts[0].toUpperCase()} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

/** Every prop in the scene is a flat polygon: one material, folded. */
function folded(ctx, pts, fill, stroke = 'rgba(35,39,51,0.4)', width = 0.02) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function makeProjector(w, h) {
  // Fit vertically, but never let the near court run off the sides on a tall
  // or narrow window: 8.23 m of court must stay under 86% of the width.
  const f = Math.min(h * CAM.focal, w * 1.47);
  const cp = Math.cos(CAM.pitch);
  const sp = Math.sin(CAM.pitch);
  return (x, y, z) => {
    const dz = z - CAM.z;
    const dy = y - CAM.h;
    const z2 = -dy * sp + dz * cp;
    if (z2 < 0.4) return null;
    const y2 = dy * cp + dz * sp;
    return { x: w / 2 + x * f / z2, y: h / 2 - y2 * f / z2, s: f / z2 };
  };
}

export class TennisGame {
  constructor({ canvas, socket, room, avatar, rival, players = null, phoneReady, onEnd }) {
    this.phoneReady = phoneReady ?? (() => this.phoneLive());
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socket;
    this.room = room;
    this.avatar = avatar;
    this.rival = rival || { species: 'fox', palette: 2, hand: 'right', name: 'Rival' };
    this.onEnd = onEnd;

    // Tennis is doubles now: four seats, two a side. The old solo fields stay
    // as aliases so the HUD and the physics keep working.
    this.players = Array.isArray(players) ? players.slice(0, 4) : [];
    // The constructor serves immediately; collect those opening events and
    // replay them once the camera and effects exist, so the first speed gun
    // reading is not silently lost.
    const opening = [];
    this.match = new TennisMatch({
      aiSkill: 0.58, doubles: true, players: this.players,
      onEvent: (e) => opening.push(e),
    });
    this.readers = new Map();
    this.reader = this.readerFor(0);
    this.lastPacketBySlot = new Map();
    this.keys = { left: false, right: false };
    this.mouseTilt = 0;
    this.phoneAt = 0;
    this.lastPacket = 0;
    this.rate = 0;
    this.packetCount = 0;

    this.time = 0;
    this.swingAnim = 0;
    this.swingSide = 1;
    this.runPhase = 0;
    this.grade = null;
    this.trail = [];
    this.overTimer = 0;
    this.ended = false;
    this.raf = null;
    this.lastFrame = 0;
    this.audio = null;
    this.chip = false;
    this.shotArmed = null;      // a shot picked on the phone or with 1–8
    this.shotArmedBySlot = new Map();
    this.shotIndex = 0;
    this.lastAim = { x: 0, y: 0 };
    this.tokenPulse = 0;
    this.lastToken = null;
    this.project = makeProjector(1280, 720);

    // Feel: an impact camera, a scaled clock, paper debris and a synth.
    this.cam = new Camera({ max: 13, drift: 1.1 });
    this.clock = new Clock();
    this.debris = new Debris();
    this.floaters = new Floaters();
    this.sfx = new Sfx();
    // The Foldverse layer: data-driven paper effects, a print-shop grade and
    // a small flock of pigeons that use the nav grid instead of a sine wave.
    this.fold = new FoldFx({ seed: 11, limit: 560 });
    this.gradeFx = new PaperGrade({ seed: 23, grain: 0.14, vignette: 0.18 });
    this.pigeons = createFlock({
      count: 5,
      minX: -12.5,
      maxX: 12.5,
      minZ: -17,
      maxZ: 17,
      cell: 1.35,
      seed: 17,
      speed: 2.2,
      blocked: (x, z) => Math.abs(x) < 6.4 && Math.abs(z) < 13.8,
    });
    this.paused = false;
    this.intro = 1.8;
    this.pointFlash = 0;
    this.zoom = 1;
    this.crowdHype = 0;
    this.pointSide = null;
    this.ballSquash = 0;
    // The extra show-court motion: paper shockwaves at contact, speed lines on
    // the heavy shots, a trembling net and a readable pace line.
    this.impactRings = [];
    this.courtCreases = [];
    this.speedLines = 0;
    this.netRipple = 0;
    this.serveFlash = 0;
    this.serveAnim = 0;
    this.serveAt = -9;
    this.serveBy = null;
    this.lastPace = null;
    this.arenaNumber = 0;
    this.arena = TENNIS_ARENAS[0];
    this.arenaChange = null;
    this.changedThisRally = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    this.match.onEvent = (e) => this.handleEvent(e);
    // Keep the opening serve until the intro card has cleared, otherwise the
    // first speed-gun reading is painted behind it and never read.
    this.openingEvents = opening;
    // Read-only QA handle, like the race mode's.
    window.__tennis = this;

    this.bind();
    this.resize();
    // The canvas is often measured before the browser has laid the view out,
    // which leaves the buffer at its fallback size and stretches everything.
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    requestAnimationFrame(() => this.resize());
    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  readerFor(slot) {
    if (!this.readers) this.readers = new Map();
    if (!this.readers.has(slot)) this.readers.set(slot, new MotionReader({ onThreshold: 235, offThreshold: 85, minTravel: 32, minDirectional: 29, minCoherence: 0.82, maxMs: 420 }));
    return this.readers.get(slot);
  }

  bind() {
    this.onKeyDown = (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = true;
      else if (k === 'arrowright' || k === 'd') this.keys.right = true;
      else if (k === ' ' || k === 'enter') { e.preventDefault(); this.swing(); }
      else if (k === 'shift') this.chip = true;
      else if (k === 't') this.toggleHand();
      else if (k === 'e') this.usePowerup();
      else if (k === 'c') this.reader.recentre();
      else if (/^[1-8]$/.test(k)) this.armShot(SHOTS[SHOT_ORDER[Number(k) - 1]].id);
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = false;
      else if (k === 'arrowright' || k === 'd') this.keys.right = false;
      else if (k === 'shift') this.chip = false;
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
      this.swing();
    };
    this.onResize = () => this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('resize', this.onResize);

    this.onMotion = (sample) => {
      const now = performance.now();
      const slot = Number.isInteger(sample.slot) ? sample.slot : 0;
      this.lastPacket = now;
      this.lastPacketBySlot.set(slot, now);
      this.packetCount += 1;
      if (!this.rateAt) this.rateAt = now;
      if (now - this.rateAt > 1000) {
        this.rate = (this.packetCount * 1000) / (now - this.rateAt);
        this.packetCount = 0;
        this.rateAt = now;
      }
      const reader = this.readerFor(slot);
      const { tilt, swing, aim } = reader.update(sample, now);
      if (slot === 0) this.lastAim = aim;
      reader.racketPose = { x: aim.x, y: aim.y, at: this.time };
      if (Number.isFinite(sample.precision)) reader.setPrecision(sample.precision);
      // The phone reports which hand holds it, so a sweep left can mean a
      // forehand for one player and a backhand for the other.
      const seat = this.match.seatOf(slot);
      if (sample.hand === 'left' || sample.hand === 'right') {
        if (seat.hand !== sample.hand) this.match.setHand(sample.hand, slot);
        if (slot === 0 && this.avatar) this.avatar.hand = sample.hand;
      }
      if (swing) {
        this.swing(reader.power(swing), {
          stroke: strokeFromSwing(swing, seat.hand),
          kind: shotFromGesture(swing, sample.shot || this.shotArmedBySlot.get(slot) || (slot === 0 ? this.shotArmed : null)),
          slot,
        });
      }
      this.match.setTilt(tilt, slot);
    };
    this.onCommand = (cmd) => {
      if (!cmd) return;
      // Every phone acts for its own seat, not the first one.
      const slot = Number.isInteger(cmd.slot) ? cmd.slot : 0;
      if (cmd.type === 'button' && cmd.button === 'A') this.swing(undefined, { slot });
      else if (cmd.type === 'button' && cmd.button === 'B') {
        const seat = this.match.seatOf(slot);
        seat.chip = !seat.chip;
        if (slot === 0) this.chip = seat.chip;
      } else if (cmd.type === 'hand') this.toggleHand(slot);
      else if (cmd.type === 'recentre') this.readerFor(slot).recentre();
      else if (cmd.type === 'shot') this.armShot(cmd.shot, slot);
      else if (cmd.type === 'use') this.usePowerup(slot);
      else if (cmd.type === 'precision') this.readerFor(slot).setPrecision(cmd.value);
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
    this.project = makeProjector(this.w, this.h);
  }

  toggleHand(slot = 0) {
    const seat = this.match.seatOf(slot);
    const next = seat.hand === 'right' ? 'left' : 'right';
    this.match.setHand(next, slot);
    if (slot === 0) this.avatar.hand = next;
    this.flash(next === 'right' ? 'RIGHT HAND' : 'LEFT HAND');
  }

  /** Arm a specific shot: on the phone, with 1–8, or with the chip key. */
  armShot(shot, slot = 0) {
    if (!shot || !SHOTS[shot]) return;
    this.shotArmedBySlot.set(slot, shot);
    const seat = this.match.seatOf(slot);
    seat.chip = shot === 'slice';
    if (slot === 0) {
      this.shotArmed = shot;
      this.chip = seat.chip;
    }
    this.flash(`${SHOTS[shot].label.toUpperCase()} ARMED`);
  }

  usePowerup(slot = 0) {
    if (this.arenaChange) return false;
    const power = this.match.usePowerup(slot < 2 ? 0 : 1);
    if (!power) return false;
    this.sfx.chime([520, 780], { dur: 0.14, vol: 0.1 });
    this.floaters.add(this.w / 2, this.h * 0.58, power.label.toUpperCase(), { color: power.color, size: 22, life: 1.1 });
    return true;
  }

  swing(power, { stroke = null, kind = null, slot = 0 } = {}) {
    if (this.ended || this.arenaChange) return;
    this.unlockAudio();
    const reader = this.readerFor(slot);
    const tilt = this.phoneLive(slot) ? reader.tilt : (slot === 0 ? this.currentTilt() : this.match.seatOf(slot).tilt);
    const seat = this.match.seatOf(slot);
    const armed = slot === 0 ? this.shotArmed : this.shotArmedBySlot.get(slot);
    const chip = slot === 0 ? this.chip : seat.chip;
    const shot = kind || armed || (chip ? 'slice' : 'flat');
    this.match.swing({
      tilt,
      power: power ?? Math.max(0.6, Math.abs(tilt) * 0.35 + 0.6),
      kind: shot,
      stroke,
      aim: (slot === 0 ? this.lastAim?.y : 0) || 0,
      slot,
    });
    seat.swingAnim = 0.42;
    if (slot === 0) {
      this.swingAnim = 0.42;
      this.swingSide = stroke === 'backhand' ? -1 : 1;
    }
    this.unlockAudio();
    this.sfx.whoosh({ dur: 0.2, vol: 0.055, from: 1500, to: 380 });
    this.cam.bump(0.06);
  }

  currentTilt() {
    let tilt = this.match.player.tilt;
    if (this.keys.left) tilt = -1;
    else if (this.keys.right) tilt = 1;
    else if (!this.phoneLive()) tilt = this.mouseTilt;
    return Math.max(-1, Math.min(1, tilt));
  }

  phoneLive(slot = 0) {
    return performance.now() - (this.lastPacketBySlot?.get(slot) ?? this.lastPacket) < 900;
  }

  /* ── match events ──────────────────────────────────────────────────────── */

  handleEvent(e) {
    const b = this.match.ball;
    const at = this.project(b.x, Math.max(0, b.y), b.z);
    const perfect = e.type === 'hit' && e.grade === 'perfect';

    if (e.type === 'hit') {
      // The struck ball is drawn leaving the hitter's strings and eases onto
      // its real flight; the match's ball, timing and scoring are untouched.
      const face = this.racketFaces?.get(e.seat) || this.racketFaces?.get(e.by === 0 ? 'near' : 'far');
      this.hitHandoff = face && this.time - face.time < 0.1 ? { x: face.x, y: face.y, at: this.time } : null;
      const grade = perfect ? 'PERFECT' : 'GOOD';
      const stroke = e.stroke === 'backhand' ? 'BACKHAND' : 'FOREHAND';
      const shot = SHOTS[e.kind]?.label.toUpperCase() || 'DRIVE';
      const who = e.name && e.seat !== 0 ? `${compactName(e.name)} · ` : '';
      const mph = e.speedMph ?? Math.round((e.speedKmh || 0) / 1.609);
      this.lastPace = { mph, kmh: e.speedKmh || Math.round(mph * 1.609), kind: e.kind, at: this.time };
      this.grade = { text: `${who}${stroke} · ${shot}`, sub: `${grade} · ${mph} MPH · ${e.speedKmh || 0} KM/H${e.assist ? ' · ASSIST' : ''}`, at: this.time, side: e.early ? 'early' : '', perfect };
      const heat = e.streak || 0;
      if (heat >= 3) {
        const tag = heat >= 5 ? 'BLAZING' : 'ON FIRE';
        this.floaters.add(this.w / 2, this.h * 0.4, `${tag} ×${heat}`, {
          color: heat >= 5 ? '#ffd27a' : ACCENT, size: 26, life: 1.15,
        });
        this.sound('pin', true);
        this.cam.bump(heat >= 5 ? 0.5 : 0.3);
        if (heat >= 5) this.debris.confetti(this.w, this.h, 40);
      }
      this.sound('hit', perfect);
      this.feedback(perfect ? 'perfect' : 'hit', e.seat ?? 0);
      // Every hitter swings, including the far AI pair: their rackets used to
      // stay still while the ball came back off them.
      const hitter = this.match.seatOf(e.seat ?? 0);
      if (hitter) hitter.swingAnim = 0.42;
      this.swingAnim = Math.max(this.swingAnim, 0.18);

      // Impact: a shove to the camera, four frames of frozen time and a spray
      // of the same paper the ball is made of.
      const pace = clamp(((e.speed || 30) - 22) / 24, 0.15, 1);
      this.cam.bump((perfect ? 0.46 : 0.26) + pace * 0.22);
      this.clock.hitstop(perfect ? 0.065 : 0.032 + pace * 0.018);
      if (perfect || pace > 0.65) this.clock.slowmo(0.35, 0.1 + pace * 0.12);
      this.speedLines = Math.max(this.speedLines, pace);
      this.netRipple = 1;
      if (perfect || pace > 0.65) {
        const length = Math.hypot(b.vx, b.vz) || 1;
        this.courtCreases.push({
          x: b.x, z: b.z, dx: b.vx / length, dz: b.vz / length,
          at: this.time, strength: pace, torn: perfect,
        });
      }
      if (at) {
        // A perfect strike folds the air: a crease boom with ink and stars.
        // A normal hit just kicks up paper dust, so perfect still reads as
        // the louder moment.
        if (perfect) {
          this.fold.burst('creaseBoom', at.x, at.y, { scale: 1.15, amount: 1.15 });
          this.fold.burst('tornEdge', at.x, at.y, { scale: 0.9, amount: 0.7 });
          this.gradeFx.punch({ flash: 0.14, streaks: 0.8, ink: 0.22, registration: 0.55 });
        } else {
          this.fold.burst('dust', at.x, at.y, { scale: 0.9 + pace * 0.5, amount: 0.8 });
          this.gradeFx.punch({ flash: 0.05, streaks: pace * 0.45, ink: 0.08 });
        }
        this.impactRings.push({ x: at.x, y: at.y, life: 0.52, max: 0.52, color: perfect ? GOLD : ACCENT, pace });
        const ahead = this.project(b.x + b.vx * 0.035, b.y + b.vy * 0.035, b.z + b.vz * 0.035);
        if (ahead) {
          const angle = Math.atan2(ahead.y - at.y, ahead.x - at.x);
          this.impactRings.at(-1).crease = angle;
          this.debris.burst(at.x, at.y, {
            count: perfect ? 12 : 6, angle,
            spread: 0.64, speed: 180 + pace * 260, size: [2, 5], life: [0.14, 0.28],
            gravity: 0, colors: perfect ? [GOLD, PAPER] : [PAPER, '#b3f5df'],
          });
        }
        this.debris.burst(at.x, at.y, {
          count: perfect ? 20 : 9 + Math.round(pace * 10),
          speed: (perfect ? 300 : 190) + pace * 120,
          colors: ['#fdfcf6', '#f8f2e2', ACCENT, GOLD],
          size: [2, 5.5],
          gravity: 260,
        });
        this.debris.burst(at.x, at.y, { count: 1, speed: 0, colors: ['rgba(228,87,46,0.65)'], size: [10, 10], gravity: 0, life: [0.28, 0.28], shape: 'ring' });
        this.ballSquash = 1;
        if (perfect) this.floaters.add(at.x, at.y - 26, 'PERFECT', { color: ACCENT, size: Math.max(16, this.w * 0.018) });
      }
      if (canChangeTennisCourt({ rally: this.match.rally, ball: b, hit: e, alreadyChanged: this.changedThisRally })) {
        this.changeArena(at?.x);
      }
    } else if (e.type === 'serve') {
      this.changedThisRally = false;
      // A serve has no wind-up state in the rules (the ball launches from the
      // point reset), so the figure plays the toss/follow-through beat here,
      // after the launch. The timing still matches the ball leaving the hand.
      this.serveAnim = 0.9;
      this.serveAt = this.time;
      this.serveBy = e.by;
      // The speed gun appears with the serve, not just after a rally hit.
      const mph = e.speedMph ?? Math.round((e.speedKmh || 0) / 1.609);
      this.lastPace = { mph, kmh: e.speedKmh || Math.round(mph * 1.609), kind: 'serve', at: this.time };
      this.grade = {
        text: e.by === 0 ? 'YOUR SERVE' : 'RIVAL SERVE',
        sub: `${mph} MPH · ${e.speedKmh || 0} KM/H`,
        at: this.time,
        side: e.by === 0 ? 'info' : 'lose',
        perfect: false,
      };
      this.serveFlash = 1;
      this.netRipple = 0.55;
      this.sound('hit', true);
      this.cam.bump(0.22);
      if (b) {
        const p = this.project(b.x, b.y, b.z);
        if (p) {
          this.impactRings.push({ x: p.x, y: p.y, life: 0.4, max: 0.4, color: GOLD, pace: 0.7 });
          this.fold.burst('starPop', p.x, p.y, { amount: 1.2, scale: 1.1 });
          this.gradeFx.punch({ flash: 0.14, streaks: 0.5 });
        }
      }
    } else if (e.type === 'token') {
      this.tokenPulse = 1;
      this.lastToken = e.token;
      const power = POWERUPS[e.reward];
      this.sound('pin', true);
      this.cam.bump(0.3);
      this.clock.hitstop(0.04);
      if (at) {
        this.fold.burst('paperFirework', at.x, at.y, { amount: 0.7, scale: 0.85 });
        this.debris.burst(at.x, at.y, {
          count: 20, speed: 260, colors: [power.color, '#fdfcf6', '#ffd45e'], size: [2.4, 6], gravity: 120,
        });
        this.floaters.add(at.x, at.y - 30, `${power.short} +1`, { color: power.color, size: Math.max(17, this.w * 0.019), life: 1.2 });
      }
      this.feedback('slice');
    } else if (e.type === 'powerup') {
      const power = POWERUPS[e.reward] || { label: 'Powerup', color: PAPER };
      this.sound('pin');
      this.floaters.add(this.w / 2, this.h * 0.5, power.label.toUpperCase(), { color: power.color, size: 24, life: 1.2 });
      this.cam.bump(0.18);
    } else if (e.type === 'bounce') {
      const landing = this.project(e.x, 0, e.z);
      if (landing) this.fold.burst('courtBounce', landing.x, landing.y, { amount: e.inCourt ? 1 : 0.65 });
      this.sound('bounce');
      this.cam.bump(0.07);
      if (at) {
        this.debris.burst(at.x, at.y, {
          count: 6, speed: 90, angle: -Math.PI / 2, spread: 2.4,
          colors: ['#e7d4ad', '#d9c39a', '#f0e0bf'], size: [1.5, 3.5], gravity: 180, life: [0.3, 0.6],
        });
      }
    } else if (e.type === 'point') {
      const won = e.side === 0;
      this.sound(won ? 'win' : 'lose');
      this.pointSide = won ? 0 : 1;
      this.crowdHype = won ? 1 : 0.45;
      this.pointFlash = 1;
      this.cam.bump(won ? 0.5 : 0.16);
      if (won) {
        this.clock.slowmo(0.35, 0.55);
        this.debris.confetti(this.w, this.h, 80);
        this.fold.burst('confetti', this.w / 2, this.h * 0.14, { amount: 1.7, scale: 1.2 });
        this.fold.burst('paperFirework', this.w * 0.5, this.h * 0.34, { amount: 1.1 });
        this.gradeFx.punch({ flash: 0.28, color: '#fff3cf', streaks: 1, ink: 0.34, registration: 0.7 });
      } else {
        this.gradeFx.punch({ flash: 0.08, color: '#e8c6c0', ink: 0.45 });
      }
      const pace = this.lastPace;
      this.grade = {
        text: won ? 'YOUR POINT' : 'RIVAL POINT',
        sub: pace ? `LAST BALL ${pace.mph} MPH · ${pace.kmh} KM/H` : undefined,
        at: this.time,
        side: won ? 'win' : 'lose',
      };
    } else if (e.type === 'over') {
      this.ended = true;
      this.overTimer = 1.6;
      this.debris.confetti(this.w, this.h, 140);
      this.fold.burst('confetti', this.w / 2, this.h * 0.1, { amount: 3, scale: 1.4 });
      this.fold.burst('paperFirework', this.w * 0.3, this.h * 0.28, { amount: 1.4 });
      this.fold.burst('paperFirework', this.w * 0.72, this.h * 0.22, { amount: 1.4 });
      this.gradeFx.punch({ flash: 0.4, color: '#fff6dc', streaks: 1, ink: 0.5, registration: 0.8 });
      this.clock.slowmo(0.4, 0.8);
      this.crowdHype = 1;
    }
  }

  feedback(kind, slot = 0) {
    this.socket?.emit('feedback', {
      type: kind === 'perfect' ? 'slice' : 'hit',
      combo: kind === 'perfect' ? 3 : 1,
      slot,
    });
  }

  flash(text) {
    this.grade = { text, at: this.time, side: 'info' };
  }

  /* ── audio: two synth voices, no files ─────────────────────────────────── */

  unlockAudio() {
    this.sfx.unlock();
    this.sfx.resume();
  }

  sound(kind, bright = false) {
    this.sfx.unlock();
    if (kind === 'hit') {
      this.sfx.tone({ type: 'triangle', from: bright ? 920 : 360, to: bright ? 430 : 150, dur: 0.1, vol: bright ? 0.2 : 0.13 });
      this.sfx.whoosh({ dur: 0.13, vol: bright ? 0.1 : 0.06, from: 2600, to: 900 });
    } else if (kind === 'bounce') {
      this.sfx.tone({ type: 'sine', from: 210, to: 90, dur: 0.09, vol: 0.09 });
      this.sfx.whoosh({ dur: 0.08, vol: 0.04, from: 900, to: 300 });
    } else if (kind === 'win') {
      this.sfx.chime([523, 784, 1046], { dur: 0.18, vol: 0.12 });
    } else if (kind === 'lose') {
      this.sfx.tone({ type: 'sawtooth', from: 240, to: 110, dur: 0.3, vol: 0.07 });
    } else if (kind === 'pin') {
      this.sfx.tone({ type: 'square', from: 880, to: 1320, dur: 0.09, vol: 0.07 });
      this.sfx.chime([660, 990], { dur: 0.12, vol: 0.08 });
    } else {
      this.sfx.chime([440, 660], { dur: 0.12, vol: 0.08 });
    }
  }

  captureArena() {
    const snapshot = document.createElement('canvas');
    snapshot.width = this.w;
    snapshot.height = this.h;
    const main = this.ctx;
    this.ctx = snapshot.getContext('2d');
    try { this.drawArena(); }
    finally { this.ctx = main; }
    return snapshot;
  }

  changeArena(impactX = this.w / 2) {
    this.changedThisRally = true;
    this.arenaNumber += 1;
    const change = makeTennisCourtChange(this.arenaNumber, this.reducedMotion.matches, impactX / this.w);
    change.previous = this.captureArena();
    this.arena = TENNIS_ARENAS[this.arenaNumber % TENNIS_ARENAS.length];
    if (change.style === 'shred' && !change.reducedMotion) change.incoming = this.captureArena();
    this.arenaChange = change;
    this.sfx.chime([392, 523, 784], { dur: 0.2, vol: 0.12 });
  }

  /* ── loop ──────────────────────────────────────────────────────────────── */

  loop(now) {
    const raw = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.cam.update(raw);

    if (this.paused) {
      this.draw();
      this.raf = requestAnimationFrame(this.loop);
      return;
    }

    const dt = this.clock.tick(raw);
    this.time += raw;
    this.intro = Math.max(0, this.intro - raw);
    this.pointFlash = Math.max(0, this.pointFlash - raw * 1.7);
    this.crowdHype = Math.max(0, this.crowdHype - raw * 0.8);
    this.ballSquash = Math.max(0, this.ballSquash - raw * 5);
    this.tokenPulse = Math.max(0, this.tokenPulse - raw * 3);
    this.speedLines = Math.max(0, this.speedLines - raw * 2.8);
    this.netRipple = Math.max(0, this.netRipple - raw * 2.4);
    this.serveFlash = Math.max(0, this.serveFlash - raw * 2);
    this.serveAnim = Math.max(0, this.serveAnim - raw);
    for (const ring of this.impactRings) ring.life -= raw;
    this.impactRings = this.impactRings.filter((ring) => ring.life > 0);
    this.courtCreases = this.courtCreases.filter((crease) => this.time - crease.at < 1.1);
    this.zoom += (1 + this.pointFlash * 0.04 - this.zoom) * Math.min(1, raw * 7);
    this.debris.update(dt || raw * 0.3);
    this.floaters.update(raw);
    this.fold.update(raw, { floor: this.h * 0.92, width: this.w, height: this.h });
    this.gradeFx.update(raw);
    const avoid = this.match.seats?.length
      ? this.match.seats.map((s) => ({ x: s.x, z: -COURT.length + 2.9, r: 2.4 }))
      : [{ x: this.match.player.x, z: -COURT.length + 2.9, r: 2.4 }];
    updateFlock(this.pigeons, raw, { avoid });

    if (!this.ended) {
      // The opening card is a real pause: the first serve is still on the
      // strings when it clears, so its speed reading is current, not a replay
      // from underneath a rally that already started.
      if (this.arenaChange) {
        this.arenaChange.elapsed += raw;
        if (this.arenaChange.elapsed >= this.arenaChange.duration) this.arenaChange = null;
      } else if (this.intro <= 0) {
        if (this.openingEvents) {
          const opening = this.openingEvents;
          this.openingEvents = null;
          const serve = opening.find((e) => e.type === 'serve');
          if (serve) this.handleEvent(serve);
        }
        this.match.setTilt(this.currentTilt());
        this.match.step(dt);
        this.runPhase += dt * (2 + Math.abs(this.match.player.tilt) * 5);
        this.swingAnim = Math.max(0, this.swingAnim - raw);
        for (const seat of this.match.seats || []) seat.swingAnim = Math.max(0, (seat.swingAnim || 0) - raw);
      }
    } else if (this.overTimer > 0) {
      this.overTimer -= raw;
      if (this.overTimer <= 0 && this.onEnd) {
        this.onEnd(this.match.summary());
        this.onEnd = null;
      }
    }

    if (!this.arenaChange) {
      this.trail.push({ x: this.match.ball.x, y: this.match.ball.y, z: this.match.ball.z });
      if (this.trail.length > 16) this.trail.shift();
    }

    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  }

  /** The screen's pause button and the pause menu both land here. */
  setPaused(on) {
    this.paused = Boolean(on);
    if (!this.paused) this.lastFrame = performance.now();
  }

  /** What the phone shows while the TV shows the court. */
  hud() {
    const m = this.match;
    const [p1, p2] = m.scoreLines();
    return {
      game: 'tennis · 2v2',
      big: `${p1} – ${p2}`,
      small: this.arenaChange ? `New court · ${this.arena.name}` : `rally ${m.rally}`,
      detail: m.games[0] === m.games[1] ? `games ${m.games[0]}–${m.games[1]}` : `games ${m.games[0]}–${m.games[1]}`,
      progress: clamp(m.rally / 12, 0, 1),
      hand: m.player.hand,
      live: this.phoneReady(),
      shot: this.shotArmed || 'flat',
      tray: [...m.tray[0]],
      tokens: m.stats.tokens,
    };
  }

  /* ── drawing ───────────────────────────────────────────────────────────── */

  draw() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);

    this.cam.apply(ctx);
    if (Math.abs(this.zoom - 1) > 0.001) {
      ctx.translate(w / 2, h * 0.56);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-w / 2, -h * 0.56);
    }

    this.drawArena();
    this.drawCourtCreases();
    const change = this.arenaChange;
    const furniture = change && !change.reducedMotion
      ? Math.pow(Math.abs(1 - 2 * change.elapsed / change.duration), 2.4) : 1;
    drawTennisCourtChange(ctx, change, w, h, this.arena.card, this.arena.court);
    this.drawTokens(furniture);
    this.drawForeground();
    drawFlock(ctx, this.pigeons, this.project, this.time);

    const seats = this.match.seats?.length ? this.match.seats : null;
    if (seats) {
      // Far team first, then the net and the ball, then the near team: the
      // same painter's order as before, with two figures a side.
      for (const seat of seats.filter((x) => x.slot >= 2)) {
        this.drawPlayer(seat.x, COURT.length - 2.7, seat.avatar || this.rival, true, (seat.swingAnim || 0) > 0, seat);
      }
      this.drawNet(furniture);
      this.drawBall();
      this.drawImpactFx();
      for (const seat of seats.filter((x) => x.slot < 2)) {
        this.drawPlayer(seat.x, -COURT.length + 2.9, seat.avatar || this.avatar, false, (seat.swingAnim || 0) > 0, seat);
      }
    } else {
      this.drawPlayer(this.match.ai.x, COURT.length - 2.7, this.rival, true, false, null);
      this.drawNet(furniture);
      this.drawBall();
      this.drawImpactFx();
      this.drawPlayer(this.match.player.x, -COURT.length + 2.9, this.avatar, false, this.swingAnim > 0, null);
    }
    this.debris.draw(ctx, (p) => p.shape !== 'card');
    this.floaters.draw(ctx);
    this.cam.release(ctx);

    // Confetti belongs to the screen, not the world, so it stays put while the
    // camera settles underneath it.
    this.debris.draw(ctx, (p) => p.shape === 'card');

    // The Foldverse effects sit over the world but under the HUD: shards and
    // ink the same way, then the print-shop grade over the whole frame.
    this.fold.draw(ctx);

    // The Forge grade owns the vignette and the paper tooth now; putting a
    // second grain pass underneath made the court darker than the other games.
    this.gradeFx.draw(ctx, w, h, { source: this.canvas });

    this.drawHud();
    if (!change) this.drawGrade();
    this.drawIntro();
    this.drawArenaTitle();

    if (this.paused) {
      ctx.fillStyle = 'rgba(26,16,40,0.42)';
      ctx.fillRect(0, 0, w, h);
    }
  }

  drawCourtCreases() {
    const { ctx } = this;
    for (const crease of this.courtCreases) {
      const t = (this.time - crease.at) / 1.1;
      const lift = Math.sin(Math.PI * Math.min(1, t * 1.2)) * (0.12 + crease.strength * 0.16);
      const span = 0.4 + t * 1.1;
      const point = (along, side, y = 0) => [
        crease.x + crease.dx * along + crease.dz * side, y,
        crease.z + crease.dz * along - crease.dx * side,
      ];
      const start = point(-span * 0.45, 0);
      const end = point(span, 0);
      const ridge = point(0.08, 0, lift);
      ctx.save();
      ctx.globalAlpha *= (1 - t) * Math.min(1, t * 9) * 0.83;
      this.quad([start, point(0, 0.3), end, ridge], 'rgba(34,28,42,0.35)', null);
      this.quad([start, ridge, end, point(0, -0.28)], 'rgba(255,249,220,0.72)', null);
      if (crease.torn) {
        const edge = [start, point(-0.1, 0.02, lift * 0.72), ridge, point(0.34, -0.05, lift * 0.55), end]
          .map(([x, y, z]) => this.project(x, y, z));
        if (edge.every(Boolean)) {
          ctx.beginPath();
          ctx.moveTo(edge[0].x, edge[0].y);
          for (const p of edge.slice(1)) ctx.lineTo(p.x, p.y);
          ctx.strokeStyle = PAPER;
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  drawArenaTitle() {
    if (!this.arenaChange) return;
    const { ctx, w, h, arenaChange: change } = this;
    const t = change.elapsed / change.duration;
    ctx.save();
    ctx.globalAlpha = Math.min(1, t * 6, (1 - t) * 7);
    ctx.font = `800 ${Math.min(34, Math.max(16, w * 0.027))}px ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(41,27,39,0.84)';
    ctx.fillStyle = PAPER;
    const y = h * (change.style === 'shred' ? 0.18 : 0.24);
    ctx.strokeText(this.arena.name.toUpperCase(), w / 2, y);
    ctx.fillText(this.arena.name.toUpperCase(), w / 2, y);
    if (this.lastPace) {
      const pace = `${this.lastPace.mph} MPH · ${this.lastPace.kmh} KM/H`;
      const size = Math.min(16, Math.max(12, w * 0.018));
      ctx.font = `700 ${size}px ui-rounded, system-ui, sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeText(pace, w / 2, y + size + 8);
      ctx.fillText(pace, w / 2, y + size + 8);
    }
    ctx.restore();
  }

  drawArena() {
    const { ctx, w, h, arena } = this;
    this.drawSky();
    this.drawHills();

    // Paper apron: wide enough to cover the sides at any aspect, and the court
    // sits on top. (A "real" ground plane can't work here — at this focal length
    // the horizon is above the frame, so the diorama look is the honest one.)
    this.quad(
      [[-12, 0, -COURT.length - 4], [12, 0, -COURT.length - 4],
        [12, 0, COURT.length + 4], [-12, 0, COURT.length + 4]],
      arena.grass, null,
    );
    // Folded berms are projected from world-space vertices outside the lines.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const z = -22 + i * 7;
        const inner = side * 10;
        const outer = side * 16;
        const ridge = [side * 13, 1.3 + (i % 3) * 0.6, z - 2];
        this.quad([[inner, 0, z - 5], [outer, 0, z - 5], ridge], arena.berm[0], null);
        this.quad([[inner, 0, z - 5], ridge, [inner, 0, z + 2]], arena.berm[1], null);
        this.quad([[inner, 0, z + 2], ridge, [outer, 0, z + 2]], arena.berm[2], null);
      }
    }
    this.quad(
      [[-COURT.half - 3.4, 0, -COURT.length - 3], [COURT.half + 3.4, 0, -COURT.length - 3],
        [COURT.half + 3.4, 0, COURT.length + 3.2], [-COURT.half - 3.4, 0, COURT.length + 3.2]],
      arena.apron, null,
    );
    this.quad(
      [[-5.48, 0, -COURT.length], [5.48, 0, -COURT.length],
        [5.48, 0, COURT.length], [-5.48, 0, COURT.length]],
      arena.trim, null,
    );
    // A paper hard court: the teal is the strongest colour in the room, so the
    // white lines, the ball and both athletes read instantly against it.
    this.quad(
      [[-COURT.half, 0, -COURT.length], [COURT.half, 0, -COURT.length],
        [COURT.half, 0, COURT.length], [-COURT.half, 0, COURT.length]],
      arena.court, null,
    );
    // Fill whatever is left below the apron with the same paper, so a tall or
    // narrow window never shows a strip of sky under the player.
    const nearEdge = this.project(0, 0, -COURT.length - 4);
    if (nearEdge && nearEdge.y < h) {
      ctx.fillStyle = arena.grass;
      ctx.fillRect(0, nearEdge.y - 1, w, h - nearEdge.y + 1);
    }

    this.drawPaperWorld();
    this.drawLines();
  }

  drawIntro() {
    if (this.intro <= 0) return;
    const { ctx, w, h } = this;
    const k = clamp(this.intro / 1.8, 0, 1);
    const rise = (1 - easeOutBack(clamp((1.8 - this.intro) / 0.45, 0, 1))) * 40;
    ctx.save();
    ctx.globalAlpha = Math.min(1, k * 2.4);
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(w * 0.055)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(20,12,32,0.55)';
    ctx.fillText('FIRST FOLD', w / 2 + 3, h * 0.3 + rise + 3);
    ctx.fillStyle = PAPER;
    ctx.fillText('FIRST FOLD', w / 2, h * 0.3 + rise);
    ctx.font = `600 ${Math.round(w * 0.014)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(253,246,231,0.85)';
    ctx.fillText('first to four games · swing the phone', w / 2, h * 0.3 + rise + Math.max(20, w * 0.03));
    ctx.restore();
  }

  /** A sun folded from paper: eight rays behind an eight-sided plate. */
  drawSky() {
    const { ctx, w, h } = this;
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    sky.addColorStop(0, this.arena.sky[0]);
    sky.addColorStop(0.55, this.arena.sky[1]);
    sky.addColorStop(1, this.arena.sky[2]);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.84;
    const cy = h * 0.26;
    const r = Math.min(w, h) * 0.062;
    glow(ctx, cx, cy, r * 4.2, '#ffe9b4', 0.4);
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 8; i += 1) {
      const a0 = (i / 8) * Math.PI * 2;
      const a1 = ((i + 1) / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a0) * r * 1.6, Math.sin(a0) * r * 1.6);
      ctx.lineTo(Math.cos(a1) * r * 1.6, Math.sin(a1) * r * 1.6);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? this.arena.sun[0] : this.arena.sun[1];
      ctx.fill();
    }
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = this.arena.sun[2];
    ctx.fill();
    ctx.strokeStyle = 'rgba(190,148,72,0.5)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // One crease across the plate, so it reads as a folded disc.
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.stroke();
    ctx.restore();

    // Three banks of folded clouds, each drifting at its own speed. Slow enough
    // that you never catch them moving, fast enough that the sky is never a
    // still image.
    const bands = [
      { y: 0.12, s: 1.15, speed: 0.010, tint: '#fffdf7' },
      { y: 0.2, s: 0.72, speed: 0.017, tint: '#fbf6ea' },
      { y: 0.08, s: 0.5, speed: 0.026, tint: '#f7f1e1' },
    ];
    for (const [b, band] of bands.entries()) {
      const span = w + 320;
      const x = ((this.time * band.speed * w + b * w * 0.42) % span) - 160;
      ctx.save();
      ctx.translate(x, h * band.y);
      ctx.scale(band.s, band.s);
      for (const [dx, size] of [[0, 1], [78, 0.68], [-64, 0.55]]) {
        ctx.save();
        ctx.translate(dx, size * 8);
        ctx.beginPath();
        ctx.moveTo(-72 * size, 18 * size);
        ctx.lineTo(-30 * size, -22 * size);
        ctx.lineTo(6 * size, 2 * size);
        ctx.lineTo(46 * size, -16 * size);
        ctx.lineTo(88 * size, 18 * size);
        ctx.closePath();
        ctx.fillStyle = band.tint;
        ctx.fill();
        ctx.strokeStyle = 'rgba(150,160,170,0.18)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // Two birds, drawn as the only two strokes a paper bird needs.
    for (let i = 0; i < 2; i += 1) {
      const bx = ((this.time * (0.014 + i * 0.004) * w + w * 0.2 + i * 260) % (w + 120)) - 60;
      const by = h * (0.2 + i * 0.07) + Math.sin(this.time * 0.9 + i) * 7;
      const flap = Math.sin(this.time * 7 + i * 2) * 4;
      ctx.beginPath();
      ctx.moveTo(bx - 13, by - flap);
      ctx.quadraticCurveTo(bx - 5, by + 4, bx, by);
      ctx.quadraticCurveTo(bx + 5, by + 4, bx + 13, by - flap);
      ctx.strokeStyle = 'rgba(45,52,64,0.42)';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }

  /**
   * Every object around the court, in one pass: folded trees behind the
   * sidelines, a sagging line of paper pennants, the tiny origami crowd and the
   * umpire's paper chair. All drawn in metres through the same projector, so
   * they sit in the diorama instead of floating on top of it.
   */
  drawPaperWorld() {
    this.drawStands();
    const trees = [
      [-5.9, 8.4, 1.0], [6.4, 9.6, 0.82], [-6.9, 13.4, 1.25], [7.1, 15.6, 1.1],
      [-5.6, -1.4, 0.66], [6.2, 0.4, 0.58], [-7.4, 4.2, 0.9],
    ];
    for (const [x, z, s] of trees) this.drawTree(x, z, s);
    this.drawBunting();
    this.drawCrowd();
    this.drawUmpire();
  }

  drawTree(x, z, s = 1) {
    const p = this.project(x, 0, z);
    if (!p) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.s, -p.s);
    ctx.rotate(Math.sin(this.time * 0.7 + x) * 0.02);
    folded(ctx, [[-0.08 * s, 0], [0.08 * s, 0], [0.06 * s, 0.9 * s], [-0.06 * s, 0.9 * s]], '#c9b18a');
    folded(ctx, [[-0.72 * s, 0.66 * s], [0.72 * s, 0.66 * s], [0, 2.24 * s]], this.arena.leaves[0]);
    folded(ctx, [[-0.56 * s, 1.18 * s], [0.56 * s, 1.18 * s], [0, 2.56 * s]], this.arena.leaves[1]);
    folded(ctx, [[-0.38 * s, 1.66 * s], [0.38 * s, 1.66 * s], [0, 2.86 * s]], this.arena.leaves[2]);
    ctx.beginPath();
    ctx.moveTo(0.01 * s, 0.7 * s);
    ctx.lineTo(0.01 * s, 2.78 * s);
    ctx.strokeStyle = 'rgba(35,39,51,0.24)';
    ctx.lineWidth = 0.02;
    ctx.stroke();
    ctx.restore();
  }

  drawBunting() {
    const { ctx } = this;
    const z = 17.4;
    const a = this.project(-9, 5.4, z);
    const b = this.project(9, 5.4, z);
    const m = this.project(0, 4.5, z);
    if (!a || !b || !m) return;

    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(m.x, m.y, b.x, b.y);
    ctx.strokeStyle = 'rgba(35,39,51,0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    const colors = ['#e4572e', '#3d5a9b', '#6f8f5f', '#f8f2e2'];
    for (let i = 1; i < 13; i += 1) {
      const t = i / 13;
      const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * m.x + t * t * b.x;
      const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * m.y + t * t * b.y;
      const size = 8 + i * 0.35;
      ctx.beginPath();
      ctx.moveTo(x - size * 0.55, y);
      ctx.lineTo(x + size * 0.55, y);
      ctx.lineTo(x, y + size * 1.2);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(35,39,51,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  drawCrowd() {
    const { ctx } = this;
    for (let row = 0; row < 2; row += 1) {
      const z = COURT.length + 3.6 + row * 1.6;
      const benchNear = this.project(-6.6, 0, z + 0.7);
      const benchFar = this.project(6.6, 0, z + 0.7);
      const benchTop = this.project(-6.6, 0.55, z + 0.7);
      if (benchNear && benchFar && benchTop) {
        folded(
          ctx,
          [[benchNear.x, benchNear.y], [benchFar.x, benchFar.y], [benchFar.x, benchTop.y], [benchNear.x, benchTop.y]],
          row === 0 ? '#ded4bc' : '#d0c5aa',
          'rgba(35,39,51,0.2)',
          1,
        );
      }
      const count = row === 0 ? 9 : 7;
      for (let i = 0; i < count; i += 1) {
        const x = (i - (count - 1) / 2) * 1.25;
        this.drawCrane(x, z, 0.6 + (i % 3) * 0.07, i * 0.8 + row * 1.7, 0.95 + row * 0.1);
      }
    }
  }

  /**
   * Terraced paper stands down both sidelines. Three steps, each with its own
   * row of folded spectators, plus a pennant on every post: the court stops
   * looking like a diagram on a lawn and starts looking like a place people
   * came to.
   */
  drawStands() {
    const { ctx } = this;
    for (const side of [-1, 1]) {
      const baseX = side * (COURT.half + 2.7);
      for (let row = 0; row < 3; row += 1) {
        const y = 0.3 + row * 0.42;
        const x0 = baseX + side * row * 0.7;
        const w = 1.15;
        // tread
        this.quad([
          [x0, y, -7.5], [x0 + side * w, y, -7.5],
          [x0 + side * w, y, 12.5], [x0, y, 12.5],
        ], row % 2 ? '#e8dcc2' : '#efe5cf', 'rgba(35,39,51,0.18)', 1, true);
        // riser, so the steps read as depth and not paint
        this.quad([
          [x0 + side * w, y - 0.42, -7.5], [x0 + side * w, y, -7.5],
          [x0 + side * w, y, 12.5], [x0 + side * w, y - 0.42, 12.5],
        ], '#d9cbae', 'rgba(35,39,51,0.16)', 1, true);

        const count = 13;
        for (let i = 0; i < count; i += 1) {
          const z = -6.4 + i * 1.5;
          const x = x0 + side * 0.45;
          this.drawCrane(x, z, 0.42 + ((i * 7 + row * 3) % 5) * 0.035, i * 1.3 + row * 2.1, y + 0.04);
        }
        // A post at each end of the stand, flying a pennant in the crowd colours.
        for (const zEnd of [-7.2, 12.2]) {
          const p = this.project(x0, y, zEnd);
          const top = this.project(x0, y + 1.5, zEnd);
          if (!p || !top) continue;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(top.x, top.y);
          ctx.strokeStyle = 'rgba(35,39,51,0.55)';
          ctx.lineWidth = Math.max(1.4, p.s * 0.02);
          ctx.stroke();
          const flag = 0.34 * (p.s / 40);
          ctx.beginPath();
          ctx.moveTo(top.x, top.y);
          ctx.lineTo(top.x + side * flag, top.y + flag * 0.55);
          ctx.lineTo(top.x, top.y + flag * 1.1);
          ctx.closePath();
          ctx.fillStyle = (row + (side > 0 ? 1 : 0)) % 2 ? ACCENT : '#3d5a9b';
          ctx.fill();
        }
      }
    }
  }

  drawCrane(x, z, s, phase, y = 0.55) {
    const p = this.project(x, y, z);
    if (!p) return;
    const { ctx } = this;
    // The crowd is the cheapest particle system in the game: two rows of paper
    // birds that hop when something happens.
    const hop = this.crowdHype * Math.abs(Math.sin(this.time * 9 + phase * 2.3)) * 0.22 * p.s;
    ctx.save();
    ctx.translate(p.x, p.y - hop + Math.sin(this.time * 1.6 + phase) * 0.06 * p.s);
    ctx.scale(p.s, -p.s);
    folded(ctx, [[-0.34 * s, 0.02 * s], [-0.05 * s, 0.2 * s], [0.3 * s, 0.05 * s], [0.22 * s, -0.14 * s], [-0.12 * s, -0.1 * s]], '#f8f2e2', 'rgba(35,39,51,0.5)', 0.02);
    folded(ctx, [[-0.18 * s, 0.06 * s], [-0.5 * s, 0.26 * s], [-0.2 * s, 0.2 * s]], '#e7dcc4', 'rgba(35,39,51,0.35)', 0.015);
    folded(ctx, [[0.24 * s, 0.06 * s], [0.34 * s, 0.4 * s], [0.46 * s, 0.33 * s]], '#f8f2e2', 'rgba(35,39,51,0.35)', 0.015);
    folded(ctx, [[0.4 * s, 0.42 * s], [0.6 * s, 0.34 * s], [0.42 * s, 0.3 * s]], '#e4572e', 'rgba(35,39,51,0.25)', 0.012);
    ctx.restore();
  }

  /** The umpire's chair, folded from four sheets and a lot of confidence. */
  drawUmpire() {
    const p = this.project(-6.1, 0, 0.8);
    if (!p) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.s, -p.s);
    folded(ctx, [[-0.34, 0], [0.34, 0], [0.2, 1.34], [-0.16, 1.34]], '#e2d7bd');
    folded(ctx, [[-0.26, 0.1], [0.26, 0.1], [0.12, 1.25], [-0.08, 1.25]], '#efe6d2');
    folded(ctx, [[-0.34, 1.28], [0.34, 1.28], [0.3, 1.56], [-0.3, 1.56]], '#f4ecd6');
    folded(ctx, [[-0.34, 1.54], [0.34, 1.54], [0.26, 1.96], [-0.26, 1.96]], '#f8f2e2');
    ctx.beginPath();
    ctx.moveTo(-0.06, 1.6);
    ctx.lineTo(-0.06, 1.9);
    ctx.strokeStyle = 'rgba(228,87,46,0.7)';
    ctx.lineWidth = 0.05;
    ctx.stroke();
    ctx.restore();
  }

  drawHills() {
    const { ctx, w, h } = this;
    const base = h * 0.36;
    const ridgeHeight = this.arena.ridge;
    const hills = [
      [[-0.1, base], [0.16, base - h * 0.1 * ridgeHeight], [0.36, base]],
      [[0.28, base], [0.5, base - h * 0.055 * ridgeHeight], [0.72, base]],
      [[0.64, base], [0.86, base - h * 0.125 * ridgeHeight], [1.08, base]],
    ];
    for (const [i, pts] of hills.entries()) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * w, pts[0][1]);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x * w, y);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? this.arena.hills[1] : this.arena.hills[0];
      ctx.fill();
    }
    // Two folded clouds: a stack of paper wedges.
    for (const [cx, cy, s] of [[0.16, 0.12, 1], [0.62, 0.07, 0.7]]) {
      ctx.save();
      ctx.translate(w * cx, h * cy);
      ctx.scale(w * 0.00055 * s, w * 0.00055 * s);
      ctx.beginPath();
      ctx.moveTo(-120, 40);
      ctx.lineTo(-40, -18);
      ctx.lineTo(30, 8);
      ctx.lineTo(96, -26);
      ctx.lineTo(150, 40);
      ctx.closePath();
      ctx.fillStyle = '#fbf8ef';
      ctx.fill();
      ctx.strokeStyle = '#d9d2c0';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  quad(points, fill, stroke, width = 2, lit = false) {
    const pts = points.map(([x, y, z]) => this.project(x, y, z));
    if (pts.some((p) => !p)) return;
    const { ctx } = this;
    if (lit) {
      // Paper has a lit side; the stands were reading as flat paint.
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
      const g = ctx.createLinearGradient(pts[0].x, pts[0].y, pts[2].x, pts[2].y);
      g.addColorStop(0, 'rgba(255,255,255,0.4)');
      g.addColorStop(1, 'rgba(35,39,51,0.08)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  line(x1, z1, x2, z2, color = '#9aa88c', width = 2) {
    const a = this.project(x1, 0, z1);
    const b = this.project(x2, 0, z2);
    if (!a || !b) return;
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, width * (a.s / 90));
    ctx.stroke();
  }

  drawLines() {
    const half = COURT.half;
    const L = COURT.length;
    const S = COURT.service;
    this.line(-half, -L, half, -L, '#fdfaf2', 3);      // near baseline
    this.line(-half, L, half, L, '#fdfaf2', 3);        // far baseline
    this.line(-half, -L, -half, L, '#fdfaf2', 3);      // sidelines
    this.line(half, -L, half, L, '#fdfaf2', 3);
    this.line(-half, -S, half, -S, '#fdfaf2', 2);      // service lines
    this.line(-half, S, half, S, '#fdfaf2', 2);
    this.line(0, -S, 0, S, '#fdfaf2', 2);              // centre service line
    this.line(0, -L, 0, -L + 0.4, '#fdfaf2', 2);       // centre marks
    this.line(0, L, 0, L - 0.4, '#fdfaf2', 2);
  }

  drawNet(opacity = 1) {
    const { ctx } = this;
    const x0 = COURT.half + 0.9;
    const z = 0;
    const top = COURT.net;
    const corner = (x, y) => this.project(x, y, z);
    const tl = corner(-x0, top);
    const tr = corner(x0, top);
    const br = corner(x0, 0);
    const bl = corner(-x0, 0);
    if (!tl || !tr || !br || !bl) return;

    ctx.save();
    ctx.globalAlpha *= opacity;
    // Mesh.
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    ctx.lineTo(tr.x, tr.y);
    ctx.lineTo(br.x, br.y);
    ctx.lineTo(bl.x, bl.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(250,247,238,0.32)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.28)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 26; i += 1) {
      const t = i / 26;
      const xTop = tl.x + (tr.x - tl.x) * t;
      const xBot = bl.x + (br.x - bl.x) * t;
      ctx.beginPath();
      ctx.moveTo(xTop, tl.y + (bl.y - tl.y) * 0);
      ctx.lineTo(xBot, bl.y);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i += 1) {
      const t = i / 4;
      ctx.beginPath();
      ctx.moveTo(tl.x + (bl.x - tl.x) * t, tl.y + (bl.y - tl.y) * t);
      ctx.lineTo(tr.x + (br.x - tr.x) * t, tr.y + (br.y - tr.y) * t);
      ctx.stroke();
    }
    // Tape + posts. The tape bows when a shot clips it, then settles.
    const rip = this.netRipple;
    const bow = Math.sin(this.time * 28) * rip * Math.max(4, 10 * ((tl.s || 40) * 0.003));
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    ctx.quadraticCurveTo((tl.x + tr.x) / 2, (tl.y + tr.y) / 2 - bow, tr.x, tr.y);
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = Math.max(3, 0.07 * ((tl.s || 40)));
    ctx.stroke();
    for (const x of [-x0, x0]) {
      const bottom = corner(x, 0);
      const head = corner(x, top + 0.18);
      if (!bottom || !head) continue;
      ctx.beginPath();
      ctx.moveTo(bottom.x, bottom.y);
      ctx.lineTo(head.x, head.y);
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(2, 0.05 * bottom.s);
      ctx.stroke();
      // A folded paper cap on top of each post.
      const size = Math.max(3, 0.09 * bottom.s);
      ctx.beginPath();
      ctx.moveTo(head.x, head.y - size * 1.4);
      ctx.lineTo(head.x + size, head.y + size * 0.2);
      ctx.lineTo(head.x, head.y + size * 0.6);
      ctx.lineTo(head.x - size, head.y + size * 0.2);
      ctx.closePath();
      ctx.fillStyle = ACCENT;
      ctx.fill();
    }
    ctx.restore();
  }

  drawPlayer(x, z, avatar, far, swinging, seat = null) {
    const lift = tennisCourtLift(this.arenaChange, seat?.slot ?? (far ? 2 : 0));
    const ground = this.project(x, 0, z);
    const p = lift ? this.project(x, lift, z) : ground;
    if (!p || !ground) return;
    const { ctx } = this;
    const scale = p.s * (far ? 1.12 : 1);

    // Keep the shadow on the playing surface while the avatar lifts away.
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ground.x, ground.y + 2, scale * (0.34 + lift * 0.1), scale * 0.09, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(60,58,48,${0.18 / (1 + lift * 2)})`;
    ctx.fill();
    ctx.restore();

    const moving = seat ? Math.abs(seat.vx || 0) > 0.25 : Math.abs(this.match.player.tilt || 0) > 0.08;
    let pose = idlePose(this.time, {
      lean: (far ? -1 : 1) * 0.12 + Math.sin(this.time * 1.6 + (far ? 2 : 0)) * 0.05 + (seat?.lean || 0),
      legPhase: moving ? (far ? this.time * 8.4 : this.runPhase * 2.4) : 0,
      racket: true,
      ready: !swinging,
    });
    if (far) {
      // The rival leans toward the ball, always ready.
      const lean = Math.max(-1, Math.min(1, (this.match.ball.x - x) * 0.3 + (seat?.lean || 0)));
      pose = { ...pose, lean, armR: -0.35 + Math.sin(this.time * 2.2) * 0.12, armL: 0.4 };
    }
    // Both teams swing: the far pair used to stand still through every return,
    // which made a doubles point look like the ball hitting a cardboard cutout.
    if (!swinging) {
      // A racket-ready stance, not the menu idle. Both elbows fold in front of
      // the chest and the racket head stays visible at the wrist; the split
      // step's arm track alone left the pair looking T-posed from the TV camera.
      pose.armR = 0.38;
      pose.elbowR = 1.62;
      pose.wristR = -0.18;
      pose.wristR = -0.35;
      pose.armL = -0.52;
      pose.elbowL = 1.5;
      pose.wristL = 0.1;
      pose.crouch = Math.max(pose.crouch || 0, 0.22);
      pose.stance = Math.max(pose.stance || 0, 0.2);
    }
    if (swinging) {
      const swingT = seat?.swingAnim ? 1 - (seat.swingAnim / 0.42) : 1 - this.swingAnim / 0.42;
      const side = seat?.swingSide === 'backhand' ? -1 : seat?.swingSide === 'forehand' ? 1 : this.swingSide;
      const kind = seat?.swingKind || (this.chip ? 'slice' : 'flat');
      pose = { ...pose, ...swingPose(clamp(swingT, 0, 1), side) };
      if (kind === 'power' || kind === 'smash') {
        pose = { ...pose, squash: (pose.squash || 0) * 1.45, lean: pose.lean * 1.28 };
      } else if (kind === 'chip') {
        pose = { ...pose, armR: pose.armR * 0.75, lean: pose.lean * 0.55 };
      }
    } else if (!far && this.match.ball.live && this.match.ball.vz < 0) {
      // A live return starts with a split-step lean toward the incoming ball,
      // not a mannequin waiting for the ball to arrive. A genuinely wide ball
      // gets the authored lunge: low hips, a reach step, racket still out.
      const read = clamp((this.match.ball.x - x) * 0.45, -0.24, 0.24);
      pose = { ...pose, lean: pose.lean + read, armR: pose.armR - Math.abs(read) * 0.4 };
      if (Math.abs(this.match.ball.x - x) > 1.6) {
        const lunge = actionPose('lunge', 0.32, { yaw: far ? -2.42 : 2.42, racket: true });
        pose = { ...pose, crouch: Math.max(pose.crouch, lunge.crouch), stance: lunge.stance, stepL: lunge.stepL, lean: pose.lean + lunge.lean * 0.55, armR: lunge.armR, elbowR: lunge.elbowR };
      }
    }
    const serving = this.serveAnim > 0 && (far ? this.serveBy === 1 : this.serveBy === 0);
    if (!swinging && serving) {
      const serve = actionPose('serve', Math.min(0.9, this.time - this.serveAt), {
        yaw: far ? -2.42 : 2.42,
        racket: true,
      });
      pose = { ...pose, ...serve };
    }

    const wrist = this.readers.get(seat?.slot)?.racketPose;
    if (!serving && wrist && this.time - wrist.at < 0.22) {
      pose.wristR += wrist.x * 0.5;
      pose.armR += wrist.y * 0.36 + wrist.x * 0.24;
      pose.elbowR -= Math.abs(wrist.y) * 0.15;
    }

    if (lift > 0) {
      const sway = Math.sin(this.time * 4 + (seat?.slot ?? 0)) * 0.17;
      const floated = { lean: sway, armR: 1.08, armL: -1.1, elbowR: 0.8, elbowL: 0.7, crouch: 0.1 };
      const blend = Math.min(1, lift * 1.8);
      for (const [joint, target] of Object.entries(floated)) {
        const value = pose[joint] || 0;
        pose[joint] = value + (target - value) * blend;
      }
    }

    // Seat-aware identity so a doubles pair with the same display name gets
    // its own spring/crease history.
    pose.rigKey = `${seat?.slot ?? (far ? 'far' : 'near')}:${seat?.name || avatar?.handle || avatar?.name || 'player'}`;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale, -scale);
    const attach = drawAvatar(ctx, avatar, pose, scale, far);
    ctx.restore();
    // Where this player's strings were drawn, for the hit hand-off.
    if (attach?.racketFace) {
      if (!this.racketFaces) this.racketFaces = new Map();
      this.racketFaces.set(seat ? seat.slot : (far ? 'far' : 'near'), {
        x: p.x + attach.racketFace.x * scale,
        y: p.y - attach.racketFace.y * scale,
        time: this.time,
      });
    }

    if (swinging) this.drawSwingArc(p, scale, seat);

    // Racket on fire: a heat glow, folded tongues and a label.
    if (seat && seat.streak >= 3) this.drawRacketFire(seat, p, scale);

    // Name tag, paper style.
    const who = seat?.name || avatar?.handle || avatar?.name || (far ? 'Rival' : 'You');
    if (who) {
      const label = who;
      ctx.save();
      ctx.font = `600 ${Math.max(10, Math.round(scale * 0.085))}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      const wText = ctx.measureText(label).width + 14;
      const boxY = p.y - scale * 1.86;
      ctx.fillStyle = 'rgba(248,242,226,0.92)';
      ctx.fillRect(p.x - wText / 2, boxY - 14, wText, 20);
      ctx.strokeStyle = 'rgba(35,39,51,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - wText / 2, boxY - 14, wText, 20);
      ctx.fillStyle = INK;
      ctx.fillText(label, p.x, boxY);
      ctx.restore();
    }
  }

  /** A paper arc left by the racket, wider and brighter on the heavy shots. */
  drawSwingArc(p, scale, seat) {
    const { ctx } = this;
    const kind = seat?.swingKind || this.shotArmed || 'flat';
    const side = seat?.swingSide === 'backhand' ? -1 : 1;
    const age = 1 - ((seat?.swingAnim || this.swingAnim) / 0.42);
    const power = kind === 'power' || kind === 'smash' ? 1.35 : kind === 'chip' ? 0.65 : 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - age) * 0.55;
    ctx.strokeStyle = kind === 'power' ? GOLD : PAPER;
    ctx.lineWidth = Math.max(2, scale * (0.035 + power * 0.018));
    ctx.beginPath();
    ctx.ellipse(p.x + side * scale * 0.26, p.y - scale * 1.26, scale * (0.32 * power), scale * (0.52 + power * 0.08), side * 0.4, -1.4, 1.2);
    ctx.stroke();
    ctx.restore();
  }

  /** Flames off the racket once a player has returned three in a row. */
  drawRacketFire(seat, p, scale) {
    const heat = Math.min(5, seat.streak);
    if (heat < 3) return;
    const { ctx } = this;
    const big = heat >= 5 ? 1.7 : 1;
    const cx = p.x + scale * 0.46;
    const cy = p.y - scale * 1.42;
    ctx.save();
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, scale * 0.9 * big);
    glow.addColorStop(0, 'rgba(255,196,90,0.6)');
    glow.addColorStop(0.5, 'rgba(255,110,40,0.24)');
    glow.addColorStop(1, 'rgba(255,90,40,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, scale * 0.9 * big, 0, Math.PI * 2);
    ctx.fill();
    const tongues = heat >= 5 ? 7 : 4;
    for (let i = 0; i < tongues; i += 1) {
      const a = (i / tongues) * Math.PI * 2 + this.time * 1.7;
      const bx = cx + Math.cos(a) * scale * 0.3 * big;
      const by = cy + Math.sin(a) * scale * 0.16 * big;
      const h = scale * (0.3 + 0.1 * Math.sin(this.time * 9 + i)) * big;
      const w = scale * 0.12 * big;
      folded(ctx, [
        [bx - w, by],
        [bx - w * 0.4, by - h * 0.5],
        [bx + Math.sin(this.time * 8 + i) * w * 0.5, by - h],
        [bx + w * 0.6, by - h * 0.4],
        [bx + w, by],
      ], i % 3 === 0 ? '#ffd27a' : i % 3 === 1 ? '#f2813c' : ACCENT, null);
    }
    ctx.textAlign = 'center';
    const tagSize = Math.max(10, Math.round(scale * 0.1));
    ctx.font = `800 ${tagSize}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    const tag = heat >= 5 ? 'BLAZING ×5' : `ON FIRE ×${heat}`;
    const tw = ctx.measureText(tag).width;
    // The label sits above the name tag, on its own dark plate, or the tag
    // swallows it.
    ctx.beginPath();
    ctx.roundRect(p.x - tw / 2 - 8, p.y - scale * 2.66, tw + 16, tagSize + 8, (tagSize + 8) / 2);
    ctx.fillStyle = 'rgba(24,26,34,0.78)';
    ctx.fill();
    ctx.fillStyle = heat >= 5 ? '#ffd27a' : ACCENT;
    ctx.fillText(tag, p.x, p.y - scale * 2.46);
    ctx.restore();
  }

  /**
   * The near touchline. On a tall window the court cannot fill the frame without
   * cropping the sidelines, so the leftover band is a broadcast hoarding rather
   * than a slab of empty paper.
   */
  drawForeground() {
    const { ctx, w, h } = this;
    const edge = this.project(0, 0, -COURT.length - 4);
    const nearTop = edge ? edge.y + 4 : h * 0.9;
    const top = Math.min(Math.max(h * 0.7, nearTop), h * 0.79);
    if (top >= h - 2) return;

    const g = ctx.createLinearGradient(0, top, 0, h);
    g.addColorStop(0, '#2c2038');
    g.addColorStop(1, '#1a1326');
    ctx.fillStyle = g;
    ctx.fillRect(0, top, w, h - top);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, w, h - top);
    ctx.clip();
    // A paper strip along the top edge, with a fold notch every so often.
    ctx.fillStyle = ACCENT;
    ctx.fillRect(0, top, w, Math.max(3, h * 0.006));
    ctx.fillStyle = 'rgba(248,242,226,0.06)';
    for (let x = -h; x < w + h; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, top + 8);
      ctx.lineTo(x + 26, top + 8);
      ctx.lineTo(x + 8, h);
      ctx.lineTo(x - 18, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(248,242,226,0.22)';
    ctx.font = `800 ${Math.max(12, Math.round(w * 0.032))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('PAPER LEAGUE', w - 16, top + 26);
    ctx.fillStyle = 'rgba(248,242,226,0.4)';
    ctx.font = `700 ${Math.max(9, Math.round(w * 0.018))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(this.arena.name.toUpperCase(), w - 16, top + 26 + Math.max(14, w * 0.028));
    ctx.restore();
  }

  /**
   * The pickups are low crease hoops with a paper tag: aim the return through
   * one and it folds into your tray. They are drawn on the ground plane so the
   * bounce and the collection read as the same event.
   */
  drawTokens(opacity = 1) {
    const { ctx } = this;
    for (const token of this.match.tokens) {
      if (token.taken) continue;
      const p = this.project(token.x, 0, token.z);
      const tag = this.project(token.x, 1.55, token.z);
      if (!p) continue;
      const power = POWERUPS[token.reward] || { color: ACCENT, short: '?' };
      const pulse = 0.78 + Math.sin(this.time * 3.2 + token.id * 1.7) * 0.12 + this.tokenPulse * 0.35;
      const r = Math.max(8, p.s * 0.3);

      ctx.save();
      // A ring lying on the court.
      ctx.translate(p.x, p.y);
      ctx.scale(1, 0.34);
      ctx.globalAlpha *= 0.85 * opacity;
      ctx.beginPath();
      ctx.arc(0, 0, r * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = power.color;
      ctx.lineWidth = Math.max(2.5, r * 0.12);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * pulse * 0.6, 0, Math.PI * 2);
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = 'rgba(253,246,231,0.85)';
      ctx.lineWidth = Math.max(1.2, r * 0.05);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // A small column of chevrons, so it is findable above the court.
      ctx.save();
      ctx.globalAlpha *= 0.75 * opacity;
      for (let i = 1; i <= 3; i += 1) {
        const q = this.project(token.x, (i / 4) * 1.35, token.z);
        if (!q) continue;
        const size = Math.max(3, q.s * 0.05) * (0.7 + i * 0.1);
        ctx.beginPath();
        ctx.moveTo(q.x - size, q.y + size * 0.6);
        ctx.lineTo(q.x, q.y - size * 0.5);
        ctx.lineTo(q.x + size, q.y + size * 0.6);
        ctx.strokeStyle = power.color;
        ctx.lineWidth = Math.max(1.4, size * 0.32);
        ctx.stroke();
      }
      ctx.restore();

      // The tag names the reward.
      if (tag) {
        const s = Math.max(9, tag.s * 0.05);
        ctx.save();
        ctx.globalAlpha *= opacity;
        ctx.translate(tag.x, tag.y);
        ctx.beginPath();
        ctx.roundRect(-s * 1.6, -s * 1.1, s * 3.2, s * 1.7, s * 0.35);
        ctx.fillStyle = 'rgba(253,246,231,0.95)';
        ctx.fill();
        ctx.strokeStyle = power.color;
        ctx.lineWidth = Math.max(1.4, s * 0.14);
        ctx.stroke();
        ctx.fillStyle = power.color;
        ctx.font = `800 ${Math.round(s * 1.05)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(power.short, 0, s * 0.42);
        ctx.restore();
      }
    }
  }

  /** Contact shockwaves and pace streaks: the court reacting to the hit. */
  drawImpactFx() {
    const { ctx, w, h } = this;
    if (!this.impactRings.length && this.speedLines <= 0.01) return;
    const latest = this.impactRings[this.impactRings.length - 1];
    ctx.save();
    for (const ring of this.impactRings) {
      const p = 1 - ring.life / ring.max;
      const r = 9 + p * (38 + ring.pace * 54);
      ctx.globalAlpha = Math.max(0, 1 - p) * 0.8;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(1.5, 4 * (1 - p));
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, r, r * 0.42, Math.sin(this.time * 2) * 0.12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, r * 0.55, r * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (Number.isFinite(ring.crease)) {
        ctx.save();
        ctx.translate(ring.x, ring.y);
        ctx.rotate(ring.crease);
        ctx.globalAlpha *= 0.62;
        const length = r * (0.56 + ring.pace * 0.27);
        const depth = r * 0.13;
        folded(ctx, [[-length, 0], [0, -depth], [length, 0], [0, depth]], 'rgba(41,31,42,0.35)', null);
        folded(ctx, [[-length, 0], [0, -depth], [length, 0], [0, -depth * 0.18]], PAPER, null);
        ctx.restore();
      }
    }
    if (latest && this.speedLines > 0.01) {
      const cx = latest.x;
      const cy = latest.y;
      ctx.globalAlpha = this.speedLines * 0.5;
      ctx.strokeStyle = PAPER;
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2 + this.time * 3;
        const inner = 16 + this.speedLines * 18;
        const outer = inner + 50 + this.speedLines * 90;
        ctx.lineWidth = i % 3 ? 1.2 : 2.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner * 0.55);
        ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer * 0.55);
        ctx.stroke();
      }
    }
    ctx.restore();
    if (this.serveFlash > 0) {
      const g = ctx.createRadialGradient(w / 2, h * 0.5, 0, w / 2, h * 0.5, Math.max(w, h) * 0.6);
      g.addColorStop(0, `rgba(255,201,77,${this.serveFlash * 0.14})`);
      g.addColorStop(1, 'rgba(255,201,77,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  }

  drawBall() {
    const { ctx } = this;
    const b = this.match.ball;

    // Trail: one tapered ribbon, brightest at the ball, so a fast shot draws a
    // line instead of a dotted queue of triangles.
    const ribbon = [];
    for (const t of this.trail) {
      const q = this.project(t.x, t.y, t.z);
      if (q) ribbon.push(q);
    }
    const hot = (b.fire || 0) >= 3;
    if (ribbon.length > 1) {
      ctx.lineCap = 'round';
      for (let i = 1; i < ribbon.length; i += 1) {
        const k = i / ribbon.length;
        ctx.beginPath();
        ctx.moveTo(ribbon[i - 1].x, ribbon[i - 1].y);
        ctx.lineTo(ribbon[i].x, ribbon[i].y);
        ctx.strokeStyle = hot
          ? `rgba(255,${Math.round(140 + k * 80)},60,${0.55 * k})`
          : `rgba(253,252,246,${0.5 * k})`;
        ctx.lineWidth = Math.max(1.4, (ribbon[i].s || 40) * 0.052 * k * (hot ? 1.5 : 1));
        ctx.stroke();
      }
    }

    const shadow = this.project(b.x, 0, b.z);
    if (shadow) {
      const lift = Math.max(0.2, 1 - b.y / 4);
      ctx.beginPath();
      ctx.ellipse(shadow.x, shadow.y, shadow.s * 0.06 * lift, shadow.s * 0.02 * lift, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(60,58,48,${0.05 + 0.12 * (1 - lift)})`;
      ctx.fill();
    }

    let p = this.project(b.x, b.y, b.z);
    if (!p || !b.live) return;
    const off = this.hitHandoff;
    if (off && this.time - off.at < HIT_HANDOFF_SECONDS) {
      const k = 1 - Math.pow(1 - clamp((this.time - off.at) / HIT_HANDOFF_SECONDS, 0, 1), 3);
      p = { x: off.x + (p.x - off.x) * k, y: off.y + (p.y - off.y) * k, s: p.s };
    }
    // The ball flattens for a moment on contact, then springs back.
    const squash = 1 + this.ballSquash * 0.35;
    const r = Math.max(5, p.s * 0.058);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(squash, 1 / squash);
    ctx.translate(-p.x, -p.y);
    const sides = 6;
    const pts = [];
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2 + this.time * 2.2 - Math.PI / 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }

    // A folded ball: a faceted paper hexagon with one shaded half.
    const hex = (x, y) => [x + pts[0][0], y + pts[0][1]];
    ctx.beginPath();
    ctx.moveTo(hex(p.x, p.y)[0], hex(p.x, p.y)[1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(p.x + x, p.y + y);
    ctx.closePath();
    ctx.fillStyle = '#fdfcf6';
    ctx.fill();
    for (let i = 1; i < sides; i += 2) {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + pts[i][0], p.y + pts[i][1]);
      ctx.lineTo(p.x + pts[(i + 1) % sides][0], p.y + pts[(i + 1) % sides][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(35,39,51,0.08)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(hex(p.x, p.y)[0], hex(p.x, p.y)[1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(p.x + x, p.y + y);
    ctx.closePath();
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1, r * 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x - r * 0.24, p.y - r * 0.26, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fill();
    ctx.restore();
  }

  drawHud() {
    const { ctx, w, h } = this;
    const m = this.match;
    const [p1, p2] = m.scoreLines();
    const pad = clamp(w * 0.014, 12, 22);
    // Portrait phones can't fit two cards and a rally pill on one line, so the
    // cards split the width and the pill drops beneath them.
    const narrow = w < 760;
    const cardW = narrow ? (w - pad * 2 - 10) / 2 : clamp(w * 0.2, 146, 214);
    const cardH = narrow ? 62 : 70;
    const ink = INK;

    // One shape for every panel, with the top corners folded in.
    const card = (x, y, cw, ch) => {
      const cut = 13;
      ctx.beginPath();
      ctx.moveTo(x + cut, y);
      ctx.lineTo(x + cw, y);
      ctx.lineTo(x + cw, y + ch - cut);
      ctx.lineTo(x + cw - cut, y + ch);
      ctx.lineTo(x, y + ch);
      ctx.lineTo(x, y + cut);
      ctx.closePath();
      ctx.fillStyle = 'rgba(253,246,231,0.95)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(35,39,51,0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    const scoreCard = (x, label, score, games, color, align) => {
      card(x, pad, cardW, cardH);
      const left = align === 'left';
      ctx.textAlign = left ? 'left' : 'right';
      const tx = left ? x + 16 : x + cardW - 16;
      ctx.fillStyle = color;
      ctx.font = `800 ${Math.round(cardH * 0.2)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillText(label, tx, pad + 22);
      ctx.fillStyle = ink;
      ctx.font = `800 ${Math.round(cardH * 0.52)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillText(score, tx, pad + cardH - 14);
      ctx.textAlign = left ? 'right' : 'left';
      ctx.fillStyle = 'rgba(35,39,51,0.55)';
      ctx.font = `700 ${Math.round(cardH * 0.17)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillText(`${games} ${games === 1 ? 'game' : 'games'}`, left ? x + cardW - 14 : x + 14, pad + 22);
    };

    // Score sits top-left, the state of the point top-centre, the way out top
    // right: the same three corners the reference arcade uses everywhere.
    scoreCard(pad, 'YOUR TEAM · 2v2', p1, m.games[0], ACCENT, 'left');
    scoreCard(w - pad - cardW, 'RIVALS · 2v2', p2, m.games[1], '#3d5a9b', 'right');

    // Rally counter, with the hand and input source as small chips.
    const pillW = clamp(w * 0.19, 172, 250);
    const pillH = 44;
    const px = w / 2 - pillW / 2;
    const py = narrow ? pad + cardH + 8 : pad;
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 14);
    ctx.fillStyle = 'rgba(35,39,51,0.86)';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(253,246,231,0.62)';
    ctx.font = `700 11px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('RALLY', px + 14, py + 17);
    ctx.fillStyle = '#fdf6e7';
    ctx.font = `800 20px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(String(m.rally), px + 14, py + 37);

    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(253,246,231,0.62)';
    ctx.font = `700 11px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(this.phoneReady() ? 'PHONE' : 'KEYS', px + pillW - 14, py + 17);
    ctx.fillStyle = '#fdf6e7';
    ctx.font = `800 15px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(m.player.hand === 'left' ? 'LEFT' : 'RIGHT', px + pillW - 14, py + 37);

    // Pause: the third corner. Clickable, and labelled with the key that also
    // does it.
    const pb = narrow ? 34 : 40;
    const bx = w - pad - pb;
    const by = narrow ? py + pillH + 8 : pad + cardH + 12;
    this.pauseRect = { x: bx, y: by, w: pb, h: pb };
    ctx.beginPath();
    ctx.roundRect(bx, by, pb, pb, 12);
    ctx.fillStyle = 'rgba(253,246,231,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.7)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.fillRect(bx + 13, by + 12, 4, 16);
    ctx.fillRect(bx + 23, by + 12, 4, 16);
    ctx.fillStyle = 'rgba(253,246,231,0.7)';
    ctx.font = `700 10px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText('P', bx + pb, by + pb + 12);

    // Shot chips: what is armed, and the tray of pickups waiting to be spent.
    const armed = this.shotArmed || (this.chip ? 'slice' : 'flat');
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(253,246,231,0.55)';
    ctx.font = `700 10px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('SHOT', w / 2, py + pillH + 17);
    ctx.fillStyle = ACCENT;
    ctx.font = `800 13px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(SHOTS[armed]?.label.toUpperCase() || 'DRIVE', w / 2, py + pillH + 33);

    const tray = this.match.tray[0];
    const chipW = 46;
    const chipH = 26;
    const trayY = h - pad - 66;
    for (let i = 0; i < 3; i += 1) {
      const x = pad + i * (chipW + 6);
      const id = tray[i];
      ctx.beginPath();
      ctx.roundRect(x, trayY, chipW, chipH, 8);
      ctx.fillStyle = id ? POWERUPS[id].color : 'rgba(35,39,51,0.4)';
      ctx.globalAlpha = id ? 0.95 : 0.6;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = id ? '#fdf6e7' : 'rgba(253,246,231,0.55)';
      ctx.font = `800 11px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(id ? POWERUPS[id].short : '—', x + chipW / 2, trayY + 18);
    }
    if (tray.length) {
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(253,246,231,0.75)';
      ctx.font = `700 10px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillText('E · USE', pad, trayY - 7);
    }

    // Heat: the consecutive-return streak that puts a racket on fire.
    const hero = m.seats?.[0];
    if (hero) {
      const pips = 5;
      const pw2 = 15;
      const gap2 = 5;
      const totalW = pips * pw2 + (pips - 1) * gap2;
      const hx = w / 2 - totalW / 2;
      const hy = h - pad - 44;
      ctx.beginPath();
      ctx.roundRect(hx - 10, hy - 18, totalW + 20, 30, 15);
      ctx.fillStyle = 'rgba(35,39,51,0.55)';
      ctx.fill();
      for (let i = 0; i < pips; i += 1) {
        const lit = i < (hero.streak || 0);
        ctx.beginPath();
        ctx.roundRect(hx + i * (pw2 + gap2), hy - 9, pw2, 12, 6);
        ctx.fillStyle = lit ? (i < 3 ? ACCENT : GOLD) : 'rgba(253,246,231,0.18)';
        ctx.fill();
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = hero.streak >= 3 ? '#ffd27a' : 'rgba(253,246,231,0.7)';
      ctx.font = `800 11px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillText(
        hero.streak >= 5 ? 'BLAZING ×5 · BANANA BALL' : hero.streak >= 3 ? `ON FIRE ×${hero.streak}` : 'HEAT · RETURN THE BALL',
        w / 2, hy - 24,
      );
    }

    // Controls fade out once you have had a chance to read them.
    const hint = clamp(1 - this.time / 9, 0, 1);
    if (hint > 0.01) {
      ctx.save();
      ctx.globalAlpha = hint * 0.92;
      ctx.font = `700 12px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = 'left';
      const hintText = '← → tilt    SPACE swing    1–8 shot    E powerup    T hand';
      const hw = ctx.measureText(hintText).width + 22;
      ctx.beginPath();
      ctx.roundRect(pad, h - pad - 30, hw, 26, 10);
      ctx.fillStyle = 'rgba(35,39,51,0.72)';
      ctx.fill();
      ctx.fillStyle = 'rgba(253,246,231,0.95)';
      ctx.fillText(hintText, pad + 11, h - pad - 12);
      ctx.restore();
    }
  }

  drawGrade() {
    if (!this.grade) return;
    const age = this.time - this.grade.at;
    // A speed-gun line needs long enough to actually be read, not just seen.
    if (age > 1.7) return;
    const { ctx, w, h } = this;
    const pop = easeOutBack(clamp(age / 0.16, 0, 1));
    const alpha = Math.max(0, 1 - Math.max(0, age - 0.85) / 0.85);
    const y = h * 0.54 - age * 18;
    const perfect = this.grade.perfect;
    const maxW = w * 0.84;
    let titleSize = Math.round(w * 0.027);
    const titleFont = (size) => `800 ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(w / 2, y);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.font = titleFont(titleSize);
    while (titleSize > 11 && ctx.measureText(this.grade.text).width > maxW) {
      titleSize -= 1;
      ctx.font = titleFont(titleSize);
    }
    let subSize = Math.round(w * 0.021);
    const subFont = (size) => `700 ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    if (this.grade.sub) {
      ctx.font = subFont(subSize);
      while (subSize > 9 && ctx.measureText(this.grade.sub).width > maxW) {
        subSize -= 1;
        ctx.font = subFont(subSize);
      }
    }
    ctx.font = titleFont(titleSize);
    const titleW = ctx.measureText(this.grade.text).width;
    ctx.font = subFont(subSize);
    const subW = this.grade.sub ? ctx.measureText(this.grade.sub).width : 0;
    const plateW = Math.min(maxW + 22, Math.max(titleW, subW) + 22);
    const plateH = titleSize * 1.05 + (this.grade.sub ? subSize * 1.6 : 0) + 16;
    ctx.fillStyle = 'rgba(20,12,32,0.42)';
    ctx.beginPath();
    ctx.roundRect(-plateW / 2, -titleSize * 0.95 - 5, plateW, plateH, 10);
    ctx.fill();
    ctx.font = titleFont(titleSize);
    ctx.strokeStyle = 'rgba(20,12,32,0.4)';
    ctx.lineWidth = 5;
    ctx.strokeText(this.grade.text, 0, 0);
    ctx.fillStyle = perfect ? ACCENT : '#fdf6e7';
    ctx.fillText(this.grade.text, 0, 0);
    if (this.grade.sub) {
      ctx.font = subFont(subSize);
      ctx.fillStyle = 'rgba(253,246,231,0.82)';
      ctx.fillText(this.grade.sub, 0, Math.round(titleSize * 0.95 + subSize * 0.3));
    }

    if (perfect) {
      // Perfect shots get a fan of paper rays behind the word.
      ctx.globalAlpha = alpha * 0.5;
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 3;
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2 + age * 2;
        const r0 = w * 0.05;
        const r1 = r0 + 14 * pop;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.stroke();
      }
    }
    ctx.restore();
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

export function avatarColors(avatar) {
  return paletteOf(avatar?.palette ?? 0);
}
