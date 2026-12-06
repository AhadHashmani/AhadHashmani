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
