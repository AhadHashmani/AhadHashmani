import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../shared/golf-match.js';
import { COURSE as ALL_HOLES, COURSE_PAR } from '../shared/golf-course.js';

// The standard round: the front nine (the course module also carries a back nine).
const COURSE = ALL_HOLES.slice(0, 9);

const fresh = () => M.createMatch({ holes: COURSE, players: 2, matchId: 'T' });

/** Play one real stroke through the match API. */
function stroke(m, player, outcome = { type: 'rest' }) {
  const c = M.commitShot(m, { player, aim: 0, club: 'iron', power: 0.6, accuracy: 0, holeIndex: m.holeIndex, turn: m.turn });
  assert.equal(c.ok, true, `commit for P${player + 1}: ${c.reason}`);
  assert.equal(M.impact(m, c.spec.shotId).ok, true);
  const r = M.resolveShot(m, c.spec.shotId, outcome);
  assert.equal(r.ok, true);
  return { spec: c.spec, res: r };
}

test('regression fixture: 37 vs 40 on par 36 → +1 and +4, Player 1 wins', () => {
  const pars = COURSE.map((h) => h.par);
  assert.equal(COURSE_PAR, 36);
  const r = M.resultFromRows([[3, 5, 4, 2, 4, 6, 3, 5, 5], [4, 4, 5, 3, 5, 5, 4, 6, 4]], pars);
  assert.deepEqual(r.totals, [37, 40]);
  assert.deepEqual(r.relative, [1, 4]);
  assert.equal(M.formatRelative(r.relative[0]), '+1');
  assert.equal(M.formatRelative(r.relative[1]), '+4');
  assert.equal(r.winner, 0);
  assert.equal(r.draw, false);
});

test('equal totals are a draw, never a tenth hole', () => {
  const pars = COURSE.map((h) => h.par);
  const r = M.resultFromRows([[3, 4, 4, 3, 4, 5, 3, 5, 5], [4, 4, 3, 3, 4, 5, 4, 4, 5]], pars);
  assert.equal(r.totals[0], r.totals[1]);
  assert.equal(r.draw, true);
  assert.equal(r.winner, null);
});

test('P1 opens hole 1 and the opener alternates every hole', () => {
  for (let i = 0; i < 9; i += 1) assert.equal(M.starterFor(i), i % 2);
  const m = fresh();
  assert.equal(M.beginHole(m, 0).active, 0);
});

test('strict alternation, then the remaining player plays on alone (P1 finishes first)', () => {
  const m = fresh();
  M.beginHole(m, 0);
  const order = [];
  order.push(m.activePlayer); stroke(m, 0);
  order.push(m.activePlayer); stroke(m, 1);
  order.push(m.activePlayer); const r = stroke(m, 0, { type: 'holed' });
  assert.equal(r.res.holeComplete, false);
  // P2 keeps every turn now; P1 is never asked to hit again.
  for (let k = 0; k < 3; k += 1) { order.push(m.activePlayer); assert.equal(m.activePlayer, 1); stroke(m, 1); }
  order.push(m.activePlayer); const last = stroke(m, 1, { type: 'holed' });
  assert.deepEqual(order, [0, 1, 0, 1, 1, 1, 1]);
  assert.equal(last.res.holeComplete, true);
  assert.equal(M.holeTotal(m.scores[0][0]), 2);
  assert.equal(M.holeTotal(m.scores[1][0]), 5);
});

test('first-player hole-in-one does not end the second player\'s hole (P2 finishes first on hole 2)', () => {
  const m = fresh();
  M.beginHole(m, 0);
  stroke(m, 0, { type: 'holed' });
  assert.equal(m.phase, 'aim');
  assert.equal(m.activePlayer, 1);
  stroke(m, 1, { type: 'holed' });
  M.completeHole(m, 0);
  M.advanceHole(m, 0);
  M.beginHole(m, 1);
  assert.equal(m.activePlayer, 1, 'P2 opens hole 2');
  stroke(m, 1, { type: 'holed' });
  assert.equal(m.activePlayer, 0);
  stroke(m, 0); stroke(m, 0); stroke(m, 0, { type: 'holed' });
  assert.equal(m.phase, 'holeResult');
  assert.deepEqual(m.scores.map((r) => M.holeTotal(r[1])), [3, 1]);
});

test('the inactive player cannot shoot, and nobody can shoot while a ball is moving', () => {
  const m = fresh();
  M.beginHole(m, 0);
  assert.equal(M.commitShot(m, { player: 1, aim: 0, club: 'iron', power: 0.5, accuracy: 0 }).ok, false);
  const c = M.commitShot(m, { player: 0, aim: 0, club: 'iron', power: 0.5, accuracy: 0 });
  assert.equal(c.ok, true);
  assert.equal(M.commitShot(m, { player: 0, aim: 0, club: 'iron', power: 0.5, accuracy: 0 }).ok, false, 'no second commit');
  assert.equal(M.commitShot(m, { player: 1, aim: 0, club: 'iron', power: 0.5, accuracy: 0 }).ok, false);
  M.impact(m, c.spec.shotId);
  assert.equal(M.commitShot(m, { player: 1, aim: 0, club: 'iron', power: 0.5, accuracy: 0 }).ok, false);
});

test('one committed impact counts once, whatever repeats', () => {
  const m = fresh();
  M.beginHole(m, 0);
  const c = M.commitShot(m, { player: 0, aim: 0, club: 'iron', power: 0.5, accuracy: 0 });
  assert.ok(Object.isFrozen(c.spec));
  assert.equal(M.impact(m, c.spec.shotId).ok, true);
  for (let i = 0; i < 5; i += 1) assert.equal(M.impact(m, c.spec.shotId).ok, false);
  assert.equal(M.resolveShot(m, c.spec.shotId, { type: 'rest' }).ok, true);
  assert.equal(M.resolveShot(m, c.spec.shotId, { type: 'rest' }).ok, false);
  assert.equal(m.scores[0][0].shotsTaken, 1);
  // A stale turn / hole id is rejected too.
  assert.equal(M.commitShot(m, { player: 1, aim: 0, club: 'iron', power: 0.5, accuracy: 0, turn: m.turn - 1 }).ok, false);
  assert.equal(M.commitShot(m, { player: 1, aim: 0, club: 'iron', power: 0.5, accuracy: 0, holeIndex: 4 }).ok, false);
});

test('input bounds are validated', () => {
  const m = fresh();
  M.beginHole(m, 0);
  for (const bad of [{ power: 2 }, { power: -0.1 }, { power: NaN }, { accuracy: 3 }, { aim: Infinity }]) {
    assert.equal(M.commitShot(m, { player: 0, aim: 0, club: 'iron', power: 0.5, accuracy: 0, ...bad }).ok, false);
  }
});

test('a hazard adds exactly one penalty on top of the stroke, and keeps the hole going', () => {
  const m = fresh();
  M.beginHole(m, 0);
  const { res } = stroke(m, 0, { type: 'hazard', hazard: 'spill' });
  assert.equal(m.scores[0][0].shotsTaken, 1);
  assert.equal(m.scores[0][0].penaltyStrokes, 1);
  assert.equal(M.holeTotal(m.scores[0][0]), 2);
  assert.equal(res.holeComplete, false);
  assert.equal(m.holeIndex, 0);
  assert.equal(m.activePlayer, 1, 'turn completes once and passes on');
  stroke(m, 1, { type: 'oob' });
  assert.equal(m.scores[1][0].penaltyStrokes, 1);
});

test('a confirmed simulation fault is replayed, not punished', () => {
  const m = fresh();
  M.beginHole(m, 0);
  const { res } = stroke(m, 0, { type: 'fault' });
  assert.equal(res.replay, true);
  assert.equal(M.holeTotal(m.scores[0][0]), 1);
  assert.equal(m.scores[0][0].penaltyStrokes, 0);
  assert.equal(m.activePlayer, 0);
});

test('advance only after both hole out; hole result and advancement apply once', () => {
  const m = fresh();
  M.beginHole(m, 0);
  stroke(m, 0, { type: 'holed' });
  assert.equal(M.completeHole(m, 0).ok, false, 'P2 has not finished');
  assert.equal(M.advanceHole(m, 0).ok, false);
  stroke(m, 1, { type: 'holed' });
  assert.equal(M.completeHole(m, 0).ok, true);
  assert.equal(M.completeHole(m, 0).ok, false);
  assert.equal(M.advanceHole(m, 0).ok, true);
  assert.equal(M.advanceHole(m, 0).ok, false);
  assert.equal(m.holeIndex, 1);
});

test('hole 4 needs the shared elevator scene; play-through and skip end identically, once', () => {
  for (const how of ['played', 'skipped']) {
    const m = fresh();
    for (let h = 0; h < 3; h += 1) {
      M.beginHole(m, h);
      stroke(m, m.activePlayer, { type: 'holed' });
      stroke(m, m.activePlayer, { type: 'holed' });
      M.completeHole(m, h);
      M.advanceHole(m, h);
    }
    M.beginHole(m, 3);
    assert.equal(m.holes[3].cutscene, 'elevator');
    stroke(m, m.activePlayer, { type: 'holed' });
    // The first finisher waits; no scene yet.
    assert.equal(m.sceneState[3], 'none');
    stroke(m, m.activePlayer, { type: 'rest' });
    stroke(m, m.activePlayer, { type: 'holed' });
    const c = M.completeHole(m, 3);
    assert.equal(c.scene, 'elevator');
    assert.equal(M.advanceHole(m, 3).ok, false, 'cannot skip past the scene');
    assert.equal(M.startScene(m, 3).ok, true);
    assert.equal(M.startScene(m, 3).ok, false, 'never replays');
    assert.equal(m.phase, 'cutscene');
    assert.equal(M.commitShot(m, { player: 0, aim: 0, club: 'iron', power: 0.5, accuracy: 0 }).ok, false, 'inputs locked');
    assert.equal(M.endScene(m, 3, how).ok, true);
    assert.equal(M.endScene(m, 3, 'skipped').ok, false, 'skip after the end does nothing');
    assert.equal(M.advanceHole(m, 3).ok, true);
    assert.equal(m.holeIndex, 4);
    assert.deepEqual(m.scores.map((r) => M.holeTotal(r[3])), [2, 1], 'P2 opened hole 4 and holed first');
  }
});

test('a full nine-hole match sums recorded cells; unplayed holes are not zero', () => {
  const m = fresh();
  const rows = [[3, 5, 4, 2, 4, 6, 3, 5, 5], [4, 4, 5, 3, 5, 5, 4, 6, 4]];
  for (let h = 0; h < 9; h += 1) {
    M.beginHole(m, h);
    const left = [rows[0][h], rows[1][h]];
    while (m.phase === 'aim') {
      const p = m.activePlayer;
      left[p] -= 1;
      stroke(m, p, { type: left[p] === 0 ? 'holed' : 'rest' });
    }
    if (h === 4) {
      assert.equal(m.scores[0][5].played, false, 'future holes stay unplayed');
      assert.equal(M.playerTotals(m, 0).holesDone, 5);
    }
    const c = M.completeHole(m, h);
    if (c.scene) { M.startScene(m, h); M.endScene(m, h); }
    M.advanceHole(m, h);
  }
  assert.equal(m.phase, 'matchOver');
  assert.equal(m.result.complete, true);
  assert.deepEqual(m.result.totals.map((t) => t.strokes), [37, 40]);
  assert.deepEqual(m.result.totals.map((t) => t.relative), [1, 4]);
  assert.equal(m.result.winner, 0);
  assert.equal(M.advanceHole(m, 8).ok, false);
});

test('a rematch is a clean match', () => {
  const a = fresh();
  M.beginHole(a, 0); stroke(a, 0, { type: 'holed' });
  const b = M.createMatch({ holes: COURSE, players: 2 });
  assert.notEqual(a.matchId, b.matchId);
  assert.equal(b.holeIndex, 0);
  assert.equal(b.phase, 'intro');
  assert.ok(b.scores.every((r) => r.every((c) => c.shotsTaken === 0 && c.penaltyStrokes === 0 && !c.done)));
  assert.ok(b.sceneState.every((s) => s === 'none'));
  assert.equal(b.applied.size, 0);
});

/* ── 1–8 golfers, pickup cap, DNF, placing ───────────────────────────────── */

const party = (n) => M.createMatch({ holes: COURSE, players: n, matchId: `P${n}` });

test('eight golfers: the opener rotates each hole and turns go round-robin, skipping finishers', () => {
  const m = party(8);
  M.beginHole(m, 0);
  assert.deepEqual(M.holeOrder(m), [0, 1, 2, 3, 4, 5, 6, 7]);
  const seen = [];
  // Everyone takes a stroke; players 2 and 5 hole out on theirs.
  for (let k = 0; k < 8; k += 1) {
    const p = m.activePlayer; seen.push(p);
    stroke(m, p, { type: p === 2 || p === 5 ? 'holed' : 'rest' });
  }
  assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7]);
  const second = [];
  for (let k = 0; k < 6; k += 1) { second.push(m.activePlayer); stroke(m, m.activePlayer, { type: 'holed' }); }
  assert.deepEqual(second, [0, 1, 3, 4, 6, 7], 'finished golfers are skipped');
  assert.equal(m.phase, 'holeResult');
  M.completeHole(m, 0); M.advanceHole(m, 0); M.beginHole(m, 1);
  assert.equal(m.activePlayer, 1, 'hole 2 opens with the next golfer');
  assert.deepEqual(M.remainingOrder(m), [1, 2, 3, 4, 5, 6, 7, 0]);
});

test('pickup cap: par + 6 including penalties closes the hole for that golfer, visibly', () => {
  const m = M.createMatch({ holes: COURSE, players: 2, pickupOver: 6 });
  M.beginHole(m, 0); // par 3 → opt-in legacy cap 9
  assert.equal(M.pickupCap(m), 9);
  stroke(m, 0, { type: 'holed' });
  let last;
  for (let k = 0; k < 7; k += 1) last = stroke(m, 1, { type: k === 2 ? 'hazard' : 'rest' });
  // 7 strokes + 1 penalty = 8: still playing.
  assert.equal(M.holeTotal(m.scores[1][0]), 8);
  assert.equal(m.scores[1][0].done, false);
  last = stroke(m, 1, { type: 'rest' });
  assert.equal(last.res.pickedUp, true);
  assert.equal(m.scores[1][0].pickedUp, true);
  assert.equal(M.holeTotal(m.scores[1][0]), 9, 'scored at the cap');
  assert.equal(m.phase, 'holeResult', 'no softlock');
});

test('DNF: score to date kept, no more turns, unplaced; play moves on', () => {
  const m = party(3);
  M.beginHole(m, 0);
  stroke(m, 0, { type: 'holed' });
  stroke(m, 1, { type: 'rest' });
  assert.equal(m.activePlayer, 2);
  const d = M.markDnf(m, 2);
  assert.equal(d.ok, true);
  assert.equal(M.markDnf(m, 2).ok, false, 'once');
  assert.equal(m.activePlayer, 1, 'turn passes to the next live golfer');
  stroke(m, 1, { type: 'holed' });
  assert.equal(m.phase, 'holeResult');
  M.completeHole(m, 0); M.advanceHole(m, 0);
  M.beginHole(m, 1);
  assert.ok(M.holeOrder(m).includes(2));
  assert.ok(!M.remainingOrder(m).includes(2), 'a DNF golfer never gets a turn again');
  const res = M.matchResult(m);
  assert.equal(res.totals[2].dnf, true);
  assert.equal(res.totals[2].place, null, 'unplaced');
  assert.equal(res.totals[0].place, 1);
});

test('placing: ties share a place, then the next place skips (1, 2, 2, 4)', () => {
  const pars = COURSE.map((h) => h.par);
  const rows = [[3, 4, 4, 3, 4, 5, 3, 5, 5], [4, 4, 4, 3, 4, 5, 3, 5, 5], [3, 5, 4, 3, 4, 5, 3, 5, 5], [5, 5, 5, 3, 4, 5, 3, 5, 5]];
  const r = M.resultFromRows(rows, pars);
  assert.deepEqual(r.totals, [36, 37, 37, 40]);
  assert.deepEqual(r.places, [1, 2, 2, 4]);
  assert.deepEqual(r.tied, [false, true, true, false]);
  assert.equal(r.winner, 0);
});

test('solo uses the same rules', () => {
  const m = party(1);
  M.beginHole(m, 0);
  stroke(m, 0); stroke(m, 0, { type: 'holed' });
  assert.equal(m.phase, 'holeResult');
  M.completeHole(m, 0); M.advanceHole(m, 0); M.beginHole(m, 1);
  assert.equal(m.activePlayer, 0);
  assert.equal(M.matchResult(m).totals[0].strokes, 2);
});

test('standard play never picks up at the previous stroke cap', () => {
  const m = fresh();
  M.beginHole(m);
  stroke(m, 0, { type: 'holed' });
  for (let i = 0; i < 10; i++) stroke(m, 1);
  assert.equal(M.pickupCap(m), null);
  assert.equal(m.scores[1][0].done, false);
  assert.equal(m.scores[1][0].shotsTaken, 10);
});

test('the optional timer passes a turn without a stroke, then waits for the host', () => {
  const m = M.createMatch({ holes: COURSE, players: 2, timerSeconds: 25 });
  M.beginHole(m);
  const first = m.turn;
  assert.equal(M.expireTurn(m, first).next, 1);
  assert.equal(M.expireTurn(m, first).ok, false);
  stroke(m, 1);
  const second = m.turn;
  assert.equal(M.expireTurn(m, second).needsDecision, true);
  assert.equal(M.canShoot(m, 0), false);
  assert.equal(M.holeTotal(m.scores[0][0]), 0);
  assert.equal(M.resumeTimedTurn(m, second).next, 0);
  assert.equal(M.resumeTimedTurn(m, second).ok, false);
  const committed = M.commitShot(m, { player: 0, aim: 0, club: 'iron', power: 0.5, accuracy: 0 });
  assert.equal(committed.ok, true);
  assert.equal(M.expireTurn(m, m.turn).ok, false);
  M.impact(m, committed.spec.shotId);
  assert.equal(M.expireTurn(m, m.turn).ok, false);
});

test('solo rounds finish at each selected length, including the elevator and back nine', async () => {
  const { courseSummary } = await import('../shared/golf-course.js');
  const { cleanOptions } = await import('../shared/golf-protocol.js');
  for (const length of [3, 9, 18]) {
    const holes = courseSummary(cleanOptions({ length }).length);
    const m = M.createMatch({ holes, players: 1 });
    for (let h = 0; h < length; h++) {
      M.beginHole(m, h);
      stroke(m, 0, { type: 'rest' });
      stroke(m, 0, { type: 'holed' });
      if (M.completeHole(m, h).scene) { M.startScene(m, h); M.endScene(m, h); }
      M.advanceHole(m, h);
    }
    assert.equal(m.phase, 'matchOver');
    assert.equal(M.playerTotals(m, 0).strokes, length * 2);
  }
  assert.equal(cleanOptions({ length: -1 }).length, 9);
});
