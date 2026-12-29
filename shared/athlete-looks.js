/**
 * The Paper League athlete catalogue.
 *
 * Six animals, one folded-cardstock body. A look only replaces printed paper
 * panels — the head fold, ear/crest shape, jersey cut and chest emblem — so the
 * whole league shares one rig, one set of clips and the same hand attachments.
 * Colour comes from the player's palette, not from the look.
 *
 * No DOM here: the locker, the phone picker and the server read this list.
 */

export const ATHLETE_LOOKS = [
  {
    id: 'crane',
    label: 'Crane',
    blurb: 'Long reach. Quiet release.',
    palette: 0,
    number: 7,
    head: 'crest',
    neck: 0.15,
    ears: 'none',
    back: 'crest',
    jersey: 'stripe',
    emblem: 'star',
    beak: 'long',
    foot: 'long',
  },
  {
    id: 'fox',
    label: 'Fox',
    blurb: 'Sharp cut. First step.',
    palette: 3,
    number: 3,
    head: 'wedge',
    neck: 0.08,
    ears: 'pointed',
    back: 'brush',
    jersey: 'sash',
    emblem: 'bolt',
    beak: 'muzzle',
    foot: 'paw',
  },
  {
    id: 'frog',
    label: 'Frog',
    blurb: 'Low centre. Heavy landing.',
    palette: 2,
    number: 11,
    head: 'wide',
    neck: 0.025,
    ears: 'eyes',
    back: 'smooth',
    jersey: 'panel',
    emblem: 'leaf',
    beak: 'wide',
    foot: 'web',
  },
  {
    id: 'rabbit',
    label: 'Rabbit',
    blurb: 'Tall ears. Faster gather.',
    palette: 1,
    number: 24,
    head: 'round',
    neck: 0.06,
    ears: 'long',
    back: 'tuft',
    jersey: 'stripe',
    emblem: 'moon',
    beak: 'split',
    foot: 'hop',
  },
  {
    id: 'moth',
    label: 'Moth',
    blurb: 'Wide wings. Soft touch.',
    palette: 4,
    number: 0,
    head: 'round',
    neck: 0.06,
    ears: 'antennae',
    back: 'wings',
    jersey: 'sash',
    emblem: 'ring',
    beak: 'proboscis',
    foot: 'soft',
  },
  {
    id: 'tortoise',
    label: 'Tortoise',
    blurb: 'Shell high. Never rushed.',
    palette: 5,
    number: 33,
    head: 'square',
    neck: 0.09,
    ears: 'none',
    back: 'shell',
    jersey: 'panel',
    emblem: 'diamond',
    beak: 'beak',
    foot: 'block',
  },
];

/** The printed shirt name: the handle chosen at sign-in, not the species. */
export function shirtName(value, fallback = 'PAPER') {
  const clean = String(value ?? '')
    .replace(/[^a-z0-9_ ]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return (clean || String(fallback).toUpperCase()).slice(0, 16);
}

const PLACEHOLDER_NAME = /^(rookie|you|player\s*\d+)$/i;

/** True when the stored avatar name is only a signup/lobby placeholder. */
export function isPlaceholderName(value) {
  const raw = String(value ?? '').trim();
  return !raw || PLACEHOLDER_NAME.test(raw);
}

/** The name printed on the shirt: an explicit shirt name, else the handle. */
export function printedName(avatar = {}, fallback = 'PAPER') {
  const raw = String(avatar.name ?? '').trim();
  const source = isPlaceholderName(raw) ? (avatar.handle || fallback) : raw;
  return shirtName(source, fallback);
}

// The same locker key resolves to the same rig in every 3D sport.
export const FRIEND_SLUGS = Object.freeze({
  crane: 'stilts-the-crane', fox: 'pip-the-fox', frog: 'leap-the-frog',
  rabbit: 'hops-the-rabbit', moth: 'luma-the-moth', tortoise: 'moss-the-tortoise',
});

export const LOOK_IDS = ATHLETE_LOOKS.map((look) => look.id);
export const HEAD_SHAPES = ['crest', 'wedge', 'wide', 'round', 'square'];
export const HEAD_FOLDS = ['crest', 'brush', 'smooth', 'tuft', 'wings', 'shell'];
export const JERSEY_CUTS = ['stripe', 'sash', 'panel'];
export const EMBLEMS = ['star', 'moon', 'leaf', 'bolt', 'ring', 'diamond'];
export const BASIC_AVATARS = ATHLETE_LOOKS.length;

export function lookById(id) {
  return ATHLETE_LOOKS.find((look) => look.id === id) || null;
}

/** Older accounts store a species; the six species are now the six looks. */
export function resolveLook(avatar = {}) {
  return lookById(avatar.look) || lookById(avatar.species) || ATHLETE_LOOKS[0];
}

/** A look plus the player's own colour, number and shirt name. */
export function lookCard(avatar = {}) {
  const look = resolveLook(avatar);
  return {
    ...look,
    palette: Number.isInteger(avatar.palette) ? avatar.palette : look.palette,
    number: Number.isInteger(avatar.number) ? avatar.number : look.number,
    name: printedName(avatar, look.label),
    hand: avatar.hand === 'left' ? 'left' : 'right',
  };
}
