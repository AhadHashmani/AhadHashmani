import test from 'node:test';
import assert from 'node:assert/strict';
import { createMotionSwing, summariseStill, toDeviceFrame, toScreenFrame, MOTION } from '../shared/golf-motion.js';

/* ── synthetic sample streams ─────────────────────────────────────────────── */

function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

const easeRate = (u, T) => (u <= 0 || u >= 1 ? 0 : (Math.PI / (2 * T)) * Math.sin(Math.PI * u));

/**
 * A swing in screen-frame angles (deg, right-handed, + = back).
 * Returns { z(t), x(t), y(t) } angular RATES in deg/s for t in seconds.
 */
function swingProfile({ peak = 100, address = 0.35, back = 0.7, top = 0.08, down = 0.28, through = 0.4, twist = 0, tip = 0, endShare = -0.6 } = {}) {
  const t1 = address, t2 = t1 + back, t3 = t2 + top, t4 = t3 + down, t5 = t4 + through;
  const end = endShare * peak;
  return {
    duration: t5 + 0.2,
    z(t) {
      if (t < t1) return 0;
      if (t < t2) return peak * easeRate((t - t1) / back, back);
      if (t < t3) return 0;
      if (t < t4 + through) {
        const T = down + through; // one smooth sweep from peak to end
        return (end - peak) * easeRate((t - t3) / T, T);
      }
      return 0;
    },
    // Off-axis rotation spread over the forward pass.
    y(t) { return t >= t3 && t < t4 ? twist / down : 0; },
    x(t) { return t >= t3 && t < t4 ? tip / down : 0; },
  };
}
// easeRate is d/dt of ease() over a window of length T: (π / 2T) sin(πu), so
// each phase integrates to exactly its angle.

function stream(profile, { hz = 60, jitterMs = 0, noise = 0, seed = 7, handed = 'right', orientation = 0, start = 1000, gravity = true } = {}) {
  const r = rng(seed);
  const out = [];
  const dt = 1 / hz;
  for (let t = 0; t <= profile.duration; t += dt) {
    const tt = t + (jitterMs ? (r() - 0.5) * jitterMs / 1000 : 0);
    let sx = profile.x(tt) + noise * gauss(r);
    let sy = profile.y(tt) + noise * gauss(r);
    let sz = profile.z(tt) + noise * gauss(r);
    if (handed === 'left') { sz = -sz; sy = -sy; } // a mirrored body
    const d = toDeviceFrame({ x: sx, y: sy, z: sz }, orientation);
    out.push({
      t: start + tt * 1000,
      // the gyro's own bias lives in the device frame (same as still())
      rotationRate: { alpha: d.z + BIAS.z, beta: d.x + BIAS.x, gamma: d.y + BIAS.y },
      accelerationIncludingGravity: gravity ? { x: 0, y: 9.81, z: 0.3 } : null,
      orientation,
    });
  }
  return out;
}

const BIAS = { x: -0.2, y: 0.1, z: 0.3 };

function still(n = 60, hz = 60, { noise = 0.4, seed = 3, start = 0 } = {}) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({
    t: start + (i * 1000) / hz,
    rotationRate: { alpha: BIAS.z + noise * gauss(r), beta: BIAS.x + noise * gauss(r), gamma: BIAS.y + noise * gauss(r) },
    accelerationIncludingGravity: { x: 0, y: 9.81, z: 0.3 },
  }));
}

function run(samples, { handed = 'right', gentle = false, club = 'iron', calibrate = true, releaseAt = null } = {}) {
  const m = createMotionSwing({ handed, gentle, club });
  if (calibrate) assert.equal(m.calibrate(still()).ok, true);
  const events = [...m.arm(samples[0].t - 1)];
  for (const s of samples) {
    if (releaseAt !== null && s.t >= releaseAt) { events.push(...m.release(s.t)); releaseAt = null; }
    events.push(...m.sample(s, handed));
    if (events.some((e) => e.type === 'commit' || e.type === 'cancel')) break;
  }
  return { m, events, commit: events.find((e) => e.type === 'commit'), cancel: events.find((e) => e.type === 'cancel') };
}

/* ── tests ────────────────────────────────────────────────────────────────── */

test('a full swing commits once with full-ish power and an on-line accuracy', () => {
  const { events, commit } = run(stream(swingProfile({ peak: MOTION.fullBack })));
  assert.ok(commit, 'expected a commit');
  assert.equal(events.filter((e) => e.type === 'commit').length, 1);
  assert.ok(commit.power > 0.93 && commit.power <= 1.12, `power ${commit.power}`);
  assert.ok(Math.abs(commit.accuracy) < 0.12, `accuracy ${commit.accuracy}`);
  assert.ok(commit.tempo > MOTION.tempoSlow && commit.tempo < MOTION.tempoFast, `tempo ${commit.tempo}`);
  const backs = events.filter((e) => e.type === 'backswing').map((e) => e.backswing);
  assert.ok(Math.max(...backs) > 0.9 && Math.max(...backs) <= 1.12);
  assert.ok(backs.every((b) => b >= 0 && b <= 1.12));
});

test('power follows the calibrated backswing amplitude (half swing ≈ half power)', () => {
  const half = run(stream(swingProfile({ peak: MOTION.fullBack / 2 }))).commit;
  const full = run(stream(swingProfile({ peak: MOTION.fullBack }))).commit;
  assert.ok(half && full);
  assert.ok(Math.abs(half.power - 0.5) < 0.06, `half ${half.power}`);
  assert.ok(full.power / half.power > 1.8 && full.power / half.power < 2.2);
});

test('an overhit backswing gives >1 power, capped at 1.12, with an accuracy cost', () => {
  const c = run(stream(swingProfile({ peak: MOTION.fullBack * 1.3 }))).commit;
  assert.ok(c);
  assert.ok(c.power > 1.05 && c.power <= 1.12, `power ${c.power}`);
  assert.ok(Math.abs(c.accuracy) >= 0.3, `accuracy ${c.accuracy}`);
});

test('pure jitter and tremor never commit (10 s at 100 Hz, several seeds)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = rng(seed);
    const m = createMotionSwing({});
    m.calibrate(still());
    const ev = [...m.arm(0)];
    for (let i = 0; i < 1000; i++) {
      const t = i * 10;
      const tremor = 12 * Math.sin(2 * Math.PI * 9 * t / 1000 + seed) + 6 * Math.sin(2 * Math.PI * 6.3 * t / 1000);
      ev.push(...m.sample({ t: t + 1, rotationRate: { alpha: tremor + 4 * gauss(r), beta: 5 * gauss(r), gamma: 5 * gauss(r) }, orientation: 0 }));
    }
    assert.equal(ev.filter((e) => e.type === 'commit').length, 0, `seed ${seed} committed`);
    assert.equal(ev.filter((e) => e.type === 'cancel' && e.reason !== 'timeout').length, 0);
  }
});

test('incidental shakes and fidgets (fast back-and-forth) never commit', () => {
  for (const hz of [2.2, 3, 4.5, 7, 11]) {
    const m = createMotionSwing({});
    m.calibrate(still());
    const ev = [...m.arm(0)];
    for (let i = 0; i < 600; i++) {
      const t = i * 1000 / 120;
      // bursts of a large shake: 0.6 s on, 0.4 s off
      const on = (t % 1000) < 600;
      const rate = on ? 220 * Math.sin(2 * Math.PI * hz * t / 1000) : 0;
      ev.push(...m.sample({ t: t + 1, rotationRate: { alpha: rate, beta: 0, gamma: 0 }, orientation: 0 }));
    }
    assert.equal(ev.filter((e) => e.type === 'commit').length, 0, `${hz} Hz shake committed`);
  }
});

test('handling (slowly tilting the phone back and returning it) never commits', () => {
  // 40° back over 1.5 s, a look at the screen, then back to address over 1.8 s.
  const p = swingProfile({ peak: 40, back: 1.5, top: 0.4, down: 1.8, through: 0.01, endShare: 0 });
  const { commit, cancel } = run(stream(p));
  assert.equal(commit, undefined);
  assert.ok(cancel && cancel.reason === 'too-slow', `cancel ${cancel?.reason}`);
});

test('a slow, deliberate small swing gives a small, proportional putt power', () => {
  const powers = [];
  for (const peak of [4, 8, 16]) {
    const c = run(stream(swingProfile({ peak, back: 0.55, top: 0.12, down: 0.45, through: 0.3 })), { club: 'putter' }).commit;
    assert.ok(c, `putt with a ${peak}° backswing should commit`);
    powers.push(c.power);
    assert.ok(Math.abs(c.accuracy) < 0.25, `putt accuracy ${c.accuracy}`);
  }
  assert.ok(powers[0] > 0.035 && powers[0] < 0.1, `4° putt ${powers[0]}`);
  assert.ok(powers[0] < powers[1] && powers[1] < powers[2], `monotonic ${powers}`);
  const ratio = powers[2] / powers[0];
  assert.ok(ratio > 3.3 && ratio < 4.7, `16°/4° ratio ${ratio}`);
});

test('putting is repeatable: the same small stroke with sensor noise lands within a narrow band', () => {
  const p = swingProfile({ peak: 12, back: 0.5, top: 0.1, down: 0.4, through: 0.3 });
  const powers = [1, 2, 3, 4, 5, 6].map((seed) => run(stream(p, { noise: 1.2, seed, hz: 100 }), { club: 'putter' }).commit.power);
  const spread = Math.max(...powers) - Math.min(...powers);
  assert.ok(spread < 0.02, `spread ${spread} of ${powers}`);
});

test('the same swing sampled at 60 Hz, 120 Hz and jittery 90 Hz gives ~the same power', () => {
  const p = swingProfile({ peak: 95 });
  const a = run(stream(p, { hz: 60 })).commit;
  const b = run(stream(p, { hz: 120 })).commit;
  const c = run(stream(p, { hz: 90, jitterMs: 3, seed: 11 })).commit;
  assert.ok(a && b && c);
  assert.ok(Math.abs(a.power - b.power) < 0.02, `60 Hz ${a.power} vs 120 Hz ${b.power}`);
  assert.ok(Math.abs(a.power - c.power) < 0.03, `60 Hz ${a.power} vs jittery ${c.power}`);
  assert.ok(Math.abs(a.accuracy - b.accuracy) < 0.03);
  // and a putt
  const pp = swingProfile({ peak: 10, back: 0.5, top: 0.1, down: 0.4, through: 0.3 });
  const pa = run(stream(pp, { hz: 60 }), { club: 'putter' }).commit;
  const pb = run(stream(pp, { hz: 120 }), { club: 'putter' }).commit;
  assert.ok(Math.abs(pa.power - pb.power) < 0.01, `putt ${pa.power} vs ${pb.power}`);
});

test('left-handed mirrored input gives the same power and accuracy', () => {
  const p = swingProfile({ peak: 110, twist: 14, tip: 6 });
  const r = run(stream(p), { handed: 'right' }).commit;
  const l = run(stream(p, { handed: 'left' }), { handed: 'left' }).commit;
  assert.ok(r && l);
  assert.ok(Math.abs(r.power - l.power) < 0.005, `${r.power} vs ${l.power}`);
  assert.ok(Math.abs(r.accuracy - l.accuracy) < 0.005, `${r.accuracy} vs ${l.accuracy}`);
  // a lefty with the right-hand setting swings the "wrong way" and is told so
  const wrong = run(stream(p, { handed: 'left' }), { handed: 'right' });
  assert.equal(wrong.commit, undefined);
  assert.equal(wrong.cancel?.reason, 'wrong-way');
});

test('screen orientation is normalised (landscape gives the same result)', () => {
  const p = swingProfile({ peak: 100, twist: 18 });
  const portrait = run(stream(p, { orientation: 0 })).commit;
  const land = run(stream(p, { orientation: 90 })).commit;
  const landR = run(stream(p, { orientation: -90 })).commit;
  assert.ok(Math.abs(portrait.power - land.power) < 0.005);
  assert.ok(Math.abs(portrait.accuracy - land.accuracy) < 0.005, `${portrait.accuracy} vs ${land.accuracy}`);
  assert.ok(Math.abs(portrait.accuracy - landR.accuracy) < 0.005);
  assert.ok(Math.abs(portrait.accuracy) > 0.1, 'the twist registered');
  const v = { x: 1, y: 2, z: 3 };
  const back = toScreenFrame(toDeviceFrame(v, 90), 90);
  assert.ok(Math.abs(back.x - 1) < 1e-9 && Math.abs(back.y - 2) < 1e-9);
});

test('modest off-axis rotation becomes a modest, signed accuracy error; tiny wobble is free', () => {
  const clean = run(stream(swingProfile({ peak: 110, twist: 3 }))).commit;
  const open = run(stream(swingProfile({ peak: 110, twist: 20 }))).commit;
  const shut = run(stream(swingProfile({ peak: 110, twist: -20 }))).commit;
  const wild = run(stream(swingProfile({ peak: 110, twist: 120 }))).commit;
  assert.ok(Math.abs(clean.accuracy) < 0.08, `clean ${clean.accuracy}`);
  assert.ok(open.accuracy > 0.2 && open.accuracy < 0.5, `open ${open.accuracy}`);
  assert.ok(shut.accuracy < -0.2 && shut.accuracy > -0.5, `shut ${shut.accuracy}`);
  assert.ok(wild.accuracy <= MOTION.offMax + 0.1, `capped ${wild.accuracy}`);
  assert.ok(Math.abs(open.power - clean.power) < 0.01, 'off-axis does not change power');
});

test('releasing before the forward pass cancels with no shot', () => {
  const p = swingProfile({ peak: 100 });
  const samples = stream(p);
  // release at the top of the backswing (address 0.35 s + back 0.7 s)
  const { commit, cancel } = run(samples, { releaseAt: samples[0].t + 1000 });
  assert.equal(commit, undefined);
  assert.equal(cancel?.reason, 'released');
  // explicit cancel API
  const m = createMotionSwing({});
  m.arm(0);
  assert.deepEqual(m.cancel('orientation'), { type: 'cancel', reason: 'orientation' });
  assert.equal(m.cancel('again'), null, 'cancel is idempotent');
});

test('releasing during the forward pass still lets the strike land (short grace)', () => {
  const p = swingProfile({ peak: 100 });
  const samples = stream(p);
  const topAt = samples[0].t + (0.35 + 0.7 + 0.08) * 1000;
  const { commit } = run(samples, { releaseAt: topAt + 130 });
  assert.ok(commit, 'expected the strike to land inside the release grace');
});

test('seated / small-gesture mode scales thresholds: a small swing reads as a big one', () => {
  const p = swingProfile({ peak: 50, back: 0.5, down: 0.3 });
  const normal = run(stream(p)).commit;
  const gentle = run(stream(p), { gentle: true }).commit;
  assert.ok(normal && gentle);
  assert.ok(gentle.power > normal.power * 2, `gentle ${gentle.power} vs normal ${normal.power}`);
  assert.ok(gentle.power > 0.75);
  // and jitter still never commits in gentle mode
  const m = createMotionSwing({ gentle: true });
  m.calibrate(still());
  const ev = [...m.arm(0)];
  const r = rng(9);
  for (let i = 0; i < 800; i++) ev.push(...m.sample({ t: i * 12 + 1, rotationRate: { alpha: 8 * Math.sin(i * 0.7) + 3 * gauss(r), beta: 0, gamma: 0 }, orientation: 0 }));
  assert.equal(ev.filter((e) => e.type === 'commit').length, 0);
});

test('gyro bias is removed by calibration', () => {
  const p = swingProfile({ peak: 70 });
  const biased = stream(p).map((s) => ({ ...s, rotationRate: { ...s.rotationRate, alpha: s.rotationRate.alpha + 6 } }));
  const m = createMotionSwing({});
  const cal = m.calibrate(still(60, 60, { noise: 0.3 }).map((s) => ({ ...s, rotationRate: { ...s.rotationRate, alpha: s.rotationRate.alpha + 6 } })));
  assert.equal(cal.ok, true);
  const ev = [...m.arm(biased[0].t - 1)];
  for (const s of biased) { ev.push(...m.sample(s)); if (ev.some((e) => e.type === 'commit')) break; }
  const c = ev.find((e) => e.type === 'commit');
  const ref = run(stream(p)).commit;
  assert.ok(c && Math.abs(c.power - ref.power) < 0.02, `biased ${c?.power} vs ${ref.power}`);
});

test('calibration rejects missing, short or moving captures', () => {
  assert.equal(summariseStill([]).reason, 'no-data');
  assert.equal(summariseStill(still(5)).reason, 'too-short');
  const moving = still(60).map((s, i) => ({ ...s, rotationRate: { alpha: 40 * Math.sin(i / 3), beta: 0, gamma: 0 } }));
  assert.equal(summariseStill(moving).reason, 'moving');
  const ok = summariseStill(still(60));
  assert.equal(ok.ok, true);
  assert.ok(ok.rateHz > 55 && ok.rateHz < 65);
  assert.ok(ok.gravity && ok.flat === false);
});

test('arming partway into a backswing keeps the calibrated strike point (gravity address angle)', () => {
  const m = createMotionSwing({});
  m.calibrate(still()); // neutral gravity: straight down the screen (+y)
  // Phone rotated +20° about z (backswing for a right-hander): gravity turns −20° in the device frame.
  const a = -20 * Math.PI / 180;
  const g = { x: 9.81 * Math.cos(Math.PI / 2 + a), y: 9.81 * Math.sin(Math.PI / 2 + a), z: 0.3 };
  for (let i = 0; i < 40; i++) m.sample({ t: i * 10, rotationRate: { alpha: 0, beta: 0, gamma: 0 }, accelerationIncludingGravity: g });
  m.arm(400);
  assert.ok(Math.abs(m.state().theta - 20) < 1.5, `address angle ${m.state().theta}`);
});

test('a sensor gap (page hidden) cancels an armed swing; samples while idle do nothing', () => {
  const m = createMotionSwing({});
  assert.deepEqual(m.sample({ t: 5, rotationRate: { alpha: 300, beta: 0, gamma: 0 } }), []);
  m.arm(0);
  m.sample({ t: 10, rotationRate: { alpha: 0, beta: 0, gamma: 0 } });
  const ev = m.sample({ t: 900, rotationRate: { alpha: 0, beta: 0, gamma: 0 } });
  assert.deepEqual(ev, [{ type: 'cancel', reason: 'sensor-gap' }]);
  assert.equal(m.armed(), false);
});

test('a brisk but real swing (0.32 s backswing, 0.15 s downswing) still commits; a flick costs accuracy', () => {
  const brisk = run(stream(swingProfile({ peak: 120, back: 0.32, top: 0.05, down: 0.15, through: 0.15 }), { hz: 120 })).commit;
  assert.ok(brisk, 'brisk swing should commit');
  assert.ok(brisk.power > 0.8);
  const normal = run(stream(swingProfile({ peak: 120 }))).commit;
  assert.ok(brisk.tempo > normal.tempo);
});

test('swinging forward first (no backswing) never commits', () => {
  const p = swingProfile({ peak: -15, back: 0.4, top: 0.05, down: 0.3 });
  const { commit } = run(stream(p));
  assert.equal(commit, undefined);
});

test('adaptive swing plane supports a wrist swing about the phone side axis', () => {
  const motion = createMotionSwing({ adaptivePlane: true });
  assert.ok(motion.calibrate(still()).ok);
  motion.arm(999);
  const readings = stream(swingProfile({ peak: 100 }));
  const events = readings.flatMap((sample) => motion.sample({
    ...sample,
    rotationRate: { alpha: BIAS.z, beta: sample.rotationRate.alpha - BIAS.z + BIAS.x, gamma: BIAS.y },
  }));
  const commits = events.filter((event) => event.type === 'commit');
  assert.equal(commits.length, 1);
  assert.ok(commits[0].peakDeg > 90);
});

/* ── free axis: swings that are not a clean single-gyro-axis rotation ─────── */

/** A swing whose rotation turns about `axis(t)` (screen frame, any 3D direction, may change). */
function axisStream(profile, axisAt, opts = {}) {
  const base = { ...profile };
  const along = (t) => profile.z(t);
  const unit = (v) => { const n = Math.hypot(v.x, v.y, v.z) || 1; return { x: v.x / n, y: v.y / n, z: v.z / n }; };
  return stream({
    duration: base.duration,
    x: (t) => along(t) * unit(axisAt(t)).x + profile.x(t),
    y: (t) => along(t) * unit(axisAt(t)).y + profile.y(t),
    z: (t) => along(t) * unit(axisAt(t)).z,
  }, opts);
}

function runFree(samples, { handed = 'right', config } = {}) {
  const m = createMotionSwing({ handed, adaptivePlane: true, config });
  assert.equal(m.calibrate(still()).ok, true);
  const events = [...m.arm(samples[0].t - 1)];
  for (const s of samples) events.push(...m.sample(s));
  return { events, commit: events.find((e) => e.type === 'commit'), cancel: events.find((e) => e.type === 'cancel') };
}

test('free axis: a diagonal swing (no single gyro axis) commits with full power', () => {
  for (const axis of [{ x: 1, y: 1, z: 0 }, { x: 0.6, y: -0.3, z: 0.75 }, { x: -0.5, y: 0.8, z: -0.4 }]) {
    const { commit, cancel } = runFree(axisStream(swingProfile({ peak: 120 }), () => axis));
    assert.ok(commit, `commits about ${JSON.stringify(axis)} (cancel: ${cancel?.reason})`);
    assert.ok(commit.peakDeg > 100, `measures the whole backswing about ${JSON.stringify(axis)}`);
  }
});

test('free axis: the wrist rolling during the swing still registers', () => {
  // the axis swings 50° from the screen normal toward the phone's side as the club goes back and through
  const roll = (t) => { const k = Math.min(1, Math.max(0, (t - 0.35) / 1.3)); const a = k * 50 * Math.PI / 180; return { x: Math.sin(a), y: 0, z: Math.cos(a) }; };
  const { commit } = runFree(axisStream(swingProfile({ peak: 110 }), roll));
  assert.ok(commit, 'a rolling wrist swing commits');
  assert.ok(commit.peakDeg > 85);
});

test('free axis: swinging the opposite way, or left-handed without the setting, still commits', () => {
  for (const axis of [{ x: 0, y: 0, z: -1 }, { x: -1, y: 0, z: 0 }]) {
    const { commit, cancel } = runFree(axisStream(swingProfile({ peak: 100 }), () => axis));
    assert.ok(commit, `no wrong-way cancel about ${JSON.stringify(axis)} (got ${cancel?.reason})`);
  }
  const { commit } = runFree(stream(swingProfile({ peak: 100 }), { handed: 'left' }), { handed: 'right' });
  assert.ok(commit, 'a lefty with the right-hand setting still swings');
});

test('free axis: power follows backswing size whatever the axis', () => {
  const axis = () => ({ x: 0.7, y: 0.2, z: 0.7 });
  const small = runFree(axisStream(swingProfile({ peak: 40 }), axis)).commit;
  const big = runFree(axisStream(swingProfile({ peak: 120 }), axis)).commit;
  assert.ok(small && big);
  assert.ok(big.power > small.power * 2, `${big.power} vs ${small.power}`);
});

test('free axis: a waggle on another axis at address does not hijack the swing', () => {
  const p = swingProfile({ peak: 100, address: 0.6 });
  // a quick sideways twitch (about x) before the real backswing (about z)
  const waggle = (t) => (t > 0.25 && t < 0.33 ? 60 * Math.sin(((t - 0.25) / 0.08) * Math.PI) : 0);
  const { commit } = runFree(stream({ ...p, x: (t) => p.x(t) + waggle(t) }));
  assert.ok(commit, 'the real swing still commits');
  assert.ok(commit.peakDeg > 85);
});

test('free axis: a still phone, slow handling and a forward-only swing never commit', () => {
  const quiet = { duration: 2, x: () => 0, y: () => 0, z: () => 0 };
  assert.equal(runFree(stream(quiet, { noise: 2 })).commit, undefined);
  const slow = { duration: 4, x: () => 0, y: () => 0, z: (t) => (t > 0.3 && t < 3.3 ? 12 : 0) };
  assert.equal(runFree(stream(slow)).commit, undefined, 'a slow carry is not a swing');
  const p = swingProfile({ peak: 100 });
  const forwardOnly = { ...p, z: (t) => (t > 0.35 && t < 0.7 ? -400 * Math.sin(((t - 0.35) / 0.35) * Math.PI) : 0) };
  assert.equal(runFree(stream(forwardOnly)).commit, undefined, 'one flick in a single direction is not a swing');
});

test('phone power curve: small strokes stay small, a real swing never dribbles, big swings reach 130 %', () => {
  const cfg = { fullBack: 135, fullBackPutter: 58, powerCurve: 1.6, powerCurvePutter: 1.25, powerFloor: 0.12, powerFloorPutter: 0.03, maxPower: 1.3, overSlope: 0.75, overErrSlope: 1.2, overErrMax: 0.3 };
  const hit = (peak, club = 'iron') => {
    const m = createMotionSwing({ club, config: cfg });
    assert.ok(m.calibrate(still()).ok);
    const s = stream(swingProfile({ peak }));
    const ev = [...m.arm(s[0].t - 1)];
    for (const x of s) ev.push(...m.sample(x));
    return ev.find((e) => e.type === 'commit');
  };
  const p = [30, 60, 100, 135, 200].map((d) => hit(d).power);
  for (let i = 1; i < p.length; i += 1) assert.ok(p[i] > p[i - 1], `power rises with backswing: ${p}`);
  assert.ok(p[0] >= 0.12 && p[0] < 0.3, `a small stroke is a small hit: ${p[0]}`);
  assert.ok(p[1] < 0.5, `a half swing is under half power: ${p[1]}`);
  assert.ok(Math.abs(p[3] - 1) < 0.06, `a full backswing is ~100 %: ${p[3]}`);
  assert.ok(p[4] > 1.2 && p[4] <= 1.3, `a huge swing reaches the top of the range: ${p[4]}`);
  const putt = hit(10, 'putter').power;
  assert.ok(putt > 0.03 && putt < 0.2, `a short putt stays delicate: ${putt}`);
});
