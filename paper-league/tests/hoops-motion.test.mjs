import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HoopsMotion, HOOPS_MOTION, timingInfo, releaseErrors, tapRelease, tapMeter, meterBands, meterMax,
} from '../shared/hoops-motion.js';
import { gradeRelease, solveShot, STATIONS } from '../shared/hoops.js';

/** Build a phone packet. `t` is the phone's own monotonic timestamp. */
function packet(t, { beta = 60, gamma = 0, alpha = 0, rate = 0 } = {}) {
  return { t, beta, gamma, alpha, a: { x: 0, y: 0, z: 9.81 }, r: { x: rate, y: 0, z: 0 } };
}

function calibrated(opts = {}) {
  const motion = new HoopsMotion(opts);
  for (let i = 0; i < HOOPS_MOTION.calibrationSamples; i += 1) {
    motion.addCalibrationSample(packet(100 + i, { beta: 60, gamma: 0, alpha: 10 }));
  }
  assert.equal(motion.calibrated, true);
  return motion;
}

/**
 * Play a full shot at 100 Hz: settle at the grip, tip the phone back to the
 * set point, then flick forward at `speed` deg/s. `turn` turns the phone (yaw)
 * while it is still low. Returns every reading and the release.
 */
function shot(motion, {
  start = 1000, set = 38, speed = 420, turn = 0, raiseMs = 380, armed = true,
} = {}) {
  if (armed) motion.arm();
  const readings = [];
  let t = start;
  const at = (beta, alpha = 10 - turn, rate = 0) => {
    t += 10;
    const r = motion.update(packet(t, { beta, alpha, rate }), t);
    readings.push(r);
    return r;
  };
  for (let i = 0; i < 8; i += 1) at(60);
  const steps = Math.round(raiseMs / 10);
  for (let i = 1; i <= steps; i += 1) at(60 + (set * i) / steps);
  for (let i = 0; i < 4; i += 1) at(60 + set);
  // Forward flick: the pitch falls at `speed` deg/s for 120 ms.
  let beta = 60 + set;
  for (let i = 0; i < 12; i += 1) {
    beta -= speed / 100;
    at(beta, 10 - turn, -speed);
  }
  for (let i = 0; i < 6; i += 1) at(beta);
  const release = readings.find((r) => r?.release)?.release || null;
  return { readings, release, t };
}

test('a natural raise and flick releases one ball with a near-perfect reading', () => {
  const motion = calibrated();
  const { readings, release } = shot(motion);
  assert.ok(readings.some((r) => r?.raise), 'tipping back past the grip starts the raise');
  assert.ok(release, 'the forward flick releases');
  assert.equal(readings.filter((r) => r?.release).length, 1, 'exactly one release');
  assert.ok(Math.abs(release.arc) < 0.15, `set point reads near ideal (${release.arc})`);
  assert.ok(Math.abs(release.power) < 0.2, `flick speed reads near ideal (${release.power})`);
  assert.ok(Math.abs(release.aim) < 0.1);
  assert.equal(gradeRelease(release).grade, 'perfect');
  assert.equal(motion.state, 'idle', 'empty hands after the release');
});

test('the release meter climbs with the raise and paints a perfect band around the ideal set', () => {
  const motion = calibrated();
  const { readings } = shot(motion);
  const meters = readings.filter((r) => r && r.phase === 'raising').map((r) => r.meter);
  assert.ok(meters.length > 5);
  for (let i = 1; i < meters.length; i += 1) assert.ok(meters[i] >= meters[i - 1] - 1e-9, 'monotonic while raising');
  const bands = meterBands();
  assert.ok(bands.perfect[0] < bands.ideal && bands.ideal < bands.perfect[1]);
  assert.ok(bands.good[0] < bands.perfect[0] && bands.perfect[1] < bands.good[1]);
  const fire = meterBands({ fire: 1.35 });
  assert.ok(fire.perfect[1] - fire.perfect[0] > bands.perfect[1] - bands.perfect[0], 'On Fire widens the window');
  assert.ok(Math.abs(bands.ideal - HOOPS_MOTION.idealRise / meterMax()) < 1e-9);
});

test('arc comes from the set height and power from the flick speed', () => {
  const flat = shot(calibrated(), { set: 16 }).release;
  const high = shot(calibrated(), { set: 58 }).release;
  assert.ok(flat.arc < -0.6, `a low set is flat (${flat.arc})`);
  assert.ok(high.arc > 0.6, `a tall set is high (${high.arc})`);

  const soft = shot(calibrated(), { speed: 230 }).release;
  const hard = shot(calibrated(), { speed: 820 }).release;
  assert.ok(soft.power < -0.6, `a lazy flick is short (${soft.power})`);
  assert.ok(hard.power > 0.6, `a hard flick is long (${hard.power})`);

  // The same errors fly the way they read: soft falls short, hard flies long.
  const station = STATIONS[2];
  const still = () => 0.5;
  const shortShot = solveShot({ station, power: -1, rng: still });
  const longShot = solveShot({ station, power: 1.25, rng: still });
  assert.equal(shortShot.made, false);
  assert.equal(longShot.made, false);
  assert.ok(shortShot.speed < longShot.speed);
});

test('left/right aim comes from the direction the phone points before the raise', () => {
  const right = shot(calibrated(), { turn: 12 }).release;
  const left = shot(calibrated(), { turn: -12 }).release;
  assert.ok(right.aim > 0.5, `turning right aims right (${right.aim})`);
  assert.ok(left.aim < -0.5, `turning left aims left (${left.aim})`);
  const station = STATIONS[2];
  const still = () => 0.5;
  const wide = solveShot({ station, aim: 1.2, rng: still });
  assert.ok(wide.velocity.x > 0.1, 'a right aim launches right');
});

test('a fast cock-back never shoots; only a forward flick does', () => {
  const motion = calibrated();
  motion.arm();
  let t = 1000;
  const out = [];
  for (let i = 0; i < 8; i += 1) { t += 10; out.push(motion.update(packet(t, { beta: 60 }), t)); }
  // Whip the phone back 50° in 100 ms with a big gyro reading.
  for (let i = 1; i <= 10; i += 1) {
    t += 10;
    out.push(motion.update(packet(t, { beta: 60 + i * 5, rate: 500 }), t));
  }
  assert.ok(out.every((r) => !r?.release), 'tipping back is the raise, not a release');
  assert.equal(motion.state, 'raising');
});

test('a ball must sit at the grip once, so a follow-through is not the next raise', () => {
  const motion = calibrated();
  const first = shot(motion);
  assert.ok(first.release);
  // The rack feeds the next ball while the phone is still up high.
  motion.arm();
  let t = first.t;
  const out = [];
  for (let i = 0; i < 10; i += 1) { t += 10; out.push(motion.update(packet(t, { beta: 100 }), t)); }
  assert.ok(out.every((r) => !r?.raise), 'no raise until the phone comes back down');
  assert.equal(motion.primed, false);
  const second = shot(motion, { start: t, armed: false });
  assert.ok(second.release, 'after settling, the next raise and flick shoot');
});

test('empty hands can never release, and duplicate timestamps are ignored', () => {
  const motion = calibrated();
  const none = shot(motion, { armed: false });
  assert.equal(none.release, null, 'no ball, no shot');
  const m2 = calibrated();
  m2.arm();
  assert.ok(m2.update(packet(2000, { beta: 60 }), 2000));
  assert.equal(m2.update(packet(2000, { beta: 60 }), 2000), null, 'duplicate packet');
  assert.equal(m2.update(packet(1990, { beta: 60 }), 2000), null, 'out-of-order packet');
});

test('a raise that sinks back down lowers the ball and keeps it in hand', () => {
  const motion = calibrated();
  motion.arm();
  let t = 1000;
  const step = (beta) => { t += 10; return motion.update(packet(t, { beta }), t); };
  for (let i = 0; i < 5; i += 1) step(60);
  let raised = false;
  for (let i = 1; i <= 20; i += 1) raised = step(60 + i) ?.raise || raised;
  assert.equal(raised, true);
  let lowered = false;
  for (let i = 20; i >= 0; i -= 1) lowered = step(60 + i)?.lower || lowered;
  assert.equal(lowered, true);
  assert.equal(motion.state, 'held');
});

test('practice flicks personalise the ideal flick speed, within limits', () => {
  const motion = calibrated();
  const before = motion.idealRate;
  motion.learnFlick(300);
  motion.learnFlick(320);
  motion.learnFlick(310);
  assert.ok(motion.idealRate < before, 'a gentle shooter gets a gentler ideal');
  const soft = releaseErrors({ rise: 38, rate: 310, aimDeg: 0 }, motion);
  assert.ok(Math.abs(soft.power) < 0.26, `their own flick now reads near ideal (${soft.power})`);
  const wild = calibrated();
  for (let i = 0; i < 5; i += 1) wild.learnFlick(5000);
  assert.ok(wild.idealRate <= 640, 'a wild practice flick cannot move the window off the map');
});

test('the tap/keyboard fallback reads the hold as the set point', () => {
  const idealMs = (HOOPS_MOTION.idealRise / 62) * 1000;
  const good = tapRelease(idealMs, 0);
  assert.equal(gradeRelease(good).grade, 'perfect');
  assert.ok(tapRelease(idealMs * 0.4).arc < -0.5, 'let go early: flat');
  assert.ok(tapRelease(idealMs * 1.6).arc > 0.5, 'hold too long: high');
  assert.ok(tapRelease(idealMs, 1).aim > 0.5, 'arrow keys aim');
  assert.ok(tapMeter(idealMs) > 0.5 && tapMeter(idealMs) < 0.7);
  assert.equal(tapMeter(100000), 1);
});

test('a stale phone report is detected against arrival time, not the phone clock', () => {
  const motion = calibrated();
  motion.arm();
  motion.update(packet(1000, { beta: 60 }), 50);
  assert.equal(motion.isStale(200, 280), false);
  assert.equal(motion.isStale(400, 280), true);
  motion.disarm();
  assert.equal(motion.isStale(400, 280), false, 'empty hands are never stale');
});

test('recalibration forgets the old grip and starts with empty hands', () => {
  const motion = calibrated();
  motion.arm();
  motion.update(packet(5000, { beta: 60 }), 5000);
  motion.beginCalibration();
  assert.equal(motion.calibrated, false);
  assert.equal(motion.state, 'idle');
  for (let i = 0; i < HOOPS_MOTION.calibrationSamples; i += 1) {
    motion.addCalibrationSample(packet(10 + i, { beta: 40, alpha: 350 }));
  }
  assert.equal(motion.calibrated, true);
  assert.equal(Math.round(motion.grip.beta), 40);
  assert.ok(Math.abs(motion.update(packet(100, { beta: 40, alpha: 350 }), 100).aim) < 0.01,
    'a fresh phone clock is accepted and yaw is relative to the new grip');
});

test('timing labels survive for older readers', () => {
  assert.equal(timingInfo(0).label, 'CLEAN');
  assert.equal(timingInfo(-0.5).label, 'EARLY');
  assert.equal(timingInfo(0.5).label, 'LATE');
  assert.equal(timingInfo(-2).timing, -1);
});

test('dip to pick up needs a sustained reach and cannot release an empty hand', () => {
  const m = calibrated();
  const step = (t, beta) => m.update(packet(t, { beta }), t);
  assert.ok(!step(200, 40).grab);
  assert.ok(!step(260, 60).grab);
  assert.ok(!step(300, 46).grab);
  assert.ok(step(400, 46).grab);
  m.arm();
  assert.ok(step(420, 45).primed);
  assert.ok(step(600, 88).raise);
  assert.ok(!step(620, 87).release);
});

test('a normal finish ignores sideways wrist speed and duplicate pitch readings', () => {
  for (const hz of [30, 60, 100, 120]) {
    const m = calibrated();
    m.arm();
    const shots = [];
    for (let i = 0; i < hz; i++) {
      const t = 1000 * i / hz;
      const beta = 60 + Math.min(38, Math.max(0, (t - 100) * .1)) - Math.min(56, Math.max(0, (t - 600) * .48));
      const sample = packet(1000 + t, { beta, alpha: 10 });
      sample.r.y = t >= 600 ? 1100 : 0;
      for (const delay of [0, 3]) {
        const result = m.update({ ...sample, t: sample.t + delay }, t + delay);
        if (result?.release) shots.push(result.release);
      }
    }
    assert.equal(shots.length, 1);
    assert.ok(Math.abs(shots[0].power) < 0.26, hz + ' Hz ' + shots[0].power);
  }
});
