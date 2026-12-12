/**
 * Paper League Golf — the on-device motion swing.
 *
 * A pure gesture processor (no DOM, no timers): the phone page feeds it raw
 * DeviceMotion readings with their own timestamps and gets back at most a
 * handful of events. Raw readings never leave this module; only the finished
 * `{ power, accuracy }` (and optional 0..1.12 backswing previews) do.
 *
 * Model: the phone is held like a club grip, screen facing the player, top
 * edge toward the hands. A swing is a rotation about the screen normal (z).
 * Right-handed: the backswing rotates the bottom edge toward the player's
 * right (+z, counter-clockwise as seen on the screen). Left-handed input is
 * mirrored (z and y negated) so both hands produce identical numbers.
 *
 *   address (still) → backswing (rotate back ≥ minBack for ≥ minBackMs)
 *   → forward pass (rotate forward at a swing's pace) → commit when the
 *   forward pass crosses the calibrated strike point.
 *
 * Power   = backswing amplitude / full backswing angle (linear, so putting is
 *           predictable), with the same small tempo factor the mouse swing
 *           uses (shared/golf-swing.js): 0..1.12, 1.0 is full, >1 is overhit.
 * Accuracy= off-axis rotation during the forward pass (face twist about the
 *           shaft + tipping out of the swing plane, dead-zoned and capped)
 *           + tempo error + an overhit pull. −1..1, 0 is on line.
 *
 * Frame-rate independence: every threshold is in degrees, deg/s or ms; the
 * low-pass is exponential in real time; integration is trapezoidal; the
 * strike crossing is interpolated between samples.
 */

export const MOTION = {
  tauMs: 14,               // low-pass time constant for rotation rates
  gravityTauMs: 160,       // low-pass for the gravity estimate (address angle only)
  rateDeadband: 1.5,       // deg/s: primary rates below this (after bias) count as zero
  noiseK: 2.5,             // adaptive deadband = max(rateDeadband, noiseK × calibrated noise σ)
  fullBack: 140,           // deg of backswing that is power 1.0 for full clubs
  fullBackPutter: 60,      // deg for the putter: finer low-end control
  gentleScale: 0.45,       // seated / small-gesture mode scales angles and rates by this
  minBack: 6,              // deg: smaller backswings are waggles
  minBackPutter: 2.4,
  minBackFloor: 1.4,       // never below this, even in gentle putter mode
  minBackMs: 250,          // the backswing must build (start of rise → peak) for at least this long
  addressMs: 110,          // the phone must be still this long after arming before a backswing counts
  stillRate: 28,           // deg/s: "still" at address
  forwardStartDeg: 1.5,    // forward pass starts this far (+ a share of the peak) below the peak…
  forwardStartShare: 0.06,
  minForwardRate: 9,       // …moving forward at least this fast (deg/s, filtered)
  maxForwardMs: 1200,      // a forward pass slower than this is handling, not a swing
  strikeShare: 0.9,        // commit once this share of the backswing has been returned
  releaseGraceMs: 260,     // releasing mid forward pass still lets the strike land within this
  wrongWayDeg: 25,         // swinging forward first this far = wrong hand setting
  maxArmMs: 20000,
  maxGapMs: 300,           // a sensor gap longer than this cancels (page hidden, sensor stall)
  tempoSlow: 0.9,          // backswings returned per second below which the swing is "slow"
  tempoFast: 9,            // …above which it is a flick
  offDeadzone: 5,          // deg of off-axis rotation that is free
  offFull: 45,             // deg of off-axis rotation (after dead zone) = accuracy 1
  offMax: 0.6,             // off-axis alone never exceeds this
  twistWeight: 1,          // rotation about the shaft (face opening / closing)
  planeWeight: 0.5,        // tipping out of the swing plane
  maxPower: 1.12,
  overhit: 1.1,
  powerCurve: 1,           // power = floor + (1 − floor) × amp^curve below full; 1 = linear
  powerFloor: 0,           // a real swing never reports less than this (full clubs)
  powerFloorPutter: 0,
  powerCurvePutter: 1,
  maxPowerPutter: 1.12,    // the putter's own ceiling (no overhit when this is 1)
  overSlope: 1,            // above full, power climbs this much per unit of extra backswing
  overErrSlope: 4,         // accuracy pull per unit of overhit…
  overErrMax: 0.5,         // …never more than this
  calMinSamples: 15,
  calMinMs: 400,
  calMaxNoise: 9,          // deg/s σ: more than this is not "still"
  calMaxBias: 12,          // deg/s mean: more than this is a slow rotation, not a still pose
  axisStart: 18,           // deg/s (free axis): the first real motion this fast sets the swing axis
  axisReseed: 0.5,         // free axis: at address, motion mostly off the axis (|cos| below this) re-picks it
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fin = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const DEG = Math.PI / 180;

/** Device-frame vector → screen frame for a screen angle (deg). z is unchanged. */
export function toScreenFrame(v, angle = 0) {
  const a = fin(angle) * DEG;
  const c = Math.cos(a), s = Math.sin(a);
  return { x: c * v.x + s * v.y, y: -s * v.x + c * v.y, z: v.z };
}

/** Screen frame → device frame (inverse of toScreenFrame). */
export function toDeviceFrame(v, angle = 0) {
  const a = fin(angle) * DEG;
  const c = Math.cos(a), s = Math.sin(a);
  return { x: c * v.x - s * v.y, y: s * v.x + c * v.y, z: v.z };
}

/** W3C rotationRate {alpha: about z, beta: about x, gamma: about y} (deg/s) → {x,y,z}. */
function rates(r) {
  if (!r) return null;
  const a = r.alpha, b = r.beta, g = r.gamma;
  if (![a, b, g].some((v) => Number.isFinite(Number(v)) && v !== null)) return null;
  return { x: fin(b), y: fin(g), z: fin(a) };
}

function vec(a) {
  if (!a) return null;
  if (![a.x, a.y, a.z].some((v) => Number.isFinite(Number(v)) && v !== null)) return null;
  return { x: fin(a.x), y: fin(a.y), z: fin(a.z) };
}

/** Signed angle (deg) that rotates 2D vector p onto q, in the screen x-y plane. */
function planeAngle(p, q) {
  const cross = p.x * q.y - p.y * q.x;
  const dot = p.x * q.x + p.y * q.y;
  return Math.atan2(cross, dot) / DEG;
}

/**
 * Summarise a still "address" capture: gyro bias, noise and the neutral
 * gravity direction. Pure; the caller discards the samples afterwards.
 */
export function summariseStill(samples = [], cfg = MOTION) {
  const rs = [], gs = [];
  let t0 = Infinity, t1 = -Infinity;
  for (const s of samples) {
    const r = rates(s?.rotationRate);
    if (r) rs.push(r);
    const g = vec(s?.accelerationIncludingGravity);
    if (g) gs.push(g);
    if (Number.isFinite(s?.t)) { t0 = Math.min(t0, s.t); t1 = Math.max(t1, s.t); }
  }
  const span = t1 - t0;
  if (rs.length < cfg.calMinSamples || !(span >= cfg.calMinMs)) {
    return { ok: false, reason: rs.length ? 'too-short' : 'no-data', samples: rs.length };
  }
  const mean = (arr, k) => arr.reduce((a, v) => a + v[k], 0) / arr.length;
  const bias = { x: mean(rs, 'x'), y: mean(rs, 'y'), z: mean(rs, 'z') };
  let varSum = 0;
  for (const r of rs) varSum += (r.x - bias.x) ** 2 + (r.y - bias.y) ** 2 + (r.z - bias.z) ** 2;
  const noise = Math.sqrt(varSum / (rs.length * 3));
  const biasMag = Math.hypot(bias.x, bias.y, bias.z);
  const gravity = gs.length >= cfg.calMinSamples / 2
    ? { x: mean(gs, 'x'), y: mean(gs, 'y'), z: mean(gs, 'z') }
    : null;
  const rateHz = (rs.length - 1) / (span / 1000);
  if (noise > cfg.calMaxNoise || biasMag > cfg.calMaxBias) {
    return { ok: false, reason: 'moving', noise, bias, gravity, rateHz, samples: rs.length };
  }
  let flat = false;
  if (gravity) {
    const g = Math.hypot(gravity.x, gravity.y, gravity.z) || 1;
    flat = Math.abs(gravity.z) / g > 0.85; // screen pointing at the sky / floor
  }
  return { ok: true, bias, noise, gravity, flat, rateHz, samples: rs.length };
}

/**
 * createMotionSwing(opts)
 *   opts: { handed: 'right'|'left', gentle: boolean, club: string, config: Partial<MOTION> }
 * Methods:
 *   calibrate(samples) → summariseStill result (also applied when ok)
 *   arm(t, { club?, handed?, gentle? }?) → events
 *   sample({ t, rotationRate, acceleration?, accelerationIncludingGravity?, orientation }, handed?) → events
 *   release(t) → events   (finger lifted: cancels unless the forward pass is already under way)
 *   cancel(reason) → { type:'cancel', reason } | null
 *   set({ handed, gentle, club }), state()
 * Events: { type:'backswing', backswing } | { type:'commit', power, accuracy, tempo, … } | { type:'cancel', reason }
 */
export function createMotionSwing(opts = {}) {
  const cfg = { ...MOTION, ...(opts.config || {}) };
  const o = {
    handed: opts.handed === 'left' ? 'left' : 'right',
    gentle: Boolean(opts.gentle),
    adaptivePlane: Boolean(opts.adaptivePlane),
    club: opts.club || 'iron',
  };
  let cal = { bias: { x: 0, y: 0, z: 0 }, noise: 0, gravity: null, calibrated: false };
  let g = null;           // low-passed gravity (device frame)
  let gT = null;
  let s = fresh();

  function fresh() {
    return {
      phase: 'idle',      // idle | address | back | down | done
      armedAt: 0, lastT: null, prevRaw: null,
      f: null,            // filtered screen-frame rates
      theta: 0, thetaPrevF: 0,
      stillSince: null, ready: false,
      backStartT: null, peak: 0, peakT: 0,
      off: { x: 0, y: 0 }, // integrated off-axis rotation in the forward pass
      releasedAt: null,
      lastBack: -1,
      axis: null,         // free axis: the backswing's own rotation axis (screen frame, unit)
      axisSum: null,
    };
  }

  const scale = () => (o.gentle ? cfg.gentleScale : 1);
  const isPutter = () => o.club === 'putter';
  const fullBack = () => (isPutter() ? cfg.fullBackPutter : cfg.fullBack) * scale();
  const minBack = () => Math.max(cfg.minBackFloor, (isPutter() ? cfg.minBackPutter : cfg.minBack) * scale());
  const minForwardRate = () => cfg.minForwardRate * scale();
  const stillRate = () => cfg.stillRate * Math.max(0.6, scale());
  const deadband = () => Math.max(cfg.rateDeadband * Math.max(0.6, scale()), cfg.noiseK * cal.noise);

  function cancelEvt(reason) {
    if (s.phase === 'idle' || s.phase === 'done') return null;
    s.phase = 'done';
    return { type: 'cancel', reason };
  }

  function addressAngle() {
    // Where the club is relative to the calibrated neutral pose, from gravity.
    if (!g || !cal.gravity) return 0;
    const p = { x: g.x, y: g.y }, q = { x: cal.gravity.x, y: cal.gravity.y };
    const gm = Math.hypot(g.x, g.y, g.z), cm = Math.hypot(cal.gravity.x, cal.gravity.y, cal.gravity.z);
    if (Math.hypot(p.x, p.y) < 0.5 * gm || Math.hypot(q.x, q.y) < 0.5 * cm) return 0; // lying flat-ish
    // A +θ device rotation about z turns a world-fixed vector by −θ in the device frame.
    let th = planeAngle(p, q);
    if (o.handed === 'left') th = -th;
    return clamp(th, -35, 35);
  }

  /** Backswing amplitude (1 = full) → swing power, through the configured curve. */
  function powerOf(amp) {
    if (amp <= 0) return 0;
    const putt = isPutter();
    const curve = putt ? cfg.powerCurvePutter : cfg.powerCurve;
    const floor = putt ? cfg.powerFloorPutter : cfg.powerFloor;
    if (amp >= 1) return clamp(1 + (amp - 1) * cfg.overSlope, 0, putt ? Math.min(cfg.maxPower, cfg.maxPowerPutter) : cfg.maxPower);
    return clamp(floor + (1 - floor) * Math.pow(amp, curve), 0, cfg.maxPower);
  }

  function backswingValue() {
    // the live meter shows the power this backswing would hit with
    const amp = s.theta / fullBack();
    return amp < 0.02 ? 0 : powerOf(amp);
  }

  function pushBack(events) {
    const v = Math.round(backswingValue() * 1000) / 1000;
    if (Math.abs(v - s.lastBack) >= 0.004) {
      s.lastBack = v;
      events.push({ type: 'backswing', backswing: v });
    }
  }

  function commit(t, thetaC) {
    const fb = fullBack();
    const amp = s.peak / fb;
    const returned = clamp((s.peak - thetaC) / Math.max(1e-6, s.peak), 0, 2);
    const dt = Math.max(0.016, (t - s.peakT) / 1000);
    const tempo = returned / dt;
    let factor = 1, tempoErr = 0;
    if (tempo < cfg.tempoSlow) {
      const k = Math.min(1, (cfg.tempoSlow - tempo) / cfg.tempoSlow);
      factor = 1 - 0.08 * k;
      tempoErr = 0.22 * k;
    } else if (tempo > cfg.tempoFast) {
      const k = Math.min(1, (tempo - cfg.tempoFast) / cfg.tempoFast);
      factor = 1 + 0.03 * k;
      tempoErr = -0.25 * k;
    }
    const offDeg = cfg.twistWeight * s.off.y + cfg.planeWeight * s.off.x;
    const dz = Math.abs(offDeg) <= cfg.offDeadzone ? 0 : offDeg - Math.sign(offDeg) * cfg.offDeadzone;
    const offErr = clamp(dz / cfg.offFull, -cfg.offMax, cfg.offMax);
    const base = powerOf(amp);
    const over = Math.max(0, base - 1);
    const overErr = over > 0 ? Math.min(cfg.overErrMax, over * cfg.overErrSlope) * Math.sign(offErr || 1) : 0;
    const accuracy = clamp(offErr + tempoErr + overErr, -1, 1);
    const power = clamp(base * factor, 0, cfg.maxPower);
    s.phase = 'done';
    return {
      type: 'commit', power, accuracy, tempo,
      backswing: clamp(amp, 0, cfg.maxPower), peakDeg: s.peak,
      offAxisDeg: offDeg, durationMs: t - s.armedAt, source: 'motion',
    };
  }

  const api = {
    config: cfg,
    set(next = {}) {
      if (next.handed) o.handed = next.handed === 'left' ? 'left' : 'right';
      if (next.gentle !== undefined) o.gentle = Boolean(next.gentle);
      if (next.club) o.club = String(next.club);
      return { ...o };
    },
    options() { return { ...o }; },
    calibration() { return { ...cal }; },

    calibrate(samples) {
      const r = summariseStill(samples, cfg);
      if (r.ok) {
        cal = { bias: r.bias, noise: r.noise, gravity: r.gravity, calibrated: true };
        if (r.gravity) { g = { ...r.gravity }; }
      }
      return r;
    },

    arm(t, more = {}) {
      api.set(more);
      s = fresh();
      s.phase = 'address';
      s.armedAt = fin(t);
      s.lastT = fin(t);
      s.theta = addressAngle();
      s.thetaPrevF = 0;
      s.stillSince = fin(t);
      const events = [];
      pushBack(events);
      return events;
    },

    armed() { return s.phase === 'address' || s.phase === 'back' || s.phase === 'down'; },
    state() { return { phase: s.phase, theta: s.theta, peak: s.peak, backswing: backswingValue() }; },

    sample(raw = {}, handed) {
      if (handed) api.set({ handed });
      const t = fin(raw.t);
      const r0 = rates(raw.rotationRate);
      const ag = vec(raw.accelerationIncludingGravity);
      // Gravity estimate runs all the time (used for the address angle).
      if (ag) {
        if (!g || gT === null) g = { ...ag };
        else {
          const k = 1 - Math.exp(-Math.max(0, t - gT) / cfg.gravityTauMs);
          g = { x: g.x + (ag.x - g.x) * k, y: g.y + (ag.y - g.y) * k, z: g.z + (ag.z - g.z) * k };
        }
        gT = t;
      }
      const events = [];
      if (!api.armed() || !r0) return events;

      const dtMs = t - s.lastT;
      if (dtMs <= 0) return events;               // duplicate / out-of-order sample
      if (dtMs > cfg.maxGapMs) { events.push(cancelEvt('sensor-gap')); return events; }
      if (t - s.armedAt > cfg.maxArmMs) { events.push(cancelEvt('timeout')); return events; }
      const dt = dtMs / 1000;

      // Bias removal (device frame) → screen frame → handedness mirror.
      const unb = { x: r0.x - cal.bias.x, y: r0.y - cal.bias.y, z: r0.z - cal.bias.z };
      const sc = toScreenFrame(unb, raw.orientation);
      if (o.handed === 'left') { sc.z = -sc.z; sc.y = -sc.y; }

      // Exponential low-pass in real time.
      if (!s.f) s.f = { ...sc };
      else {
        const k = 1 - Math.exp(-dtMs / cfg.tauMs);
        s.f = { x: s.f.x + (sc.x - s.f.x) * k, y: s.f.y + (sc.y - s.f.y) * k, z: s.f.z + (sc.z - s.f.z) * k };
      }
      // Free axis (adaptivePlane): a real swing rarely turns about one gyro axis. The backswing's
      // own 3D rotation axis is learned from the motion (its first real move picks it, every
      // backswing sample refines it, weighted by how hard it pushes along it) and frozen at the
      // top; the swing is then measured along that axis. Whichever way the club goes back is
      // "back", so any grip, any wrist roll and either hand work.
      const fm = Math.hypot(s.f.x, s.f.y, s.f.z);
      if (o.adaptivePlane && s.ready && (s.phase === 'address' || s.phase === 'back')) {
        const start = cfg.axisStart * Math.max(0.6, scale());
        const along = s.axis ? s.f.x * s.axis.x + s.f.y * s.axis.y + s.f.z * s.axis.z : 0;
        const reseed = s.phase === 'address' && fm > start && (!s.axis || along < cfg.axisReseed * fm);
        if (reseed) {
          s.axis = { x: s.f.x / fm, y: s.f.y / fm, z: s.f.z / fm };
          s.axisSum = { x: s.axis.x * fm * dt, y: s.axis.y * fm * dt, z: s.axis.z * fm * dt };
          s.theta = 0;
          s.thetaPrevF = 0;
          s.backStartT = t;
        } else if (s.axis && along > 0) {
          const w = along * dt;
          s.axisSum.x += s.f.x * w;
          s.axisSum.y += s.f.y * w;
          s.axisSum.z += s.f.z * w;
          const n = Math.hypot(s.axisSum.x, s.axisSum.y, s.axisSum.z) || 1;
          s.axis = { x: s.axisSum.x / n, y: s.axisSum.y / n, z: s.axisSum.z / n };
        }
      }
      const free = o.adaptivePlane;
      const rate = free ? (s.axis ? s.f.x * s.axis.x + s.f.y * s.axis.y + s.f.z * s.axis.z : 0) : s.f.z;
      const db = deadband();
      const wz = Math.abs(rate) < db ? 0 : rate;
      const thPrev = s.theta;
      s.theta += 0.5 * (s.thetaPrevF + wz) * dt;   // trapezoid
      s.thetaPrevF = wz;
      s.lastT = t;

      // Off-axis rotation counts from the top of the backswing (reset at each new peak).
      if (s.phase === 'back' || s.phase === 'down') {
        if (free && s.axis) {
          // Off the swing axis: twist about the club's shaft (the phone's long edge, kept
          // perpendicular to the axis) and tipping out of the swing plane.
          const a = s.axis;
          const along = s.f.x * a.x + s.f.y * a.y + s.f.z * a.z;
          const px = s.f.x - along * a.x, py = s.f.y - along * a.y, pz = s.f.z - along * a.z;
          let hx = -a.y * a.x, hy = 1 - a.y * a.y, hz = -a.y * a.z;
          const hn = Math.hypot(hx, hy, hz) || 1;
          hx /= hn; hy /= hn; hz /= hn;
          const wx = a.y * hz - a.z * hy, wy = a.z * hx - a.x * hz, wz2 = a.x * hy - a.y * hx;
          s.off.y += (px * hx + py * hy + pz * hz) * dt;
          s.off.x += (px * wx + py * wy + pz * wz2) * dt;
        } else {
          s.off.x += s.f.x * dt;
          s.off.y += s.f.y * dt;
        }
      }

      if (s.phase === 'address') {
        if ((free && !s.axis ? fm : Math.abs(rate)) > stillRate()) s.stillSince = null;
        else if (s.stillSince === null) s.stillSince = t;
        if (!s.ready && s.stillSince !== null && t - s.stillSince >= cfg.addressMs) s.ready = true;
        if (!free && s.theta < -Math.max(cfg.wrongWayDeg * scale(), 3 * minBack())) {
          events.push(cancelEvt('wrong-way'));
          return events;
        }
        // The backswing's rise starts at the last moment the club was not moving back.
        if (wz <= 0 || s.backStartT === null) s.backStartT = t;
        if (s.ready && wz > 0 && s.theta >= minBack()) {
          s.phase = 'back';
          s.peak = s.theta; s.peakT = t;
          s.off = { x: 0, y: 0 };
        }
        pushBack(events);
        return events;
      }

      if (s.phase === 'back') {
        if (s.theta > s.peak) { s.peak = s.theta; s.peakT = t; s.off = { x: 0, y: 0 }; }
        const startAt = Math.max(cfg.forwardStartDeg * scale(), cfg.forwardStartShare * s.peak);
        if (s.peak - s.theta >= startAt && rate < -minForwardRate()) {
          // Gate: a real backswing builds for a while; a shake flicks.
          const built = s.peakT - (s.backStartT ?? s.armedAt);
          if (built < cfg.minBackMs) {
            // Not a swing: back to address, which needs stillness again.
            s.phase = 'address'; s.ready = false; s.stillSince = null;
            s.peak = 0; s.backStartT = null;
            pushBack(events);
            return events;
          }
          s.phase = 'down';
        } else {
          pushBack(events);
          return events;
        }
      }

      if (s.phase === 'down') {
        if (s.theta > s.peak) {        // went back up past the old top: still a backswing
          s.phase = 'back'; s.peak = s.theta; s.peakT = t; s.off = { x: 0, y: 0 };
          pushBack(events);
          return events;
        }
        const target = s.peak * (1 - cfg.strikeShare);
        if (s.theta <= target) {
          // Interpolate the exact crossing so 60 Hz and 120 Hz agree.
          const span = thPrev - s.theta;
          const u = span > 1e-9 ? clamp((thPrev - target) / span, 0, 1) : 1;
          const tc = t - dtMs + u * dtMs;
          if (tc - s.peakT > cfg.maxForwardMs) { events.push(cancelEvt('too-slow')); return events; }
          events.push(commit(tc, target));
          return events;
        }
        if (t - s.peakT > cfg.maxForwardMs) { events.push(cancelEvt('too-slow')); return events; }
        if (s.releasedAt !== null && t - s.releasedAt > cfg.releaseGraceMs) {
          events.push(cancelEvt('released'));
          return events;
        }
        pushBack(events);
      }
      return events;
    },

    /** Finger lifted. Before the forward pass this cancels; during it, the strike gets a short grace. */
    release(t) {
      if (s.phase === 'down') { s.releasedAt = fin(t); return []; }
      const e = cancelEvt('released');
      return e ? [e] : [];
    },

    cancel(reason = 'cancelled') {
      return cancelEvt(reason);
    },

    reset() { s = fresh(); },
  };
  return api;
}
