/**
 * Paper League Golf — clubs, conventions and small shared helpers.
 *
 * Aim convention: 0 points down the course (-z), +PI/2 points right (+x).
 * Units: 1 unit = 10 cm. Distances shown to players are in metres of office.
 */

export const DESK_GOLF = {
  id: 'desk-golf',
  name: 'Paper League Golf',
  subtitle: 'Nine holes through the office',
  holes: 9,
  players: 2,
  unitMetres: 0.1,
};

/**
 * Five office-supply clubs. Speeds are units/s at the ball; launch is radians.
 * spread: yaw error (radians) at full input error; topSpread widens it above
 * 85 % power ("harder to control at the top"). curve: power response.
 * bite: grip multiplier on the first landings (soft landing, little rollout).
 * Every club is available to everyone; cosmetics never change these numbers.
 */
export const GOLF_CLUBS = [
  {
    id: 'driver', name: 'The Corporate Driver', short: 'DRV', key: '1', object: 'Long silver paperclip',
    role: 'Strongest carry and rollout. Forgiving at normal power, wild at the very top.',
    blurb: 'Long silver paperclip. Strongest carry and rollout.',
    minSpeed: 6, maxSpeed: 40, launch: 0.19, spread: 0.075, topSpread: 2.2, curve: 1.08, bite: 1,
    color: 0xdfe6ea, gauge: 0.022,
  },
  {
    id: 'iron', name: 'Staple Investment', short: 'STP', key: '2', object: 'Bent stapler staple',
    role: 'Reliable midrange iron with medium loft and controllable carry.',
    blurb: 'Bent stapler staple. Reliable midrange carry.',
    minSpeed: 5, maxSpeed: 25, launch: 0.4, spread: 0.065, topSpread: 0.6, curve: 1.04, bite: 1,
    color: 0xcfd6dc, gauge: 0.018,
  },
  {
    id: 'loft', name: 'Clip Happens', short: 'CLP', key: '3', object: 'Binder clip',
    role: 'Loft club: clears desks, folder edges and obstacles where there is room overhead.',
    blurb: 'Binder clip. High loft over obstacles.',
    minSpeed: 4, maxSpeed: 21, launch: 0.66, spread: 0.06, topSpread: 0.6, curve: 1.02, bite: 1.25,
    color: 0x2a2b3d, gauge: 0.02,
  },
  {
    id: 'wedge', name: 'Damage Control', short: 'ERS', key: '4', object: 'Eraser on a pencil stub',
    role: 'Short recovery wedge: high, short arc, soft landing, little rollout.',
    blurb: 'Eraser on a pencil stub. Short, high, soft.',
    minSpeed: 2.5, maxSpeed: 15, launch: 0.92, spread: 0.055, topSpread: 0.4, curve: 1, bite: 1.9,
    color: 0xf2a0b0, gauge: 0.02,
  },
  {
    id: 'putter', name: 'Final Draft', short: 'PUT', key: '5', object: 'Flattened plastic-coated paperclip',
    role: 'Precision ground putter with fine low-power control.',
    blurb: 'Plastic-coated paperclip. Precise ground roll.',
    minSpeed: 0.3, maxSpeed: 11.5, launch: 0, spread: 0.02, topSpread: 0.2, curve: 1.3, bite: 1,
    color: 0x7fb6e8, gauge: 0.02,
  },
];

export function clubById(id) {
  return GOLF_CLUBS.find((c) => c.id === id) || GOLF_CLUBS[1];
}

export function clubAt(index) {
  const n = GOLF_CLUBS.length;
  const i = (((Number(index) || 0) % n) + n) % n;
  return GOLF_CLUBS[i];
}

export function cycleClub(index, direction = 1) {
  const n = GOLF_CLUBS.length;
  return ((Number(index) || 0) + (direction < 0 ? -1 : 1) + n) % n;
}

/** Bearing from a point to a target, in the aim convention. */
export function bearingTo(from, to) {
  return Math.atan2(to.x - from.x, -(to.z - from.z));
}

/** Smallest signed angle from `b` to `a`, in [-PI, PI]. */
export function relativeBearing(a, b) {
  let d = (Number(a) || 0) - (Number(b) || 0);
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function aimVector(aim, lift = 0) {
  return { x: Math.sin(aim), y: lift, z: -Math.cos(aim) };
}

export function flatDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Units → a readable office distance ("3.4 m", "85 cm"). */
export function formatDistance(units) {
  const m = Math.max(0, Number(units) || 0) * DESK_GOLF.unitMetres;
  if (m < 1) return `${Math.round(m * 100)} cm`;
  return `${m.toFixed(1)} m`;
}

export function scoreName(strokes, par) {
  if (strokes === 1) return 'HOLE IN ONE';
  const d = strokes - par;
  if (d <= -3) return 'ALBATROSS';
  if (d === -2) return 'EAGLE';
  if (d === -1) return 'BIRDIE';
  if (d === 0) return 'PAR';
  if (d === 1) return 'BOGEY';
  if (d === 2) return 'DOUBLE BOGEY';
  return `+${d}`;
}

/**
 * Suggest a club from the lie and what is ahead. Purely advisory: the player
 * can always override. `info` = { distance, rise, onGreen, lowCeiling }.
 */
export function suggestClub({ distance, rise = 0, onGreen = false, lowCeiling = false, lip = false }) {
  if (onGreen || (distance < 10 && Math.abs(rise) < 0.12 && !lip)) return 'putter';
  if (lip || rise > 0.25) return distance < 11 ? 'wedge' : (lowCeiling ? 'iron' : 'loft');
  if (distance > 30 && !lowCeiling) return 'driver';
  if (distance > 16) return lowCeiling ? 'driver' : 'iron';
  return 'wedge';
}
