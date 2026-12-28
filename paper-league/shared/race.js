/**
 * Paper Grand Prix — four paper racers, one real circuit.
 *
 * The course is no longer an abstract sine wave: `shared/circuit.js` lays out a
 * closed loop with a start straight, a hairpin and a back section, and the
 * physics here drives along it. A lap has two legs — glider through the sky,
 * then boat across the harbour — each with its own speed, grip and camera feel. The paper folds between them instead of stopping.
 *
 * Pure simulation: no DOM, no canvas, no sockets, deterministic when given an
 * rng, so the whole race can be replayed in a test.
 *
 * Units: metres, seconds. `s` is distance around the lap, `x` is lateral offset
 * from the centre line (+ is right).
 */

import { CIRCUIT, LEGS, legAt, legIndexAt, legProgress } from './circuit.js';
import { deathQuip } from './quips.js';
import { RIVAL_NAMES } from './rivals.js';

export { RIVAL_NAMES };

export { LEGS, legAt, legIndexAt, legProgress };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export const RACE = {
  length: CIRCUIT.length, // metres a lap, measured from the spline
  laps: 2,
  halfWidth: 5.7,
  baseSpeed: 25,
  maxSpeed: 45,
  steer: 9.5,
  itemSpacing: 96,
  itemRadius: 2.4,
  burnTime: 2.6,
  stunTime: 1.3,
  ballTime: 4.2,
  flameTime: 1.7,
  jetTime: 2.4,
  countdown: 3,
  slots: 4,
  maxHp: 3,
  respawnTime: 3,
  legs: LEGS,
};

/**
 * How each surface drives. The kart is quick to turn and punished on the grass;
 * the glider carries speed but floats wide; the boat is heavy and leans into
 * the swell.
 */
export const DRIVE = {
  road: { base: 26, max: 46, accel: 2.8, brake: 4.6, grip: 1, lean: 1, lane: 1, offRoad: 11, drift: 1 },
  air: { base: 34, max: 58, accel: 1.8, brake: 3.1, grip: 0.78, lean: 0.55, lane: 1.65, offRoad: 0, drift: 0 },
  water: { base: 23, max: 36, accel: 1.7, brake: 3.4, grip: 0.76, lean: 0.85, lane: 1.3, offRoad: 9, drift: 1 },
};

/** A drift charge breaks into three mini-turbo tiers. */
export const DRIFT_TIERS = [0.35, 0.60, 0.80];
export function driftTierOf(charge) {
  if (charge >= DRIFT_TIERS[2]) return 3;
  if (charge >= DRIFT_TIERS[1]) return 2;
  if (charge >= DRIFT_TIERS[0]) return 1;
  return 0;
}

export const TRACKS = [
  {
    id: 'harbour',
    name: 'Harbour Crease',
    blurb: 'A seaside circuit: glide over the palms, splash down and sail the harbour home.',
    // Once per race the course folds into a new leg. The field stops, the
    // world is folded away like a sheet of card, and everyone crosses the
    // crease as a crane before the race resumes.
    bigFold: { at: 0.44, countdown: 3, fold: 1.4, flight: 4.2, resume: 0.9 },
    sky: ['#3fb2ff', '#a6e6ff', '#ffe9b0'],
    road: ['#736d8c', '#5f5a77'],
    edge: '#ff5a2e',
    terrain: '#5fc94f',
    accent: '#1f7fd0',
    sea: '#2f9fd4',
    sand: '#ffd76e',
    motif: 'harbour',
    scenery: {
      ridges: [
        { light: '#b9cfd8', edge: 'rgba(78,104,118,0.28)', snow: true },
        { light: '#8fb07e', edge: 'rgba(52,76,46,0.3)', pines: true, pine: '#4f7748' },
        { light: '#6f9a63', edge: 'rgba(42,62,36,0.34)', town: true },
      ],
      roof: '#c96f5a', wall: '#f7efdc', wall2: '#efe3c8', trim: 'rgba(53,63,80,0.55)',
      balloons: ['#e4572e', '#2f7fa8', '#c8556a'],
    },
  },
  {
    id: 'rainbow',
    name: 'Rainbow Crease',
    blurb: 'A creased rainbow, lit from underneath. Nothing grips.',
    sky: ['#ffd0ee', '#c9e2ff', '#fff3c4'],
    road: ['#fff3d8', '#f7e4b8'],
    edge: '#ff4d6d',
    terrain: '#9fe0b0',
    accent: '#8b5cf6',
    sea: '#5fc8e8',
    sand: '#ffe9a8',
    motif: 'rainbow',
    scenery: {
      ridges: [
        { light: '#dcd0ec', edge: 'rgba(120,100,150,0.28)', snow: true },
        { light: '#c2dccb', edge: 'rgba(90,120,100,0.3)', pines: true, pine: '#6f9a7f' },
        { light: '#b9d6c0', edge: 'rgba(70,100,80,0.3)', town: true },
      ],
      roof: '#c98fb0', wall: '#fbf3e8', wall2: '#f3e6da', trim: 'rgba(90,70,100,0.5)',
      balloons: ['#b48ce0', '#f0a8c0', '#8fc7e8'],
    },
  },
  {
    id: 'volcano',
    name: 'Paper Volcano',
    blurb: 'Folded magma, hot glue and very little margin.',
    bigFold: { at: 0.44, countdown: 3, fold: 1.4, flight: 4.2, resume: 0.9 },
    sky: ['#2a1a36', '#963c47', '#ff7a3d'],
    road: ['#5a4864', '#40344d'],
    edge: '#ff6b2e',
    terrain: '#7a3f45',
    accent: '#ffb03d',
    sea: '#c85a3a',
    sand: '#8a4a3a',
    motif: 'volcano',
    scenery: {
      ridges: [
        { light: '#6a414d', edge: 'rgba(22,12,18,0.5)', snow: false },
        { light: '#52333e', edge: 'rgba(22,12,18,0.55)' },
        { light: '#402632', edge: 'rgba(22,12,18,0.6)' },
      ],
      roof: '#f2813c', wall: '#5b3a3a', wall2: '#4a2f33', trim: 'rgba(255,180,120,0.4)',
      balloons: [],
    },
  },
  {
    id: 'candy',
    name: 'Candy Fold',
    blurb: 'Peppermint tarmac. Sticky corners, sweet exits.',
    sky: ['#ffc2e2', '#ffe4b8', '#fffbe8'],
    road: ['#ffffff', '#ffe0ec'],
    edge: '#ff3d78',
    terrain: '#ff9ec2',
    accent: '#3dc96b',
    sea: '#5fd0e8',
    sand: '#ffe2c2',
    motif: 'candy',
    scenery: {
      ridges: [
        { light: '#f2d6e2', edge: 'rgba(160,100,120,0.25)', snow: true },
        { light: '#e8b8c8', edge: 'rgba(150,80,100,0.3)', pines: true, pine: '#7fae8f' },
        { light: '#d8a8b8', edge: 'rgba(130,70,90,0.3)', town: true },
      ],
      roof: '#c8556a', wall: '#fffdf8', wall2: '#fbe9ee', trim: 'rgba(120,70,90,0.5)',
      balloons: ['#c8556a', '#8fc78f', '#f2a63f'],
    },
  },
];

export const ITEMS = {
  ball: { id: 'ball', label: 'Wrecking ball', icon: '◍', blurb: 'A weight on a chain. Swing it.' },
  flame: { id: 'flame', label: 'Flamethrower', icon: '▲', blurb: 'Paper burns beautifully.' },
  shredder: { id: 'shredder', label: 'Shredder', icon: '▤', blurb: 'Drop it and watch the confetti.' },
  jet: { id: 'jet', label: 'Jet fold', icon: '➤', blurb: 'A hard fold forward.' },
};

export const ITEM_ORDER = ['ball', 'flame', 'shredder', 'jet'];

/** The physics' bend. Same shape as the old sine, now measured from the loop. */
export function curveAt(s) {
  return CIRCUIT.curveAt(s);
}

const LANES = [-2.8, 2.8, -1.0, 1.0];

function makeRacer(player, i, rng) {
  return {
    slot: Number.isInteger(player.slot) ? player.slot : i,
    name: String(player.name || RIVAL_NAMES[i % RIVAL_NAMES.length]).slice(0, 32),
    avatar: player.avatar || null,
    human: Boolean(player.human),
    // A staggered grid, two columns, the player at the back: at the lights
    // every rival is in the camera instead of tucked under the bumper.
    s: i === 0 ? 0 : 4 + i * 5,
    gridS: i === 0 ? 0 : 4 + i * 5,
    x: LANES[i % 4],
    v: 0,
    lap: 1,
    leg: LEGS[0].id,
    item: null,
    itemAt: -99,
    itemRevealAt: -99,
    lapAt: 0,
    jetUntil: -99,
    ballUntil: -99,
    flameUntil: -99,
    burnUntil: -99,
    stunUntil: -99,
    smackAt: -99,
    burnTick: -99,
    padAt: -99,
    chain: 0,
    gateUntil: -99,
    // Three sheets of health. A weapon takes one; the last one is a death,
    // a quip and a short trip to the recycling bin.
    hp: RACE.maxHp,
    maxHp: RACE.maxHp,
    deadAt: null,
    respawnAt: null,
    invulnUntil: -99,
    deaths: 0,
    kills: 0,
    killTimes: [],
    bestMulti: 0,
    // Jump state: y is metres off the tarmac, air is how long it has been up.
    y: 0,
    vy: 0,
    air: 0,
    airMax: 0,
    jumpAt: -99,
    landAt: -99,
    drift: 0,
    driftTier: 0,
    driftAt: -99,
    draft: 0,
    draftAt: -99,
    finishedAt: null,
    place: null,
    boostAt: -99,
    ai: 0.86 + rng() * 0.18,
    aiBias: rng() * 2 - 1,
    aiNext: 1 + rng() * 2,
    hits: 0,
    burned: 0,
    used: 0,
    bobPhase: rng() * Math.PI * 2,
  };
}

export class RaceRun {
  constructor({ rng = Math.random, onEvent = () => {}, players = [], track = 'harbour', laps = RACE.laps, bigFold = false } = {}) {
    this.rng = rng;
    this.onEvent = onEvent;
    this.track = TRACKS.find((t) => t.id === track) || TRACKS[0];
    this.laps = Math.max(1, Math.min(3, laps));
    // The screen opts in; headless races and unit tests stay on the plain
    // three-leg simulation unless they ask for the cinematic.
    this.bigFold = bigFold && this.track.bigFold ? {
      ...this.track.bigFold,
      phase: 'idle',
      phaseAt: 0,
      lastCount: null,
      triggerS: RACE.length * this.laps * this.track.bigFold.at,
    } : null;
    this.racers = players.slice(0, RACE.slots).map((p, i) => makeRacer(p, i, rng));
    if (!this.racers.length) this.racers = [makeRacer({ human: true, name: 'You' }, 0, rng)];

    this.t = 0;
    this.countdown = RACE.countdown;
    this.state = 'countdown';
    this.input = new Map();
    this.hazards = [];
    this.nextHazard = 1;
    this.pads = [];
    for (let s = 170, i = 0; s < CIRCUIT.length * 0.5 - 40; s += 168, i += 1) {
      this.pads.push({ id: i + 1, s, x: i % 2 ? -2.4 : 2.4 });
    }
    this.finished = 0;
    this.overAt = null;
    this.lastLap = 0;
    this.goAt = null;

    // Small ramps, on the road leg only: a jump you can take flat out and
    // land without losing the line. Every fourth grid start gets a long
    // straight, so the spacing is kept generous.
    this.ramps = [];
    let rampId = 1;
    for (let rampS = 208; rampS < CIRCUIT.length - 60; rampS += 236) {
      if (legAt(rampS).id !== 'road') continue;
      this.ramps.push({ id: rampId++, s: rampS, x: (rampId % 2 ? -1.5 : 1.5) });
    }

    // One shared racing line. Each seat earns its own chain, including on
    // later laps. Keep the first target clear of the fold and the last clear
    // of the finish. The water targets sit between the channel markers.
    this.gates = [];
    for (let lap = 0; lap < this.laps; lap++) {
      for (const leg of LEGS) {
        const water = leg.id === 'water';
        const lanes = water ? [0, 2.6, -2.6, 0, -2.6, 2.6] : [-2.4, 0, 2.4, -2.4, 2.4, 0];
        for (let i = 0, s = leg.from + (water ? 72 : 86); s < leg.to - 40; i++, s += water ? 78 : 92) {
          this.gates.push({ s: lap * RACE.length + s, leg: leg.id,
            x: lanes[i % lanes.length] * (lap % 2 ? -1 : 1), radius: water ? 1.95 : 2.2 });
        }
      }
    }

    this.boxes = [];
    const perLap = Math.floor(RACE.length / RACE.itemSpacing);
    let id = 1;
    for (let lap = 0; lap < this.laps; lap += 1) {
      for (let i = 0; i < perLap; i += 1) {
        const s = lap * RACE.length + 120 + i * RACE.itemSpacing;
        this.boxes.push({
          id: id++,
          s,
          x: ((i % 3) - 1) * 3.2,
          leg: legAt(s).id,
          takenAt: -99,
        });
      }
    }
  }

  /* ── controls ──────────────────────────────────────────────────────────── */

  /** steer is -1..1 and persists until changed; the phone sends tilt ~60 Hz. */
  setSteer(slot, steer) {
    const entry = this.input.get(slot) || { steer: 0 };
    entry.steer = clamp(Number(steer) || 0, -1, 1);
    this.input.set(slot, entry);
  }

  /** A swing: a shove of speed, capped, plus a small shove out of a stun. */
  boost(slot) {
    if (this.state !== 'racing' || this.bigFoldFrozen()) return;
    const r = this.racer(slot);
    if (!r || r.finishedAt !== null || r.deadAt !== null) return;
    if (this.t - r.boostAt < 0.25) return;
    r.boostAt = this.t;
    const rocket = this.goAt !== null && this.t - this.goAt < 0.5;
    const cap = DRIVE[r.leg].max * (rocket ? 1.45 : 1.4);
    r.v = Math.min(cap, r.v + (rocket ? 9.5 : 5.5));
    this.onEvent({ type: rocket ? 'rocket' : 'boost', slot, racer: r });
  }

  useItem(slot) {
    if (this.state !== 'racing' || this.bigFoldFrozen()) return null;
    const r = this.racer(slot);
    if (!r || !r.item || r.finishedAt !== null || r.deadAt !== null) return null;
    const item = r.item;
    r.item = null;
    r.used += 1;
    // presentation reads these to play the activation burst
    r.usedAt = this.t;
    r.usedItem = item;

    if (item === 'ball') {
      r.ballUntil = this.t + RACE.ballTime;
    } else if (item === 'flame') {
      r.flameUntil = this.t + RACE.flameTime;
    } else if (item === 'jet') {
      r.jetUntil = this.t + RACE.jetTime;
      r.v = Math.min(DRIVE[r.leg].max * 1.5, r.v + 9);
    } else if (item === 'shredder') {
      this.hazards.push({
        id: this.nextHazard++,
        owner: r.slot,
        s: r.s - 3.5,
        x: r.x,
        until: this.t + 40,
      });
    }
    this.onEvent({ type: 'item', item, slot, racer: r });
    return item;
  }

  racer(slot) {
    return this.racers.find((r) => r.slot === slot) || null;
  }

  /* ── simulation ────────────────────────────────────────────────────────── */

  /** True while the field is held for the Big Fold cinematic. */
  bigFoldFrozen() {
    const phase = this.bigFold?.phase;
    return phase === 'fold' || phase === 'flight' || phase === 'resume';
  }

  /**
   * The Big Fold is a short, deterministic interlude: a countdown starts as
   * the leader reaches the crease, the field freezes while the renderer folds
   * the old view away, then four cranes cross the new sheet. Positions are not
   * touched, so the race resumes exactly where it stopped.
   */
  stepBigFold() {
    const bf = this.bigFold;
    if (!bf) return;
    const countdown = Number(bf.countdown) || 3;
    const phaseAge = this.t - bf.phaseAt;

    if (bf.phase === 'idle') {
      if (this.state !== 'racing') return;
      const leader = Math.max(...this.racers.map((r) => r.s - r.gridS));
      if (leader < bf.triggerS) return;
      bf.phase = 'countdown';
      bf.phaseAt = this.t;
      bf.lastCount = countdown;
      this.onEvent({ type: 'bigfold', phase: 'countdown', value: countdown, total: countdown });
      return;
    }

    if (bf.phase === 'countdown') {
      const left = countdown - phaseAge;
      const value = Math.max(0, Math.ceil(left));
      if (value !== bf.lastCount && value > 0) {
        bf.lastCount = value;
        this.onEvent({ type: 'bigfold', phase: 'countdown', value, total: countdown });
      }
      if (left > 0) return;
      bf.phase = 'fold';
      bf.phaseAt = this.t;
      this.onEvent({ type: 'bigfold', phase: 'fold', duration: bf.fold, track: this.track.id });
      return;
    }

    if (bf.phase === 'fold' && phaseAge >= (Number(bf.fold) || 1.4)) {
      bf.phase = 'flight';
      bf.phaseAt = this.t;
      this.onEvent({ type: 'bigfold', phase: 'flight', duration: bf.flight });
      return;
    }

    if (bf.phase === 'flight' && phaseAge >= (Number(bf.flight) || 4.2)) {
      bf.phase = 'resume';
      bf.phaseAt = this.t;
      this.onEvent({ type: 'bigfold', phase: 'resume', duration: bf.resume });
      return;
    }

    if (bf.phase === 'resume' && phaseAge >= (Number(bf.resume) || 0.9)) {
      bf.phase = 'done';
      bf.phaseAt = this.t;
      this.onEvent({ type: 'bigfold', phase: 'done' });
    }
  }

  step(dt) {
    const step = clamp(dt, 0, 1 / 30);
    this.t += step;

    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdown);
      this.countdown -= step;
      const after = Math.ceil(this.countdown);
      if (after !== before && after >= 0) this.onEvent({ type: 'count', value: after });
      if (this.countdown > 0) return;
      this.state = 'racing';
      this.goAt = this.t;
      for (const r of this.racers) r.lapAt = this.t;
      this.onEvent({ type: 'go' });
    }
    if (this.state === 'over') return;

    this.stepBigFold();
    if (this.bigFoldFrozen()) return;

    for (const r of this.racers) {
      if (r.finishedAt !== null) continue;
      if (r.deadAt !== null) {
        if (this.t < r.respawnAt) continue;
        this.respawn(r);
      }

      const leg = legAt(r.s);
      if (r.leg !== leg.id) {
        r.leg = leg.id;
        r.drift = 0;
        r.driftTier = 0;
        r.draft = 0;
        this.onEvent({ type: 'leg', leg: leg.id, slot: r.slot, racer: r });
      }
      const drive = DRIVE[leg.id];

      let steer = this.input.get(r.slot)?.steer ?? 0;
      if (!r.human) steer = this.botSteer(r, step);
      // Steer is a simulation fact, not a draw-time argument. The body roll
      // reads it in the loop so a rival drawn from another seat cannot
      // overwrite it with the sprite's default zero.
      r.steer = steer;

      // Slipstream: sit in a rival's wake for a moment and the sheet gets a
      // small tow. It is a tow, not a boost, and it only works on the same
      // surface — you cannot draft a boat from the sky.
      let inWake = false;
      if (r.v > 18) {
        for (const o of this.racers) {
          if (o === r || o.finishedAt !== null || o.leg !== leg.id) continue;
          const ds = o.s - r.s;
          if (ds > 0.8 && ds < 7.5 && Math.abs(o.x - r.x) < 1.7) { inWake = true; break; }
        }
      }
      const draftWas = r.draft || 0;
      r.draft = clamp(draftWas + (inWake ? step * 1.5 : -step * 2.2), 0, 1);
      if (r.draft > 0.55 && draftWas <= 0.55 && this.t - (r.draftAt || -99) > 2.4) {
        r.draftAt = this.t;
        this.onEvent({ type: 'draft', slot: r.slot, racer: r });
      }

      let target = drive.base + Math.min(7, r.lap * 1.6);
      if (!r.human) target *= r.ai;
      if (r.s < 70 && r.lap === 1) target *= lerp(0.4, 1, r.s / 70);
      // The tow goes on before the penalties and before the boost cap. Order
      // matters: a draft must never slow a boosting kart or lift a burned or
      // off-road one out of its penalty.
      if (r.draft > 0.25) target = Math.min(drive.max * 1.12, target + 2.4 * r.draft);
      if (this.t < r.gateUntil) target = Math.max(target, drive.max * 1.12);
      if (this.t < r.jetUntil) target = Math.max(target, drive.max * 1.16);
      if (this.t - (r.boostAt || -99) < 0.9) target = Math.max(target, drive.max * 1.18);
      if (this.t < r.burnUntil) target *= 0.5;
      if (this.t < r.ballUntil) target *= 0.94;
      if (this.t < r.stunUntil) target = Math.min(target, 2.5);
      if (drive.offRoad && Math.abs(r.x) > RACE.halfWidth - 0.35) target = Math.min(target, drive.offRoad);

      // Drift: hold a hard lock through a corner and the tyres load up. Let go
      // on the exit and the paper snaps straight with a mini-turbo behind it.
      const wasDrift = r.drift || 0;
      const onLine = Math.abs(r.x) <= RACE.halfWidth - 0.35;
      const locking = drive.drift > 0 && onLine && Math.abs(steer) > 0.55 && r.v > 19 && this.t > r.stunUntil;
      r.drift = clamp(wasDrift + (locking ? step * 1.35 : -step * 2.4), 0, 1);
      r.driftTier = locking ? driftTierOf(r.drift) : 0;
      if (!locking && onLine && this.t > r.stunUntil && wasDrift >= DRIFT_TIERS[0]
          && Math.abs(steer) < 0.35 && this.t - r.boostAt > 0.4) {
        // Three tiers: a short scrub pays a small shove, a full lock pays a
        // long one. The tier is what the sparks and the HUD read.
        const tier = driftTierOf(wasDrift);
        r.v = Math.min(drive.max * (1.2 + tier * 0.04), r.v + 3.2 + tier * 1.35);
        r.boostAt = this.t;
        r.driftAt = this.t;
        r.drift = 0;
        r.driftTier = 0;
        this.onEvent({ type: 'drift', racer: r, slot: r.slot, power: wasDrift, tier });
      }

      r.v = lerp(r.v, target, clamp(step * (target > r.v ? drive.accel : drive.brake), 0, 1));
      const prevS = r.s;
      const prevX = r.x;
      r.s += r.v * step;

      // Steering authority fades at a crawl so a stunned kart cannot spin.
      const authority = clamp(r.v / 26, 0.3, 1.4) * drive.grip;
      // A drift is a slide: the tyres give up some lateral bite, which is what
      // lets a player hold the lock long enough to reach the top tier.
      r.x += steer * RACE.steer * step * authority * (1 - r.drift * 0.45);
      // A corner pushes you wide, but never harder than a full lean can
      // correct — otherwise the whole grid ends up in the hedge.
      r.x += curveAt(r.s) * r.v * step * 0.16 * drive.lean;
      const limit = RACE.halfWidth * drive.lane + 2.2;
      r.x = clamp(r.x, -limit, limit);

      // Interpolate across the gate plane so a fast diagonal crossing
      // gives the same result as a slow one. Missing costs only the chain.
      const gate = this.nextGate(prevS);
      if (gate && gate.s <= r.s) {
        const x = lerp(prevX, r.x, (gate.s - prevS) / (r.s - prevS));
        const hit = Math.abs(x - gate.x) <= gate.radius && this.t >= r.stunUntil;
        r.chain = hit ? r.chain + 1 : 0;
        const turbo = hit && r.chain % 3 === 0;
        if (hit && this.t >= r.burnUntil) {
          r.v = Math.max(r.v, Math.min(drive.max * 1.22, r.v + (turbo ? 9 : 3.5)));
          if (turbo) r.gateUntil = this.t + 1.25;
        }
        this.onEvent({ type: 'gate', slot: r.slot, racer: r, hit, turbo, chain: r.chain });
      }

      // Ramps. A ramp is taken automatically at racing speed: the on-screen
      // fold is the reward, not a button check.
      if (leg.id === 'road' && r.y <= 0.0001) {
        for (const ramp of this.ramps) {
          if (prevS < ramp.s && r.s >= ramp.s && Math.abs(r.x - ramp.x) < 2.9 && this.t - r.jumpAt > 1) {
            r.jumpAt = this.t;
            r.vy = 8.4 + Math.min(2.6, r.v * 0.055);
            r.air = 0.0001;
            r.v = Math.min(drive.max * 1.12, r.v + 1.4);
            this.onEvent({ type: 'jump', slot: r.slot, racer: r, ramp });
            break;
          }
        }
      }
      if (r.y > 0 || r.vy !== 0) {
        r.vy -= 26 * step;
        r.y += r.vy * step;
        r.air += step;
        if (r.y <= 0) {
          r.y = 0;
          r.vy = 0;
          r.airMax = Math.max(r.airMax, r.air);
          const air = r.air;
          r.air = 0;
          r.landAt = this.t;
          r.v = Math.min(drive.max * 1.18, r.v + 0.9);
          this.onEvent({ type: 'land', slot: r.slot, racer: r, air });
        }
      }

      // Boost pads are painted on the tarmac, not on the sky or the sea.
      if (leg.id === 'road') {
        for (const pad of this.pads) {
          if (prevS < pad.s && r.s >= pad.s && Math.abs(r.x - pad.x) < 2.7 && this.t - r.padAt > 1) {
            r.padAt = this.t;
            r.v = Math.min(drive.max * 1.35, r.v + 7);
            this.onEvent({ type: 'pad', slot: r.slot, racer: r });
            break;
          }
        }
      }

      // Each racer's lap is measured from their own grid slot, so the front
      // row's head start does not shorten the race it has to drive.
      const lap = Math.min(this.laps, Math.floor((r.s - r.gridS) / RACE.length) + 1);
      if (lap > r.lap) {
        r.lap = lap;
        r.lapAt = this.t;
        this.onEvent({ type: 'lap', slot: r.slot, lap });
      }

      if (r.s - r.gridS >= RACE.length * this.laps && r.finishedAt === null) {
        r.finishedAt = this.t;
        r.place = ++this.finished;
        this.onEvent({ type: 'finish', slot: r.slot, place: r.place, racer: r });
        // The clock runs from the last human home, not from the winner: a
        // player finishing 4th still gets a result. Headless races start it
        // when first place comes home.
        if (this.overAt === null && !this.racers.some((o) => o.human && o.finishedAt === null)) {
          this.overAt = this.t + 6;
        }
      }
    }

    this.pickups();
    this.weapons();
    this.hazardsStep();

    for (const r of this.racers) {
      if (!r.human) this.botItems(r);
    }

    // Both ways a race can finish — the grace timer after the winner, or the
    // whole field coming home — have to tell the renderer, or the mode keeps
    // driving forever with no result card.
    if (this.state !== 'over' && this.overAt !== null && this.t >= this.overAt) {
      this.state = 'over';
      this.onEvent({ type: 'over' });
    }
    if (this.state !== 'over' && this.racers.every((r) => r.finishedAt !== null)) {
      this.state = 'over';
      this.onEvent({ type: 'over' });
    }
  }

  /** Take one sheet of health; the last one calls `eliminate`. */
  damage(target, owner, cause) {
    if (!target || target.finishedAt !== null || target.deadAt !== null) return false;
    if (this.t < target.invulnUntil) return false;
    target.hp = Math.max(0, (target.hp ?? RACE.maxHp) - 1);
    this.onEvent({
      type: 'damage', cause, victim: target.slot, slot: owner?.slot ?? null,
      hp: target.hp, racer: target,
    });
    if (target.hp <= 0) this.eliminate(target, owner, cause);
    return true;
  }

  /** A dead racer is out for a moment, then folds back onto the circuit. */
  eliminate(target, owner, cause) {
    if (target.deadAt !== null) return;
    target.deadAt = this.t;
    target.respawnAt = this.t + RACE.respawnTime;
    target.hp = 0;
    target.v = 0;
    target.item = null;
    target.ballUntil = -99;
    target.flameUntil = -99;
    target.jetUntil = -99;
    target.boostAt = -99;
    target.chain = 0;
    target.gateUntil = -99;
    target.draft = 0;
    target.drift = 0;
    target.driftTier = 0;
    target.stunUntil = this.t + RACE.respawnTime;
    target.burnUntil = -99;
    target.deaths += 1;

    if (owner && owner !== target) {
      owner.kills += 1;
      owner.killTimes = [...(owner.killTimes || []), this.t].filter((at) => this.t - at <= 5);
      owner.bestMulti = Math.max(owner.bestMulti || 0, owner.killTimes.length);
    }
    const multi = owner && owner !== target ? owner.killTimes.length : 0;
    this.onEvent({
      type: 'death', victim: target.slot, slot: owner?.slot ?? null, cause, multi,
      quip: deathQuip(this.rng), racer: target,
    });
  }

  /** Back on the road with a fresh sheet and a short grace period. */
  respawn(r) {
    r.deadAt = null;
    r.respawnAt = null;
    r.hp = r.maxHp;
    r.v = 0;
    r.stunUntil = this.t + 0.45;
    r.invulnUntil = this.t + 2.2;
    r.burnUntil = -99;
    r.ballUntil = -99;
    r.flameUntil = -99;
    r.jetUntil = -99;
    r.boostAt = -99;
    r.draft = 0;
    r.drift = 0;
    r.driftTier = 0;
    r.s = Math.max(r.gridS, r.s - 18);
    r.x = LANES[r.slot % LANES.length];
    r.y = 0;
    r.vy = 0;
    r.air = 0;
    this.onEvent({ type: 'respawn', slot: r.slot, racer: r });
  }

  /** Bots aim for the racing line, dodge shredders, and drift a little. */
  botSteer(r, step) {
    let want = r.aiBias * 1.6 - r.x * 0.16;
    for (const h of this.hazards) {
      const ds = h.s - r.s;
      if (ds > 0 && ds < 22 && Math.abs(h.x - r.x) < 2.6) want = (r.x > h.x ? 1 : -1) * 1.2;
    }
    const power = this.t < r.burnUntil || this.t < r.stunUntil ? 0.25 : 1;
    r.aiNext -= step;
    if (r.aiNext <= 0) {
      r.aiNext = 1.6 + this.rng() * 2.6;
      r.aiBias = this.rng() * 2 - 1;
    }
    // Feed-forward: counter the corner before it has pushed us out, then trim
    // toward the line. Without the first term the bots surf the grass.
    const drive = DRIVE[legAt(r.s).id];
    const counter = -curveAt(r.s) * (r.v * 0.16 * drive.lean) / (RACE.steer * drive.grip);
    return clamp((want - r.x) * 0.55 + counter * 1.4, -1, 1) * power;
  }

  nextGate(s) {
    return this.gates.find(gate => gate.s > s);
  }

  pickups() {
    for (const r of this.racers) {
      if (r.finishedAt !== null || r.deadAt !== null || r.item) continue;
      for (const box of this.boxes) {
        if (this.t - box.takenAt < 9) continue;
        if (Math.abs(box.s - r.s) > 2.8) continue;
        if (Math.abs(box.x - r.x) > RACE.itemRadius) continue;
        box.takenAt = this.t;
        // Position-weighted, the way a kart racer is supposed to feel: the
        // back of the field sees boosts, the leader sees things to defend with.
        const mine = r.s - r.gridS;
        const behind = this.racers.filter((o) => o !== r && o.finishedAt === null && o.s - o.gridS > mine).length;
        const pool = behind >= 2
          ? ['jet', 'jet', 'flame', 'ball', 'shredder']
          : behind === 1
            ? ['jet', 'flame', 'ball', 'shredder']
            : ['ball', 'shredder', 'flame', 'jet'];
        r.item = pool[Math.floor(this.rng() * pool.length)];
        r.itemAt = this.t;
        // The slot spins before it settles: the item is decided here, but the
        // HUD hides it for a moment so a box feels like a box, not a switch.
        r.itemRevealAt = this.t + 0.55;
        this.onEvent({ type: 'box', slot: r.slot, item: r.item, racer: r });
        break;
      }
    }
  }

  /** Wrecking balls, flame cones and the resulting burnt paper. */
  weapons() {
    for (const owner of this.racers) {
      if (owner.finishedAt !== null || owner.deadAt !== null) continue;
      if (this.t < owner.ballUntil) {
        const swing = Math.sin(this.t * 7.2) * 2.8;
        const bx = owner.x + swing;
        const bs = owner.s + 1.2;
        for (const other of this.racers) {
          if (other === owner || other.finishedAt !== null || other.deadAt !== null || this.t - other.smackAt < 0.7) continue;
          if (Math.abs(other.s - bs) > 3.4) continue;
          if (Math.abs(other.x - bx) > 1.9) continue;
          other.smackAt = this.t;
          other.stunUntil = this.t + 0.9;
          other.v *= 0.55;
          other.x += other.x >= owner.x ? 2.4 : -2.4;
          owner.hits += 1;
          this.onEvent({ type: 'smack', slot: owner.slot, victim: other.slot, racer: other });
          this.damage(other, owner, 'smack');
        }
      }

      if (this.t < owner.flameUntil) {
        for (const other of this.racers) {
          if (other === owner || other.finishedAt !== null || other.deadAt !== null) continue;
          const ds = other.s - owner.s;
          if (ds < -0.6 || ds > 12) continue;
          if (Math.abs(other.x - owner.x) > 2.1 + ds * 0.16) continue;
          if (this.t < other.burnUntil + 0.2) continue;
          other.burnUntil = this.t + RACE.burnTime;
          owner.burned += 1;
          this.onEvent({ type: 'burn', slot: owner.slot, victim: other.slot, racer: other });
          this.damage(other, owner, 'burn');
        }
      }
    }
    this.hazards = this.hazards.filter((h) => h.until > this.t);
  }

  hazardsStep() {
    for (const h of this.hazards) {
      if (h.hit) continue;
      for (const r of this.racers) {
        if (r.slot === h.owner || r.finishedAt !== null || r.deadAt !== null) continue;
        if (this.t < r.stunUntil) continue;
        if (Math.abs(r.s - h.s) > 1.7) continue;
        if (Math.abs(r.x - h.x) > 2.2) continue;
        h.hit = true;
        r.stunUntil = this.t + RACE.stunTime;
        r.v *= 0.2;
        r.shredAt = this.t;
        this.onEvent({ type: 'shred', slot: h.owner, victim: r.slot, racer: r });
        this.damage(r, this.racer(h.owner), 'shred');
        break;
      }
    }
    this.hazards = this.hazards.filter((h) => !h.hit);
  }

  /** Bots spend what they pick up, so the screen is never a quiet place. */
  botItems(r) {
    if (!r.item || r.finishedAt !== null || r.deadAt !== null) return;
    const ahead = this.racers.some(
      (o) => o !== r && o.finishedAt === null && o.s > r.s && o.s - r.s < 14 && Math.abs(o.x - r.x) < 4,
    );
    if (ahead || (r.item === 'jet' && r.lap === this.laps) || this.rng() < 0.002) {
      this.useItem(r.slot);
    }
  }

  /* ── results ───────────────────────────────────────────────────────────── */

  standings() {
    return [...this.racers]
      .sort((a, b) => {
        if (a.finishedAt !== null && b.finishedAt !== null) return a.finishedAt - b.finishedAt;
        if (a.finishedAt !== null) return -1;
        if (b.finishedAt !== null) return 1;
        // Equal distance driven is the grid itself: the front row leads until
        // the field has actually moved, so nobody starts the race "1st" from
        // the back of the grid.
        return ((b.s - b.gridS) - (a.s - a.gridS)) || (b.gridS - a.gridS);
      })
      .map((r, i) => ({
        slot: r.slot,
        name: r.name,
        avatar: r.avatar,
        human: r.human,
        lap: Math.min(this.laps, r.lap),
        progress: r.s,
        place: i + 1,
        finished: r.finishedAt !== null,
        v: r.v,
        y: r.y,
        air: r.air,
        leg: r.leg,
        item: r.item,
        hp: r.hp,
        dead: r.deadAt !== null,
      }));
  }

  /** The result card for one racer, shaped for the career store. */
  summary(slot) {
    const order = this.standings();
    const me = order.find((r) => r.slot === slot) || order[0];
    const racer = this.racer(me.slot);
    const place = me.place;
    const ahead = order.slice(0, place - 1).map((r) => r.name);
    const behind = order.slice(place).map((r) => r.name);
    return {
      result: place === 1 ? 'win' : 'loss',
      place,
      of: order.length,
      track: this.track.id,
      trackName: this.track.name,
      laps: this.laps,
      length: Math.round(RACE.length),
      score: Math.max(0, Math.round(racer.s) + (order.length - place + 1) * 500),
      knockouts: racer.hits,
      burned: racer.burned,
      items: racer.used,
      hp: racer.hp,
      eliminations: racer.kills,
      bestMulti: racer.bestMulti,
      deaths: racer.deaths,
      duration: Math.round(this.t * 10) / 10,
      time: Math.round((racer.finishedAt ?? this.t) * 10) / 10,
      beats: behind.slice(0, 3),
      loses: ahead.slice(0, 3),
      standings: order.map((r) => ({ name: r.name, place: r.place, human: r.human, finished: r.finished })),
    };
  }
}
