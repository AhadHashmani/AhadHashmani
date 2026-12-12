import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHole, courseFor } from '../shared/golf-course.js';
import { createWorld, groundHeight, insideSolid } from '../shared/golf-physics.js';
import { workerLayouts, workerPose, workerReaction } from '../shared/golf-workers.js';

test('each room has stable worker identities and safe side-lane patrol positions', () => {
  const ids = new Set();
  for (const index of courseFor()) {
    const hole = buildHole(index);
    const world = createWorld(hole);
    const workers = workerLayouts(hole);
    assert.equal(workers.length, 2);
    for (const worker of workers) {
      assert.ok(!ids.has(worker.id));
      ids.add(worker.id);
      for (const time of Array.from({ length: 24 }, (_, i) => i * 2 * Math.PI / 24 / 1.05)) {
        const { x, z } = workerPose(worker, time);
        const y = groundHeight(world, x, z, 2);
        assert.ok(Number.isFinite(y), worker.id);
        assert.equal(insideSolid(world, [x, y + 0.9, z], 0.56), false, worker.id);
        assert.ok(Math.hypot(x - hole.teeCentre.x, z - hole.teeCentre.z) > 3);
      }
    }
  }
});

test('workers react once per shot and retain their own paper marks', () => {
  const memory = Object.create(null);
  const hit = { shotId: 'a', zone: 'body', strength: 3, now: 2 };
  assert.ok(workerReaction(memory, 'reception:0', hit));
  assert.equal(workerReaction(memory, 'reception:0', { ...hit, now: 3 }), null);
  const harder = { shotId: 'b', zone: 'upper', strength: 9, now: 3 };
  assert.equal(workerReaction(memory, 'reception:0', harder).stagger, true);
  assert.deepEqual(memory['reception:0'].marks, { body: true, upper: true });
  assert.ok(!memory['reception:1']);
  assert.equal(workerReaction(memory, 'reception:1', { ...hit, strength: 0.5 }), null);
  assert.equal(workerReaction(memory, 'reception:1', harder).stagger, true);
  assert.deepEqual(memory['reception:1'].marks, { upper: true });
});
