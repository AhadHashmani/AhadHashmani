import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'paper-golf-profiles-'));
process.env.GOLF_PROFILES_FILE = join(dir, 'default.json');
const golf = await import('../lib/golf-profiles.js');
const promos = await import('../shared/golf-promotions.js');
const { PRESETS, COSMETICS, profileKey } = await import('../shared/golf-protocol.js');

let n = 0;
/** A fresh temp file per test so tests never share profiles. */
function fresh() {
  n += 1;
  const file = join(dir, `profiles-${n}.json`);
  golf._resetForTests({ file });
  return file;
}
/** Simulate a server restart: drop the cache and re-read the same file. */
function restart(file) {
  golf._resetForTests({ file });
}
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const holes = (count, { par = 3, strokes = 4, ace = -1 } = {}) => Array.from({ length: count }, (_, i) => ({
  id: `h${i + 1}`, par, strokes: i === ace ? 1 : strokes, penalties: 0, pickedUp: false,
}));

function player(name, over = {}) {
  const length = over.length ?? 3;
  const card = over.holes ?? holes(length);
  const total = card.reduce((s, h) => s + h.strokes + h.penalties, 0);
  const par = card.reduce((s, h) => s + h.par, 0);
  return {
    seat: over.seat ?? 0,
    key: profileKey(name),
    name,
    total: over.total ?? total,
    relative: over.relative ?? total - par,
    place: over.place ?? 1,
    tied: over.tied ?? false,
    dnf: over.dnf ?? false,
    holes: card,
    events: { holeInOnes: 0, elevatorFinish: false, perks: [], ...(over.events || {}) },
  };
}
const result = (matchId, players, { length = 3, completed = true } = {}) => ({ matchId, length, completed, players });

/* ── names and persistence ───────────────────────────────────────────────── */

test('same name with different case and spacing loads the same profile after a restart', async () => {
  const file = fresh();
  const a = await golf.getOrCreate('  Ada   Lovelace ');
  assert.equal(a.key, 'ada lovelace');
  await golf.recordResult(result('m1', [player('Ada Lovelace')]));
  restart(file);
  const b = await golf.getOrCreate('ADA lovelace');
  assert.equal(b.key, a.key);
  assert.equal(b.stats.roundsCompleted.total, 1);
  assert.equal(b.name, 'ADA lovelace', 'last display name used is remembered');
  restart(file);
  const c = await golf.getOrCreate('Ádá Lovelace');
  assert.equal(c.key, 'ada lovelace', 'accents fold into the same key');
  assert.equal(c.stats.roundsCompleted.total, 1);
  assert.equal((await golf.getProfile('ada LOVELACE')).key, 'ada lovelace');
});

test('a new name starts a fresh profile with the starter look', async () => {
  fresh();
  await golf.getOrCreate('Veteran');
  await golf.recordResult(result('m1', [player('Veteran')]));
  const p = await golf.getOrCreate('Rookie');
  assert.equal(p.stats.roundsCompleted.total, 0);
  assert.deepEqual(p.owned.presets, ['new-hire']);
  assert.deepEqual(p.owned.cosmetics, []);
  assert.equal(p.equipped.preset, 'new-hire');
  assert.deepEqual(p.achievements, {});
  assert.deepEqual(p.history, []);
  assert.equal(p.orientationDone, false);
  for (const field of ['key', 'name', 'createdAt', 'updatedAt', 'equipped', 'owned', 'stats', 'achievements', 'history', 'processed', 'orientationDone']) {
    assert.ok(field in p, `profile has ${field}`);
  }
});

test('names are stored cleaned: control and zero-width characters removed, bounded', async () => {
  const file = fresh();
  const p = await golf.getOrCreate('Bo\u0000b​‮\n  Smith\u0007');
  assert.equal(p.name, 'Bob Smith');
  const long = await golf.getOrCreate('A'.repeat(40));
  assert.equal(long.name.length, 16);
  const stored = readJson(file).profiles['bob smith'];
  assert.equal(stored.name, 'Bob Smith');
  await assert.rejects(golf.getOrCreate('\u0000 ​ '), (e) => e.status === 400 && e.code === 'bad-name');
  // A result carrying a dirty name is cleaned too.
  await golf.recordResult(result('m1', [player('Bob\u0001 Smith')]));
  assert.equal((await golf.getProfile('bob smith')).name, 'Bob Smith');
});

test('schemaVersion is written, and an old file without it still loads and keeps unknown fields', async () => {
  const file = fresh();
  await golf.getOrCreate('Ada');
  assert.equal(readJson(file).schemaVersion, golf.SCHEMA_VERSION);

  const legacy = join(dir, 'legacy.json');
  writeFileSync(legacy, JSON.stringify({
    note: 'kept',
    profiles: {
      'Old Timer': {
        name: 'Old Timer',
        stats: { roundsCompleted: { 9: 4 }, wins: 1, mystery: 7 },
        owned: { presets: ['paper-tiger'] },
        achievements: { 'paper-tiger': { unlockedAt: 123 } },
        favouriteSnack: 'stapler',
      },
      junk: 'not a profile',
    },
  }));
  golf._resetForTests({ file: legacy });
  const p = await golf.getProfile('old timer');
  assert.ok(p, 'legacy profile loads');
  assert.equal(p.key, 'old timer');
  assert.equal(p.stats.roundsCompleted[9], 4);
  assert.equal(p.stats.roundsCompleted.total, 4);
  assert.equal(p.stats.mystery, 7, 'unknown stats field preserved');
  assert.equal(p.favouriteSnack, 'stapler', 'unknown profile field preserved');
  assert.ok(p.owned.presets.includes('new-hire'), 'starter always owned');
  assert.ok(p.owned.presets.includes('paper-tiger'));
  assert.equal(p.achievements['paper-tiger'].unlockedAt, 123);
  const saved = readJson(legacy);
  assert.equal(saved.schemaVersion, golf.SCHEMA_VERSION);
  assert.equal(saved.note, 'kept');

  // An array of profiles from an even older shape, and a newer schema version.
  const arr = join(dir, 'array.json');
  writeFileSync(arr, JSON.stringify({ schemaVersion: 99, future: true, profiles: [{ key: 'Zed', name: 'Zed' }] }));
  golf._resetForTests({ file: arr });
  assert.ok(await golf.getProfile('zed'));
  assert.equal(readJson(arr).schemaVersion, 99, 'a newer version is not downgraded');
  assert.equal(readJson(arr).future, true);

  // A corrupt file is set aside, not thrown.
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{ nope');
  golf._resetForTests({ file: bad });
  const q = await golf.getOrCreate('Survivor');
  assert.equal(q.key, 'survivor');
  assert.ok(readdirSync(dir).some((f) => f.startsWith('bad.json.corrupt-')));
});

/* ── results ─────────────────────────────────────────────────────────────── */

test('first completed 3-hole match unlocks Filed and Finished with Sticky-Note Pup', async () => {
  fresh();
  await golf.getOrCreate('Newbie');
  const out = await golf.recordResult(result('first', [player('Newbie')]));
  assert.deepEqual(out.newbie.unlocked, ['filed-and-finished']);
  const p = await golf.getProfile('newbie');
  assert.ok(p.owned.presets.includes('sticky-note-pup'));
  assert.equal(p.stats.roundsCompleted[3], 1);
  assert.equal(p.stats.roundsCompleted.total, 1);
  assert.deepEqual(p.stats.bestByLength[3], { total: 12, relative: 3 });
  assert.equal(p.stats.strokes, 12);
  assert.equal(p.stats.wins, 0, 'a solo round is not a win');
  const h = p.history.at(-1);
  assert.equal(h.matchId, 'first');
  assert.equal(h.length, 3);
  assert.equal(h.holes.length, 3);
  assert.deepEqual(Object.keys(h.holes[0]).sort(), ['par', 'penalties', 'pickedUp', 'strokes']);
});

test('duplicate delivery of the same result never double counts', async () => {
  const file = fresh();
  const r = result('dup-1', [player('Ann', { place: 1 }), player('Ben', { place: 2, seat: 1 })]);
  const first = await golf.recordResult(r);
  assert.deepEqual(first.ann.unlocked, ['filed-and-finished']);
  const second = await golf.recordResult(structuredClone(r));
  assert.deepEqual(second.ann.unlocked, []);
  assert.equal(second.ann.duplicate, true);
  restart(file);
  const third = await golf.recordResult(structuredClone(r));
  assert.equal(third.ben.duplicate, true);
  const ann = await golf.getProfile('ann');
  const ben = await golf.getProfile('ben');
  assert.equal(ann.stats.roundsCompleted.total, 1);
  assert.equal(ann.stats.wins, 1);
  assert.equal(ben.stats.losses, 1);
  assert.equal(ann.history.length, 1);
  assert.equal(ann.processed.filter((id) => id === 'dup-1:ann').length, 1);
});

test('a rematch with a new matchId counts once more, not twice', async () => {
  fresh();
  const players = [player('Ann', { place: 1 }), player('Ben', { place: 2, seat: 1 })];
  await golf.recordResult(result('match-a', players));
  await golf.recordResult(result('match-b', players));
  await golf.recordResult(result('match-b', players));
  const ann = await golf.getProfile('ann');
  assert.equal(ann.stats.roundsCompleted.total, 2);
  assert.equal(ann.stats.wins, 2);
  assert.ok(ann.achievements['fast-track'], 'two wins');
  assert.ok(ann.owned.presets.includes('rabbit-intern'));
});

test('abandoned games credit nothing but leave a flagged history line', async () => {
  fresh();
  const out = await golf.recordResult(result('quit', [
    player('Ann', { events: { holeInOnes: 1, elevatorFinish: true, perks: ['paper-jam'] }, holes: holes(3, { ace: 0 }) }),
    player('Ben', { place: 2, seat: 1 }),
  ], { completed: false }));
  assert.deepEqual(out.ann.unlocked, []);
  const ann = await golf.getProfile('ann');
  assert.deepEqual(ann.stats, promos.normalizeStats(promos.emptyStats()));
  assert.deepEqual(ann.achievements, {});
  assert.equal(ann.history.length, 1);
  assert.equal(ann.history[0].abandoned, true);
  assert.equal(ann.history[0].holeInOnes, 0);
  // Re-delivering the abandoned result is a no-op.
  const again = await golf.recordResult(result('quit', [player('Ann')], { completed: false }));
  assert.equal(again.ann.duplicate, true);
  assert.equal((await golf.getProfile('ann')).history.length, 1);
});

test('DNF players get no completed-round credit', async () => {
  fresh();
  const out = await golf.recordResult(result('dnf-1', [
    player('Ann', { place: 1 }),
    player('Quitter', { place: 2, seat: 1, dnf: true, events: { elevatorFinish: true, perks: ['paper-jam'] } }),
  ]));
  assert.deepEqual(out.quitter.unlocked, []);
  const q = await golf.getProfile('quitter');
  assert.equal(q.stats.roundsCompleted.total, 0);
  assert.equal(q.stats.losses, 0);
  assert.equal(q.stats.elevatorFinishes, 0);
  assert.equal(q.stats.perksClaimed['paper-jam'], 0);
  assert.equal(q.history.at(-1).dnf, true);
  const ann = await golf.getProfile('ann');
  assert.equal(ann.stats.wins, 1, 'beating a DNF opponent is still a win');
});

test('result payloads are validated and clamped', async () => {
  fresh();
  assert.deepEqual(await golf.recordResult(null), {});
  assert.deepEqual(await golf.recordResult(result('', [player('Ann')])), {}, 'matchId required');
  assert.deepEqual(await golf.recordResult(result('x', [player('Ann')], { length: 7 })), {}, 'unknown length');
  assert.deepEqual(await golf.recordResult(result('x', [{ name: '\u0000' }])), {}, 'no usable player');
  const out = await golf.recordResult({
    matchId: 'wild', length: 3, completed: true,
    players: [{
      key: 'Evil', name: 'Evil', total: 1e9, relative: -1e9, place: -4, tied: 'yes', dnf: 0,
      holes: [...holes(3), ...holes(10)].map((h) => ({ ...h, strokes: 1e6, par: 'x' })),
      events: { holeInOnes: 50, elevatorFinish: 999, perks: ['paper-jam', 'paper-jam', 'free-money', { a: 1 }] },
    }, { key: 'evil', name: 'EVIL' }],
  });
  assert.deepEqual(Object.keys(out), ['evil'], 'duplicate keys in one result apply once');
  const p = await golf.getProfile('evil');
  assert.equal(p.stats.strokes, 999);
  assert.equal(p.stats.bestByLength[3].relative, -99);
  assert.equal(p.stats.holeInOnes, 0, 'aces are cross-checked against the card');
  assert.equal(p.stats.elevatorFinishes, 3, 'elevator finishes clamp to the hole count');
  assert.equal(p.stats.perksClaimed['paper-jam'], 1);
  assert.equal(p.stats.perksClaimed['free-money'], undefined);
  const h = p.history.at(-1);
  assert.equal(h.holes.length, 3);
  assert.equal(h.holes[0].strokes, 30);
  assert.equal(h.holes[0].par, 3);
  assert.equal(h.place, 1);
  assert.equal(h.tied, false);
});

test('each promotion unlocks exactly once with its reward owned', async () => {
  fresh();
  await golf.getOrCreate('Climber');
  const unlockedAll = [];
  const o = await golf.completeOrientation('climber');
  unlockedAll.push(...o.unlocked);
  assert.deepEqual(o.unlocked, ['orientation-complete']);
  assert.deepEqual((await golf.completeOrientation('CLIMBER')).unlocked, [], 'orientation is idempotent');

  const perks = promos.PERK_IDS;
  for (let i = 0; i < 10; i += 1) {
    const length = i < 2 ? 3 : 9;
    const card = holes(length, { strokes: 3, ace: i === 4 ? 0 : -1 });
    const out = await golf.recordResult(result(`r${i}`, [
      player('Climber', { length, holes: card, place: 1, events: { bonked: i === 3, holeInOnes: i === 4 ? 1 : 0, elevatorFinish: i < 3, perks: i < 3 ? [perks[i]] : [] } }),
      player('Rival', { length, holes: holes(length, { strokes: 5 }), place: 2, seat: 1 }),
    ], { length }));
    unlockedAll.push(...out.climber.unlocked);
    // Re-deliver every result: nothing new may unlock.
    const again = await golf.recordResult(result(`r${i}`, [player('Climber', { length, holes: card })], { length }));
    assert.deepEqual(again.climber.unlocked, []);
  }
  const ids = promos.PROMOTIONS.map((p) => p.id).filter((id) => !['paper-cut', 'meeting-survivor', 'grounds-for-termination', 'meeting-with-management'].includes(id));
  assert.deepEqual([...unlockedAll].sort(), [...ids].sort(), 'every promotion unlocked');
  assert.equal(new Set(unlockedAll).size, unlockedAll.length, 'none unlocked twice');
  const p = await golf.getProfile('climber');
  for (const promo of promos.PROMOTIONS.filter((p) => ids.includes(p.id))) {
    assert.ok(p.achievements[promo.id]?.unlockedAt > 0, `${promo.id} stamped`);
    const bucket = promo.reward.kind === 'preset' ? p.owned.presets : p.owned.cosmetics;
    for (const id of promo.reward.ids) assert.ok(bucket.includes(id), `${promo.id} grants ${id}`);
  }
  // Every preset and cosmetic is reachable through some promotion.
  assert.deepEqual([...p.owned.presets].sort(), PRESETS.filter((x) => !x.price).map((x) => x.id).sort());
  assert.deepEqual([...p.owned.cosmetics].sort(), COSMETICS.map((x) => x.id).sort());
  assert.equal(p.stats.bonkedRounds, 1);
  assert.ok(p.achievements.bonk);
  assert.equal((await golf.getProfile('Rival')).achievements.bonk, undefined);
  assert.equal(p.stats.roundsCompleted.total, 10);
  assert.equal(p.stats.elevatorFinishes, 3);
  assert.equal(p.stats.holeInOnes, 1);
  assert.equal(p.history.length, 11 - 1);
});

test('specific promotions trigger on their own conditions', async () => {
  fresh();
  // Hole in one on a scored hole.
  let out = await golf.recordResult(result('ace', [player('Ace', { holes: holes(3, { ace: 1 }), events: { holeInOnes: 1 } })]));
  assert.deepEqual(out.ace.unlocked.sort(), ['filed-and-finished', 'hole-lotta-trouble']);
  assert.ok((await golf.getProfile('ace')).owned.cosmetics.includes('club-gold-paperclip'));

  // Elevator finish: Moving Up grants two cosmetics.
  out = await golf.recordResult(result('lift', [player('Lift', { events: { elevatorFinish: true } })]));
  assert.ok(out.lift.unlocked.includes('moving-up'));
  const lift = await golf.getProfile('lift');
  assert.ok(lift.owned.cosmetics.includes('badge-elevator') && lift.owned.cosmetics.includes('reaction-ding'));

  // Par or better on 3 holes does NOT make Employee of the Month; on 9 it does.
  out = await golf.recordResult(result('short-par', [player('Boss', { holes: holes(3, { strokes: 3 }) })]));
  assert.ok(!out.boss.unlocked.includes('employee-of-the-month'));
  out = await golf.recordResult(result('nine-par', [player('Boss', { length: 9, holes: holes(9, { strokes: 3 }) })], { length: 9 }));
  assert.deepEqual(out.boss.unlocked, ['employee-of-the-month', 'corporate-climber']);
  const boss = await golf.getProfile('boss');
  assert.ok(boss.owned.presets.includes('executive-fold'));
  assert.equal(boss.stats.atParRounds, 2);

  // Perk collector needs all three distinct perks.
  out = await golf.recordResult(result('perk-1', [player('Perky', { events: { perks: ['paper-jam', 'paper-jam'] } })]));
  out = await golf.recordResult(result('perk-2', [player('Perky', { events: { perks: ['double-overtime'] } })]));
  assert.ok(!out.perky.unlocked.includes('perk-collector'));
  out = await golf.recordResult(result('perk-3', [player('Perky', { events: { perks: ['everything-is-fine'] } })]));
  assert.ok(out.perky.unlocked.includes('perk-collector'));
  assert.ok((await golf.getProfile('perky')).owned.cosmetics.includes('stamp-approved'));

  // Ties are ties, not wins.
  await golf.recordResult(result('tie', [player('Tia', { place: 1, tied: true }), player('Tom', { place: 1, tied: true, seat: 1 })]));
  assert.equal((await golf.getProfile('tia')).stats.ties, 1);
  assert.equal((await golf.getProfile('tia')).stats.wins, 0);
});

test('a completed result replaces an earlier abandoned line for the same match', async () => {
  fresh();
  await golf.recordResult(result('m', [player('Ann')], { completed: false }));
  await golf.recordResult(result('m', [player('Ann')]));
  const ann = await golf.getProfile('ann');
  assert.equal(ann.history.length, 1);
  assert.equal(ann.history[0].abandoned, undefined);
  assert.equal(ann.stats.roundsCompleted.total, 1);
  // ...but an abandoned replay after completion changes nothing.
  const again = await golf.recordResult(result('m', [player('Ann')], { completed: false }));
  assert.equal(again.ann.duplicate, true);
  assert.equal((await golf.getProfile('ann')).history.length, 1);
});

test('history is capped and newest-first in the public profile', async () => {
  fresh();
  for (let i = 0; i < golf.HISTORY_CAP + 5; i += 1) await golf.recordResult(result(`h${i}`, [player('Ann')]));
  const ann = await golf.getProfile('ann');
  assert.equal(ann.history.length, golf.HISTORY_CAP);
  assert.equal(ann.stats.roundsCompleted.total, golf.HISTORY_CAP + 5);
  const pub = golf.publicProfile(ann);
  assert.equal(pub.history.length, golf.PUBLIC_HISTORY);
  assert.equal(pub.history[0].matchId, `h${golf.HISTORY_CAP + 4}`);
  assert.equal('processed' in pub, false);
});

/* ── equip ───────────────────────────────────────────────────────────────── */

test('equip accepts owned items and rejects locked or unknown ones', async () => {
  fresh();
  await golf.getOrCreate('Dresser');
  let r = await golf.equip('dresser', { preset: 'crane-ceo' });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'locked');
  r = await golf.equip('dresser', { preset: 'dragon' });
  assert.equal(r.error, 'unknown');
  r = await golf.equip('dresser', { cosmetics: ['badge-elevator'] });
  assert.equal(r.error, 'locked');
  r = await golf.equip('nobody', { preset: 'new-hire' });
  assert.equal(r.error, 'missing');
  assert.equal((await golf.getProfile('dresser')).equipped.preset, 'new-hire');

  await golf.recordResult(result('m', [player('Dresser', { events: { elevatorFinish: true } })]));
  r = await golf.equip('DRESSER', { preset: 'sticky-note-pup', cosmetics: ['badge-elevator', 'reaction-ding', 'reaction-ding'] });
  assert.equal(r.ok, true);
  assert.equal(r.profile.equipped.preset, 'sticky-note-pup');
  assert.deepEqual(r.profile.equipped.cosmetics, ['badge-elevator', 'reaction-ding']);
});

/* ── promotion views ─────────────────────────────────────────────────────── */

test('promotion table keeps the required ids, rewards and categories', () => {
  const byId = Object.fromEntries(promos.PROMOTIONS.map((p) => [p.id, p]));
  const expect = {
    'orientation-complete': ['cosmetic', ['nameplate-new-hire']],
    'filed-and-finished': ['preset', ['sticky-note-pup']],
    'moving-up': ['cosmetic', ['badge-elevator', 'reaction-ding']],
    'paper-tiger': ['preset', ['paper-tiger']],
    'hole-lotta-trouble': ['cosmetic', ['club-gold-paperclip']],
    'employee-of-the-month': ['preset', ['executive-fold']],
    'perk-collector': ['cosmetic', ['stamp-approved']],
  };
  for (const [id, [kind, ids]] of Object.entries(expect)) {
    assert.equal(byId[id]?.reward.kind, kind, id);
    assert.deepEqual(byId[id].reward.ids, ids, id);
  }
  for (const p of promos.PROMOTIONS) {
    assert.ok(promos.CATEGORIES.includes(p.category), `${p.id} category`);
    assert.ok(p.name && p.criteria, `${p.id} text`);
    assert.equal(typeof p.progress, 'function');
  }
  for (const id of ['fox-temp', 'rabbit-intern', 'frog-it', 'crane-ceo']) {
    assert.ok(promos.PROMOTIONS.some((p) => p.reward.kind === 'preset' && p.reward.ids.includes(id)), `${id} has a milestone`);
  }
});

test('promotionView reports progress and upNext picks the nearest steady goal', async () => {
  fresh();
  const p = await golf.getOrCreate('Viewer');
  let view = promos.promotionView(p);
  assert.equal(view.length, promos.PROMOTIONS.length);
  assert.equal(promos.upNext(p).id, 'orientation-complete');
  const tiger = view.find((r) => r.id === 'paper-tiger');
  assert.deepEqual([tiger.value, tiger.target, tiger.done, tiger.unlockedAt], [0, 3, false, null]);
  assert.deepEqual(tiger.rewardNames, ['Paper Tiger']);

  await golf.completeOrientation('viewer');
  await golf.recordResult(result('v1', [player('Viewer', { events: { perks: ['paper-jam', 'double-overtime'] } })]));
  await golf.recordResult(result('v2', [player('Viewer')]));
  view = promos.promotionView(await golf.getProfile('viewer'));
  const row = (id) => view.find((r) => r.id === id);
  assert.deepEqual([row('paper-tiger').value, row('paper-tiger').target], [2, 3]);
  assert.deepEqual([row('perk-collector').value, row('perk-collector').target], [2, 3]);
  assert.deepEqual([row('corner-office').value, row('corner-office').target], [2, 10]);
  assert.equal(row('filed-and-finished').done, true);
  assert.ok(row('filed-and-finished').unlockedAt > 0);
  // Unfinished rows come first; finished rows last.
  const firstDone = view.findIndex((r) => r.done);
  assert.ok(view.slice(firstDone).every((r) => r.done));
  assert.equal(promos.upNext(await golf.getProfile('viewer')).id, 'paper-tiger', '2/3 rounds beats 2/3 perks by table order');
  // The public profile carries the same view and suggestion.
  const pub = golf.publicProfile(await golf.getProfile('viewer'));
  assert.equal(pub.upNext.id, 'paper-tiger');
  assert.equal(pub.promotions.length, promos.PROMOTIONS.length);

  // evaluate is pure: it reports, it does not stamp.
  const copy = structuredClone(await golf.getProfile('viewer'));
  copy.stats.roundsCompleted.total = 3;
  assert.deepEqual(promos.evaluate(copy), ['paper-tiger']);
  assert.equal(copy.achievements['paper-tiger'], undefined);
  assert.equal(promos.upNext({ achievements: Object.fromEntries(promos.PROMOTIONS.map((x) => [x.id, { unlockedAt: 1 }])) }), null);
});

test('the default file honours GOLF_PROFILES_FILE', async () => {
  golf._resetForTests();
  await golf.getOrCreate('Env Check');
  assert.ok(existsSync(process.env.GOLF_PROFILES_FILE));
});

test('a nine-hole wallet reward is durable, and concurrent duplicate purchases charge once', async () => {
  const file = fresh();
  const card = holes(9, { strokes: 4 });
  const roster = Array.from({ length: 8 }, (_, i) => player(`Player ${i}`, {
    seat: i, length: 9, place: i + 1, holes: i === 0 ? card : holes(9, { strokes: 5 }),
  }));
  const round = { ...result('wallet', roster, { length: 9 }), finishedCount: 8, winningMargin: 1 };
  await golf.recordResult(round);
  await golf.recordResult(round);
  restart(file);
  const before = await golf.getProfile('Player 0');
  assert.equal(before.xp, 275);
  assert.equal(before.currency, 55);
  assert.equal(before.stats.realStrokes, 36);
  assert.ok(before.achievements['meeting-survivor']);
  assert.ok(before.achievements['paper-cut']);
  assert.equal((await golf.buyPreset('Player 0', 'reception-rabbit')).ok, false);
  const purchases = await Promise.all([0, 1].map(() => golf.buyPreset('Player 0', 'after-hours-cat')));
  assert.ok(purchases.every((p) => p.ok));
  restart(file);
  const after = await golf.getProfile('Player 0');
  assert.equal(after.currency, 15);
  assert.ok(after.owned.presets.includes('after-hours-cat'));
  assert.equal(after.history[0].reward.currency, 55);
});

test('a partial nine-hole card never awards currency or XP', async () => {
  fresh();
  await golf.recordResult(result('partial', [
    player('Ada', { length: 3 }), player('Ben', { length: 9, seat: 1 }),
  ], { length: 9 }));
  const profile = await golf.getProfile('Ada');
  assert.equal(profile.stats.roundsCompleted[9], 0);
  assert.equal(profile.currency, 0);
  assert.equal(profile.xp, 0);
});
