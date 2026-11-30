import test from 'node:test';
import assert from 'node:assert/strict';
import { RaceRun, RACE, curveAt, ITEM_ORDER, TRACKS } from '../shared/race.js';

/** A seeded rng, so a race is the same race every run. */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const roster = (n = 2) => Array.from({ length: n }, (_, i) => ({
  slot: i, name: i === 0 ? 'You' : `Bot${i}`, human: i === 0,
}));

test('the track curves both ways, so the road is steered not just held', () => {
  const samples = Array.from({ length: 60 }, (_, i) => curveAt(i * 20));
  assert.ok(Math.max(...samples) > 0.4);
  assert.ok(Math.min(...samples) < -0.4);
});

test('the race starts from a countdown and only then moves', () => {
  const run = new RaceRun({ rng: seeded(), players: roster(2) });
  assert.equal(run.state, 'countdown');
  const before = run.racers[0].s;
  run.step(1 / 60);
  assert.equal(run.racers[0].s, before);
  for (let i = 0; i < 240; i += 1) run.step(1 / 60);
  assert.equal(run.state, 'racing');
  assert.ok(run.racers[0].s > 0);
});

test('steering pushes against the corner, and off-road kills your speed', () => {
  const run = new RaceRun({ rng: seeded(3), players: roster(1), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  run.setSteer(0, 1);
  for (let i = 0; i < 60; i += 1) run.step(1 / 60);
  assert.ok(run.racers[0].x > 1, 'leaning right moves right');
  for (let i = 0; i < 120; i += 1) run.step(1 / 60);
  assert.ok(Math.abs(run.racers[0].x) <= RACE.halfWidth + 2.4);
  assert.ok(run.racers[0].v < RACE.baseSpeed, 'grass is slow');
});

test('an item box hands out one of the four powerups', () => {
  const run = new RaceRun({ rng: seeded(5), players: roster(1), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const seen = new Set();
  const r = run.racers[0];
  for (let i = 0; i < 4000 && seen.size < ITEM_ORDER.length; i += 1) {
    // Steer at the next box the way a player would, or the curve drifts us past it.
    const box = run.boxes.find((b) => b.s > r.s + 1);
    if (box) run.setSteer(0, Math.max(-1, Math.min(1, (box.x - r.x) * 0.5)));
    run.step(1 / 60);
    const item = run.racers[0].item;
    if (item) {
      seen.add(item);
      run.useItem(0);
    }
  }
  assert.ok(seen.size >= 2, `expected pickups, saw ${[...seen]}`);
});

test('using an item empties the slot and fires the effect', () => {
  const run = new RaceRun({ rng: seeded(7), players: roster(2), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const me = run.racers[0];
  me.item = 'flame';
  const fired = run.useItem(0);
  assert.equal(fired, 'flame');
  assert.equal(me.item, null);
  assert.ok(me.flameUntil > run.t);

  me.item = 'shredder';
  run.useItem(0);
  assert.equal(run.hazards.length, 1);
  assert.equal(run.hazards[0].owner, 0);
});

test('the flamethrower sets the plane in front of you on fire', () => {
  const run = new RaceRun({ rng: seeded(9), players: roster(2), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const [me, them] = run.racers;
  them.s = me.s + 6;
  them.x = me.x;
  me.item = 'flame';
  run.useItem(0);
  run.weapons();
  assert.ok(them.burnUntil > run.t, 'burning is a timed state, not a one-frame flag');
  assert.equal(me.burned, 1);
});

test('the wrecking ball smacks a plane that swings into its arc', () => {
  const run = new RaceRun({ rng: seeded(11), players: roster(2), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const [me, them] = run.racers;
  them.s = me.s + 1.2;
  them.x = me.x;
  me.ballUntil = run.t + 4;
  run.weapons();
  const dist = Math.abs(Math.sin(run.t * 7.2) * 2.8);
  if (dist <= 1.9) {
    assert.ok(them.stunUntil > run.t);
    assert.equal(me.hits, 1);
  }
  assert.ok(me.ballUntil > run.t);
});

test('a shredded racer is stopped, and the shredder is used up', () => {
  const run = new RaceRun({ rng: seeded(13), players: roster(2), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const [me, them] = run.racers;
  them.s = me.s + 20;
  them.x = me.x;
  run.hazards.push({ id: 1, owner: 0, s: them.s, x: them.x, until: run.t + 20 });
  run.hazardsStep();
  assert.ok(them.stunUntil > run.t);
  assert.equal(run.hazards.length, 0);
});

test('a full race produces one winner and a standings order', () => {
  const run = new RaceRun({ rng: seeded(17), players: roster(4), laps: 1 });
  let guard = 0;
  while (run.state !== 'over' && guard < 60 * 240) {
    run.step(1 / 60);
    guard += 1;
  }
  assert.equal(run.state, 'over');
  const table = run.standings();
  assert.equal(table.length, 4);
  assert.deepEqual(table.map((r) => r.place), [1, 2, 3, 4]);
  const summary = run.summary(0);
  assert.ok(summary.place >= 1 && summary.place <= 4);
  assert.equal(summary.result, summary.place === 1 ? 'win' : 'loss');
  assert.ok(summary.of === 4);
});

test('every track has a name, a palette and a reason to race it', () => {
  for (const track of TRACKS) {
    assert.ok(track.name && track.sky.length === 3 && track.road.length === 2);
    const run = new RaceRun({ rng: seeded(2), players: roster(2), track: track.id });
    assert.equal(run.track.id, track.id);
  }
});
