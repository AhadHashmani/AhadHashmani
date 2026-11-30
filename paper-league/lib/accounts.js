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
import { JsonStore } from './store.js';

const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), 'data');
const store = new JsonStore(join(DATA_DIR, 'store.json'), { accounts: [] });

const HANDLE_RE = /^[A-Za-z0-9_]{3,16}$/;
const PIN_RE = /^\d{4,8}$/;
export const SPECIES = ['crane', 'fox', 'frog', 'rabbit'];
export const PALETTE_COUNT = 6;
export const SPORTS = ['tennis', 'flight', 'race'];
/** The two rival labels on the phone. Pun first, data second. */
export const RIVAL_LABELS = {
  nemesis: { key: 'nemesis', label: 'Paper Cut', blurb: 'The one who keeps folding you.' },
  favourite: { key: 'favourite', label: 'Folded Duck', blurb: 'The one you keep flattening.' },
};

let loading = null;
function db() {
  if (!loading) loading = store.load();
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
  const clean = String(name || '').trim().slice(0, 16);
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
  return {
    id: acc.id,
    handle: acc.handle,
    avatar: acc.avatar,
    xp: acc.xp,
    level: Math.floor(acc.xp / 500) + 1,
    stats: acc.stats,
    overall: overallFor(acc),
    rivals: rivalsFor(acc),
    createdAt: acc.createdAt,
  };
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
  const account = {
    id: randomBytes(8).toString('hex'),
    handle: clean,
    handleLower: clean.toLowerCase(),
    salt,
    pinHash: hashPin(String(pin), salt),
    avatar: normalizeAvatar(avatar),
    xp: 0,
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
  acc.avatar = normalizeAvatar({ ...acc.avatar, ...avatar });
  await store.save();
  return publicProfile(acc);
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
  const won = result.result === 'win';
  const inc = (value, max) => Math.max(0, Math.min(max ?? 1e9, Math.round(Number(value) || 0)));

  s.played += 1;
  recordRivals(acc, result);

  if (sport === 'race') {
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
    acc.xp += first ? 160 : 55 + (of - place) * 12;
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
    acc.xp += won ? 120 : 45;
  }

  acc.lastPlayedAt = Date.now();
  await store.save();
  return publicProfile(acc);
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
        bestScore: s.bestScore || 0,
        rings: s.rings || 0,
        podiums: s.podiums || 0,
        bestPlace: s.bestPlace || 0,
        rank: sport === 'flight'
          ? (s.bestScore || 0)
          : sport === 'race'
            ? (s.wins || 0) * 10 + (s.podiums || 0) * 3
            : s.wins,
      };
    })
    .filter((r) => r.played > 0)
    .sort((a, b) => b.rank - a.rank || b.bestStreak - a.bestStreak)
    .slice(0, Math.max(1, Math.min(25, limit)));
  return rows;
}

/** Test hook: wipe the in-memory cache so a fresh DATA_DIR is re-read. */
export function _resetForTests() {
  loading = null;
  store.cache = null;
}
