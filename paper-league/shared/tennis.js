/**
 * Tennis — pure rally and scoring logic. No DOM, no canvas, no sockets.
 *
 * The arcade model, in one paragraph: the ball follows real ballistic arcs. A
 * rally ends when the ball hits the net, bounces outside the lines, bounces
 * twice, or reaches your contact plane without a swing in the timing window.
 * Placement comes from where you are leaning, power from how hard you swing,
 * and accuracy from how well you timed it. That keeps one input (the phone's
 * tilt) meaningful for both movement and aim, which a swing-direction model
 * cannot promise across devices.
 *
 * Units are metres and seconds, +z points away from the near player.
 */

export const COURT = {
  length: 11.885,    // baseline to net
  half: 4.115,       // singles sideline
  net: 0.914,
  service: 6.4,      // service line from net
};

export const GRAVITY = 12.0;      // arcade gravity: snappier than 9.81
export const CONTACT_Z = 9.4;     // where a player meets the ball
export const REACH = 1.95;        // how far a lean can cover, metres
export const SWING_WINDOW = 0.22; // seconds either side of contact
export const PERFECT_WINDOW = 0.11;
export const POINT_NAMES = ['0', '15', '30', '40'];
export const GAMES_TO_WIN = 4;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class TennisMatch {
  constructor({ aiSkill = 0.62, rng = Math.random, onEvent = () => {} } = {}) {
    this.aiSkill = clamp(aiSkill, 0.2, 0.95);
    this.rng = rng;
    this.onEvent = onEvent;
    this.t = 0;

    this.ball = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, live: false, bounces: 0 };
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
    this.stats = { aces: 0, winners: 0, errors: 0, perfect: 0, shots: 0 };

    this.player = {
      x: 0, tilt: 0, hand: 'right', swingAt: -9, swingPower: 0.7,
      swingKind: 'flat', swingSide: null, backhand: false,
    };
    this.ai = { x: 0, targetX: 0 };
    this.aiServeDelay = 0;

    this.startPoint();
  }

  /** Score as the scoreboard reads it: ['40', 'AD'] etc. */
  scoreLines() {
    const [a, b] = this.points;
    if (a >= 3 && b >= 3) return a === b ? ['40', '40'] : [a > b ? 'AD' : '40', b > a ? 'AD' : '40'];
    return [POINT_NAMES[a], POINT_NAMES[b]];
  }

  startPoint() {
    this.state = 'rally';
    this.rally = 0;
    this.ball.bounces = 0;
    this.player.x = 0;
    this.player.tilt = 0;
    this.player.swingSide = null;
    this.ai.x = 0;
    this.ai.targetX = 0;

    const by = this.server;
    const from = by === 0
      ? { x: 0.7, y: 0.9, z: -COURT.length + 0.5 }
      : { x: -0.7, y: 0.9, z: COURT.length - 0.5 };
    const target = by === 0
      ? { x: -1.9, z: COURT.service - 0.6 }
      : { x: 1.9, z: -(COURT.service - 0.6) };

    this.launch(from, target, { speed: 17, arc: 1.15, by, kind: 'serve' });
    this.onEvent({ type: 'serve', by });
  }

  /**
   * Send the ball from `from` to a landing point, as a real arc.
   * Flight time comes from distance and speed; the launch angle is solved so it
   * arrives at ground level, which is what makes placement and power separate
   * knobs instead of one.
   */
  launch(from, target, { speed = 20, arc = 1, by = 0, kind = 'flat' } = {}) {
    const dx = target.x - from.x;
    const dz = target.z - from.z;
    const distance = Math.hypot(dx, dz);
    const T = Math.max(0.32, (distance / speed) * arc);
    const b = this.ball;
    b.x = from.x;
    b.y = from.y ?? 0.9;
    b.z = from.z;
    b.vx = dx / T;
    b.vz = dz / T;
    b.vy = ((0 - b.y) + 0.5 * GRAVITY * T * T) / T;
    b.live = true;
    b.bounces = 0;

    this.rally += 1;
    this.longestRally = Math.max(this.longestRally, this.rally);
    this.lastShot = { by, kind, t: this.t, from: { ...from }, target: { ...target } };
    this.onEvent({ type: 'launch', by, kind, target });
  }

  /**
   * Register a swing. The hit itself is resolved when the ball reaches the
   * contact plane, so the timing grade is the real gap between this moment and
   * the moment of contact.
   */
  swing({ tilt = this.player.tilt, power = 0.7, kind = 'flat', stroke = null } = {}) {
    this.player.swingAt = this.t;
    this.player.swingPower = clamp(power, 0.45, 1);
    this.player.swingKind = ['flat', 'topspin', 'slice'].includes(kind) ? kind : 'flat';
    // A phone-reported stroke wins over the ball-side guess; null means "work
    // it out when the ball arrives".
    this.player.swingSide = stroke === 'forehand' || stroke === 'backhand' ? stroke : null;
    this.player.tilt = clamp(tilt, -1, 1);
  }

  setHand(hand) {
    this.player.hand = hand === 'left' ? 'left' : 'right';
  }

  setTilt(tilt) {
    this.player.tilt = clamp(tilt, -1, 1);
  }

  /** Forehand or backhand: the ball's side decides, mirrored for a left-hander. */
  strokeSide(ballX) {
    const offset = ballX - this.player.x;
    const forehandSide = this.player.hand === 'right' ? 1 : -1;
    const backhand = offset * forehandSide < -0.15;
    this.player.backhand = backhand;
    return backhand ? 'backhand' : 'forehand';
  }

  resolvePlayer() {
    const since = this.t - this.player.swingAt;
    const gap = Math.abs(this.ball.x - this.player.x);

    if (since > SWING_WINDOW) return this.fault(0, since > 5 ? 'no swing' : 'early');
    if (gap > REACH) return this.fault(0, 'out of reach');

    const perfect = since <= PERFECT_WINDOW;
    const power = this.player.swingPower;
    // The phone already told us which stroke it was (hand + swing direction);
    // only guess from the ball when the swing had no clear side to it.
    let side = this.player.swingSide;
    if (side) this.player.backhand = side === 'backhand';
    else side = this.strokeSide(this.ball.x);
    const sign = this.player.tilt;

    // Lie is the aim; timing is the accuracy. Backhands trade pace for control.
    const spread = sign * (2.4 + power * 1.9);
    const error = (this.rng() - 0.5) * (perfect ? 0.9 : 2.4);
    let targetX = clamp(spread + error, -COURT.half + 0.3, COURT.half - 0.3);
    let targetZ = 4.8 + power * 5.6;
    if (side === 'backhand' && !perfect) targetX = clamp(targetX, -2.9, 2.9);

    // A mistimed hard swing occasionally sails long — the classic unforced error.
    if (!perfect && this.rng() < 0.07) targetZ = COURT.length + 1.2;

    const gain = perfect ? 1 : 0.88;
    const arc = this.player.swingKind === 'topspin' ? 1.14
      : this.player.swingKind === 'slice' ? 0.94 : 1.02;
    // Forehands are the flat, fast one; backhands trade a little pace for angle.
    const pace = side === 'forehand' ? 1.04 : 0.97;

    this.stats.shots += 1;
    if (perfect) this.stats.perfect += 1;

    this.launch(
      { x: this.ball.x, y: Math.max(0.45, this.ball.y), z: this.ball.z },
      { x: targetX, z: targetZ },
      { speed: (17 + power * 10) * gain * pace, arc, by: 0, kind: this.player.swingKind },
    );
    this.onEvent({
      type: 'hit',
      by: 0,
      side,
      stroke: side,
      kind: this.player.swingKind,
      grade: perfect ? 'perfect' : 'good',
      early: since > 0,
      speed: (17 + power * 10) * gain * pace,
    });
    this.player.swingSide = null;
  }

  resolveAI() {
    const reachable = Math.abs(this.ball.x - this.ai.x) <= 2.05;
    const missChance = clamp(0.3 - this.aiSkill * 0.3, 0.015, 0.3);
    if (!reachable || this.rng() < missChance) {
      return this.awardPoint(0, 'winner');
    }

    // Hit away from the player, with skill-scaled noise.
    const away = this.player.x >= 0 ? -1 : 1;
    const noise = (1 - this.aiSkill) * 2.6;
    let targetX = clamp(away * (1.9 + this.rng() * 2.0) + (this.rng() - 0.5) * noise, -COURT.half + 0.4, COURT.half - 0.4);
    const targetZ = -(4.8 + this.rng() * 5.4);
    if (this.rng() < (1 - this.aiSkill) * 0.12) targetX = COURT.half + 1.4;

    this.launch(
      { x: this.ball.x, y: Math.max(0.4, this.ball.y), z: this.ball.z },
      { x: targetX, z: targetZ },
      { speed: 17 + this.rng() * 8, arc: 1.0, by: 1, kind: 'flat' },
    );
  }

  fault(loser, reason) {
    if (loser === 0) this.stats.errors += 1;
    this.awardPoint(1 - loser, reason);
  }

  awardPoint(side, reason) {
    if (this.state === 'over' || this.state === 'point') return;
    this.ball.live = false;
    this.points[side] += 1;
    this.lastPoint = { side, reason, at: this.t };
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

  step(dt) {
    const step = clamp(dt, 0, 1 / 20);
    this.t += step;

    // Both players drift on their feet every frame, even between points.
    const playerX = this.player.tilt * (COURT.half + 0.15);
    this.player.x += (playerX - this.player.x) * clamp(step * 12, 0, 1);

    // The rival reads the incoming ball and runs to where it will arrive. It
    // used to drift toward wherever it had last hit the ball, which is the
    // opposite end of the court and made it whiff every serve.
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
    const aiSpeed = 4.2 * step;
    this.ai.x += clamp(this.ai.targetX - this.ai.x, -aiSpeed, aiSpeed);

    if (this.state === 'point') {
      if (this.t >= this.pauseUntil) this.startPoint();
      return;
    }
    if (this.state !== 'rally') return;

    const b = this.ball;
    if (!b.live) return;

    const prevZ = b.z;
    const prevY = b.y;

    b.vy -= GRAVITY * step;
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
      b.y = 0;
      b.vy = -b.vy * 0.72;
      b.bounces += 1;
      const inCourt = Math.abs(b.x) <= COURT.half && Math.abs(b.z) <= COURT.length;
      this.onEvent({ type: 'bounce', x: b.x, z: b.z, inCourt, bounces: b.bounces });
      if (!inCourt) return this.fault(b.vz > 0 ? 0 : 1, 'out');
      if (b.bounces >= 2) return this.fault(b.vz > 0 ? 1 : 0, 'double bounce');
    }

    // Contact planes.
    if (b.vz > 0 && b.z >= CONTACT_Z) return this.resolveAI();
    if (b.vz < 0 && b.z <= -CONTACT_Z) return this.resolvePlayer();

    // Sailed clean past the back of the court.
    if (b.z > COURT.length + 4) return this.fault(0, 'long');
    if (b.z < -COURT.length - 4) return this.fault(1, 'long');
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
      longestRally: this.longestRally,
    };
  }
}
