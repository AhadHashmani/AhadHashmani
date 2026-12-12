import test from 'node:test';
import assert from 'node:assert/strict';
import { GolfRooms } from '../lib/golf-room.js';
import { MAX_SEATS, ROOM_TTL_MS, EMOTE_COOLDOWN_MS, profileKey, cleanName, createSeqGate, escapeHtml, cleanInput } from '../shared/golf-protocol.js';

function rooms() {
  let t = 1_000_000;
  const r = new GolfRooms({ now: () => t, roomExists: (c) => c === 'ABCD' || c === 'WXYZ' });
  return { r, advance: (ms) => { t += ms; } };
}

test('names: cleaned, bounded, and keyed case/space-insensitively', () => {
  assert.equal(cleanName('  Ahad\u0007   H  '), 'Ahad H');
  assert.equal(profileKey('AHAD  h'), profileKey(' ahad H'));
  assert.equal(cleanName('x'.repeat(40)).length, 16);
  assert.equal(profileKey('   '), null);
  assert.equal(escapeHtml('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
});

test('a room seats up to eight, then refuses with a useful code', () => {
  const { r } = rooms();
  r.host('ABCD', { length: 9 });
  for (let i = 0; i < MAX_SEATS; i += 1) {
    const j = r.join('ABCD', { name: `Player ${i}` });
    assert.equal(j.ok, true);
    assert.equal(j.seat.seat, i);
  }
  const full = r.join('ABCD', { name: 'Nine' });
  assert.equal(full.ok, false);
  assert.equal(full.code, 'room-full');
  assert.ok(full.message);
});

test('unknown and expired rooms, bad names', () => {
  const { r, advance } = rooms();
  assert.equal(r.join('NOPE', { name: 'A' }).code, 'room-missing');
  assert.equal(r.join('ABCD', { name: 'A' }).code, 'room-missing', 'a relay room nobody is hosting golf in');
  r.host('ABCD');
  assert.equal(r.join('ABCD', { name: '   ' }).code, 'bad-name');
  advance(ROOM_TTL_MS + 1);
  assert.equal(r.join('ABCD', { name: 'Late' }).code, 'room-expired');
});

test('an existing seat requires its token after disconnect; duplicate labels cannot move it', () => {
  const { r } = rooms();
  r.host('ABCD');
  const a = r.join('ABCD', { name: 'Sam' });
  assert.equal(r.join('ABCD', { name: 'SAM ' }).code, 'name-taken');
  r.disconnect('ABCD', a.seat.seat);
  assert.equal(r.join('ABCD', { name: 'sam', reclaim: true }).code, 'name-taken');
  assert.equal(r.join('ABCD', { name: 'Sam', token: 'outdated' }).code, 'seat-missing');
  assert.equal(r.join('ABCD', { token: a.seat.token }).seat, a.seat);
});

test('a departing live golfer keeps their slot until the round ends', () => {
  const { r } = rooms();
  r.host('ABCD');
  const a = r.join('ABCD', { name: 'Sam' });
  r.setRunning('ABCD', true);
  r.leave('ABCD', a.seat.seat);
  assert.equal(r.roster('ABCD').seats[0].connected, false);
  assert.notEqual(r.join('ABCD', { name: 'Another' }).seat.seat, a.seat.seat);
});

test('a reconnect token returns the same seat and state', () => {
  const { r } = rooms();
  r.host('ABCD');
  const a = r.join('ABCD', { name: 'Lee', preset: 'new-hire' });
  r.ready('ABCD', a.seat.seat, { ready: true, input: 'motion' });
  const token = a.seat.token;
  r.disconnect('ABCD', a.seat.seat);
  assert.equal(r.roster('ABCD').seats[0].connected, false);
  const back = r.join('ABCD', { token });
  assert.equal(back.ok, true);
  assert.equal(back.reclaimed, true);
  assert.equal(back.seat.seat, a.seat.seat);
  assert.equal(back.seat.input, 'motion', 'input mode restored');
  assert.equal(r.roster('ABCD').seats[0].connected, true);
});

test('joining mid-round benches the seat until the next match; the roster holds steady', () => {
  const { r } = rooms();
  r.host('ABCD');
  r.join('ABCD', { name: 'A' });
  r.setRunning('ABCD', true);
  const late = r.join('ABCD', { name: 'Late' });
  assert.equal(late.ok, true);
  assert.equal(late.seat.benched, true);
  r.setRunning('ABCD', false);
  assert.equal(r.roster('ABCD').seats.find((s) => s.name === 'Late').benched, false);
});

test('inputs: only seated, connected phones; validated; emotes rate limited', () => {
  const { r, advance } = rooms();
  r.host('ABCD');
  const a = r.join('ABCD', { name: 'A' });
  assert.equal(r.input('ABCD', 5, { seq: 1, kind: 'arm' }), null, 'empty seat');
  assert.deepEqual(r.input('ABCD', 0, { seq: 1, kind: 'swing', power: 9, accuracy: 0 }).power, 1.12);
  assert.equal(r.input('ABCD', 0, { seq: 2, kind: 'teleport' }), null);
  assert.ok(r.input('ABCD', 0, { seq: 3, kind: 'emote', id: 'approved' }));
  assert.equal(r.input('ABCD', 0, { seq: 4, kind: 'emote', id: 'approved' }), null, 'cooldown');
  advance(EMOTE_COOLDOWN_MS + 1);
  assert.ok(r.input('ABCD', 0, { seq: 5, kind: 'emote', id: 'yikes' }));
  r.disconnect('ABCD', a.seat.seat);
  assert.equal(r.input('ABCD', 0, { seq: 6, kind: 'arm' }), null, 'a dropped phone cannot act');
});

test('seq gate: each seat\'s commands apply once, in order', () => {
  const g = createSeqGate();
  assert.equal(g.accept(0, 1), true);
  assert.equal(g.accept(0, 1), false, 'duplicate');
  assert.equal(g.accept(0, 0), false, 'stale');
  assert.equal(g.accept(1, 1), true, 'seats are independent');
  assert.equal(g.accept(0, 2), true);
  assert.equal(cleanInput({ kind: 'arm' }), null, 'no seq, no command');
});

test('overdue seats are reported after the reconnect grace; leaving frees the seat', () => {
  const { r, advance } = rooms();
  r.host('ABCD');
  r.join('ABCD', { name: 'A' });
  r.join('ABCD', { name: 'B' });
  r.disconnect('ABCD', 1);
  assert.deepEqual(r.overdue('ABCD'), []);
  advance(91_000);
  assert.deepEqual(r.overdue('ABCD'), [1]);
  assert.equal(r.roster('ABCD').seats[1].overdue, true);
  assert.equal(r.leave('ABCD', 0), true);
  assert.equal(r.join('ABCD', { name: 'C' }).seat.seat, 0, 'the freed seat is reused');
});

test('a display refresh can restore the cached snapshot', () => {
  const { r } = rooms();
  r.host('ABCD');
  r.snapshot('ABCD', { matchId: 'm1', hole: 3 });
  const again = r.host('ABCD');
  assert.deepEqual(again.room.snapshot, { matchId: 'm1', hole: 3 });
});
