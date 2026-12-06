import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IslesRun,
  ISLES,
  ISLES_MODES,
  RING_COURSE,
  throwPower,
} from '../shared/isles.js';

test('a plane has to be thrown, and a second throw cannot happen in the air', () => {
  const run = new IslesRun({ mode: 'rings' });
  assert.equal(run.state, 'ready');
  assert.equal(run.plane.speed, 0);
  run.step(1 / 60);
  assert.equal(run.plane.speed, 0, 'nothing moves before the throw');

  const speed = run.launch({ power: 0.8 });
  assert.equal(run.state, 'flying');
  assert.ok(speed > ISLES_MODES.rings.launchSpeed);
  assert.equal(run.launch({ power: 1 }), null, 'a plane in the air cannot be launched again');
});

test('the course has eighteen hoops and the last pass opens the landing window', () => {
  const events = [];
  const run = new IslesRun({ mode: 'rings', onEvent: (e) => events.push(e) });
  assert.equal(run.ringTotal, RING_COURSE.length);
  assert.equal(run.ringTotal, 18);
  run.launch({ power: 0.9 });

  for (const hoop of RING_COURSE) {
    run.plane.x = hoop.x;
    run.plane.y = hoop.y;
    run.plane.z = hoop.z;
    run.step(1 / 60);
  }

  assert.equal(run.ringsPassed, 18);
  assert.equal(run.landingWindow, true);
  assert.equal(run.guide().x, run.config().strip.x, 'the compass hands off to the strip');
  assert.equal(run.guide().z, run.config().strip.z);
  assert.ok(events.some((e) => e.type === 'window'));
  assert.ok(events.filter((e) => e.type === 'ring').length === 18);
});

test('a slow, level touch on the strip lands and earns a grade', () => {
  const run = new IslesRun({ mode: 'rings' });
  run.launch({ power: 0.7 });
  const strip = run.strip();
  run.plane.x = strip.x;
  run.plane.z = strip.z;
  run.plane.y = ISLES.floor;
  run.plane.speed = 2.2;
  run.plane.yaw = strip.dir;
  const result = run.touchdown(0.2);
  assert.equal(result.landed, true);
  assert.ok(result.grade > 60, `grade ${result.grade} should be high`);
  assert.equal(run.state, 'landed');
  assert.equal(run.summary().landings, 1);
  assert.equal(run.summary().landed, true);
  assert.equal(run.summary().bestLanding, result.grade);
});

test('a full keyboard dive is shallow enough to land', () => {
  const run = new IslesRun({ mode: 'landing' });
  run.launch({ power: 0.6 });
  const strip = run.strip();
  run.plane.x = strip.x;
  run.plane.z = strip.z;
  run.plane.speed = 2.2;
  run.plane.yaw = strip.dir;
  const result = run.touchdown(-2.6);
  assert.equal(result.landed, true, 'holding down into the strip should not be rejected as too hot');
});

test('missing the strip ends a landing trial as a crash', () => {
  const run = new IslesRun({ mode: 'landing' });
  assert.equal(run.config().timed, true);
  assert.equal(run.config().time, ISLES_MODES.landing.time);
  run.launch({ power: 0.6 });
  const off = run.strip().halfW + 1;
  run.plane.x = run.strip().x + Math.cos(run.strip().dir) * off;
  run.plane.z = run.strip().z + Math.sin(run.strip().dir) * off;
  run.plane.y = ISLES.floor;
  run.plane.speed = 2;
  const result = run.touchdown(0.2);
  assert.equal(result.landed, false);
  assert.equal(run.state, 'crashed');
  assert.equal(run.guide().z, run.config().strip.z, 'landing mode guides to the strip');
  assert.match(run.summary().reason, /strip|lined up|hot/);
});

test('free flight has no clock, and leaving the desk is a crash', () => {
  const run = new IslesRun({ mode: 'free' });
  assert.equal(run.config().timed, false);
  run.launch({ power: 0.7 });
  const before = run.time;
  run.step(0.5);
  assert.equal(run.time, before, 'free flight never counts down');

  run.plane.x = ISLES.desk.halfX + 2;
  run.step(1 / 30);
  assert.equal(run.state, 'crashed');
  assert.equal(run.reason, 'off the desk');
  assert.equal(run.summary().sport, 'isles');
  assert.equal(run.summary().landed, false);
});

test('the throw power grows with the hold and the swing', () => {
  assert.equal(throwPower(0, 0), 0.3);
  assert.ok(throwPower(1.4, 9) > 0.95);
  assert.ok(throwPower(0.7, 4) > throwPower(0.2, 0));
});
