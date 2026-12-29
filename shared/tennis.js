/**
 * Tennis — pure rally and scoring logic. No DOM, no canvas, no sockets.
 *
 * The arcade model, in one paragraph: the ball follows real ballistic arcs,
 * bent by spin. A rally ends when the ball hits the net, bounces outside the
 * lines, bounces twice, or reaches your contact plane without a swing in the
 * timing window. Placement comes from where you are leaning, depth from how far
 * you tip the phone forward, power from how hard you swing, and the shape of the
 * swing picks the shot: drive, topspin, slice, lob, drop or smash.
 *
 * Two pieces are lifted from doncebay/tennis-training (MIT): the net-clearance
 * solver, which raises the launch until the arc clears the tape, and the idea
 * that placement should be a point on the court rather than a velocity. See
 * NOTICE.md.
 *
 * Units are metres and seconds, +z points away from the near player.
 */

export const COURT = {
  // A bigger show court: the extra depth gives a hard serve somewhere to
  // land, and the wider sidelines make the open-court angles matter.
  length: 15.0,      // baseline to net
  half: 5.0,         // singles sideline
  net: 0.914,
  service: 7.8,      // service line from net
};

export const GRAVITY = 12.0;      // arcade gravity: snappier than 9.81
export const CONTACT_Z = 11.2;    // where a player meets the ball
export const REACH = 2.2;         // how far a lean can cover, metres
// Generous on purpose: a phone swing is hard to time to the frame. Humans get the wide
// numbers; the CPU keeps its own (ai.grace).
export const GRACE = 0.95;        // a swing still connects this far outside reach
export const SWING_WINDOW = 0.34; // seconds either side of contact
export const PERFECT_WINDOW = 0.19;
export const AIM_MARGIN = { x: 0.9, z: 0.9 }; // aimed shots stay this far inside the lines
export const POINT_NAMES = ['0', '15', '30', '40'];
export const GAMES_TO_WIN = 4;

/** Pickups are low crease hoops the ball has to be threaded through. */
export const TOKEN_RADIUS = 0.92;
export const TOKEN_Y = 0.72;

/**
 * Shot shapes. `speed` scales pace, `arc` stretches flight time (a lob hangs),
 * `curve` is a sideways acceleration from side-spin, `dip` is extra gravity
 * from top-spin, and `clearance` is how much tape the arc must clear.
 */
export const SHOTS = {
  flat: { id: 'flat', label: 'Drive', speed: 1.0, arc: 1.0, curve: 0, dip: 0, clearance: 0.4, targetZ: 1.0 },
  topspin: { id: 'topspin', label: 'Topspin', speed: 1.04, arc: 1.1, curve: -1.5, dip: 5.4, clearance: 0.58, targetZ: 1.05 },
  slice: { id: 'slice', label: 'Slice', speed: 0.93, arc: 0.97, curve: 2.1, dip: 0, clearance: 0.32, targetZ: 0.96 },
  lob: { id: 'lob', label: 'Lob', speed: 0.78, arc: 1.74, curve: 0, dip: 0, clearance: 2.3, targetZ: 1.16 },
  drop: { id: 'drop', label: 'Drop shot', speed: 0.54, arc: 1.04, curve: 0.4, dip: 2.2, clearance: 0.62, targetZ: 0.42 },
  smash: { id: 'smash', label: 'Smash', speed: 1.26, arc: 0.74, curve: -0.7, dip: 2.6, clearance: 0.24, targetZ: 1.1 },
  // The two heavy options: Cannon trades height for pure pace, Chip trades
  // pace for a short, skidding ball that pulls the returner forward.
  power: { id: 'power', label: 'Cannon', speed: 1.34, arc: 0.8, curve: -1.6, dip: 4.4, clearance: 0.42, targetZ: 1.2 },
  chip: { id: 'chip', label: 'Chip', speed: 0.72, arc: 1.3, curve: 0.8, dip: 3.1, clearance: 1.25, targetZ: 0.7 },
};
export const SHOT_ORDER = ['flat', 'topspin', 'slice', 'lob', 'drop', 'smash', 'power', 'chip'];

/** Pace comes mostly from how hard the phone was swung. */
export function shotSpeed(power, cfg, { gain = 1, heat = 0, fan = false } = {}) {
  return (18 + clamp(power, 0.45, 1) * 20)
    * gain
    * (cfg?.speed || 1)
    * (1 + Math.min(5, Math.max(0, heat)) * 0.035)
    * (fan ? 1.16 : 1);
}

/** Pickups that hang over the court and reward a shot threaded through them. */
export const POWERUPS = {
  fan: { id: 'fan', label: 'Headwind Fan', short: 'FAN', blurb: 'Next shot is pure pace', color: '#e4572e' },
  magnet: { id: 'magnet', label: 'Magnet', short: 'MAG', blurb: 'Aim assist locks on', color: '#3d5a9b' },
  feather: { id: 'feather', label: 'Feather', short: 'FTH', blurb: 'The rival is frozen', color: '#6f8f5f' },
  stamp: { id: 'stamp', label: 'Stamp', short: 'STP', blurb: 'Stamps the rival down', color: '#8b5cc4' },
};
export const POWERUP_ORDER = ['fan', 'magnet', 'feather', 'stamp'];

/** Where a token may hang, in metres, so pickups never sit on the lines. */
const TOKEN_SLOTS = [
  { x: -3.0, z: 6.6 }, { x: 2.9, z: 8.3 }, { x: -1.5, z: 9.8 }, { x: 3.4, z: 5.6 },
  { x: 0.5, z: 10.7 }, { x: -3.8, z: 7.4 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** A doubles seat: the same fields the solo player already had, plus a home. */
function makeSeat(i, { human = false, name = `P${i + 1}`, avatar = null, hand = 'right', homeX = 0 } = {}) {
  return {
    slot: i, human, name, avatar, hand, homeX,
    x: homeX, tilt: 0, swingAt: -9, swingPower: 0.7,
    swingKind: 'flat', swingSide: null, backhand: false,
    aimY: 0, grace: GRACE, powerAt: -9, streak: 0, swingAnim: 0,
    vx: 0, lean: 0,
  };
}

export class TennisMatch {
  constructor({ aiSkill = 0.62, rng = Math.random, onEvent = () => {}, doubles = false, players = [] } = {}) {
    this.aiSkill = clamp(aiSkill, 0.2, 0.95);
    this.rng = rng;
    this.onEvent = onEvent;
    this.doubles = Boolean(doubles);
    this.t = 0;

    this.ball = {
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, live: false, bounces: 0,
      curve: 0, dip: 0, owner: 0, kind: 'flat',
    };
    this.points = [0, 0];
    this.games = [0, 0];
    this.server = 0;              // 0 = near player, 1 = rival
    this.state = 'rally';         // rally | point | over
    this.winner = null;

    this.rally = 0;
    this.longestRally = 0;
    this.pauseUntil = 0;
    this.lastPoint = null;
    this.lastShot = null;
    // Doubles only: the side that just lost a point is briefly down. If the
    // same side takes the next point, the partner has bailed them out.
    this.down = null;
    this.stats = { aces: 0, winners: 0, errors: 0, perfect: 0, shots: 0, tokens: 0, curves: 0, powerups: 0, revives: 0 };

    this.player = {
      x: 0, tilt: 0, hand: 'right', swingAt: -9, swingPower: 0.7,
      swingKind: 'flat', swingSide: null, backhand: false,
      aimY: 0, grace: GRACE, powerAt: -9,
    };
    this.ai = { x: 0, targetX: 0, grace: 0.45 };
    this.aiServeDelay = 0;

    // Doubles: four seats, two a side. The existing `player` and `ai` stay as
    // aliases for the near-left and far-left seats, so the solo code path and
    // its tests keep working unchanged.
    this.seats = [];
    this.near = [];
    this.far = [];
    if (this.doubles) {
      const roster = Array.isArray(players) ? players : [];
      this.seats = [0, 1, 2, 3].map((i) => makeSeat(i, {
        human: Boolean(roster[i]?.human),
        name: String(roster[i]?.name || `P${i + 1}`).slice(0, 32),
        avatar: roster[i]?.avatar || null,
        hand: roster[i]?.hand === 'left' ? 'left' : 'right',
        homeX: i % 2 ? COURT.half * 0.58 : -COURT.half * 0.58,
      }));
      this.player = this.seats[0];
      this.ai = this.seats[2];
      this.partner = this.seats[1];
      this.rival2 = this.seats[3];
      this.near = this.seats.slice(0, 2);
      this.far = this.seats.slice(2);
    }

    this.tokens = [];
    this.tray = [[], []];
    this.assistUntil = [0, 0];
    this.fanUntil = [0, 0];
    this.freezeUntil = [0, 0];
    this.tokenId = 1;

    this.startPoint();
  }

  /** Score as the scoreboard reads it: ['40', 'AD'] etc. */
  scoreLines() {
    const [a, b] = this.points;
    if (a >= 3 && b >= 3) return a === b ? ['40', '40'] : [a > b ? 'AD' : '40', b > a ? 'AD' : '40'];
    return [POINT_NAMES[a], POINT_NAMES[b]];
  }

  /* ── pickups ───────────────────────────────────────────────────────────── */

  /**
   * Two hoops per point, on the far half where the player's return goes. They
   * are placed in slots rather than randomly so a rally is readable: the same
   * two invitations, in new spots, every point.
   */
  spawnTokens() {
    this.tokens = [];
    const slot = TOKEN_SLOTS[Math.floor(this.rng() * TOKEN_SLOTS.length) % TOKEN_SLOTS.length];
    const pool = POWERUP_ORDER[Math.floor(this.rng() * POWERUP_ORDER.length) % POWERUP_ORDER.length];
    // One on each half: the player aims at the far hoop, the rival at the near
    // one, so both sides have a target and neither can steal the other's.
    this.tokens.push({
      id: this.tokenId++, x: slot.x, y: TOKEN_Y, z: slot.z, reward: pool, taken: false, born: this.t,
    });
    this.tokens.push({
      id: this.tokenId++, x: -slot.x * 0.85, y: TOKEN_Y, z: -slot.z, reward: pool, taken: false, born: this.t,
    });
  }

  /** A shot or a rival's shot passing through the hoop collects it. */
  collectTokens(by) {
    const b = this.ball;
    for (const token of this.tokens) {
      if (token.taken) continue;
      const dx = b.x - token.x;
      const dz = b.z - token.z;
      const dy = b.y - token.y;
      if (dx * dx + dz * dz > TOKEN_RADIUS * TOKEN_RADIUS) continue;
      if (Math.abs(dy) > TOKEN_RADIUS + 0.5) continue;
      if (Math.sign(b.vz) !== Math.sign(token.z)) continue;
      token.taken = true;
      if (this.tray[by].length >= 3) this.tray[by].shift();
      this.tray[by].push(token.reward);
      if (by === 0) this.stats.tokens += 1;
      this.onEvent({ type: 'token', side: by, token, reward: token.reward, tray: [...this.tray[by]] });
    }
  }

  /** Use the oldest pickup in a side's tray and hand back its effect. */
  usePowerup(side = 0) {
    const id = this.tray[side]?.[0];
    if (!id) return null;
    this.tray[side].shift();
    if (side === 0) this.stats.powerups += 1;
    if (id === 'fan') this.fanUntil[side] = this.t + 10;
    else if (id === 'magnet') this.assistUntil[side] = this.t + 9;
    else if (id === 'feather') this.freezeUntil[1 - side] = this.t + 1.5;
    else if (id === 'stamp') this.freezeUntil[1 - side] = this.t + 2.4;
    const power = POWERUPS[id];
    this.onEvent({ type: 'powerup', side, reward: id, power, tray: [...this.tray[side]] });
    return power;
  }

  /** The rival uses what it picks up, a beat later, so the player can react. */
  aiUsePowerup() {
    if (!this.tray[1].length) return;
    if (this.t < (this.aiUseAt || 0)) return;
    this.aiUseAt = this.t + 1.2;
    this.usePowerup(1);
  }

  startPoint() {
    this.state = 'rally';
    this.rally = 0;
    this.ball.bounces = 0;
    this.ball.curve = 0;
    this.ball.dip = 0;
    this.player.x = 0;
    this.player.tilt = 0;
    this.player.swingSide = null;
    this.ai.x = 0;
    this.ai.targetX = 0;
    if (this.seats.length) {
      for (const seat of this.seats) {
        seat.streak = 0;
        seat.x = seat.homeX;
        seat.swingAt = -9;
        seat.swingSide = null;
      }
    }
    this.spawnTokens();

    const by = this.server;
    const from = by === 0
      ? { x: 0.7, y: 0.9, z: -COURT.length + 0.5 }
      : { x: -0.7, y: 0.9, z: COURT.length - 0.5 };
    const target = by === 0
      ? { x: -1.9, z: COURT.service - 0.6 }
      : { x: 1.9, z: -(COURT.service - 0.6) };

    // Serves are deliberately hot: the scoreboard reads the speed before the
    // first rally ball, which is the tennis equivalent of a starting gun.
    this.launch(from, target, { speed: 36, arc: 1.15, by, kind: 'serve' });
    this.onEvent({
      type: 'serve', by,
      speed: this.lastShot.speed,
      speedKmh: Math.round(this.lastShot.speed * 3.6),
      speedMph: Math.round(this.lastShot.speed * 2.23694),
    });
  }

  /**
   * Send the ball from `from` to a landing point, as a real arc that clears the
   * net by the shot's clearance.
   *
   * Flight time comes from distance and speed; the launch angle is solved so it
   * arrives at the target, which is what makes placement and power separate
   * knobs instead of one. If the arc would clip the tape, the flight time is
   * stretched until it clears — the solver from tennis-training, adapted to a
   * target at ground level.
   */
  launch(from, target, { speed = 20, arc = 1, by = 0, kind = 'flat', clearance = 0.4, heat = 0 } = {}) {
    const cfg = SHOTS[kind] || SHOTS.flat;
    const dx = target.x - from.x;
    const dz = target.z - from.z;
    const distance = Math.hypot(dx, dz);
    let T = Math.max(0.3, (distance / Math.max(4, speed)) * arc);
    let vx = dx / T;
    let vz = dz / T;
    let vy = ((target.y ?? 0) - (from.y ?? 0.9) + 0.5 * GRAVITY * T * T) / T;

    for (let i = 0; i < 40; i += 1) {
      vx = dx / T;
      vz = dz / T;
      vy = ((target.y ?? 0) - (from.y ?? 0.9) + 0.5 * GRAVITY * T * T) / T;
      if (Math.sign(from.z) !== Math.sign(target.z)) {
        const tn = (0 - from.z) / vz;
        if (tn > 0 && tn < T) {
          const yn = (from.y ?? 0.9) + vy * tn - 0.5 * GRAVITY * tn * tn;
          if (yn < COURT.net + clearance) {
            T *= 1.055;
            continue;
          }
        }
      }
      break;
    }

    const b = this.ball;
    b.x = from.x;
    b.y = from.y ?? 0.9;
    b.z = from.z;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.live = true;
    b.bounces = 0;
    b.kind = kind;
    // A hot racket bends the ball harder: every clean return builds the
    // hitter's streak, and five in a row is an exaggerated banana.
    const heatK = 1 + Math.min(5, heat) * 0.2;
    b.curve = (cfg.curve || 0) * (by === 0 ? 1 : -1) * heatK + (heat >= 5 ? (by === 0 ? 1 : -1) * 2.4 : 0);
    b.dip = cfg.dip || 0;
    b.owner = by;
    b.fire = Math.min(5, heat);
    // The speed gun must report the ball that actually exists, not the nominal
    // speed requested before the arc solver stretched the flight time.
    const actualSpeed = Math.hypot(b.vx, b.vy, b.vz);

    this.rally += 1;
    this.longestRally = Math.max(this.longestRally, this.rally);
    this.lastShot = { by, kind, t: this.t, from: { ...from }, target: { ...target }, speed: actualSpeed };
    this.onEvent({ type: 'launch', by, kind, target, curve: b.curve });
  }

  /**
   * Register a swing. The hit itself is resolved when the ball reaches the
   * contact plane, so the timing grade is the real gap between this moment and
   * the moment of contact.
   */
  seatOf(slot) {
    if (!this.seats.length) return this.player;
    return this.seats.find((s) => s.slot === slot) || this.player;
  }

  swing({ tilt = this.player.tilt, power = 0.7, kind = 'flat', stroke = null, aim = 0, slot = 0 } = {}) {
    const seat = this.seatOf(slot);
    seat.swingAt = this.t;
    seat.swingPower = clamp(power, 0.45, 1);
    seat.swingKind = SHOT_ORDER.includes(kind) ? kind : 'flat';
    // A phone-reported stroke wins over the ball-side guess; null means "work
    // it out when the ball arrives".
    seat.swingSide = stroke === 'forehand' || stroke === 'backhand' ? stroke : null;
    seat.tilt = clamp(tilt, -1, 1);
    seat.aimY = clamp(aim, -1, 1);
    seat.swingAnim = 0.42;
  }

  setHand(hand, slot = 0) {
    this.seatOf(slot).hand = hand === 'left' ? 'left' : 'right';
  }

  setTilt(tilt, slot = 0) {
    this.seatOf(slot).tilt = clamp(tilt, -1, 1);
  }

  /** Forehand or backhand: the ball's side decides, mirrored for a left-hander. */
  strokeSide(ballX) {
    const offset = ballX - this.player.x;
    const forehandSide = this.player.hand === 'right' ? 1 : -1;
    const backhand = offset * forehandSide < -0.15;
    this.player.backhand = backhand;
    return backhand ? 'backhand' : 'forehand';
  }

  /**
   * Pick the landing point.
   *
   * Skill sets the base angle; the phone's vertical aim leans the depth short or
   * long; and an assist (the magnet pickup, or the built-in grace) bends the
   * shot toward a hoop when one is close to the line you already chose. The
   * assist never invents a target — it only nudges, so aiming is still the job.
   */
  aimTarget({ side, power, perfect }, seat = this.player) {
    const cfg = SHOTS[seat.swingKind] || SHOTS.flat;
    const sign = seat.tilt;
    const assist = (this.t < this.assistUntil[0] ? 1 : 0) + (perfect ? 0.25 : 0);

    let targetX = sign * (3.0 + power * 2.4);
    let targetZ = (6.0 + power * 7.2) * cfg.targetZ;
    targetZ += seat.aimY * 2.4 * (seat.swingKind === 'lob' || seat.swingKind === 'drop' ? 1.5 : 1);
    // Small scatter only: the shot goes where you leaned, not somewhere near it.
    targetX += (this.rng() - 0.5) * (perfect ? 0.2 : 0.45);

    // Curve the aim toward a hoop the shot is already near.
    let locked = null;
    let best = 2.6;
    for (const token of this.tokens) {
      if (token.taken) continue;
      const dx = Math.abs(token.x - targetX);
      const dz = Math.abs(token.z - targetZ);
      if (dx > best || dz > 3.2) continue;
      best = dx;
      locked = token;
    }
    if (locked) {
      const pull = 0.55 + assist * 0.4;
      targetX += (locked.x - targetX) * pull;
      targetZ += (locked.z - targetZ) * pull * 0.9;
    }

    // Drop and lob are aimed shorter on purpose; the solver still clears the net.
    if (seat.swingKind === 'drop') targetZ = Math.max(2.6, targetZ * 0.55);
    if (side === 'backhand' && !perfect) targetX = clamp(targetX, -2.9, 2.9);

    return {
      // Aim assist: whatever the lean and power said, the ball lands in, not on the line.
      x: clamp(targetX, -COURT.half + AIM_MARGIN.x, COURT.half - AIM_MARGIN.x),
      z: clamp(targetZ, 3.0, COURT.length - AIM_MARGIN.z),
      locked,
      assist: assist > 0,
    };
  }

  resolvePlayer() {
    const since = this.t - this.player.swingAt;
    const gap = Math.abs(this.ball.x - this.player.x);

    if (since > SWING_WINDOW) return this.fault(0, since > 5 ? 'no swing' : 'early');
    if (gap > REACH + this.player.grace) return this.fault(0, 'out of reach');

    const perfect = since <= PERFECT_WINDOW;
    const power = this.player.swingPower;
    // The phone already told us which stroke it was (hand + swing direction);
    // only guess from the ball when the swing had no clear side to it.
    let side = this.player.swingSide;
    if (side) this.player.backhand = side === 'backhand';
    else side = this.strokeSide(this.ball.x);

    const kind = this.player.swingKind;
    const cfg = SHOTS[kind] || SHOTS.flat;
    const aimed = this.aimTarget({ side, power, perfect });
    const fan = this.t < this.fanUntil[0];
    const grade = fan ? 'perfect' : perfect ? 'perfect' : 'good';

    // A smash needs a high ball; hitting down on a low one is just a drive.
    const canSmash = this.ball.y > 1.35 || this.ball.bounces === 0;
    const shotKind = kind === 'smash' && !canSmash ? 'flat' : kind;
    const shotCfg = SHOTS[shotKind] || cfg;

    this.stats.shots += 1;
    if (perfect) this.stats.perfect += 1;
    if (shotCfg.curve) this.stats.curves += 1;

    const gain = perfect ? 1 : 0.9;
    const speed = shotSpeed(power, shotCfg, { gain, fan });
    const arc = shotCfg.arc * (perfect ? 1 : 1.04);

    this.launch(
      { x: this.ball.x, y: Math.max(0.45, this.ball.y), z: this.ball.z },
      { x: aimed.x, z: aimed.z },
      { speed, arc, by: 0, kind: shotKind, clearance: shotCfg.clearance },
    );

    this.onEvent({
      type: 'hit',
      by: 0,
      side,
      stroke: side,
      kind: shotKind,
      grade,
      perfect: grade === 'perfect',
      early: since > 0,
      gap,
      speed: this.lastShot.speed,
      speedKmh: Math.round(this.lastShot.speed * 3.6),
      speedMph: Math.round(this.lastShot.speed * 2.23694),
      target: { x: aimed.x, z: aimed.z },
      assist: aimed.assist,
      token: aimed.locked ? { x: aimed.locked.x, z: aimed.locked.z, reward: aimed.locked.reward } : null,
      power: fan ? 'fan' : null,
    });
    this.player.swingSide = null;
  }

  resolveAI() {
    const frozen = this.t < this.freezeUntil[1];
    const reachable = !frozen && Math.abs(this.ball.x - this.ai.x) <= 2.05 + this.ai.grace;
    const missChance = frozen ? 1 : clamp(0.3 - this.aiSkill * 0.3, 0.015, 0.3);
    if (!reachable || this.rng() < missChance) {
      return this.awardPoint(0, frozen ? 'frozen' : 'winner');
    }

    // Hit away from the player, with skill-scaled noise.
    const away = this.player.x >= 0 ? -1 : 1;
    const noise = (1 - this.aiSkill) * 2.6;
    let targetX = clamp(away * (1.9 + this.rng() * 2.0) + (this.rng() - 0.5) * noise, -COURT.half + 0.4, COURT.half - 0.4);
    let targetZ = -(6.2 + this.rng() * 7.2);
    if (this.rng() < (1 - this.aiSkill) * 0.12) targetX = COURT.half + 1.4;

    // The rival threads a hoop when one is on its line, too.
    for (const token of this.tokens) {
      if (token.taken || token.z > 0) continue;
      if (Math.abs(token.x - targetX) < 1.2 && Math.abs(token.z - targetZ) < 2.5) {
        targetX = token.x;
        targetZ = token.z;
        break;
      }
    }

    this.launch(
      { x: this.ball.x, y: Math.max(0.4, this.ball.y), z: this.ball.z },
      { x: targetX, z: targetZ },
      { speed: 23 + this.rng() * 9, arc: 1.0, by: 1, kind: 'flat' },
    );
    this.aiUsePowerup();
  }

  fault(loser, reason) {
    if (loser === 0) this.stats.errors += 1;
    this.awardPoint(1 - loser, reason);
  }

  awardPoint(side, reason) {
    if (this.state === 'over' || this.state === 'point') return;
    this.ball.live = false;
    this.points[side] += 1;
    if (this.doubles && this.down?.side === side && this.t - this.down.at <= 8) {
      this.stats.revives += 1;
      this.onEvent({ type: 'revive', side, at: this.t });
    }
    this.lastPoint = { side, reason, at: this.t };
    // The side that conceded is down until the next point tells us whether
    // their partner answered.
    this.down = { side: 1 - side, at: this.t };
    this.onEvent({ type: 'point', side, reason, points: [...this.points], games: [...this.games] });

    if (this.points[side] >= 4) return this.awardGame(side);

    this.state = 'point';
    this.pauseUntil = this.t + 1.3;
  }

  awardGame(side) {
    this.games[side] += 1;
    this.points = [0, 0];
    this.server = this.server === 0 ? 1 : 0;
    this.onEvent({ type: 'game', side, games: [...this.games] });

    if (this.games[side] >= GAMES_TO_WIN) {
      this.state = 'over';
      this.winner = side;
      this.onEvent({ type: 'over', winner: side, games: [...this.games] });
      return;
    }
    this.state = 'point';
    this.pauseUntil = this.t + 2.2;
  }

  /** Move four seats without touching the solo movement model. */
  stepSeats(step) {
    const b = this.ball;
    for (const seat of this.seats) {
      const near = seat.slot < 2;
      const team = near ? 0 : 1;
      let target = seat.homeX;
      if (seat.human) {
        target = seat.homeX + seat.tilt * 2.1;
      } else if (b.live && Math.sign(b.vz) === (near ? -1 : 1)) {
        const mate = this.seats.find((o) => o !== seat && (o.slot < 2) === near);
        const mine = Math.abs(b.x - seat.homeX);
        const theirs = Math.abs(b.x - mate.homeX);
        if (mine <= theirs) target = b.x;
      }
      // Each seat owns a side of the court, not a side of the net: the left
      // player covers the left half whichever team they are on.
      target = seat.homeX < 0
        ? clamp(target, -COURT.half - 0.2, -0.15)
        : clamp(target, 0.15, COURT.half + 0.2);
      const frozen = this.t < this.freezeUntil[team];
      const speed = (frozen ? 0 : 4.8) * step;
      const before = seat.x;
      seat.x += clamp(target - seat.x, -speed, speed);
      // Lean into the step: the avatar reading is the difference between a
      // player sliding on rails and one whose weight is going somewhere.
      seat.vx = (seat.x - before) / Math.max(step, 1e-4);
      seat.lean = clamp(seat.vx * 0.045, -0.3, 0.3);
    }
  }

  /**
   * Who meets the ball on one side of a doubles net: a teammate who swung and
   * can reach it, otherwise the nearest covering player (the AI partner can
   * bail out a human who mistimed), otherwise the point is lost.
   */
  resolveSide(side) {
    const seats = side === 0 ? this.near : this.far;
    if (!seats?.length) return side === 0 ? this.resolvePlayer() : this.resolveAI();
    const b = this.ball;
    const gapOf = (s) => Math.abs(b.x - s.x);
    const swung = seats.filter((s) => this.t - s.swingAt <= SWING_WINDOW && gapOf(s) <= REACH + s.grace);
    const cover = seats.filter((s) => gapOf(s) <= 2.05 + (s.grace || 0.45));
    const pick = swung.sort((a, b2) => gapOf(a) - gapOf(b2))[0]
      || (side === 1 ? cover.sort((a, b2) => gapOf(a) - gapOf(b2))[0] : null)
      || (side === 0 ? cover.sort((a, b2) => gapOf(a) - gapOf(b2))[0] : null);
    if (!pick) return this.fault(side, side === 0 ? 'no swing' : 'winner');
    if (pick.human && this.t - pick.swingAt <= SWING_WINDOW) return this.resolveSeat(pick, side);
    if (!pick.human) return this.aiSeat(pick, side);
    return this.fault(side, 'no swing');
  }

  /** A human doubles return, using the seat rather than the singleton. */
  resolveSeat(seat, side) {
    const since = this.t - seat.swingAt;
    const gap = Math.abs(this.ball.x - seat.x);
    if (gap > REACH + seat.grace) return this.fault(side, 'out of reach');
    const perfect = since <= PERFECT_WINDOW;
    const power = seat.swingPower;
    let stroke = seat.swingSide;
    if (!stroke) {
      const forehandSide = seat.hand === 'right' ? 1 : -1;
      stroke = (this.ball.x - seat.x) * forehandSide < -0.15 ? 'backhand' : 'forehand';
    }
    seat.backhand = stroke === 'backhand';
    const shotKind = seat.swingKind;
    const cfg = SHOTS[shotKind] || SHOTS.flat;
    const aimed = this.aimTarget({ side: stroke, power, perfect }, seat);
    const heat = seat.streak;
    const gain = perfect ? 1 : 0.9;
    const speed = shotSpeed(power, cfg, { gain, heat });
    const arc = cfg.arc * (perfect ? 1 : 1.04);

    this.launch(
      { x: this.ball.x, y: Math.max(0.45, this.ball.y), z: this.ball.z },
      { x: aimed.x, z: aimed.z },
      { speed, arc, by: side, kind: shotKind, clearance: cfg.clearance, heat },
    );
    seat.streak = Math.min(5, heat + 1);
    if (side === 0) {
      this.stats.shots += 1;
      if (perfect) this.stats.perfect += 1;
    }
    this.onEvent({
      type: 'hit', by: side, seat: seat.slot, name: seat.name, side: stroke, stroke,
      kind: shotKind, grade: perfect ? 'perfect' : 'good', perfect,
      early: since > 0, gap, speed: this.lastShot.speed,
      speedKmh: Math.round(this.lastShot.speed * 3.6), speedMph: Math.round(this.lastShot.speed * 2.23694),
      target: { x: aimed.x, z: aimed.z }, assist: aimed.assist,
      token: aimed.locked ? { x: aimed.locked.x, z: aimed.locked.z, reward: aimed.locked.reward } : null,
      heat: seat.streak, streak: seat.streak,
    });
    seat.swingSide = null;
  }

  /** A doubles AI return: aims at the open court, and heats up like anyone. */
  aiSeat(seat, side) {
    const frozen = this.t < this.freezeUntil[side];
    if (frozen || this.rng() < clamp(0.2 - this.aiSkill * 0.12, 0.01, 0.2)) {
      return this.awardPoint(1 - side, frozen ? 'frozen' : 'winner');
    }
    const away = this.player.x >= 0 ? -1 : 1;
    let targetX = clamp(away * (1.9 + this.rng() * 2.0), -COURT.half + 0.4, COURT.half - 0.4);
    let targetZ = side === 1 ? -(6.2 + this.rng() * 7.2) : (6.2 + this.rng() * 7.2);
    const heat = seat.streak;
    const speed = 23 + this.rng() * 9;
    this.launch(
      { x: this.ball.x, y: Math.max(0.4, this.ball.y), z: this.ball.z },
      { x: targetX, z: targetZ },
      { speed, arc: 1.0, by: side, kind: 'flat', heat },
    );
    seat.streak = Math.min(5, heat + 1);
    this.onEvent({
      type: 'hit', by: side, seat: seat.slot, name: seat.name, side: 'forehand', stroke: 'forehand',
      kind: 'flat', grade: 'good', perfect: false, early: false, gap: 0,
      speed: this.lastShot.speed, speedKmh: Math.round(this.lastShot.speed * 3.6),
      speedMph: Math.round(this.lastShot.speed * 2.23694),
      target: { x: targetX, z: targetZ }, heat: seat.streak, streak: seat.streak,
    });
  }

  step(dt) {
    const step = clamp(dt, 0, 1 / 20);
    this.t += step;

    if (this.doubles) this.stepSeats(step);

    // Both players drift on their feet every frame, even between points. The
    // lean drives the feet, and the grace step pulls the player a little toward
    // a ball that is about to arrive, so a good swing is not wasted on a
    // centimetre of footwork.
    if (!this.doubles) {
      const playerX = this.player.tilt * (COURT.half + 0.15);
      this.player.x += (playerX - this.player.x) * clamp(step * 12, 0, 1);
      if (this.ball.live && this.ball.vz < 0 && this.ball.z < -4) {
        const toBall = this.ball.x - this.player.x;
        const pull = clamp(Math.abs(toBall) - 0.6, 0, 0.55) * Math.sign(toBall);
        this.player.x = clamp(this.player.x + pull * step * 3.2, -COURT.half - 0.3, COURT.half + 0.3);
      }
    }

    // The rival reads the incoming ball and runs to where it will arrive. It
    // used to drift toward wherever it had last hit the ball, which is the
    // opposite end of the court and made it whiff every serve.
    if (!this.doubles) {
      if (this.ball.live && this.ball.vz > 0) {
        const remaining = (CONTACT_Z - this.ball.z) / this.ball.vz;
        if (remaining > 0 && remaining < 3) {
          this.ai.targetX = clamp(
            this.ball.x + this.ball.vx * remaining,
            -COURT.half - 0.5,
            COURT.half + 0.5,
          );
        }
      }
      const frozen = this.t < this.freezeUntil[1];
      const aiSpeed = (frozen ? 0 : 4.2) * step;
      this.ai.x += clamp(this.ai.targetX - this.ai.x, -aiSpeed, aiSpeed);
    }

    if (this.state === 'point') {
      if (this.t >= this.pauseUntil) this.startPoint();
      return;
    }
    if (this.state !== 'rally') return;

    const b = this.ball;
    if (!b.live) return;

    const prevZ = b.z;
    const prevY = b.y;
    const prevX = b.x;

    b.vy -= (GRAVITY + (b.dip || 0)) * step;
    b.vx += (b.curve || 0) * step;
    b.x += b.vx * step;
    b.y += b.vy * step;
    b.z += b.vz * step;

    // Net: crossing z = 0 under the tape loses the point.
    if ((prevZ < 0) !== (b.z < 0)) {
      const span = b.z - prevZ || 1e-9;
      const crossY = prevY + (b.y - prevY) * ((0 - prevZ) / span);
      if (crossY < COURT.net) return this.fault(b.vz > 0 ? 0 : 1, 'net');
    }

    // Bounce.
    if (b.y <= 0 && b.vy < 0) {
      const at = Math.max(0, Math.min(1, prevY / ((prevY - b.y) || 1)));
      b.y = 0;
      b.vy = -b.vy * 0.72;
      b.bounces += 1;
      const x = prevX + (b.x - prevX) * at;
      const z = prevZ + (b.z - prevZ) * at;
      const inCourt = Math.abs(x) <= COURT.half && Math.abs(z) <= COURT.length;
      this.onEvent({ type: 'bounce', x, z, inCourt, bounces: b.bounces });
      if (!inCourt) return this.fault(b.vz > 0 ? 0 : 1, 'out');
      if (b.bounces >= 2) return this.fault(b.vz > 0 ? 1 : 0, 'double bounce');
    }

    // Contact planes.
    if (b.vz > 0 && b.z >= CONTACT_Z) return this.doubles ? this.resolveSide(1) : this.resolveAI();
    if (b.vz < 0 && b.z <= -CONTACT_Z) return this.doubles ? this.resolveSide(0) : this.resolvePlayer();

    // Sailed clean past the back of the court.
    if (b.z > COURT.length + 4) return this.fault(0, 'long');
    if (b.z < -COURT.length - 4) return this.fault(1, 'long');

    this.collectTokens(b.owner ?? 0);
  }

  /** What the phone locker and the result card need after a match. */
  summary() {
    return {
      winner: this.winner,
      games: [...this.games],
      pointsWon: this.games[0] * 4 + this.points[0],
      pointsLost: this.games[1] * 4 + this.points[1],
      aces: this.stats.aces,
      winners: this.stats.winners,
      errors: this.stats.errors,
      perfect: this.stats.perfect,
      tokens: this.stats.tokens,
      curves: this.stats.curves,
      powerups: this.stats.powerups,
      revives: this.stats.revives,
      longestRally: this.longestRally,
      duration: Math.round(this.t * 10) / 10,
    };
  }
}
