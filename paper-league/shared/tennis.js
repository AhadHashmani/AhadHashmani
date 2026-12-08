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
 *
 * Doubles (the main mode) seats four: slots 0–1 are the near team, 2–3 the far
 * team, and in each pair the even slot plays the baseline while the odd slot
 * plays the net. Each human sees the court from behind their own player, so a
 * far-side player's left and right are mirrored in world terms (viewSign).
 */

export const COURT = {
  // A bigger show court: the extra depth gives a hard serve somewhere to
  // land, and doubles adds a 1 m alley each side so two partners have room to
  // split the net and the baseline.
  length: 16.0,      // baseline to net
  half: 5.0,         // singles sideline (the inner tramline in doubles)
  doublesHalf: 6.0,  // doubles sideline: a bounce in the alley is in
  net: 0.914,
  service: 8.2,      // service line from net
};

export const GRAVITY = 12.0;      // arcade gravity: snappier than 9.81
export const CONTACT_Z = 12.0;    // where a solo player meets the ball
export const REACH = 2.4;         // how far a lean can cover, metres
// Generous on purpose: a phone swing is hard to time to the frame, and a phone's
// swing reaches the screen 50–200 ms after the wrist. Humans get the wide
// numbers; the CPU keeps its own (ai.grace).
export const GRACE = 1.05;        // a swing still connects this far outside reach
export const SWING_WINDOW = 0.4;  // a swing this far ahead of the ball still counts
export const PERFECT_WINDOW = 0.21;
export const LATE_WINDOW = 0.18;  // doubles: a swing this long after the ball arrives still connects
export const AIM_MARGIN = { x: 0.9, z: 0.9 }; // aimed shots stay this far inside the lines

/**
 * The doubles formation: one partner up at the net, one back on the baseline.
 * `depth` is the distance from the net where the player meets the ball, `band`
 * how far behind that mark they can still take it (the baseline player can drop
 * back past the line), and `reachY` the highest ball they can get a racket on —
 * anything above the net player's is a lob for the partner behind them.
 */
export const DOUBLES = {
  net: { depth: 4.8, band: 1.6, reachY: 2.5, span: 4.2, homeX: 1.7 },
  back: { depth: 13.0, band: 4.4, reachY: 3.4, span: 5.6, homeX: -0.9 },
  humanSpeed: 7.2,   // m/s toward where the phone is leaning
  botSpeed: 5.8,
  react: 0.16,       // a bot reads a new shot this long before it moves
  reflex: 0.1,       // ...and cannot strike a ball it has seen for less than this
};

/** A ball this close to a bot needs no stretch: it plays it even with a human partner behind it. */
const COMFY = 1.1;

/** Slots 0–1 are the near team, 2–3 the far team. */
export const seatTeam = (slot) => (slot < 2 ? 0 : 1);
/** The even slot of each pair plays the baseline, the odd one the net. */
export const seatRole = (slot) => (slot % 2 ? 'net' : 'back');
/**
 * +1 when the player's own screen-right is world +x (near team), -1 when it is
 * world -x (far team, whose camera looks back down the court).
 */
export const viewSign = (slot) => (seatTeam(slot) === 0 ? 1 : -1);
/** A lean to the right of a player's own view, in world x. */
export function worldTilt(slot, tilt) {
  return viewSign(slot) * clamp(Number(tilt) || 0, -1, 1);
}
/** A world point in a team's view frame: x is screen-right, z runs away from the camera. */
export function toView(team, x, z) {
  const s = team === 0 ? 1 : -1;
  return { x: x * s, z: z * s };
}

/**
 * Split the screen between the humans: 1 = full screen, 2 = two views side by
 * side (stacked on a tall screen), 3 = 2×2 with the fourth tile left for the
 * score, 4 = 2×2. Each view looks from behind its own seat, so a far-side seat's
 * view is flipped. Views are in slot order so a seat always keeps its tile.
 */
export function viewLayout(slots, w, h) {
  const list = [...new Set((slots || []).filter((s) => Number.isInteger(s) && s >= 0 && s < 4))]
    .sort((a, b) => a - b);
  if (!list.length) list.push(0);
  const n = list.length;
  let rects;
  let score = null;
  if (n === 1) rects = [{ x: 0, y: 0, w, h }];
  else if (n === 2) {
    rects = w / h > 1.15
      ? [{ x: 0, y: 0, w: w / 2, h }, { x: w / 2, y: 0, w: w / 2, h }]
      : [{ x: 0, y: 0, w, h: h / 2 }, { x: 0, y: h / 2, w, h: h / 2 }];
  } else {
    const hw = w / 2;
    const hh = h / 2;
    const quads = [
      { x: 0, y: 0, w: hw, h: hh }, { x: hw, y: 0, w: hw, h: hh },
      { x: 0, y: hh, w: hw, h: hh }, { x: hw, y: hh, w: hw, h: hh },
    ];
    rects = quads.slice(0, n);
    if (n === 3) score = quads[3];
  }
  return {
    grid: n === 1 ? 1 : n === 2 ? 2 : 4,
    score,
    views: list.map((slot, i) => ({
      slot,
      team: seatTeam(slot),
      role: seatRole(slot),
      flip: seatTeam(slot) === 1,
      ...rects[i],
    })),
  };
}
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

/** A doubles seat: the same fields the solo player already had, plus a home and a role. */
function makeSeat(i, { human = false, name = `P${i + 1}`, avatar = null, hand = 'right' } = {}) {
  const role = seatRole(i);
  const homeX = DOUBLES[role].homeX;
  return {
    slot: i, human, name, avatar, hand, homeX, role,
    team: seatTeam(i),
    z: (seatTeam(i) === 0 ? -1 : 1) * DOUBLES[role].depth,
    x: homeX, tilt: 0, swingAt: -9, swingPower: 0.7,
    swingKind: 'flat', swingSide: null, backhand: false,
    aimY: 0, grace: GRACE, powerAt: -9, streak: 0, swingAnim: 0,
    vx: 0, lean: 0,
    // A human whose phone dropped: a bot covers the seat until it is back.
    auto: false,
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
    this.flightId = 0;
    this._plan = null;
    if (this.doubles) {
      const roster = Array.isArray(players) ? players : [];
      this.seats = [0, 1, 2, 3].map((i) => makeSeat(i, {
        human: Boolean(roster[i]?.human),
        name: String(roster[i]?.name || `P${i + 1}`).slice(0, 32),
        avatar: roster[i]?.avatar || null,
        hand: roster[i]?.hand === 'left' ? 'left' : 'right',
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
  aiUsePowerup(side = 1) {
    if (!this.tray[side].length) return;
    if (this.t < (this.aiUseAt || 0)) return;
    this.aiUseAt = this.t + 1.2;
    this.usePowerup(side);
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
        seat.vx = 0;
        seat.lean = 0;
      }
    }
    this.spawnTokens();

    const by = this.server;
    // In doubles the baseline player of the serving pair serves from where they
    // stand, toward the receiving baseline player (the net player cannot take a serve).
    const serverSeat = this.seats.length ? this.receivers(by).find((s) => s.role === 'back') : null;
    const receiverSeat = this.seats.length ? this.receivers(1 - by).find((s) => s.role === 'back') : null;
    const from = by === 0
      ? { x: serverSeat ? serverSeat.x + 0.4 : 0.7, y: 0.9, z: -COURT.length + 0.5 }
      : { x: serverSeat ? serverSeat.x - 0.4 : -0.7, y: 0.9, z: COURT.length - 0.5 };
    const target = by === 0
      ? { x: receiverSeat ? receiverSeat.homeX - 1.0 : -1.9, z: COURT.service - 0.6 }
      : { x: receiverSeat ? receiverSeat.homeX + 1.0 : 1.9, z: -(COURT.service - 0.6) };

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
    // A long hang time would turn the banana into a ball three metres wide of
    // where it was aimed (a hot lob always went out): cap the bend at ~1.6 m.
    const bend = 3.2 / (T * T);
    b.curve = clamp(b.curve, -bend, bend);
    b.dip = cfg.dip || 0;
    b.owner = by;
    b.fire = Math.min(5, heat);
    // A new flight: the doubles receivers re-read it (flightPlan) from scratch.
    this.flightId += 1;
    b.flight = this.flightId;
    b.launchedAt = this.t;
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
  aimTarget({ side, power, perfect }, seat = this.player, team = 0) {
    const cfg = SHOTS[seat.swingKind] || SHOTS.flat;
    // A far-side hitter faces the other way: their lean to the right of their
    // own view is world -x, and their shot travels toward -z.
    const sx = team === 0 ? 1 : -1;
    const sign = seat.tilt * sx;
    const assist = (this.t < this.assistUntil[team] ? 1 : 0) + (perfect ? 0.25 : 0);
    const halfW = this.doubles ? COURT.doublesHalf : COURT.half;

    let targetX = sign * (3.0 + power * 2.4);
    let targetZ = (6.0 + power * 7.2) * cfg.targetZ;
    targetZ += seat.aimY * 2.4 * (seat.swingKind === 'lob' || seat.swingKind === 'drop' ? 1.5 : 1);
    // Small scatter only: the shot goes where you leaned, not somewhere near it.
    targetX += (this.rng() - 0.5) * (perfect ? 0.2 : 0.45);

    // Curve the aim toward a hoop the shot is already near (in the receiver's half).
    let locked = null;
    let best = 2.6;
    for (const token of this.tokens) {
      if (token.taken || Math.sign(token.z) !== sx) continue;
      const dx = Math.abs(token.x - targetX);
      const dz = Math.abs(Math.abs(token.z) - targetZ);
      if (dx > best || dz > 3.2) continue;
      best = dx;
      locked = token;
    }
    if (locked) {
      const pull = 0.55 + assist * 0.4;
      targetX += (locked.x - targetX) * pull;
      targetZ += (Math.abs(locked.z) - targetZ) * pull * 0.9;
    }

    // Drop and lob are aimed shorter on purpose; the solver still clears the net.
    if (seat.swingKind === 'drop') targetZ = Math.max(2.6, targetZ * 0.55);
    if (side === 'backhand' && !perfect) targetX = clamp(targetX, -2.9, 2.9);

    return {
      // Aim assist: whatever the lean and power said, the ball lands in, not on the line.
      x: clamp(targetX, -halfW + AIM_MARGIN.x, halfW - AIM_MARGIN.x),
      z: sx * clamp(targetZ, 3.0, COURT.length - AIM_MARGIN.z),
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

  /* ── doubles ───────────────────────────────────────────────────────────── */

  /** A seat a bot plays: an empty seat, or a human whose phone has dropped. */
  isBot(seat) {
    return !seat.human || Boolean(seat.auto);
  }

  /** A dropped phone hands its seat to a bot until it reconnects. */
  setAuto(slot, on) {
    const seat = this.seats.find((s) => s.slot === slot);
    if (!seat || !seat.human || seat.auto === Boolean(on)) return false;
    seat.auto = Boolean(on);
    if (seat.auto) seat.tilt = 0;
    this.onEvent({ type: 'auto', seat: slot, on: seat.auto });
    return true;
  }

  /** One team's seats in the order the ball reaches them: net player first. */
  receivers(team) {
    const seats = team === 0 ? this.near : this.far;
    return seats.slice().sort((a, b) => DOUBLES[a.role].depth - DOUBLES[b.role].depth);
  }

  /**
   * Read the ball's flight once per shot: where it will land, and where each
   * receiver could first meet it (inside their band, below their reach). The
   * same integration as `step`, so the cue, the bots and the line agree.
   */
  flightPlan() {
    const b = this.ball;
    const cached = this._plan;
    if (cached && cached.ball === b && cached.flight === this.flightId) return cached;
    const recv = b.vz > 0 ? 1 : 0;
    const sgn = recv === 1 ? 1 : -1;
    const plan = {
      ball: b, flight: this.flightId, recv,
      // A launched shot gives the bots a beat to read it; a ball dropped in by
      // hand (a test, a feeder) is read at once.
      t0: b.flight === this.flightId && Number.isFinite(b.launchedAt) ? b.launchedAt : -9,
      seen: this.t,
      contact: {}, landing: null, out: false, offers: new Map(),
    };
    this._plan = plan;
    if (!this.seats.length || !b.live) return plan;
    const seats = this.receivers(recv);
    const serve = b.kind === 'serve';
    let { x, y, z, vx, vy, vz } = b;
    let bounces = b.bounces || 0;
    const dt = 1 / 120;
    for (let i = 1; i < 600; i += 1) {
      vy -= (GRAVITY + (b.dip || 0)) * dt;
      vx += (b.curve || 0) * dt;
      x += vx * dt;
      y += vy * dt;
      z += vz * dt;
      if (y <= 0 && vy < 0) {
        y = 0;
        vy = -vy * 0.72;
        bounces += 1;
        if (bounces === 1) {
          const inCourt = Math.abs(x) <= COURT.doublesHalf && Math.abs(z) <= COURT.length && Math.sign(z) === sgn;
          plan.landing = { x, z, t: this.t + i * dt, in: inCourt };
          if (!inCourt) {
            plan.out = true;
            break;
          }
        }
        if (bounces >= 2) break;
      }
      const depth = sgn * z;
      for (const seat of seats) {
        if (plan.contact[seat.slot]) continue;
        if (serve && seat.role === 'net') continue;
        const role = DOUBLES[seat.role];
        if (depth >= role.depth && depth <= role.depth + role.band && y <= role.reachY) {
          plan.contact[seat.slot] = { t: this.t + i * dt, x, y, z, volley: bounces === 0 };
        }
      }
      if (depth > COURT.length + 4.5) break;
    }
    return plan;
  }

  /** Per-flight bookkeeping for one receiver: when the ball first came into reach, and whether it has gone by. */
  offerOf(seat, plan = this.flightPlan()) {
    let off = plan.offers.get(seat.slot);
    if (!off) {
      off = { firstAt: null, done: false };
      plan.offers.set(seat.slot, off);
    }
    return off;
  }

  /**
   * The teammate best placed to return the incoming ball: the first in line
   * (net, then baseline) who can get to where they will meet it in time. A bot
   * keeps a ball hit right at it, but steps aside for a human partner who can
   * make anything it would have to stretch for, so a person on the sofa gets
   * the balls they can play. Null when the ball is going out: the right call
   * then is to leave it.
   */
  cueFor(team) {
    if (!this.seats.length || this.state !== 'rally' || !this.ball.live) return null;
    const plan = this.flightPlan();
    if (plan.recv !== team || plan.out) return null;
    let first = null;
    let firstHuman = null;
    let closest = null;
    for (const seat of this.receivers(team)) {
      if (this.offerOf(seat, plan).done) continue;
      const pt = plan.contact[seat.slot];
      if (!pt) continue;
      const bot = this.isBot(seat);
      const wait = bot ? Math.max(0, plan.t0 + DOUBLES.react - this.t) : 0;
      const lead = Math.max(0, pt.t - this.t - wait);
      const speed = bot ? DOUBLES.botSpeed : DOUBLES.humanSpeed;
      const gap = Math.abs(pt.x - seat.x);
      const short = gap - (REACH + seat.grace * 0.5) - speed * lead;
      if (short <= 0) {
        if (!first) first = { seat, comfy: gap <= COMFY };
        if (!bot && !firstHuman) firstHuman = seat;
      }
      if (!closest || short < closest.short) closest = { seat, short };
    }
    let pick = first?.seat || closest?.seat;
    if (first && this.isBot(first.seat) && firstHuman && !first.comfy) pick = firstHuman;
    return pick ? pick.slot : null;
  }

  /** Move four seats without touching the solo movement model. */
  stepSeats(step) {
    const b = this.ball;
    const plan = b.live && this.state === 'rally' ? this.flightPlan() : null;
    const cue = plan ? this.cueFor(plan.recv) : null;
    for (const seat of this.seats) {
      const team = seat.team;
      const role = DOUBLES[seat.role];
      const bot = this.isBot(seat);
      let target = seat.homeX;
      if (!bot) {
        // The lean is read from the player's own view, so a far-side player
        // tipping right runs to world -x.
        target = seat.homeX + worldTilt(seat.slot, seat.tilt) * role.span;
      } else if (plan && plan.recv === team && cue === seat.slot && this.t >= plan.t0 + DOUBLES.react) {
        const pt = plan.contact[seat.slot];
        if (pt) target = pt.x;
      }
      target = clamp(target, -COURT.doublesHalf - 0.8, COURT.doublesHalf + 0.8);
      const frozen = this.t < this.freezeUntil[team];
      const speed = (frozen ? 0 : bot ? DOUBLES.botSpeed : DOUBLES.humanSpeed) * step;
      const before = seat.x;
      seat.x += clamp(target - seat.x, -speed, speed);
      // Lean into the step: the avatar reading is the difference between a
      // player sliding on rails and one whose weight is going somewhere.
      seat.vx = (seat.x - before) / Math.max(step, 1e-4);
      seat.lean = clamp(seat.vx * 0.045, -0.3, 0.3);
    }
  }

  /**
   * Offer the ball to the receiving team, net player first. A seat can meet it
   * anywhere in its band while it is in reach: a human with a swing in the
   * window (or one that lands up to LATE_WINDOW after the ball arrived), a bot
   * only when it is the cued teammate. The first contact wins and spends every
   * swing on that side, so two overlapping swings make exactly one hit. A ball
   * nobody takes flies on, and the lines decide the point.
   */
  receive(team) {
    const b = this.ball;
    const depth = team === 0 ? -b.z : b.z;
    if (depth <= 0) return false;
    const plan = this.flightPlan();
    for (const seat of this.receivers(team)) {
      const off = this.offerOf(seat, plan);
      if (off.done) continue;
      const role = DOUBLES[seat.role];
      if (depth < role.depth) continue;
      if (depth > role.depth + role.band || (b.kind === 'serve' && seat.role === 'net')) {
        off.done = true;
        continue;
      }
      const reachable = Math.abs(b.x - seat.x) <= REACH + seat.grace && b.y <= role.reachY;
      if (!reachable) {
        // In reach a moment ago and still no swing: the ball has gone past them.
        if (off.firstAt !== null) off.done = true;
        continue;
      }
      if (off.firstAt === null) off.firstAt = this.t;
      if (this.isBot(seat)) {
        if (this.cueFor(team) !== seat.slot) continue;
        if (this.t - plan.seen < DOUBLES.reflex) continue;
        off.done = true;
        if (this.aiSeat(seat, team)) return true;
        continue;
      }
      const since = this.t - seat.swingAt;
      if (since >= 0 && since <= SWING_WINDOW) {
        this.resolveSeat(seat, team, off.firstAt);
        return true;
      }
      if (this.t - off.firstAt > LATE_WINDOW) off.done = true;
    }
    return false;
  }

  /** The first contact on a side spends every swing on that side. */
  spendSwings(team, hitter) {
    for (const seat of team === 0 ? this.near : this.far) {
      if (seat !== hitter && this.t - seat.swingAt <= SWING_WINDOW) {
        this.onEvent({ type: 'yield', seat: seat.slot, to: hitter.slot, by: team });
      }
      seat.swingAt = -9;
    }
  }

  /** A human doubles return, using the seat rather than the singleton. */
  resolveSeat(seat, side, firstAt = this.t) {
    const since = this.t - seat.swingAt;
    const gap = Math.abs(this.ball.x - seat.x);
    if (gap > REACH + seat.grace) return this.fault(side, 'out of reach');
    // Timing is read against the moment the ball came into reach: a swing
    // ahead of it is early, one after it late (and a late one has to be tight
    // to be perfect, or a lazy swing would always grade well).
    const lateBy = Math.max(0, seat.swingAt - firstAt);
    const earlyBy = Math.max(0, firstAt - seat.swingAt);
    const perfect = lateBy > 0 ? lateBy <= PERFECT_WINDOW * 0.4 : earlyBy <= PERFECT_WINDOW;
    const power = seat.swingPower;
    let stroke = seat.swingSide;
    if (!stroke) {
      // A right-hander's forehand is on their own right: world +x near, -x far.
      const forehandSide = (seat.hand === 'right' ? 1 : -1) * (side === 0 ? 1 : -1);
      stroke = (this.ball.x - seat.x) * forehandSide < -0.15 ? 'backhand' : 'forehand';
    }
    seat.backhand = stroke === 'backhand';
    const b = this.ball;
    const volley = b.bounces === 0 && b.kind !== 'serve';
    // A smash needs a high ball; hitting down on a low one is just a drive.
    const canSmash = b.y > 1.35 || b.bounces === 0;
    const shotKind = seat.swingKind === 'smash' && !canSmash ? 'flat' : seat.swingKind;
    const cfg = SHOTS[shotKind] || SHOTS.flat;
    const aimed = this.aimTarget({ side: stroke, power, perfect }, seat, side);
    const heat = seat.streak;
    const gain = perfect ? 1 : 0.9;
    const fan = this.t < this.fanUntil[side];
    const speed = shotSpeed(power, cfg, { gain, heat, fan });
    const arc = cfg.arc * (perfect ? 1 : 1.04);

    this.launch(
      { x: b.x, y: Math.max(0.45, b.y), z: b.z },
      { x: aimed.x, z: aimed.z },
      { speed, arc, by: side, kind: shotKind, clearance: cfg.clearance, heat },
    );
    seat.streak = Math.min(5, heat + 1);
    if (side === 0) {
      this.stats.shots += 1;
      if (perfect) this.stats.perfect += 1;
      if (cfg.curve) this.stats.curves += 1;
    }
    this.spendSwings(side, seat);
    this.onEvent({
      type: 'hit', by: side, seat: seat.slot, name: seat.name, side: stroke, stroke,
      kind: shotKind, grade: perfect ? 'perfect' : 'good', perfect,
      early: since > 0, late: lateBy > 0, volley, role: seat.role, gap, speed: this.lastShot.speed,
      speedKmh: Math.round(this.lastShot.speed * 3.6), speedMph: Math.round(this.lastShot.speed * 2.23694),
      target: { x: aimed.x, z: aimed.z }, assist: aimed.assist,
      token: aimed.locked ? { x: aimed.locked.x, z: aimed.locked.z, reward: aimed.locked.reward } : null,
      heat: seat.streak, streak: seat.streak, power: fan ? 'fan' : null,
    });
    seat.swingSide = null;
  }

  /**
   * A doubles AI return: away from the net player, or a lob over them, and
   * now and then a wide one that the alley line has to call. A miss (or a
   * frozen bot) lets the ball go by; it does not hand out the point itself.
   */
  aiSeat(seat, side) {
    const frozen = this.t < this.freezeUntil[side];
    if (frozen || this.rng() < clamp(0.16 - this.aiSkill * 0.12, 0.01, 0.16)) {
      this.onEvent({ type: 'whiff', by: side, seat: seat.slot, reason: frozen ? 'frozen' : 'miss' });
      return false;
    }
    const b = this.ball;
    const toward = side === 0 ? 1 : -1;
    const rivalNet = this.receivers(1 - side).find((s) => s.role === 'net');
    let kind = 'flat';
    let targetX;
    let depth;
    if (rivalNet && this.rng() < 0.16) {
      // Over the net player's head, deep, for the baseline partner to chase.
      kind = 'lob';
      targetX = rivalNet.x + (this.rng() - 0.5) * 2.2;
      depth = 12 + this.rng() * 2.6;
    } else {
      const away = (rivalNet?.x ?? 0) >= 0 ? -1 : 1;
      targetX = away * (1.6 + this.rng() * 3.4) + (this.rng() - 0.5) * (1 - this.aiSkill) * 2.6;
      depth = 7.5 + this.rng() * 6.5;
    }
    targetX = clamp(targetX, -COURT.doublesHalf + 0.5, COURT.doublesHalf - 0.5);
    if (this.rng() < (1 - this.aiSkill) * 0.06) {
      targetX = (Math.sign(targetX) || 1) * (COURT.doublesHalf + 0.6 + this.rng());
    }
    const heat = seat.streak;
    const cfg = SHOTS[kind];
    const speed = kind === 'lob' ? 17 + this.rng() * 3 : 23 + this.rng() * 9;
    const volley = b.bounces === 0 && b.kind !== 'serve';
    this.launch(
      { x: b.x, y: Math.max(0.4, b.y), z: b.z },
      { x: targetX, z: toward * depth },
      { speed, arc: cfg.arc, by: side, kind, clearance: cfg.clearance, heat },
    );
    seat.streak = Math.min(5, heat + 1);
    this.spendSwings(side, seat);
    this.onEvent({
      type: 'hit', by: side, seat: seat.slot, name: seat.name, side: 'forehand', stroke: 'forehand',
      kind, grade: 'good', perfect: false, early: false, late: false, volley, role: seat.role, gap: 0,
      speed: this.lastShot.speed, speedKmh: Math.round(this.lastShot.speed * 3.6),
      speedMph: Math.round(this.lastShot.speed * 2.23694),
      target: { x: targetX, z: toward * depth }, heat: seat.streak, streak: seat.streak,
    });
    // An all-bot pair spends its own pickups; a team with a person leaves them to the phone.
    if ((side === 0 ? this.near : this.far).every((s) => this.isBot(s))) this.aiUsePowerup(side);
    return true;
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
      b.y = 0;
      b.vy = -b.vy * 0.72;
      b.bounces += 1;
      // Doubles plays to the outer line: a bounce in the alley is in.
      const halfW = this.doubles ? COURT.doublesHalf : COURT.half;
      const hitter = b.vz > 0 ? 0 : 1;
      const onSide = Math.sign(b.z) === (hitter === 0 ? 1 : -1);
      const inCourt = Math.abs(b.x) <= halfW && Math.abs(b.z) <= COURT.length;
      const alley = this.doubles && Math.abs(b.x) > COURT.half && Math.abs(b.x) <= COURT.doublesHalf;
      this.onEvent({ type: 'bounce', x: b.x, z: b.z, inCourt: inCourt && (!this.doubles || onSide), alley, bounces: b.bounces });
      if (this.doubles) {
        // Only the first bounce is a line call; the second one ends the point
        // wherever it lands.
        if (b.bounces === 1 && (!inCourt || !onSide)) return this.fault(hitter, 'out');
        if (b.bounces >= 2) return this.fault(1 - hitter, 'double bounce');
      } else {
        if (!inCourt) return this.fault(hitter, 'out');
        if (b.bounces >= 2) return this.fault(1 - hitter, 'double bounce');
      }
    }

    // Contact: a band per doubles seat, a single plane in the solo game.
    if (this.doubles) {
      if (this.receive(b.vz > 0 ? 1 : 0)) return;
    } else {
      if (b.vz > 0 && b.z >= CONTACT_Z) return this.resolveAI();
      if (b.vz < 0 && b.z <= -CONTACT_Z) return this.resolvePlayer();
    }

    // Sailed clean past the back of the court. In doubles a ball that bounced
    // in first and then got past everyone is the receivers' point lost.
    if (Math.abs(b.z) > COURT.length + 4.5 || (!this.doubles && Math.abs(b.z) > COURT.length + 4)) {
      const hitter = b.vz > 0 ? 0 : 1;
      if (this.doubles && b.bounces > 0) return this.fault(1 - hitter, 'passed');
      return this.fault(hitter, 'long');
    }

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
