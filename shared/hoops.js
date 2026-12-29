/**
 * Paper Hoops — a paper three-point contest.
 *
 * Five physical racks around the arc (left corner, left wing, top of the key,
 * right wing, right corner), plus two deep Splash Shots between the wings and
 * the top. A rack is four orange balls worth one and a striped Money Ball worth
 * two; one rack is chosen before the round as the five-ball Money Rack (every
 * ball worth two). Each Splash Shot is one ball worth three.
 *
 * That is 27 attempts and a maximum of 40 points:
 *   4 standard racks × 6 = 24
 *   1 Money Rack × 10   = 10
 *   2 Splash Shots × 3  =  6
 *
 * A shot is three normalized release errors read from the phone — arc (how
 * high the phone was set when the flick started), power (how fast the flick
 * was) and aim (which way the phone pointed). Zero is the ideal release. The
 * errors are graded (PERFECT / GOOD / OK / OFF), softened by a forgiveness
 * dead zone, turned into a launch velocity and then flown through a small
 * rigid-body step: a segmented rim that rattles, a backboard that banks, a score
 * gate that only counts a ball that drops all the way through the iron, and a
 * net that takes the pace off a make. Swishes, bank shots, rim-ins and
 * in-and-outs all fall out of the same physics instead of a dice roll.
 *
 * The contest is decided here, headlessly; the phone only reports motion and
 * the screen only draws the returned state.
 */

const JOLT_RADIUS = 0.12;

import { HOOPS_MOTION } from './hoops-motion.js';

export const ASSISTS = {
  Easy: { window: 1.6, snapDegrees: 6, ghost: true },
  Normal: { window: 1, snapDegrees: 0, ghost: false },
  Pro: { window: 0.75, snapDegrees: 0, ghost: false },
};

export function snapAim(aim, assist = ASSISTS.Normal) {
  return Math.abs(aim) <= assist.snapDegrees / HOOPS_MOTION.aimSpan ? 0 : aim;
}

export const HOOPS = {
  physics: 'jolt',
  duration: 60,
  gravity: 9.81,
  rim: 3.05,
  rimRadius: 0.34,
  rimOuter: 0.56,
  get ballRadius() { return this.physics === 'jolt' ? JOLT_RADIUS : 0.145; },
  backboardZ: -0.52,
  floor: 0,
  maxShots: 27,
  maxPoints: 40,
  practiceShots: 3,
  /** a perfect release (kept as the old name for the timing alias) */
  cleanWindow: 0.26,
  shotsPerRack: 5,
  /** jump-shot release point above the floor */
  releaseHeight: 2.12,
  /** iron thickness of the torus rim */
  rimTube: 0.022,
  /** the ideal launch angle, degrees */
  launchAngle: 51,
  /** 3-2-1 before the 60-second clock */
  countdown: 3,
  /** consecutive swishes that set a shooter On Fire */
  fireAt: 3,
};

/** Five physical racks. `rack` is the index used by the Money Rack picker. */
export const RACKS = [
  { id: 'left-corner', label: 'LEFT CORNER', short: 'LC', x: -4.2, z: 3.8 },
  { id: 'left-wing', label: 'LEFT WING', short: 'LW', x: -3.8, z: 5.8 },
  { id: 'top', label: 'TOP OF KEY', short: 'TOP', x: 0, z: 6.6 },
  { id: 'right-wing', label: 'RIGHT WING', short: 'RW', x: 3.8, z: 5.8 },
  { id: 'right-corner', label: 'RIGHT CORNER', short: 'RC', x: 4.2, z: 3.8 },
];

/** Two deep stations between the racks, worth three. */
export const SPLASHES = [
  { id: 'left-splash', label: 'LEFT SPLASH', short: 'L3', x: -2.15, z: 7.15, kind: 'splash' },
  { id: 'right-splash', label: 'RIGHT SPLASH', short: 'R3', x: 2.15, z: 7.15, kind: 'splash' },
];

/**
 * Walking order: rack, rack, deep Splash, top rack, deep Splash, rack, rack.
 * The two deep stations sit between the adjacent racks they belong to.
 */
export const STATIONS = [
  { ...RACKS[0], kind: 'rack', rack: 0 },
  { ...RACKS[1], kind: 'rack', rack: 1 },
  { ...SPLASHES[0], kind: 'splash', rack: null },
  { ...RACKS[2], kind: 'rack', rack: 2 },
  { ...SPLASHES[1], kind: 'splash', rack: null },
  { ...RACKS[3], kind: 'rack', rack: 3 },
  { ...RACKS[4], kind: 'rack', rack: 4 },
];

export const BALL_TYPES = {
  orange: {
    id: 'orange', label: 'ORANGE', short: '1', value: 1,
    fill: '#ff6a3d', accent: '#f4e4c4', ink: '#7c2d12', pattern: 'seam',
  },
  stripe: {
    id: 'stripe', label: 'MONEY', short: '2', value: 2,
    fill: '#ff6a3d', accent: '#fffdf7', ink: '#7c2d12', pattern: 'stripe',
  },
  money: {
    id: 'money', label: 'MONEY', short: '2', value: 2,
    fill: '#ffc94d', accent: '#d94b25', ink: '#5b3410', pattern: 'star',
  },
  splash: {
    id: 'splash', label: 'SPLASH', short: '3', value: 3,
    fill: '#2c8f9e', accent: '#ffe9ac', ink: '#11333a', pattern: 'splash',
  },
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export function stationFor(index) {
  return STATIONS[((Math.round(index) || 0) % STATIONS.length + STATIONS.length) % STATIONS.length];
}

export function stationAttempts(station = STATIONS[0]) {
  return station?.kind === 'splash' ? 1 : HOOPS.shotsPerRack;
}

export function isSplash(station = STATIONS[0]) {
  return station?.kind === 'splash';
}

export function normalizeMoneyRack(index) {
  const n = Number.isInteger(Number(index)) ? Number(index) : 2;
  return Math.min(RACKS.length - 1, Math.max(0, n));
}

/** The balls still in a station's rack, in the order they are picked. */
export function ballsFor(station, moneyRack = 2) {
  if (isSplash(station)) return [{ ...BALL_TYPES.splash, value: 3 }];
  const money = station.rack === normalizeMoneyRack(moneyRack);
  if (money) {
    return Array.from({ length: 5 }, () => ({ ...BALL_TYPES.money, value: 2 }));
  }
  return [
    ...Array.from({ length: 4 }, () => ({ ...BALL_TYPES.orange, value: 1 })),
    { ...BALL_TYPES.stripe, value: 2 },
  ];
}

export function ballAt(station, index, moneyRack = 2) {
  const list = ballsFor(station, moneyRack);
  return list[clamp(Math.round(index) || 0, 0, list.length - 1)];
}


/* ── release grading ──────────────────────────────────────────────────── */

/**
 * Grade bands on the worst of the three release errors. PERFECT is the clear
 * window the meter paints green; GOOD still makes most shots; OK is a coin
 * flip off the iron; OFF is a miss. On Fire widens every band.
 */
export const RELEASE = {
  perfect: 0.26,
  good: 0.52,
  ok: 0.8,
  /** errors inside this dead zone fly exactly like a perfect release */
  dead: 0.26,
  /** On Fire multiplies every band by this */
  fireBonus: 1.35,
  /** aim counts a little less than arc and power toward the grade */
  aimWeight: 0.8,
  /** degrees of launch angle per unit of shaped arc error */
  arcDegrees: 10.5,
  /** fraction of launch speed per unit of shaped power error */
  powerScale: 0.027,
  /** degrees of sideways launch per unit of shaped aim error */
  aimDegrees: 2.8,
};

const sign = (v) => (v < 0 ? -1 : 1);

/** Inside the dead zone an error is zero; beyond it the error ramps back up. */
export function shapeError(error, dead = RELEASE.dead) {
  const e = clamp(Number(error) || 0, -1.6, 1.6);
  const a = Math.abs(e);
  if (a <= dead) return 0;
  return sign(e) * ((a - dead) / (1 - dead));
}

export function gradeRelease({ arc = 0, power = 0, aim = 0 } = {}, { fire = false, assist = ASSISTS.Normal } = {}) {
  aim = snapAim(aim, assist);
  const k = fire ? RELEASE.fireBonus : 1;
  const worst = Math.max(Math.abs(arc), Math.abs(power), Math.abs(aim) * RELEASE.aimWeight);
  const grade = worst <= RELEASE.perfect * assist.window * k ? 'perfect'
    : worst <= RELEASE.good * k ? 'good'
      : worst <= RELEASE.ok * k ? 'ok' : 'off';
  // The miss direction the player should correct first.
  const axes = [
    ['arc', Math.abs(arc), arc < 0 ? 'FLAT' : 'HIGH'],
    ['power', Math.abs(power), power < 0 ? 'SHORT' : 'LONG'],
    ['aim', Math.abs(aim) * RELEASE.aimWeight, aim < 0 ? 'LEFT' : 'RIGHT'],
  ].sort((a, b) => b[1] - a[1]);
  const [axis, , hint] = axes[0];
  const label = grade === 'perfect' ? 'PERFECT' : grade === 'good' ? 'GOOD' : grade === 'ok' ? 'OK' : 'OFF';
  return {
    grade,
    label,
    perfect: grade === 'perfect',
    worst,
    axis: grade === 'perfect' ? null : axis,
    hint: grade === 'perfect' ? null : hint,
    quality: grade === 'perfect' ? 1 : grade === 'good' ? 0.78 : grade === 'ok' ? 0.5 : 0.2,
  };
}

/* ── launch ───────────────────────────────────────────────────────────── */

export function ballStart(station) {
  return { x: station.x, y: HOOPS.releaseHeight, z: station.z };
}

/** Launch speed that puts the ball through the rim centre at angle θ. */
export function launchSpeed(start, angleDeg, gravity = HOOPS.gravity) {
  const d = Math.hypot(start.x, start.z);
  const dy = HOOPS.rim - start.y;
  const th = (angleDeg * Math.PI) / 180;
  const c = Math.cos(th);
  const denom = 2 * c * c * (d * Math.tan(th) - dy);
  if (denom <= 0) return NaN;
  return Math.sqrt((gravity * d * d) / denom);
}

export function idealLaunch(station) {
  const start = ballStart(station);
  const angle = isSplash(station) ? HOOPS.launchAngle - 1.5 : HOOPS.launchAngle;
  return { start, angle, speed: launchSpeed(start, angle) };
}

/**
 * Solve one shot from a release reading.
 *
 * `arc`, `power` and `aim` are the normalized release errors (−1..1, 0 ideal):
 * a flat set point is −arc, a slow flick is −power, a phone pointed left is
 * −aim. The old `timing` input survives as an alias for power (early = short,
 * late = long) so a keyboard release and older callers still fly.
 */
export function solveShot({
  station = STATIONS[0],
  arc = 0,
  power = null,
  aim = null,
  assist = ASSISTS.Normal,
  aimX = 0,
  timing = 0,
  fire = false,
  rng = HOOPS.physics === 'classic' ? Math.random : () => 0.5,
  gravity = HOOPS.gravity,
} = {}) {
  const powerErr = Number.isFinite(Number(power)) && power !== null ? Number(power) : (Number(timing) || 0);
  const aimErr = Number.isFinite(Number(aim)) && aim !== null ? Number(aim) : (Number(aimX) || 0);
  const arcErr = Number(arc) || 0;
  const release = { arc: clamp(arcErr, -1.6, 1.6), power: clamp(powerErr, -1.6, 1.6), aim: snapAim(clamp(aimErr, -1.6, 1.6), assist) };
  const verdict = gradeRelease(release, { fire, assist });
  const dead = RELEASE.dead * assist.window * (fire ? RELEASE.fireBonus : 1);
  const sArc = shapeError(release.arc, dead);
  const sPow = shapeError(release.power, dead);
  const sAim = shapeError(release.aim, dead);

  const ideal = idealLaunch(station);
  const start = ideal.start;
  const angle = ideal.angle + sArc * RELEASE.arcDegrees;
  // A higher or flatter set still carries about the same distance — the hand
  // corrects most of it — so arc mostly changes the entry angle, while the
  // flick speed is what makes a ball short or long.
  const resolved = launchSpeed(start, angle, gravity);
  const carry = Number.isFinite(resolved) ? resolved * 0.55 + ideal.speed * 0.45 : ideal.speed;
  const jitter = 1 + (rng() - 0.5) * 0.006;
  // JS trig can differ by a few ulps between engines. Record the same
  // single-precision launch values that Jolt receives in both runtimes.
  const launchPrecision = HOOPS.physics === 'jolt' ? Math.fround : (n) => n;
  const speed = launchPrecision(carry * (1 + sPow * RELEASE.powerScale) * jitter);
  const toHoop = Math.atan2(-start.x, -start.z);
  // Minus: a positive aim turns toward the shooter's right (screen right).
  const yaw = toHoop - ((sAim * RELEASE.aimDegrees + (rng() - 0.5) * 0.25) * Math.PI) / 180;
  const th = (angle * Math.PI) / 180;
  const horizontal = speed * Math.cos(th);
  const velocity = {
    x: launchPrecision(Math.sin(yaw) * horizontal),
    y: launchPrecision(speed * Math.sin(th)),
    z: launchPrecision(Math.cos(yaw) * horizontal),
  };
  const shot = simulate({ start, velocity: { ...velocity }, gravity, rng });
  return {
    ...shot,
    station: station.id,
    stationIndex: STATIONS.indexOf(station),
    label: station.label,
    kindStation: station.kind,
    splash: isSplash(station),
    release,
    grade: verdict.grade,
    gradeLabel: verdict.label,
    perfect: verdict.perfect,
    hint: verdict.hint,
    // Older callers read a CLEAN/EARLY/LATE timing label off power.
    timing: release.power,
    timingLabel: verdict.perfect ? 'CLEAN' : release.power < 0 ? 'EARLY' : 'LATE',
    clean: verdict.perfect,
    lean: release.aim,
    power: release.power,
    angle,
    speed,
    start,
    velocity,
    target: { x: 0, y: HOOPS.rim, z: 0 },
  };
}

/* ── flight ───────────────────────────────────────────────────────────── */

const BOARD = { halfWidth: 0.92, bottom: 2.73, top: 3.94 };

// One single-threaded court per module. A release finishes synchronously before
// the next one starts, even when their recorded paths overlap on screen.
async function createJoltCourt() {
  const { default: init } = typeof process !== 'undefined' && process.versions?.node
    ? await import('jolt-physics/wasm')
    : await import('/AhadHashmani/vendor/jolt/jolt-physics.js');
  const J = await init();
  const settings = new J.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  settings.mMaxBodies = 32;
  settings.mMaxBodyPairs = 64;
  settings.mMaxContactConstraints = 64;
  const pairs = new J.ObjectLayerPairFilterTable(2);
  pairs.EnableCollision(0, 1); // scenery vs ball only
  const layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
  for (const index of [0, 1]) {
    const layer = new J.BroadPhaseLayer(index);
    layers.MapObjectToBroadPhaseLayer(index, layer);
    J.destroy(layer);
  }
  settings.mObjectLayerPairFilter = pairs;
  settings.mBroadPhaseLayerInterface = layers;
  settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, pairs, 2);
  const world = new J.JoltInterface(settings);
  J.destroy(settings);
  const system = world.GetPhysicsSystem();
  const bodies = system.GetBodyInterface();
  const position = new J.RVec3();
  const identity = J.Quat.prototype.sIdentity();
  const zero = new J.Vec3(0, 0, 0);
  const vector = new J.Vec3();
  const surfaces = new Map();

  function add(type, shape, x, y, z, rotation = identity) {
    const moving = type === 'ball';
    const config = new J.BodyCreationSettings();
    if (type === 'net') config.SetShapeSettings(shape);
    else config.SetShape(shape);
    position.Set(x, y, z);
    config.mPosition = position;
    config.mRotation = rotation;
    config.mIsSensor = type === 'net';
    config.mObjectLayer = moving ? 1 : 0;
    config.mMotionType = moving ? J.EMotionType_Dynamic : J.EMotionType_Static;
    if (moving) {
      config.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      config.mMassPropertiesOverride.mMass = 0.6;
      config.mRestitution = 0.75;
      config.mLinearDamping = 0;
      config.mAllowSleeping = false;
    }
    const body = bodies.CreateBody(config);
    J.destroy(config);
    bodies.AddBody(body.GetID(), moving ? J.EActivation_Activate : J.EActivation_DontActivate);
    if (!moving) surfaces.set(J.getPointer(body), type);
    return body;
  }

  const { rim, rimRadius, rimTube, backboardZ, floor } = HOOPS;
  const up = new J.Vec3(0, 1, 0);
  const segment = new J.CapsuleShape(rimRadius * Math.sin(Math.PI / 16), rimTube);
  const mid = rimRadius * Math.cos(Math.PI / 16);
  const net = new J.ConvexHullShapeSettings();
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8;
    const x = Math.cos(angle), z = Math.sin(angle);
    vector.Set(-z, 0, x);
    const tangent = J.Quat.prototype.sFromTo(up, vector);
    add('rim', segment, mid * x, rim, mid * z, tangent);
    J.destroy(tangent);
    // Match the two ends of the rendered funnel.
    for (const end of [0, 1]) {
      const r = rimRadius * (0.97 - 0.42 * end);
      vector.Set(x * r, -0.46 * end, z * r);
      net.mPoints.push_back(vector);
    }
  }
  J.destroy(up);
  add('net', net, 0, rim, 0);
  vector.Set(BOARD.halfWidth, (BOARD.top - BOARD.bottom) / 2, 0.03);
  add('board', new J.BoxShape(vector, 0), 0, (BOARD.bottom + BOARD.top) / 2, backboardZ - 0.03);
  vector.Set(100, 0.1, 100);
  add('floor', new J.BoxShape(vector, 0), 0, floor - 0.1, 0);
  const ball = add('ball', new J.SphereShape(JOLT_RADIUS), 0, rim, 0);

  const listener = new J.ContactListenerJS();
  const contacts = new Map();
  listener.OnContactValidate = () => J.ValidateResult_AcceptAllContactsForThisBodyPair;
  listener.OnContactRemoved = () => {};
  // Only the sensor needs continuous overlap. A resting contact is one hit.
  listener.OnContactPersisted = (a, b) => {
    if ((surfaces.get(a) || surfaces.get(b)) === 'net') contacts.set('net', 0);
  };
  listener.OnContactAdded = (a, b, manifold) => {
    const type = surfaces.get(a) || surfaces.get(b);
    const normal = J.wrapPointer(manifold, J.ContactManifold).mWorldSpaceNormal;
    const speed = Math.abs(ball.GetLinearVelocity().Dot(normal));
    contacts.set(type, Math.max(contacts.get(type) || 0, speed));
  };
  system.SetContactListener(listener);

  return function simulateJolt({ start, velocity, gravity = HOOPS.gravity, maxTime = 4 }) {
    vector.Set(0, -gravity, 0);
    system.SetGravity(vector);
    position.Set(start.x, start.y, start.z);
    vector.Set(velocity.x, velocity.y, velocity.z);
    bodies.SetPositionRotationAndVelocity(ball.GetID(), position, identity, vector, zero);
    bodies.InvalidateContactCache(ball.GetID());

    const path = [{ t: 0, x: start.x, y: start.y, z: start.z }];
    const events = [];
    let t = 0, prevY = start.y;
    let rimHits = 0, boardHits = 0, floorHits = 0;
    let lastRimAt = -1, lastBoardAt = -1, lastContact = 0;
    let armed = false, wasArmed = false;
    let scoreAt = null, impact = null, crossing = null;
    for (let step = 1; step <= maxTime * 240; step++) {
      contacts.clear();
      world.Step(1 / 240, 1);
      t = step / 240;
      const p = ball.GetPosition();
      const x = p.GetX(), y = p.GetY(), z = p.GetZ();
      const v = ball.GetLinearVelocity();
      const vy = v.GetY();
      if (contacts.has('board') && t - lastBoardAt > 0.05) {
        boardHits++;
        lastBoardAt = lastContact = t;
        impact ??= { x, y, z: backboardZ };
        events.push({ type: 'board', t, x, y, z: backboardZ, speed: contacts.get('board') });
      }
      if (contacts.has('rim') && t - lastRimAt > 0.06) {
        rimHits++;
        lastRimAt = lastContact = t;
        events.push({ type: 'rim', t, x, y, z, speed: contacts.get('rim') });
      }
      if (contacts.has('floor')) {
        floorHits++;
        const speed = contacts.get('floor');
        if (speed > 0.8) events.push({ type: 'floor', t, x, y: floor, z, speed });
      }

      // Sensor overlap alone includes side brushes and upward passes. Only
      // count a downward entry that clears the underside of the iron.
      const distance = Math.sqrt(x * x + z * z);
      if (prevY >= rim && y < rim && vy < 0) {
        crossing ??= { x, y: rim, z, distance, at: t };
        if (contacts.has('net') && distance < rimRadius - rimTube) armed = wasArmed = true;
      }
      if (!contacts.has('net') || vy >= 0 || distance > rimRadius) armed = false;
      if (armed && scoreAt === null && y <= rim - JOLT_RADIUS) {
        scoreAt = t;
        events.push({ type: 'score', t, x, y, z, clean: !rimHits && !boardHits });
      }
      if (scoreAt !== null && contacts.has('net') && y > rim - 0.46) {
        vector.Set(v.GetX() * 0.86 - x * 0.5, vy < -1.4 ? vy * 0.93 : vy, v.GetZ() * 0.86 - z * 0.5);
        ball.SetLinearVelocity(vector);
      }
      prevY = y;
      if (step % 4 === 0) {
        path.push({ t, x, y, z });
        if (floorHits && (scoreAt === null || t - scoreAt > 0.9)) break;
      }
    }
    return shotResult({ t, path, events, rimHits, boardHits, impact, crossing, lastContact, wasArmed, scoreAt });
  };
}

// The lobby registers its load handler during module evaluation. Let it boot
// while WASM loads and wait at the start of practice, never during a release.
let joltCourt;
export const physicsReady = HOOPS.physics === 'jolt'
  ? createJoltCourt().then(court => { joltCourt = court; })
  : Promise.resolve();
if (typeof document === 'undefined' || document.readyState === 'complete') await physicsReady;

export function simulate(input) {
  return HOOPS.physics === 'jolt' ? joltCourt(input) : simulateClassic(input);
}

/**
 * Fly a ball until it is decided and has dropped away. Returns the sampled
 * path (60 Hz), the contact events in time order and the verdict.
 *
 * The rim is a torus: the closest point on the hoop circle pushes the ball out
 * along the contact normal with some restitution and a little deterministic
 * rattle. A make is only counted when the ball enters the cylinder from above
 * and leaves through the bottom gate still moving down; a ball that rolls in
 * and pops back out is an in-and-out, not a make.
 */
function simulateClassic({ start, velocity, gravity = HOOPS.gravity, rng = Math.random, maxTime = 4 }) {
  const dt = 1 / 240;
  const R = HOOPS.ballRadius;
  const ringR = HOOPS.rimRadius;
  const tube = HOOPS.rimTube;
  const rimY = HOOPS.rim;
  const boardZ = HOOPS.backboardZ;
  let x = start.x;
  let y = start.y;
  let z = start.z;
  let vx = velocity.x;
  let vy = velocity.y;
  let vz = velocity.z;
  let t = 0;
  const path = [{ t: 0, x, y, z }];
  const events = [];
  let rimHits = 0;
  let boardHits = 0;
  let floorHits = 0;
  let armed = false;
  let wasArmed = false;
  let scored = false;
  let scoreAt = null;
  let impact = null;
  let crossing = null;
  let lastContact = 0;
  let nextSample = 1 / 60;
  let prevY = y;
  let lastRimAt = -1;
  let lastBoardAt = -1;

  const clearR = ringR - R * 0.55;
  const upper = rimY + R * 0.5;
  const lower = rimY - R * 0.75;

  while (t < maxTime) {
    prevY = y;
    const prevZ = z;
    const prevX = x;
    vy -= gravity * dt;
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    t += dt;

    // Backboard face: a flat sheet facing the shooter.
    const face = boardZ + R;
    if (vz < 0 && prevZ >= face && z < face) {
      const f = (prevZ - face) / Math.max(1e-9, prevZ - z);
      const bx = prevX + (x - prevX) * f;
      const by = prevY + (y - prevY) * f;
      if (Math.abs(bx) < BOARD.halfWidth + R * 0.5 && by > BOARD.bottom - R * 0.5 && by < BOARD.top + R * 0.5) {
        z = face + (face - z) * 0.4;
        const speed = Math.abs(vz);
        vz = -vz * 0.58;
        vx *= 0.86;
        vy *= 0.9;
        boardHits += 1;
        lastContact = t;
        if (!impact) impact = { x: bx, y: by, z: boardZ };
        if (t - lastBoardAt > 0.05) events.push({ type: 'board', t, x: bx, y: by, z: boardZ, speed });
        lastBoardAt = t;
      }
    }

    // Rim: a torus of tube radius `tube` around a ring of radius `ringR`.
    const rxz = Math.hypot(x, z);
    if (Math.abs(y - rimY) < R + tube + 0.05 && rxz > 1e-5 && Math.abs(rxz - ringR) < R + tube + 0.05) {
      const nx = x / rxz;
      const nz = z / rxz;
      let dx = x - nx * ringR;
      let dy = y - rimY;
      let dz = z - nz * ringR;
      const d = Math.hypot(dx, dy, dz);
      const minD = R + tube;
      if (d < minD && d > 1e-6) {
        dx /= d; dy /= d; dz /= d;
        const push = minD - d;
        x += dx * push; y += dy * push; z += dz * push;
        const vn = vx * dx + vy * dy + vz * dz;
        if (vn < 0) {
          const e = 0.5;
          vx -= (1 + e) * vn * dx;
          vy -= (1 + e) * vn * dy;
          vz -= (1 + e) * vn * dz;
          // Iron is not glass: a little scrub and a deterministic rattle.
          vx = vx * 0.9 + (rng() - 0.5) * 0.36;
          vz = vz * 0.9 + (rng() - 0.5) * 0.36;
          rimHits += 1;
          lastContact = t;
          if (t - lastRimAt > 0.06) events.push({ type: 'rim', t, x, y, z, speed: Math.abs(vn) });
          lastRimAt = t;
        }
      }
    }

    // The rim-plane crossing, kept for the board chip and the camera.
    if (!crossing && prevY >= rimY && y < rimY && vy < 0) {
      crossing = { x, y: rimY, z, distance: Math.hypot(x, z), at: t };
    }

    // Score gate.
    if (!scored) {
      const r = Math.hypot(x, z);
      if (!armed && prevY > upper && y <= upper && vy < 0 && r < clearR) {
        armed = true;
        wasArmed = true;
      }
      if (armed && (vy >= 0 || r > clearR + 0.04)) armed = false;
      if (armed && prevY > lower && y <= lower && vy < 0) {
        armed = false;
        scored = true;
        scoreAt = t;
        events.push({ type: 'score', t, x, y, z, clean: rimHits === 0 && boardHits === 0 });
      }
    } else if (y < rimY && y > rimY - 0.5) {
      // The net: it grabs the ball, takes the pace off and centres it.
      vx *= 0.86; vz *= 0.86;
      if (vy < -1.4) vy *= 0.93;
      x *= 0.96; z *= 0.96;
    }

    if (y <= R) {
      y = R + (R - y) * 0.3;
      if (vy < 0) {
        const speed = Math.abs(vy);
        vy = -vy * 0.62;
        vx *= 0.8;
        vz *= 0.8;
        floorHits += 1;
        if (speed > 0.8) events.push({ type: 'floor', t, x, y: 0, z, speed });
      }
    }

    if (t >= nextSample) {
      path.push({ t, x, y, z });
      nextSample += 1 / 60;
    }

    const decided = scored ? t - scoreAt > 0.7
      : (y < rimY - 0.7 && t - lastContact > 0.25 && vy < 0) || floorHits >= 1;
    if (decided && (floorHits >= 2 || (scored && t - scoreAt > 0.9) || (!scored && floorHits >= 1 && t - lastContact > 0.4))) break;
  }
  path.push({ t, x, y, z });

  return shotResult({ t, path, events, rimHits, boardHits, impact, crossing, lastContact, wasArmed, scoreAt });
}

function shotResult({ t, path, events, rimHits, boardHits, impact, crossing, lastContact, wasArmed, scoreAt }) {
  const made = scoreAt !== null;
  const swish = made && rimHits === 0 && boardHits === 0;
  const bank = made && boardHits > 0;
  let kind;
  if (made) kind = swish ? 'swish' : bank ? 'bank' : 'rim-in';
  else if (wasArmed && rimHits > 0) kind = 'in-and-out';
  else if (rimHits > 0) kind = 'rim-out';
  else if (boardHits > 0) kind = 'backboard';
  else kind = 'airball';
  // The moment the result reads on screen: the drop through the net, or the
  // last touch of iron/glass before it falls away, or the rim plane.
  const resolveAt = made ? scoreAt
    : Math.max(lastContact, crossing?.at ?? 0) || Math.min(t, 1.4);
  return {
    made,
    kind,
    swish,
    bank,
    rim: rimHits > 0,
    rimHits,
    board: boardHits > 0,
    boardHits,
    impact,
    crossing,
    events,
    path,
    scoreAt,
    resolveAt,
    duration: t,
    flight: resolveAt,
    crossingTime: crossing?.at ?? resolveAt,
    points: made ? 3 : 0,
  };
}

/** Sample a simulated path at time t (linear between 60 Hz samples). */
export function pathAt(path, t) {
  if (!path?.length) return null;
  if (t <= path[0].t) return { ...path[0] };
  const last = path[path.length - 1];
  if (t >= last.t) return { x: last.x, y: last.y, z: last.z, t: last.t };
  let lo = 0;
  let hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path[mid].t <= t) lo = mid; else hi = mid;
  }
  const a = path[lo];
  const b = path[hi];
  const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
  return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f), t };
}

export function boardChipPoint(shot) {
  return shot && shot.board && shot.impact ? shot.impact : null;
}

/* ── announcer ────────────────────────────────────────────────────────── */

/**
 * The booth call for one settled ball, most important first. Pure, so the
 * screen, the phone and the tests all hear the same line.
 */
export function calloutsFor(entry = {}, { heat = 0, fireStarted = false, fireEnded = false } = {}) {
  const lines = [];
  if (entry.practice) {
    lines.push(entry.made ? (entry.swish ? 'SWISH' : 'GOOD') : 'WARM-UP');
    return lines;
  }
  if (entry.made) {
    if (entry.buzzerBeater) lines.push('BUZZER BEATER!');
    if (entry.splash) lines.push('SPLASH! +3');
    else if (entry.ballId === 'money' || entry.ballId === 'stripe') lines.push(`MONEY! +${entry.points}`);
    if (entry.kind === 'swish') lines.push('SWISH!');
    else if (entry.kind === 'bank') lines.push('OFF THE GLASS');
    else lines.push('IN!');
    if (entry.sweep) lines.push('CLEAN RACK!');
    if (fireStarted) lines.push('ON FIRE!');
    else if (heat === 2) lines.push('HEATING UP');
  } else {
    if (entry.kind === 'in-and-out') lines.push('IN AND OUT!');
    else if (entry.kind === 'airball') lines.push('AIRBALL');
    else if (entry.kind === 'backboard') lines.push('OFF THE GLASS');
    else lines.push('OFF THE IRON');
    if (fireEnded) lines.push('FIRE\'S OUT');
  }
  return lines;
}

/**
 * The live contest.
 *
 * A round is one 60-second clock. Releasing a ball resolves its result, but
 * the ball can still be in the air when the next one is grabbed; only the
 * scorecard waits for every eligible ball to settle. That is what makes a
 * 27-shot round possible at a practiced rhythm.
 */
export class HoopsSession {
  constructor({
    players = [{ slot: 0, name: 'You' }],
    duration = HOOPS.duration,
    rng,
    moneyRack = 2,
    practiceShots = HOOPS.practiceShots,
    onEvent = () => {},
    practice = true,
    countdown = HOOPS.countdown,
  } = {}) {
    const list = (Array.isArray(players) ? players : []).slice(0, 2);
    this.players = (list.length ? list : [{ slot: 0, name: 'You' }]).map((p, i) => ({
      slot: Number.isInteger(p.slot) ? p.slot : i,
      name: p.name || `P${i + 1}`,
      avatar: p.avatar || null,
      score: 0,
      makes: 0,
      attempts: 0,
      swishes: 0,
      splashMakes: 0,
      moneyMakes: 0,
      streak: 0,
      bestStreak: 0,
      perfects: 0,
      heat: 0,
      onFire: false,
      fireCount: 0,
      buzzerBeaters: 0,
      stations: STATIONS.map((s) => ({
        id: s.id, label: s.label, short: s.short, kind: s.kind,
        attempts: 0, makes: 0, points: 0, reached: false,
      })),
    }));
    this.countdown = Math.max(0, Number(countdown) || 0);
    this.countdownLeft = 0;
    this.duration = Math.max(12, Number(duration) || HOOPS.duration);
    this.practiceShots = Math.max(0, Number(practiceShots) || 0);
    this.wantPractice = practice !== false;
    this.rng = rng;
    this.onEvent = onEvent;
    this.moneyRack = normalizeMoneyRack(moneyRack);
    this.state = 'ready';
    this.phase = 'ready';
    this.turn = 0;
    this.station = 0;
    this.shotsAtStation = 0;
    this.shotsThisRound = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pending = [];
    this.nextShotId = 1;
    this.lastShot = null;
    this.heldBall = null;
    this.heldSince = 0;
    this.phaseUntil = 0;
    this.practiceLeft = 0;
    this.totalAttempts = 0;
    this.totalMakes = 0;
    this.totalSwishes = 0;
    this.bestStreak = 0;
    this.ended = false;
    this.clock = 0;
    this.timeLeft = this.duration;
    this.buzzer = false;
    this.maxShots = HOOPS.maxShots;
    this.maxPoints = HOOPS.maxPoints;
    this.pacing = this.newPacing();
  }

  /**
   * A small, headless pacing ledger. It separates the game's mandatory beats
   * from the player's own wait, so a slow synthetic round can be read without
   * guessing which seconds belong to the rules and which belong to the hand.
   */
  newPacing() {
    return {
      roundStart: 0,
      roundEnd: null,
      releaseCount: 0,
      releaseToReadyTotal: 0,
      releaseToReadyCount: 0,
      releaseToGrabTotal: 0,
      releaseToGrabCount: 0,
      stationMoves: 0,
      stationTravelTotal: 0,
      stationTravelCount: 0,
      stationToGestureTotal: 0,
      stationToGestureCount: 0,
      stationToGrabTotal: 0,
      stationToGrabCount: 0,
      idleTotal: 0,
      idleCount: 0,
      gestureToGrabTotal: 0,
      gestureToGrabCount: 0,
      lastReleaseAt: null,
      releaseAt: null,
      readyAt: null,
      gestureAt: null,
      stationAt: null,
      stationGestureAt: null,
      stationIndex: null,
    };
  }

  /** Start the round. Practice is the default; tests can pass false. */
  start({ practice = this.wantPractice } = {}) {
    if (this.state !== 'ready') return this;
    this.wantPractice = Boolean(practice);
    this.beginRound({ practice: this.wantPractice && this.practiceShots > 0 });
    return this;
  }

  beginRound({ practice = false } = {}) {
    this.state = practice ? 'practice' : 'running';
    this.phase = 'ready';
    this.station = 0;
    this.shotsAtStation = 0;
    this.shotsThisRound = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pending = [];
    this.heldBall = null;
    this.heldSince = 0;
    this.phaseUntil = 0;
    this.practiceLeft = practice ? this.practiceShots : 0;
    this.clock = 0;
    this.timeLeft = this.duration;
    this.buzzer = false;
    this.lastShot = null;
    this.pacing = this.newPacing();
    this.pacing.roundStart = this.clock;
    if (this.active?.stations?.[0]) this.active.stations[0].reached = true;
    this.onEvent({
      type: practice ? 'practice' : 'start',
      players: this.players.map((p) => p.name),
      active: this.active,
      practice: this.practiceLeft,
      moneyRack: this.moneyRack,
    });
    if (!practice) this.enterCountdown();
  }

  /**
   * 3 · 2 · 1 · GO. The ball can already be in hand and the phone can rise
   * during the count, but nothing releases and the clock does not run until
   * GO. A session built with `countdown: 0` goes straight to the clock.
   */
  enterCountdown() {
    if (this.countdown > 0) {
      this.state = 'countdown';
      this.countdownLeft = this.countdown;
      this.onEvent({ type: 'countdown', count: Math.ceil(this.countdownLeft), active: this.active });
      return;
    }
    this.state = 'running';
    this.onEvent({ type: 'go', active: this.active, timeLeft: this.timeLeft });
  }

  /**
   * The third practice release starts the countdown to the 60-second clock
   * immediately. The practice ball may still be in the air; waiting for it to
   * land only made the player stand still before the round had even begun.
   */
  beginContest() {
    if (this.state !== 'practice') return this;
    this.state = 'running';
    this.phase = 'ready';
    this.phaseUntil = 0;
    this.practiceLeft = 0;
    this.clock = 0;
    this.timeLeft = this.duration;
    this.buzzer = false;
    this.station = 0;
    this.shotsAtStation = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pacing = this.newPacing();
    this.pacing.roundStart = this.clock;
    if (this.active?.stations?.[0]) this.active.stations[0].reached = true;
    this.enterCountdown();
    return this;
  }

  get active() {
    return this.players[this.turn];
  }

  get stationData() {
    return stationFor(this.station);
  }

  get stationTotal() {
    return stationAttempts(this.stationData);
  }

  get shotsLeft() {
    return Math.max(0, this.maxShots - this.shotsThisRound);
  }

  get ballsLeftAtStation() {
    return Math.max(0, this.stationTotal - this.takenAtStation[this.station]);
  }

  get canGrab() {
    if (this.ended || this.heldBall || this.phase === 'held' || this.phase === 'lifting') return false;
    if (this.state !== 'running' && this.state !== 'practice' && this.state !== 'countdown') return false;
    if (this.state === 'running' && (this.timeLeft <= 0 || this.shotsThisRound >= this.maxShots)) return false;
    if (this.state === 'practice' && this.practiceLeft <= 0) return false;
    return this.takenAtStation[this.station] < this.stationTotal;
  }

  setMoneyRack(index) {
    if (this.state !== 'ready') return false;
    this.moneyRack = normalizeMoneyRack(index);
    this.onEvent({ type: 'money-rack', moneyRack: this.moneyRack });
    return true;
  }

  /**
   * Put a gathered ball back on the rack. Used when a phone reconnects or the
   * player recalibrates mid-gather: the rack must not lose a ball that was
   * never shot, and the player must not be stuck holding it forever.
   */
  dropHeld(slot = this.active?.slot) {
    if (!this.heldBall) return null;
    if (slot !== this.active?.slot) return null;
    const ball = this.heldBall;
    const station = this.stationData;
    this.heldBall = null;
    this.heldSince = 0;
    this.phase = 'ready';
    this.phaseUntil = 0;
    this.takenAtStation[this.station] = Math.max(0, this.takenAtStation[this.station] - 1);
    this.onEvent({ type: 'drop', slot: this.active.slot, station, ball });
    return ball;
  }

  /** The player settled without shooting; the ball stays in hand, not lifting. */
  lower(slot = this.active?.slot) {
    if (!this.heldBall || this.phase !== 'lifting') return false;
    if (slot !== this.active?.slot) return false;
    this.phase = 'held';
    return true;
  }

  /**
   * The renderer's eased jog between marks. It is visual only — the rules move
   * stations and open the next grab at release — so it is logged separately
   * from the player's own idle/gesture time.
   */
  stationTravel(ms) {
    if (this.state !== 'running' || this.ended) return false;
    const value = Number(ms);
    if (!Number.isFinite(value) || value < 0) return false;
    this.pacing.stationTravelTotal += value / 1000;
    this.pacing.stationTravelCount += 1;
    return true;
  }

  /**
   * The first deliberate dip after a release starts the next gesture. The
   * screen calls this from the motion arming beat, before the grab has held for
   * its confirmation window. That gives the ledger a real boundary between the
   * player's idle wait and the grab itself.
   */
  gesture(slot = this.active?.slot) {
    if (this.state !== 'running' || this.ended || this.heldBall) return false;
    if (slot !== this.active?.slot) return false;
    const p = this.pacing;
    if (p.readyAt != null && p.gestureAt == null) p.gestureAt = this.clock;
    if (p.stationAt != null && p.stationGestureAt == null) p.stationGestureAt = this.clock;
    return true;
  }

  /** Pick a ball off the rack. The rack visibly loses it now, not at release. */
  grab(slot = this.active?.slot) {
    if (!this.canGrab) return null;
    if (slot !== this.active?.slot) return null;
    // Read the real wait at the one instant the next ball is in hand. The
    // release itself readies the next grab, so these intervals are the
    // player's turnaround, not a hidden cooldown.
    if (this.state === 'running') {
      const p = this.pacing;
      if (p.lastReleaseAt != null) {
        p.releaseToGrabTotal += Math.max(0, this.clock - p.lastReleaseAt);
        p.releaseToGrabCount += 1;
        p.lastReleaseAt = null;
      }
      if (p.readyAt != null) {
        const gestureAt = p.gestureAt ?? this.clock;
        p.idleTotal += Math.max(0, gestureAt - p.readyAt);
        p.idleCount += 1;
        if (p.gestureAt != null) {
          p.gestureToGrabTotal += Math.max(0, this.clock - p.gestureAt);
          p.gestureToGrabCount += 1;
        }
        p.readyAt = null;
        p.gestureAt = null;
      }
      if (p.stationAt != null && p.stationIndex === this.station) {
        if (p.stationGestureAt != null) {
          p.stationToGestureTotal += Math.max(0, p.stationGestureAt - p.stationAt);
          p.stationToGestureCount += 1;
        }
        p.stationToGrabTotal += Math.max(0, this.clock - p.stationAt);
        p.stationToGrabCount += 1;
        p.stationAt = null;
        p.stationGestureAt = null;
        p.stationIndex = null;
      }
    }
    const station = this.stationData;
    const practice = this.state === 'practice';
    // Practice uses the same visible ball that sits on the rack; it is worth
    // zero, but the cardboard and the hand show the same object leave.
    const rackBall = ballAt(station, this.takenAtStation[this.station], this.moneyRack);
    const ball = practice ? { ...rackBall, label: 'PRACTICE', short: 'P', value: 0, practice: true } : rackBall;
    // The ball leaves the physical rack on the gather, practice included, so
    // the cardboard visibly empties in the player's hand.
    this.takenAtStation[this.station] += 1;
    this.heldBall = ball;
    this.heldSince = this.clock;
    this.phase = 'held';
    const event = {
      type: 'grab',
      slot: this.active.slot,
      station,
      stationIndex: this.station,
      ball,
      ballNumber: this.takenAtStation[this.station],
      rackLeft: this.ballsLeftAtStation,
      practice,
      phase: 'held',
      timeLeft: this.timeLeft,
    };
    this.onEvent(event);
    return event;
  }

  /** The phone has begun to rise; this opens the timing window visually. */
  lift(slot = this.active?.slot) {
    if (!this.heldBall || slot !== this.active?.slot) return null;
    if (this.phase === 'held') this.phase = 'lifting';
    const event = { type: 'lift', slot: this.active.slot, station: this.stationData, phase: this.phase };
    this.onEvent(event);
    return event;
  }

  /** Whether the active shooter is On Fire (widened release window). */
  get onFire() {
    return Boolean(this.active?.onFire);
  }

  /**
   * Flick the wrist. A release is only legal while a ball is held and while
   * the clock is still running; an in-flight ball may settle after zero.
   *
   * `arc`, `power` and `aim` are the release errors from the motion reader
   * (0 is ideal). `timing` is the older one-axis alias for power.
   */
  release(slot = this.active?.slot, {
    arc = 0, power = null, aim = null, timing = 0, aimX = 0, assist = ASSISTS.Normal,
  } = {}) {
    // READY → HELD → LIFTING → RELEASED. A ball gathered but never raised
    // cannot be flicked away; the lift is the fresh gesture that arms it.
    if (!this.heldBall || this.phase !== 'lifting') return null;
    if (slot !== this.active?.slot) return null;
    if (this.state !== 'running' && this.state !== 'practice') return null;
    if (this.state === 'running' && this.timeLeft <= 0) return null;
    if (this.state === 'practice' && this.practiceLeft <= 0) return null;

    const station = this.stationData;
    const stationIndex = this.station;
    const ball = this.heldBall;
    const practice = this.state === 'practice';
    const fire = !practice && this.onFire;
    const shot = solveShot({
      station,
      arc,
      power,
      aim,
      aimX,
      assist,
      timing,
      fire,
      rng: this.rng,
    });
    const id = this.nextShotId++;
    const value = practice ? 0 : ball.value;
    const points = !practice && shot.made ? value : 0;
    const timingLabel = shot.timingLabel;
    const pending = {
      id, practice, made: shot.made, value, points,
      station: station.id, stationIndex,
      slot: this.active.slot,
      swish: shot.swish,
      splash: Boolean(shot.splash),
      ballId: ball.id,
      timingLabel,
      kind: shot.kind,
      grade: shot.grade,
      perfect: shot.perfect,
      at: this.timeLeft,
    };
    this.pending.push(pending);
    this.lastShot = { ...shot, id, ball, ballType: ball.id, value, points, practice, timingLabel };
    this.heldBall = null;
    // The next ball is available as soon as the release resolves. The timing
    // verdict and the flying ball carry the feedback; a RELEASED phase here
    // only told the player to wait while the rack was already available.
    this.phase = 'ready';
    this.phaseUntil = 0;

    if (practice) {
      this.practiceLeft = Math.max(0, this.practiceLeft - 1);
    } else {
      // Attempts count at release. Makes, points and streaks wait for settle,
      // so a ball can be in the air while the next rack is being gathered and
      // the scoreboard never spoils the flight.
      const player = this.active;
      const stat = player.stations[stationIndex];
      if (shot.perfect) player.perfects += 1;
      player.attempts += 1;
      stat.attempts += 1;
      this.totalAttempts += 1;
      this.shotsThisRound += 1;
      this.shotsAtStation += 1;
      const p = this.pacing;
      p.releaseCount += 1;
      p.releaseAt = this.clock;
      p.lastReleaseAt = this.clock;
      // READY is immediate; record the measured hand-off rather than a literal.
      p.readyAt = this.clock;
      p.releaseToReadyTotal += Math.max(0, p.readyAt - p.releaseAt);
      p.releaseToReadyCount += 1;
      p.gestureAt = null;
      p.stationGestureAt = null;
      // A rack is finished when its fifth ball is released. Move the avatar at
      // once: the old ball keeps flying while the next rack is already underfoot.
      if (this.shotsAtStation >= this.stationTotal) this.advanceStation();
    }

    const event = {
      type: 'shot',
      id,
      slot: this.active.slot,
      player: this.active.name,
      shot,
      ball,
      ballType: ball.id,
      value,
      points,
      timing: shot.timing,
      timingLabel,
      clean: shot.clean,
      grade: shot.grade,
      gradeLabel: shot.gradeLabel,
      perfect: shot.perfect,
      hint: shot.hint,
      fire,
      practice,
      station,
      stationIndex,
      stationLabel: station.label,
      ballNumber: this.shotsThisRound || this.practiceShots - this.practiceLeft,
      shotsThisRound: this.shotsThisRound,
      maxShots: this.maxShots,
      timeLeft: this.timeLeft,
      pending: this.pending.length,
    };
    this.onEvent(event);
    if (practice && this.practiceLeft <= 0) this.beginContest();
    return event;
  }

  advanceStation() {
    this.station = (this.station + 1) % STATIONS.length;
    this.shotsAtStation = 0;
    this.phase = 'ready';
    if (this.active?.stations?.[this.station]) this.active.stations[this.station].reached = true;
    if (this.state === 'running') {
      this.pacing.stationMoves += 1;
      this.pacing.stationAt = this.clock;
      this.pacing.stationGestureAt = null;
      this.pacing.stationIndex = this.station;
    }
    const event = {
      type: 'station',
      station: this.stationData,
      stationIndex: this.station,
      active: this.active,
      timeLeft: this.timeLeft,
      moneyRack: this.moneyRack,
    };
    this.onEvent(event);
    return event;
  }

  /**
   * One released ball has landed. This is where its make is credited, which
   * means a buzzer-beater released before zero can still add points after it.
   */
  settle(id = null) {
    let entry;
    if (id === null || id === undefined) entry = this.pending.shift();
    else {
      const i = this.pending.findIndex((p) => p.id === id);
      if (i < 0) return null;
      entry = this.pending.splice(i, 1)[0];
    }
    if (!entry) return null;
    const owner = this.players.find((p) => p.slot === entry.slot) || this.active;
    const wasOnFire = Boolean(owner?.onFire);
    if (!entry.practice && entry.made) {
      const player = owner;
      const stat = player.stations[entry.stationIndex];
      player.makes += 1;
      player.score += entry.points;
      stat.makes += 1;
      stat.points += entry.points;
      this.totalMakes += 1;
      player.streak += 1;
      this.bestStreak = Math.max(this.bestStreak, player.streak);
      player.bestStreak = Math.max(player.bestStreak, player.streak);
      if (entry.swish) {
        player.swishes += 1;
        this.totalSwishes += 1;
      }
      if (entry.splash) player.splashMakes += 1;
      if (entry.ballId === 'money' || entry.ballId === 'stripe') player.moneyMakes += 1;
      // A ball released before the horn that drops after it.
      if (this.buzzer && entry.at > 0) {
        entry.buzzerBeater = true;
        player.buzzerBeaters += 1;
      }
      // Every ball of a five-ball rack in: a clean rack.
      const total = stationAttempts(STATIONS[entry.stationIndex]);
      if (total > 1 && stat.makes === total) entry.sweep = true;
      // Heat: swishes build it, a rim-in holds it, a miss puts it out.
      if (entry.swish) player.heat += 1;
      if (!player.onFire && player.heat >= HOOPS.fireAt) {
        player.onFire = true;
        player.fireCount += 1;
        entry.fireStarted = true;
      }
    } else if (!entry.practice) {
      const player = owner;
      player.streak = 0;
      player.heat = 0;
      if (player.onFire) {
        player.onFire = false;
        entry.fireEnded = true;
      }
    }
    entry.heat = owner?.heat ?? 0;
    entry.callouts = calloutsFor(entry, {
      heat: entry.heat,
      fireStarted: Boolean(entry.fireStarted),
      fireEnded: Boolean(entry.fireEnded) && wasOnFire,
    });
    this.onEvent({ type: 'settle', entry, slot: entry.slot, heat: entry.heat, onFire: Boolean(owner?.onFire) });
    if (entry.practice && this.state === 'practice' && this.practiceLeft <= 0) this.beginContest();
    if (this.state === 'running' && this.pending.length === 0 && (this.timeLeft <= 0 || this.shotsThisRound >= this.maxShots)) {
      this.finishRound();
    }
    return entry;
  }

  update(dt) {
    if (this.ended || this.state === 'practice') return;
    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdownLeft);
      this.countdownLeft = Math.max(0, this.countdownLeft - dt);
      const now = Math.ceil(this.countdownLeft);
      if (this.countdownLeft <= 0) {
        this.state = 'running';
        this.onEvent({ type: 'go', active: this.active, timeLeft: this.timeLeft });
      } else if (now !== before) {
        this.onEvent({ type: 'countdown', count: now, active: this.active });
      }
      return;
    }
    if (this.state !== 'running') return;
    this.clock += dt;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.timeLeft <= 0) {
      if (!this.buzzer) {
        this.buzzer = true;
        this.onEvent({ type: 'buzzer', timeLeft: 0, pending: this.pending.length });
      }
      if (this.heldBall) {
        this.heldBall = null;
        this.phase = 'ready';
        this.onEvent({ type: 'held-expired', timeLeft: 0 });
      }
      if (!this.pending.length) this.finishRound();
    } else if (this.shotsThisRound >= this.maxShots && !this.pending.length) {
      this.finishRound();
    }
  }

  finishRound() {
    if (this.state === 'over' || this.ended) return;
    if (this.turn + 1 < this.players.length) {
      this.turn += 1;
      this.beginRound({ practice: this.wantPractice });
      this.onEvent({
        type: 'round',
        round: this.turn,
        active: this.active,
        timeLeft: this.timeLeft,
      });
      return;
    }
    this.finish();
  }

  /** Full reset for a rematch; every rack comes back full. */
  rematch() {
    this.turn = 0;
    this.ended = false;
    this.state = 'ready';
    this.phase = 'ready';
    this.station = 0;
    this.shotsAtStation = 0;
    this.shotsThisRound = 0;
    this.takenAtStation = STATIONS.map(() => 0);
    this.pending = [];
    this.nextShotId = 1;
    this.heldBall = null;
    this.practiceLeft = 0;
    this.timeLeft = this.duration;
    this.clock = 0;
    this.buzzer = false;
    this.countdownLeft = 0;
    this.pacing = this.newPacing();
    this.totalAttempts = 0;
    this.totalMakes = 0;
    this.totalSwishes = 0;
    this.bestStreak = 0;
    for (const p of this.players) {
      Object.assign(p, {
        score: 0, makes: 0, attempts: 0, swishes: 0, splashMakes: 0, moneyMakes: 0, streak: 0, bestStreak: 0,
        perfects: 0, heat: 0, onFire: false, fireCount: 0, buzzerBeaters: 0,
      });
      p.stations = STATIONS.map((s) => ({
        id: s.id, label: s.label, short: s.short, kind: s.kind,
        attempts: 0, makes: 0, points: 0, reached: false,
      }));
    }
    return this;
  }

  finish() {
    if (this.ended) return null;
    this.ended = true;
    this.state = 'over';
    const sorted = [...this.players].sort((a, b) => b.score - a.score);
    const winner = sorted.length > 1 && sorted[0].score !== sorted[1].score
      ? this.players.indexOf(sorted[0])
      : 0;
    const endReason = this.timeLeft <= 0 ? 'time' : 'shots';
    const p = this.pacing;
    // The final flight can settle after the horn. The contest itself is the
    // 60-second clock, so report the capped round, not the extra wall time.
    const round = Math.min(this.duration, Math.max(0, this.clock - (p.roundStart || 0)));
    const roundTenths = Math.round(round * 10) / 10;
    this.pacing.roundEnd = round;
    const avgMs = (total, count) => (count ? Math.round((total / count) * 1000) : 0);
    const pacing = {
      round: roundTenths,
      releases: p.releaseCount,
      // READY is measured at the release hand-off; the old 0.28 s RELEASED
      // phase is gone, so this is a real 0 ms today, not a placeholder.
      releaseToReadyMs: avgMs(p.releaseToReadyTotal, p.releaseToReadyCount),
      releaseToReadySamples: p.releaseToReadyCount,
      releaseToGrabMs: avgMs(p.releaseToGrabTotal, p.releaseToGrabCount),
      releaseToGrabSamples: p.releaseToGrabCount,
      idleMs: avgMs(p.idleTotal, p.idleCount),
      idleSamples: p.idleCount,
      gestureToGrabMs: avgMs(p.gestureToGrabTotal, p.gestureToGrabCount),
      gestureSamples: p.gestureToGrabCount,
      stationMoves: p.stationMoves,
      stationTravelMs: avgMs(p.stationTravelTotal, p.stationTravelCount),
      stationTravelSamples: p.stationTravelCount,
      stationToGestureMs: avgMs(p.stationToGestureTotal, p.stationToGestureCount),
      stationToGestureSamples: p.stationToGestureCount,
      stationToGrabMs: avgMs(p.stationToGrabTotal, p.stationToGrabCount),
      stationToGrabSamples: p.stationToGrabCount,
    };
    const summary = {
      type: 'over',
      winner,
      tie: sorted.length > 1 && sorted[0].score === sorted[1].score,
      score: this.players.reduce((n, p) => n + p.score, 0),
      players: this.players.map((p) => ({ ...p, stations: p.stations.map((s) => ({ ...s })) })),
      makes: this.totalMakes,
      attempts: this.totalAttempts,
      swishes: this.totalSwishes,
      perfects: this.players.reduce((n, p) => n + p.perfects, 0),
      bestStreak: this.bestStreak,
      duration: roundTenths,
      timeLeft: Math.round(this.timeLeft * 10) / 10,
      accuracy: this.totalAttempts ? this.totalMakes / this.totalAttempts : 0,
      moneyRack: this.moneyRack,
      maxPoints: this.maxPoints,
      maxShots: this.maxShots,
      stations: this.players[0]?.stations || [],
      endReason,
      timeExpired: endReason === 'time',
      unusedAttempts: Math.max(0, this.maxShots * Math.max(1, this.players.length) - this.totalAttempts),
      pacing,
    };
    this.onEvent(summary);
    return summary;
  }

  rackView() {
    return STATIONS.map((station, index) => {
      const total = stationAttempts(station);
      const taken = this.takenAtStation[index] || 0;
      const list = ballsFor(station, this.moneyRack);
      return {
        station,
        index,
        total,
        taken,
        remaining: Math.max(0, total - taken),
        balls: list.slice(Math.min(taken, list.length)),
        money: station.kind === 'rack' && station.rack === this.moneyRack,
      };
    });
  }

  hud() {
    const practice = this.state === 'practice';
    const countdown = this.state === 'countdown';
    const ball = this.heldBall;
    return {
      game: 'hoops',
      big: this.players.length > 1
        ? this.players.map((p, i) => `P${i + 1} ${p.score}`).join(' · ')
        : String(this.active?.score ?? 0),
      small: practice
        ? `PRACTICE · ${Math.max(0, this.practiceLeft)} SHOTS LEFT`
        : countdown ? `GET SET · ${Math.ceil(this.countdownLeft)}`
          : `${Math.ceil(this.timeLeft)}s · ${this.stationData.label}`,
      detail: practice || countdown
        ? 'RAISE & FLICK'
        : `${this.shotsLeft}/${this.maxShots} balls · ${this.active?.makes ?? 0}/${this.active?.attempts ?? 0} makes${ball ? ` · ${ball.label} HELD` : ''}`,
      progress: practice ? 1 : this.timeLeft / this.duration,
      turn: this.active?.slot ?? 0,
      players: this.players.length,
      ball: this.shotsThisRound,
      maxShots: this.maxShots,
      phase: this.phase,
      practice,
      practiceLeft: this.practiceLeft,
      station: this.station,
      stationLabel: this.stationData.label,
      stationIndex: this.station,
      moneyRack: this.moneyRack,
      score: this.active?.score ?? 0,
      makes: this.active?.makes ?? 0,
      attempts: this.active?.attempts ?? 0,
      timeLeft: this.timeLeft,
      held: Boolean(ball),
      ballType: ball?.id || null,
      ballLabel: ball?.label || null,
      pending: this.pending.length,
      buzzer: this.buzzer,
      countdown: countdown ? Math.ceil(this.countdownLeft) : 0,
      onFire: this.onFire,
      heat: this.active?.heat ?? 0,
    };
  }
}
