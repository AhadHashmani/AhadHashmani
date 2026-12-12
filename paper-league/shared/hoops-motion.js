/**
 * Hoops motion: one-handed grab → lift → wrist snap.
 *
 * The phone only reports orientation and motion. This state machine lives on
 * the screen (like the rest of the rules) and turns those samples into the
 * three beats the contest needs. It deliberately does not use a button, a
 * pinch, or an aim cursor:
 *
 *   READY   phone is held in the calibrated grip
 *   HELD    a deliberate down-and-out dip has picked a ball off the rack
 *   LIFTING the phone is rising; the timing window is open
 *   RELEASED a wrist snap let the ball go
 *
 * A calibration sample is the player's comfortable one-handed grip. The grab
 * is a dip away from that grip plus a real acceleration impulse, so walking
 * and hand tremor do not pick up a ball. The release is a rotation-rate snap
 * during the lift, so a stale packet or a second flick with empty hands has
 * nothing to release.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const HOOPS_MOTION = {
  /** samples averaged into the comfortable grip */
  calibrationSamples: 18,
  /** degrees away from the calibrated grip that starts a pickup */
  grabDip: 17,
  /** how long the dip and bump must hold before it counts as a gather */
  grabHoldMs: 40,
  /** m/s² away from gravity needed to confirm the dip is deliberate */
  grabJolt: 4.6,
  /** degrees above the grip before the lift is considered started */
  liftRise: 10,
  /** ms from lift start to a clean wrist snap */
  idealMs: 420,
  /** how far early/late maps to a full miss */
  windowMs: 260,
  /** deg/s of pitch/roll wrist snap */
  snapRate: 235,
  /** fallback forward acceleration for devices with a noisy gyro */
  snapJolt: 7.4,
  /** a lift held this long without a snap relaxes back to HELD */
  maxLiftMs: 1650,
};

export function timingInfo(timing = 0) {
  const t = clamp(Number(timing) || 0, -1, 1);
  const clean = Math.abs(t) <= 0.2;
  return {
    timing: t,
    clean,
    label: clean ? 'CLEAN' : t < 0 ? 'EARLY' : 'LATE',
    short: clean ? 'CLEAN' : t < 0 ? 'EARLY' : 'LATE',
  };
}

export class HoopsMotion {
  constructor(opts = {}) {
    Object.assign(this, HOOPS_MOTION, opts);
    this.grip = { beta: 60, gamma: 0, samples: 0, sumBeta: 0, sumGamma: 0 };
    this.calibrated = false;
    this.state = 'ready';
    this.lastT = -Infinity;
    this.liftAt = 0;
    this.lastRelease = null;
    this.lastSeenAt = 0;
    this.grabDelta = 0;
    this.grabGamma = 0;
    this.grabCandidateAt = 0;
    this.grabAxis = '';
    this.grabDir = 0;
  }

  reset() {
    this.state = 'ready';
    this.lastT = -Infinity;
    this.liftAt = 0;
    this.lastRelease = null;
    this.lastSeenAt = 0;
    this.grabDelta = 0;
    this.grabGamma = 0;
    this.grabCandidateAt = 0;
    this.grabAxis = '';
    this.grabDir = 0;
  }

  /** Start a fresh comfortable-grip calibration window. */
  beginCalibration() {
    this.grip = { beta: 60, gamma: 0, samples: 0, sumBeta: 0, sumGamma: 0 };
    this.calibrated = false;
    this.state = 'ready';
    this.lastT = -Infinity;
    this.liftAt = 0;
    this.lastSeenAt = 0;
    this.grabDelta = 0;
    this.grabGamma = 0;
    this.grabCandidateAt = 0;
    this.grabAxis = '';
    this.grabDir = 0;
  }

  /**
   * Feed a packet while the player is standing naturally. The average of a
   * short window is much steadier than the first frame, which is often still
   * moving as the phone is lifted from a pocket.
   */
  addCalibrationSample(sample) {
    if (!sample) return this.calibrated;
    const beta = Number(sample.beta);
    if (!Number.isFinite(beta)) return this.calibrated;
    this.grip.samples += 1;
    this.grip.sumBeta += beta;
    this.grip.sumGamma += Number.isFinite(Number(sample.gamma)) ? Number(sample.gamma) : 0;
    if (this.grip.samples >= this.calibrationSamples) this.finishCalibration();
    return this.calibrated;
  }

  finishCalibration() {
    if (!this.grip.samples) return false;
    this.grip.beta = this.grip.sumBeta / this.grip.samples;
    this.grip.gamma = this.grip.sumGamma / this.grip.samples;
    this.calibrated = true;
    this.state = 'ready';
    return true;
  }

  calibrate(sample) {
    const beta = Number(sample?.beta);
    if (!Number.isFinite(beta)) return false;
    this.grip = {
      beta,
      gamma: Number.isFinite(Number(sample.gamma)) ? Number(sample.gamma) : 0,
      samples: 1,
      sumBeta: beta,
      sumGamma: Number(sample?.gamma) || 0,
    };
    this.calibrated = true;
    this.state = 'ready';
    this.liftAt = 0;
    return true;
  }

  /**
   * Feed one sample. Returns an event object:
   *   { grab } | { lift } | { release: { timing, liftMs } } | { progress }
   * Duplicate/out-of-order samples return null. This is the one place that
   * decides whether a gesture counts, so a second flick cannot become a shot.
   */
  update(sample, now = 0) {
    if (!sample || !Number.isFinite(Number(sample.t))) return null;
    const t = Number(sample.t);
    if (t <= this.lastT) return null;
    this.lastT = t;
    if (!this.calibrated) return { calibrated: false };
    // Host arrival time, so isStale can be checked against performance.now()
    // on the screen without comparing two different clocks.
    this.lastSeenAt = now;

    const beta = Number(sample.beta);
    if (!Number.isFinite(beta)) return null;
    const gamma = Number(sample.gamma) || 0;
    // Some phones expose only orientation, or only linear acceleration with
    // gravity removed. Neither may masquerade as a wrist snap: the old
    // `|| 0` fallback turned a missing accelerometer into a 9.81 m/s² jolt.
    const a = sample.a || null;
    const hasAccel = Boolean(a) && [a.x, a.y, a.z].some((v) => Number.isFinite(Number(v)));
    const accel = hasAccel ? Math.hypot(Number(a.x) || 0, Number(a.y) || 0, Number(a.z) || 0) : 0;
    const hasGravity = hasAccel && (sample.hasGravity === true || (sample.hasGravity === undefined && accel > 4));
    const jolt = hasAccel ? (hasGravity ? Math.abs(accel - 9.81) : accel) : 0;
    const r = sample.r || {};
    const rx = Number(r.x) || 0;
    const ry = Number(r.y) || 0;
    const snap = Math.hypot(rx, ry);
    const dip = this.grip.beta - beta;
    const rise = beta - this.grip.beta;
    // A dip can be the phone tipping down or the hand dropping it low; both
    // move beta away from the calibrated grip. The absolute deviation is what
    // makes the gesture work in either grip, while the jolt gate still rejects
    // a slow lean or a walk.
    const dipAbs = Math.abs(dip);
    const sideways = Math.abs(gamma - this.grip.gamma);
    this.pose = { rise: clamp(rise / 48, -1, 1), side: clamp((gamma - this.grip.gamma) / 32, -1, 1) };

    if (this.state === 'ready') {
      // A real pickup is a dip and a bump, not a slow lean or a walk. The
      // out-and-down arc can show up mostly as pitch or mostly as roll, so
      // either axis counts once the acceleration confirms intent. The gesture
      // must also survive a short confirmation window, which rejects a single
      // jolt from a fumble or a footfall.
      const candidate = Math.max(dipAbs, sideways) >= this.grabDip && jolt >= this.grabJolt;
      // A real pick-up keeps pushing the same way for the confirmation beat.
      // A shake alternates direction, so it can never hold the same vector
      // long enough to gather a ball.
      const axis = Math.abs(dip) >= sideways ? 'beta' : 'gamma';
      const dir = Math.sign(axis === 'beta' ? dip : gamma - this.grip.gamma);
      if (candidate) {
        if (!this.grabCandidateAt || axis !== this.grabAxis || dir !== this.grabDir) {
          // Sensor time, like the release window. A burst of buffered packets
          // still carries the player's real dip duration.
          this.grabCandidateAt = t;
          this.grabAxis = axis;
          this.grabDir = dir;
          return { progress: 0, phase: 'ready', arming: true, dip, rise };
        }
        if (t - this.grabCandidateAt >= this.grabHoldMs) {
          this.state = 'held';
          this.liftAt = 0;
          this.grabCandidateAt = 0;
          this.grabAxis = '';
          this.grabDir = 0;
          this.grabDelta = dip;
          this.grabGamma = gamma - this.grip.gamma;
          return { grab: true, dip, dipAbs, sideways, jolt };
        }
        return { progress: 0, phase: 'ready', arming: true, dip, rise };
      }
      this.grabCandidateAt = 0;
      this.grabAxis = '';
      this.grabDir = 0;
      return { progress: 0, phase: 'ready', dip, rise };
    }

    if (this.state === 'held') {
      // Coming back through the calibrated grip is the start of the raise. The
      // return can be mostly pitch or mostly roll, so take whichever axis moved
      // most on the gather and wait for it to come back toward the grip.
      const usedBeta = Math.abs(this.grabDelta) >= this.grabDip;
      const usedGamma = Math.abs(this.grabGamma) >= this.grabDip;
      const betaBack = usedBeta && Math.abs(dip) <= Math.max(2.5, Math.abs(this.grabDelta) * 0.62);
      const gammaBack = usedGamma && Math.abs(gamma - this.grip.gamma) <= Math.max(2.5, Math.abs(this.grabGamma) * 0.62);
      if ((betaBack || gammaBack) && sideways < 48) {
        this.state = 'lifting';
        // Sensor time, not packet-arrival time: Wi-Fi jitter must not turn a
        // clean wrist snap into an early or late shot.
        this.liftAt = t;
        return { lift: true, rise, dipAbs, betaBack, gammaBack };
      }
      return { progress: 0, phase: 'held', dip, rise };
    }

    if (this.state === 'lifting') {
      const liftMs = Math.max(0, t - this.liftAt);
      // A long pause is a reset, not an accidental late release: the player
      // can settle and lift again with the same ball in hand.
      if (liftMs > this.maxLiftMs) {
        this.state = 'held';
        this.liftAt = 0;
        return { reset: true, phase: 'held' };
      }
      const wristRelease = snap >= this.snapRate || (snap >= this.snapRate * 0.72 && jolt >= this.snapJolt);
      if (wristRelease && liftMs > 90) {
        const timing = clamp((liftMs - this.idealMs) / this.windowMs, -1, 1);
        this.state = 'ready';
        this.lastRelease = { timing, liftMs, snap, at: t };
        return {
          release: { timing, liftMs, snap, ...timingInfo(timing) },
          phase: 'released',
        };
      }
      return {
        progress: clamp(liftMs / (this.idealMs + this.windowMs), 0, 1),
        liftMs,
        phase: 'lifting',
      };
    }

    return { progress: 0, phase: this.state };
  }

  /** How far through the release meter the current lift is, 0..1. */
  liftProgress(now = 0) {
    if (this.state !== 'lifting' || !this.liftAt) return 0;
    // The meter is a little longer than the legal window so the clean band
    // sits under the thumb instead of at the very end of the track.
    return clamp((now - this.liftAt) / (this.idealMs + this.windowMs + 120), 0, 1);
  }

  /** A phone that has stopped sending cannot keep a ball in the air. */
  isStale(now = Date.now(), maxMs = 280) {
    return this.state !== 'ready' && this.lastSeenAt > 0 && now - this.lastSeenAt > maxMs;
  }
}
