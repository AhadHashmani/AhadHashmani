/**
 * Authored animation beats for the paper athlete.
 *
 * Every action has the same readable three-beat shape:
 *   load  — weight gathers, the sheet creases
 *   snap  — the active hand leads through contact
 *   settle— the follow-through folds back into the stance
 *
 * The clips are plain sampled channels, the same shape a glTF action becomes
 * after import. No DOM, no timers: the renderer asks for a pose at time t.
 */

import { ATHLETE_PARTS, RIG_BODY, RIG_HAND, RIG_PROPS } from './athlete-rig.js';

const track = (points) => points.map(([time, value]) => [Number(time), Number(value)]);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

function sampleTrack(points, time) {
  const t = Number(time) || 0;
  if (!points.length) return 0;
  if (t <= points[0][0]) return points[0][1];
  if (t >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 1; i < points.length; i += 1) {
    const [t1, v1] = points[i];
    if (t > t1) continue;
    const [t0, v0] = points[i - 1];
    return t1 === t0 ? v1 : lerp(v0, v1, (t - t0) / (t1 - t0));
  }
  return points[points.length - 1][1];
}

/**
 * Channel values are already in the rig's units. `beats` is metadata for the
 * reference sheet and for tests: the three beats must be ordered and inside the
 * clip, which is what stops a loaded pose from popping straight to a snap.
 */
export const ATHLETE_ACTIONS = {
  idle: {
    duration: 2.4,
    loop: true,
    beats: { load: 0, snap: 1.1, settle: 2.4 },
    tracks: {
      crouch: track([[0, 0.1], [0.6, 0.16], [1.2, 0.08], [1.8, 0.14], [2.4, 0.1]]),
      lean: track([[0, 0.04], [0.8, 0.09], [1.6, 0.02], [2.4, 0.04]]),
      armR: track([[0, -0.18], [0.8, -0.13], [1.6, -0.22], [2.4, -0.18]]),
      armL: track([[0, 0.18], [0.8, 0.23], [1.6, 0.14], [2.4, 0.18]]),
      head: track([[0, 0], [1.2, 0.025], [2.4, 0]]),
    },
  },
  hoopsReady: {
    duration: 0.9,
    loop: true,
    beats: { load: 0.18, snap: 0.44, settle: 0.9 },
    tracks: {
      crouch: track([[0, 0.2], [0.22, 0.34], [0.5, 0.2], [0.9, 0.2]]),
      lean: track([[0, 0.06], [0.3, 0.12], [0.9, 0.06]]),
      armR: track([[0, -0.3], [0.3, -0.45], [0.9, -0.3]]),
      elbowR: track([[0, 0.55], [0.3, 0.7], [0.9, 0.55]]),
      armL: track([[0, 0.35], [0.3, 0.55], [0.9, 0.35]]),
    },
  },
  hoopsShot: {
    duration: 1.25,
    loop: false,
    beats: { load: 0.28, snap: 0.51, settle: 1.05 },
    tracks: {
      // The knees stay loaded through the raise (load → set) and only drive on
      // the snap, so the legs and the release read as one motion.
      crouch: track([[0, 0.16], [0.28, 0.42], [0.46, 0.4], [0.51, 0.32], [0.56, 0.02], [0.78, 0.08], [1.05, 0.2], [1.25, 0.2]]),
      jump: track([[0, 0], [0.51, 0], [0.57, 0.1], [0.64, 0.13], [0.8, 0.05], [1.05, 0], [1.25, 0]]),
      lean: track([[0, 0.1], [0.28, 0.2], [0.51, -0.02], [0.72, 0.05], [1.05, 0.1], [1.25, 0.1]]),
      // Follow-through: the elbow rises past the head and the arm finishes
      // straight up toward the rim with the wrist flexed, then drops outside.
      armR: track([[0, 0.05], [0.28, 0.24], [0.4, -0.16], [0.51, -0.2], [0.555, 2.5], [0.8, 2.56], [1.05, -0.18], [1.25, -0.18]]),
      elbowR: track([[0, 0.72], [0.28, 1.08], [0.4, 2.35], [0.51, 2.7], [0.555, 0.5], [0.8, 0.42], [1.05, 0.42], [1.25, 0.42]]),
      wristR: track([[0, -0.12], [0.4, 0.45], [0.51, 0.4], [0.56, -1.05], [0.8, -0.95], [1.05, -0.2], [1.25, 0]]),
      armL: track([[0, 0.5], [0.28, 0.7], [0.4, 0.1], [0.55, -0.02], [0.78, 0.35], [1.25, 0.35]]),
      elbowL: track([[0, 0.8], [0.28, 1.1], [0.4, 2.2], [0.55, 2.5], [0.78, 0.6], [1.25, 0.4]]),
      head: track([[0, 0], [0.4, -0.02], [0.55, -0.08], [0.8, 0], [1.25, 0]]),
    },
  },
  swish: {
    duration: 0.85,
    loop: false,
    beats: { load: 0.1, snap: 0.28, settle: 0.85 },
    tracks: {
      crouch: track([[0, 0.12], [0.1, 0.3], [0.3, -0.04], [0.85, 0.12]]),
      armR: track([[0, -0.2], [0.12, -0.5], [0.3, -2.5], [0.55, -2.7], [0.85, -0.2]]),
      elbowR: track([[0, 0.4], [0.3, 0.2], [0.55, 0.4], [0.85, 0.4]]),
      armL: track([[0, 0.2], [0.3, -2.4], [0.6, -2.6], [0.85, 0.2]]),
      head: track([[0, 0], [0.3, -0.05], [0.85, 0]]),
    },
  },
  miss: {
    duration: 0.75,
    loop: false,
    beats: { load: 0.08, snap: 0.3, settle: 0.75 },
    tracks: {
      crouch: track([[0, 0.2], [0.2, 0.42], [0.55, 0.34], [0.75, 0.2]]),
      lean: track([[0, 0.05], [0.3, 0.2], [0.75, 0.05]]),
      armR: track([[0, -0.2], [0.3, 0.1], [0.75, -0.2]]),
      armL: track([[0, 0.2], [0.3, -0.1], [0.75, 0.2]]),
      head: track([[0, 0], [0.3, 0.18], [0.75, 0]]),
    },
  },
  sidestep: {
    duration: 0.52,
    loop: false,
    beats: { load: 0.12, snap: 0.26, settle: 0.52 },
    tracks: {
      hipSway: track([[0, 0], [0.14, -0.04], [0.3, 0.14], [0.52, 0]]),
      stance: track([[0, 0.15], [0.2, 0.25], [0.36, 0.12], [0.52, 0.17]]),
      liftL: track([[0, 0], [0.18, 0.07], [0.34, 0], [0.52, 0]]),
      crouch: track([[0, 0.16], [0.24, 0.28], [0.52, 0.16]]),
    },
  },
  tennisSplit: {
    duration: 0.62,
    loop: true,
    beats: { load: 0.15, snap: 0.32, settle: 0.62 },
    tracks: {
      crouch: track([[0, 0.2], [0.16, 0.38], [0.36, 0.2], [0.62, 0.2]]),
      stance: track([[0, 0.2], [0.16, 0.28], [0.36, 0.2], [0.62, 0.2]]),
      lean: track([[0, 0.02], [0.16, 0.08], [0.62, 0.02]]),
      armR: track([[0, -0.4], [0.16, -0.6], [0.62, -0.4]]),
      armL: track([[0, 0.4], [0.16, 0.6], [0.62, 0.4]]),
    },
  },
  forehand: {
    duration: 0.46,
    loop: false,
    beats: { load: 0.12, snap: 0.26, settle: 0.46 },
    tracks: {
      crouch: track([[0, 0.18], [0.12, 0.3], [0.26, 0.12], [0.46, 0.18]]),
      lean: track([[0, 0.04], [0.12, -0.18], [0.26, 0.3], [0.36, 0.2], [0.46, 0.05]]),
      armR: track([[0, -1.05], [0.1, -1.4], [0.24, 1.65], [0.34, 1.2], [0.46, 0.5]]),
      elbowR: track([[0, 0.7], [0.12, 0.35], [0.26, 0.2], [0.46, 0.45]]),
      wristR: track([[0, -0.1], [0.24, 0.66], [0.46, 0]]),
      armL: track([[0, 0.35], [0.12, 0.62], [0.28, -0.28], [0.46, 0.1]]),
      headTurn: track([[0, 0], [0.12, 0.05], [0.3, -0.06], [0.46, 0]]),
    },
  },
  backhand: {
    duration: 0.46,
    loop: false,
    beats: { load: 0.12, snap: 0.26, settle: 0.46 },
    tracks: {
      crouch: track([[0, 0.18], [0.12, 0.3], [0.26, 0.12], [0.46, 0.18]]),
      lean: track([[0, 0.04], [0.12, 0.16], [0.26, -0.3], [0.46, 0.04]]),
      armR: track([[0, 0.3], [0.1, 0.75], [0.24, -1.6], [0.34, -1.25], [0.46, -0.3]]),
      elbowR: track([[0, 1.2], [0.12, 1.5], [0.24, 0.4], [0.46, 0.7]]),
      wristR: track([[0, 0.55], [0.24, -0.7], [0.46, 0]]),
      armL: track([[0, 0.35], [0.12, -0.52], [0.28, 0.4], [0.46, 0.18]]),
      headTurn: track([[0, 0], [0.12, -0.08], [0.3, 0.06], [0.46, 0]]),
    },
  },
  serve: {
    duration: 0.9,
    loop: false,
    beats: { load: 0.2, snap: 0.42, settle: 0.9 },
    tracks: {
      crouch: track([[0, 0.15], [0.2, 0.35], [0.42, 0.02], [0.65, 0.12], [0.9, 0.15]]),
      lean: track([[0, 0.02], [0.2, -0.1], [0.42, 0.2], [0.9, 0.02]]),
      armR: track([[0, -0.4], [0.18, 0.1], [0.42, -2.65], [0.62, -2.3], [0.9, -0.3]]),
      elbowR: track([[0, 1.1], [0.2, 1.7], [0.42, 0.1], [0.9, 0.5]]),
      wristR: track([[0, 0.2], [0.42, -0.4], [0.65, -0.15], [0.9, 0]]),
      armL: track([[0, 0.25], [0.2, -1.0], [0.42, -2.2], [0.9, 0.2]]),
      head: track([[0, 0], [0.2, -0.04], [0.42, -0.12], [0.9, 0]]),
    },
  },
  lunge: {
    duration: 0.7,
    loop: false,
    beats: { load: 0.12, snap: 0.3, settle: 0.7 },
    tracks: {
      crouch: track([[0, 0.2], [0.12, 0.48], [0.32, 0.35], [0.7, 0.2]]),
      stance: track([[0, 0.17], [0.14, 0.3], [0.32, 0.42], [0.7, 0.17]]),
      stepL: track([[0, 0], [0.14, 0], [0.32, 0.14], [0.7, 0]]),
      lean: track([[0, 0.02], [0.14, 0.12], [0.32, 0.32], [0.7, 0.02]]),
      armR: track([[0, -0.6], [0.14, -0.9], [0.32, -1.7], [0.7, -0.3]]),
      armL: track([[0, 0.4], [0.32, 0.9], [0.7, 0.2]]),
    },
  },
  pilot: {
    duration: 1.1,
    loop: true,
    beats: { load: 0.2, snap: 0.5, settle: 1.1 },
    tracks: {
      crouch: track([[0, 0.42], [0.22, 0.3], [0.5, 0.36], [1.1, 0.42]]),
      lean: track([[0, 0.18], [0.3, 0.3], [0.7, 0.16], [1.1, 0.18]]),
      armR: track([[0, 0.9], [0.3, 1.2], [1.1, 0.9]]),
      elbowR: track([[0, 1.8], [0.3, 1.4], [1.1, 1.8]]),
      armL: track([[0, 0.9], [0.3, 1.2], [1.1, 0.9]]),
      head: track([[0, -0.05], [0.5, -0.02], [1.1, -0.05]]),
    },
  },
  brace: {
    duration: 0.5,
    loop: false,
    beats: { load: 0.08, snap: 0.22, settle: 0.5 },
    tracks: {
      crouch: track([[0, 0.3], [0.12, 0.52], [0.3, 0.38], [0.5, 0.3]]),
      lean: track([[0, 0.16], [0.14, 0.4], [0.5, 0.16]]),
      armR: track([[0, 0.9], [0.14, 1.3], [0.5, 0.9]]),
      armL: track([[0, 0.9], [0.14, 1.3], [0.5, 0.9]]),
      head: track([[0, -0.04], [0.2, 0.1], [0.5, -0.04]]),
    },
  },
  unfold: {
    duration: 1.15,
    loop: false,
    beats: { load: 0.18, snap: 0.52, settle: 1.15 },
    tracks: {
      crouch: track([[0, 0.08], [0.36, 0.5], [0.58, 0.38], [1.15, 0.1]]),
      lean: track([[0, 0], [0.36, 0.1], [0.58, -0.02], [1.15, 0.02]]),
      armR: track([[0, 0.2], [0.36, -0.6], [0.62, -0.2], [1.15, -0.16]]),
      armL: track([[0, -0.2], [0.36, 0.6], [0.62, 0.2], [1.15, 0.18]]),
      head: track([[0, 0], [0.5, 0.05], [1.15, 0]]),
    },
  },
};

export function sampleAction(name, time) {
  const action = ATHLETE_ACTIONS[name] || ATHLETE_ACTIONS.idle;
  let t = Number(time) || 0;
  if (action.loop) t = ((t % action.duration) + action.duration) % action.duration;
  else t = clamp(t, 0, action.duration);
  const out = { action: ActionName(name), t };
  for (const [channel, points] of Object.entries(action.tracks)) out[channel] = sampleTrack(points, t);
  return out;
}

function ActionName(name) {
  return ATHLETE_ACTIONS[name] ? name : 'idle';
}

/** Play a clip at normalized progress; the reference sheet uses this. */
export function sampleActionProgress(name, progress) {
  const action = ATHLETE_ACTIONS[name] || ATHLETE_ACTIONS.idle;
  return sampleAction(name, clamp(Number(progress) || 0, 0, 1) * action.duration);
}

/**
 * Where the Hoops shot clip should be, as normalized progress, for the game's
 * own gesture clock. The beats come from the clip: the gather plays up to the
 * load, the lift eases to the set point just before the snap and holds there
 * however long the player keeps the ball, and the follow-through starts at the
 * snap on the frame the release is accepted. Pure, so tests can pin it.
 *
 *   held   the ball is in the hand
 *   gather seconds since the grab (held, not yet lifting)
 *   lift   seconds since the lift began (0 = not lifting)
 *   follow seconds since the accepted release
 */
export function hoopsShotProgress({ held = false, gather = 0, lift = 0, follow = 99 } = {}) {
  const { beats, duration } = ATHLETE_ACTIONS.hoopsShot;
  const LOAD = beats.load / duration;
  const SET = (beats.snap - 0.05) / duration;
  const SNAP = beats.snap / duration;
  const SETTLE = beats.settle / duration;
  const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  if (held && lift <= 0) return 0.06 + clamp(gather / 0.2, 0, 1) * (LOAD - 0.06);
  if (held) return LOAD + ease(lift / 0.42) * (SET - LOAD);
  // Linear, so the gooseneck holds high for the first ~0.2 s before the arm folds.
  if (follow < 0.82) return SNAP + clamp(follow / 0.82, 0, 1) * (SETTLE - SNAP);
  return SETTLE + clamp((follow - 0.82) / 0.4, 0, 1) * (1 - SETTLE);
}

/**
 * Two-bone reach for the shooting arm, in rig units (metres, +y up). Returns
 * the arm, elbow and wrist channels that put the ball's centre — palm plus the
 * palm normal × grip, exactly as solveAthleteSkeleton attaches it — on
 * `target`. The elbow bends up and out; the hand comes in palm-first with the
 * fingers down, so the contact reads from behind. A target out of reach gets
 * the straightest arm pointing at it.
 */
export function reachArmChannels(shoulder, target, { ballRadius = RIG_PROPS.basketball } = {}) {
  const dir = (a) => ({ x: Math.sin(a), y: -Math.cos(a) });
  const L1 = ATHLETE_PARTS.UpperArmR.length;
  const L2 = ATHLETE_PARTS.ForearmR.length;
  // Fingers mostly down, slightly out: the ball sits on the palm side (+90°).
  const wrist = 0.15;
  const toBall = dir(wrist + Math.PI * 0.5);
  const toPalm = dir(wrist);
  const hand = {
    x: target.x - toBall.x * ballRadius * RIG_HAND.grip - toPalm.x * RIG_HAND.palm,
    y: target.y - toBall.y * ballRadius * RIG_HAND.grip - toPalm.y * RIG_HAND.palm,
  };
  const dx = hand.x - shoulder.x;
  const dy = hand.y - shoulder.y;
  const d = clamp(Math.hypot(dx, dy), Math.abs(L1 - L2) + 0.01, L1 + L2 - 0.002);
  const towards = Math.atan2(dx, -dy);
  const atShoulder = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  const atHand = Math.acos(clamp((L2 * L2 + d * d - L1 * L1) / (2 * L2 * d), -1, 1));
  // Elbow up and out for a low ball; a ball near shoulder height would put
  // that elbow over the head, so it drops under the reach instead.
  const up = Math.cos(towards + atShoulder) > -0.18;
  const armR = up ? towards + atShoulder : towards - atShoulder;
  const forearm = up ? towards - atHand : towards + atHand;
  return { armR, elbowR: forearm - armR, wristR: wrist - forearm, hand };
}

/** Where solveAthleteSkeleton puts the shooting shoulder for a pose. */
export function shootingShoulder(pose = {}, side = 1) {
  const lean = Number(pose.lean) || 0;
  const hipX = (Number(pose.hipSway) || 0) + lean * 0.05;
  const hipY = RIG_BODY.hipHeight - (Number(pose.crouch ?? 0.08)) * 0.22 + (Number(pose.hipY) || 0) + (Number(pose.jump) || 0);
  return {
    x: hipX + lean * 0.12 + (Number(pose.twist) || 0) * 0.025 + side * RIG_BODY.shoulderSpread,
    y: hipY + 0.47 + 0.015,
  };
}

/**
 * Layer a rack pickup over a Hoops pose. `amount` 0..1 is how far the reach
 * has gone: the knees bend, the chest leans to the rack and the shooting hand
 * travels to the ball. At 1 the ball centre the rig draws is the rack ball.
 */
export function hoopsReachPose(pose, target, amount, { side = 1 } = {}) {
  const k = clamp(Number(amount) || 0, 0, 1);
  if (!target || k <= 0) return pose;
  const e = k * k * (3 - 2 * k);
  // Lean toward the ball, whichever hand is reaching for it.
  const toward = target.x >= 0 ? 1 : -1;
  const body = {
    ...pose,
    crouch: lerp(pose.crouch ?? 0.08, Math.max(pose.crouch ?? 0.08, 0.5), e),
    lean: lerp(pose.lean ?? 0.02, 0.22 * toward, e),
    hipSway: (pose.hipSway || 0) + 0.03 * toward * e,
    jump: lerp(pose.jump || 0, 0, e),
  };
  const arm = reachArmChannels(shootingShoulder(body, side), target);
  return {
    ...body,
    armR: lerp(pose.armR ?? -0.16, arm.armR, e),
    elbowR: lerp(pose.elbowR ?? 0.36, arm.elbowR, e),
    wristR: lerp(pose.wristR ?? 0, arm.wristR, e),
    head: lerp(pose.head || 0, 0.12, e),
  };
}

/** Blend two sampled poses, useful for split-step → swing hand-offs. */
export function blendPose(a = {}, b = {}, t = 0.5) {
  const k = clamp(Number(t) || 0, 0, 1);
  const out = { ...a, ...b };
  for (const [key, value] of Object.entries(b)) {
    if (typeof value === 'number' && typeof a[key] === 'number') out[key] = lerp(a[key], value, k);
  }
  return out;
}
