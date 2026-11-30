import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionReader, tiltFromSample } from '../shared/motion.js';

test('a phone can re-centre its tilt and the screen applies the offset', () => {
  const sample = { a: { x: 4, y: -6, z: 2 }, gamma: 20 };
  const raw = tiltFromSample(sample);
  assert.ok(Math.abs(raw) > 0.5, 'the raw lean is a real lean');

  const reader = new MotionReader();
  let first = 0;
  for (let i = 0; i < 60; i += 1) first = reader.update({ ...sample, cal: 0 }, 1000 + i * 16).tilt;
  assert.ok(Math.abs(first - raw) < 0.03, 'an uncalibrated phone shows the real lean');

  const centred = new MotionReader();
  const cal = tiltFromSample({ a: sample.a });
  let second = 0;
  for (let i = 0; i < 60; i += 1) second = centred.update({ ...sample, cal }, 1000 + i * 16).tilt;
  assert.ok(Math.abs(second) < 0.02, 'a calibrated phone reads level');
});

test('an absurd calibration offset stays inside full lock instead of spinning', () => {
  const reader = new MotionReader();
  let tilt = 0;
  for (let i = 0; i < 120; i += 1) tilt = reader.update({ a: { x: 0, y: -9, z: 0 }, cal: 99 }, 1000 + i * 16).tilt;
  assert.ok(Number.isFinite(tilt));
  assert.ok(tilt >= -1 && tilt <= 1);
  assert.ok(tilt < -0.99);
});
