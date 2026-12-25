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

test('a lobby seat survives sign-in and reconnect, and readies up again after a sport change', async () => {
  const io = { handlers: new Map(), on(event, fn) { this.handlers.set(event, fn); } };
  relay.attachRelay(io);
  const connect = io.handlers.get('connection');
  const room = relay.createRoom({ hostToken: 'screen-key' });
  const golfRoom = relay.createRoom({ golfHostToken: 'golf-key' });
  const screen = socket('party-screen');
  const intruder = socket('party-unclaimed-screen');
  const phone = socket('party-phone');
  const secondTab = socket('party-reconnect');
  for (const peer of [screen, intruder, phone, secondTab]) connect(peer);
  const call = (peer, event, payload) => peer.handlers.get(event)(payload);
  const latest = (peer, event) => peer.emitted.findLast((item) => item.event === event)?.payload;

  await call(screen, 'register', { role: 'screen', room, hostToken: 'screen-key' });
  await call(intruder, 'register', { role: 'screen', room });
  await call(phone, 'register', { role: 'phone', room, name: 'Sam', hand: 'left',
    avatar: { species: 'moth', look: 'fox', palette: 9000, friend: 'invalid' } });
  const guest = latest(screen, 'presence').phones[0];
  assert.equal(guest.handle, null);
  assert.deepEqual(guest.avatar, { species: 'moth', palette: 4, hand: 'left', name: 'Sam' });
  const { partySession, slot } = latest(phone, 'registered');
  assert.equal(slot, 0);
  assert.ok(partySession);
  assert.equal(latest(phone, 'party:state').mode, 'lobby');
  assert.equal(latest(screen, 'presence').phones[0].partySession, undefined);

  const a = await accounts.register({ handle: 'relay_party', pin: '1234' });
  await call(phone, 'register', { role: 'phone', room, token: a.token });
  assert.equal(latest(phone, 'registered').slot, slot);
  assert.equal(latest(phone, 'registered').partySession, partySession);
  call(intruder, 'party:select', { mode: 'tennis' });
  assert.equal(latest(phone, 'party:state').mode, 'lobby');
  call(screen, 'party:select', { mode: 'tennis' });
  const tennis = latest(phone, 'party:state');
  assert.equal(tennis.mode, 'tennis');
  call(phone, 'motion', { x: 1 });
  assert.equal(latest(screen, 'motion'), undefined);
  call(phone, 'party:ready', { revision: tennis.revision });
  call(phone, 'motion', { x: 2 });
  assert.equal(latest(screen, 'motion').x, 2);

  call(screen, 'party:select', { mode: 'golf', golfRoom, golfHostToken: 'golf-key' });
  call(phone, 'party:ready', { revision: tennis.revision });
  const golf = latest(phone, 'party:state');
  assert.equal(golf.mode, 'golf');
  assert.equal(golf.ready, false);
  assert.equal(relay.resolveGolfPartySeat(room, partySession, golfRoom).name, 'relay_party');
  assert.equal(relay.resolveGolfPartySeat(room, 'wrong', golfRoom), null);
  assert.equal(relay.resolveArcadePartySeat(room, partySession), null);
  call(phone, 'disconnect');
  await call(secondTab, 'register', { role: 'phone', room, token: a.token, partySession });
  assert.equal(latest(secondTab, 'registered').slot, slot);
  assert.deepEqual(latest(secondTab, 'party:state'), golf);
  call(screen, 'party:select', { mode: 'arcade', game: 'bowling' });
  assert.equal(relay.resolveGolfPartySeat(room, partySession, golfRoom), null);
  assert.equal(relay.resolveArcadePartySeat(room, partySession).name, 'relay_party');
  call(screen, 'party:select', { mode: 'lobby' });
  assert.equal(latest(secondTab, 'party:state').mode, 'lobby');
  assert.equal(latest(screen, 'presence').phones[0].handle, 'relay_party');
});
