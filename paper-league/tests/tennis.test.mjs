import test from 'node:test';
import assert from 'node:assert/strict';
import { TennisMatch, COURT, CONTACT_Z } from '../shared/tennis.js';
import { canChangeTennisCourt, makeTennisCourtChange, tennisCourtLift } from '../public/js/fold/tennis-court.js';

const DT = 1 / 120;

function make(onEvent = () => {}, aiSkill = 0.9) {
  return new TennisMatch({ rng: () => 0.5, aiSkill, onEvent });
}

function advance(match, seconds) {
  const steps = Math.ceil(seconds / DT);
  for (let i = 0; i < steps; i += 1) match.step(DT);
}

test('the serve travels toward the net and counts as a rally shot', () => {
  const m = make();
  assert.equal(m.state, 'rally');
  advance(m, 0.4);
  assert.ok(m.ball.z > -COURT.length + 1, 'ball moved up the court');
  assert.equal(m.rally, 1);
});

test('a well-timed swing returns the ball and scores nothing', () => {
  const events = [];
  const m = make((e) => events.push(e));
  let swung = false;
  for (let i = 0; i < 3000 && !swung; i += 1) {
    m.setTilt(Math.max(-1, Math.min(1, m.ball.x / 4.2)));
    m.step(DT);
    if (m.ball.live && m.ball.vz < 0 && m.ball.z < -7.4) {
      m.swing({ tilt: m.player.tilt, power: 0.8 });
      swung = true;
    }
  }
  assert.ok(swung, 'the ball came back to the player');
  advance(m, 1.6);
  const hits = events.filter((e) => e.type === 'hit' && e.by === 0);
  assert.equal(hits.length, 1, 'the player made exactly one return');
  assert.ok(['perfect', 'good'].includes(hits[0].grade), 'a swing inside the window is graded');
});

test('not swinging loses the point to the rival', () => {
  const m = make();
  for (let i = 0; i < 4000 && !m.lastPoint; i += 1) {
    m.setTilt(0);
    m.step(DT);
  }
  assert.ok(m.lastPoint, 'a point was awarded');
  assert.equal(m.lastPoint.side, 1);
});

test('swinging far too early misses', () => {
  const m = make();
  m.swing({ tilt: 0, power: 0.8 });
  for (let i = 0; i < 4000 && !m.lastPoint; i += 1) {
    m.setTilt(0);
    m.step(DT);
  }
  assert.equal(m.lastPoint.side, 1);
  assert.equal(m.lastPoint.reason, 'early');
});

test('a phone-reported stroke overrides the ball-side guess', () => {
  const m = make();
  m.swing({ tilt: 0, power: 0.8, stroke: 'backhand', kind: 'slice' });
  assert.equal(m.player.swingSide, 'backhand');
  assert.equal(m.player.swingKind, 'slice');
  m.swing({ tilt: 0, power: 0.8 });
  assert.equal(m.player.swingSide, null, 'no stroke means work it out from the ball');
});

test('a ball hit into the net gives the point away', () => {
  const m = make();
  m.state = 'rally';
  m.ball = { x: 0, y: 0.5, z: -1, vx: 0, vy: 0, vz: 20, live: true, bounces: 0 };
  for (let i = 0; i < 40 && !m.lastPoint; i += 1) m.step(DT);
  assert.ok(m.lastPoint, 'the net stopped the ball');
  assert.equal(m.lastPoint.reason, 'net');
  assert.equal(m.lastPoint.side, 1);
});

test('four points win a game, four games win the match', () => {
  const m = make();
  for (let game = 0; game < 4; game += 1) {
    for (let point = 0; point < 4; point += 1) {
      // The hot serve can finish the rally during the pause, so this test
      // scores each point directly from a clean rally state.
      m.state = 'rally';
      m.awardPoint(0, 'test');
      advance(m, 2.6);
    }
  }
  assert.equal(m.state, 'over');
  assert.equal(m.winner, 0);
  assert.deepEqual(m.games, [4, 0]);
});

test('the score reads like tennis', () => {
  const m = make();
  assert.deepEqual(m.scoreLines(), ['0', '0']);
  m.points = [1, 2];
  assert.deepEqual(m.scoreLines(), ['15', '30']);
  m.points = [3, 3];
  assert.deepEqual(m.scoreLines(), ['40', '40']);
  m.points = [4, 3];
  assert.deepEqual(m.scoreLines(), ['AD', '40']);
});

test('longest rally is tracked across points', () => {
  const m = make();
  m.rally = 0;
  advance(m, 3);
  assert.ok(m.longestRally >= 1);
  assert.equal(m.longestRally, Math.max(m.longestRally, m.rally));
});

/* ── shot shapes, pickups and grace ──────────────────────────────────────── */

import { SHOTS, SHOT_ORDER, POWERUPS, TOKEN_Y, shotSpeed } from '../shared/tennis.js';

test('the show court is bigger and has eight shot shapes', () => {
  assert.ok(COURT.length > 12, 'the new court is deeper than a normal baseline-to-net');
  assert.ok(COURT.half > 4.115, 'the sidelines are wider');
  assert.equal(SHOT_ORDER.length, 8);
  assert.ok(SHOTS.power.speed > SHOTS.flat.speed, 'the Cannon is the pace option');
  assert.ok(SHOTS.chip.speed < SHOTS.flat.speed, 'the Chip is the touch option');
});

test('force is the main speed input, and serves announce mph', () => {
  const soft = shotSpeed(0.45, SHOTS.flat);
  const hard = shotSpeed(1, SHOTS.flat);
  assert.ok(hard > soft * 1.3, `hard swing ${hard.toFixed(1)} should dwarf a soft one ${soft.toFixed(1)}`);
  const events = [];
  const m = new TennisMatch({ rng: () => 0.5, onEvent: (e) => events.push(e) });
  const serve = events.find((e) => e.type === 'serve');
  assert.ok(serve, 'the constructor starts a serve');
  const actual = Math.hypot(m.ball.vx, m.ball.vy, m.ball.vz);
  assert.ok(Math.abs(serve.speed - actual) < 0.01, `the gun should report the ball, not the requested scalar (${serve.speed} vs ${actual})`);
  assert.equal(serve.speedMph, Math.round(actual * 2.23694));
  assert.ok(serve.speedMph > 50, `the speed gun should show a real serve, saw ${serve.speedMph}`);
  assert.ok(serve.speedKmh > 80);
});

test('Cannon and Chip resolve as distinct heavy and soft returns', () => {
  const events = [];
  const m = new TennisMatch({ doubles: true, rng: () => 0.5, onEvent: (e) => events.push(e) });
  const seat = m.seats[0];
  seat.x = 0;
  seat.swingPower = 1;
  const feed = () => {
    seat.swingAt = m.t;
    seat.swingSide = null;
    m.ball = { x: 0, y: 1, z: -CONTACT_Z, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
  };
  feed();
  seat.swingKind = 'power';
  m.resolveSeat(seat, 0);
  const cannon = [...events].reverse().find((e) => e.type === 'hit' && e.kind === 'power');
  assert.ok(cannon, 'Cannon produces a power hit');
  assert.ok(cannon.speedMph > 60, `Cannon should be heavy, saw ${cannon.speedMph}`);
  assert.ok(Math.abs(cannon.speed - Math.hypot(m.ball.vx, m.ball.vy, m.ball.vz)) < 0.01);

  feed();
  seat.swingKind = 'chip';
  m.resolveSeat(seat, 0);
  const chip = [...events].reverse().find((e) => e.type === 'hit' && e.kind === 'chip');
  assert.ok(chip, 'Chip produces a chip hit');
  assert.ok(chip.speed < cannon.speed, 'the Chip trades pace for touch');
});

test('a lob launches far higher than a drive to the same spot', () => {
  const m = make();
  const from = { x: 0, y: 0.9, z: -CONTACT_Z + 1.8 };
  const target = { x: 0, z: 6 };
  m.launch(from, target, { speed: 18, by: 0, kind: 'flat' });
  const flatVy = m.ball.vy;
  m.launch(from, target, { speed: 18, by: 0, kind: 'lob', clearance: SHOTS.lob.clearance });
  assert.ok(m.ball.vy > flatVy * 1.8, 'the lob climbs much harder');
});

test('a slice bends the ball sideways, a drive does not', () => {
  const m = make();
  m.launch({ x: 0, y: 0.9, z: -CONTACT_Z + 1.8 }, { x: 1.2, z: 6 }, { speed: 18, by: 0, kind: 'slice' });
  assert.notEqual(m.ball.curve, 0);
  const vx0 = m.ball.vx;
  for (let i = 0; i < 20; i += 1) m.step(DT);
  assert.ok(m.ball.vx > vx0, 'side-spin pushes the ball further across');
});

test('a hoop on the flight path folds into the tray', () => {
  const events = [];
  const m = make((e) => events.push(e));
  m.tokens = [{ id: 1, x: 0, y: TOKEN_Y, z: 3, reward: 'fan', taken: false, born: 0 }];
  m.ball = { x: 0, y: 0, z: 2.85, vx: 0, vy: 0, vz: 10, live: true, bounces: 0, curve: 0, dip: 0, owner: 0, kind: 'flat' };
  m.step(DT);
  assert.equal(m.tokens[0].taken, true);
  assert.deepEqual(m.tray[0], ['fan']);
  assert.ok(events.some((e) => e.type === 'token' && e.reward === 'fan'));
});

test('spending a powerup arms its effect and empties the tray', () => {
  const m = make();
  m.tray[0] = ['fan', 'magnet'];
  const power = m.usePowerup(0);
  assert.equal(power.id, 'fan');
  assert.ok(m.fanUntil[0] > m.t, 'the fan window is open');
  assert.deepEqual(m.tray[0], ['magnet']);
  m.usePowerup(0);
  assert.ok(m.assistUntil[0] > m.t, 'the magnet window is open');
  assert.equal(m.usePowerup(0), null, 'an empty tray pays nothing');
});

test('a feather freezes the rival so it cannot return', () => {
  const m = make();
  m.tray[0] = ['feather'];
  m.usePowerup(0);
  assert.ok(m.freezeUntil[1] > m.t);
});

test('a swing just outside reach still connects inside the grace band', () => {
  const events = [];
  const m = make((e) => events.push(e));
  m.state = 'rally';
  m.ball = { x: 2.25, y: 0.8, z: -CONTACT_Z + 0.5, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
  m.player.x = 0;
  m.swing({ tilt: 0, power: 0.8 });
  for (let i = 0; i < 12 && !events.some((e) => e.type === 'hit' || e.type === 'point'); i += 1) m.step(DT);
  assert.ok(events.some((e) => e.type === 'hit' && e.by === 0), 'grace turns a whiff into a return');
  assert.equal(m.lastPoint, null);
});

test('every point deals two hoops, one for each half', () => {
  const m = make();
  assert.equal(m.tokens.length, 2);
  assert.ok(m.tokens.some((t) => t.z > 0));
  assert.ok(m.tokens.some((t) => t.z < 0));
  for (const t of m.tokens) assert.ok(POWERUPS[t.reward], 'a hoop always pays a known powerup');
});


test('doubles seats four players, two a side, each on their own half', () => {
  const m = new TennisMatch({
    doubles: true,
    rng: () => 0.5,
    players: [
      { human: true, name: 'P1' }, { human: true, name: 'P2' },
      { human: true, name: 'P3' }, { human: true, name: 'P4' },
    ],
  });
  assert.equal(m.seats.length, 4);
  assert.deepEqual(m.seats.map((s2) => s2.name), ['P1', 'P2', 'P3', 'P4']);
  m.step(DT);
  assert.ok(m.seats[0].x < m.seats[1].x, 'the near pair is split left/right');
  assert.ok(m.seats[2].x < m.seats[3].x, 'the far pair is split left/right');
});

test('a racket heats up return by return, and five is a banana', () => {
  const m = new TennisMatch({ doubles: true, rng: () => 0.5 });
  const seat = m.seats[0];
  seat.x = 0;
  seat.tilt = 1;
  seat.swingKind = 'slice';
  seat.swingAt = m.t;
  m.ball = { x: 0, y: 0.8, z: -CONTACT_Z + 1.8, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
  m.resolveSeat(seat, 0);
  assert.equal(seat.streak, 1);
  const cold = Math.abs(m.ball.curve);

  seat.streak = 5;
  seat.swingAt = m.t;
  m.ball = { x: 0, y: 0.8, z: -CONTACT_Z + 1.8, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
  m.resolveSeat(seat, 0);
  assert.equal(seat.streak, 5, 'the streak caps at five');
  assert.ok(Math.abs(m.ball.curve) > cold * 1.4, 'five returns bends the ball much harder');
  assert.equal(m.ball.fire, 5);
});


test('doubles seats lean into the step they are taking', () => {
  const m = new TennisMatch({ doubles: true, rng: () => 0.5 });
  m.ball = { x: 4, y: 1, z: 5, vx: 0, vy: 0, vz: 10, live: true, bounces: 0, curve: 0, dip: 0, owner: 0, kind: 'flat' };
  for (let i = 0; i < 6; i += 1) m.step(DT);
  assert.ok(Math.abs(m.seats[3].lean) > 0.05, `the right seat should lean, saw ${m.seats[3].lean.toFixed(2)}`);
  assert.equal(m.seats[0].lean, 0, 'a seat standing still does not lean');
});

test('a doubles partner can bail the side out and count a revive', () => {
  const m = new TennisMatch({
    doubles: true, rng: () => 0.5,
    players: [{ name: 'A', human: true }, { name: 'B', human: true }, { name: 'C' }, { name: 'D' }],
  });
  m.awardPoint(1, 'winner');
  assert.equal(m.down.side, 0, 'the conceding side is down');
  m.state = 'rally';
  m.t += 2;
  m.awardPoint(0, 'winner');
  assert.equal(m.stats.revives, 1, 'the next point from the same side is a bail-out');
  assert.equal(m.summary().revives, 1);
});

test('the first court bounce is judged at floor crossing, not the end of the frame', () => {
  const events = [];
  const match = make((event) => events.push(event));
  match.ball = { x: COURT.half - 0.03, y: 0.01, z: 3, vx: 8, vy: -4, vz: 5, live: true, bounces: 0 };
  match.step(DT);
  const bounce = events.find((event) => event.type === 'bounce');
  assert.ok(bounce && bounce.inCourt);
  assert.ok(bounce.x < COURT.half && match.ball.x > COURT.half);
});


test('a paper court changes once per rally and only on a live, hot, heavy return', () => {
  const hot = { rally: 11, ball: { live: true, fire: 4 }, hit: { type: 'hit', kind: 'power' } };
  assert.equal(canChangeTennisCourt(hot), true);
  assert.equal(canChangeTennisCourt({ ...hot, rally: 10 }), false);
  assert.equal(canChangeTennisCourt({ ...hot, alreadyChanged: true }), false);
  assert.equal(canChangeTennisCourt({ ...hot, ball: { live: false, fire: 5 } }), false);
  assert.equal(canChangeTennisCourt({ ...hot, ball: { live: true, fire: 3 } }), false);
  const perfect = { type: 'hit', kind: 'flat', grade: 'perfect' };
  assert.equal(canChangeTennisCourt({ ...hot, hit: { ...perfect, speed: 31 } }), false);
  assert.equal(canChangeTennisCourt({ ...hot, hit: { ...perfect, speed: 32 } }), true);
  assert.equal(canChangeTennisCourt({ ...hot, hit: { ...perfect, type: 'serve', speed: 40 } }), false);
});

test('court changes cycle through three animations and bring the players back down', () => {
  const changes = [1, 2, 3, 4].map((number) => makeTennisCourtChange(number, false));
  assert.deepEqual(changes.map((change) => change.style), ['fold', 'tear', 'shred', 'fold']);
  for (const change of changes) {
    assert.equal(tennisCourtLift(change, 1), 0);
    change.elapsed = change.duration / 2;
    assert.ok(tennisCourtLift(change, 1) > 0.8);
    change.elapsed = change.duration;
    assert.equal(tennisCourtLift(change, 1), 0);
  }
  const reduced = makeTennisCourtChange(3, true);
  assert.ok(reduced.duration < changes[2].duration);
  reduced.elapsed = reduced.duration / 2;
  assert.equal(tennisCourtLift(reduced, 1), 0);
});
