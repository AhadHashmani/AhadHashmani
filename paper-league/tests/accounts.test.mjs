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

test('a handle-only registration seeds the printed shirt name', async () => {
  const { profile } = await accounts.register({ handle: 'phone_fold', pin: '1234' });
  assert.equal(profile.avatar.name, 'phone_fold');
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

test('paper isles runs live under their own sport and rank on the best run', async () => {
  const { token } = await accounts.login({ handle: 'paperfox', pin: '1234' });
  const account = await accounts.findByToken(token);
  const tennisBefore = account.stats.tennis.stats.played;

  const first = await accounts.recordMatch(account, 'isles', {
    result: 'win', landed: true, landing: 88, score: 1400, rings: 18,
    landings: 1, distance: 320, duration: 61,
  });
  const i1 = first.stats.isles.stats;
  assert.equal(i1.played, 1);
  assert.equal(i1.wins, 1);
  assert.equal(i1.landings, 1);
  assert.equal(i1.bestLanding, 88);
  assert.equal(i1.bestIslesScore, 1400);
  assert.equal(i1.islesRings, 18);

  const second = await accounts.recordMatch(account, 'isles', {
    result: 'loss', score: 300, rings: 4, distance: 90, duration: 22,
  });
  const i2 = second.stats.isles.stats;
  assert.equal(i2.played, 2);
  assert.equal(i2.losses, 1);
  assert.equal(i2.bestIslesScore, 1400, 'a worse run never lowers the best');
  assert.equal(i2.islesRings, 22, 'hoops accumulate across runs');
  assert.equal(i2.landings, 1);
  assert.equal(second.stats.tennis.stats.played, tennisBefore, 'tennis is untouched');

  const fastBefore = i2.fastLosses || 0;
  const casual = await accounts.recordMatch(account, 'isles', {
    mode: 'free', result: 'loss', score: 120, rings: 2, distance: 40, duration: 4,
  });
  const i3 = casual.stats.isles.stats;
  assert.equal(i3.played, 3, 'free flying is still a played run');
  assert.equal(i3.wins, 1, 'a free-flight crash is not a win');
  assert.equal(i3.losses, 1, 'a free-flight crash does not dent the record');
  assert.equal(i3.islesRings, 24, 'free-flight hoops still count');
  assert.equal(i3.fastLosses, fastBefore, 'a quick casual crash does not stamp a fast loss');

  const rows = await accounts.leaderboard('isles');
  assert.equal(rows[0].handle, 'paperfox');
  assert.equal(rows[0].bestScore, 1400);
  assert.equal(rows[0].landings, 1);
});

test('the grand prix has its own leaderboard ranking', async () => {
  const rows = await accounts.leaderboard('race');
  assert.ok(rows.length >= 1);
  assert.equal(rows[0].handle, 'paperfox');
  assert.ok(rows[0].podiums >= 1);
});

test('achievements are stamped from race results, with a coin bounty and progress', async () => {
  const { token, profile } = await accounts.register({ handle: 'achv', pin: '1234' });
  assert.equal(profile.achievements.length, 15);
  assert.equal(profile.achievementCount, 0);
  assert.equal(profile.achievements.find((a) => a.id === 'first-fold').unlocked, false);

  const account = await accounts.findByToken(token);
  const won = await accounts.recordMatch(account, 'race', {
    result: 'win', place: 1, of: 4, hp: 1, eliminations: 2, bestMulti: 3,
    length: 1200, laps: 2, duration: 91, score: 2400, items: 3, knockouts: 2,
  });
  const byId = Object.fromEntries(won.achievements.map((a) => [a.id, a]));
  assert.equal(byId['first-fold'].unlocked, true);
  assert.equal(byId['holy-sheet'].unlocked, true, 'a one-HP race win stamps Holy Sheet');
  assert.equal(byId['sheet-disturber'].unlocked, true, 'three kills in five seconds');
  assert.equal(byId['fold-blooded'].current, 2);
  assert.ok(won.coins > 0);
  assert.ok(won.coinsEarned >= 50);
  assert.equal(won.career.tutorials, 1);

  const quickLoss = await accounts.recordMatch(account, 'race', {
    result: 'loss', place: 4, of: 4, duration: 3.5,
  });
  assert.equal(quickLoss.career.fastLosses, 1);
  assert.equal(quickLoss.achievements.find((a) => a.id === 'not-worth-the-paper').unlocked, true);
});

test('every basic avatar is collectible, and the legendary skin unlocks at level 5', async () => {
  const { token } = await accounts.register({ handle: 'collector', pin: '1234' });
  const account = await accounts.findByToken(token);
  for (const species of ['fox', 'frog', 'rabbit', 'moth', 'tortoise']) {
    await accounts.updateAvatar(account, { species });
  }
  const collected = await accounts.updateAvatar(account, { species: 'crane' });
  assert.equal(collected.achievements.find((a) => a.id === 'office-supplies').unlocked, true);

  await assert.rejects(
    accounts.updateAvatar(account, { palette: 5 }),
    (err) => err.status === 403,
  );
  account.xp = 2500; // level 6
  const legendary = await accounts.updateAvatar(account, { palette: 5 });
  assert.equal(legendary.achievements.find((a) => a.id === 'fold-digger').unlocked, true);
  assert.equal(legendary.career.legendarySkins, 1);
});

test('water splashes and tutorials count from flight and the three first games', async () => {
  const { token } = await accounts.register({ handle: 'splash', pin: '1234' });
  const account = await accounts.findByToken(token);
  const wet = await accounts.recordMatch(account, 'flight', {
    result: 'loss', score: 20, waterFalls: 10, duration: 42, distance: 300,
  });
  assert.equal(wet.career.waterFalls, 10);
  assert.equal(wet.achievements.find((a) => a.id === 'water-you-doing').unlocked, true);
  await accounts.recordMatch(account, 'tennis', { result: 'loss', duration: 30 });
  const allModes = await accounts.recordMatch(account, 'race', { result: 'loss', place: 4, of: 4, duration: 60 });
  assert.equal(allModes.career.tutorials, 3);
  assert.equal(allModes.achievements.find((a) => a.id === 'academic-weapon').unlocked, true);
});

test('a tied hoops shootout is a draw, not a second win', async () => {
  const { token } = await accounts.register({ handle: 'drawsheet', pin: '1234' });
  const account = await accounts.findByToken(token);
  const won = await accounts.recordMatch(account, 'hoops', {
    result: 'win',
    score: 12,
    makes: 3,
    attempts: 5,
    swishes: 2,
    bestStreak: 2,
    duration: 75,
  });
  assert.equal(won.stats.hoops.stats.streak, 1);

  const draw = await accounts.recordMatch(account, 'hoops', {
    result: 'draw',
    score: 9,
    makes: 2,
    attempts: 6,
    swishes: 1,
    bestStreak: 1,
    duration: 75,
  });
  const s = draw.stats.hoops.stats;
  assert.equal(s.played, 2);
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 0);
  assert.equal(s.streak, 1, 'a draw preserves the live win streak');
  assert.equal(s.bestHoopsScore, 12);
});

test('a hoops shootout records makes, swishes and its own leaderboard rank', async () => {
  const { token } = await accounts.register({ handle: 'shootout', pin: '1234' });
  const account = await accounts.findByToken(token);
  const first = await accounts.recordMatch(account, 'hoops', {
    result: 'win',
    score: 17,
    makes: 4,
    attempts: 7,
    swishes: 3,
    bestStreak: 3,
    duration: 75,
  });
  const s = first.stats.hoops.stats;
  assert.equal(s.played, 1);
  assert.equal(s.wins, 1);
  assert.equal(s.bestHoopsScore, 17);
  assert.equal(s.hoopsMakes, 4);
  assert.equal(s.hoopsAttempts, 7);
  assert.equal(s.hoopsSwishes, 3);
  assert.equal(s.bestHoopsStreak, 3);
  assert.equal(s.pointsWon, 17);
  assert.ok(first.coins > 0);

  // A quieter shootout is still logged but never lowers the board score.
  const second = await accounts.recordMatch(account, 'hoops', {
    result: 'loss',
    score: 8,
    makes: 2,
    attempts: 9,
    swishes: 1,
    bestStreak: 1,
    duration: 75,
  });
  const s2 = second.stats.hoops.stats;
  assert.equal(s2.bestHoopsScore, 17);
  assert.equal(s2.wins, 1);
  assert.equal(s2.losses, 1);
  assert.equal(s2.hoopsAttempts, 16);

  const rows = await accounts.leaderboard('hoops');
  assert.equal(rows[0].handle, 'shootout');
  assert.equal(rows[0].bestScore, 17);
  assert.equal(rows[0].rings, 4);
});

test('desk golf and air hockey write their own locker rows', async () => {
  const { token } = await accounts.register({ handle: 'desk_rounds', pin: '1234' });
  const account = await accounts.findByToken(token);

  const firstGolf = await accounts.recordMatch(account, 'golf', {
    result: 'loss', strokes: 21, par: 18, relative: 3, duration: 240,
  });
  const g1 = firstGolf.stats.golf.stats;
  assert.equal(g1.played, 1);
  assert.equal(g1.losses, 1);
  assert.equal(g1.golfRounds, 1);
  assert.equal(g1.golfStrokes, 21);
  assert.equal(g1.bestGolfStrokes, 21);
  assert.equal(g1.bestGolfRelative, 3);

  const secondGolf = await accounts.recordMatch(account, 'golf', {
    result: 'win', strokes: 16, par: 18, relative: -2, duration: 180,
  });
  const g2 = secondGolf.stats.golf.stats;
  assert.equal(g2.played, 2);
  assert.equal(g2.wins, 1);
  assert.equal(g2.golfRounds, 2);
  assert.equal(g2.golfStrokes, 37);
  assert.equal(g2.bestGolfStrokes, 16);
  assert.equal(g2.bestGolfRelative, -2);
  assert.equal(g2.golfBirdies, 1);

  const hockeyWin = await accounts.recordMatch(account, 'hockey', {
    result: 'win', score: 7, goalsFor: 7, goalsAgainst: 3, duration: 160,
  });
  const h1 = hockeyWin.stats.hockey.stats;
  assert.equal(h1.played, 1);
  assert.equal(h1.wins, 1);
  assert.equal(h1.hockeyGoalsFor, 7);
  assert.equal(h1.hockeyGoalsAgainst, 3);
  assert.equal(h1.bestHockeyScore, 7);
  assert.equal(h1.hockeyShutouts, 0);

  const hockeyLoss = await accounts.recordMatch(account, 'hockey', {
    result: 'loss', score: 2, goalsFor: 2, goalsAgainst: 7, duration: 140,
  });
  const h2 = hockeyLoss.stats.hockey.stats;
  assert.equal(h2.played, 2);
  assert.equal(h2.wins, 1);
  assert.equal(h2.losses, 1);
  assert.equal(h2.hockeyGoalsFor, 9);
  assert.equal(h2.hockeyGoalsAgainst, 10);
  assert.equal(h2.bestHockeyScore, 7);

  assert.equal(hockeyLoss.overall.played, 4);
});

test('desk golf scramble keeps its own record and never overwrites solo best-to-par', async () => {
  const { token } = await accounts.register({ handle: 'desk_scramble', pin: '1234' });
  const account = await accounts.findByToken(token);
  const win = await accounts.recordMatch(account, 'golf-scramble', {
    result: 'win', strokes: 19, place: 1, duration: 260,
  });
  const s1 = win.stats['golf-scramble'].stats;
  assert.equal(s1.played, 1);
  assert.equal(s1.wins, 1);
  assert.equal(s1.scrambleRounds, 1);
  assert.equal(s1.scrambleWins, 1);
  assert.equal(s1.bestScrambleStrokes, 19);
  assert.equal(s1.scrambleStrokes, 19);
  assert.equal(win.stats.golf.stats.golfRounds, 0);
  assert.equal(win.stats.golf.stats.bestGolfRelative, 0);

  const loss = await accounts.recordMatch(account, 'golf-scramble', {
    result: 'loss', strokes: 24, place: 2, duration: 280,
  });
  const s2 = loss.stats['golf-scramble'].stats;
  assert.equal(s2.scrambleRounds, 2);
  assert.equal(s2.scrambleWins, 1);
  assert.equal(s2.losses, 1);
  assert.equal(s2.scrambleStrokes, 43);
  assert.equal(s2.bestScrambleStrokes, 19);
  assert.equal(loss.stats.golf.stats.golfRounds, 0);
  assert.equal(loss.overall.played, 2);

  // A losing ball stops on its current stroke count without holing out; that
  // unfinished round must never become a "best scramble".
  const { token: token2 } = await accounts.register({ handle: 'desk_loss', pin: '1234' });
  const account2 = await accounts.findByToken(token2);
  const firstLoss = await accounts.recordMatch(account2, 'golf-scramble', {
    result: 'loss', strokes: 4, place: 2, duration: 200,
  });
  const s3 = firstLoss.stats['golf-scramble'].stats;
  assert.equal(s3.scrambleRounds, 1);
  assert.equal(s3.scrambleStrokes, 4);
  assert.equal(s3.bestScrambleStrokes, 0);
});

test('a par round stays the best-to-par when the next round is a bogey', async () => {
  const { token } = await accounts.register({ handle: 'desk_par', pin: '1234' });
  const account = await accounts.findByToken(token);
  await accounts.recordMatch(account, 'golf', {
    result: 'win', strokes: 18, par: 18, relative: 0, duration: 200,
  });
  const bogey = await accounts.recordMatch(account, 'golf', {
    result: 'loss', strokes: 20, par: 18, relative: 2, duration: 220,
  });
  const s = bogey.stats.golf.stats;
  assert.equal(s.bestGolfStrokes, 18);
  assert.equal(s.bestGolfRelative, 0, 'zero is a best, not a missing value');
  assert.equal(s.golfRounds, 2);
});
