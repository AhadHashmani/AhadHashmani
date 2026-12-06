/**
 * Paper Isles — the desk-top flight.
 *
 * A pure simulation of a folded paper plane let loose over a pop-up book on a
 * giant desk. No DOM, no Three.js: the renderer reads this state and draws it.
 *
 * The flight model is deliberately arcade, in the shape of the browser flight
 * sims it was adapted from: the nose always carries speed, bank turns the
 * heading, pitch trades speed for height, and a slow plane sinks. There is no
 * stall to recover from and no runway take-off — the plane is thrown.
 *
 * Two challenges share the model:
 *
 *   rings    a timed course of paper hoops threaded over the book. Each hoop
 *            adds time and a combo; the last one opens the landing window.
 *   landing  a glide onto the paper runway taped to the desk. Touchdown is
 *            graded on the centreline, the descent rate and the speed left.
 *
 * Units are desk units (roughly 10 cm); +z is back toward the player, so the
 * plane starts at +z and flies toward -z. Time is seconds.
 */

export const ISLES = {
  /** the desk the book sits on: a very big desk */
  desk: { halfX: 30, halfZ: 22 },
  /** hoops are measured to their centre; this is the forgiving mouth radius */
  ringRadius: 1.55,
  /** where the plane is held before the throw */
  start: { x: -14, y: 2.4, z: 16, yaw: Math.PI / 2 },
  /** the landing strip is a sheet of paper taped to the desk */
  strip: { x: 22, y: 0, z: 16, dir: Math.PI / 2, halfW: 1.4, halfL: 3 },
  cruise: 4.0,
  maxSpeed: 8.6,
  minSpeed: 1.9,
  turn: 1.35,
  pitchGain: 0.62,
  sink: 0.16,
  boostSpeed: 3.5,
  boostTime: 1.35,
  ceiling: 10.5,
  /** the collision floor is the desk surface */
  floor: 0.24,
  /** a landing must be this slow and this shallow */
  landSpeed: 6.2,
  // A full keyboard dive is about 2.6 units/s, so a shallower limit made the
  // advertised "dive to land" impossible on the keyboard.
  landDescent: 2.8,
  /** speeds are shown through this multiplier so a desk plane reads like a plane */
  displayScale: 9,
};

export const ISLES_MODES = {
  rings: {
    id: 'rings',
    label: 'Ring run',
    blurb: 'Eighteen hoops over the book, then land on the paper strip.',
    timed: true,
    time: 80,
    rings: true,
    launchSpeed: 4.1,
    start: { x: -20, y: 2.4, z: 16, yaw: Math.PI / 2 },
    strip: { x: 22, z: 16, dir: Math.PI / 2, halfW: 1.4, halfL: 3 },
  },
  landing: {
    id: 'landing',
    label: 'Landing trial',
    blurb: 'A high, slow glide. Dive to land.',
    timed: true,
    time: 65,
    rings: false,
    launchSpeed: 4.0,
    // The landing trial uses the clear front straight: the book would hide a
    // strip placed on the far side of the island until the last second.
    start: { x: -20, y: 8.0, z: 16, yaw: Math.PI / 2 },
    strip: { x: 22, z: 16, dir: Math.PI / 2, halfW: 1.5, halfL: 3 },
  },
  free: {
    id: 'free',
    label: 'Free flight',
    blurb: 'No clock, no hoops. Fold, throw, wander the desk.',
    timed: false,
    time: 0,
    rings: false,
    launchSpeed: 4.2,
    start: { x: -20, y: 2.6, z: 16, yaw: Math.PI / 2 },
    strip: { x: 22, z: 16, dir: Math.PI / 2, halfW: 1.5, halfL: 3 },
  },
};

/**
 * The ring course, authored rather than random so the camera always has the
 * lighthouse on one side and the scissors on the other. x is a gentle weave
 * (the plane's turning circle is about 2.5 units), y stays clear of the
 * pop-up hills, and the last three rings line up with the landing strip.
 */
/**
 * A stadium loop around the pop-up book on the desk, which is why every ring
 * after the front straight is facing a different way. The course runs clockwise
 * seen from above: front straight → right turn → back straight → left turn. The
 * last hoop lines up with the landing strip on the right of the straight.
 */
export const RING_COURSE = [
  { x: -9, y: 2.5, z: 16 },
  { x: -3, y: 2.85, z: 16 },
  { x: 3, y: 3.1, z: 16 },
  { x: 9, y: 2.9, z: 16 },
  { x: 15, y: 3.15, z: 12 },
  { x: 18, y: 3.55, z: 6 },
  { x: 18, y: 3.9, z: 0 },
  { x: 15, y: 3.6, z: -6 },
  { x: 10, y: 3.2, z: -11 },
  { x: 4, y: 3.4, z: -14 },
  { x: -2, y: 3.7, z: -14 },
  { x: -8, y: 3.5, z: -13 },
  { x: -14, y: 3.1, z: -10 },
  { x: -18, y: 3.4, z: -5 },
  { x: -18, y: 3.8, z: 1 },
  { x: -18, y: 3.5, z: 7 },
  { x: -16, y: 3.2, z: 12 },
  { x: -15, y: 4.2, z: 15 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function ringList() {
  return RING_COURSE.map((p, i) => {
    const next = RING_COURSE[Math.min(RING_COURSE.length - 1, i + 1)];
    const prev = RING_COURSE[Math.max(0, i - 1)];
    return {
      id: i + 1,
      index: i,
      x: p.x,
      y: p.y,
      z: p.z,
      // the mouth faces along the line through the hoop
      dir: Math.atan2(next.x - prev.x, -(next.z - prev.z)),
      passed: false,
      missed: false,
      hit: false,
      flash: 0,
    };
  });
}

export class IslesRun {
  constructor({ mode = 'rings', onEvent = () => {} } = {}) {
    this.onEvent = onEvent;
    this.mode = ISLES_MODES[mode] ? mode : 'rings';
    this.reset(this.mode);
  }

  config() {
    return ISLES_MODES[this.mode] || ISLES_MODES.rings;
  }

  reset(mode = this.mode) {
    this.mode = ISLES_MODES[mode] ? mode : 'rings';
    const cfg = this.config();
    this.state = 'ready';
    this.time = cfg.time;
    this.elapsed = 0;
    this.score = 0;
    this.ringsPassed = 0;
    this.misses = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.distance = 0;
    this.topSpeed = 0;
    this.landings = 0;
    this.landingGrade = 0;
    this.landingReason = null;
    this.reason = null;
    this.countdown = 0;
    this.rings = cfg.rings ? ringList() : [];
    this.ringTotal = this.rings.length;
    this.launchPower = 0;
    this.throwAngle = 0;
    this.throwSpin = 0;
    this.boostUntil = -1;
    this.boosting = false;
    this.tuck = 0;
    this.input = { bank: 0, pitch: 0, boost: false, tuck: 0 };
    const start = cfg.start || ISLES.start;
    this.plane = {
      x: start.x,
      y: start.y,
      z: start.z,
      yaw: start.yaw || 0,
      pitch: 0,
      roll: 0,
      speed: 0,
    };
    this.last = { ...this.plane };
    this.landingWindow = false;
    this.padPulse = 0;
    this.doneAt = -1;
  }

  /** The strip the plane is trying to reach: the mode's, or the ring run's. */
  strip() {
    return { ...(this.config().strip || ISLES.strip) };
  }

  nextRing() {
    return this.rings.find((r) => !r.passed && !r.missed) || null;
  }

  ringsLeft() {
    return this.rings.filter((r) => !r.passed).length;
  }

  /** How much of the timed course is behind the plane, 0..1. */
  progress() {
    if (!this.ringTotal) return this.state === 'landed' ? 1 : 0;
    return clamp(this.ringsPassed / this.ringTotal, 0, 1);
  }

  /**
   * Throw the plane. `power` 0..1 comes from the phone's release detector (or
   * a held key), `angle` −1..1 from the arm's line, `spin` −1..1 from the wrist.
   * The throw is the only way to start; there is no throttle on the ground.
   */
  launch({ power = 0.7, angle = 0, spin = 0 } = {}) {
    if (this.state !== 'ready') return null;
    const cfg = this.config();
    const p = clamp(Number(power) || 0, 0, 1);
    const a = clamp(Number(angle) || 0, -1, 1);
    const s = clamp(Number(spin) || 0, -1, 1);
    this.launchPower = p;
    this.throwAngle = a;
    this.throwSpin = s;
    this.plane.speed = cfg.launchSpeed + p * 2.4;
    this.plane.yaw = (cfg.start?.yaw || 0) + a * 0.22;
    this.plane.roll = s * 0.55;
    this.plane.pitch = 0.06;
    this.last = { ...this.plane };
    this.state = 'flying';
    this.time = cfg.time;
    this.onEvent({ type: 'launch', power: p, angle: a, spin: s, speed: this.plane.speed, mode: this.mode });
    return this.plane.speed;
  }

  /** Live controls: bank −1 left … +1 right, pitch −1 dive … +1 climb. */
  setInput({ bank = 0, pitch = 0, boost = false, tuck = 0 } = {}) {
    this.input.bank = clamp(Number(bank) || 0, -1, 1);
    this.input.pitch = clamp(Number(pitch) || 0, -1, 1);
    this.input.tuck = clamp(Number(tuck) || 0, 0, 1);
    if (boost) this.boost();
  }

  boost() {
    if (this.state !== 'flying') return false;
    if (this.boostUntil > this.elapsed) return false;
    this.boostUntil = this.elapsed + ISLES.boostTime;
    this.onEvent({ type: 'boost' });
    return true;
  }

  /** Land on the strip (or crash on the desk). Shared by step() and tests. */
  touchdown(descent = 0) {
    const strip = this.strip();
    const p = this.plane;
    const dx = p.x - strip.x;
    const dz = p.z - strip.z;
    const dir = strip.dir || 0;
    const forward = { x: Math.sin(dir), z: -Math.cos(dir) };
    const right = { x: Math.cos(dir), z: Math.sin(dir) };
    const along = Math.abs(dx * forward.x + dz * forward.z);
    const across = Math.abs(dx * right.x + dz * right.z);
    const onPad = along <= strip.halfL && across <= strip.halfW;
    let heading = p.yaw - dir;
    while (heading > Math.PI) heading -= Math.PI * 2;
    while (heading < -Math.PI) heading += Math.PI * 2;
    const aligned = Math.abs(heading) < 0.5;
    if (onPad && aligned && p.speed <= ISLES.landSpeed && descent > -ISLES.landDescent) {
      const centre = clamp(1 - across / strip.halfW, 0, 1);
      const gentle = clamp(1 - Math.abs(descent) / ISLES.landDescent, 0, 1);
      const slow = clamp(1 - p.speed / ISLES.landSpeed, 0, 1);
      const grade = Math.round(100 * (centre * 0.5 + gentle * 0.3 + slow * 0.2));
      this.landingGrade = grade;
      this.landingReason = onPad ? 'strip' : 'desk';
      this.landings += 1;
      this.score += 350 + grade * 9;
      this.state = 'landed';
      this.doneAt = this.elapsed;
      this.onEvent({ type: 'land', grade, centre, gentle, slow, reason: this.mode });
      return { landed: true, grade };
    }
    const why = onPad ? (aligned ? 'too hot' : 'not lined up') : 'missed the strip';
    this.landingReason = why;
    this.reason = why;
    this.state = 'crashed';
    this.doneAt = this.elapsed;
    this.onEvent({ type: 'crash', reason: why });
    return { landed: false, reason: why };
  }

  step(dt) {
    const step = clamp(Number(dt) || 0, 0, 1 / 30);
    if (step <= 0) return;

    if (this.state === 'ready') {
      this.onEvent({ type: 'tick', dt: step });
      return;
    }
    if (this.state === 'landed' || this.state === 'crashed') {
      // A short hold on the result frame, then the game class calls summary().
      this.elapsed += step;
      this.onEvent({ type: 'tick', dt: step });
      return;
    }
    if (this.state !== 'flying') return;

    this.elapsed += step;
    if (this.config().timed) {
      this.time = Math.max(0, this.time - step);
      if (this.time <= 0) {
        this.state = 'timeup';
        this.reason = 'time';
        this.doneAt = this.elapsed;
        this.onEvent({ type: 'timeup' });
        return;
      }
    }

    const p = this.plane;
    this.last = { ...p };
    this.boosting = this.elapsed < this.boostUntil;
    const tuck = this.input.tuck;
    const target = clamp(
      ISLES.cruise + (this.boosting ? ISLES.boostSpeed : 0) + tuck * 1.15 - Math.max(0, this.input.pitch) * 0.75,
      ISLES.minSpeed,
      ISLES.maxSpeed,
    );
    p.speed += (target - p.speed) * clamp(step * 2.2, 0, 1);
    p.speed = clamp(p.speed, ISLES.minSpeed, ISLES.maxSpeed);
    this.topSpeed = Math.max(this.topSpeed, p.speed);

    p.roll += (this.input.bank * 0.72 - p.roll) * clamp(step * 7, 0, 1);
    p.pitch += (this.input.pitch * 0.52 - p.pitch) * clamp(step * 6, 0, 1);
    p.yaw += this.input.bank * ISLES.turn * (0.55 + 0.45 * (p.speed / ISLES.cruise)) * step;

    const sink = ISLES.sink + Math.max(0, ISLES.cruise - p.speed) * 0.2;
    const climb = this.input.pitch * ISLES.pitchGain * p.speed;
    const prevY = p.y;
    p.x += Math.sin(p.yaw) * p.speed * step;
    p.z -= Math.cos(p.yaw) * p.speed * step;
    p.y += (climb - sink) * step;
    const descent = (p.y - prevY) / step;
    this.distance += p.speed * step;

    // The desk edges are real: a paper plane that leaves the desk is gone.
    if (p.x < -ISLES.desk.halfX || p.x > ISLES.desk.halfX || p.z < -ISLES.desk.halfZ || p.z > ISLES.desk.halfZ) {
      this.reason = 'off the desk';
      this.state = 'crashed';
      this.doneAt = this.elapsed;
      this.onEvent({ type: 'crash', reason: this.reason });
      return;
    }

    if (p.y >= ISLES.ceiling) {
      p.y = ISLES.ceiling;
      p.pitch = Math.min(p.pitch, 0);
    }

    if (p.y <= ISLES.floor) {
      p.y = ISLES.floor;
      this.touchdown(descent);
      return;
    }

    // Hoops, in course order: a 3D distance to the centre. The mouth is
    // generous; the plane's collision point is its own centre, so a wing
    // clipping a hoop still counts. Only the next hoop can be passed or missed,
    // because the course loops around the book and a later hoop is often just
    // behind the plane in z without being anywhere near the flight line.
    const hoop = this.nextRing();
    for (const ring of this.rings) {
      if (ring.flash > 0) ring.flash = Math.max(0, ring.flash - step);
    }
    if (hoop) {
      const d = Math.hypot(p.x - hoop.x, p.y - hoop.y, p.z - hoop.z);
      if (d <= ISLES.ringRadius) {
        hoop.passed = true;
        hoop.hit = true;
        hoop.flash = 1;
        this.ringsPassed += 1;
        this.combo += 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const accuracy = Math.round((1 - d / ISLES.ringRadius) * 60);
        const bonus = 120 + accuracy + Math.min(120, (this.combo - 1) * 14);
        this.score += bonus + (this.boosting ? 40 : 0);
        if (this.config().timed) this.time += 4.5;
        this.onEvent({
          type: 'ring',
          ring: hoop,
          accuracy,
          combo: this.combo,
          score: this.score,
          boosting: this.boosting,
        });
      } else {
        const fx = Math.sin(hoop.dir);
        const fz = -Math.cos(hoop.dir);
        const beyond = (p.x - hoop.x) * fx + (p.z - hoop.z) * fz;
        if (beyond > 2.4) {
          hoop.missed = true;
          this.misses += 1;
          this.combo = 0;
          this.onEvent({ type: 'miss', ring: hoop });
        }
      }
    }

    const allAttempted = this.rings.every((r) => r.passed || r.missed);
    if (this.config().rings && allAttempted && !this.landingWindow) {
      this.landingWindow = true;
      this.score += 250;
      this.time += 12;
      this.onEvent({ type: 'window', time: this.time });
    }

    if (this.landingWindow) this.padPulse = Math.min(1, this.padPulse + step * 2);
    this.onEvent({ type: 'tick', dt: step, plane: p });
  }

  /**
   * The compass target: the next hoop while the course is live, then the open
   * landing strip. Keeping this here means the last hoop cannot dead-end the
   * run with no guidance, and landing/free modes guide to the strip directly.
   */
  guide() {
    const cfg = this.config();
    if (cfg.rings) {
      const ring = this.nextRing();
      if (ring) return ring;
    }
    if (this.mode !== 'rings' || this.landingWindow || this.state === 'landed') return cfg.strip || null;
    return null;
  }

  /** What the screen and the phone are shown when the run ends. */
  summary() {
    const cfg = this.config();
    return {
      sport: 'isles',
      mode: this.mode,
      modeLabel: cfg.label,
      score: Math.round(this.score),
      rings: this.ringsPassed,
      ringTotal: this.ringTotal,
      missed: this.misses,
      bestCombo: this.bestCombo,
      distance: Math.round(this.distance * 10),
      topSpeed: Math.round(this.topSpeed * ISLES.displayScale),
      time: Math.round(this.elapsed),
      timeLeft: Math.max(0, Math.round(this.time)),
      landing: this.landingGrade,
      landings: this.landings,
      bestLanding: this.landingGrade,
      landed: this.state === 'landed',
      reason: this.reason || this.landingReason || null,
      launchPower: Math.round(this.launchPower * 100),
      boost: this.boosting,
    };
  }

  /** The phone's second screen. */
  hud() {
    const cfg = this.config();
    return {
      game: 'Paper Isles',
      big: Math.round(this.score),
      small: cfg.rings ? `HOOP ${this.ringsPassed}/${this.ringTotal}` : cfg.label.toUpperCase(),
      detail: [
        cfg.timed ? `${Math.ceil(this.time)}s left` : 'no clock',
        this.combo > 1 ? `×${this.combo} combo` : null,
        this.state === 'landed' ? `landed · ${this.landingGrade}` : null,
        this.state === 'crashed' ? (this.reason || 'folded') : null,
      ].filter(Boolean).join(' · '),
      progress: this.progress(),
    };
  }
}

/** 0..1 throw power from how long a key or a phone button was held (for the screen). */
export function throwPower(heldSeconds, swingPeak = 0) {
  const held = clamp(Number(heldSeconds) || 0, 0, 1.4);
  const swing = clamp((Number(swingPeak) || 0) / 9, 0, 1);
  return clamp(0.3 + (held / 1.4) * 0.45 + swing * 0.35, 0.3, 1);
}

