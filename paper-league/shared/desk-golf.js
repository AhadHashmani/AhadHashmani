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
 * Four club roles. Speeds are units/s at the ball; launch is radians.
 * spread: yaw error (radians) at full input error. curve: power response.
 */
export const GOLF_CLUBS = [
  {
    id: 'driver', name: 'Driver', short: 'DRV', key: '1',
    blurb: 'Jumbo binder clip. Longest carry, low flight, lots of roll.',
    minSpeed: 6, maxSpeed: 40, launch: 0.19, spread: 0.085, curve: 1.08,
    color: 0xff8a5c, gauge: 0.022,
  },
  {
    id: 'iron', name: 'Iron', short: 'IRN', key: '2',
    blurb: 'Standard paperclip. Medium carry, moderate height.',
    minSpeed: 5, maxSpeed: 25, launch: 0.4, spread: 0.07, curve: 1.04,
    color: 0xcfd6dc, gauge: 0.018,
  },
  {
    id: 'wedge', name: 'Wedge', short: 'WDG', key: '3',
    blurb: 'Bent clip. Short, high chip over lips and obstacles.',
    minSpeed: 3, maxSpeed: 17.5, launch: 0.8, spread: 0.06, curve: 1,
    color: 0xe7a85c, gauge: 0.02,
  },
  {
    id: 'putter', name: 'Putter', short: 'PUT', key: '4',
    blurb: 'Flat folded card. Ground roll with fine control.',
    minSpeed: 0.3, maxSpeed: 11.5, launch: 0, spread: 0.02, curve: 1.3,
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
  if (lip || (rise > 0.25 && distance < 18)) return 'wedge';
  if (distance > 30 && !lowCeiling) return 'driver';
  if (distance > 16) return lowCeiling ? 'driver' : 'iron';
  return 'wedge';
}
