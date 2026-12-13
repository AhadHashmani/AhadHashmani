// Tennis characters: each paper animal plays differently and has one ability, fired from the phone's
// ABILITY button (or E on a keyboard). Stats scale the player's running, reach and hitting; abilities are
// short boosts that recharge over the rally. Arcade play only — the regulation game has no characters.

export type CharId = 'fox' | 'bear' | 'frog' | 'rabbit' | 'penguin';
export type AbilityId = 'dash' | 'power' | 'hop' | 'pinpoint' | 'freeze';

export interface CharDef {
  id: CharId;
  name: string;
  /** the Blender friend GLB (public/assets/blender/foldverse/<slug>.glb) */
  slug: string;
  /** one line for the pick screen */
  blurb: string;
  /** running top speed and acceleration multipliers */
  speed: number;
  accel: number;
  /** ball speed off the racket */
  power: number;
  /** how far to the side the racket reaches (1 = standard) */
  reach: number;
  /** highest ball (m) the player can take without the ability */
  high: number;
  /** stamina drain multiplier (lower lasts longer) */
  drain: number;
  /** model scale on court */
  size: number;
  ability: { id: AbilityId; name: string; blurb: string; color: string; seconds: number };
  /** pick-screen bars, 1..5 */
  bars: { speed: number; power: number; reach: number };
}

export const CHARACTERS: CharDef[] = [
  {
    id: 'fox',
    name: 'Pip the Fox',
    slug: 'pip-the-fox',
    blurb: 'Quick on the feet, all-round game',
    speed: 1.15,
    accel: 1.15,
    power: 0.97,
    reach: 1,
    high: 3.0,
    drain: 1,
    size: 0.92,
    ability: { id: 'dash', name: 'Dash', blurb: 'A burst of speed to run anything down', color: '#ff8a4c', seconds: 3.2 },
    bars: { speed: 5, power: 3, reach: 3 },
  },
  {
    id: 'bear',
    name: 'Bruno the Bear',
    slug: 'bruno-the-bear',
    blurb: 'Huge hitter, slow to get going — short balls are a stretch',
    speed: 0.8,
    accel: 0.7,
    power: 1.28,
    reach: 1.12,
    high: 3.15,
    drain: 1.2,
    size: 1.15,
    ability: { id: 'power', name: 'Power Shot', blurb: 'The next hit is a rocket', color: '#e4572e', seconds: 6 },
    bars: { speed: 1, power: 5, reach: 4 },
  },
  {
    id: 'frog',
    name: 'Leap the Frog',
    slug: 'leap-the-frog',
    blurb: 'Springy legs, takes balls out of the air',
    speed: 0.97,
    accel: 1.05,
    power: 0.95,
    reach: 1.05,
    high: 3.6,
    drain: 1,
    size: 0.9,
    ability: { id: 'hop', name: 'Super Hop', blurb: 'Leaps sky-high to volley before the bounce', color: '#5cc96a', seconds: 3.5 },
    bars: { speed: 3, power: 3, reach: 5 },
  },
  {
    id: 'rabbit',
    name: 'Hops the Rabbit',
    slug: 'hops-the-rabbit',
    blurb: 'Quick and precise — puts it on the line',
    speed: 1.08,
    accel: 1.1,
    power: 1,
    reach: 0.98,
    high: 3.1,
    drain: 0.95,
    size: 0.92,
    ability: { id: 'pinpoint', name: 'Pinpoint', blurb: 'The next shot curls into the far corner', color: '#ff8fa3', seconds: 6 },
    bars: { speed: 4, power: 3, reach: 3 },
  },
  {
    id: 'penguin',
    name: 'Waddles the Penguin',
    slug: 'waddles-the-penguin',
    blurb: 'Steady, never tires',
    speed: 0.95,
    accel: 0.95,
    power: 1.06,
    reach: 1.02,
    high: 3.0,
    drain: 0.6,
    size: 0.95,
    ability: { id: 'freeze', name: 'Freeze', blurb: 'Ices the other side in place for a moment', color: '#7fc8ff', seconds: 1.7 },
    bars: { speed: 3, power: 4, reach: 3 },
  },
];

export const charDef = (id: string | undefined): CharDef => CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];

/** seconds of play an ability takes to recharge */
export const ABILITY_RECHARGE = 16;
