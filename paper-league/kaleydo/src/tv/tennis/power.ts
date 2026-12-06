// Powerups for Kaleydo tennis.
//
// A powerup is earned in the rally (a perfect hit, or a long exchange) and
// fires immediately, so it never asks the player to look away from the ball:
//
//   fan      the next shot is a cannon (extra pace, a flatter arc)
//   magnet   the next shot bends toward the open court
//   feather  the rival runs at 42% for a few seconds
//   stamp    the rival is rooted to the spot for a beat
//
// They are deliberately simple, readable effects: the world draws a burst in
// the power's colour and the HUD calls its name, so a pickup reads at the far
// baseline without another meter.

import type { Rng } from '../core/math';

export type PowerId = 'fan' | 'magnet' | 'feather' | 'stamp';

export interface PowerDef {
  id: PowerId;
  label: string;
  short: string;
  blurb: string;
  color: string;
}

export const POWERS: Record<PowerId, PowerDef> = {
  fan: { id: 'fan', label: 'Headwind Fan', short: 'FAN', blurb: 'Next shot is pure pace', color: '#e4572e' },
  magnet: { id: 'magnet', label: 'Magnet', short: 'MAG', blurb: 'Next shot finds the open court', color: '#3d5a9b' },
  feather: { id: 'feather', label: 'Feather', short: 'FTH', blurb: 'The rival is slowed', color: '#6f8f5f' },
  stamp: { id: 'stamp', label: 'Stamp', short: 'STP', blurb: 'The rival is rooted', color: '#8b5cc4' },
};

export const POWER_ORDER: PowerId[] = ['fan', 'magnet', 'feather', 'stamp'];

/** Pick one of the four, evenly. */
export function rollPower(rng: Rng): PowerId {
  return POWER_ORDER[Math.min(POWER_ORDER.length - 1, Math.floor(rng.next() * POWER_ORDER.length))];
}
