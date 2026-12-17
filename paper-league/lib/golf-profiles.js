/**
 * Paper League Golf — name-keyed local profiles.
 *
 * A player types a display name and plays; nothing else identifies them. The
 * profile key is `profileKey(name)` (case-, spacing- and accent-insensitive),
 * so "Ada", " ada " and "ÁDA" are the same shared local label on this
 * installation. Profiles hold equipped/owned looks, stats from authoritative
 * `golf:result` payloads, unlocked Promotions and a short round history.
 *
 * Results arrive from the big screen over the network, so every number is
 * clamped and every id is checked; names are only ever used for display.
 * Each result is applied once per player (`${matchId}:${key}`), so a repeated
 * delivery or a reconnect replay can never double-count.
 */
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanName, COSMETICS, LENGTHS, MAX_SEATS, PRESETS, ROUND_LENGTH, profileKey } from '../shared/golf-protocol.js';
import { emptyStats, evaluate, normalizeStats, PERK_IDS, promotionById, promotionView, upNext, levelInfo } from '../shared/golf-promotions.js';
import { JsonStore } from './store.js';

export const SCHEMA_VERSION = 2;
export const HISTORY_CAP = 30;
export const PROCESSED_CAP = 200;
export const PUBLIC_HISTORY = 10;

const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), 'data');
const defaultFile = () => process.env.GOLF_PROFILES_FILE || join(DATA_DIR, 'golf-profiles.json');
const fallback = () => ({ schemaVersion: SCHEMA_VERSION, profiles: {} });

let store = new JsonStore(defaultFile(), fallback());
let loading = null;

const STARTERS = PRESETS.filter((p) => p.starter).map((p) => p.id);
const PRESET_IDS = new Set(PRESETS.map((p) => p.id));
const COSMETIC_BY_ID = new Map(COSMETICS.map((c) => [c.id, c]));

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const int = (v, lo, hi, dflt = lo) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
};
const uniq = (list) => [...new Set(list)];
const strList = (v) => (Array.isArray(v) ? uniq(v.filter((x) => typeof x === 'string' && x)) : []);

/* ── profile shape and migration ──────────────────────────────────────────── */

function blankProfile(key, name, now = Date.now()) {
  return {
    key,
    name: name || key,
    createdAt: now,
    updatedAt: now,
    equipped: { preset: STARTERS[0], cosmetics: [] },
    owned: { presets: [...STARTERS], cosmetics: [] },
    stats: emptyStats(),
    xp: 0,
    currency: 0,
    rewardMatches: [],
    achievements: {},
    history: [],
    processed: [],
    orientationDone: false,
  };
}

/** Fill missing fields and repair types in place, keeping any unknown fields. */
function migrateProfile(p, key) {
  const now = Date.now();
  p.key = key;
  p.name = cleanName(p.name) || key;
  p.createdAt = Number.isFinite(Number(p.createdAt)) ? Number(p.createdAt) : now;
  p.updatedAt = Number.isFinite(Number(p.updatedAt)) ? Number(p.updatedAt) : p.createdAt;
  const owned = isObj(p.owned) ? p.owned : {};
  p.owned = { ...owned, presets: uniq([...STARTERS, ...strList(owned.presets)]), cosmetics: strList(owned.cosmetics) };
  const equipped = isObj(p.equipped) ? p.equipped : {};
  p.equipped = {
    ...equipped,
    preset: p.owned.presets.includes(equipped.preset) ? equipped.preset : STARTERS[0],
    cosmetics: strList(equipped.cosmetics).filter((id) => p.owned.cosmetics.includes(id)),
  };
  p.stats = normalizeStats(p.stats);
  p.xp = int(p.xp, 0, Number.MAX_SAFE_INTEGER);
  p.currency = int(p.currency, 0, Number.MAX_SAFE_INTEGER);
  p.rewardMatches = strList(p.rewardMatches);
  const ach = isObj(p.achievements) ? p.achievements : {};
  p.achievements = {};
  for (const [id, v] of Object.entries(ach)) {
    p.achievements[id] = isObj(v) ? { ...v, unlockedAt: Number(v.unlockedAt) || now } : { unlockedAt: now };
  }
  p.history = Array.isArray(p.history) ? p.history.filter(isObj).slice(-HISTORY_CAP) : [];
  p.processed = strList(p.processed).slice(-PROCESSED_CAP);
  p.orientationDone = p.orientationDone === true;
  // Rewards follow achievements: an older file that has an unlock but not its
  // item (or an item list that was hand-edited away) is repaired here.
  grantRewards(p, Object.keys(p.achievements));
  return p;
}

/** Bring any loaded file to the current shape. Never throws on odd input. */
function migrateData(data) {
  const out = isObj(data) ? data : {};
  const version = Number(out.schemaVersion);
  // A newer file keeps its version (we only add fields); older or missing is upgraded.
  out.schemaVersion = Number.isFinite(version) && version > SCHEMA_VERSION ? version : SCHEMA_VERSION;
  const source = out.profiles;
  const profiles = {};
  const entries = Array.isArray(source)
    ? source.map((p) => [isObj(p) ? (p.key ?? p.name) : null, p])
    : isObj(source) ? Object.entries(source) : [];
  for (const [rawKey, p] of entries) {
    if (!isObj(p)) continue;
    const key = profileKey(rawKey) || profileKey(p.key) || profileKey(p.name);
    if (!key || profiles[key]) continue;
    profiles[key] = migrateProfile(p, key);
  }
  out.profiles = profiles;
  return out;
}

async function loadStore() {
  try {
    return await store.load();
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    // An unreadable file is set aside (never deleted) and play continues.
    try { await rename(store.file, `${store.file}.corrupt-${Date.now()}`); } catch { /* already gone */ }
    store.cache = fallback();
    return store.cache;
  }
}

function db() {
  if (!loading) {
    loading = loadStore().then(async (data) => {
      const before = JSON.stringify(data);
      store.cache = migrateData(data);
      if (JSON.stringify(store.cache) !== before) await store.save();
      return store.cache;
    });
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/* ── rewards and promotions ──────────────────────────────────────────────── */

function grantRewards(profile, ids) {
  for (const id of ids) {
    const promo = promotionById(id);
    if (!promo?.reward.ids.length) continue;
    const bucket = promo.reward.kind === 'preset' ? 'presets' : 'cosmetics';
    profile.owned[bucket] = uniq([...profile.owned[bucket], ...promo.reward.ids]);
  }
}

/** Unlock every promotion now satisfied, once, and grant its reward. */
function settle(profile, now = Date.now()) {
  const fresh = evaluate(profile);
  for (const id of fresh) profile.achievements[id] = { unlockedAt: now };
  grantRewards(profile, fresh);
  return fresh;
}

/* ── public API ───────────────────────────────────────────────────────────── */

/** The safe subset the phone and display may see. */
export function publicProfile(profile) {
  if (!profile) return null;
  return {
    key: profile.key,
    name: profile.name,
    createdAt: profile.createdAt,
    orientationDone: Boolean(profile.orientationDone),
    progress: { ...levelInfo(profile.xp), xp: profile.xp, currency: profile.currency },
    equipped: { preset: profile.equipped.preset, cosmetics: [...profile.equipped.cosmetics] },
    owned: { presets: [...profile.owned.presets], cosmetics: [...profile.owned.cosmetics] },
    stats: structuredClone(profile.stats),
    achievements: structuredClone(profile.achievements),
    promotions: promotionView(profile),
    upNext: upNext(profile),
    history: structuredClone(profile.history.slice(-PUBLIC_HISTORY).reverse()),
  };
}

/** Find a profile by key (or by any name that maps to that key). */
export async function getProfile(keyOrName) {
  const key = profileKey(keyOrName);
  if (!key) return null;
  const data = await db();
  return data.profiles[key] || null;
}

/** Load the profile for a typed name, creating it on first use. */
export async function getOrCreate(rawName) {
  const name = cleanName(rawName);
  const key = profileKey(name);
  if (!key) throw httpError(400, 'Type a name between 1 and 16 characters.', 'bad-name');
  const data = await db();
  let profile = data.profiles[key];
  if (!profile) {
    profile = blankProfile(key, name);
    data.profiles[key] = profile;
  } else if (profile.name !== name) {
    profile.name = name;
    profile.updatedAt = Date.now();
  } else {
    return profile;
  }
  await store.save();
  return profile;
}

/** A purchase is idempotent by item ownership and persists with the wallet. */
export async function buyPreset(key, id) {
  const profile = await getProfile(key);
  const item = PRESETS.find((preset) => preset.id === id && preset.price);
  if (!profile || !item) return { ok: false, message: 'That look is unavailable.' };
  if (profile.owned.presets.includes(id)) return { ok: true, message: 'You already own this look.' };
  if (profile.currency < item.price) return { ok: false, message: 'Earn more Paper Bucks by finishing rounds.' };
  profile.currency -= item.price;
  profile.owned.presets.push(id);
  profile.updatedAt = Date.now();
  await store.save();
  return { ok: true, message: `${item.name} added to Dress Code.` };
}

/**
 * Change the equipped look. Only owned, known items may be worn; at most one
 * cosmetic per kind (emotes excepted, since those are a reaction set).
 * Returns `{ ok: true, profile }` or `{ ok: false, error, message }`.
 */
export async function equip(keyOrName, { preset, cosmetics } = {}) {
  const profile = await getProfile(keyOrName);
  if (!profile) return { ok: false, error: 'missing', message: 'No profile with that name yet.' };
  const next = { preset: profile.equipped.preset, cosmetics: [...profile.equipped.cosmetics] };
  if (preset !== undefined) {
    if (typeof preset !== 'string' || !PRESET_IDS.has(preset)) return { ok: false, error: 'unknown', message: 'That look does not exist.' };
    if (!profile.owned.presets.includes(preset)) return { ok: false, error: 'locked', message: 'That look is still locked. Earn its Promotion first.' };
    next.preset = preset;
  }
  if (cosmetics !== undefined) {
    if (!Array.isArray(cosmetics)) return { ok: false, error: 'unknown', message: 'Cosmetics must be a list.' };
    const byKind = new Map();
    const emotes = [];
    for (const id of cosmetics.slice(0, COSMETICS.length * 2)) {
      const item = typeof id === 'string' ? COSMETIC_BY_ID.get(id) : null;
      if (!item) return { ok: false, error: 'unknown', message: 'That item does not exist.' };
      if (!profile.owned.cosmetics.includes(id)) return { ok: false, error: 'locked', message: 'That item is still locked. Earn its Promotion first.' };
      if (item.kind === 'emote') { if (!emotes.includes(id)) emotes.push(id); } else byKind.set(item.kind, id);
    }
    next.cosmetics = [...byKind.values(), ...emotes];
  }
  profile.equipped = { ...profile.equipped, ...next };
  profile.updatedAt = Date.now();
  await store.save();
  return { ok: true, profile };
}

/** Mark the practice orientation done (idempotent). */
export async function completeOrientation(keyOrName) {
  const profile = await getProfile(keyOrName);
  if (!profile) return null;
  if (!profile.orientationDone) {
    profile.orientationDone = true;
    profile.updatedAt = Date.now();
  }
  const unlocked = settle(profile);
  await store.save();
  return { profile, unlocked };
}

/* ── results ─────────────────────────────────────────────────────────────── */

const MATCH_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** One ResultPlayer, bounded and typed. Returns null when it cannot be used. */
function cleanPlayer(raw, length) {
  if (!isObj(raw)) return null;
  const key = profileKey(raw.key) || profileKey(raw.name);
  if (!key) return null;
  const holes = (Array.isArray(raw.holes) ? raw.holes : []).slice(0, length).filter(isObj).map((h) => ({
    par: int(h.par, 1, 9, 3),
    strokes: int(h.strokes, 0, length === ROUND_LENGTH ? 10000 : 30, 0),
    penalties: int(h.penalties, 0, length === ROUND_LENGTH ? 10000 : 30, 0),
    pickedUp: h.pickedUp === true,
  }));
  const events = isObj(raw.events) ? raw.events : {};
  // Aces are cross-checked against the card when one is sent: a hole-in-one
  // is one stroke, no penalties, not picked up.
  const carded = holes.filter((h) => h.strokes === 1 && h.penalties === 0 && !h.pickedUp).length;
  const claimed = events.holeInOnes === undefined ? carded : int(events.holeInOnes, 0, length, 0);
  const holeInOnes = holes.length ? Math.min(claimed, carded) : claimed;
  const elevator = events.elevatorFinish === true ? 1 : int(events.elevatorFinish === false ? 0 : events.elevatorFinish, 0, length, 0);
  const perks = uniq((Array.isArray(events.perks) ? events.perks : []).filter((id) => PERK_IDS.includes(id)));
  return {
    key,
    name: cleanName(raw.name),
    total: int(raw.total, 0, length === ROUND_LENGTH ? 100000 : 999, 0),
    relative: int(raw.relative, -99, length === ROUND_LENGTH ? 100000 : 999, 0),
    place: int(raw.place, 1, MAX_SEATS, MAX_SEATS),
    tied: raw.tied === true,
    dnf: raw.dnf === true,
    holes,
    holeInOnes,
    elevatorFinish: elevator,
    mugContact: events.mugContact === true,
    managerContact: events.managerContact === true,
    bonked: events.bonked === true,
    perks,
  };
}

function better(a, b) {
  if (!b) return true;
  return a.relative < b.relative || (a.relative === b.relative && a.total < b.total);
}

/** Apply one completed, non-DNF round to stats. */
function applyRound(stats, p, length, opponents) {
  stats.roundsCompleted[length] += 1;
  stats.roundsCompleted.total += 1;
  stats.strokes += p.total;
  if (p.relative < 0) stats.underParRounds += 1;
  else if (p.relative === 0) stats.atParRounds += 1;
  const best = { total: p.total, relative: p.relative };
  if (better(best, stats.bestByLength[length])) stats.bestByLength[length] = best;
  stats.holeInOnes += p.holeInOnes;
  stats.elevatorFinishes += p.elevatorFinish;
  for (const id of p.perks) stats.perksClaimed[id] += 1;
  // A solo round has nobody to beat: it is neither a win nor a loss.
  if (opponents > 0) {
    if (p.place === 1 && !p.tied) stats.wins += 1;
    else if (p.place === 1 && p.tied) stats.ties += 1;
    else stats.losses += 1;
  }
}

/**
 * Apply an authoritative `golf:result`. Returns `{ [key]: { profile, unlocked, duplicate? } }`
 * for every player it could identify (an empty object for an unusable payload).
 * Only `completed: true` results credit stats; abandoned rounds and DNF players
 * get a history line and nothing else.
 */
export async function recordResult(result) {
  if (!isObj(result)) return {};
  const matchId = typeof result.matchId === 'string' ? result.matchId : String(result.matchId ?? '');
  if (!MATCH_ID_RE.test(matchId)) return {};
  const length = Number(result.length);
  if (!LENGTHS.includes(length)) return {};
  const completed = result.completed === true;

  const seen = new Set();
  const players = [];
  for (const raw of (Array.isArray(result.players) ? result.players : []).slice(0, MAX_SEATS)) {
    const p = cleanPlayer(raw, length);
    if (!p || seen.has(p.key)) continue;
    seen.add(p.key);
    players.push(p);
  }
  if (!players.length) return {};

  const data = await db();
  const now = Date.now();
  const out = {};
  let changed = false;
  for (const p of players) {
    let profile = data.profiles[p.key];
    if (!profile) {
      profile = blankProfile(p.key, p.name && profileKey(p.name) === p.key ? p.name : p.key, now);
      data.profiles[p.key] = profile;
    }
    const doneId = `${matchId}:${p.key}`;
    const abandonedId = `${doneId}:abandoned`;
    if (profile.rewardMatches.includes(matchId) || profile.processed.includes(doneId) || (!completed && profile.processed.includes(abandonedId))) {
      out[p.key] = { profile, unlocked: [], duplicate: true };
      continue;
    }
    if (p.name && profileKey(p.name) === p.key) profile.name = p.name;

    const completeCard = length !== ROUND_LENGTH || (
      p.holes.length === length && p.holes.every((hole) => hole.strokes > 0 && !hole.pickedUp)
      && p.total === p.holes.reduce((sum, hole) => sum + hole.strokes + hole.penalties, 0)
    );
    const credited = completed && !p.dnf && completeCard;
    const liveGolfers = int(result.rosterSize, players.length, MAX_SEATS, players.length);
    if (credited) applyRound(profile.stats, p, length, liveGolfers - 1);
    const earnsReward = credited && length === ROUND_LENGTH && liveGolfers >= 2;
    const won = p.place === 1 && !p.tied && int(result.finishedCount, 1, liveGolfers, players.filter((player) => !player.dnf).length) > 1;
    const reward = earnsReward ? { xp: won ? 275 : 250, currency: won ? 55 : 50 } : null;
    if (reward) {
      profile.rewardMatches.push(matchId);
      profile.xp += reward.xp;
      profile.currency += reward.currency;
      profile.stats.realStrokes += p.holes.reduce((sum, hole) => sum + hole.strokes, 0);
      if (p.mugContact) profile.stats.mugContacts++;
      if (p.managerContact) profile.stats.managerContacts++;
      if (p.bonked) profile.stats.bonkedRounds++;
      if (won && result.winningMargin === 1) profile.stats.oneStrokeWins++;
      if (liveGolfers === 8 && result.finishedCount === 8) profile.stats.eightPlayerRounds++;
    }

    // A completed result replaces an earlier abandoned line for the same match.
    profile.history = profile.history.filter((h) => !(h.matchId === matchId && h.abandoned));
    profile.history.push({
      matchId,
      at: now,
      length,
      total: p.total,
      relative: p.relative,
      place: p.place,
      tied: p.tied,
      dnf: p.dnf,
      ...(completed ? {} : { abandoned: true }),
      holes: p.holes,
      holeInOnes: credited ? p.holeInOnes : 0,
      elevatorFinish: credited ? p.elevatorFinish > 0 : false,
      perks: credited ? p.perks : [],
      ...(reward ? { reward } : {}),
    });
    profile.history = profile.history.slice(-HISTORY_CAP);
    profile.processed = [...profile.processed, completed ? doneId : abandonedId].slice(-PROCESSED_CAP);
    profile.updatedAt = now;

    const unlocked = settle(profile, now);
    out[p.key] = { profile, unlocked };
    changed = true;
  }
  if (changed) await store.save();
  return out;
}

/** Test hook: point at a (temp) file and drop the in-memory cache. */
export function _resetForTests({ file } = {}) {
  store = new JsonStore(file || defaultFile(), fallback());
  loading = null;
}
