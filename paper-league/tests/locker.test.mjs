import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_KIT, normalizeKit, isUnlocked, lockedIn, lockerShelf, CRAFT_COLORS } from '../shared/locker.js';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'paper-league-locker-'));
const accounts = await import('../lib/accounts.js');

test('a kit from a client is cleaned: unknown pieces fall back to the defaults', () => {
  const kit = normalizeKit({ plane: { color: 'lake', sticker: 'nope' }, boat: 'x', trail: 'ink', golf: 42 });
  assert.deepEqual(kit, {
    plane: { color: 'lake', sticker: DEFAULT_KIT.plane.sticker },
    boat: { ...DEFAULT_KIT.boat },
    trail: 'ink',
    golf: DEFAULT_KIT.golf,
  });
  assert.deepEqual(normalizeKit(null), normalizeKit({}));
});

test('starter pieces are open; earned ones open with the career', () => {
  const midnight = CRAFT_COLORS.find((c) => c.id === 'midnight');
  assert.equal(isUnlocked(CRAFT_COLORS[0], {}), true);
  assert.equal(isUnlocked(midnight, { xp: 0 }), false);
  assert.equal(isUnlocked(midnight, { xp: 1000 }), true); // level 3
  assert.equal(lockedIn({ plane: { color: 'midnight' } }, { xp: 0 })?.id, 'midnight');
  assert.equal(lockedIn({ plane: { color: 'midnight' } }, { xp: 1000 }), null);
  const shelf = lockerShelf({ xp: 0 });
  const row = shelf.colors.find((c) => c.id === 'midnight');
  assert.equal(row.unlocked, false);
  assert.equal(row.how, 'Reach level 3');
  assert.equal('unlock' in row, false, 'the rule function never leaves the server');
});

test('the profile saves a kit and refuses a locked piece without changing it', async () => {
  const { token, profile } = await accounts.register({ handle: 'lockerfan', pin: '1234' });
  assert.deepEqual(profile.avatar.kit, normalizeKit({}));
  assert.ok(profile.locker.colors.length && profile.locker.trails.length);
  const account = await accounts.findByToken(token);

  const saved = await accounts.updateAvatar(account, { kit: { plane: { color: 'fern', sticker: 'bolt' }, trail: 'ink' } });
  assert.deepEqual(saved.avatar.kit.plane, { color: 'fern', sticker: 'bolt' });
  assert.equal(saved.avatar.kit.trail, 'ink');
  assert.deepEqual(saved.avatar.kit.boat, DEFAULT_KIT.boat, 'untouched parts stay');

  await assert.rejects(
    accounts.updateAvatar(account, { kit: { boat: { color: 'gold', sticker: 'none' } } }),
    (err) => err.status === 403 && /Gold leaf is locked/.test(err.message),
  );
  assert.equal(account.avatar.kit.boat.color, DEFAULT_KIT.boat.color);
});
