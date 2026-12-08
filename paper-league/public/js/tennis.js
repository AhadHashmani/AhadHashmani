/**
 * Tennis on the big screen.
 *
 * The rules live in /shared/tennis.js and know nothing about pixels; this file
 * owns the cameras, the paper, the input and the noise. Doubles is the main
 * mode: every human at the screen gets a view from behind their own player
 * (split 1 / 2 / 2×2), each a small pinhole camera, so everything drawn in
 * metres lands in the right place in any tile. A far-side view is the same
 * camera turned round to look back down the court.
 */
import {
  TennisMatch, COURT, SHOTS, SHOT_ORDER, POWERUPS, DOUBLES, viewLayout, seatTeam,
} from '/shared/tennis.js';
import { MotionReader, strokeFromSwing, shotFromGesture } from '/shared/motion.js';
import { drawAvatar, idlePose, swingPose, actionPose, paletteOf } from './avatar.js';

/** How long a struck ball's drawing blends from the strings onto its flight. */
const HIT_HANDOFF_SECONDS = 0.12;
import { glow } from './paper.js';
import { Camera, Clock, Debris, Floaters, Sfx, clamp, easeOutBack, rand } from './juice.js';
import { FoldFx } from './fold/fx.js';
import { PaperGrade } from './fold/forge.js';
import { createFlock, updateFlock, drawFlock } from './fold/birds.js';

// Per-role framing, solved numerically for a 16:9 tile: the player's feet sit
// at ~80% of the height and the far baseline at ~20%, with the doubles
// sidelines near the edges. `focal` is in tile heights; a narrow tile is
// fitted by width instead so the court does not shrink to a strip.
const FRAMING = {
  back: { h: 6.5, behind: 8, pitch: 0.428, focal: 1.155, fitW: 1.3 },
  net: { h: 6, behind: 8, pitch: 0.426, focal: 1.35, fitW: 1.45 },
};
const NEAR_CLIP = 0.5;

const INK = '#232733';
const PAPER = '#f8f2e2';
const ACCENT = '#e4572e';
const GOLD = '#ffc94d';
const TEAM_COLORS = [ACCENT, '#3d5a9b'];
// Optic yellow with an ink rim: the one thing on the court nothing else is.
const BALL_FILL = '#f4f046';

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

/**
 * A pinhole camera behind one seat. `cam.x` follows the player in the view's
 * own frame; `flip` turns the camera round for a far-side seat (x and z both
 * negate: a rotation, so a right-hander still holds the racket on the right).
 * The returned projector gives tile-local pixels plus `d`, the camera depth,
 * and `project.depth` lets polygons be clipped before they cross the lens.
 */
function makeProjector(w, h, cam) {
  const f = cam.focal;
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const s = cam.flip ? -1 : 1;
  const cy = h * (cam.cy ?? 0.5);
  const project = (x, y, z) => {
    const vx = x * s - cam.x;
    const dz = z * s - cam.z;
    const dy = y - cam.h;
    const z2 = -dy * sp + dz * cp;
    if (z2 < NEAR_CLIP) return null;
    const y2 = dy * cp + dz * sp;
    return { x: w / 2 + vx * f / z2, y: cy - y2 * f / z2, s: f / z2, d: z2 };
  };
  project.depth = (x, y, z) => -(y - cam.h) * sp + (z * s - cam.z) * cp;
  project.flip = s;
  return project;
}

/** The camera for one seat's tile: behind them, following them across. */
function seatCamera(seat, rect, followX) {
  const frame = FRAMING[seat?.role === 'net' ? 'net' : 'back'];
  const depth = DOUBLES[seat?.role === 'net' ? 'net' : 'back'].depth;
  return {
    x: followX,
    h: frame.h,
    z: -(depth + frame.behind),
    pitch: frame.pitch,
    focal: Math.min(rect.h * frame.focal, rect.w * frame.fitW),
    flip: seatTeam(seat?.slot ?? 0) === 1,
    cy: 0.5,
  };
}

export class TennisGame {
  constructor({ canvas, socket, room, avatar, rival, players = null, onEnd }) {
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
    // Seats held by a phone (the roster says so, or a packet arrived): only
    // these can drop out and be covered by a bot.
    this.seenSlots = new Set(this.players.filter((p) => p?.human && p.phone).map((p) => p.slot));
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
    this.project = makeProjector(1280, 720, seatCamera(null, { w: 1280, h: 720 }, 0));
    // Split screen: one view per human seat, each with its own following camera.
    this.views = [];
    this.layout = null;
    this.viewCams = new Map();
    this.marks = [];            // bounce marks, in metres, drawn in every view
    this.present = null;        // phone slots the relay says are connected
    this.localAt = -1e9;        // last keyboard / mouse input, for seat 0
    this.notes = new Map();     // per-seat tile notes ("RECONNECTING")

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
      minX: -(COURT.doublesHalf + 6.5),
      maxX: COURT.doublesHalf + 6.5,
      minZ: -(COURT.length + 2),
      maxZ: COURT.length + 2,
      cell: 1.35,
      seed: 17,
      speed: 2.2,
      blocked: (x, z) => Math.abs(x) < COURT.doublesHalf + 1.4 && Math.abs(z) < COURT.length - 1.2,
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
    this.speedLines = 0;
    this.netRipple = 0;
    this.serveFlash = 0;
    this.serveAnim = 0;
    this.serveAt = -9;
    this.serveBy = null;
    this.lastPace = null;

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
    if (!this.readers.has(slot)) this.readers.set(slot, new MotionReader());
    return this.readers.get(slot);
  }

  bind() {
    this.onKeyDown = (e) => {
      if (e.repeat) return;
      this.localAt = performance.now();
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
      if (e.target === this.canvas) this.localAt = performance.now();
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
      this.seenSlots.add(slot);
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
      reader.lastAim = aim;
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
      this.seenSlots.add(slot);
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

    // The relay tells the screen which phone slots are connected: a seat whose
    // phone drops is covered by a bot until the phone is back.
    this.onPresence = (payload) => {
      this.present = new Set((payload?.phones || []).map((p) => p.slot).filter(Number.isInteger));
    };

    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);
    this.socket?.on('presence', this.onPresence);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(320, Math.round(rect.width));
    this.h = Math.max(240, Math.round(rect.height));
    this.W = this.w;
    this.H = this.h;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layoutViews();
  }

  /* ── views ─────────────────────────────────────────────────────────────── */

  /** Seats a person is playing from this screen (a dropped phone keeps its tile). */
  humanSlots() {
    const seats = this.match.seats || [];
    const slots = seats.filter((s) => s.human).map((s) => s.slot);
    return slots.length ? slots : [0];
  }

  /**
   * Lay the tiles out and aim each tile's camera at its seat. Cameras follow
   * the player across the court on a soft spring so the court does not swing.
   */
  layoutViews(dt = 0) {
    const W = this.W || this.w;
    const H = this.H || this.h;
    const layout = viewLayout(this.humanSlots(), W, H);
    this.layout = layout;
    const split = layout.views.length > 1;
    this.views = layout.views.map((v) => {
      const seat = this.match.seatOf(v.slot);
      const rect = { x: Math.round(v.x), y: Math.round(v.y), w: Math.round(v.w), h: Math.round(v.h) };
      const sx = v.flip ? -1 : 1;
      const want = clamp(seat.x * sx * (split ? 0.55 : 0.42), -3.4, 3.4);
      const prev = this.viewCams.get(v.slot);
      const followX = prev === undefined || !dt ? want : prev + (want - prev) * Math.min(1, dt * 3.2);
      this.viewCams.set(v.slot, followX);
      const cam = seatCamera(seat, rect, followX);
      return {
        ...v, rect, seat, cam, sx,
        project: makeProjector(rect.w, rect.h, cam),
        faces: this.views?.find((o) => o.slot === v.slot)?.faces || new Map(),
        handoff: this.views?.find((o) => o.slot === v.slot)?.handoff || null,
      };
    });
    this.scoreRect = layout.score;
    if (this.views[0]) this.project = this.views[0].project;
  }

  /** A world point in every view, in canvas pixels (for bursts, rings and text). */
  viewPoints(x, y, z) {
    const out = [];
    for (const v of this.views) {
      const p = v.project(x, y, z);
      if (p) out.push({ x: p.x + v.rect.x, y: p.y + v.rect.y, s: p.s, view: v });
    }
    return out;
  }

  /** The middle of each view (or of the views of one team), in canvas pixels. */
  viewCentres(team = null, fy = 0.4) {
    return this.views
      .filter((v) => team === null || v.team === team)
      .map((v) => ({ x: v.rect.x + v.rect.w / 2, y: v.rect.y + v.rect.h * fy, view: v }));
  }

  /** A view-space z (+ = away from the camera) as a world z for the view being drawn. */
  vz(z) {
    return (this.view?.sx ?? 1) * z;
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
    const power = this.match.usePowerup(slot < 2 ? 0 : 1);
    if (!power) return false;
    this.sfx.chime([520, 780], { dur: 0.14, vol: 0.1 });
    this.floaters.add(this.w / 2, this.h * 0.58, power.label.toUpperCase(), { color: power.color, size: 22, life: 1.1 });
    return true;
  }

  swing(power, { stroke = null, kind = null, slot = 0 } = {}) {
    if (this.ended) return;
    this.unlockAudio();
    const reader = this.readerFor(slot);
    const tilt = this.phoneLive(slot) ? reader.tilt : (slot === 0 ? this.currentTilt() : this.match.seatOf(slot).tilt);
    const seat = this.match.seatOf(slot);
    const armed = slot === 0 ? this.shotArmed : this.shotArmedBySlot.get(slot);
    const chip = slot === 0 ? this.chip : seat.chip;
    const shot = kind || armed || (chip ? 'slice' : 'flat');
    // Depth aim (nose up = deeper) is the same from either end of the court.
    const aim = this.phoneLive(slot) ? reader.lastAim?.y : (slot === 0 ? this.lastAim?.y : 0);
    this.match.swing({
      tilt,
      power: power ?? Math.max(0.6, Math.abs(tilt) * 0.35 + 0.6),
      kind: shot,
      stroke,
      aim: aim || 0,
      slot,
    });
    seat.swingAnim = 0.42;
    seat.drawSide = stroke === 'backhand' ? -1 : 1;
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
    return performance.now() - (this.lastPacketBySlot?.get(slot) ?? -1e9) < 900;
  }

  /**
   * A human seat whose phone has gone (left the room, or silent for a few
   * seconds) is played by a bot until the phone is back. Seat 0 on the
   * keyboard never had a phone, so it never hands over.
   */
  updateAuto() {
    const now = performance.now();
    for (const seat of this.match.seats || []) {
      if (!seat.human) continue;
      const last = this.lastPacketBySlot.get(seat.slot);
      const seen = this.seenSlots?.has(seat.slot);
      // Left the room (the relay says so), or a motion stream that stopped
      // (a locked phone). A buttons-only phone is judged by presence alone.
      const gone = Boolean(seen && this.present && !this.present.has(seat.slot));
      const silent = last !== undefined && now - last > 3000;
      const local = seat.slot === 0 && now - this.localAt < 3000;
      const auto = (gone || silent) && !local;
      if (this.match.setAuto(seat.slot, auto)) {
        this.notes.set(seat.slot, { text: auto ? 'PHONE LOST · BOT COVERING' : 'PHONE BACK · YOUR SEAT', at: this.time, sticky: auto });
      }
    }
  }

  /* ── match events ──────────────────────────────────────────────────────── */

  handleEvent(e) {
    const b = this.match.ball;
    // The ball in every view, in canvas pixels: each tile gets its own burst.
    const ats = this.viewPoints(b.x, Math.max(0, b.y), b.z);
    const n = Math.max(1, this.views.length);
    const fewer = (count) => Math.max(1, Math.round(count / Math.sqrt(n)));
    const perfect = e.type === 'hit' && e.grade === 'perfect';

    if (e.type === 'hit') {
      // The struck ball is drawn leaving the hitter's strings and eases onto
      // its real flight; the match's ball, timing and scoring are untouched.
      for (const v of this.views) {
        const face = v.faces?.get(e.seat) || v.faces?.get(e.by === 0 ? 'near' : 'far');
        v.handoff = face && this.time - face.time < 0.1 ? { x: face.x, y: face.y, at: this.time } : null;
      }
      const grade = perfect ? 'PERFECT' : 'GOOD';
      const stroke = e.volley ? 'VOLLEY' : e.stroke === 'backhand' ? 'BACKHAND' : 'FOREHAND';
      const shot = SHOTS[e.kind]?.label.toUpperCase() || 'DRIVE';
      const who = e.name ? `${compactName(e.name)} · ` : '';
      const mph = e.speedMph ?? Math.round((e.speedKmh || 0) / 1.609);
      this.lastPace = { mph, kmh: e.speedKmh || Math.round(mph * 1.609), kind: e.kind, at: this.time };
      this.grade = { text: `${who}${stroke} · ${shot}`, sub: `${grade}${e.late ? ' · LATE' : ''} · ${mph} MPH · ${e.speedKmh || 0} KM/H${e.assist ? ' · ASSIST' : ''}`, at: this.time, side: e.early ? 'early' : '', perfect };
      const heat = e.streak || 0;
      if (heat >= 3) {
        const tag = heat >= 5 ? 'BLAZING' : 'ON FIRE';
        for (const c of this.viewCentres(e.by ?? null)) {
          this.floaters.add(c.x, c.y, `${tag} ×${heat}`, {
            color: heat >= 5 ? '#ffd27a' : ACCENT, size: clamp(c.view.rect.w * 0.022, 16, 26), life: 1.15,
          });
        }
        this.sound('pin', true);
        this.cam.bump(heat >= 5 ? 0.5 : 0.3);
        if (heat >= 5) this.debris.confetti(this.w, this.h, 40);
      }
      this.sound('hit', perfect);
      this.feedback(perfect ? 'perfect' : 'hit', e.seat ?? 0);
      // Every hitter swings, including the bots: their rackets used to stay
      // still while the ball came back off them.
      const hitter = this.match.seatOf(e.seat ?? 0);
      if (hitter) {
        hitter.swingAnim = 0.42;
        hitter.drawSide = e.stroke === 'backhand' ? -1 : 1;
      }
      this.swingAnim = Math.max(this.swingAnim, 0.18);

      // Impact: a shove to the camera, four frames of frozen time and a spray
      // of the same paper the ball is made of.
      const pace = clamp(((e.speed || 30) - 22) / 24, 0.15, 1);
      this.cam.bump((perfect ? 0.46 : 0.26) + pace * 0.22);
      this.clock.hitstop(perfect ? 0.065 : 0.032 + pace * 0.018);
      if (perfect || pace > 0.65) this.clock.slowmo(0.35, 0.1 + pace * 0.12);
      this.speedLines = Math.max(this.speedLines, pace);
      this.netRipple = 1;
      this.impactRings.push({ wx: b.x, wy: Math.max(0, b.y), wz: b.z, life: 0.52, max: 0.52, color: perfect ? GOLD : ACCENT, pace });
      if (perfect) this.gradeFx.punch({ flash: 0.14, streaks: 0.8, ink: 0.22, registration: 0.55 });
      else this.gradeFx.punch({ flash: 0.05, streaks: pace * 0.45, ink: 0.08 });
      for (const at of ats) {
        // A perfect strike folds the air: a crease boom with ink and stars.
        // A normal hit just kicks up paper dust, so perfect still reads as
        // the louder moment.
        if (perfect) {
          this.fold.burst('creaseBoom', at.x, at.y, { scale: 1.15 / Math.sqrt(n), amount: 1.15 / n });
          this.fold.burst('tornEdge', at.x, at.y, { scale: 0.9 / Math.sqrt(n), amount: 0.7 / n });
        } else {
          this.fold.burst('dust', at.x, at.y, { scale: (0.9 + pace * 0.5) / Math.sqrt(n), amount: 0.8 / n });
        }
        this.debris.burst(at.x, at.y, {
          count: fewer(perfect ? 20 : 9 + Math.round(pace * 10)),
          speed: ((perfect ? 300 : 190) + pace * 120) / Math.sqrt(n),
          colors: ['#fdfcf6', '#f8f2e2', ACCENT, GOLD],
          size: [2, 5.5],
          gravity: 260,
        });
        this.debris.burst(at.x, at.y, { count: 1, speed: 0, colors: ['rgba(228,87,46,0.65)'], size: [10, 10], gravity: 0, life: [0.28, 0.28], shape: 'ring' });
        if (perfect) this.floaters.add(at.x, at.y - 26, 'PERFECT', { color: ACCENT, size: Math.max(14, at.view.rect.w * 0.018) });
      }
      this.ballSquash = 1;
    } else if (e.type === 'yield') {
      // Two partners went for the same ball; the one who made it says so.
      const mine = this.match.seatOf(e.to);
      for (const at of this.viewPoints(mine.x, 2.3, mine.z)) {
        this.floaters.add(at.x, at.y, 'MINE!', { color: TEAM_COLORS[e.by] || ACCENT, size: Math.max(13, at.view.rect.w * 0.016), life: 0.8 });
      }
    } else if (e.type === 'serve') {
      // A serve has no wind-up state in the rules (the ball launches from the
      // point reset), so the figure plays the toss/follow-through beat here,
      // after the launch. The timing still matches the ball leaving the hand.
      this.serveAnim = 0.9;
      this.serveAt = this.time;
      this.serveBy = e.by;
      // The speed gun appears with the serve, not just after a rally hit.
      const mph = e.speedMph ?? Math.round((e.speedKmh || 0) / 1.609);
      this.lastPace = { mph, kmh: e.speedKmh || Math.round(mph * 1.609), kind: 'serve', at: this.time };
      // Team-relative: each tile reads the serve from its own side of the net.
      this.grade = {
        team: e.by,
        text: 'YOUR SERVE', side: 'info',
        alt: 'RIVAL SERVE', altSide: 'lose',
        sub: `${mph} MPH · ${e.speedKmh || 0} KM/H`,
        at: this.time,
        perfect: false,
      };
      this.serveFlash = 1;
      this.netRipple = 0.55;
      this.sound('hit', true);
      this.cam.bump(0.22);
      if (b) {
        this.impactRings.push({ wx: b.x, wy: b.y, wz: b.z, life: 0.4, max: 0.4, color: GOLD, pace: 0.7 });
        for (const p of this.viewPoints(b.x, b.y, b.z)) this.fold.burst('starPop', p.x, p.y, { amount: 1.2 / n, scale: 1.1 / Math.sqrt(n) });
        this.gradeFx.punch({ flash: 0.14, streaks: 0.5 });
      }
    } else if (e.type === 'token') {
      this.tokenPulse = 1;
      this.lastToken = e.token;
      const power = POWERUPS[e.reward];
      this.sound('pin', true);
      this.cam.bump(0.3);
      this.clock.hitstop(0.04);
      for (const at of ats) {
        this.fold.burst('paperFirework', at.x, at.y, { amount: 0.7 / n, scale: 0.85 / Math.sqrt(n) });
        this.debris.burst(at.x, at.y, {
          count: fewer(20), speed: 260 / Math.sqrt(n), colors: [power.color, '#fdfcf6', '#ffd45e'], size: [2.4, 6], gravity: 120,
        });
        this.floaters.add(at.x, at.y - 30, `${power.short} +1`, { color: power.color, size: Math.max(14, at.view.rect.w * 0.019), life: 1.2 });
      }
      this.feedback('slice');
    } else if (e.type === 'powerup') {
      const power = POWERUPS[e.reward] || { label: 'Powerup', color: PAPER };
      this.sound('pin');
      for (const c of this.viewCentres(null, 0.5)) {
        this.floaters.add(c.x, c.y, power.label.toUpperCase(), { color: power.color, size: clamp(c.view.rect.w * 0.02, 15, 24), life: 1.2 });
      }
      this.cam.bump(0.18);
    } else if (e.type === 'bounce') {
      this.sound('bounce');
      this.cam.bump(0.07);
      // A mark on the court where it landed: a clear OUT, and an IN on a ball
      // that found the doubles alley, so the couch sees the call.
      const out = !e.inCourt && e.bounces === 1;
      this.marks.push({ x: e.x, z: e.z, at: this.time, out, alley: Boolean(e.alley && e.inCourt && e.bounces === 1) });
      if (this.marks.length > 6) this.marks.shift();
      for (const at of ats) {
        this.debris.burst(at.x, at.y, {
          count: fewer(6), speed: 90, angle: -Math.PI / 2, spread: 2.4,
          colors: ['#e7d4ad', '#d9c39a', '#f0e0bf'], size: [1.5, 3.5], gravity: 180, life: [0.3, 0.6],
        });
      }
    } else if (e.type === 'auto') {
      const seat = this.match.seatOf(e.seat);
      this.flash(e.on ? `${compactName(seat.name)} · PHONE LOST` : `${compactName(seat.name)} · BACK IN`);
    } else if (e.type === 'point') {
      // Each tile cheers or groans for its own team.
      const humanTeams = new Set(this.views.map((v) => v.team));
      const won = humanTeams.has(e.side);
      this.sound(won ? 'win' : 'lose');
      this.pointSide = e.side;
      this.crowdHype = won ? 1 : 0.45;
      this.pointFlash = 1;
      this.cam.bump(won ? 0.5 : 0.16);
      if (won) {
        this.clock.slowmo(0.35, 0.55);
        for (const c of this.viewCentres(e.side, 0.3)) {
          this.debris.confetti(c.view.rect.w, c.view.rect.h, fewer(80));
          this.fold.burst('confetti', c.x, c.view.rect.y + c.view.rect.h * 0.14, { amount: 1.7 / n, scale: 1.2 / Math.sqrt(n) });
          this.fold.burst('paperFirework', c.x, c.y, { amount: 1.1 / n });
        }
        this.gradeFx.punch({ flash: 0.28, color: '#fff3cf', streaks: 1, ink: 0.34, registration: 0.7 });
      } else {
        this.gradeFx.punch({ flash: 0.08, color: '#e8c6c0', ink: 0.45 });
      }
      const pace = this.lastPace;
      const call = e.reason === 'out' ? ' · OUT' : e.reason === 'net' ? ' · NET' : '';
      this.grade = {
        team: e.side,
        text: `YOUR POINT${call}`, side: 'win',
        alt: `RIVAL POINT${call}`, altSide: 'lose',
        sub: pace ? `LAST BALL ${pace.mph} MPH · ${pace.kmh} KM/H` : undefined,
        at: this.time,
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
    this.marks = this.marks.filter((mark) => this.time - mark.at < 1.8);
    for (const [slot, note] of this.notes) if (!note.sticky && this.time - note.at > 2.6) this.notes.delete(slot);
    this.zoom += (1 + this.pointFlash * 0.04 - this.zoom) * Math.min(1, raw * 7);
    this.debris.update(dt || raw * 0.3);
    this.floaters.update(raw);
    this.fold.update(raw, { floor: this.h * 0.92, width: this.w, height: this.h });
    this.gradeFx.update(raw);
    const avoid = (this.match.seats || []).map((s) => ({ x: s.x, z: s.z, r: 2.4 }));
    updateFlock(this.pigeons, raw, { avoid });
    this.updateAuto();
    this.layoutViews(raw);

    if (!this.ended) {
      // The opening card is a real pause: the first serve is still on the
      // strings when it clears, so its speed reading is current, not a replay
      // from underneath a rally that already started.
      if (this.intro <= 0) {
        if (this.openingEvents) {
          const opening = this.openingEvents;
          this.openingEvents = null;
          const serve = opening.find((e) => e.type === 'serve');
          if (serve) this.handleEvent(serve);
        }
        // Seat 0's keyboard and mouse; phones set their own seats as they arrive.
        if (!this.phoneLive(0)) this.match.setTilt(this.currentTilt(), 0);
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

    this.trail.push({ x: this.match.ball.x, y: this.match.ball.y, z: this.match.ball.z });
    if (this.trail.length > 16) this.trail.shift();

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
      small: `rally ${m.rally}`,
      detail: m.games[0] === m.games[1] ? `games ${m.games[0]}–${m.games[1]}` : `games ${m.games[0]}–${m.games[1]}`,
      progress: clamp(m.rally / 12, 0, 1),
      hand: m.player.hand,
      live: this.phoneLive(),
      shot: this.shotArmed || 'flat',
      tray: [...m.tray[0]],
      tokens: m.stats.tokens,
    };
  }

  /* ── drawing ───────────────────────────────────────────────────────────── */

  draw() {
    const { ctx } = this;
    const W = this.W || this.w;
    const H = this.H || this.h;
    ctx.clearRect(0, 0, W, H);
    const m = this.match;
    // The teammate best placed for the ball in flight, worked out once a frame
    // (the match caches the flight's prediction, so this is cheap).
    const recv = m.ball.live && m.state === 'rally' ? (m.ball.vz > 0 ? 1 : 0) : null;
    this.cueTeam = recv;
    this.cue = recv === null || !m.cueFor ? null : m.cueFor(recv);
    const split = this.views.length > 1;

    for (const view of this.views) this.drawView(view);
    this.enterView(null);

    // Paper bursts and floaters live in canvas pixels, already placed in every
    // tile they belong to.
    this.cam.apply(ctx);
    this.debris.draw(ctx, (p) => p.shape !== 'card');
    this.floaters.draw(ctx);
    this.cam.release(ctx);
    // Confetti belongs to the screen, not the world, so it stays put while the
    // camera settles underneath it.
    this.debris.draw(ctx, (p) => p.shape === 'card');
    // The Foldverse effects sit over the world but under the HUD, then the
    // print-shop grade over the whole frame.
    this.fold.draw(ctx);
    this.gradeFx.draw(ctx, W, H, { source: this.canvas });

    // Words go on after the grade so they stay crisp.
    for (const view of this.views) this.drawViewOverlay(view, split);
    this.enterView(null);
    if (split) this.drawSplitHud();
    else this.drawHud();
    this.drawIntro();

    if (this.paused) {
      ctx.fillStyle = 'rgba(26,16,40,0.42)';
      ctx.fillRect(0, 0, W, H);
    }
  }

  /** Point the drawing helpers at one tile (or back at the whole canvas). */
  enterView(view) {
    this.view = view;
    if (view) {
      this.project = view.project;
      this.w = view.rect.w;
      this.h = view.rect.h;
    } else {
      this.w = this.W || this.w;
      this.h = this.H || this.h;
      if (this.views[0]) this.project = this.views[0].project;
    }
  }

  /** One player's tile: the court as seen from behind them. */
  drawView(view) {
    const { ctx } = this;
    const r = view.rect;
    this.enterView(view);
    const { w, h } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.translate(r.x, r.y);
    this.cam.apply(ctx);
    if (Math.abs(this.zoom - 1) > 0.001) {
      ctx.translate(w / 2, h * 0.56);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-w / 2, -h * 0.56);
    }
    // Where the paper ground ends: the sun and hills sit on that edge.
    const edge = this.project(0, 0, this.vz(COURT.length + 8));
    this.skyLine = edge ? clamp(edge.y, 0, h) : h * 0.36;

    this.drawSky();
    this.drawHills();
    this.drawCourt();
    this.drawPaperWorld();
    this.drawLines();
    this.drawMarks();
    this.drawTokens();
    this.drawForeground();
    drawFlock(ctx, this.pigeons, this.project, this.time);
    this.drawCue();

    // Painter's order by distance from this camera: four players, the net
    // and the ball, so a volley at the net and a lob over it both sort right.
    const depth = this.project.depth;
    const b = this.match.ball;
    const items = (this.match.seats || []).map((seat) => ({ d: depth(seat.x, 0, seat.z), draw: () => this.drawPlayer(seat) }));
    items.push({ d: depth(0, 0, 0), draw: () => this.drawNet() });
    items.push({ d: depth(b.x, 0, b.z) - 0.05, draw: () => { this.drawBall(); this.drawImpactFx(); } });
    items.sort((a, c) => c.d - a.d);
    for (const item of items) item.draw();

    this.cam.release(ctx);
    ctx.restore();
  }

  /** Text for one tile: the call, the player's name plate and any note. */
  drawViewOverlay(view, split) {
    const { ctx } = this;
    const r = view.rect;
    this.enterView(view);
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.translate(r.x, r.y);
    this.drawGrade();
    this.drawTileLabel(view, split);
    ctx.restore();
    if (split) {
      // A clean ink gutter between the tiles.
      ctx.save();
      ctx.strokeStyle = 'rgba(22,16,32,0.92)';
      ctx.lineWidth = 4;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    }
  }

  /**
   * Whose tile this is, in their colour: a name plate in the outer top corner
   * (bottom right on a single view, where the score cards own the top), plus
   * the seat's role, heat and any phone note under it.
   */
  drawTileLabel(view, split) {
    const { ctx, w, h } = this;
    const seat = view.seat;
    const W = this.W || w;
    const color = paletteOf(seat.avatar?.palette ?? (seat.team ? 1 : 0)).accent;
    const left = split && view.rect.x + view.rect.w / 2 < W / 2;
    const pad = clamp(Math.min(w, h) * 0.03, 8, 20);
    const size = Math.round(clamp(Math.min(w * 0.03, h * 0.05), 13, 30));
    const font = (s, weight = 800) => `${weight} ${s}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    const raw = String(seat.name || '').trim();
    const name = (raw.length <= 14 ? raw.toUpperCase() : compactName(raw)) || `PLAYER ${seat.slot + 1}`;
    const role = `P${seat.slot + 1} · ${seat.role === 'net' ? 'NET' : 'BASELINE'}`;
    ctx.save();
    ctx.font = font(size);
    const nameW = ctx.measureText(name).width;
    ctx.font = font(Math.round(size * 0.55), 700);
    const roleW = ctx.measureText(role).width;
    const heatW = size * 2.6;
    const plateW = Math.max(nameW, roleW + heatW + size * 0.5) + size * 1.4;
    const plateH = size * 1.95;
    const x = left ? pad : w - pad - plateW;
    const y = split ? pad : h - pad - plateH - (h > 520 ? 40 : 0);
    ctx.beginPath();
    ctx.roundRect(x, y, plateW, plateH, size * 0.35);
    ctx.fillStyle = 'rgba(253,246,231,0.94)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.8)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(x + 2, y + 2, size * 0.32, plateH - 4);
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = font(size);
    ctx.fillText(name, x + size * 0.6, y + size * 1.02);
    ctx.fillStyle = color;
    ctx.font = font(Math.round(size * 0.55), 700);
    ctx.fillText(role, x + size * 0.6, y + size * 1.68);
    // Heat: the return streak that sets the racket on fire.
    const pipW = size * 0.42;
    for (let i = 0; i < 5; i += 1) {
      const lit = i < (seat.streak || 0);
      ctx.beginPath();
      ctx.roundRect(x + plateW - size * 0.5 - (5 - i) * (pipW + 2), y + size * 1.3, pipW, size * 0.42, 3);
      ctx.fillStyle = lit ? (i < 3 ? ACCENT : GOLD) : 'rgba(35,39,51,0.18)';
      ctx.fill();
    }
    const note = this.notes.get(seat.slot) || (seat.auto ? { text: 'PHONE LOST · BOT COVERING' } : null);
    if (note) {
      ctx.font = font(Math.round(size * 0.6));
      const nw = ctx.measureText(note.text).width + size;
      const nx = left ? x : x + plateW - nw;
      ctx.beginPath();
      ctx.roundRect(nx, y + plateH + 6, nw, size * 1.05, size * 0.3);
      ctx.fillStyle = 'rgba(24,26,34,0.85)';
      ctx.fill();
      ctx.fillStyle = seat.auto ? GOLD : '#bfe8c8';
      ctx.fillText(note.text, nx + size * 0.5, y + plateH + 6 + size * 0.75);
    }
    ctx.restore();
  }

  /**
   * Split screen: one score bug at the top centre (or a whole tile when three
   * people play and the fourth quarter is free), with the pause button by it.
   */
  drawSplitHud() {
    const { ctx } = this;
    const W = this.W || this.w;
    const H = this.H || this.h;
    const m = this.match;
    const [p1, p2] = m.scoreLines();
    const font = (s, weight = 800) => `${weight} ${Math.round(s)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    const short = (s) => {
      const first = compactName(s.name).split(' ')[0];
      return !first || first === 'PLAYER' ? `P${s.slot + 1}` : first;
    };
    const team = (t) => (m.seats || []).filter((s) => s.team === t).map(short).join(' & ');
    const tile = this.scoreRect;
    if (tile) {
      this.drawScoreTile(tile, { p1, p2, team, font });
      return;
    }
    const bw = clamp(W * 0.3, 300, 560);
    const bh = clamp(H * 0.085, 54, 92);
    const bx = W / 2 - bw / 2;
    const by = 0;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(bx, by - 12, bw, bh + 12, 14);
    ctx.fillStyle = 'rgba(253,246,231,0.96)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.9)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    const mid = W / 2;
    // Games in the middle; each side's points and names out to its edge.
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = font(bh * 0.36);
    ctx.fillText(`${m.games[0]} – ${m.games[1]}`, mid, bh * 0.5);
    ctx.fillStyle = 'rgba(35,39,51,0.6)';
    ctx.font = font(bh * 0.17, 700);
    ctx.fillText(`GAMES · RALLY ${m.rally}`, mid, bh * 0.82);
    for (const [t, score] of [[0, p1], [1, p2]]) {
      ctx.textAlign = t === 0 ? 'left' : 'right';
      const edgeX = t === 0 ? bx + bh * 0.3 : bx + bw - bh * 0.3;
      ctx.fillStyle = TEAM_COLORS[t];
      ctx.fillRect(t === 0 ? bx : bx + bw - 8, by, 8, bh);
      ctx.fillStyle = INK;
      ctx.font = font(bh * 0.48);
      ctx.fillText(score, edgeX, bh * 0.56);
      ctx.fillStyle = TEAM_COLORS[t];
      let size = bh * 0.2;
      ctx.font = font(size);
      const name = team(t);
      while (size > 9 && ctx.measureText(name).width > bw * 0.3) { size -= 1; ctx.font = font(size); }
      ctx.fillText(name, edgeX, bh * 0.86);
    }
    ctx.restore();
    this.drawPauseButton(bx + bw + 10, 8, clamp(bh * 0.62, 34, 48));
  }

  /** With three players the free quarter carries the score, big. */
  drawScoreTile(rect, { p1, p2, team, font }) {
    const { ctx } = this;
    const m = this.match;
    const { x, y, w, h } = rect;
    ctx.save();
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#2c2038');
    g.addColorStop(1, '#1a1326');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(x, y, w, Math.max(4, h * 0.012));
    const cx = x + w / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(248,242,226,0.55)';
    ctx.font = font(h * 0.055, 700);
    ctx.fillText('FIRST FOLD · DOUBLES', cx, y + h * 0.13);
    for (const [t, score] of [[0, p1], [1, p2]]) {
      const px = x + w * (t === 0 ? 0.27 : 0.73);
      ctx.fillStyle = TEAM_COLORS[t];
      ctx.beginPath();
      ctx.roundRect(px - w * 0.2, y + h * 0.2, w * 0.4, h * 0.42, 16);
      ctx.fill();
      ctx.fillStyle = '#fdf6e7';
      ctx.font = font(h * 0.2);
      ctx.fillText(score, px, y + h * 0.46);
      ctx.font = font(h * 0.055, 700);
      ctx.fillText(`${m.games[t]} ${m.games[t] === 1 ? 'GAME' : 'GAMES'}`, px, y + h * 0.56);
      ctx.fillStyle = '#fdf6e7';
      let size = h * 0.06;
      ctx.font = font(size);
      const name = team(t);
      while (size > 10 && ctx.measureText(name).width > w * 0.42) { size -= 1; ctx.font = font(size); }
      ctx.fillText(name, px, y + h * 0.71);
      // The team's pickups, waiting to be spent from a phone.
      const tray = m.tray[t] || [];
      for (let i = 0; i < 3; i += 1) {
        const id = tray[i];
        const cw = w * 0.09;
        const chx = px - cw * 1.6 + i * cw * 1.1;
        ctx.beginPath();
        ctx.roundRect(chx, y + h * 0.76, cw, h * 0.07, 6);
        ctx.fillStyle = id ? POWERUPS[id].color : 'rgba(253,246,231,0.14)';
        ctx.fill();
        if (id) {
          ctx.fillStyle = '#fdf6e7';
          ctx.font = font(h * 0.04);
          ctx.fillText(POWERUPS[id].short, chx + cw / 2, y + h * 0.815);
        }
      }
    }
    ctx.fillStyle = 'rgba(248,242,226,0.8)';
    ctx.font = font(h * 0.06);
    ctx.fillText(`RALLY ${m.rally}`, cx, y + h * 0.94);
    ctx.restore();
    this.drawPauseButton(x + w - 52, y + 12, 40);
  }

  drawPauseButton(bx, by, pb) {
    const { ctx } = this;
    this.pauseRect = { x: bx, y: by, w: pb, h: pb };
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(bx, by, pb, pb, 12);
    ctx.fillStyle = 'rgba(253,246,231,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.7)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fillRect(bx + pb * 0.32, by + pb * 0.3, pb * 0.1, pb * 0.4);
    ctx.fillRect(bx + pb * 0.58, by + pb * 0.3, pb * 0.1, pb * 0.4);
    ctx.restore();
  }

  /** The court: grass, a paper surround, teal doubles alleys and the singles box. */
  drawCourt() {
    const L = COURT.length;
    const D = COURT.doublesHalf;
    const S = COURT.half;
    const rect = (x, z) => [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z]];
    this.quad(rect(D + 40, L + 8), '#b6c8a3', null);
    this.quad(rect(D + 2.4, L + 3.4), '#e7d4ad', null);
    // A paper hard court: the teal is the strongest colour in the room, so the
    // white lines, the ball and the athletes read instantly against it. The
    // alleys are a shade lighter so doubles width reads at a glance.
    this.quad(rect(D, L), '#a6d3c4', null);
    this.quad(rect(S, L), '#8fc7b6', null);
  }

  /** Where the ball landed: a scuff, a red OUT, or a white IN in the alley. */
  drawMarks() {
    const { ctx } = this;
    for (const mark of this.marks) {
      const age = this.time - mark.at;
      const p = this.project(mark.x, 0, mark.z);
      if (!p) continue;
      const fade = clamp(1 - age / 1.8, 0, 1);
      const r = Math.max(4, p.s * 0.16);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r, r * 0.34, 0, 0, Math.PI * 2);
      ctx.fillStyle = mark.out ? 'rgba(209,52,43,0.4)' : 'rgba(35,39,51,0.2)';
      ctx.fill();
      if (mark.out || mark.alley) {
        ctx.strokeStyle = mark.out ? '#d1342b' : '#fdfaf2';
        ctx.lineWidth = Math.max(1.5, r * 0.14);
        ctx.stroke();
        const size = clamp(p.s * 0.32, 12, 34);
        ctx.font = `800 ${Math.round(size)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        const text = mark.out ? 'OUT' : 'IN';
        const tw = ctx.measureText(text).width + size * 0.8;
        const ty = p.y - r * 0.4 - size * 0.4 - Math.min(age, 0.5) * 16;
        ctx.beginPath();
        ctx.roundRect(p.x - tw / 2, ty - size * 0.95, tw, size * 1.25, size * 0.3);
        ctx.fillStyle = mark.out ? '#d1342b' : 'rgba(35,39,51,0.85)';
        ctx.fill();
        ctx.fillStyle = '#fdfaf2';
        ctx.fillText(text, p.x, ty);
      }
      ctx.restore();
    }
  }

  /**
   * A soft ring under the teammate best placed to take the ball, in that
   * team's tiles only: the person on the sofa learns "mine" or "leave it"
   * without a word on screen.
   */
  drawCue() {
    const slot = this.cue;
    if (slot === null || slot === undefined || !this.view || this.view.team !== this.cueTeam) return;
    const seat = this.match.seatOf(slot);
    const p = this.project(seat.x, 0, seat.z);
    if (!p || p.d < 2.2) return;
    const { ctx } = this;
    const r = p.s * 0.6;
    const pulse = 0.9 + Math.sin(this.time * 7) * 0.07;
    ctx.save();
    ctx.translate(p.x, p.y + 2);
    ctx.scale(1, 0.32);
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([r * 0.34, r * 0.2]);
    ctx.lineDashOffset = -this.time * r * 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, r * pulse, 0, Math.PI * 2);
    ctx.strokeStyle = '#fffbe2';
    ctx.lineWidth = Math.max(2.5, r * 0.1);
    ctx.stroke();
    ctx.restore();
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
    sky.addColorStop(0, '#9ed6ec');
    sky.addColorStop(0.55, '#cfeaf3');
    sky.addColorStop(1, '#f6f0dd');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.84;
    // The sun sits in whatever sky the tile shows above the far end.
    const cy = Math.min(h * 0.26, (this.skyLine ?? h * 0.36) * 0.5);
    const r = Math.min(w, h, (this.skyLine ?? h) * 1.4) * 0.062;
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
      ctx.fillStyle = i % 2 ? '#f4dcab' : '#f7e9cd';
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
    ctx.fillStyle = '#f9f1d8';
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
    // The ground is the same from both ends (a half turn maps it onto itself),
    // so a far-side tile looks at the same kind of place.
    const trees = [
      [-11.8, 9.4, 1.15], [12.2, 12.6, 1.0], [-12.6, 15.8, 1.3], [11.9, 4.2, 0.9],
      [-5.2, 23.4, 1.4], [6.6, 24.2, 1.2],
    ];
    for (const [x, z, s] of trees) {
      this.drawTree(x, z, s);
      this.drawTree(-x, -z, s);
    }
    this.drawBunting();
    this.drawCrowd();
    this.drawUmpire();
  }

  drawTree(x, z, s = 1) {
    const p = this.project(x, 0, z);
    // Props right under the lens would fill the tile; they are behind the
    // camera's shoulder anyway.
    if (!p || p.d < 5) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.s, -p.s);
    ctx.rotate(Math.sin(this.time * 0.7 + x) * 0.02);
    folded(ctx, [[-0.08 * s, 0], [0.08 * s, 0], [0.06 * s, 0.9 * s], [-0.06 * s, 0.9 * s]], '#c9b18a');
    folded(ctx, [[-0.72 * s, 0.66 * s], [0.72 * s, 0.66 * s], [0, 2.24 * s]], '#cbdcc0');
    folded(ctx, [[-0.56 * s, 1.18 * s], [0.56 * s, 1.18 * s], [0, 2.56 * s]], '#bad0aa');
    folded(ctx, [[-0.38 * s, 1.66 * s], [0.38 * s, 1.66 * s], [0, 2.86 * s]], '#a9c29a');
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
    // Strung across the far end of whichever way this tile looks.
    const z = this.vz(COURT.length + 6.2);
    const a = this.project(-10.5, 6.2, z);
    const b = this.project(10.5, 6.2, z);
    const m = this.project(0, 5.2, z);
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
      // Behind the far baseline of this tile's view.
      const zv = COURT.length + 3.6 + row * 1.6;
      const z = this.vz(zv);
      const back = this.vz(zv + 0.7);
      const benchNear = this.project(-7.6, 0, back);
      const benchFar = this.project(7.6, 0, back);
      const benchTop = this.project(-7.6, 0.55, back);
      if (benchNear && benchFar && benchTop) {
        folded(
          ctx,
          [[benchNear.x, benchNear.y], [benchFar.x, benchFar.y], [benchFar.x, benchTop.y], [benchNear.x, benchTop.y]],
          row === 0 ? '#ded4bc' : '#d0c5aa',
          'rgba(35,39,51,0.2)',
          1,
        );
      }
      const count = row === 0 ? 11 : 9;
      for (let i = 0; i < count; i += 1) {
        const x = (i - (count - 1) / 2) * 1.3;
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
    // Symmetric down the length, so both ends of the court see full stands.
    const end = COURT.length - 3;
    for (const side of [-1, 1]) {
      const baseX = side * (COURT.doublesHalf + 2.4);
      for (let row = 0; row < 3; row += 1) {
        const y = 0.3 + row * 0.42;
        const x0 = baseX + side * row * 0.7;
        const w = 1.15;
        // tread
        this.quad([
          [x0, y, -end], [x0 + side * w, y, -end],
          [x0 + side * w, y, end], [x0, y, end],
        ], row % 2 ? '#e8dcc2' : '#efe5cf', 'rgba(35,39,51,0.18)', 1, true);
        // riser, so the steps read as depth and not paint
        this.quad([
          [x0 + side * w, y - 0.42, -end], [x0 + side * w, y, -end],
          [x0 + side * w, y, end], [x0 + side * w, y - 0.42, end],
        ], '#d9cbae', 'rgba(35,39,51,0.16)', 1, true);

        const count = 15;
        for (let i = 0; i < count; i += 1) {
          const z = -end + 0.7 + i * ((2 * end - 1.4) / (count - 1));
          const x = x0 + side * 0.45;
          this.drawCrane(x, z, 0.42 + ((i * 7 + row * 3) % 5) * 0.035, i * 1.3 + row * 2.1, y + 0.04);
        }
        // A post at each end of the stand, flying a pennant in the crowd colours.
        for (const zEnd of [-end + 0.3, end - 0.3]) {
          const p = this.project(x0, y, zEnd);
          const top = this.project(x0, y + 1.5, zEnd);
          if (!p || !top || p.d < 4) continue;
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
    if (!p || p.d < 4) return;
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
    const p = this.project(-(COURT.doublesHalf + 1.2), 0, 0.8);
    if (!p || p.d < 4) return;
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
    // The hills stand on the far edge of the paper ground.
    const base = (this.skyLine ?? h * 0.36) + 2;
    const hills = [
      [[-0.1, base], [0.16, base - h * 0.1], [0.36, base]],
      [[0.28, base], [0.5, base - h * 0.055], [0.72, base]],
      [[0.64, base], [0.86, base - h * 0.125], [1.08, base]],
    ];
    for (const [i, pts] of hills.entries()) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * w, pts[0][1]);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x * w, y);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? '#c9d6c0' : '#d4dec7';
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

  /**
   * Cut a polygon at the camera's near plane, in metres, before projecting:
   * the ground runs under every camera, and a split tile sits much closer to
   * its stands than the old single camera did.
   */
  clipNear(points) {
    const depth = this.project.depth;
    if (!depth) return points;
    const limit = NEAR_CLIP + 0.02;
    const out = [];
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const da = depth(a[0], a[1], a[2]) - limit;
      const db = depth(b[0], b[1], b[2]) - limit;
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      }
    }
    return out;
  }

  quad(points, fill, stroke, width = 2, lit = false) {
    const clipped = this.clipNear(points);
    if (clipped.length < 3) return;
    const pts = clipped.map(([x, y, z]) => this.project(x, y, z));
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
    let p1 = [x1, 0, z1];
    let p2 = [x2, 0, z2];
    const depth = this.project.depth;
    if (depth) {
      // Clip a line that runs under the camera to the part in front of it.
      const limit = NEAR_CLIP + 0.02;
      const d1 = depth(...p1) - limit;
      const d2 = depth(...p2) - limit;
      if (d1 < 0 && d2 < 0) return;
      if (d1 < 0 || d2 < 0) {
        const t = d1 / (d1 - d2);
        const cut = [x1 + (x2 - x1) * t, 0, z1 + (z2 - z1) * t];
        if (d1 < 0) p1 = cut; else p2 = cut;
      }
    }
    const a = this.project(...p1);
    const b = this.project(...p2);
    if (!a || !b) return;
    const { ctx } = this;
    // One width for the whole line, the same from either end of the court.
    const scale = Math.sqrt(a.s * b.s);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.2, width * (scale / 90));
    ctx.stroke();
  }

  drawLines() {
    const half = COURT.half;
    const wide = COURT.doublesHalf;
    const L = COURT.length;
    const S = COURT.service;
    this.line(-wide, -L, wide, -L, '#fdfaf2', 3);      // near baseline
    this.line(-wide, L, wide, L, '#fdfaf2', 3);        // far baseline
    this.line(-wide, -L, -wide, L, '#fdfaf2', 3);      // doubles sidelines
    this.line(wide, -L, wide, L, '#fdfaf2', 3);
    this.line(-half, -L, -half, L, '#fdfaf2', 2.4);    // singles sidelines (the alleys)
    this.line(half, -L, half, L, '#fdfaf2', 2.4);
    this.line(-half, -S, half, -S, '#fdfaf2', 2);      // service lines
    this.line(-half, S, half, S, '#fdfaf2', 2);
    this.line(0, -S, 0, S, '#fdfaf2', 2);              // centre service line
    this.line(0, -L, 0, -L + 0.4, '#fdfaf2', 2);       // centre marks
    this.line(0, L, 0, L - 0.4, '#fdfaf2', 2);
  }

  drawNet() {
    const { ctx } = this;
    const x0 = COURT.doublesHalf + 0.9;
    const z = 0;
    const top = COURT.net;
    const corner = (x, y) => this.project(x, y, z);
    const tl = corner(-x0, top);
    const tr = corner(x0, top);
    const br = corner(x0, 0);
    const bl = corner(-x0, 0);
    if (!tl || !tr || !br || !bl) return;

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
  }

  /**
   * One seat, as the current tile sees it. A player on the other team faces
   * this camera; a teammate (and the tile's own player) shows their back.
   * Left and right are the tile's own, so a far-side tile is not mirrored.
   */
  drawPlayer(seat) {
    const view = this.view;
    const p = this.project(seat.x, 0, seat.z);
    // A partner standing under a net player's camera would fill the tile.
    if (!p || p.d < 2.2) return;
    const { ctx } = this;
    const sx = view?.sx ?? 1;
    const far = seat.team !== (view?.team ?? 0);
    const avatar = seat.avatar || (seat.team === 0 ? this.avatar : this.rival);
    const swinging = (seat.swingAnim || 0) > 0;
    const scale = p.s * (far ? 1.12 : 1);
    const b = this.match.ball;
    const mine = view && seat.slot === view.slot;
    const lean0 = (seat.lean || 0) * sx;

    // Contact shadow, and a ring in the player's colour under their own feet.
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 2, scale * 0.34, scale * 0.09, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(60,58,48,0.18)';
    ctx.fill();
    if (mine) {
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 2, scale * 0.44, scale * 0.13, 0, 0, Math.PI * 2);
      ctx.strokeStyle = paletteOf(avatar?.palette ?? 0).accent;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(2, scale * 0.04);
      ctx.stroke();
    }
    ctx.restore();

    const moving = Math.abs(seat.vx || 0) > 0.25;
    let pose = idlePose(this.time, {
      lean: (far ? -1 : 1) * 0.12 + Math.sin(this.time * 1.6 + seat.slot * 1.3) * 0.05 + lean0,
      legPhase: moving ? this.time * 9 + seat.slot : 0,
      racket: true,
      ready: !swinging,
    });
    if (far) {
      // The other side leans toward the ball, always ready.
      const lean = clamp((b.x - seat.x) * sx * 0.3 + lean0, -1, 1);
      pose = { ...pose, lean, armR: -0.35 + Math.sin(this.time * 2.2 + seat.slot) * 0.12, armL: 0.4 };
    }
    if (!swinging) {
      // A racket-ready stance, not the menu idle. Both elbows fold in front of
      // the chest and the racket head stays visible at the wrist.
      pose.armR = 0.38;
      pose.elbowR = 1.62;
      pose.wristR = -0.35;
      pose.armL = -0.52;
      pose.elbowL = 1.5;
      pose.wristL = 0.1;
      pose.crouch = Math.max(pose.crouch || 0, 0.22);
      pose.stance = Math.max(pose.stance || 0, 0.2);
    }
    const incoming = b.live && (seat.team === 0 ? b.vz < 0 : b.vz > 0);
    if (swinging) {
      const swingT = 1 - (seat.swingAnim / 0.42);
      const side = seat.drawSide ?? (seat.swingSide === 'backhand' ? -1 : 1);
      const kind = seat.swingKind || 'flat';
      pose = { ...pose, ...swingPose(clamp(swingT, 0, 1), side) };
      if (kind === 'power' || kind === 'smash') {
        pose = { ...pose, squash: (pose.squash || 0) * 1.45, lean: pose.lean * 1.28 };
      } else if (kind === 'chip') {
        pose = { ...pose, armR: pose.armR * 0.75, lean: pose.lean * 0.55 };
      }
    } else if (!far && incoming) {
      // A live return starts with a split-step lean toward the incoming ball.
      // A genuinely wide ball gets the authored lunge: low hips, a reach step.
      const read = clamp((b.x - seat.x) * sx * 0.45, -0.24, 0.24);
      pose = { ...pose, lean: pose.lean + read, armR: pose.armR - Math.abs(read) * 0.4 };
      if (Math.abs(b.x - seat.x) > 1.6) {
        const lunge = actionPose('lunge', 0.32, { yaw: 2.42, racket: true });
        pose = { ...pose, crouch: Math.max(pose.crouch, lunge.crouch), stance: lunge.stance, stepL: lunge.stepL, lean: pose.lean + lunge.lean * 0.55, armR: lunge.armR, elbowR: lunge.elbowR };
      }
    }
    // The serve comes from the serving team's baseline player.
    const serving = this.serveAnim > 0 && this.serveBy === seat.team && seat.role !== 'net';
    if (!swinging && serving) {
      const serve = actionPose('serve', Math.min(0.9, this.time - this.serveAt), {
        yaw: far ? -2.42 : 2.42,
        racket: true,
      });
      pose = { ...pose, ...serve };
    }

    // Each tile draws each seat from its own side, so each pair keeps its own
    // spring and crease history.
    pose.rigKey = `${view?.slot ?? 'tv'}:${seat.slot}:${seat.name || avatar?.handle || avatar?.name || 'player'}`;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale, -scale);
    const attach = drawAvatar(ctx, avatar, pose, scale, far);
    ctx.restore();
    // Where this player's strings were drawn, for the hit hand-off.
    if (attach?.racketFace && view) {
      view.faces.set(seat.slot, {
        x: p.x + attach.racketFace.x * scale,
        y: p.y - attach.racketFace.y * scale,
        time: this.time,
      });
    }

    if (swinging) this.drawSwingArc(p, scale, seat, far);

    // Racket on fire: a heat glow, folded tongues and a label.
    if (seat.streak >= 3) this.drawRacketFire(seat, p, scale);

    // Name tag, paper style. A seat a bot is covering says so.
    const who = seat.name || avatar?.handle || avatar?.name || (far ? 'Rival' : 'You');
    if (who) {
      const label = seat.auto ? `${who} · BOT` : who;
      ctx.save();
      const size = clamp(scale * 0.1, 11, 22);
      ctx.font = `700 ${Math.round(size)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      const wText = ctx.measureText(label).width + size * 1.2;
      const boxY = p.y - scale * 1.86;
      ctx.fillStyle = mine ? paletteOf(avatar?.palette ?? 0).accent : 'rgba(248,242,226,0.92)';
      ctx.fillRect(p.x - wText / 2, boxY - size * 1.15, wText, size * 1.6);
      ctx.strokeStyle = 'rgba(35,39,51,0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - wText / 2, boxY - size * 1.15, wText, size * 1.6);
      ctx.fillStyle = mine ? '#fdfaf2' : INK;
      ctx.fillText(label, p.x, boxY);
      ctx.restore();
    }
  }

  /** A paper arc left by the racket, wider and brighter on the heavy shots. */
  drawSwingArc(p, scale, seat, far = false) {
    const { ctx } = this;
    const kind = seat?.swingKind || this.shotArmed || 'flat';
    const side = (seat?.drawSide ?? (seat?.swingSide === 'backhand' ? -1 : 1)) * (far ? -1 : 1);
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
    // Only when the near edge of the ground is actually in the frame; the
    // seat cameras normally look down onto court all the way to the bottom.
    const edge = this.project(0, 0, this.vz(-COURT.length - 8));
    if (!edge || edge.y > h - 24) return;
    const top = Math.max(h * 0.7, edge.y + 4);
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
    ctx.fillText('FIRST FOLD · CENTRE COURT', w - 16, top + 26 + Math.max(14, w * 0.028));
    ctx.restore();
  }

  /**
   * The pickups are low crease hoops with a paper tag: aim the return through
   * one and it folds into your tray. They are drawn on the ground plane so the
   * bounce and the collection read as the same event.
   */
  drawTokens() {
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
      ctx.globalAlpha = 0.85;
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
      ctx.globalAlpha = 0.75;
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
    if (!this.impactRings.length && this.speedLines <= 0.01 && this.serveFlash <= 0) return;
    // Rings are kept in metres and drawn in every tile, sized to the tile.
    const k = clamp(h / 720, 0.45, 1.5);
    const at = (ring) => this.project(ring.wx, ring.wy, ring.wz);
    const latestRing = this.impactRings[this.impactRings.length - 1];
    const latest = latestRing ? at(latestRing) : null;
    ctx.save();
    for (const ring of this.impactRings) {
      const q = at(ring);
      if (!q) continue;
      const p = 1 - ring.life / ring.max;
      const r = (9 + p * (38 + ring.pace * 54)) * k;
      ctx.globalAlpha = Math.max(0, 1 - p) * 0.8;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(1.5, 4 * (1 - p) * k);
      ctx.beginPath();
      ctx.ellipse(q.x, q.y, r, r * 0.42, Math.sin(this.time * 2) * 0.12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(q.x, q.y, r * 0.55, r * 0.22, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (latest && this.speedLines > 0.01) {
      const cx = latest.x;
      const cy = latest.y;
      ctx.globalAlpha = this.speedLines * 0.5;
      ctx.strokeStyle = PAPER;
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2 + this.time * 3;
        const inner = (16 + this.speedLines * 18) * k;
        const outer = inner + (50 + this.speedLines * 90) * k;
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

  /**
   * The ball has to read from the sofa in a quarter of the screen: optic
   * yellow with an ink rim and a dark halo (it is the only yellow thing on
   * the court), never smaller than a fixed share of the tile, and a firm
   * shadow on the ground with a drop line when it is up high, so a lob's
   * landing spot is readable before it lands.
   */
  drawBall() {
    const { ctx, h } = this;
    const b = this.match.ball;
    const view = this.view;
    const rMin = clamp(h * 0.0135, 5, 14);

    // Trail: one tapered ribbon, brightest at the ball, so a fast shot draws a
    // line instead of a dotted queue of triangles.
    const ribbon = [];
    for (const t of this.trail) {
      const q = this.project(t.x, t.y, t.z);
      if (q) ribbon.push(q);
    }
    const hot = (b.fire || 0) >= 3;
    if (ribbon.length > 1 && b.live) {
      ctx.lineCap = 'round';
      for (let i = 1; i < ribbon.length; i += 1) {
        const k = i / ribbon.length;
        ctx.beginPath();
        ctx.moveTo(ribbon[i - 1].x, ribbon[i - 1].y);
        ctx.lineTo(ribbon[i].x, ribbon[i].y);
        ctx.strokeStyle = hot
          ? `rgba(255,${Math.round(140 + k * 80)},60,${0.55 * k})`
          : `rgba(255,250,196,${0.6 * k})`;
        ctx.lineWidth = Math.max(rMin * 0.9 * k, (ribbon[i].s || 40) * 0.052 * k * (hot ? 1.5 : 1));
        ctx.stroke();
      }
    }

    const shadow = this.project(b.x, 0, b.z);
    const at = this.project(b.x, b.y, b.z);
    if (shadow && b.live) {
      const lift = clamp(1 - b.y / 5, 0.25, 1);
      if (at && b.y > 1.2) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(shadow.x, shadow.y);
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(35,39,51,0.22)';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.restore();
      }
      const sr = Math.max(rMin * 1.05, shadow.s * 0.075) * (0.6 + 0.4 * lift);
      ctx.beginPath();
      ctx.ellipse(shadow.x, shadow.y, sr, sr * 0.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(28,30,40,${0.22 + 0.3 * lift})`;
      ctx.fill();
    }

    let p = at;
    if (!p || !b.live) return;
    const off = view?.handoff;
    if (off && this.time - off.at < HIT_HANDOFF_SECONDS) {
      const k = 1 - Math.pow(1 - clamp((this.time - off.at) / HIT_HANDOFF_SECONDS, 0, 1), 3);
      p = { x: off.x + (p.x - off.x) * k, y: off.y + (p.y - off.y) * k, s: p.s };
    }
    // The ball flattens for a moment on contact, then springs back.
    const squash = 1 + this.ballSquash * 0.35;
    const r = Math.max(rMin, p.s * 0.06);
    ctx.save();
    // A dark halo so it reads against the pale sky and paper as well as teal.
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 1.8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(28,30,40,0.2)';
    ctx.fill();
    ctx.translate(p.x, p.y);
    ctx.scale(squash, 1 / squash);
    const sides = 6;
    const pts = [];
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2 + this.time * 2.2 - Math.PI / 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    // A folded ball: a faceted paper hexagon with one shaded half.
    const outline = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
      ctx.closePath();
    };
    outline();
    ctx.fillStyle = hot ? '#ffd27a' : BALL_FILL;
    ctx.fill();
    for (let i = 1; i < sides; i += 2) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.lineTo(pts[(i + 1) % sides][0], pts[(i + 1) % sides][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(120,110,20,0.16)';
      ctx.fill();
    }
    outline();
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.4, r * 0.24);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 0.24, -r * 0.26, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fill();
    ctx.restore();
  }

  drawHud() {
    const { ctx, w, h } = this;
    const m = this.match;
    // One person at the screen: the HUD reads from their team's side.
    const view = this.views[0];
    const team = view?.team ?? 0;
    const slot = view?.slot ?? 0;
    const lines = m.scoreLines();
    const [p1, p2] = team ? [lines[1], lines[0]] : lines;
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
    scoreCard(pad, 'YOUR TEAM · 2v2', p1, m.games[team], TEAM_COLORS[team], 'left');
    scoreCard(w - pad - cardW, 'RIVALS · 2v2', p2, m.games[1 - team], TEAM_COLORS[1 - team], 'right');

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
    ctx.fillText(this.phoneLive(slot) ? 'PHONE' : 'KEYS', px + pillW - 14, py + 17);
    ctx.fillStyle = '#fdf6e7';
    ctx.font = `800 15px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(m.seatOf(slot).hand === 'left' ? 'LEFT' : 'RIGHT', px + pillW - 14, py + 37);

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
    const armed = (slot === 0 ? this.shotArmed : this.shotArmedBySlot.get(slot)) || (m.seatOf(slot).chip ? 'slice' : 'flat');
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(253,246,231,0.55)';
    ctx.font = `700 10px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('SHOT', w / 2, py + pillH + 17);
    ctx.fillStyle = ACCENT;
    ctx.font = `800 13px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(SHOTS[armed]?.label.toUpperCase() || 'DRIVE', w / 2, py + pillH + 33);

    const tray = this.match.tray[team];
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
    const hero = m.seats?.length ? m.seatOf(slot) : null;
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
    // A team call reads from this tile's side of the net: YOUR POINT here is
    // RIVAL POINT in the tile across the net.
    const theirs = this.grade.team !== undefined && this.view && this.view.team !== this.grade.team;
    const text = (theirs ? this.grade.alt : this.grade.text) || '';
    const pop = easeOutBack(clamp(age / 0.16, 0, 1));
    const alpha = Math.max(0, 1 - Math.max(0, age - 0.85) / 0.85);
    // In a split tile the call sits in the band under the player's feet, so
    // it never covers the net, the ball or the people across it.
    const split = this.views.length > 1;
    const y = split ? h * 0.9 - age * 6 : h * 0.54 - age * 18;
    const perfect = this.grade.perfect;
    const maxW = w * 0.84;
    let titleSize = Math.round(split ? clamp(Math.min(w * 0.026, h * 0.045), 13, 40) : w * 0.027);
    const titleFont = (size) => `800 ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(w / 2, y);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.font = titleFont(titleSize);
    while (titleSize > 11 && ctx.measureText(text).width > maxW) {
      titleSize -= 1;
      ctx.font = titleFont(titleSize);
    }
    let subSize = Math.round(split ? clamp(Math.min(w * 0.018, h * 0.032), 10, 28) : w * 0.021);
    const subFont = (size) => `700 ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    if (this.grade.sub) {
      ctx.font = subFont(subSize);
      while (subSize > 9 && ctx.measureText(this.grade.sub).width > maxW) {
        subSize -= 1;
        ctx.font = subFont(subSize);
      }
    }
    ctx.font = titleFont(titleSize);
    const titleW = ctx.measureText(text).width;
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
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = perfect ? ACCENT : '#fdf6e7';
    ctx.fillText(text, 0, 0);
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
    this.socket?.off('presence', this.onPresence);
    this.observer?.disconnect();
    if (this.audio) this.audio.close().catch(() => {});
  }
}

export function avatarColors(avatar) {
  return paletteOf(avatar?.palette ?? 0);
}
