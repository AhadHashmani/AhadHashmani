import test from 'node:test';
import assert from 'node:assert/strict';
import { course, LONG_CREASE, MAILROOM } from '../shared/crease-course.js';
import {
  CreaseRace, FORMS, TUNE, ITEMS, ITEM_ORDER, BOT_NAMES, RACE_SEATS, ripEffects,
} from '../shared/crease-race.js';
import { RIVAL_NAMES } from '../shared/rivals.js';

function seeded(seed = 1) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const humans = (n) => Array.from({ length: n }, (_, i) => ({ slot: i, name: `P${i + 1}`, human: true }));

function go(race) {
  while (race.state === 'countdown') race.step(1 / 60);
}

function run(race, seconds) {
  for (let i = 0; i < seconds * 60 && race.state !== 'over'; i += 1) race.step(1 / 60);
}

/** Put a racer at a spot, flying straight at speed. */
function place(race, r, p, x = 0, v = 40) {
  r.p = p;
  r.x = x;
  r.psi = 0;
  r.v = v;
  r.form = race.c.surfaceAt(p) === 'water' ? 'boat' : 'plane';
  r.fold = null;
  r.gate = 0;
  while (race.gateP(r.gate) < p) r.gate += 1;
}

/** Park every other racer far away so a test sees only the pair it is about. */
function park(race, keep) {
  for (const r of race.racers) if (!keep.includes(r)) place(race, r, -900 - r.index * 30, 0, 0);
}

test('The Long Crease is a closed three-lap course with an air and a water leg', () => {
  const c = course(LONG_CREASE);
  assert.equal(c.laps, 3);
  assert.ok(c.length > 1400 && c.length < 2000, `lap is ${c.length} m`);
  const kinds = new Set();
  for (let s = 0; s < c.length; s += 5) kinds.add(c.surfaceAt(s));
  assert.deepEqual([...kinds].sort(), ['air', 'water']);
  assert.deepEqual(c.folds.map((f) => f.to), ['boat', 'plane']);
  // Hills and dips: the flight line climbs and dives, the water is flat.
  const heights = [];
  for (let s = 0; s < c.length; s += 5) heights.push(c.heightAt(s));
  assert.ok(Math.max(...heights) - Math.min(...heights) > 20);
  for (let s = c.water[0] + 5; s < c.ramp[0]; s += 5) assert.equal(c.heightAt(s), 0.4);
  // Every corner can be made: no bend is tighter than a 30 m radius.
  for (let i = 0; i < c.count; i += 1) assert.ok(Math.abs(c.k[i]) < 1 / 30, `bend at ${i}`);
  // The start and finish line is the last checkpoint.
  assert.equal(c.gates[c.gates.length - 1], c.length);
});

test('each split has a narrow fast route and a wide safe route that rejoin before the next gate', () => {
  for (const def of [LONG_CREASE, MAILROOM]) {
    const c = course(def);
    assert.equal(c.splits.length, 2);
    for (const sp of c.splits) {
      const mid = sp.s0 + sp.span / 2;
      const div = c.dividerAt(mid);
      const hw = c.halfWidthAt(mid);
      const fast = sp.side > 0 ? hw - div.hi : div.lo + hw;
      const safe = sp.side > 0 ? div.lo + hw : hw - div.hi;
      assert.ok(fast < safe / 2, `${sp.id}: fast ${fast} vs safe ${safe}`);
      // The two lines really are on opposite sides of the divider.
      assert.ok(c.lineAt(mid, 'fast') * sp.side > div.hi * sp.side - 0.01 || c.lineAt(mid, 'fast') > div.hi);
      assert.equal(c.zoneAt(mid, c.lineAt(mid, 'fast'))?.label, sp.inside.label);
      assert.equal(c.zoneAt(mid, c.lineAt(mid, 'safe')), null);
      // Both routes come back together: the divider is gone before the next gate.
      const nextGate = c.gates.find((g) => g > sp.s0 + sp.span) ?? c.length;
      assert.equal(c.dividerAt(sp.s0 + sp.span + 1), null);
      assert.ok(nextGate >= sp.s0 + sp.span);
      // The inside of the bend is shorter: (1 - k x) < 1 for the fast line.
      let kAvg = 0;
      for (let s = sp.s0; s < sp.s0 + sp.span; s += 2) kAvg += c.k_at(s);
      assert.ok(kAvg * sp.side > 0);
    }
  }
});

test('every race seats eight: phones first, bots fill, each human a distinct colour', () => {
  for (let n = 1; n <= 4; n += 1) {
    const race = new CreaseRace({ seats: humans(n), rng: seeded(n) });
    assert.equal(race.racers.length, RACE_SEATS);
    assert.equal(race.humans().length, n);
    assert.equal(race.racers.filter((r) => !r.human).length, 8 - n);
    const colors = race.racers.map((r) => r.color);
    assert.equal(new Set(colors).size, 8);
    const names = race.racers.map((r) => r.name);
    assert.equal(new Set(names).size, 8, names.join());
  }
});

test('the name bank keeps the old rivals and adds the eight new racers', () => {
  for (const name of ['Max Verfolding', 'Crease Witherspoon', 'Paige Turner', 'Penny Paperclip',
    'Tessa Tearaway', 'Chipboard Charlie', 'Mira Margin', 'Dash Foldwell']) {
    assert.ok(RIVAL_NAMES.includes(name), name);
    assert.ok(BOT_NAMES.includes(name), name);
  }
  for (const old of ['Foldemort', 'Ron Creasely', 'HOLY sheet']) assert.ok(RIVAL_NAMES.includes(old), old);
});

test('nothing moves before GO; gas, brake and steer work at the same time', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(2) });
  const me = race.racer(0);
  race.setInput(0, { steer: 1, gas: true, brake: false });
  const start = me.p;
  for (let i = 0; i < 60; i += 1) race.step(1 / 60);
  assert.equal(me.p, start, 'still on the grid during the countdown');
  go(race);
  run(race, 3);
  assert.ok(me.v > 25, `gas held: ${me.v}`);
  assert.ok(me.x > 2, 'steering right while accelerating');
  const fast = me.v;
  race.setInput(0, { steer: 0, gas: true, brake: true });
  run(race, 0.6);
  assert.ok(me.v < fast - 5, 'brake slows even with gas held');
  race.setInput(0, { steer: 0, gas: true, brake: false });
  run(race, 2);
  race.setInput(0, { steer: -1, gas: true, brake: true });
  run(race, 0.3);
  assert.ok(me.drift, 'brake + steer at speed is a drift');
  assert.equal(me.drift.dir, -1);
});

test('release clears every held input (touch cancel, backgrounded phone, dropped link)', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(3) });
  race.setInput(0, { steer: -0.8, gas: true, brake: true });
  race.release(0);
  assert.deepEqual(race.racer(0).input, { steer: 0, gas: false, brake: false });
});

/** The start of the tightest right-hand bend: a drift corner. */
function rightBend(race) {
  let best = 0;
  for (let s = 0; s < race.c.length; s += 4) if (race.c.k_at(s) > race.c.k_at(best)) best = s;
  return best - 25;
}

test('a clean drift pays a surge only after straightening and releasing the brake', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(4) });
  const me = race.racer(0);
  go(race);
  park(race, [me]);
  place(race, me, rightBend(race), 0, 46);
  const events = [];
  race.onEvent = (e) => events.push(e.type);
  race.setInput(0, { steer: 0.7, gas: true, brake: true });
  race.step(1 / 60);
  race.setInput(0, { steer: 0.3, gas: true, brake: true });
  run(race, 1.3);
  assert.ok(me.drift);
  // Still holding the turn when the brake comes off: no surge yet.
  race.setInput(0, { steer: 0.8, gas: true, brake: false });
  race.step(1 / 60);
  assert.ok(!events.includes('surge'));
  // Straighten inside the grace window: surge.
  race.setInput(0, { steer: 0, gas: true, brake: false });
  race.step(1 / 60);
  assert.ok(events.includes('surge'), events.join());
  assert.ok(me.surgeUntil > race.t);

  // A bump during the drift spoils it.
  const race2 = new CreaseRace({ seats: humans(1), rng: seeded(5) });
  const r2 = race2.racer(0);
  go(race2);
  park(race2, [r2]);
  place(race2, r2, rightBend(race2), 0, 46);
  const ev2 = [];
  race2.onEvent = (e) => ev2.push(e.type);
  race2.setInput(0, { steer: 0.7, gas: true, brake: true });
  run(race2, 0.7);
  race2.hit(r2, { u: 1, size: 0.1 });
  run(race2, 0.7);
  race2.setInput(0, { steer: 0, gas: true, brake: false });
  run(race2, 0.2);
  assert.ok(!ev2.includes('surge'));
});

test('the water entry folds the plane into a boat, carrying speed, items and rips', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(6) });
  const me = race.racer(0);
  go(race);
  park(race, [me]);
  const entry = race.c.folds.find((f) => f.to === 'boat').s;
  place(race, me, entry - 8, 0, 44);
  race.grant(0, 'duck');
  race.hit(me, { u: -0.6, v: 0.3, size: 0.2 });
  const rip = { ...me.rips[0] };
  race.setInput(0, { steer: 0, gas: true, brake: false });
  const folds = [];
  race.onEvent = (e) => { if (e.type === 'fold') folds.push(e); };
  run(race, 0.3);
  assert.equal(folds.length, 1);
  assert.equal(folds[0].to, 'boat');
  assert.ok(folds[0].first);
  assert.ok(Math.abs(me.v - 44) < 6, `speed carried into the fold: ${me.v}`);
  run(race, TUNE.firstFold);
  assert.equal(me.form, 'boat');
  assert.equal(me.item.kind, 'duck', 'a held duck survives the fold');
  assert.ok(me.rips.some((r) => Math.abs(r.u - rip.u) < 1e-9 && Math.abs(r.v - rip.v) < 1e-9), 'the rip is in the same spot on the sheet');
  // The ramp folds it back; later folds are quicker.
  const lip = race.c.folds.find((f) => f.to === 'plane').s;
  place(race, me, lip - 4, 0, 34);
  me.form = 'boat';
  run(race, 0.2);
  assert.equal(folds.length, 2);
  assert.equal(folds[1].to, 'plane');
  assert.equal(folds[1].first, false);
  assert.ok(folds[1].dur < folds[0].dur);
});

test('a three-lap race with bots finishes, with an air and a water leg every lap', () => {
  const seen = new Map();
  const race = new CreaseRace({
    seats: [],
    rng: seeded(7),
    onEvent: (e) => {
      if (e.type === 'fold' && e.slot === 100) seen.set(e.to, (seen.get(e.to) || 0) + 1);
    },
  });
  run(race, 400);
  assert.equal(race.state, 'over');
  const table = race.standings();
  assert.equal(table.length, 8);
  assert.deepEqual(table.map((r) => r.place), [1, 2, 3, 4, 5, 6, 7, 8]);
  const winner = race.racers.find((r) => r.place === 1);
  assert.ok(winner.finishedAt > 80 && winner.finishedAt < 200, `winner time ${winner.finishedAt}`);
  // Racer 100 folded to a boat and back to a plane on every lap it finished.
  assert.ok((seen.get('boat') || 0) >= 2);
  assert.ok((seen.get('plane') || 0) >= 2);
});

test('the race ends for humans: the last phone home starts the result timer', () => {
  const race = new CreaseRace({ seats: humans(2), rng: seeded(8) });
  // Let bots drive the human seats too, so the race completes headless.
  race.setAway(0, true);
  race.setAway(1, true);
  run(race, 400);
  assert.equal(race.state, 'over');
  for (const r of race.humans()) assert.ok(r.place >= 1 && r.place <= 8);
  const s = race.summary(0);
  assert.equal(s.of, 8);
  assert.equal(s.track, 'long-crease');
  assert.equal(s.laps, 3);
});

test('holding the stick out through the air flies wide and misses the gate', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(3) });
  const me = race.racer(0);
  go(race);
  const gate = race.c.gates[0];
  const types = [];
  race.onEvent = (e) => { if (e.slot === 0) types.push(e.type); };
  for (let i = 0; i < 60 * 40 && me.gate < 1 && !types.includes('missed-gate'); i += 1) {
    race.setInput(0, { gas: true, steer: me.p > gate - 90 ? 1 : 0 });
    race.step(1 / 60);
  }
  assert.ok(types.includes('missed-gate'), 'the soft air wall is firm, not absolute');
});

test('crossing a gate outside it folds the racer back to recover', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(9) });
  const me = race.racer(0);
  go(race);
  park(race, [me]);
  const gate = race.c.gates[1];
  place(race, me, gate - 3, 0, 40);
  me.x = race.c.halfWidthAt(gate) + 4; // shoved wide by a fan
  me.gate = 1;
  const types = [];
  race.onEvent = (e) => types.push(e.type);
  race.setInput(0, { gas: true });
  run(race, 0.3);
  assert.ok(types.includes('missed-gate'));
  assert.ok(types.includes('recover'));
  assert.equal(me.gate, 1);
  assert.ok(me.p < gate && Math.abs(me.x) <= 4);
  run(race, 2.5);
  assert.ok(me.gate >= 2, 'the gate counts on the second pass');
});

test('rips pull and drag, but capped; they heal after a quiet spell and a fresh hit restarts it', () => {
  const lots = Array.from({ length: 6 }, (_, i) => ({ u: 1, v: i / 6, size: 0.9 }));
  const fx = ripEffects(lots);
  assert.equal(fx.drag, TUNE.dragCap);
  assert.equal(fx.pull, TUNE.pullCap);
  assert.ok(fx.drag <= 0.1, 'a banged-up craft keeps 90% of its top speed');

  const race = new CreaseRace({ seats: humans(1), rng: seeded(10) });
  const me = race.racer(0);
  go(race);
  park(race, [me]);
  place(race, me, 100, 0, 40);
  race.setInput(0, { gas: true });
  race.hit(me, { u: -0.8, v: 0.4, size: 0.3 });
  const first = ripEffects(me.rips).total;
  run(race, TUNE.healDelay - 0.5);
  assert.ok(Math.abs(ripEffects(me.rips).total - first) < 1e-9, 'no healing inside the delay');
  run(race, 1.5);
  const healing = ripEffects(me.rips).total;
  assert.ok(healing < first, 'heals during clean driving');
  race.hit(me, { u: 0.7, v: 0.6, size: 0.1 });
  const after = ripEffects(me.rips).total;
  run(race, 1);
  assert.ok(Math.abs(ripEffects(me.rips).total - after) < 1e-9, 'a fresh impact restarts the delay');
  run(race, 12);
  assert.equal(me.rips.length, 0, 'fully healed');
});

test('all twelve items exist, and the item slot holds one at a time', () => {
  assert.equal(ITEM_ORDER.length, 12);
  for (const k of ['stapler', 'shredder', 'scissors', 'calc', 'pins', 'cardstock', 'tape', 'fan', 'refold', 'glue', 'pen', 'duck']) {
    assert.ok(ITEMS[k], k);
  }
});

/** A fresh race with the human at a spot and one bot right ahead of it. */
function duel(p, { gap = 20, dx = 0, v = 40, seed = 11 } = {}) {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(seed) });
  const me = race.racer(0);
  const rival = race.racers.find((r) => !r.human);
  go(race);
  park(race, [me, rival]);
  place(race, me, p, 0, v);
  place(race, rival, p + gap, dx, v);
  race.setInput(0, { gas: true });
  return { race, me, rival };
}

test('stapler: five shots in one slot; a hit pins a plane, repeats extend to a cap, Break Free peels', () => {
  const { race, me, rival } = duel(120, { gap: 14 });
  race.grant(0, 'stapler');
  assert.equal(me.item.count, 5);
  race.pressItem(0);
  assert.equal(me.item.count, 4);
  run(race, 0.6);
  assert.ok(rival.stapledUntil > race.t, 'pinned');
  const once = rival.stapledUntil - race.t;
  for (let i = 0; i < 4; i += 1) { place(race, rival, me.p + 12, me.x, rival.v); race.pressItem(0); run(race, 0.3); }
  assert.equal(me.item, null, 'magazine empty, slot free');
  assert.ok(rival.stapledUntil - race.t <= TUNE.pinCap + 1e-9);
  assert.ok(rival.stapledUntil - race.t >= once - 0.9);
  // The pinned human mashes Break Free: the item button peels instead.
  const { race: r2, me: me2 } = duel(120);
  me2.stapledUntil = r2.t + 2;
  r2.grant(0, 'glue');
  const before = me2.stapledUntil;
  assert.equal(r2.pressItem(0), 'break-free');
  assert.equal(me2.item.kind, 'glue', 'the held item is not spent');
  assert.ok(me2.stapledUntil < before);
});

test('stapler: in water a staple snags the boat into a short drift instead of a pin', () => {
  const c = course();
  const water = c.folds.find((f) => f.to === 'boat').s + 40;
  const { race, me, rival } = duel(water, { gap: 14, v: 32 });
  race.grant(0, 'stapler');
  race.pressItem(0);
  run(race, 0.5);
  assert.equal(rival.form, 'boat');
  assert.ok(rival.snagUntil > race.t - 0.5);
  assert.ok(rival.stapledUntil < race.t);
});

test('stapler aim assist is modest: a typical player lands about two staples a clip', () => {
  // A "typical" couch player: fires at a rival 18–40 m ahead while steering,
  // with ~4 m of lateral misalignment and ~4° of heading wobble. This player
  // model is an assumption, not a measurement from real phones.
  const clipRate = (assist) => {
    const keep = TUNE.stapleAssist;
    TUNE.stapleAssist = assist;
    const rand = seeded(99);
    const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand());
    let hits = 0;
    const clips = 40;
    for (let clip = 0; clip < clips; clip += 1) {
      for (let shot = 0; shot < 5; shot += 1) {
        const { race, me, rival } = duel(60 + rand() * 80, { gap: 18 + rand() * 22, dx: gauss() * 4, seed: clip * 7 + shot });
        me.psi = gauss() * 0.07;
        race.grant(0, 'stapler');
        race.pressItem(0);
        run(race, 1.2);
        if (rival.hitBy > 0) hits += 1;
      }
    }
    TUNE.stapleAssist = keep;
    return hits / clips;
  };
  const assisted = clipRate(TUNE.stapleAssist);
  const raw = clipRate(0);
  assert.ok(assisted > 1.6 && assisted < 2.6, `hits per clip ${assisted}`);
  assert.ok(assisted > raw && assisted < raw * 2, `assist is modest: ${raw} -> ${assisted}`);
});

test('shredder: dropped behind with room to pass; a hit shreds, then refolds and rejoins', () => {
  const { race, me, rival } = duel(150, { gap: -10 });
  race.grant(0, 'shredder');
  race.pressItem(0);
  const hz = race.hazards.find((h) => h.kind === 'shredder');
  assert.ok(hz && hz.p < me.p);
  assert.ok(race.c.halfWidthAt(hz.p) - hz.r > 6, 'a clear lane around it');
  const types = [];
  race.onEvent = (e) => types.push(e.type);
  place(race, rival, hz.p - 6, hz.x, 30);
  run(race, 0.5);
  assert.ok(types.includes('shredded'));
  run(race, TUNE.shredTime + 0.2);
  assert.ok(types.includes('refolded'));
  assert.ok(rival.v > 15, 'rejoins at a useful speed');
});

test('scissors snip a close edge; the clip pulls steering and speed, then refolds', () => {
  const { race, rival } = duel(150, { gap: 4, dx: 2 });
  race.grant(0, 'scissors');
  race.pressItem(0);
  assert.ok(rival.clipUntil > race.t);
  assert.equal(rival.clipSide, -1, 'the edge facing the scissors');
  run(race, TUNE.clipTime + 0.1);
  assert.ok(rival.clipUntil < race.t);
  // Out of range, the snip whiffs and is spent.
  const far = duel(150, { gap: 40 });
  far.race.grant(0, 'scissors');
  far.race.pressItem(0);
  assert.equal(far.me.item, null);
  assert.ok(far.rival.clipUntil < far.race.t);
});

test('CALC draws the fastest line through the next bends, including the shortcut', () => {
  const c = course();
  const split = c.splits[0];
  const { race, me } = duel(split.s0 - 120);
  race.grant(0, 'calc');
  race.pressItem(0);
  assert.ok(me.calcUntil > race.t);
  const mid = me.calcLine.find((pt) => pt.s > split.s0 + split.span / 2);
  assert.equal(c.zoneAt(mid.s, mid.x)?.label, split.inside.label);
  assert.equal(me.input.steer, 0, 'it shows the line; the player still flies it');
});

test('pushpin mine: a visible cluster across part of a lane, a small tear on contact', () => {
  const { race, me, rival } = duel(150, { gap: -10 });
  race.grant(0, 'pins');
  race.pressItem(0);
  const hz = race.hazards.find((h) => h.kind === 'pins');
  assert.ok(hz.w > 3 && hz.w < 6);
  place(race, rival, hz.p - 5, hz.x + 1, 30);
  run(race, 0.4);
  assert.ok(rival.rips.length >= 1);
  assert.ok(ripEffects(rival.rips).total < 0.3, 'small tear');
});

test('cardstock thickens the sheet: rams deal more, and take less', () => {
  const ram = (card) => {
    const { race, me, rival } = duel(150, { gap: 1.5, dx: 0.8 });
    if (card) { race.grant(0, 'cardstock'); race.pressItem(0); }
    race.step(1 / 60);
    return { dealt: ripEffects(rival.rips).total, took: ripEffects(me.rips).total };
  };
  const plain = ram(false);
  const thick = ram(true);
  assert.ok(thick.dealt > plain.dealt * 2);
  assert.ok(thick.took < plain.took);
});

test('tape: small strips patch some damage; a full roll patches it all and leaves tape', () => {
  const { race, me } = duel(150);
  race.hit(me, { u: -0.7, v: 0.3, size: 0.5 });
  race.hit(me, { u: 0.7, v: 0.7, size: 0.5 });
  race.patch(me, 0.35);
  const partial = ripEffects(me.rips).total;
  assert.ok(partial > 0.5 && partial < 1);
  race.grant(0, 'tape');
  race.pressItem(0);
  assert.equal(me.rips.length, 0);
  assert.ok(me.tapes.length >= 2, 'tape left where the damage was');
});

test('desk fan blows racers behind sideways; countersteer holds the line', () => {
  const { race, me, rival } = duel(150, { gap: -30, dx: 1 });
  race.grant(0, 'fan');
  race.pressItem(0);
  assert.ok(rival.fanUntil > race.t);
  assert.ok(rival.fanPush > 0, 'blown away from the fan');
  const x0 = rival.x;
  run(race, 0.5);
  assert.ok(rival.x > x0 + 1, 'pushed sideways');
  assert.equal(me.fanUntil < race.t, true);
});

test('refold snaps a new crease and surges', () => {
  const { race, me } = duel(150);
  race.grant(0, 'refold');
  race.pressItem(0);
  assert.ok(me.surgeUntil > race.t);
  const v0 = me.v;
  run(race, 1);
  assert.ok(me.v > v0 + 3);
});

test('glue drips sticky patches behind; a rival crossing one slows', () => {
  const { race, me, rival } = duel(150, { gap: -12 });
  race.grant(0, 'glue');
  race.pressItem(0);
  run(race, 1);
  const patches = race.hazards.filter((h) => h.kind === 'glue');
  assert.ok(patches.length >= 3);
  place(race, rival, patches[0].p - 4, patches[0].x, 40);
  run(race, 0.2);
  assert.ok(rival.gluedUntil > race.t);
});

test('fountain pen only reaches racers far behind, and inks the cameras ahead', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(12) });
  go(race);
  const me = race.racer(0);
  // Leader never rolls a pen.
  for (const r of race.racers) place(race, r, 200 - r.index * 10);
  place(race, me, 400);
  for (let i = 0; i < 200; i += 1) assert.notEqual(race.rollItem(me, false), 'pen');
  place(race, me, 20);
  let pens = 0;
  for (let i = 0; i < 200; i += 1) if (race.rollItem(me, false) === 'pen') pens += 1;
  assert.ok(pens > 20);
  race.grant(0, 'pen');
  race.pressItem(0);
  const inked = race.racers.filter((r) => r.inkUntil > race.t);
  assert.ok(inked.length >= 6);
  assert.ok(inked.every((r) => r.p > me.p));
});

test('rubber ducky: water only, chases the boat ahead, squeaks and spins it once', () => {
  const c = course();
  const water = c.folds.find((f) => f.to === 'boat').s + 30;
  const { race, me, rival } = duel(water, { gap: 25, v: 30 });
  race.grant(0, 'duck');
  const types = [];
  race.onEvent = (e) => types.push(e);
  race.pressItem(0);
  assert.equal(me.item, null);
  assert.equal(race.ducks.length, 1);
  run(race, 4);
  const squeak = types.find((e) => e.type === 'squeak');
  assert.ok(squeak, 'SQUEAK');
  assert.equal(squeak.slot, rival.slot);
  assert.ok(rival.spinAt > 0);
  run(race, TUNE.duckSpin + 0.1);
  assert.ok(race.t > rival.spinUntil, 'control comes back quickly');

  // In the air it stays in the slot and says why.
  const air = duel(150);
  air.race.grant(0, 'duck');
  const ev = [];
  air.race.onEvent = (e) => ev.push(e);
  assert.equal(air.race.pressItem(0), null);
  assert.equal(air.me.item.kind, 'duck');
  assert.match(ev.find((e) => e.type === 'blocked').why, /water/i);

  // On water with nobody ahead to chase, it also stays.
  const lonely = duel(water, { gap: -30, v: 30 });
  lonely.race.grant(0, 'duck');
  assert.equal(lonely.race.pressItem(0), null);
  assert.equal(lonely.me.item.kind, 'duck');
});

test('ducks only come out of water boxes', () => {
  const race = new CreaseRace({ seats: humans(1), rng: seeded(13) });
  go(race);
  const me = race.racer(0);
  for (const r of race.racers) place(race, r, 300 - r.index * 10);
  place(race, me, 50);
  for (let i = 0; i < 300; i += 1) assert.notEqual(race.rollItem(me, false), 'duck');
  let ducks = 0;
  for (let i = 0; i < 300; i += 1) if (race.rollItem(me, true) === 'duck') ducks += 1;
  assert.ok(ducks > 20);
});

test('a dropped phone hands the seat to a bot; rejoining hands it back', () => {
  const race = new CreaseRace({ seats: humans(2), rng: seeded(14) });
  const p2 = race.racer(1);
  go(race);
  race.setInput(1, { gas: true, steer: 0.5 });
  race.setAway(1, true);
  assert.deepEqual(p2.input, { steer: 0, gas: false, brake: false }, 'held inputs cleared');
  run(race, 4);
  assert.ok(p2.v > 20, 'the bot keeps the seat racing');
  race.setAway(1, false);
  race.setInput(1, { gas: false });
  const v = p2.v;
  run(race, 1);
  assert.ok(p2.v < v, 'the phone is driving again');
  assert.equal(p2.human, true);
});

test('bots collect and spend items, and suffer the same effects', () => {
  const used = new Set();
  const hurt = new Set();
  const race = new CreaseRace({
    seats: [],
    rng: seeded(15),
    onEvent: (e) => {
      if (e.type === 'use') used.add(e.item);
      if (['stapled', 'snag', 'shredded', 'pinned', 'glued', 'inked', 'squeak', 'fanned'].includes(e.type)) hurt.add(e.type);
    },
  });
  run(race, 400);
  assert.ok(used.size >= 6, [...used].join());
  assert.ok(hurt.size >= 3, [...hurt].join());
});

test('the mailroom graybox runs: sorting arms on a beat, trays in the sluice', () => {
  const movers = new Set();
  const race = new CreaseRace({ course: 'mailroom', seats: [], rng: seeded(16), onEvent: (e) => { if (e.type === 'mover') movers.add(e.mover); } });
  run(race, 400);
  assert.equal(race.state, 'over');
  assert.equal(race.c.movers.length, 4);
  const arm = race.c.movers[0];
  const a = race.moverX(arm);
  race.t += arm.period / 2;
  assert.notEqual(Math.round(race.moverX(arm)), Math.round(a));
});

test('forms differ: the plane is quicker, the boat grips the banks', () => {
  assert.ok(FORMS.plane.top > FORMS.boat.top);
  assert.equal(FORMS.plane.wall, 'soft');
  assert.equal(FORMS.boat.wall, 'bank');
});
