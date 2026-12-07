/**
 * Desk Mini Golf — the course sheet.
 *
 * The geometry here is deliberately data, not scene code: the 3D builder,
 * the minimap and the tests all read the same map. One long hole runs from a
 * paper-strewn desk in the bullpen, down a ramp, through the corridor and
 * breakroom, up the stairs and into the boardroom at the far end of the
 * office. The ball is a crumpled sheet; the clubs are paperclips.
 *
 * Aim convention: 0 points down the course (-z), +PI/2 points to the right
 * (+x). Keeping that in one place stops the HUD arrow, the camera and the
 * phone tilt from disagreeing about which way is "forward".
 */

export const DESK_GOLF = {
  id: 'desk-golf',
  name: 'Desk Mini Golf',
  holeName: 'The Long Fold',
  par: 18,
  ballRadius: 0.13,
  cupRadius: 0.36,
  tee: { x: 0, y: 1.2, z: 10.2 },
  cup: { x: -2.1, y: 2.2, z: -52.6 },
  // The two physical levels. The stair ramp joins them.
  lowerFloor: 0,
  upperFloor: 2.2,
  stairTopZ: -34,
  stairBottomZ: -29.4,
  lengthLabel: '63 m',
  route: [
    { x: 0, z: 10.2, label: 'THE BULLPEN' },
    { x: 0, z: 6.2 },
    { x: 0, z: 1.6, label: 'THE CORRIDOR' },
    { x: 0, z: -7 },
    { x: 0.7, z: -15.8, label: 'THE ELEVATOR BANK' },
    { x: -0.7, z: -23.8, label: 'THE BREAKROOM' },
    { x: 0, z: -28.2 },
    { x: 0, z: -32.4, label: 'THE STAIRS' },
    { x: 0, z: -38.2, label: 'THE UPPER FLOOR' },
    { x: 0, z: -43.8 },
    { x: -2.1, z: -50.4, label: 'THE BOARDROOM' },
    { x: -2.1, z: -52.6 },
  ],
  // Intro camera points. High enough to look over the office partitions and
  // low enough that the route reads like a room, not a floor plan.
  tour: [
    { pos: [0, 3.1, 14.6], look: [0, 1.15, 9.6] },
    { pos: [4.6, 4.4, 9.2], look: [0, 0.8, 5.6] },
    { pos: [3.1, 4.1, 1.5], look: [0, 0.7, -4.5] },
    { pos: [-3.5, 4.1, -8.5], look: [0.5, 0.7, -15] },
    { pos: [3.2, 4.3, -18.8], look: [0.8, 1.1, -23.5] },
    { pos: [-3.4, 4.7, -29.4], look: [0, 1.6, -34.2] },
    { pos: [2.8, 6.1, -38.4], look: [0, 2.4, -43.5] },
    { pos: [-1.7, 6.0, -47.6], look: [-2.1, 2.4, -52.4] },
    { pos: [-2.1, 4.0, -47.2], look: [-2.1, 2.3, -52.6] },
  ],
  zones: [
    { id: 'bullpen', label: 'THE BULLPEN', sub: 'A tee on the corner desk' },
    { id: 'corridor', label: 'THE CORRIDOR', sub: 'Past the copier and the plants' },
    { id: 'lobby', label: 'THE ELEVATOR BANK', sub: 'Floor two, please' },
    { id: 'breakroom', label: 'THE BREAKROOM', sub: 'Mind the coffee table' },
    { id: 'stairs', label: 'THE STAIRS', sub: 'One sheet at a time' },
    { id: 'boardroom', label: 'THE BOARDROOM', sub: 'The far cup, 63 metres in' },
  ],
};

/** Three paperclip clubs. Power, loft and a readable face for the HUD. */
export const GOLF_CLUBS = [
  {
    id: 'clip',
    name: 'Standard Clip',
    short: 'CLIP',
    blurb: 'The faithful paperclip. Flat, honest roll.',
    speed: 1,
    loft: 0.02,
    color: 0xcfd6dc,
    gauge: 0.018,
  },
  {
    id: 'bent',
    name: 'Bent Clip',
    short: 'BENT',
    blurb: 'Bent at the elbow. Lofts over chair legs.',
    speed: 0.74,
    loft: 0.3,
    color: 0xe7a85c,
    gauge: 0.022,
  },
  {
    id: 'jumbo',
    name: 'Jumbo Clip',
    short: 'JUMBO',
    blurb: 'The stationery-cup special. Sends it.',
    speed: 1.36,
    loft: 0.05,
    color: 0xff8a5c,
    gauge: 0.027,
  },
];

export const MAX_SHOT_SPEED = 11;

export function clubAt(index) {
  const i = ((Number(index) || 0) % GOLF_CLUBS.length + GOLF_CLUBS.length) % GOLF_CLUBS.length;
  return GOLF_CLUBS[i];
}

export function cycleClub(index, direction = 1) {
  const step = direction < 0 ? -1 : 1;
  return ((Number(index) || 0) + step + GOLF_CLUBS.length) % GOLF_CLUBS.length;
}

/** Bearing to the cup, in the same convention as aim. */
export function bearingToHole(from, cup = DESK_GOLF.cup) {
  return Math.atan2(cup.x - from.x, -(cup.z - from.z));
}

/** Smallest signed angle from `aim` to `hole`, in [-PI, PI]. */
export function relativeBearing(hole, aim) {
  let d = (Number(hole) || 0) - (Number(aim) || 0);
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function cupDistance(from, cup = DESK_GOLF.cup) {
  return Math.hypot(cup.x - from.x, cup.z - from.z);
}

export function formatMetres(value) {
  const n = Math.max(0, Number(value) || 0);
  return n >= 10 ? `${Math.round(n)} m` : `${n.toFixed(1)} m`;
}

/** Aim direction for Three: 0 is -z, positive turns right (+x). */
export function aimVector(aim, lift = 0) {
  return {
    x: Math.sin(aim),
    y: lift,
    z: -Math.cos(aim),
  };
}

/** Score against a single par-18 hole, in golf's own words. */
export function scoreName(strokes, par = DESK_GOLF.par) {
  const d = strokes - par;
  if (strokes === 1) return 'HOLE IN ONE';
  if (d <= -3) return 'ALBATROSS';
  if (d === -2) return 'EAGLE';
  if (d === -1) return 'BIRDIE';
  if (d === 0) return 'PAR';
  if (d === 1) return 'BOGEY';
  if (d === 2) return 'DOUBLE BOGEY';
  return `+${d}`;
}

/** How generous the aim is: a line this close to the way on is pulled onto it. */
export const AIM_ASSIST = { cone: 0.3, pull: 0.65, cupCone: 0.22, cupRange: 9, minPower: 0.14 };

/** The next waypoint along the route that is still ahead of the ball (the cup when none is). */
export function nextWaypoint(from, route = DESK_GOLF.route, cup = DESK_GOLF.cup) {
  // The route runs toward -z the whole way, so "ahead" is anything meaningfully further on.
  for (const p of route) if (p.z < from.z - 2.2) return p;
  return cup;
}

/**
 * Pull an aim toward where the player is plainly trying to go. Inside `cone` radians of the
 * next waypoint (or `cupCone` of a nearby cup) the aim is blended most of the way onto it;
 * outside, it is left alone, so a deliberate bank shot is never overridden.
 */
export function assistedAim(aim, from, cfg = AIM_ASSIST, route = DESK_GOLF.route, cup = DESK_GOLF.cup) {
  const a = Number(aim) || 0;
  const near = cupDistance(from, cup) <= cfg.cupRange;
  const target = near ? bearingToHole(from, cup) : bearingToHole(from, nextWaypoint(from, route, cup));
  const d = relativeBearing(target, a);
  const cone = near ? cfg.cupCone : cfg.cone;
  if (Math.abs(d) > cone) return a;
  // Stronger the closer it already is, so the pull never fights a firm intent at the cone's edge.
  const k = cfg.pull * (1 - Math.abs(d) / cone * 0.5);
  return a + d * k;
}

/** A weak flick still putts and a wild one doesn't overshoot by a whole room. */
export function forgivingPower(p, cfg = AIM_ASSIST) {
  const x = Math.min(1, Math.max(0, Number(p) || 0));
  return Math.min(1, Math.max(cfg.minPower, Math.pow(x, 0.85)));
}

/** Does the ball fit the cup, slowly enough to drop? */
export function isHoled({ x, y, z, speed }, cup = DESK_GOLF.cup) {
  const close = Math.hypot(cup.x - x, cup.z - z) <= DESK_GOLF.cupRadius;
  const level = Math.abs(y - cup.y) < 0.38;
  return close && level && speed <= 4.2;
}
