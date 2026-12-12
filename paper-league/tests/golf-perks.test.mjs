import test from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../shared/golf-perks.js';
import { createLinePicker, ELEVATOR_EXCHANGES, CALLOUTS } from '../shared/golf-lines.js';

const hole = { perkEligible: true, perkAnchors: [{ id: 'a', at: [1, 0.2, -5] }, { id: 'b', at: [-2, 0.2, -9] }] };

function runSchedule(seed, players = 4, holes = 18) {
  const ps = K.createPerks({ seed, players, spawnChance: 1 });
  const firsts = [];
  for (let h = 0; h < holes; h += 1) {
    const plan = K.planHole(ps, h, hole, Array.from({ length: players }, (_, i) => i));
    firsts.push(plan ? [plan.perkId, plan.anchor.id, plan.firstPlayer] : null);
    K.endHole(ps, h);
  }
  return firsts;
}

test('seeded: the same match seed replays the same perk schedule', () => {
  assert.deepEqual(runSchedule(1234), runSchedule(1234));
  assert.notDeepEqual(runSchedule(1234), runSchedule(99));
});

test('first opportunities land on different seats and never repeat back-to-back', () => {
  const firsts = runSchedule(42, 4, 18).filter(Boolean).map((f) => f[2]);
  assert.equal(new Set(firsts).size, 4, 'every seat gets a first chance');
  for (let i = 1; i < firsts.length; i += 1) assert.notEqual(firsts[i], firsts[i - 1]);
  const counts = [0, 1, 2, 3].map((p) => firsts.filter((f) => f === p).length);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 2, `spread evenly: ${counts}`);
});

test('reveal at the first golfer\'s turn; a miss keeps it; a later golfer claims it once', () => {
  const ps = K.createPerks({ seed: 5, players: 2, spawnChance: 1 });
  const plan = K.planHole(ps, 2, hole, [0, 1]);
  const other = 1 - plan.firstPlayer;
  assert.equal(K.onTurn(ps, 2, other), null, 'not revealed on someone else\'s turn first');
  assert.ok(K.onTurn(ps, 2, plan.firstPlayer));
  assert.ok(K.liveTrigger(ps));
  // First golfer misses: still available on the next turn.
  assert.equal(K.liveTrigger(ps).id, `perk:${plan.anchor.id}`);
  const c = K.claim(ps, { holeIndex: 2, player: other, shotId: 's2', triggerId: `perk:${plan.anchor.id}` });
  assert.equal(c.ok, true);
  assert.equal(K.claim(ps, { holeIndex: 2, player: other, shotId: 's2', triggerId: `perk:${plan.anchor.id}` }).ok, false, 'duplicate message');
  assert.equal(K.liveTrigger(ps), null);
});

test('effects start after the claiming shot settles and reset at hole change', () => {
  for (const perkId of ['double-overtime', 'paper-jam', 'everything-is-fine']) {
    const ps = K.createPerks({ seed: 1, players: 3, spawnChance: 1 });
    K.planHole(ps, 0, hole, [0, 1, 2]);
    ps.plan.perkId = perkId;
    K.onTurn(ps, 0, ps.plan.firstPlayer);
    const who = ps.plan.firstPlayer;
    K.claim(ps, { holeIndex: 0, player: who, shotId: 'x', triggerId: K.liveTrigger(ps).id });
    // The collecting shot keeps its original launch.
    assert.equal(K.previewModifiers(ps, 0, who).powerMult, 1);
    const fx = K.onShotSettled(ps, { holeIndex: 0, shotId: 'x' });
    assert.equal(fx.effect, perkId);
    assert.equal(K.onShotSettled(ps, { holeIndex: 0, shotId: 'x' }), null, 'once');
    const otherP = (who + 1) % 3;
    if (perkId === 'double-overtime') {
      assert.equal(K.shotModifiers(ps, 0, otherP).powerMult, 1, 'only the collector');
      assert.equal(K.shotModifiers(ps, 0, who).powerMult, 2);
    } else if (perkId === 'paper-jam') {
      assert.equal(K.shotModifiers(ps, 0, otherP).radius, null, 'only the collector');
      assert.equal(K.shotModifiers(ps, 0, who).radius, K.BIG_BALL_RADIUS);
      assert.equal(K.shotModifiers(ps, 0, who).radius, K.BIG_BALL_RADIUS, 'for the rest of the hole');
    } else {
      assert.ok(K.shotModifiers(ps, 0, who).bounce > 1);
      assert.equal(K.shotModifiers(ps, 0, otherP).bounce, 1);
    }
    K.endHole(ps, 0);
    assert.deepEqual(K.shotModifiers(ps, 1, who), { powerMult: 1, radius: null, big: false, fire: false, bounce: 1 }, 'reset at hole change');
  }
});

test('a claim on the shot that finishes the hole resolves once without leaking', () => {
  const ps = K.createPerks({ seed: 3, players: 1, spawnChance: 1 });
  K.planHole(ps, 0, hole, [0]);
  K.onTurn(ps, 0, 0);
  K.claim(ps, { holeIndex: 0, player: 0, shotId: 'last', triggerId: K.liveTrigger(ps).id });
  const fx = K.onShotSettled(ps, { holeIndex: 0, shotId: 'last', holeComplete: true });
  assert.equal(fx.effect, 'none');
  K.endHole(ps, 0);
  assert.equal(K.planHole(ps, 1, { perkEligible: false }, [0]), null);
  assert.deepEqual(K.shotModifiers(ps, 1, 0), { powerMult: 1, radius: null, big: false, fire: false, bounce: 1 });
});

test('unclaimed pickups expire at hole end; the off toggle and ineligible holes spawn nothing', () => {
  const ps = K.createPerks({ seed: 9, players: 2, spawnChance: 1 });
  K.planHole(ps, 0, hole, [0, 1]);
  K.onTurn(ps, 0, ps.plan.firstPlayer);
  assert.equal(K.endHole(ps, 0).expired, true);
  const off = K.createPerks({ seed: 9, players: 2, enabled: false });
  assert.equal(K.planHole(off, 0, hole, [0, 1]), null);
  assert.equal(K.planHole(ps, 1, { perkEligible: false, perkAnchors: hole.perkAnchors }, [0, 1]), null);
});

test('lines: at least eight elevator exchanges, no immediate repeats, fact-checked numbers, cooldowns', () => {
  assert.ok(ELEVATOR_EXCHANGES.length >= 8);
  const pick = createLinePicker(11, () => 0);
  let prev = null;
  for (let i = 0; i < 40; i += 1) { const e = pick.elevator({ strokes: [3, 4] }); assert.notEqual(e.index, prev); prev = e.index; assert.ok(!e.b.includes('{n}')); }
  const six = ELEVATOR_EXCHANGES.findIndex((e) => e.needs === 'six');
  const forced = createLinePicker(1, () => 0);
  for (let i = 0; i < 30; i += 1) {
    const e = forced.elevator({ strokes: [6, 2] });
    if (e.index === six) { assert.match(e.b, /six/); break; }
  }
  let t = 0;
  const cd = createLinePicker(2, () => t);
  assert.ok(cd.callout('hazard'));
  assert.equal(cd.callout('hazard'), null, 'cooling down');
  t = 10_000;
  assert.ok(cd.callout('hazard'));
  for (const k of ['holeInOne', 'underPar', 'longPutt', 'perk', 'hazard', 'lipOut', 'roundComplete']) assert.ok(CALLOUTS[k].length >= 1);
});

test('a scheduled second token appears after settlement and stays unique after snapshot restore', () => {
  const ps = Array.from({ length: 30 }, (_, seed) => {
    const state = K.createPerks({ seed });
    K.planHole(state, 0, hole, [0, 1]);
    return state;
  }).find((state) => state.plan.second);
  assert.ok(ps);
  const first = K.onTurn(ps, 0, ps.plan.firstPlayer);
  K.claim(ps, { holeIndex: 0, player: first.firstPlayer, shotId: 'first', triggerId: K.liveTrigger(ps).id });
  assert.equal(K.onTurn(ps, 0, 1 - first.firstPlayer), null, 'wait for shot settlement');
  K.onShotSettled(ps, { holeIndex: 0, shotId: 'first' });
  const resumed = K.createPerks({ seed: ps.seed });
  K.restorePerks(resumed, JSON.parse(JSON.stringify(K.savePerks(ps))));
  const second = K.onTurn(resumed, 0, 1 - first.firstPlayer);
  assert.notEqual(second.anchorId, first.anchorId);
  K.claim(resumed, { holeIndex: 0, player: second.firstPlayer, shotId: 'second', triggerId: K.liveTrigger(resumed).id });
  K.onShotSettled(resumed, { holeIndex: 0, shotId: 'second' });
  assert.equal(K.onTurn(resumed, 0, first.firstPlayer), null);
  assert.equal(resumed.claims.length, 2);
});
