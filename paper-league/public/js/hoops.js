/**
 * Paper Hoops on the big screen.
 *
 * The shootout is a paper gym cut from the same sheet as the other sports: a
 * folded court, a backboard and iron built in 3D and projected through a small
 * pinhole camera, and a paper athlete at the arc. The rules and the ball
 * physics live in /shared/hoops.js and never touch a pixel.
 *
 * The contest: five racks, two deep Splash Shots, a chosen Money Rack,
 * twenty-seven attempts and forty possible points in sixty seconds. The rack
 * feeds the ball; the player raises the phone (the release meter climbs) and
 * flicks through the release. Set height is the arc, flick speed is the power,
 * the phone's direction is the aim. Every flight is a simulated path with
 * real rim, glass and net contacts, which the screen plays back with its
 * sounds, crowd and booth calls. A held key, a held click or the phone's
 * HOLD · SHOOT pad is the fallback.
 */
import {
  HoopsSession, STATIONS, RACKS, HOOPS, RELEASE, stationFor, boardChipPoint, ballAt, pathAt,
} from '/shared/hoops.js';
import {
  HoopsMotion, meterBands, meterMax, tapMeter, tapRelease,
} from '/shared/hoops-motion.js';
import { drawAvatar, idlePose, hoopsPose } from './avatar.js';
import { glow, paperGrain } from './paper.js';
import {
  Camera, Debris, Floaters, Sfx,
  clamp, easeOutCubic, lerp,
} from './juice.js';
import { FoldFx } from './fold/fx.js';
import { PaperGrade } from './fold/forge.js';
import { PaperBoard } from './fold/board.js';

/** How long a released ball's drawing blends from the hand onto its flight. */
const HANDOFF_SECONDS = 0.16;
/** The rack hands over the next ball this long after a release. */
const FEED_SECONDS = 0.34;
/** A station change: the jog, then the feed. */
const TRAVEL_SECONDS = 0.42;
const GREEN = '#7ee08a';

const INK = '#2a2b3d';
const INK_SOFT = 'rgba(42, 43, 61, 0.58)';
const PAPER = '#fffdf7';
const CREAM = '#f4e4c4';
const CREAM_DEEP = '#e7d1a8';
const ORANGE = '#ff6a3d';
const ORANGE_DEEP = '#d94b25';
const GOLD = '#ffc94d';
const NAVY = '#22263c';
const NAVY_LIGHT = '#343a57';

const norm = (v) => {
  const m = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / m, y: v.y / m, z: v.z / m };
};
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const wobble = (i) => {
  const v = Math.sin(i * 91.733 + 17.31) * 43758.5453;
  return v - Math.floor(v);
};

function poly(ctx, points, { fill = null, stroke = INK, width = 1, close = true } = {}) {
  const pts = points.filter(Boolean);
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
  if (close) ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function strokePath(ctx, points, color, width, alpha = 1, close = false) {
  const pts = points.filter(Boolean);
  if (pts.length < 2) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].x, pts[i].y);
  if (close) ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

function makeProjection(w, h, camX, camY, camZ, targetY, shakeX = 0, shakeY = 0) {
  // Over the shooting shoulder: the camera is offset to the ball-hand side of
  // the station-to-hoop line, so the athlete sits low-left and the rim sits in
  // the upper third without either one hiding the other. The aim point is well
  // below the iron in world space; that is what lifts the rim in the frame
  // while leaving the feet in view.
  const camera = { x: camX, y: camY, z: camZ };
  const target = { x: 0, y: targetY, z: -0.08 };
  const forward = norm(sub(target, camera));
  const right = norm(cross(forward, { x: 0, y: 1, z: 0 }));
  const up = cross(right, forward);
  // A TV gets a tight, close camera so the iron fills the paper. A portrait
  // frame has to pull back to keep both the athlete and the rim in shot; the
  // remote player's figure is then scaled up a little to stay readable.
  const focal = w > 700 ? h * 1.34 : h * 1.15;
  const cx = w / 2 + shakeX;
  const cy = h * (w > 700 ? 0.44 : 0.5) + shakeY;
  return (x, y, z = 0) => {
    const dx = x - camera.x;
    const dy = y - camera.y;
    const dz = z - camera.z;
    const depth = dx * forward.x + dy * forward.y + dz * forward.z;
    if (depth < 0.35) return null;
    const sx = dx * right.x + dy * right.y + dz * right.z;
    const sy = dx * up.x + dy * up.y + dz * up.z;
    return {
      x: cx + focal * sx / depth,
      y: cy - focal * sy / depth,
      s: focal / depth,
      depth,
    };
  };
}

function plainAvatar(name = 'You') {
  return { species: 'crane', palette: 0, number: 8, hand: 'right', name };
}

const BALL_LOOK = {
  orange: { fill: '#ff6a3d', hi: '#ffb07c', low: '#bf3f1d', ink: '#6b2411', accent: '#ffe7c8' },
  stripe: { fill: '#ff6a3d', hi: '#ffb07c', low: '#bf3f1d', ink: '#6b2411', accent: '#fffdf7' },
  money: { fill: '#ffc94d', hi: '#ffe8a3', low: '#c68a16', ink: '#5b3410', accent: '#d94b25' },
  splash: { fill: '#2c8f9e', hi: '#7fd6dd', low: '#155d68', ink: '#0d2f35', accent: '#ffe9ac' },
};

/** A folded paper ball. Shared by the rack, the hand and the flight. */
function drawPaperBall(ctx, x, y, r, type = 'orange', spin = 0) {
  const look = BALL_LOOK[type] || BALL_LOOK.orange;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(spin);
  const g = ctx.createRadialGradient(-r * 0.28, -r * 0.34, r * 0.12, 0, 0, r);
  g.addColorStop(0, look.hi);
  g.addColorStop(0.62, look.fill);
  g.addColorStop(1, look.low);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = look.ink;
  ctx.lineWidth = Math.max(0.004, r * 0.1);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  // The paper crease: two curved seams and a short fold highlight.
  ctx.strokeStyle = look.ink;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(0.003, r * 0.07);
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.92, r * 0.26, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.25, r * 0.92, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  ctx.arc(-r * 0.42, -r * 0.5, r * 0.22, 0.2, Math.PI * 0.9);
  ctx.stroke();
  ctx.globalAlpha = 1;

  if (type === 'stripe') {
    // The standard rack's fifth ball: one bold white band around the middle.
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.98, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = look.accent;
    ctx.fillRect(-r, -r * 0.19, r * 2, r * 0.38);
    ctx.strokeStyle = look.ink;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(0.003, r * 0.05);
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.19);
    ctx.lineTo(r, -r * 0.19);
    ctx.moveTo(-r, r * 0.19);
    ctx.lineTo(r, r * 0.19);
    ctx.stroke();
    ctx.restore();
  } else if (type === 'money') {
    // Money Rack balls are gold with a red crease star, visible at a glance.
    ctx.fillStyle = look.accent;
    ctx.globalAlpha = 0.9;
    for (let i = 0; i < 5; i += 1) {
      const a = -Math.PI / 2 + i * (Math.PI * 2 / 5);
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42, r * 0.2, r * 0.08, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = look.accent;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'splash') {
    ctx.strokeStyle = look.accent;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = Math.max(0.003, r * 0.08);
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.arc(0, i * r * 0.28, r * 0.62, 0.2, Math.PI - 0.2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function shortName(name = '') {
  const clean = String(name).replace(/[“”"]/g, '').trim();
  if (!clean) return 'YOU';
  return clean.toUpperCase().slice(0, 10);
}

export class HoopsGame {
  constructor({
    canvas,
    socket = null,
    players = null,
    avatar = null,
    avatars = null,
    hasPhone = true,
    onEnd = () => {},
  } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socket;
    this.onEnd = onEnd;
    this.avatar = avatar || plainAvatar();
    // A screen-only seat can watch the court, but the contest is phone-motion
    // only. START stays disabled until a controller actually joins.
    this.hasPhone = Boolean(hasPhone);

    const supplied = Array.isArray(players) && players.length ? players : null;
    const roster = supplied || [{ slot: 0, name: 'You', avatar: this.avatar }];
    this.players = roster.slice(0, 2).map((p, i) => {
      const seat = p.avatar || (Array.isArray(avatars) ? avatars[i] : null) || (i === 0 ? this.avatar : plainAvatar('P2'));
      const handle = p.handle || seat?.handle || null;
      return {
        slot: Number.isInteger(p.slot) ? p.slot : i,
        name: p.name || handle || (i ? 'P2' : 'You'),
        avatar: seat ? { ...seat, handle } : seat,
        human: Boolean(p.human !== false),
        handle,
      };
    });
    this.avatars = new Map(this.players.map((p) => [p.slot, p.avatar]));

    this.moneyRack = 2;
    this.session = new HoopsSession({
      players: this.players,
      duration: HOOPS.duration,
      moneyRack: this.moneyRack,
      onEvent: (event) => this.onSessionEvent(event),
    });

    this.time = 0;
    this.last = performance.now();
    this.paused = false;
    this.dead = false;
    this.onEndCalled = false;
    this.summary = null;
    this.endAt = 0;
    this.introT = 0;

    const opening = this.cameraPose(this.station());
    this.camX = opening.x;
    this.camY = opening.y;
    this.camZ = opening.z;
    this.camVX = 0;
    this.camVZ = 0;
    this.camTargetY = opening.targetY;
    this.camPose = opening;
    this.cam = new Camera({ max: 10, drift: 0.7 });
    this.sfx = new Sfx();
    this.debris = new Debris(260);
    this.floaters = new Floaters();
    // Foldverse: the backboard is a voxel board now. A miss knocks a hole in
    // it and the hole folds itself back after a beat.
    this.fold = new FoldFx({ seed: 43, limit: 480 });
    this.gradeFx = new PaperGrade({ seed: 47, grain: 0.16, vignette: 0.24 });
    // A reusable destructible sheet: voxel cells, Jolt-shaped paper chips and
    // a self-repair clock. Hoops only owns the projection and the effects.
    this.board = new PaperBoard({ cols: 12, rows: 8, originY: 2.73 });

    // One motion state machine per seat. The screen owns the rules; the phone
    // only streams its sensors. Keeping this separate from the session means
    // the practice, grab and release beats can be replayed headlessly.
    this.motions = new Map();
    this.flights = [];
    this.heldBall = null;
    this.travel = null;
    this.grabAt = 0;
    this.liftAt = 0;
    this.shotAt = 0;
    this.lastPacketT = new Map();
    this.celebration = null;
    this.missReaction = null;
    this.sidestep = null;
    this.ballSpin = 0;
    this.netRipple = 0;
    this.rimPulse = 0;
    this.rimShake = 0;
    this.screenFlash = 0;
    this.messageUntil = 0;
    // Fallback hold (key, click or phone pad) and the release meter it shares
    // with the phone reading.
    this.tap = null;
    this.keyAim = 0;
    this.keysDown = new Set();
    this.feedAt = 0;
    this.meterLive = null;
    this.meterShot = null;
    this.phoneSeen = 0;
    // Crowd excitement (0..1) and the booth: one call at a time, short lines.
    this.hype = 0;
    this.calls = [];
    this.call = null;
    this.countdownPop = 0;

    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.crowd = [];

    this.el = {
      view: document.getElementById('view-hoops'),
      start: document.getElementById('hoops-start'),
      startBtn: document.getElementById('hoops-start-btn'),
      roster: document.getElementById('hoops-roster'),
      hud: document.getElementById('hoops-hud'),
      time: document.getElementById('hoops-time'),
      timeLabel: document.getElementById('hoops-time-label'),
      timeUnit: document.getElementById('hoops-time-unit'),
      score: document.getElementById('hoops-score'),
      scoreLabel: document.getElementById('hoops-score-label'),
      streak: document.getElementById('hoops-streak'),
      turn: document.getElementById('hoops-turn'),
      spot: document.getElementById('hoops-spot'),
      rackLabel: document.getElementById('hoops-rack-label'),
      track: document.getElementById('hoops-track'),
      message: document.getElementById('hoops-message'),
      money: document.getElementById('hoops-money-racks'),
      ball: document.getElementById('hoops-ball'),
      phase: document.getElementById('hoops-phase'),
      grip: document.getElementById('hoops-grip-note'),
    };

    this.trackDots = [];
    this.buildTrack();
    this.buildRoster();
    this.buildMoneyRacks();
    this.refreshStartGate();
    this.bind();
    this.resize();

    if (this.el.start) this.el.start.hidden = false;
    if (this.el.hud) this.el.hud.hidden = true;
    // Focus after showing the dialog: a repeat launch has just had the overlay
    // hidden, so focusing a hidden control would silently fail.
    this.el.startBtn?.focus?.({ preventScroll: true });

    this.loop = this.loop.bind(this);
    this.frame = requestAnimationFrame(this.loop);
    // A tiny hook for the visual checks; it exposes no rules or state beyond
    // the renderer instance itself.
    window.__hoopsGame = this;
  }

  /* ── lifecycle ───────────────────────────────────────────────────────── */

  station(index = this.session.station) {
    return stationFor(index);
  }

  /** Whether this particular phone has finished its comfortable-grip window. */
  gripLockedFor(slot) {
    return Boolean(this.motions.get(slot)?.calibrated);
  }

  /** The target station, with a short eased jog between marks. */
  visualStation() {
    const target = this.station();
    if (!this.travel) return target;
    const k = clamp((this.time - this.travel.at) / this.travel.dur, 0, 1);
    if (k >= 1) return target;
    const e = easeOutCubic(k);
    return {
      ...target,
      x: lerp(this.travel.from.x, target.x, e),
      z: lerp(this.travel.from.z, target.z, e),
    };
  }

  cameraDistance() {
    return this.w > 700 ? 4.45 : 6.5;
  }

  /**
   * Seconds left on the host clock, sampled at an arbitrary instant rather
   * than at the last rendered frame. Input packets arrive between frames, so
   * a snap can land after the horn while `session.timeLeft` still holds the
   * previous frame's value. The rules stay in the session; this only makes the
   * input guard read the same clock the next frame will use.
   */
  clockLeft(now = performance.now()) {
    const elapsed = Math.max(0, (now - this.last) / 1000);
    return this.session.timeLeft - elapsed;
  }

  /**
   * The camera is built from the station's own line to the hoop, not a fixed
   * centre-court rig. `right` is the shooting-hand side of that line: the rig
   * hangs over that shoulder and the active rack is staged on the same side,
   * so every corner shot gets a readable over-the-shoulder frame.
   */
  cameraPose(station) {
    const dx = -station.x;
    const dz = -station.z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    // Cross(toward-hoop, up): the athlete's right, in world XZ.
    const rx = -uz;
    const rz = ux;
    const back = this.cameraDistance();
    const side = this.w > 700 ? 0.68 : 0.62;
    return {
      x: station.x - ux * back + rx * side,
      // A TV camera sits lower and closer than the portrait rig. Keeping the
      // aim level with the lens is what holds the shoes in frame while the
      // shorter distance lifts the iron into the upper third.
      y: this.w > 700 ? 1.74 : 1.92,
      z: station.z - uz * back + rz * side,
      targetY: this.w > 700 ? 1.74 : 1.22,
    };
  }

  start({ preserveGrip = false } = {}) {
    if (this.dead || this.liveState()) return;
    this.sfx.unlock();
    this.sfx.chime([560, 840], { dur: 0.12, vol: 0.07 });
    this.flights = [];
    this.heldBall = null;
    this.travel = null;
    this.tap = null;
    this.calls = [];
    this.call = null;
    this.feedAt = this.time + 0.9;
    if (preserveGrip && this.motions.size) {
      // Keep the comfortable grip. reset() puts the gesture back in READY but
      // leaves the calibrated baseline intact.
      this.motions.forEach((motion) => motion.reset());
    } else {
      this.motions.clear();
      this.lastPacketT.clear();
    }
    this.session.moneyRack = this.moneyRack;
    this.session.start({ practice: true });
    if (this.el.start) this.el.start.hidden = true;
    if (this.el.hud) this.el.hud.hidden = false;
    this.introT = 1.15;
    // Practice is a single persistent line in the strip, not a fresh card
    // after every ball. The only floating copy is the current physical cue.
    if (this.el.message) this.el.message.hidden = true;
    this.resize();
    this.canvas.focus?.({ preventScroll: true });
  }

  /** Instant rematch: the same game object, every rack full again. */
  rematch() {
    if (this.dead) return;
    this.session.rematch();
    this.session.moneyRack = this.moneyRack;
    this.flights = [];
    this.heldBall = null;
    this.travel = null;
    this.tap = null;
    this.calls = [];
    this.call = null;
    this.meterShot = null;
    this.hype = 0;
    // Clear the follow-through and shot feedback too; a rematch should stand
    // at the rack ready to dip, not freeze on the last release pose.
    this.shotAt = 0;
    this.liftAt = 0;
    this.celebration = null;
    this.missReaction = null;
    this.sidestep = null;
    this.netRipple = 0;
    this.rimPulse = 0;
    this.rimShake = 0;
    // Rematch is instant: keep the comfortable grip the player already
    // calibrated, but put the gesture state machine back in READY.
    this.motions.forEach((motion) => motion.reset());
    this.summary = null;
    this.onEndCalled = false;
    this.introT = 1.15;
    if (this.el.start) this.el.start.hidden = false;
    if (this.el.hud) this.el.hud.hidden = true;
    this.buildMoneyRacks();
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (!this.paused) this.last = performance.now();
    if (this.sfx) this.paused ? this.sfx.suspend?.() : this.sfx.resume();
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.frame);
    this.abort?.abort();
    this.observer?.disconnect();
    if (this.handleMotion) this.socket?.off('motion', this.handleMotion);
    if (this.handleCommand) this.socket?.off('command', this.handleCommand);
    if (window.__hoopsGame === this) delete window.__hoopsGame;
    this.sfx?.close?.();
    if (this.el.start) this.el.start.hidden = true;
  }

  onSessionEvent(event) {
    if (event.type === 'over') {
      this.summary = event;
      this.endAt = this.time + 0.9;
      this.fold.burst('confetti', this.w / 2, this.h * 0.14, { amount: 3, scale: 1.3 });
      this.fold.burst('paperFirework', this.w * 0.32, this.h * 0.3, { amount: 1.2 });
      this.fold.burst('paperFirework', this.w * 0.7, this.h * 0.24, { amount: 1.2 });
      this.gradeFx.punch({ flash: 0.32, color: '#fff2cf', streaks: 1, ink: 0.25, registration: 0.6 });
      return;
    }
    if (event.type === 'practice') {
      // The strip already says PRACTICE · 3 SHOTS for the whole warm-up. A
      // card per practice ball covered the court and interrupted the rhythm.
      if (this.el.message) this.el.message.hidden = true;
      return;
    }
    if (event.type === 'countdown') {
      this.countdownPop = 1;
      this.sfx.tone({ type: 'square', from: 520, to: 520, dur: 0.12, vol: 0.05 });
      return;
    }
    if (event.type === 'go') {
      this.countdownPop = 1;
      this.goAt = this.time;
      this.sfx.chime([660, 990, 1320], { dur: 0.18, vol: 0.1 });
      this.crowdRoar(0.7);
      this.pushCalls(['GO!']);
      return;
    }
    if (event.type === 'settle') {
      const entry = event.entry || {};
      if (entry.practice) return;
      this.pushCalls(entry.callouts || []);
      if (entry.fireStarted) {
        this.sfx.chime([520, 780, 1040, 1300], { dur: 0.14, vol: 0.09 });
        this.screenFlash = Math.max(this.screenFlash, 0.22);
        this.crowdRoar(1);
      }
      if (entry.buzzerBeater) this.crowdRoar(1);
      return;
    }
    if (event.type === 'buzzer') {
      // A centre card would cover the shooter and the ball on the one frame
      // that has to stay readable. Put the call up by the HUD instead.
      this.floaters.add(this.w / 2, this.h * 0.17, 'BUZZER', {
        color: ORANGE,
        size: this.w < 620 ? 20 : 26,
        outline: 'rgba(42,43,61,0.9)',
        life: 1.1,
        vy: -12,
      });
      this.sfx.chime([180, 140], { dur: 0.4, vol: 0.1 });
      return;
    }
    if (event.type === 'held-expired') {
      // The host clock can take a held ball away at zero. Drop the screen-side
      // copy too, or a paper ball would hang in the player's hand forever.
      this.heldBall = null;
      this.liftAt = 0;
      this.tap = null;
      this.motions.forEach((motion) => motion.disarm());
      return;
    }
    if (event.type === 'station') {
      // The avatar jogs from the rack just emptied to the next mark. The rack
      // change itself is instant in the rules; only the drawing eases across.
      const previous = stationFor((event.stationIndex - 1 + STATIONS.length) % STATIONS.length);
      this.travel = { from: { x: previous.x, z: previous.z }, at: this.time, dur: TRAVEL_SECONDS };
      this.session.stationTravel(this.travel.dur * 1000);
      this.feedAt = Math.max(this.feedAt, this.time + TRAVEL_SECONDS + 0.08);
    }
    if (event.type === 'station' || event.type === 'start' || event.type === 'round') {
      // A rack change is a lateral step, not a teleport: the feet plant one
      // after the other over the same beat the session marks the new station.
      this.sidestep = { slot: event.slot ?? this.session.active?.slot ?? 0, at: this.time };
      if (event.type === 'round') {
        this.introT = 1.05;
        this.showMessage(`${shortName(this.session.active?.name || 'P2')} ROUND`, true);
      }
    }
  }

  setPhoneAvailable(on) {
    this.hasPhone = Boolean(on);
    this.refreshStartGate();
  }

  refreshStartGate() {
    if (this.el.roster) {
      if (!this.hasPhone && this.players.length <= 1) {
        this.el.roster.textContent = '';
        const wait = document.createElement('span');
        wait.className = 'waiting';
        wait.textContent = 'NO PHONE · HOLD SPACE OR CLICK TO SHOOT';
        this.el.roster.appendChild(wait);
      } else {
        this.buildRoster();
      }
    }
    if (!this.el.startBtn) return;
    // A phone is the controller, but a held key or click still plays, so the
    // card never locks the player out.
    this.el.startBtn.disabled = false;
    this.el.startBtn.setAttribute('aria-disabled', 'false');
    this.el.startBtn.textContent = this.hasPhone ? 'START PRACTICE' : 'START · KEYBOARD';
  }

  buildMoneyRacks() {
    if (!this.el.money) return;
    this.el.money.textContent = '';
    RACKS.forEach((rack, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'hoops-money-btn';
      button.dataset.rack = String(index);
      button.innerHTML = `<b>${rack.short}</b><span>${rack.label}</span>`;
      button.classList.toggle('on', index === this.moneyRack);
      button.addEventListener('click', () => {
        this.moneyRack = index;
        this.session.setMoneyRack(index);
        this.buildMoneyRacks();
        this.sfx?.chime([520, 720], { dur: 0.08, vol: 0.04 });
      });
      this.el.money.appendChild(button);
    });
  }

  /* ── setup ───────────────────────────────────────────────────────────── */

  buildTrack() {
    if (!this.el.track) return;
    this.el.track.textContent = '';
    this.trackDots = STATIONS.map((station, i) => {
      const dot = document.createElement('i');
      dot.title = station.label;
      this.el.track.appendChild(dot);
      return dot;
    });
  }

  buildRoster() {
    if (!this.el.roster) return;
    this.el.roster.textContent = '';
    this.players.forEach((player, index) => {
      const chip = document.createElement('span');
      chip.textContent = this.players.length > 1
        ? `P${index + 1} · ${shortName(player.name)}`
        : 'YOU';
      if (index === 0) chip.classList.add('you');
      this.el.roster.appendChild(chip);
    });
    if (this.players.length > 1) {
      const note = document.createElement('span');
      note.textContent = 'TURNS · ONE SCREEN';
      this.el.roster.appendChild(note);
    }
  }

  bind() {
    this.abort = new AbortController();
    const opts = { signal: this.abort.signal };
    const canvas = this.canvas;

    this.el.startBtn?.addEventListener('click', () => this.start(), opts);

    // The phone is the controller; a held click on the court is the fallback
    // (press to raise, drag sideways to aim, let go to shoot).
    canvas.addEventListener('pointerdown', (event) => {
      this.sfx.unlock();
      if (!this.liveState()) return;
      canvas.setPointerCapture?.(event.pointerId);
      this.tapDown('pointer', { x: event.clientX });
    }, opts);
    canvas.addEventListener('pointermove', (event) => this.tapMove({ x: event.clientX }), opts);
    canvas.addEventListener('pointerup', () => this.tapUp(), opts);
    canvas.addEventListener('pointercancel', () => { this.tap = null; }, opts);
    window.addEventListener('keydown', (event) => this.onKey(event, true), opts);
    window.addEventListener('keyup', (event) => this.onKey(event, false), opts);
    window.addEventListener('blur', () => { this.keysDown.clear(); this.tap = null; }, opts);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    window.addEventListener('resize', () => this.resize(), opts);

    if (this.socket) {
      this.handleMotion = (sample) => this.onMotion(sample);
      this.handleCommand = (command) => this.onCommand(command);
      this.socket.on('motion', this.handleMotion);
      this.socket.on('command', this.handleCommand);
    }
  }

  onKey(event, down) {
    if (this.dead || this.paused) return;
    const code = event.code;
    if (!this.el.view || this.el.view.hidden) return;
    if (code === 'ArrowLeft' || code === 'ArrowRight') {
      if (down) this.keysDown.add(code); else this.keysDown.delete(code);
      if (this.liveState()) event.preventDefault();
      return;
    }
    if (!down) {
      if (code === 'Space' && this.tap?.source === 'key') {
        event.preventDefault();
        this.tapUp();
      }
      return;
    }
    if ((code === 'Space' || code === 'Enter') && this.session.state === 'ready') {
      if (event.repeat) return;
      event.preventDefault();
      this.start();
      return;
    }
    if (code === 'Space' && this.liveState()) {
      event.preventDefault();
      if (!event.repeat) this.tapDown('key');
      return;
    }
    if (code === 'KeyB') this.recentre();
  }

  /**
   * The main shot path. The phone streams raw orientation and motion; one
   * calibrated reader per seat turns it into raise → flick → release, and the
   * session decides the result. The ball itself is fed by the rack.
   */
  onMotion(sample) {
    if (this.dead || this.paused || !sample || sample.t === undefined) return;
    const slot = Number.isInteger(sample.slot) ? sample.slot : 0;
    const active = this.session.active;
    const owner = this.players.find((p) => p.slot === active?.slot);
    if (!active || active.slot !== slot || owner?.human === false) return;
    if (!this.liveState()) return;
    if (Number.isFinite(Number(sample.beta))) this.phoneSeen = performance.now();

    const t = Number(sample.t);
    const now = performance.now();
    const existing = this.motions.get(slot);
    if (existing?.isStale(now, 420)) {
      // A long gap followed by buffered packets is stale input. Lower the
      // ball rather than letting a delayed flick decide a shot.
      if (this.session.phase === 'lifting') this.session.lower(slot);
      this.liftAt = 0;
      existing.reset();
      if (this.heldBall) existing.arm();
      existing.lastSeenAt = now;
      this.showMessage('CONNECTION STALL · RAISE AGAIN', false);
      return;
    }
    const lastT = this.lastPacketT.get(slot);
    if (Number.isFinite(lastT) && t < lastT - 500) {
      // A phone page reload/restart resets performance.now() near zero. Drop
      // the old motion instead of rejecting every future packet forever.
      this.lastPacketT.delete(slot);
      this.motions.delete(slot);
    } else if (Number.isFinite(lastT) && t <= lastT) {
      return; // stale, duplicate or out-of-order packet
    }
    this.lastPacketT.set(slot, t);

    let motion = this.motions.get(slot);
    if (!motion) {
      motion = new HoopsMotion();
      this.motions.set(slot, motion);
    }

    if (!motion.calibrated) {
      if (this.session.state === 'practice' || this.session.state === 'countdown') {
        motion.addCalibrationSample(sample);
        if (!motion.calibrated) return;
        this.sfx.chime([600, 900], { dur: 0.1, vol: 0.05 });
      } else {
        motion.calibrate(sample);
      }
      if (this.heldBall) motion.arm();
      return;
    }

    // The reader and the session must agree on whether a ball is in hand.
    if (this.heldBall && !motion.holding) motion.arm();
    if (!this.heldBall && motion.holding) motion.disarm();

    // Judge the flick from the phone's own timestamp; network jitter must not
    // change the reading.
    const reading = motion.update(sample, now);
    if (!reading) return;
    this.liveGrip = { slot, at: now, ...motion.pose };
    if (Number.isFinite(reading.meter)) {
      this.meterLive = { value: reading.meter, aim: reading.aim || 0, at: now, phase: reading.phase };
    }
    if (!this.heldBall) return;
    if (reading.raise) {
      this.session.lift(slot);
      this.liftAt = this.time;
      return;
    }
    if (reading.lower) {
      this.session.lower(slot);
      this.liftAt = 0;
      return;
    }
    if (reading.release) {
      this.fireRelease(slot, reading.release, 'motion');
    }
  }

  liveState() {
    const state = this.session.state;
    return state === 'practice' || state === 'running' || state === 'countdown';
  }

  /**
   * One release, from any source: a phone flick, a held key, a held tap on
   * the phone or a held click on the screen. The session decides the shot.
   */
  fireRelease(slot, release, source = 'motion') {
    const motion = this.motions.get(slot);
    if (this.session.state === 'countdown') {
      // The ball stays in hand; the count is not over.
      motion?.arm();
      this.showMessage('WAIT FOR GO', false);
      return null;
    }
    if (!this.heldBall) return null;
    // The packet can arrive between frames. If the wall clock is already at
    // or past zero, the shot is after the horn even though the last frame's
    // timeLeft is a sliver above it.
    if (this.session.state === 'running' && this.clockLeft(performance.now()) <= 0) {
      this.rejectHeld(slot);
      return null;
    }
    if (this.session.phase === 'held') this.session.lift(slot);
    const practice = this.session.state === 'practice';
    const event = this.session.release(slot, {
      arc: release.arc,
      power: release.power,
      aim: release.aim,
    });
    if (!event) {
      this.rejectHeld(slot);
      return null;
    }
    if (practice && source === 'motion' && motion) motion.learnFlick(release.rate);
    this.heldBall = null;
    this.liftAt = 0;
    this.shotAt = this.time;
    this.feedAt = this.time + FEED_SECONDS;
    this.meterShot = {
      value: Number.isFinite(release.rise) ? clamp(release.rise / meterMax(), 0, 1) : (this.meterLive?.value ?? 0),
      aim: clamp(release.aim || 0, -1.2, 1.2),
      power: clamp(release.power || 0, -1.2, 1.2),
      grade: event.grade,
      label: event.gradeLabel,
      hint: event.hint,
      at: this.time,
    };
    if (this.el.message) this.el.message.hidden = true;
    this.beginFlight(event);
    this.showGrade(event);
    this.socket?.emit?.('feedback', {
      type: event.perfect ? 'slice' : 'hit',
      game: 'hoops',
      grade: event.grade,
      target: slot,
    });
    return event;
  }

  /** Put a gathered ball back and clear the screen-side gather. A rejected
   *  release and a release refused at the horn must leave the same clean state. */
  rejectHeld(slot) {
    this.session.dropHeld(slot);
    this.heldBall = null;
    this.liftAt = 0;
    this.tap = null;
    this.motions.get(slot)?.disarm();
  }

  showGrade(event) {
    const perfect = event.perfect;
    const tone = perfect ? '#7ee08a' : event.grade === 'good' ? GOLD : event.grade === 'ok' ? '#8db7c7' : ORANGE;
    const text = perfect ? 'PERFECT RELEASE' : `${event.gradeLabel}${event.hint ? ` · ${event.hint}` : ''}`;
    this.floaters.add(this.w * 0.5, this.h * 0.62, text, {
      color: tone,
      size: this.w < 620 ? 20 : perfect ? 32 : 26,
      outline: 'rgba(42,43,61,0.9)',
      life: 0.9,
      vy: -40,
    });
    if (perfect) {
      this.sfx.chime([760, 1140, 1520], { dur: 0.12, vol: 0.07 });
      const hand = this.handPoint?.ball || this.handPoint?.fingertips;
      if (hand) {
        this.debris.burst(hand.x, hand.y, {
          count: 16, speed: 170, colors: ['#7ee08a', GOLD, PAPER], size: [1.5, 4.5], life: [0.3, 0.7], gravity: 120,
        });
        this.fold.burst('starPop', hand.x, hand.y, { amount: 0.6, scale: 0.7 });
      }
    } else {
      this.sfx.whoosh({ dur: 0.12, vol: 0.04, from: 240, to: 160 });
    }
  }

  /* ── tap / key / click fallback ───────────────────────────────────────── */

  tapDown(source, { aim = null, x = null } = {}) {
    if (!this.liveState() || this.tap) return;
    this.sfx.unlock();
    this.tap = { at: performance.now(), source, aim: aim ?? 0, x0: x };
    if (this.heldBall && this.session.phase === 'held') {
      this.session.lift(this.session.active.slot);
      this.liftAt = this.time;
    }
  }

  tapMove({ aim = null, x = null } = {}) {
    if (!this.tap) return;
    if (aim !== null) this.tap.aim = clamp(aim, -1, 1);
    else if (x !== null && this.tap.x0 !== null) this.tap.aim = clamp((x - this.tap.x0) / Math.max(80, this.w * 0.14), -1, 1);
  }

  tapUp({ aim = null } = {}) {
    const tap = this.tap;
    if (!tap) return;
    this.tap = null;
    if (aim !== null) tap.aim = clamp(aim, -1, 1);
    const slot = this.session.active?.slot ?? 0;
    if (!this.heldBall) return;
    const held = performance.now() - tap.at;
    const keyAim = tap.source === 'key' ? this.keyAim : tap.aim;
    this.fireRelease(slot, tapRelease(held, keyAim), tap.source);
  }

  tapMeterValue() {
    if (!this.tap) return null;
    return tapMeter(performance.now() - this.tap.at);
  }

  onCommand(command = {}) {
    if (this.dead || this.paused) return;
    const type = String(command.type || '').toLowerCase();
    const slot = Number.isInteger(command.slot) ? command.slot : null;
    if (slot !== null && this.session.active?.slot !== slot) return;
    if (type === 'pause') {
      window.dispatchEvent(new Event('paper:pause'));
      return;
    }
    // The phone's HOLD · SHOOT pad: press to raise, drag to aim, let go.
    if (type === 'hoops-tap') {
      const aim = Number.isFinite(Number(command.aim)) ? Number(command.aim) : null;
      if (command.phase === 'down') this.tapDown('phone', { aim });
      else if (command.phase === 'move') this.tapMove({ aim });
      else if (command.phase === 'up') this.tapUp({ aim });
      return;
    }
    // B/RESET starts the comfortable-grip calibration again.
    if (type === 'button' && String(command.button || '').toLowerCase() === 'b') this.recentre();
    if (type === 'hoops-grip') this.recentre();
  }

  recentre() {
    const active = this.session.active;
    if (!active) return;
    if (this.heldBall) {
      // RECALIBRATE must never leave the player holding an orphaned ball.
      // Put it back on the cardboard before opening the grip window again.
      this.session.dropHeld(active.slot);
      this.heldBall = null;
      this.liftAt = 0;
      this.showMessage('BALL RETURNED · HOLD STILL', true);
    }
    this.feedAt = this.time + 0.8;
    const motion = this.motions.get(active.slot);
    if (motion) motion.beginCalibration();
    // A reloaded phone restarts performance.now() near zero. Drop the old
    // arrival watermark so the next packet is not rejected as stale.
    this.lastPacketT.delete(active.slot);
    this.showMessage('HOLD STILL · GRIP', true);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width || this.canvas.clientWidth || 1);
    this.h = Math.max(1, rect.height || this.canvas.clientHeight || 1);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.crowd = this.makeCrowd();
  }

  makeCrowd() {
    const heads = [];
    for (let row = 0; row < 5; row += 1) {
      const y = this.h * (0.40 + row * 0.043);
      for (let i = 0; i < 24; i += 1) {
        const x = (i + 0.5) * (this.w / 24);
        // Leave a clean sightline behind the iron. The crowd is texture, not
        // camouflage: an orange ball must never disappear into a dot head.
        if (Math.abs(x - this.w * 0.5) < this.w * (row > 1 ? 0.2 : 0.15)) continue;
        heads.push({
          x: x + (wobble(row * 31 + i) - 0.5) * this.w * 0.012,
          y: y + (wobble(i * 13 + row) - 0.5) * this.h * 0.006,
          r: (1.4 + wobble(i + row * 7) * 2.1) * (this.w > 700 ? 1.3 : 0.9),
          tint: Math.floor(wobble(row * 97 + i * 11) * 5),
          seed: wobble(i * 5 + row * 19) * 6.28,
        });
      }
    }
    return heads;
  }

  /* ── input ───────────────────────────────────────────────────────────── */

  beginFlight(event) {
    const shot = event.shot;
    // The visual hand-off: the last frame's held ball (or the fingertips) is
    // where the flight is drawn from at t = 0. The world path, the scoring and
    // the timing are the solver's; only the first ~0.16 s of drawing blends
    // from the hand onto it.
    const hand = this.handPoint && this.time - this.handPoint.time < 0.1 ? this.handPoint : null;
    const flight = {
      event,
      shot,
      t: 0,
      trail: [],
      ball: { ...shot.start },
      cheered: false,
      settled: false,
      nextEvent: 0,
      perfect: Boolean(event.perfect),
      fire: Boolean(event.fire),
      handoff: hand ? { ...(hand.ball || hand.fingertips), r: hand.radius } : null,
    };
    this.flights.push(flight);
    this.netRipple = 0.3;
    // The burst marks where the ball left the hand, not the solver's point.
    const release = flight.handoff || this.project(shot.start);
    if (release) {
      this.fold.burst('creaseBoom', release.x, release.y, { amount: 0.6, scale: 0.7 });
      this.gradeFx.punch({ flash: 0.08, streaks: 0.35, registration: 0.15 });
    }
    this.sfx.whoosh({ dur: 0.27, vol: 0.08, from: 1200, to: 240 });
    this.cam.bump(0.12);
  }

  /* ── simulation ──────────────────────────────────────────────────────── */

  ballAt(shot, t) {
    // The flight is the simulated path, contacts and all.
    return pathAt(shot.path, t) || { ...shot.start };
  }

  /**
   * The rack hands the next ball over on its own: after a short beat at the
   * same rack, or once the jog to the next mark has landed. There is no
   * pickup gesture; the player's job is the raise and the flick.
   */
  feedRack() {
    const s = this.session;
    if (this.heldBall || !s.canGrab || this.time < this.feedAt) return;
    if (this.travel && this.time - this.travel.at < this.travel.dur) return;
    const slot = s.active?.slot ?? 0;
    const grabbed = s.grab(slot);
    if (!grabbed) return;
    this.heldBall = grabbed.ball;
    this.grabAt = this.time;
    this.liftAt = 0;
    this.motions.get(slot)?.arm();
    if (this.tap) {
      // A key or pad already held: the raise starts with the new ball.
      this.tap.at = performance.now();
      s.lift(slot);
      this.liftAt = this.time;
    }
    this.sfx.tone({ type: 'sine', from: 140, to: 90, dur: 0.08, vol: 0.05 });
    this.sfx.chime([360, 520], { dur: 0.06, vol: 0.035 });
  }

  /* ── booth, crowd and court sounds ──────────────────────────────────── */

  pushCalls(lines = []) {
    for (const text of lines.slice(0, 3)) this.calls.push(text);
    // Never let the booth fall behind the play.
    while (this.calls.length > 4) this.calls.shift();
  }

  updateCalls(dt) {
    if (this.call) {
      this.call.t += dt;
      if (this.call.t >= this.call.dur) this.call = null;
    }
    if (!this.call && this.calls.length) {
      const text = this.calls.shift();
      const big = /!|BEATER|FIRE|SPLASH|CLEAN RACK|GO/.test(text);
      this.call = { text, t: 0, dur: this.calls.length ? 0.62 : 0.95, big };
    }
  }

  crowdRoar(level = 0.5) {
    this.hype = clamp(Math.max(this.hype, level), 0, 1);
    this.sfx.whoosh({ dur: 0.7 + level * 0.8, vol: 0.03 + level * 0.06, from: 900, to: 380 });
    this.sfx.whoosh({ dur: 0.5 + level * 0.6, vol: 0.02 + level * 0.04, from: 2400, to: 1200, delay: 0.05 });
    // A few paper claps on the big ones.
    if (level > 0.6) {
      for (let i = 0; i < 5; i += 1) {
        this.sfx.whoosh({ dur: 0.05, vol: 0.03, from: 2600, to: 1800, delay: 0.12 + i * 0.11 + Math.random() * 0.04 });
      }
    }
  }

  rimSound(speed = 3) {
    const k = clamp(speed / 7, 0.15, 1);
    this.sfx.tone({ type: 'triangle', from: 880, to: 660, dur: 0.18, vol: 0.03 + k * 0.05 });
    this.sfx.tone({ type: 'sine', from: 1390, to: 1010, dur: 0.12, vol: 0.015 + k * 0.025 });
  }

  boardSound(speed = 4) {
    const k = clamp(speed / 9, 0.2, 1);
    this.sfx.whoosh({ dur: 0.12, vol: 0.05 + k * 0.06, from: 420, to: 160 });
    this.sfx.tone({ type: 'square', from: 150, to: 90, dur: 0.1, vol: 0.02 + k * 0.02 });
  }

  netSound(clean = true) {
    this.sfx.whoosh({ dur: clean ? 0.32 : 0.24, vol: clean ? 0.11 : 0.08, from: 3200, to: 1400 });
    this.sfx.whoosh({ dur: clean ? 0.22 : 0.16, vol: clean ? 0.05 : 0.035, from: 1800, to: 900, delay: 0.03 });
  }

  floorSound(speed = 3) {
    const k = clamp(speed / 6, 0.1, 1);
    this.sfx.tone({ type: 'sine', from: 110, to: 48, dur: 0.08, vol: 0.02 + k * 0.04 });
  }

  update(dt, wallDt = dt) {
    // Animations are capped so a tab that was hidden does not teleport the
    // avatar; the host clock is not. A 1.5 s stall must consume 1.5 s.
    if (this.session.state === 'running' || this.session.state === 'countdown') this.session.update(wallDt);
    this.feedRack();
    this.keyAim += ((this.keysDown.has('ArrowRight') ? 0.75 : 0) - (this.keysDown.has('ArrowLeft') ? 0.75 : 0) - this.keyAim) * (1 - Math.exp(-dt * 10));
    this.hype = Math.max(0, this.hype - dt * 0.22);
    this.countdownPop = Math.max(0, this.countdownPop - dt * 2.2);
    this.updateCalls(dt);

    const active = this.session.active;
    const visual = this.visualStation();
    // A spring-damped rig, not a fixed-rate lerp: the camera starts moving with
    // the avatar, overshoots by a hair, and is settled again before the next
    // gather. The station's line to the hoop sets the target, so corner marks
    // get their own over-the-shoulder frame instead of the same centre cut.
    const pose = this.cameraPose(visual);
    const stiffness = 34;
    const damping = 11.2;
    this.camVX += ((pose.x - this.camX) * stiffness - this.camVX * damping) * dt;
    this.camVZ += ((pose.z - this.camZ) * stiffness - this.camVZ * damping) * dt;
    this.camX += this.camVX * dt;
    this.camZ += this.camVZ * dt;
    this.camY += (pose.y - this.camY) * (1 - Math.exp(-dt * 7));
    this.camTargetY += (pose.targetY - this.camTargetY) * (1 - Math.exp(-dt * 6));
    this.camPose = pose;
    this.cam.update(dt);
    this.debris.update(dt);
    this.floaters.update(dt);
    this.fold.update(dt, { floor: this.h * 0.93, width: this.w, height: this.h });
    this.gradeFx.update(dt);
    if (this.board.update(dt, { floor: this.h * 0.94, left: 6, right: this.w - 6 })) {
      const p = this.project({ x: 0, y: 3.3, z: -0.56 });
      if (p) this.fold.burst('starPop', p.x, p.y, { amount: 0.8, scale: 0.8 });
    }

    if (this.flights.length) this.updateFlights(dt);

    this.netRipple = Math.max(0, this.netRipple - dt * 2.8);
    this.rimPulse = Math.max(0, this.rimPulse - dt * 1.9);
    this.rimShake = Math.max(0, this.rimShake - dt * 6);
    this.screenFlash = Math.max(0, this.screenFlash - dt * 3.2);
    this.introT = Math.max(0, this.introT - dt);
    this.ballSpin += dt * (this.flights.length ? 10 : 1.4);

    if (this.el.message && this.time > this.messageUntil) {
      this.el.message.hidden = true;
    }

    if (this.summary && !this.onEndCalled && this.time >= this.endAt) {
      this.onEndCalled = true;
      this.onEnd(this.summary);
    }

    if (active && this.session.state !== 'over') {
      this.updateHud();
    }
  }

  updateFlights(dt) {
    if (!this.flights.length) return;
    this.ballSpin += dt * 17;
    for (let i = this.flights.length - 1; i >= 0; i -= 1) {
      const flight = this.flights[i];
      flight.t += dt;
      const shot = flight.shot;
      flight.ball = this.ballAt(shot, flight.t);
      // Contacts play back at the moment they happened in the simulation.
      while (flight.nextEvent < shot.events.length && shot.events[flight.nextEvent].t <= flight.t) {
        this.onContact(flight, shot.events[flight.nextEvent]);
        flight.nextEvent += 1;
      }
      if (!flight.cheered && flight.t >= shot.resolveAt) {
        flight.cheered = true;
        this.celebrate(flight.event);
      }
      if (!flight.settled && flight.t >= shot.resolveAt + 0.12) {
        flight.settled = true;
        this.session.settle(flight.event.id);
        if (!shot.made) this.cam.bump(0.1);
      }
      if (flight.t >= Math.min(shot.duration, shot.resolveAt + 1.6) + 0.2) this.flights.splice(i, 1);
    }
  }

  onContact(flight, contact) {
    const shot = flight.shot;
    if (contact.type === 'rim') {
      this.rimSound(contact.speed);
      this.rimShake = Math.min(1.2, this.rimShake + 0.5 + contact.speed * 0.08);
      this.netRipple = Math.max(this.netRipple, 0.4);
      const p = this.project(contact);
      if (p) {
        this.debris.burst(p.x, p.y, { count: 5, speed: 90, colors: [ORANGE, CREAM], size: [1, 3], life: [0.2, 0.45] });
      }
      // A ball rolling round the iron gets the crowd on its feet.
      if (!flight.ooh) {
        flight.ooh = true;
        this.hype = Math.max(this.hype, 0.35);
      }
    } else if (contact.type === 'board') {
      this.boardSound(contact.speed);
      // Only a real board clip on a miss dents the glass, and only where it hit.
      if (!shot.made && boardChipPoint(shot)) this.chipBoard(contact);
      this.cam.bump(0.06);
    } else if (contact.type === 'score') {
      this.netSound(contact.clean);
      this.netRipple = contact.clean ? 1.5 : 1.05;
      this.rimPulse = 1;
    } else if (contact.type === 'floor') {
      this.floorSound(contact.speed);
    }
  }

  /* ── feedback ───────────────────────────────────────────────────────── */

  celebrate(event) {
    const shot = event.shot;
    const point = this.project({ x: 0, y: 3.35, z: 0 }) || { x: this.w / 2, y: this.h * 0.4, s: 1 };
    const made = shot.made;
    const swish = shot.swish;
    const splash = Boolean(shot.splash);
    const points = event.points || 0;
    const color = splash ? '#bff4f6' : swish ? GOLD : PAPER;
    const size = this.w < 620 ? 19 : 26;

    // Points pop off the rim; the booth banner carries the words.
    if (made && points > 0) {
      this.floaters.add(point.x, point.y - 22, `+${points}`, {
        color, size, outline: 'rgba(42,43,61,0.9)', life: 1.1, vy: -44,
      });
    }
    if (!event.practice) {
      if (made) this.crowdRoar(splash || swish ? 0.75 : 0.45);
      else if (shot.kind === 'in-and-out' || shot.rimHits > 1) {
        // The crowd's groan on a ball that rolled round and out.
        this.sfx.tone({ type: 'triangle', from: 330, to: 210, dur: 0.5, vol: 0.035 });
        this.hype = Math.max(this.hype, 0.3);
      }
    }

    if (made) {
      // The shot clip is for the athlete, not the scoreboard: a short, broad
      // paper celebration after the ball has actually crossed the iron.
      this.celebration = {
        slot: event.slot ?? this.session.active?.slot ?? 0,
        at: this.time,
        duration: 1.1,
      };
      this.sfx.chime(
        splash ? [520, 780, 1040, 1560] : swish ? [660, 880, 1320] : [440, 580],
        { dur: 0.16, vol: swish || splash ? 0.1 : 0.07 },
      );
      this.cam.bump(swish || splash ? 0.3 : 0.14);
      this.netRipple = splash ? 1.5 : swish ? 1.25 : 0.9;
      this.rimPulse = 1;
      this.debris.burst(point.x, point.y, {
        count: splash ? 34 : swish ? 15 : 7,
        speed: splash ? 300 : swish ? 210 : 120,
        colors: splash ? ['#2c8f9e', '#bff4f6', GOLD, PAPER] : swish ? [GOLD, PAPER, ORANGE] : [CREAM, PAPER],
        size: [1.8, splash ? 7 : 5],
        life: [0.45, splash ? 1.3 : 1],
        gravity: splash ? 210 : 280,
      });
      if (splash) {
        // A deep Splash Shot throws a fistful of cut-paper droplets, not the
        // tight swish confetti.
        this.fold.burst('confetti', point.x, point.y - 34, { scale: 1.25, amount: 1.5 });
        this.fold.burst('paperFirework', point.x, point.y - 46, { scale: 1.1, amount: 1.2 });
        this.screenFlash = 0.2;
      }
      if (swish || splash) this.screenFlash = Math.max(this.screenFlash, 0.14);
      this.fold.burst(swish ? 'creaseBoom' : 'confetti', point.x, point.y - 30, {
        scale: swish ? 0.9 : 0.8,
        amount: swish ? 0.8 : 0.7,
      });
      this.gradeFx.punch({
        flash: swish || splash ? 0.2 : 0.08,
        streaks: swish || splash ? 0.9 : 0.3,
        ink: swish || splash ? 0.18 : 0.05,
        registration: swish || splash ? 0.5 : 0.2,
      });
    } else {
      // The athlete reacts before the effects take over: a short head-drop and
      // knee settle, not a frozen follow-through. The shot clip is not a miss.
      this.missReaction = {
        slot: event.slot ?? this.session.active?.slot ?? 0,
        at: this.time,
      };
      this.sfx.whoosh({ dur: 0.2, vol: 0.06, from: 380, to: 120 });
      // The board clip (if any) already dented the glass at contact time.
      this.fold.burst('inkSplat', point.x, point.y + 10, { scale: 0.9, amount: 0.75, tint: '#2a2b3d' });
      this.gradeFx.punch({ flash: 0.06, ink: 0.4 });
      this.debris.burst(point.x, point.y, {
        count: 5,
        speed: 70,
        colors: [CREAM, PAPER],
        size: [1, 3],
        life: [0.35, 0.7],
      });
      this.cam.bump(0.08);
    }

  }

  showMessage(text, big = false) {
    if (!this.el.message) return;
    this.el.message.textContent = text;
    this.el.message.hidden = false;
    this.el.message.classList.toggle('big', big);
    this.messageUntil = this.time + (big ? 0.9 : 0.65);
  }

  updateHud() {
    if (!this.el.hud) return;
    const session = this.session;
    const active = session.active;
    const station = this.station();
    const two = this.players.length > 1;
    const practice = session.state === 'practice';
    const activeIndex = session.players.findIndex((p) => p.slot === active?.slot);
    const makes = active?.makes ?? 0;
    const attempts = active?.attempts ?? 0;
    const left = session.ballsLeftAtStation;
    const held = this.heldBall;
    let next = null;
    try {
      next = ballAt(station, session.takenAtStation[session.station], this.moneyRack);
    } catch { next = null; }
    const ball = held || next;
    this.el.hud.dataset.practice = practice ? '1' : '0';

    if (this.el.time) this.el.time.textContent = practice ? String(Math.max(0, session.practiceLeft)) : String(Math.ceil(session.timeLeft));
    this.el.hud.dataset.fire = session.active?.onFire ? '1' : '0';
    if (this.el.timeLabel) this.el.timeLabel.textContent = practice ? 'PRACTICE ·' : 'TIME';
    if (this.el.timeUnit) this.el.timeUnit.textContent = practice ? 'SHOTS LEFT' : 'sec';
    if (this.el.rackLabel) this.el.rackLabel.textContent = station.kind === 'splash' ? 'SPOT' : 'RACK';
    if (this.el.spot) {
      this.el.spot.textContent = station.kind === 'splash' ? '3PT' : `${station.rack + 1}/${RACKS.length}`;
    }

    if (two) {
      if (this.el.scoreLabel) this.el.scoreLabel.textContent = 'P1 · P2';
      if (this.el.score) this.el.score.textContent = `${session.players[0]?.score ?? 0}–${session.players[1]?.score ?? 0}`;
      if (this.el.turn) this.el.turn.textContent = `${shortName(active?.name || 'P1')} BALL`;
      if (this.el.streak) this.el.streak.textContent = `P${Number(active?.slot) + 1} · ${makes}/${attempts}`;
    } else {
      if (this.el.scoreLabel) this.el.scoreLabel.textContent = 'SCORE';
      if (this.el.score) this.el.score.textContent = String(session.players[activeIndex]?.score ?? 0);
      if (this.el.turn) this.el.turn.textContent = practice
        ? 'PRACTICE'
        : (station.kind === 'splash' ? `${station.label} · 3 PTS` : `${station.label}${station.rack === this.moneyRack ? ' · MONEY' : ''}`);
      if (this.el.streak) this.el.streak.textContent = practice
        ? `${Math.max(0, session.practiceLeft)} LEFT`
        : `${left} LEFT`;
    }

    if (this.el.ball) {
      this.el.ball.textContent = ball ? `${ball.label} · ${ball.value || '—'}` : `${left} LEFT`;
      this.el.ball.dataset.type = ball?.id || 'none';
    }
    const gripLocked = this.gripLockedFor(active?.slot);
    const phoneLive = performance.now() - this.phoneSeen < 1500;
    if (this.el.phase) {
      this.el.phase.textContent = session.buzzer ? 'BUZZER · SETTLE'
        : session.state === 'countdown' ? (held ? 'GET SET · RAISE' : 'GET SET')
          : phoneLive && !gripLocked ? 'HOLD STILL'
            : !held ? 'NEXT BALL'
              : session.phase === 'lifting' ? 'FLICK!'
                : 'RAISE';
      this.el.phase.dataset.phase = session.phase;
    }
    if (this.el.grip) {
      this.el.grip.textContent = session.active?.onFire ? 'ON FIRE'
        : !phoneLive ? 'SPACE · CLICK · PAD'
          : gripLocked ? 'GRIP LOCKED' : 'HOLD STILL';
      this.el.grip.dataset.locked = gripLocked || !phoneLive ? '1' : '0';
      this.el.grip.dataset.fire = session.active?.onFire ? '1' : '0';
    }

    this.trackDots.forEach((dot, i) => {
      dot.classList.toggle('on', i === session.station);
      dot.classList.toggle('done', i < session.station);
      dot.classList.toggle('you', i === session.station && (session.state === 'running' || practice) && !this.flights.length);
      const dotStation = STATIONS[i];
      dot.classList.toggle('money', dotStation.kind === 'rack' && dotStation.rack === this.moneyRack);
      dot.classList.toggle('splash', dotStation.kind === 'splash');
    });
  }

  /* ── camera / projection ────────────────────────────────────────────── */

  project(point) {
    const fn = this.projection;
    return fn ? fn(point.x, point.y, point.z) : null;
  }

  rebuildProjection() {
    this.projection = makeProjection(
      this.w, this.h,
      this.camX,
      this.camY,
      this.camZ,
      this.camTargetY,
      this.cam.x, this.cam.y,
    );
  }

  /* ── render ─────────────────────────────────────────────────────────── */

  loop(now) {
    if (this.dead) return;
    const wallDt = Math.max(0.0001, (now - this.last) / 1000);
    const dt = Math.min(0.05, wallDt);
    this.last = now;
    if (!this.paused) {
      this.time += dt;
      this.update(dt, wallDt);
    } else {
      // A pause is the one thing that does stop the host clock: on resume,
      // start from now rather than billing the player for the pause.
      this.last = now;
    }
    this.render();
    this.frame = requestAnimationFrame(this.loop);
  }

  render() {
    const ctx = this.ctx;
    const { w, h } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    this.rebuildProjection();
    this.drawArena(ctx);
    this.drawCrowd(ctx);

    this.cam.apply(ctx);
    this.drawCourt(ctx);
    this.drawBasketballHoop(ctx);
    this.drawRacks(ctx);
    this.drawShooter(ctx);
    this.drawBallPath(ctx);
    this.drawBall(ctx);
    this.cam.release(ctx);

    this.drawBench(ctx);
    this.drawEffects(ctx);
    this.fold.draw(ctx);
    this.drawMeter(ctx);
    this.drawCall(ctx);
    this.drawCountdown(ctx);
    this.drawOverlays(ctx);
    this.gradeFx.draw(ctx, w, h, { source: this.canvas });
  }

  /**
   * Knock a hole in the voxel backboard where the ball hit it. The hole shows
   * the card underneath, and the board folds itself shut again after a beat.
   */
  chipBoard(ball) {
    if (!ball) return [];
    const { removed, point } = this.board.chipAt(ball.x, ball.y, {
      seed: this.time * 13,
      project: (x, y) => this.project({ x, y, z: -0.56 }),
    });
    if (!removed.length) return [];
    if (point) {
      this.fold.burst('creaseBoom', point.x, point.y, { amount: 0.45, scale: 0.65 });
      this.fold.burst('dust', point.x, point.y, { amount: 0.7, scale: 0.8 });
      this.gradeFx.punch({ flash: 0.08, ink: 0.18, streaks: 0.3 });
    }
    return removed;
  }

  drawArena(ctx) {
    const { w, h } = this;
    const wall = ctx.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, '#1d2238');
    wall.addColorStop(0.14, '#2b3047');
    wall.addColorStop(0.17, '#f2e2c4');
    wall.addColorStop(0.57, '#ecdcbd');
    wall.addColorStop(1, '#d6bd96');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, w, h);

    // The valance and truss: a paper gym has a dark band of hanging cloth.
    ctx.fillStyle = NAVY;
    ctx.fillRect(0, 0, w, h * 0.145);
    ctx.fillStyle = NAVY_LIGHT;
    ctx.fillRect(0, h * 0.118, w, h * 0.022);
    ctx.strokeStyle = 'rgba(255, 249, 233, 0.18)';
    ctx.lineWidth = Math.max(1, h * 0.0015);
    for (let x = -w * 0.05; x < w * 1.05; x += w * 0.075) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h * 0.05, h * 0.138);
      ctx.stroke();
    }
    // Lamps in the roof beam.
    for (let i = 0; i < 5; i += 1) {
      const lx = w * (0.12 + i * 0.19);
      const ly = h * 0.045;
      glow(ctx, lx, ly, Math.max(12, h * 0.04), '#ffe3a0', 0.16);
      ctx.fillStyle = '#ffe6ae';
      ctx.beginPath();
      ctx.ellipse(lx, ly, Math.max(4, w * 0.006), Math.max(2, h * 0.004), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(30, 26, 22, 0.55)';
      ctx.lineWidth = Math.max(1, w * 0.0015);
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, ly - h * 0.003);
      ctx.stroke();
    }

    // Windows: a strip of cool sky cut into the warm wall.
    const winTop = h * 0.185;
    const winH = h * 0.105;
    const winY = winTop;
    for (let i = 0; i < 4; i += 1) {
      const gap = w * 0.035;
      const panel = (w * 0.7 - gap * 3) / 4;
      const x = w * 0.15 + i * (panel + gap);
      const sky = ctx.createLinearGradient(0, winY, 0, winY + winH);
      sky.addColorStop(0, '#9fd2df');
      sky.addColorStop(1, '#d7eef0');
      ctx.fillStyle = sky;
      ctx.fillRect(x, winY, panel, winH);
      ctx.strokeStyle = 'rgba(42, 43, 61, 0.34)';
      ctx.lineWidth = Math.max(1.5, h * 0.0024);
      ctx.strokeRect(x, winY, panel, winH);
      ctx.lineWidth = Math.max(1, h * 0.0015);
      ctx.beginPath();
      ctx.moveTo(x + panel / 2, winY);
      ctx.lineTo(x + panel / 2, winY + winH);
      ctx.stroke();
      // Paper clouds in the window.
      ctx.fillStyle = 'rgba(255, 253, 247, 0.72)';
      for (let c = 0; c < 2; c += 1) {
        const cx = x + panel * (0.26 + c * 0.45);
        const cy = winY + winH * (0.3 + c * 0.2);
        ctx.beginPath();
        ctx.ellipse(cx, cy, panel * 0.12, winH * 0.07, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Wall title, slightly behind the backboard. It is a folded banner, not a
    // scoreboard: the HUD handles the numbers.
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `900 ${Math.round(Math.min(w * 0.06, h * 0.09))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255, 253, 247, 0.52)';
    ctx.fillText('THE PAPER FOLD', w / 2 + 2, h * 0.345 + 2);
    ctx.fillStyle = 'rgba(42, 43, 61, 0.16)';
    ctx.fillText('THE PAPER FOLD', w / 2, h * 0.345);
    ctx.restore();

    // Hanging banners on either side of the hoop.
    this.drawBanner(ctx, w * 0.065, h * 0.18, w * 0.07, h * 0.25, 'HOME', ORANGE);
    this.drawBanner(ctx, w * 0.865, h * 0.18, w * 0.07, h * 0.25, 'FOLD', NAVY_LIGHT);

    // Pennant string.
    ctx.strokeStyle = 'rgba(42, 43, 61, 0.28)';
    ctx.lineWidth = Math.max(1, h * 0.0014);
    ctx.beginPath();
    for (let x = 0; x <= w; x += 8) {
      const y = h * 0.315 + Math.sin(x * 0.02) * h * 0.008;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i < 18; i += 1) {
      const x = (i + 0.35) * w / 18;
      const y = h * 0.315 + Math.sin(x * 0.02) * h * 0.008;
      const color = i % 3 === 0 ? ORANGE : i % 3 === 1 ? GOLD : '#d9c6a4';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.027, y + h * 0.006);
      ctx.lineTo(x + w * 0.012, y + h * 0.032);
      ctx.closePath();
      ctx.fill();
    }

    // Lower wall panels and a painted stripe behind the bleachers.
    ctx.fillStyle = 'rgba(42, 43, 61, 0.08)';
    for (let x = 0; x < w; x += w * 0.05) {
      ctx.fillRect(x, h * 0.34, w * 0.012, h * 0.2);
    }
    ctx.fillStyle = 'rgba(255, 106, 61, 0.14)';
    ctx.fillRect(0, h * 0.36, w, h * 0.018);

    // The bleachers sit on the lower wall, with the court painted over their
    // feet. The steps run behind the players.
    ctx.fillStyle = NAVY_LIGHT;
    ctx.fillRect(0, h * 0.39, w, h * 0.31);
    for (let i = 0; i < 5; i += 1) {
      const y = h * 0.39 + i * h * 0.055;
      ctx.fillStyle = i % 2 ? '#2a3049' : '#252a41';
      ctx.fillRect(0, y, w, h * 0.05);
      ctx.fillStyle = 'rgba(255, 253, 247, 0.055)';
      ctx.fillRect(0, y + h * 0.012, w, h * 0.006);
    }
    ctx.strokeStyle = 'rgba(255, 253, 247, 0.1)';
    ctx.lineWidth = Math.max(1, h * 0.0012);
    for (let x = 0; x < w; x += w * 0.035) {
      ctx.beginPath();
      ctx.moveTo(x, h * 0.39);
      ctx.lineTo(x - w * 0.03, h * 0.69);
      ctx.stroke();
    }

    // A warm pool of light falls from the roof onto centre court.
    const pool = ctx.createRadialGradient(w / 2, h * 0.4, 10, w / 2, h * 0.4, Math.max(w, h) * 0.7);
    pool.addColorStop(0, 'rgba(255, 236, 187, 0.12)');
    pool.addColorStop(0.55, 'rgba(255, 214, 156, 0.035)');
    pool.addColorStop(1, 'rgba(30, 24, 18, 0)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, w, h);
  }

  drawBanner(ctx, x, y, w, h, text, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, h * 0.86);
    ctx.lineTo(w * 0.5, h);
    ctx.lineTo(0, h * 0.86);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(42, 43, 61, 0.38)';
    ctx.lineWidth = Math.max(1, w * 0.02);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 253, 247, 0.92)';
    ctx.textAlign = 'center';
    ctx.font = `900 ${Math.max(10, Math.round(w * 0.27))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(text, w * 0.5, h * 0.34);
    ctx.restore();
  }

  drawCrowd(ctx) {
    if (!this.crowd.length) return;
    const rim = this.project({ x: 0, y: 3.1, z: 0 });
    const palettes = ['#c7916b', '#d5b272', '#d8c8aa', '#8db7c7', '#b9a98f', '#4a5066'];
    for (const head of this.crowd) {
      // The crowd stands up with the hype: faster, higher bobs.
      const hype = this.hype;
      const bob = Math.sin(this.time * (1.3 + hype * 9) + head.seed) * head.r * (0.28 + hype * 1.4)
        - hype * head.r * 0.6;
      const nearRim = rim
        ? Math.abs(head.x - rim.x) < this.w * 0.22 && Math.abs(head.y + bob - rim.y) < this.h * 0.24
        : false;
      ctx.save();
      ctx.globalAlpha = nearRim ? 0.22 : 0.48 + this.hype * 0.2;
      ctx.translate(head.x, head.y + bob);
      ctx.fillStyle = palettes[head.tint % palettes.length];
      ctx.beginPath();
      ctx.arc(0, 0, head.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(42, 43, 61, 0.62)';
      ctx.beginPath();
      ctx.arc(0, -head.r * 0.35, head.r * 0.55, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 253, 247, 0.56)';
      ctx.beginPath();
      ctx.arc(-head.r * 0.25, head.r * 0.02, Math.max(0.6, head.r * 0.1), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // A soft paper haze behind the iron separates the rim and the ball from
    // the bleacher pattern without introducing a flat HUD panel.
    if (rim) {
      const radius = Math.min(this.w, this.h) * 0.34;
      const halo = ctx.createRadialGradient(rim.x, rim.y, radius * 0.08, rim.x, rim.y, radius);
      halo.addColorStop(0, 'rgba(250, 238, 214, 0.5)');
      halo.addColorStop(0.58, 'rgba(246, 230, 201, 0.26)');
      halo.addColorStop(1, 'rgba(246, 230, 201, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(rim.x, rim.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawCourt(ctx) {
    const station = this.station();
    const hoopFloor = this.project({ x: 0, y: 0, z: 0 });
    if (!hoopFloor) return;
    // The screen owns the board floor; a projected polygon would disappear
    // behind the camera when a corner station sits close to it. Fill below the
    // free-throw line and let the projected markings sit on top.
    const floorY = clamp(
      hoopFloor.y - this.h * 0.025,
      this.h * 0.55,
      this.h * 0.78,
    );
    const wash = ctx.createLinearGradient(0, floorY, 0, this.h);
    wash.addColorStop(0, '#c9ab80');
    wash.addColorStop(0.3, '#e4caa0');
    wash.addColorStop(1, '#f4e4c4');
    ctx.fillStyle = wash;
    ctx.fillRect(0, floorY, this.w, this.h - floorY);

    // Painted boards converge toward the hoop: screen-space planks are enough
    // and never clip at the near corners.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, floorY, this.w, this.h - floorY);
    ctx.clip();
    ctx.strokeStyle = 'rgba(42, 43, 61, 0.12)';
    ctx.lineWidth = Math.max(1, this.h * 0.0011);
    for (let i = -7; i <= 7; i += 1) {
      ctx.beginPath();
      ctx.moveTo(this.w * 0.5 + i * this.w * 0.016, floorY);
      ctx.lineTo(this.w * 0.5 + i * this.w * 0.115, this.h);
      ctx.stroke();
    }
    for (let i = 1; i < 8; i += 1) {
      const y = floorY + (this.h - floorY) * (i / 8) ** 1.7;
      ctx.strokeStyle = 'rgba(255, 253, 247, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(this.w, y);
      ctx.stroke();
    }
    paperGrain(ctx, 0, floorY, this.w, this.h - floorY, 0.11);
    ctx.restore();

    // A dark apron under the baseline gives the paper floor an edge.
    ctx.fillStyle = 'rgba(42, 43, 61, 0.09)';
    ctx.fillRect(0, floorY, this.w, Math.max(2, this.h * 0.004));

    // Key paint and lines.
    const key = [
      [-2.45, -4.7], [2.45, -4.7], [2.45, 5.8], [-2.45, 5.8],
    ].map(([x, z]) => this.project({ x, y: 0.002, z }));
    if (!key.some((p) => !p)) {
      poly(ctx, key, { fill: 'rgba(255, 106, 61, 0.22)', stroke: 'rgba(217, 75, 37, 0.85)', width: Math.max(1.5, this.h * 0.0019) });
    }

    const floorLine = (x1, z1, x2, z2, color, width, alpha = 0.75) => {
      const a = this.project({ x: x1, y: 0.003, z: z1 });
      const b = this.project({ x: x2, y: 0.003, z: z2 });
      if (a && b) strokePath(ctx, [a, b], color, width, alpha);
    };

    floorLine(-12, -4.7, 12, -4.7, INK, Math.max(2, this.h * 0.0025), 0.85);
    floorLine(-9.2, -4.7, -9.2, station.z + 5.4, INK, Math.max(1.4, this.h * 0.0018), 0.6);
    floorLine(9.2, -4.7, 9.2, station.z + 5.4, INK, Math.max(1.4, this.h * 0.0018), 0.6);
    floorLine(-12, -4.7, -12, station.z + 5.4, CREAM, Math.max(1, this.h * 0.0012), 0.35);
    floorLine(12, -4.7, 12, station.z + 5.4, CREAM, Math.max(1, this.h * 0.0012), 0.35);

    // Three-point arc: a semicircle drawn in the floor plane.
    const arc = [];
    for (let i = 0; i <= 40; i += 1) {
      const a = (i / 40) * Math.PI;
      arc.push(this.project({ x: Math.cos(a) * 5.2, y: 0.003, z: Math.sin(a) * 5.2 }));
    }
    if (!arc.some((p) => !p)) {
      strokePath(ctx, arc, ORANGE_DEEP, Math.max(2, this.h * 0.0022), 0.78);
    }
    floorLine(-5.2, -4.7, -5.2, 0, ORANGE_DEEP, Math.max(2, this.h * 0.0022), 0.78);
    floorLine(5.2, -4.7, 5.2, 0, ORANGE_DEEP, Math.max(2, this.h * 0.0022), 0.78);

    // Free-throw circle.
    const ring = [];
    for (let i = 0; i <= 36; i += 1) {
      const a = (i / 36) * Math.PI * 2;
      ring.push(this.project({ x: Math.cos(a) * 1.8, y: 0.003, z: 5.8 + Math.sin(a) * 1.8 }));
    }
    if (!ring.some((p) => !p)) {
      strokePath(ctx, ring, INK, Math.max(1.2, this.h * 0.0016), 0.65, true);
    }

    // Every shooting station is painted onto the floor; the active one gets a
    // warm paper ring so the next shot is obvious from the sofa.
    STATIONS.forEach((spot, index) => {
      const p = this.project({ x: spot.x, y: 0.004, z: spot.z });
      if (!p) return;
      const active = index === this.session.station;
      ctx.save();
      ctx.globalAlpha = active ? 0.95 : 0.45;
      ctx.translate(p.x, p.y);
      ctx.scale(1, 0.38);
      ctx.strokeStyle = active ? ORANGE : INK_SOFT;
      ctx.lineWidth = Math.max(1.2, this.h * 0.0018 * (active ? 1.5 : 1));
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(5, p.s * 0.32), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });

    // The baseline and the centre-court mark.
    floorLine(-6.72, station.z + 5.4, 6.72, station.z + 5.4, CREAM, Math.max(1, this.h * 0.0012), 0.28);
  }


  /**
   * The arena hoop: a pro-glass backboard in a steel frame, a padded stanchion,
   * an orange rim, a woven net and a shot clock. The board is still the
   * destructible PaperBoard, but the cells now read as a sheet of glass with a
   * hole knocked through it rather than a wall of voxels.
   */
  drawBasketballHoop(ctx) {
    const { w, h } = this;
    const line = Math.max(1.5, h * 0.0021);
    const rimY = HOOPS.rim;
    const rimR = HOOPS.rimRadius;
    const toBoard = (x, y) => this.project({ x, y, z: -0.56 });

    // The stanchion footprint and its shadow.
    const base = this.project({ x: 0, y: 0.02, z: -1.62 });
    if (base) {
      ctx.save();
      ctx.translate(base.x, base.y);
      ctx.scale(1, 0.24);
      ctx.fillStyle = 'rgba(42,43,61,0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(26, base.s * 0.72), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // A wide, padded base plate with two feet.
      const baseW = Math.max(32, base.s * 0.62);
      const baseH = Math.max(6, base.s * 0.1);
      ctx.fillStyle = '#363d55';
      ctx.strokeStyle = 'rgba(255,253,247,0.32)';
      ctx.lineWidth = Math.max(1, line * 0.7);
      ctx.beginPath();
      ctx.roundRect(base.x - baseW * 0.62, base.y - baseH * 0.7, baseW * 1.24, baseH, baseH * 0.38);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(base.x - baseW * 0.88, base.y - baseH * 0.2, baseW * 0.58, baseH * 0.72, baseH * 0.26);
      ctx.roundRect(base.x + baseW * 0.3, base.y - baseH * 0.2, baseW * 0.58, baseH * 0.72, baseH * 0.26);
      ctx.fill();
    }

    // Two uprights and the lattice between them.
    const bottomL = this.project({ x: -0.13, y: 0.2, z: -1.62 });
    const bottomR = this.project({ x: 0.13, y: 0.2, z: -1.62 });
    const topL = this.project({ x: -0.11, y: 4.36, z: -1.62 });
    const topR = this.project({ x: 0.11, y: 4.36, z: -1.62 });
    if (bottomL && bottomR && topL && topR) {
      strokePath(ctx, [bottomL, topL], '#4a5066', Math.max(8, h * 0.012), 1);
      strokePath(ctx, [bottomR, topR], '#4a5066', Math.max(8, h * 0.012), 1);
      strokePath(ctx, [bottomL, topL], 'rgba(255,253,247,0.3)', Math.max(1.2, line * 0.7), 0.7);
      strokePath(ctx, [bottomR, topR], 'rgba(255,253,247,0.3)', Math.max(1.2, line * 0.7), 0.7);
      // Cross-braces, alternating like a folded ladder.
      for (let i = 0; i < 5; i += 1) {
        const k0 = i / 5;
        const k1 = (i + 1) / 5;
        const a = this.project({ x: -0.13 + 0.02 * k0, y: 0.55 + k0 * 2.2, z: -1.62 });
        const b = this.project({ x: 0.13 - 0.02 * k1, y: 0.55 + k1 * 2.2, z: -1.62 });
        const c = this.project({ x: 0.13 - 0.02 * k0, y: 0.55 + k0 * 2.2, z: -1.62 });
        const d = this.project({ x: -0.13 + 0.02 * k1, y: 0.55 + k1 * 2.2, z: -1.62 });
        if (a && b) strokePath(ctx, [a, b], 'rgba(255,253,247,0.22)', Math.max(0.8, line * 0.5), 0.75);
        if (c && d) strokePath(ctx, [c, d], 'rgba(255,253,247,0.18)', Math.max(0.8, line * 0.5), 0.75);
      }
      // The arm out to the board, with a folded brace underneath.
      const armBack = this.project({ x: 0, y: 3.9, z: -1.62 });
      const armFront = this.project({ x: 0, y: 3.24, z: -0.58 });
      if (armBack && armFront) {
        strokePath(ctx, [armBack, armFront], '#4a5066', Math.max(4, h * 0.0065), 1);
        const brace = this.project({ x: 0, y: 2.74, z: -1.14 });
        if (brace) strokePath(ctx, [armBack, brace], 'rgba(255,253,247,0.16)', Math.max(1, line * 0.55), 0.8);
      }
      // Safety padding on the bottom of the uprights.
      const padTop = this.project({ x: -0.14, y: 1.12, z: -1.62 });
      const padBottom = this.project({ x: -0.14, y: 0.2, z: -1.62 });
      if (padTop && padBottom) {
        const dx = (topR.x - topL.x) * 0.14;
        const pad = [
          { x: bottomL.x - dx, y: bottomL.y },
          { x: padTop.x - dx, y: padTop.y },
          { x: padTop.x + dx * 1.9, y: padTop.y },
          { x: bottomL.x + dx * 1.9, y: bottomL.y },
        ];
        poly(ctx, pad, { fill: '#2c334a', stroke: 'rgba(255,253,247,0.24)', width: Math.max(1, line * 0.6) });
        ctx.save();
        ctx.globalAlpha = 0.32;
        for (let i = 1; i < 4; i += 1) {
          const y = padBottom.y + (padTop.y - padBottom.y) * (i / 4);
          strokePath(ctx, [{ x: pad[0].x, y }, { x: pad[1].x, y }], '#ffffff', Math.max(0.8, line * 0.4), 0.7);
        }
        ctx.restore();
      }
    }

    // The glass board itself, clipped to the cells still standing. A miss
    // knocks a real hole in the glass, not a tile off a wall.
    const boardCorners = [
      [-0.92, 3.94], [0.92, 3.94], [0.92, 2.73], [-0.92, 2.73],
    ].map(([x, y]) => toBoard(x, y));
    const boardClip = this.board.clipPath(ctx, toBoard);
    if (boardClip > 0 && !boardCorners.some((p) => !p)) {
      ctx.save();
      ctx.clip();
      const glass = ctx.createLinearGradient(0, boardCorners[0].y, 0, boardCorners[2].y);
      glass.addColorStop(0, 'rgba(241,250,255,0.42)');
      glass.addColorStop(0.3, 'rgba(208,232,242,0.2)');
      glass.addColorStop(0.68, 'rgba(255,252,243,0.22)');
      glass.addColorStop(1, 'rgba(163,202,218,0.3)');
      poly(ctx, boardCorners, { fill: glass, stroke: null, width: 0 });
      // Reflections: one broad diagonal sweep and a bright edge.
      ctx.save();
      ctx.globalAlpha = 0.24;
      poly(ctx, [
        toBoard(-0.9, 3.78), toBoard(-0.3, 3.94), toBoard(0.58, 2.73), toBoard(-0.02, 2.73),
      ], { fill: '#ffffff', stroke: null });
      ctx.restore();
      // The target square: printed on the glass, orange-and-white like a pro board.
      const target = [
        [-0.31, 3.62], [0.31, 3.62], [0.31, 3.2], [-0.31, 3.2],
      ].map(([x, y]) => toBoard(x, y));
      poly(ctx, target, { fill: 'rgba(255,253,247,0.3)', stroke: '#f8f4e9', width: Math.max(2.4, line * 1.8) });
      poly(ctx, [
        toBoard(-0.25, 3.56), toBoard(0.25, 3.56), toBoard(0.25, 3.26), toBoard(-0.25, 3.26),
      ], { fill: null, stroke: ORANGE, width: Math.max(2, line * 1.45) });
      // Board maker's mark, high on the glass.
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `900 ${Math.max(8, line * 4.4)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(42,43,61,0.34)';
      const mark = toBoard(0, 3.82);
      if (mark) ctx.fillText('PAPER · FOLD', mark.x, mark.y);
      ctx.restore();
      ctx.restore();
    }

    // The frame is hardware, so it survives a knocked-out pane.
    if (!boardCorners.some((p) => !p)) {
      ctx.save();
      poly(ctx, boardCorners, { fill: null, stroke: '#59627a', width: Math.max(4, line * 3.2) });
      poly(ctx, boardCorners, { fill: null, stroke: 'rgba(255,253,247,0.6)', width: Math.max(1.2, line * 0.8) });
      // Bolts at the corners and halfway down each side.
      const bolts = [
        toBoard(-0.86, 3.87), toBoard(0.86, 3.87), toBoard(-0.86, 2.8), toBoard(0.86, 2.8),
        toBoard(-0.86, 3.335), toBoard(0.86, 3.335),
      ];
      for (const p of bolts) {
        if (!p) continue;
        ctx.fillStyle = '#d7dde7';
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(2, line * 1.25), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(42,43,61,0.5)';
        ctx.lineWidth = Math.max(0.8, line * 0.45);
        ctx.stroke();
      }
      // Bottom edge protection.
      const boardPad = [
        toBoard(-0.98, 2.73), toBoard(0.98, 2.73), toBoard(0.98, 2.62), toBoard(-0.98, 2.62),
      ];
      if (!boardPad.some((p) => !p)) {
        poly(ctx, boardPad, { fill: '#2e3550', stroke: 'rgba(255,253,247,0.32)', width: Math.max(1, line * 0.7) });
      }
      // A small shot clock over the glass.
      const clockTop = toBoard(0, 4.06);
      if (clockTop) {
        const cw = Math.max(50, line * 22);
        const ch = Math.max(22, line * 9);
        ctx.fillStyle = 'rgba(30,34,52,0.94)';
        ctx.strokeStyle = 'rgba(255,253,247,0.38)';
        ctx.lineWidth = Math.max(1, line * 0.7);
        ctx.beginPath();
        ctx.roundRect(clockTop.x - cw / 2, clockTop.y - ch * 0.85, cw, ch, ch * 0.22);
        ctx.fill();
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.font = `900 ${ch * 0.64}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
        ctx.fillStyle = '#ff8a4d';
        const clockValue = this.session.state === 'practice'
          ? Math.max(0, this.session.practiceLeft ?? 0)
          : Math.max(0, Math.ceil(this.session.timeLeft || 0));
        ctx.fillText(String(clockValue), clockTop.x, clockTop.y + ch * 0.05);
      }
      ctx.restore();
    }

    // Rim, hooks and a woven net.
    const rim = [];
    const netTop = [];
    const netBottom = [];
    const segments = 20;
    const ripple = this.netRipple || 0;
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      rim.push(this.project({ x: Math.cos(a) * rimR, y: rimY, z: Math.sin(a) * rimR }));
      netTop.push(this.project({ x: Math.cos(a) * rimR * 0.96, y: rimY - 0.02, z: Math.sin(a) * rimR * 0.96 }));
      const sag = 0.42 + Math.sin(a * 4 + this.time * 9) * 0.015 * ripple;
      netBottom.push(this.project({
        x: Math.cos(a) * rimR * 0.56,
        y: rimY - sag,
        z: Math.sin(a) * rimR * 0.56,
      }));
    }
    if (rim.some((p) => !p)) return;

    // A dry rim gets a short mechanical rattle; a swish does not move the iron.
    ctx.save();
    if (this.rimShake > 0.01) {
      ctx.translate(Math.sin(this.time * 62) * this.rimShake * Math.max(1.5, line * 1.4), Math.sin(this.time * 47) * this.rimShake * line * 0.6);
    }

    // Net: vertical strands and a lattice of diagonals. Four rings give it a
    // woven diamond pattern instead of a cage of wires.
    for (let i = 0; i < segments; i += 2) {
      strokePath(ctx, [netTop[i], netBottom[i]], 'rgba(255,253,247,0.62)', Math.max(1, line * 0.6), 0.9);
    }
    for (let ring = 1; ring <= 4; ring += 1) {
      const t = ring / 5;
      const points = [];
      for (let i = 0; i <= segments; i += 1) {
        const j = i % segments;
        const top = netTop[j];
        const bottom = netBottom[j];
        points.push({
          x: lerp(top.x, bottom.x, t) + Math.sin(i * 1.4 + this.time * 7) * 1.4 * ripple,
          y: lerp(top.y, bottom.y, t),
        });
      }
      strokePath(ctx, points, 'rgba(255,253,247,0.3)', Math.max(0.8, line * 0.45), 0.85);
    }
    for (let i = 0; i < segments; i += 1) {
      const j = (i + 1) % segments;
      const a = rim[i];
      const b = netTop[j];
      if (a && b) strokePath(ctx, [a, b], 'rgba(255,253,247,0.24)', Math.max(0.8, line * 0.4), 0.8);
    }
    // Rim: a thick orange torus with a dark underside and a bright leading edge.
    strokePath(ctx, rim, 'rgba(42,43,61,0.8)', Math.max(5, line * 3.8), 0.55, true);
    strokePath(ctx, rim, ORANGE_DEEP, Math.max(4, line * 3.1), 0.95, true);
    strokePath(ctx, rim, ORANGE, Math.max(2.2, line * 1.8), 0.95, true);
    strokePath(ctx, rim, '#ffb27a', Math.max(1, line * 0.8), 0.65, true);
    strokePath(ctx, netBottom, 'rgba(255,253,247,0.5)', Math.max(1, line * 0.55), 0.9, true);

    // Hook points under the rim and a pair of mounting brackets.
    for (let i = 0; i < 3; i += 1) {
      const bracket = this.project({ x: (i - 1) * 0.14, y: rimY + 0.01, z: -0.25 });
      const board = toBoard((i - 1) * 0.14, rimY + 0.04);
      if (bracket && board) strokePath(ctx, [bracket, board], '#59627a', Math.max(2, line * 1.2), 0.9);
    }

    // A made shot sends two gold rings out through the net.
    if (this.rimPulse > 0.01) {
      const centre = this.project({ x: 0, y: rimY - 0.22, z: 0 });
      if (centre) {
        ctx.save();
        ctx.strokeStyle = GOLD;
        ctx.lineCap = 'round';
        for (const [delay, scale] of [[0, 0.16], [0.32, 0.08]]) {
          const p = clamp((this.rimPulse - delay) / (1 - delay), 0, 1);
          ctx.globalAlpha = p * (delay ? 0.5 : 0.85);
          ctx.lineWidth = Math.max(1.4, line * (delay ? 0.7 : 1.2));
          ctx.beginPath();
          ctx.arc(centre.x, centre.y, centre.s * (scale + (1 - p) * 0.24), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    if (ripple > 0.1) {
      glow(ctx, rim[0].x, rim[0].y, rim[0].s * 0.16, this.rimPulse > 0 ? GOLD : ORANGE, ripple * 0.14);
    }
    ctx.restore();
  }

  /**
   * A basketball player, not a racket athlete. The body is a cutout with a
   * proper shooting form: knees loaded on the gather, the shooting elbow under
   * the ball on the lift, the fingers spread and the wrist snapped on release.
   */
  drawShooter(ctx) {
    const active = this.session.active;
    if (!active) return;
    const station = this.visualStation();
    const feet = this.project({ x: station.x, y: 0, z: station.z });
    if (!feet) return;
    const s = feet.s * (this.w > 700 ? (this.players.length > 1 ? 0.76 : 0.86) : 1.01);
    if (!Number.isFinite(s) || s <= 0) return;

    const held = this.heldBall;
    const gatherT = held ? Math.max(0, this.time - this.grabAt) : 0;
    const liftT = this.liftAt ? Math.max(0, this.time - this.liftAt) : 0;
    const followT = this.shotAt ? Math.max(0, this.time - this.shotAt) : 99;
    const celebrate = this.celebration?.slot === active.slot
      ? clamp((this.time - this.celebration.at) / 0.42, 0, 1)
      : 0;
    const missAge = this.missReaction?.slot === active.slot ? this.time - this.missReaction.at : 99;
    const miss = missAge >= 0 && missAge < 0.75 ? missAge / 0.75 : 0;
    const stepAge = this.sidestep?.slot === active.slot ? this.time - this.sidestep.at : 99;
    const sidestep = stepAge >= 0 && stepAge < 0.52 ? stepAge / 0.52 : 0;
    const avatar = this.avatars.get(active.slot) || active.avatar || plainAvatar(active.name);
    const pose = hoopsPose({
      held: Boolean(held),
      liveGrip: this.liveGrip?.slot === active.slot && performance.now() - this.liveGrip.at < 220 ? this.liveGrip : null,
      gather: gatherT,
      lift: liftT,
      follow: followT,
      celebrate,
      miss,
      sidestep,
      ball: held,
      slot: active.slot,
      ballPainter: (c, x, y, r, type, spin) => drawPaperBall(c, x, y, r, type, spin),
    });

    // A contact shadow under the shoes, plus a softer cast shadow toward the
    // key. The feet stay at the station even while the jump shot leaves the
    // floor, so the planted base is never ambiguous.
    ctx.save();
    ctx.translate(feet.x, feet.y);
    ctx.scale(1, 0.3);
    const contact = ctx.createRadialGradient(0, 0, 1, 0, 0, Math.max(15, s * 0.4));
    contact.addColorStop(0, 'rgba(42,43,61,0.38)');
    contact.addColorStop(1, 'rgba(42,43,61,0.02)');
    ctx.fillStyle = contact;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(15, s * 0.4), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(feet.x - s * 0.08, feet.y + Math.max(2, s * 0.02));
    ctx.scale(1, 0.18);
    ctx.fillStyle = 'rgba(42,43,61,0.13)';
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(20, s * 0.48), Math.max(7, s * 0.12), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(feet.x, feet.y);
    ctx.scale(1, 0.28);
    ctx.strokeStyle = 'rgba(255,106,61,0.75)';
    ctx.lineWidth = Math.max(1.4, s * 0.011);
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(17, s * 0.42), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // The one shared athlete rig. The camera is over the shooting shoulder,
    // so the figure is rear three-quarter; the ball is attached to the palm
    // inside the rig and disappears on the same session event as the flight.
    ctx.save();
    ctx.translate(feet.x, feet.y);
    ctx.scale(s, -s);
    const attach = drawAvatar(ctx, avatar, pose, s, false);
    this.shooterAnchor = { x: feet.x, y: feet.y, s };
    ctx.restore();
    // Where the held ball and the fingertips were drawn this frame, in the
    // same court space as the flights. A release hands the ball off from here,
    // so it leaves the fingers on the accepted snap instead of popping to the
    // solver's release point.
    if (attach) {
      const at = (q) => ({ x: feet.x + q.x * s, y: feet.y - q.y * s });
      this.handPoint = {
        ball: attach.ball ? at(attach.ball) : null,
        fingertips: at(attach.fingertips),
        radius: attach.ballRadius * s,
        time: this.time,
      };
    }

    // Player label, drawn upright so it is readable on both wings.
    ctx.save();
    ctx.translate(feet.x, Math.min(feet.y + Math.max(5, s * 0.09), this.h - Math.max(9, s * 0.035)));
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.max(8, Math.min(15, s * 0.09))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,253,247,0.9)';
    ctx.fillText(shortName(active.name), 0, 0);
    ctx.restore();
  }

  /**
   * Five folded-cardboard racks around the arc, each visibly losing a ball as
   * it is gathered. They sit beside their shooting mark so the player can see
   * the next rack while the last ball is still in the air.
   */
  drawRacks(ctx) {
    const view = this.session.rackView();
    // Stage each rack on the shooting-hand side of its station's hoop line.
    // The old left/right-by-screen rule put the corner rack behind the ball
    // hand, so the gather looked like it came from the wrong place.
    const draws = view.map((rack, index) => {
      const station = rack.station;
      const toX = -station.x;
      const toZ = -station.z;
      const len = Math.hypot(toX, toZ) || 1;
      const rightX = -toZ / len;
      const rightZ = toX / len;
      const baseX = station.x + rightX * 0.82;
      const baseZ = station.z + rightZ * 0.82;
      return {
        rack, index, baseX, baseZ, rightX, rightZ,
        p: this.project({ x: baseX, y: 0, z: baseZ }),
      };
    }).filter((draw) => draw.p).sort((a, b) => {
      // The active rack is the one the hand is using; draw it last so a nearer
      // decorative rack can never cover its top row of balls.
      const activeA = a.index === this.session.station;
      const activeB = b.index === this.session.station;
      if (activeA !== activeB) return activeA ? 1 : -1;
      return b.p.depth - a.p.depth;
    });
    draws.forEach(({ rack, index, baseX, baseZ, rightX, rightZ, p }) => {
      const station = rack.station;
      const s = p.s;
      const wide = Math.max(44, s * (this.w > 700 ? 0.72 : 0.88));
      // A real ball rack is waist high, with a second rail for the rear pair.
      // The old single shelf stopped below the balls, which made them look like
      // they were floating behind the avatar.
      const high = Math.max(25, s * 1.35);
      const current = index === this.session.station;
      const empty = rack.remaining === 0;
      const total = rack.total;
      const pitch = 0.34;
      const frontCount = Math.min(3, total);
      const topCount = total - frontCount;
      // The rack is staged on the camera side of the athlete, so a TV camera
      // makes it loom. Scale it around its own base on the wide frame; the
      // portrait rack already sits at the shooting hand.
      const rackScale = this.w > 700 ? 0.64 : 1;
      // The active rack is the one the hand can use. The other four stay
      // readable as furniture but recede while a shot is live.
      ctx.save();
      ctx.globalAlpha *= current ? 1 : (this.session.state === 'running' ? 0.48 : 0.64);
      ctx.translate(p.x, p.y);
      ctx.scale(rackScale, rackScale);
      ctx.translate(-p.x, -p.y);

      ctx.save();
      // Shadow under the cardboard stand, with a dark contact edge.
      ctx.translate(p.x, p.y);
      ctx.scale(1, 0.3);
      const shade = ctx.createRadialGradient(0, 2, 1, 0, 2, wide * 0.95);
      shade.addColorStop(0, 'rgba(42, 43, 61, 0.32)');
      shade.addColorStop(1, 'rgba(42, 43, 61, 0.05)');
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.ellipse(0, 2, wide * 0.95, Math.max(5, high * 0.2), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // The stand: two folded legs, a scored back panel and a shelf.
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = current ? '#f0d7ad' : '#e4c99e';
      ctx.strokeStyle = 'rgba(42,43,61,0.68)';
      ctx.lineWidth = Math.max(1, s * 0.006);
      ctx.beginPath();
      ctx.moveTo(-wide * 0.56, 0);
      ctx.lineTo(-wide * 0.46, -high);
      ctx.lineTo(wide * 0.46, -high);
      ctx.lineTo(wide * 0.56, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Score lines on the cardboard.
      ctx.globalAlpha = 0.25;
      for (let i = -1; i <= 1; i += 1) {
        ctx.beginPath();
        ctx.moveTo(i * wide * 0.24, -high * 0.9);
        ctx.lineTo(i * wide * 0.3, -high * 0.08);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // Two folded tray lips: one for the front three, one behind and above
      // for the rear pair.
      for (const [shelf, depth] of [[0.58, 0.24], [0.82, 0.18]]) {
        ctx.fillStyle = current ? '#d2ab73' : '#c8a874';
        ctx.beginPath();
        ctx.roundRect(-wide * 0.54, -high * shelf, wide * 1.08, high * depth, Math.max(2, s * 0.014));
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,253,247,0.3)';
        ctx.lineWidth = Math.max(0.8, s * 0.004);
        ctx.beginPath();
        ctx.moveTo(-wide * 0.48, -high * shelf + high * 0.04);
        ctx.lineTo(wide * 0.48, -high * shelf + high * 0.04);
        ctx.stroke();
      }
      ctx.restore();

      // Five real sockets in two rows (3 + 2), so every slot stays separated
      // and the rack fits beside the pickup hand instead of running off the
      // portrait edge. Each cup keeps a visible dark well when emptied.
      const sockets = [];
      for (let slot = 0; slot < total; slot += 1) {
        const top = slot >= frontCount;
        const rowCount = top ? topCount : frontCount;
        const rowSlot = top ? slot - frontCount : slot;
        const u = rowCount === 1 ? 0 : (rowSlot - (rowCount - 1) / 2) * pitch;
        const y = top ? 1.22 : 0.9;
        const zBack = top ? 0.09 : 0;
        const bp = this.project({ x: baseX + rightX * u, y, z: baseZ + rightZ * u + zBack });
        if (!bp) continue;
        const r = Math.max(2.5, HOOPS.ballRadius * bp.s * 0.95);
        sockets.push({ slot, bp, r, u, top, y });
        ctx.save();
        ctx.fillStyle = 'rgba(55, 39, 25, 0.5)';
        ctx.beginPath();
        ctx.ellipse(bp.x, bp.y + r * 0.28, r * 0.83, r * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = current ? 'rgba(255,253,247,0.62)' : 'rgba(255,253,247,0.34)';
        ctx.lineWidth = Math.max(0.8, r * 0.09);
        ctx.beginPath();
        ctx.ellipse(bp.x, bp.y + r * 0.36, r * 0.75, r * 0.22, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      // Dividers sit between adjacent sockets in the same row.
      for (const top of [false, true]) {
        const row = sockets.filter((socket) => socket.top === top).sort((a, b) => a.u - b.u);
        for (let i = 0; i < row.length - 1; i += 1) {
          const a = row[i];
          const b = row[i + 1];
          const midU = (a.u + b.u) / 2;
          const zBack = top ? 0.09 : 0;
          const dp = this.project({ x: baseX + rightX * midU, y: top ? 1.23 : 0.91, z: baseZ + rightZ * midU + zBack });
          if (!dp) continue;
          const dh = Math.max(3, HOOPS.ballRadius * dp.s * 0.32);
          ctx.save();
          ctx.translate(dp.x, dp.y);
          ctx.rotate(-0.06);
          ctx.fillStyle = current ? '#e8cfa4' : '#d9bc8d';
          ctx.strokeStyle = 'rgba(42,43,61,0.52)';
          ctx.lineWidth = Math.max(0.7, dh * 0.16);
          ctx.beginPath();
          ctx.roundRect(-Math.max(1.2, dh * 0.22), -dh, Math.max(2.4, dh * 0.44), dh * 1.9, 1.2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      // The balls, one per physical socket. A gathered ball leaves a visible
      // dark well behind instead of being replaced by a flat dimple.
      for (const { slot, bp, r } of sockets) {
        if (slot < rack.taken) continue;
        const ball = rack.balls[slot - rack.taken];
        drawPaperBall(ctx, bp.x, bp.y, r, ball?.id || 'orange', 0);
      }

      // Empty racks keep a little folded flag so the player can track them.
      if (empty) {
        ctx.save();
        ctx.translate(p.x, p.y - high * 0.55);
        ctx.rotate(-0.08);
        ctx.fillStyle = 'rgba(255,253,247,0.86)';
        ctx.strokeStyle = 'rgba(42,43,61,0.4)';
        ctx.beginPath();
        ctx.rect(-wide * 0.3, -6, wide * 0.6, 12);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // A tiny printed label, not a HUD panel.
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.max(7, s * 0.032)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = current ? PAPER : 'rgba(255,253,247,0.66)';
      ctx.fillText(rack.money ? `${station.short} · MONEY` : station.short, p.x, p.y + Math.max(10, s * 0.05));
      ctx.restore();
      ctx.restore();
    });
  }


  drawBallPath(ctx) {
    if (!this.flights.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const flight of this.flights) {
      const { trail } = flight;
      if (trail.length < 2) continue;
      // A perfect release leaves a green ribbon; On Fire leaves flame paper.
      const hue = flight.fire ? '#ff8a3c' : flight.perfect ? GREEN : ORANGE;
      const core = flight.fire ? GOLD : PAPER;
      // A tapered ribbon of paper, not a row of dots: a soft orange glow under
      // a bright cream core. Multiple flights each keep their own ribbon, so
      // a late ball and the next gather can be in the air together.
      for (let pass = 0; pass < 2; pass += 1) {
        ctx.shadowColor = pass ? 'transparent' : hue;
        ctx.shadowBlur = pass ? 0 : 10;
        for (let i = 1; i < trail.length; i += 1) {
          const a = trail[i - 1];
          const b = trail[i];
          if (!a || !b) continue;
          const k = i / (trail.length - 1);
          ctx.globalAlpha = (pass ? 0.3 : 0.58) * (0.15 + k * 0.85);
          ctx.strokeStyle = pass ? (i % 2 ? hue : core) : hue;
          ctx.lineWidth = Math.max(1.8, b.s * (pass ? 0.04 : 0.12) * k);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      const head = trail[trail.length - 1];
      if (head) {
        ctx.globalAlpha = 0.6;
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(head.x, head.y, Math.max(2.5, head.s * 0.045), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawBall(ctx) {
    for (const flight of this.flights) {
      const world = flight.ball;
      const projected = this.project(world);
      if (!projected) continue;
      let p = projected;
      let radius = Math.max(4, HOOPS.ballRadius * projected.s * 1.18);
      const off = flight.handoff;
      if (off && flight.t < HANDOFF_SECONDS) {
        // Leave the fingers at once: the drawn ball starts where the hand held
        // it and eases onto the true flight, done before the ball clears the
        // head. Ease-out, so most of the travel happens in the first frames.
        const k = 1 - Math.pow(1 - clamp(flight.t / HANDOFF_SECONDS, 0, 1), 3);
        p = { x: off.x + (projected.x - off.x) * k, y: off.y + (projected.y - off.y) * k, s: projected.s };
        if (off.r > 0) radius = off.r + (radius - off.r) * k;
      }
      flight.drawn = { x: p.x, y: p.y, r: radius };
      const shadow = this.project({ x: world.x, y: 0.005, z: world.z });
      if (shadow) {
        ctx.save();
        ctx.translate(shadow.x, shadow.y);
        ctx.scale(1, 0.3);
        ctx.fillStyle = 'rgba(42, 43, 61, 0.18)';
        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      flight.trail.push({ x: p.x, y: p.y, s: p.s });
      if (flight.fire && !flight.settled && Math.random() < 0.6) {
        this.debris.burst(p.x, p.y, {
          count: 1, speed: 26, colors: [ORANGE, GOLD, '#ff8a3c'], size: [1.5, 3.8], life: [0.18, 0.4], gravity: -60,
        });
      }
      if (flight.trail.length > 26) flight.trail.shift();
      drawPaperBall(ctx, p.x, p.y, radius, flight.event.ballType || 'orange', this.ballSpin * 0.4);
    }
  }

  drawBench(ctx) {
    if (this.players.length < 2) return;
    const active = this.session.active;
    const waiting = this.players.find((p) => p.slot !== active?.slot);
    if (!waiting) return;
    const s = Math.min(this.w, this.h) * 0.16;
    const x = this.w < 620 ? this.w * 0.12 : this.w * 0.1;
    const y = this.h * 0.91;
    const avatar = this.avatars.get(waiting.slot) || plainAvatar(waiting.name);
    const pose = idlePose(this.time + waiting.slot * 3.1, { racket: false, armR: 0.1, armL: -0.15 });
    ctx.save();
    ctx.globalAlpha = 0.7;
    ctx.translate(x, y);
    ctx.scale(s, -s);
    drawAvatar(ctx, avatar, pose, s, false);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = PAPER;
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.max(8, Math.min(12, this.w * 0.012))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(`${shortName(waiting.name)} WAITS`, x, y + Math.max(12, s * 0.22));
    ctx.restore();
  }

  drawEffects(ctx) {
    this.floaters.draw(ctx);
    this.debris.draw(ctx);
    this.drawBoardShards(ctx);
  }

  /** Flying backboard chips, tumbling and settling like torn card. */
  drawBoardShards(ctx) {
    this.board.drawShards(ctx);
  }

  /**
   * The release meter: a folded paper strip beside the shooter. It climbs as
   * the phone is raised (or a key/click is held); the green band is the
   * perfect set height, gold is good. After a release the marker freezes
   * where the flick started, coloured by its grade. Below it, a small aim
   * strip shows which way the phone is pointing.
   */
  drawMeter(ctx) {
    if (!this.liveState() && !this.meterShot) return;
    const shotAge = this.meterShot ? this.time - this.meterShot.at : 99;
    const live = Boolean(this.heldBall) && this.liveState();
    if (!live && shotAge > 0.9) return;
    const { w, h } = this;
    const anchor = this.shooterAnchor || { x: w * 0.42, y: h * 0.86 };
    const mh = clamp(h * 0.3, 120, 300);
    const mw = clamp(w * 0.016, 14, 26);
    const x = clamp(anchor.x + w * 0.13, mw + 16, w - mw * 3 - 16);
    const bottom = clamp(anchor.y - h * 0.1, mh + h * 0.16, h - 40);
    const top = bottom - mh;
    const fire = this.session.active?.onFire ? RELEASE.fireBonus : 1;
    const bands = meterBands({ perfect: RELEASE.perfect, good: RELEASE.good, fire });
    const at = (v) => bottom - clamp(v, 0, 1) * mh;

    let value = 0;
    const tapValue = this.tapMeterValue();
    if (tapValue !== null && this.heldBall) value = tapValue;
    else if (this.meterLive && performance.now() - this.meterLive.at < 400) value = this.meterLive.value;
    const alpha = live ? 1 : clamp(1 - (shotAge - 0.5) / 0.4, 0, 1);

    ctx.save();
    ctx.globalAlpha = alpha;
    // Card behind the strip.
    ctx.save();
    ctx.translate(x, (top + bottom) / 2);
    ctx.rotate(-0.025);
    ctx.fillStyle = 'rgba(42,43,61,0.28)';
    ctx.beginPath();
    ctx.roundRect(-mw * 0.95 + 3, -mh / 2 - 14 + 4, mw * 1.9, mh + 28, 8);
    ctx.fill();
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-mw * 0.95, -mh / 2 - 14, mw * 1.9, mh + 28, 8);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const left = x - mw / 2;
    ctx.fillStyle = CREAM_DEEP;
    ctx.fillRect(left, top, mw, mh);
    // Good band, then the perfect window on top of it.
    ctx.fillStyle = 'rgba(255, 201, 77, 0.85)';
    ctx.fillRect(left, at(bands.good[1]), mw, at(bands.good[0]) - at(bands.good[1]));
    ctx.fillStyle = GREEN;
    ctx.fillRect(left, at(bands.perfect[1]), mw, at(bands.perfect[0]) - at(bands.perfect[1]));
    if (fire > 1) glow(ctx, x, at(bands.ideal), mw * 2.4, ORANGE, 0.25 + Math.sin(this.time * 8) * 0.08);
    // The climbing fill.
    if (live && value > 0) {
      ctx.fillStyle = 'rgba(255, 106, 61, 0.55)';
      ctx.fillRect(left, at(value), mw, bottom - at(value));
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(left, top, mw, mh);
    // Live marker.
    if (live) {
      const y = at(value);
      const inPerfect = value >= bands.perfect[0] && value <= bands.perfect[1];
      ctx.fillStyle = inPerfect ? GREEN : INK;
      ctx.beginPath();
      ctx.moveTo(left - 9, y - 6);
      ctx.lineTo(left - 1, y);
      ctx.lineTo(left - 9, y + 6);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(left, y - 1.5, mw, 3);
      if (inPerfect) glow(ctx, x, y, mw * 1.6, GREEN, 0.35);
    }
    // Frozen release marker.
    if (this.meterShot && shotAge < 0.9) {
      const y = at(this.meterShot.value);
      const tone = this.meterShot.grade === 'perfect' ? GREEN
        : this.meterShot.grade === 'good' ? GOLD
          : this.meterShot.grade === 'ok' ? '#8db7c7' : ORANGE;
      ctx.fillStyle = tone;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(left - 4, y - 3, mw + 8, 6, 3);
      ctx.fill();
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.font = `900 ${Math.round(clamp(h * 0.016, 10, 15))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = INK;
    ctx.fillText('RELEASE', x, bottom + 11);

    // Aim strip.
    let aim = 0;
    if (this.tap && this.heldBall) aim = this.tap.source === 'key' ? this.keyAim : this.tap.aim;
    else if (this.keysDown.size) aim = this.keyAim;
    else if (this.meterLive && performance.now() - this.meterLive.at < 400) aim = this.meterLive.aim;
    if (!live && this.meterShot) aim = this.meterShot.aim;
    const aw = Math.max(70, mw * 4.5);
    const ay = top - 30;
    ctx.fillStyle = PAPER;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x - aw / 2, ay - 6, aw, 12, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(126, 224, 138, 0.9)';
    const pw = (aw / 2) * (RELEASE.perfect * fire / 1.2);
    ctx.fillRect(x - pw, ay - 5, pw * 2, 10);
    const ax = x + clamp(aim / 1.2, -1, 1) * (aw / 2 - 5);
    ctx.fillStyle = Math.abs(aim) <= RELEASE.perfect * fire ? GREEN : ORANGE;
    ctx.beginPath();
    ctx.arc(ax, ay, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `800 ${Math.round(clamp(h * 0.013, 9, 12))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('AIM', x, ay - 10);
    ctx.restore();
  }

  /** The booth: one folded ribbon with one short line at a time. */
  drawCall(ctx) {
    const call = this.call;
    if (!call) return;
    const { w, h } = this;
    const k = clamp(call.t / 0.12, 0, 1);
    const pop = 1 + (1 - easeOutCubic(k)) * 0.35;
    const fade = clamp((call.dur - call.t) / 0.16, 0, 1);
    const size = Math.round(clamp(Math.min(w * (call.big ? 0.05 : 0.038), h * 0.08), 18, 64));
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(w / 2, h * 0.24);
    ctx.scale(pop, pop);
    ctx.rotate(-0.02);
    ctx.font = `900 ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    const tw = ctx.measureText(call.text).width + size * 1.1;
    const th = size * 1.35;
    const fire = /FIRE|HEATING/.test(call.text);
    const money = /MONEY|SPLASH|BEATER|CLEAN/.test(call.text);
    const fill = fire ? ORANGE : money ? GOLD : call.text.includes('SWISH') || call.text === 'GO!' ? GREEN : PAPER;
    // Folded ribbon tails.
    ctx.fillStyle = 'rgba(42,43,61,0.85)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * tw / 2, -th * 0.3);
      ctx.lineTo(side * (tw / 2 + size * 0.7), -th * 0.3);
      ctx.lineTo(side * (tw / 2 + size * 0.45), th * 0.15);
      ctx.lineTo(side * (tw / 2 + size * 0.7), th * 0.6);
      ctx.lineTo(side * tw / 2, th * 0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(42,43,61,0.3)';
    ctx.fillRect(-tw / 2 + 4, -th / 2 + 5, tw, th);
    ctx.fillStyle = fill;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.fillRect(-tw / 2, -th / 2, tw, th);
    ctx.strokeRect(-tw / 2, -th / 2, tw, th);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.fillText(call.text, 0, size * 0.06);
    ctx.restore();
  }

  /** 3 · 2 · 1 in the middle of the court, cut from card. */
  drawCountdown(ctx) {
    if (this.session.state !== 'countdown') return;
    const n = Math.ceil(this.session.countdownLeft);
    if (n <= 0) return;
    const { w, h } = this;
    const pop = 1 + this.countdownPop * 0.45;
    const size = Math.round(Math.min(w * 0.14, h * 0.24));
    ctx.save();
    ctx.translate(w / 2, h * 0.44);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.lineWidth = Math.max(4, size * 0.08);
    ctx.strokeStyle = INK;
    ctx.strokeText(String(n), 0, 0);
    ctx.fillStyle = n === 1 ? GOLD : PAPER;
    ctx.fillText(String(n), 0, 0);
    ctx.font = `800 ${Math.round(size * 0.18)}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeText(this.heldBall ? 'RAISE WHEN READY' : 'GET SET', 0, size * 0.62);
    ctx.fillStyle = PAPER;
    ctx.fillText(this.heldBall ? 'RAISE WHEN READY' : 'GET SET', 0, size * 0.62);
    ctx.restore();
  }

  drawOverlays(ctx) {
    const { w, h } = this;

    if (this.screenFlash > 0) {
      ctx.save();
      ctx.globalAlpha = this.screenFlash;
      ctx.fillStyle = '#ffe9ac';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    if (this.introT > 0) {
      const k = clamp(this.introT / 1.15, 0, 1);
      const practice = this.session.state === 'practice';
      ctx.save();
      ctx.globalAlpha = Math.min(1, k * 2.6);
      // A trailer card, letterboxed over the live court rather than a modal.
      ctx.fillStyle = 'rgba(18,23,34,0.78)';
      ctx.fillRect(0, 0, w, h * 0.055);
      ctx.fillRect(0, h * 0.945, w, h * 0.055);
      ctx.fillStyle = 'rgba(255,250,238,0.42)';
      ctx.fillRect(0, h * 0.055, w, 1);
      ctx.fillRect(0, h * 0.945, w, 1);
      ctx.textAlign = 'center';
      const rise = (1 - easeOutCubic(1 - k)) * -18;
      ctx.font = `800 ${Math.round(Math.min(w * 0.016, h * 0.022))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,250,238,0.68)';
      ctx.fillText('PAPER LEAGUE PRESENTS', w / 2, h * 0.16 + rise);
      ctx.font = `900 ${Math.round(Math.min(w * 0.075, h * 0.11))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(42, 43, 61, 0.35)';
      ctx.fillText('PAPER HOOPS', w / 2 + 3, h * 0.22 + rise + 3);
      ctx.fillStyle = PAPER;
      ctx.fillText('PAPER HOOPS', w / 2, h * 0.22 + rise);
      ctx.font = `800 ${Math.round(Math.min(w * 0.018, h * 0.025))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255, 253, 247, 0.85)';
      ctx.fillText(practice ? 'THE THREE-POINT CONTEST' : '5 RACKS · 2 SPLASH SHOTS · 60 SECONDS', w / 2, h * 0.275 + rise);
      ctx.fillStyle = GOLD;
      ctx.font = `800 ${Math.round(Math.min(w * 0.013, h * 0.018))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.fillText('RAISE THE PHONE · FLICK IN THE GREEN · POINT TO AIM', w / 2, h * 0.912);
      ctx.restore();
    }


    // A printed scorecard hangs in the top corner on two-player games; the
    // DOM already carries the live numbers, so this is only a paper frame.
    if (this.players.length > 1 && this.session.state === 'running') {
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = Math.max(1, h * 0.0018);
      ctx.beginPath();
      ctx.roundRect(w * 0.035, h * 0.055, Math.max(60, w * 0.1), Math.max(24, h * 0.05), 8);
      ctx.stroke();
      ctx.restore();
    }

    paperGrain(ctx, 0, 0, w, h, 0.045);
  }
}
