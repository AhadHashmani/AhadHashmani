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
  } else {
    throw new Error(`unknown collider type ${c.type}`);
  }
  return out;
}

/** Closest point on a collider to p; writes into out = [x,y,z,inside]. */
function closestPoint(c, px, py, pz, out) {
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

export function createWorld({ colliders = [], hazards = [], drafts = [], goal = null, bounds = null, killY = -6 } = {}) {
  return {
    colliders: colliders.map((c, i) => prepareCollider(c, i)),
    hazards,
    drafts,
    goal,
    bounds,
    killY,
  };
}

export function createBall(pos) {
  return {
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

function inHazard(h, p) {
  if (h.shape === 'circles') {
    if (p[1] > h.top + PHYS.ballRadius * 1.6) return false;
    for (const c of h.circles) if (Math.hypot(p[0] - c[0], p[2] - c[1]) <= c[2]) return true;
    return false;
  }
  return inBox(p, h);
}

/**
 * Launch velocity for a frozen shot spec. Pure, shared with the preview and the
 * tests. `club` comes from GOLF_CLUBS; `power` 0..1.1; `accuracy` −1..1.
 */
export function launchVelocity(club, aim, power, accuracy = 0) {
  const p = Math.max(0, Math.min(1.12, Number(power) || 0));
  const over = Math.max(0, p - 1);
  const curve = Math.pow(Math.min(p, 1), club.curve || 1) + over * 0.6;
  const speed = club.minSpeed + (club.maxSpeed - club.minSpeed) * curve;
  const err = Math.max(-1, Math.min(1, Number(accuracy) || 0));
  const yaw = aim + err * club.spread;
  const launch = club.launch * (1 - Math.abs(err) * 0.18);
  const h = Math.cos(launch) * speed;
  return [Math.sin(yaw) * h, Math.sin(launch) * speed, -Math.cos(yaw) * h];
}

export function strike(ball, velocity) {
  ball.v = [velocity[0], velocity[1], velocity[2]];
  ball.moving = true;
  ball.stillFor = 0;
  ball.time = 0;
  ball.trapBox = null;
  ball.trapFor = 0;
  ball.grounded = false;
  ball.airborneFor = 0;
  ball.acc = 0;
  ball.ceilingHit = false;
  ball.landed = null;
  ball.events = [];
}

function resolveContacts(world, ball, cands) {
  const r = PHYS.ballRadius;
  const p = ball.p, v = ball.v;
  let grounded = false;
  for (let iter = 0; iter < 3; iter += 1) {
    let any = false;
    for (let i = 0; i < cands.length; i += 1) {
      const c = cands[i];
      closestPoint(c, p[0], p[1], p[2], tmp);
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
      const vn = v[0] * nx + v[1] * ny + v[2] * nz;
      const s = SURFACES[c.surface] || SURFACES.carpet;
      if (vn < 0) {
        if (-vn > PHYS.bounceSpeed) {
          // A real bounce: reflect with restitution, lose some tangential speed.
          const tx = v[0] - vn * nx, ty = v[1] - vn * ny, tz = v[2] - vn * nz;
          const keep = 1 - s.grip * Math.min(1, -vn / 6);
          const e = s.restitution;
          v[0] = tx * keep - vn * e * nx;
          v[1] = ty * keep - vn * e * ny;
          v[2] = tz * keep - vn * e * nz;
          ball.events.push({ type: 'impact', surface: c.surface, strength: -vn, collider: c.index, t: ball.time, n: [nx, ny, nz] });
          if (ny < -0.5) ball.ceilingHit = true;
        } else {
          v[0] -= vn * nx; v[1] -= vn * ny; v[2] -= vn * nz;
        }
      }
      if (ny > 0.55) {
        grounded = true;
        ball.groundNormal = [nx, ny, nz];
        ball.surface = c.surface;
      }
      ball.lastContact = c.index;
    }
    if (!any) break;
  }
  return grounded;
}

function substep(world, ball, dt, cands) {
  const g = PHYS.gravity;
  const v = ball.v, p = ball.p;
  // Gravity, air drag and — only while airborne — any signposted draft.
  v[1] -= g * dt;
  if (!ball.grounded) {
    const k = Math.max(0, 1 - PHYS.drag * dt);
    v[0] *= k; v[1] *= k; v[2] *= k;
    for (const d of world.drafts) {
      if (inBox(p, d)) { v[0] += d.force[0] * dt; v[1] += d.force[1] * dt; v[2] += d.force[2] * dt; }
    }
  }
  p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
  const grounded = resolveContacts(world, ball, cands);
  ball.grounded = grounded;
  if (grounded && !ball.landed && ball.time > 0.03) ball.landed = { at: [p[0], p[1], p[2]], t: ball.time, ceiling: ball.ceilingHit };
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

function candidatesFor(world, ball, dt) {
  const r = PHYS.ballRadius;
  const p = ball.p, v = ball.v;
  const pad = r + 0.05;
  const ex = Math.abs(v[0]) * dt + pad, ey = Math.abs(v[1]) * dt + PHYS.gravity * dt * dt + pad, ez = Math.abs(v[2]) * dt + pad;
  const x0 = p[0] - ex, x1 = p[0] + ex, y0 = p[1] - ey, y1 = p[1] + ey, z0 = p[2] - ez, z1 = p[2] + ez;
  const out = [];
  for (const c of world.colliders) {
    const a = c.aabb;
    if (a[3] < x0 || a[0] > x1 || a[4] < y0 || a[1] > y1 || a[5] < z0 || a[2] > z1) continue;
    out.push(c);
  }
  return out;
}

/** Goal capture: an explicit volume and speed rule per target type. */
export function checkGoal(goal, ball) {
  if (!goal) return false;
  const p = ball.p, v = ball.v, r = PHYS.ballRadius;
  const hs = Math.hypot(v[0], v[2]);
  if (goal.type === 'cup') {
    // The centre must be over the opening, at rolling height, slow enough to drop.
    const d = Math.hypot(p[0] - goal.x, p[2] - goal.z);
    const level = Math.abs(p[1] - (goal.y + r)) < 0.05;
    return d <= goal.r - r * 0.25 && level && hs <= (goal.captureSpeed || 3.4) && v[1] < 1.2;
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
  const r = PHYS.ballRadius;
  const speed = Math.hypot(ball.v[0], ball.v[1], ball.v[2]);
  const n = Math.max(1, Math.min(PHYS.maxSubsteps, Math.ceil((speed * dt) / (r * PHYS.maxTravel))));
  const h = dt / n;
  const cands = candidatesFor(world, ball, dt);
  for (let i = 0; i < n; i += 1) {
    substep(world, ball, h, cands);
    ball.time += h;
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
        if (inHazard(hz, ball.p)) {
          ball.moving = false;
          return { type: 'hazard', hazard: hz.id, label: hz.label, at: [...ball.p], t: ball.time };
        }
      }
    }
  }
  if (!ball.grounded) ball.airborneFor += dt; else ball.airborneFor = 0;
  // Settled = grounded and slow for a sustained interval (never the top of an arc).
  const s = Math.hypot(ball.v[0], ball.v[1], ball.v[2]);
  if (ball.grounded && s < PHYS.settleSpeed) {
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
export function simulate(world, start, velocity, { maxTime = 40, record = false, until = null, every = 4 } = {}) {
  const ball = createBall(start);
  strike(ball, velocity);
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

/** Is the point inside any collider (a placement sanity check)? */
export function insideSolid(world, p, margin = 0) {
  for (const c of world.colliders) {
    closestPoint(c, p[0], p[1], p[2], tmp);
    if (tmp[3]) return true;
    if (margin > 0 && Math.hypot(p[0] - tmp[0], p[1] - tmp[1], p[2] - tmp[2]) < margin) return true;
  }
  return false;
}
