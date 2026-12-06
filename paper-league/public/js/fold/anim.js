/**
 * Fold Motion — clips, blends and springs for the small animals.
 *
 * Adapted from guillaumeblanc/ozz-animation (vendored at
 * `vendor/third_party/ozz-animation`): ozz separates a skeleton from a
 * compressed animation stream and builds a runtime graph of blending jobs.
 * This is the scalar version of that graph — named tracks sampled and mixed by
 * weight, with additive layers and a critically-damped spring for the bits
 * between clips. It animates paper wings, pigeon heads and kamikaze gulls
 * without pulling a whole skeleton into a canvas game.
 *
 * A "clip" is { name, duration, loop, tracks: { channel: [[time, value], …] } }.
 */
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

const ease = (t) => t * t * (3 - 2 * t);

/** Sample a keyed track; before/after hold the end values, loops wrap. */
export function sampleTrack(keys, time, { duration = null, loop = true } = {}) {
  if (!keys || !keys.length) return 0;
  let t = time;
  const end = duration ?? keys[keys.length - 1][0];
  if (loop && end > 0) t = ((t % end) + end) % end;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
  for (let i = 1; i < keys.length; i += 1) {
    if (t > keys[i][0]) continue;
    const [t0, v0] = keys[i - 1];
    const [t1, v1] = keys[i];
    const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
    return lerp(v0, v1, ease(clamp(k, 0, 1)));
  }
  return keys[keys.length - 1][1];
}

/** Build a loopable clip from a function: handy for procedural flaps. */
export function proceduralClip(name, duration, channels, fn) {
  const tracks = {};
  for (const [channel, steps] of Object.entries(channels)) {
    tracks[channel] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = (i / steps) * duration;
      tracks[channel].push([t, fn(channel, i / steps)]);
    }
  }
  return { name, duration, loop: true, tracks };
}

/**
 * A weighted blend graph. Actions fade in and out independently; a base layer
 * supplies the value and additive actions add on top. The result is written
 * to `channels`, so a renderer reads plain numbers.
 */
export class MotionBlend {
  constructor(channels = {}) {
    this.channels = { ...channels };
    this.actions = new Map();
    this.time = 0;
  }

  /** Add a clip by name; `channels` lists the scalar channels it drives. */
  add(clip) {
    if (!clip || !clip.name) return this;
    this.actions.set(clip.name, {
      clip,
      time: 0,
      weight: 0,
      target: 0,
      fade: 0.2,
      speed: 1,
      additive: Boolean(clip.additive),
      active: false,
    });
    return this;
  }

  /** Play a clip, fading from whatever is already running. */
  play(name, { fade = 0.22, weight = 1, speed = 1, additive = null } = {}) {
    const action = this.actions.get(name);
    if (!action) return this;
    // An additive layer rides on top of the current base pose; it must not
    // cancel the base clip it is decorating.
    if (!(additive ?? action.additive)) {
      for (const [key, other] of this.actions) {
        if (key === name) continue;
        if (!other.additive) other.target = 0;
      }
    }
    action.active = true;
    action.target = weight;
    action.fade = Math.max(0.001, fade);
    action.speed = speed;
    if (additive !== null) action.additive = additive;
    if (action.weight === 0 && !action.additive) action.time = 0;
    return this;
  }

  stop(name, { fade = 0.2 } = {}) {
    const action = this.actions.get(name);
    if (!action) return this;
    action.target = 0;
    action.fade = Math.max(0.001, fade);
    return this;
  }

  update(dt) {
    if (!(dt > 0)) return this.channels;
    this.time += dt;
    const base = {};
    const additive = {};
    for (const action of this.actions.values()) {
      if (!action.active) continue;
      const step = dt / action.fade;
      action.weight = action.weight < action.target
        ? Math.min(action.target, action.weight + step)
        : Math.max(action.target, action.weight - step);
      if (action.weight <= 0.0001 && action.target === 0) {
        action.active = false;
        action.weight = 0;
        continue;
      }
      action.time += dt * action.speed;
      const clip = action.clip;
      for (const [channel, keys] of Object.entries(clip.tracks || {})) {
        const value = sampleTrack(keys, action.time, { duration: clip.duration, loop: clip.loop !== false });
        if (action.additive) {
          additive[channel] = (additive[channel] || 0) + value * action.weight;
        } else {
          const slot = base[channel];
          if (!slot) base[channel] = { value, weight: action.weight };
          else {
            const total = slot.weight + action.weight;
            slot.value = (slot.value * slot.weight + value * action.weight) / (total || 1);
            slot.weight = total;
          }
        }
      }
    }
    for (const [channel, slot] of Object.entries(base)) {
      this.channels[channel] = slot.value + (additive[channel] || 0);
      delete additive[channel];
    }
    for (const [channel, value] of Object.entries(additive)) {
      // No base action drives this channel: write the additive value outright.
      // Adding to the previous frame would integrate it into a runaway number.
      this.channels[channel] = value;
    }
    return this.channels;
  }
}

/** Critically damped spring, integrated exactly enough for a 60 fps loop. */
export function spring(current, target, velocity, {
  stiffness = 120, damping = 16, dt = 1 / 60, clampTarget = true,
} = {}) {
  const goal = clampTarget ? target : target;
  const accel = (goal - current) * stiffness - velocity * damping;
  const v = velocity + accel * dt;
  return { value: current + v * dt, velocity: v };
}

/** Squash and stretch from a speed, in the paper-cartoon tradition. */
export function squashStretch(speed, { amount = 0.18, max = 0.35, axis = 'y' } = {}) {
  const k = clamp(Math.abs(speed) * amount, 0, max);
  return axis === 'y'
    ? { sx: 1 + k * 0.6, sy: 1 - k }
    : { sx: 1 - k, sy: 1 + k * 0.6 };
}

/** Smoothly turn toward an angle (shortest way around). */
export function turnToward(angle, target, rate, dt) {
  let diff = target - angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return angle + diff * (1 - Math.exp(-rate * dt));
}

export { clamp, lerp };
