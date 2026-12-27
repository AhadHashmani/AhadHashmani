import test from 'node:test';
import assert from 'node:assert/strict';
import { motionWindow } from '../public/js/playtest.js';
import { collectPlaytests } from '../lib/playtest.js';

test('counts significant reversals, excludes noise and never bridges a sensor break', () => {
  const w = motionWindow(0);
  for (const [t, alpha] of [[10, 85], [30, -10], [40, -80], [60, null]]) w.sample({ alpha }, t);
  assert.deepEqual(w.take(300, true), { ms: 300, peak: 85, samples: 3, changes: 1, gaps: 1, maxGap: 260 });
  w.sample({ alpha: 62 }, 500);
  const r = w.take(600, true);
  assert.equal(r.changes, 0);
  assert.equal(r.gaps, 0);
  assert.equal(w.take(1300, false).gaps, 0);
});

test('playtest store restricts seats, bounds retention and strips extra fields', async () => {
  let receive;
  const data = { events: Array(2000).fill(null) };
  const socket = { data: {}, on: (_, handler) => { receive = handler; } };
  collectPlaytests(socket, { load: async () => data, save: async () => {} });
  const row = { game: 'golf', tag: 'missed', input: 'motion', ...motionWindow(0).take(100, true), raw: [1, 2, 3], name: 'guest' };
  await receive(row);
  assert.equal(data.events.at(-1), null);
  socket.data.golf = { role: 'phone' };
  await receive({ ...row, tag: 'unexpected' });
  assert.equal(data.events.at(-1), null);
  await receive(row);
  const saved = data.events.at(-1);
  assert.equal(saved.tag, 'missed');
  assert.ok(!('raw' in saved || 'name' in saved));
  assert.equal(data.events.length, 2000);
});
