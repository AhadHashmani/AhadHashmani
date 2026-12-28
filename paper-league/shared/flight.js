/**
 * Flight — the paper plane run.
 *
 * Pure simulation: no DOM, no canvas, no sockets. The plane sits at the origin
 * of its own corridor and the course comes at it; steering is one axis, because
 * a phone has one good axis (the same gravity lean that runs the tennis player).
 *
 * The one liberty the model takes is altitude: the plane lines itself up with
 * the next gate's height on approach, so gate heights add variety without
 * asking the player to learn a second control that phones disagree about. The
 * skill is the line you fly, not the elevator.
 *
 * On top of the gates the run carries two kart-racing conventions, because a
 * corridor of rings alone is a rhythm game and not a course:
 *
 *   - boost pads, laid between gates, which kick the plane forward
 *   - free-floating item boxes, which pay out a boost, points, or an instant
 *     re-fold
 *
 * Both are optional lines: they pull the player off the straightest path to the
 * next gate, which is the whole decision a kart course keeps asking.
 *
 * Units: metres and seconds. +z is ahead of the plane.
 */
import { RIVAL_NAMES } from './rivals.js';

/**
 * The plane can be re-folded mid-run. Each shape is a trade, drawn on the
 * screen and announced to the phone, so a fold is a decision rather than a
 * costume change: the crane is quick but needs a cleaner line, the crumpled
 * ball is slow but eats a gate mouth.
 */
export const FORMS = {
  dart: { id: 'dart', label: 'Dart', speed: 1, steer: 1, mouth: 1, score: 1, blurb: 'Balanced' },
  crane: { id: 'crane', label: 'Crane', speed: 1.14, steer: 0.74, mouth: 0.78, score: 1.5, blurb: 'Fast, tight line' },
  ball: { id: 'ball', label: 'Ball', speed: 0.84, steer: 1.35, mouth: 1.42, score: 0.75, blurb: 'Slow, forgiving' },
};
export const FORM_ORDER = ['dart', 'crane', 'ball'];

/**
 * The run changes element, and the paper changes with it.
 *
 * Air sectors are flown as a plane (the existing forms). Water sectors fold the
 * wings back into a hull and skim the surface; land sectors fold the wings down
 * into wheels. The fold is animated, not swapped: `morph` runs 0→1 over about a
 * second and the renderer draws the craft unfolding between the two shapes.
 */
export const MODES = {
  air: { id: 'air', label: 'Plane', blurb: 'Wings out', speed: 1, steer: 1, element: 'sky' },
  water: { id: 'water', label: 'Boat', blurb: 'Hull down', speed: 1.06, steer: 0.86, element: 'water' },
  land: { id: 'land', label: 'Kart', blurb: 'Wheels down', speed: 1.14, steer: 0.78, element: 'land' },
};
export const MODE_ORDER = ['air', 'water', 'land'];
export const MORPH_TIME = 0.95;

/**
 * The course is cut into sectors of ten gates. They exist for pacing: the HUD
 * announces a new name, the palette of the sky shifts, and a run that has been
 * going for a minute stops feeling like the same minute.
 */
export const SECTORS = [
  { name: 'The First Fold', sky: 'dawn', terrain: 'air' },
  { name: 'Crease Valley', sky: 'day', terrain: 'air' },
  { name: 'The Long Crease', sky: 'noon', terrain: 'water' },
  { name: 'Torn Edge', sky: 'storm', terrain: 'land' },
  { name: 'Sunset Seam', sky: 'sunset', terrain: 'water' },
  { name: 'The Last Fold', sky: 'night', terrain: 'land' },
];
export const GATES_PER_SECTOR = 10;
/** The frame inside the morph where the hull touches down and control swaps. */
export const MORPH_HANDOFF = 0.58;

export const PICKUPS = {
  boost: { id: 'boost', label: 'Tailwind', blurb: 'Instant speed', instant: true },
  points: { id: 'points', label: 'Paper Scraps', blurb: '+250', instant: true },
  fold: { id: 'fold', label: 'Fresh Crease', blurb: 'Re-fold ready', instant: true },
  stapler: { id: 'stapler', label: 'Stapler', blurb: 'Fire staples at a rival', color: '#e4572e' },
  clip: { id: 'clip', label: 'Paperclip', blurb: 'Trap the lane ahead', color: '#3f6fb5' },
};
export const PICKUP_ORDER = ['boost', 'points', 'fold', 'stapler', 'clip'];

export const FLIGHT = {
  trackHalf: 4.4,     // how far the corridor lets you stray, metres
  cruiseSpeed: 16,    // metres per second at the first gate
  maxSpeed: 42,
  spacing: 30,        // metres between gates
  ringRadius: 1.55,   // a gate's mouth
  // Water buoys sit outside the hull so there is a visible channel. These
  // values are shared with the renderer: the pass line is the buoy line minus
  // one hull half-width, so a boat that visibly fits is never scored a miss.
  buoyClearance: 4.4,
  hullHalfWidth: 2.05,
  skimRadius: 1.05,    // half-width of the chevrons midway between the buoys
  skimBoost: 1.1,      // seconds for two consecutive skims
  alignRange: 26,     // distance at which the plane lines up on a gate
  steer: 6.8,
  gateAhead: 3,
  lives: 3,
  padSpeed: 1.9,      // seconds of boost a pad hands over
  padReach: 1.5,
  boxReach: 1.6,
  rivalGap: [70, 190], // where rivals wait down the corridor, metres
  bumpReach: 1.5,
  stapleSpeed: 96,     // metres per second away from the plane
  stapleLife: 1.4,
  stapleReach: 1.35,
  staplePin: 1.9,      // seconds a stapled plane hangs there
  clipPin: 3.2,        // seconds a clipped plane fights its own wing
  itemSlots: 2,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class FlightRun {
  constructor({ rng = Math.random, onEvent = () => {}, lives = FLIGHT.lives, countdown = 0 } = {}) {
    this.rng = rng;
    this.onEvent = onEvent;
    this.t = 0;
    this.travelled = 0;
    this.speed = FLIGHT.cruiseSpeed;
    this.boostUntil = -1;
    this.boosting = false;

    this.plane = { x: 0, y: 0, tilt: 0, roll: 0 };
    this.rings = [];
    this.pads = [];
    this.boxes = [];
    this.nextId = 1;
    this.lives = Math.max(1, lives);
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.ringsPassed = 0;
    this.misses = 0;
    this.waterFalls = 0;
    this.skim = 0;
    this.closest = Infinity;
    this.state = countdown > 0 ? 'countdown' : 'flying';
    this.countdown = countdown;
    this.countdownLeft = countdown;
    this.countTicks = 0;
    this.form = 'dart';
    this.folds = 0;
    this.foldAt = -9;
    this.padsHit = 0;
    this.boxesHit = 0;
    this.rewards = { boost: 0, points: 0, fold: 0, stapler: 0, clip: 0 };
    this.sectorIndex = 0;

    // Element + the fold between elements.
    this.mode = 'air';
    this.modeFrom = 'air';
    this.morph = 1;
    this.morphs = 0;

    // Things to bump into, and the two powerups the brief asked for.
    this.rivals = [];
    this.staples = [];
    this.clips = [];
    this.inventory = [];
    this.itemsUsed = 0;
    this.bumps = 0;
    this.staplesHit = 0;
    this.clipsHit = 0;
    this.bumpUntil = -9;
    this.itemCooldown = -9;
    this.spawnRivals();

    while (this.rings.filter((r) => !r.passed).length < FLIGHT.gateAhead) this.spawn();
  }

  /** Full tilt is one, centre is zero. The renderer reads `plane.roll` for bank. */
  setTilt(tilt) {
    this.plane.tilt = clamp(Number(tilt) || 0, -1, 1);
  }

  currentMode() {
    return MODES[this.mode] || MODES.air;
  }

  /** Three rivals, spread down the corridor, each with its own line to hold. */
  spawnRivals() {
    const [lo, hi] = FLIGHT.rivalGap;
    for (let i = 0; i < 3; i += 1) {
      this.rivals.push({
        id: `rival${i + 1}`,
        name: RIVAL_NAMES[i % RIVAL_NAMES.length],
        x: (this.rng() * 2 - 1) * (FLIGHT.trackHalf - 1),
        y: (this.rng() * 2 - 1) * 1.2,
        z: lo + ((hi - lo) * (i + 0.5)) / 3 + this.rng() * 8,
        drift: this.rng() * 2 - 1,
        phase: this.rng() * 6,
        stapledUntil: -9,
        clippedUntil: -9,
        clipSide: 1,
        bumpedUntil: -9,
        hits: 0,
      });
    }
  }

  /**
   * A sector can change what the run is riding on. The switch is a fold, not a
   * teleport: `modeFrom` keeps the old shape so the renderer can unfold one
   * into the other while `morph` runs to 1.
   */
  syncMode(sector = this.sector()) {
    const want = sector.terrain || 'air';
    if (want === this.mode) return;
    this.modeFrom = this.mode;
    this.mode = want;
    this.skim = 0;
    this.morph = 0;
    this.morphs += 1;
    this.onEvent({ type: 'morph', from: this.modeFrom, to: want, label: this.currentMode().label });
  }

  /** What the box gave you, held until you spend it. */
  addItem(id) {
    if (!PICKUPS[id] || PICKUPS[id].instant) return false;
    if (this.inventory.length >= FLIGHT.itemSlots) this.inventory.shift();
    this.inventory.push(id);
    this.onEvent({ type: 'item', item: id, inventory: [...this.inventory] });
    return true;
  }

  /** Spend the oldest held item. Returns its id, or null. */
  useItem() {
    if (this.state !== 'flying') return null;
    if (this.t < this.itemCooldown) return null;
    const id = this.inventory.shift();
    if (!id) return null;
    this.itemsUsed += 1;
    this.itemCooldown = this.t + 0.28;
    if (id === 'stapler') this.fireStapler();
    else if (id === 'clip') this.dropClip();
    return id;
  }

  /** A staple leaves the nose and flies away down the lane. */
  fireStapler() {
    this.staples.push({
      id: `st${this.nextId++}`,
      x: this.plane.x,
      y: this.plane.y,
      z: 1.2,
      vx: this.plane.tilt * 2.2,
      life: FLIGHT.stapleLife,
      hit: false,
    });
    this.onEvent({ type: 'fire', item: 'stapler' });
  }

  /**
   * The clip is thrown out ahead and lands on the course. The next plane through
   * it picks up a wing that pulls to one side — a trap you have to place where
   * the racing line already goes, not a grenade dropped behind you.
   */
  dropClip() {
    this.clips.push({
      id: `cp${this.nextId++}`,
      x: this.plane.x,
      y: 0.3,
      // Well ahead of you: a fixed trap in the world sweeps back through the
      // rivals because you are overtaking it, not the other way round.
      z: 34,
      side: this.plane.x >= 0 ? 1 : -1,
      taken: false,
    });
    this.onEvent({ type: 'drop', item: 'clip' });
  }

  /**
   * Gates never jump further than a full lean can fix, and each one drifts from
   * the last, so the run reads as a line of folds rather than a slot machine.
   */
  spawn() {
    const last = this.rings[this.rings.length - 1];
    const fromX = last ? last.x : 0;
    // The first gate gets extra runway: 30 m at cruise is under two seconds, not
    // enough to find the screen and the plane.
    const fromZ = last ? Math.max(0, last.z) : 46;
    const span = FLIGHT.trackHalf - 0.5;
    const drift = (this.rng() * 2 - 1) * 2.3;
    const ring = {
      id: this.nextId++,
      x: clamp(fromX + drift, -span, span),
      y: clamp((this.rng() * 2 - 1) * 1.5, -1.3, 1.9),
      z: fromZ + FLIGHT.spacing,
      hit: false,
      passed: false,
    };
    this.rings.push(ring);
    this.spawnCourse(ring);
    this.onEvent({ type: 'spawn', ring });
    return ring;
  }

  /**
   * A pad and/or a box for the stretch before a gate. They are placed off the
   * gate's line on purpose, so taking one costs a little steering.
   */
  spawnCourse(ring) {
    const span = FLIGHT.trackHalf - 0.6;
    if (this.rng() < 0.62) {
      this.pads.push({
        id: `pad${this.nextId}`,
        x: clamp(ring.x + (this.rng() * 2 - 1) * 2.8, -span, span),
        y: clamp(ring.y * 0.5 + (this.rng() * 2 - 1) * 0.5, -1.2, 1.6),
        z: ring.z - FLIGHT.spacing * 0.52,
        used: false,
      });
    }
    if (this.rng() < 0.5) {
      const reward = PICKUP_ORDER[Math.floor(this.rng() * PICKUP_ORDER.length) % PICKUP_ORDER.length];
      this.boxes.push({
        id: `box${this.nextId}`,
        x: clamp(ring.x + (this.rng() * 2 - 1) * 2.2, -span + 0.4, span - 0.4),
        y: clamp(ring.y + (this.rng() * 2 - 1) * 1.1, -1.2, 2.2),
        z: ring.z - FLIGHT.spacing * 0.74,
        reward,
        used: false,
      });
    }
  }

  /** The full visual half-width of a water gate, from centreline to buoy. */
  gateHalfWidth(form = this.currentForm()) {
    return FLIGHT.ringRadius * form.mouth + FLIGHT.buoyClearance;
  }

  /** How far the hull centre may sit off the gate line and still fit inside
   *  the visible buoys. Air rings keep the tighter elemental mouth. */
  gateMouth(form = this.currentForm()) {
    return Math.max(1.2, this.gateHalfWidth(form) - FLIGHT.hullHalfWidth);
  }

  /** The gate the HUD points at and the plane lines up on. */
  nextRing() {
    return this.rings.find((r) => !r.passed && r.z > 0) || null;
  }

  currentForm() {
    return FORMS[this.form] || FORMS.dart;
  }

  /** Which sector of the course the run is in, for the HUD banner and palette. */
  sector() {
    const index = Math.floor(this.ringsPassed / GATES_PER_SECTOR) % SECTORS.length;
    return { ...SECTORS[index], index, lap: Math.floor(this.ringsPassed / (GATES_PER_SECTOR * SECTORS.length)) };
  }

  /** Metres and direction to the next gate, for the navigation arrows. */
  guide() {
    const ring = this.nextRing();
    if (!ring) return { dx: 0, dy: 0, dz: 1 };
    return { dx: ring.x - this.plane.x, dy: ring.y - this.plane.y, dz: Math.max(0.1, ring.z) };
  }

  /** 0 at the last gate, 1 at the next one: the HUD's progress ribbon. */
  gateProgress() {
    const ring = this.nextRing();
    if (!ring) return 0;
    return clamp(1 - ring.z / FLIGHT.spacing, 0, 1);
  }

  /**
   * Re-fold the plane. Cycles dart → crane → ball, on a cooldown so a panicking
   * player cannot flick through all three in the mouth of a gate.
   */
  fold() {
    if (this.state !== 'flying') return null;
    if (this.t - this.foldAt < 1.1) return null;
    const at = FORM_ORDER.indexOf(this.form);
    this.form = FORM_ORDER[(at + 1) % FORM_ORDER.length];
    this.foldAt = this.t;
    this.folds += 1;
    const form = this.currentForm();
    this.onEvent({ type: 'fold', form: form.id, label: form.label });
    return form.id;
  }

  /** A swing or a tap: a short burst of speed that also sweetens the next gate. */
  boost() {
    if (this.state !== 'flying' || this.boosting) return;
    this.boostUntil = this.t + 0.9;
    this.onEvent({ type: 'boost' });
  }

  /** Speed is a function of the run, so it is recomputed whenever a gate lands. */
  updateSpeed() {
    this.boosting = this.t < this.boostUntil;
    const base = Math.min(
      FLIGHT.maxSpeed,
      FLIGHT.cruiseSpeed + this.ringsPassed * 1.1 + this.combo * 0.4,
    );
    // The element's speed trim eases in across the fold. At the instant the
    // hull touches down the run keeps the exact carry speed it had in the air;
    // only the finished boat earns the water bonus. Heading is untouched too.
    const mode = this.currentMode();
    // Hold the air trim until the hull actually touches down at 0.58, then
    // ease the water trim in. At the touchdown frame modeSpeed is exactly 1,
    // so the boat carries the plane's speed across the handoff instead of
    // losing a slice of it mid-fold.
    const handoff = clamp((this.morph - MORPH_HANDOFF) / (1 - MORPH_HANDOFF), 0, 1);
    const modeSpeed = 1 + (mode.speed - 1) * (handoff * handoff * (3 - 2 * handoff));
    this.speed = base * this.currentForm().speed * modeSpeed * (this.boosting ? 1.35 : 1);
  }

  step(dt) {
    const step = clamp(dt, 0, 1 / 30);

    if (this.state === 'countdown') {
      this.countdownLeft = Math.max(0, this.countdownLeft - step);
      const left = Math.ceil(this.countdownLeft);
      if (left !== this.countTicks && left > 0) {
        this.countTicks = left;
        this.onEvent({ type: 'count', value: left });
      }
      if (this.countdownLeft <= 0) {
        this.state = 'flying';
        this.onEvent({ type: 'go' });
      }
      return;
    }

    if (this.state !== 'flying') return;
    this.t += step;
    this.syncMode();
    this.updateSpeed();
    this.travelled += this.speed * step;

    const form = this.currentForm();
    const mode = this.currentMode();
    // Steering authority also blends through the fold, so the paper does not
    // snap from wings to rudder on the same frame the fold begins.
    const modeSteer = 1 + (mode.steer - 1) * clamp(this.morph, 0, 1);
    this.plane.x = clamp(
      this.plane.x + this.plane.tilt * FLIGHT.steer * form.steer * modeSteer * step,
      -FLIGHT.trackHalf,
      FLIGHT.trackHalf,
    );

    // A clip in the hold is a paperweight: it pulls the nose to one side until
    // you spend it, which is the price of carrying a trap.
    if (this.inventory.includes('clip')) {
      this.plane.x = clamp(this.plane.x - 0.26 * step, -FLIGHT.trackHalf, FLIGHT.trackHalf);
    }

    // The fold between elements runs on its own clock so it always finishes.
    if (this.morph < 1) this.morph = Math.min(1, this.morph + step / MORPH_TIME);
    this.plane.roll += (this.plane.tilt - this.plane.roll) * clamp(step * 7, 0, 1);

    const target = this.nextRing();
    const wantY = target && target.z < FLIGHT.alignRange ? target.y : 0;
    this.plane.y += (wantY - this.plane.y) * clamp(step * 2.6, 0, 1);

    for (const ring of this.rings) {
      if (ring.passed) continue;
      ring.z -= this.speed * step;
      if (ring.z > 0) continue;

      ring.passed = true;
      const offset = Math.abs(this.plane.x - ring.x);
      this.closest = Math.min(this.closest, offset);
      const mouth = this.mode === 'water' ? this.gateMouth(form) : FLIGHT.ringRadius * form.mouth;

      // Keep the broad channel safe. Two precise passes in a row earn a
      // tailwind, effective after the crossing so this gate keeps its value.
      const skim = this.mode === 'water' && offset <= FLIGHT.skimRadius ? this.skim + 1 : 0;
      this.skim = skim % 2;
      if (skim === 2) this.boostUntil = Math.max(this.boostUntil, this.t + FLIGHT.skimBoost);

      if (offset <= mouth) {
        ring.hit = true;
        this.ringsPassed += 1;
        this.combo += 1;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const accuracy = Math.round((1 - offset / mouth) * 80);
        const netted = (100 + accuracy + Math.min(100, (this.combo - 1) * 12)) * form.score;
        this.score += Math.round(this.boosting ? netted * 1.25 : netted);

        const sector = this.sector();
        const changed = sector.index !== this.sectorIndex;
        if (changed) {
          this.sectorIndex = sector.index;
          this.syncMode(sector);
          this.onEvent({ type: 'sector', sector });
        }

        this.onEvent({
          type: 'ring',
          skim,
          ring,
          offset,
          combo: this.combo,
          score: this.score,
          boosting: this.boosting,
        });
      } else {
        this.misses += 1;
        this.combo = 0;
        this.lives -= 1;
        // Missing over the harbour puts the boat on its side: this is the
        // only way the sky gives the Water You Doing? counter a splash.
        if (this.mode === 'water') this.waterFalls += 1;
        this.onEvent({ type: 'miss', ring, lives: this.lives, offset });
        if (this.lives <= 0) {
          this.state = 'over';
          this.onEvent({ type: 'over', score: this.score, rings: this.ringsPassed });
          return;
        }
      }
    }

    this.stepCourse(step);
    this.stepRivals(step);
    this.stepStaples(step);
    this.stepClips(step);

    // A gate taken this frame should speed the run up this frame, not next one.
    this.updateSpeed();

    // Drop gates a little behind the plane, then keep three in the air.
    this.rings = this.rings.filter((r) => r.z > -10);
    this.pads = this.pads.filter((p) => p.z > -6 && !p.used);
    this.boxes = this.boxes.filter((b) => b.z > -6 && !b.used);
    while (this.rings.filter((r) => !r.passed).length < FLIGHT.gateAhead) this.spawn();
  }

  /** Pads and boxes live in the same corridor and are taken the same way. */
  stepCourse(step) {
    for (const pad of this.pads) {
      pad.z -= this.speed * step;
      if (pad.used || pad.z > 0) continue;
      if (Math.abs(this.plane.x - pad.x) > FLIGHT.padReach) continue;
      pad.used = true;
      this.padsHit += 1;
      this.boostUntil = Math.max(this.boostUntil, this.t + FLIGHT.padSpeed);
      this.score += 80;
      this.onEvent({ type: 'pad', pad, score: this.score });
    }

    for (const box of this.boxes) {
      box.z -= this.speed * step;
      if (box.used || box.z > 0) continue;
      const dx = Math.abs(this.plane.x - box.x);
      const dy = Math.abs(this.plane.y - box.y);
      if (dx > FLIGHT.boxReach || dy > 2.2) continue;
      box.used = true;
      this.boxesHit += 1;
      const reward = box.reward;
      this.rewards[reward] = (this.rewards[reward] || 0) + 1;
      if (reward === 'boost') this.boostUntil = Math.max(this.boostUntil, this.t + 1.6);
      else if (reward === 'points') this.score += 250;
      else if (reward === 'fold') this.foldAt = -9;
      else this.addItem(reward);
      this.onEvent({ type: 'box', box, reward, score: this.score });
    }
  }

  /**
   * Rivals drift down the corridor, hold their lane, and can be barged. Bumping
   * costs both planes speed and shoves them apart — the point is to make the
   * corridor feel occupied, not to punish a line that is already committed.
   */
  stepRivals(step) {
    for (const rival of this.rivals) {
      const pinned = this.t < rival.stapledUntil;
      const clipped = this.t < rival.clippedUntil;

      if (!pinned) {
        rival.z -= (this.speed - 5) * step;
        const sway = Math.sin(this.t * 1.6 + rival.phase) * 0.55 + rival.drift * 0.3;
        rival.x = clamp(rival.x + sway * step, -FLIGHT.trackHalf + 0.4, FLIGHT.trackHalf - 0.4);
        if (clipped) {
          rival.x = clamp(rival.x + rival.clipSide * 1.5 * step, -FLIGHT.trackHalf, FLIGHT.trackHalf);
          rival.z += 9 * step;
        }
      } else {
        rival.z += 3 * step;
      }

      if (rival.z > -2 && rival.z < 160 && !pinned) {
        const dx = rival.x - this.plane.x;
        const dz = rival.z;
        if (Math.abs(dx) < FLIGHT.bumpReach && dz < 1.9 && dz > -1.6 && this.t > rival.bumpedUntil) {
          const dir = dx === 0 ? (this.plane.x >= 0 ? 1 : -1) : Math.sign(dx);
          rival.x = clamp(rival.x + dir * 0.85, -FLIGHT.trackHalf, FLIGHT.trackHalf);
          this.plane.x = clamp(this.plane.x - dir * 0.55, -FLIGHT.trackHalf, FLIGHT.trackHalf);
          rival.bumpedUntil = this.t + 0.6;
          rival.hits += 1;
          this.bumps += 1;
          this.bumpUntil = this.t + 0.35;
          this.combo = 0;
          this.updateSpeed();
          this.onEvent({ type: 'bump', rival, dir, speed: this.speed });
        }
      }

      if (rival.z < 4) {
        rival.z += FLIGHT.rivalGap[1] * 0.7 + this.rng() * 40;
        rival.x = (this.rng() * 2 - 1) * (FLIGHT.trackHalf - 1);
        rival.y = (this.rng() * 2 - 1) * 1.2;
        rival.stapledUntil = -9;
        rival.clippedUntil = -9;
      }
    }
  }

  /** Staples fly away from the nose until they find paper or run out of life. */
  stepStaples(step) {
    for (const staple of this.staples) {
      staple.z += FLIGHT.stapleSpeed * step;
      staple.x += staple.vx * step;
      staple.life -= step;
      if (staple.hit) continue;
      for (const rival of this.rivals) {
        if (this.t < rival.stapledUntil) continue;
        if (Math.abs(staple.x - rival.x) > FLIGHT.stapleReach) continue;
        if (Math.abs(staple.z - rival.z) > FLIGHT.stapleReach) continue;
        staple.hit = true;
        staple.life = 0.35;
        rival.stapledUntil = this.t + FLIGHT.staplePin;
        rival.clippedUntil = -9;
        this.staplesHit += 1;
        this.score += 150;
        this.onEvent({ type: 'staple', rival, staple, score: this.score });
        break;
      }
    }
    this.staples = this.staples.filter((s) => s.life > 0 && s.z < 190);
  }

  /** A clip on the course waits for anyone coming up behind it. */
  stepClips(step) {
    for (const clip of this.clips) {
      clip.z -= this.speed * step;
      if (clip.taken) continue;
      for (const rival of this.rivals) {
        if (Math.abs(clip.z - rival.z) > 1.6) continue;
        if (Math.abs(clip.x - rival.x) > 0.8) continue;
        clip.taken = true;
        rival.clippedUntil = this.t + FLIGHT.clipPin;
        rival.clipSide = clip.side;
        this.clipsHit += 1;
        this.score += 120;
        this.onEvent({ type: 'clip', rival, clip, score: this.score });
        break;
      }
    }
    this.clips = this.clips.filter((c) => !c.taken && c.z > -20);
  }

  /** The result card. `distance` is metres flown, `duration` is seconds. */
  summary() {
    return {
      score: this.score,
      rings: this.ringsPassed,
      misses: this.misses,
      bestCombo: this.bestCombo,
      lives: this.lives,
      waterFalls: this.waterFalls,
      distance: Math.round(this.travelled),
      duration: Math.round(this.t * 10) / 10,
      topSpeed: Math.round(this.speed * 3.6),
      folds: this.folds,
      form: this.form,
      pads: this.padsHit,
      boxes: this.boxesHit,
      sector: this.sector().name,
      mode: this.mode,
      morphs: this.morphs,
      bumps: this.bumps,
      staples: this.staplesHit,
      clips: this.clipsHit,
      itemsUsed: this.itemsUsed,
    };
  }
}
