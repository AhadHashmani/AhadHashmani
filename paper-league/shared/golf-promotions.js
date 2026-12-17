/**
 * Paper League Golf — Promotions.
 *
 * The unlock table for name-keyed golf profiles. Pure data and pure functions
 * (no Node or DOM APIs): the server grants rewards with it, and the phone page
 * and the big screen import it to draw progress cards.
 *
 * A promotion's `progress(stats, profile)` returns `{ value, target }`; it is
 * done when value >= target. Promotion ids are stable: they are stored on
 * profiles as `achievements[id] = { unlockedAt }`, so never rename one.
 */
import { COSMETICS, LENGTHS, PRESETS } from './golf-protocol.js';

/** Office Perks a player can claim during a round. */
export const PERKS = [
  { id: 'double-overtime', name: 'Overtime' },
  { id: 'paper-jam', name: 'Big Promotion' },
  { id: 'everything-is-fine', name: 'Everything Is Fine' },
];
export const PERK_IDS = PERKS.map((p) => p.id);

export const CATEGORIES = ['Getting started', 'Rounds', 'Skill', 'Office'];

/* ── stats ────────────────────────────────────────────────────────────────── */

const count = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);

/** A blank stats block for a new profile. */
export function emptyStats() {
  return {
    roundsCompleted: { 3: 0, 9: 0, 18: 0, total: 0 },
    wins: 0,
    ties: 0,
    losses: 0,
    bestByLength: { 3: null, 9: null, 18: null },
    holeInOnes: 0,
    elevatorFinishes: 0,
    perksClaimed: Object.fromEntries(PERK_IDS.map((id) => [id, 0])),
    strokes: 0,
    underParRounds: 0,
    atParRounds: 0,
    realStrokes: 0,
    mugContacts: 0,
    managerContacts: 0,
    bonkedRounds: 0,
    oneStrokeWins: 0,
    eightPlayerRounds: 0,
  };
}

/**
 * Fill any missing or malformed stats fields (older files, hand-edited files)
 * without dropping fields this version does not know about.
 */
export function normalizeStats(raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = { ...s };
  const rc = s.roundsCompleted && typeof s.roundsCompleted === 'object' ? s.roundsCompleted : {};
  out.roundsCompleted = { ...rc };
  for (const len of LENGTHS) out.roundsCompleted[len] = count(rc[len]);
  out.roundsCompleted.total = Math.max(count(rc.total), LENGTHS.reduce((n, len) => n + out.roundsCompleted[len], 0));
  for (const k of ['wins', 'ties', 'losses', 'holeInOnes', 'elevatorFinishes', 'strokes', 'underParRounds', 'atParRounds', 'realStrokes', 'mugContacts', 'managerContacts', 'bonkedRounds', 'oneStrokeWins', 'eightPlayerRounds']) {
    out[k] = count(s[k]);
  }
  const best = s.bestByLength && typeof s.bestByLength === 'object' ? s.bestByLength : {};
  out.bestByLength = { ...best };
  for (const len of LENGTHS) {
    const b = best[len];
    out.bestByLength[len] = b && Number.isFinite(Number(b.total)) && Number.isFinite(Number(b.relative))
      ? { total: Number(b.total), relative: Number(b.relative) }
      : null;
  }
  const perks = s.perksClaimed && typeof s.perksClaimed === 'object' ? s.perksClaimed : {};
  out.perksClaimed = { ...perks };
  for (const id of PERK_IDS) out.perksClaimed[id] = count(perks[id]);
  return out;
}

/* ── the table ────────────────────────────────────────────────────────────── */

const rounds = (s) => count(s?.roundsCompleted?.total);
const parOrBetterLong = (s) => [9, 18].some((len) => {
  const b = s?.bestByLength?.[len];
  return b && Number.isFinite(Number(b.relative)) && Number(b.relative) <= 0;
});
const perkKinds = (s) => PERK_IDS.filter((id) => count(s?.perksClaimed?.[id]) > 0).length;

/**
 * `steady`: progress the player controls by simply playing. When two
 * unfinished promotions are equally close, a steady one is suggested first, so
 * "Up next" never nags a new player about a hole-in-one.
 */
export const PROMOTIONS = [
  {
    id: 'orientation-complete',
    name: 'Orientation Complete',
    category: 'Getting started',
    criteria: 'Finish the practice orientation once.',
    reward: { kind: 'cosmetic', ids: ['nameplate-new-hire'] },
    steady: true,
    progress: (_s, profile) => ({ value: profile?.orientationDone ? 1 : 0, target: 1 }),
  },
  {
    id: 'filed-and-finished',
    name: 'Filed and Finished',
    category: 'Getting started',
    criteria: 'Complete one scored round of any length.',
    reward: { kind: 'preset', ids: ['sticky-note-pup'] },
    steady: true,
    progress: (s) => ({ value: rounds(s), target: 1 }),
  },
  {
    id: 'paper-tiger',
    name: 'Paper Tiger',
    category: 'Rounds',
    criteria: 'Complete three scored rounds.',
    reward: { kind: 'preset', ids: ['paper-tiger'] },
    steady: true,
    progress: (s) => ({ value: rounds(s), target: 3 }),
  },
  {
    id: 'temp-to-perm',
    name: 'Temp to Perm',
    category: 'Rounds',
    criteria: 'Complete five scored rounds.',
    reward: { kind: 'preset', ids: ['fox-temp'] },
    steady: true,
    progress: (s) => ({ value: rounds(s), target: 5 }),
  },
  {
    id: 'corner-office',
    name: 'Corner Office',
    category: 'Rounds',
    criteria: 'Complete ten scored rounds.',
    reward: { kind: 'preset', ids: ['crane-ceo'] },
    steady: true,
    progress: (s) => ({ value: rounds(s), target: 10 }),
  },
  {
    id: 'moving-up',
    name: 'Moving Up',
    category: 'Office',
    criteria: 'Hole out in the elevator during a scored round.',
    reward: { kind: 'cosmetic', ids: ['badge-elevator', 'reaction-ding'] },
    steady: false,
    progress: (s) => ({ value: count(s?.elevatorFinishes), target: 1 }),
  },
  {
    id: 'turn-it-off-and-on',
    name: 'Turned It Off and On Again',
    category: 'Office',
    criteria: 'Hole out in the elevator three times across scored rounds.',
    reward: { kind: 'preset', ids: ['frog-it'] },
    steady: false,
    progress: (s) => ({ value: count(s?.elevatorFinishes), target: 3 }),
  },
  {
    id: 'perk-collector',
    name: 'Perk Collector',
    category: 'Office',
    criteria: 'Claim all three Office Perks (Overtime, Big Promotion, Everything Is Fine) across scored rounds.',
    reward: { kind: 'cosmetic', ids: ['stamp-approved'] },
    steady: true,
    progress: (s) => ({ value: perkKinds(s), target: PERK_IDS.length }),
  },
  {
    id: 'hole-lotta-trouble',
    name: 'Hole Lotta Trouble',
    category: 'Skill',
    criteria: 'Make a hole-in-one on a scored hole.',
    reward: { kind: 'cosmetic', ids: ['club-gold-paperclip'] },
    steady: false,
    progress: (s) => ({ value: count(s?.holeInOnes), target: 1 }),
  },
  {
    id: 'employee-of-the-month',
    name: 'Employee of the Month',
    category: 'Skill',
    criteria: 'Finish a 9- or 18-hole round at par or better.',
    reward: { kind: 'preset', ids: ['executive-fold'] },
    steady: false,
    progress: (s) => ({ value: parOrBetterLong(s) ? 1 : 0, target: 1 }),
  },
  ...[
    ['bonk', 'Bonk!', "Get hit by another golfer’s ball during a completed round.", (s) => ({ value: s.bonkedRounds, target: 1 })],
    ['grounds-for-termination', 'Grounds for Termination', 'Bump the broken mug during a completed round.', (s) => ({ value: s.mugContacts, target: 1 })],
    ['meeting-with-management', 'Meeting With Management', 'Have a shot accidentally meet the Office Manager during a completed round.', (s) => ({ value: s.managerContacts, target: 1 })],
    ['corporate-climber', 'Corporate Climber', 'Finish the nine-hole course.', (s) => ({ value: s.roundsCompleted[9], target: 1 })],
    ['paper-cut', 'Paper Cut', 'Win by one stroke.', (s) => ({ value: s.oneStrokeWins, target: 1 })],
    ['serial-stapler', 'Serial Stapler', 'Record 100 strokes in completed nine-hole matches.', (s) => ({ value: s.realStrokes, target: 100 })],
    ['meeting-survivor', 'Meeting Survivor', 'Complete a round in which all eight golfers finish.', (s) => ({ value: s.eightPlayerRounds, target: 1 })],
    ['everything-is-fine', 'Everything Is Fine', 'Collect Everything Is Fine in a completed round.', (s) => ({ value: s.perksClaimed['everything-is-fine'], target: 1 })],
  ].map(([id, name, criteria, progress]) => ({
    id, name, criteria, progress, category: 'Rounds', reward: { kind: 'badge', ids: [] }, steady: true,
  })),
  {
    id: 'fast-track',
    name: 'Fast Track',
    category: 'Skill',
    criteria: 'Win two scored rounds outright against at least one other player.',
    reward: { kind: 'preset', ids: ['rabbit-intern'] },
    steady: false,
    progress: (s) => ({ value: count(s?.wins), target: 2 }),
  },
];

export const levelThreshold = (level) => 100 * (level - 1) + 25 * (level - 1) * (level - 2) / 2;

export function levelInfo(xp) {
  let level = 1;
  while (level < 50 && count(xp) >= levelThreshold(level + 1)) level++;
  const ranks = [[1, 'Intern'], [3, 'Junior Folder'], [5, 'Paper Associate'], [8, 'Senior Folder'],
    [10, 'Assistant to the Manager'], [15, 'Middle Management'], [20, 'Director of Paperwork'],
    [30, 'Chief Paper Officer'], [50, 'CEO of Paper League']];
  return { level, rank: ranks.findLast(([minimum]) => level >= minimum)[1], next: level === 50 ? null : levelThreshold(level + 1) };
}

export function promotionById(id) {
  return PROMOTIONS.find((p) => p.id === id) || null;
}

/** Display names for a reward's ids (presets and cosmetics). */
export function rewardNames(reward) {
  const list = reward?.kind === 'preset' ? PRESETS : COSMETICS;
  return (reward?.ids || []).map((id) => list.find((x) => x.id === id)?.name || id);
}

function progressOf(promo, profile) {
  const stats = normalizeStats(profile?.stats);
  let value = 0;
  let target = 1;
  try {
    const p = promo.progress(stats, profile || {}) || {};
    target = Math.max(1, count(p.target) || 1);
    value = Math.min(target, count(p.value));
  } catch {
    /* a malformed profile reads as zero progress, never a crash */
  }
  return { value, target };
}

/** Ids of promotions whose condition is met now but which are not yet unlocked. */
export function evaluate(profile) {
  const have = profile?.achievements && typeof profile.achievements === 'object' ? profile.achievements : {};
  return PROMOTIONS
    .filter((promo) => !have[promo.id])
    .filter((promo) => {
      const { value, target } = progressOf(promo, profile);
      return value >= target;
    })
    .map((promo) => promo.id);
}

/**
 * Every promotion with its progress. Order: unfinished first, nearest to done
 * first (fraction complete, then steady before luck, then table order); then
 * finished ones, most recently unlocked first. `upNext` is the first row.
 */
export function promotionView(profile) {
  const have = profile?.achievements && typeof profile.achievements === 'object' ? profile.achievements : {};
  const rows = PROMOTIONS.map((promo, order) => {
    const { value, target } = progressOf(promo, profile);
    const unlockedAt = have[promo.id] ? (Number(have[promo.id].unlockedAt) || null) : null;
    const done = Boolean(have[promo.id]) || value >= target;
    return {
      id: promo.id,
      name: promo.name,
      category: promo.category,
      criteria: promo.criteria,
      value: done ? target : value,
      target,
      done,
      unlockedAt,
      reward: { kind: promo.reward.kind, ids: [...promo.reward.ids] },
      rewardNames: rewardNames(promo.reward),
      steady: Boolean(promo.steady),
      _order: order,
    };
  });
  rows.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!a.done) {
      const ra = a.value / a.target;
      const rb = b.value / b.target;
      if (ra !== rb) return rb - ra;
      if (a.steady !== b.steady) return a.steady ? -1 : 1;
      return a._order - b._order;
    }
    return (b.unlockedAt || 0) - (a.unlockedAt || 0) || a._order - b._order;
  });
  return rows.map(({ _order, ...row }) => row);
}

/** The single promotion to suggest next, or null when everything is done. */
export function upNext(profile) {
  return promotionView(profile).find((row) => !row.done) || null;
}
