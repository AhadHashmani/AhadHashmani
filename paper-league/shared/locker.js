/**
 * The Locker: what a player can wear and fly, and how each piece unlocks.
 *
 * Pure data and rules, shared by the server (which refuses a locked piece),
 * the phone (which shows equipped, locked and how to unlock) and the TV
 * (which paints the pilot, plane, boat and trail). Everything here is
 * cosmetic: no piece changes speed, handling or damage.
 *
 * The pilot itself (look, colour, number, hand, shirt name) stays in the
 * existing avatar fields; the kit adds the craft, the trail and a golf outfit.
 */
import { careerFrom } from './achievements.js';

const raceStats = (acc) => acc?.stats?.race?.stats || {};

/** `unlock` is null for starter pieces; otherwise a rule and the line the phone shows. */
export const CRAFT_COLORS = [
  { id: 'ember', label: 'Ember', hex: '#e4572e', unlock: null },
  { id: 'lake', label: 'Lake', hex: '#2f7fd8', unlock: null },
  { id: 'marigold', label: 'Marigold', hex: '#f2b134', unlock: null },
  { id: 'fern', label: 'Fern', hex: '#3aa676', unlock: null },
  { id: 'violet', label: 'Violet', hex: '#9b5de5', unlock: null },
  { id: 'blush', label: 'Blush', hex: '#ef6f9a', unlock: null },
  { id: 'lagoon', label: 'Lagoon', hex: '#17a2b8', unlock: null },
  { id: 'kraft', label: 'Kraft', hex: '#b98a52', unlock: null },
  { id: 'midnight', label: 'Midnight', hex: '#2e3360', unlock: { text: 'Reach level 3', test: (c) => c.level >= 3 } },
  { id: 'gold', label: 'Gold leaf', hex: '#d4a72c', unlock: { text: 'Finish on a race podium', test: (c, acc) => (raceStats(acc).podiums || 0) >= 1 } },
  { id: 'slate', label: 'Slate', hex: '#5b6770', unlock: { text: 'Play 10 games', test: (c) => c.played >= 10 } },
];

export const STICKERS = [
  { id: 'none', label: 'Plain', unlock: null },
  { id: 'star', label: 'Star', unlock: null },
  { id: 'bolt', label: 'Bolt', unlock: null },
  { id: 'heart', label: 'Heart', unlock: null },
  { id: 'eye', label: 'Big eye', unlock: { text: 'Play 3 races', test: (c, acc) => (raceStats(acc).played || 0) >= 3 } },
  { id: 'crown', label: 'Crown', unlock: { text: 'Win a race', test: (c, acc) => (raceStats(acc).wins || 0) >= 1 } },
  { id: 'duck', label: 'Duck', unlock: { text: 'Reach level 2', test: (c) => c.level >= 2 } },
];

export const TRAILS = [
  { id: 'paper', label: 'Paper ribbon', unlock: null },
  { id: 'ink', label: 'Ink line', unlock: null },
  { id: 'confetti', label: 'Confetti', unlock: { text: 'Reach level 2', test: (c) => c.level >= 2 } },
  { id: 'rainbow', label: 'Rainbow', unlock: { text: 'Win any 3 games', test: (c) => c.wins >= 3 } },
  { id: 'gold', label: 'Gold foil', unlock: { text: 'Win a race', test: (c, acc) => (raceStats(acc).wins || 0) >= 1 } },
];

/** Golf has its own outfit; the pilot's face, hair and build stay the same. */
export const GOLF_OUTFITS = [
  { id: 'polo', label: 'Ruled polo', pattern: 'ruled', accessory: null, color: '#3e7cb1', accent: '#fbf8ef', unlock: null },
  { id: 'grid', label: 'Graph-paper knit', pattern: 'grid', accessory: null, color: '#3aa676', accent: '#fbf8ef', unlock: null },
  { id: 'tie', label: 'Office tie', pattern: 'ruled', accessory: 'tie', color: '#d84a3a', accent: '#2a2b3d', unlock: null },
  { id: 'argyle', label: 'Argyle card', pattern: 'grid', accessory: 'tie', color: '#9b5de5', accent: '#ffc94d', unlock: { text: 'Play 2 golf rounds', test: (c, acc) => (acc?.stats?.golf?.stats?.golfRounds || 0) >= 2 } },
];

export const DEFAULT_KIT = Object.freeze({
  plane: Object.freeze({ color: 'ember', sticker: 'star' }),
  boat: Object.freeze({ color: 'lake', sticker: 'none' }),
  trail: 'paper',
  golf: 'polo',
});

const byId = (list, id) => list.find((x) => x.id === id) || null;

/** A clean kit from anything a client sends: unknown pieces fall back to the defaults. */
export function normalizeKit(input = {}) {
  const k = input && typeof input === 'object' ? input : {};
  const part = (side) => ({
    color: byId(CRAFT_COLORS, k[side]?.color)?.id || DEFAULT_KIT[side].color,
    sticker: byId(STICKERS, k[side]?.sticker)?.id || DEFAULT_KIT[side].sticker,
  });
  return {
    plane: part('plane'),
    boat: part('boat'),
    trail: byId(TRAILS, k.trail)?.id || DEFAULT_KIT.trail,
    golf: byId(GOLF_OUTFITS, k.golf)?.id || DEFAULT_KIT.golf,
  };
}

/** Is this piece unlocked for this account? Starter pieces always are. */
export function isUnlocked(piece, acc) {
  if (!piece?.unlock) return true;
  try {
    return Boolean(piece.unlock.test(careerFrom(acc || {}), acc || {}));
  } catch {
    return false;
  }
}

/** The first locked piece a kit uses, if any (the server refuses that kit). */
export function lockedIn(kit, acc) {
  const k = normalizeKit(kit);
  const pieces = [
    byId(CRAFT_COLORS, k.plane.color), byId(STICKERS, k.plane.sticker),
    byId(CRAFT_COLORS, k.boat.color), byId(STICKERS, k.boat.sticker),
    byId(TRAILS, k.trail), byId(GOLF_OUTFITS, k.golf),
  ];
  return pieces.find((p) => p && !isUnlocked(p, acc)) || null;
}

/** The phone's shelf: every piece with whether it is unlocked and how to get it. */
export function lockerShelf(acc) {
  const mark = (list) => list.map(({ unlock, ...rest }) => ({ ...rest, unlocked: isUnlocked({ unlock }, acc), how: unlock?.text || null }));
  return { colors: mark(CRAFT_COLORS), stickers: mark(STICKERS), trails: mark(TRAILS), golf: mark(GOLF_OUTFITS) };
}

export const colorHex = (id) => (byId(CRAFT_COLORS, id) || CRAFT_COLORS[0]).hex;
export const golfOutfit = (id) => byId(GOLF_OUTFITS, id) || GOLF_OUTFITS[0];
