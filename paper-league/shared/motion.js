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
    minTravel = 25,      // degrees of travel to count at all
    maxMs = 500,         // longer than this is a gesture, not a swing
  } = {}) {
    Object.assign(this, { onThreshold, offThreshold, minTravel, maxMs });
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
      if (this.travel >= this.minTravel && !tooLong) return this.report(now);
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

  const a = sample.a;
  if (a && Number.isFinite(a.x) && Number.isFinite(a.y)) {
    const magnitude = Math.hypot(a.x, a.y, a.z || 0);
    if (magnitude > 4 && magnitude < 20 && Math.abs(a.y) > 2.5) {
      const roll = Math.atan2(a.x, -a.y);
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

/** Smoothing + swing detection in one place, so the screen has one source of truth. */
export class MotionReader {
  constructor() {
    this.tilt = 0;
    this.target = 0;
    this.swing = new SwingDetector();
    this.lastAt = 0;
    this.packets = 0;
    this.rate = 0;
  }

  /** Feed one phone packet. Returns { tilt, swing } where swing may be null. */
  update(sample, now) {
    const dt = this.lastAt ? clamp((now - this.lastAt) / 1000, 1 / 240, 0.1) : 1 / 60;
    this.lastAt = now;
    this.packets += 1;

    // A phone can re-centre itself (tap the rail); it sends the offset with
    // every packet so the screen does not have to know about the gesture.
    const cal = Number(sample?.cal);
    this.target = clamp(tiltFromSample(sample) - (Number.isFinite(cal) ? cal : 0), -1, 1);
    const k = clamp(dt * 9, 0, 1);
    this.tilt += (this.target - this.tilt) * k;

    const r = sample?.r;
    const swing = r
      ? this.swing.update({ yaw: r.x || 0, pitch: r.y || 0 }, dt, now)
      : null;
    return { tilt: this.tilt, swing };
  }

  /**
   * How hard the ball is hit: the swing's peak carries most of it, and leaning
   * into the shot adds a little. Standing still still returns the ball.
   */
  power(swing = null) {
    const fromSwing = swing ? clamp((swing.peak - 130) / 620, 0, 1) : 0;
    return clamp(0.52 + Math.abs(this.target) * 0.16 + fromSwing * 0.34, 0.5, 1);
  }
}
