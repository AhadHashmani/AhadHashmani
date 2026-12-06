import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'paper-league-legacy-'));
process.env.DATA_DIR = dir;
const stats = (played) => ({
  stats: {
    played, wins: 1, losses: Math.max(0, played - 1), pointsWon: 0, pointsLost: 0,
    aces: 0, winners: 0, errors: 0, perfect: 0, longestRally: 0,
    streak: 1, bestStreak: 1, rings: 0, bestScore: 0, bestRings: 0, bestCombo: 0, distance: 0,
    podiums: 0, bestPlace: 0, items: 0, knockouts: 0,
  },
});
writeFileSync(join(dir, 'store.json'), JSON.stringify({
  accounts: [{
    id: 'legacy1', handle: 'Legacy', handleLower: 'legacy',
    avatar: { species: 'fox', palette: 5, number: 7, hand: 'right', name: 'Old Sheet' },
    xp: 0,
    stats: { tennis: stats(2), flight: stats(1), race: stats(3) },
    tokens: [{ token: 'legacy-token', at: 1 }],
    createdAt: 1,
  }],
}, null, 2));
const accounts = await import('../lib/accounts.js');

test('a legacy account is migrated into the achievement era', async () => {
  const account = await accounts.findByToken('legacy-token');
  assert.ok(account);
  const profile = accounts.publicProfile(account);
  assert.equal(profile.coins, 0);
  assert.equal(profile.career.tutorials, 3, 'played modes are backfilled as tutorials');
  assert.equal(profile.career.legendarySkins, 1);
  assert.equal(profile.career.basicAvatars, 1, 'the current species is collected');
  assert.equal(profile.achievements.find((a) => a.id === 'fold-digger').unlocked, true);
  assert.equal(profile.achievements.find((a) => a.id === 'academic-weapon').unlocked, true);
  assert.equal(profile.achievements.find((a) => a.id === 'first-fold').unlocked, true);
});
