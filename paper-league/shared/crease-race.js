/**
 * The paper race: eight folded racers, one sheet each, plane in the air and
 * boat in the water.
 *
 * One simulation feeds every camera. Each racer lives on the course ribbon
 * (`shared/crease-course.js`): `p` is distance travelled along the centre line
 * (negative on the grid, past the course length on later laps), `x` is the
 * lateral offset (+ right) and `psi` is the heading relative to the course
 * tangent (+ pointing right). Height and pitch come from the course, so a
 * player only ever controls speed, braking and left/right.
 *
 * Inputs per seat: `steer` -1..1, `gas`, `brake`, and one-shot Item presses.
 * Brake while steering at speed is a drift; straighten and release after a
 * clean one for a surge. Bumps and items leave rips that pull the steering
 * and add drag, capped, and heal during clean driving.
 *
 * Pure: no DOM, no sockets, deterministic with a seeded rng.
 */
import { course as loadCourse } from './crease-course.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const TAU = Math.PI * 2;

export const RACE_SEATS = 8;
export const HUMAN_SEATS = 4;

/** Handling per form. Speeds are m/s; yaw is rad/s at full lock. */
export const FORMS = {
  plane: { top: 50, accel: 15, coast: 5, brake: 20, yaw: 1.25, driftYaw: 1.55, align: 0.55, wall: 'soft' },
  boat: { top: 37, accel: 11, coast: 6, brake: 16, yaw: 1.1, driftYaw: 1.45, align: 0.7, wall: 'bank' },
};

export const TUNE = {
  countdown: 3,
  firstFold: 1.1, // the first fold gets a short camera reveal
  fold: 0.55,
  psiMax: 1.2,
  driftMinSpeed: 0.5, // of top speed
  driftClean: 0.55, // seconds of clean drift before a surge is earned
  driftTiers: [0.55, 1.15, 1.9],
  surge: [0.55, 0.85, 1.15], // seconds of surge per tier
  surgeSpeed: 1.2,
  releaseGrace: 0.35, // seconds to straighten after letting go of the brake
  // Rips: what they cost, and how they heal.
  dragPerRip: 0.07,
  dragCap: 0.1, // a banged-up craft never loses more than 10% top speed
  pullPerRip: 0.14,
  pullCap: 0.12, // rad/s of steering pull, at most
  healDelay: 2.5,
  healRate: 0.07,
  bumpCooldown: 0.6,
  // Items
  stapleShots: 5,
  stapleSpeed: 70,
  stapleLife: 1.1,
  stapleAssist: 2, // m/s of lateral correction the staple may borrow (modest)
  stapleRadius: 1.0,
  pinPerHit: 1.0,
  pinCap: 2.4,
  peelPerPress: 0.17,
  snagTime: 0.9,
  shredTime: 1.7,
  snipRange: 10,
  clipTime: 3.2,
  calcTime: 7,
  cardTime: 8,
  fanTime: 2.4,
  fanPush: 6.5,
  fanRange: 140,
  refoldSurge: 1.3,
  glueTime: 2,
  gluePatchLife: 12,
  glueSlow: 0.55,
  inkTime: 3.6,
  duckLife: 12,
  duckSpin: 0.85,
  missedGateMargin: 1.5,
  stuckTime: 4,
  finishGrace: 8,
  timeout: 40, // after the first finisher, the rest are placed by progress
};

export const ITEMS = {
  stapler: { id: 'stapler', label: 'Stapler', blurb: 'Five staples. Pins a plane, snags a boat.' },
  shredder: { id: 'shredder', label: 'Shredder', blurb: 'Drop it behind. Strips, then a comic refold.' },
  scissors: { id: 'scissors', label: 'Scissors', blurb: 'A close snip off a rival edge.' },
  calc: { id: 'calc', label: 'CALC', blurb: 'Shows the fastest line. You still have to fly it.' },
  pins: { id: 'pins', label: 'Pushpin Mine', blurb: 'A cluster across a lane. Small tears.' },
  cardstock: { id: 'cardstock', label: 'Cardstock', blurb: 'Thicker sheet, harder rams.' },
  tape: { id: 'tape', label: 'Tape', blurb: 'A full roll: every rip patched.' },
  fan: { id: 'fan', label: 'Desk Fan', blurb: 'Blows everyone behind sideways.' },
  refold: { id: 'refold', label: 'Refold', blurb: 'A fresh crease and a quick surge.' },
  glue: { id: 'glue', label: 'Glue', blurb: 'Sticky drops behind you.' },
  pen: { id: 'pen', label: 'Fountain Pen', blurb: 'Ink on the leaders’ view.' },
  duck: { id: 'duck', label: 'Rubber Ducky', blurb: 'Water only. Chases the boat ahead. SQUEAK.' },
};
export const ITEM_ORDER = Object.keys(ITEMS);

/** Position-weighted item tables. `pen` only reaches racers far behind. */
const TABLES = {
  front: { stapler: 3, pins: 3, glue: 3, shredder: 2, scissors: 2, cardstock: 1, tape: 1 },
  middle: { stapler: 3, scissors: 2, fan: 2, refold: 2, glue: 1, calc: 2, cardstock: 2, pins: 1, tape: 1, duck: 2 },
  back: { pen: 3, refold: 3, calc: 2, fan: 2, stapler: 2, tape: 1, duck: 3, shredder: 1, cardstock: 1 },
};

/** Distinct starting colours. Humans take the first free one. */
export const RACER_COLORS = ['#e4572e', '#2f7fd8', '#f2b134', '#3aa676', '#9b5de5', '#ef6f9a', '#17a2b8', '#7d6b5d'];

export const BOT_NAMES = [
  'Max Verfolding', 'Crease Witherspoon', 'Paige Turner', 'Penny Paperclip',
  'Tessa Tearaway', 'Chipboard Charlie', 'Mira Margin', 'Dash Foldwell',
];

/* ── rips ──────────────────────────────────────────────────────────────── */

/**
 * A rip is a spot on the sheet: u across the span (-1 left tip, +1 right tip),
 * v along the chord (0 nose, 1 tail). The same sheet makes the plane and the
 * boat, so a rip stays put through a fold.
 */
export function ripEffects(rips) {
  let total = 0;
  let lean = 0;
  for (const r of rips) {
    total += r.size;
    lean += r.u * r.size;
  }
  return {
    total,
    drag: Math.min(TUNE.dragCap, total * TUNE.dragPerRip),
    pull: clamp(lean * TUNE.pullPerRip, -TUNE.pullCap, TUNE.pullCap),
  };
}

function makeRacer(seat, i, c) {
  const row = Math.floor(i / 2);
  const col = i % 2 ? 1 : -1;
  return {
    slot: seat.slot,
    index: i,
    name: String(seat.name || BOT_NAMES[i % BOT_NAMES.length]).slice(0, 24),
    human: Boolean(seat.human),
    away: false, // a human whose phone dropped: a bot holds the seat
    avatar: seat.avatar || null,
    color: seat.color || RACER_COLORS[i % RACER_COLORS.length],
    look: seat.look || null,
    skill: seat.skill ?? 0.9,
    p: -6 - row * 8,
    x: col * 3.2,
    psi: 0,
    v: 0,
    form: c.surfaceAt(0) === 'water' ? 'boat' : 'plane',
    fold: null, // { from, to, at, dur, first }
    folds: 0,
    gate: 0, // checkpoints credited (global count)
    lap: 1,
    finishedAt: null,
    place: null,
    // drift
    drift: null, // { dir, since, clean }
    release: null, // { charge, at }
    surgeUntil: -99,
    surgeTier: 0,
    // damage
    rips: [],
    tapes: [],
    lastHitAt: -99,
    ripId: 1,
    // items
    item: null, // { kind, count }
    itemAt: -99,
    blockedAt: -99,
    blockedWhy: null,
    stapledUntil: -99,
    staples: 0,
    snagUntil: -99,
    snagDir: 1,
    shreddedUntil: -99,
    clipUntil: -99,
    clipSide: 1,
    calcUntil: -99,
    calcLine: null,
    cardUntil: -99,
    fanUntil: -99,
    fanPush: 0,
    gluedUntil: -99,
    glueDripUntil: -99,
    glueNextAt: -99,
    inkUntil: -99,
    spinUntil: -99,
    spinAt: -99,
    recoverUntil: -99,
    slowAt: -99,
    lastGateX: 0,
    // stats
    used: 0,
    hits: 0,
    hitBy: 0,
    bumps: 0,
    topSpeed: 0,
    // bot
    route: {},
    aimNext: 0,
    mashNext: 0,
    holdSince: -99,
    input: { steer: 0, gas: false, brake: false },
    steer: 0,
    gas: false,
    brake: false,
  };
}

export class CreaseRace {
  constructor({ course = 'long-crease', seats = [], rng = Math.random, onEvent = () => {}, laps } = {}) {
    this.c = typeof course === 'object' && course.length ? course : loadCourse(course);
    this.rng = rng;
    this.onEvent = onEvent;
    this.laps = laps ?? this.c.laps;
    this.L = this.c.length;
    this.gatesPerLap = this.c.gates.length;
    this.t = 0;
    this.state = 'countdown';
    this.countdown = TUNE.countdown;
    this.goAt = null;
    this.finished = 0;
    this.firstFinishAt = null;
    this.overAt = null;
    this.hazards = [];
    this.staples = [];
    this.ducks = [];
    this.boxTaken = new Map();
    this.tapeTaken = new Map();
    this.nextId = 1;
    this.racers = this.seat(seats);
    this.pairBump = new Map();
  }

  /** Eight seats: humans on their phone slots, bots in the rest. */
  seat(seats) {
    const humans = seats.filter((s) => s.human).slice(0, HUMAN_SEATS);
    const used = new Set();
    const all = [];
    // Humans start at the back of the grid: the camera sees the field ahead.
    const order = [];
    for (let i = 0; i < RACE_SEATS; i += 1) order.push(null);
    const humanSpots = [7, 6, 5, 4].slice(0, humans.length);
    humans.forEach((h, k) => { order[humanSpots[k]] = h; });
    const botSeats = seats.filter((s) => !s.human);
    let b = 0;
    let botName = 0;
    const taken = new Set(humans.map((h) => h.name));
    for (let i = 0; i < RACE_SEATS; i += 1) {
      if (order[i]) continue;
      const given = botSeats[b++];
      while (taken.has(BOT_NAMES[botName % BOT_NAMES.length]) && botName < BOT_NAMES.length * 2) botName += 1;
      const name = given?.name || BOT_NAMES[botName++ % BOT_NAMES.length];
      taken.add(name);
      order[i] = { slot: 100 + i, name, human: false, skill: given?.skill ?? 0.86 + (i % 4) * 0.035, avatar: given?.avatar || null };
    }
    // Colours: humans pick first (their own or the next free), then the bots.
    const byHumanFirst = [...order].sort((a, b) => Number(Boolean(b.human)) - Number(Boolean(a.human)) || (a.slot ?? 0) - (b.slot ?? 0));
    for (const s of byHumanFirst) {
      if (s.color && !used.has(s.color)) { used.add(s.color); continue; }
      s.color = RACER_COLORS.find((col) => !used.has(col)) || RACER_COLORS[0];
      used.add(s.color);
    }
    order.forEach((s, i) => all.push(makeRacer(s, i, this.c)));
    return all;
  }

  racer(slot) {
    return this.racers.find((r) => r.slot === slot) || null;
  }

  humans() {
    return this.racers.filter((r) => r.human);
  }

  /* ── input ──────────────────────────────────────────────────────────── */

  setInput(slot, { steer = 0, gas = false, brake = false } = {}) {
    const r = this.racer(slot);
    if (!r) return;
    r.input = { steer: clamp(Number(steer) || 0, -1, 1), gas: Boolean(gas), brake: Boolean(brake) };
  }

  /** Clear held inputs: touch cancel, a phone in the background, a dropped link. */
  release(slot) {
    this.setInput(slot, { steer: 0, gas: false, brake: false });
  }

  /** A phone dropped (bot holds the seat) or came back (control returns). */
  setAway(slot, away) {
    const r = this.racer(slot);
    if (!r || !r.human || r.away === Boolean(away)) return;
    r.away = Boolean(away);
    this.release(slot);
    this.emit({ type: away ? 'away' : 'back', slot, racer: r });
  }

  /** Item button. While stapled it is Break Free. */
  pressItem(slot) {
    const r = this.racer(slot);
    if (!r || this.state !== 'racing' || r.finishedAt !== null) return null;
    if (this.t < r.stapledUntil) {
      r.stapledUntil = Math.max(this.t, r.stapledUntil - TUNE.peelPerPress);
      this.emit({ type: 'peel', slot, racer: r, left: r.stapledUntil - this.t });
      if (r.stapledUntil <= this.t) this.emit({ type: 'break-free', slot, racer: r });
      return 'break-free';
    }
    if (!r.item || this.t < r.shreddedUntil || this.t < r.recoverUntil) return null;
    return this.useItem(r);
  }

  /** Test and QA hook: put an item in a seat's slot. */
  grant(slot, kind) {
    const r = this.racer(slot);
    if (!r || !ITEMS[kind]) return;
    r.item = { kind, count: kind === 'stapler' ? TUNE.stapleShots : 1 };
    r.itemAt = this.t;
  }

  /* ── loop ───────────────────────────────────────────────────────────── */

  emit(e) {
    this.onEvent({ t: this.t, ...e });
  }

  step(dt) {
    const h = clamp(dt, 0, 1 / 30);
    this.t += h;
    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdown);
      this.countdown -= h;
      const after = Math.ceil(this.countdown);
      if (after !== before && after > 0) this.emit({ type: 'count', value: after });
      if (this.countdown > 0) return;
      this.state = 'racing';
      this.goAt = this.t;
      this.emit({ type: 'go' });
    }
    if (this.state === 'over') return;

    for (const r of this.racers) this.drive(r, h);
    this.collide();
    this.pickups();
    this.stepStaples(h);
    this.stepDucks(h);
    this.stepHazards();
    this.settle();
  }

  /** Which controls drive this racer this frame. */
  controls(r, h) {
    if (r.finishedAt !== null || !r.human || r.away) return this.bot(r, h);
    return r.input;
  }

  formOf(r) {
    if (!r.fold) return FORMS[r.form];
    const k = clamp((this.t - r.fold.at) / r.fold.dur, 0, 1);
    const a = FORMS[r.fold.from];
    const b = FORMS[r.fold.to];
    const mix = {};
    for (const key of Object.keys(a)) mix[key] = typeof a[key] === 'number' ? a[key] + (b[key] - a[key]) * k : b[key];
    return mix;
  }

  /** Effective top speed after damage, zones, items and surges. */
  topOf(r, f) {
    const fx = ripEffects(r.rips);
    let top = f.top * (1 - fx.drag);
    if (r.human === false) top *= 0.9 + 0.1 * r.skill;
    const zone = this.c.zoneAt(r.p, r.x);
    if (zone?.boost && (zone.zone !== 'current' || r.form === 'boat')) top *= zone.boost;
    if (this.t < r.clipUntil) top *= 0.9;
    if (this.t < r.gluedUntil) top *= TUNE.glueSlow;
    if (this.t < r.stapledUntil) top *= 0.28;
    if (this.t < r.snagUntil) top *= 0.62;
    if (this.t < r.shreddedUntil) top *= 0.25;
    if (this.t < r.surgeUntil) top = Math.max(top, f.top * TUNE.surgeSpeed);
    // A little rubber band for bots, so the field stays in the camera.
    if (!r.human || r.away) top *= this.rubber(r);
    return top;
  }

  rubber(r) {
    const humans = this.racers.filter((o) => o.human && o.finishedAt === null);
    if (!humans.length) return 1;
    const lead = Math.max(...humans.map((o) => o.p));
    const tail = Math.min(...humans.map((o) => o.p));
    if (r.p > lead + 90) return 0.95;
    if (r.p < tail - 90) return 1.04;
    return 1;
  }

  drive(r, h) {
    const c = this.c;
    const racing = this.state === 'racing';
    const ctl = racing ? this.controls(r, h) : { steer: 0, gas: false, brake: false };
    const frozen = this.t < r.recoverUntil || this.t < r.shreddedUntil;
    let steer = frozen ? 0 : ctl.steer;
    const gas = racing && !frozen && (ctl.gas || r.finishedAt !== null);
    const brake = racing && !frozen && ctl.brake;
    r.steer = steer;
    r.gas = gas;
    r.brake = brake;

    // Fold progress: the form switches on the way through, velocity carried.
    if (r.fold && this.t - r.fold.at >= r.fold.dur) {
      r.form = r.fold.to;
      this.emit({ type: 'folded', slot: r.slot, racer: r, form: r.form });
      r.fold = null;
    }
    const f = this.formOf(r);
    const top = this.topOf(r, f);

    // Drift: brake + steer at speed. Straighten and let go for a surge.
    if (r.drift) {
      const lost = !brake || r.v < top * 0.35 || this.t < r.stapledUntil;
      if (lost) {
        const charge = this.t - r.drift.since;
        if (!brake && r.drift.clean && charge >= TUNE.driftClean) r.release = { charge, at: this.t, dir: r.drift.dir };
        this.emit({ type: 'drift-end', slot: r.slot, racer: r, charge });
        r.drift = null;
      }
    } else if (brake && Math.abs(steer) > 0.45 && r.v > f.top * TUNE.driftMinSpeed && this.t >= r.stapledUntil) {
      r.drift = { dir: Math.sign(steer), since: this.t, clean: true };
      r.release = null;
      this.emit({ type: 'drift', slot: r.slot, racer: r, dir: r.drift.dir, form: r.form });
    }
    if (r.release) {
      if (Math.abs(steer) < 0.5) {
        const charge = r.release.charge;
        const tier = charge >= TUNE.driftTiers[2] ? 3 : charge >= TUNE.driftTiers[1] ? 2 : 1;
        r.surgeUntil = this.t + TUNE.surge[tier - 1];
        r.surgeTier = tier;
        this.emit({ type: 'surge', slot: r.slot, racer: r, tier, form: r.form });
        r.release = null;
      } else if (this.t - r.release.at > TUNE.releaseGrace) {
        r.release = null;
      }
    }

    // Speed. The brake beats the gas; a drift only bleeds a little speed.
    let target = gas && !brake ? top : 0;
    if (r.drift) target = gas ? top * 0.86 : 0;
    if (this.t < r.surgeUntil) target = Math.max(target, top);
    if (r.v < target) {
      const accel = f.accel * (this.t < r.surgeUntil ? 2.4 : 1) * (1 - 0.55 * (r.v / Math.max(1, top)) ** 2);
      r.v = Math.min(target, r.v + Math.max(2, accel) * h);
    } else {
      const decel = brake ? (r.drift ? 3.5 : f.brake) : (r.v > top ? f.accel * 0.9 : f.coast);
      r.v = Math.max(target, r.v - decel * h);
    }
    r.topSpeed = Math.max(r.topSpeed, r.v);

    // Steering. The rips and a clipped edge pull; a staple and a spin weaken it.
    const fx = ripEffects(r.rips);
    let authority = clamp(r.v / 14, 0.25, 1);
    if (this.t < r.stapledUntil) authority *= 0.4;
    if (this.t < r.spinUntil) authority *= 0.3;
    let omega;
    if (r.drift) {
      const tight = clamp(steer * r.drift.dir, -1, 1);
      omega = r.drift.dir * f.driftYaw * (0.62 + 0.38 * tight) * authority;
    } else {
      omega = steer * f.yaw * authority;
    }
    omega += fx.pull * authority;
    if (this.t < r.clipUntil) omega += r.clipSide * 0.18 * authority;
    if (this.t < r.snagUntil) omega += r.snagDir * 1.1;

    const k = c.k_at(r.p);
    const stretch = Math.max(0.35, 1 - k * r.x);
    const ds = (r.v * Math.cos(r.psi)) / stretch;
    r.psi += (omega - k * ds - f.align * r.psi * (1 - Math.abs(steer)) * (r.drift ? 0 : 1)) * h;
    r.psi = clamp(r.psi, -TUNE.psiMax, TUNE.psiMax);

    // Lateral pushes: the fan, the current.
    let push = 0;
    if (this.t < r.fanUntil) push += r.fanPush;
    const zone = c.zoneAt(r.p, r.x);
    if (zone?.push && r.form === 'boat') {
      const div = c.dividerAt(r.p);
      push += (div ? div.split.side : 1) * zone.push;
    }

    const prevP = r.p;
    r.p += ds * h;
    r.x += (r.v * Math.sin(r.psi) + push) * h;

    if (racing) this.walls(r, f, h);
    if (racing) this.foldCheck(r, prevP);
    if (racing) this.gates(r, prevP);
    if (racing) this.heal(r, h);
    if (racing) this.glueDrip(r);

    // Stuck against something with no way forward: fold them back on.
    if (racing && r.finishedAt === null && gas && r.v < 3 && this.t > r.recoverUntil) {
      if (r.slowAt < 0) r.slowAt = this.t;
      if (this.t - r.slowAt > TUNE.stuckTime) this.recover(r, 'stuck');
    } else {
      r.slowAt = -99;
    }
  }

  walls(r, f, h) {
    const c = this.c;
    const hw = c.halfWidthAt(r.p);
    const lateral = r.v * Math.sin(r.psi);
    // The divider (cliffs, island, envelope stack) is solid.
    const div = c.dividerAt(r.p);
    if (div && r.x > div.lo && r.x < div.hi) {
      const toLo = r.x - div.lo;
      const toHi = div.hi - r.x;
      r.x = toLo < toHi ? div.lo - 0.05 : div.hi + 0.05;
      const into = toLo < toHi ? lateral > 0 : lateral < 0;
      if (into) r.psi *= -0.35;
      // A glancing touch (or the nose of the wedge sweeping you aside) scrapes;
      // only a real impact tears the sheet.
      if (into && Math.abs(lateral) > 5 && this.t - (r.wallAt ?? -99) > 0.5) {
        r.wallAt = this.t;
        r.v *= 0.75;
        this.hit(r, { u: toLo < toHi ? 1 : -1, v: 0.2, size: 0.1 + Math.min(0.12, Math.abs(lateral) * 0.01), cause: 'wall' });
      } else {
        r.v *= 1 - 0.9 * h;
      }
    }
    if (f.wall === 'soft' && r.form === 'plane' && !r.fold) {
      // Air has no wall, just a firm hand: past the edge the paper is steered back.
      const over = Math.abs(r.x) - hw;
      if (over > 0) {
        const side = Math.sign(r.x);
        r.x -= side * over * 1.6 * h;
        // Firm, not absolute: a player who keeps steering out can still fly wide and miss a gate.
        r.psi -= side * 0.9 * h;
        r.v *= 1 - 0.5 * h;
        if (over > 5) {
          r.x = side * (hw + 5);
          if (Math.sign(lateral) === side) r.psi *= -0.3;
          if (Math.abs(lateral) > 9) this.hit(r, { u: side, v: 0.4, size: 0.1, cause: 'wall' });
        }
      }
    } else if (Math.abs(r.x) > hw) {
      // Banks and ramp sides are hard.
      const side = Math.sign(r.x);
      r.x = side * hw;
      if (Math.sign(lateral) === side) {
        if (Math.abs(lateral) > 7 && this.t - (r.wallAt ?? -99) > 0.5) {
          r.wallAt = this.t;
          this.hit(r, { u: side, v: 0.5, size: 0.08 + Math.min(0.1, Math.abs(lateral) * 0.008), cause: 'bank' });
          r.v *= 0.9;
        }
        r.psi *= -0.3;
      }
    }
  }

  /** Cross a fold line: the sheet starts changing shape, steering stays live. */
  foldCheck(r, prevP) {
    const L = this.L;
    for (const f of this.c.folds) {
      const lapBase = Math.floor(r.p / L) * L;
      const at = lapBase + f.s;
      if (prevP < at && r.p >= at && r.form !== f.to && !(r.fold && r.fold.to === f.to)) {
        const first = r.folds === 0;
        r.fold = { from: r.form, to: f.to, at: this.t, dur: first ? TUNE.firstFold : TUNE.fold, first };
        r.folds += 1;
        this.emit({ type: 'fold', slot: r.slot, racer: r, to: f.to, first, dur: r.fold.dur });
      }
    }
  }

  /** Absolute distance of global checkpoint n. */
  gateP(n) {
    const lap = Math.floor(n / this.gatesPerLap);
    return lap * this.L + this.c.gates[n % this.gatesPerLap];
  }

  gates(r, prevP) {
    if (r.finishedAt !== null) return;
    const total = this.laps * this.gatesPerLap;
    while (r.gate < total) {
      const at = this.gateP(r.gate);
      if (!(prevP < at && r.p >= at)) break;
      const half = this.c.halfWidthAt(at) + TUNE.missedGateMargin;
      if (Math.abs(r.x) > half) {
        this.emit({ type: 'missed-gate', slot: r.slot, racer: r, gate: r.gate });
        this.recover(r, 'gate');
        return;
      }
      r.gate += 1;
      r.lastGateX = r.x;
      const lap = Math.min(this.laps, Math.floor(r.gate / this.gatesPerLap) + 1);
      if (r.gate >= total) {
        r.finishedAt = this.t;
        r.place = ++this.finished;
        if (this.firstFinishAt === null) this.firstFinishAt = this.t;
        this.emit({ type: 'finish', slot: r.slot, racer: r, place: r.place });
        return;
      }
      if (lap > r.lap) {
        r.lap = lap;
        this.emit({ type: 'lap', slot: r.slot, racer: r, lap, final: lap === this.laps });
      }
      this.emit({ type: 'gate', slot: r.slot, racer: r, gate: r.gate });
    }
  }

  /**
   * Missed a gate or stuck: a paper crane folds the racer back onto the line
   * just before the next gate, in the right form, with most of its speed.
   */
  recover(r, why) {
    const at = r.gate > 0 ? this.gateP(r.gate - 1) + 2 : Math.max(r.p - 20, -6);
    const back = Math.min(r.p - 1, Math.max(at, this.gateP(r.gate) - 40));
    r.p = back;
    r.x = clamp(this.c.lineAt(r.p, 'safe'), -4, 4);
    r.psi = 0;
    r.v = Math.max(12, r.v * 0.5);
    r.drift = null;
    r.release = null;
    r.fold = null;
    r.form = this.c.surfaceAt(r.p) === 'water' ? 'boat' : 'plane';
    r.recoverUntil = this.t + 1;
    r.slowAt = -99;
    this.emit({ type: 'recover', slot: r.slot, racer: r, why });
  }

  /* ── damage ─────────────────────────────────────────────────────────── */

  hit(r, { u = 0, v = 0.5, size = 0.1, cause = 'bump', by = null } = {}) {
    if (this.t < r.recoverUntil) return;
    if (this.t < r.cardUntil) size *= 0.5;
    // A fresh rip near an old one grows it instead of adding a new hole.
    const near = r.rips.find((x) => Math.abs(x.u - u) < 0.35 && Math.abs(x.v - v) < 0.3);
    if (near) near.size = Math.min(0.9, near.size + size);
    else r.rips.push({ id: r.ripId++, u: clamp(u + (this.rng() - 0.5) * 0.25, -1, 1), v: clamp(v + (this.rng() - 0.5) * 0.2, 0, 1), size: Math.min(0.9, size), at: this.t });
    // Keep the sheet readable: at most six rips; the smallest merge away.
    if (r.rips.length > 6) {
      r.rips.sort((a, b) => b.size - a.size);
      r.rips.length = 6;
    }
    r.lastHitAt = this.t;
    if (r.drift) r.drift.clean = false;
    r.release = null;
    this.emit({ type: 'rip', slot: r.slot, racer: r, cause, by, size, total: ripEffects(r.rips).total });
  }

  heal(r, h) {
    if (!r.rips.length) return;
    const clean = this.t - r.lastHitAt > TUNE.healDelay
      && this.t >= r.stapledUntil && this.t >= r.shreddedUntil
      && Math.abs(r.x) <= this.c.halfWidthAt(r.p);
    if (!clean) return;
    for (const rip of r.rips) rip.size -= TUNE.healRate * h;
    const before = r.rips.length;
    r.rips = r.rips.filter((x) => x.size > 0.01);
    if (r.rips.length < before) this.emit({ type: 'healed', slot: r.slot, racer: r });
  }

  /** Small tape: patch the worst rips. A full roll: patch everything. */
  patch(r, amount) {
    let left = amount;
    r.rips.sort((a, b) => b.size - a.size);
    for (const rip of r.rips) {
      if (left <= 0) break;
      const take = Math.min(rip.size, left);
      rip.size -= take;
      left -= take;
      r.tapes.push({ u: rip.u, v: rip.v, len: 0.12 + take * 0.4, at: this.t });
    }
    r.rips = r.rips.filter((x) => x.size > 0.01);
    if (r.tapes.length > 10) r.tapes.splice(0, r.tapes.length - 10);
  }

  /* ── racers touching ────────────────────────────────────────────────── */

  collide() {
    const list = this.racers.filter((r) => r.finishedAt === null && this.t >= r.recoverUntil && this.t >= r.shreddedUntil);
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i];
        const b = list[j];
        const dp = b.p - a.p;
        const dx = b.x - a.x;
        if (Math.abs(dp) > 2.8 || Math.abs(dx) > 2.1) continue;
        // Air and water do not touch: a plane over a boat is a near miss.
        if (a.form !== b.form && !a.fold && !b.fold) continue;
        const overlap = 2.1 - Math.abs(dx);
        const side = dx === 0 ? (this.rng() < 0.5 ? -1 : 1) : Math.sign(dx);
        const heavyA = this.t < a.cardUntil ? 1.6 : 1;
        const heavyB = this.t < b.cardUntil ? 1.6 : 1;
        a.x -= side * overlap * 0.5 * (heavyB / (heavyA + heavyB)) * 2;
        b.x += side * overlap * 0.5 * (heavyA / (heavyA + heavyB)) * 2;
        a.psi -= side * 0.18 * heavyB;
        b.psi += side * 0.18 * heavyA;
        const key = a.index < b.index ? `${a.index}:${b.index}` : `${b.index}:${a.index}`;
        if (this.t - (this.pairBump.get(key) ?? -99) < TUNE.bumpCooldown) continue;
        this.pairBump.set(key, this.t);
        const rel = Math.abs(a.v - b.v) + Math.abs(a.v * Math.sin(a.psi) - b.v * Math.sin(b.psi));
        const base = 0.05 + Math.min(0.12, rel * 0.008);
        const behind = dp > 0 ? a : b;
        behind.v *= 0.96;
        a.bumps += 1;
        b.bumps += 1;
        this.hit(a, { u: side, v: 0.45, size: base * (this.t < b.cardUntil ? 2.5 : 1), cause: 'bump', by: b.slot });
        this.hit(b, { u: -side, v: 0.45, size: base * (this.t < a.cardUntil ? 2.5 : 1), cause: 'bump', by: a.slot });
        this.emit({ type: 'bump', a: a.slot, b: b.slot, rel });
      }
    }
  }

  /* ── pickups ────────────────────────────────────────────────────────── */

  placeOf(r) {
    return this.order().findIndex((o) => o === r) + 1;
  }

  rollItem(r, water) {
    const place = this.placeOf(r);
    const frac = (place - 1) / Math.max(1, this.racers.length - 1);
    const table = { ...(frac < 0.3 ? TABLES.front : frac < 0.6 ? TABLES.middle : TABLES.back) };
    if (!water) delete table.duck;
    if (place < 5) delete table.pen; // the pen favours racers far behind
    const keys = Object.keys(table);
    const sum = keys.reduce((a, k) => a + table[k], 0);
    let roll = this.rng() * sum;
    for (const k of keys) {
      roll -= table[k];
      if (roll <= 0) return k;
    }
    return keys[keys.length - 1];
  }

  pickups() {
    const L = this.L;
    for (const r of this.racers) {
      if (r.finishedAt !== null || this.t < r.recoverUntil || this.t < r.shreddedUntil) continue;
      const s = this.c.wrap(r.p);
      if (!r.item) {
        for (const box of this.c.boxes) {
          if (Math.abs(((s - box.s + L / 2) % L) - L / 2) > 2.2 || Math.abs(r.x - box.x) > 2.2) continue;
          const key = box.id;
          if (this.t - (this.boxTaken.get(key) ?? -99) < 2.5) continue;
          this.boxTaken.set(key, this.t);
          const kind = this.rollItem(r, box.water);
          r.item = { kind, count: kind === 'stapler' ? TUNE.stapleShots : 1 };
          r.itemAt = this.t;
          r.holdSince = this.t;
          this.emit({ type: 'box', slot: r.slot, racer: r, item: kind, box: key });
          break;
        }
      }
      for (const tape of this.c.tapes) {
        if (Math.abs(((s - tape.s + L / 2) % L) - L / 2) > 2 || Math.abs(r.x - tape.x) > 2.2) continue;
        if (this.t - (this.tapeTaken.get(tape.id) ?? -99) < 6) continue;
        this.tapeTaken.set(tape.id, this.t);
        const had = ripEffects(r.rips).total;
        this.patch(r, 0.35);
        this.emit({ type: 'tape-strip', slot: r.slot, racer: r, repaired: had - ripEffects(r.rips).total });
      }
    }
  }

  /* ── items ──────────────────────────────────────────────────────────── */

  ahead(r, maxGap) {
    return this.racers
      .filter((o) => o !== r && o.finishedAt === null && o.p > r.p + 0.5 && o.p - r.p < maxGap)
      .sort((a, b) => a.p - b.p);
  }

  useItem(r) {
    const kind = r.item.kind;
    const spend = () => {
      r.item.count -= 1;
      if (r.item.count <= 0) r.item = null;
      r.used += 1;
    };
    if (kind === 'duck') {
      const why = this.duckBlocked(r);
      if (why) {
        r.blockedAt = this.t;
        r.blockedWhy = why;
        this.emit({ type: 'blocked', slot: r.slot, racer: r, item: kind, why });
        return null;
      }
    }
    spend();
    this.emit({ type: 'use', slot: r.slot, racer: r, item: kind });
    const behindP = r.p - 4.5;
    switch (kind) {
      case 'stapler': this.fireStaple(r); break;
      case 'shredder':
        this.hazards.push({ id: this.nextId++, kind: 'shredder', p: behindP, x: r.x, r: 1.9, owner: r.slot, until: this.t + 25, safeUntil: this.t + 1 });
        break;
      case 'pins':
        this.hazards.push({ id: this.nextId++, kind: 'pins', p: behindP - 1, x: r.x, w: 4.6, owner: r.slot, until: this.t + 25, safeUntil: this.t + 1 });
        break;
      case 'glue':
        r.glueDripUntil = this.t + TUNE.glueTime;
        r.glueNextAt = this.t;
        break;
      case 'scissors': this.snip(r); break;
      case 'calc':
        r.calcUntil = this.t + TUNE.calcTime;
        r.calcLine = this.c.line(r.p, 420, 'fast', 6);
        break;
      case 'cardstock': r.cardUntil = this.t + TUNE.cardTime; break;
      case 'tape': {
        const had = ripEffects(r.rips).total;
        this.patch(r, 99);
        this.emit({ type: 'taped', slot: r.slot, racer: r, repaired: had });
        break;
      }
      case 'fan': {
        for (const o of this.racers) {
          const gap = r.p - o.p;
          if (o === r || o.finishedAt !== null || gap <= 1 || gap > TUNE.fanRange) continue;
          const dir = Math.abs(o.x - r.x) > 0.5 ? Math.sign(o.x - r.x) : (this.rng() < 0.5 ? -1 : 1);
          o.fanUntil = this.t + TUNE.fanTime;
          o.fanPush = dir * TUNE.fanPush;
          this.emit({ type: 'fanned', slot: o.slot, racer: o, by: r.slot, dir });
        }
        break;
      }
      case 'refold':
        r.surgeUntil = this.t + TUNE.refoldSurge;
        r.surgeTier = 2;
        break;
      case 'pen': {
        for (const o of this.racers) {
          if (o === r || o.finishedAt !== null || o.p <= r.p) continue;
          o.inkUntil = this.t + TUNE.inkTime;
          this.emit({ type: 'inked', slot: o.slot, racer: o, by: r.slot });
        }
        break;
      }
      case 'duck': this.launchDuck(r); break;
      default: break;
    }
    return kind;
  }

  duckBlocked(r) {
    if (r.form !== 'boat' || this.c.surfaceAt(r.p) !== 'water' || this.c.onRamp(r.p)) return 'Ducks only swim. Hold it for the water.';
    if (!this.duckTarget(r)) return 'No boat ahead on the water to chase.';
    return null;
  }

  duckTarget(r) {
    return this.ahead(r, 260).find((o) => o.form === 'boat' && !o.fold && this.c.surfaceAt(o.p) === 'water' && !this.c.onRamp(o.p)) || null;
  }

  launchDuck(r) {
    const target = this.duckTarget(r);
    this.ducks.push({ id: this.nextId++, owner: r.slot, target: target.slot, p: r.p + 2, x: r.x, v: Math.max(18, r.v), born: this.t });
    this.emit({ type: 'duck', slot: r.slot, racer: r, target: target.slot });
  }

  stepDucks(h) {
    for (const d of this.ducks) {
      const t = this.racer(d.target);
      if (!t || t.form !== 'boat' || t.finishedAt !== null || this.t - d.born > TUNE.duckLife) {
        d.done = true;
        this.emit({ type: 'duck-lost', slot: d.owner, duck: d });
        continue;
      }
      // Visibly accelerates: paddles harder the longer it chases.
      const want = t.v + 16;
      d.v = Math.min(want, d.v + 22 * h);
      d.p += d.v * h;
      d.x += clamp(t.x - d.x, -9 * h, 9 * h);
      if (Math.abs(t.p - d.p) < 1.6 && Math.abs(t.x - d.x) < 1.5) {
        d.done = true;
        t.spinUntil = this.t + TUNE.duckSpin;
        t.spinAt = this.t;
        t.v *= 0.6;
        t.lastHitAt = this.t;
        if (t.drift) t.drift = null;
        this.racer(d.owner).hits += 1;
        t.hitBy += 1;
        this.emit({ type: 'squeak', slot: t.slot, racer: t, by: d.owner });
      }
    }
    this.ducks = this.ducks.filter((d) => !d.done);
  }

  fireStaple(r) {
    const vx0 = r.v * Math.sin(r.psi);
    let vx = vx0;
    // Modest aim assist: borrow a little lateral speed toward the best target in a forward cone.
    const target = this.ahead(r, 60)
      .filter((o) => Math.abs(o.x - r.x) < 3 + (o.p - r.p) * 0.35)
      .sort((a, b) => (Math.abs(a.x - r.x) + (a.p - r.p) * 0.1) - (Math.abs(b.x - r.x) + (b.p - r.p) * 0.1))[0];
    if (target) {
      const closing = Math.max(10, r.v + TUNE.stapleSpeed - target.v);
      const T = (target.p - r.p) / closing;
      const need = (target.x + target.v * Math.sin(target.psi) * T - r.x) / Math.max(0.05, T);
      vx += clamp(need - vx0, -TUNE.stapleAssist, TUNE.stapleAssist);
    }
    this.staples.push({ id: this.nextId++, owner: r.slot, p: r.p + 1.5, x: r.x, vp: r.v + TUNE.stapleSpeed, vx, born: this.t });
  }

  stepStaples(h) {
    for (const s of this.staples) {
      const prev = s.p;
      s.p += s.vp * h;
      s.x += s.vx * h;
      if (this.t - s.born > TUNE.stapleLife) { s.done = true; continue; }
      for (const o of this.racers) {
        if (o.slot === s.owner || o.finishedAt !== null || this.t < o.recoverUntil) continue;
        // Swept along p: a fast staple must not tunnel through a slow plane.
        const lo = prev - 1;
        const hi = s.p + 1;
        if (o.p < lo || o.p > hi || Math.abs(o.x - s.x) > TUNE.stapleRadius) continue;
        s.done = true;
        const owner = this.racer(s.owner);
        owner.hits += 1;
        o.hitBy += 1;
        if (o.form === 'boat' && !o.fold) {
          o.snagUntil = this.t + TUNE.snagTime;
          o.snagDir = this.rng() < 0.5 ? -1 : 1;
          this.emit({ type: 'snag', slot: o.slot, racer: o, by: s.owner });
        } else {
          // Repeat hits extend the pin, up to a cap.
          const base = Math.max(this.t, o.stapledUntil);
          o.stapledUntil = Math.min(this.t + TUNE.pinCap, base + TUNE.pinPerHit);
          o.staples += 1;
          if (o.drift) o.drift = null;
          this.emit({ type: 'stapled', slot: o.slot, racer: o, by: s.owner, left: o.stapledUntil - this.t });
        }
        this.hit(o, { u: (this.rng() - 0.5) * 1.4, v: 0.3 + this.rng() * 0.4, size: 0.06, cause: 'staple', by: s.owner });
        break;
      }
    }
    this.staples = this.staples.filter((s) => !s.done);
  }

  snip(r) {
    const near = this.racers
      .filter((o) => o !== r && o.finishedAt === null && Math.abs(o.p - r.p) < TUNE.snipRange && Math.abs(o.x - r.x) < 5)
      .sort((a, b) => Math.hypot(a.p - r.p, a.x - r.x) - Math.hypot(b.p - r.p, b.x - r.x))[0];
    if (!near) {
      this.emit({ type: 'snip', slot: r.slot, racer: r, miss: true });
      return;
    }
    const side = near.x >= r.x ? -1 : 1; // the edge that faces the scissors
    near.clipUntil = this.t + TUNE.clipTime;
    near.clipSide = side;
    r.hits += 1;
    near.hitBy += 1;
    this.hit(near, { u: side * 0.9, v: 0.55, size: 0.12, cause: 'snip', by: r.slot });
    this.emit({ type: 'snip', slot: r.slot, racer: r, victim: near.slot, side });
  }

  glueDrip(r) {
    if (this.t >= r.glueDripUntil || this.t < r.glueNextAt) return;
    r.glueNextAt = this.t + 0.22;
    this.hazards.push({ id: this.nextId++, kind: 'glue', p: r.p - 3, x: r.x, r: 2.3, owner: r.slot, until: this.t + TUNE.gluePatchLife, safeUntil: this.t + 1.5 });
  }

  stepHazards() {
    const t = this.t;
    for (const hz of this.hazards) {
      if (hz.until < t) { hz.done = true; continue; }
      for (const r of this.racers) {
        if (r.finishedAt !== null || t < r.recoverUntil || t < r.shreddedUntil) continue;
        if (r.slot === hz.owner && t < hz.safeUntil) continue;
        const dp = Math.abs(r.p - hz.p);
        if (hz.kind === 'shredder') {
          if (dp > 1.6 || Math.abs(r.x - hz.x) > hz.r) continue;
          hz.done = true;
          r.shreddedUntil = t + TUNE.shredTime;
          r.v *= 0.3;
          r.drift = null;
          if (hz.owner !== r.slot) this.racer(hz.owner).hits += 1;
          r.hitBy += 1;
          this.emit({ type: 'shredded', slot: r.slot, racer: r, by: hz.owner, until: r.shreddedUntil });
          break;
        } else if (hz.kind === 'pins') {
          if (dp > 1.3 || Math.abs(r.x - hz.x) > hz.w / 2) continue;
          hz.done = true;
          r.v *= 0.9;
          if (hz.owner !== r.slot) this.racer(hz.owner).hits += 1;
          r.hitBy += 1;
          this.hit(r, { u: (this.rng() - 0.5) * 1.6, v: 0.7 + this.rng() * 0.3, size: 0.16, cause: 'pins', by: hz.owner });
          this.emit({ type: 'pinned', slot: r.slot, racer: r, by: hz.owner });
          break;
        } else if (hz.kind === 'glue') {
          if (dp > 1.8 || Math.abs(r.x - hz.x) > hz.r) continue;
          if (t >= r.gluedUntil) this.emit({ type: 'glued', slot: r.slot, racer: r, by: hz.owner });
          r.gluedUntil = t + 0.8;
        }
      }
    }
    // Moving course hazards: sorting arms and parcel trays bump on contact.
    for (const m of this.c.movers) {
      const mx = this.moverX(m);
      for (const r of this.racers) {
        if (r.finishedAt !== null || t < r.recoverUntil) continue;
        const s = this.c.wrap(r.p);
        if (Math.abs(s - m.s) > m.len / 2 + 1 || Math.abs(r.x - mx) > m.wide / 2 + 0.8) continue;
        if (t - (r.moverHitAt ?? -99) < 1) continue;
        r.moverHitAt = t;
        r.v *= 0.7;
        r.psi += (r.x >= mx ? 1 : -1) * 0.4;
        r.x += (r.x >= mx ? 1 : -1) * 1.2;
        this.hit(r, { u: r.x >= mx ? -1 : 1, v: 0.3, size: 0.12, cause: m.kind });
        this.emit({ type: 'mover', slot: r.slot, racer: r, mover: m.id });
      }
    }
    // A shredder resolves: strips flutter, then a comic refold and back on.
    for (const r of this.racers) {
      if (r.shreddedUntil > 0 && t >= r.shreddedUntil && !r.refolded) {
        r.refolded = true;
        r.v = Math.max(r.v, FORMS[r.form].top * 0.55);
        this.hit(r, { u: 0, v: 0.5, size: 0.2, cause: 'shredder' });
        r.lastHitAt = t;
        this.emit({ type: 'refolded', slot: r.slot, racer: r });
      }
      if (t < r.shreddedUntil) r.refolded = false;
    }
    this.hazards = this.hazards.filter((hz) => !hz.done);
  }

  moverX(m) {
    const phase = (this.t / m.period + m.phase) % 1;
    const k = 0.5 - 0.5 * Math.cos(phase * TAU);
    if (m.kind === 'tray') {
      const div = this.c.dividerAt(m.s);
      const half = this.c.halfWidthAt(m.s);
      if (div) {
        const lo = div.split.side > 0 ? div.hi + 1 : -half + 1;
        const hi = div.split.side > 0 ? half - 1 : div.lo - 1;
        return lo + (hi - lo) * k;
      }
    }
    return m.lo + (m.hi - m.lo) * k;
  }

  /* ── bots ───────────────────────────────────────────────────────────── */

  /**
   * Bots fly the racing line, pick a route per split, steer round hazards,
   * mash Break Free, and spend what they pick up. Ink shortens their lookahead.
   */
  bot(r, h) {
    const c = this.c;
    if (r.finishedAt !== null) {
      // Victory lap: cruise the safe line.
      return this.steerTo(r, c.lineAt(r.p + 30, 'safe'), 30, false);
    }
    const inked = this.t < r.inkUntil;
    const look = inked ? 12 : 26 + r.v * 0.45;
    const ahead = r.p + look;
    // Route choice per split, decided once per lap from skill.
    const div = c.dividerAt(ahead);
    let prefer = 'fast';
    for (const sp of c.splits) {
      const key = `${sp.id}:${Math.floor(r.p / this.L)}`;
      if (!(key in r.route)) r.route[key] = this.rng() < 0.35 + r.skill * 0.4 ? 'fast' : 'safe';
      const d = (sp.s0 - c.wrap(r.p) + this.L) % this.L;
      if (d < 90 || (div && div.split === sp)) prefer = r.route[key];
    }
    let want = c.lineAt(ahead, prefer);
    // Wobble a little so eight bots do not fly one line.
    want += Math.sin(this.t * 0.7 + r.index * 1.9) * (1.6 - r.skill);
    // Dodge visible hazards.
    for (const hz of this.hazards) {
      const d = hz.p - r.p;
      if (d < 0 || d > look + 10) continue;
      const half = hz.kind === 'pins' ? hz.w / 2 + 1.2 : hz.r + 1.4;
      if (Math.abs(hz.x - want) < half) want = hz.x + (want >= hz.x ? half : -half);
    }
    for (const m of c.movers) {
      const d = ((m.s - c.wrap(r.p)) + this.L) % this.L;
      if (d > 0 && d < 40) {
        const mx = this.moverX(m);
        if (Math.abs(mx - want) < m.wide) want = mx + (want >= mx ? m.wide : -m.wide);
      }
    }
    const hw = c.halfWidthAt(ahead);
    want = clamp(want, -hw + 1.5, hw - 1.5);
    const k = c.k_at(r.p + 12);
    const sharp = Math.abs(k) > 1 / 75 && r.v > FORMS[r.form].top * 0.7 && r.skill > 0.88;
    const ctl = this.steerTo(r, want, look, sharp && Math.sign(k) === Math.sign(want - r.x || k));
    this.botItems(r, h);
    return ctl;
  }

  steerTo(r, want, look, drift) {
    const c = this.c;
    const f = FORMS[r.form];
    const desired = Math.atan2(want - r.x, look);
    const k = c.k_at(r.p);
    const ff = (k * r.v) / f.yaw;
    const steer = clamp((desired - r.psi) * 2.4 + ff, -1, 1);
    return { steer, gas: true, brake: drift && Math.abs(steer) > 0.5 };
  }

  botItems(r) {
    const t = this.t;
    if (t < r.stapledUntil) {
      if (t >= r.mashNext) {
        r.mashNext = t + 0.22 + this.rng() * 0.25;
        this.pressItem(r.slot);
      }
      return;
    }
    if (!r.item || t - r.itemAt < 0.7) return;
    const kind = r.item.kind;
    const front = this.ahead(r, 55).filter((o) => Math.abs(o.x - r.x) < 3.5);
    const behind = this.racers.filter((o) => o !== r && o.finishedAt === null && r.p - o.p > 2 && r.p - o.p < 35);
    const held = t - r.holdSince;
    let use = false;
    switch (kind) {
      case 'stapler':
        if (front.length && t >= r.aimNext) { use = true; r.aimNext = t + 0.35; }
        break;
      case 'shredder': case 'pins': case 'glue':
        use = behind.length > 0 || held > 7;
        break;
      case 'scissors':
        use = this.racers.some((o) => o !== r && Math.abs(o.p - r.p) < TUNE.snipRange - 2 && Math.abs(o.x - r.x) < 4);
        break;
      case 'cardstock':
        use = this.racers.some((o) => o !== r && Math.abs(o.p - r.p) < 14);
        break;
      case 'tape': use = ripEffects(r.rips).total > 0.35 || held > 12; break;
      case 'fan': use = this.racers.some((o) => o !== r && r.p - o.p > 5 && r.p - o.p < 80); break;
      case 'duck': use = !this.duckBlocked(r); break;
      default: use = held > 1.2; // calc, refold, pen
    }
    if (use) this.pressItem(r.slot);
  }

  /* ── standings and results ──────────────────────────────────────────── */

  order() {
    return [...this.racers].sort((a, b) => {
      if (a.finishedAt !== null && b.finishedAt !== null) return a.finishedAt - b.finishedAt;
      if (a.finishedAt !== null) return -1;
      if (b.finishedAt !== null) return 1;
      return b.p - a.p;
    });
  }

  settle() {
    const humansLeft = this.racers.some((r) => r.human && r.finishedAt === null);
    if (this.overAt === null && this.firstFinishAt !== null) {
      if (!humansLeft) this.overAt = this.t + TUNE.finishGrace;
      else if (this.t - this.firstFinishAt > TUNE.timeout) this.overAt = this.t;
    }
    if (this.racers.every((r) => r.finishedAt !== null) && this.overAt === null) this.overAt = this.t + 2;
    if (this.overAt !== null && this.t >= this.overAt && this.state !== 'over') {
      // Anyone still on course is placed by distance.
      for (const r of this.order()) {
        if (r.finishedAt === null) r.place = ++this.finished;
      }
      this.state = 'over';
      this.emit({ type: 'over' });
    }
  }

  standings() {
    return this.order().map((r, i) => ({
      slot: r.slot,
      name: r.name,
      human: r.human,
      color: r.color,
      place: r.place ?? i + 1,
      lap: r.lap,
      finished: r.finishedAt !== null,
      time: r.finishedAt,
      progress: r.p,
      form: r.form,
      item: r.item?.kind || null,
    }));
  }

  /** The career line for one seat, shaped for `recordMatch('race', …)`. */
  summary(slot) {
    const table = this.standings();
    const me = table.find((r) => r.slot === slot) || table[0];
    const r = this.racer(me.slot);
    const place = me.place;
    return {
      result: place === 1 ? 'win' : 'loss',
      place,
      of: table.length,
      track: this.c.id,
      trackName: this.c.name,
      laps: this.laps,
      length: Math.round(this.L),
      score: Math.max(0, Math.round(Math.min(r.p, this.L * this.laps)) + (table.length - place + 1) * 500),
      items: r.used,
      knockouts: r.hits,
      hitBy: r.hitBy,
      eliminations: 0,
      hp: Math.max(1, 3 - Math.round(ripEffects(r.rips).total * 3)),
      duration: Math.round(this.t * 10) / 10,
      time: Math.round((r.finishedAt ?? this.t) * 10) / 10,
      topSpeed: Math.round(r.topSpeed * 3.6),
      beats: table.slice(place).map((o) => o.name).slice(0, 3),
      loses: table.slice(0, place - 1).map((o) => o.name).slice(-3),
      standings: table.map((o) => ({ name: o.name, place: o.place, human: o.human, finished: o.finished, color: o.color })),
    };
  }
}
