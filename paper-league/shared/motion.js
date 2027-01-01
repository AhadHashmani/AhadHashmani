/**
 * Motion decoding shared by the phone and the screen.
 *
 * Two lessons carried over from OpenWii (MIT): browsers disagree about gyro
 * axes and units, and a swing is not "any fast movement". The tilt reader below
 * sidesteps the axis problem entirely by reading *gravity* — every device
 * reports which way is down, so no per-device calibration is needed. The swing
 * detector is OpenWii's, because "fast, far enough, and short enough" still
 * beats every simpler rule we tried.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const RAD = Math.PI / 180;

/**
 * Swing detection — did they swing, or just wave?
 *
 * Speed alone is not enough: a network hitch can fabricate a one-sample spike,
 * and a slow deliberate wave can be wide without ever being a swing.
 *
 * Adapted from OpenWii's core/gesture.js (MIT, © Patrick Sun).
 */
export class SwingDetector {
  constructor({
    onThreshold = 150,   // deg/s to arm a swing
    offThreshold = 60,   // deg/s at which the swing has ended
    minDirectional = 0,
    minCoherence = 0,
    minTravel = 25,      // degrees of travel to count at all
    maxMs = 500,         // longer than this is a gesture, not a swing
  } = {}) {
    Object.assign(this, { onThreshold, offThreshold, minDirectional, minCoherence, minTravel, maxMs });
    this.active = false;
    this.startedAt = 0;
    this.travel = 0;
    this.peak = 0;
    this.sweep = 0;   // signed integral of yaw: which way the phone turned
    this.lift = 0;    // signed integral of pitch: up-cut or down-chop
    this.lastAt = 0;
  }

  update({ yaw = 0, pitch = 0 }, dt, now) {
    const magnitude = Math.hypot(yaw, pitch);
    if (!this.active) {
      if (magnitude >= this.onThreshold) {
        this.active = true;
        this.startedAt = now;
        this.travel = magnitude * dt;
        this.peak = magnitude;
        this.sweep = yaw * dt;
        this.lift = pitch * dt;
      }
      return null;
    }
    this.travel += magnitude * dt;
    this.peak = Math.max(this.peak, magnitude);
    this.sweep += yaw * dt;
    this.lift += pitch * dt;
    const tooLong = now - this.startedAt > this.maxMs;
    if (magnitude < this.offThreshold || tooLong) {
      this.active = false;
      this.lastAt = now;
      const directional = Math.hypot(this.sweep, this.lift);
      if (!tooLong && this.travel >= this.minTravel && directional >= this.minDirectional
        && directional >= this.travel * this.minCoherence) return this.report(now);
    }
    return null;
  }

  /**
   * What the swing was, not just that it happened. `sweep` is the direction the
   * phone travelled, `lateral` says how much of the motion was across the body
   * (1 = a flat slash, 0 = a straight up-or-down chop), and `lift` separates a
   * topspin brush from a slice.
   */
  report(now) {
    const travel = Math.max(this.travel, 1e-6);
    return {
      peak: this.peak,
      travel: this.travel,
      durationMs: now - this.startedAt,
      sweep: this.sweep,
      lift: this.lift,
      lateral: clamp(Math.abs(this.sweep) / travel, 0, 1),
      direction: Math.abs(this.sweep) < 1e-3 ? 0 : Math.sign(this.sweep),
    };
  }
}

/**
 * Hand + phone movement = stroke.
 *
 * The phone does not know which hand is holding it, so the player tells it, and
 * the direction the device swept decides the rest: a right-hander crossing the
 * body sweeps the phone one way for a forehand and back the other way for a
 * backhand, and a left-hander is the mirror image. Pure vertical chops have no
 * side to them, so they return null and the court falls back to the ball's side.
 */
export function strokeFromSwing(swing, hand = 'right') {
  if (!swing) return null;
  if ((swing.lateral ?? 0) < 0.22) return null;
  if (!swing.direction) return null;
  const right = hand !== 'left';
  const forehand = right ? swing.direction < 0 : swing.direction > 0;
  return forehand ? 'forehand' : 'backhand';
}

/** The plane the phone moved in picks the shot shape, so a chop is a slice. */
export function kindFromSwing(swing) {
  if (!swing) return 'flat';
  if ((swing.lateral ?? 1) > 0.55) return 'flat';
  if ((swing.lift ?? 0) > 0) return 'topspin';
  if ((swing.lift ?? 0) < 0) return 'slice';
  return 'flat';
}

/**
 * One number from -1 (leaning left) to 1 (leaning right).
 *
 * Gravity is unambiguous, so this works on every phone with no calibration.
 * Accelerometer readings during a hard swing mix in linear acceleration, so the
 * consumer smooths it; here we only reject obviously unusable frames.
 */
export function tiltFromSample(sample) {
  if (!sample) return 0;

  const a = sample.hasGravity === false ? null : sample.a;
  if (a && Number.isFinite(a.x) && Number.isFinite(a.y)) {
    const magnitude = Math.hypot(a.x, a.y, a.z || 0);
    if (magnitude > 4 && magnitude < 20 && Math.abs(a.y) > 2.5) {
      // Portrait browsers can report opposite gravity conventions. Normalize
      // both axes so crossing zero never wraps from +180 to -180 degrees.
      const roll = Math.atan2(a.y > 0 ? -a.x : a.x, Math.abs(a.y));
      return clamp(roll / (34 * RAD), -1, 1);
    }
  }

  if (Number.isFinite(sample.gamma)) {
    return clamp(sample.gamma / 34, -1, 1);
  }

  const q = sample.quat;
  if (Array.isArray(q) && q.length === 4) {
    // World up expressed in the device frame: Rᵀ · (0,0,1).
    const [x, y, z, w] = q;
    const upX = 2 * (x * z - w * y);
    const upY = 2 * (y * z + w * x);
    const upZ = 1 - 2 * (x * x + y * y);
    if (Math.abs(upY) > 0.15) return clamp(Math.atan2(upX, -upY) / (34 * RAD), -1, 1);
    return clamp(Math.atan2(upX, upZ) / (34 * RAD), -1, 1);
  }
  return 0;
}

/**
 * One Euro filter — the standard fix for the trade-off every gyro has: enough
 * smoothing to stop the aim shivering, little enough lag that a flick still
 * lands where you meant. The cutoff rises with the speed of the signal, so slow
 * micro-aim is heavily smoothed and a fast swipe passes through almost raw.
 *
 * Casiez, Roussel & Vogel, "1€ Filter" (CHI 2012). Written from the paper's
 * equations; no code taken.
 */
export class OneEuroFilter {
  constructor({ minCutoff = 1.4, beta = 0.035, dCutoff = 1.0 } = {}) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.value = null;
    this.velocity = 0;
  }

  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dt, 1e-4));
  }

  filter(next, dt) {
    if (this.value === null) {
      this.value = next;
      return next;
    }
    const rawVelocity = (next - this.value) / Math.max(dt, 1e-4);
    const vAlpha = OneEuroFilter.alpha(this.dCutoff, dt);
    this.velocity += (rawVelocity - this.velocity) * vAlpha;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.velocity);
    const alpha = OneEuroFilter.alpha(cutoff, dt);
    this.value += (next - this.value) * alpha;
    return this.value;
  }

  reset() {
    this.value = null;
    this.velocity = 0;
  }
}

/**
 * Fine aim on top of the coarse lean.
 *
 * The tilt rail is a 0..1 position; aiming needs the middle of that range to
 * be sensitive and the edges to be quick, and it needs a small deadzone so a
 * hand that is merely holding the phone does not drift the reticle. Expo plus
 * deadzone is the shape every console shooter uses, for the same reason.
 */
const AIM_DEAD = 0.035;
const expo = (v, power = 1.35) => Math.sign(v) * Math.pow(Math.abs(v), power);

export function shapeAim(value) {
  const v = clamp(value, -1, 1);
  const magnitude = Math.abs(v);
  if (magnitude <= AIM_DEAD) return 0;
  const t = (magnitude - AIM_DEAD) / (1 - AIM_DEAD);
  return Math.sign(v) * expo(t);
}

/** Where the phone is pointing, as a -1..1 pair (x = lean right, y = nose up). */
export function aimFromSample(sample, { calPitch = 0, invertY = false } = {}) {
  if (!sample) return { x: 0, y: 0 };
  const x = shapeAim(tiltFromSample(sample));
  let pitch = 0;
  if (Number.isFinite(sample.beta)) pitch = (sample.beta - calPitch) / 30;
  else if (Number.isFinite(sample.gamma) && !Number.isFinite(sample.beta)) pitch = 0;
  const y = shapeAim(pitch) * (invertY ? -1 : 1);
  return { x, y };
}

/**
 * The shot the swing describes, not just how hard it was.
 *
 * A flat slash is a drive; a rising slash brushes up the back of the ball and
 * is topspin; a falling one cuts under it and is slice; a short, steep chop is
 * a drop shot; a big slow scoop is a lob; and a hard, high, flat one is the
 * smash. The phone can also arm a shot explicitly, which wins over the guess.
 */
export function shotFromGesture(swing, armed = null) {
  if (armed && ['flat', 'topspin', 'slice', 'lob', 'drop', 'smash', 'power', 'chip'].includes(armed)) return armed;
  if (!swing) return 'flat';
  const lateral = swing.lateral ?? 1;
  const lift = swing.lift ?? 0;
  const peak = swing.peak ?? 0;
  // A huge flat swing is a Cannon; a soft downward scoop is a Chip.
  if (peak > 760 && Math.abs(lift) < 9) return 'power';
  if (peak < 210 && lift < -7) return 'chip';
  if (peak > 520 && lift > 2 && lateral < 0.68) return 'smash';
  // A lob is a slow scoop, not a fast brush: peak separates it from topspin,
  // which is the same upward motion hit hard.
  if (lift > 12 && peak <= 300) return 'lob';
  if (lift < -8 && peak < 300) return 'drop';
  if (lift > 4) return 'topspin';
  if (lift < -4) return 'slice';
  return 'flat';
}

/** Smoothing + swing detection in one place, so the screen has one source of truth. */
export class MotionReader {
  constructor(swingOptions) {
    this.tilt = 0;
    this.target = 0;
    this.swing = new SwingDetector(swingOptions);
    this.lastAt = 0;
    this.packets = 0;
    this.rate = 0;
    this.smoother = new OneEuroFilter({ minCutoff: 2.4, beta: 0.05 });
    this.aimX = 0;
    this.aimY = 0;
    this.aimFX = 0;
    this.aimFY = 0;
    this.pitchZero = null;
    this.aimRaw = { x: 0, y: 0 };
    this.precision = 1;
  }

  /** Feed one phone packet. Returns { tilt, swing, aim } where swing may be null. */
  update(sample, now) {
    const dt = this.lastAt ? clamp((now - this.lastAt) / 1000, 1 / 240, 0.1) : 1 / 60;
    this.lastAt = now;
    this.packets += 1;

    // A phone can re-centre itself (tap the rail); it sends the offset with
    // every packet so the screen does not have to know about the gesture.
    const cal = Number(sample?.cal);
    this.target = clamp(tiltFromSample(sample) - (Number.isFinite(cal) ? cal : 0), -1, 1);
    this.tilt = this.smoother.filter(this.target, dt);

    // Aim is filtered separately: the tilt rail is already smoothed, but a
    // precise reticle wants its own, gentler filter and its own deadzone.
    // Pitch is zeroed on the first packet (and on recentre), so however the
    // player naturally holds the phone is the middle of the table.
    const beta = Number(sample?.beta);
    if (this.pitchZero === null && Number.isFinite(beta)) this.pitchZero = beta;
    const x = clamp(tiltFromSample(sample) - (Number.isFinite(cal) ? cal : 0), -1, 1);
    const y = Number.isFinite(beta) ? clamp((beta - this.pitchZero) / 30, -1, 1) : 0;
    this.aimRaw = { x, y };
    // Filter the linear reading, then shape it once. Shaping the filtered
    // state itself compounded the curve every frame and crushed the range.
    this.aimFX += (x - this.aimFX) * clamp(dt * 16, 0, 1);
    this.aimFY += (y - this.aimFY) * clamp(dt * 14, 0, 1);
    const aim = 1 + (this.precision - 1) * 0.55;
    this.aimX = clamp(shapeAim(this.aimFX) * aim, -1, 1);
    this.aimY = clamp(shapeAim(this.aimFY) * aim, -1, 1);
    const raw = this.aimRaw;

    const r = sample?.r;
    const swing = r
      ? this.swing.update({ yaw: r.x || 0, pitch: r.y || 0 }, dt, now)
      : null;
    return { tilt: this.tilt, swing, aim: { x: this.aimX, y: this.aimY, raw } };
  }

  /**
   * How hard the ball is hit: the swing's peak carries most of it, and leaning
   * into the shot adds a little. Standing still still returns the ball.
   */
  power(swing = null) {
    const fromSwing = swing ? clamp((swing.peak - 130) / 620, 0, 1) : 0;
    return clamp(0.52 + Math.abs(this.target) * 0.16 + fromSwing * 0.34, 0.5, 1);
  }

  /** 0.55 is twitchy, 1 is standard, 1.6 is deliberate. Set from the phone. */
  setPrecision(value) {
    this.precision = clamp(Number(value) || 1, 0.55, 1.8);
  }

  /** The phone's calibrate button zeroes both axes, not just the lean. */
  recentre() {
    this.tilt = 0;
    this.aimX = 0;
    this.aimY = 0;
    this.aimFX = 0;
    this.aimFY = 0;
    this.pitchZero = null;
    this.smoother.reset();
  }
}

// Grand Prix uses the neutral grip and small-angle drift correction approach
// from WiiPhone's wheel-steering.js, adapted for a portrait controller.
// The screen receives the same steering value the phone marker displays.
export class RaceWheel {
  constructor() {
    this.reset();
  }

  reset() {
    this.center = null;
    this.last = 0;
    this.steer = 0;
  }

  update(sample) {
    const { a, gamma, t } = sample;
    // Gravity on the screen plane becomes unstable when the phone is flat.
    // Blend into gamma there instead of snapping to full lock at a threshold.
    const upright = a && sample.hasGravity !== false ? clamp((Math.abs(a.y) - 3) / 4, 0, 1) : 0;
    const roll = tiltFromSample(sample) * 34;
    const bank = Number.isFinite(gamma) ? gamma + upright * (roll - gamma) : roll;
    if (this.center === null || t - this.last > 450) {
      this.center = bank;
      this.steer = 0;
    }
    const dt = clamp(t - this.last, 0, 100);
    this.last = t;
    const offset = bank - this.center;
    if (Math.abs(offset) < 4.5) this.center += offset * (1 - Math.exp(-dt / 4200));
    const target = Math.sign(offset) * clamp((Math.abs(offset) - 2.5) / (22 - 2.5), 0, 1);
    this.steer += (target - this.steer) * (1 - Math.exp(-dt / 42));
    if (!target && Math.abs(this.steer) < 0.01) this.steer = 0;
    return this.steer;
  }
}
