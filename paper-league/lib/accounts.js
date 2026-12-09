/**
 * Accounts, avatars and career stats.
 *
 * A handle + PIN is the whole login: no email, no OAuth, no third party. PINs
 * are scrypt-hashed with a per-account salt and never leave the server. Session
 * tokens are random 32-byte values stored on the account, so a reload keeps you
 * signed in and logging out on one device can be scoped to that device.
 *
 * Stats live per sport under `stats[sport]`, which is what the phone's locker
 * screen reads.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { achievementsFor, careerFrom, MAX_LEVEL, LEGENDARY_LEVEL, LEGENDARY_PALETTE, unlockedIds } from '../shared/achievements.js';
import { JsonStore } from './store.js';
import { normalizeKit, lockedIn, lockerShelf } from '../shared/locker.js';

const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), 'data');
const store = new JsonStore(join(DATA_DIR, 'store.json'), { accounts: [] });

const HANDLE_RE = /^[A-Za-z0-9_]{3,16}$/;
const PIN_RE = /^\d{4,8}$/;
export const SPECIES = ['crane', 'fox', 'frog', 'rabbit', 'moth', 'tortoise'];
export const PALETTE_COUNT = 6;
export const SPORTS = ['tennis', 'flight', 'race', 'isles', 'hoops', 'golf', 'hockey'];
/** The two rival labels on the phone. Pun first, data second. */
export const RIVAL_LABELS = {
  nemesis: { key: 'nemesis', label: 'Paper Cut', blurb: 'The one who keeps folding you.' },
  favourite: { key: 'favourite', label: 'Folded Duck', blurb: 'The one you keep flattening.' },
};

function migrateAccount(acc) {
  let changed = false;
  if (!Number.isFinite(Number(acc.coins))) { acc.coins = 0; changed = true; }
  if (!acc.avatarsSeen || typeof acc.avatarsSeen !== 'object') { acc.avatarsSeen = {}; changed = true; }
  const species = acc.avatar?.species;
  if (species && !acc.avatarsSeen[species]) { acc.avatarsSeen[species] = true; changed = true; }
  if (acc.avatar?.palette === LEGENDARY_PALETTE && !acc.legendaryUnlocked) {
    acc.legendaryUnlocked = true;
    changed = true;
  }
  for (const sport of SPORTS) {
    const s = acc.stats?.[sport]?.stats;
    // A mode added after a player registered still needs a blank shelf, or the
    // locker and the leaderboard would have to guard every read.
    if (!s) {
      if (!acc.stats) acc.stats = {};
      acc.stats[sport] = blankSport();
      changed = true;
      continue;
    }
    for (const key of ['eliminations', 'bestMultiKill', 'waterFalls', 'revives', 'seconds', 'fastLosses', 'holySheetWins', 'tutorials', 'landings', 'bestLanding', 'islesRings', 'bestIslesScore', 'hoopsMakes', 'hoopsAttempts', 'hoopsSwishes', 'bestHoopsScore', 'bestHoopsScoreEasy', 'bestHoopsScoreHard', 'bestHoopsStreak', 'golfRounds', 'golfStrokes', 'bestGolfStrokes', 'bestGolfRelative', 'golfBirdies', 'hockeyGoalsFor', 'hockeyGoalsAgainst', 'bestHockeyScore', 'hockeyShutouts']) {
      if (!Number.isFinite(Number(s[key]))) { s[key] = 0; changed = true; }
    }
    // Before tutorials existed, a played mode was the only proof a player had
    // seen its lesson. Backfill one tutorial per sport so an old career is not
    // permanently barred from Academic Weapon.
    if (s.played > 0 && !s.tutorials) { s.tutorials = 1; changed = true; }
  }
  return changed;
}

let loading = null;
function db() {
  if (!loading) {
    loading = store.load().then(async (data) => {
      let changed = false;
      for (const account of data.accounts || []) {
        if (migrateAccount(account)) changed = true;
      }
      if (changed) await store.save();
      return data;
    });
  }
  return loading;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function hashPin(pin, salt) {
  return scryptSync(pin, salt, 32).toString('hex');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a), 'hex');
  const right = Buffer.from(String(b), 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function normalizeAvatar(input = {}) {
  const num = Number(input.number);
  return {
    species: SPECIES.includes(input.species) ? input.species : 'crane',
    palette: Number.isInteger(input.palette)
      ? Math.max(0, Math.min(PALETTE_COUNT - 1, input.palette))
      : 0,
    number: Number.isInteger(num) ? Math.max(0, Math.min(99, num)) : 7,
    hand: input.hand === 'left' ? 'left' : 'right',
    name: String(input.name || '').trim().slice(0, 16) || 'Rookie',
    // The Locker: plane, boat, trail and golf outfit. Cosmetic only.
    kit: normalizeKit(input.kit),
  };
}

export function emptyStats() {
  return {
    played: 0, wins: 0, losses: 0,
    pointsWon: 0, pointsLost: 0,
    aces: 0, winners: 0, errors: 0,
    perfect: 0, longestRally: 0,
    streak: 0, bestStreak: 0,
    // flight: gates flown, best run, metres in the air
    rings: 0, bestScore: 0, bestRings: 0, bestCombo: 0, distance: 0,
    // race: podiums, best finish, powerups thrown and planes put down
    podiums: 0, bestPlace: 0, items: 0, knockouts: 0,
    // isles: hoops threaded, landings made and the best runway score
    islesRings: 0, landings: 0, bestLanding: 0, bestIslesScore: 0,
    // hoops: makes, attempts, swishes and the best shootout score
    hoopsMakes: 0, hoopsAttempts: 0, hoopsSwishes: 0, bestHoopsScore: 0, bestHoopsStreak: 0,
    // the best contest per difficulty; an Easy run never touches the Hard best
    bestHoopsScoreEasy: 0, bestHoopsScoreHard: 0,
    // golf: one long office hole
    golfRounds: 0, golfStrokes: 0, bestGolfStrokes: 0, bestGolfRelative: 0, golfBirdies: 0,
    // hockey: exact table sport
    hockeyGoalsFor: 0, hockeyGoalsAgainst: 0, bestHockeyScore: 0, hockeyShutouts: 0,
    // achievement counters
    eliminations: 0, bestMultiKill: 0, waterFalls: 0, revives: 0,
    seconds: 0, fastLosses: 0, holySheetWins: 0, tutorials: 0,
  };
}

function blankSport() {
  return { stats: emptyStats() };
}

/** Every sport in one row: what the phone shows above the per-mode cards. */
export function overallFor(acc) {
  let played = 0;
  let wins = 0;
  let losses = 0;
  let bestStreak = 0;
  for (const sport of SPORTS) {
    const s = acc.stats?.[sport]?.stats;
    if (!s) continue;
    played += s.played || 0;
    wins += s.wins || 0;
    losses += s.losses || 0;
    bestStreak = Math.max(bestStreak, s.bestStreak || 0);
  }
  return {
    played,
    wins,
    losses,
    winRate: played ? Math.round((wins / played) * 100) : 0,
    bestStreak,
  };
}

/**
 * The two rivals worth naming.
 *
 * Head-to-head is accumulated per opponent name, because a rival you beat in a
 * race and a rival you lost a final to are the same person as far as the phone
 * is concerned. The nemesis needs at least one loss and the favourite at least
 * one win, so a new player is never told they have a nemesis they have not met.
 */
export function rivalsFor(acc) {
  const rows = Object.values(acc.rivals || {});
  const pick = (field, other) => rows
    .filter((r) => (r[field] || 0) > 0)
    .sort((a, b) => (b[field] - a[field]) || (a[other] - b[other]) || (b.lastAt - a.lastAt))[0]
    || null;
  const clean = (r) => (r ? { name: r.name, wins: r.wins || 0, losses: r.losses || 0 } : null);
  return {
    nemesis: clean(pick('losses', 'wins')),
    favourite: clean(pick('wins', 'losses')),
    met: rows.length,
    labels: RIVAL_LABELS,
  };
}

function bumpRival(acc, name, field) {
  const clean = String(name || '').trim().slice(0, 32);
  if (!clean) return;
  acc.rivals = acc.rivals || {};
  const key = clean.toLowerCase();
  const row = acc.rivals[key] || (acc.rivals[key] = { name: clean, wins: 0, losses: 0, lastAt: 0 });
  row[field] += 1;
  row.lastAt = Date.now();
}

/** Results name who was ahead and behind, which is all a rival needs to know. */
function recordRivals(acc, result) {
  const won = result.result === 'win';
  const beats = Array.isArray(result.beats) ? result.beats.slice(0, 3) : [];
  const loses = Array.isArray(result.loses) ? result.loses.slice(0, 3) : [];
  for (const name of beats) bumpRival(acc, name, 'wins');
  for (const name of loses) bumpRival(acc, name, 'losses');
  if (result.rival) bumpRival(acc, result.rival, won ? 'wins' : 'losses');
}

export function publicProfile(acc) {
  const achievements = achievementsFor(acc);
  return {
    id: acc.id,
    handle: acc.handle,
    avatar: { ...acc.avatar, kit: normalizeKit(acc.avatar?.kit) },
    locker: lockerShelf(acc),
    xp: acc.xp,
    level: Math.floor(acc.xp / 500) + 1,
    maxLevel: MAX_LEVEL,
    coins: Math.max(0, Number(acc.coins) || 0),
    stats: acc.stats,
    career: careerFrom(acc),
    achievements,
    achievementCount: achievements.filter((a) => a.unlocked).length,
    overall: overallFor(acc),
    rivals: rivalsFor(acc),
    createdAt: acc.createdAt,
  };
}

/**
 * Stamp any newly earned achievements, paying a small coin bounty for each.
 * The loop is capped: an achievement bounty can itself cross the Paper Chaser
 * coin target, so a second pass is allowed to pick it up.
 */
function settleAchievements(acc, before = unlockedIds(acc)) {
  const fresh = [];
  for (let pass = 0; pass < 3; pass += 1) {
    const added = achievementsFor(acc).filter(
      (a) => a.unlocked && !before.has(a.id) && !fresh.some((f) => f.id === a.id),
    );
    if (!added.length) break;
    fresh.push(...added);
    for (const achievement of added) before.add(achievement.id);
    acc.coins = Math.max(0, Number(acc.coins) || 0) + added.length * 50;
  }
  return fresh;
}

async function issue(acc) {
  const token = randomBytes(32).toString('hex');
  acc.tokens = [...(acc.tokens || []), { token, at: Date.now() }].slice(-8);
  await store.save();
  return { token, profile: publicProfile(acc) };
}

export async function register({ handle, pin, avatar }) {
  const data = await db();
  const clean = String(handle || '').trim();
  if (!HANDLE_RE.test(clean)) throw httpError(400, 'Handle must be 3–16 letters, numbers or underscores.');
  if (!PIN_RE.test(String(pin || ''))) throw httpError(400, 'PIN must be 4–8 digits.');
  if (data.accounts.some((a) => a.handleLower === clean.toLowerCase())) {
    throw httpError(409, 'That handle is already taken.');
  }
  const salt = randomBytes(16).toString('hex');
  // A registration that only sends a handle (the phone form) still gets that
  // handle as the printed shirt name, not the generic 'Rookie' placeholder.
  const normalized = normalizeAvatar({ ...(avatar || {}), name: avatar?.name || clean });
  const account = {
    id: randomBytes(8).toString('hex'),
    handle: clean,
    handleLower: clean.toLowerCase(),
    salt,
    pinHash: hashPin(String(pin), salt),
    avatar: normalized,
    xp: 0,
    coins: 0,
    avatarsSeen: { [normalized.species]: true },
    legendaryUnlocked: false,
    stats: Object.fromEntries(SPORTS.map((s) => [s, blankSport()])),
    tokens: [],
    createdAt: Date.now(),
  };
  data.accounts.push(account);
  await store.save();
  return issue(account);
}

/** Wrong handle and wrong PIN look identical from the outside. */
export async function login({ handle, pin }) {
  const data = await db();
  const account = data.accounts.find((a) => a.handleLower === String(handle || '').trim().toLowerCase());
  if (!account || !safeEqualHex(account.pinHash, hashPin(String(pin || ''), account.salt))) {
    throw httpError(401, 'Handle or PIN is wrong.');
  }
  return issue(account);
}

export async function findByToken(token) {
  if (!token) return null;
  const data = await db();
  return data.accounts.find((a) => (a.tokens || []).some((t) => t.token === token)) || null;
}

export async function logout(token) {
  const data = await db();
  let changed = false;
  for (const account of data.accounts) {
    const before = (account.tokens || []).length;
    account.tokens = (account.tokens || []).filter((t) => t.token !== token);
    if (account.tokens.length !== before) changed = true;
  }
  if (changed) await store.save();
}

export async function updateAvatar(acc, avatar) {
  const kit = avatar.kit && typeof avatar.kit === 'object'
    ? { ...acc.avatar?.kit, ...avatar.kit }
    : acc.avatar?.kit;
  const next = normalizeAvatar({ ...acc.avatar, ...avatar, kit });
  const locked = lockedIn(next.kit, acc);
  if (locked) throw httpError(403, `${locked.label} is locked: ${locked.unlock.text}.`);
  const level = Math.floor((Number(acc.xp) || 0) / 500) + 1;
  if (next.palette === LEGENDARY_PALETTE && level < LEGENDARY_LEVEL) {
    throw httpError(403, `The legendary Slate skin unlocks at level ${LEGENDARY_LEVEL}.`);
  }
  const before = unlockedIds(acc);
  acc.avatar = next;
  acc.avatarsSeen = { ...(acc.avatarsSeen || {}), [next.species]: true };
  if (next.palette === LEGENDARY_PALETTE) acc.legendaryUnlocked = true;
  const fresh = settleAchievements(acc, before);
  await store.save();
  return { ...publicProfile(acc), newAchievements: fresh };
}

/**
 * Record one finished match.
 *
 * The result is reported by the big screen, which owns the match; the server
 * decides *whose* account it lands on (the logged-in phone, else the logged-in
 * screen), so a guest can never write to someone else's record by claiming an id.
 */
export async function recordMatch(acc, sport, result) {
  if (!SPORTS.includes(sport)) throw httpError(400, 'Unknown sport.');
  const bucket = acc.stats[sport] || (acc.stats[sport] = blankSport());
  const s = bucket.stats;
  // Accounts written before the achievement columns existed get zeros, not
  // NaN, the first time a new counter is incremented.
  for (const key of ['eliminations', 'bestMultiKill', 'waterFalls', 'revives', 'seconds', 'fastLosses', 'holySheetWins', 'tutorials']) {
    if (!Number.isFinite(Number(s[key]))) s[key] = 0;
  }
  const won = result.result === 'win';
  const draw = result.result === 'draw';
  const inc = (value, max) => Math.max(0, Math.min(max ?? 1e9, Math.round(Number(value) || 0)));
  const duration = inc(result.duration ?? result.time, 4 * 60 * 60);
  const before = unlockedIds(acc);

  s.played += 1;
  // The first run in each mode is the tutorial: it teaches the controls and
  // completes that mode's tutorial card. Academic Weapon tracks all three.
  if (s.played === 1) s.tutorials = (s.tutorials || 0) + 1;
  recordRivals(acc, result);

  if (sport === 'isles') {
    // A Paper Isles run is a win when it ends on the strip, the way a landing
    // trial is; a crash or the clock is a loss, but every hoop still counts.
    const score = inc(result.score, 100000);
    const rings = inc(result.rings, 10000);
    const landings = inc(result.landings, 10000);
    const landing = inc(result.bestLanding ?? result.landing, 100);
    const landed = result.landed === true || result.result === 'win' || landings > 0;
    s.islesRings += rings;
    s.landings += landings;
    s.bestLanding = Math.max(s.bestLanding, landing);
    s.bestIslesScore = Math.max(s.bestIslesScore, score);
    // Free flight has no clock and no opponent: log the flying, but do not
    // count a casual crash as a competitive loss or break a win streak.
    if (result.mode !== 'free') {
      s.wins += landed ? 1 : 0;
      s.losses += landed ? 0 : 1;
      s.streak = landed ? s.streak + 1 : 0;
      s.bestStreak = Math.max(s.bestStreak, s.streak);
    }
    s.distance += inc(result.distance, 100000);
    acc.xp += landed ? 120 : 45;
  } else if (sport === 'race') {
    // The grid is a placement, not a score: first is a win, the rest learn.
    const place = Math.max(1, inc(result.place, 12) || 4);
    const of = Math.max(place, inc(result.of, 12) || 4);
    const first = place === 1;
    s.wins += first ? 1 : 0;
    s.losses += first ? 0 : 1;
    s.podiums += place <= 3 ? 1 : 0;
    s.bestPlace = s.bestPlace ? Math.min(s.bestPlace, place) : place;
    s.streak = first ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    s.pointsWon += inc(result.score, 100000);
    s.items += inc(result.items, 200);
    s.knockouts += inc(result.knockouts, 200);
    s.eliminations += inc(result.eliminations, 500);
    s.bestMultiKill = Math.max(s.bestMultiKill, inc(result.bestMulti, 10));
    s.distance += inc((Number(result.length) || 0) * (Number(result.laps) || 1), 100000);
    if (first && inc(result.hp, 10) === 1) s.holySheetWins += 1;
    acc.xp += first ? 160 : 55 + (of - place) * 12;
  } else if (sport === 'hoops') {
    // A shootout is scored like a contest: every made shot counts, a swish is
    // a clean one, and your best single run is the number the board ranks.
    const score = inc(result.score, 100000);
    const makes = inc(result.makes, 10000);
    const attempts = Math.max(makes, inc(result.attempts, 10000));
    const swishes = inc(result.swishes, 10000);
    const bestStreak = inc(result.bestStreak, 1000);
    s.hoopsMakes += makes;
    s.hoopsAttempts += attempts;
    s.hoopsSwishes += swishes;
    // Easy (shoot only) and Hard (grab and shoot) keep separate bests. The
    // legacy best predates Easy: the old contest was grab-and-shoot, so it
    // stays a Hard number. A result without a difficulty is Hard.
    if (result.difficulty === 'easy') {
      s.bestHoopsScoreEasy = Math.max(s.bestHoopsScoreEasy || 0, score);
    } else {
      s.bestHoopsScoreHard = Math.max(s.bestHoopsScoreHard || 0, score);
      s.bestHoopsScore = Math.max(s.bestHoopsScore, score);
    }
    s.bestHoopsStreak = Math.max(s.bestHoopsStreak, bestStreak);
    s.pointsWon += score;
    s.wins += won ? 1 : 0;
    s.losses += won || draw ? 0 : 1;
    // A tie is neither a win nor a loss, and it must not wipe a live streak.
    if (!draw) s.streak = won ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    acc.xp += won ? 110 : draw ? 70 : 40;
  } else if (sport === 'golf') {
    // A nine-hole stroke-play match: fewest strokes wins, equal totals draw.
    // The best score is a stroke count, so lower is better.
    const strokes = inc(result.strokes, 1000);
    const par = inc(result.par, 1000) || 36;
    const relative = strokes - par;
    s.golfRounds += 1;
    s.golfStrokes += strokes;
    if (strokes > 0 && (!s.bestGolfStrokes || strokes < s.bestGolfStrokes)) s.bestGolfStrokes = strokes;
    // Zero is a real best-to-par (a par round). Do not use `||` here: it would
    // turn a previous par into a bogey on the next round.
    const previousGolfBest = Number.isFinite(Number(s.bestGolfRelative)) ? Number(s.bestGolfRelative) : relative;
    s.bestGolfRelative = s.golfRounds === 1 ? relative : Math.min(previousGolfBest, relative);
    s.golfBirdies += relative <= -1 ? 1 : 0;
    s.wins += won ? 1 : 0;
    s.losses += won || draw ? 0 : 1;
    if (!draw) s.streak = won ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    acc.xp += won ? 130 : draw ? 80 : 50;
  } else if (sport === 'hockey') {
    // The table is first to seven; the score is the goals, and a clean sheet is
    // its own little stamp. Draws are impossible in the copied rules but the
    // common branch still tolerates them.
    const goalsFor = inc(result.goalsFor ?? result.score, 100);
    const goalsAgainst = inc(result.goalsAgainst, 100);
    s.hockeyGoalsFor += goalsFor;
    s.hockeyGoalsAgainst += goalsAgainst;
    s.bestHockeyScore = Math.max(s.bestHockeyScore, goalsFor);
    if (won && goalsAgainst === 0) s.hockeyShutouts += 1;
    s.wins += won ? 1 : 0;
    s.losses += won || draw ? 0 : 1;
    if (!draw) s.streak = won ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    acc.xp += won ? 120 : draw ? 60 : 40;
  } else if (sport === 'flight') {
    // A run is a win when it beats your own best: the only opponent in the sky.
    const score = inc(result.score, 100000);
    const rings = inc(result.rings, 10000);
    const isBest = score > s.bestScore;
    s.rings += rings;
    s.bestScore = Math.max(s.bestScore, score);
    s.bestRings = Math.max(s.bestRings, rings);
    s.bestCombo = Math.max(s.bestCombo, inc(result.bestCombo, 500));
    s.distance += inc(result.distance, 100000);
    s.waterFalls += inc(result.waterFalls, 100);
    s.wins += isBest ? 1 : 0;
    s.losses += isBest ? 0 : 1;
    s.streak = isBest ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    acc.xp += isBest ? 110 : 40;
  } else {
    s.wins += won ? 1 : 0;
    s.losses += won ? 0 : 1;
    s.streak = won ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    s.pointsWon += inc(result.pointsWon, 500);
    s.pointsLost += inc(result.pointsLost, 500);
    s.aces += inc(result.aces, 200);
    s.winners += inc(result.winners, 500);
    s.errors += inc(result.errors, 500);
    s.perfect += inc(result.perfect, 500);
    s.longestRally = Math.max(s.longestRally, inc(result.longestRally, 500));
    s.revives += inc(result.revives, 200);
    acc.xp += won ? 120 : 45;
  }

  // Career clocks and the quick-loss stamp are common to every sport.
  s.seconds = (s.seconds || 0) + duration;
  if (result.mode !== 'free' && !won && !draw && duration > 0 && duration <= 5) s.fastLosses = (s.fastLosses || 0) + 1;

  // Coins are the career's pocket money: a little for showing up, more for
  // winning, and a slice of the score. Achievements add their own bounty below.
  const score = inc(result.score, 100000) || inc(result.pointsWon, 500);
  const earned = 10 + (won ? 25 : draw ? 15 : 5) + Math.min(80, Math.floor(score / 150));
  acc.coins = Math.max(0, Number(acc.coins) || 0) + earned;
  const fresh = settleAchievements(acc, before);

  acc.lastPlayedAt = Date.now();
  await store.save();
  return {
    ...publicProfile(acc),
    coinsEarned: earned + fresh.length * 50,
    newAchievements: fresh,
  };
}

/** A Hard best, including the grab-and-shoot best recorded before Easy existed. */
function hoopsHard(s) {
  return Math.max(s.bestHoopsScoreHard || 0, s.bestHoopsScore || 0);
}

export async function leaderboard(sport = 'tennis', limit = 10) {
  const data = await db();
  // Tennis ranks on games won; flight ranks on the best run, which is the only
  // number that means anything in the sky.
  const rows = data.accounts
    .map((a) => {
      const s = (a.stats?.[sport]?.stats) || emptyStats();
      return {
        handle: a.handle,
        avatar: a.avatar,
        wins: s.wins,
        played: s.played,
        bestStreak: s.bestStreak,
        bestScore: sport === 'isles' ? (s.bestIslesScore || 0)
          : sport === 'hoops' ? hoopsHard(s)
            : (s.bestScore || 0),
        // Hoops ranks on Hard; Easy is shown beside it, never mixed into it.
        bestHard: sport === 'hoops' ? hoopsHard(s) : undefined,
        bestEasy: sport === 'hoops' ? (s.bestHoopsScoreEasy || 0) : undefined,
        rings: sport === 'isles' ? (s.islesRings || 0)
          : sport === 'hoops' ? (s.hoopsSwishes || 0)
            : (s.rings || 0),
        landings: sport === 'hoops' ? (s.hoopsMakes || 0) : (s.landings || 0),
        podiums: s.podiums || 0,
        bestPlace: s.bestPlace || 0,
        rank: sport === 'flight'
          ? (s.bestScore || 0)
          : sport === 'isles'
            ? (s.bestIslesScore || 0)
            : sport === 'hoops'
              ? hoopsHard(s)
              : sport === 'race'
                ? (s.wins || 0) * 10 + (s.podiums || 0) * 3
                : s.wins,
      };
    })
    .filter((r) => r.played > 0)
    .sort((a, b) => b.rank - a.rank || (b.bestEasy || 0) - (a.bestEasy || 0) || b.bestStreak - a.bestStreak)
    .slice(0, Math.max(1, Math.min(25, limit)));
  return rows;
}

/** Test hook: wipe the in-memory cache so a fresh DATA_DIR is re-read. */
export function _resetForTests() {
  loading = null;
  store.cache = null;
}
