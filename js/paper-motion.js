/**
 * Paper motion: clips, tired hinges, and the set of a crease.
 *
 * The athletes in Paper League are cut from card, so they do not move like
 * rubber. Every limb hinge is a damped angular spring: it chases the pose the
 * game asks for, overshoots a little, and folds along a crease that remembers
 * the last hard bend. The spring constants come from Origami Simulator's
 * crease model (MIT © Amanda Ghassaei):
 *
 *   k = stiffness * crease length
 *   c = percentDamping * 2 * sqrt(k * mass)
 *
 * The clip format is modelled on the part of a Blender glTF action that
 * matters here: named channels, times in seconds, linear keys and a loop flag.
 * It is a small in-memory schema, not a glTF loader.
 * `paper-wing.js` turns the same idea into real THREE.AnimationClips for the
 * plane; a real Blender-authored .glb can replace those tracks later without
 * changing the mixer or the runtime contract.
 *
 * Nothing in this module touches the DOM. It is safe to import from tests.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

/* ── clips ──────────────────────────────────────────────────────────────── */

/**
 * A track is [seconds, value] pairs, sorted by time. This is deliberately the
 * same shape as a glTF sampler, just with the accessor already inlined.
 */
function track(points) {
  return points.map(([time, value]) => [Number(time), Number(value)]);
}

/**
 * Authored equivalents of Blender actions. `idle` is the breathing loop;
 * `ready` is the small crouch before a serve; `swing` follows the bat/racket
 * through contact; `pickup` is the phone lift used by the motion tutorial.
 *
 * This is the 2D athlete's table. The plane's node-relative tracks live in
 * `paper-wing-clips.js` because they address wings and a fin rather than an
 * athlete's arm channels.
 */
export const PAPER_CLIPS = {
  idle: {
    duration: 2.4,
    loop: true,
    tracks: {
      lean: track([[0, 0.05], [0.6, 0.1], [1.2, 0.04], [1.8, 0.09], [2.4, 0.05]]),
      armR: track([[0, -0.27], [0.8, -0.31], [1.6, -0.25], [2.4, -0.27]]),
      armL: track([[0, 0.35], [0.8, 0.31], [1.6, 0.39], [2.4, 0.35]]),
      squash: track([[0, 0], [1.2, 0.035], [2.4, 0]]),
    },
  },
  ready: {
    duration: 0.72,
    loop: true,
    tracks: {
      // First and last keys match so a repeat at the ready line does not pop.
      lean: track([[0, 0.08], [0.3, 0.22], [0.72, 0.08]]),
      armR: track([[0, -0.35], [0.36, -0.7], [0.72, -0.35]]),
      armL: track([[0, 0.4], [0.36, 0.5], [0.72, 0.4]]),
      squash: track([[0, 0.04], [0.36, 0.22], [0.72, 0.04]]),
    },
  },
  swing: {
    duration: 0.42,
    loop: false,
    tracks: {
      lean: track([[0, 0], [0.1, -0.18], [0.22, 0.34], [0.32, 0.2], [0.42, 0.05]]),
      armR: track([[0, -1.1], [0.06, -1.45], [0.2, 1.9], [0.32, 1.35], [0.42, 0.6]]),
      armL: track([[0, 0.3], [0.1, 0.58], [0.24, -0.3], [0.42, 0.1]]),
      squash: track([[0, 0], [0.2, 0.55], [0.42, 0.04]]),
    },
  },
  pickup: {
    duration: 1.35,
    loop: false,
    tracks: {
      // The phone starts pointing down, the wrist turns it upright, then the
      // body rises into the release. The motion reader uses the same beats.
      lean: track([[0, 0.28], [0.4, 0.35], [0.82, 0.1], [1.1, -0.12], [1.35, 0]]),
      armR: track([[0, 0.1], [0.32, -0.15], [0.64, -1.45], [0.86, -1.7], [1.35, -0.3]]),
      armL: track([[0, 0.2], [0.4, 0.4], [0.76, -0.2], [1.35, 0.35]]),
      squash: track([[0, 0.2], [0.35, 0.3], [0.75, -0.08], [1.35, 0]]),
    },
  },
  celebrate: {
    duration: 1.1,
    loop: false,
    tracks: {
      lean: track([[0, 0], [0.25, -0.2], [0.55, 0.12], [1.1, 0]]),
      armR: track([[0, -0.3], [0.2, -2.3], [0.58, -2.55], [1.1, -0.3]]),
      armL: track([[0, 0.35], [0.24, -2.1], [0.6, -2.4], [1.1, 0.35]]),
      squash: track([[0, 0], [0.2, -0.18], [0.52, 0.1], [1.1, 0]]),
    },
  },
};

/** One value from a keyed track, holding the first/last value at the ends. */
export function sampleTrack(points, time) {
  if (!Array.isArray(points) || points.length === 0) return 0;
  const t = Number(time) || 0;
  if (t <= points[0][0]) return points[0][1];
  if (t >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 1; i < points.length; i += 1) {
    const [t1, v1] = points[i];
    if (t > t1) continue;
    const [t0, v0] = points[i - 1];
    if (t1 === t0) return v1;
    // Linear interpolation is what glTF's default sampler uses, so the 2D
    // reader and THREE's NumberKeyframeTrack agree on clip timing.
    return lerp(v0, v1, (t - t0) / (t1 - t0));
  }
  return points[points.length - 1][1];
}

/**
 * Sample an authored clip. Loops are wrapped (the last key equals the first
 * for a seamless idle), and non-looping clips clamp on their final pose.
 */
export function sampleClip(name, time) {
  const clip = PAPER_CLIPS[name];
  if (!clip) return {};
  let t = Number(time) || 0;
  if (clip.loop && clip.duration > 0) {
    t = ((t % clip.duration) + clip.duration) % clip.duration;
  } else {
    t = clamp(t, 0, clip.duration);
  }
  const out = {};
  for (const [channel, points] of Object.entries(clip.tracks)) {
    out[channel] = sampleTrack(points, t);
  }
  return out;
}

/* ── hinges ─────────────────────────────────────────────────────────────── */

/**
 * A single paper hinge. `angle` is radians relative to its neutral fold,
 * `strain` is the visible crease at this instant and `memory` is the part of
 * the crease that has not sprung all the way back.
 */
export class Hinge {
  constructor({
    rest = 0,
    stiffness = 150,
    length = 0.32,
    mass = 0.28,
    damping = 0.72,
    limit = 2.6,
    plasticity = 0.12,
  } = {}) {
    this.rest = rest;
    this.angle = rest;
    this.velocity = 0;
    this.target = rest;
    this.stiffness = stiffness;
    this.length = length;
    this.mass = mass;
    this.damping = damping;
    this.limit = limit;
    this.plasticity = plasticity;
    this.strain = 0;
    this.memory = 0;
  }

  /** Advance one display frame. Sub-steps keep a 30 Hz tab from exploding. */
  step(target, dt) {
    const goal = clamp(Number.isFinite(target) ? target : this.rest, -this.limit, this.limit);
    const step = clamp(Number(dt) || 0, 0, 0.05);
    if (step <= 0) {
      this.target = goal;
      return this.angle;
    }
    // Origami Simulator's crease scale: longer folds are stiffer, and the
    // damping is a fraction of critical damping, so a paper fold never
    // oscillates forever.
    const k = Math.max(8, this.stiffness * this.length);
    const c = this.damping * 2 * Math.sqrt(k * this.mass);
    const substeps = Math.min(5, Math.max(1, Math.ceil(step / (1 / 120))));
    const h = step / substeps;
    for (let i = 0; i < substeps; i += 1) {
      const force = (goal - this.angle) * k - this.velocity * c;
      this.velocity += (force / this.mass) * h;
      this.angle += this.velocity * h;
      if (this.angle > this.limit || this.angle < -this.limit) {
        this.angle = clamp(this.angle, -this.limit, this.limit);
        this.velocity *= -0.18;
      }
    }
    this.target = goal;
    const bend = Math.abs(this.angle - this.rest);
    this.strain = clamp((bend - 0.38) / 1.1, 0, 1);
    // A little plastic set: a fold that has been opened does not go perfectly
    // flat again. The decay is slow relative to the spring.
    this.memory = Math.max(this.memory * Math.exp(-step * 0.7), this.strain * this.plasticity);
    return this.angle;
  }

  /** Visual fold strength: instantaneous strain plus its remembered set. */
  get fold() {
    return clamp(this.strain * 0.82 + this.memory * 1.8, 0, 1);
  }

  reset() {
    this.angle = this.rest;
    this.target = this.rest;
    this.velocity = 0;
    this.strain = 0;
    this.memory = 0;
  }
}

/* ── the 2D athlete rig ─────────────────────────────────────────────────── */

const RIG_LIMIT = 80;

/**
 * A small set of hinges shared by every cutout athlete. Legs are a phase, not
 * an angle (the draw code turns the phase into a stride), so they are left
 * alone; the two arm angles, lean and squash carry the paper feel. The elbow
 * is a fixed bend inside `avatar.js`, so the spring stores one angle per arm
 * rather than a full shoulder/elbow chain.
 */
export class PaperRig {
  constructor() {
    this.armR = new Hinge({ rest: -0.25, stiffness: 190, length: 0.29, damping: 0.7 });
    this.armL = new Hinge({ rest: 0.35, stiffness: 170, length: 0.29, damping: 0.72 });
    this.lean = new Hinge({ rest: 0, stiffness: 110, length: 0.36, damping: 0.8, limit: 1.2 });
    this.squash = new Hinge({ rest: 0, stiffness: 130, length: 0.24, damping: 0.78, limit: 1 });
    this.last = 0;
  }

  /**
   * Follow a target pose. The return is a fresh pose so callers can keep their
   * procedural animation and still get a little card-stock follow-through.
   */
  follow(pose, dt, now = 0) {
    return {
      ...pose,
      armR: this.armR.step(pose.armR ?? this.armR.rest, dt),
      armL: this.armL.step(pose.armL ?? this.armL.rest, dt),
      lean: this.lean.step(pose.lean ?? 0, dt),
      squash: this.squash.step(pose.squash ?? 0, dt),
      fold: {
        armR: this.armR.fold,
        armL: this.armL.fold,
        lean: this.lean.fold,
        squash: this.squash.fold,
      },
      now,
    };
  }

  reset() {
    this.armR.reset();
    this.armL.reset();
    this.lean.reset();
    this.squash.reset();
  }
}

const rigs = new Map();

function rigKey(avatar, override = null) {
  if (override) return String(override);
  if (!avatar) return 'anonymous';
  return String(
    avatar.rigKey
    || avatar.handle
    || avatar.name
    || `${avatar.species || 'crane'}:${avatar.palette ?? 0}:${avatar.number ?? 0}`,
  );
}

/**
 * The spring state belongs to an athlete, not to a canvas or a draw call.
 * A renderer with two same-named players can pass `pose.rigKey` (for example
 * `slot:name`) so the two do not share a hinge history.
 */
export function rigFor(avatar, override = null) {
  const key = rigKey(avatar, override);
  let rig = rigs.get(key);
  if (!rig) {
    rig = new PaperRig();
    rigs.set(key, rig);
    if (rigs.size > RIG_LIMIT) {
      // Unattended lobby leaves (rivals, guest players) should not grow the
      // state map forever. Map iteration is insertion order.
      const oldest = rigs.keys().next().value;
      if (oldest !== undefined) rigs.delete(oldest);
    }
  }
  return rig;
}

/**
 * Take a desired pose and return the paper-sprung pose. Callers can set
 * `pose.spring = false` for a pose that must be exact (for example a debug
 * readout); the default is always on.
 */
export function animatePaperPose(avatar, pose, now = null) {
  if (!pose || pose.spring === false) return pose;
  const time = Number.isFinite(now) ? now : (globalThis.performance?.now?.() || Date.now());
  const rig = rigFor(avatar, pose.rigKey || null);
  const dt = rig.last > 0 ? clamp((time - rig.last) / 1000, 0, 1 / 20) : 1 / 60;
  rig.last = time;
  return rig.follow(pose, dt, time);
}

/** Drop all rig state, for account switches or a new match. */
export function resetPaperMotion() {
  rigs.clear();
}

export { clamp, lerp };
