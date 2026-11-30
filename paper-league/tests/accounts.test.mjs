import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'paper-league-'));
const accounts = await import('../lib/accounts.js');

test('registering creates a solo-profile with an empty record', async () => {
  const { token, profile } = await accounts.register({
    handle: 'paperfox', pin: '1234', avatar: { species: 'fox', palette: 2, name: 'Rusty', number: 9 },
  });
  assert.equal(profile.handle, 'paperfox');
  assert.equal(profile.avatar.species, 'fox');
  assert.equal(profile.stats.tennis.stats.wins, 0);
  assert.ok(token.length >= 32);
});

test('handles are unique and case-insensitive', async () => {
  await assert.rejects(
    accounts.register({ handle: 'PaperFox', pin: '1234' }),
    (err) => err.status === 409,
  );
});

test('short PINs and bad handles are refused', async () => {
  await assert.rejects(accounts.register({ handle: 'ok_name', pin: '12' }), (e) => e.status === 400);
  await assert.rejects(accounts.register({ handle: 'no spaces', pin: '1234' }), (e) => e.status === 400);
});

test('the wrong PIN is rejected and the right one issues a new token', async () => {
  await assert.rejects(accounts.login({ handle: 'paperfox', pin: '9999' }), (e) => e.status === 401);
  const { token, profile } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  assert.equal(profile.handle, 'paperfox');
  assert.ok(token);
});

test('a token resolves back to the account', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  assert.equal(account.handle, 'paperfox');
  assert.equal(await accounts.findByToken('nope'), null);
});

test('recording a win updates the record, streak and XP', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  const profile = await accounts.recordMatch(account, 'tennis', {
    result: 'win', pointsWon: 16, pointsLost: 9, perfect: 4, winners: 6, errors: 3, longestRally: 11,
  });
  const s = profile.stats.tennis.stats;
  assert.equal(s.played, 1);
  assert.equal(s.wins, 1);
  assert.equal(s.streak, 1);
  assert.equal(s.bestStreak, 1);
  assert.equal(s.perfect, 4);
  assert.equal(s.longestRally, 11);
  assert.ok(profile.xp >= 120);
});

test('a loss breaks the streak but keeps the best', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  await accounts.recordMatch(account, 'tennis', { result: 'win' });
  const profile = await accounts.recordMatch(account, 'tennis', { result: 'loss' });
  const s = profile.stats.tennis.stats;
  assert.equal(s.streak, 0);
  assert.equal(s.bestStreak, 2);
  assert.equal(s.losses, 1);
});

test('the leaderboard only lists players who have played', async () => {
  await accounts.register({ handle: 'idle', pin: '4321' });
  const rows = await accounts.leaderboard('tennis');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].handle, 'paperfox');
  assert.equal(rows[0].wins, 2);
});

test('flight runs live under their own sport, and a personal best is the win', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  const tennisBefore = account.stats.tennis.stats.played;

  const first = await accounts.recordMatch(account, 'flight', {
    score: 900, rings: 6, misses: 3, bestCombo: 3, distance: 420,
  });
  const f1 = first.stats.flight.stats;
  assert.equal(f1.played, 1);
  assert.equal(f1.bestScore, 900);
  assert.equal(f1.bestRings, 6);
  assert.equal(f1.wins, 1, 'the first run sets a best');

  const second = await accounts.recordMatch(account, 'flight', {
    score: 400, rings: 3, misses: 3, bestCombo: 1, distance: 180,
  });
  const f2 = second.stats.flight.stats;
  assert.equal(f2.played, 2);
  assert.equal(f2.bestScore, 900, 'a worse run never lowers the best');
  assert.equal(f2.rings, 9, 'gates accumulate');
  assert.equal(f2.wins, 1);
  assert.equal(f2.losses, 1);
  assert.equal(second.stats.tennis.stats.played, tennisBefore, 'tennis is untouched');
});

test('avatar values are clamped rather than trusted', () => {
  const avatar = accounts.normalizeAvatar({ species: 'dragon', palette: 99, number: 500, hand: 'left', name: 'x'.repeat(40) });
  assert.equal(avatar.species, 'crane');
  assert.equal(avatar.palette, 5);
  assert.equal(avatar.number, 99);
  assert.equal(avatar.hand, 'left');
  assert.equal(avatar.name.length, 16);
});

test('a grand prix records placement, podiums and the planes you put down', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  const profile = await accounts.recordMatch(account, 'race', {
    result: 'win', place: 1, of: 4, score: 2100, items: 3, knockouts: 2,
    beats: ['Crease', 'Foldrick'], loses: [],
  });
  const r = profile.stats.race.stats;
  assert.equal(r.played, 1);
  assert.equal(r.wins, 1);
  assert.equal(r.podiums, 1);
  assert.equal(r.bestPlace, 1);
  assert.equal(r.knockouts, 2);
  assert.equal(r.items, 3);
  const total = profile.stats.tennis.stats.played + profile.stats.flight.stats.played + r.played;
  assert.equal(profile.overall.played, total);
  assert.equal(profile.overall.wins >= 1, true);
});

test('the rival named on a loss becomes the paper cut, a win becomes a folded duck', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  const profile = await accounts.recordMatch(account, 'tennis', {
    result: 'loss', rival: 'Papercut', pointsWon: 3, pointsLost: 12,
  });
  assert.equal(profile.rivals.nemesis.name, 'Papercut');
  assert.equal(profile.rivals.nemesis.losses, 1);
  assert.ok(['Crease', 'Foldrick'].includes(profile.rivals.favourite.name));
  assert.equal(profile.rivals.favourite.wins, 1);
  assert.equal(profile.rivals.labels.nemesis.label, 'Paper Cut');
  assert.equal(profile.rivals.labels.favourite.label, 'Folded Duck');
});

test('a bad race is a loss and never improves the best finish', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  const before = { ...account.stats.race.stats };
  const profile = await accounts.recordMatch(account, 'race', {
    result: 'loss', place: 4, of: 4, loses: ['Papercut'], score: 120,
  });
  const after = profile.stats.race.stats;
  assert.equal(after.losses, before.losses + 1);
  assert.equal(after.bestPlace, 1);
  assert.equal(profile.rivals.nemesis.name, 'Papercut');
  assert.equal(profile.rivals.nemesis.losses, 2);
});

test('the grand prix has its own leaderboard ranking', async () => {
  const rows = await accounts.leaderboard('race');
  assert.ok(rows.length >= 1);
  assert.equal(rows[0].handle, 'paperfox');
  assert.ok(rows[0].podiums >= 1);
});
