import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HoopsSession, HOOPS, HOOPS_DIFFICULTIES } from '../shared/hoops.js';
import { HoopsMotion, HOOPS_MOTION } from '../shared/hoops-motion.js';
import { solveAthleteSkeleton } from '../shared/athlete-rig.js';
import { hoopsReachPose, sampleActionProgress, hoopsShotProgress } from '../shared/athlete-motion.js';
import { playContest, idleNoise } from '../tools/hoops-gesture-study.mjs';

const still = () => 0.5;

function packet(t, { beta = 60, gamma = 4, accel = 9.81, rate = 0 } = {}) {
  return { t, beta, gamma, a: { x: 0, y: 0, z: accel }, r: { x: rate, y: 0, z: 0 }, hasGravity: true };
}

function reader(mode) {
  const motion = new HoopsMotion({ mode });
  for (let i = 0; i < HOOPS_MOTION.calibrationSamples; i += 1) motion.addCalibrationSample(packet(10 + i));
  assert.equal(motion.calibrated, true);
  return motion;
}

/** Feed packets every 16 ms from `t` to `until` with `opts(t)`; returns session results. */
function play(session, motion, from, until, opts = () => ({})) {
  const out = [];
  for (let t = from; t <= until; t += 16) {
    const reading = motion.update(packet(t, opts(t)), t);
    const result = session.input(0, reading, { clockLeft: session.timeLeft });
    if (result) out.push({ t, ...result });
    if (result?.type === 'reject') motion.reset();
  }
  return out;
}

/** Easy raise: a vertical bump and a small tilt, a still set, then a flick. */
function easyShot(t0, flickAt = 420) {
  return (t) => {
    const k = t - t0;
    if (k < 0) return {};
    if (k < 120) return { beta: 60 + k / 20, accel: 9.81 + 3.4 };
    if (k < flickAt) return { beta: 66 };
    if (k < flickAt + 64) return { beta: 50, rate: -320 };
    if (k < flickAt + 200) return { beta: 52 };
    return {};
  };
}

test('Easy: the athlete holds the next ball at once, so a pickup never blocks a valid shot', () => {
  const session = new HoopsSession({ difficulty: 'easy', rng: still });
  session.start({ practice: false });
  assert.ok(session.heldBall, 'the first ball is in hand at GO');
  assert.equal(session.phase, 'held');
  const motion = reader('easy');

  const first = play(session, motion, 1000, 1700, easyShot(1200));
  const shots = first.filter((r) => r.type === 'shot');
  assert.equal(shots.length, 1);
  assert.equal(shots[0].event.clean, true);
  // The release itself handed over the next ball, while the first is flying.
  assert.ok(session.heldBall, 'next ball already in hand');
  assert.equal(session.phase, 'held');
  assert.equal(session.pending.length, 1);
  assert.equal(session.takenAtStation[0], 2);

  // The very next raise, ~250 ms after the snap, is a valid shot: there is no
  // animation timer anywhere in the rules for the pickup.
  const second = play(session, motion, 1716, 2600, easyShot(1940));
  assert.equal(second.filter((r) => r.type === 'shot').length, 1);
  assert.equal(session.pending.length, 2, 'two balls in the air together');

  // A dip in Easy never takes a second ball.
  assert.equal(session.input(0, { grab: true }), null);
  assert.equal(session.takenAtStation[0], 3);
});

test('Hard: only a confirmed dip takes a rack ball, and the hand closes on that ball at the rack', () => {
  const session = new HoopsSession({ difficulty: 'hard', rng: still });
  session.start({ practice: false });
  assert.equal(session.heldBall, null, 'Hard starts empty-handed');
  const motion = reader('hard');
  const events = play(session, motion, 1000, 1120, (t) => (t >= 1032 ? { beta: 40, accel: 15.2 } : {}));
  const grab = events.find((r) => r.type === 'grab');
  assert.ok(grab, 'the dip grabs');
  assert.equal(grab.event.auto, false);
  assert.equal(grab.event.ballNumber, 1);
  assert.equal(session.takenAtStation[0], 1);

  // The pickup reach puts the drawn ball centre on the rack ball: front row
  // and the raised back pair, at the rack offsets the TV and phone frames use.
  const base = { ...sampleActionProgress('hoopsShot', hoopsShotProgress({ follow: 0.4 })), stance: 0.24, crouch: 0.2 };
  for (const target of [
    { x: 0.28, y: 0.88 }, { x: 0.5, y: 0.87 }, { x: 0.74, y: 0.86 },
    { x: 0.42, y: 1.17 }, { x: 0.66, y: 1.16 },
  ]) {
    const sk = solveAthleteSkeleton(hoopsReachPose(base, target, 1));
    assert.ok(Math.hypot(sk.ball.x - target.x, sk.ball.y - target.y) < 1e-6, `ball on ${target.x},${target.y}`);
    // The elbow never goes over the head for a waist-high rack.
    assert.ok(sk.elbowR.y < sk.head.y, 'elbow below the head');
    // Partway there, the hand is between the carry and the rack.
    const half = solveAthleteSkeleton(hoopsReachPose(base, target, 0.5));
    assert.ok(Math.hypot(half.ball.x - target.x, half.ball.y - target.y) > 0.02);
  }
  assert.deepEqual(hoopsReachPose(base, { x: 0.5, y: 0.9 }, 0), base, 'no reach, no change');
});

test('a release before the horn scores after zero, in Easy and in Hard', () => {
  for (const difficulty of ['easy', 'hard']) {
    const session = new HoopsSession({ difficulty, rng: still });
    session.start({ practice: false });
    if (difficulty === 'hard') session.grab();
    session.update(HOOPS.duration - 0.08);
    session.lift();
    const shot = session.input(0, { release: { timing: 0 } }, { clockLeft: 0.05 });
    assert.equal(shot?.type, 'shot', difficulty);
    assert.equal(shot.event.shot.made, true);
    session.update(0.2);
    assert.equal(session.timeLeft, 0);
    assert.equal(session.buzzer, true);
    assert.equal(session.state, 'running', `${difficulty}: the ball is still flying`);
    assert.equal(session.active.score, 0);
    // No new shot after zero, even with a ball in hand.
    if (difficulty === 'easy') assert.equal(session.heldBall, null, 'the horn takes the auto ball back');
    const late = session.input(0, { release: { timing: 0 } }, { clockLeft: 0 });
    assert.notEqual(late?.type, 'shot');
    session.settle(shot.event.id);
    assert.equal(session.active.score, shot.event.points, `${difficulty}: buzzer-beater counts`);
    assert.equal(session.state, 'over');
  }
});

test('one flick is one shot: the rebound and buffered repeats never fire again', () => {
  for (const difficulty of ['easy', 'hard']) {
    const session = new HoopsSession({ difficulty, rng: still });
    session.start({ practice: false });
    const motion = reader(difficulty);
    let opts;
    if (difficulty === 'hard') {
      opts = (t) => {
        if (t < 1032) return {};
        if (t < 1100) return { beta: 40, accel: 15.2 };
        if (t < 1500) return { beta: 60 };
        return easyAfter(t - 1500);
      };
    } else {
      opts = (t) => (t < 1068 ? { beta: 60 + (t >= 1000 ? 6 : 0), accel: t >= 1000 ? 13.5 : 9.81 } : easyAfter(t - 1068 - 352));
    }
    // A strong flick, a strong rebound the other way, then a second wobble.
    function easyAfter(k) {
      if (k < 0) return { beta: 64 };
      if (k < 80) return { beta: 45, rate: -520 };
      if (k < 140) return { beta: 50, rate: 360 };
      if (k < 200) return { beta: 47, rate: -260 };
      return { beta: 60 };
    }
    const results = play(session, motion, 984, 2600, opts);
    assert.equal(results.filter((r) => r.type === 'shot').length, 1, difficulty);
    // Duplicate timestamps are stale and change nothing.
    assert.equal(motion.update(packet(2600, { rate: -600 }), 2600), null);
  }
});

test('a rematch keeps the difficulty; it can only change before practice starts', () => {
  const session = new HoopsSession({ difficulty: 'hard', rng: still });
  assert.equal(session.setDifficulty('easy'), true);
  assert.equal(session.difficulty, 'easy');
  session.start({ practice: false });
  assert.equal(session.setDifficulty('hard'), false, 'locked once the round starts');
  session.update(HOOPS.duration + 1);
  assert.equal(session.state, 'over');
  session.rematch();
  assert.equal(session.difficulty, 'easy');
  session.start({ practice: true });
  assert.equal(session.state, 'practice');
  assert.ok(session.heldBall, 'Easy hands over the practice ball too');
  assert.equal(HOOPS_DIFFICULTIES.easy.autoPickup, true);
  assert.equal(HOOPS_DIFFICULTIES.hard.autoPickup, false);
  assert.equal(new HoopsSession({ difficulty: 'nonsense' }).difficulty, 'hard');
});

test('the synthetic gesture study: no duplicates, no idle releases, Easy scores first', () => {
  const runs = (mode) => Array.from({ length: 12 }, (_, i) => playContest({ mode, level: 'beginner', seed: 4000 + i * 13 }));
  const easy = runs('easy');
  const hard = runs('hard');
  const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
  assert.equal(sum(easy, 'duplicates') + sum(hard, 'duplicates'), 0);
  const median = (rows) => rows.map((r) => r.firstScoreFromGo ?? 99).sort((a, b) => a - b)[rows.length >> 1];
  assert.ok(median(easy) < median(hard), `Easy ${median(easy)} s vs Hard ${median(hard)} s`);
  assert.ok(sum(easy, 'premature') / sum(easy, 'gestures') < 0.03);
  for (const mode of ['easy', 'hard']) {
    for (const kind of ['still', 'walk', 'talk']) {
      const idle = idleNoise({ mode, kind, seed: 77, seconds: 20 });
      assert.equal(idle.releases, 0, `${mode} ${kind}`);
      if (mode === 'hard') assert.equal(idle.grabs, 0, `hard ${kind} grabs`);
    }
  }
});

test('accounts keep Easy and Hard bests apart and migrate old lockers to zero', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper-league-hoops-'));
  writeFileSync(join(dir, 'store.json'), JSON.stringify({
    accounts: [{
      id: 'old1', handle: 'Oldhoops', handleLower: 'oldhoops',
      avatar: { species: 'fox', palette: 1, number: 4, hand: 'right', name: 'Old' },
      xp: 0, createdAt: 1,
      tokens: [{ token: 'old-hoops-token', at: 1 }],
      stats: { hoops: { stats: { played: 2, wins: 1, losses: 1, bestHoopsScore: 21, hoopsMakes: 9, hoopsAttempts: 20 } } },
    }],
  }));
  process.env.DATA_DIR = dir;
  const accounts = await import('../lib/accounts.js');
  accounts._resetForTests?.();
  const old = await accounts.findByToken('old-hoops-token');
  const s0 = old.stats.hoops.stats;
  assert.equal(s0.bestHoopsScoreEasy, 0);
  assert.equal(s0.bestHoopsScoreHard, 0);
  assert.equal(s0.bestHoopsScore, 21, 'the legacy best is kept');

  const easy = await accounts.recordMatch(old, 'hoops', { result: 'win', score: 33, makes: 20, attempts: 27, difficulty: 'easy' });
  let s = easy.stats.hoops.stats;
  assert.equal(s.bestHoopsScoreEasy, 33);
  assert.equal(s.bestHoopsScoreHard, 0, 'an Easy run never touches the Hard best');
  assert.equal(s.bestHoopsScore, 21, 'nor the legacy grab-and-shoot best');
  const hard = await accounts.recordMatch(old, 'hoops', { result: 'loss', score: 14, makes: 9, attempts: 27, difficulty: 'hard' });
  s = hard.stats.hoops.stats;
  assert.equal(s.bestHoopsScoreHard, 14);
  assert.equal(s.bestHoopsScoreEasy, 33);

  // The board ranks on Hard (legacy grab-and-shoot included); Easy rides along.
  const { token } = await accounts.register({ handle: 'easyonly', pin: '1234' });
  const fresh = await accounts.findByToken(token);
  await accounts.recordMatch(fresh, 'hoops', { result: 'win', score: 38, makes: 25, attempts: 27, difficulty: 'easy' });
  const rows = await accounts.leaderboard('hoops');
  assert.equal(rows[0].handle, 'Oldhoops');
  assert.equal(rows[0].bestHard, 21);
  assert.equal(rows[0].bestEasy, 33);
  assert.equal(rows[1].handle, 'easyonly');
  assert.equal(rows[1].bestHard, 0);
  assert.equal(rows[1].bestEasy, 38);
});
