/**
 * Paper Hoops on the big screen.
 *
 * The shootout is a paper gym cut from the same sheet as the other sports: a
 * folded court, a backboard and iron, the racks and a paper athlete, all drawn
 * as a three.js scene (hoops-world.js) under this file's 2D HUD canvas. The rules and the ball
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
  ASSISTS, snapAim, solveShot, HoopsSession, physicsReady, STATIONS, RACKS, HOOPS, RELEASE, stationFor, boardChipPoint, ballAt, pathAt,
} from '/shared/hoops.js';
import {
  HOOPS_MOTION, HoopsMotion, releaseErrors, meterBands, meterMax, tapMeter, tapRelease,
} from '/shared/hoops-motion.js';
import { HoopsWorld, Vec3 } from './hoops-world.js';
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
const PAPER = '#fffdf7';
const CREAM = '#f4e4c4';
const CREAM_DEEP = '#e7d1a8';
const ORANGE = '#ff6a3d';
const GOLD = '#ffc94d';

function plainAvatar(name = 'You') {
  return { species: 'crane', palette: 0, number: 8, hand: 'right', name };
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
    this.camFov = opening.fov;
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

    this.world = this.makeWorld();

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

  /** Wide frames get a tight over-the-shoulder cut; portrait pulls back. */
  wideFrame() {
    return this.w / Math.max(1, this.h) > 1.05;
  }

  cameraDistance() {
    return this.wideFrame() ? 1.6 : 1.6 * 1.15;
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
   * so every corner shot gets a readable over-the-shoulder frame. The lens
   * aims below the iron so the hoop sits large in the upper third with the
   * shooter's shoulders and the ball below it.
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
    const flight = this.flights?.at(-1);
    const push = flight && !this.heldBall && flight.t < flight.shot.resolveAt - 0.4 ? 0.25 : 0;
    // Give both raised arms room once the camera returns from the rim.
    const cheering = this.celebration && this.time - this.celebration.at < 0.6;
    const back = cheering ? this.cameraDistance() + 0.55 : this.cameraDistance() - (len + this.cameraDistance()) * push;
    const side = cheering ? 0.08 : 0.45 * (1 - push);
    const aspect = this.w / Math.max(1, this.h);
    const fov = clamp(52 / aspect, 41, 64);
    return {
      x: station.x - ux * back + rx * side,
      y: 1.86 + push * 1.6,
      z: station.z - uz * back + rz * side,
      targetY: 2.14 + push * 2,
      fov,
    };
  }

  async start({ preserveGrip = false } = {}) {
    await physicsReady;
    if (this.world && !this.fx) {
      const { HoopsFx } = await import('./hoops-fx.js');
      if (this.world && !this.fx) this.fx = new HoopsFx(this.world, this.fold);
    }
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
    this.world?.dispose();
    this.world = null;
    this.glCanvas?.remove();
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
      if (entry.buzzerBeater) {
        this.crowdRoar(1);
        this.fx?.play('buzzer', { x: 0, y: HOOPS.rim, z: 0 });
      }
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

    const label = document.createElement('label');
    label.textContent = 'ASSIST  ';
    label.style.cssText = 'display:block;margin-top:8px;font-size:13px;font-weight:800';
    const select = document.createElement('select');
    select.style.cssText = 'font:inherit;color:inherit;border:2px solid currentColor;border-radius:8px;padding:5px 12px;background:#fffaf0';
    for (const level of Object.keys(ASSISTS)) select.add(new Option(level, level));
    const key = 'paper-hoops-assist';
    try { select.value = localStorage.getItem(key) || 'Easy'; } catch { /* private mode */ }
    if (!select.value) select.value = 'Easy';
    this.assist = ASSISTS[select.value];
    select.onchange = () => {
      this.assist = ASSISTS[select.value];
      try { localStorage.setItem(key, select.value); } catch { /* private mode */ }
    };
    label.append(select);
    this.el.start?.querySelector('[data-assist]')?.remove();
    label.dataset.assist = '';
    this.el.startBtn?.before(label);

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
      assist: this.assist,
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
    // A make resolves after the flight. Keep both hands free through the
    // 0.12 s settle beat and another half second for the jump.
    this.feedAt = this.time + (event.shot.made ? event.shot.resolveAt + 0.12 + 0.5 : FEED_SECONDS);
    this.meterShot = {
      value: Number.isFinite(release.rise) ? clamp(release.rise / meterMax(), 0, 1) : (this.meterLive?.value ?? 0),
      aim: event.shot.release.aim,
      power: clamp(release.power || 0, -1.2, 1.2),
      grade: event.grade,
      label: event.gradeLabel,
      hint: event.hint,
      at: this.time,
    };
    if (this.el.message) this.el.message.hidden = true;
    this.beginFlight(event);
    this.showGrade(event);
    const { arc, aim } = event.shot.release;
    const green = RELEASE.perfect * this.assist.window * (event.fire ? RELEASE.fireBonus : 1);
    const timing = Math.abs(arc) <= green ? 'good' : arc < 0 ? 'early' : 'late';
    this.socket?.emit?.('feedback', {
      release: timing + (aim < 0 ? ' · left' : aim > 0 ? ' · right' : ' · center'),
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
    // Between the athlete's head and the iron, not over the jersey.
    this.floaters.add(this.w * 0.5, this.h * 0.5, text, {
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
    this.world?.resize(this.w, this.h, this.dpr);
    // A new frame shape is a new lens: cut straight to it rather than
    // springing across from the old aspect.
    const pose = this.cameraPose(this.visualStation());
    this.camX = pose.x;
    this.camY = pose.y;
    this.camZ = pose.z;
    this.camVX = 0;
    this.camVZ = 0;
    this.camTargetY = pose.targetY;
    this.camFov = pose.fov;
  }

  /**
   * The WebGL court sits directly under the HUD canvas. If WebGL is not
   * available the HUD still runs over the plain paper background.
   */
  makeWorld() {
    const parent = this.canvas.parentElement;
    parent?.querySelectorAll('canvas.hoops-world').forEach((c) => c.remove());
    const gl = document.createElement('canvas');
    gl.className = 'hoops-world';
    gl.setAttribute('aria-hidden', 'true');
    Object.assign(gl.style, {
      position: 'absolute', inset: '0', width: '100%', height: '100%',
      display: 'block', pointerEvents: 'none', zIndex: '0',
    });
    parent?.insertBefore(gl, this.canvas);
    this.canvas.style.position = 'relative';
    this.canvas.style.zIndex = '1';
    this.glCanvas = gl;
    try {
      return new HoopsWorld(gl);
    } catch (err) {
      console.warn('Paper Hoops: WebGL is unavailable, drawing the HUD only.', err);
      gl.remove();
      return null;
    }
  }

  /** Push this frame's game state into the 3D scene. Reads only. */
  syncWorld() {
    const world = this.world;
    if (!world) return;
    const dt = this.frameDt || 1 / 60;
    world.time = this.time;
    const session = this.session;
    const active = session.active;

    world.updateRacks(session.rackView(), session.station);
    // Magnify the target about the rim without changing collision geometry.
    const rim = world.project({ x: 0, y: HOOPS.rim, z: 0 });
    const zoom = rim ? clamp(this.w * 0.22 / (2 * HOOPS.rimRadius * rim.s), 1, 4.6) : 1;
    world.basket.scale.setScalar(zoom);
    world.basket.position.y = HOOPS.rim * (1 - zoom);
    world.updateBoard(this.board);
    world.updateClock(session.state === 'practice'
      ? Math.max(0, session.practiceLeft ?? 0)
      : Math.max(0, Math.ceil(session.timeLeft || 0)), active?.score ?? 0);
    world.updateCrowd(this.hype);
    const shake = this.rimShake;
    world.rimGroup.position.set(
      Math.sin(this.time * 62) * shake * 0.014,
      Math.sin(this.time * 47) * shake * 0.007,
      0,
    );
    const mark = this.station();
    world.marker.position.x = mark.x;
    world.marker.position.z = mark.z;
    world.marker.visible = this.liveState();
    world.marker.material.opacity = 0.45 + Math.sin(this.time * 5) * 0.2;

    for (const [slot, a] of world.athletes) a.group.visible = slot === active?.slot;
    let athlete = null;
    if (active) {
      const avatar = this.avatars.get(active.slot) || active.avatar || plainAvatar(active.name);
      athlete = world.athleteFor(active.slot, avatar);
      const station = this.visualStation();
      const waiting = this.players.find(player => player.slot !== active.slot);
      if (waiting) {
        const other = world.athleteFor(waiting.slot, waiting.avatar);
        const distance = Math.hypot(station.x, station.z) || 1;
        const x = station.x / distance, z = station.z / distance;
        const side = this.wideFrame() ? 2.1 : 1.05;
        other.group.visible = true;
        other.group.position.set(station.x - 3.4 * x - side * z, 0, station.z - 3.4 * z + side * x);
        other.group.rotation.y = Math.atan2(station.x - other.group.position.x, station.z - other.group.position.z);
        other.update({ time: this.time, followT: 99, waiting: true }, dt);
      }
      athlete.group.position.x = station.x;
      athlete.group.position.z = station.z;
      athlete.group.rotation.y = Math.atan2(-station.x, -station.z);
      athlete.group.updateMatrixWorld(true);

      const held = this.heldBall;
      let value = 0;
      const tapValue = this.tapMeterValue();
      if (tapValue !== null) value = tapValue;
      else if (this.meterLive && performance.now() - this.meterLive.at < 400) value = this.meterLive.value;
      const ideal = meterBands({ perfect: RELEASE.perfect, good: RELEASE.good }).ideal || 0.6;
      let snapBall = null;
      if (held && this.grabAt !== this.seenGrabAt) {
        this.seenGrabAt = this.grabAt;
        const taken = (session.takenAtStation?.[session.station] || 1) - 1;
        const socket = world.socketWorld(session.station, taken, new Vec3());
        if (socket) snapBall = athlete.toShooter(socket);
      }
      const celebrating = this.celebration?.slot === active.slot
        && this.time - this.celebration.at < this.celebration.duration;
      const missAge = this.missReaction?.slot === active.slot ? this.time - this.missReaction.at : 99;
      const jogK = this.travel ? (this.time - this.travel.at) / this.travel.dur : 2;
      athlete.update({
        time: this.time,
        held: Boolean(held),
        lifting: Boolean(held) && session.phase === 'lifting',
        raise: clamp(value / Math.max(0.3, ideal), 0, 1),
        followT: this.shotAt ? this.time - this.shotAt : 99,
        celebrate: celebrating ? { age: this.time - this.celebration.at, dur: this.celebration.duration } : null,
        miss: missAge >= 0 && missAge < 0.9 ? missAge : null,
        jog: jogK >= 0 && jogK < 1 ? jogK : null,
        snapBall,
      }, dt);

      const ballWorld = athlete.ballWorld(new Vec3());
      world.heldMesh.visible = Boolean(held);
      if (held) {
        world.heldMesh.position.copy(ballWorld);
        world.heldMesh.material = world.ballMats[held.id] || world.ballMats.orange;
        world.heldMesh.rotation.y += dt * 0.6;
        if (held.id === 'money' && this.time >= (this.glintAt || 0)) {
          this.fx?.play('money', ballWorld);
          this.glintAt = this.time + 0.65;
        }
      }
      const bp = this.project(ballWorld);
      const tp = this.project(athlete.tips);
      if (bp && tp) {
        this.handPoint = {
          ball: held ? { x: bp.x, y: bp.y } : null,
          fingertips: { x: tp.x, y: tp.y },
          radius: HOOPS.ballRadius * bp.s,
          world: held ? ballWorld.clone() : athlete.tips.clone(),
          time: this.time,
        };
      }
    } else {
      world.heldMesh.visible = false;
    }

    // Balls in the air: the simulated path, eased out of the hand for the
    // first few frames, spinning backwards with a soft floor shadow.
    const inAir = [];
    this.flights.forEach((flight, i) => {
      const slot = world.flightMesh(i);
      const pos = slot.mesh.position;
      const path = flight.ball;
      pos.set(path.x, path.y, path.z);
      const off = flight.handoffWorld;
      if (off && flight.t < HANDOFF_SECONDS) {
        const k = 1 - Math.pow(1 - clamp(flight.t / HANDOFF_SECONDS, 0, 1), 3);
        pos.set(lerp(off.x, path.x, k), lerp(off.y, path.y, k), lerp(off.z, path.z, k));
      }
      slot.mesh.visible = true;
      slot.mesh.material = world.ballMats[flight.event.ballType] || world.ballMats.orange;
      const vx = pos.x - slot.last.x;
      const vz = pos.z - slot.last.z;
      const speed = Math.hypot(vx, pos.y - slot.last.y, vz);
      if (flight.t > 0 && speed > 1e-4 && speed < 1) {
        // Backspin: the axis is the flight direction crossed with up.
        const axis = new Vec3(-vz, 0, vx).normalize();
        if (axis.lengthSq() > 0.5) slot.mesh.rotateOnWorldAxis(axis, -dt * 16);
      }
      slot.last.copy(pos);
      slot.blob.visible = true;
      slot.blob.position.set(pos.x, 0.012, pos.z);
      slot.blob.scale.setScalar(0.42 + pos.y * 0.07);
      inAir.push({ x: pos.x, y: pos.y, z: pos.z });
      slot.mesh.scale.setScalar(this.basketScale(pos));
      this.basketPosition(pos, slot.mesh.scale.x);
      const p = world.project(pos);
      if (!p) return;
      flight.drawn = { x: p.x, y: p.y, r: HOOPS.ballRadius * p.s };
      // A faint ribbon only for the special ones: a perfect release, a swish
      // or a ball On Fire.
      if (flight.perfect || flight.fire || flight.shot.swish) {
        flight.trail.push({ x: p.x, y: p.y, s: p.s });
        if (flight.trail.length > 22) flight.trail.shift();
      }
      if (flight.fire && !flight.settled && !this.paused) this.fx?.play('fire', pos, { scale: slot.mesh.scale.x });
    });
    for (let i = this.flights.length; i < world.flightMeshes.length; i += 1) {
      world.flightMeshes[i].mesh.visible = false;
      world.flightMeshes[i].blob.visible = false;
    }
    this.fx?.update(this.paused ? 0 : dt);
    world.updateNet(this.netRipple, this.rimPulse, inAir);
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
      handoffWorld: hand?.world ? hand.world.clone() : null,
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
    this.frameDt = dt;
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
    this.camFov += (pose.fov - this.camFov) * (1 - Math.exp(-dt * 6));
    this.camPose = pose;
    this.cam.update(dt);
    this.debris.update(dt);
    this.floaters.update(dt);
    this.fold.update(dt, { floor: this.h * 0.93, width: this.w, height: this.h });
    this.gradeFx.update(dt);
    if (this.board.update(dt, { floor: this.h * 0.94, left: 6, right: this.w - 6 })) {
      const p = this.project({ x: 0, y: 3.3, z: HOOPS.backboardZ });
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

  contactFx(name, point) {
    if (!this.fx) return;
    const scale = this.basketScale(point);
    this.fx.play(name, this.basketPosition(new Vec3().copy(point), scale), { scale });
  }

  onContact(flight, contact) {
    const shot = flight.shot;
    if (contact.type === 'rim') {
      this.rimSound(contact.speed);
      this.rimShake = Math.min(1.2, this.rimShake + 0.5 + contact.speed * 0.08);
      this.netRipple = Math.max(this.netRipple, 0.4);
      this.contactFx('rim', contact);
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
      if (shot.swish) this.contactFx('swish', contact);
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
        duration: 0.9,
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

  // Blend the incoming ball and contact effects into the same close-up.
  basketScale(p) {
    const distance = Math.hypot(p.x, p.y - HOOPS.rim, p.z ?? 0);
    const zoom = this.world.basket.scale.x;
    // Interpolate distance, so a descending shot never reverses direction.
    if (distance <= 0.6) return zoom;
    return lerp(0.6 * zoom, HOOPS.rim, clamp((distance - 0.6) / (HOOPS.rim - 0.6), 0, 1)) / Math.min(distance, HOOPS.rim);
  }

  basketPosition(p, k) {
    return p.set(p.x * k, HOOPS.rim + (p.y - HOOPS.rim) * k, p.z * k);
  }

  project(point) {
    if (!this.world) return null;
    const k = this.basketScale(point);
    const p = this.world.project(k === 1 ? point : this.basketPosition(new Vec3(point.x, point.y, point.z ?? 0), k));
    if (p) p.s *= k;
    return p;
  }

  rebuildProjection() {
    if (!this.world) return;
    this.world.setCamera({
      x: this.camX,
      y: this.camY,
      z: this.camZ,
      ty: this.camTargetY,
      fov: this.camFov,
    }, this.cam.x, this.cam.y);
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

    // The world is a WebGL scene under this canvas; this canvas is the HUD.
    this.rebuildProjection();
    this.syncWorld();
    this.world?.render();

    this.drawShooter(ctx);
    this.drawBallPath(ctx);
    this.drawEffects(ctx);
    this.fold.draw(ctx);
    this.drawGhost(ctx);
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
      project: (x, y) => this.project({ x, y, z: HOOPS.backboardZ }),
    });
    if (!removed.length) return [];
    this.contactFx('board', ball);
    if (point) {
      this.fold.burst('creaseBoom', point.x, point.y, { amount: 0.45, scale: 0.65 });
      this.fold.burst('dust', point.x, point.y, { amount: 0.7, scale: 0.8 });
      this.gradeFx.punch({ flash: 0.08, ink: 0.18, streaks: 0.3 });
    }
    return removed;
  }

  /**
   * The athlete itself is in the 3D scene (see syncWorld). The HUD only
   * prints the shooter's name under the shoes and keeps the anchor the meter
   * and the capture tools read.
   */
  drawShooter(ctx) {
    const active = this.session.active;
    if (!active) return;
    const station = this.visualStation();
    const feet = this.project({ x: station.x, y: 0, z: station.z });
    if (!feet) return;
    this.shooterAnchor = { x: feet.x, y: feet.y, s: feet.s };
    if (this.players.length < 2) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(clamp(feet.s * 0.09, 10, 15))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(42,43,61,0.8)';
    const y = Math.min(feet.y + 14, this.h - 10);
    ctx.strokeText(shortName(active.name), feet.x, y);
    ctx.fillStyle = PAPER;
    ctx.fillText(shortName(active.name), feet.x, y);
    ctx.restore();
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
          ctx.globalAlpha = (pass ? 0.18 : 0.32) * (0.1 + k * 0.9);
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
  drawGhost(ctx) {
    const s = this.session;
    if (!this.assist.ghost || !this.heldBall || !this.handPoint?.ball ||
        !(s.state === 'practice' || (s.state === 'running' && s.station === 0))) return;
    const motion = this.motions.get(s.active.slot);
    const flick = motion?.flick;
    const release = this.tap
      ? tapRelease(performance.now() - this.tap.at, this.tap.source === 'key' ? this.keyAim : this.tap.aim)
      : releaseErrors({
        rise: flick?.set ?? motion?.rise ?? 0,
        rate: flick?.peak ?? motion?.idealRate ?? HOOPS_MOTION.idealRate,
        aimDeg: flick?.aimDeg ?? (this.meterLive?.aim || 0) * (motion?.aimSpan || 0),
      }, motion);
    // Preview with neutral jitter, without advancing the match RNG.
    const key = [s.station, s.onFire, release.arc, release.power, release.aim].join('/');
    if (this.ghost?.key !== key) {
      const shot = solveShot({ ...release, station: s.stationData, assist: this.assist, fire: s.onFire, rng: () => 0.5 });
      this.ghost = { key, shot };
    }
    const { shot } = this.ghost;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,235,0.8)';
    ctx.lineWidth = 3;
    ctx.setLineDash([4, 9]);
    ctx.beginPath();
    ctx.moveTo(this.handPoint.ball.x, this.handPoint.ball.y);
    for (let t = 0; t < shot.resolveAt; t += 0.035) {
      const p = this.project(pathAt(shot.path, t));
      if (p) ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawMeter(ctx) {
    if (!this.liveState() && !this.meterShot) return;
    const shotAge = this.meterShot ? this.time - this.meterShot.at : 99;
    const live = Boolean(this.heldBall) && this.liveState();
    if (!live && shotAge > 0.9) return;
    const { w, h } = this;
    const hand = this.handPoint?.ball || this.handPoint?.fingertips;
    if (!hand) return;
    const mh = clamp(h * 0.3, 110, 260);
    const mw = clamp(w * 0.016, 14, 24);
    const aimW = Math.max(70, mw * 4.5);
    const edge = Math.max(aimW / 2 + 14, mw + 30);
    const rim = this.project({ x: 0, y: HOOPS.rim, z: 0 });
    const offset = this.handPoint.radius + edge;
    let x = clamp(hand.x + offset, edge, w - edge);
    const bottom = clamp(hand.y + mh / 2, mh + 60, h - 34);
    if (rim && bottom - mh - 55 < rim.y + rim.s * 0.65) {
      const gap = rim.s * HOOPS.rimRadius + edge;
      if (Math.abs(x - rim.x) < gap) x = clamp(rim.x + gap, edge, w - edge);
    }
    const top = bottom - mh;
    const fire = this.session.active?.onFire ? RELEASE.fireBonus : 1;
    const perfect = RELEASE.perfect * this.assist.window;
    const bands = meterBands({ perfect, good: RELEASE.good, fire });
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
    if (live) aim = snapAim(this.tap ? aim * 0.9 : aim, this.assist);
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
    const pw = (aw / 2) * (perfect * fire / 1.2);
    ctx.fillRect(x - pw, ay - 5, pw * 2, 10);
    const ax = x + clamp(aim / 1.2, -1, 1) * (aw / 2 - 5);
    ctx.fillStyle = Math.abs(aim) <= perfect * fire ? GREEN : ORANGE;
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
