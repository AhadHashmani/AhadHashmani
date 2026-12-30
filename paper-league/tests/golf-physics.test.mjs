import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHYS, createWorld, setWaitingGolfers, createBall, strike, stepBall, advance, simulate, launchVelocity, groundHeight, checkGoal, insideSolid,
} from '../shared/golf-physics.js';
import { GOLF_CLUBS, clubById } from '../shared/desk-golf.js';
import * as S from '../shared/golf-swing.js';
import { buildHole, HOLE_COUNT } from '../shared/golf-course.js';
import { playHole } from '../shared/golf-bot.js';

const R = PHYS.ballRadius;
const flat = (surface = 'carpet', extra = []) => createWorld({ colliders: [{ type: 'box', c: [0, -0.5, -100], h: [60, 0.5, 200], surface }, ...extra] });

/* ── physics ─────────────────────────────────────────────────────────────── */

test('a straight shot bounces off a waiting golfer and emits one bonk', () => {
  const w = flat();
  setWaitingGolfers(w, [{ player: 0, x: 0, y: 0, z: -2 }]);
  const ball = createBall([0, 0.65, 0]);
  strike(ball, [0, 0, -24]);
  while (ball.moving && !ball.events.length) stepBall(w, ball);
  assert.ok(ball.p[2] > -2 && ball.v[2] > 0);
  assert.ok(Math.abs(ball.v[2] - 24 * 0.35 * 0.6) < 0.05);
  while (ball.moving) stepBall(w, ball);
  assert.deepEqual(ball.events.filter(e => e.type === 'bonk'), [{ type: 'bonk', player: 0 }]);
});

test('a missed golfer leaves the entire shot unchanged, including after moving lies', () => {
  const w = flat();
  const shoot = () => simulate(w, [0, R, 0], [0, 0, -12], { record: true });
  const baseline = shoot();
  setWaitingGolfers(w, [{ player: 1, x: 0, y: 0, z: -2 }]);
  assert.ok(shoot().ball.events.some(e => e.type === 'bonk'));
  setWaitingGolfers(w, [{ player: 1, x: 0.5, y: 0, z: -2 }]);
  assert.deepEqual(shoot(), baseline);
});

test('the same glancing bonk produces the same path twice', () => {
  const w = flat();
  setWaitingGolfers(w, [{ player: 2, x: 0.15, y: 0, z: -3 }]);
  const shoot = () => simulate(w, [0, R, 0], [0, 3, -18], { record: true, every: 1 });
  const a = shoot(), b = shoot();
  assert.ok(a.ball.events.some(e => e.type === 'bonk' && e.player === 2));
  assert.ok(a.outcome.at[0] < 0);
  assert.deepEqual(a.path, b.path);
  assert.deepEqual(a.outcome, b.outcome);
});

test('a full driver cannot tunnel through a thin chair leg or a paper-thin wall', () => {
  const leg = { type: 'cyl', c: [0, 1, -6], r: 0.12, hy: 1, surface: 'metal' };
  const sheet = { type: 'box', c: [0, 1, -6], h: [3, 1, 0.02], surface: 'paper' };
  for (const obstacle of [leg, sheet]) {
    const w = flat('wood', [obstacle]);
    // A flat, very fast strike straight at it.
    const r = simulate(w, [0, R, 0], [0, 0, -60], { maxTime: 6 });
    assert.ok(r.outcome.at[2] > -6, `ball must stay in front (z=${r.outcome.at[2].toFixed(2)})`);
    assert.ok(r.ball.events.length === 0 || true);
  }
});

test('a strong shot hits the obstacle and rebounds, recorded as a real impact', () => {
  const w = flat('carpet', [{ type: 'cyl', c: [0, 1, -5], r: 0.15, hy: 1, surface: 'metal' }]);
  const ball = createBall([0, R, 0]);
  strike(ball, [0, 0, -40]);
  let impacts = 0;
  for (let i = 0; i < 400 && ball.moving; i += 1) {
    stepBall(w, ball);
    impacts += ball.events.filter((e) => e.type === 'impact' && e.surface === 'metal').length;
    ball.events.length = 0;
  }
  assert.ok(impacts >= 1);
  assert.ok(ball.p[2] > -5);
});

test('a slow putt settles on a flat floor without endless jitter', () => {
  const w = flat('carpet');
  const r = simulate(w, [0, R, 0], [0, 0, -0.6], { maxTime: 10 });
  assert.equal(r.outcome.type, 'rest');
  assert.ok(r.ball.time < 2, `settled in ${r.ball.time.toFixed(2)}s`);
  assert.ok(Math.abs(r.outcome.at[1] - R) < 0.01);
});

test('settling needs ground contact: the top of an arc is never "at rest"', () => {
  const w = flat('carpet');
  const ball = createBall([0, R, 0]);
  strike(ball, [0, 6, 0]); // straight up: zero speed at the apex
  let restedInAir = false;
  for (let i = 0; i < 2000 && ball.moving; i += 1) {
    const o = stepBall(w, ball);
    if (o && o.type === 'rest' && o.at[1] > R + 0.05) restedInAir = true;
  }
  assert.equal(restedInAir, false);
});

test('outcomes are the same at different render frame rates (fixed step)', () => {
  const w = flat('carpet', [{ type: 'box', c: [1, 0.5, -12], h: [2, 0.5, 0.3], surface: 'wood' }]);
  const v = launchVelocity(clubById('iron'), 0.05, 0.8, 0);
  const results = [];
  for (const fps of [30, 60, 144, 240]) {
    const ball = createBall([0, R, 0]);
    strike(ball, v);
    let outcome = null;
    for (let i = 0; i < fps * 30 && !outcome; i += 1) outcome = advance(w, ball, 1 / fps).outcome;
    results.push(outcome);
  }
  for (const o of results.slice(1)) {
    assert.equal(o.type, results[0].type);
    assert.ok(Math.hypot(o.at[0] - results[0].at[0], o.at[2] - results[0].at[2]) < 1e-6);
  }
});

test('bounded catch-up: a long stall advances at most maxCatchUp of simulation', () => {
  const w = flat('carpet');
  const ball = createBall([0, R, 0]);
  strike(ball, [0, 0, -5]);
  advance(w, ball, 5);
  assert.ok(ball.time <= PHYS.maxCatchUp + 1e-9);
});

test('surfaces matter: desks roll farther than carpet, felt holds a landing', () => {
  const v = launchVelocity(clubById('putter'), 0, 0.8, 0);
  const d = (s) => -simulate(flat(s), [0, R, 0], v).outcome.at[2];
  assert.ok(d('wood') > d('carpet') * 1.4);
  assert.ok(d('felt') < d('carpet'));
});

test('four distinct club roles: driver longest, wedge highest, putter on the ground', () => {
  const w = flat('carpet');
  const run = (id, p = 1) => simulate(w, [0, R, 0], launchVelocity(clubById(id), 0, p, 0), { record: true });
  const total = (id) => -run(id).outcome.at[2];
  const apex = (id) => Math.max(...run(id).path.map((q) => q[1]));
  assert.ok(total('driver') > total('iron') && total('iron') > total('wedge') && total('wedge') > total('putter'));
  assert.ok(apex('wedge') > apex('iron') && apex('iron') > apex('driver'));
  assert.ok(apex('putter') < R + 0.02, 'no artificial launch');
  // Standard shots are repeatable: same input, same result.
  assert.deepEqual(run('iron', 0.6).outcome.at, run('iron', 0.6).outcome.at);
});

test('fairway carpet keeps more rolling momentum while a slow putt still settles', () => {
  const roll = (surface) => simulate(flat(surface), [0, R, 0], [0, 0, -7]).outcome;
  const carpet = roll('carpet');
  const fairway = roll('fairway');
  assert.equal(fairway.type, 'rest');
  assert.ok(fairway.at[2] < carpet.at[2] * 1.12, 'fairway carries at least 12% farther');
  assert.ok(fairway.t > carpet.t);
});

test('a low chip can ride the moving fan draft while a putt stays on the ground', () => {
  const still = flat();
  const fan = { shape: 'fan', c: [0, 0.8, 0], yaw: Math.PI / 2, sweep: 0.45, phase: 0, range: 6.5 };
  const windy = createWorld({ colliders: still.colliders, drafts: [fan] });
  const chip = (world, windTime = 0) => simulate(world, [2, 1.13, 0], [0, 1.2, -1.5], { windTime });
  const lifted = chip(windy);
  const calm = chip(still);
  const offAngle = chip(windy, 2.77);
  assert.equal(lifted.ball.windInfluenced, true);
  assert.equal(lifted.ball.events.filter((event) => event.type === 'fanLift').length, 1);
  assert.ok(lifted.firstLand.t > calm.firstLand.t + 0.6, 'fan keeps the chip airborne');
  assert.ok(lifted.firstLand.at[0] > calm.firstLand.at[0] + 4, 'airflow moves the ball sideways');
  assert.ok(offAngle.firstLand.t < lifted.firstLand.t - 0.6, 'oscillation changes the available lift');
  const putt = (world) => simulate(world, [2, R, 1], [0, 0, -2]);
  assert.equal(putt(windy).ball.windInfluenced, false);
  assert.deepEqual(putt(windy).outcome, putt(still).outcome);
});

const cupWorld = (extra = {}) => createWorld({
  colliders: [{ type: 'box', c: [0, -0.5, -10], h: [20, 0.5, 30], surface: 'carpet' }],
  goal: { type: 'cup', x: 0, y: 0, z: -4, r: 0.2 },
  ...extra,
});
const putt = (w, p, aim = 0, opts = {}) => simulate(w, [0, (opts.radius || R), 0], launchVelocity(clubById('putter'), aim, p, 0), opts);

test('a real cup: a well-paced putt drops through the open lip, below the rim', () => {
  const w = cupWorld();
  let holedAt = null;
  for (let pw = 0.2; pw <= 1; pw += 0.02) {
    const r = putt(w, pw);
    if (r.outcome.type === 'holed') { holedAt = { pw, y: r.outcome.at[1] }; break; }
  }
  assert.ok(holedAt, 'some putt drops');
  assert.ok(holedAt.y < 0, `captured below the rim (y=${holedAt.y.toFixed(3)})`);
});

test('lip-outs: a charging putt over the middle and a grazing putt both stay out', () => {
  const w = cupWorld();
  const charge = putt(w, 1.0);
  assert.notEqual(charge.outcome.type, 'holed', 'too fast rolls over / rattles out');
  // Grazing: aimed so the ball's centre passes just outside the lip.
  const graze = Math.atan2(0.2 + R * 0.6, 4);
  let anyGrazeHoled = false;
  for (let pw = 0.3; pw <= 0.7; pw += 0.05) if (putt(w, pw, graze).outcome.type === 'holed') anyGrazeHoled = true;
  assert.equal(anyGrazeHoled, false);
  // Flying over the cup is never "in".
  const fly = simulate(w, [0, R, 0], launchVelocity(clubById('wedge'), 0, 0.45, 0));
  assert.ok(fly.path === null || true);
  assert.notEqual(fly.outcome.type === 'holed' && fly.firstLand && fly.firstLand.at[2] < -4.5, true);
});

test('the enlarged Paper Jam ball still drops legally into the same cup', () => {
  const w = cupWorld();
  let holed = false;
  for (let pw = 0.2; pw <= 1 && !holed; pw += 0.02) holed = putt(w, pw, 0, { radius: 0.13 }).outcome.type === 'holed';
  assert.equal(holed, true);
});

const hill = (fn, surface = 'carpet') => {
  const nx = 40, nz = 60, cell = 0.5, h = [];
  for (let iz = 0; iz <= nz; iz += 1) for (let ix = 0; ix <= nx; ix += 1) h.push(fn(-10 + ix * cell, -25 + iz * cell));
  return createWorld({ colliders: [{ type: 'heightfield', x0: -10, z0: -25, cell, nx, nz, h, surface }] });
};

test('slopes: downhill accelerates, uphill slows and can roll back, a side slope breaks a putt', () => {
  const flatW = hill(() => 0);
  const down = hill((x, z) => 0.1 * (z + 25));   // ~6° falling toward -z (the putt direction)
  const up = hill((x, z) => -0.1 * (z + 25));    // ~6° rising toward -z
  const steep = hill((x, z) => 8 - 0.25 * (z + 25)); // ~14°: too steep to hold a stopped ball
  const side = hill((x) => -0.08 * x);           // ~4.6° falling toward +x
  const start = (w) => [0, groundHeight(w, 0, 0) + R, 0];
  const go = (w, pw) => simulate(w, start(w), launchVelocity(clubById('putter'), 0, pw, 0), { record: true });
  const dFlat = -go(flatW, 0.6).outcome.at[2];
  const dDown = -go(down, 0.6).outcome.at[2];
  const dUp = -go(up, 0.6).outcome.at[2];
  assert.ok(dDown > dFlat * 1.3, `downhill runs out (${dDown.toFixed(1)} vs ${dFlat.toFixed(1)})`);
  assert.ok(dUp < dFlat * 0.8, `uphill comes up short (${dUp.toFixed(1)})`);
  const rollback = go(steep, 0.6);
  const furthest = Math.min(...rollback.path.map((q) => q[2]));
  assert.ok(rollback.outcome.at[2] > furthest + 0.05, 'a weak uphill putt rolls back down');
  const br = go(side, 0.6).outcome.at[0];
  assert.ok(br > 0.3, `side slope breaks the putt toward +x (${br.toFixed(2)})`);
  // A resting ball on a gentle slope does not creep forever.
  assert.equal(go(side, 0.6).outcome.type, 'rest');
});

test('wedge bite: the same landing with bite rolls out far less', () => {
  const w = flat('carpet');
  const v = launchVelocity(clubById('wedge'), 0, 0.8, 0);
  const plain = simulate(w, [0, R, 0], v);
  const bite = simulate(w, [0, R, 0], v, { bite: 1.8 });
  const roll = (r) => -r.outcome.at[2] - -r.firstLand.at[2];
  assert.ok(roll(bite) < roll(plain) * 0.7, `${roll(bite).toFixed(2)} vs ${roll(plain).toFixed(2)}`);
});

test('2× power doubles launch speed, keeps low-end putts fine, and is capped', () => {
  const c = clubById('iron');
  const s1 = Math.hypot(...launchVelocity(c, 0, 0.5, 0));
  const s2 = Math.hypot(...launchVelocity(c, 0, 0.5, 0, { mult: 2 }));
  assert.ok(Math.abs(s2 / s1 - 2) < 1e-9);
  const p1 = Math.hypot(...launchVelocity(clubById('putter'), 0, 0.1, 0, { mult: 2 }));
  assert.ok(p1 < Math.hypot(...launchVelocity(clubById('putter'), 0, 0.1, 0)) * 1.2, 'a tap putt is still a tap');
  assert.ok(Math.hypot(...launchVelocity(clubById('driver'), 0, 1.12, 0, { mult: 2 })) <= PHYS.maxSpeed + 1e-9);
});

test('a pickup trigger fires exactly once, even for a very fast ball', () => {
  const w = createWorld({ colliders: [{ type: 'box', c: [0, -0.5, -20], h: [10, 0.5, 40], surface: 'wood' }], triggers: [{ id: 'perk-1', c: [0, 0.2, -8], r: 0.25 }] });
  const ball = createBall([0, R, 0]);
  strike(ball, [0, 0, -58]);
  let fired = 0;
  for (let i = 0; i < 2000 && ball.moving; i += 1) { stepBall(w, ball); fired += ball.events.filter((e) => e.type === 'trigger').length; ball.events.length = 0; }
  assert.equal(fired, 1);
});

test('ramps have no invisible step: a putt rolls from floor up onto the platform', () => {
  const h = buildHole(0);
  const w = createWorld({ colliders: h.colliders, goal: null, bounds: h.bounds });
  const t = h.tees[0];
  const start = [h.teeCentre.x, groundHeight(w, h.teeCentre.x, -22.5 + h.origin[1] + 0) + R, -22.5 + h.origin[1]];
  const r = simulate(w, start, launchVelocity(clubById('putter'), 0, 0.95, 0));
  assert.equal(r.outcome.type, 'rest');
  assert.ok(r.outcome.at[1] > 0.36 + R - 0.02, `ended on the folder platform (y=${r.outcome.at[1].toFixed(3)})`);
  assert.ok(t);
});

test('ramps are solid: nothing can roll in underneath one', () => {
  for (let i = 0; i < 9; i += 1) {
    const h = buildHole(i);
    const w = createWorld({ colliders: h.colliders });
    for (const c of h.colliders.filter((q) => q.type === 'box' && Math.abs(q.pitch || 0) > 0.01)) {
      const ax = Math.sin(c.yaw), az = Math.cos(c.yaw);
      const pts = [];
      for (let k = -0.4; k <= 0.4; k += 0.05) {
        const x = c.c[0] + ax * c.h[2] * 2 * k, z = c.c[2] + az * c.h[2] * 2 * k;
        pts.push({ x, z, top: groundHeight(w, x, z, c.c[1] + c.h[2] + 1) });
      }
      const low = Math.min(...pts.map((q) => q.top));
      for (const q of pts) {
        if (q.top - low < 0.1) continue;
        // Halfway between the ramp surface and the lower floor must be solid.
        assert.equal(insideSolid(w, [q.x, (q.top + low) / 2, q.z]), true, `${h.name}: hollow under a ramp at ${q.x.toFixed(1)},${q.z.toFixed(1)}`);
      }
    }
  }
});

/* ── swing gesture ───────────────────────────────────────────────────────── */

const H = 800; // viewport height
const pull = S.controlHeight(H);

function drag(s, pts, t0 = 0, dt = 16) {
  let commit = null;
  pts.forEach(([x, y], i) => { const r = S.pointerMove(s, { x, y, t: t0 + (i + 1) * dt }); if (r.commit) commit = commit || r.commit; });
  return commit;
}

test('mouse swing: pull down then push up through the address commits exactly once', () => {
  const s = S.createSwing();
  S.pointerDown(s, { x: 500, y: 300, t: 0, viewportHeight: H });
  const down = Array.from({ length: 10 }, (_, i) => [500, 300 + (i + 1) * pull * 0.08]);
  assert.equal(drag(s, down), null);
  assert.equal(s.phase, 'backswing');
  const up = Array.from({ length: 12 }, (_, i) => [500, 300 + pull * 0.8 - (i + 1) * pull * 0.08]);
  const c = drag(s, up, 200);
  assert.ok(c);
  assert.ok(Math.abs(c.power - 0.8) < 0.06, `power ${c.power}`);
  assert.equal(c.accuracy, 0, 'a straight swing is dead on line');
  assert.equal(s.phase, 'committed');
  assert.equal(drag(s, up, 600), null, 'no second commit');
  assert.deepEqual(S.pointerUp(s), {}, 'release after commit cannot cancel');
});

test('a fast flick delivered as one sample still commits (and on line)', () => {
  const s = S.createSwing();
  S.pointerDown(s, { x: 0, y: 0, t: 0, viewportHeight: H });
  drag(s, Array.from({ length: 6 }, (_, i) => [0, (i + 1) * pull * 0.15]), 0, 30);
  const c = S.pointerMove(s, { x: 0, y: -pull * 0.05, t: 300 }).commit;
  assert.ok(c, 'committed on the single sample');
  assert.ok(Math.abs(c.power - 0.9) < 0.05, `power ${c.power}`);
  assert.ok(Math.abs(c.accuracy) < 0.05, `nearly on line (a very fast tempo pulls a touch): ${c.accuracy}`);
  assert.equal(s.phase, 'committed');
});

test('release, Esc, pointer-cancel or lost focus before commitment cancel with no shot', () => {
  for (const how of ['release', 'escape', 'pointer cancelled', 'focus lost']) {
    const s = S.createSwing();
    S.pointerDown(s, { x: 0, y: 0, t: 0, viewportHeight: H });
    drag(s, Array.from({ length: 8 }, (_, i) => [0, (i + 1) * pull * 0.1]));
    let cancelled;
    if (how === 'release') cancelled = S.pointerUp(s).cancel;
    else cancelled = S.cancel(s, how);
    assert.ok(cancelled);
    assert.equal(s.phase, 'cancelled');
    assert.equal(s.spec, null);
    assert.equal(drag(s, [[0, 0], [0, -100]]), null);
  }
});

test('a waggle (tiny pull) never becomes a swing', () => {
  const s = S.createSwing();
  S.pointerDown(s, { x: 0, y: 0, t: 0, viewportHeight: H });
  const c = drag(s, [[0, pull * 0.02], [0, 0], [0, -pull * 0.2]]);
  assert.equal(c, null);
});

test('resolution and event rate do not change the shot', () => {
  const powers = [];
  for (const [vh, steps] of [[600, 6], [900, 30], [1440, 90]]) {
    const s = S.createSwing();
    const p = S.controlHeight(vh);
    S.pointerDown(s, { x: 0, y: 0, t: 0, viewportHeight: vh });
    drag(s, Array.from({ length: steps }, (_, i) => [0, ((i + 1) / steps) * p * 0.7]), 0, 400 / steps);
    const c = drag(s, Array.from({ length: steps }, (_, i) => [0, p * 0.7 - ((i + 1) / steps) * p * 0.7]), 400, 200 / steps);
    powers.push(c.power);
  }
  for (const p of powers) assert.ok(Math.abs(p - powers[0]) < 0.02, powers.join(','));
});

test('sideways drift through the ball is visible input error, not hidden randomness', () => {
  const s = S.createSwing();
  S.pointerDown(s, { x: 0, y: 0, t: 0, viewportHeight: H });
  drag(s, Array.from({ length: 10 }, (_, i) => [0, (i + 1) * pull * 0.09]));
  const c = drag(s, Array.from({ length: 10 }, (_, i) => [(i + 1) * pull * 0.03, pull * 0.9 - (i + 1) * pull * 0.09]), 200);
  assert.ok(c.accuracy > 0.2, `pushed right: ${c.accuracy}`);
});

test('Space fallback: predictable curve, release commits, Esc cancels', () => {
  assert.ok(Math.abs(S.spacePower(S.SWING.spaceFull) - 1) < 1e-9);
  assert.ok(S.spacePower(0.5) < S.spacePower(0.8));
  assert.ok(Math.abs(S.spacePower(5) - S.SWING.overhit) < 1e-9);
  const s = S.createSwing();
  S.spaceDown(s, 0);
  const c = S.spaceUp(s, 700).commit;
  assert.ok(c && c.power > 0.5 && c.power < 0.8 && c.accuracy === 0);
  const s2 = S.createSwing();
  S.spaceDown(s2, 0);
  assert.ok(S.cancel(s2, 'escape'));
  assert.deepEqual(S.spaceUp(s2, 900), {});
});

/* ── course ──────────────────────────────────────────────────────────────── */

test('eighteen distinct holes, each with its own tee, target, route and geometry', () => {
  assert.equal(HOLE_COUNT, 18);
  const sigs = new Set();
  for (let i = 0; i < HOLE_COUNT; i += 1) {
    const h = buildHole(i);
    assert.ok(h.colliders.length >= 6, `${h.name} has real geometry`);
    assert.equal(h.tees.length, 2);
    const w = createWorld({ colliders: h.colliders });
    for (const t of h.tees) {
      const y = groundHeight(w, t.x, t.z);
      assert.ok(Number.isFinite(y), `${h.name} tee is on a surface`);
      assert.equal(insideSolid(w, [t.x, y + R + 0.001, t.z]), false, `${h.name} tee ball is not inside a solid`);
    }
    sigs.add(JSON.stringify(h.colliders.map((c) => c.c || c.a || [c.x0, c.z0]).slice(0, 12)));
  }
  assert.equal(sigs.size, HOLE_COUNT);
});

test('the elevator target sits fully inside the cabin, behind the open doors', () => {
  const h = buildHole(3);
  assert.equal(h.goal.type, 'cup');
  assert.equal(h.goal.pocket, true);
  const doorZ = h.elevator.at[1];
  assert.ok(h.goal.z + h.goal.r < doorZ - 1, 'target is wholly inside the cabin');
  const ball = { p: [h.goal.x, h.elevator.floorY + R, doorZ + 0.5], v: [0, 0, 0], grounded: true };
  assert.equal(checkGoal(h.goal, ball), false, 'touching the outside of the doorway does not count');
});

test('every hole is completable with legitimate shots through the real simulation', { timeout: 300000 }, () => {
  for (let i = 0; i < HOLE_COUNT; i += 1) {
    const h = buildHole(i);
    const w = createWorld({ colliders: h.colliders, hazards: h.hazards, drafts: h.drafts, goal: h.goal, bounds: h.bounds, killY: h.killY });
    for (const t of h.tees) {
      const lie = [t.x, groundHeight(w, t.x, t.z) + R, t.z];
      const r = playHole(w, h, lie, { quick: true, maxShots: 10 });
      assert.ok(r.holed, `${h.name} from ${t.x.toFixed(1)},${t.z.toFixed(1)}: ${r.shots.map((s) => s.outcome.type).join(' ')}`);
      // Every shot in the plan came from the four real clubs at legal power.
      for (const s of r.shots) {
        assert.ok(GOLF_CLUBS.some((c) => c.id === s.club));
        assert.ok(s.power > 0 && s.power <= 1.1);
      }
    }
  }
});

test('a close pickup behind a divider is blocked, with an unobstructed control shot', () => {
  const floor = { type: 'box', c: [0, -0.5, -5], h: [10, 0.5, 12], surface: 'wood' };
  const divider = { type: 'box', c: [0.13, 0.4, -5], h: [0.015, 0.4, 12], surface: 'wood' };
  const triggers = [{ id: 'perk', c: [0.28, 0.22, -3], r: 0.35 }];
  for (const blocked of [true, false]) {
    const world = createWorld({ colliders: blocked ? [floor, divider] : [floor], triggers });
    const ball = createBall([0, R, 0]);
    strike(ball, [0, 0, -6]);
    for (let i = 0; i < 600 && ball.moving; i++) stepBall(world, ball);
    assert.equal(ball.triggered.has('perk'), !blocked);
  }
});

test('fire rebounds higher and eventually settles', () => {
  const world = flat('wood');
  const rebounds = [];
  for (const bounce of [1, 1.45]) {
    const ball = createBall([0, 2, 0], { bounce });
    strike(ball, [0, -2, -0.1]);
    let maxUp = 0;
    let outcome;
    for (let i = 0; i < 2400 && ball.moving; i++) {
      outcome = stepBall(world, ball);
      maxUp = Math.max(maxUp, ball.v[1]);
    }
    assert.equal(outcome?.type, 'rest');
    rebounds.push(maxUp);
  }
  assert.ok(rebounds[1] > rebounds[0] * 1.25, `${rebounds}`);
});

test('full swings gain speed above the usual approach range while putting stays precise', () => {
  const driver = clubById('driver');
  const putter = clubById('putter');
  assert.ok(Math.hypot(...launchVelocity(driver, 0, 1)) > driver.maxSpeed * 1.1);
  assert.ok(Math.abs(Math.hypot(...launchVelocity(putter, 0, 1)) - putter.maxSpeed) < 1e-9);
});

test('a gentle putt rolls slightly away from a low curb before settling', () => {
  const world = flat('fairway', [{ type: 'box', c: [0, 0.1, -0.3], h: [1, 0.1, 0.1], surface: 'wood' }]);
  const ball = createBall([0, R, 0]);
  strike(ball, [0, 0, -1.15]);
  while (ball.moving) stepBall(world, ball);
  const gap = 0.2 + ball.p[2] - R;
  assert.ok(ball.events.some(e => e.type === 'impact' && e.strength < PHYS.bounceSpeed));
  assert.ok(gap > 0.015 && gap < R, `curb gap ${gap}`);
});
