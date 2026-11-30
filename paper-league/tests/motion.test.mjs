import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tiltFromSample, SwingDetector, MotionReader, strokeFromSwing, kindFromSwing,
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
