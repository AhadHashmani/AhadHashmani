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
  // The binder-clip shortcut: a folded cardstock ramp in the breakroom that
  // unpins into a steep service ramp up to the upper-floor edge, skipping the
  // stair run. Both balls can use it; it opens for the rest of the round.
  shortcut: { x: 4.55, z: -28.15, y: 0, radius: 0.95, label: 'BINDER CLIP' },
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

/**
 * The route's spoken-for points. The minimap draws the whole route; the cup
 * arrow only ever points at the next one of these that the ball can actually
 * reach from where it lies. Elevator and stairs are separate because a
 * straight line to the cup crosses two walls and a floor there.
 *
 * `floor` is the surface the marker sits on. `kind` lets the HUD change its
 * wording without another table.
 */
export const DESK_GOLF_GUIDE = [
  { x: 0, z: 5.2, floor: 0, label: 'THE RAMP', hint: 'Down the desk ramp and through the doorway', kind: 'ramp' },
  { x: 0, z: -2.2, floor: 0, label: 'THE CORRIDOR', hint: 'Stay on the green past the copier', kind: 'room' },
  { x: 0.55, z: -15.2, floor: 0, label: 'ELEVATOR BANK', hint: 'Aim for the middle of the lobby', kind: 'elevator' },
  { x: -0.6, z: -23.4, floor: 0, label: 'BREAKROOM', hint: 'Left of the coffee table', kind: 'room' },
  { x: 0, z: -30.3, floor: 0, label: 'STAIRS', hint: 'Up the green tread, one sheet at a time', kind: 'stairs' },
  { x: 0, z: -35.2, floor: 2.2, label: 'UPPER FLOOR', hint: 'Straight on, the boardroom is next', kind: 'room' },
  { x: -2.1, z: -50.6, floor: 2.2, label: 'BOARDROOM', hint: 'The cup is at the far end', kind: 'room' },
  { x: -2.1, z: -52.2, floor: 2.2, label: 'THE CUP', hint: 'Lag it in', kind: 'cup' },
];

/**
 * Desk Golf Scramble: two phones, two balls, one cup. Both players start on
 * desk one, a little apart, and may swing whenever their own ball is settled.
 * The big screen owns one Jolt world and routes every packet by phone seat.
 */
export const DESK_GOLF_SCRAMBLE = {
  id: 'desk-golf-scramble',
  name: 'Desk Golf Scramble',
  holeName: 'The Long Fold · Scramble',
  par: DESK_GOLF.par,
  players: 2,
  teeSpots: [
    { x: -0.62, y: DESK_GOLF.tee.y, z: 10.18 },
    { x: 0.62, y: DESK_GOLF.tee.y, z: 10.18 },
  ],
  // Default guest accents (cream/orange and sage/green). The live shell derives
  // a signed-in phone's colour from its own avatar palette when it has one.
  colors: ['#e4572e', '#6f8f5f'],
  names: ['P1', 'P2'],
};

/** One stroke reads as "1 stroke", never "1 strokes". */
export function strokeWord(count) {
  return Number(count) === 1 ? 'stroke' : 'strokes';
}

/**
 * Scramble's shared contact rules. Kept here so the live game, the tests and
 * any future replay read the same numbers.
 */
export const SCRAMBLE_RULES = {
  /** A parked ball moving faster than this has been bumped, not nudged. */
  wakeSpeed: 0.42,
  /** The shared golf settle threshold, in metres per second. */
  settleSpeed: 0.22,
  /** How long it must stay under it before the owner may swing again. */
  settleSeconds: 0.26,
  /** Soft clamp so a chain reaction cannot fire forever. */
  maxBumpSpeed: 9,
};

/**
 * The two phone slots a Scramble round owns. Once the round exists its golfers
 * are authoritative: a phone joining an empty pairing slot must not steal a
 * seat from a ball already on the course. Before the round starts, the first
 * two paired slots are the seats.
 */
export function scrambleSeatSlots(golfers = null, paired = []) {
  const slotOf = (entry) => (Number.isInteger(entry) ? entry : entry?.slot);
  const roster = Array.isArray(golfers) ? golfers.map(slotOf).filter(Number.isInteger) : [];
  const phones = (paired || []).map(slotOf).filter(Number.isInteger);
  return (roster.length ? roster : phones).slice(0, DESK_GOLF_SCRAMBLE.players);
}

/**
 * The seats to broadcast for a Scramble screen. The round's roster is the
 * authority from the moment the game is constructed (including the start-card
 * wait), and only falls back to paired order once that round has ended. A
 * phone joining an empty slot during the start card must not steal a seat.
 */
export function scrambleSeatsForRound(game, paired = []) {
  const round = game?.scramble && !game.ended ? game.golfers : null;
  return scrambleSeatSlots(round, paired);
}

export function scrambleSeat(index) {
  const i = ((Number(index) || 0) % DESK_GOLF_SCRAMBLE.players + DESK_GOLF_SCRAMBLE.players) % DESK_GOLF_SCRAMBLE.players;
  return {
    index: i,
    tee: DESK_GOLF_SCRAMBLE.teeSpots[i],
    color: DESK_GOLF_SCRAMBLE.colors[i],
    name: DESK_GOLF_SCRAMBLE.names[i],
  };
}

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

/**
 * Where a point sits along the route, as a distance from the tee. The nearest
 * segment wins, so a ball that has been knocked into a side room still reads
 * as "beside the corridor" rather than "back at the tee".
 */
export function routeProgress(from, route = DESK_GOLF.route) {
  const p = from || DESK_GOLF.tee;
  let along = 0;
  let best = { index: 0, t: 0, d: Infinity, x: route[0].x, z: route[0].z, along: 0 };
  for (let i = 0; i < route.length - 1; i += 1) {
    const a = route[i];
    const b = route[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (len * len)));
    const x = a.x + dx * t;
    const z = a.z + dz * t;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < best.d) best = { index: i, t, d, x, z, along: along + len * t };
    along += len;
  }
  return best;
}

/** The surface a z coordinate belongs to, in the game's own two-floor model. */
export function floorAtZ(z) {
  return z <= DESK_GOLF.stairTopZ ? DESK_GOLF.upperFloor : DESK_GOLF.lowerFloor;
}

/**
 * The next guide point the ball can reach without being asked to fly through a
 * wall or a floor. This is what the compass arrow points at; the cup distance
 * stays on screen separately. A marker already behind the ball is skipped, so
 * a ball that rolls back down the stairs is pointed at the stairs again.
 */
export function nextRouteMarker(from, {
  route = DESK_GOLF.route,
  guide = DESK_GOLF_GUIDE,
  cup = DESK_GOLF.cup,
} = {}) {
  const p = from || DESK_GOLF.tee;
  const here = routeProgress(p, route);
  const ballFloor = floorAtZ(p.z);
  const onStairs = p.z <= DESK_GOLF.stairBottomZ + 0.7 && p.z >= DESK_GOLF.stairTopZ - 0.7;
  let target = null;
  for (const marker of guide) {
    const at = routeProgress(marker, route);
    if (at.along <= here.along + 0.55) continue;
    // Do not point upstairs from the lower floor, except from the stair run
    // itself. The reverse is allowed: a ball can always be sent back down.
    if (marker.floor > ballFloor + 0.2 && !onStairs) continue;
    target = { ...marker, along: at.along, index: guide.indexOf(marker) };
    break;
  }
  if (!target) {
    target = {
      x: cup.x, z: cup.z, floor: floorAtZ(cup.z), label: 'THE CUP',
      hint: 'Lag it in', kind: 'cup', along: Infinity, index: guide.length,
    };
  }
  target.bearing = bearingToHole(p, target);
  target.distance = cupDistance(p, target);
  target.cupDistance = cupDistance(p, cup);
  target.cupBearing = bearingToHole(p, cup);
  target.reachable = target.distance > 0.55;
  return target;
}

/** Is this ball close enough to the shortcut trigger to unpin the ramp? */
export function isShortcutTriggered(from, trigger = DESK_GOLF.shortcut) {
  if (!from || !trigger) return false;
  return Math.hypot(from.x - trigger.x, from.z - trigger.z) <= trigger.radius;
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
