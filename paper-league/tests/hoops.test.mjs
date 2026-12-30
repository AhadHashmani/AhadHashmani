import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTS, HOOPS, RACKS, STATIONS, SPLASHES, BALL_TYPES, HoopsSession, RELEASE,
  ballsFor, boardChipPoint, simulate, solveShot, stationAttempts,
  gradeRelease, shapeError, calloutsFor, pathAt, idealLaunch, launchSpeed,
} from '../shared/hoops.js';

import { HOOPS_MOTION, meterBands } from '../shared/hoops-motion.js';

const still = () => 0.5;

test('Easy widens the Normal perfect window 1.6× and Pro narrows it to 0.75×', () => {
  const width = (assist) => {
    const perfect = RELEASE.perfect * assist.window;
    assert.ok(gradeRelease({ arc: perfect }, { assist }).perfect);
    assert.ok(!gradeRelease({ arc: perfect + 0.001 }, { assist }).perfect);
    const [low, high] = meterBands({ perfect }).perfect;
    return high - low;
  };
  const normal = width(ASSISTS.Normal);
  assert.ok(Math.abs(width(ASSISTS.Easy) / normal - 1.6) < 1e-9);
  assert.ok(Math.abs(width(ASSISTS.Pro) / normal - 0.75) < 1e-9);
});

test('Easy snaps through ±6 degrees only, Normal and Pro preserve aim', () => {
  for (const degrees of [-6.1, -6, -3, 0, 3, 6, 6.1]) {
    const aim = degrees / HOOPS_MOTION.aimSpan;
    for (const assist of Object.values(ASSISTS)) {
      const shot = solveShot({ aim, assist, rng: still });
      assert.equal(shot.release.aim, assist === ASSISTS.Easy && Math.abs(degrees) <= 6 ? 0 : aim);
    }
  }
});

/** Most rules tests skip the 3-2-1; the countdown has its own test. */
const newSession = (opts = {}) => new HoopsSession({ countdown: 0, ...opts });

function seeded(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Grab → raise → release, the only legal shot sequence. */
function shoot(s, slot = 0, opts = {}) {
  if (s.heldBall && s.phase === 'held') s.lift(slot);
  return s.release(slot, opts);
}

test('the paper contest is 25 attempts and a maximum of 34 points', () => {
  assert.equal(HOOPS.maxShots, 25);
  assert.equal(HOOPS.maxPoints, 34);
  assert.equal(STATIONS.length, 5);
  assert.equal(RACKS.length, 5);
  assert.equal(SPLASHES.length, 2);

  let total = 0;
  let attempts = 0;
  for (const station of STATIONS) {
    const balls = ballsFor(station, 2);
    attempts += balls.length;
    total += balls.reduce((sum, ball) => sum + ball.value, 0);
  }
  assert.equal(attempts, 25);
  assert.equal(total, 34);

  const standard = ballsFor(STATIONS[0], 2);
  assert.deepEqual(standard.map((b) => b.value), [1, 1, 1, 1, 2]);
  assert.equal(standard[4].id, 'stripe');

  const money = ballsFor(STATIONS[0], 0);
  assert.deepEqual(money.map((b) => b.value), [2, 2, 2, 2, 2]);
  assert.ok(money.every((b) => b.id === 'money'));

  assert.equal(stationAttempts(SPLASHES[0]), 1);
  assert.equal(stationAttempts(STATIONS[0]), 5);
});

test('a perfect release swishes from every station; short and long miss the way they read', () => {
  for (const station of STATIONS) {
    const clean = solveShot({ station, rng: still });
    assert.equal(clean.swish, true, `${station.id} perfect`);
    assert.equal(clean.made, true);
    assert.equal(clean.grade, 'perfect');
    assert.equal(clean.kind, 'swish');
    assert.ok(clean.crossing.distance < HOOPS.rimRadius);

    const short = solveShot({ station, power: -1, rng: still });
    assert.equal(short.made, false, `${station.id} a limp flick must miss`);
    assert.equal(short.grade, 'off');
    assert.equal(short.hint, 'SHORT');

    const long = solveShot({ station, power: 1.25, rng: still });
    assert.equal(long.made, false, `${station.id} an over-hit flick must miss`);
    assert.equal(long.hint, 'LONG');
    assert.ok(long.speed > clean.speed && clean.speed > short.speed);
  }
});

test('perfect releases swish at the edges of the window, including on fire', () => {
  for (const station of STATIONS) {
    for (const fire of [false, true]) {
      const edge = RELEASE.perfect * (fire ? RELEASE.fireBonus : 1);
      for (const side of [-1, 1]) {
        const shot = solveShot({
          station, fire, arc: edge, power: edge, aim: side * edge / RELEASE.aimWeight,
          rng: () => side < 0 ? 0 : 1,
        });
        assert.equal(shot.perfect, true);
        assert.equal(shot.swish, true, station.id);
      }
    }
  }
});

test('15% extra launch speed hits the back rim on a close floater', () => {
  // Use actual speed, since a normalized power error of 0.15 is in the dead zone.
  const start = { x: 0, y: HOOPS.releaseHeight, z: 0.9 };
  const angle = 84 * Math.PI / 180;
  const shootAt = (speed) => simulate({
    start, velocity: { x: 0, y: speed * Math.sin(angle), z: -speed * Math.cos(angle) },
  });
  const ideal = launchSpeed(start, 84);
  assert.equal(shootAt(ideal).swish, true);
  const [hit] = shootAt(ideal * 1.15).events;
  assert.equal(hit.type, 'rim');
  assert.ok(Math.abs(hit.z + HOOPS.rimRadius) < HOOPS.ballRadius);
});

test('a wing bank scores once and replays identically after another shot', () => {
  const bank = () => solveShot({ station: STATIONS[1], power: 1.4, aim: -1.1 });
  const shot = bank();
  assert.equal(shot.kind, 'bank');
  assert.equal(shot.made, true);
  assert.deepEqual(shot.events.map(e => e.type), ['board', 'score', 'floor']);
  assert.equal(shot.resolveAt, shot.events[1].t);
  shot.path.forEach((p, i) => assert.equal(p.t, i / 60));
  solveShot({ station: STATIONS[3], power: -1 });
  assert.deepEqual(bank(), shot);
});

test('the perfect window is a dead zone: anything inside it flies exactly like ideal', () => {
  const station = STATIONS[1];
  const ideal = solveShot({ station, rng: still });
  const edge = solveShot({ station, arc: RELEASE.perfect * 0.98, power: -RELEASE.perfect * 0.98, aim: 0.2, rng: still });
  assert.equal(edge.grade, 'perfect');
  assert.equal(edge.kind, 'swish');
  assert.ok(Math.abs(edge.speed - ideal.speed) < 1e-9);
  assert.equal(shapeError(0.2), 0);
  assert.ok(shapeError(0.6) > 0 && shapeError(0.6) < 0.6, 'past the dead zone the error ramps back in');
  assert.equal(shapeError(-1), -1);
});

test('release grades: perfect, good, ok and off, with On Fire widening the bands', () => {
  assert.equal(gradeRelease({ arc: 0.1, power: -0.2 }).grade, 'perfect');
  assert.equal(gradeRelease({ arc: 0.4 }).grade, 'good');
  assert.equal(gradeRelease({ power: -0.7 }).grade, 'ok');
  assert.equal(gradeRelease({ aim: 1.2 }).grade, 'off');
  assert.equal(gradeRelease({ arc: -0.9 }).hint, 'FLAT');
  assert.equal(gradeRelease({ aim: -0.9 }).hint, 'LEFT');
  assert.equal(gradeRelease({ arc: 0.32 }).grade, 'good');
  assert.equal(gradeRelease({ arc: 0.32 }, { fire: true }).grade, 'perfect');
});

test('a casual player still scores: small errors mostly go in, big ones mostly miss', () => {
  const rng = seeded(42);
  const rate = (mag) => {
    let made = 0;
    let n = 0;
    for (let i = 0; i < 140; i += 1) {
      const station = STATIONS[i % STATIONS.length];
      const r = () => (rng() * 2 - 1) * mag;
      if (solveShot({ station, arc: r(), power: r(), aim: r(), rng }).made) made += 1;
      n += 1;
    }
    return made / n;
  };
  const tidy = rate(0.45);
  const casual = rate(0.75);
  const wild = rate(1.4);
  assert.ok(tidy > 0.8, `tidy releases mostly score (${tidy})`);
  assert.ok(casual > 0.4, `a casual player scores often (${casual})`);
  assert.ok(wild < casual, `a wild release scores less (${wild})`);
});

test('the iron decides near misses: rim-ins, rim-outs, airballs and swishes all fall out of the physics', () => {
  const rng = seeded(7);
  const kinds = new Set();
  for (let i = 0; i < 700; i += 1) {
    const station = STATIONS[i % STATIONS.length];
    const r = () => (rng() * 2 - 1) * 1.1;
    const shot = solveShot({ station, arc: r(), power: r(), aim: r(), rng });
    kinds.add(shot.kind);
    if (shot.kind === 'rim-in') assert.ok(shot.rimHits > 0 && shot.made);
    if (shot.kind === 'swish') assert.ok(shot.rimHits === 0 && shot.boardHits === 0);
    if (shot.made) assert.equal(shot.events.filter((e) => e.type === 'score').length, 1);
    else assert.equal(shot.events.some((e) => e.type === 'score'), false);
  }
  for (const kind of ['swish', 'rim-in', 'rim-out', 'airball']) assert.ok(kinds.has(kind), `saw ${kind}`);
});

test('a shot is deterministic for a given rng and its path is continuous', () => {
  const a = solveShot({ station: STATIONS[0], arc: 0.6, power: 0.5, aim: -0.4, rng: seeded(3) });
  const b = solveShot({ station: STATIONS[0], arc: 0.6, power: 0.5, aim: -0.4, rng: seeded(3) });
  assert.equal(a.kind, b.kind);
  assert.equal(a.path.length, b.path.length);
  for (let i = 1; i < a.path.length; i += 1) {
    const p = a.path[i - 1];
    const q = a.path[i];
    assert.ok(q.t > p.t);
    assert.ok(Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < 0.4, 'no teleports between samples');
  }
  const mid = pathAt(a.path, a.resolveAt / 2);
  assert.ok(mid.y > HOOPS.releaseHeight, 'the ball arcs above the release point');
  const ideal = idealLaunch(STATIONS[0]);
  assert.ok(Number.isFinite(ideal.speed) && ideal.speed > 6);
});

test('a 3-2-1 countdown sits between practice and the clock; the ball can be held but not shot', () => {
  const events = [];
  const s = new HoopsSession({ rng: still, onEvent: (e) => events.push(e.type) });
  s.start({ practice: false });
  assert.equal(s.state, 'countdown');
  assert.equal(s.hud().countdown, 3);
  assert.ok(s.grab(0), 'the rack feeds during the count');
  s.lift(0);
  assert.equal(s.release(0), null, 'no shot before GO');
  s.update(1.2);
  assert.equal(s.state, 'countdown');
  assert.equal(s.timeLeft, 60, 'the clock waits for GO');
  s.update(2);
  assert.equal(s.state, 'running');
  assert.ok(events.includes('go'));
  assert.ok(events.filter((e) => e === 'countdown').length >= 2);
  assert.ok(s.release(0), 'the held ball fires after GO');
});

test('three swishes in a row set the shooter On Fire; a miss puts it out', () => {
  const settled = [];
  const s = newSession({ rng: still, onEvent: (e) => { if (e.type === 'settle') settled.push(e.entry); } });
  s.start({ practice: false });
  for (let i = 0; i < 3; i += 1) {
    s.grab(0); s.lift(0);
    s.settle(s.release(0).id);
  }
  assert.equal(s.active.heat, 3);
  assert.equal(s.onFire, true);
  assert.equal(settled[1].callouts.includes('HEATING UP'), true);
  assert.equal(settled[2].fireStarted, true);
  assert.ok(settled[2].callouts.includes('ON FIRE!'));
  assert.equal(s.hud().onFire, true);
  // On Fire widens the window: a release that is only GOOD cold is PERFECT hot.
  s.grab(0); s.lift(0);
  const hot = s.release(0, { arc: 0.32 });
  assert.equal(hot.grade, 'perfect');
  s.settle(hot.id);
  s.grab(0); s.lift(0);
  const miss = s.release(0, { power: -1.2 });
  assert.equal(miss.shot.made, false);
  s.settle(miss.id);
  assert.equal(s.onFire, false);
  assert.equal(s.active.heat, 0);
  assert.ok(settled.at(-1).callouts.includes("FIRE'S OUT"));
});

test('a clean rack, a money ball and a buzzer beater each get their call', () => {
  const settled = [];
  const s = newSession({ rng: still, onEvent: (e) => { if (e.type === 'settle') settled.push(e.entry); } });
  s.start({ practice: false });
  for (let i = 0; i < 5; i += 1) {
    s.grab(0); s.lift(0);
    s.settle(s.release(0).id);
  }
  const fifth = settled.at(-1);
  assert.equal(fifth.sweep, true);
  assert.ok(fifth.callouts.includes('CLEAN RACK!'));
  assert.ok(fifth.callouts.some((c) => c.startsWith('MONEY!')), 'the striped fifth ball is a money ball');

  s.timeLeft = 0.02;
  s.grab(0); s.lift(0);
  const late = s.release(0);
  s.update(0.05);
  assert.equal(s.buzzer, true);
  const entry = s.settle(late.id);
  assert.equal(entry.buzzerBeater, true);
  assert.equal(entry.callouts[0], 'BUZZER BEATER!');
  assert.equal(s.active.buzzerBeaters, 1);
});

test('booth calls for misses and practice are short and specific', () => {
  assert.deepEqual(calloutsFor({ made: false, kind: 'airball' }), ['AIRBALL']);
  assert.deepEqual(calloutsFor({ made: false, kind: 'in-and-out' }), ['IN AND OUT!']);
  assert.deepEqual(calloutsFor({ made: true, kind: 'bank', points: 1, ballId: 'orange' }), ['OFF THE GLASS']);
  assert.deepEqual(calloutsFor({ made: true, kind: 'swish', points: 3, splash: true }), ['SPLASH! +3', 'SWISH!']);
  assert.deepEqual(calloutsFor({ practice: true, made: true, swish: true }), ['SWISH']);
});

test('perfect releases are counted on the scorecard', () => {
  const s = newSession({ rng: still });
  s.start({ practice: false });
  s.grab(0); s.lift(0);
  s.settle(s.release(0).id);
  s.grab(0); s.lift(0);
  s.settle(s.release(0, { arc: 0.7 }).id);
  assert.equal(s.active.perfects, 1);
  assert.equal(s.finish().perfects, 1);
});

test('a backboard clip reports where it struck, and an airball reports no board', () => {
  const clip = simulate({
    start: { x: 0, y: 3.0, z: 3 },
    velocity: { x: 0, y: 3, z: -9 },
    flight: 1.2,
  });
  assert.equal(clip.board, true);
  assert.ok(clip.impact);
  assert.ok(boardChipPoint(clip));
  assert.ok(clip.impact.y > 2.55 && clip.impact.y < 3.85);
  assert.equal(clip.impact.z, HOOPS.backboardZ);

  const air = simulate({
    start: { x: 0, y: 1.88, z: 6.6 },
    velocity: { x: 0, y: 2, z: 4 },
    flight: 1.2,
  });
  assert.equal(air.board, false);
  assert.equal(air.impact, null);
  assert.equal(boardChipPoint(air), null);

  const low = simulate({
    start: { x: 0, y: 1.4, z: 3 },
    velocity: { x: 0, y: 1, z: -9 },
    flight: 1.2,
  });
  assert.equal(low.board, false);
  assert.equal(low.impact, null);

  const wide = simulate({
    start: { x: 1.3, y: 3, z: 3 },
    velocity: { x: 0, y: 1, z: -9 },
    flight: 1.2,
  });
  assert.equal(wide.board, false);
  assert.equal(wide.impact, null);
});

test('a shot carries a full flight to the floor and one resolved result', () => {
  const shot = solveShot({ station: STATIONS[3], rng: still });
  assert.ok(shot.resolveAt > 0.8 && shot.resolveAt < 1.8, `decided mid-air (${shot.resolveAt})`);
  assert.ok(shot.duration > shot.resolveAt && shot.duration < 4);
  assert.ok(shot.velocity.y > 0);
  assert.ok(shot.start.y > 1);
  assert.equal(shot.events.filter((e) => e.type === 'score').length, 1);
});

test('practice is three untimed shots; GO starts the 60-second clock', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  assert.equal(s.state, 'ready');
  assert.equal(s.maxShots, 25);
  assert.equal(s.maxPoints, 34);
  assert.equal(s.timeLeft, 60);

  s.start();
  assert.equal(s.state, 'practice');
  assert.equal(s.practiceLeft, 3);
  for (let i = 0; i < 3; i += 1) {
    assert.ok(s.grab(0), `practice grab ${i}`);
    const shot = shoot(s);
    assert.ok(shot);
    assert.equal(shot.practice, true);
    assert.equal(shot.points, 0);
    s.settle(shot.id);
    if (i < 2) {
      assert.equal(s.state, 'practice');
      assert.equal(s.practiceLeft, 2 - i);
      assert.equal(s.timeLeft, 60, 'the practice clock never runs');
    }
  }
  assert.equal(s.state, 'running');
  assert.equal(s.timeLeft, 60);
  assert.equal(s.practiceLeft, 0);
});

test('the third practice release starts the clock while its ball is still in the air', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start();
  let third = null;
  for (let i = 0; i < 3; i += 1) {
    assert.ok(s.grab(0));
    third = shoot(s);
    assert.ok(third);
    if (i < 2) {
      s.settle(third.id);
      assert.equal(s.state, 'practice');
      assert.equal(s.timeLeft, 60);
    }
  }
  assert.equal(s.state, 'running', 'GO starts on the third release, not after it lands');
  assert.equal(s.timeLeft, 60);
  assert.equal(s.practiceLeft, 0);
  assert.equal(s.pending.length, 1, 'the practice ball is still eligible to land');
  s.update(0.5);
  assert.ok(s.timeLeft < 59.6 && s.timeLeft > 59.4, 'the full host clock is already running');
  assert.equal(s.settle(third.id)?.practice, true);
  assert.equal(s.state, 'running');
  assert.equal(s.active.score, 0);
});

test('release readies the next grab and the pacing ledger separates idle from station time', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.update(0.7);
  assert.ok(s.grab(0));
  s.lift(0);
  assert.ok(s.release(0, { timing: 0 }));
  assert.equal(s.phase, 'ready', 'a release leaves the next ball immediately legal');
  assert.equal(s.pacing.releaseCount, 1);
  assert.equal(s.pacing.lastReleaseAt, 0.7);
  assert.equal(s.pacing.readyAt, 0.7);
  s.update(0.3);
  assert.equal(s.gesture(0), true, 'the first dip starts the next gesture');
  s.update(0.2);
  assert.ok(s.grab(0), 'the next grab is legal without a cooldown');
  assert.equal(s.pacing.releaseToGrabCount, 1);
  assert.ok(Math.abs(s.pacing.releaseToGrabTotal - 0.5) < 1e-9);
  assert.equal(s.pacing.idleCount, 1);
  assert.ok(Math.abs(s.pacing.idleTotal - 0.3) < 1e-9, 'idle ends when the gesture starts');
  assert.equal(s.pacing.gestureToGrabCount, 1);
  assert.ok(Math.abs(s.pacing.gestureToGrabTotal - 0.2) < 1e-9);
  const summary = s.finish();
  assert.equal(summary.pacing.releaseToReadyMs, 0);
  assert.equal(summary.pacing.releaseToReadySamples, 1);
  assert.equal(summary.pacing.releaseToGrabMs, 500);
  assert.equal(summary.pacing.idleMs, 300);
  assert.equal(summary.pacing.gestureToGrabMs, 200);

  const station = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  station.start({ practice: false });
  for (let i = 0; i < 5; i += 1) {
    station.update(0.2);
    assert.ok(station.grab(0));
    station.lift(0);
    assert.ok(station.release(0, { timing: 0 }));
  }
  assert.equal(station.station, 1);
  assert.equal(station.pacing.stationMoves, 1);
  assert.equal(station.stationTravel(420), true);
  station.update(0.4);
  assert.equal(station.gesture(0), true);
  station.update(0.1);
  assert.ok(station.grab(0));
  assert.equal(station.pacing.stationToGrabCount, 1);
  assert.ok(Math.abs(station.pacing.stationToGrabTotal - 0.5) < 1e-9);
  assert.equal(station.pacing.stationToGestureCount, 1);
  assert.ok(Math.abs(station.pacing.stationToGestureTotal - 0.4) < 1e-9);
  assert.equal(station.finish().pacing.stationTravelMs, 420);
});

test('the summary marks unvisited stations and reports a horn ending', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (let i = 0; i < 5; i += 1) {
    assert.ok(s.grab(0));
    s.lift(0);
    assert.ok(s.release(0, { timing: 0 }));
  }
  s.clock = 61.4;
  s.timeLeft = 0;
  const summary = s.finish();
  assert.equal(summary.endReason, 'time');
  assert.equal(summary.timeExpired, true);
  assert.equal(summary.duration, 60, 'the final flight settling after the horn does not extend the reported round');
  assert.equal(summary.pacing.round, 60);
  assert.equal(summary.unusedAttempts, 20);
  assert.equal(summary.players[0].stations[0].reached, true);
  assert.equal(summary.players[0].stations[1].reached, true, 'the next rack was reached on the fifth release');
  assert.equal(summary.players[0].stations[2].reached, false);
  assert.equal(summary.pacing.releases, 5);
});

test('the practice HUD is one line and one gesture cue', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }] });
  s.start();
  const hud = s.hud();
  assert.equal(hud.small, 'PRACTICE · 3 SHOTS LEFT');
  assert.equal(hud.detail, 'RAISE & FLICK');
});

test('the Money Rack is chosen before the round and its five balls are worth two', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  assert.equal(s.setMoneyRack(4), true);
  assert.equal(s.moneyRack, 4);
  s.start({ practice: false });
  // Walk to the right corner (the fifth standard rack) by using the session's
  // own rack order, then check the ball values at that station.
  s.station = 4;
  s.takenAtStation = STATIONS.map(() => 0);
  const ball = s.grab(0);
  assert.equal(ball.ball.id, 'money');
  assert.equal(ball.ball.value, 2);
  assert.equal(s.setMoneyRack(0), false, 'the rack is locked after GO');
  s.rematch();
  assert.equal(s.setMoneyRack(1), true, 'a rematch reopens the choice');
});

test('five releases empty a rack and move the avatar automatically', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (let i = 0; i < 5; i += 1) {
    const grabbed = s.grab(0);
    assert.ok(grabbed);
    assert.equal(grabbed.ballNumber, i + 1);
    const shot = shoot(s);
    assert.ok(shot);
    s.settle(shot.id);
    if (i < 4) {
      assert.equal(s.station, 0, 'the avatar stays until the fifth release');
      assert.equal(s.ballsLeftAtStation, 4 - i);
    }
  }
  assert.equal(s.station, 1, 'the fifth release moves at once, even while the ball settles');
  assert.equal(s.shotsAtStation, 0);
  assert.equal(s.ballsLeftAtStation, 5);
  assert.equal(s.totalAttempts, 5);
});

test('five shots at each fixed three-point mark, ending on the right baseline', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (const id of ['left-corner', 'left-wing', 'top', 'right-wing', 'right-corner']) {
    const { x, z } = s.stationData;
    if (id.endsWith('corner')) assert.ok(Math.abs(x) > HOOPS.cornerX && z < 1);
    else assert.ok(Math.hypot(x, z) > HOOPS.arcRadius);
    for (let i = 0; i < 5; i++) {
      s.grab(0);
      const shot = shoot(s);
      assert.equal(shot.station.id, id);
      s.settle(shot.id);
    }
  }
  assert.equal(s.station, 4);
});

test('a fresh grab is required, and a duplicate release cannot score twice', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  assert.equal(s.release(0, { timing: 0 }), null, 'no ball held');
  assert.ok(s.grab(0));
  assert.equal(s.grab(0), null, 'no second ball while one is held');
  const first = shoot(s);
  assert.ok(first);
  assert.equal(s.release(0, { timing: 0 }), null, 'the same gesture cannot release twice');
  s.settle(first.id);
  const score = s.active.score;
  assert.equal(s.release(0, { timing: 0 }), null, 'no shot without a new grab');
  assert.equal(s.active.score, score);
  assert.equal(s.active.attempts, 1);
});

test('flights can overlap while the player gathers the next rack', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  assert.equal(s.release(0), null, 'no release before the grab');
  assert.ok(s.grab(0));
  const one = shoot(s);
  assert.ok(one);
  const two = s.grab(0) && shoot(s, 0, { timing: 0.1 });
  assert.ok(two);
  assert.equal(s.pending.length, 2, 'the first ball is still in the air');
  assert.equal(s.active.attempts, 2);
  s.settle(one.id);
  assert.equal(s.pending.length, 1);
  assert.equal(s.state, 'running');
  s.settle(two.id);
  assert.equal(s.pending.length, 0);
});

test('a practice round is untimed; a 25-shot single round scores all 34 with clean timing', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (let i = 0; i < 25; i += 1) {
    const grabbed = s.grab(0);
    assert.ok(grabbed, `grab ${i} at ${s.stationData.label}`);
    const shot = shoot(s);
    assert.ok(shot, `release ${i}`);
    s.settle(shot.id);
  }
  assert.equal(s.state, 'over');
  assert.equal(s.active.attempts, 25);
  assert.equal(s.active.makes, 25);
  assert.equal(s.active.score, 34);
  assert.equal(s.totalAttempts, 25);
  assert.equal(s.totalMakes, 25);
  assert.equal(s.summary, undefined);
  assert.equal(s.hud().maxShots, 25);
});

test('the clock is one host clock: it never pauses for travel or effects', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.grab(0);
  const shot = shoot(s);
  for (let i = 0; i < 300; i += 1) s.update(1 / 60); // five seconds
  assert.ok(s.timeLeft < 55.05 && s.timeLeft > 54.9, 'the clock ran during the flight');
  s.settle(shot.id);
  assert.ok(s.timeLeft < 55.01, 'settling does not reset the clock');
});

test('a ball released before the buzzer can score after zero; a held ball cannot release', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.timeLeft = 0.01;
  s.grab(0);
  const shot = shoot(s);
  assert.ok(shot);
  s.update(0.05);
  assert.equal(s.timeLeft, 0);
  assert.equal(s.buzzer, true);
  assert.equal(s.state, 'running', 'the eligible ball is still in the air');
  assert.equal(s.active.score, 0, 'a flight does not credit points until it settles');
  s.settle(shot.id);
  assert.equal(s.state, 'over');
  assert.ok(s.active.score > 0, 'the buzzer shot counts once it settles');
  assert.equal(s.active.attempts, 1);

  const blocked = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  blocked.start({ practice: false });
  blocked.grab(0);
  blocked.timeLeft = 0;
  assert.equal(shoot(blocked), null, 'no release at zero');
  assert.equal(blocked.active.attempts, 0);
});

test('the release window closes exactly on the deadline, not a frame later', () => {
  const before = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  before.start({ practice: false });
  before.timeLeft = 0.001; // one millisecond before the horn
  before.grab(0);
  const shot = shoot(before);
  assert.ok(shot, 'a release 1 ms before the deadline is legal');
  assert.equal(before.pending.length, 1);
  before.update(0.001); // exactly the deadline
  assert.equal(before.timeLeft, 0);
  assert.equal(before.buzzer, true);
  assert.equal(before.state, 'running', 'the legal flight is still eligible');
  assert.equal(before.settle(shot.id)?.made, true);
  assert.equal(before.state, 'over');
  assert.ok(before.active.score > 0, 'the shot released before zero scores after it');

  const at = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  at.start({ practice: false });
  at.grab(0);
  at.timeLeft = 0; // exactly the deadline
  assert.equal(shoot(at), null, 'no release exactly at the deadline');
  at.update(0.001);
  assert.equal(at.buzzer, true);
  assert.equal(at.pending.length, 0);
  assert.equal(at.active.score, 0);
  assert.equal(at.state, 'over');

  const after = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  after.start({ practice: false });
  after.grab(0);
  after.timeLeft = -0.001; // one millisecond after the deadline, before update()
  assert.equal(shoot(after), null, 'no release 1 ms after the deadline');
  after.update(0.002);
  assert.equal(after.timeLeft, 0);
  assert.equal(after.pending.length, 0, 'a rejected release never becomes a flight');
  assert.equal(after.active.attempts, 0);
  assert.equal(after.active.score, 0);
});

test('a duplicate release at the boundary is counted at most once', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.timeLeft = 0.004;
  s.grab(0);
  const first = shoot(s);
  assert.ok(first);
  assert.equal(shoot(s), null, 'the duplicate snap has empty hands');
  assert.equal(s.pending.length, 1, 'one release, one flight');
  assert.equal(s.active.attempts, 1);
  s.update(0.004);
  assert.equal(s.buzzer, true);
  s.settle(first.id);
  assert.equal(s.active.attempts, 1, 'the duplicate never became a second attempt');
  assert.equal(s.active.makes, 1);
  assert.ok(s.active.score > 0);
  assert.equal(s.settle(first.id), null, 'a settled ball cannot be credited twice');
});

test('a full round waits for every eligible ball, then gives the station scorecard', () => {
  let summary = null;
  const s = newSession({
    players: [{ slot: 0, name: 'P1' }, { slot: 1, name: 'P2' }],
    rng: still,
    onEvent: (event) => { if (event.type === 'over') summary = event; },
  });
  s.start({ practice: false });
  for (let i = 0; i < 25; i += 1) {
    s.grab(0);
    const shot = shoot(s);
    s.settle(shot.id);
  }
  assert.equal(s.state, 'running');
  assert.equal(s.turn, 1);
  assert.equal(s.timeLeft, 60);
  assert.equal(s.active.slot, 1);
  for (let i = 0; i < 25; i += 1) {
    s.grab(1);
    const shot = shoot(s, 1, { timing: -0.9 });
    s.settle(shot.id);
  }
  assert.equal(s.state, 'over');
  assert.equal(summary.type, 'over');
  assert.equal(summary.winner, 0);
  assert.equal(summary.tie, false);
  assert.equal(summary.score, 34);
  assert.equal(summary.players[0].score, 34);
  assert.equal(summary.players[1].score, 0);
  assert.equal(summary.players[0].stations.length, 5);
  assert.equal(summary.players[0].stations[0].makes, 5);
  assert.equal(summary.players[0].stations[0].points, 6);
  assert.equal(summary.players[0].stations[2].points, 10);
  assert.equal(summary.players[0].stations[2].kind, 'rack');
  assert.equal(summary.attempts, 50);
});

test('a rematch resets every rack, score and the clock', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.grab(0);
  const shot = shoot(s);
  s.settle(shot.id);
  assert.equal(s.active.score, 1);
  s.rematch();
  assert.equal(s.state, 'ready');
  assert.equal(s.timeLeft, 60);
  assert.equal(s.active.score, 0);
  assert.equal(s.takenAtStation.every((n) => n === 0), true);
  assert.ok(s.rackView().every((rack) => rack.remaining === rack.total));
  assert.equal(s.ballsLeftAtStation, 5);
  assert.equal(s.grab(0), null, 'a rematch waits for the start card');
});

test('twenty-five attempts fit a comfortable practiced rhythm inside sixty seconds', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (let i = 0; i < 25; i += 1) {
    // 0.7 s of gather and lift, then 1.1 s of flight and jog: a relaxed 1.8 s
    // per attempt leaves room inside the one host clock.
    s.update(0.7);
    s.grab(0);
    const shot = shoot(s);
    s.update(0.1);
    s.settle(shot.id);
    s.update(1.0);
  }
  assert.equal(s.state, 'over');
  assert.equal(s.active.attempts, 25);
  assert.ok(s.timeLeft > 0, 'the round finishes before the 60-second horn');
  assert.ok(s.clock < 60);
});

test('a settled lift keeps the ball in hand and demands a fresh lift', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.grab(0);
  s.lift(0);
  assert.equal(s.phase, 'lifting');
  assert.equal(s.lower(0), true);
  assert.equal(s.phase, 'held');
  assert.equal(s.release(0, { timing: 0 }), null, 'a lowered ball cannot fire');
  s.lift(0);
  assert.ok(s.release(0, { timing: 0 }));
});

test('a gathered ball can be returned to the rack without spending an attempt', () => {
  const s = newSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  assert.ok(s.grab(0));
  assert.equal(s.ballsLeftAtStation, 4);
  assert.ok(s.dropHeld(0));
  assert.equal(s.ballsLeftAtStation, 5);
  assert.equal(s.heldBall, null);
  assert.equal(s.phase, 'ready');
  assert.equal(s.active.attempts, 0);
  assert.ok(s.grab(0), 'the same rack ball can be gathered again');
});

test('the HUD exposes clock, score, ball and station without a paragraph', () => {
  const s = newSession({ players: [{ slot: 0, name: 'P1' }] });
  s.start({ practice: false });
  const hud = s.hud();
  assert.equal(hud.game, 'hoops');
  assert.equal(hud.maxShots, 25);
  assert.equal(hud.stationLabel, 'LEFT CORNER');
  assert.equal(hud.phase, 'ready');
  assert.equal(hud.ballType, null);
  assert.ok(hud.small.length < 32);
  assert.ok(hud.detail.length < 60);
});

test('a centred shot from every rack still swishes with the source solver', () => {
  for (const station of STATIONS) {
    const shot = solveShot({ station, rng: still });
    assert.equal(shot.swish, true, `${station.id} should swish`);
    assert.equal(shot.made, true);
    assert.ok(shot.crossing && shot.crossing.distance < HOOPS.rimRadius);
  }
});
