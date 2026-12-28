import test from 'node:test';
import assert from 'node:assert/strict';
import { FlightRun, FLIGHT, SECTORS } from '../shared/flight.js';

const DT = 1 / 60;

/** A fixed rng keeps a run repeatable, which is what makes these worth writing. */
function make(seq = [0.71, 0.4, 0.62, 0.28, 0.86], options = {}) {
  let i = 0;
  const events = [];
  const run = new FlightRun({
    rng: () => seq[i++ % seq.length],
    onEvent: (e) => events.push(e),
    ...options,
  });
  return { run, events };
}

function advance(run, seconds) {
  const steps = Math.ceil(seconds / DT);
  for (let i = 0; i < steps && run.state === 'flying'; i += 1) run.step(DT);
}

/** Put the plane exactly in the mouth of the next gate. */
function lineUp(run) {
  const ring = run.nextRing();
  if (ring) run.plane.x = ring.x;
}

test('a run starts airborne with gates already in the corridor', () => {
  const { run } = make();
  assert.equal(run.state, 'flying');
  assert.equal(run.lives, FLIGHT.lives);
  const ahead = run.rings.filter((r) => !r.passed && r.z > 0);
  assert.ok(ahead.length >= FLIGHT.gateAhead, 'three gates are waiting');
  assert.ok(ahead[0].z > 0 && ahead[ahead.length - 1].z > ahead[0].z, 'gates are ordered by distance');
});

test('steering banks the plane and stops at the edge of the corridor', () => {
  // Plenty of lives, so a long test lean cannot end the run halfway through it.
  const { run } = make(undefined, { lives: 99 });
  run.setTilt(1);
  advance(run, 4);
  assert.ok(run.plane.x <= FLIGHT.trackHalf + 1e-6);
  assert.ok(run.plane.x > FLIGHT.trackHalf - 0.3, 'a long lean reaches the wall');
  assert.ok(run.plane.roll > 0.8, 'the renderer gets a bank angle');

  run.setTilt(-1);
  advance(run, 4);
  assert.ok(run.plane.x < -FLIGHT.trackHalf + 0.3);
});

test('tilt is clamped, so a bad sensor cannot teleport the plane', () => {
  const { run } = make();
  run.setTilt(99);
  assert.equal(run.plane.tilt, 1);
  run.setTilt(Number.NaN);
  assert.equal(run.plane.tilt, 0);
});

test('flying through a gate scores, extends the combo and speeds the run up', () => {
  const { run, events } = make();
  const start = run.speed;
  lineUp(run);

  let guard = 0;
  while (run.ringsPassed === 0 && guard < 600) {
    lineUp(run);
    run.step(DT);
    guard += 1;
  }

  assert.equal(run.ringsPassed, 1);
  assert.equal(run.combo, 1);
  assert.ok(run.score >= 100, 'a gate is worth at least a hundred');
  assert.ok(run.speed > start, 'the run gets faster');
  assert.ok(events.some((e) => e.type === 'ring'), 'the renderer is told about the gate');
  assert.ok(run.rings.length >= FLIGHT.gateAhead, 'a new gate is spawned to replace it');
});

test('missing a gate costs a life, breaks the combo and is reported', () => {
  const { run, events } = make();
  run.combo = 4;
  const ring = run.nextRing();
  run.plane.x = ring.x > 0 ? ring.x - 4 : ring.x + 4;

  let guard = 0;
  while (run.misses === 0 && guard < 600) {
    run.step(DT);
    guard += 1;
  }

  assert.equal(run.misses, 1);
  assert.equal(run.combo, 0);
  assert.equal(run.lives, FLIGHT.lives - 1);
  const miss = events.find((e) => e.type === 'miss');
  assert.ok(miss && miss.lives === FLIGHT.lives - 1);
});

test('three misses end the run and the summary is the run card', () => {
  const { run, events } = make();
  let guard = 0;
  while (run.state === 'flying' && guard < 4000) {
    const ring = run.nextRing();
    if (ring) run.plane.x = ring.x > 0 ? -FLIGHT.trackHalf : FLIGHT.trackHalf;
    run.step(DT);
    guard += 1;
  }

  assert.equal(run.state, 'over');
  assert.equal(run.lives, 0);
  assert.ok(events.some((e) => e.type === 'over'));

  const card = run.summary();
  for (const key of ['score', 'rings', 'misses', 'bestCombo', 'distance', 'duration', 'topSpeed']) {
    assert.ok(key in card, `summary carries ${key}`);
  }
  assert.ok(card.distance > 0);
  assert.equal(card.misses, FLIGHT.lives);
});

test('a boost is a burst of speed that expires on its own', () => {
  const { run, events } = make();
  run.boost();
  assert.ok(events.some((e) => e.type === 'boost'));
  const base = run.speed;
  run.step(DT);
  assert.ok(run.speed > base, 'the burst is faster than cruise');
  const fast = run.speed;
  advance(run, 1.2);
  assert.ok(run.speed < fast, 'and it fades back');
  assert.equal(run.boosting, false);
});

test('gates never jump further than a lean can cover', () => {
  const { run } = make([0, 1, 0.5, 0.9, 0.1, 0.75]);
  const reach = FLIGHT.steer * 0.5; // roughly what half a second of full lean buys
  for (let i = 1; i < run.rings.length; i += 1) {
    const gap = Math.abs(run.rings[i].x - run.rings[i - 1].x);
    assert.ok(gap <= 2.4, `gate ${i} drifts ${gap.toFixed(2)} m, which is reachable`);
  }
  assert.ok(reach > 2.4);
});

test('a countdown holds the plane until it finishes', () => {
  const events = [];
  const run = new FlightRun({ countdown: 2, onEvent: (e) => events.push(e) });
  assert.equal(run.state, 'countdown');
  assert.equal(run.travelled, 0);
  // `advance` stops on any state that is not flying, so a countdown needs a
  // plain step loop.
  const tick = (seconds) => {
    for (let i = 0; i < Math.ceil(seconds / DT); i += 1) run.step(DT);
  };
  tick(1.2);
  assert.equal(run.state, 'countdown', 'still counting');
  assert.equal(run.travelled, 0, 'the plane has not moved yet');
  tick(1.2);
  assert.equal(run.state, 'flying');
  assert.ok(events.some((e) => e.type === 'go'), 'the renderer is told to drop GO');
});

test('a boost pad pays out speed and points when flown through', () => {
  const { run, events } = make();
  const pad = { id: 'p1', x: run.plane.x, y: 0, z: 3, used: false };
  run.pads.push(pad);
  const before = run.score;

  let guard = 0;
  while (!pad.used && guard < 120) {
    run.plane.x = pad.x;
    run.step(DT);
    guard += 1;
  }

  assert.equal(pad.used, true);
  assert.equal(run.padsHit, 1);
  assert.ok(run.score >= before + 80, 'a pad is worth points');
  assert.ok(run.boosting, 'and a burst of speed');
  assert.ok(events.some((e) => e.type === 'pad'));
});

test('an item box pays out its reward', () => {
  const { run, events } = make();
  const box = { id: 'b1', x: run.plane.x, y: run.plane.y, z: 3, reward: 'points', used: false };
  run.boxes.push(box);
  const before = run.score;

  let guard = 0;
  while (!box.used && guard < 120) {
    run.plane.x = box.x;
    run.plane.y = box.y;
    run.step(DT);
    guard += 1;
  }

  assert.equal(run.boxesHit, 1);
  assert.equal(run.rewards.points, 1);
  assert.equal(run.score, before + 250);
  assert.ok(events.some((e) => e.type === 'box' && e.reward === 'points'));
});

test('the course is cut into named sectors, and the summary carries them', () => {
  const { run } = make();
  assert.equal(run.sector().name, SECTORS[0].name);
  run.ringsPassed = 10;
  assert.equal(run.sector().index, 1);
  assert.equal(run.sector().name, SECTORS[1].name);
  run.ringsPassed = 10 * SECTORS.length;
  assert.equal(run.sector().index, 0, 'the sectors wrap');
  assert.equal(run.sector().lap, 1);
  const card = run.summary();
  assert.equal(card.sector, SECTORS[0].name);
  assert.ok('pads' in card && 'boxes' in card);
});

/* ── terrain folds, rivals, staples and clips ───────────────────────────── */

import { MODES } from '../shared/flight.js';

test('crossing into a water sector folds the plane into a boat', () => {
  const { run, events } = make();
  run.ringsPassed = 20; // third sector: water
  run.step(DT);
  assert.equal(run.mode, 'water');
  assert.ok(run.morph < 1, 'the fold is still running');
  assert.ok(events.some((e) => e.type === 'morph' && e.to === 'water'));
  const before = run.morph;
  advance(run, 0.6);
  assert.ok(run.morph > before, 'the fold animates forward');
  assert.ok(MODES[run.mode].speed > 1, 'a hull is faster than a dart');
});

test('a water gate counts a hull that visibly fits between the buoys', () => {
  const { run, events } = make();
  run.ringsPassed = 20; // water sector
  run.step(DT);
  assert.equal(run.mode, 'water');
  const ring = run.nextRing();
  ring.z = 0.05;
  run.plane.x = ring.x + 2.5; // inside the visible buoy pair
  run.plane.tilt = 0;
  run.step(DT);
  assert.equal(run.ringsPassed, 21);
  assert.equal(run.misses, 0);
  assert.ok(events.some((e) => e.type === 'ring'));

  // The same offset on an air ring is still a miss: the water channel is the
  // only gate with a hull-wide visible gap.
  const air = make();
  const airRing = air.run.nextRing();
  airRing.z = 0.05;
  air.run.plane.x = airRing.x + 2.5;
  air.run.step(DT);
  assert.equal(air.run.ringsPassed, 0);
  assert.equal(air.run.misses, 1);
});

test('the later sectors bring wheels onto land', () => {
  const { run } = make();
  run.ringsPassed = 30; // fourth sector: land
  run.step(DT);
  assert.equal(run.mode, 'land');
  assert.ok(MODES[run.mode].steer < 1, 'a kart steers tighter than a plane');
});

test('a rival can be barged, and both planes get shoved', () => {
  const { run, events } = make();
  const rival = run.rivals[0];
  rival.z = 1.2;
  rival.x = run.plane.x + 0.3;
  run.plane.tilt = 0;
  const before = run.plane.x;
  run.step(DT);
  assert.ok(events.some((e) => e.type === 'bump'), 'the bump is reported');
  assert.ok(run.bumps >= 1);
  assert.notEqual(run.plane.x, before, 'the player is pushed off the line');
  assert.equal(run.combo, 0, 'a barge breaks the combo');
});

test('a stapler fires a staple that pins the rival in place', () => {
  const { run, events } = make();
  const rival = run.rivals[0];
  rival.z = 26;
  rival.x = run.plane.x;
  assert.equal(run.addItem('stapler'), true);
  assert.equal(run.useItem(), 'stapler');
  assert.ok(!run.inventory.includes('stapler'), 'the stapler is spent');

  let guard = 0;
  while (!events.some((e) => e.type === 'staple') && guard < 120) {
    run.plane.x = rival.x;
    run.step(DT);
    guard += 1;
  }
  assert.ok(events.some((e) => e.type === 'staple'), 'the staple found its plane');
  assert.ok(run.t < rival.stapledUntil, 'the rival is pinned for a moment');
  assert.ok(run.score >= 150);
});

test('a dropped paperclip traps the lane ahead and clips a wing', () => {
  const { run, events } = make();
  const rival = run.rivals[0];
  rival.z = 30;
  rival.x = run.plane.x;
  run.addItem('clip');
  assert.equal(run.useItem(), 'clip');
  assert.equal(run.clips.length, 1);

  let guard = 0;
  while (!events.some((e) => e.type === 'clip') && guard < 200) {
    run.plane.x = rival.x;
    run.step(DT);
    guard += 1;
  }
  assert.ok(events.some((e) => e.type === 'clip'), 'the rival ran into the clip');
  assert.ok(run.t < rival.clippedUntil);
  assert.ok([-1, 1].includes(rival.clipSide));
});

test('the run card now reports the element changes and the two traps', () => {
  const { run } = make();
  run.mode = 'water';
  run.bumps = 2;
  run.staplesHit = 1;
  run.clipsHit = 1;
  const card = run.summary();
  assert.equal(card.mode, 'water');
  assert.ok(card.morphs >= 0 && card.bumps === 2);
  assert.equal(card.staples, 1);
  assert.equal(card.clips, 1);
  assert.ok('itemsUsed' in card);
});

function crossGate(run, offset = 0) {
  const gate = run.nextRing();
  gate.x = 0;
  gate.z = 0.05;
  run.plane.x = offset;
  run.step(DT);
}

test('two precise water passes boost the next stretch without changing either gate award', () => {
  const { run, events } = make();
  run.ringsPassed = 20;
  crossGate(run, FLIGHT.skimRadius);
  assert.equal(run.skim, 1);
  assert.equal(run.boosting, false);
  const firstScore = run.score;
  crossGate(run);
  assert.equal(run.skim, 0);
  assert.equal(run.boosting, true);
  assert.equal(run.boostUntil, run.t + FLIGHT.skimBoost);
  assert.equal(run.score - firstScore, 192);
  assert.deepEqual(events.filter(e => e.type === 'ring').map(e => e.skim), [1, 2]);
});

test('skims are specific to water and reset on a wide pass, miss or sector change', () => {
  const { run } = make();
  crossGate(run);
  assert.equal(run.skim, 0);
  run.ringsPassed = 20;
  crossGate(run);
  crossGate(run, 2);
  assert.equal(run.misses, 0);
  assert.equal(run.skim, 0);
  crossGate(run);
  crossGate(run, FLIGHT.trackHalf);
  assert.equal(run.misses, 1);
  assert.equal(run.skim, 0);
  run.ringsPassed = 29;
  crossGate(run);
  assert.equal(run.mode, 'land');
  assert.equal(run.skim, 0);
  assert.equal(run.boosting, false);
});

test('a skim boost never cuts an active pad boost short', () => {
  const { run } = make();
  run.ringsPassed = 20;
  run.boostUntil = FLIGHT.padSpeed;
  crossGate(run);
  crossGate(run);
  assert.equal(run.boostUntil, FLIGHT.padSpeed);
});
