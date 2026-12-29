/**
 * Fold Bodies — a small impulse solver for scraps of paper.
 *
 * Adapted from the shape of JoltPhysics (MIT, vendored at
 * `vendor/third_party/jolt-physics`): bodies keep linear and angular state,
 * contacts are resolved with impulses, penetration is corrected positionally,
 * and resting bodies fall asleep instead of jittering forever. This is a 2D
 * disc/box solver, deliberately much smaller than Jolt — the arcade needs
 * confetti that lands, stacks and settles, not a full rigid-body engine.
 *
 * Units are the game's own pixels and seconds. Everything is allocation-free
 * per step except the (small) internal contact list reused between frames.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** One moving piece of paper: a disc with a little spin for the crease. */
export class PaperBody {
  constructor({
    x = 0, y = 0, r = 4, vx = 0, vy = 0, mass = 1,
    restitution = 0.42, friction = 0.32, drag = 0.12,
    angle = 0, spin = 0, color = '#f8f2e2', data = null,
  } = {}) {
    this.x = x;
    this.y = y;
    this.r = Math.max(0.5, r);
    this.vx = vx;
    this.vy = vy;
    this.mass = Math.max(0.0001, mass);
    this.invMass = 1 / this.mass;
    this.restitution = clamp(restitution, 0, 1);
    this.friction = clamp(friction, 0, 1);
    this.drag = Math.max(0, drag);
    this.angle = angle;
    this.spin = spin;
    this.color = color;
    this.data = data;
    this.sleeping = false;
    this.rest = 0;
    this.age = 0;
    this.grounded = false;
  }

  wake() {
    this.sleeping = false;
    this.rest = 0;
  }
}

/**
 * The world: gravity, a floor, optional side walls, static pegs and the
 * moving bodies. `step` is fixed-ish: the caller passes the frame delta and
 * the solver splits it into substeps no larger than 1/90 s.
 */
export class PaperPhysics {
  constructor({
    gravity = 1500, floor = null, ceiling = null, left = null, right = null,
    iterations = 4, maxBodies = 260, sleepSpeed = 7, restitutionScale = 1,
  } = {}) {
    this.gravity = gravity;
    this.floor = floor;
    this.ceiling = ceiling;
    this.left = left;
    this.right = right;
    this.iterations = iterations;
    this.maxBodies = maxBodies;
    this.sleepSpeed = sleepSpeed;
    this.restitutionScale = restitutionScale;
    this.bodies = [];
    this.pegs = [];
    this.boxes = [];
    this.time = 0;
    this._contacts = [];
  }

  add(body) {
    if (!(body instanceof PaperBody)) body = new PaperBody(body);
    this.bodies.push(body);
    if (this.bodies.length > this.maxBodies) this.bodies.shift();
    return body;
  }

  /** A static circle, e.g. the rim of a hoop or a pin knob. */
  peg(x, y, r, { restitution = 0.55, friction = 0.3 } = {}) {
    const p = { x, y, r, restitution, friction };
    this.pegs.push(p);
    return p;
  }

  /** A static axis-aligned box; circles are pushed out of it. */
  box(x, y, w, h, { restitution = 0.35, friction = 0.34 } = {}) {
    const b = { x, y, w, h, restitution, friction };
    this.boxes.push(b);
    return b;
  }

  remove(body) {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
  }

  clear() {
    this.bodies.length = 0;
    this.pegs.length = 0;
    this.boxes.length = 0;
  }

  step(dt) {
    if (!(dt > 0)) return;
    const frame = Math.min(dt, 0.05);
    const steps = Math.max(1, Math.min(4, Math.ceil(frame / (1 / 90))));
    const h = frame / steps;
    for (let s = 0; s < steps; s += 1) this.substep(h);
    this.time += frame;
  }

  substep(dt) {
    const bodies = this.bodies;
    for (const b of bodies) {
      b.age += dt;
      if (b.sleeping) continue;
      // A body already resting on the floor does not keep accumulating gravity:
      // otherwise it re-penetrates every substep and never gets to sleep.
      const resting = b.grounded && Math.hypot(b.vx, b.vy) < this.sleepSpeed * 3;
      if (!resting) b.vy += this.gravity * dt;
      b.grounded = false;
      b.vx *= 1 - Math.min(0.5, b.drag * dt);
      b.vy *= 1 - Math.min(0.5, b.drag * dt * 0.35);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      b.spin *= 1 - Math.min(0.6, 1.8 * dt);
    }

    for (const b of bodies) {
      if (b.sleeping) continue;
      this.bounds(b);
    }

    for (let it = 0; it < this.iterations; it += 1) {
      this.solvePairs();
      for (const b of bodies) {
        if (b.sleeping) continue;
        this.solvePegs(b);
        this.solveBoxes(b);
      }
    }

    for (const b of bodies) {
      if (b.sleeping) continue;
      const speed = Math.hypot(b.vx, b.vy);
      if (speed < this.sleepSpeed * (b.grounded ? 3 : 1)) {
        b.rest += dt;
        if (b.rest > 0.45) {
          b.sleeping = true;
          b.vx = 0;
          b.vy = 0;
          b.spin = 0;
        }
      } else {
        b.rest = 0;
      }
      if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) {
        b.sleeping = true;
        b.vx = 0;
        b.vy = 0;
      }
    }
  }

  bounds(b) {
    const rest = b.restitution * this.restitutionScale;
    if (this.floor !== null && b.y + b.r > this.floor) {
      const impact = b.vy;
      b.y = this.floor - b.r;
      b.grounded = true;
      if (impact > 30) {
        b.vy = -impact * rest;
        b.vx *= 1 - b.friction * 0.55;
        b.spin += b.vx * 0.004;
        if (b.vy > 0) b.vy = 0;
        b.wake();
      } else {
        // A low-speed contact is resting, not an impact: keep the body awake
        // long enough for the sleep timer below to do its job.
        if (b.vy > 0) b.vy = 0;
        b.vx *= 1 - b.friction * 0.2;
      }
    }
    if (this.ceiling !== null && b.y - b.r < this.ceiling) {
      b.y = this.ceiling + b.r;
      if (b.vy < 0) b.vy = -b.vy * rest;
    }
    if (this.left !== null && b.x - b.r < this.left) {
      b.x = this.left + b.r;
      if (b.vx < 0) b.vx = -b.vx * rest;
    }
    if (this.right !== null && b.x + b.r > this.right) {
      b.x = this.right - b.r;
      if (b.vx > 0) b.vx = -b.vx * rest;
    }
  }

  solvePairs() {
    const bodies = this.bodies;
    for (let i = 0; i < bodies.length; i += 1) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j += 1) {
        const b = bodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const rr = a.r + b.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr) continue;
        const d = Math.sqrt(d2) || 0.0001;
        const nx = dx / d;
        const ny = dy / d;
        const pen = rr - d;
        const inv = a.invMass + b.invMass;
        if (inv <= 0) continue;
        a.x -= nx * pen * (a.invMass / inv);
        a.y -= ny * pen * (a.invMass / inv);
        b.x += nx * pen * (b.invMass / inv);
        b.y += ny * pen * (b.invMass / inv);
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const vn = rvx * nx + rvy * ny;
        if (vn > 0) continue;
        const e = Math.min(a.restitution, b.restitution);
        const jn = (-(1 + e) * vn) / inv;
        a.vx -= nx * jn * a.invMass;
        a.vy -= ny * jn * a.invMass;
        b.vx += nx * jn * b.invMass;
        b.vy += ny * jn * b.invMass;
        // tangential friction: scraps drag on each other, they do not slide forever
        const tx = -ny;
        const ty = nx;
        const vt = rvx * tx + rvy * ty;
        const mu = (a.friction + b.friction) * 0.5;
        const jt = clamp(-vt / (inv || 1), -Math.abs(jn) * mu, Math.abs(jn) * mu);
        a.vx -= tx * jt * a.invMass;
        a.vy -= ty * jt * a.invMass;
        b.vx += tx * jt * b.invMass;
        b.vy += ty * jt * b.invMass;
        if (Math.abs(vn) > 24) {
          a.wake();
          b.wake();
        }
      }
    }
  }

  solvePegs(b) {
    for (const p of this.pegs) {
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      const rr = b.r + p.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      const d = Math.sqrt(d2) || 0.0001;
      const nx = d2 > 1e-8 ? dx / d : 1;
      const ny = d2 > 1e-8 ? dy / d : 0;
      b.x = p.x + nx * rr;
      b.y = p.y + ny * rr;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        const e = Math.min(b.restitution, p.restitution);
        b.vx -= (1 + e) * vn * nx;
        b.vy -= (1 + e) * vn * ny;
        const tx = -ny;
        const ty = nx;
        const vt = b.vx * tx + b.vy * ty;
        b.vx -= tx * vt * p.friction;
        b.vy -= ty * vt * p.friction;
      }
      b.wake();
    }
  }

  solveBoxes(b) {
    for (const box of this.boxes) {
      const x0 = box.x - box.w / 2;
      const x1 = box.x + box.w / 2;
      const y0 = box.y - box.h / 2;
      const y1 = box.y + box.h / 2;
      const cx = clamp(b.x, x0, x1);
      const cy = clamp(b.y, y0, y1);
      const dx = b.x - cx;
      const dy = b.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > b.r * b.r) continue;
      let nx;
      let ny;
      let d;
      if (d2 > 0.000001) {
        d = Math.sqrt(d2);
        nx = dx / d;
        ny = dy / d;
      } else {
        // centre inside the box: push out along the nearest face
        const l = b.x - x0;
        const r = x1 - b.x;
        const t = b.y - y0;
        const bt = y1 - b.y;
        const m = Math.min(l, r, t, bt);
        nx = m === l ? -1 : m === r ? 1 : 0;
        ny = m === t ? -1 : m === bt ? 1 : 0;
        d = -m;
      }
      const pen = b.r - d;
      if (pen < 0) continue;
      b.x += nx * pen;
      b.y += ny * pen;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        const e = Math.min(b.restitution, box.restitution);
        b.vx -= (1 + e) * vn * nx;
        b.vy -= (1 + e) * vn * ny;
        const tx = -ny;
        const ty = nx;
        const vt = b.vx * tx + b.vy * ty;
        b.vx -= tx * vt * box.friction;
        b.vy -= ty * vt * box.friction;
      }
      b.wake();
    }
  }
}

/** Drop a body at (x, y) with a random-ish shove; the confetti helper. */
export function tossBody(rand, {
  x, y, r = 4, speed = 240, angle = null, spread = Math.PI * 2,
  vx = 0, vy = 0, ...rest
} = {}) {
  const a = angle === null ? rand() * Math.PI * 2 : angle + (rand() - 0.5) * spread;
  const s = speed * (0.4 + rand() * 0.8);
  return new PaperBody({
    x, y, r,
    vx: vx + Math.cos(a) * s,
    vy: vy + Math.sin(a) * s,
    spin: (rand() - 0.5) * 14,
    angle: rand() * Math.PI * 2,
    ...rest,
  });
}
