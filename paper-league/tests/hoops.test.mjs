import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOOPS, RACKS, STATIONS, SPLASHES, BALL_TYPES, HoopsSession,
  ballsFor, boardChipPoint, simulate, solveShot, stationAttempts,
} from '../shared/hoops.js';

const still = () => 0.5;

/** Grab → raise → release, the only legal shot sequence. */
function shoot(s, slot = 0, opts = {}) {
  if (s.heldBall && s.phase === 'held') s.lift(slot);
  return s.release(slot, opts);
}

test('the paper contest is 27 attempts and a maximum of 40 points', () => {
  assert.equal(HOOPS.maxShots, 27);
  assert.equal(HOOPS.maxPoints, 40);
  assert.equal(STATIONS.length, 7);
  assert.equal(RACKS.length, 5);
  assert.equal(SPLASHES.length, 2);

  let total = 0;
  let attempts = 0;
  for (const station of STATIONS) {
    const balls = ballsFor(station, 2);
    attempts += balls.length;
    total += balls.reduce((sum, ball) => sum + ball.value, 0);
  }
  assert.equal(attempts, 27);
  assert.equal(total, 40);

  const standard = ballsFor(STATIONS[0], 2);
  assert.deepEqual(standard.map((b) => b.value), [1, 1, 1, 1, 2]);
  assert.equal(standard[4].id, 'stripe');

  const money = ballsFor(STATIONS[0], 0);
  assert.deepEqual(money.map((b) => b.value), [2, 2, 2, 2, 2]);
  assert.ok(money.every((b) => b.id === 'money'));

  assert.equal(stationAttempts(SPLASHES[0]), 1);
  assert.equal(stationAttempts(STATIONS[0]), 5);
});

test('a clean release swishes from every station; early is short, late is long', () => {
  for (const station of STATIONS) {
    const clean = solveShot({ station, timing: 0, rng: still });
    assert.equal(clean.swish, true, `${station.id} clean`);
    assert.equal(clean.made, true);
    assert.equal(clean.timingLabel, 'CLEAN');
    assert.ok(clean.crossing.distance < HOOPS.rimRadius);

    const early = solveShot({ station, timing: -0.9, rng: still });
    assert.equal(early.made, false, `${station.id} early must miss short`);
    assert.equal(early.timingLabel, 'EARLY');
    assert.ok(early.target.z > clean.target.z, 'an early target is short of the clean target');

    const late = solveShot({ station, timing: 0.9, rng: still });
    assert.equal(late.made, false, `${station.id} late must miss long`);
    assert.equal(late.timingLabel, 'LATE');
    assert.ok(late.target.z < clean.target.z, 'a late target is past the clean target');
  }
});

test('the clean window is finite and the same shot does not depend on swing power', () => {
  const soft = solveShot({ station: STATIONS[2], timing: 0, power: 0.4, rng: still });
  const hard = solveShot({ station: STATIONS[2], timing: 0, power: 0.95, rng: still });
  assert.equal(soft.made, true, 'a soft hand still follows the clean timing arc');
  assert.equal(hard.made, true, 'a hard hand still follows the clean timing arc');
  assert.ok(Math.abs(soft.velocity.z - hard.velocity.z) < 1.4, 'timing, not strength, decides the flight');

  const edge = solveShot({ station: STATIONS[0], timing: HOOPS.cleanWindow, rng: still });
  assert.equal(edge.clean, true);
  const outside = solveShot({ station: STATIONS[0], timing: 0.55, rng: still });
  assert.equal(outside.clean, false);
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
  assert.ok(shot.duration > 0.8 && shot.duration < 2.2);
  assert.ok(shot.velocity.y > 0);
  assert.ok(shot.start.y > 1);
  assert.equal(shot.points, shot.made ? 3 : 0);
});

test('practice is three untimed shots; GO starts the 60-second clock', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  assert.equal(s.state, 'ready');
  assert.equal(s.maxShots, 27);
  assert.equal(s.maxPoints, 40);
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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

  const station = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  assert.equal(summary.unusedAttempts, 22);
  assert.equal(summary.players[0].stations[0].reached, true);
  assert.equal(summary.players[0].stations[1].reached, true, 'the next rack was reached on the fifth release');
  assert.equal(summary.players[0].stations[2].reached, false);
  assert.equal(summary.pacing.releases, 5);
});

test('the practice HUD is one line and one gesture cue', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }] });
  s.start();
  const hud = s.hud();
  assert.equal(hud.small, 'PRACTICE · 3 SHOTS LEFT');
  assert.equal(hud.detail, 'DIP TO GRAB');
});

test('the Money Rack is chosen before the round and its five balls are worth two', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  assert.equal(s.setMoneyRack(4), true);
  assert.equal(s.moneyRack, 4);
  s.start({ practice: false });
  // Walk to the right corner (the fifth standard rack) by using the session's
  // own rack order, then check the ball values at that station.
  s.station = 6;
  s.takenAtStation = STATIONS.map(() => 0);
  const ball = s.grab(0);
  assert.equal(ball.ball.id, 'money');
  assert.equal(ball.ball.value, 2);
  assert.equal(s.setMoneyRack(0), false, 'the rack is locked after GO');
  s.rematch();
  assert.equal(s.setMoneyRack(1), true, 'a rematch reopens the choice');
});

test('five releases empty a rack and move the avatar automatically', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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

test('a Splash station takes one deep ball, then moves on', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.station = 2; // left splash
  s.takenAtStation = STATIONS.map(() => 0);
  const grabbed = s.grab(0);
  assert.equal(grabbed.ball.id, 'splash');
  assert.equal(grabbed.ball.value, 3);
  const shot = shoot(s);
  assert.equal(shot.points, 3);
  assert.equal(shot.station.kind, 'splash');
  assert.equal(s.station, 3, 'the deep station moves to the top rack');
  s.settle(shot.id);
});

test('a fresh grab is required, and a duplicate release cannot score twice', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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

test('a practice round is untimed; a 27-shot single round scores all 40 with clean timing', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (let i = 0; i < 27; i += 1) {
    const grabbed = s.grab(0);
    assert.ok(grabbed, `grab ${i} at ${s.stationData.label}`);
    const shot = shoot(s);
    assert.ok(shot, `release ${i}`);
    s.settle(shot.id);
  }
  assert.equal(s.state, 'over');
  assert.equal(s.active.attempts, 27);
  assert.equal(s.active.makes, 27);
  assert.equal(s.active.score, 40);
  assert.equal(s.totalAttempts, 27);
  assert.equal(s.totalMakes, 27);
  assert.equal(s.summary, undefined);
  assert.equal(s.hud().maxShots, 27);
});

test('the clock is one host clock: it never pauses for travel or effects', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  s.grab(0);
  const shot = shoot(s);
  for (let i = 0; i < 300; i += 1) s.update(1 / 60); // five seconds
  assert.ok(s.timeLeft < 55.05 && s.timeLeft > 54.9, 'the clock ran during the flight');
  s.settle(shot.id);
  assert.ok(s.timeLeft < 55.01, 'settling does not reset the clock');
});

test('a ball released before the buzzer can score after zero; a held ball cannot release', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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

  const blocked = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  blocked.start({ practice: false });
  blocked.grab(0);
  blocked.timeLeft = 0;
  assert.equal(shoot(blocked), null, 'no release at zero');
  assert.equal(blocked.active.attempts, 0);
});

test('the release window closes exactly on the deadline, not a frame later', () => {
  const before = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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

  const at = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  at.start({ practice: false });
  at.grab(0);
  at.timeLeft = 0; // exactly the deadline
  assert.equal(shoot(at), null, 'no release exactly at the deadline');
  at.update(0.001);
  assert.equal(at.buzzer, true);
  assert.equal(at.pending.length, 0);
  assert.equal(at.active.score, 0);
  assert.equal(at.state, 'over');

  const after = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({
    players: [{ slot: 0, name: 'P1' }, { slot: 1, name: 'P2' }],
    rng: still,
    onEvent: (event) => { if (event.type === 'over') summary = event; },
  });
  s.start({ practice: false });
  for (let i = 0; i < 27; i += 1) {
    s.grab(0);
    const shot = shoot(s);
    s.settle(shot.id);
  }
  assert.equal(s.state, 'running');
  assert.equal(s.turn, 1);
  assert.equal(s.timeLeft, 60);
  assert.equal(s.active.slot, 1);
  for (let i = 0; i < 27; i += 1) {
    s.grab(1);
    const shot = shoot(s, 1, { timing: -0.9 });
    s.settle(shot.id);
  }
  assert.equal(s.state, 'over');
  assert.equal(summary.type, 'over');
  assert.equal(summary.winner, 0);
  assert.equal(summary.tie, false);
  assert.equal(summary.score, 40);
  assert.equal(summary.players[0].score, 40);
  assert.equal(summary.players[1].score, 0);
  assert.equal(summary.players[0].stations.length, 7);
  assert.equal(summary.players[0].stations[0].makes, 5);
  assert.equal(summary.players[0].stations[0].points, 6);
  assert.equal(summary.players[0].stations[2].points, 3);
  assert.equal(summary.players[0].stations[2].kind, 'splash');
  assert.equal(summary.attempts, 54);
});

test('a rematch resets every rack, score and the clock', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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

test('twenty-seven attempts fit a comfortable practiced rhythm inside sixty seconds', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
  s.start({ practice: false });
  for (let i = 0; i < 27; i += 1) {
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
  assert.equal(s.active.attempts, 27);
  assert.ok(s.timeLeft > 0, 'the round finishes before the 60-second horn');
  assert.ok(s.clock < 60);
});

test('a settled lift keeps the ball in hand and demands a fresh lift', () => {
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'You' }], rng: still });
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
  const s = new HoopsSession({ players: [{ slot: 0, name: 'P1' }] });
  s.start({ practice: false });
  const hud = s.hud();
  assert.equal(hud.game, 'hoops');
  assert.equal(hud.maxShots, 27);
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
