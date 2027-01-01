import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RaceWheel, tiltFromSample, SwingDetector, MotionReader, strokeFromSwing, kindFromSwing,
} from '../shared/motion.js';

test('gravity decides the lean, so no calibration is needed', () => {
  // Phone upright: gravity straight down the screen.
  assert.ok(Math.abs(tiltFromSample({ a: { x: 0, y: -9.8, z: 0 } })) < 0.01);
  // Tilted so the top edge swings right: gravity gains +x.
  const right = tiltFromSample({ a: { x: 5.6, y: -8, z: 0 } });
  assert.ok(right > 0.4, `expected a right lean, got ${right}`);
  const left = tiltFromSample({ a: { x: -5.6, y: -8, z: 0 } });
  assert.ok(left < -0.4);
});

test('a phone lying flat is not a lean', () => {
  const tilt = tiltFromSample({ a: { x: 0, y: -0.2, z: -9.8 }, gamma: 0 });
  assert.ok(Math.abs(tilt) < 0.01);
});

test('tilt falls back to euler angles when there is no accelerometer', () => {
  assert.ok(tiltFromSample({ gamma: 20 }) > 0.5);
  assert.ok(tiltFromSample({ gamma: -20 }) < -0.5);
});

test('a swing needs speed, travel and brevity', () => {
  const detector = new SwingDetector();
  let now = 0;
  let swing = null;
  // Fast and wide: a swing.
  for (let i = 0; i < 8; i += 1) {
    now += 16;
    swing = detector.update({ yaw: 220, pitch: 40 }, 0.016, now) || swing;
  }
  for (let i = 0; i < 4; i += 1) {
    now += 16;
    swing = detector.update({ yaw: 20, pitch: 4 }, 0.016, now) || swing;
  }
  assert.ok(swing, 'a fast slash registers');
  assert.ok(swing.travel > 25);

  const slow = new SwingDetector();
  now = 0;
  let slowSwing = null;
  for (let i = 0; i < 40; i += 1) {
    now += 16;
    slowSwing = slow.update({ yaw: 40, pitch: 0 }, 0.016, now) || slowSwing;
  }
  assert.equal(slowSwing, null, 'a slow wave is not a swing');
});

test('the detector reports which way the phone swept', () => {
  const detector = new SwingDetector();
  let now = 0;
  let swing = null;
  for (let i = 0; i < 8; i += 1) {
    now += 16;
    swing = detector.update({ yaw: -240, pitch: 0 }, 0.016, now) || swing;
  }
  for (let i = 0; i < 4; i += 1) {
    now += 16;
    swing = detector.update({ yaw: -20, pitch: 0 }, 0.016, now) || swing;
  }
  assert.ok(swing, 'the slash registers');
  assert.equal(swing.direction, -1, 'a leftward sweep keeps its sign');
  assert.ok(swing.lateral > 0.9, 'a flat slash is almost entirely lateral');
});

test('hand plus sweep direction decides forehand or backhand', () => {
  const across = { peak: 300, travel: 60, lateral: 0.92, direction: -1, lift: 2 };
  assert.equal(strokeFromSwing(across, 'right'), 'forehand');
  assert.equal(strokeFromSwing(across, 'left'), 'backhand');
  assert.equal(strokeFromSwing({ ...across, direction: 1 }, 'right'), 'backhand');
  assert.equal(
    strokeFromSwing({ ...across, lateral: 0.05 }, 'right'),
    null,
    'a straight up-or-down chop has no side, so the court falls back to the ball',
  );
  assert.equal(strokeFromSwing(null, 'right'), null);
});

test('the plane of the swing picks the shot shape', () => {
  assert.equal(kindFromSwing({ lateral: 0.85, lift: 60 }), 'flat');
  assert.equal(kindFromSwing({ lateral: 0.2, lift: 40 }), 'topspin');
  assert.equal(kindFromSwing({ lateral: 0.2, lift: -40 }), 'slice');
  assert.equal(kindFromSwing(null), 'flat');
});

test('a harder swing hits harder, and is still capped', () => {
  const reader = new MotionReader();
  const gentle = reader.power({ peak: 160 });
  const fierce = reader.power({ peak: 700 });
  assert.ok(fierce > gentle, 'a faster phone means a heavier ball');
  assert.ok(gentle >= 0.5 && fierce <= 1, 'power stays in range');
});

test('a one-sample spike is not a swing', () => {
  const detector = new SwingDetector();
  let swing = null;
  swing = detector.update({ yaw: 600, pitch: 0 }, 0.016, 16) || swing;
  for (let i = 0; i < 10; i += 1) {
    swing = detector.update({ yaw: 10, pitch: 0 }, 0.016, 32 + i * 16) || swing;
  }
  assert.equal(swing, null);
});

import { OneEuroFilter, shapeAim, shotFromGesture, aimFromSample } from '../shared/motion.js';

test('the one-euro filter smooths jitter but follows a fast flick', () => {
  const filter = new OneEuroFilter({ minCutoff: 1, beta: 0.08 });
  let slow = 0;
  for (let i = 0; i < 30; i += 1) slow = filter.filter(0.5 + (i % 2 ? 0.02 : -0.02), 0.016);
  assert.ok(Math.abs(slow - 0.5) < 0.02, 'a steady hold settles close to the truth');

  filter.reset();
  filter.filter(0, 0.016);
  const fast = filter.filter(1, 0.016);
  assert.ok(fast > 0.1, 'a flick survives the filter instead of being smeared away');
});

test('aim has a deadzone in the middle and expo toward the edges', () => {
  assert.equal(shapeAim(0.01), 0);
  assert.equal(shapeAim(-0.01), 0);
  assert.ok(shapeAim(0.5) < 0.5, 'the middle is finer than the raw tilt');
  assert.ok(shapeAim(1) > 0.95, 'full lock still reaches the edge');
  const aim = aimFromSample({ a: { x: 6, y: -7.5, z: 0 }, beta: 0 });
  assert.ok(aim.x > 0.1);
});

test('the swing shape names the shot, and an armed shot wins', () => {
  assert.equal(shotFromGesture({ peak: 700, lateral: 0.5, lift: 30 }), 'smash');
  assert.equal(shotFromGesture({ peak: 260, lateral: 0.3, lift: 40 }), 'lob');
  assert.equal(shotFromGesture({ peak: 250, lateral: 0.3, lift: -40 }), 'drop');
  assert.equal(shotFromGesture({ peak: 400, lateral: 0.3, lift: 20 }), 'topspin');
  assert.equal(shotFromGesture({ peak: 400, lateral: 0.3, lift: -20 }), 'slice');
  assert.equal(shotFromGesture({ peak: 400, lateral: 0.9, lift: 0 }), 'flat');
  assert.equal(shotFromGesture({ peak: 700, lateral: 0.5, lift: 30 }, 'lob'), 'lob');
});

test('tennis directional gate rejects back-and-forth fidgeting', () => {
  const detector = new SwingDetector({ onThreshold: 235, offThreshold: 85, minTravel: 32, minDirectional: 29, minCoherence: 0.82 });
  for (let i = 0; i < 12; i++) assert.equal(detector.update({ yaw: i % 2 ? -330 : 330 }, 0.01, i * 10), null);
  assert.equal(detector.update({}, 0.01, 120), null);
  for (let i = 0; i < 12; i++) detector.update({ yaw: 330 }, 0.01, 200 + i * 10);
  assert.ok(detector.update({}, 0.01, 320)?.sweep > 29);
});

test('air hockey aim: full range from a natural grip, zeroed to how the phone is held', async () => {
  const { MotionReader } = await import('../shared/motion.js');
  const r = new MotionReader();
  let t = 0;
  const feed = (beta, gamma, n = 60) => { for (let i = 0; i < n; i++) { t += 16; r.update({ beta, gamma }, t); } };
  feed(45, 0);
  assert.ok(Math.abs(r.aimY) < 0.05, 'a phone held at 45° is the middle of the table');
  feed(45, 30);
  assert.ok(r.aimX > 0.7, `a firm tilt reaches the side rail (${r.aimX.toFixed(2)})`);
  feed(75, 0);
  assert.ok(r.aimY > 0.8, `tipping the nose up pushes the mallet (${r.aimY.toFixed(2)})`);
  r.recentre();
  feed(75, 0);
  assert.ok(Math.abs(r.aimY) < 0.05, 'recentre re-zeroes the grip');
});

test('portrait steering stays centered and symmetric with either gravity convention', () => {
  for (const sign of [-1, 1]) {
    const read = x => tiltFromSample({ a: { x: sign * x, y: -9 * sign, z: 0 } });
    assert.ok(Math.abs(read(0)) < 0.001);
    assert.ok(Math.abs(read(0.01)) < 0.01);
    assert.ok(read(2) > 0.3 && read(2) < 0.5);
    assert.equal(read(-2), -read(2));
  }
});

test('linear acceleration alone cannot steer against the orientation reading', () => {
  assert.ok(tiltFromSample({ a: { x: -6, y: -7 }, hasGravity: false, gamma: 20 }) > 0.5);
});

test('race steering absorbs resting tremor, holds deliberate turns and recentres on reconnect', () => {
  for (const hz of [30, 60, 120]) {
    const wheel = new RaceWheel();
    let t = 0;
    const at = gamma => wheel.update({ t: t += 1000 / hz, gamma });
    assert.equal(at(6), 0);
    for (let i = 0; i < hz; i++) assert.equal(at(6 + 2 * Math.sin(i)), 0);
    for (let i = 0; i < hz * 5; i++) at(17);
    assert.ok(Math.abs(at(17) - 8.5 / 19.5) < 0.01);
    for (let i = 0; i < hz / 4; i++) at(-20);
    assert.ok(at(-20) < -0.98);
    t += 600;
    assert.equal(at(20), 0);
    wheel.reset();
    assert.equal(at(-20), 0);
  }
});
