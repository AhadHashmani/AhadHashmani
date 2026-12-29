/**
 * Body flight — pose landmarks to flight controls.
 *
 * Adapted from Firn's `src/input/gesture.ts` (MIT © the Firn authors). The
 * measuring maths, the adaptive filter and the calibration idea are theirs;
 * the mapping at the bottom is changed from a ski slope to a paper plane:
 *
 *   lean          → bank (a small lean is a long turn)
 *   arms up/down  → pitch (arms out like wings climb, arms down dive)
 *   crouch        → tuck, which adds speed
 *   a two-arm push down through the hips → boost
 *   a hop         → a flap (another small boost)
 *
 * No DOM and no MediaPipe imports here, so this can be exercised with synthetic
 * landmarks in the tests. `public/js/bodyflight.js` owns the camera and model.
 */

export const JOINT = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * The one-euro scheme: heavy smoothing at rest, light smoothing while moving,
 * so the bank does not jitter and a fast lean is not left behind. Equations
 * follow Casiez, Roussel & Vogel (CHI 2012); this implementation is adapted
 * from Firn's `AdaptiveFilter`.
 */
export class AdaptiveFilter {
  constructor(minCutoff = 1.2, speedGain = 0.04, rateCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.speedGain = speedGain;
    this.rateCutoff = rateCutoff;
    this.value = 0;
    this.rate = 0;
    this.lastTime = -1;
  }

  static blend(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset() {
    this.lastTime = -1;
    this.rate = 0;
  }

  get velocity() {
    return this.rate;
  }

  step(sample, time) {
    if (this.lastTime < 0 || time <= this.lastTime) {
      this.value = sample;
      this.rate = 0;
      this.lastTime = time;
      return sample;
    }
    const dt = Math.max(1e-4, time - this.lastTime);
    this.lastTime = time;
    const rawRate = (sample - this.value) / dt;
    this.rate += (rawRate - this.rate) * AdaptiveFilter.blend(this.rateCutoff, dt);
    const cutoff = this.minCutoff + this.speedGain * Math.abs(this.rate);
    this.value += (sample - this.value) * AdaptiveFilter.blend(cutoff, dt);
    return this.value;
  }
}

/** The measurements taken from one frame, in the mirrored view. */
export function measureBody(landmarks, aspect = 16 / 9) {
  if (!Array.isArray(landmarks) || landmarks.length < 25) return null;
  const ls = landmarks[JOINT.leftShoulder];
  const rs = landmarks[JOINT.rightShoulder];
  const lh = landmarks[JOINT.leftHip];
  const rh = landmarks[JOINT.rightHip];
  if (!ls || !rs || !lh || !rh) return null;
  const mx = (p) => (1 - p.x) * aspect;
  const lsx = mx(ls);
  const rsx = mx(rs);
  const shoulderX = (lsx + rsx) / 2;
  const shoulderY = (ls.y + rs.y) / 2;
  const hipX = (mx(lh) + mx(rh)) / 2;
  const hipY = (lh.y + rh.y) / 2;
  const vis = (p) => (p.visibility ?? 1);
  const lw = landmarks[JOINT.leftWrist];
  const rw = landmarks[JOINT.rightWrist];
  const lwv = lw ? (lw.visibility ?? 1) : 0;
  const rwv = rw ? (rw.visibility ?? 1) : 0;
  return {
    tilt: Math.atan2(rs.y - ls.y, rsx - lsx),
    offset: shoulderX - hipX,
    shoulderY,
    hipY,
    torso: Math.max(0.04, Math.hypot(shoulderX - hipX, shoulderY - hipY)),
    confidence: Math.min(vis(ls), vis(rs), vis(lh), vis(rh)),
    leftWristX: lw ? mx(lw) : 0,
    leftWristY: lw ? lw.y : 0,
    leftWristSeen: lwv,
    rightWristX: rw ? mx(rw) : 0,
    rightWristY: rw ? rw.y : 0,
    rightWristSeen: rwv,
  };
}

export const BODY_TUNING = {
  fullTilt: 0.34,
  fullShift: 0.34,
  tiltWeight: 0.55,
  deadZone: 0.07,
  gain: 1.2,
  /** shoulders drop this many torso lengths for a complete tuck */
  crouchFull: 0.4,
  /** arm height above the shoulders, in torso lengths, that is a full climb */
  armUpFull: 0.12,
  /** arm height below the hips, in torso lengths, that is a full dive */
  armDownFull: 0.9,
  /** wrist speed (torso lengths/s, downward) and lift needed for a boost */
  pushSpeed: 3.2,
  pushWindow: 0.7,
  pushCooldown: 0.9,
  hopSpeed: 1.4,
  hopCooldown: 0.9,
  calibrationSeconds: 2,
  minConfidence: 0.45,
};

/** A small dead zone, then proportional steering, clamped to ±1. */
export function shapeSteer(lean, deadZone, gain) {
  const mag = Math.abs(lean);
  if (mag <= deadZone) return 0;
  const out = ((mag - deadZone) / (1 - deadZone)) * gain;
  return Math.sign(lean) * Math.min(out, 1);
}

/**
 * One frame of body controls. Calibration gathers a neutral stance for
 * `calibrationSeconds`; until it finishes, the controls are centred (so the
 * player is not thrown sideways while the ring fills).
 */
export class BodyFlight {
  constructor(tuning = BODY_TUNING) {
    this.tuning = { ...BODY_TUNING, ...tuning };
    this.leanFilter = new AdaptiveFilter(1.1, 0.06, 1.1);
    this.hipFilter = new AdaptiveFilter(4, 1.2, 3);
    this.wristFilterL = new AdaptiveFilter(4, 1.2, 3);
    this.wristFilterR = new AdaptiveFilter(4, 1.2, 3);
    this.leftUpAt = -10;
    this.rightUpAt = -10;
    this.nextHopAt = 0;
    this.nextPushAt = 0;
    this.reset();
  }

  reset() {
    this.calibrated = false;
    this.calibration = 0;
    this.startedAt = -1;
    this.samples = 0;
    this.neutral = null;
    this.leanFilter.reset();
    this.hipFilter.reset();
    this.wristFilterL.reset();
    this.wristFilterR.reset();
    this.leftUpAt = -10;
    this.rightUpAt = -10;
    this.lastBoost = 0;
    this.controls = { tracked: false, calibrated: false, calibration: 0, bank: 0, pitch: 0, tuck: 0, boost: 0, hop: false };
  }

  /** Restart the stand-still capture (the phone's rail tap calls this). */
  recalibrate() {
    this.calibrated = false;
    this.calibration = 0;
    this.startedAt = -1;
    this.samples = 0;
    this.neutral = null;
  }

  /**
   * @param {Array} landmarks MediaPipe's 33 pose landmarks (x/y in 0..1)
   * @param {number} aspect video width / height
   * @param {number} now seconds
   */
  update(landmarks, aspect, now) {
    const m = measureBody(landmarks, aspect);
    const t = this.tuning;
    if (!m || m.confidence < t.minConfidence) {
      this.controls = { ...this.controls, tracked: false, bank: 0, pitch: 0, tuck: 0, boost: 0, hop: false };
      return this.controls;
    }

    if (this.startedAt < 0) this.startedAt = now;
    if (!this.calibrated) {
      const dt = Math.max(0, now - this.startedAt);
      this.calibration = clamp(dt / t.calibrationSeconds, 0, 1);
      this.samples += 1;
      if (!this.neutral) {
        this.neutral = {
          tilt: m.tilt,
          offset: m.offset,
          shoulderY: m.shoulderY,
          hipY: m.hipY,
          torso: m.torso,
          count: 1,
        };
      } else {
        const n = this.neutral;
        const k = 1 / (n.count + 1);
        n.tilt += (m.tilt - n.tilt) * k;
        n.offset += (m.offset - n.offset) * k;
        n.shoulderY += (m.shoulderY - n.shoulderY) * k;
        n.hipY += (m.hipY - n.hipY) * k;
        n.torso += (m.torso - n.torso) * k;
        n.count += 1;
      }
      if (this.calibration >= 1) this.calibrated = true;
      this.controls = {
        tracked: true,
        calibrated: this.calibrated,
        calibration: this.calibration,
        bank: 0,
        pitch: 0,
        tuck: 0,
        boost: 0,
        hop: false,
      };
      return this.controls;
    }

    const n = this.neutral;
    const leanRaw =
      (t.tiltWeight * (m.tilt - n.tilt)) / t.fullTilt +
      ((1 - t.tiltWeight) * (m.offset - n.offset)) / Math.max(0.02, n.torso * t.fullShift);
    const lean = this.leanFilter.step(leanRaw, now);
    const bank = shapeSteer(lean, t.deadZone, t.gain);

    // Shoulders dropping in image space (y grows down) is a crouch.
    const drop = (m.shoulderY - n.shoulderY) / n.torso;
    const tuck = clamp(drop / t.crouchFull, 0, 1);

    // Arms: wrists above the shoulders climb, below the hips dive. Average the
    // visible wrists; one arm alone still flies.
    const wristHeights = [];
    if (m.leftWristSeen > 0.4) wristHeights.push((m.shoulderY - m.leftWristY) / n.torso);
    if (m.rightWristSeen > 0.4) wristHeights.push((m.shoulderY - m.rightWristY) / n.torso);
    const armUp = wristHeights.length ? wristHeights.reduce((a, b) => a + b, 0) / wristHeights.length : -0.55;
    // Neutral arms hang about 0.55 torso lengths below the shoulders. From
    // there, raising them to shoulder height climbs; dropping them to the hips
    // dives. The two sides have their own ranges so a small lift already reads.
    const NEUTRAL_ARM = -0.55;
    const pitch = armUp >= NEUTRAL_ARM
      ? clamp((armUp - NEUTRAL_ARM) / (t.armUpFull - NEUTRAL_ARM), 0, 1)
      : clamp((armUp - NEUTRAL_ARM) / (t.armDownFull - NEUTRAL_ARM), -1, 0);

    // A push: a wrist that was above the chest drops fast past the hips. The
    // two wrists are tracked separately so a one-armed push still works.
    let boost = 0;
    if (m.leftWristSeen > 0.4) {
      const h = this.wristFilterL.step(m.leftWristY, now);
      if (h < m.shoulderY - 0.1) this.leftUpAt = now;
      if (this.wristFilterL.velocity > t.pushSpeed && now - this.leftUpAt < t.pushWindow && now > this.nextPushAt) {
        boost = 1;
        this.nextPushAt = now + t.pushCooldown;
      }
    }
    if (m.rightWristSeen > 0.4) {
      const h = this.wristFilterR.step(m.rightWristY, now);
      if (h < m.shoulderY - 0.1) this.rightUpAt = now;
      if (this.wristFilterR.velocity > t.pushSpeed && now - this.rightUpAt < t.pushWindow && now > this.nextPushAt) {
        boost = 1;
        this.nextPushAt = now + t.pushCooldown;
      }
    }

    // A hop lifts the hips in image space; it is a flap, not a jump.
    const hip = this.hipFilter.step(m.hipY, now);
    let hop = false;
    if (this.hipFilter.velocity < -t.hopSpeed && now > this.nextHopAt) {
      hop = true;
      this.nextHopAt = now + t.hopCooldown;
    }
    void hip;

    if (boost) this.lastBoost = now;
    this.controls = {
      tracked: true,
      calibrated: true,
      calibration: 1,
      bank,
      pitch,
      tuck,
      boost,
      hop,
      lean,
      armUp,
    };
    return this.controls;
  }
}
