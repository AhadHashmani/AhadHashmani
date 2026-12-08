/**
 * Courses for the paper race: a closed 3D ribbon with routes, folds and gates.
 *
 * A course is a list of waypoints (east, north, height, half width). It is run
 * through a closed Catmull-Rom spline and resampled every metre by arc length,
 * so the simulation and the renderer read the same centre line. Everything else
 * hangs off waypoint indices: where the water starts, where the craft folds,
 * where the course splits around a divider into a safe and a fast route.
 *
 * World axes are three.js: x east, y up, z = -north. Heading north looks down
 * -z, so a racer's right is +x. `s` is metres around the lap; `x` is the
 * lateral offset from the centre line, + to the racer's right. Curvature `k`
 * is + for a right-hand bend, so the inside of a bend is the +x side and a path
 * at offset x is (1 - k x) times as long as the centre line.
 *
 * Pure data and maths: no DOM, safe to import from tests and the server.
 */

const STEP = 1; // metres between samples
const SUB = 48; // spline slices per waypoint segment
export const WATER_Y = 0.4;

function cr(a, b, c, d, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (t) => t * t * (3 - 2 * t);

/**
 * The Long Crease. Start in the craft studio, slalom the hanging clouds, bank
 * into the pop-up landscape (cliff road or updraft), dive into the water (buoy
 * line or inside current), climb the folded ramp and fly home.
 */
export const LONG_CREASE = {
  id: 'long-crease',
  name: 'The Long Crease',
  blurb: 'Studio to clouds, a pop-up valley, a fold into the water and a folded ramp home.',
  laps: 3,
  // [east, north, height, half width]
  points: [
    [-52, 0, 14, 12], // 0  start line on the cutting mat
    [-50, 110, 16, 12], // 1
    [-18, 212, 22, 13], // 2  hanging clouds begin
    [-12, 300, 27, 13], // 3
    [14, 385, 24, 13], // 4
    [64, 452, 20, 13], // 5  bank into the pop-up landscape
    [150, 488, 15, 15], // 6
    [238, 478, 13, 19], // 7  split: cliff road / updraft
    [306, 430, 19, 19], // 8  over the pop-up hill
    [345, 352, 14, 19], // 9
    [360, 282, 7, 14], // 10 the dip toward the water
    [366, 214, WATER_Y, 13], // 11 water entry: fold to boat
    [362, 140, WATER_Y, 13], // 12
    [342, 70, WATER_Y, 19], // 13 split: buoy line / inside current
    [288, 16, WATER_Y, 19], // 14
    [216, -10, WATER_Y, 17], // 15
    [152, -18, WATER_Y, 9], // 16 the folded ramp
    [110, -24, 6, 8], // 17 ramp lip: fold to plane
    [58, -48, 13, 12], // 18
    [0, -74, 15, 12], // 19
    [-42, -52, 14, 12], // 20
  ],
  water: [11, 17], // waypoint range that is water (the ramp counts as water)
  ramp: [16, 17],
  folds: [
    { at: 11, to: 'boat' },
    { at: 17, to: 'plane' },
  ],
  splits: [
    {
      id: 'cliffs', from: 7, to: 10, divider: 6, gap: 6.5,
      inside: { label: 'Updraft', zone: 'updraft', lift: 3.2, boost: 1.12 },
      outside: { label: 'Cliff road' },
    },
    {
      id: 'current', from: 13, to: 15.6, divider: 5, gap: 6,
      inside: { label: 'Inside current', zone: 'current', boost: 1.1, push: 1.2 },
      outside: { label: 'Buoy line' },
    },
  ],
  // Item box rows (waypoint position, lateral offsets) and small tape strips.
  boxes: [
    { at: 1.3, xs: [-7, -2.4, 2.4, 7] },
    { at: 5.4, xs: [-8, -3, 3, 8] },
    { at: 12.3, xs: [-7, -2.4, 2.4, 7] },
    { at: 18.6, xs: [-6, -2, 2, 6] },
  ],
  tapes: [
    { at: 3.5, x: -9 },
    { at: 9.6, x: 10 },
    { at: 15.4, x: -11 },
  ],
  movers: [],
  scenery: 'studio',
};

/**
 * After-Hours Mailroom, graybox. Envelope stacks, a sorting arm on a beat, a
 * mailbox-slot shortcut, a packing-tape canal with a calm bend and a sluice of
 * sliding parcel trays, and a corrugated chute back into the air.
 */
export const MAILROOM = {
  id: 'mailroom',
  name: 'After-Hours Mailroom',
  blurb: 'Envelope stacks, sorting arms, a mailbox slot and a packing-tape canal. Graybox.',
  laps: 3,
  graybox: true,
  points: [
    [-46, 4, 12, 12],
    [-44, 120, 14, 12],
    [10, 230, 18, 13], // envelope stacks
    [100, 300, 16, 14],
    [190, 320, 14, 17], // mailbox slot split
    [280, 290, 15, 17],
    [330, 210, 9, 13],
    [340, 140, WATER_Y, 13], // packing-tape canal
    [330, 60, WATER_Y, 17], // calm bend / sluice split
    [280, -10, WATER_Y, 17],
    [200, -30, WATER_Y, 9], // corrugated chute
    [150, -36, 6, 8],
    [80, -50, 12, 12],
    [10, -76, 13, 12],
    [-36, -52, 12, 12],
  ],
  water: [7, 11],
  ramp: [10, 11],
  folds: [
    { at: 7, to: 'boat' },
    { at: 11, to: 'plane' },
  ],
  splits: [
    {
      id: 'slot', from: 4, to: 6, divider: 7, gap: 5,
      inside: { label: 'Mailbox slot', zone: 'slot', boost: 1.06 },
      outside: { label: 'Outside line' },
    },
    {
      id: 'sluice', from: 8, to: 9.7, divider: 5, gap: 6,
      inside: { label: 'Sluice', zone: 'current', boost: 1.12, push: 0.8 },
      outside: { label: 'Calm bend' },
    },
  ],
  boxes: [
    { at: 1.4, xs: [-7, -2.4, 2.4, 7] },
    { at: 3.2, xs: [-8, -3, 3, 8] },
    { at: 7.6, xs: [-7, -2.4, 2.4, 7] },
    { at: 12.6, xs: [-6, -2, 2, 6] },
  ],
  tapes: [{ at: 2.6, x: 8 }, { at: 9.2, x: -9 }],
  // Sorting arms sweep across the stacks on a visible beat; parcel trays slide
  // across the sluice. Position = lo..hi on a cosine over `period` seconds.
  movers: [
    { id: 'arm-1', kind: 'arm', at: 2.5, lo: -11, hi: 11, period: 3.2, phase: 0, len: 3, wide: 4 },
    { id: 'arm-2', kind: 'arm', at: 3.4, lo: -12, hi: 12, period: 3.2, phase: 0.5, len: 3, wide: 4 },
    { id: 'tray-1', kind: 'tray', at: 8.6, sideInside: true, period: 2.4, phase: 0, len: 3, wide: 2.6 },
    { id: 'tray-2', kind: 'tray', at: 9.1, sideInside: true, period: 2.4, phase: 0.5, len: 3, wide: 2.6 },
  ],
  scenery: 'mailroom',
};

export const COURSES = [LONG_CREASE, MAILROOM];

/** Build (and cache) the sampled course for a definition or id. */
const cache = new Map();
export function course(idOrDef = LONG_CREASE) {
  const def = typeof idOrDef === 'string' ? (COURSES.find((c) => c.id === idOrDef) || LONG_CREASE) : idOrDef;
  if (!cache.has(def.id)) cache.set(def.id, buildCourse(def));
  return cache.get(def.id);
}

export function buildCourse(def) {
  const pts = def.points;
  const n = pts.length;
  // Dense spline, carrying the waypoint parameter u (segment + t) with it.
  const raw = [];
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let j = 0; j < SUB; j += 1) {
      const t = j / SUB;
      raw.push({
        e: cr(p0[0], p1[0], p2[0], p3[0], t),
        nn: cr(p0[1], p1[1], p2[1], p3[1], t),
        y: cr(p0[2], p1[2], p2[2], p3[2], t),
        hw: p1[3] + (p2[3] - p1[3]) * smooth(t),
        u: i + t,
      });
    }
  }
  // Arc length in the ground plane: what a racer covers is the map distance.
  const cum = [0];
  for (let i = 1; i <= raw.length; i += 1) {
    const a = raw[i - 1];
    const b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b.e - a.e, b.nn - a.nn));
  }
  const length = cum[raw.length];
  const count = Math.floor(length / STEP);
  const L = count * STEP;

  const px = new Float64Array(count);
  const py = new Float64Array(count);
  const pz = new Float64Array(count);
  const hw = new Float64Array(count);
  const uu = new Float64Array(count);
  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const target = (i * length) / count;
    while (j < raw.length - 1 && cum[j + 1] < target) j += 1;
    const a = raw[j];
    const b = raw[(j + 1) % raw.length];
    const span = cum[j + 1] - cum[j] || 1;
    const t = (target - cum[j]) / span;
    px[i] = a.e + (b.e - a.e) * t;
    pz[i] = -(a.nn + (b.nn - a.nn) * t);
    py[i] = a.y + (b.y - a.y) * t;
    hw[i] = a.hw + (b.hw - a.hw) * t;
    let du = b.u - a.u;
    if (du < -n / 2) du += n;
    uu[i] = (a.u + du * t) % n;
  }

  // Waypoint index -> s. The sample nearest each integer u.
  const sOfU = (u) => {
    const target = ((u % n) + n) % n;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < count; i += 1) {
      let d = Math.abs(uu[i] - target);
      d = Math.min(d, n - d);
      if (d < bestD) { bestD = d; best = i; }
    }
    // Refine between neighbours for fractional waypoints.
    return best * STEP;
  };
  const inRange = (s, a, b) => (a <= b ? s >= a && s < b : s >= a || s < b);

  // Water is flat: the spline must not ripple the surface between waypoints.
  const water = def.water ? [sOfU(def.water[0]), sOfU(def.water[1])] : null;
  const ramp = def.ramp ? [sOfU(def.ramp[0]), sOfU(def.ramp[1])] : null;
  for (let i = 0; i < count; i += 1) {
    const s = i * STEP;
    if (water && inRange(s, water[0], ramp ? ramp[0] : water[1])) py[i] = WATER_Y;
    if (ramp && inRange(s, ramp[0], ramp[1])) {
      const span = (ramp[1] - ramp[0] + L) % L || 1;
      const t = ((s - ramp[0] + L) % L) / span;
      // A folded ramp is straight card: a linear rise, eased only at the foot.
      py[i] = WATER_Y + (def.points[def.ramp[1]][2] - WATER_Y) * (t < 0.15 ? (t * t) / 0.3 : t - 0.075) / 0.925;
    }
  }

  // Tangent, curvature and slope from neighbours.
  const tx = new Float64Array(count);
  const tz = new Float64Array(count);
  const kk = new Float64Array(count);
  const slope = new Float64Array(count);
  const heading = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const a = (i - 2 + count) % count;
    const b = (i + 2) % count;
    const dx = px[b] - px[a];
    const dz = pz[b] - pz[a];
    const d = Math.hypot(dx, dz) || 1;
    tx[i] = dx / d;
    tz[i] = dz / d;
    heading[i] = Math.atan2(tx[i], -tz[i]); // 0 = north, + clockwise (to the right)
    slope[i] = (py[b] - py[a]) / (4 * STEP);
  }
  for (let i = 0; i < count; i += 1) {
    const a = (i - 3 + count) % count;
    const b = (i + 3) % count;
    let dh = heading[b] - heading[a];
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    kk[i] = dh / (6 * STEP);
  }
  // Smooth curvature a little; it drives handling and the bots' feed-forward.
  const ks = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    for (let o = -6; o <= 6; o += 1) sum += kk[(i + o + count) % count];
    ks[i] = sum / 13;
  }

  const idx = (s) => {
    const w = ((s % L) + L) % L;
    return w / STEP;
  };
  const sample = (arr, s) => {
    const f = idx(s);
    const i0 = Math.floor(f);
    const t = f - i0;
    const i1 = (i0 + 1) % count;
    return arr[i0] + (arr[i1] - arr[i0]) * t;
  };
  const wrap = (s) => ((s % L) + L) % L;

  // Splits: a divider band on the inside of each split's bend.
  const splits = (def.splits || []).map((sp) => {
    const s0 = sOfU(sp.from);
    const s1 = sOfU(sp.to);
    const span = (s1 - s0 + L) % L;
    let kSum = 0;
    for (let s = 0; s < span; s += 2) kSum += sample(ks, s0 + s);
    const side = kSum >= 0 ? 1 : -1; // +1: inside is the racer's right
    return { ...sp, s0, s1, span, side, taper: Math.min(40, span * 0.22) };
  });

  /**
   * The divider at s as a lateral band [lo, hi], or null. The fast route is the
   * gap between the band and the inside edge.
   */
  const dividerAt = (s) => {
    const w = wrap(s);
    for (const sp of splits) {
      const d = (w - sp.s0 + L) % L;
      if (d >= sp.span) continue;
      const grow = Math.min(1, d / sp.taper, (sp.span - d) / sp.taper);
      const half = sample(hw, w);
      const innerEdge = half - sp.gap; // where the divider meets the fast route
      const width = sp.divider * smooth(clamp(grow, 0, 1));
      if (width < 0.2) return null;
      const lo = sp.side > 0 ? innerEdge - width : -innerEdge;
      const hi = sp.side > 0 ? innerEdge : -innerEdge + width;
      return { lo, hi, split: sp, grow };
    }
    return null;
  };

  const zoneAt = (s, x) => {
    const div = dividerAt(s);
    if (!div || div.grow < 0.6) return null;
    const sp = div.split;
    const inside = sp.side > 0 ? x > div.hi : x < div.lo;
    return inside ? sp.inside : null;
  };

  const surfaceAt = (s) => (water && inRange(wrap(s), water[0], water[1]) ? 'water' : 'air');
  const onRamp = (s) => Boolean(ramp && inRange(wrap(s), ramp[0], ramp[1]));
  const folds = (def.folds || []).map((f) => ({ ...f, s: sOfU(f.at) }));

  // Checkpoints: evenly spaced, plus one just past each fold, finishing on the line.
  const gateCount = 8;
  const gates = [];
  for (let g = 1; g <= gateCount; g += 1) gates.push(Math.round((g * L) / gateCount));
  gates[gates.length - 1] = L;

  const boxes = [];
  let boxId = 1;
  for (const row of def.boxes || []) {
    const s = sOfU(row.at);
    for (const x of row.xs) boxes.push({ id: boxId++, s, x, water: surfaceAt(s) === 'water' });
  }
  const tapes = (def.tapes || []).map((t, i) => ({ id: i + 1, s: sOfU(t.at), x: t.x }));
  const movers = (def.movers || []).map((m) => ({ ...m, s: sOfU(m.at) }));

  /** World position of (s, x), and the frame there. */
  const frame = (s, x = 0) => {
    const ctx = sample(tx, s);
    const ctz = sample(tz, s);
    const d = Math.hypot(ctx, ctz) || 1;
    const fx = ctx / d;
    const fz = ctz / d;
    // right = (-tz, 0, tx)
    const rx = -fz;
    const rz = fx;
    return {
      x: sample(px, s) + rx * x,
      y: sample(py, s),
      z: sample(pz, s) + rz * x,
      fx, fz, rx, rz,
      heading: Math.atan2(fx, -fz),
      k: sample(ks, s),
      slope: sample(slope, s),
      hw: sample(hw, s),
    };
  };

  /**
   * A racing line: x(s) through the next `ahead` metres. 'fast' takes inside
   * gaps and cuts bends; 'safe' takes the wide routes and stays central.
   */
  const lineAt = (s, prefer = 'fast') => {
    const div = dividerAt(s);
    const half = sample(hw, s);
    if (div) {
      const sp = div.split;
      if (prefer === 'fast') {
        const gapMid = sp.side > 0 ? (div.hi + half) / 2 : (div.lo - half) / 2;
        return gapMid;
      }
      // Wide route: the middle of the outside channel.
      return sp.side > 0 ? (-half + div.lo) / 2 : (div.hi + half) / 2;
    }
    // Look ahead for a split we are about to enter so the line sets up early.
    for (const sp of splits) {
      const d = (sp.s0 - wrap(s) + L) % L;
      if (d > 0 && d < 70) {
        const ahead = lineAt(sp.s0 + sp.taper + 2, prefer);
        const t = 1 - d / 70;
        return ahead * smooth(t);
      }
    }
    let kAvg = 0;
    for (let o = 0; o < 60; o += 4) kAvg += sample(ks, s + o);
    kAvg /= 15;
    const cut = prefer === 'fast' ? 0.62 : 0.32;
    return clamp(Math.tanh(kAvg * 70) * half * cut, -half + 2, half - 2);
  };

  const line = (from, ahead = 400, prefer = 'fast', step = 6) => {
    const out = [];
    for (let d = 0; d <= ahead; d += step) out.push({ s: from + d, x: lineAt(from + d, prefer) });
    return out;
  };

  return {
    id: def.id,
    name: def.name,
    blurb: def.blurb,
    laps: def.laps || 3,
    graybox: Boolean(def.graybox),
    scenery: def.scenery,
    def,
    length: L,
    count,
    step: STEP,
    px, py, pz, tx, tz, k: ks, hw, slope,
    wrap,
    sOfU,
    frame,
    k_at: (s) => sample(ks, s),
    halfWidthAt: (s) => sample(hw, s),
    heightAt: (s) => sample(py, s),
    surfaceAt,
    onRamp,
    dividerAt,
    zoneAt,
    lineAt,
    line,
    water,
    ramp,
    folds,
    splits,
    gates,
    boxes,
    tapes,
    movers,
  };
}

/** Lateral position of a mover at time t, in the course's x. */
export function moverX(m, t, c) {
  const phase = (t / m.period + m.phase) % 1;
  const k = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
  if (m.kind === 'tray' && c) {
    // Trays slide across the fast channel only.
    const div = c.dividerAt(m.s);
    const half = c.halfWidthAt(m.s);
    if (div) {
      const lo = div.split.side > 0 ? div.hi + 1 : -half + 1;
      const hi = div.split.side > 0 ? half - 1 : div.lo - 1;
      return lo + (hi - lo) * k;
    }
  }
  return m.lo + (m.hi - m.lo) * k;
}
