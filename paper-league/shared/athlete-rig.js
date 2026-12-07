/**
 * The shared Canvas athlete rig.
 *
 * The parts are a parent chain, not a drawing convention. A pose resolves into
 * named joint points; the renderer paints those points, and a ball or racket is
 * placed from an attachment on a hand. That is what keeps the prop stuck to the
 * palm through a wrist snap, a sidestep or a fold.
 *
 * Units are metres with +y up, origin between the feet. Pure data only, so the
 * reference sheet, the games and the tests agree on every hinge.
 */

export const ATHLETE_PARTS = {
  Root: { parent: null, length: 0 },
  Hips: { parent: 'Root', length: 0.18 },
  Torso: { parent: 'Hips', length: 0.46 },
  Chest: { parent: 'Torso', length: 0.08 },
  Neck: { parent: 'Chest', length: 0.07 },
  Head: { parent: 'Neck', length: 0.28 },
  ShoulderL: { parent: 'Chest', length: 0.05 },
  UpperArmL: { parent: 'ShoulderL', length: 0.28 },
  ForearmL: { parent: 'UpperArmL', length: 0.27 },
  HandL: { parent: 'ForearmL', length: 0.09 },
  ShoulderR: { parent: 'Chest', length: 0.05 },
  UpperArmR: { parent: 'ShoulderR', length: 0.28 },
  ForearmR: { parent: 'UpperArmR', length: 0.27 },
  HandR: { parent: 'ForearmR', length: 0.09 },
  ThighL: { parent: 'Hips', length: 0.37 },
  ShinL: { parent: 'ThighL', length: 0.36 },
  FootL: { parent: 'ShinL', length: 0.14 },
  ThighR: { parent: 'Hips', length: 0.37 },
  ShinR: { parent: 'ThighR', length: 0.36 },
  FootR: { parent: 'ShinR', length: 0.14 },
};

export const ATHLETE_JOINTS = Object.keys(ATHLETE_PARTS);

export const ATHLETE_ATTACHMENTS = {
  ball: { part: 'HandR', kind: 'palm' },
  racket: { part: 'HandR', kind: 'grip' },
  guide: { part: 'HandL', kind: 'support' },
  chestMark: { part: 'Chest', kind: 'panel' },
  backNumber: { part: 'Torso', kind: 'panel' },
  soleL: { part: 'FootL', kind: 'sole' },
  soleR: { part: 'FootR', kind: 'sole' },
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const from = (point, angle, length) => ({
  x: point.x + Math.sin(angle) * length,
  y: point.y - Math.cos(angle) * length,
});

export const RIG_BODY = {
  hipHeight: 0.82,
  footHeight: 0.045,
  hipSpread: 0.1,
  shoulderSpread: 0.205,
};

/**
 * Props the hand can carry, by radius (metres, rig units). The grip puts the
 * ball's surface on the palm rather than its centre on the wrist, so the
 * fingers can wrap the near edge and the hand never floats off the ball.
 */
export const RIG_PROPS = {
  basketball: 0.118,
  tennis: 0.072,
};

/** Hand geometry the renderer and the attachments share (rig units). */
export const RIG_HAND = {
  /** wrist → palm centre, along the forearm */
  palm: 0.05,
  /** wrist → fingertips: where a released ball leaves the hand */
  fingertips: 0.112,
  /** how much of the ball's radius the palm sits from its centre (<1 = a firm grip) */
  grip: 0.9,
  /** grip → centre of the racket strings */
  racketFace: 0.35,
};

export function defaultAthletePose(overrides = {}) {
  return {
    hipY: 0,
    jump: 0,
    crouch: 0.08,
    lean: 0.02,
    twist: 0,
    hipSway: 0,
    stance: 0.17,
    legPhase: 0,
    stepL: 0,
    stepR: 0,
    liftL: 0,
    liftR: 0,
    armR: -0.16,
    elbowR: 0.36,
    wristR: 0,
    armL: 0.2,
    elbowL: 0.36,
    wristL: 0,
    head: 0,
    headTurn: 0,
    kneeOut: 0,
    yaw: 0,
    unfold: 1,
    ...overrides,
  };
}

function solveLeg(hip, foot, bend) {
  const dx = foot.x - hip.x;
  const dy = foot.y - hip.y;
  const d = Math.max(0.08, Math.hypot(dx, dy));
  const L1 = ATHLETE_PARTS.ThighL.length;
  const L2 = ATHLETE_PARTS.ShinL.length;
  const reach = clamp(d, Math.abs(L1 - L2) + 0.02, L1 + L2 - 0.005);
  const a = (L1 * L1 - L2 * L2 + reach * reach) / (2 * reach);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const ux = dx / (d || 1);
  const uy = dy / (d || 1);
  const side = ux >= 0 ? 1 : -1;
  return {
    knee: {
      x: hip.x + ux * a + (-uy) * h * side + bend * 0.075,
      y: hip.y + uy * a + ux * h * side,
    },
    foot,
    reach,
  };
}

/**
 * Solve one full pose. Foot targets are fixed in world space, so a crouch bends
 * the knees rather than sliding the soles; a lifted foot is the only one that
 * leaves the floor.
 */
export function solveAthleteSkeleton(input = {}) {
  const p = defaultAthletePose(input);
  const hipY = RIG_BODY.hipHeight - p.crouch * 0.22 + p.hipY + p.jump;
  const hipX = p.hipSway + p.lean * 0.05;
  const hips = { x: hipX, y: hipY };
  const torso = { x: hipX + p.lean * 0.07, y: hipY + 0.35 };
  const chest = { x: hipX + p.lean * 0.12 + p.twist * 0.025, y: hipY + 0.47 };
  const neck = { x: chest.x + p.lean * 0.02 + p.headTurn * 0.02, y: chest.y + 0.06 };
  const head = { x: neck.x + p.lean * 0.02 + p.head * 0.035, y: neck.y + 0.17 };

  const footY = RIG_BODY.footHeight;
  const stride = Math.sin(p.legPhase || 0);
  // A leg phase of zero is a planted stance: both soles sit exactly on the
  // floor. The old cosine lift floated the left foot 3 cm at rest, which made
  // every locker and result pose hover above its contact shadow.
  const phase = p.legPhase || 0;
  const footL = {
    x: hipX - p.stance + p.stepL + stride * 0.13,
    y: footY + p.liftL + Math.max(0, -Math.sin(phase)) * 0.03,
  };
  const footR = {
    x: hipX + p.stance + p.stepR - stride * 0.13,
    y: footY + p.liftR + Math.max(0, Math.sin(phase)) * 0.03,
  };
  const thighL = solveLeg({ x: hipX - RIG_BODY.hipSpread, y: hipY }, footL, p.crouch + p.kneeOut);
  const thighR = solveLeg({ x: hipX + RIG_BODY.hipSpread, y: hipY }, footR, p.crouch + p.kneeOut);

  const shoulderL = { x: chest.x - RIG_BODY.shoulderSpread, y: chest.y + 0.015 };
  const shoulderR = { x: chest.x + RIG_BODY.shoulderSpread, y: chest.y + 0.015 };
  const elbowL = from(shoulderL, p.armL, ATHLETE_PARTS.UpperArmL.length);
  const handL = from(elbowL, p.armL + p.elbowL, ATHLETE_PARTS.ForearmL.length);
  const elbowR = from(shoulderR, p.armR, ATHLETE_PARTS.UpperArmR.length);
  const handR = from(elbowR, p.armR + p.elbowR, ATHLETE_PARTS.ForearmR.length);
  const wristAngleR = p.armR + p.elbowR + p.wristR;
  const wristAngleL = p.armL + p.elbowL + p.wristL;
  const palmR = from(handR, wristAngleR, RIG_HAND.palm);
  const palmL = from(handL, wristAngleL, RIG_HAND.palm);
  const fingertipsR = from(handR, wristAngleR, RIG_HAND.fingertips);
  const fingertipsL = from(handL, wristAngleL, RIG_HAND.fingertips);
  // The ball sits on the palm side of the hand with its surface on the palm:
  // centre = palm + palm-normal × radius. One attachment for the whole gather,
  // lift and set, so the hand and the ball move as one piece.
  const propR = Number(p.ballRadius) > 0 ? Number(p.ballRadius) : RIG_PROPS.basketball;
  const ball = from(palmR, wristAngleR + Math.PI * 0.5, propR * RIG_HAND.grip);
  const ballL = from(palmL, wristAngleL + Math.PI * 0.5, propR * RIG_HAND.grip);
  const racket = from(handR, wristAngleR, 0.02);
  const racketL = from(handL, wristAngleL, 0.02);
  // The centre of the strings: where a struck ball leaves the racket.
  const face = (grip, angle) => ({ x: grip.x - Math.cos(angle) * RIG_HAND.racketFace, y: grip.y + Math.sin(angle) * RIG_HAND.racketFace });
  const racketFace = face(racket, wristAngleR);
  const racketFaceL = face(racketL, wristAngleL);

  return {
    pose: p,
    root: { x: hipX, y: 0 },
    hips,
    torso,
    chest,
    neck,
    head,
    shoulderL,
    shoulderR,
    elbowL,
    elbowR,
    handL,
    handR,
    palmL,
    palmR,
    fingertipsL,
    fingertipsR,
    ballRadius: propR,
    wristAngleL,
    wristAngleR,
    hipL: { x: hipX - RIG_BODY.hipSpread, y: hipY },
    hipR: { x: hipX + RIG_BODY.hipSpread, y: hipY },
    kneeL: thighL.knee,
    kneeR: thighR.knee,
    footL,
    footR,
    ankleL: { x: footL.x, y: footL.y + 0.07 },
    ankleR: { x: footR.x, y: footR.y + 0.07 },
    // Where each sole meets the floor (y = 0 when planted). The shoe is drawn
    // down to this line, so a planted foot sits on its contact shadow.
    soleL: { x: footL.x, y: footL.y - footY },
    soleR: { x: footR.x, y: footR.y - footY },
    ball,
    ballL,
    racket,
    racketL,
    racketFace,
    racketFaceL,
    depth: {
      L: Math.cos(p.yaw) >= 0 ? -0.08 : 0.08,
      R: Math.cos(p.yaw) >= 0 ? 0.08 : -0.08,
    },
  };
}

export function rigReport() {
  return {
    parts: ATHLETE_JOINTS.length,
    attachments: Object.fromEntries(Object.entries(ATHLETE_ATTACHMENTS).map(([key, val]) => [key, val.part])),
    roots: ATHLETE_JOINTS.filter((name) => !ATHLETE_PARTS[name].parent),
    leaves: ATHLETE_JOINTS.filter((name) => !ATHLETE_JOINTS.some((child) => ATHLETE_PARTS[child].parent === name)),
  };
}
