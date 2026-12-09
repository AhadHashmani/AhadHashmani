/**
 * Hoops motion: one-handed grab → lift → wrist snap.
 *
 * The phone only reports orientation and motion. This state machine lives on
 * the screen (like the rest of the rules) and turns those samples into the
 * three beats the contest needs. It deliberately does not use a button, a
 * pinch, or an aim cursor:
 *
 *   READY   phone is held in the calibrated grip (Hard: empty hand)
 *   HELD    a ball is in the hand: Hard dipped for it, Easy was handed it
 *   LIFTING the shooting motion has started; the timing window is open
 *   RECOVER a wrist snap let the ball go; the follow-through must calm down
 *           before anything can arm again, so one flick is one shot
 *
 * Two difficulties share the reader. Hard ("grab and shoot") needs the dip:
 * a dip away from the calibrated grip plus a real acceleration impulse, so
 * walking and hand tremor do not pick up a ball; coming back through the grip
 * opens the lift. Easy ("shoot only") rests in HELD: the first deliberate
 * movement away from where the phone is resting opens the lift.
 *
 * The release is a rotation-rate snap during the lift. Gyro phones never
 * release on a raw acceleration bump (raising the arm fast is one), and a
 * wrist cocked back before the flick is a rotation the other way: once the
 * player's flick direction is known, that cock-back waits for the real flick.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const HOOPS_MOTION = {
  /** samples averaged into the comfortable grip */
  calibrationSamples: 18,
  /** degrees away from the calibrated grip that starts a pickup */
  grabDip: 15,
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
  /** fallback forward acceleration, only for a phone that never reports a gyro */
  snapJolt: 7.4,
  /** a lift held this long without a snap relaxes back to HELD */
  maxLiftMs: 1100,
  /** a flick this soon after the lift opens is not a shot yet */
  minLiftMs: 90,
  /** a grab's bump can land a beat before the dip angle is reached */
  joltMemoryMs: 280,
  /** an against-the-grain flick (a cock-back) waits this long for the real one */
  flickWaitMs: 420,
  /** after a release, the wrist must stay under this rate… */
  recoverRate: 120,
  /** …for this long, and at least recoverMinMs after the snap, before re-arming */
  recoverCalmMs: 60,
  recoverMinMs: 160,
  /** a follow-through never blocks the next gesture for longer than this */
  recoverMaxMs: 700,
  /** Easy: the shooting motion starts on this much movement from rest */
  easyStartDeg: 8,
  easyStartJolt: 2.4,
  easyStartRate: 110,
  /** Easy: how quickly the resting anchor follows a slow drift (ms) */
  anchorTauMs: 260,
  /** Easy: a start that settles without a flick is cancelled after this calm */
  easyCancelMs: 650,
  /**
   * Easy: before a raise counts, the hand must be still this long near the
   * calibrated grip (degrees), or still for the longer beat anywhere.
   */
  easyArmMs: 120,
  easyHomeDeg: 12,
  easyArmLongMs: 400,
};

export const HOOPS_MOTION_MODES = ['easy', 'hard'];

export function motionMode(mode) {
  return mode === 'easy' ? 'easy' : 'hard';
}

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

/** The dominant rotation axis of a sample and which way it turns: 'x+', 'y-', … */
function flickDirection(rx, ry) {
  const axis = Math.abs(rx) >= Math.abs(ry) ? 'x' : 'y';
  const rate = axis === 'x' ? rx : ry;
  return `${axis}${rate >= 0 ? '+' : '-'}`;
}

export class HoopsMotion {
  constructor(opts = {}) {
    Object.assign(this, HOOPS_MOTION, opts);
    this.mode = motionMode(opts.mode);
    this.grip = { beta: 60, gamma: 0, samples: 0, sumBeta: 0, sumGamma: 0 };
    this.calibrated = false;
    // The player's flick direction, learned from their releases. Until it is
    // known every flick releases at once; afterwards a turn the other way (a
    // wrist cocking back during the raise) waits for the real flick.
    this.flickDir = '';
    this.grainMisses = 0;
    this.sawGyro = false;
    this.lastRelease = null;
    this.lastT = -Infinity;
    this.lastSeenAt = 0;
    this.clearGesture();
  }

  /** Hard waits empty-handed in READY; Easy rests in HELD with the ball. */
  get restState() {
    return this.mode === 'easy' ? 'held' : 'ready';
  }

  clearGesture() {
    this.state = this.restState;
    this.liftAt = 0;
    this.grabDelta = 0;
    this.grabGamma = 0;
    this.grabPeak = 0;
    this.grabCandidateAt = 0;
    this.grabVec = null;
    this.joltAt = -Infinity;
    this.anchor = null;
    this.moveSince = 0;
    this.armedAt = 0;
    this.stillSince = 0;
    this.stillHome = false;
    this.stillPose = null;
    this.calmSince = 0;
    this.releasedAt = 0;
    this.lobe = null;
    this.deferred = null;
    this.learn = null;
  }

  /** Switch difficulty; any half-made gesture is dropped. */
  setMode(mode) {
    const next = motionMode(mode);
    if (next === this.mode) return false;
    this.mode = next;
    this.clearGesture();
    return true;
  }

  reset() {
    this.clearGesture();
    this.lastT = -Infinity;
    this.lastRelease = null;
    this.lastSeenAt = 0;
  }

  /** Start a fresh comfortable-grip calibration window. */
  beginCalibration() {
    this.grip = { beta: 60, gamma: 0, samples: 0, sumBeta: 0, sumGamma: 0 };
    this.calibrated = false;
    this.flickDir = '';
    this.grainMisses = 0;
    this.clearGesture();
    this.lastT = -Infinity;
    this.lastSeenAt = 0;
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
    this.clearGesture();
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
    this.clearGesture();
    return true;
  }

  /**
   * Feed one sample. Returns an event object:
   *   { grab } | { lift } | { release: { timing, liftMs } } | { reset } | { progress }
   * Duplicate/out-of-order samples return null. This is the one place that
   * decides whether a gesture counts, so a second flick cannot become a shot.
   */
  update(sample, now = 0) {
    if (!sample || !Number.isFinite(Number(sample.t))) return null;
    const t = Number(sample.t);
    if (t <= this.lastT) return null;
    const dt = Number.isFinite(this.lastT) ? Math.min(250, t - this.lastT) : 16;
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
    // A gyro that has never turned is not a gyro. Until one reports, the old
    // acceleration fallback is the only release; after that, rotation only:
    // raising the arm quickly is a bump too, and it must not fire the ball.
    if (snap > 1) this.sawGyro = true;
    const dip = this.grip.beta - beta;
    const side = gamma - this.grip.gamma;
    const m = {
      t, dt, beta, gamma, jolt, rx, ry, snap, dip, side,
      rise: beta - this.grip.beta,
      // A dip can be the phone tipping down or the hand dropping it low; both
      // move beta away from the calibrated grip. The absolute deviation is what
      // makes the gesture work in either grip, while the jolt gate still rejects
      // a slow lean or a walk.
      dipAbs: Math.abs(dip),
      sideways: Math.abs(side),
    };

    if (this.state === 'recover') return this.recover(m);
    if (this.state === 'lifting') return this.lifting(m);
    if (this.mode === 'easy') return this.rest(m);
    if (this.state === 'held') return this.held(m);
    return this.ready(m);
  }

  /** Hard, empty hand: a deliberate dip and bump toward the rack is a grab. */
  ready(m) {
    const { t, dip, side, dipAbs, sideways, jolt } = m;
    if (jolt >= this.grabJolt) this.joltAt = t;
    const reach = clamp(Math.max(dipAbs, sideways) / this.grabDip, 0, 1);
    // A real pickup is a dip and a bump, not a slow lean or a walk. The
    // out-and-down arc can show up as pitch, roll or both, so either axis
    // counts. The bump often peaks a beat before the angle is reached, so it
    // is remembered briefly instead of being demanded on the same packet.
    const far = Math.max(dipAbs, sideways) >= this.grabDip;
    const bumped = t - this.joltAt <= this.joltMemoryMs;
    if (far && bumped) {
      // A real pick-up keeps pushing the same way for the confirmation beat.
      // A shake reverses, so it can never hold one direction long enough.
      const sameWay = this.grabVec && dip * this.grabVec.dip + side * this.grabVec.side > 0;
      if (!this.grabCandidateAt || !sameWay) {
        // Sensor time, like the release window. A burst of buffered packets
        // still carries the player's real dip duration.
        this.grabCandidateAt = t;
        this.grabVec = { dip, side };
        return { progress: 0, phase: 'ready', arming: true, dip, rise: m.rise, reach };
      }
      if (t - this.grabCandidateAt >= this.grabHoldMs) {
        this.state = 'held';
        this.liftAt = 0;
        this.grabCandidateAt = 0;
        this.grabVec = null;
        this.grabDelta = dip;
        this.grabGamma = side;
        this.grabPeak = Math.hypot(dip, side);
        return { grab: true, dip, dipAbs, sideways, jolt, reach: 1 };
      }
      return { progress: 0, phase: 'ready', arming: true, dip, rise: m.rise, reach };
    }
    this.grabCandidateAt = 0;
    this.grabVec = null;
    return { progress: 0, phase: 'ready', dip, rise: m.rise, reach };
  }

  /** Hard, ball in hand: coming back toward the grip starts the raise. */
  held(m) {
    const { t, dip, side } = m;
    const dist = Math.hypot(dip, side);
    this.grabPeak = Math.max(this.grabPeak, dist);
    // The gather can be pitch, roll or both, so the raise is measured as the
    // angle back from the deepest point of the dip. After a long-lift reset
    // the phone must leave the grip again first: a fresh raise, not a stale one.
    if (this.grabPeak >= this.liftRise && dist <= Math.max(2.5, this.grabPeak * 0.62) && m.sideways < 48) {
      this.startLift(t);
      return { lift: true, rise: m.rise, dipAbs: m.dipAbs };
    }
    const carry = this.grabPeak > 0 ? clamp(1 - dist / this.grabPeak, 0, 1) : 1;
    return { progress: 0, phase: 'held', dip, rise: m.rise, carry };
  }

  /** Easy, ball in hand: the first deliberate movement from rest is the raise. */
  rest(m) {
    const { t, dt, beta, gamma } = m;
    if (!this.anchor) this.anchor = { beta, gamma };
    const k = 1 - Math.exp(-dt / this.anchorTauMs);
    if (!this.armedAt) {
      // Lowering the arm after a shot is movement too. Only a hand that has
      // come to rest can start the next raise, so the way down never opens a
      // timing window that the real raise would then inherit.
      const still = m.snap < 35 && m.jolt < 1.2;
      if (still) {
        if (!this.stillSince) this.stillSince = t;
        // The pause at the top of a follow-through is still too, but it is far
        // from the pocket; the way back down must not count as the next raise.
        this.stillHome = Math.max(m.dipAbs, m.sideways) <= this.easyHomeDeg;
        this.stillPose = { beta, gamma };
      }
      // A long enough still spell arms the raise, also when the packet that
      // ends it is already the start of that raise.
      const stillFor = this.stillSince ? t - this.stillSince : 0;
      if (stillFor < (this.stillHome ? this.easyArmMs : this.easyArmLongMs)) {
        if (!still) this.stillSince = 0;
        this.anchor.beta += (beta - this.anchor.beta) * k;
        this.anchor.gamma += (gamma - this.anchor.gamma) * k;
        return { progress: 0, phase: 'held', away: 0 };
      }
      this.armedAt = t;
      this.anchor = { ...this.stillPose };
      this.moveSince = 0;
    }
    const away = Math.max(Math.abs(beta - this.anchor.beta), Math.abs(gamma - this.anchor.gamma));
    const moving = away > 3 || m.snap > 40 || m.jolt > 1.5;
    if (moving) {
      if (!this.moveSince) this.moveSince = t;
    } else {
      this.moveSince = 0;
    }
    if (away >= this.easyStartDeg || m.jolt >= this.easyStartJolt || m.snap >= this.easyStartRate) {
      // The raise began when the phone first started to move, not when it
      // crossed the threshold; a slow start must not push the window late.
      const at = this.moveSince ? Math.max(this.moveSince, t - 250) : t;
      this.startLift(t, at);
      return { lift: true, rise: m.rise, dipAbs: m.dipAbs, away };
    }
    // A slow drift drags the anchor along; a shot is far too quick for it.
    this.anchor.beta += (beta - this.anchor.beta) * k;
    this.anchor.gamma += (gamma - this.anchor.gamma) * k;
    return { progress: 0, phase: 'held', away };
  }

  startLift(t, at = t) {
    this.state = 'lifting';
    // Sensor time, not packet-arrival time: Wi-Fi jitter must not turn a
    // clean wrist snap into an early or late shot.
    this.liftAt = at;
    this.lobe = null;
    this.deferred = null;
    this.calmSince = 0;
  }

  /** Lifting: wait for the flick, a long-hold reset, or (Easy) a fizzle. */
  lifting(m) {
    const liftMs = Math.max(0, m.t - this.liftAt);
    const flick = this.flick(m, liftMs);
    if (flick) return this.release(flick, m);
    if (liftMs > this.maxLiftMs) {
      if (this.deferred) return this.release(this.deferred, m);
      // A long pause is a reset, not an accidental late release: the player
      // can settle and lift again with the same ball in hand.
      this.relax(m);
      return { reset: true, phase: 'held' };
    }
    if (this.mode === 'easy' && !this.deferred) {
      // A start that settles without a flick (a fidget, a footstep) is
      // cancelled, so the next real raise gets a fresh timing window.
      const calm = m.snap < 40 && m.jolt < 1.5;
      if (!calm) this.calmSince = 0;
      else if (!this.calmSince) this.calmSince = m.t;
      if (this.calmSince && m.t - this.calmSince >= this.easyCancelMs) {
        this.relax(m);
        return { reset: true, phase: 'held', cancelled: true };
      }
    }
    return {
      progress: clamp(liftMs / (this.idealMs + this.windowMs), 0, 1),
      liftMs,
      phase: 'lifting',
    };
  }

  /**
   * The flick that releases the ball, or null. A flick is a lobe of rotation
   * above the snap rate; each lobe is judged once, at its first fast packet.
   */
  flick(m, liftMs) {
    const { t } = m;
    if (!this.sawGyro) {
      return m.jolt >= this.snapJolt && liftMs > this.minLiftMs ? { at: t, peak: m.jolt, dir: '' } : null;
    }
    if (m.snap < this.snapRate || liftMs <= this.minLiftMs) {
      if (m.snap < this.snapRate) this.lobe = null;
      if (this.deferred && t - this.deferred.at > this.flickWaitMs) {
        // The real flick never came: the turn we held back was the shot, and
        // two of those in a row mean the player's flick has changed hands.
        const held = this.deferred;
        this.grainMisses += 1;
        if (this.grainMisses >= 2) {
          this.flickDir = held.dir;
          this.grainMisses = 0;
        }
        return held;
      }
      return null;
    }
    const dir = flickDirection(m.rx, m.ry);
    if (this.lobe && this.lobe.dir === dir) {
      this.lobe.peak = Math.max(this.lobe.peak, m.snap);
      return null;
    }
    this.lobe = { at: t, dir, peak: m.snap };
    const lobe = { at: t, dir, peak: m.snap };
    if (!this.flickDir || dir === this.flickDir) return lobe;
    // Against the learned grain: almost always the wrist cocking back on the
    // way up. Hold it and wait for the flick itself.
    if (!this.deferred) this.deferred = lobe;
    return null;
  }

  release(lobe, m) {
    const liftMs = Math.max(0, lobe.at - this.liftAt);
    const timing = clamp((liftMs - this.idealMs) / this.windowMs, -1, 1);
    if (lobe.dir && lobe.dir === this.flickDir) this.grainMisses = 0;
    this.learn = this.flickDir || !lobe.dir ? null : { at: lobe.at, dir: lobe.dir, peak: lobe.peak };
    if (lobe.dir && !this.flickDir) this.flickDir = lobe.dir;
    this.state = 'recover';
    this.releasedAt = m.t;
    this.calmSince = 0;
    this.deferred = null;
    this.lobe = null;
    this.lastRelease = { timing, liftMs, snap: lobe.peak, at: lobe.at };
    return {
      release: { timing, liftMs, snap: lobe.peak, ...timingInfo(timing) },
      phase: 'released',
    };
  }

  /**
   * The follow-through. Nothing can arm until the wrist calms, so the rebound
   * of one flick can never be a second shot. The first release also teaches
   * the flick direction: a stronger turn the other way straight after it means
   * that release caught a cock-back, and the next shots wait for the real one.
   */
  recover(m) {
    const { t } = m;
    if (m.snap >= this.snapRate && this.learn) {
      const dir = flickDirection(m.rx, m.ry);
      if (dir === this.learn.dir) this.learn.peak = Math.max(this.learn.peak, m.snap);
      else if (t - this.learn.at <= 220 && m.snap > this.learn.peak) {
        this.flickDir = dir;
        this.learn = null;
      }
    }
    const calm = m.snap < this.recoverRate && m.jolt < this.grabJolt;
    if (!calm) this.calmSince = 0;
    else if (!this.calmSince) this.calmSince = t;
    const since = t - this.releasedAt;
    const settled = since >= this.recoverMinMs && this.calmSince && t - this.calmSince >= this.recoverCalmMs;
    if (settled || since >= this.recoverMaxMs) {
      this.clearGesture();
      this.anchor = { beta: m.beta, gamma: m.gamma };
      return { recovered: true, phase: this.state };
    }
    return { progress: 0, phase: 'recover' };
  }

  relax(m) {
    this.state = 'held';
    this.liftAt = 0;
    this.lobe = null;
    this.deferred = null;
    this.grabPeak = 0;
    this.calmSince = 0;
    this.moveSince = 0;
    this.armedAt = 0;
    this.stillSince = 0;
    this.stillHome = false;
    this.stillPose = null;
    this.anchor = m ? { beta: m.beta, gamma: m.gamma } : null;
  }

  /** How far through the release meter the current lift is, 0..1. */
  liftProgress(now = 0) {
    if (this.state !== 'lifting' || !this.liftAt) return 0;
    // The meter is a little longer than the legal window so the clean band
    // sits under the thumb instead of at the very end of the track.
    return clamp((now - this.liftAt) / (this.idealMs + this.windowMs + 120), 0, 1);
  }

  /** A phone that has stopped sending cannot keep a gesture half-made. */
  isStale(now = Date.now(), maxMs = 280) {
    return this.state !== this.restState && this.lastSeenAt > 0 && now - this.lastSeenAt > maxMs;
  }
}
