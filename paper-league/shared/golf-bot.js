/**
 * Paper League Golf — a search "caddie" that plays real shots through the
 * real simulation. Used by the tests to prove every hole is completable with
 * legitimate shots, and by the development-only autoplay hook.
 */
import { simulate, launchVelocity, PHYS } from './golf-physics.js';
import { GOLF_CLUBS, bearingTo } from './desk-golf.js';

/** Remaining distance to the goal along the hole's route polyline. */
export function routeDistance(hole, p) {
  const gp = { x: hole.goalPoint.x, z: hole.goalPoint.z };
  const lastRoute = hole.route[hole.route.length - 1];
  const keepLast = Math.hypot(lastRoute.x - gp.x, lastRoute.z - gp.z) > 0.5;
  const pts = [...hole.route.slice(0, keepLast ? hole.route.length : -1), gp];
  const zone = hole.goal.type === 'zone';
  let best = Infinity;
  // suffix lengths
  const suffix = new Array(pts.length).fill(0);
  for (let i = pts.length - 2; i >= 0; i -= 1) suffix[i] = suffix[i + 1] + Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const L2 = dx * dx + dz * dz || 1e-9;
    let t = ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2;
    t = Math.max(0, Math.min(1, t));
    const qx = a.x + dx * t, qz = a.z + dz * t;
    const off = Math.hypot(p.x - qx, p.z - qz);
    const along = Math.sqrt(L2) * (1 - t) + suffix[i + 1];
    // A walled target (inbox, elevator) is entered along its final approach only.
    const v = along + off * (zone && i === pts.length - 2 ? 6 : 1.6);
    if (v < best) best = v;
  }
  if (zone) return best;
  const direct = Math.hypot(p.x - gp.x, p.z - gp.z);
  return Math.min(best, direct * 1.05);
}

/** Pick the best shot from a lie by brute-force search over club × aim × power. */
export function planShot(world, hole, lie, opts = {}) {
  const first = searchShots(world, hole, lie, opts, false);
  if (first.score < 40) return first;
  // No progress toward the goal (e.g. pinned against a wall): look all the way round.
  const wide = searchShots(world, hole, lie, opts, true);
  return wide.score < first.score ? wide : first;
}

function searchShots(world, hole, lie, { quick = false } = {}, wide = false) {
  const from = { x: lie[0], z: lie[2] };
  const bearings = new Set();
  if (wide) for (let a = -Math.PI; a < Math.PI; a += 0.26) bearings.add(a);
  const targets = [...hole.route.slice(1), { x: hole.goalPoint.x, z: hole.goalPoint.z }];
  for (const t of targets) {
    const d = Math.hypot(t.x - from.x, t.z - from.z);
    if (d > 0.5) bearings.add(Math.round(bearingTo(from, t) * 100) / 100);
  }
  const aims = [];
  for (const b of bearings) for (let k = -6; k <= 6; k += quick ? 2 : 1) aims.push(b + k * 0.04);
  const powers = quick ? [0.1, 0.14, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95] : [0.12, 0.18, 0.25, 0.32, 0.4, 0.48, 0.56, 0.64, 0.72, 0.8, 0.88, 0.96, 1.0];
  let best = null;
  const start = [lie[0], lie[1], lie[2]];
  const here = routeDistance(hole, from);
  for (const club of GOLF_CLUBS) {
    for (const aim of aims) {
      for (const power of powers) {
        const r = simulate(world, start, launchVelocity(club, aim, power, 0), { maxTime: 20 });
        const o = r.outcome;
        let score;
        if (o.type === 'holed') score = -1000 + power; // prefer gentle holes
        else if (o.type === 'rest') {
          const d = routeDistance(hole, { x: o.at[0], z: o.at[2] });
          const moved = Math.hypot(o.at[0] - lie[0], o.at[2] - lie[2]);
          // Normally insist on progress; when boxed in, any real escape will do.
          score = d + (wide ? (moved < 0.4 ? 50 : 0) : (d > here - 0.5 ? 50 : 0));
        } else score = 1e6;
        if (!best || score < best.score) best = { score, club: club.id, aim, power, outcome: o };
      }
    }
  }
  return best;
}

/** Play one player's ball to the bottom of the cup. Returns strokes and the shot list. */
export function playHole(world, hole, startLie, { maxShots = 12, quick = false } = {}) {
  let lie = startLie;
  const shots = [];
  for (let n = 0; n < maxShots; n += 1) {
    const plan = planShot(world, hole, lie, { quick });
    shots.push(plan);
    if (plan.outcome.type === 'holed') return { holed: true, strokes: shots.length, shots };
    if (plan.outcome.type === 'rest') lie = plan.outcome.at;
  }
  return { holed: false, strokes: shots.length, shots };
}

export { PHYS };
