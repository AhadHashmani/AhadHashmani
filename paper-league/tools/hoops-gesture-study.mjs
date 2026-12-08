#!/usr/bin/env node
/**
 * A synthetic gesture study for Paper Hoops.
 *
 * Feeds generated phone traces through the real motion reader
 * (shared/hoops-motion.js) and the real rules (shared/hoops.js), the same
 * `session.input()` hand-off the screen uses, and counts what a player would
 * feel: missed grabs, unintended releases, duplicate shots, and how long a
 * beginner takes to put points on the board in Easy and in Hard.
 *
 * The traces are a model, not a recording: 60 Hz packets with timestamp
 * jitter, network drops/duplicates/reordering, sensor noise and tremor. A
 * flick, a raise and a dip all move the pitch, and the rotation rate is the
 * derivative of that pitch, so a fast raise really does look like a turn.
 * Gravity is in the accelerometer magnitude, so a horizontal push barely
 * registers and a vertical bump dominates, as on a real phone.
 *
 *   node tools/hoops-gesture-study.mjs            full study (about 10 s)
 *   node tools/hoops-gesture-study.mjs --quick    small sample
 *
 * No physical phone was used. Real devices differ in sample rate, axis
 * conventions and filtering; treat the numbers as a regression baseline.
 */
import { pathToFileURL } from 'node:url';
import { HoopsMotion, HOOPS_MOTION } from '../shared/hoops-motion.js';
import { HoopsSession, HOOPS } from '../shared/hoops.js';

const GRAVITY = 9.81;
const GRIP = { beta: 60, gamma: 4 };
/** The renderer settles a flight this long after its solver duration. */
const SETTLE_AFTER = 0.34;

/* ── small deterministic helpers ─────────────────────────────────────── */

export function rng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
const uni = (r, a, b) => a + (b - a) * r();
const gauss = (r) => {
  const u = Math.max(1e-9, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
};
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const bump = (t, at, dur) => (t < at || t > at + dur ? 0 : Math.sin(((t - at) / dur) * Math.PI));
const ramp = (t, at, dur) => smooth((t - at) / dur);

/* ── the hand: a sum of shaped segments over a still grip ───────────── */

/**
 * A movement is a list of pitch/roll ramps and accelerometer bumps on a
 * timeline (ms). `pose(t)` returns the absolute pitch/roll and the linear
 * acceleration at that instant; rotation rate is taken from the pitch/roll.
 */
export class Hand {
  constructor(r, { tremor = 0.35 } = {}) {
    this.r = r;
    this.ramps = []; // { at, dur, beta, gamma }
    this.base = { beta: GRIP.beta, gamma: GRIP.gamma };
    this.bumps = []; // { at, dur, z, x }
    this.tremor = tremor;
    this.tremorHz = uni(r, 8, 11);
    this.tremorPhase = uni(r, 0, 6.28);
  }

  turn(at, dur, beta = 0, gamma = 0) {
    this.ramps.push({ at, dur: Math.max(1, dur), beta, gamma });
  }

  push(at, dur, z = 0, x = 0) {
    this.bumps.push({ at, dur: Math.max(1, dur), z, x });
  }

  angles(t) {
    let { beta, gamma } = this.base;
    for (const ramp_ of this.ramps) {
      const k = ramp(t, ramp_.at, ramp_.dur);
      beta += ramp_.beta * k;
      gamma += ramp_.gamma * k;
    }
    const wob = Math.sin((t / 1000) * this.tremorHz * 2 * Math.PI + this.tremorPhase) * this.tremor;
    return { beta: beta + wob, gamma: gamma + wob * 0.6 };
  }

  linear(t) {
    let z = 0;
    let x = 0;
    for (const b of this.bumps) {
      const k = bump(t, b.at, b.dur);
      z += b.z * k;
      x += b.x * k;
    }
    return { z, x };
  }

  /** Clear segments that ended long ago, so long rounds stay fast. */
  prune(t) {
    // Fold finished ramps into the base so the absolute angles stay right.
    this.ramps = this.ramps.filter((s) => {
      if (s.at + s.dur > t - 50) return true;
      this.base.beta += s.beta;
      this.base.gamma += s.gamma;
      return false;
    });
    this.bumps = this.bumps.filter((b) => b.at + b.dur > t - 50);
  }
}

/** One phone: samples the hand at ~60 Hz with jitter, noise and a lossy link. */
class Phone {
  constructor(r, hand, { dropRate = 0.03, dupRate = 0.02, swapRate = 0.01, gyro = true } = {}) {
    this.r = r;
    this.hand = hand;
    this.dropRate = dropRate;
    this.dupRate = dupRate;
    this.swapRate = swapRate;
    this.gyro = gyro;
    this.t = 0;
    this.prev = null;
    this.held = null;
  }

  /** Packets produced over [t, t + 16.7 ms), already shuffled by the network. */
  step() {
    const r = this.r;
    const dt = 16.7 + gauss(r) * 2.2;
    this.t += Math.max(8, dt);
    const t = this.t;
    const a = this.hand.angles(t);
    const lin = this.hand.linear(t);
    const beta = a.beta + gauss(r) * 0.5;
    const gamma = a.gamma + gauss(r) * 0.5;
    let rx = 0;
    let ry = 0;
    if (this.prev) {
      const h = (t - this.prev.t) / 1000;
      rx = (a.beta - this.prev.beta) / h;
      ry = (a.gamma - this.prev.gamma) / h;
    }
    this.prev = { t, beta: a.beta, gamma: a.gamma };
    const packet = {
      t: Math.round(t * 10) / 10,
      beta,
      gamma,
      a: { x: lin.x + gauss(r) * 0.2, y: gauss(r) * 0.2, z: GRAVITY + lin.z + gauss(r) * 0.2 },
      r: this.gyro ? { x: rx + gauss(r) * 5, y: ry + gauss(r) * 5, z: gauss(r) * 5 } : { x: 0, y: 0, z: 0 },
      hasGravity: true,
    };
    const out = [];
    if (r() < this.dropRate) return out;
    if (this.held && r() >= this.swapRate) {
      out.push(this.held);
      this.held = null;
    }
    if (r() < this.swapRate && !this.held) {
      // Reordered: this one lands after the next packet.
      this.held = packet;
      return out;
    }
    out.push(packet);
    if (r() < this.dupRate) out.push({ ...packet });
    return out;
  }
}

/* ── players ─────────────────────────────────────────────────────────── */

/**
 * A player's habits. Beginners vary more, dip shallower, sometimes forget the
 * bump, and start out snapping early; feedback moves their timing.
 */
export function makePlayer(r, level = 'beginner') {
  const beginner = level === 'beginner';
  return {
    level,
    dip: () => (beginner ? uni(r, 13, 40) : uni(r, 22, 38)),
    dipMs: () => uni(r, 130, beginner ? 300 : 220),
    dipJolt: () => (beginner ? uni(r, 3.2, 9) : uni(r, 5, 9)),
    holdMs: () => uni(r, beginner ? 50 : 40, beginner ? 260 : 120),
    raiseMs: () => uni(r, 160, beginner ? 340 : 260),
    raiseJolt: () => uni(r, beginner ? 1.5 : 2.5, 6),
    raiseOver: () => uni(r, 0, beginner ? 16 : 10),
    flickDeg: () => uni(r, beginner ? 18 : 28, 48),
    flickMs: () => uni(r, 60, beginner ? 150 : 110),
    cockBack: () => r() < (beginner ? 0.45 : 0.3),
    rebound: () => uni(r, 0.25, 0.65),
    // ms from the start of the raise to the flick: learned from feedback
    aim: beginner ? uni(r, 330, 520) : uni(r, 430, 500),
    spread: beginner ? 120 : 45,
    learn: beginner ? 0.35 : 0.2,
    react: () => uni(r, beginner ? 0.35 : 0.2, beginner ? 0.9 : 0.45),
  };
}

/* ── the rig: reader + rules, wired exactly like the screen ─────────── */

class Rig {
  constructor({ mode, seed, practice = false, phone = {} }) {
    this.r = rng(seed);
    this.mode = mode;
    this.hand = new Hand(this.r);
    this.phone = new Phone(this.r, this.hand, phone);
    this.motion = new HoopsMotion({ mode });
    this.events = [];
    this.session = new HoopsSession({
      players: [{ slot: 0, name: 'Study' }],
      difficulty: mode,
      rng: this.r,
      practice,
      onEvent: (e) => {
        this.events.push(e);
        if ((e.type === 'go' || e.type === 'start') && this.goAt == null) this.goAt = this.now;
      },
    });
    this.flights = [];
    this.now = 0; // host ms
    this.log = { grabs: [], lifts: [], shots: [], rejects: [], resets: 0 };
    this.lastT = -Infinity;
    this.goAt = null;
  }

  start(practice = false) {
    this.session.start({ practice });
    // Calibration: hold still for the grip window.
    while (!this.motion.calibrated) {
      for (const p of this.phone.step()) this.motion.addCalibrationSample(p);
      this.tick();
    }
  }

  /** Advance one phone frame: deliver packets, run the host clock, settle. */
  tick() {
    const dt = 16.7 / 1000;
    this.now += 16.7;
    if (this.session.state === 'running') this.session.update(dt);
    for (const f of this.flights) {
      if (!f.settled && this.now >= f.settleAt) {
        f.settled = true;
        this.session.settle(f.id);
      }
    }
  }

  frame() {
    const packets = this.phone.step();
    for (const p of packets) {
      if (p.t <= this.lastT - 500) continue;
      if (p.t <= this.lastT) continue; // the screen's stale/duplicate guard
      this.lastT = p.t;
      const reading = this.motion.update(p, this.now);
      if (!reading) continue;
      const result = this.session.input(0, reading, { clockLeft: this.session.timeLeft });
      if (!result) continue;
      const at = this.phone.t;
      if (result.type === 'grab') this.log.grabs.push(at);
      else if (result.type === 'lift') this.log.lifts.push(at);
      else if (result.type === 'shot') {
        const e = result.event;
        this.log.shots.push({ at, host: this.now, made: e.shot.made, timing: e.timing, points: e.points, practice: e.practice, land: (e.shot.duration + SETTLE_AFTER) * 1000 });
        this.flights.push({ id: e.id, settleAt: this.now + (e.shot.duration + SETTLE_AFTER) * 1000, settled: false });
      } else if (result.type === 'reject') {
        this.log.rejects.push(at);
        this.motion.reset();
      } else if (result.type === 'lower') this.log.resets += 1;
    }
    this.tick();
  }

  /** Run until the phone clock passes `t` (ms). */
  until(t) {
    while (this.phone.t < t) {
      this.frame();
      if (this.hand.ramps.length > 40) this.hand.prune(this.phone.t);
    }
  }
}

/* ── gestures ────────────────────────────────────────────────────────── */

/**
 * Script one shot starting at phone time `t0`. Returns the intended beats:
 * `flickAt` is when the player means to release; everything before it is
 * the approach. The hand ends back at the grip.
 */
export function scriptShot(hand, player, mode, t0, r) {
  let t = t0;
  const beats = { start: t0, dipEnd: null, raiseAt: null, flickAt: null, end: null };
  if (mode === 'hard') {
    const dip = player.dip();
    const dipMs = player.dipMs();
    const side = uni(r, -6, 14);
    hand.turn(t, dipMs, -dip, side);
    // A dip is a push to start it and a stop at the bottom; the stop is the
    // smaller of the two and lands as the angle peaks.
    const jolt = player.dipJolt();
    const sign = r() < 0.5 ? 1 : -1;
    hand.push(t + uni(r, 0, 40), uni(r, 90, 150), jolt * sign, uni(r, 1, 3));
    hand.push(t + dipMs - uni(r, 40, 90), uni(r, 80, 130), -jolt * sign * uni(r, 0.4, 0.9), uni(r, 0.5, 1.5));
    t += dipMs + player.holdMs();
    beats.dipEnd = t;
    const raiseMs = player.raiseMs();
    const over = player.raiseOver();
    beats.raiseAt = t;
    beats.raiseOver = over;
    hand.turn(t, raiseMs, dip + over, -side);
    hand.push(t + 20, raiseMs * 0.6, player.raiseJolt(), 0);
    const flickIn = Math.max(raiseMs * 0.7, player.aim + gauss(r) * player.spread);
    beats.flickAt = t + flickIn;
    shotTail(hand, player, beats, r);
    return beats;
  }
  // Easy: no dip. The raise lifts the phone and tips it back a little.
  const raiseMs = player.raiseMs();
  const over = player.raiseOver();
  beats.raiseAt = t;
  hand.turn(t, raiseMs, over, uni(r, -3, 3));
  hand.push(t + 10, raiseMs * 0.6, player.raiseJolt(), 0);
  const flickIn = Math.max(raiseMs * 0.7, player.aim + gauss(r) * player.spread);
  beats.flickAt = t + flickIn;
  beats.raiseOver = over;
  shotTail(hand, player, beats, r);
  return beats;
}

function shotTail(hand, player, beats, r) {
  const flickDeg = player.flickDeg();
  const flickMs = player.flickMs();
  let lead = 0;
  if (player.cockBack()) {
    // The wrist cocks back just before the snap: a turn the other way.
    const cock = uni(r, 6, 16);
    hand.turn(beats.flickAt - uni(r, 90, 160), uni(r, 60, 100), cock, 0);
    lead = cock;
  }
  hand.turn(beats.flickAt, flickMs, -flickDeg - lead, 0);
  hand.push(beats.flickAt, flickMs, uni(r, 1, 3), uni(r, 2, 5));
  // Follow-through rebound, then the arm comes back down to the grip.
  const rebound = flickDeg * player.rebound();
  const back = beats.flickAt + flickMs + uni(r, 20, 80);
  hand.turn(back, uni(r, 140, 260), rebound, 0);
  const lower = back + uni(r, 200, 320);
  // Net offset so far is the raise overshoot minus the flick plus the
  // rebound; settle back to the grip.
  const net = (beats.raiseOver || 0) - flickDeg + rebound;
  hand.turn(lower, uni(r, 300, 500), -net, 0);
  hand.push(lower, 300, -uni(r, 0.8, 2), 0);
  beats.end = lower + 520;
}

/* ── study runs ──────────────────────────────────────────────────────── */

/**
 * One player's contest (or a slice of it). Returns per-gesture outcomes:
 * missed grabs, missed shots, early/unintended releases, duplicates, and
 * the time to the first points.
 */
export function playContest({ mode, seed, level = 'beginner', seconds = 60, practice = true, maxGestures = 60 }) {
  const rig = new Rig({ mode, seed });
  const r = rig.r;
  const player = makePlayer(r, level);
  const startAt = rig.now;
  rig.start(practice);
  const out = {
    mode, level,
    gestures: 0, grabTries: 0, missedGrabs: 0, missedShots: 0,
    premature: 0, duplicates: 0, shots: 0, makes: 0,
    firstScoreFromGo: null, firstScoreFromStart: null, shotsToFirstMake: null,
    score: 0,
  };
  let t = rig.phone.t + 300;
  let contestShots = 0;
  const endBy = startAt + (seconds + 25) * 1000;
  for (let g = 0; g < maxGestures && rig.phone.t < endBy; g += 1) {
    if (rig.session.state === 'over') break;
    if (rig.session.state === 'running' && rig.session.timeLeft <= 0) break;
    const before = { grabs: rig.log.grabs.length, shots: rig.log.shots.length };
    const beats = scriptShot(rig.hand, player, mode, t, r);
    out.gestures += 1;
    if (mode === 'hard') out.grabTries += 1;
    rig.until(beats.end);
    const grabs = rig.log.grabs.slice(before.grabs);
    const shots = rig.log.shots.slice(before.shots);
    if (mode === 'hard' && !grabs.length) out.missedGrabs += 1;
    if (!shots.length) out.missedShots += 1;
    if (shots.length > 1) out.duplicates += shots.length - 1;
    for (const s of shots) {
      // A release well before the intended flick came from the raise or a
      // cock-back, not the snap the player meant.
      if (s.at < beats.flickAt - 35) out.premature += 1;
      if (!s.practice) {
        contestShots += 1;
        out.shots += 1;
        if (s.made) out.makes += 1;
      }
      // Feedback: the player shifts their timing toward the window.
      if (Number.isFinite(s.timing)) player.aim -= s.timing * HOOPS_MOTION.windowMs * player.learn;
      if (!s.practice && s.made && out.shotsToFirstMake == null) out.shotsToFirstMake = contestShots;
    }
    // A missed grab or a dead shot: the player notices and goes again.
    t = rig.phone.t + player.react() * 1000;
  }
  // Let the last flights land and read the first points off the session.
  rig.until(rig.phone.t + 2500);
  out.score = rig.session.players[0].score;
  // Points land when the first made flight settles: release + flight + beat.
  const firstMake = rig.log.shots.find((s) => !s.practice && s.made);
  if (firstMake && rig.goAt != null) {
    out.firstScoreFromGo = (firstMake.host + firstMake.land - rig.goAt) / 1000;
    out.firstScoreFromStart = (firstMake.host + firstMake.land - startAt) / 1000;
  }
  return out;
}

/**
 * Idle noise: the phone in hand while the player is not shooting. Every
 * release here is unintended; in Hard every grab is too.
 */
export function idleNoise({ mode, seed, kind = 'still', seconds = 30 }) {
  const rig = new Rig({ mode, seed });
  const r = rig.r;
  rig.start(false);
  const t0 = rig.phone.t + 100;
  const end = t0 + seconds * 1000;
  const hand = rig.hand;
  if (kind === 'walk') {
    // Steps: a vertical bob at ~1.8 Hz and a gentle sway of the wrist.
    for (let t = t0; t < end; t += uni(r, 500, 620)) {
      hand.push(t, 180, uni(r, 2, 4) * (r() < 0.5 ? 1 : -1), uni(r, 0.5, 1.5));
      hand.turn(t, 280, uni(r, -5, 5), uni(r, -4, 4));
    }
  } else if (kind === 'talk') {
    // Talking with the phone hand: slow waves and points, up to ~150°/s.
    for (let t = t0; t < end; t += uni(r, 700, 1400)) {
      const amp = uni(r, -25, 25);
      hand.turn(t, uni(r, 300, 600), amp, uni(r, -15, 15));
      hand.push(t, 250, uni(r, -2.2, 2.2), uni(r, -2, 2));
      hand.turn(t + uni(r, 650, 900), uni(r, 300, 600), -amp, 0);
    }
  } else if (kind === 'fidget') {
    // Re-gripping: a quick 15–30° turn and back, with a small bump.
    for (let t = t0; t < end; t += uni(r, 1500, 3000)) {
      const amp = uni(r, 15, 30) * (r() < 0.5 ? 1 : -1);
      hand.turn(t, uni(r, 120, 220), amp, uni(r, -10, 10));
      hand.push(t, 140, uni(r, 1.5, 3.5), uni(r, -1, 1));
      hand.turn(t + uni(r, 400, 900), uni(r, 150, 300), -amp, 0);
    }
  }
  rig.until(end);
  return {
    mode, kind, seconds,
    grabs: rig.log.grabs.length,
    releases: rig.log.shots.length,
  };
}

const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');
const median = (xs) => {
  const v = xs.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.floor(v.length / 2)];
};
const quantile = (xs, q) => {
  const v = xs.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.floor(v.length * q))];
};

export function study({ players = 120, idleSeconds = 60, idleSeeds = 8 } = {}) {
  const rows = {};
  for (const mode of ['easy', 'hard']) {
    for (const level of ['beginner', 'practiced']) {
      const runs = [];
      for (let i = 0; i < players; i += 1) runs.push(playContest({ mode, level, seed: 1000 + i * 7 + (mode === 'hard' ? 3 : 0) }));
      const sum = (k) => runs.reduce((n, x) => n + x[k], 0);
      const first = runs.map((x) => x.firstScoreFromGo);
      rows[`${mode}/${level}`] = {
        players: runs.length,
        gestures: sum('gestures'),
        grabTries: sum('grabTries'),
        missedGrabs: sum('missedGrabs'),
        missedShots: sum('missedShots'),
        premature: sum('premature'),
        duplicates: sum('duplicates'),
        shots: sum('shots'),
        makes: sum('makes'),
        neverScored: first.filter((x) => x == null).length,
        firstScoreMedian: median(first),
        firstScoreP90: quantile(first, 0.9),
        firstScoreFromStartMedian: median(runs.map((x) => x.firstScoreFromStart)),
        shotsToFirstMakeMedian: median(runs.map((x) => x.shotsToFirstMake)),
        meanScore: sum('score') / runs.length,
      };
    }
  }
  const idle = {};
  for (const mode of ['easy', 'hard']) {
    for (const kind of ['still', 'walk', 'talk', 'fidget']) {
      let grabs = 0;
      let releases = 0;
      for (let i = 0; i < idleSeeds; i += 1) {
        const res = idleNoise({ mode, kind, seed: 50 + i * 11, seconds: idleSeconds });
        grabs += res.grabs;
        releases += res.releases;
      }
      const minutes = (idleSeconds * idleSeeds) / 60;
      idle[`${mode}/${kind}`] = { minutes, grabsPerMin: grabs / minutes, releasesPerMin: releases / minutes };
    }
  }
  return { rows, idle };
}

function report({ rows, idle }) {
  const lines = [];
  lines.push('Paper Hoops synthetic gesture study (no physical phone)');
  lines.push('');
  lines.push('mode/level          gestures  missed grabs   missed shots   premature   dupes   makes/shots   first score from GO (median / p90)   shots to 1st make   mean score');
  for (const [key, v] of Object.entries(rows)) {
    lines.push([
      key.padEnd(19),
      String(v.gestures).padStart(8),
      `${v.missedGrabs} (${pct(v.missedGrabs, v.grabTries)})`.padStart(14),
      `${v.missedShots} (${pct(v.missedShots, v.gestures)})`.padStart(14),
      `${v.premature} (${pct(v.premature, v.gestures)})`.padStart(11),
      String(v.duplicates).padStart(7),
      `${v.makes}/${v.shots}`.padStart(13),
      `${v.firstScoreMedian?.toFixed(1) ?? '—'} s / ${v.firstScoreP90?.toFixed(1) ?? '—'} s${v.neverScored ? ` (${v.neverScored} never)` : ''}`.padStart(37),
      String(v.shotsToFirstMakeMedian ?? '—').padStart(19),
      v.meanScore.toFixed(1).padStart(12),
    ].join(' '));
  }
  lines.push('');
  lines.push('idle phone (every grab/release is unintended)   grabs/min   releases/min');
  for (const [key, v] of Object.entries(idle)) {
    lines.push(`${key.padEnd(46)} ${v.grabsPerMin.toFixed(2).padStart(9)} ${v.releasesPerMin.toFixed(2).padStart(14)}`);
  }
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const quick = process.argv.includes('--quick');
  const result = study(quick ? { players: 20, idleSeconds: 30, idleSeeds: 2 } : {});
  console.log(report(result));
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
}

export { report, HOOPS };
