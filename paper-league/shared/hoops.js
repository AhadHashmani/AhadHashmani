/**
 * Paper Hoops — a paper three-point contest.
 *
 * The shape follows AIBA Percent Battle's timed 3PT contest and the player's
 * brief: five physical racks around the arc (left corner, left wing, top of
 * the key, right wing, right corner), plus two deep Splash Shots between the
 * wings and the top. A rack is four orange balls worth one and a striped Money
 * Ball worth two; one rack is chosen before the round as the five-ball Money
 * Rack (every ball worth two). Each Splash Shot is one ball worth three.
 *
 * That is 27 attempts and a maximum of 40 points:
 *   4 standard racks × 6 = 24
 *   1 Money Rack × 10   = 10
 *   2 Splash Shots × 3  =  6
 *
 * The shot model follows the free-throw solver used by
 * popcornylu/basketball-3d (MIT): choose a flight time and solve the launch
 * velocity through a target point. The contest is decided here, headlessly;
 * the phone only reports motion and the screen only draws the returned state.
 */

export const HOOPS = {
  duration: 60,
  gravity: 9.81,
  rim: 3.05,
  rimRadius: 0.28,
  rimOuter: 0.56,
  ballRadius: 0.12,
  backboardZ: -0.52,
  floor: 0,
  maxShots: 27,
  maxPoints: 40,
  practiceShots: 3,
  cleanWindow: 0.2,
  /** a deliberate release is judged by time from lift, not swing strength */
  shotsPerRack: 5,
};

/** Five physical racks. `rack` is the index used by the Money Rack picker. */
export const RACKS = [
  { id: 'left-corner', label: 'LEFT CORNER', short: 'LC', x: -4.2, z: 3.8 },
  { id: 'left-wing', label: 'LEFT WING', short: 'LW', x: -3.8, z: 5.8 },
  { id: 'top', label: 'TOP OF KEY', short: 'TOP', x: 0, z: 6.6 },
  { id: 'right-wing', label: 'RIGHT WING', short: 'RW', x: 3.8, z: 5.8 },
  { id: 'right-corner', label: 'RIGHT CORNER', short: 'RC', x: 4.2, z: 3.8 },
];

/** Two deep stations between the racks, worth three. */
export const SPLASHES = [
  { id: 'left-splash', label: 'LEFT SPLASH', short: 'L3', x: -2.15, z: 7.15, kind: 'splash' },
  { id: 'right-splash', label: 'RIGHT SPLASH', short: 'R3', x: 2.15, z: 7.15, kind: 'splash' },
];

/**
 * Walking order: rack, rack, deep Splash, top rack, deep Splash, rack, rack.
 * The two deep stations sit between the adjacent racks they belong to.
 */
export const STATIONS = [
  { ...RACKS[0], kind: 'rack', rack: 0 },
  { ...RACKS[1], kind: 'rack', rack: 1 },
  { ...SPLASHES[0], kind: 'splash', rack: null },
  { ...RACKS[2], kind: 'rack', rack: 2 },
  { ...SPLASHES[1], kind: 'splash', rack: null },
  { ...RACKS[3], kind: 'rack', rack: 3 },
  { ...RACKS[4], kind: 'rack', rack: 4 },
];

export const BALL_TYPES = {
  orange: {
    id: 'orange', label: 'ORANGE', short: '1', value: 1,
    fill: '#ff6a3d', accent: '#f4e4c4', ink: '#7c2d12', pattern: 'seam',
  },
  stripe: {
    id: 'stripe', label: 'MONEY', short: '2', value: 2,
    fill: '#ff6a3d', accent: '#fffdf7', ink: '#7c2d12', pattern: 'stripe',
  },
  money: {
    id: 'money', label: 'MONEY', short: '2', value: 2,
    fill: '#ffc94d', accent: '#d94b25', ink: '#5b3410', pattern: 'star',
  },
  splash: {
    id: 'splash', label: 'SPLASH', short: '3', value: 3,
    fill: '#2c8f9e', accent: '#ffe9ac', ink: '#11333a', pattern: 'splash',
  },
};

/**
 * Two ways to play the same contest. The clock, racks, Splash stations, ball
 * values and the release judgement are identical; only the pickup differs.
 * Each keeps its own best score, so the two are never compared.
 */
export const HOOPS_DIFFICULTIES = {
  easy: {
    id: 'easy', label: 'EASY', name: 'Shoot only',
    cue: 'RAISE · SNAP',
    blurb: 'Your athlete picks up every ball. Raise the phone and snap.',
    autoPickup: true,
  },
  hard: {
    id: 'hard', label: 'HARD', name: 'Grab and shoot',
    cue: 'DIP · RAISE · SNAP',
    blurb: 'Dip to grab from the rack, then raise and snap in one motion.',
    autoPickup: false,
  },
};

export function normalizeDifficulty(value) {
  return value === 'easy' ? 'easy' : 'hard';
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export function stationFor(index) {
  return STATIONS[((Math.round(index) || 0) % STATIONS.length + STATIONS.length) % STATIONS.length];
}

export function stationAttempts(station = STATIONS[0]) {
  return station?.kind === 'splash' ? 1 : HOOPS.shotsPerRack;
}

export function isSplash(station = STATIONS[0]) {
  return station?.kind === 'splash';
}

export function normalizeMoneyRack(index) {
  const n = Number.isInteger(Number(index)) ? Number(index) : 2;
  return Math.min(RACKS.length - 1, Math.max(0, n));
}

/** The balls still in a station's rack, in the order they are picked. */
export function ballsFor(station, moneyRack = 2) {
  if (isSplash(station)) return [{ ...BALL_TYPES.splash, value: 3 }];
  const money = station.rack === normalizeMoneyRack(moneyRack);
  if (money) {
    return Array.from({ length: 5 }, () => ({ ...BALL_TYPES.money, value: 2 }));
  }
  return [
    ...Array.from({ length: 4 }, () => ({ ...BALL_TYPES.orange, value: 1 })),
    { ...BALL_TYPES.stripe, value: 2 },
  ];
}

export function ballAt(station, index, moneyRack = 2) {
  const list = ballsFor(station, moneyRack);
  return list[clamp(Math.round(index) || 0, 0, list.length - 1)];
}

export function ballStart(station) {
  return { x: station.x, y: 1.88, z: station.z };
}

/**
 * Solve one shot.
 *
 * `timing` is the skill: −1 is a very early release, 0 is the clean window,
 * +1 is very late. Early aims short and low; late carries long and high. The
 * old `power` value survives as a small hand-strength wobble, never as the
 * primary miss axis. `lean` is kept for telemetry/tests but the round aims
 * automatically, so it has only a tiny effect.
 */
export function solveShot({
  station = STATIONS[0],
  aimX = 0,
  aimY = 0,
  power = 0.66,
  timing = 0,
  rng = Math.random,
  gravity = HOOPS.gravity,
} = {}) {
  const start = ballStart(station);
  const p = clamp(power, 0.35, 1);
  const t = clamp(Number(timing) || 0, -1, 1);
  const lean = clamp(aimX, -1, 1);
  const nose = clamp(aimY, -1, 1);
  const powerError = (p - 0.66) * 0.22;
  const splash = isSplash(station);
  const spread = 0.012 + Math.abs(powerError) * 0.16;
  // The target is just past the rim plane. A late ball aims behind the iron
  // and carries a little higher, so it hits the backboard or the back iron;
  // an early ball drops short of the front iron.
  const targetX = lean * 0.18 + nose * 0.01 + (rng() - 0.5) * spread;
  const targetZ = -t * (splash ? 0.82 : 1.02) + powerError * 0.22 + (rng() - 0.5) * spread * 0.5;
  const targetY = HOOPS.rim + t * 0.25 + powerError * 0.35 + (rng() - 0.5) * spread * 0.3;
  const horizontal = Math.hypot(targetX - start.x, targetZ - start.z);
  const base = 0.9 + horizontal * 0.045 + (splash ? 0.11 : 0);
  const flight = clamp(base + t * 0.2 + powerError * 0.06, 0.82, 1.9);
  const vx = (targetX - start.x) / flight;
  const vz = (targetZ - start.z) / flight;
  const vy = (targetY - start.y + 0.5 * gravity * flight * flight) / flight;
  const shot = simulate({ start, velocity: { x: vx, y: vy, z: vz }, flight, gravity });
  const clean = Math.abs(t) <= HOOPS.cleanWindow;
  return {
    ...shot,
    station: station.id,
    stationIndex: STATIONS.indexOf(station),
    label: station.label,
    kindStation: station.kind,
    splash,
    power: p,
    lean,
    nose,
    timing: t,
    timingLabel: clean ? 'CLEAN' : t < 0 ? 'EARLY' : 'LATE',
    clean,
    target: { x: targetX, y: targetY, z: targetZ },
    start,
    velocity: { x: vx, y: vy, z: vz },
  };
}

/** Step the ball until it hits the floor or the backboard, watching the rim. */
export function simulate({ start, velocity, flight = 1.2, gravity = HOOPS.gravity }) {
  const dt = 1 / 120;
  let x = start.x;
  let y = start.y;
  let z = start.z;
  let prevY = y;
  let prevX = x;
  let prevZ = z;
  let t = 0;
  let crossed = false;
  let result = null;
  let rimHit = false;
  let boardHit = false;
  let boardAt = null;
  let landing = null;
  const crossingTime = flight;

  for (let i = 0; i < 360; i++) {
    prevX = x;
    prevY = y;
    prevZ = z;
    t += dt;
    x += velocity.x * dt;
    z += velocity.z * dt;
    velocity.y -= gravity * dt;
    y += velocity.y * dt;

    const boardPlane = HOOPS.backboardZ + HOOPS.ballRadius;
    if (!boardHit && prevZ > boardPlane && z <= boardPlane) {
      const f = (prevZ - boardPlane) / Math.max(1e-6, prevZ - z);
      const bx = lerp(prevX, x, f);
      const by = lerp(prevY, y, f);
      if (Math.abs(bx) < 0.92 && by > 2.73 && by < 3.94) {
        boardHit = true;
        boardAt = { x: bx, y: by, z: HOOPS.backboardZ };
      }
    }

    if (!crossed && prevY >= HOOPS.rim && y < HOOPS.rim && velocity.y < 0) {
      crossed = true;
      const f = (prevY - HOOPS.rim) / Math.max(1e-6, prevY - y);
      const cx = lerp(prevX, x, f);
      const cz = lerp(prevZ, z, f);
      const d = Math.hypot(cx, cz);
      rimHit = d > HOOPS.rimRadius;
      if (d <= HOOPS.rimRadius) result = 'swish';
      else if (d <= HOOPS.rimOuter) result = 'rim';
      else result = 'miss';
      landing = { x: cx, y: HOOPS.rim, z: cz, distance: d, at: t };
    }

    if (y <= HOOPS.floor + HOOPS.ballRadius) {
      y = HOOPS.floor + HOOPS.ballRadius;
      if (!landing) landing = { x, y, z, distance: Math.hypot(x, z), at: t };
      break;
    }
  }

  const made = result === 'swish' || result === 'rim';
  return {
    made,
    kind: result || (boardHit ? 'backboard' : 'miss'),
    swish: result === 'swish',
    rim: result === 'rim',
    board: boardHit,
    impact: boardAt,
    crossing: landing,
    crossingTime,
    flight,
    duration: t,
    points: made ? 3 : 0,
  };
}

export function boardChipPoint(shot) {
  return shot && shot.board && shot.impact ? shot.impact : null;
}

/**
 * The live contest.
 *
 * A round is one 60-second clock. Releasing a ball resolves its result, but
 * the ball can still be in the air when the next one is grabbed; only the
 * scorecard waits for every eligible ball to settle. That is what makes a
 * 27-shot round possible at a practiced rhythm.
 */
export class HoopsSession {
  constructor({
    players = [{ slot: 0, name: 'You' }],
    duration = HOOPS.duration,
    rng = Math.random,
    moneyRack = 2,
    practiceShots = HOOPS.practiceShots,
    onEvent = () => {},
    practice = true,
    difficulty = 'hard',
  } = {}) {
    // Chosen on the start card before the round; a rematch keeps it.
    this.difficulty = normalizeDifficulty(difficulty);
    const list = (Array.isArray(players) ? players : []).slice(0, 2);
    this.players = (list.length ? list : [{ slot: 0, name: 'You' }]).map((p, i) => ({
      slot: Number.isInteger(p.slot) ? p.slot : i,
      name: p.name || `P${i + 1}`,
      avatar: p.avatar || null,
      score: 0,
      makes: 0,
      attempts: 0,
      swishes: 0,
      splashMakes: 0,
      moneyMakes: 0,
      streak: 0,
      bestStreak: 0,
      stations: STATIONS.map((s) => ({
        id: s.id, label: s.label, short: s.short, kind: s.kind,
        attempts: 0, makes: 0, points: 0, reached: false,
      })),
    }));
    this.duration = Math.max(12, Number(duration) || HOOPS.duration);
    this.practiceShots = Math.max(0, Number(practiceShots) || 0);
    this.wantPractice = practice !== false;
    this.rng = rng;
    this.onEvent = onEvent;
    this.moneyRack = normalizeMoneyRack(moneyRack);
    this.state = 'ready';
    this.phase = 'ready';
    this.turn = 0;
    this.station = 0;
    this.shotsAtStation = 0;
    this.shotsThisRound = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pending = [];
    this.nextShotId = 1;
    this.lastShot = null;
    this.heldBall = null;
    this.heldSince = 0;
    this.phaseUntil = 0;
    this.practiceLeft = 0;
    this.totalAttempts = 0;
    this.totalMakes = 0;
    this.totalSwishes = 0;
    this.bestStreak = 0;
    this.ended = false;
    this.clock = 0;
    this.timeLeft = this.duration;
    this.buzzer = false;
    this.maxShots = HOOPS.maxShots;
    this.maxPoints = HOOPS.maxPoints;
    this.pacing = this.newPacing();
  }

  /**
   * A small, headless pacing ledger. It separates the game's mandatory beats
   * from the player's own wait, so a slow synthetic round can be read without
   * guessing which seconds belong to the rules and which belong to the hand.
   */
  newPacing() {
    return {
      roundStart: 0,
      roundEnd: null,
      releaseCount: 0,
      releaseToReadyTotal: 0,
      releaseToReadyCount: 0,
      releaseToGrabTotal: 0,
      releaseToGrabCount: 0,
      stationMoves: 0,
      stationTravelTotal: 0,
      stationTravelCount: 0,
      stationToGestureTotal: 0,
      stationToGestureCount: 0,
      stationToGrabTotal: 0,
      stationToGrabCount: 0,
      idleTotal: 0,
      idleCount: 0,
      gestureToGrabTotal: 0,
      gestureToGrabCount: 0,
      lastReleaseAt: null,
      releaseAt: null,
      readyAt: null,
      gestureAt: null,
      stationAt: null,
      stationGestureAt: null,
      stationIndex: null,
    };
  }

  /** Start the round. Practice is the default; tests can pass false. */
  start({ practice = this.wantPractice } = {}) {
    if (this.state !== 'ready') return this;
    this.wantPractice = Boolean(practice);
    this.beginRound({ practice: this.wantPractice && this.practiceShots > 0 });
    return this;
  }

  beginRound({ practice = false } = {}) {
    this.state = practice ? 'practice' : 'running';
    this.phase = 'ready';
    this.station = 0;
    this.shotsAtStation = 0;
    this.shotsThisRound = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pending = [];
    this.heldBall = null;
    this.heldSince = 0;
    this.phaseUntil = 0;
    this.practiceLeft = practice ? this.practiceShots : 0;
    this.clock = 0;
    this.timeLeft = this.duration;
    this.buzzer = false;
    this.lastShot = null;
    this.pacing = this.newPacing();
    this.pacing.roundStart = this.clock;
    if (this.active?.stations?.[0]) this.active.stations[0].reached = true;
    this.onEvent({
      type: practice ? 'practice' : 'start',
      players: this.players.map((p) => p.name),
      active: this.active,
      practice: this.practiceLeft,
      moneyRack: this.moneyRack,
      difficulty: this.difficulty,
    });
    this.autoPickup();
  }

  /**
   * The third practice release starts the 60-second clock immediately. The
   * practice ball may still be in the air; waiting for it to land only made
   * the player stand still before the round had even begun.
   */
  beginContest() {
    if (this.state !== 'practice') return this;
    this.state = 'running';
    this.phase = 'ready';
    this.phaseUntil = 0;
    this.practiceLeft = 0;
    this.clock = 0;
    this.timeLeft = this.duration;
    this.buzzer = false;
    this.station = 0;
    this.shotsAtStation = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pacing = this.newPacing();
    this.pacing.roundStart = this.clock;
    if (this.active?.stations?.[0]) this.active.stations[0].reached = true;
    this.onEvent({ type: 'go', active: this.active, timeLeft: this.timeLeft });
    this.autoPickup();
    return this;
  }

  get autoPickupOn() {
    return HOOPS_DIFFICULTIES[this.difficulty].autoPickup;
  }

  /**
   * Easy: the athlete picks the next ball up by itself, the instant one is
   * legal. The ball is in the hand in the rules straight away; the renderer's
   * reach-and-carry is drawing only, so it can never hold up a valid shot.
   */
  autoPickup() {
    if (!this.autoPickupOn || !this.canGrab) return null;
    return this.grab(this.active.slot, { auto: true });
  }

  /** Easy or Hard. Locked once practice starts; a rematch reopens it. */
  setDifficulty(value) {
    if (this.state !== 'ready') return false;
    this.difficulty = normalizeDifficulty(value);
    this.onEvent({ type: 'difficulty', difficulty: this.difficulty });
    return true;
  }

  /**
   * Apply one HoopsMotion reading for a seat. This is the whole gesture →
   * rules hand-off, shared by the screen and the headless gesture study:
   * arming marks the end of the idle wait, a grab takes a rack ball (Hard
   * only; Easy is handed one), a lift opens the window, a release fires.
   * `clockLeft` is the host clock at the packet's arrival, which can be past
   * the horn before the next frame's update() notices.
   */
  input(slot, reading, { clockLeft = this.timeLeft } = {}) {
    if (!reading || slot !== this.active?.slot) return null;
    if (reading.arming) this.gesture(slot);
    if (reading.grab) {
      if (this.autoPickupOn) return null;
      const grabbed = this.grab(slot);
      return grabbed ? { type: 'grab', event: grabbed } : null;
    }
    if (reading.lift) {
      const lifted = this.lift(slot);
      return lifted ? { type: 'lift', event: lifted } : null;
    }
    if (reading.release) {
      // A packet that lands after the horn is refused before it can open a
      // flight; a refused release never strands an invisible ball either.
      if (this.state === 'running' && clockLeft <= 0) {
        this.dropHeld(slot);
        return { type: 'reject', reason: 'horn' };
      }
      const event = this.release(slot, { timing: reading.release.timing, power: 0.66 });
      if (!event) {
        this.dropHeld(slot);
        return { type: 'reject', reason: 'not-lifting' };
      }
      return { type: 'shot', event };
    }
    if (reading.reset) {
      return this.lower(slot) ? { type: 'lower' } : null;
    }
    return null;
  }

  get active() {
    return this.players[this.turn];
  }

  get stationData() {
    return stationFor(this.station);
  }

  get stationTotal() {
    return stationAttempts(this.stationData);
  }

  get shotsLeft() {
    return Math.max(0, this.maxShots - this.shotsThisRound);
  }

  get ballsLeftAtStation() {
    return Math.max(0, this.stationTotal - this.takenAtStation[this.station]);
  }

  get canGrab() {
    if (this.ended || this.heldBall || this.phase === 'held' || this.phase === 'lifting') return false;
    if (this.state !== 'running' && this.state !== 'practice') return false;
    if (this.state === 'running' && (this.timeLeft <= 0 || this.shotsThisRound >= this.maxShots)) return false;
    if (this.state === 'practice' && this.practiceLeft <= 0) return false;
    return this.takenAtStation[this.station] < this.stationTotal;
  }

  setMoneyRack(index) {
    if (this.state !== 'ready') return false;
    this.moneyRack = normalizeMoneyRack(index);
    this.onEvent({ type: 'money-rack', moneyRack: this.moneyRack });
    return true;
  }

  /**
   * Put a gathered ball back on the rack. Used when a phone reconnects or the
   * player recalibrates mid-gather: the rack must not lose a ball that was
   * never shot, and the player must not be stuck holding it forever.
   */
  dropHeld(slot = this.active?.slot) {
    if (!this.heldBall) return null;
    if (slot !== this.active?.slot) return null;
    const ball = this.heldBall;
    const station = this.stationData;
    this.heldBall = null;
    this.heldSince = 0;
    this.phase = 'ready';
    this.phaseUntil = 0;
    this.takenAtStation[this.station] = Math.max(0, this.takenAtStation[this.station] - 1);
    this.onEvent({ type: 'drop', slot: this.active.slot, station, ball });
    // Easy never stands empty-handed: the same rack ball comes straight back.
    this.autoPickup();
    return ball;
  }

  /** The player settled without shooting; the ball stays in hand, not lifting. */
  lower(slot = this.active?.slot) {
    if (!this.heldBall || this.phase !== 'lifting') return false;
    if (slot !== this.active?.slot) return false;
    this.phase = 'held';
    return true;
  }

  /**
   * The renderer's eased jog between marks. It is visual only — the rules move
   * stations and open the next grab at release — so it is logged separately
   * from the player's own idle/gesture time.
   */
  stationTravel(ms) {
    if (this.state !== 'running' || this.ended) return false;
    const value = Number(ms);
    if (!Number.isFinite(value) || value < 0) return false;
    this.pacing.stationTravelTotal += value / 1000;
    this.pacing.stationTravelCount += 1;
    return true;
  }

  /**
   * The first deliberate dip after a release starts the next gesture. The
   * screen calls this from the motion arming beat, before the grab has held for
   * its confirmation window. That gives the ledger a real boundary between the
   * player's idle wait and the grab itself.
   */
  gesture(slot = this.active?.slot) {
    if (this.state !== 'running' || this.ended || this.heldBall) return false;
    if (slot !== this.active?.slot) return false;
    const p = this.pacing;
    if (p.readyAt != null && p.gestureAt == null) p.gestureAt = this.clock;
    if (p.stationAt != null && p.stationGestureAt == null) p.stationGestureAt = this.clock;
    return true;
  }

  /** Pick a ball off the rack. The rack visibly loses it now, not at release. */
  grab(slot = this.active?.slot, { auto = false } = {}) {
    if (!this.canGrab) return null;
    if (slot !== this.active?.slot) return null;
    // Read the real wait at the one instant the next ball is in hand. The
    // release itself readies the next grab, so these intervals are the
    // player's turnaround, not a hidden cooldown.
    if (this.state === 'running') {
      const p = this.pacing;
      if (p.lastReleaseAt != null) {
        p.releaseToGrabTotal += Math.max(0, this.clock - p.lastReleaseAt);
        p.releaseToGrabCount += 1;
        p.lastReleaseAt = null;
      }
      if (p.readyAt != null) {
        const gestureAt = p.gestureAt ?? this.clock;
        p.idleTotal += Math.max(0, gestureAt - p.readyAt);
        p.idleCount += 1;
        if (p.gestureAt != null) {
          p.gestureToGrabTotal += Math.max(0, this.clock - p.gestureAt);
          p.gestureToGrabCount += 1;
        }
        p.readyAt = null;
        p.gestureAt = null;
      }
      if (p.stationAt != null && p.stationIndex === this.station) {
        if (p.stationGestureAt != null) {
          p.stationToGestureTotal += Math.max(0, p.stationGestureAt - p.stationAt);
          p.stationToGestureCount += 1;
        }
        p.stationToGrabTotal += Math.max(0, this.clock - p.stationAt);
        p.stationToGrabCount += 1;
        p.stationAt = null;
        p.stationGestureAt = null;
        p.stationIndex = null;
      }
    }
    const station = this.stationData;
    const practice = this.state === 'practice';
    // Practice uses the same visible ball that sits on the rack; it is worth
    // zero, but the cardboard and the hand show the same object leave.
    const rackBall = ballAt(station, this.takenAtStation[this.station], this.moneyRack);
    const ball = practice ? { ...rackBall, label: 'PRACTICE', short: 'P', value: 0, practice: true } : rackBall;
    // The ball leaves the physical rack on the gather, practice included, so
    // the cardboard visibly empties in the player's hand.
    this.takenAtStation[this.station] += 1;
    this.heldBall = ball;
    this.heldSince = this.clock;
    this.phase = 'held';
    const event = {
      type: 'grab',
      slot: this.active.slot,
      station,
      stationIndex: this.station,
      ball,
      ballNumber: this.takenAtStation[this.station],
      rackLeft: this.ballsLeftAtStation,
      practice,
      phase: 'held',
      timeLeft: this.timeLeft,
      auto,
    };
    this.onEvent(event);
    return event;
  }

  /** The phone has begun to rise; this opens the timing window visually. */
  lift(slot = this.active?.slot) {
    if (!this.heldBall || slot !== this.active?.slot) return null;
    if (this.phase === 'held') this.phase = 'lifting';
    const event = { type: 'lift', slot: this.active.slot, station: this.stationData, phase: this.phase };
    this.onEvent(event);
    return event;
  }

  /**
   * Snap the wrist. A release is only legal while a ball is held and while the
   * clock is still running; an in-flight ball may settle after zero.
   */
  release(slot = this.active?.slot, { timing = 0, power = 0.66, aimX = 0, aimY = 0 } = {}) {
    // READY → HELD → LIFTING → RELEASED. A ball gathered but never raised
    // cannot be flicked away; the lift is the fresh gesture that arms it.
    if (!this.heldBall || this.phase !== 'lifting') return null;
    if (slot !== this.active?.slot) return null;
    if (this.state !== 'running' && this.state !== 'practice') return null;
    if (this.state === 'running' && this.timeLeft <= 0) return null;
    if (this.state === 'practice' && this.practiceLeft <= 0) return null;

    const station = this.stationData;
    const stationIndex = this.station;
    const ball = this.heldBall;
    const practice = this.state === 'practice';
    const shot = solveShot({
      station,
      aimX,
      aimY,
      power,
      timing,
      rng: this.rng,
    });
    const id = this.nextShotId++;
    const value = practice ? 0 : ball.value;
    const points = !practice && shot.made ? value : 0;
    const timingLabel = shot.timingLabel;
    const pending = {
      id, practice, made: shot.made, value, points,
      station: station.id, stationIndex,
      slot: this.active.slot,
      swish: shot.swish,
      splash: Boolean(shot.splash),
      ballId: ball.id,
      timingLabel,
      at: this.timeLeft,
    };
    this.pending.push(pending);
    this.lastShot = { ...shot, id, ball, ballType: ball.id, value, points, practice, timingLabel };
    this.heldBall = null;
    // The next ball is available as soon as the release resolves. The timing
    // verdict and the flying ball carry the feedback; a RELEASED phase here
    // only told the player to wait while the rack was already available.
    this.phase = 'ready';
    this.phaseUntil = 0;

    if (practice) {
      this.practiceLeft = Math.max(0, this.practiceLeft - 1);
    } else {
      // Attempts count at release. Makes, points and streaks wait for settle,
      // so a ball can be in the air while the next rack is being gathered and
      // the scoreboard never spoils the flight.
      const player = this.active;
      const stat = player.stations[stationIndex];
      player.attempts += 1;
      stat.attempts += 1;
      this.totalAttempts += 1;
      this.shotsThisRound += 1;
      this.shotsAtStation += 1;
      const p = this.pacing;
      p.releaseCount += 1;
      p.releaseAt = this.clock;
      p.lastReleaseAt = this.clock;
      // READY is immediate; record the measured hand-off rather than a literal.
      p.readyAt = this.clock;
      p.releaseToReadyTotal += Math.max(0, p.readyAt - p.releaseAt);
      p.releaseToReadyCount += 1;
      p.gestureAt = null;
      p.stationGestureAt = null;
      // A rack is finished when its fifth ball is released. Move the avatar at
      // once: the old ball keeps flying while the next rack is already underfoot.
      if (this.shotsAtStation >= this.stationTotal) this.advanceStation();
    }

    const event = {
      type: 'shot',
      id,
      slot: this.active.slot,
      player: this.active.name,
      shot,
      ball,
      ballType: ball.id,
      value,
      points,
      timing: shot.timing,
      timingLabel,
      clean: shot.clean,
      practice,
      station,
      stationIndex,
      stationLabel: station.label,
      ballNumber: this.shotsThisRound || this.practiceShots - this.practiceLeft,
      shotsThisRound: this.shotsThisRound,
      maxShots: this.maxShots,
      timeLeft: this.timeLeft,
      pending: this.pending.length,
    };
    this.onEvent(event);
    // The next pickup is legal at once, while this ball is still flying.
    if (practice && this.practiceLeft <= 0) this.beginContest();
    else this.autoPickup();
    return event;
  }

  advanceStation() {
    this.station = (this.station + 1) % STATIONS.length;
    this.shotsAtStation = 0;
    this.phase = 'ready';
    if (this.active?.stations?.[this.station]) this.active.stations[this.station].reached = true;
    if (this.state === 'running') {
      this.pacing.stationMoves += 1;
      this.pacing.stationAt = this.clock;
      this.pacing.stationGestureAt = null;
      this.pacing.stationIndex = this.station;
    }
    const event = {
      type: 'station',
      station: this.stationData,
      stationIndex: this.station,
      active: this.active,
      timeLeft: this.timeLeft,
      moneyRack: this.moneyRack,
    };
    this.onEvent(event);
    return event;
  }

  /**
   * One released ball has landed. This is where its make is credited, which
   * means a buzzer-beater released before zero can still add points after it.
   */
  settle(id = null) {
    let entry;
    if (id === null || id === undefined) entry = this.pending.shift();
    else {
      const i = this.pending.findIndex((p) => p.id === id);
      if (i < 0) return null;
      entry = this.pending.splice(i, 1)[0];
    }
    if (!entry) return null;
    if (!entry.practice && entry.made) {
      const player = this.players.find((p) => p.slot === entry.slot) || this.active;
      const stat = player.stations[entry.stationIndex];
      player.makes += 1;
      player.score += entry.points;
      stat.makes += 1;
      stat.points += entry.points;
      this.totalMakes += 1;
      player.streak += 1;
      this.bestStreak = Math.max(this.bestStreak, player.streak);
      player.bestStreak = Math.max(player.bestStreak, player.streak);
      if (entry.swish) {
        player.swishes += 1;
        this.totalSwishes += 1;
      }
      if (entry.splash) player.splashMakes += 1;
      if (entry.ballId === 'money' || entry.ballId === 'stripe') player.moneyMakes += 1;
    } else if (!entry.practice) {
      const player = this.players.find((p) => p.slot === entry.slot) || this.active;
      player.streak = 0;
    }
    if (entry.practice && this.state === 'practice' && this.practiceLeft <= 0) this.beginContest();
    if (this.state === 'running' && this.pending.length === 0 && (this.timeLeft <= 0 || this.shotsThisRound >= this.maxShots)) {
      this.finishRound();
    }
    return entry;
  }

  update(dt) {
    if (this.ended || this.state === 'practice') return;
    if (this.state !== 'running') return;
    this.clock += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.timeLeft <= 0) {
      if (!this.buzzer) {
        this.buzzer = true;
        this.onEvent({ type: 'buzzer', timeLeft: 0, pending: this.pending.length });
      }
      if (this.heldBall) {
        this.heldBall = null;
        this.phase = 'ready';
        this.onEvent({ type: 'held-expired', timeLeft: 0 });
      }
      if (!this.pending.length) this.finishRound();
    } else if (this.shotsThisRound >= this.maxShots && !this.pending.length) {
      this.finishRound();
    }
  }

  finishRound() {
    if (this.state === 'over' || this.ended) return;
    if (this.turn + 1 < this.players.length) {
      this.turn += 1;
      this.beginRound({ practice: this.wantPractice });
      this.onEvent({
        type: 'round',
        round: this.turn,
        active: this.active,
        timeLeft: this.timeLeft,
      });
      return;
    }
    this.finish();
  }

  /** Full reset for a rematch; every rack comes back full. */
  rematch() {
    this.turn = 0;
    this.ended = false;
    this.state = 'ready';
    this.phase = 'ready';
    this.station = 0;
    this.shotsAtStation = 0;
    this.shotsThisRound = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pending = [];
    this.nextShotId = 1;
    this.heldBall = null;
    this.practiceLeft = 0;
    this.timeLeft = this.duration;
    this.clock = 0;
    this.buzzer = false;
    this.pacing = this.newPacing();
    this.totalAttempts = 0;
    this.totalMakes = 0;
    this.totalSwishes = 0;
    this.bestStreak = 0;
    for (const p of this.players) {
      Object.assign(p, { score: 0, makes: 0, attempts: 0, swishes: 0, splashMakes: 0, moneyMakes: 0, streak: 0, bestStreak: 0 });
      p.stations = STATIONS.map((s) => ({
        id: s.id, label: s.label, short: s.short, kind: s.kind,
        attempts: 0, makes: 0, points: 0, reached: false,
      }));
    }
    return this;
  }

  finish() {
    if (this.ended) return null;
    this.ended = true;
    this.state = 'over';
    const sorted = [...this.players].sort((a, b) => b.score - a.score);
    const winner = sorted.length > 1 && sorted[0].score !== sorted[1].score
      ? this.players.indexOf(sorted[0])
      : 0;
    const endReason = this.timeLeft <= 0 ? 'time' : 'shots';
    const p = this.pacing;
    // The final flight can settle after the horn. The contest itself is the
    // 60-second clock, so report the capped round, not the extra wall time.
    const round = Math.min(this.duration, Math.max(0, this.clock - (p.roundStart || 0)));
    const roundTenths = Math.round(round * 10) / 10;
    this.pacing.roundEnd = round;
    const avgMs = (total, count) => (count ? Math.round((total / count) * 1000) : 0);
    const pacing = {
      round: roundTenths,
      releases: p.releaseCount,
      // READY is measured at the release hand-off; the old 0.28 s RELEASED
      // phase is gone, so this is a real 0 ms today, not a placeholder.
      releaseToReadyMs: avgMs(p.releaseToReadyTotal, p.releaseToReadyCount),
      releaseToReadySamples: p.releaseToReadyCount,
      releaseToGrabMs: avgMs(p.releaseToGrabTotal, p.releaseToGrabCount),
      releaseToGrabSamples: p.releaseToGrabCount,
      idleMs: avgMs(p.idleTotal, p.idleCount),
      idleSamples: p.idleCount,
      gestureToGrabMs: avgMs(p.gestureToGrabTotal, p.gestureToGrabCount),
      gestureSamples: p.gestureToGrabCount,
      stationMoves: p.stationMoves,
      stationTravelMs: avgMs(p.stationTravelTotal, p.stationTravelCount),
      stationTravelSamples: p.stationTravelCount,
      stationToGestureMs: avgMs(p.stationToGestureTotal, p.stationToGestureCount),
      stationToGestureSamples: p.stationToGestureCount,
      stationToGrabMs: avgMs(p.stationToGrabTotal, p.stationToGrabCount),
      stationToGrabSamples: p.stationToGrabCount,
    };
    const summary = {
      type: 'over',
      winner,
      tie: sorted.length > 1 && sorted[0].score === sorted[1].score,
      score: this.players.reduce((n, p) => n + p.score, 0),
      players: this.players.map((p) => ({ ...p, stations: p.stations.map((s) => ({ ...s })) })),
      makes: this.totalMakes,
      attempts: this.totalAttempts,
      swishes: this.totalSwishes,
      bestStreak: this.bestStreak,
      duration: roundTenths,
      timeLeft: Math.round(this.timeLeft * 10) / 10,
      accuracy: this.totalAttempts ? this.totalMakes / this.totalAttempts : 0,
      moneyRack: this.moneyRack,
      difficulty: this.difficulty,
      maxPoints: this.maxPoints,
      maxShots: this.maxShots,
      stations: this.players[0]?.stations || [],
      endReason,
      timeExpired: endReason === 'time',
      unusedAttempts: Math.max(0, this.maxShots * Math.max(1, this.players.length) - this.totalAttempts),
      pacing,
    };
    this.onEvent(summary);
    return summary;
  }

  rackView() {
    return STATIONS.map((station, index) => {
      const total = stationAttempts(station);
      const taken = this.takenAtStation[index] || 0;
      const list = ballsFor(station, this.moneyRack);
      return {
        station,
        index,
        total,
        taken,
        remaining: Math.max(0, total - taken),
        balls: list.slice(Math.min(taken, list.length)),
        money: station.kind === 'rack' && station.rack === this.moneyRack,
      };
    });
  }

  hud() {
    const practice = this.state === 'practice';
    const ball = this.heldBall;
    return {
      game: 'hoops',
      big: this.players.length > 1
        ? this.players.map((p, i) => `P${i + 1} ${p.score}`).join(' · ')
        : String(this.active?.score ?? 0),
      small: practice
        ? `PRACTICE · ${Math.max(0, this.practiceLeft)} SHOTS LEFT`
        : `${Math.ceil(this.timeLeft)}s · ${this.stationData.label}`,
      detail: practice
        ? (this.autoPickupOn ? 'RAISE & SNAP' : 'DIP TO GRAB')
        : `${this.shotsLeft}/${this.maxShots} balls · ${this.active?.makes ?? 0}/${this.active?.attempts ?? 0} makes${ball ? ` · ${ball.label} HELD` : ''}`,
      difficulty: this.difficulty,
      progress: practice ? 1 : this.timeLeft / this.duration,
      turn: this.active?.slot ?? 0,
      players: this.players.length,
      ball: this.shotsThisRound,
      maxShots: this.maxShots,
      phase: this.phase,
      practice,
      practiceLeft: this.practiceLeft,
      station: this.station,
      stationLabel: this.stationData.label,
      stationIndex: this.station,
      moneyRack: this.moneyRack,
      score: this.active?.score ?? 0,
      makes: this.active?.makes ?? 0,
      attempts: this.active?.attempts ?? 0,
      timeLeft: this.timeLeft,
      held: Boolean(ball),
      ballType: ball?.id || null,
      ballLabel: ball?.label || null,
      pending: this.pending.length,
      buzzer: this.buzzer,
    };
  }
}
