/**
 * The Foldverse toolkit: noise, bodies, effects, voxels, nav, terrain,
 * materials, motion and mesh optimisation. These are the shared pieces every
 * game now uses, so they get tests that do not need a browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Noise2D, cellular2, fbm2, hash2i, rng, simplex2, simplex3, strata, warp2,
} from '../public/js/fold/noise.js';
import { PaperBody, PaperPhysics, tossBody } from '../public/js/fold/physics.js';
import { FX_PRESETS, FoldFx, createFoldFx } from '../public/js/fold/fx.js';
import { VoxelGrid, boardGrid, fillBox, surfaceQuads } from '../public/js/fold/voxel.js';
import { NavGrid, Wanderer, flockStep } from '../public/js/fold/nav.js';
import { heightAt, ridgeHeights, terrainLayers, terrainQuads } from '../public/js/fold/terrain.js';
import { PAPER_STOCKS, materialCanvas, materialSpec } from '../public/js/fold/materials.js';
import {
  MotionBlend, proceduralClip, sampleTrack, spring, squashStretch, turnToward,
} from '../public/js/fold/anim.js';
import {
  cacheScore, meshStats, optimizeMesh, reorderTriangles, simplify, weldVertices,
} from '../public/js/fold/meshopt.js';
import { PaperGrade } from '../public/js/fold/forge.js';
import { PaperBoard } from '../public/js/fold/board.js';
import { createFlock, updateFlock } from '../public/js/fold/birds.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function fakeCtx() {
  const calls = { fill: 0, stroke: 0, fillRect: 0, drawImage: 0 };
  const gradient = { addColorStop() {} };
  const pattern = { setTransform() {} };
  const ctx = {
    calls,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    roundRect() {},
    rect() {},
    clip() {},
    setLineDash() {},
    fill() { calls.fill += 1; },
    stroke() { calls.stroke += 1; },
    fillRect() { calls.fillRect += 1; },
    strokeRect() {},
    fillText() {},
    strokeText() {},
    measureText: (s) => ({ width: String(s).length * 6 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => pattern,
    drawImage() { calls.drawImage += 1; },
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData() {},
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
  };
  return ctx;
}

/* ── noise ─────────────────────────────────────────────────────────────── */

test('noise is deterministic and stays in range', () => {
  for (let i = 0; i < 200; i += 1) {
    const x = i * 0.37 - 20;
    const y = i * -0.21 + 4;
    const a = simplex2(x, y, 7);
    const b = simplex2(x, y, 7);
    assert.equal(a, b);
    assert.ok(a >= -1.001 && a <= 1.001, `simplex2 in range, got ${a}`);
    assert.ok(Number.isFinite(simplex3(x, y, i * 0.1, 7)));
    assert.ok(fbm2(x, y, { seed: 7, octaves: 5 }) >= -1.001);
    assert.ok(fbm2(x, y, { seed: 7, octaves: 5 }) <= 1.001);
  }
  assert.notEqual(simplex2(0.4, 0.2, 1), simplex2(0.4, 0.2, 2));
  assert.ok(hash2i(3, 9, 1) >= 0 && hash2i(3, 9, 1) < 1);
});

test('noise features: cellular edges, warped points, strata bands, seeded rng', () => {
  const c = cellular2(0.3, 0.7, { seed: 4, frequency: 2 });
  assert.ok(c.f1 >= 0);
  assert.ok(c.f2 >= c.f1);
  assert.ok(c.edge >= 0);
  const [wx, wy] = warp2(1, 2, { seed: 5, amount: 0.8 });
  assert.ok(Number.isFinite(wx) && Number.isFinite(wy));
  assert.equal(strata(-1, 4), 0);
  assert.equal(strata(1, 4), 3);
  const rand = rng(12);
  const first = rand();
  assert.equal(first, rng(12)());
  const noise = new Noise2D(9);
  assert.equal(noise.get(0.2, 0.3), simplex2(0.2, 0.3, 9));
});

/* ── physics ───────────────────────────────────────────────────────────── */

test('a paper body falls, lands and goes to sleep without exploding', () => {
  const world = new PaperPhysics({ gravity: 1200, floor: 300, left: 0, right: 400 });
  const b = world.add(new PaperBody({ x: 200, y: 40, r: 6, restitution: 0.5 }));
  for (let i = 0; i < 240; i += 1) world.step(1 / 60);
  assert.ok(near(b.y, 294, 0.6), `rests on the floor, y=${b.y}`);
  assert.ok(b.sleeping, 'a settled body sleeps');
  assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y));
});

test('bounce loses energy and two bodies separate', () => {
  const world = new PaperPhysics({ gravity: 900, floor: 200 });
  const ball = world.add(new PaperBody({ x: 50, y: 20, r: 5, restitution: 0.8, drag: 0 }));
  let highest = 0;
  for (let i = 0; i < 120; i += 1) {
    world.step(1 / 60);
    highest = Math.max(highest, 200 - ball.y);
  }
  assert.ok(highest > 20 && highest < 180, `bounce height sane, got ${highest}`);
  const a = world.add(new PaperBody({ x: 100, y: 100, r: 10, vx: 50, drag: 0 }));
  const c = world.add(new PaperBody({ x: 112, y: 100, r: 10, vx: -50, drag: 0 }));
  for (let i = 0; i < 20; i += 1) world.step(1 / 60);
  assert.ok(Math.hypot(a.x - c.x, a.y - c.y) >= 19.5, 'discs do not overlap');
});

test('static pegs and boxes push a body out, and tossBody gives a body velocity', () => {
  const world = new PaperPhysics({ gravity: 0 });
  world.peg(200, 100, 14);
  const b = world.add(new PaperBody({ x: 200, y: 100, r: 5 }));
  world.step(1 / 60);
  assert.ok(Math.hypot(b.x - 200, b.y - 100) > 18.5);
  world.clear();
  world.box(100, 100, 40, 40);
  const c = world.add(new PaperBody({ x: 100, y: 100, r: 5 }));
  world.step(1 / 60);
  assert.ok(c.x > 120 || c.x < 80 || c.y > 120 || c.y < 80);
  const rand = rng(3);
  const tossed = tossBody(rand, { x: 10, y: 10, speed: 300 });
  assert.ok(Math.hypot(tossed.vx, tossed.vy) > 30);
});

/* ── effects ───────────────────────────────────────────────────────────── */

test('every effect preset is well formed and the director caps its particles', () => {
  for (const [name, preset] of Object.entries(FX_PRESETS)) {
    assert.ok(Array.isArray(preset.layers) && preset.layers.length, `${name} has layers`);
    for (const layer of preset.layers) {
      assert.ok(typeof layer.kind === 'string' && layer.kind);
      assert.ok(layer.count >= 1);
      assert.ok(Array.isArray(layer.color) && layer.color.length, `${name}/${layer.kind} has colours`);
      assert.ok(layer.life[0] <= layer.life[1] || layer.life[0] === layer.life[1]);
    }
  }
  const fx = new FoldFx({ seed: 4, limit: 80 });
  const added = fx.burst('creaseBoom', 100, 100, { amount: 3 });
  assert.ok(added > 10);
  assert.ok(fx.count <= 80);
  const ctx = fakeCtx();
  fx.update(0.016, { floor: 300, width: 800, height: 600 });
  fx.draw(ctx);
  assert.ok(ctx.calls.fill + ctx.calls.stroke > 0, 'the effect draws something');
  for (let i = 0; i < 300; i += 1) fx.update(0.05, { floor: 300, width: 800, height: 600 });
  assert.equal(fx.count, 0, 'all particles expire');
  assert.equal(createFoldFx().count, 0);
});

test('effect particles land on a floor instead of falling forever', () => {
  const fx = new FoldFx({ seed: 1, gravityScale: 1 });
  fx.emit('confetti', 100, 100, { count: 12, gravity: 900, speed: [10, 40] });
  for (let i = 0; i < 200; i += 1) fx.update(1 / 60, { floor: 260, width: 400, height: 400 });
  for (const p of fx.items) assert.ok(p.y <= 262, 'confetti rests on the floor');
});

/* ── voxels ────────────────────────────────────────────────────────────── */

test('voxel surface extraction keeps only the skin', () => {
  const grid = new VoxelGrid();
  grid.set(0, 0, 0, '#fffdf5');
  assert.equal(surfaceQuads(grid).indices.length, 6 * 6);
  fillBox(grid, 0, 0, 0, 2, 2, 2, '#f4ecd8');
  assert.equal(grid.size, 27);
  const quads = surfaceQuads(grid);
  // 26 visible cells × 6 faces; the centre is hidden
  assert.equal(quads.indices.length / 6, 54, 'six faces on each of nine surface cells');
  assert.equal(quads.positions.length / 3, 54 * 4);
  assert.ok(quads.colors.length === quads.positions.length);
});

test('a paper board chips, throws bodies and folds itself shut', () => {
  const board = new PaperBoard({ cols: 12, rows: 8, originY: 2.73 });
  assert.equal(board.size, 96);
  const project = (x, y) => ({ x: 200 + x * 40, y: 600 - y * 40, s: 40 });
  const { removed, point } = board.chipAt(0.2, 3.6, { project, seed: 7 });
  assert.ok(removed.length >= 1, 'the hit removes cells');
  assert.equal(board.size, 96 - removed.length);
  assert.ok(point && project(0.2, 3.6).x === point.x, 'the impact is projected');
  assert.equal(board.shards.length, Math.min(removed.length, 20), 'the removed cells become chips');
  assert.ok(board.rebuildIn > 0);

  // A chip in the same hole is a no-op until the board repairs.
  const again = board.chipAt(0.2, 3.6, { project, seed: 9 });
  assert.equal(again.removed.length, 0);

  let rebuilt = false;
  for (let i = 0; i < 100; i += 1) {
    if (board.update(1 / 30, { floor: 700, left: 0, right: 432 })) rebuilt = true;
  }
  assert.equal(rebuilt, true, 'the board folds itself shut');
  assert.equal(board.size, 96, 'the repair restores every cell');
  assert.equal(board.shards.length, 0, 'the chips fade and are removed');
});

test('a pushed pigeon is sent back to the apron and given a new path', () => {
  const blocked = (x, z) => Math.abs(x) < 6 && Math.abs(z) < 13;
  const flock = createFlock({ count: 3, minX: -10, maxX: 10, minZ: -14, maxZ: 14, cell: 1.4, blocked, seed: 4 });
  for (let i = 0; i < 240; i += 1) {
    updateFlock(flock, 1 / 60, { avoid: flock.birds.map((b) => ({ x: b.x, z: b.z, r: 8 })) });
  }
  for (const bird of flock.birds) {
    const cell = flock.grid.worldToCell(bird.wanderer.x, bird.wanderer.y);
    assert.equal(flock.grid.blocked(cell.cx, cell.cy), false, 'no pigeon stands on the court');
    assert.ok(Array.isArray(bird.wanderer.path));
  }
});

test('voxel fracture removes a hole and returns debris directions', () => {
  const grid = fillBox(new VoxelGrid(), 0, 0, 0, 5, 5, 5, '#fffdf5');
  const before = grid.size;
  const removed = grid.fracture(2, 2, 2, 1.4, { seed: 2 });
  assert.ok(removed.length > 0);
  assert.ok(grid.size < before);
  assert.ok(!grid.has(2, 2, 2));
  for (const cell of removed) {
    assert.ok(Number.isFinite(cell.nx) && Number.isFinite(cell.ny));
  }
  const board = boardGrid({ cols: 8, rows: 6 });
  assert.equal(board.size, 48);
  assert.ok(board.get(0, 0, 0).color !== board.get(4, 3, 0).color, 'frame is a different stock');
});

/* ── navigation ────────────────────────────────────────────────────────── */

test('A* walks around a wall and refuses a sealed room', () => {
  const grid = new NavGrid({
    cols: 20,
    rows: 20,
    cell: 10,
    blocked: (cx, cy) => (cx === 10 && cy > 2 && cy < 18) || (cx === 0 && cy === 0),
  });
  const path = grid.path({ cx: 3, cy: 10 }, { cx: 17, cy: 10 });
  assert.ok(path.length > 10, 'path is not a straight line through the wall');
  assert.deepEqual(path[0], { cx: 3, cy: 10 });
  assert.deepEqual(path[path.length - 1], { cx: 17, cy: 10 });
  for (const step of path) assert.ok(grid.isOpen(step.cx, step.cy));
  assert.ok(!path.some((p) => p.cx === 10 && p.cy > 2 && p.cy < 18));
  assert.deepEqual(grid.nearestOpen(0, 0), { cx: 1, cy: 0 });
});

test('a wanderer follows its corridor and stops at the end', () => {
  const grid = new NavGrid({ cols: 12, rows: 6, cell: 20, blocked: (cx) => cx === 6 });
  const rand = rng(5);
  const bird = new Wanderer({ x: 10, y: 60, speed: 40, rng: rand, radius: 5 });
  bird.pickTarget(grid);
  const start = { x: bird.x, y: bird.y };
  for (let i = 0; i < 200; i += 1) bird.update(1 / 30, grid, { avoid: [{ x: 40, y: 60, r: 24 }] });
  assert.ok(Math.hypot(bird.x - start.x, bird.y - start.y) > 4, 'the bird moved');
  assert.ok(bird.x >= 0 && bird.x <= 240);
  const flock = [
    { x: 50, y: 50, vx: 10, vy: 0, r: 6 },
    { x: 54, y: 50, vx: 0, vy: 0, r: 6 },
  ];
  flockStep(flock, 1 / 60, { width: 200, height: 200, speed: 40 });
  assert.ok(Math.hypot(flock[0].vx, flock[0].vy) > 1);
});

/* ── terrain ───────────────────────────────────────────────────────────── */

test('terrain ridges are deterministic, bounded and layer up', () => {
  const a = ridgeHeights({ count: 33, seed: 4 });
  const b = ridgeHeights({ count: 33, seed: 4 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 33);
  for (const h of a) assert.ok(h >= 0 && h <= 1);
  const layers = terrainLayers({ layers: 4, count: 24, seed: 2 });
  assert.equal(layers.length, 4);
  assert.ok(layers[0].color && layers[3].color);
  assert.ok(layers[3].depth > layers[0].depth);
  assert.ok(heightAt(1, 1, { seed: 4 }) >= 0);
  assert.equal(heightAt(1, 1, { seed: 4 }), heightAt(1, 1, { seed: 4 }));
  const mesh = terrainQuads({ cols: 4, rows: 3, seed: 4 });
  assert.equal(mesh.indices.length, 4 * 3 * 6);
  assert.equal(mesh.positions.length, 4 * 3 * 4 * 3);
});

/* ── materials ─────────────────────────────────────────────────────────── */

test('material stocks are declared and safe without a DOM', () => {
  for (const [kind, spec] of Object.entries(PAPER_STOCKS)) {
    assert.match(spec.base, /^#[0-9a-f]{6}$/i, `${kind} base colour`);
    const meta = materialSpec(kind, { size: 64 });
    assert.equal(meta.kind, kind);
    assert.equal(meta.size, 64);
  }
  assert.equal(materialSpec('nope').kind, 'paper');
  assert.equal(materialCanvas('paper'), null, 'no document in node; returns null');
});

/* ── motion ────────────────────────────────────────────────────────────── */

test('clip sampling, crossfades and additive layers produce sane channels', () => {
  const keys = [[0, 0], [1, 1], [2, 0]];
  assert.equal(sampleTrack(keys, 0), 0);
  assert.equal(sampleTrack(keys, 1), 1);
  assert.equal(sampleTrack(keys, 2), 0);
  assert.equal(sampleTrack(keys, 2, { loop: true, duration: 2 }), 0);
  const flap = {
    name: 'flap',
    duration: 1,
    tracks: { wing: [[0, -1], [0.5, 1], [1, -1]] },
  };
  const glide = {
    name: 'glide',
    duration: 1,
    tracks: { wing: [[0, 0.2], [1, 0.2]] },
  };
  const sparkle = {
    name: 'sparkle',
    duration: 1,
    additive: true,
    tracks: { wing: [[0, 0.1], [1, 0.1]] },
  };
  const mixer = new MotionBlend({ wing: 0 });
  mixer.add(flap).add(glide).add(sparkle);
  mixer.play('flap', { fade: 0.001 });
  for (let i = 0; i < 20; i += 1) mixer.update(1 / 30);
  assert.ok(mixer.channels.wing >= -1.01 && mixer.channels.wing <= 1.01);
  mixer.play('glide', { fade: 0.001 });
  mixer.play('sparkle', { fade: 0.001, weight: 1 });
  for (let i = 0; i < 40; i += 1) mixer.update(1 / 30);
  assert.ok(near(mixer.channels.wing, 0.3, 0.02), `additive glide, got ${mixer.channels.wing}`);
  const procedural = proceduralClip('p', 1, { wing: 8 }, (channel, t) => Math.sin(t * Math.PI * 2));
  assert.equal(procedural.tracks.wing.length, 9);
  const s = spring(0, 1, 0, { stiffness: 90, damping: 12, dt: 1 / 60 });
  assert.ok(s.value > 0 && s.value < 1);
  assert.ok(squashStretch(2).sy < 1);
  assert.ok(squashStretch(2).sx > 1);
  assert.ok(turnToward(0, 3.1, 8, 1 / 60) > 0);
});

/* ── mesh optimisation ─────────────────────────────────────────────────── */

test('welding, cache sorting and simplification keep a valid mesh', () => {
  const positions = [
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, 0, 1, 0, 0, 0, 1, 0,
  ];
  const indices = [0, 1, 2, 3, 4, 5];
  const welded = weldVertices(positions, indices);
  assert.equal(welded.positions.length, 9);
  assert.equal(welded.indices.length, 6, 'duplicate triangle survives (both are real faces)');
  const scoreBefore = cacheScore(indices);
  const sorted = reorderTriangles(indices);
  assert.equal(sorted.length, indices.length);
  assert.ok(cacheScore(sorted) <= scoreBefore + 1e-9);
  const big = [];
  const bigIdx = [];
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 5; x += 1) {
      const i = big.length / 3;
      big.push(x, 0, y, x + 1, 0, y, x + 1, 0, y + 1, x, 0, y + 1);
      bigIdx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    }
  }
  const mixed = weldVertices(big, bigIdx);
  const simple = simplify(mixed.positions, mixed.indices, 0.5);
  assert.ok(simple.indices.length % 3 === 0);
  assert.ok(simple.positions.length <= mixed.positions.length + 3);
  const stats = meshStats(big, bigIdx);
  assert.equal(stats.triangles, 50);
  const optimized = optimizeMesh(big, bigIdx, { ratio: 0.5 });
  assert.ok(optimized.indices.length <= bigIdx.length);
  assert.ok(optimized.indices.every((i) => i >= 0 && i < optimized.positions.length / 3));
});

/* ── forge ─────────────────────────────────────────────────────────────── */

test('the paper grade runs its passes and decays its punches', () => {
  const grade = new PaperGrade({ seed: 2, grain: 0.1, vignette: 0.2, leak: 0.05 });
  const ctx = fakeCtx();
  grade.update(1 / 60);
  grade.draw(ctx, 800, 600);
  assert.ok(ctx.calls.fillRect > 0);
  grade.punch({ flash: 0.4, streaks: 1, ink: 0.6, registration: 0.5 });
  grade.draw(ctx, 800, 600, { source: { width: 800, height: 600 } });
  assert.equal(ctx.calls.drawImage, 2, 'two misregistered plates');
  for (let i = 0; i < 200; i += 1) grade.update(1 / 60);
  assert.equal(grade.flash, 0);
  grade.fold();
  assert.equal(grade.wipe, 1);
});
