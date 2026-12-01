/**
 * The circuit itself — a closed ribbon of road with a measured centre line.
 *
 * The grand prix used to be a sine wave: `curveAt(s)` bent the view and pushed
 * the racer sideways, but there was no actual course underneath it, so it could
 * never be shown on a map and it never joined back up. This module builds a real
 * closed loop from waypoints, resamples it every two metres by arc length, and
 * measures the heading and the curvature of each sample.
 *
 * Everything downstream — the kart's handling, the camera's projection, the
 * minimap, the corner boards, the grandstand on the start straight — reads from
 * these samples, so the road that is drawn and the road that is driven are the
 * same road.
 *
 * Units: metres. `s` is distance around the lap, always wrapped into
 * [0, length). The map is x right / z forward, which is also how the camera
 * looks at it.
 */

const TAU = Math.PI * 2;

/**
 * Waypoints, in the order a kart meets them.
 *
 * A long start straight (0 → 300 m) in front of the grandstands, a fast right
 * sweeper, a technical in-field of esses, a tight left hairpin, a back section
 * through the trees, and a final left-hander onto the straight. The loop is
 * deliberately asymmetric so the minimap reads as a place, not an oval.
 */
const WAYPOINTS = [
  [-160, -75], // start / finish, heading east
  [0, -75],
  [150, -75],
  [215, -45], // turn 1 — fast right
  [245, 15],
  [240, 80], // the esses begin
  [210, 135],
  [155, 170],
  [95, 175],
  [45, 160],
  [10, 125], // hairpin approach
  [0, 80],
  [-25, 55], // hairpin exit
  [-70, 60],
  [-110, 90],
  [-135, 130],
  [-175, 150], // the back loop
  [-215, 120],
  [-225, 70],
  [-205, 25],
  [-190, -10],
  [-220, -40],
  [-248, -60],
  [-250, -80], // final left-hander
  [-225, -88],
  [-180, -80],
];

const STEP = 2; // metres between samples
const SUB = 32; // spline slices per waypoint segment

/** Uniform Catmull-Rom, closed. */
function cr(a, b, c, d, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

function build() {
  const n = WAYPOINTS.length;
  const raw = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = WAYPOINTS[(i - 1 + n) % n];
    const p1 = WAYPOINTS[i];
    const p2 = WAYPOINTS[(i + 1) % n];
    const p3 = WAYPOINTS[(i + 2) % n];
    for (let j = 0; j < SUB; j += 1) {
      const t = j / SUB;
      raw.push({
        x: cr(p0[0], p1[0], p2[0], p3[0], t),
        z: cr(p0[1], p1[1], p2[1], p3[1], t),
      });
    }
  }

  // Arc length along the dense spline, sampled once. Everything after this is
  // in metres, which is what the physics and the item spacing already use.
  const cum = [0];
  let length = 0;
  for (let i = 1; i <= raw.length; i += 1) {
    const a = raw[i - 1];
    const b = raw[i % raw.length];
    length += Math.hypot(b.x - a.x, b.z - a.z);
    cum.push(length);
  }

  const count = Math.floor(length / STEP);
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const target = i * STEP;
    let lo = 1;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const b = raw[lo % raw.length];
    const a = raw[(lo - 1 + raw.length) % raw.length];
    const span = cum[lo] - cum[lo - 1] || 1;
    const k = Math.min(1, Math.max(0, (target - cum[lo - 1]) / span));
    const x = a.x + (b.x - a.x) * k;
    const z = a.z + (b.z - a.z) * k;
    points.push({ x, z, s: target, h: 0, k: 0 });
  }

  // Heading, then curvature as the turn per metre. Both are smoothed a little:
  // the spline's own curvature is noisy at this sample rate, and noisy
  // curvature makes the kart twitch and the camera jitter.
  for (let i = 0; i < count; i += 1) {
    const a = points[(i - 1 + count) % count];
    const b = points[(i + 1) % count];
    points[i].h = Math.atan2(b.z - a.z, b.x - a.x);
  }
  const rawK = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const a = points[(i - 1 + count) % count];
    const b = points[(i + 1) % count];
    let dh = b.h - a.h;
    while (dh > Math.PI) dh -= TAU;
    while (dh < -Math.PI) dh += TAU;
    rawK[i] = dh / (2 * STEP);
  }
  const W = 3;
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    for (let j = -W; j <= W; j += 1) sum += rawK[(i + j + count) % count];
    points[i].k = sum / (W * 2 + 1);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  return {
    points,
    count,
    step: STEP,
    length,
    bounds: { minX, maxX, minZ, maxZ, w: maxX - minX, h: maxZ - minZ },
    start: { x: points[0].x, z: points[0].z, h: points[0].h },
  };
}

const built = build();

export const CIRCUIT = {
  ...built,
  /** Wrap any distance into one lap. */
  wrap(s) {
    const v = s % built.length;
    return v < 0 ? v + built.length : v;
  },
  /** Interpolated sample at a distance around the lap. */
  pointAt(s) {
    const t = CIRCUIT.wrap(s) / STEP;
    const i = Math.floor(t) % built.count;
    const j = (i + 1) % built.count;
    const f = t - Math.floor(t);
    const a = built.points[i];
    const b = built.points[j];
    return {
      x: a.x + (b.x - a.x) * f,
      z: a.z + (b.z - a.z) * f,
      h: a.h + wrapAngle(b.h - a.h) * f,
      k: a.k + (b.k - a.k) * f,
    };
  },
  headingAt(s) {
    return CIRCUIT.pointAt(s).h;
  },
  curvatureAt(s) {
    return CIRCUIT.pointAt(s).k;
  },
  /**
   * The physics' dimensionless bend, in the same range as the old sine wave so
   * the handling constants still mean what they meant. Gain is tuned so the
   * hairpin is close to a full push and the straights are close to zero.
   */
  curveAt(s) {
    const k = CIRCUIT.curvatureAt(s) * 26;
    return k < -1 ? -1 : k > 1 ? 1 : k;
  },
  /** The minimap: the loop normalised into 0..1 with a little padding. */
  mapPoints(inset = 0.08) {
    const { minX, maxX, minZ, maxZ } = built.bounds;
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxZ - minZ);
    const span = Math.max(w, h);
    const padX = (span - w) / 2;
    const padZ = (span - h) / 2;
    return built.points
      .filter((_, i) => i % 4 === 0)
      .map((p) => ({
        x: inset + ((padX + p.x - minX) / span) * (1 - inset * 2),
        // z grows "up" the map, screen y grows down.
        y: 1 - (inset + ((padZ + p.z - minZ) / span) * (1 - inset * 2)),
        s: p.s,
      }));
  },
};

function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

/**
 * The three legs of a lap. Every kart race is one lap of tarmac, one of sky and
 * one of water: the road climbs a ramp, the kart folds into a glider, the
 * glider splashes down and folds into a boat, and the harbour brings you back to
 * the grid.
 */
export const LEGS = [
  {
    id: 'road',
    label: 'Kart',
    tag: 'KART',
    icon: '▰',
    from: 0,
    to: built.length * 0.5,
    color: '#e4572e',
    blurb: 'tyres down · drift the esses',
  },
  {
    id: 'air',
    label: 'Glider',
    tag: 'FLY',
    icon: '︿',
    from: built.length * 0.5,
    to: built.length * 0.72,
    color: '#3f8fc4',
    blurb: 'wings out · thread the rings',
  },
  {
    id: 'water',
    label: 'Boat',
    tag: 'SAIL',
    icon: '⛵',
    from: built.length * 0.72,
    to: built.length,
    color: '#2f8f8a',
    blurb: 'sail trimmed · catch the gusts',
  },
];

export function legIndexAt(s) {
  const v = CIRCUIT.wrap(s);
  for (let i = 0; i < LEGS.length; i += 1) if (v < LEGS[i].to) return i;
  return LEGS.length - 1;
}

export function legAt(s) {
  return LEGS[legIndexAt(s)];
}

/** Distance from `s` to the next leg change, in metres. */
export function distanceToLeg(s) {
  const v = CIRCUIT.wrap(s);
  const next = LEGS.find((l) => l.to > v) || LEGS[LEGS.length - 1];
  return Math.max(0, next.to - v);
}

/** 0..1 through the current leg. */
export function legProgress(s) {
  const v = CIRCUIT.wrap(s);
  const leg = legAt(v);
  return Math.max(0, Math.min(1, (v - leg.from) / Math.max(1, leg.to - leg.from)));
}
