/**
 * Hoops motion: raise the phone, flick through the release.
 *
 * The phone only streams orientation and motion. This state machine lives on
 * the screen (like the rest of the rules) and turns those samples into one
 * shot reading. A short dip or a press on the phone picks up a ball.
 *
 *   IDLE      no ball in hand
 *   HELD      ball in hand; the phone has to sit near the comfortable grip
 *             once (so a follow-through cannot count as the next raise)
 *   RAISING   the phone has tipped back toward the set point. The release
 *             meter climbs with it; its green band is the perfect set height
 *   FLICKING  a forward wrist flick has started; its peak speed is measured
 *             for a few frames, then the ball is released
 *
 * Three numbers come out of a release, each a normalized error where 0 is the
 * ideal and ±1 is the edge of the playable range:
 *
 *   arc    how high the phone was set when the flick began (flat ↔ high)
 *   power  how fast the flick was, on a log scale (short ↔ long)
 *   aim    which way the phone pointed before the raise (left ↔ right)
 *
 * Forgiveness lives in three places: the ideal flick speed adapts to the
 * player's own practice shots, aim is read while the phone is still low (where
 * its yaw is steady) and drifts back to centre while the ball is held, and the
 * shot solver ignores small errors entirely (see RELEASE.dead in hoops.js).
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapDeg = (d) => {
  let v = d % 360;
  if (v > 180) v -= 360;
  if (v < -180) v += 360;
  return v;
};

export const HOOPS_MOTION = {
  /** samples averaged into the comfortable grip */
  calibrationSamples: 18,
  /** degrees of tip-back above the grip that start the raise */
  liftRise: 10,
  pickupDip: 12,
  pickupMs: 90,
  /** the phone must come back under this rise once before a raise counts */
  rearmRise: 7,
  /** a raise that sinks back under this rise is a lowered ball */
  lowerRise: 4,
  /** the ideal set point: degrees above the grip when the flick starts */
  idealRise: 38,
  /** degrees of set error that make a full ±1 arc error */
  arcTolerance: 26,
  /** the ideal forward flick speed, deg/s, before practice personalises it */
  idealRate: 420,
  /** a flick this many times too fast (or too slow) is a full ±1 power error */
  rateSpan: 2.1,
  /** forward rotation that starts a flick, deg/s */
  snapRate: 170,
  /** how long the flick's peak is measured before the ball leaves the hand */
  flickWindowMs: 70,
  /** degrees of yaw that make a full ±1 aim error */
  aimSpan: 16,
  /** aim is only read while the phone is this close to the grip */
  aimReadRise: 24,
  /** how much of the held yaw drifts back to centre per second */
  aimRecentre: 0.35,
  /** how far back the set point is looked up when the flick starts */
  setLookbackMs: 180,
};

export function timingInfo(timing = 0) {
  const t = clamp(Number(timing) || 0, -1, 1);
  const clean = Math.abs(t) <= 0.26;
  return {
    timing: t,
    clean,
    label: clean ? 'CLEAN' : t < 0 ? 'EARLY' : 'LATE',
    short: clean ? 'CLEAN' : t < 0 ? 'EARLY' : 'LATE',
  };
}

/** The release reading → normalized errors. Pure, shared with the tests. */
export function releaseErrors({ rise, rate, aimDeg }, cfg = HOOPS_MOTION) {
  const ideal = cfg.idealRate;
  const arc = (rise - cfg.idealRise) / cfg.arcTolerance;
  const relative = Math.log(Math.max(1, rate) / ideal) / Math.log(cfg.rateSpan);
  // A quick wrist finish is normal. Keep an intentional overshoot possible.
  const power = relative > 0 ? relative * 0.72 : relative;
  const aim = (aimDeg || 0) / cfg.aimSpan;
  return {
    arc: clamp(arc, -1.6, 1.6),
    power: clamp(power, -1.6, 1.6),
    aim: clamp(aim, -1.6, 1.6),
  };
}

/**
 * The keyboard / tap fallback: hold to raise, let go to shoot. The meter
 * climbs at a steady pace, so the release point is the arc; power is the
 * ideal (a key has no speed) and aim comes from the arrow keys or a drag.
 */
export const TAP_SHOT = {
  /** degrees of virtual rise per second while held */
  risePerSecond: 62,
};

export function tapRelease(holdMs, aim = 0, cfg = HOOPS_MOTION) {
  const rise = Math.max(0, (Number(holdMs) || 0) / 1000) * TAP_SHOT.risePerSecond;
  const errors = releaseErrors({ rise, rate: cfg.idealRate, aimDeg: clamp(aim, -1, 1) * cfg.aimSpan * 0.9 }, cfg);
  return { ...errors, rise, rate: cfg.idealRate, source: 'tap' };
}

export function tapMeter(holdMs, cfg = HOOPS_MOTION) {
  const rise = Math.max(0, (Number(holdMs) || 0) / 1000) * TAP_SHOT.risePerSecond;
  return clamp(rise / meterMax(cfg), 0, 1);
}

export function meterMax(cfg = HOOPS_MOTION) {
  return cfg.idealRise + cfg.arcTolerance;
}

/** Meter positions (0..1) of the perfect and good bands, for drawing. */
export function meterBands({ perfect = 0.26, good = 0.52, fire = 1 } = {}, cfg = HOOPS_MOTION) {
  const max = meterMax(cfg);
  const at = (rise) => clamp(rise / max, 0, 1);
  const p = perfect * fire * cfg.arcTolerance;
  const g = good * fire * cfg.arcTolerance;
  return {
    ideal: at(cfg.idealRise),
    perfect: [at(cfg.idealRise - p), at(cfg.idealRise + p)],
    good: [at(cfg.idealRise - g), at(cfg.idealRise + g)],
  };
}

export class HoopsMotion {
  constructor(opts = {}) {
    Object.assign(this, HOOPS_MOTION, opts);
    this.baseIdealRate = this.idealRate;
    this.grip = { beta: 60, gamma: 0, alpha: 0, samples: 0, sumBeta: 0, sumGamma: 0, alphaX: 0, alphaY: 0 };
    this.calibrated = false;
    this.flicks = [];
    this.clear();
  }

  clear() {
    this.state = 'idle';
    this.primed = false;
    this.lastT = -Infinity;
    this.lastSeenAt = 0;
    this.dipAt = null;
    this.liftAt = 0;
    this.rise = 0;
    this.history = [];
    this.flick = null;
    this.aimDeg = 0;
    this.aimHold = 0;
    this.prevAimT = 0;
    this.lastRelease = null;
    this.pose = { rise: 0, side: 0 };
  }

  /** Keep the grip, forget the gesture. The ball (if any) is the caller's. */
  reset() {
    const calibrated = this.calibrated;
    this.clear();
    this.calibrated = calibrated;
  }

  /** The rack put a ball in the hand. */
  arm() {
    if (this.state === 'held' || this.state === 'raising') return;
    this.state = 'held';
    this.primed = false;
    this.dipAt = null;
    this.history.length = 0;
    this.flick = null;
    this.liftAt = 0;
  }

  /** The ball left the hand some other way (horn, drop, recalibration). */
  disarm() {
    this.state = 'idle';
    this.flick = null;
    this.liftAt = 0;
  }

  get holding() {
    return this.state === 'held' || this.state === 'raising' || this.state === 'flicking';
  }

  /** Start a fresh comfortable-grip calibration window. */
  beginCalibration() {
    this.grip = { beta: 60, gamma: 0, alpha: 0, samples: 0, sumBeta: 0, sumGamma: 0, alphaX: 0, alphaY: 0 };
    this.calibrated = false;
    this.clear();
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
    const g = this.grip;
    g.samples += 1;
    g.sumBeta += beta;
    g.sumGamma += Number.isFinite(Number(sample.gamma)) ? Number(sample.gamma) : 0;
    const alpha = Number(sample.alpha);
    if (Number.isFinite(alpha)) {
      // Average yaw on the unit circle: 359° and 1° are neighbours.
      g.alphaX += Math.cos((alpha * Math.PI) / 180);
      g.alphaY += Math.sin((alpha * Math.PI) / 180);
    }
    if (g.samples >= this.calibrationSamples) this.finishCalibration();
    return this.calibrated;
  }

  finishCalibration() {
    const g = this.grip;
    if (!g.samples) return false;
    g.beta = g.sumBeta / g.samples;
    g.gamma = g.sumGamma / g.samples;
    g.alpha = (g.alphaX || g.alphaY) ? (Math.atan2(g.alphaY, g.alphaX) * 180) / Math.PI : 0;
    this.calibrated = true;
    return true;
  }

  calibrate(sample) {
    const beta = Number(sample?.beta);
    if (!Number.isFinite(beta)) return false;
    this.grip = {
      beta,
      gamma: Number(sample.gamma) || 0,
      alpha: Number(sample.alpha) || 0,
      samples: 1,
      sumBeta: beta,
      sumGamma: Number(sample.gamma) || 0,
      alphaX: 0,
      alphaY: 0,
    };
    this.calibrated = true;
    return true;
  }

  /** Practice flicks teach the reader this player's natural flick speed. */
  learnFlick(rate) {
    const r = Number(rate);
    if (!Number.isFinite(r) || r <= 0) return this.idealRate;
    this.flicks.push(r);
    if (this.flicks.length > 5) this.flicks.shift();
    const sorted = [...this.flicks].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    // Lean toward the player's own speed but never all the way: a habitually
    // limp flick still lands a little short until it gets some snap.
    const blended = this.baseIdealRate * 0.15 + median * 0.85;
    this.idealRate = clamp(blended, 260, 640);
    return this.idealRate;
  }

  /** 0..1 position of the release meter for the current rise. */
  meter() {
    return clamp(this.rise / meterMax(this), 0, 1);
  }

  /**
   * Feed one sample. Returns a reading:
   *   { phase, meter, rise }                     every sample
   *   + { raise: true }                           the raise started
   *   + { lower: true }                           a raise sank back down
   *   + { release: { arc, power, aim, ... } }     the ball left the hand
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
    const alpha = Number(sample.alpha);

    // Orientation and gyro packets can alternate at uneven intervals. Use
    // signed pitch travel over a short window, so a duplicated frame, wrist
    // twist or a single rotation-rate spike cannot set the power by itself.
    const rise = wrapDeg(beta - this.grip.beta);
    this.rise = Math.max(0, rise);
    const samples = this.history;
    samples.push({ t, rise });
    while (samples.length && t - samples[0].t > 400) samples.shift();
    let start = samples.length - 1;
    while (start > 0 && t - samples[start].t < 36) start--;
    const span = t - samples[start].t;
    const forward = span >= 25 && span <= 100
      ? Math.max(0, wrapDeg(samples[start].rise - rise) * 1000 / span) : 0;

    // Aim: yaw away from the grip (turning the phone right is +), read only
    // while the phone is low enough for its yaw to be steady.
    if (rise < this.aimReadRise) {
      let yaw = 0;
      if (Number.isFinite(alpha)) yaw = wrapDeg(this.grip.alpha - alpha);
      const side = clamp(gamma - this.grip.gamma, -40, 40) * 0.25;
      const target = clamp(yaw + side, -40, 40);
      this.aimDeg = target;
      if (this.state === 'held' && this.prevAimT) {
        // A slow drift (a player who simply faces a little left) relaxes
        // back to centre; a deliberate turn just before the shot does not.
        this.aimHold += ((t - this.prevAimT) / 1000) * this.aimRecentre;
        this.aimHold = clamp(this.aimHold, 0, 1);
      }
      this.prevAimT = t;
    }
    const aimNow = this.aimDeg * (1 - this.aimHold * 0.6);
    this.pose = { rise: clamp(rise / 48, -1, 1), side: clamp(aimNow / this.aimSpan, -1, 1) };

    const base = { phase: this.state, meter: this.meter(), rise: this.rise, aim: clamp(aimNow / this.aimSpan, -1, 1) };

    if (this.state === 'idle') {
      if (rise > -this.pickupDip) this.dipAt = null;
      else this.dipAt ??= t;
      return { ...base, grab: this.dipAt !== null && t - this.dipAt >= this.pickupMs };
    }

    if (this.state === 'held') {
      if (!this.primed) {
        if (rise <= this.rearmRise) {
          this.primed = true;
          this.aimHold = 0;
        }
        return { ...base, primed: this.primed };
      }
      if (rise >= this.liftRise) {
        this.state = 'raising';
        this.liftAt = t;
        return { ...base, phase: 'raising', raise: true };
      }
      return base;
    }

    // Freeze the meter at the set point as the wrist rolls forward.
    if (this.state === 'raising' || this.state === 'flicking') {
      let height = this.flick?.set ?? this.rise;
      for (const h of samples) if (t - h.t <= 65) height = Math.max(height, h.rise);
      base.meter = clamp(height / meterMax(this), 0, 1);
    }
    if (this.state === 'raising') {
      if (forward >= this.snapRate) {
        // The set point is the highest the phone got just before the flick:
        // by the first flick sample the pitch has already started to fall.
        let set = this.rise;
        for (const h of this.history) if (t - h.t <= this.setLookbackMs) set = Math.max(set, h.rise);
        this.flick = { at: t, set, peak: forward, aimDeg: aimNow };
        this.state = 'flicking';
        return { ...base, phase: 'flicking', flick: true };
      }
      if (rise < this.lowerRise) {
        this.state = 'held';
        this.primed = true;
        this.liftAt = 0;
        return { ...base, phase: 'held', lower: true };
      }
      return base;
    }

    if (this.state === 'flicking') {
      const f = this.flick;
      f.peak = Math.max(f.peak, forward);
      const done = t - f.at >= this.flickWindowMs || forward < this.snapRate * 0.5;
      if (!done) return { ...base, phase: 'flicking' };
      const errors = releaseErrors({ rise: f.set, rate: f.peak, aimDeg: f.aimDeg }, this);
      const release = {
        ...errors,
        rise: f.set,
        rate: f.peak,
        aimDeg: f.aimDeg,
        liftMs: Math.max(0, f.at - this.liftAt),
        // Older readers looked for a one-axis timing; power is its heir.
        timing: errors.power,
        ...timingInfo(errors.power),
      };
      this.lastRelease = { ...release, at: t };
      this.state = 'idle';
      this.flick = null;
      this.liftAt = 0;
      return { ...base, phase: 'released', release };
    }

    return base;
  }

  /** A phone that has stopped sending cannot keep a ball in the air. */
  isStale(now = Date.now(), maxMs = 280) {
    return this.holding && this.lastSeenAt > 0 && now - this.lastSeenAt > maxMs;
  }
}
