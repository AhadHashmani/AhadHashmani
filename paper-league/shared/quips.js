/**
 * Death and elimination copy.
 *
 * Kept in one drawer so the screen, the controller and any future mode use the
 * same voice. These are deliberately short: they appear over a live race, not
 * in a results card.
 */
export const DEATH_QUIPS = [
  "You've been folded.",
  'Rest in Pieces.',
  'Skill issue? More like sheet issue.',
  'Your plans have been scrapped.',
  'Sent to the recycling bin.',
  "You couldn't handle the crease.",
  'Absolutely shredded.',
  'Folded under pressure.',
  'You had one sheet to live.',
  'Your career is paper thin.',
  "You've been permanently uncreased.",
  'Return to sender.',
  "You've been turned into homework.",
  'Reduced to confetti.',
  'Consider yourself stationery.',
];

/** A fresh quip, avoiding the same one twice in a row when possible. */
let lastIndex = -1;
export function deathQuip(random = Math.random) {
  if (DEATH_QUIPS.length < 2) return DEATH_QUIPS[0];
  let index = Math.floor(random() * DEATH_QUIPS.length);
  if (index === lastIndex) index = (index + 1 + Math.floor(random() * (DEATH_QUIPS.length - 1))) % DEATH_QUIPS.length;
  lastIndex = index;
  return DEATH_QUIPS[index];
}
