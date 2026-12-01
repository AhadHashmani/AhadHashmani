import test from 'node:test';
import assert from 'node:assert/strict';
import { TennisMatch, COURT } from '../shared/tennis.js';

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

import { SHOTS, POWERUPS, TOKEN_Y } from '../shared/tennis.js';

test('a lob launches far higher than a drive to the same spot', () => {
  const m = make();
  const from = { x: 0, y: 0.9, z: -9.4 };
  const target = { x: 0, z: 6 };
  m.launch(from, target, { speed: 18, by: 0, kind: 'flat' });
  const flatVy = m.ball.vy;
  m.launch(from, target, { speed: 18, by: 0, kind: 'lob', clearance: SHOTS.lob.clearance });
  assert.ok(m.ball.vy > flatVy * 1.8, 'the lob climbs much harder');
});

test('a slice bends the ball sideways, a drive does not', () => {
  const m = make();
  m.launch({ x: 0, y: 0.9, z: -9.4 }, { x: 1.2, z: 6 }, { speed: 18, by: 0, kind: 'slice' });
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
  m.ball = { x: 2.25, y: 0.8, z: -8.9, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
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
  m.ball = { x: 0, y: 0.8, z: -9.4, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
  m.resolveSeat(seat, 0);
  assert.equal(seat.streak, 1);
  const cold = Math.abs(m.ball.curve);

  seat.streak = 5;
  seat.swingAt = m.t;
  m.ball = { x: 0, y: 0.8, z: -9.4, vx: 0, vy: 0, vz: -10, live: true, bounces: 0, curve: 0, dip: 0, owner: 1, kind: 'flat' };
  m.resolveSeat(seat, 0);
  assert.equal(seat.streak, 5, 'the streak caps at five');
  assert.ok(Math.abs(m.ball.curve) > cold * 1.4, 'five returns bends the ball much harder');
  assert.equal(m.ball.fire, 5);
});
