/**
 * Paper League Golf — the nine-hole office course, as data.
 *
 * Every hole is a list of primitives in hole-local units (1 unit = 10 cm;
 * a paper golfer is ~0.8 tall, a desk top ~7.5 up). A primitive that collides
 * is rendered from exactly the same numbers, so what you see is what the ball
 * hits. Props are decoration only (no collision) unless they also emit a prim.
 *
 * The screen, the physics world and the tests all build from `buildHole()`.
 */

const R = 0.08; // ball radius (mirrors PHYS.ballRadius)

/* ── primitive kit ───────────────────────────────────────────────────────── */

function box(c, h, mat, o = {}) {
  return {
    prim: 'box', c, h, yaw: o.yaw || 0, pitch: o.pitch || 0, roll: o.roll || 0, mat,
    collide: o.collide !== false, surface: o.surface || 'carpet', fade: Boolean(o.fade), tag: o.tag || null,
    cast: o.cast !== false,
  };
}
function cyl(c, r, hy, mat, o = {}) {
  return { prim: 'cyl', c, r, hy, mat, collide: o.collide !== false, surface: o.surface || 'plastic', fade: Boolean(o.fade), tag: o.tag || null, cast: o.cast !== false };
}
function capsule(a, b, r, mat, o = {}) {
  return { prim: 'capsule', a, b, r, mat, collide: o.collide !== false, surface: o.surface || 'plastic', fade: Boolean(o.fade), tag: o.tag || null, cast: o.cast !== false };
}
function prop(name, at, o = {}) {
  return { prim: 'prop', name, at, yaw: o.yaw || 0, scale: o.scale || 1, params: o, collide: false };
}

function floor(x0, z0, x1, z1, { y = 0, surface = 'carpet', mat = 'carpet', thick = 1 } = {}) {
  return box([(x0 + x1) / 2, y - thick / 2, (z0 + z1) / 2], [Math.abs(x1 - x0) / 2, thick / 2, Math.abs(z1 - z0) / 2], mat, { surface, cast: false });
}

function wall(x0, z0, x1, z1, { h = 26, t = 0.6, y = 0, mat = 'wall', fade = true, surface = 'plastic', tag = 'wall' } = {}) {
  const dx = x1 - x0, dz = z1 - z0;
  const L = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dx, -dz);
  return box([(x0 + x1) / 2, y + h / 2, (z0 + z1) / 2], [t / 2, h / 2, L / 2 + t / 2], mat, { yaw, fade, surface, tag });
}

/** A walled room, with optional door gaps: gaps = { n:[x0,x1], s:[x0,x1], w:[z0,z1], e:[z0,z1] } (arrays of ranges). */
function room(x0, z0, x1, z1, o = {}) {
  const out = [];
  const gaps = o.gaps || {};
  const seg = (a0, a1, ranges, mk) => {
    const rs = (ranges || []).slice().sort((p, q) => p[0] - q[0]);
    let cur = a0;
    for (const [g0, g1] of rs) { if (g0 > cur) out.push(mk(cur, g0)); cur = Math.max(cur, g1); }
    if (cur < a1) out.push(mk(cur, a1));
  };
  // n = far end (min z), s = near end (max z)
  seg(Math.min(x0, x1), Math.max(x0, x1), gaps.n, (a, b) => wall(a, Math.min(z0, z1), b, Math.min(z0, z1), o));
  seg(Math.min(x0, x1), Math.max(x0, x1), gaps.s, (a, b) => wall(a, Math.max(z0, z1), b, Math.max(z0, z1), o));
  seg(Math.min(z0, z1), Math.max(z0, z1), gaps.w, (a, b) => wall(Math.min(x0, x1), a, Math.min(x0, x1), b, o));
  seg(Math.min(z0, z1), Math.max(z0, z1), gaps.e, (a, b) => wall(Math.max(x0, x1), a, Math.max(x0, x1), b, o));
  return out;
}

/**
 * A ramp whose top face runs exactly from A (x0,z0,y0) up/down to B (x1,z1,y1).
 * Ramps are solid wedges: the slab is at least as thick as the rise, so its
 * underside sits below the lower floor and no ball can roll in under it.
 */
function ramp([x0, z0, y0], [x1, z1, y1], w, { thick = 0.3, surface = 'paper', mat = 'sticky', extend = 0.4 } = {}) {
  const dx = x1 - x0, dz = z1 - z0;
  const L = Math.hypot(dx, dz);
  const rise = y1 - y0;
  const pitch = Math.atan2(rise, L);
  thick = Math.max(thick, Math.abs(rise) * Math.cos(pitch) + 0.06);
  const yaw = Math.atan2(-dx, -dz);
  const S = Math.hypot(L, rise) + extend;
  // shift the centre back by half the extension so the lower end tucks under the floor
  const ux = dx / L, uz = dz / L;
  const slopeLen = Math.hypot(L, rise);
  const back = extend / 2;
  const mx = (x0 + x1) / 2 - ux * back * (L / slopeLen);
  const mz = (z0 + z1) / 2 - uz * back * (L / slopeLen);
  const my = (y0 + y1) / 2 - back * (rise / slopeLen);
  // top-face normal: R·(0,1,0) with R = Ry(yaw)·Rx(pitch)
  const ny = Math.cos(pitch), nh = Math.sin(pitch);
  const nx = Math.sin(yaw) * nh, nz = Math.cos(yaw) * nh;
  const c = [mx - nx * thick / 2, my - ny * thick / 2, mz - nz * thick / 2];
  return box(c, [w / 2, thick / 2, S / 2], mat, { yaw, pitch, surface });
}

function desk({ x, z, w, d, h = 7.5, top = 0.35, leg = 0.45, inset = 0.4, mat = 'wood', legMat = 'metal', yaw = 0, extraLegs = [], fade = true }) {
  const out = [box([x, h - top / 2, z], [w / 2, top / 2, d / 2], mat, { surface: 'wood', fade, tag: 'desk', yaw })];
  const lx = w / 2 - inset - leg / 2, lz = d / 2 - inset - leg / 2;
  const legs = [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz], ...extraLegs];
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  for (const [px, pz] of legs) {
    const wx = x + px * cy + pz * sy, wz = z - px * sy + pz * cy;
    out.push(box([wx, (h - top) / 2, wz], [leg / 2, (h - top) / 2, leg / 2], legMat, { surface: 'metal', yaw }));
  }
  return out;
}

/** A four-legged meeting chair: the legs are the "columns" a paper golfer sees. */
function chair({ x, z, yaw = 0, seat = 4.4, size = 2.3, leg = 0.17, mat = 'fabric', legMat = 'chrome', back = true }) {
  const out = [];
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const at = (px, pz) => [x + px * cy + pz * sy, z - px * sy + pz * cy];
  const o = size / 2 - 0.2;
  for (const [px, pz] of [[-o, -o], [o, -o], [-o, o], [o, o]]) {
    const [wx, wz] = at(px, pz);
    out.push(cyl([wx, seat / 2, wz], leg, seat / 2, legMat, { surface: 'metal' }));
  }
  out.push(box([x, seat + 0.25, z], [size / 2, 0.25, size / 2], mat, { yaw, surface: 'felt', fade: true, tag: 'chair' }));
  if (back) {
    const [bx, bz] = at(0, size / 2 - 0.12);
    out.push(box([bx, seat + 2.4, bz], [size / 2, 1.9, 0.12], mat, { yaw, surface: 'felt', fade: true, tag: 'chair' }));
  }
  return out;
}

function mug({ x, z, r = 0.45, h = 0.95, y = 0, mat = 'mugRed', label = '' }) {
  return [
    cyl([x, y + h / 2, z], r, h / 2, mat, { surface: 'plastic', tag: 'mug' }),
    prop('mugDetail', [x, y, z], { r, h, mat, label }),
  ];
}

function stack({ x, z, w, d, h, y = 0, yaw = 0, mat = 'manila', surface = 'paper', fade = false }) {
  return box([x, y + h / 2, z], [w / 2, h / 2, d / 2], mat, { yaw, surface, fade, tag: 'stack' });
}

function cable([ax, az], [bx, bz], { r = 0.05, y = 0, mat = 'cable' } = {}) {
  return capsule([ax, y + r, az], [bx, y + r, bz], r, mat, { surface: 'plastic' });
}

/* ── holes ───────────────────────────────────────────────────────────────── */

export const PALETTE = {
  p1: { color: 0x3a6fd8, accent: 0xd8443a, name: 'Rulie', label: 'P1', pattern: 'ruled', accessory: 'tie' },
  p2: { color: 0x2f9d6a, accent: 0xf2b533, name: 'Gridley', label: 'P2', pattern: 'grid', accessory: 'visor' },
};

const HOLE_DEFS = [
  /* 1 ─ Reception Warm-Up ─────────────────────────────────────────────── */
  {
    id: 'reception', name: 'Reception Warm-Up', par: 3, floor: 1,
    blurb: 'Under the reception desk, up the folder ramp, into the cup.',
    teach: 'Aim, try a practice swing (P), then strike. Finish with the putter.',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -34.5, y: 0.36, r: 0.2 },
    bounds: [-14, -44, 14, 8],
    route: [[0, 0], [0, -18], [0, -26], [0, -34.5]],
    light: 'warm',
    build: () => [
      floor(-14, -44, 14, 8, { mat: 'carpetBlue' }),
      ...room(-14, -44, 14, 8, { mat: 'wallWarm' }),
      // The reception desk: a canopy with a modesty panel the ball rolls under.
      ...desk({ x: 0, z: -18, w: 22, d: 6.4, h: 11, top: 0.6, leg: 0.9, inset: 0.3, mat: 'woodLight', extraLegs: [[-3.8, -2.6], [3.8, -2.6], [-3.8, 2.6], [3.8, 2.6]] }),
      box([0, 7.3, -15.0], [11, 3.4, 0.2], 'woodLight', { surface: 'wood', fade: true, tag: 'panel' }),
      prop('sign', [0, 8.2, -14.75], { text: 'RECEPTION', sub: 'Please ring for golf', w: 9, h: 2 }),
      prop('deskBell', [3.5, 11, -18]), prop('monitor', [-4, 11, -19.5], { yaw: Math.PI }),
      prop('keyboard', [-4, 11, -17.6]), prop('paperStack', [6.5, 11, -18.5]),
      // Folder ramp and the manila green.
      ramp([0, -23.2, 0], [0, -27, 0.36], 12, { mat: 'sticky', surface: 'paper' }),
      stack({ x: 0, z: -33, w: 12, d: 12, h: 0.36, mat: 'manila', surface: 'paper' }),
      prop('folderTabs', [0, 0.36, -33], { w: 12, d: 12 }),
      // Lobby furniture, all well wide of the line.
      ...chair({ x: -10.5, z: -4, yaw: Math.PI / 2 }), ...chair({ x: -10.5, z: -7.2, yaw: Math.PI / 2 }),
      ...chair({ x: 10.5, z: -4, yaw: -Math.PI / 2 }),
      cyl([11.5, 2.2, 4.5], 1.1, 2.2, 'plastic', { surface: 'plastic', tag: 'cooler' }), prop('cooler', [11.5, 4.4, 4.5]),
      prop('plant', [-12, 0, 5.5], { scale: 2.6 }), prop('plant', [12, 0, -41], { scale: 3 }), prop('plant', [-12, 0, -41], { scale: 2.4 }),
      prop('poster', [-13.65, 9, -26], { yaw: Math.PI / 2, text: 'PAPER LEAGUE & CO.', sub: 'Est. this morning', w: 10, h: 4 }),
      prop('clock', [13.65, 15, -14], { yaw: -Math.PI / 2 }),
      prop('stickyRamp', [0, 0, -25]),
    ],
  },

  /* 2 ─ Cubicle Dogleg ─────────────────────────────────────────────────── */
  {
    id: 'cubicles', name: 'Cubicle Dogleg', par: 4, floor: 1,
    blurb: 'Round the corner on carpet, or thread the desk legs and hop the cable channel.',
    tee: [0, 0],
    goal: { type: 'cup', x: 25, z: -35, y: 0, r: 0.2 },
    bounds: [-6, -42, 34, 4],
    route: [[0, 0], [0, -20], [0, -35], [13, -35], [25, -35]],
    light: 'cool',
    build: () => [
      floor(-6, -42, 34, 4, { mat: 'carpetGrey' }),
      wall(-6, 4, 6, 4, { mat: 'wallCool' }), wall(-6, -42, -6, 4, { mat: 'wallCool' }),
      wall(-6, -42, 34, -42, { mat: 'wallCool' }), wall(34, -42, 34, -28.5, { mat: 'wallCool' }),
      // The cubicle on the inside of the dogleg: felt partitions with two openings.
      wall(5.5, 0, 5.5, -6, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      wall(5.5, -11, 5.5, -29, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      wall(5.5, 0, 23.5, 0, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      wall(5.5, -29, 17.5, -29, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      wall(23, -29, 34, -29, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      wall(23.5, 0, 23.5, -29, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      wall(6, 4, 6, 0, { h: 14, t: 0.5, mat: 'felt', surface: 'felt', tag: 'partition' }),
      // Desk inside the cubicle: its legs make the furniture gap.
      ...desk({ x: 14, z: -17, w: 14, d: 10, h: 7.4, mat: 'woodLight', extraLegs: [[0, -4.35], [0, 4.35]] }),
      prop('monitor', [12, 7.4, -20.5]), prop('monitor', [16.4, 7.4, -20.5]), prop('keyboard', [14, 7.4, -17.5]),
      prop('mugDecor', [18.6, 7.4, -15]), prop('paperStack', [9, 7.4, -14]),
      // A cable channel (a low rubber protector) across the shortcut, plus loose cables.
      ramp([14, -15.3, 0], [14, -15.9, 0.14], 16.6, { mat: 'rubber', surface: 'plastic', thick: 0.2, extend: 0.2 }),
      ramp([14, -16.5, 0], [14, -15.9, 0.14], 16.6, { mat: 'rubber', surface: 'plastic', thick: 0.2, extend: 0.2 }),
      cable([-5.6, -14], [-1.5, -24], { r: 0.045 }), cable([8, -33], [12, -41.5], { r: 0.045, mat: 'cableBlue' }),
      ...chair({ x: 10, z: -25, yaw: 0.3, mat: 'fabricBlue' }),
      prop('sticky', [5.2, 9, -18], { yaw: Math.PI / 2, color: 'yellow' }), prop('sticky', [5.2, 10, -21], { yaw: Math.PI / 2, color: 'pink' }),
      prop('sign', [33.65, 9, -35], { yaw: -Math.PI / 2, text: 'ACCOUNTS', sub: 'Dogleg right', w: 8, h: 2.2 }),
      prop('plant', [-4.5, 0, 2.5], { scale: 2.3 }), prop('plant', [32.5, 0, -40.5], { scale: 2.6 }),
      prop('arrowFloor', [0, 0, -30], { yaw: -Math.PI / 2 }),
    ],
  },

  /* 3 ─ Breakroom Spill ───────────────────────────────────────────────── */
  {
    id: 'breakroom', name: 'Breakroom Spill', par: 4, floor: 1,
    blurb: 'Skirt the coffee spill, chip onto the napkin stack or take the folded-paper ramp.',
    tee: [0, 0],
    goal: { type: 'cup', x: 1.5, z: -41.5, y: 0.45, r: 0.2 },
    bounds: [-12, -50, 12, 4],
    route: [[0, 0], [5, -14], [7, -28], [6, -38], [1.5, -41.5]],
    light: 'warm',
    hazards: [{ id: 'spill', label: 'Coffee spill', shape: 'circles', top: 0, circles: [[-6, -27, 3.4], [-3, -21.5, 3.0], [-0.6, -17.5, 2.3], [-4.6, -32, 2.2]] }],
    build: () => [
      floor(-12, -50, 12, 4, { mat: 'tileCheck', surface: 'tile' }),
      ...room(-12, -50, 12, 4, { mat: 'wallMint' }),
      // The napkin-stack green with a vertical lip, and a folded-paper ramp on the right.
      stack({ x: 2, z: -43, w: 14, d: 14, h: 0.45, mat: 'napkin', surface: 'felt' }), // back edge meets the wall: no slot behind the green
      ramp([7.25, -29.8, 0], [7.25, -36, 0.45], 3.5, { mat: 'foldedPaper', surface: 'paper' }),
      prop('folds', [7.25, 0, -33], { w: 3.5, l: 6.2 }),
      // A huge mug, its spill, and a cork coaster.
      ...mug({ x: -8, z: -31, r: 1.4, h: 2.6, mat: 'mugRed', label: "WORLD'S OKAYEST" }),
      prop('spill', [0, 0.004, 0], { circles: [[-6, -27, 3.4], [-3, -21.5, 3.0], [-0.6, -17.5, 2.3], [-4.6, -32, 2.2]] }),
      cyl([4.5, 0.03, -11], 1.1, 0.03, 'cork', { surface: 'cork', tag: 'coaster' }),
      // Breakroom furniture.
      box([-10.6, 4.5, -2], [1.4, 4.5, 5.6], 'counter', { surface: 'plastic', fade: true, tag: 'counter' }),
      prop('coffeeMachine', [-10.6, 9, -3.5]), prop('donuts', [-10.6, 9, 0.5]),
      box([10.6, 9, -46.5], [1.4, 9, 2.4], 'fridge', { surface: 'metal', fade: true, tag: 'fridge' }),
      ...desk({ x: 8.5, z: -9, w: 5, d: 5, h: 7.4, mat: 'woodLight', legMat: 'chrome' }),
      prop('poster', [-11.65, 10, -38], { yaw: Math.PI / 2, text: 'CLEAN UP', sub: 'your own spills', w: 7, h: 3 }),
      prop('plant', [10.5, 0, 2.5], { scale: 2.2 }),
    ],
  },

  /* 4 ─ Going Up ───────────────────────────────────────────────────────── */
  {
    id: 'going-up', name: 'Going Up', par: 3, floor: 1,
    blurb: 'Putt or chip over the beveled threshold onto the paper target inside the elevator.',
    tee: [0, 0],
    goal: { type: 'zone', c: [0, 0.3, -40], h: [1.8, 0.2, 1.8], captureSpeed: 1.0, label: 'Elevator target' },
    bounds: [-8, -48, 8, 4],
    route: [[0, 0], [0, -20], [0, -30], [0, -40]],
    cutscene: 'elevator',
    elevator: { at: [0, -31], floorY: 0.22, doorHalf: 4, depth: 14.2, width: 14 },
    light: 'cool',
    build: () => [
      floor(-6, -31, 6, 4, { mat: 'carpetGrey' }),
      wall(-6, 4, 6, 4, { mat: 'wallCool' }), wall(-6, -31, -6, 4, { mat: 'wallCool' }), wall(6, -31, 6, 4, { mat: 'wallCool' }),
      // Elevator lobby wall with the open doors.
      wall(-8, -31, -4, -31, { t: 0.8, mat: 'steelWall', surface: 'metal', fade: false, tag: 'elevatorFrame' }),
      wall(4, -31, 8, -31, { t: 0.8, mat: 'steelWall', surface: 'metal', fade: false, tag: 'elevatorFrame' }),
      box([0, 24, -31], [4, 2, 0.4], 'steelWall', { surface: 'metal', tag: 'elevatorFrame' }),
      // Beveled metal threshold and the cabin.
      ramp([0, -30.0, 0], [0, -31.8, 0.22], 8, { mat: 'chrome', surface: 'metal', thick: 0.3 }),
      floor(-7, -46, 7, -31.8, { y: 0.22, mat: 'cabinFloor', surface: 'plastic', thick: 1.2 }),
      wall(-7, -31.8, -7, -46, { h: 24, mat: 'cabinWall', surface: 'metal', tag: 'cabin' }),
      wall(7, -31.8, 7, -46, { h: 24, mat: 'cabinWall', surface: 'metal', tag: 'cabin' }),
      wall(-7, -46, 7, -46, { h: 24, mat: 'cabinWall', surface: 'metal', tag: 'cabin' }),
      prop('elevatorCabin', [0, 0.22, -38.9], { w: 14, d: 14.2, floorNumber: 1 }),
      prop('elevatorDoors', [0, 0, -31], { half: 4, open: 1 }),
      prop('target', [0, 0.226, -40], { r: 1.8 }),
      prop('elevatorPanel', [5.2, 9, -30.55], { up: true }),
      prop('floorDisplay', [0, 21.2, -30.5], { text: '1 ▲' }),
      cyl([-4.6, 2.2, -4], 1.1, 2.2, 'plastic', { surface: 'plastic', tag: 'cooler' }), prop('cooler', [-4.6, 4.4, -4]),
      prop('poster', [5.65, 10, -14], { yaw: -Math.PI / 2, text: 'GOING UP?', sub: 'Mind the threshold', w: 7, h: 3 }),
      prop('plant', [4.6, 0, 2.6], { scale: 2 }),
    ],
  },

  /* 5 ─ Copy Room Carry ───────────────────────────────────────────────── */
  {
    id: 'copy-room', name: 'Copy Room Carry', par: 4, floor: 2,
    blurb: 'Carry the ream wall and the recycling trough, or walk the folded-sheet bridge.',
    tee: [0, 0],
    goal: { type: 'cup', x: -2, z: -55, y: 0, r: 0.2 },
    bounds: [-10, -64, 10, 18],
    route: [[0, 0], [5, -8], [5, -16], [3, -30], [-2, -55]],
    arrival: 'elevator',
    elevator: { at: [0, 3.5], floorY: 0.22, doorHalf: 4, depth: 14.2, width: 14, facing: -1 },
    light: 'warm',
    hazards: [{ id: 'trough', label: 'Recycling trough', shape: 'box', c: [0, -1.0, -16], h: [10, 0.35, 4] }],
    build: () => [
      floor(-10, -12, 10, 3.5, { mat: 'carpetWarm', thick: 1.6 }),
      floor(-10, -64, 10, -20, { mat: 'carpetWarm', thick: 1.6 }),
      floor(-10, -20, 10, -12, { y: -1.2, mat: 'shred', surface: 'paper', thick: 0.4 }),
      wall(-10, -64, -10, 3.5, { mat: 'wallWarm' }), wall(10, -64, 10, 3.5, { mat: 'wallWarm' }),
      wall(-10, -64, 10, -64, { mat: 'wallWarm' }),
      wall(-10, 3.5, -4, 3.5, { mat: 'steelWall', surface: 'metal', tag: 'elevatorFrame' }), wall(4, 3.5, 10, 3.5, { mat: 'steelWall', surface: 'metal', tag: 'elevatorFrame' }),
      box([0, 1.6, 3.5], [4, 1.6, 0.3], 'steelDoor', { surface: 'metal', tag: 'elevatorDoorClosed' }),
      prop('elevatorCabin', [0, 0.22, 10.6], { w: 14, d: 14.2, floorNumber: 2, behind: true }),
      prop('elevatorDoors', [0, 0, 3.5], { half: 4, open: 0, facing: -1, id: 'arrivalDoors' }),
      prop('floorDisplay', [0, 21.2, 3.1], { text: '2', yaw: Math.PI }),
      // The ream wall that makes the carry, and the trough behind it.
      stack({ x: -3.3, z: -11.3, w: 13.4, d: 1.3, h: 0.5, mat: 'ream', surface: 'paper' }),
      prop('reams', [-3.3, 0, -11.3], { w: 13.4, d: 1.3, h: 0.5 }),
      stack({ x: 8.3, z: -11.3, w: 3.4, d: 1.3, h: 0.5, mat: 'ream', surface: 'paper' }),
      prop('reams', [8.3, 0, -11.3], { w: 3.4, d: 1.3, h: 0.5 }),
      prop('shredFill', [0, -1.2, -16], { w: 20, d: 8 }),
      // The folded-sheet bridge with little folded lips.
      box([5, -0.02, -16], [1.5, 0.02, 4.4], 'paperWhite', { surface: 'paper', tag: 'bridge' }),
      box([3.45, 0.05, -16], [0.05, 0.07, 4.0], 'paperWhite', { surface: 'paper', tag: 'bridge' }),
      box([6.55, 0.05, -16], [0.05, 0.07, 4.0], 'paperWhite', { surface: 'paper', tag: 'bridge' }),
      // The copier: comedy, not an obstacle on the line.
      box([-7.2, 4.6, -3], [2.6, 4.6, 2.4], 'copier', { surface: 'plastic', fade: true, tag: 'copier' }),
      prop('copier', [-7.2, 9.2, -3]),
      stack({ x: 7.6, z: -30, w: 3.2, d: 3.2, h: 1.5, mat: 'cardboard', surface: 'paper' }),
      stack({ x: -7.4, z: -36, w: 3.6, d: 3, h: 1.0, mat: 'cardboard', surface: 'paper' }),
      prop('shelf', [9.6, 0, -50], { yaw: -Math.PI / 2 }),
      stack({ x: 4, z: -44, w: 2.6, d: 2.6, h: 1.2, mat: 'cardboard', surface: 'paper' }),
      prop('poster', [-9.65, 10, -24], { yaw: Math.PI / 2, text: 'PC LOAD LETTER', sub: '?!', w: 7, h: 3 }),
      prop('plant', [-8.5, 0, -62], { scale: 2.4 }),
    ],
  },

  /* 6 ─ Filing Cabinet Canyon ─────────────────────────────────────────── */
  {
    id: 'filing', name: 'Filing Cabinet Canyon', par: 5, floor: 2,
    blurb: 'Climb the open drawers tier by tier. Missed ramps roll back to the level below.',
    tee: [0, 0],
    goal: { type: 'cup', x: -3, z: -96, y: 2.0, r: 0.2 },
    bounds: [-10, -106, 10, 4],
    route: [[0, 0], [-5.5, -18], [-5.5, -30], [0, -40], [5.5, -52], [3, -70], [-3, -96]],
    light: 'cool',
    build: () => [
      floor(-10, -24, 10, 4, { mat: 'carpetGrey' }),
      // Tier 1: an open drawer, 10 cm up, reached by a folder ramp on the left.
      ramp([-5.5, -19.8, 0], [-5.5, -24, 1.0], 7.4, { mat: 'manila', surface: 'paper' }),
      box([0, 0.5, -36], [10, 0.5, 12], 'drawer', { surface: 'paper', tag: 'tier' }),
      // Tier 2: 20 cm up, ramp on the right.
      ramp([5.5, -43.8, 1.0], [5.5, -48, 2.0], 7.4, { mat: 'manila', surface: 'paper' }),
      box([0, 1.0, -77], [10, 1.0, 29], 'drawer', { surface: 'paper', tag: 'tier' }),
      prop('drawerFronts', [0, 0, -24], { w: 20, h: 1.0 }), prop('drawerFronts', [0, 1.0, -48], { w: 20, h: 1.0 }),
      // The canyon walls: towering cabinets.
      box([-11.5, 13, -51], [1.5, 13, 55], 'cabinet', { surface: 'metal', fade: true, tag: 'cabinet' }),
      box([11.5, 13, -51], [1.5, 13, 55], 'cabinet', { surface: 'metal', fade: true, tag: 'cabinet' }),
      prop('cabinetFaces', [-10, 0, -51], { side: 1, length: 110 }), prop('cabinetFaces', [10, 0, -51], { side: -1, length: 110 }),
      wall(-10, 4, 10, 4, { mat: 'wallCool' }), wall(-10, -106, 10, -106, { mat: 'wallCool' }),
      // Folder stacks on each tier.
      stack({ x: 5, z: -10, w: 3, d: 2.2, h: 0.6, mat: 'folderBlue' }),
      stack({ x: 4.5, z: -33, w: 3.4, d: 2.4, h: 0.6, y: 1.0, mat: 'folderRed' }),
      stack({ x: -5, z: -58, w: 3.4, d: 2.4, h: 0.7, y: 2.0, mat: 'folderGreen' }),
      stack({ x: 5.5, z: -76, w: 2.4, d: 3.4, h: 0.5, y: 2.0, mat: 'folderBlue' }),
      stack({ x: -1, z: -86, w: 5, d: 1.6, h: 0.45, y: 2.0, mat: 'folderRed' }),
      prop('label', [-9.9, 6, -36], { yaw: Math.PI / 2, text: 'Q3 REPORTS' }),
      prop('label', [9.9, 7, -60], { yaw: -Math.PI / 2, text: 'DO NOT FILE' }),
    ],
  },

  /* 7 ─ Vent Draft ─────────────────────────────────────────────────────── */
  {
    id: 'vent', name: 'Vent Draft', par: 3, floor: 2,
    blurb: 'The vent pushes airborne shots right. Putts along the floor ignore it.',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -24, y: 0, r: 0.2 },
    bounds: [-8, -30, 8, 4],
    route: [[0, 0], [0, -12], [0, -24]],
    light: 'cool',
    drafts: [{ id: 'vent', c: [0, 4.3, -13], h: [8, 4, 5.5], force: [7, 0, 0], label: 'Vent draft →', strength: 7 }],
    build: () => [
      floor(-8, -30, 8, 4, { mat: 'carpetBlue' }),
      ...room(-8, -30, 8, 4, { mat: 'wallCool' }),
      prop('vent', [-7.65, 2.2, -13], { yaw: Math.PI / 2, w: 8, h: 3 }),
      prop('streamers', [-7.5, 2.2, -13], { count: 5, length: 3.2, dir: [1, 0, 0] }),
      prop('draftArrows', [0, 0.01, -13], { w: 16, d: 11, dir: [1, 0, 0] }),
      box([2.6, 0.45, -7], [0.7, 0.45, 2.1], 'stapler', { surface: 'metal', tag: 'stapler' }), prop('stapler', [2.6, 0, -7]),
      capsule([-3.2, 0.07, -18.5], [0.6, 0.07, -18.8], 0.07, 'pen', { surface: 'plastic' }), prop('penCap', [0.6, 0.07, -18.8]),
      prop('sign', [7.65, 9, -20], { yaw: -Math.PI / 2, text: 'HVAC', sub: 'Draft ahead', w: 6, h: 2.2 }),
      prop('plant', [6.4, 0, 2.4], { scale: 2 }),
    ],
  },

  /* 8 ─ Boardroom Negotiations ────────────────────────────────────────── */
  {
    id: 'boardroom', name: 'Boardroom Negotiations', par: 5, floor: 2,
    blurb: 'Safe lane past the chairs on the right, or negotiate the shortcut under the table.',
    tee: [8, 0],
    goal: { type: 'cup', x: -3, z: -92, y: 0, r: 0.2 },
    bounds: [-16, -102, 16, 4],
    route: [[8, 0], [12.5, -14], [12.5, -45], [12.5, -74], [4, -88], [-3, -92]],
    light: 'boardroom',
    build: () => {
      const out = [
        floor(-16, -102, 16, 4, { mat: 'carpetDark' }),
        ...room(-16, -102, 16, 4, { mat: 'wallBoard' }),
        ...desk({ x: 0, z: -43, w: 11, d: 62, h: 7.3, top: 0.4, leg: 0.1, inset: 0, mat: 'woodDark', fade: true }).slice(0, 1),
        box([0, 3.45, -22], [2.5, 3.45, 1.2], 'woodDark', { surface: 'wood', tag: 'pedestal' }),
        box([0, 3.45, -43], [2.5, 3.45, 1.2], 'woodDark', { surface: 'wood', tag: 'pedestal' }),
        box([0, 3.45, -64], [2.5, 3.45, 1.2], 'woodDark', { surface: 'wood', tag: 'pedestal' }),
        prop('tableDressing', [0, 7.3, -43], { length: 62 }),
        prop('whiteboard', [0, 10, -101.65], { text: 'Q4 STRATEGY', sub: 'sink more putts', w: 14, h: 6 }),
        prop('papers', [12.5, 0.005, -30], { count: 4, spread: 4 }),
        prop('papers', [3, 0.005, -84], { count: 3, spread: 3 }),
        prop('plant', [14, 0, 2], { scale: 2.8 }), prop('plant', [-14, 0, -100], { scale: 2.8 }),
        prop('window', [15.65, 12, -50], { yaw: -Math.PI / 2, w: 40, h: 10 }),
      ];
      for (const z of [-16, -24, -32, -40, -48, -56, -64, -72]) {
        out.push(...chair({ x: -7.7, z, yaw: -Math.PI / 2, mat: 'leather', seat: 4.6, size: 2.4 }));
        out.push(...chair({ x: 7.7, z, yaw: Math.PI / 2, mat: 'leather', seat: 4.6, size: 2.4 }));
      }
      out.push(...chair({ x: 0, z: -76.5, yaw: Math.PI, mat: 'leather', seat: 5, size: 2.8 }));
      return out;
    },
  },

  /* 9 ─ Executive Sign-Off ────────────────────────────────────────────── */
  {
    id: 'executive', name: 'Executive Sign-Off', par: 5, floor: 2,
    blurb: 'A long approach over the rug, a chip onto the book step, a final putt into the inbox.',
    tee: [0, 0],
    goal: { type: 'zone', c: [0, 0.72, -95], h: [1.45, 0.14, 1.35], captureSpeed: 3.0, label: 'Executive inbox' },
    bounds: [-14, -106, 14, 4],
    route: [[0, 0], [0, -36], [-8.25, -68], [-8.25, -80], [-3, -88], [0, -92]],
    light: 'executive',
    build: () => [
      floor(-14, -106, 14, 4, { mat: 'hardwood', surface: 'wood' }),
      ...room(-14, -106, 14, 4, { mat: 'wallExec' }),
      box([0, 0.02, -40], [9, 0.02, 20], 'rug', { surface: 'rug', cast: false, tag: 'rug' }),
      // Book step and its sticky-note side ramp.
      // The step runs back to the wall, so an overshoot stays on it instead of dropping into a slot behind.
      box([0, 0.3, -92], [10, 0.3, 14], 'blotter', { surface: 'felt', tag: 'step' }),
      prop('bookSpines', [0, 0, -78], { w: 20, h: 0.6 }),
      ramp([-8.25, -72, 0], [-8.25, -78, 0.6], 3.5, { mat: 'sticky', surface: 'paper' }),
      // The paper-lined inbox: low walls, a beveled lip ramp on the front.
      box([0, 0.62, -95], [1.62, 0.02, 1.52], 'inbox', { surface: 'paper', tag: 'inbox' }),
      box([0, 0.71, -96.48], [1.62, 0.11, 0.06], 'inbox', { surface: 'plastic', tag: 'inbox' }),
      box([-1.56, 0.71, -95], [0.06, 0.11, 1.52], 'inbox', { surface: 'plastic', tag: 'inbox' }),
      box([1.56, 0.71, -95], [0.06, 0.11, 1.52], 'inbox', { surface: 'plastic', tag: 'inbox' }),
      ramp([0, -92.2, 0.6], [0, -93.5, 0.82], 3.24, { mat: 'inbox', surface: 'plastic', thick: 0.12, extend: 0.3 }),
      prop('inboxLabel', [0, 0.6, -95], { text: 'IN' }),
      // The executive desk, chair, shelf and globe — off to the side of play.
      ...desk({ x: -9.5, z: -44, w: 8, d: 11, h: 8, mat: 'woodDark', legMat: 'woodDark', leg: 0.9 }),
      prop('monitor', [-9.5, 8, -46]), prop('deskLamp', [-11.5, 8, -40]), prop('nameplate', [-7, 8, -44], { text: 'THE BOSS' }),
      ...chair({ x: -12.4, z: -44, yaw: -Math.PI / 2, mat: 'leather', seat: 5, size: 2.8 }),
      box([12.8, 10, -52], [1.2, 10, 8], 'woodDark', { surface: 'wood', fade: true, tag: 'shelf' }), prop('bookshelf', [11.6, 0, -52]),
      cyl([10, 1.6, -14], 0.25, 1.6, 'brass', { surface: 'metal', tag: 'globe' }), prop('globe', [10, 3.2, -14]),
      prop('plant', [-12, 0, 2], { scale: 3 }), prop('plant', [12, 0, -104], { scale: 3 }),
      prop('window', [-13.65, 12, -80], { yaw: Math.PI / 2, w: 24, h: 10 }),
      prop('confetti', [0, 0.6, -95]),
    ],
  },
];

/* ── layout: holes sit side by side so each transition glides to the next ─ */

function layoutOrigins(defs) {
  const origins = [];
  let x = { 1: 0, 2: 0 };
  for (const d of defs) {
    const fl = d.floor;
    const ox = x[fl] - d.bounds[0];
    const oz = fl === 1 ? 0 : -600;
    origins.push([ox, oz]);
    x[fl] = ox + d.bounds[2] + 10;
  }
  return origins;
}

const ORIGINS = layoutOrigins(HOLE_DEFS);

function shiftPrim(p, ox, oz) {
  const s = { ...p };
  if (p.prim === 'box' || p.prim === 'cyl') s.c = [p.c[0] + ox, p.c[1], p.c[2] + oz];
  else if (p.prim === 'capsule') { s.a = [p.a[0] + ox, p.a[1], p.a[2] + oz]; s.b = [p.b[0] + ox, p.b[1], p.b[2] + oz]; }
  else if (p.prim === 'prop') {
    s.at = [p.at[0] + ox, p.at[1], p.at[2] + oz];
    if (p.params?.circles) s.params = { ...p.params, circles: p.params.circles.map(([x, z, r]) => [x + ox, z + oz, r]) };
  }
  return s;
}

/** Everything a hole needs, in world units, ready for the renderer and the physics. */
export function buildHole(index) {
  const d = HOLE_DEFS[index];
  if (!d) throw new Error(`no hole ${index}`);
  const [ox, oz] = ORIGINS[index];
  const prims = d.build().map((p) => shiftPrim(p, ox, oz));
  const g = d.goal;
  const goal = g.type === 'cup'
    ? { ...g, x: g.x + ox, z: g.z + oz }
    : { ...g, c: [g.c[0] + ox, g.c[1], g.c[2] + oz] };
  const hazards = (d.hazards || []).map((h) => (h.shape === 'circles'
    ? { ...h, circles: h.circles.map(([x, z, r]) => [x + ox, z + oz, r]) }
    : { ...h, c: [h.c[0] + ox, h.c[1], h.c[2] + oz] }));
  const drafts = (d.drafts || []).map((f) => ({ ...f, c: [f.c[0] + ox, f.c[1], f.c[2] + oz] }));
  const goalPoint = g.type === 'cup' ? { x: goal.x, y: goal.y, z: goal.z } : { x: goal.c[0], y: goal.c[1] - goal.h[1], z: goal.c[2] };
  // Two tee spots side by side, square to the opening line.
  const route = d.route.map(([x, z]) => ({ x: x + ox, z: z + oz }));
  const t = { x: d.tee[0] + ox, z: d.tee[1] + oz };
  const toward = route[1] || goalPoint;
  const ang = Math.atan2(toward.x - t.x, -(toward.z - t.z));
  const rx = Math.cos(ang), rz = Math.sin(ang);
  const tees = [
    { x: t.x - rx * 0.7, z: t.z - rz * 0.7 },
    { x: t.x + rx * 0.7, z: t.z + rz * 0.7 },
  ];
  return {
    index,
    number: index + 1,
    id: d.id,
    name: d.name,
    par: d.par,
    floor: d.floor,
    blurb: d.blurb,
    teach: d.teach || null,
    light: d.light,
    cutscene: d.cutscene || null,
    arrival: d.arrival || null,
    elevator: d.elevator ? { ...d.elevator, at: [d.elevator.at[0] + ox, d.elevator.at[1] + oz] } : null,
    origin: [ox, oz],
    bounds: [d.bounds[0] + ox, d.bounds[1] + oz, d.bounds[2] + ox, d.bounds[3] + oz],
    prims,
    colliders: prims.filter((p) => p.collide).map((p) => {
      if (p.prim === 'box') return { type: 'box', c: p.c, h: p.h, yaw: p.yaw, pitch: p.pitch, roll: p.roll, surface: p.surface, tag: p.tag };
      if (p.prim === 'cyl') return { type: 'cyl', c: p.c, r: p.r, hy: p.hy, surface: p.surface, tag: p.tag };
      return { type: 'capsule', a: p.a, b: p.b, r: p.r, surface: p.surface, tag: p.tag };
    }),
    goal,
    goalPoint,
    hazards,
    drafts,
    route,
    tees,
    teeCentre: t,
    killY: -4,
  };
}

export const HOLE_COUNT = HOLE_DEFS.length;
export const COURSE = HOLE_DEFS.map((d, i) => ({ index: i, number: i + 1, id: d.id, name: d.name, par: d.par, floor: d.floor, cutscene: d.cutscene || null, blurb: d.blurb }));
export const COURSE_PAR = HOLE_DEFS.reduce((a, d) => a + d.par, 0);
export { R as BALL_RADIUS_UNITS };
