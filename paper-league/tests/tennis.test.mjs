import test from 'node:test';
import assert from 'node:assert/strict';
import { TennisMatch, COURT, CONTACT_Z } from '../shared/tennis.js';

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

/* ── 2v2 doubles with per-player split screen ───────────────────────────────
 * Ported from Kaleydo's own e2e checks (scripts/e2e/split-test.mjs and
 * doubles-net-e2e.mjs): one view per person at the screen, a net player who
 * swings at a ball they can reach takes it and the partner does not also hit
 * it, a ball they cannot reach is left to the partner, and a far-side player's
 * controls read from their own end of the court.
 */

import {
  DOUBLES, REACH, GRACE, SWING_WINDOW, PERFECT_WINDOW, LATE_WINDOW,
  viewLayout, viewSign, worldTilt, toView, seatTeam, seatRole,
} from '../shared/tennis.js';

const ALL_BOTS = [{}, {}, {}, {}];
const humansAt = (...slots) => [0, 1, 2, 3].map((i) => ({ human: slots.includes(i), name: `P${i + 1}` }));

function doubles(players = ALL_BOTS, onEvent = () => {}) {
  return new TennisMatch({ doubles: true, rng: () => 0.5, aiSkill: 0.9, players, onEvent });
}

/** A far-side shot from their baseline to a spot on the near half. */
function feedNear(m, target, { kind = 'flat', speed = 22, fromX = 0 } = {}) {
  m.state = 'rally';
  m.launch({ x: fromX, y: 1, z: DOUBLES.back.depth }, target, {
    speed, by: 1, kind, arc: SHOTS[kind].arc, clearance: SHOTS[kind].clearance,
  });
}

test('split screen: one forward view per human, in seat order, far seats flipped', () => {
  const one = viewLayout([0], 1920, 1080);
  assert.equal(one.views.length, 1);
  assert.deepEqual([one.views[0].x, one.views[0].y, one.views[0].w, one.views[0].h], [0, 0, 1920, 1080]);
  assert.equal(one.views[0].flip, false);
  assert.equal(one.score, null);
  assert.equal(viewLayout([2], 1920, 1080).views[0].flip, true, 'a lone far-side human looks from the far end');

  // Two humans on opposite sides of the net: side by side, the far one flipped.
  const two = viewLayout([2, 0], 1920, 1080);
  assert.deepEqual(two.views.map((v) => v.slot), [0, 2]);
  assert.deepEqual(two.views.map((v) => [v.x, v.w, v.h]), [[0, 960, 1080], [960, 960, 1080]]);
  assert.deepEqual(two.views.map((v) => v.flip), [false, true]);
  assert.deepEqual(viewLayout([0, 1], 1080, 1920).views.map((v) => [v.y, v.h]), [[0, 960], [960, 960]], 'a tall screen stacks two views');

  // Three: 2×2 with the fourth tile kept for the score.
  const three = viewLayout([0, 1, 3], 1280, 720);
  assert.equal(three.grid, 4);
  assert.deepEqual(three.views.map((v) => [v.slot, v.x, v.y, v.w, v.h]), [[0, 0, 0, 640, 360], [1, 640, 0, 640, 360], [3, 0, 360, 640, 360]]);
  assert.deepEqual(three.score, { x: 640, y: 360, w: 640, h: 360 });

  // Four: 2×2, every seat its own tile, teams and roles as seated.
  const four = viewLayout([3, 2, 1, 0], 1280, 720);
  assert.deepEqual(four.views.map((v) => v.slot), [0, 1, 2, 3]);
  assert.deepEqual(four.views.map((v) => v.team), [0, 0, 1, 1]);
  assert.deepEqual(four.views.map((v) => v.role), ['back', 'net', 'back', 'net']);
  assert.deepEqual(four.views.map((v) => v.flip), [false, false, true, true]);
  assert.equal(four.score, null);

  assert.deepEqual(viewLayout([1, 1, 9, -1], 800, 600).views.map((v) => v.slot), [1], 'duplicates and bad slots are dropped');
  assert.deepEqual(viewLayout([], 800, 600).views.map((v) => v.slot), [0], 'nobody seated still shows seat 0');
});

test('far-side input is mirrored: a lean to your own right moves you right on your own screen', () => {
  for (const slot of [0, 1, 2, 3]) {
    assert.equal(seatTeam(slot), slot < 2 ? 0 : 1);
    assert.equal(viewSign(slot), slot < 2 ? 1 : -1);
    const moved = toView(seatTeam(slot), worldTilt(slot, 1), 0);
    assert.ok(moved.x > 0, `slot ${slot}: a right lean must read as screen-right in its own view`);
  }
  assert.equal(seatRole(0), 'back');
  assert.equal(seatRole(3), 'net');

  const m = doubles(humansAt(0, 1, 2, 3));
  m.ball.live = false; // hold the serve: only the feet move
  for (const slot of [0, 1, 2, 3]) m.setTilt(1, slot);
  advance(m, 1.5);
  assert.ok(m.seats[0].x > m.seats[0].homeX + 2, 'the near baseline player ran to world +x');
  assert.ok(m.seats[2].x < m.seats[2].homeX - 2, 'the far baseline player ran to world -x...');
  assert.ok(toView(1, m.seats[2].x, 0).x > toView(1, m.seats[2].homeX, 0).x, '...which is right on their own screen');

  // Aim reads the same way: a far player leaning right hits to their right, toward the near court.
  const far = m.seats[2];
  far.tilt = 1;
  far.swingKind = 'flat';
  const aimFar = m.aimTarget({ side: 'forehand', power: 0.8, perfect: true }, far, 1);
  assert.ok(aimFar.x < 0 && aimFar.z < 0, `far aim should be world -x and -z, got ${aimFar.x.toFixed(1)}, ${aimFar.z.toFixed(1)}`);
  const near = m.seats[0];
  near.tilt = 1;
  near.swingKind = 'flat';
  const aimNear = m.aimTarget({ side: 'forehand', power: 0.8, perfect: true }, near, 0);
  assert.ok(aimNear.x > 0 && aimNear.z > 0);

  // A far right-hander's forehand side is their own right (world -x).
  const events = [];
  const f = doubles(humansAt(2), (e) => events.push(e));
  const seat = f.seats[2];
  seat.x = 0;
  seat.swingAt = f.t;
  f.ball = { x: -1.2, y: 1, z: 13.2, vx: 0, vy: 0, vz: 10, live: true, bounces: 1, curve: 0, dip: 0, owner: 0, kind: 'flat' };
  f.resolveSeat(seat, 1);
  assert.equal(events.find((e) => e.type === 'hit')?.stroke, 'forehand');
});

test('the teammate cue picks the partner best placed to return the ball', () => {
  // A low drive at the net player: theirs to volley.
  let m = doubles();
  feedNear(m, { x: 1.9, z: -10 });
  assert.equal(m.cueFor(0), 1, 'net player takes a ball hit at them');
  assert.equal(m.cueFor(1), null, 'nobody on the hitting side is cued');

  // A lob over the net player: the baseline partner's.
  m = doubles();
  feedNear(m, { x: 1.7, z: -13.5 }, { kind: 'lob', speed: 17 });
  assert.equal(m.flightPlan().contact[1], undefined, 'the lob clears the net player\'s reach');
  assert.equal(m.cueFor(0), 0, 'the baseline partner takes the lob');

  // A bot at the net keeps a ball hit straight at it, but steps aside for a
  // human partner who can make a ball it would have to stretch for.
  m = doubles(humansAt(0));
  feedNear(m, { x: 1.9, z: -10 });
  assert.equal(m.cueFor(0), 1, 'a ball right at the bot is still the bot\'s');
  m = doubles(humansAt(0));
  feedNear(m, { x: -1.4, z: -10 });
  assert.equal(m.cueFor(0), 0, 'a stretch for the bot is the human\'s ball');
  m = doubles();
  feedNear(m, { x: -1.4, z: -10 });
  assert.equal(m.cueFor(0), 1, 'two bots: the first in line who can reach it');

  // A ball sailing wide: nobody is cued, the bots leave it, and the line calls it.
  const events = [];
  m = doubles(ALL_BOTS, (e) => events.push(e));
  feedNear(m, { x: COURT.doublesHalf + 2.5, z: -10 });
  assert.equal(m.flightPlan().out, true);
  assert.equal(m.cueFor(0), null);
  advance(m, 2);
  assert.equal(events.filter((e) => e.type === 'hit' && e.by === 0).length, 0, 'nobody plays a ball going out');
  assert.equal(m.lastPoint.side, 0);
  assert.equal(m.lastPoint.reason, 'out');
});

test('overlapping swings resolve to exactly one contact', () => {
  const events = [];
  const m = doubles(humansAt(0, 1), (e) => events.push(e));
  feedNear(m, { x: 1.0, z: -10.5 });
  // Both partners swing at the same ball as it reaches the net player.
  for (let i = 0; i < 600 && m.ball.z > -3.4; i += 1) m.step(DT);
  m.swing({ slot: 0, tilt: 0, power: 0.8 });
  m.swing({ slot: 1, tilt: 0, power: 0.8 });
  for (let i = 0; i < 120 && !events.some((e) => e.type === 'hit'); i += 1) m.step(DT);
  advance(m, 0.3);
  const hits = events.filter((e) => e.type === 'hit' && e.by === 0);
  assert.equal(hits.length, 1, 'one clear contact, not two');
  assert.equal(hits[0].seat, 1, 'the first in line (the net player) makes it');
  assert.ok(hits[0].volley, 'met before the bounce: a volley');
  assert.ok(events.some((e) => e.type === 'yield' && e.seat === 0 && e.to === 1), 'the partner\'s swing is spent, not replayed');
  assert.equal(m.seats[0].swingAt, -9);
  assert.equal(m.seats[1].swingAt, -9);
  assert.ok(m.ball.vz > 0, 'the ball is going back over the net');
});

test('a net player cannot take a lob over their head; the partner behind them plays it', () => {
  const events = [];
  const m = doubles(humansAt(1), (e) => events.push(e));
  feedNear(m, { x: 1.7, z: -13.5 }, { kind: 'lob', speed: 17 });
  // A blind swing as the lob sails over the net player.
  for (let i = 0; i < 900 && m.ball.z > -4.9; i += 1) m.step(DT);
  m.swing({ slot: 1, tilt: 0, power: 0.8 });
  for (let i = 0; i < 400 && !events.some((e) => e.type === 'hit' || e.type === 'point'); i += 1) m.step(DT);
  const hits = events.filter((e) => e.type === 'hit');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].seat, 0, 'the baseline partner made the return');
  assert.equal(hits.filter((h) => h.seat === 1).length, 0, 'the swing at an unreachable lob takes nothing');
});

test('the court is a little bigger and doubles plays the alley', () => {
  assert.ok(COURT.length >= 16, `baseline-to-net ${COURT.length}`);
  assert.ok(COURT.doublesHalf - COURT.half >= 0.9, 'a doubles alley each side');
  assert.ok(DOUBLES.back.depth - DOUBLES.net.depth >= 7, 'room between the net player and the baseline player');
  assert.ok(DOUBLES.back.depth + DOUBLES.back.band > COURT.length, 'the baseline player can drop back past the line');

  const bounceAt = (doublesMode, x) => {
    const events = [];
    const m = new TennisMatch({ doubles: doublesMode, rng: () => 0.5, onEvent: (e) => events.push(e) });
    m.state = 'rally';
    // A ball dropping onto the far half from just above the court.
    m.ball = { x, y: 0.05, z: 9, vx: 0, vy: -3, vz: 8, live: true, bounces: 0, curve: 0, dip: 0, owner: 0, kind: 'flat' };
    for (let i = 0; i < 10 && !events.some((e) => e.type === 'bounce'); i += 1) m.step(DT);
    return { bounce: events.find((e) => e.type === 'bounce'), point: m.lastPoint };
  };
  const alley = (COURT.half + COURT.doublesHalf) / 2;
  const inAlley = bounceAt(true, alley);
  assert.ok(inAlley.bounce.inCourt && inAlley.bounce.alley, 'an alley bounce is in for doubles');
  assert.equal(inAlley.point, null);
  const wide = bounceAt(true, COURT.doublesHalf + 0.15);
  assert.equal(wide.bounce.inCourt, false);
  assert.deepEqual([wide.point.side, wide.point.reason], [1, 'out'], 'just past the doubles line is out');
  const solo = bounceAt(false, alley);
  assert.equal(solo.point.reason, 'out', 'the alley is still out in the solo game');
});

test('swing timing and reach are a little more generous', () => {
  assert.ok(REACH + GRACE >= 3.4, `reach ${REACH + GRACE} (was 3.15)`);
  assert.ok(SWING_WINDOW >= 0.4, 'swing window (was 0.34 s)');
  assert.ok(PERFECT_WINDOW >= 0.21, 'perfect window (was 0.19 s)');
  assert.ok(LATE_WINDOW >= 0.15, 'a phone swing that lands just after the ball still connects');

  // Late: the ball reaches the baseline player before the swing does.
  const late = [];
  let m = doubles(humansAt(0), (e) => late.push(e));
  feedNear(m, { x: -1.6, z: -14 }, { kind: 'lob', speed: 17 });
  for (let i = 0; i < 900 && !m.flightPlan().offers.get(0)?.firstAt; i += 1) m.step(DT);
  assert.ok(m.flightPlan().offers.get(0)?.firstAt, 'the ball came into reach');
  advance(m, 0.1);
  m.swing({ slot: 0, tilt: 0, power: 0.8 });
  m.step(DT);
  const lateHit = late.find((e) => e.type === 'hit' && e.seat === 0);
  assert.ok(lateHit, 'a swing 0.1 s late still connects');
  assert.equal(lateHit.late, true);

  // Early: a swing 0.38 s ahead of the ball (outside the old 0.34 s window).
  const early = [];
  m = doubles(humansAt(0), (e) => early.push(e));
  feedNear(m, { x: -1.6, z: -14 }, { kind: 'lob', speed: 17 });
  const arrive = m.flightPlan().contact[0].t;
  for (let i = 0; i < 900 && m.t < arrive - 0.38; i += 1) m.step(DT);
  m.swing({ slot: 0, tilt: 0, power: 0.8 });
  for (let i = 0; i < 120 && !early.some((e) => e.type === 'hit'); i += 1) m.step(DT);
  assert.ok(early.some((e) => e.type === 'hit' && e.seat === 0), 'an early swing inside the wider window connects');
});

test('a dropped phone hands its seat to a bot until it reconnects', () => {
  const events = [];
  const m = doubles(humansAt(0), (e) => events.push(e));
  assert.equal(m.setAuto(0, true), true);
  assert.ok(events.some((e) => e.type === 'auto' && e.seat === 0 && e.on));
  assert.equal(m.setAuto(1, true), false, 'a bot seat has nothing to hand over');
  feedNear(m, { x: 1.7, z: -13.5 }, { kind: 'lob', speed: 17 });
  for (let i = 0; i < 600 && !events.some((e) => e.type === 'hit'); i += 1) m.step(DT);
  assert.equal(events.find((e) => e.type === 'hit')?.seat, 0, 'the bot covers the empty seat');

  m.setAuto(0, false);
  events.length = 0;
  feedNear(m, { x: 1.7, z: -13.5 }, { kind: 'lob', speed: 17 });
  for (let i = 0; i < 600 && !m.lastPoint; i += 1) m.step(DT);
  assert.equal(events.filter((e) => e.type === 'hit' && e.by === 0).length, 0, 'back in human hands: no swing, no return');
});

test('an all-bot doubles match plays out with volleys, lobs and both partners hitting', () => {
  let seed = 7;
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const events = [];
  const m = new TennisMatch({ doubles: true, rng, aiSkill: 0.58, onEvent: (e) => events.push(e) });
  for (let i = 0; i < 60 * 900 && m.state !== 'over'; i += 1) m.step(1 / 60);
  assert.equal(m.state, 'over');
  const hits = events.filter((e) => e.type === 'hit');
  for (const slot of [0, 1, 2, 3]) assert.ok(hits.some((h) => h.seat === slot), `seat ${slot} hit the ball`);
  assert.ok(hits.some((h) => h.volley && h.role === 'net'), 'net players volley');
  assert.ok(hits.some((h) => h.kind === 'lob'), 'someone lobs');
  assert.ok(m.longestRally >= 6, `rallies happen (longest ${m.longestRally})`);
  assert.ok(events.some((e) => e.type === 'bounce' && e.alley), 'the alley gets used');
});
