import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'paper-league-relay-'));
const accounts = await import('../lib/accounts.js');
const relay = await import('../lib/relay.js');

/** A tiny socket.io stand-in: enough for the relay's register/emit path. */
function socket(id) {
  const handlers = new Map();
  const emitted = [];
  return {
    id,
    data: { role: null, room: null, slot: null, account: null },
    handlers,
    emitted,
    on(event, fn) { handlers.set(event, fn); },
    emit(event, payload) { emitted.push({ event, payload }); },
  };
}

test('a four-seat race credits every signed-in phone seat', async () => {
  const io = { handlers: new Map(), on(event, fn) { this.handlers.set(event, fn); } };
  relay.attachRelay(io);
  const connect = io.handlers.get('connection');
  assert.equal(typeof connect, 'function');

  const room = relay.createRoom();
  const screen = socket('screen');
  const phoneA = socket('phone-a');
  const phoneB = socket('phone-b');
  connect(screen);
  connect(phoneA);
  connect(phoneB);

  const a = await accounts.register({ handle: 'relay_a', pin: '1234' });
  const b = await accounts.register({ handle: 'relay_b', pin: '1234' });

  await screen.handlers.get('register')({ role: 'screen', room });
  await phoneA.handlers.get('register')({ role: 'phone', room, token: a.token });
  await phoneB.handlers.get('register')({ role: 'phone', room, token: b.token });

  await screen.handlers.get('match:end')({
    sport: 'race',
    result: { result: 'win', place: 1, of: 2 },
    seats: [
      { slot: 0, result: { result: 'win', place: 1, of: 2, length: 2400, laps: 2, score: 2000 } },
      { slot: 1, result: { result: 'loss', place: 2, of: 2, length: 2400, laps: 2, score: 1200 } },
    ],
  });

  const afterA = await accounts.findByToken(a.token);
  const afterB = await accounts.findByToken(b.token);
  assert.equal(afterA.stats.race.stats.played, 1);
  assert.equal(afterA.stats.race.stats.wins, 1);
  assert.equal(afterB.stats.race.stats.played, 1);
  assert.equal(afterB.stats.race.stats.losses, 1);
  assert.ok(afterA.stats.race.stats.distance > 0);
  assert.ok(afterB.stats.race.stats.distance > 0);
});

test('death feedback is routed only to the victim phone', () => {
  const io = { handlers: new Map(), on(event, fn) { this.handlers.set(event, fn); } };
  relay.attachRelay(io);
  const connect = io.handlers.get('connection');
  const room = relay.createRoom();
  const screen = socket('screen-2');
  const phoneA = socket('phone-a2');
  const phoneB = socket('phone-b2');
  connect(screen);
  connect(phoneA);
  connect(phoneB);

  screen.handlers.get('register')({ role: 'screen', room });
  phoneA.handlers.get('register')({ role: 'phone', room });
  phoneB.handlers.get('register')({ role: 'phone', room });
  screen.handlers.get('feedback')({ type: 'death', quip: "You've been folded.", target: 1 });

  const death = (s) => s.emitted.filter((m) => m.event === 'feedback' && m.payload?.type === 'death');
  assert.equal(death(phoneA).length, 0);
  assert.equal(death(phoneB).length, 1);
  assert.equal(death(phoneB)[0].payload.quip, "You've been folded.");
});

test('a dropped phone keeps its slot and rejoins the same seat', () => {
  const io = { handlers: new Map(), on(event, fn) { this.handlers.set(event, fn); } };
  relay.attachRelay(io);
  const connect = io.handlers.get('connection');
  const room = relay.createRoom();
  const screen = socket('screen-3');
  connect(screen);
  screen.handlers.get('register')({ role: 'screen', room });
  const a = socket('phone-a3');
  const b = socket('phone-b3');
  connect(a);
  connect(b);
  a.handlers.get('register')({ role: 'phone', room, seat: 'seat-a' });
  b.handlers.get('register')({ role: 'phone', room, seat: 'seat-b' });
  assert.equal(a.data.slot, 0);
  assert.equal(b.data.slot, 1);

  // Phone A drops: the screen hears slot 0 is away, not gone.
  a.handlers.get('disconnect')();
  const presence = screen.emitted.filter((e) => e.event === 'presence').at(-1).payload;
  assert.deepEqual(presence.away, [0]);
  assert.deepEqual(presence.phones.map((p) => p.slot), [1]);

  // A new phone skips the held slot.
  const c = socket('phone-c3');
  connect(c);
  c.handlers.get('register')({ role: 'phone', room, seat: 'seat-c' });
  assert.equal(c.data.slot, 2);

  // Phone A comes back with its seat key and gets slot 0 again.
  const a2 = socket('phone-a3-again');
  connect(a2);
  a2.handlers.get('register')({ role: 'phone', room, seat: 'seat-a' });
  assert.equal(a2.data.slot, 0);
  const after = screen.emitted.filter((e) => e.event === 'presence').at(-1).payload;
  assert.deepEqual(after.away, []);
});
