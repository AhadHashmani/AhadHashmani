import test from 'node:test';
import assert from 'node:assert/strict';
import { POSES, PANEL_ORDER, foldAngles, panelAt, sheetPoint, SHEET } from '../shared/paper-craft.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test('a rip stays on the same bit of paper through the fold', () => {
  // Two marks on one panel keep their spacing in both forms (the panel is rigid),
  // and the left half mirrors the right.
  const marks = [[0.9, 0.7], [0.6, 0.5], [0.1, 0.05], [0.2, 0.8]];
  for (const [u, v] of marks) {
    const a = panelAt(u, v);
    const b = panelAt(u, Math.min(1, v + 0.1));
    if (a.id !== b.id) continue;
    for (const form of ['plane', 'boat']) {
      const p = sheetPoint(u, v, POSES[form]);
      const q = sheetPoint(u, Math.min(1, v + 0.1), POSES[form]);
      const flat = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(Math.abs(dist(p, q) - flat) < 1e-9, `${form} ${u},${v}`);
      const m = sheetPoint(-u, v, POSES[form]);
      assert.ok(Math.abs(m.x + p.x) < 1e-9 && Math.abs(m.y - p.y) < 1e-9);
    }
  }
});

test('the plane hangs its keel under the wings and the boat stands its sides up', () => {
  const tipPlane = sheetPoint(0.95, 0.9, POSES.plane);
  const keelPlane = sheetPoint(0.05, 0.9, POSES.plane);
  assert.ok(Math.abs(tipPlane.x) > 0.8, 'plane wings spread wide');
  const wingBoat = sheetPoint(0.55, 0.9, POSES.boat);
  assert.ok(wingBoat.y > 0.2 && Math.abs(wingBoat.x) < 0.6, 'boat sides stand up');
  const bow = sheetPoint(0.05, 0.02, POSES.boat);
  assert.ok(bow.y > 0.2, 'boat bow tucks up');
  assert.ok(keelPlane.y > 0, 'plane keel rises from the crease');
});

test('every hinge moves inside its own window of the fold', () => {
  for (const to of ['boat', 'plane']) {
    const from = to === 'boat' ? 'plane' : 'boat';
    assert.deepEqual(foldAngles(from, to, 0), POSES[from]);
    assert.deepEqual(foldAngles(from, to, 1), POSES[to]);
    const mid = foldAngles(from, to, 0.5);
    assert.ok(PANEL_ORDER.some((id) => mid[id] !== POSES[from][id] && mid[id] !== POSES[to][id]));
  }
  assert.ok(SHEET.tail > SHEET.nose);
});
