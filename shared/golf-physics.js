/**
 * Paper League Golf — the one authoritative ball simulation.
 *
 * A single crumpled-paper ball against static primitives (oriented boxes,
 * vertical cylinders, capsules). Everything here is plain arithmetic so the
 * screen, the aim preview and the Node tests run exactly the same code.
 *
 * Units: 1 unit = 10 cm of office. The ball is 1.6 cm across (r = 0.08), a
 * paper golfer stands ~0.8 tall and a desk top sits at ~7.5.
 *
 * Fast-ball safety: every step is split so the ball never travels more than
 * ~45 % of its radius between contact tests, which is a swept test in effect,
 * so a full driver cannot tunnel through a 0.25-wide chair leg or a 0.04 sheet.
 */

export const PHYS = {
  gravity: 24,          // arcade gravity in units/s² (≈ 1/4 of real) so flight reads at this scale
  ballRadius: 0.08,
  drag: 0.05,           // linear air drag per second
  step: 1 / 120,        // fixed outer step
  maxTravel: 0.45,      // of the radius, per substep
  maxSubsteps: 48,
  maxCatchUp: 0.1,      // seconds of simulation per rendered frame, at most
  bounceSpeed: 0.9,     // below this normal speed a contact is a roll, not a bounce
  settleSpeed: 0.06,
  settleTime: 0.4,
  maxSpeed: 60,         // hard cap on launch speed (2× power perks included)
  faultTime: 30,        // a shot still moving after this long is a simulation fault
  trapTime: 6,          // jiggling inside a tiny box this long is a trapped ball
};

/**
 * Surfaces. restitution: vertical bounce kept. grip: share of tangential speed
 * lost on a hard landing. roll/rollK: rolling resistance a = roll + rollK·v.
 * hold: a slope steeper than this (as accel) still lets a resting ball creep.
 */
export const SURFACES = {
  carpet: { label: 'Carpet', restitution: 0.26, grip: 0.42, roll: 3.4, rollK: 0.55, hold: 4.6, sound: 'soft' },
  fairway: { label: 'Fairway carpet', restitution: 0.26, grip: 0.39, roll: 2.9, rollK: 0.48, hold: 4.6, sound: 'soft' },
  rug: { label: 'Plush rug', restitution: 0.2, grip: 0.5, roll: 4.6, rollK: 0.7, hold: 5.5, sound: 'soft' },
  tile: { label: 'Tile', restitution: 0.42, grip: 0.28, roll: 1.8, rollK: 0.32, hold: 3.2, sound: 'hard' },
  wood: { label: 'Desk top', restitution: 0.4, grip: 0.25, roll: 1.4, rollK: 0.26, hold: 2.9, sound: 'wood' },
  paper: { label: 'Paper stack', restitution: 0.22, grip: 0.4, roll: 2.6, rollK: 0.45, hold: 4.2, sound: 'paper' },
  felt: { label: 'Felt', restitution: 0.14, grip: 0.55, roll: 4.0, rollK: 0.6, hold: 5.2, sound: 'soft' },
  metal: { label: 'Metal', restitution: 0.55, grip: 0.18, roll: 1.2, rollK: 0.22, hold: 2.6, sound: 'metal' },
  plastic: { label: 'Plastic', restitution: 0.5, grip: 0.22, roll: 1.5, rollK: 0.26, hold: 2.8, sound: 'plastic' },
  cork: { label: 'Cork', restitution: 0.2, grip: 0.45, roll: 3.0, rollK: 0.5, hold: 4.4, sound: 'soft' },
};

/* ── small vector helpers (arrays avoided on the hot path) ───────────────── */

function rotMatrix(yaw = 0, pitch = 0, roll = 0) {
  // R = Ry(yaw) · Rx(pitch) · Rz(roll), the same order Three uses for 'YXZ'.
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}

/** Normalise a collider description into a fast runtime form (with an AABB). */
export function prepareCollider(c, index = 0) {
  const out = { ...c, index, surface: c.surface || 'carpet' };
  if (c.type === 'box') {
    out.R = rotMatrix(c.yaw || 0, c.pitch || 0, c.roll || 0);
    const [hx, hy, hz] = c.h;
    const R = out.R;
    const ex = Math.abs(R[0]) * hx + Math.abs(R[1]) * hy + Math.abs(R[2]) * hz;
    const ey = Math.abs(R[3]) * hx + Math.abs(R[4]) * hy + Math.abs(R[5]) * hz;
    const ez = Math.abs(R[6]) * hx + Math.abs(R[7]) * hy + Math.abs(R[8]) * hz;
    out.aabb = [c.c[0] - ex, c.c[1] - ey, c.c[2] - ez, c.c[0] + ex, c.c[1] + ey, c.c[2] + ez];
  } else if (c.type === 'cyl') {
    out.aabb = [c.c[0] - c.r, c.c[1] - c.hy, c.c[2] - c.r, c.c[0] + c.r, c.c[1] + c.hy, c.c[2] + c.r];
  } else if (c.type === 'capsule') {
    const [a, b, r] = [c.a, c.b, c.r];
    out.aabb = [
      Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r,
      Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r,
    ];
  } else if (c.type === 'heightfield') {
    let lo = Infinity, hi = -Infinity;
    for (const h of c.h) { if (h < lo) lo = h; if (h > hi) hi = h; }
    out.base = c.base ?? lo - 1;
    out.aabb = [c.x0, out.base, c.z0, c.x0 + c.nx * c.cell, hi, c.z0 + c.nz * c.cell];
  } else {
    throw new Error(`unknown collider type ${c.type}`);
  }
  return out;
}

/* ── heightfield terrain: smooth hills, valleys and breaking greens ──────── */

/** Surface height of a heightfield at (x, z), on its own triangles. */
export function heightAt(c, x, z) {
  const fx = (x - c.x0) / c.cell, fz = (z - c.z0) / c.cell;
  const ix = Math.max(0, Math.min(c.nx - 1, Math.floor(fx)));
  const iz = Math.max(0, Math.min(c.nz - 1, Math.floor(fz)));
  const u = Math.max(0, Math.min(1, fx - ix)), w = Math.max(0, Math.min(1, fz - iz));
  const W = c.nx + 1;
  const ha = c.h[iz * W + ix], hb = c.h[iz * W + ix + 1], hc = c.h[(iz + 1) * W + ix], hd = c.h[(iz + 1) * W + ix + 1];
  return u >= w ? ha + (hb - ha) * u + (hd - hb) * w : ha + (hc - ha) * w + (hd - hc) * u;
}

// Closest point on triangle (Ericson, Real-Time Collision Detection §5.1.5).
function closestOnTri(px, py, pz, a, b, c, out) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const apx = px - a[0], apy = py - a[1], apz = pz - a[2];
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; return; }
  const bpx = px - b[0], bpy = py - b[1], bpz = pz - b[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = b[0]; out[1] = b[1]; out[2] = b[2]; return; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = a[0] + abx * v; out[1] = a[1] + aby * v; out[2] = a[2] + abz * v; return; }
  const cpx = px - c[0], cpy = py - c[1], cpz = pz - c[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; return; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = a[0] + acx * w; out[1] = a[1] + acy * w; out[2] = a[2] + acz * w; return; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    out[0] = b[0] + (c[0] - b[0]) * w; out[1] = b[1] + (c[1] - b[1]) * w; out[2] = b[2] + (c[2] - b[2]) * w; return;
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  out[0] = a[0] + abx * v + acx * w; out[1] = a[1] + aby * v + acy * w; out[2] = a[2] + abz * v + acz * w;
}

const triA = [0, 0, 0], triB = [0, 0, 0], triC = [0, 0, 0], triQ = [0, 0, 0];
function closestOnHeightfield(c, px, py, pz, reach, out) {
  const W = c.nx + 1;
  const ix0 = Math.max(0, Math.floor((px - reach - c.x0) / c.cell)), ix1 = Math.min(c.nx - 1, Math.floor((px + reach - c.x0) / c.cell));
  const iz0 = Math.max(0, Math.floor((pz - reach - c.z0) / c.cell)), iz1 = Math.min(c.nz - 1, Math.floor((pz + reach - c.z0) / c.cell));
  let best = Infinity;
  const corner = (ix, iz, t) => { t[0] = c.x0 + ix * c.cell; t[1] = c.h[iz * W + ix]; t[2] = c.z0 + iz * c.cell; };
  for (let iz = iz0; iz <= iz1; iz += 1) {
    for (let ix = ix0; ix <= ix1; ix += 1) {
      for (let t = 0; t < 2; t += 1) {
        corner(ix, iz, triA);
        corner(ix + 1, iz + 1, triB);
        if (t === 0) corner(ix + 1, iz, triC); else corner(ix, iz + 1, triC);
        closestOnTri(px, py, pz, triA, triC, triB, triQ);
        const d = (px - triQ[0]) ** 2 + (py - triQ[1]) ** 2 + (pz - triQ[2]) ** 2;
        if (d < best) { best = d; out[0] = triQ[0]; out[1] = triQ[1]; out[2] = triQ[2]; }
      }
    }
  }
  // Inside = under the surface (the terrain is solid down to its base).
  const inX = px >= c.x0 && px <= c.x0 + c.nx * c.cell && pz >= c.z0 && pz <= c.z0 + c.nz * c.cell;
  const surf = inX ? heightAt(c, px, pz) : -Infinity;
  if (inX && py < surf && py > c.base) {
    out[0] = px; out[1] = surf; out[2] = pz; out[3] = 1;
  } else {
    out[3] = 0;
    if (best === Infinity) { out[0] = px; out[1] = -1e9; out[2] = pz; }
  }
  return out;
}

/** Closest point on a collider to p; writes into out = [x,y,z,inside]. */
function closestPoint(c, px, py, pz, out, reach = 0.3) {
  if (c.type === 'heightfield') return closestOnHeightfield(c, px, py, pz, reach, out);
  if (c.type === 'box') {
    const R = c.R;
    const dx = px - c.c[0], dy = py - c.c[1], dz = pz - c.c[2];
    // local = Rᵀ·d
    let lx = R[0] * dx + R[3] * dy + R[6] * dz;
    let ly = R[1] * dx + R[4] * dy + R[7] * dz;
    let lz = R[2] * dx + R[5] * dy + R[8] * dz;
    const [hx, hy, hz] = c.h;
    const inside = Math.abs(lx) <= hx && Math.abs(ly) <= hy && Math.abs(lz) <= hz;
    if (inside) {
      // Push out through the nearest face.
      const fx = hx - Math.abs(lx), fy = hy - Math.abs(ly), fz = hz - Math.abs(lz);
      if (fy <= fx && fy <= fz) ly = Math.sign(ly || 1) * hy;
      else if (fx <= fz) lx = Math.sign(lx || 1) * hx;
      else lz = Math.sign(lz || 1) * hz;
    } else {
      lx = lx < -hx ? -hx : lx > hx ? hx : lx;
      ly = ly < -hy ? -hy : ly > hy ? hy : ly;
      lz = lz < -hz ? -hz : lz > hz ? hz : lz;
    }
    out[0] = c.c[0] + R[0] * lx + R[1] * ly + R[2] * lz;
    out[1] = c.c[1] + R[3] * lx + R[4] * ly + R[5] * lz;
    out[2] = c.c[2] + R[6] * lx + R[7] * ly + R[8] * lz;
    out[3] = inside ? 1 : 0;
    return out;
  }
  if (c.type === 'cyl') {
    const dx = px - c.c[0], dz = pz - c.c[2];
    let dy = py - c.c[1];
    const rr = Math.hypot(dx, dz);
    const inside = rr <= c.r && Math.abs(dy) <= c.hy;
    if (inside) {
      const side = c.r - rr, cap = c.hy - Math.abs(dy);
      if (cap < side) {
        out[0] = px; out[2] = pz; out[1] = c.c[1] + Math.sign(dy || 1) * c.hy;
      } else {
        const k = rr > 1e-9 ? c.r / rr : 0;
        out[0] = c.c[0] + (rr > 1e-9 ? dx * k : c.r); out[2] = c.c[2] + dz * k; out[1] = py;
      }
      out[3] = 1;
      return out;
    }
    const k = rr > c.r ? c.r / rr : 1;
    dy = dy < -c.hy ? -c.hy : dy > c.hy ? c.hy : dy;
    out[0] = c.c[0] + dx * k; out[1] = c.c[1] + dy; out[2] = c.c[2] + dz * k; out[3] = 0;
    return out;
  }
  // capsule: closest point on the core segment, then the radius is handled by the caller.
  const ax = c.a[0], ay = c.a[1], az = c.a[2];
  const bx = c.b[0] - ax, by = c.b[1] - ay, bz = c.b[2] - az;
  const len2 = bx * bx + by * by + bz * bz || 1e-9;
  let t = ((px - ax) * bx + (py - ay) * by + (pz - az) * bz) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const sx = ax + bx * t, sy = ay + by * t, sz = az + bz * t;
  const ddx = px - sx, ddy = py - sy, ddz = pz - sz;
  const d = Math.hypot(ddx, ddy, ddz);
  if (d < 1e-9) { out[0] = sx; out[1] = sy + c.r; out[2] = sz; out[3] = 1; return out; }
  const k = c.r / d;
  out[0] = sx + ddx * k; out[1] = sy + ddy * k; out[2] = sz + ddz * k;
  out[3] = d < c.r ? 1 : 0;
  return out;
}

/* ── the world ───────────────────────────────────────────────────────────── */

/**
 * A world. `cups` are real recessed holes (the floor is open inside them, with
 * a rounded lip, a wall and a bottom); a cup goal is automatically one of
 * them. `triggers` are pickups the live ball can strike ({ id, c, r }).
 */
export function createWorld({ colliders = [], hazards = [], drafts = [], goal = null, bounds = null, killY = -6, cups = [], triggers = [] } = {}) {
  const allCups = [...cups];
  if (goal && goal.type === 'cup' && !allCups.some((c) => c.x === goal.x && c.z === goal.z)) {
    allCups.push({ x: goal.x, y: goal.y, z: goal.z, r: goal.r, depth: goal.depth ?? 0.3, goal: true });
  }
  return {
    colliders: colliders.map((c, i) => prepareCollider(c, i)),
    golfers: [],
    hazards,
    drafts,
    goal,
    bounds,
    killY,
    cups: allCups.map((c) => ({ depth: 0.3, ...c })),
    triggers: triggers.map((t) => ({ ...t })),
  };
}

/** Freeze waiting poses for the preview and shot. Keep these off the terrain
 * list so they never change ground probes, camera placement or worker indices. */
export function setWaitingGolfers(world, poses) {
  world.golfers = poses.map(({ player, x, y, z, scale = 1 }) => {
    const r = 0.25 * scale;
    return prepareCollider({
      type: 'capsule', player, surface: 'paper', r,
      a: [x, y + r, z], b: [x, y + 1.1 * scale - r, z],
    }, -2 - player);
  });
}

export function createBall(pos, { radius = PHYS.ballRadius, bounce = 1 } = {}) {
  return {
    r: radius,
    bounce,
    bite: 1,
    bounces: 0,
    triggered: new Set(),
    p: [pos[0], pos[1], pos[2]],
    v: [0, 0, 0],
    prev: [pos[0], pos[1], pos[2]],
    grounded: false,
    groundNormal: [0, 1, 0],
    surface: 'carpet',
    lastContact: null,
    stillFor: 0,
    moving: false,
    time: 0,
    windTime: 0,
    windInfluenced: false,
    fanLifted: false,
    trapBox: null,
    trapFor: 0,
    events: [],
    airborneFor: 0,
    acc: 0,
    contacts: 0,
    ceilingHit: false,
    landed: null,
  };
}

const tmp = [0, 0, 0, 0];

function inBox(p, z) {
  return Math.abs(p[0] - z.c[0]) <= z.h[0] && Math.abs(p[1] - z.c[1]) <= z.h[1] && Math.abs(p[2] - z.c[2]) <= z.h[2];
}

function inHazard(h, p, r = PHYS.ballRadius) {
  if (h.shape === 'circles') {
    if (p[1] > h.top + r * 1.6) return false;
    for (const c of h.circles) if (Math.hypot(p[0] - c[0], p[2] - c[1]) <= c[2]) return true;
    return false;
  }
  return inBox(p, h);
}

/**
 * Launch velocity for a frozen shot spec. Pure, shared with the preview and the
 * tests. `club` comes from GOLF_CLUBS; `power` 0..1.3; `accuracy` −1..1.
 */
export function launchVelocity(club, aim, power, accuracy = 0, { mult = 1 } = {}) {
  const p = Math.max(0, Math.min(1.3, Number(power) || 0));
  const over = Math.max(0, p - 1);
  const curve = Math.pow(Math.min(p, 1), club.curve || 1) + over * 0.6;
  // A power multiplier (the 2× perk) phases in between 8 % and 40 % power, so a
  // delicate tap putt stays a tap while every real shot gets the full multiplier.
  const m = Math.max(0.1, Number(mult) || 1);
  const ramp = Math.max(0, Math.min(1, (p - 0.08) / 0.32));
  const k = 1 + (m - 1) * ramp * ramp * (3 - 2 * ramp);
  const fullSwingBoost = club.id === 'putter' ? 1 : 1 + 0.12 * Math.max(0, Math.min(1, (p - 0.95) / 0.05));
  const speed = Math.min(PHYS.maxSpeed, (club.minSpeed + (club.maxSpeed - club.minSpeed) * curve) * k * fullSwingBoost);
  const err = Math.max(-1, Math.min(1, Number(accuracy) || 0));
  // Harder to control at the top: the same input error spreads more above 85 % power.
  const spread = club.spread * (1 + Math.max(0, p - 0.85) / 0.27 * (club.topSpread || 0));
  const yaw = aim + err * spread;
  const launch = club.launch * (1 - Math.abs(err) * 0.18);
  const h = Math.cos(launch) * speed;
  return [Math.sin(yaw) * h, Math.sin(launch) * speed, -Math.cos(yaw) * h];
}

export function strike(ball, velocity, { bite = 1, windTime = 0 } = {}) {
  ball.v = [velocity[0], velocity[1], velocity[2]];
  ball.bite = bite;
  ball.bounces = 0;
  ball.triggered = new Set();
  ball.moving = true;
  ball.stillFor = 0;
  ball.time = 0;
  ball.windTime = windTime;
  ball.windInfluenced = false;
  ball.fanLifted = false;
  ball.trapBox = null;
  ball.trapFor = 0;
  ball.grounded = false;
  ball.airborneFor = 0;
  ball.acc = 0;
  ball.ceilingHit = false;
  ball.landed = null;
  ball.events = [];
}

/** Is a floor contact at (x, y, z) inside an open cup mouth (so the floor is not there)? */
function inCupMouth(world, x, y, z) {
  for (const k of world.cups) {
    if (Math.abs(y - k.y) < 0.04 && Math.hypot(x - k.x, z - k.z) < k.r) return true;
  }
  return false;
}

function respond(ball, nx, ny, nz, surface, index, player) {
  const v = ball.v;
  const vn = v[0] * nx + v[1] * ny + v[2] * nz;
  const s = SURFACES[surface] || SURFACES.carpet;
  if (vn < 0) {
    if (player !== undefined) {
      // Reflect the normal with restitution 0.35, then absorb 40% of the rebound.
      const impulse = (1 + 0.35) * vn;
      v[0] = (v[0] - impulse * nx) * 0.6;
      v[1] = (v[1] - impulse * ny) * 0.6;
      v[2] = (v[2] - impulse * nz) * 0.6;
      const key = `bonk:${player}`;
      if (!ball.triggered.has(key)) {
        ball.triggered.add(key);
        ball.events.push({ type: 'bonk', player });
      }
      return;
    }
    // A low curb can return a slow roll. Keep the floor and cup lip thresholds intact.
    const curb = index >= 0 && Math.abs(ny) < 0.35 && ball.grounded;
    if (-vn > (curb ? 0.25 : PHYS.bounceSpeed)) {
      // A real bounce: reflect with restitution, lose some tangential speed.
      // A lofted wedge "bites" on its first landings: soft landing, little rollout.
      const bite = ball.bounces < 2 && ny > 0.55 ? ball.bite : 1;
      const tx = v[0] - vn * nx, ty = v[1] - vn * ny, tz = v[2] - vn * nz;
      const keep = 1 - Math.min(0.95, s.grip * bite) * Math.min(1, -vn / 6);
      let e = Math.min(0.82, s.restitution * ball.bounce) / (bite > 1 ? Math.sqrt(bite) : 1);
      if (curb) e = Math.max(e, Math.min(0.6, 0.55 / -vn));
      v[0] = tx * keep - vn * e * nx;
      v[1] = ty * keep - vn * e * ny;
      v[2] = tz * keep - vn * e * nz;
      ball.events.push({ type: 'impact', surface, strength: -vn, collider: index, t: ball.time, n: [nx, ny, nz] });
      if (ny > 0.55) ball.bounces += 1;
      if (ny < -0.5) ball.ceilingHit = true;
    } else {
      v[0] -= vn * nx; v[1] -= vn * ny; v[2] -= vn * nz;
    }
  }
}

/** The cup itself: a rounded lip, an inner wall and a bottom. */
function cupContacts(world, ball) {
  const p = ball.p, r = ball.r;
  let grounded = false;
  for (const k of world.cups) {
    const dx = p[0] - k.x, dz = p[2] - k.z;
    const d = Math.hypot(dx, dz);
    if (d > k.r + r || p[1] > k.y + r * 1.5 || p[1] < k.y - k.depth - r) continue;
    const ux = d > 1e-6 ? dx / d : 1, uz = d > 1e-6 ? dz / d : 0;
    // Rounded lip: the circle where the floor ends.
    const qx = k.x + ux * k.r, qy = k.y, qz = k.z + uz * k.r;
    let nx = p[0] - qx, ny = p[1] - qy, nz = p[2] - qz;
    const dl = Math.hypot(nx, ny, nz);
    if (dl < r && dl > 1e-6) {
      nx /= dl; ny /= dl; nz /= dl;
      const pen = r - dl;
      p[0] += nx * pen; p[1] += ny * pen; p[2] += nz * pen;
      respond(ball, nx, ny, nz, k.surface || 'plastic', -1);
      if (ny > 0.55) grounded = true;
    }
    // Inside the cup: the wall keeps the ball within, the bottom holds it.
    if (d < k.r && p[1] < k.y) {
      if (d + r > k.r) {
        const pen = d + r - k.r;
        p[0] -= ux * pen; p[2] -= uz * pen;
        respond(ball, -ux, 0, -uz, k.surface || 'plastic', -1);
      }
      const floorY = k.y - k.depth;
      if (p[1] - r < floorY) {
        p[1] = floorY + r;
        respond(ball, 0, 1, 0, 'felt', -1);
        grounded = true;
        ball.groundNormal = [0, 1, 0];
        ball.surface = 'felt';
      }
    }
  }
  return grounded;
}

function resolveContacts(world, ball, cands) {
  const r = ball.r;
  const p = ball.p, v = ball.v;
  let grounded = false;
  for (let iter = 0; iter < 3; iter += 1) {
    let any = false;
    for (let i = 0; i < cands.length; i += 1) {
      const c = cands[i];
      closestPoint(c, p[0], p[1], p[2], tmp, r + 0.05);
      // The floor is open over a cup mouth.
      if (world.cups.length && inCupMouth(world, tmp[0], tmp[1], tmp[2]) && p[1] - tmp[1] > -r) continue;
      let nx = p[0] - tmp[0], ny = p[1] - tmp[1], nz = p[2] - tmp[2];
      let d = Math.hypot(nx, ny, nz);
      if (tmp[3]) {
        // Centre inside the solid: push out along the nearest face normal.
        if (d < 1e-9) { nx = 0; ny = 1; nz = 0; } else { nx = -nx / d; ny = -ny / d; nz = -nz / d; }
        d = -d;
      } else {
        if (d >= r || d < 1e-9) continue;
        nx /= d; ny /= d; nz /= d;
      }
      const pen = r - d;
      p[0] += nx * pen; p[1] += ny * pen; p[2] += nz * pen;
      any = true;
      respond(ball, nx, ny, nz, c.surface, c.index, c.player);
      if (ny > 0.55) {
        grounded = true;
        ball.groundNormal = [nx, ny, nz];
        ball.surface = c.surface;
      }
      ball.lastContact = c.index;
    }
    if (!any) break;
  }
  if (world.cups.length && cupContacts(world, ball)) grounded = true;
  return grounded;
}

/** The visual fan head and the airflow use the same sweep and clock. */
export function fanBearing(fan, time) {
  return fan.yaw + Math.sin(time * 1.7 + fan.phase) * fan.sweep;
}

function applyDraft(draft, ball, dt) {
  const { p, v } = ball;
  if (draft.shape !== 'fan') {
    if (inBox(p, draft)) {
      v[0] += draft.force[0] * dt;
      v[1] += draft.force[1] * dt;
      v[2] += draft.force[2] * dt;
      ball.windInfluenced = true;
    }
    return;
  }
  const dx = p[0] - draft.c[0], dz = p[2] - draft.c[2];
  const dy = p[1] - draft.c[1];
  // Expand the plume with the grille, keeping the original ground clearance.
  const extra = ((draft.scale || 1) - 1) * 0.8;
  if (Math.abs(dx) > draft.range || Math.abs(dz) > draft.range || dy < -0.62 - extra || dy > 4.0) return;
  const bearing = fanBearing(draft, ball.windTime + ball.time);
  const ux = Math.sin(bearing), uz = Math.cos(bearing);
  const distance = dx * ux + dz * uz;
  if (distance < 0.25 || distance >= draft.range) return;
  const side = Math.abs(dx * uz - dz * ux);
  const width = 0.45 * (draft.scale || 1) + distance * 0.38;
  const lift = Math.abs(dy - distance * 0.16);
  const height = 1.0 + extra + distance * 0.27;
  const edge = Math.max(side / width, lift / height);
  if (edge >= 1) return;
  const profile = (1 - edge * edge) * Math.min(1, (draft.range - distance) / 2);
  const strength = profile * dt;
  v[0] += ux * 14 * strength;
  v[1] += 34 * strength;
  v[2] += uz * 14 * strength;
  ball.windInfluenced = true;
  if (!ball.fanLifted && profile * 34 > PHYS.gravity) {
    ball.fanLifted = true;
    ball.events.push({ type: 'fanLift' });
  }
}

function substep(world, ball, dt, cands) {
  const g = PHYS.gravity;
  const v = ball.v, p = ball.p;
  // Gravity, air drag and — only while airborne — any signposted draft.
  v[1] -= g * dt;
  if (!ball.grounded) {
    const k = Math.max(0, 1 - PHYS.drag * dt);
    v[0] *= k; v[1] *= k; v[2] *= k;
    for (const draft of world.drafts) applyDraft(draft, ball, dt);
  }
  p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
  const contact = resolveContacts(world, ball, cands);
  const normal = ball.groundNormal;
  const upward = v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2];
  // A ball rebounding from a surface is airborne even if its tangent speed is
  // very low. Static friction applies only while the ball is supported.
  const grounded = contact && upward < PHYS.bounceSpeed * 0.5;
  ball.grounded = grounded;
  if (contact && !ball.landed && ball.time > 0.03) ball.landed = { at: [p[0], p[1], p[2]], t: ball.time, ceiling: ball.ceilingHit };
  if (grounded) {
    const s = SURFACES[ball.surface] || SURFACES.carpet;
    const n = ball.groundNormal;
    const vn = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    let tx = v[0] - vn * n[0], ty = v[1] - vn * n[1], tz = v[2] - vn * n[2];
    const speed = Math.hypot(tx, ty, tz);
    // Gravity along the slope; if the surface can hold it, a slow ball stops dead.
    const slopeAcc = g * Math.sqrt(Math.max(0, 1 - n[1] * n[1]));
    if (speed < 0.12 && slopeAcc < s.hold) {
      v[0] = 0; v[1] = 0; v[2] = 0;
    } else if (speed > 1e-9) {
      const dec = (s.roll + s.rollK * speed) * dt;
      const k = speed > dec ? (speed - dec) / speed : 0;
      tx *= k; ty *= k; tz *= k;
      v[0] = tx + vn * n[0]; v[1] = ty + vn * n[1]; v[2] = tz + vn * n[2];
    }
  }
}

function pickupVisible(world, ball, pickup, distance) {
  // Nearby motion is already sampled at a fraction of the ball radius. Sample
  // the short line to the token too, including walls between ball and ring.
  const samples = Math.ceil(distance / 0.015);
  for (let i = 1; i <= samples; i += 1) {
    const t = i / samples;
    if (insideSolid(world, ball.p.map((value, axis) => value + (pickup.c[axis] - value) * t))) return false;
  }
  return true;
}

function candidatesFor(world, ball, dt) {
  const r = ball.r;
  const p = ball.p, v = ball.v;
  const pad = r + 0.05;
  const ex = Math.abs(v[0]) * dt + pad, ey = Math.abs(v[1]) * dt + PHYS.gravity * dt * dt + pad, ez = Math.abs(v[2]) * dt + pad;
  const x0 = p[0] - ex, x1 = p[0] + ex, y0 = p[1] - ey, y1 = p[1] + ey, z0 = p[2] - ez, z1 = p[2] + ez;
  const out = [];
  for (const list of [world.colliders, world.golfers]) for (const c of list) {
    const a = c.aabb;
    if (a[3] < x0 || a[0] > x1 || a[4] < y0 || a[1] > y1 || a[5] < z0 || a[2] > z1) continue;
    out.push(c);
  }
  return out;
}

/** Goal capture: an explicit volume and speed rule per target type. */
export function checkGoal(goal, ball) {
  if (!goal) return false;
  const p = ball.p, v = ball.v, r = ball.r ?? PHYS.ballRadius;
  const hs = Math.hypot(v[0], v[2]);
  if (goal.type === 'cup') {
    // A real drop: the ball has fallen through the open lip, below the rim.
    // (Grazing or very fast balls hit the far lip and can pop back out.)
    const d = Math.hypot(p[0] - goal.x, p[2] - goal.z);
    return d < goal.r && p[1] < goal.y - r * 0.45;
  }
  if (goal.type === 'zone') {
    return inBox(p, goal) && ball.grounded && hs <= (goal.captureSpeed || 3.2);
  }
  return false;
}

function outOfBounds(world, p) {
  if (p[1] < world.killY) return true;
  const b = world.bounds;
  if (!b) return false;
  return p[0] < b[0] || p[0] > b[2] || p[2] < b[1] || p[2] > b[3];
}

/**
 * Advance one fixed step. Returns null while moving, or an outcome:
 * { type: 'holed' | 'rest' | 'hazard' | 'oob' | 'fault', ... }.
 */
export function stepBall(world, ball, dt = PHYS.step) {
  if (!ball.moving) return null;
  ball.prev[0] = ball.p[0]; ball.prev[1] = ball.p[1]; ball.prev[2] = ball.p[2];
  const r = ball.r;
  const speed = Math.hypot(ball.v[0], ball.v[1], ball.v[2]);
  const n = Math.max(1, Math.min(PHYS.maxSubsteps, Math.ceil((speed * dt) / (r * PHYS.maxTravel))));
  const h = dt / n;
  const cands = candidatesFor(world, ball, dt);
  for (let i = 0; i < n; i += 1) {
    substep(world, ball, h, cands);
    ball.time += h;
    // Pickups are swept every substep, so a fast ball cannot skip one; each fires once per shot.
    for (const t of world.triggers) {
      if (ball.triggered.has(t.id)) continue;
      const distance = Math.hypot(ball.p[0] - t.c[0], ball.p[1] - t.c[1], ball.p[2] - t.c[2]);
      if (distance < t.r + r && pickupVisible(world, ball, t, distance)) {
        ball.triggered.add(t.id);
        ball.events.push({ type: 'trigger', id: t.id, t: ball.time, at: [...ball.p] });
      }
    }
    if (checkGoal(world.goal, ball)) {
      ball.moving = false;
      return { type: 'holed', at: [...ball.p], t: ball.time };
    }
    if (outOfBounds(world, ball.p)) {
      ball.moving = false;
      return { type: 'oob', at: [...ball.p], t: ball.time };
    }
    if (ball.grounded) {
      for (const hz of world.hazards) {
        if (inHazard(hz, ball.p, r)) {
          ball.moving = false;
          return { type: 'hazard', hazard: hz.id, label: hz.label, at: [...ball.p], t: ball.time };
        }
      }
    }
  }
  if (!ball.grounded) ball.airborneFor += dt; else ball.airborneFor = 0;
  // Settled = grounded and slow for a sustained interval (never the top of an arc).
  const s = Math.hypot(ball.v[0], ball.v[1], ball.v[2]);
  // Still only where the surface can hold it: the top of a roll-back on a steep slope is not rest.
  const gn = ball.groundNormal;
  const holds = PHYS.gravity * Math.sqrt(Math.max(0, 1 - gn[1] * gn[1])) < (SURFACES[ball.surface] || SURFACES.carpet).hold;
  if (ball.grounded && holds && s < PHYS.settleSpeed) {
    ball.stillFor += dt;
    ball.v[0] = 0; ball.v[1] = 0; ball.v[2] = 0;
  } else ball.stillFor = 0;
  if (ball.stillFor >= PHYS.settleTime) {
    ball.moving = false;
    return { type: 'rest', at: [...ball.p], surface: ball.surface, t: ball.time };
  }
  // Trapped: jiggling inside a tiny box without settling.
  const tb = ball.trapBox;
  if (!tb || Math.hypot(ball.p[0] - tb[0], ball.p[1] - tb[1], ball.p[2] - tb[2]) > r * 1.5) {
    ball.trapBox = [...ball.p];
    ball.trapFor = 0;
  } else {
    ball.trapFor += dt;
  }
  if (ball.trapFor > PHYS.trapTime || ball.time > PHYS.faultTime) {
    ball.moving = false;
    return { type: 'fault', at: [...ball.p], t: ball.time };
  }
  return null;
}

/**
 * Fixed-timestep driver with bounded catch-up. Returns the outcome (if any)
 * and an interpolation alpha for rendering between prev and p.
 */
export function advance(world, ball, frameDt, onOutcome) {
  ball.acc += Math.min(PHYS.maxCatchUp, Math.max(0, frameDt));
  let outcome = null;
  while (ball.acc >= PHYS.step && ball.moving) {
    ball.acc -= PHYS.step;
    outcome = stepBall(world, ball, PHYS.step);
    if (outcome) { ball.acc = 0; onOutcome?.(outcome); break; }
  }
  return { outcome, alpha: ball.moving ? ball.acc / PHYS.step : 1 };
}

/**
 * Run a shot to completion headlessly (tests, the bot, the preview). Records
 * an optional sparse path. `until: 'land'` stops at the first ground contact.
 */
export function simulate(world, start, velocity, { maxTime = 40, record = false, until = null, every = 4, radius, bite = 1, bounce = 1, windTime = 0 } = {}) {
  const ball = createBall(start, { radius, bounce });
  strike(ball, velocity, { bite, windTime });
  const path = record ? [[...ball.p]] : null;
  let steps = 0, firstLand = null, outcome = null;
  const maxSteps = Math.ceil(maxTime / PHYS.step);
  while (steps < maxSteps) {
    outcome = stepBall(world, ball, PHYS.step);
    steps += 1;
    if (record && (steps % every === 0 || outcome)) path.push([...ball.p]);
    if (!firstLand && ball.landed) {
      firstLand = ball.landed;
      if (until === 'land') break;
    }
    if (outcome) break;
  }
  return { outcome: outcome || (until === 'land' ? null : { type: 'fault', at: [...ball.p] }), path, firstLand, ball, ceilingHit: ball.ceilingHit };
}

/** Height of the walkable surface under (x, z), for placing balls and golfers. */
export function groundHeight(world, x, z, fromY = 40) {
  let best = -Infinity;
  for (const c of world.colliders) {
    const a = c.aabb;
    if (x < a[0] || x > a[3] || z < a[2] || z > a[5]) continue;
    const top = Math.min(a[4], fromY);
    if (top <= best) continue;
    // March a vertical probe down until it enters the solid, then refine.
    let y = top + 0.001, hit = null;
    for (; y >= a[1] - 0.05; y -= 0.04) {
      closestPoint(c, x, y, z, tmp);
      if (tmp[3]) { hit = y; break; }
    }
    if (hit === null) continue;
    let lo = hit, hi = hit + 0.04;
    for (let i = 0; i < 16; i += 1) {
      const mid = (lo + hi) / 2;
      closestPoint(c, x, mid, z, tmp);
      if (tmp[3]) lo = mid; else hi = mid;
    }
    if (lo > best) best = lo;
  }
  return best;
}

/** At paper-golfer scale. The pose depends on the lie, never the camera or aim. */
export function waitingGolferPose(world, ball, goal) {
  const [bx, by, bz] = ball.p;
  const floor = by - (ball.radius ?? PHYS.ballRadius);
  const angle = Math.atan2(goal.x - bx, bz - goal.z);
  // Try the opposite side on narrow ledges or against furniture.
  for (const side of [-0.6, 0.6]) {
    const x = bx + side * Math.cos(angle), z = bz + side * Math.sin(angle);
    const y = groundHeight(world, x, z, floor + 1);
    if (Math.abs(y - floor) < 0.6 && !insideSolid(world, [x, y + 0.3, z], 0.25)) {
      return { x, y, z, yaw: Math.atan2(goal.x - x, goal.z - z) };
    }
  }
  return { x: bx - 0.6 * Math.sin(angle), y: floor, z: bz + 0.6 * Math.cos(angle), yaw: Math.PI - angle };
}

/** Is the point inside any collider (a placement sanity check)? */
export function insideSolid(world, p, margin = 0) {
  for (const c of world.colliders) {
    const a = c.aabb;
    if (p[0] < a[0] - margin || p[0] > a[3] + margin || p[1] < a[1] - margin || p[1] > a[4] + margin || p[2] < a[2] - margin || p[2] > a[5] + margin) continue;
    closestPoint(c, p[0], p[1], p[2], tmp);
    if (tmp[3]) return true;
    if (margin > 0 && Math.hypot(p[0] - tmp[0], p[1] - tmp[1], p[2] - tmp[2]) < margin) return true;
  }
  return false;
}
