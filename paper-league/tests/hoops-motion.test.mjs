import test from 'node:test';
import assert from 'node:assert/strict';
import { HoopsMotion, HOOPS_MOTION, timingInfo } from '../shared/hoops-motion.js';

/** Build a phone packet. `t` is the phone's own monotonic timestamp. */
function packet(t, { beta = 60, gamma = 0, accel = 9.81, rate = 0, dx = 0, noAccel = false } = {}) {
  return {
    t,
    beta,
    gamma,
    a: noAccel ? null : { x: dx, y: 0, z: accel },
    r: { x: rate, y: 0, z: 0 },
  };
}

function calibrated() {
  const motion = new HoopsMotion();
  for (let i = 0; i < HOOPS_MOTION.calibrationSamples; i += 1) {
    motion.addCalibrationSample(packet(100 + i, { beta: 60, gamma: 4 }));
  }
  assert.equal(motion.calibrated, true);
  return motion;
}

/** Feed one packet whose phone timestamp and arrival are the same instant. */
function feed(motion, now, opts = {}) {
  return motion.update(packet(now, opts), now);
}

test('timing labels split at the clean window', () => {
  assert.equal(timingInfo(0).label, 'CLEAN');
  assert.equal(timingInfo(-0.2).label, 'CLEAN');
  assert.equal(timingInfo(0.2).label, 'CLEAN');
  assert.equal(timingInfo(-0.21).label, 'EARLY');
  assert.equal(timingInfo(0.21).label, 'LATE');
  assert.equal(timingInfo(-2).timing, -1);
});

test('a deliberate down-and-out dip grabs, returning through the grip lifts, and a snap releases cleanly', () => {
  const motion = calibrated();

  // Walking / tremor: a ten-degree lean with a normal step bump is ignored.
  let reading = feed(motion, 1000, { beta: 50, accel: 9.81 });
  assert.equal(reading.grab, undefined);
  assert.equal(motion.state, 'ready');

  // A shallow dip with no real acceleration is also ignored.
  reading = feed(motion, 1010, { beta: 40, accel: 9.81 });
  assert.equal(motion.state, 'ready');

  // The real dip: 25 degrees away from the grip plus a solid bump. It has to
  // survive the confirmation window so a single footfall cannot gather a ball.
  reading = feed(motion, 1020, { beta: 35, accel: 15.4, dx: 2 });
  assert.equal(reading.arming, true);
  assert.equal(motion.state, 'ready');
  reading = feed(motion, 1065, { beta: 35, accel: 15.4, dx: 2 });
  assert.equal(reading.grab, true);
  assert.equal(motion.state, 'held');

  // The phone comes back through the calibrated grip: the lift opens.
  reading = feed(motion, 1070, { beta: 59, accel: 9.81 });
  assert.equal(reading.lift, true);
  assert.equal(motion.state, 'lifting');

  // A wrist snap 420 ms after the lift is clean. The phone timestamp is the
  // only clock used; the late arrival here must not change the label.
  const sample = packet(1490, { beta: 62, rate: 280, accel: 9.81 });
  reading = motion.update(sample, 2400);
  assert.ok(reading.release);
  assert.equal(reading.release.timing, 0);
  assert.equal(reading.release.clean, true);
  assert.equal(reading.release.label, 'CLEAN');
  assert.equal(motion.state, 'ready');
  assert.equal(motion.lastRelease.liftMs, 420);
});

test('a vigorous back-and-forth shake never gathers a ball', () => {
  const motion = calibrated();
  let now = 9500;
  // Alternating the pitch direction every 20 ms produces a large dip and a
  // large jolt, but never holds one vector for the 40 ms confirmation beat.
  for (let i = 0; i < 20; i += 1) {
    feed(motion, now, { beta: i % 2 ? 80 : 20, accel: 15, dx: i % 2 ? -2 : 2 });
    now += 20;
  }
  assert.equal(motion.state, 'ready');
  const steady = feed(motion, now, { beta: 60 });
  assert.equal(steady.grab, undefined);
});

test('early and late snaps map short and long instead of depending on swing strength', () => {
  const early = calibrated();
  feed(early, 2000, { beta: 35, accel: 15 });
  feed(early, 2050, { beta: 35, accel: 15 });
  feed(early, 2060, { beta: 60 });
  const earlyRelease = feed(early, 2250, { beta: 60, rate: 280 }).release;
  assert.ok(earlyRelease.timing < 0, 'a snap 190 ms after lift is early');

  const late = calibrated();
  feed(late, 3000, { beta: 35, accel: 15 });
  feed(late, 3050, { beta: 35, accel: 15 });
  feed(late, 3060, { beta: 60 });
  const lateRelease = feed(late, 3650, { beta: 60, rate: 280 }).release;
  assert.ok(lateRelease.timing > 0, 'a snap 590 ms after lift is late');
});

test('the down-and-out dip also works when it shows up as roll', () => {
  const motion = calibrated();
  // The phone stays at the calibrated pitch but rolls 22 degrees out to the rack.
  feed(motion, 4500, { beta: 60, gamma: 26, accel: 15 });
  let reading = feed(motion, 4545, { beta: 60, gamma: 26, accel: 15 });
  assert.equal(reading.grab, true);
  assert.ok(Math.abs(motion.grabGamma) > 20);

  // It comes back toward the neutral grip, which opens the lift window.
  reading = feed(motion, 4550, { beta: 60, gamma: 6 });
  assert.equal(reading.lift, true);
  const release = feed(motion, 4975, { beta: 61, gamma: 6, rate: 280 }).release;
  assert.ok(release);
});

test('duplicate timestamps and repeat flicks with empty hands can never fire twice', () => {
  const motion = calibrated();
  feed(motion, 4000, { beta: 35, accel: 15 });
  feed(motion, 4045, { beta: 35, accel: 15 });
  feed(motion, 4050, { beta: 60 });
  const release = feed(motion, 4470, { beta: 60, rate: 300 }).release;
  assert.ok(release);

  const duplicate = feed(motion, 4470, { beta: 60, rate: 300 });
  assert.equal(duplicate, null, 'same phone timestamp is stale');

  const repeat = feed(motion, 4500, { beta: 60, rate: 300 });
  assert.equal(repeat.release, undefined, 'empty hand has nothing to release');
  assert.equal(repeat.phase, 'ready');
});

test('a long lift relaxes to held; a snap still requires a fresh lift', () => {
  const motion = calibrated();
  feed(motion, 5000, { beta: 35, accel: 15 });
  feed(motion, 5045, { beta: 35, accel: 15 });
  feed(motion, 5050, { beta: 60 });
  const reset = feed(motion, 7000, { beta: 60 });
  assert.equal(reset.reset, true);
  assert.equal(motion.state, 'held');
  const empty = feed(motion, 7010, { beta: 60, rate: 300 });
  assert.equal(empty.release, undefined);
});

test('orientation-only or linear-only phones cannot fake a wrist snap', () => {
  const motion = calibrated();
  // Orientation-only: no acceleration, just a large pitch change.
  let reading = feed(motion, 8000, { beta: 35, noAccel: true });
  assert.equal(reading.grab, undefined);
  assert.equal(motion.state, 'ready');
  reading = feed(motion, 8010, { beta: 60, noAccel: true, rate: 0 });
  assert.equal(reading.release, undefined);

  // Linear acceleration without gravity sits at zero at rest; the old code
  // treated that as a 9.81 m/s² jolt.
  const linear = {
    ...packet(8100, { beta: 35, accel: 0 }),
    hasGravity: false,
  };
  reading = motion.update(linear, 8100);
  assert.equal(reading.grab, undefined);
  assert.equal(motion.state, 'ready');
});

test('a stale phone report is detected against arrival time, not the phone clock', () => {
  const motion = calibrated();
  const now = Date.now();
  motion.update(packet(700, { beta: 35, accel: 15 }), now);
  motion.update(packet(745, { beta: 35, accel: 15 }), now + 45);
  assert.equal(motion.state, 'held');
  assert.equal(motion.isStale(now + 100), false);
  assert.equal(motion.isStale(now + 500), true);
});

test('recalibration forgets the old grip, starts in READY and accepts a fresh phone clock', () => {
  const motion = calibrated();
  feed(motion, 9000, { beta: 35, accel: 15 });
  feed(motion, 9045, { beta: 35, accel: 15 });
  assert.equal(motion.state, 'held');
  motion.beginCalibration();
  assert.equal(motion.calibrated, false);
  assert.equal(motion.state, 'ready');
  for (let i = 0; i < HOOPS_MOTION.calibrationSamples; i += 1) {
    motion.addCalibrationSample(packet(800 + i, { beta: 75, gamma: -8 }));
  }
  assert.equal(motion.calibrated, true);
  assert.ok(Math.abs(motion.grip.beta - 75) < 0.001);
  const fresh = feed(motion, 120, { beta: 76 });
  assert.ok(fresh, 'a restarted phone clock is not rejected');
});

test('a hard linear bump during a lift does not release without wrist rotation', () => {
  const motion = calibrated();
  feed(motion, 1000, { beta: 35, accel: 15.4, dx: 2 });
  assert.ok(feed(motion, 1050, { beta: 35, accel: 15.4, dx: 2 }).grab);
  assert.ok(feed(motion, 1100, { beta: 59 }).lift);
  assert.equal(feed(motion, 1520, { beta: 62, accel: 35, rate: 0 }).release, undefined);
  assert.ok(feed(motion, 1540, { beta: 62, rate: 280 }).release);
});
