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
