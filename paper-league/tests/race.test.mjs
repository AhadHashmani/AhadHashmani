import test from 'node:test';
import assert from 'node:assert/strict';
import { RaceRun, RACE, curveAt, ITEM_ORDER, TRACKS, LEGS, legAt, legProgress, driftTierOf } from '../shared/race.js';
import { CIRCUIT } from '../shared/circuit.js';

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

test('each seat keeps its own steering value on the simulation', () => {
  const players = roster(4).map((p) => ({ ...p, human: true }));
  const run = new RaceRun({ rng: seeded(4), players, laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const steer = [0.9, -0.7, 0.4, -0.2];
  steer.forEach((value, slot) => run.setSteer(slot, value));
  run.step(1 / 60);
  assert.deepEqual(run.racers.map((r) => r.steer), steer);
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
  const x0 = run.racers[0].x;
  run.setSteer(0, 1);
  for (let i = 0; i < 60; i += 1) run.step(1 / 60);
  assert.ok(run.racers[0].x > x0 + 1, 'leaning right moves right');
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


test('a lap is three legs: kart, glider, boat', () => {
  assert.deepEqual(LEGS.map((l) => l.id), ['road', 'air', 'water']);
  for (const leg of LEGS) {
    assert.equal(legAt(leg.from + 2).id, leg.id);
    assert.equal(legAt(leg.to - 2).id, leg.id);
    assert.ok(leg.to > leg.from);
  }
  // One lap wraps back to the tarmac, so the last metre is still the boat.
  assert.equal(legAt(CIRCUIT.length - 0.5).id, 'water');
  assert.equal(legAt(0).id, 'road');
  assert.ok(legProgress(LEGS[0].from) === 0);
});

test('the circuit is a closed loop, not a sine wave', () => {
  const first = CIRCUIT.pointAt(0);
  const last = CIRCUIT.pointAt(CIRCUIT.length - 0.01);
  assert.ok(Math.hypot(first.x - last.x, first.z - last.z) < 3, 'the last sample meets the first');
  assert.ok(CIRCUIT.length > 1200, 'a real lap, not a strip');
  // Equally spaced samples: the minimap and the physics share one measure.
  const a = CIRCUIT.points[10];
  const b = CIRCUIT.points[11];
  assert.ok(Math.abs(Math.hypot(b.x - a.x, b.z - a.z) - CIRCUIT.step) < 0.1);
  const map = CIRCUIT.mapPoints();
  assert.ok(map.length > 100);
  assert.ok(map.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));
});

test('crossing the ramp changes the surface and raises a leg event', () => {
  const events = [];
  const run = new RaceRun({ rng: seeded(21), players: roster(1), laps: 1, onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  r.s = LEGS[1].from - 2;
  r.v = 30;
  for (let i = 0; i < 12; i += 1) run.step(1 / 60);
  assert.equal(r.leg, 'air');
  assert.ok(events.some((e) => e.type === 'leg' && e.leg === 'air'));
  r.s = LEGS[2].from + 1;
  run.step(1 / 60);
  assert.equal(r.leg, 'water');
  assert.ok(events.some((e) => e.type === 'leg' && e.leg === 'water'));
});

test('a held drift charges, and letting go pays a mini-turbo', () => {
  const events = [];
  const run = new RaceRun({ rng: seeded(23), players: roster(1), laps: 1, onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  r.s = 260;
  r.v = 30;
  run.setSteer(0, 1);
  for (let i = 0; i < 50; i += 1) run.step(1 / 60);
  assert.ok(r.drift > 0.4, `drift should load up, saw ${r.drift.toFixed(2)}`);
  const before = r.v;
  run.setSteer(0, 0);
  run.step(1 / 60);
  assert.ok(events.some((e) => e.type === 'drift'), 'the release fires a mini-turbo');
  assert.ok(r.v > before, 'and it is faster than the corner');
});

test('a painted pad shoves the kart once, on the road only', () => {
  const events = [];
  const run = new RaceRun({ rng: seeded(29), players: roster(1), laps: 1, onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  const pad = run.pads[0];
  r.s = pad.s - 2.5;
  r.x = pad.x;
  r.v = 18;
  const before = r.v;
  for (let i = 0; i < 20; i += 1) run.step(1 / 60);
  assert.ok(events.some((e) => e.type === 'pad'), 'the pad fires');
  assert.ok(r.v > before);
  const count = events.filter((e) => e.type === 'pad').length;
  assert.equal(count, 1, 'no double-dipping on the same pad');
});

test('the grace clock ends the race and tells the renderer exactly once', () => {
  const seen = [];
  const run = new RaceRun({ rng: seeded(7), players: roster(2), laps: 1, onEvent: (e) => seen.push(e.type) });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  r.s = RACE.length - 0.5;
  for (let i = 0; i < 120 && r.finishedAt === null; i += 1) run.step(1 / 60);
  assert.ok(r.finishedAt !== null, 'the player crosses the line');
  for (let i = 0; i < 420; i += 1) run.step(1 / 60);
  assert.equal(run.state, 'over');
  assert.equal(seen.filter((e) => e === 'over').length, 1, 'one over event, not zero or two');
});

test('a grid slot behind the line does not shorten the race', () => {
  const run = new RaceRun({ rng: seeded(11), players: roster(4), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const front = run.racers[3];
  assert.ok(front.gridS > 0, 'the front row starts ahead of the line');
  assert.equal(run.standings()[0].slot, front.slot, 'the front row leads on the grid');
  assert.equal(run.standings()[3].slot, 0, 'the back row is last on the grid');
  front.s = RACE.length + front.gridS - 2;
  run.step(1 / 60);
  assert.equal(front.finishedAt, null, 'a full lap from its grid slot is still owed');
  front.s = RACE.length + front.gridS + 1;
  run.step(1 / 60);
  assert.ok(front.finishedAt !== null, 'then it finishes, without the head start counting');
});


test('a ramp folds the kart into the air and lands it again', () => {
  const run = new RaceRun({ rng: seeded(7), players: [{ slot: 0, name: 'You', human: true }] });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  const ramp = run.ramps[0];
  assert.ok(ramp, 'the road has at least one jump');
  const seen = [];
  run.onEvent = (e) => { if (e.type === 'jump' || e.type === 'land') seen.push(e.type); };
  r.s = ramp.s - 2;
  r.x = ramp.x;
  r.v = 40;
  run.setSteer(0, 0);
  for (let i = 0; i < 900 && !seen.includes('land'); i += 1) run.step(1 / 120);
  assert.ok(seen.includes('jump'), 'crossing the ramp launches the kart');
  assert.ok(seen.includes('land'), 'gravity brings it back down');
  assert.ok(r.airMax > 0.25, 'there is real airtime to fold in');
  assert.ok(r.y <= 0.0001, 'it lands on the road');
});


test('drift charge has three tiers, and the release pays by tier', () => {
  assert.equal(driftTierOf(0.3), 0);
  assert.equal(driftTierOf(0.4), 1);
  assert.equal(driftTierOf(0.5), 1);
  assert.equal(driftTierOf(0.7), 2);
  assert.equal(driftTierOf(0.8), 3);
  assert.equal(driftTierOf(0.95), 3);

  const events = [];
  const run = new RaceRun({ rng: seeded(41), players: roster(1), laps: 1, onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  r.s = 260;
  r.x = 0;
  r.v = 30;
  run.setSteer(0, 0);

  // A short scrub: tier one.
  r.drift = 0.5;
  r.boostAt = -99;
  const beforeOne = r.v;
  run.step(1 / 60);
  const one = events.filter((e) => e.type === 'drift').at(-1);
  assert.equal(one.tier, 1);
  const gainOne = r.v - beforeOne;

  // A full lock: tier three and a much bigger shove.
  r.drift = 0.95;
  r.boostAt = -99;
  const beforeThree = r.v;
  run.step(1 / 60);
  const three = events.filter((e) => e.type === 'drift').at(-1);
  assert.equal(three.tier, 3);
  assert.ok(r.v - beforeThree > gainOne * 1.4, 'tier three pays more than tier one');
});

test('a kart sitting in a rival wake gets a slipstream tow, then loses it', () => {
  const events = [];
  const run = new RaceRun({
    rng: seeded(43),
    players: [{ slot: 0, name: 'Lead', human: true }, { slot: 1, name: 'Tow', human: true }],
    laps: 1,
    onEvent: (e) => events.push(e),
  });
  while (run.state === 'countdown') run.step(1 / 60);
  const lead = run.racers[0];
  const tow = run.racers[1];
  lead.s = 300;
  lead.x = 0;
  lead.v = 30;
  tow.s = 296;
  tow.x = 0;
  tow.v = 30;
  run.setSteer(0, 0);
  run.setSteer(1, 0);

  for (let i = 0; i < 60; i += 1) {
    lead.x = 0;
    tow.x = 0;
    run.step(1 / 60);
  }
  assert.ok(tow.draft > 0.5, `the wake should build, saw ${tow.draft.toFixed(2)}`);
  assert.ok(events.some((e) => e.type === 'draft' && e.slot === 1), 'the tow fires a call-out');
  assert.ok(tow.v > lead.v, 'the drafting kart is faster than the leader');

  lead.s = tow.s + 30;
  for (let i = 0; i < 90; i += 1) {
    lead.x = 0;
    tow.x = 0;
    run.step(1 / 60);
  }
  assert.ok(tow.draft < 0.1, `the wake should fade, saw ${tow.draft.toFixed(2)}`);
});


test('a hard hold reaches the second drift tier before the verge', () => {
  const run = new RaceRun({ rng: seeded(47), players: roster(1), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  r.s = 260;
  r.x = 0;
  r.v = 30;
  run.setSteer(0, 1);
  for (let i = 0; i < 32; i += 1) run.step(1 / 60);
  assert.ok(r.driftTier >= 2, `a normal hold should reach tier 2, got ${r.driftTier} at ${r.drift.toFixed(2)}`);
  assert.ok(Math.abs(r.x) < RACE.halfWidth + 2.2, 'and it should still be on the tarmac');
});

test('a long hard hold reaches the top drift tier before the verge', () => {
  const run = new RaceRun({ rng: seeded(48), players: roster(1), laps: 1 });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  r.s = 260;
  r.x = 0;
  r.v = 30;
  run.setSteer(0, 1);
  for (let i = 0; i < 36; i += 1) run.step(1 / 60);
  assert.equal(r.driftTier, 3, `a 0.6s hold should reach tier 3, got ${r.driftTier} at ${r.drift.toFixed(2)}`);
  assert.ok(Math.abs(r.x) < RACE.halfWidth + 0.5, `still on the tarmac, x ${r.x.toFixed(2)}`);
});

test('a swing in the first half second is a rocket start', () => {
  const events = [];
  const run = new RaceRun({ rng: seeded(49), players: roster(1), laps: 1, onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const r = run.racers[0];
  run.boost(0);
  assert.ok(events.some((e) => e.type === 'rocket'), 'the launch is a rocket, not a normal swing');
  assert.ok(r.v >= 9, `the rocket should shove hard, saw ${r.v}`);
});

test('slipstream never slows a boost or cancels a burn', () => {
  const runFor = (draft) => {
    const run = new RaceRun({ rng: seeded(53), players: roster(1), laps: 1 });
    while (run.state === 'countdown') run.step(1 / 60);
    const r = run.racers[0];
    r.s = 300;
    r.v = 30;
    r.boostAt = run.t;
    r.burnUntil = run.t + 3;
    for (let i = 0; i < 30; i += 1) {
      r.draft = draft;
      run.step(1 / 60);
    }
    return r.v;
  };
  const plain = runFor(0);
  const towed = runFor(1);
  assert.ok(Math.abs(towed - plain) < 0.05, `drafting ${towed.toFixed(2)} should equal boosted ${plain.toFixed(2)}`);
  assert.ok(towed > 25, 'the burn still caps the speed even with a tow');
});

test('three sheets make a death, a quip and a respawn', () => {
  const events = [];
  const run = new RaceRun({ rng: seeded(31), players: roster(2), onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const [me, bot] = run.racers;
  bot.hp = 1;
  bot.invulnUntil = -99;
  run.damage(bot, me, 'smack');
  assert.equal(bot.deadAt, run.t);
  assert.equal(bot.hp, 0);
  assert.equal(me.kills, 1);
  const death = events.find((e) => e.type === 'death');
  assert.ok(death, 'the renderer gets a death event');
  assert.equal(typeof death.quip, 'string');
  assert.ok(death.quip.length > 0);
  assert.equal(death.victim, bot.slot);
  assert.equal(death.slot, me.slot);

  run.t = bot.respawnAt + 0.01;
  run.step(1 / 60);
  assert.equal(bot.deadAt, null);
  assert.equal(bot.hp, RACE.maxHp);
  assert.ok(events.some((e) => e.type === 'respawn' && e.slot === bot.slot));
});

test('a configured track stages the Big Fold, freezes the field and resumes', () => {
  const events = [];
  const run = new RaceRun({
    rng: seeded(61), players: roster(1), laps: 1, bigFold: true,
    onEvent: (e) => events.push(e),
  });
  while (run.state === 'countdown') run.step(1 / 60);
  assert.ok(run.bigFold, 'Harbour has a Big Fold');
  const racer = run.racers[0];
  racer.s = run.bigFold.triggerS + 0.1;
  run.step(1 / 60);
  assert.ok(events.some((e) => e.type === 'bigfold' && e.phase === 'countdown'), 'countdown starts at the crease');
  for (let i = 0; i < 230; i += 1) run.step(1 / 60);
  const foldEvent = events.find((e) => e.type === 'bigfold' && e.phase === 'fold');
  assert.ok(foldEvent, 'the fold phase is announced');
  const frozenAt = racer.s;
  const frozenT = run.t;
  for (let i = 0; i < 60; i += 1) run.step(1 / 60);
  assert.equal(racer.s, frozenAt, 'the race does not creep during the fold');
  assert.ok(run.t > frozenT, 'the cinematic clock still moves');
  // Hold still through fold, flight and resume; the done tick is allowed to
  // hand movement back to the racers.
  let guard = 0;
  while (run.bigFold.phase !== 'done' && guard < 900) {
    guard += 1;
    const before = racer.s;
    run.step(1 / 60);
    if (run.bigFold.phase !== 'done') assert.equal(racer.s, before, 'the frozen field cannot creep');
  }
  assert.ok(events.some((e) => e.type === 'bigfold' && e.phase === 'flight'), 'the crane flight is announced');
  assert.ok(events.some((e) => e.type === 'bigfold' && e.phase === 'resume'), 'the resume is announced');
  assert.ok(events.some((e) => e.type === 'bigfold' && e.phase === 'done'), 'the race comes back');
  assert.equal(run.bigFold.phase, 'done');
  const resumedAt = racer.s;
  for (let i = 0; i < 60; i += 1) run.step(1 / 60);
  assert.ok(racer.s > resumedAt, 'the race moves again after the fold');
});

test('a track without a Big Fold config ignores the cinematic flag', () => {
  const run = new RaceRun({ rng: seeded(62), players: roster(1), track: 'rainbow', bigFold: true, laps: 1 });
  assert.equal(run.bigFold, null);
  const volcano = new RaceRun({ rng: seeded(63), players: roster(1), track: 'volcano', bigFold: true, laps: 1 });
  assert.ok(volcano.bigFold, 'Volcano stages a Big Fold too');
});

test('kills inside five seconds build the Sheet Disturber multi', () => {
  const events = [];
  const run = new RaceRun({ rng: seeded(37), players: roster(4), onEvent: (e) => events.push(e) });
  while (run.state === 'countdown') run.step(1 / 60);
  const [me, ...victims] = run.racers;
  for (const victim of victims) {
    victim.hp = 1;
    victim.invulnUntil = -99;
    run.damage(victim, me, 'shred');
  }
  assert.equal(me.kills, 3);
  assert.equal(me.bestMulti, 3);
  assert.equal(events.filter((e) => e.type === 'death').length, 3);
  assert.equal(run.summary(0).eliminations, 3);
  assert.equal(run.summary(0).bestMulti, 3);
});
