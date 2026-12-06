/**
 * Paper League achievements.
 *
 * One definition, used by the server to decide what is unlocked and by the
 * phone/locker to render the shelf. `progress` reads a career aggregate rather
 * than a live account, so adding a sport or a stat does not duplicate rules in
 * three places.
 *
 * Every counter here is lifetime. A few are deliberately long grinds; that is
 * what makes the golden stamp feel like a stamp.
 */
export const MAX_LEVEL = 30;
export const LEGENDARY_LEVEL = 5;
export const LEGENDARY_PALETTE = 5;
export const BASIC_AVATARS = 6;

const sum = (rows, key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
const max = (rows, key) => rows.reduce((best, row) => Math.max(best, Number(row[key]) || 0), 0);

/** Flatten the per-sport buckets into the numbers every achievement reads. */
export function careerFrom(acc = {}) {
  const rows = Object.values(acc.stats || {}).map((bucket) => bucket?.stats || {});
  const played = sum(rows, 'played');
  const wins = sum(rows, 'wins');
  const losses = sum(rows, 'losses');
  const level = Math.floor((Number(acc.xp) || 0) / 500) + 1;
  return {
    played,
    wins,
    losses,
    winRate: played ? Math.round((wins / played) * 100) : 0,
    bestStreak: max(rows, 'bestStreak'),
    level,
    maxLevel: MAX_LEVEL,
    coins: Math.max(0, Number(acc.coins) || 0),
    eliminations: sum(rows, 'eliminations'),
    bestMultiKill: max(rows, 'bestMultiKill'),
    waterFalls: sum(rows, 'waterFalls'),
    revives: sum(rows, 'revives'),
    bestDistance: sum(rows, 'distance'),
    seconds: sum(rows, 'seconds'),
    fastLosses: sum(rows, 'fastLosses'),
    holySheetWins: sum(rows, 'holySheetWins'),
    tutorials: sum(rows, 'tutorials'),
    basicAvatars: Object.keys(acc.avatarsSeen || {}).length,
    legendarySkins: acc.legendaryUnlocked ? 1 : 0,
  };
}

/**
 * The order here is the shelf order: first games, then silly, then the long
 * grinds, then the crown.
 */
export const ACHIEVEMENTS = [
  {
    id: 'first-fold',
    name: 'First Fold',
    desc: 'Complete your first game',
    icon: '▱',
    tier: 'bronze',
    target: 1,
    unit: 'game',
    progress: (c) => c.played,
  },
  {
    id: 'holy-sheet',
    name: 'Holy Sheet!',
    desc: 'Win with 1 HP remaining',
    icon: '✝',
    tier: 'gold',
    target: 1,
    unit: 'win',
    progress: (c) => c.holySheetWins,
  },
  {
    id: 'paper-chaser',
    name: 'Paper Chaser',
    desc: 'Collect 1,000 coins',
    icon: '◉',
    tier: 'silver',
    target: 1000,
    unit: 'coins',
    progress: (c) => c.coins,
  },
  {
    id: 'fold-blooded',
    name: 'Fold Blooded',
    desc: 'Eliminate 100 players',
    icon: '✂',
    tier: 'gold',
    target: 100,
    unit: 'eliminations',
    progress: (c) => c.eliminations,
  },
  {
    id: 'sheet-disturber',
    name: 'Certified Sheet Disturber',
    desc: 'Eliminate three players in five seconds',
    icon: '⚡',
    tier: 'gold',
    target: 1,
    unit: 'streak',
    progress: (c) => c.bestMultiKill >= 3 ? 1 : 0,
  },
  {
    id: 'water-you-doing',
    name: 'Water You Doing?',
    desc: 'Fall into water ten times',
    icon: '≈',
    tier: 'bronze',
    target: 10,
    unit: 'splashes',
    progress: (c) => c.waterFalls,
  },
  {
    id: 'fold-digger',
    name: 'Fold Digger',
    desc: 'Unlock a legendary skin',
    icon: '◆',
    tier: 'silver',
    target: 1,
    unit: 'skin',
    progress: (c) => c.legendarySkins,
  },
  {
    id: 'origami-mommy',
    name: 'Origami Mommy',
    desc: 'Revive 50 teammates',
    icon: '♺',
    tier: 'silver',
    target: 50,
    unit: 'revives',
    progress: (c) => c.revives,
  },
  {
    id: 'unfoldable',
    name: 'Unfoldable',
    desc: 'Win ten consecutive games',
    icon: '▤',
    tier: 'gold',
    target: 10,
    unit: 'wins',
    progress: (c) => c.bestStreak,
  },
  {
    id: 'paper-trail',
    name: 'Paper Trail',
    desc: 'Travel 100 km',
    icon: '➤',
    tier: 'silver',
    target: 100000,
    unit: 'metres',
    progress: (c) => c.bestDistance,
  },
  {
    id: 'office-supplies',
    name: 'Office Supplies',
    desc: 'Collect every basic avatar',
    icon: '▦',
    tier: 'bronze',
    target: BASIC_AVATARS,
    unit: 'avatars',
    progress: (c) => c.basicAvatars,
  },
  {
    id: 'touch-grass',
    name: 'Touch Grass, Not Paper',
    desc: 'Play for 100 hours',
    icon: '♧',
    tier: 'gold',
    target: 360000,
    unit: 'seconds',
    progress: (c) => c.seconds,
  },
  {
    id: 'academic-weapon',
    name: 'Academic Weapon',
    desc: 'Complete every tutorial',
    icon: '✎',
    tier: 'silver',
    target: 3,
    unit: 'tutorials',
    progress: (c) => c.tutorials,
  },
  {
    id: 'not-worth-the-paper',
    name: 'Not Worth the Paper',
    desc: 'Lose within five seconds',
    icon: '∅',
    tier: 'bronze',
    target: 1,
    unit: 'loss',
    progress: (c) => c.fastLosses,
  },
  {
    id: 'foldfather',
    name: 'The Foldfather',
    desc: 'Reach maximum level',
    icon: '♛',
    tier: 'gold',
    target: MAX_LEVEL,
    unit: 'levels',
    progress: (c) => c.level,
  },
];

/** Public shape: definitions without functions, plus live progress. */
export function achievementsFor(acc) {
  const career = careerFrom(acc);
  return ACHIEVEMENTS.map(({ progress, ...def }) => {
    const current = Math.max(0, Math.round(Number(progress(career)) || 0));
    return {
      ...def,
      current,
      progress: Math.min(current, def.target),
      unlocked: current >= def.target,
    };
  });
}

export function unlockedIds(acc) {
  return new Set(achievementsFor(acc).filter((a) => a.unlocked).map((a) => a.id));
}
