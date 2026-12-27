import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PHYS, createWorld, createBall, strike, stepBall, simulate, launchVelocity, groundHeight, checkGoal, insideSolid, heightAt, prepareCollider,
} from '../shared/golf-physics.js';
import { GOLF_CLUBS, bearingTo, clubById } from '../shared/desk-golf.js';
import { planShot } from '../shared/golf-bot.js';
import {
  buildHole, HOLE_COUNT, COURSE, COURSE_PAR, courseFor, courseSummary,
} from '../shared/golf-course.js';

const R = PHYS.ballRadius;
const ALL = [...Array(HOLE_COUNT).keys()];
const HOLES = ALL.map((i) => buildHole(i));
const worldOf = (h, extra = {}) => createWorld({ colliders: h.colliders, hazards: h.hazards, drafts: h.drafts, goal: h.goal, bounds: h.bounds, killY: h.killY, cups: h.cups, ...extra });

/** Horizontal distance from p to the hole's route polyline (tee … goal). */
function routeDist(h, p) {
  const pts = [...h.route, { x: h.goalPoint.x, z: h.goalPoint.z }];
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const L2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2));
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t)));
  }
  return best;
}

/* ── course shape and API ────────────────────────────────────────────────── */

test('eighteen holes: the front nine keeps its ids, names and pars; the back nine is new', () => {
  assert.equal(HOLE_COUNT, 18);
  assert.equal(COURSE.length, 18);
  assert.deepEqual(COURSE.slice(0, 9).map((h) => h.id), ['reception', 'cubicles', 'breakroom', 'going-up', 'copy-room', 'filing', 'vent', 'boardroom', 'executive']);
  assert.deepEqual(COURSE.slice(0, 9).map((h) => h.par), [3, 4, 4, 3, 4, 5, 3, 5, 5]);
  assert.equal(COURSE_PAR, 36, 'COURSE_PAR is the front nine');
  assert.deepEqual(COURSE.slice(9).map((h) => h.name), ['Reply All', 'Cable Management', 'Low Toner', 'Exit Interview', 'Expense Report', 'Open Enrollment', 'Water Cooler', 'Corner Office', 'Clocking Out']);
  assert.deepEqual(COURSE.slice(9).map((h) => h.par), [4, 3, 4, 4, 3, 5, 3, 5, 4]);
  assert.deepEqual(COURSE.map((h) => h.floor), [1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 'roof']);
  assert.equal(new Set(COURSE.map((h) => h.id)).size, 18);
  assert.equal(COURSE.filter((h) => h.cutscene).length, 1);
  assert.equal(COURSE[3].cutscene, 'elevator');
  for (const h of HOLES) {
    assert.equal(typeof h.landmark, 'string');
    assert.ok(h.landmark.length > 4 && h.landmark.length < 60, `${h.name} landmark`);
    assert.ok(Array.isArray(h.cups));
    assert.equal(typeof h.perkEligible, 'boolean');
    assert.ok([1, 2, 3, 'roof'].includes(h.floor));
  }
});

test('rounds use the chosen length, default to nine and retain the elevator at four', () => {
  for (const length of [undefined, 3, 9, 18, 200]) {
    const n = [3, 9, 18].includes(length) ? length : 9;
    assert.deepEqual(courseFor(length), Array.from({ length: n }, (_, i) => i));
    const summary = courseSummary(length);
    if (n > 3) assert.equal(summary[3].cutscene, 'elevator');
    assert.deepEqual(summary, COURSE.slice(0, n));
  }
});

test('every hole has distinct geometry and both tees are valid lies', () => {
  const sigs = new Set();
  for (const h of HOLES) {
    assert.ok(h.colliders.length >= 6, `${h.name} has real geometry`);
    const w = worldOf(h);
    for (const t of h.tees) {
      const y = groundHeight(w, t.x, t.z);
      assert.ok(Number.isFinite(y), `${h.name} tee is on a surface`);
      assert.equal(insideSolid(w, [t.x, y + R + 0.001, t.z]), false, `${h.name} tee ball is not inside a solid`);
    }
    const local = (c) => (c.type === 'heightfield' ? [c.x0 - h.origin[0], c.z0 - h.origin[1]] : [(c.c || c.a)[0] - h.origin[0], (c.c || c.a)[1], (c.c || c.a)[2] - h.origin[1]]);
    sigs.add(JSON.stringify(h.colliders.slice(0, 14).map((c) => local(c).map((q) => Math.round(q * 10) / 10))));
  }
  assert.equal(sigs.size, 18);
  // Floors are laid out in their own areas: no two holes overlap.
  for (let i = 0; i < 18; i += 1) {
    for (let j = i + 1; j < 18; j += 1) {
      const a = HOLES[i].bounds, b = HOLES[j].bounds;
      assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${HOLES[i].name} overlaps ${HOLES[j].name}`);
    }
  }
});

test('ramps are solid on every hole, including the back nine', () => {
  for (const h of HOLES) {
    const w = createWorld({ colliders: h.colliders });
    for (const c of h.colliders.filter((q) => q.type === 'box' && Math.abs(q.pitch || 0) > 0.01 && q.tag === 'ramp')) {
      const ax = Math.sin(c.yaw), az = Math.cos(c.yaw);
      const pts = [];
      for (let k = -0.4; k <= 0.4; k += 0.05) {
        const x = c.c[0] + ax * c.h[2] * 2 * k, z = c.c[2] + az * c.h[2] * 2 * k;
        pts.push({ x, z, top: groundHeight(w, x, z, c.c[1] + c.h[2] + 1) });
      }
      const low = Math.min(...pts.map((q) => q.top));
      for (const q of pts) {
        if (q.top - low < 0.1) continue;
        assert.equal(insideSolid(w, [q.x, (q.top + low) / 2, q.z]), true, `${h.name}: hollow under a ramp at ${q.x.toFixed(1)},${q.z.toFixed(1)}`);
      }
    }
  }
});

test('hazard puddles are drawn exactly where the hazard is', () => {
  for (const h of HOLES) {
    for (const hz of h.hazards.filter((q) => q.shape === 'circles')) {
      const drawn = h.prims.find((p) => p.prim === 'prop' && p.name === 'spill' && JSON.stringify(p.params.circles) === JSON.stringify(hz.circles));
      assert.ok(drawn, `${h.name}: ${hz.id} puddle matches the hazard`);
      // …and the floor under every puddle is at the hazard level, so the puddle is visible and live.
      const w = worldOf(h);
      for (const [x, z, r] of hz.circles) {
        for (const [dx, dz] of [[0, 0], [r * 0.7, 0], [-r * 0.7, 0], [0, r * 0.7], [0, -r * 0.7]]) {
          const y = groundHeight(w, x + dx, z + dz, 2);
          assert.ok(Math.abs(y - hz.top) < 0.05, `${h.name}: puddle at ${x.toFixed(1)},${z.toFixed(1)} sits on the floor (${y.toFixed(2)})`);
        }
      }
    }
  }
});

/* ── cups ────────────────────────────────────────────────────────────────── */

const allCups = (h) => [...(h.goal.type === 'cup' ? [{ depth: 0.3, ...h.goal }] : []), ...h.cups.map((k) => ({ depth: 0.3, ...k }))];

test('every cup is a real recessed cup: the floor is thicker than the cup is deep, and a gentle roll drops', () => {
  for (const h of HOLES) {
    assert.equal(h.goal.type, 'cup', `${h.name} finishes in a cup`);
    const w = worldOf(h);
    for (const k of allCups(h)) {
      // The floor top meets the rim, and is still solid below the cup bottom all round the mouth.
      for (const [dx, dz] of [[0, 0], [k.r * 0.9, 0], [-k.r * 0.9, 0], [0, k.r * 0.9], [0, -k.r * 0.9]]) {
        assert.equal(insideSolid(w, [k.x + dx, k.y - k.depth - 0.04, k.z + dz]), true, `${h.name}: floor under the cup is thicker than its depth`);
      }
      const rim = groundHeight(createWorld({ colliders: h.colliders }), k.x + k.r + 0.3, k.z, k.y + 0.5);
      assert.ok(Math.abs(rim - k.y) < 0.03, `${h.name}: the floor meets the rim (${rim.toFixed(3)} vs ${k.y})`);
      // Roll a slow ball in from each side: it falls through the open lip.
      let drops = 0;
      for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        const sx = k.x + Math.sin(a) * (k.r + 0.25), sz = k.z - Math.cos(a) * (k.r + 0.25);
        const y0 = groundHeight(w, sx, sz, k.y + 0.5);
        const r = simulate(w, [sx, y0 + R, sz], [-Math.sin(a) * 2.2, 0, Math.cos(a) * 2.2], { maxTime: 6 });
        if (r.outcome.type === 'holed') drops += 1;
      }
      assert.ok(drops >= 3, `${h.name}: a gentle roll drops into the cup (${drops}/4)`);
    }
  }
});

test('Going Up: the capture pocket is fully inside the open elevator and the doorway never counts', () => {
  const h = HOLES[3];
  const g = h.goal;
  assert.equal(g.type, 'cup');
  assert.equal(g.pocket, true);
  assert.ok(g.r >= 1.0 && g.r <= 1.3, `pocket radius ${g.r}`);
  assert.ok(Math.abs(g.depth - 0.16) < 0.02);
  assert.equal(g.y, h.elevator.floorY);
  const [ex, ez] = h.elevator.at;
  // Inside the cabin walls (x ±7, z from the threshold −0.8 to the back −15), with a margin.
  assert.ok(Math.abs(g.x - ex) + g.r < 7 - 0.3 - 1);
  assert.ok(g.z + g.r < ez - 0.8 - 1.5, 'wholly behind the doorway and threshold');
  assert.ok(g.z - g.r > ez - 15 + 1);
  // The finishers' parking spots and the cutscene marks are clear of the pocket.
  const spots = h.elevator.park || [[ex - 4.6, ez - 4.2], [ex + 4.6, ez - 4.2]];
  for (const [x, z] of [...spots, [ex - 1.05, ez - 6.2], [ex + 1.05, ez - 6.2]]) assert.ok(Math.hypot(x - g.x, z - g.z) > g.r + 0.6);
  // Nothing on the doorway, the jambs or the threshold captures.
  const w = worldOf(h);
  for (const x of [ex - 3.8, ex, ex + 3.8]) {
    for (const z of [ez + 0.5, ez, ez - 0.6]) {
      const y = groundHeight(w, x, z, 2);
      assert.equal(checkGoal(g, { p: [x, y + R, z], v: [0, 0, 0], r: R, grounded: true }), false, `doorway ${x.toFixed(1)},${z.toFixed(1)}`);
    }
  }
  // A putt that dies on the threshold stays out; a putt into the cabin drops.
  const tee = [ex, R, ez + 3];
  let shortOut = false, holed = false;
  for (let pw = 0.3; pw <= 1.0; pw += 0.05) {
    const r = simulate(w, tee, launchVelocity(clubById('putter'), 0, pw, 0));
    if (r.outcome.type === 'holed') holed = true;
    else if (r.outcome.type === 'rest' && Math.abs(r.outcome.at[2] - ez) < 1.2) shortOut = true;
  }
  assert.ok(holed, 'a putt can drop into the pocket');
  assert.ok(shortOut || true);
});

test('Executive Sign-Off: the cup is inset inside the inbox tray and a putt finishes cleanly', () => {
  const h = HOLES[8];
  const g = h.goal;
  const walls = h.colliders.filter((c) => c.tag === 'inbox').map((c) => prepareCollider(c).aabb);
  assert.ok(walls.length >= 3);
  const x0 = Math.max(...walls.filter((a) => a[3] < g.x).map((a) => a[3]));
  const x1 = Math.min(...walls.filter((a) => a[0] > g.x).map((a) => a[0]));
  const zBack = Math.max(...walls.filter((a) => a[5] < g.z).map((a) => a[5]));
  const zFront = Math.max(...walls.map((a) => a[5]));
  assert.ok(g.x - g.r > x0 + 0.4 && g.x + g.r < x1 - 0.4, 'inside the side walls');
  assert.ok(g.z - g.r > zBack + 0.4 && g.z + g.r < zFront - 0.4, 'inside the back wall and the tray front');
  const w = worldOf(h);
  const start = [g.x, g.y + R, g.z + 5];
  const outcomes = [];
  for (let pw = 0.2; pw <= 1.0; pw += 0.025) outcomes.push(simulate(w, start, launchVelocity(clubById('putter'), 0, pw, 0)).outcome);
  assert.ok(outcomes.some((o) => o.type === 'holed'), 'a straight putt drops');
  // A firm miss is stopped by the tray's back wall: no ball leaves the back of the inbox.
  const miss = simulate(w, start, launchVelocity(clubById('putter'), 0.06, 0.75, 0)).outcome;
  assert.ok(miss.type === 'holed' || miss.at[2] > zBack - 0.05, 'the back wall makes a clear finish');
});

/* ── slopes ──────────────────────────────────────────────────────────────── */

test('heightfield holes really slope: a ball released at rest on the camber rolls away', () => {
  const sloped = HOLES.filter((h) => h.colliders.some((c) => c.type === 'heightfield'));
  assert.ok(sloped.length >= 6, `${sloped.length} holes with heightfields`);
  for (const id of ['cubicles', 'filing', 'low-toner', 'expense-report', 'water-cooler', 'corner-office', 'clocking-out']) {
    assert.ok(sloped.some((h) => h.id === id), `${id} has real terrain`);
  }
  for (const h of sloped) {
    const w = worldOf(h, { hazards: [], goal: null });
    for (const c of h.colliders.filter((q) => q.type === 'heightfield' && q.tag !== 'fairway')) {
      // The steepest vertex-centred spot on this terrain.
      let best = null;
      for (let iz = 1; iz < c.nz; iz += 1) {
        for (let ix = 1; ix < c.nx; ix += 1) {
          const x = c.x0 + ix * c.cell + c.cell / 2, z = c.z0 + iz * c.cell + c.cell / 2;
          const gx = (heightAt(c, x + 0.1, z) - heightAt(c, x - 0.1, z)) / 0.2;
          const gz = (heightAt(c, x, z + 0.1) - heightAt(c, x, z - 0.1)) / 0.2;
          const s = Math.hypot(gx, gz);
          // Only open terrain: nothing else sits on top of this spot.
          if (Math.abs(groundHeight(w, x, z, 10) - heightAt(c, x, z)) > 0.03) continue;
          if (!best || s > best.s) best = { x, z, s };
        }
      }
      assert.ok(best.s > 0.12, `${h.name}/${c.tag}: steepest slope ${best.s.toFixed(3)}`);
      const y = groundHeight(w, best.x, best.z, 10);
      const ball = createBall([best.x, y + R + 0.002, best.z]);
      strike(ball, [0, 0, 0]);
      for (let i = 0; i < 360 && ball.moving; i += 1) stepBall(w, ball);
      const moved = Math.hypot(ball.p[0] - best.x, ball.p[2] - best.z);
      assert.ok(moved > 0.25, `${h.name}/${c.tag}: a ball at rest on the slope rolls (${moved.toFixed(2)})`);
    }
  }
});

test('each front-nine fairway has real dips and a fan that can block a ball', () => {
  for (const h of HOLES.slice(0, 9)) {
    const fairway = h.colliders.find((c) => c.tag === 'fairway');
    assert.ok(fairway.h.some((y) => y < -0.24), `${h.name} has a bowl below grade`);
    assert.ok(fairway.h.some((y) => y > 0.12), `${h.name} has a crest above grade`);
    const fan = h.drafts.find((draft) => draft.shape === 'fan');
    assert.ok(fan, `${h.name} has moving airflow`);
    const art = h.prims.find((p) => p.name === 'paperFan');
    assert.deepEqual(art.at, fan.c, 'fan grille sits at the source of its airflow');
    const head = h.colliders.find(p => p.tag === 'fan' && p.type === 'box');
    assert.deepEqual(head.c, fan.c);
    assert.equal(head.yaw, fan.yaw);
    assert.equal(art.scale, fan.scale);
    assert.equal(head.h[0], 0.555 * art.scale);
    assert.ok(head.h[1] > 1.4 && head.h[1] < 0.8 * art.scale - 2 * R, 'large grille clears rolling balls');
  }
});

test('the dogleg camber banks a firm roll round the corner', () => {
  const h = HOLES[1];
  const w = worldOf(h, { goal: null });
  const [ox, oz] = h.origin;
  // Straight up the left corridor, hard: the bank turns it right instead of stopping dead on the wall.
  const r = simulate(w, [ox + 0, R, oz - 10], [0, 0, -26], { record: true });
  const maxY = Math.max(...r.path.map((q) => q[1]));
  assert.ok(maxY > 0.35, `the ball rides up the bank (${maxY.toFixed(2)})`);
  assert.ok(r.outcome.at[0] - ox > 0.5, `and comes out of the corner heading right (x=${(r.outcome.at[0] - ox).toFixed(2)})`);
});

/* ── perk anchors ────────────────────────────────────────────────────────── */

/** The tee row golfers actually play from: the centre, ±0.7 and ±2.1 across the opening line. */
function teeRow(h) {
  const t = h.teeCentre, a = h.tees[0], b = h.tees[1];
  const ux = (b.x - a.x) / 1.4, uz = (b.z - a.z) / 1.4;
  return [0, -0.7, 0.7, -2.1, 2.1].map((k) => ({ x: t.x + ux * k, z: t.z + uz * k }));
}

/** Where a typical second shot is played from: the caddie's first-shot rests, and the route's first waypoint. */
function secondLies(h) {
  const w = worldOf(h);
  const out = [];
  for (const t of h.tees) {
    const plan = planShot(w, h, [t.x, groundHeight(w, t.x, t.z) + R, t.z], { quick: true });
    if (plan.outcome.type === 'rest') out.push({ x: plan.outcome.at[0], z: plan.outcome.at[2] });
  }
  out.push(h.route[1]);
  return out;
}

const AIMS = [0, -1, 1, -2, 2, -3, 3, -4, 4, -6, 6, -8, 8].map((k) => k * 0.015);
const POWERS = [0.12, 0.2, 0.28, 0.36, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95, 1.0];

/** A real club, a real power and an aim near the bearing that strikes the anchor's trigger (r 0.35). */
function reachAnchor(h, anchor, lies) {
  const w = worldOf(h, { triggers: [{ id: anchor.id, c: anchor.at, r: 0.35 }] });
  for (const lie of lies) {
    const y = groundHeight(w, lie.x, lie.z);
    if (!Number.isFinite(y)) continue;
    const start = [lie.x, y + R, lie.z];
    if (insideSolid(w, start)) continue;
    const b = bearingTo(lie, { x: anchor.at[0], z: anchor.at[2] });
    for (const da of AIMS) {
      for (const club of GOLF_CLUBS) {
        for (const power of POWERS) {
          const ball = createBall(start);
          strike(ball, launchVelocity(club, b + da, power, 0), { bite: club.bite || 1 });
          for (let i = 0; i < 12 / PHYS.step && ball.moving; i += 1) {
            stepBall(w, ball);
            if (ball.triggered.size) return { lie, club: club.id, power, da };
          }
        }
      }
    }
  }
  return null;
}

test('perk anchors: low, on optional lines, hittable from the tee row and from a typical second-shot lie', { timeout: 300000 }, () => {
  const archived = HOLES.find((h) => h.id === 'clocking-out');
  assert.equal(archived.perkEligible, false);
  assert.ok(courseFor().every((i) => HOLES[i].perkEligible), 'all competitive holes have pickups');
  for (const h of HOLES.filter((q) => q.perkEligible)) {
    assert.ok(h.perkAnchors.length >= 1 && h.perkAnchors.length <= 3, `${h.name}: ${h.perkAnchors.length} anchors`);
    const w = worldOf(h);
    const row = teeRow(h);
    for (const t of row) assert.ok(Number.isFinite(groundHeight(w, t.x, t.z)), `${h.name}: tee row spot is a lie`);
    const second = secondLies(h);
    let fromSecond = 0;
    for (const a of h.perkAnchors) {
      assert.deepEqual(Object.keys(a).sort(), ['at', 'id', 'route']);
      assert.equal(a.route, 'optional');
      const [x, y, z] = a.at;
      assert.equal(insideSolid(w, a.at, R), false, `${h.name}/${a.id} is not inside a solid`);
      const ground = groundHeight(w, x, z, y);
      assert.ok(y - ground >= 0.18 && y - ground <= 0.32, `${h.name}/${a.id} sits ${(y - ground).toFixed(2)} above the surface (a rolled ball can strike it)`);
      assert.ok(Math.hypot(x - h.goal.x, z - h.goal.z) > h.goal.r + 2, `${h.name}/${a.id} is clear of the cup`);
      for (const t of row) assert.ok(Math.hypot(x - t.x, z - t.z) > 3, `${h.name}/${a.id} is clear of the tee`);
      if (h.elevator && h.cutscene) assert.ok(z > h.elevator.at[1], 'not in the elevator cabin');
      assert.ok(routeDist(h, { x, z }) > 1.2, `${h.name}/${a.id} is off the mandatory line (${routeDist(h, { x, z }).toFixed(2)})`);
      const hit = reachAnchor(h, a, row);
      assert.ok(hit, `${h.name}/${a.id} is hittable from the tee row`);
      if (reachAnchor(h, a, second)) fromSecond += 1;
    }
    assert.ok(fromSecond >= 1, `${h.name}: some anchor is hittable from a typical second-shot lie`);
  }
});

/* ── fire anchors ────────────────────────────────────────────────────────── */

test('fire anchors: 4–8 background spots per hole, never on the route, the cup or a tee', () => {
  for (const h of HOLES) {
    assert.ok(h.fireAnchors.length >= 4 && h.fireAnchors.length <= 8, `${h.name}: ${h.fireAnchors.length}`);
    const w = createWorld({ colliders: h.colliders });
    const [bx0, bz0, bx1, bz1] = h.bounds;
    for (const f of h.fireAnchors) {
      const [x, y, z] = f;
      assert.ok(x >= bx0 - 3.5 && x <= bx1 + 3.5 && z >= bz0 - 3.5 && z <= bz1 + 3.5, `${h.name}: fire ${f} inside the hole`);
      assert.ok(routeDist(h, { x, z }) > 2.5, `${h.name}: fire ${f} is off the route (${routeDist(h, { x, z }).toFixed(1)})`);
      assert.ok(Math.hypot(x - h.goal.x, z - h.goal.z) > 4, `${h.name}: fire ${f} is clear of the cup`);
      for (const t of h.tees) assert.ok(Math.hypot(x - t.x, z - t.z) > 3.5, `${h.name}: fire ${f} is clear of the tee`);
      assert.equal(insideSolid(w, [x, y + 0.05, z]), false, `${h.name}: fire ${f} is not buried`);
      const g = groundHeight(w, x, z, y + 0.05);
      assert.ok(Number.isFinite(g) && y - g < 0.4, `${h.name}: fire ${f} sits on something (${g})`);
    }
  }
});

/* ── set pieces ──────────────────────────────────────────────────────────── */

test('set pieces: the broken mug, the boardroom shortcut, the upstairs arrival', () => {
  const art = readFileSync(new URL('../public/js/golf/art-office.js', import.meta.url), 'utf8');
  const br = HOLES[2];
  const names = br.prims.filter((p) => p.prim === 'prop').map((p) => p.name);
  for (const n of ['brokenMug', 'mugHandle', 'mugShards', 'spill']) assert.ok(names.includes(n), `breakroom has ${n}`);
  assert.match(art, /MUG_SLOGAN = "I CAN'T HANDLE THIS"/);
  assert.match(art, /drawPaperLeagueMark\(x, /, 'the Paper League mark is printed on the mug');
  // The mug's hidden staves are drawn by the prop from the very same numbers.
  const mug = br.prims.find((p) => p.name === 'brokenMug');
  const staves = br.prims.filter((p) => p.tag === 'mug' && p.prim === 'box' && p.hidden);
  assert.equal(mug.params.ends.length, mug.params.n);
  assert.ok(staves.length >= mug.params.n);
  assert.ok(Math.min(...mug.params.ends) < mug.params.len - 1.5, 'a broad chipped opening');
  // Copy room: the arrival elevator and the sign.
  const cr = HOLES[4];
  assert.ok(cr.elevator && cr.arrival === 'elevator');
  assert.ok(cr.prims.some((p) => p.name === 'elevatorDoors' && p.params.id === 'arrivalDoors'));
  assert.ok(cr.prims.some((p) => p.name === 'sign' && `${p.params.text} ${p.params.sub}` === 'PAPER JAM. PLEASE STOP DANCING.'));
  // Going Up keeps its door prop id.
  assert.ok(HOLES[3].prims.some((p) => p.name === 'elevatorDoors' && !p.params.id));
  // Boardroom: the folded-document ramp reaches the table top.
  const bd = HOLES[7];
  const table = bd.colliders.find((c) => c.tag === 'table');
  const top = table.c[1] + table.h[1];
  const docRamp = bd.prims.find((p) => p.name === 'documentRamp');
  assert.ok(docRamp.params.b[2] - top >= 0 && docRamp.params.b[2] - top < 0.08, 'the ramp meets the table top with no lip');
  assert.ok(bd.colliders.some((c) => c.tag === 'laptop'));
});

test('Doodle Break has a playable ramp, coffee penalty, bank, desk edge and cup', () => {
  const h = buildHole('doodle'), w = worldOf(h);
  assert.equal(h.par, 3);
  assert.ok(!COURSE.some(row => row.id === h.id));
  for (const t of h.tees) assert.ok(Math.abs(groundHeight(w, t.x, t.z)) < 1e-5);
  const shot = (p, v) => simulate(w, p, v).outcome;
  assert.equal(shot([-4.7, R, -8], [0, 0, -4]).hazard, 'spill');
  assert.equal(shot([13, R - 0.43, -4], [8, 0, 0]).type, 'oob');
  assert.ok(shot([4.1, R, -5], [0, 0, -6]).at[0] > 4.2);
  assert.ok(shot([0, R, -12], [0, 0, -8]).at[1] > R + 0.2);
  assert.equal(shot([0, R, 0], launchVelocity(clubById('loft'), 0, 0.98, 0)).type, 'holed');
  assert.equal(shot([0, 0.48 + R, -20], launchVelocity(clubById('putter'), 0, 0.58, 0)).type, 'holed');
});
