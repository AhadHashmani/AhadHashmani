import { LENGTHS, ROUND_LENGTH } from './golf-protocol.js';
/**
 * Paper League Golf — the eighteen-hole office course, as data.
 *
 * Every hole is a list of primitives in hole-local units (1 unit = 10 cm;
 * a paper golfer is ~0.8 tall, a desk top ~7.5 up). A primitive that collides
 * is rendered from exactly the same numbers, so what you see is what the ball
 * hits. Props are decoration only (no collision) unless they also emit a prim.
 * A few colliders are `hidden` because a prop draws the same shape more
 * nicely (the broken mug's staves); the prop is built from the same numbers.
 *
 * Floors: 1 (reception … elevator), 2 (copy room … executive), 3 (mailroom …
 * corner office) and the roof (the finale). Heightfields give real slopes:
 * the cubicle camber, the filing canyon valley, banks, trays and greens.
 *
 * The screen, the physics world and the tests all build from `buildHole()`.
 */

const R = 0.08; // ball radius (mirrors PHYS.ballRadius)

/* ── primitive kit ───────────────────────────────────────────────────────── */

function box(c, h, mat, o = {}) {
  return {
    prim: 'box', c, h, yaw: o.yaw || 0, pitch: o.pitch || 0, roll: o.roll || 0, mat,
    collide: o.collide !== false, surface: o.surface || 'carpet', fade: Boolean(o.fade), tag: o.tag || null,
    cast: o.cast !== false, hidden: Boolean(o.hidden), outline: o.outline,
  };
}
function cyl(c, r, hy, mat, o = {}) {
  return { prim: 'cyl', c, r, hy, mat, collide: o.collide !== false, surface: o.surface || 'plastic', fade: Boolean(o.fade), tag: o.tag || null, cast: o.cast !== false, hidden: Boolean(o.hidden), seg: o.seg || 0 };
}
function capsule(a, b, r, mat, o = {}) {
  return { prim: 'capsule', a, b, r, mat, collide: o.collide !== false, surface: o.surface || 'plastic', fade: Boolean(o.fade), tag: o.tag || null, cast: o.cast !== false, hidden: Boolean(o.hidden) };
}
function prop(name, at, o = {}) {
  return { prim: 'prop', name, at, yaw: o.yaw || 0, scale: o.scale || 1, params: o, collide: false };
}

const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
/** Smoothstep from a to b (a may be greater than b for a falling edge). */
function ss(a, b, x) { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }

/**
 * Solid terrain from a height function, sampled on a regular grid in local
 * units. Triangulation (shared with the renderer): cell (ix,iz) is split into
 * (a,b,d) and (a,d,c) with a=(ix,iz), b=(ix+1,iz), c=(ix,iz+1), d=(ix+1,iz+1).
 * The solid runs down to `base`, so balls can never get underneath.
 */
function heightfield(x0, z0, x1, z1, fn, { cell = 0.5, surface = 'carpet', mat = 'carpetGrey', base = -1, tag = 'terrain' } = {}) {
  const nx = Math.round((x1 - x0) / cell), nz = Math.round((z1 - z0) / cell);
  const h = [];
  for (let iz = 0; iz <= nz; iz += 1) {
    for (let ix = 0; ix <= nx; ix += 1) h.push(Math.round(fn(x0 + ix * cell, z0 + iz * cell) * 1e4) / 1e4);
  }
  return { prim: 'heightfield', x0, z0, cell, nx, nz, h, base, surface, mat, collide: true, tag, fade: false, cast: false };
}

/** Wrap a height function so it is perfectly flat within r0 of (cx, cz): cups sit on level ground. */
function flatCore(fn, cx, cz, r0 = 1.4, r1 = 2.6) {
  const c = fn(cx, cz);
  return (x, z) => c + (fn(x, z) - c) * ss(r0, r1, Math.hypot(x - cx, z - cz));
}

function floor(x0, z0, x1, z1, { y = 0, surface = 'carpet', mat = 'carpet', thick = 1 } = {}) {
  return box([(x0 + x1) / 2, y - thick / 2, (z0 + z1) / 2], [Math.abs(x1 - x0) / 2, thick / 2, Math.abs(z1 - z0) / 2], mat, { surface, cast: false, tag: 'floor' });
}

// Shallow bowls and crests in the fairway. The falloff leaves the tee, walls,
// and neighboring ramps at their authored elevations.
function contouredFloor(x0, z0, x1, z1, contours, { mat, surface = 'fairway', base = -1 } = {}) {
  return heightfield(x0, z0, x1, z1, (x, z) => {
    let y = 0;
    for (const [cx, cz, width, length, rise] of contours) {
      y += rise * (1 - ss(0, 1, Math.hypot((x - cx) / width, (z - cz) / length)));
    }
    return y * ss(0, 1.5, Math.min(x - x0, x1 - x, z - z0, z1 - z));
  }, { cell: 0.5, surface, mat, base, tag: 'fairway' });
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
function ramp([x0, z0, y0], [x1, z1, y1], w, { thick = 0.3, surface = 'paper', mat = 'sticky', extend = 0.4, tag = 'ramp' } = {}) {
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
  return box(c, [w / 2, thick / 2, S / 2], mat, { yaw, pitch, surface, tag });
}

function desk({ x, z, w, d, h = 7.5, top = 0.35, leg = 0.45, inset = 0.4, mat = 'wood', legMat = 'metal', yaw = 0, extraLegs = [], fade = true }) {
  const out = [box([x, h - top / 2, z], [w / 2, top / 2, d / 2], mat, { surface: 'wood', fade, tag: 'desk', yaw })];
  const lx = w / 2 - inset - leg / 2, lz = d / 2 - inset - leg / 2;
  const legs = [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz], ...extraLegs];
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  for (const [px, pz] of legs) {
    const wx = x + px * cy + pz * sy, wz = z - px * sy + pz * cy;
    out.push(box([wx, (h - top) / 2, wz], [leg / 2, (h - top) / 2, leg / 2], legMat, { surface: 'metal', yaw, tag: 'leg' }));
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
    out.push(cyl([wx, seat / 2, wz], leg, seat / 2, legMat, { surface: 'metal', tag: 'leg', seg: 8 }));
  }
  out.push(box([x, seat + 0.25, z], [size / 2, 0.25, size / 2], mat, { yaw, surface: 'felt', fade: true, tag: 'chair' }));
  if (back) {
    const [bx, bz] = at(0, size / 2 - 0.12);
    out.push(box([bx, seat + 2.4, bz], [size / 2, 1.9, 0.12], mat, { yaw, surface: 'felt', fade: true, tag: 'chair' }));
  }
  return out;
}

function stack({ x, z, w, d, h, y = 0, yaw = 0, mat = 'manila', surface = 'paper', fade = false, tag = 'stack' }) {
  return box([x, y + h / 2, z], [w / 2, h / 2, d / 2], mat, { yaw, surface, fade, tag });
}

function cable([ax, az], [bx, bz], { r = 0.05, y = 0, mat = 'cable' } = {}) {
  return capsule([ax, y + r, az], [bx, y + r, bz], r, mat, { surface: 'plastic', tag: 'cable' });
}

/** A guard rail: posts, a hand rail and a low kick rail that stops rolling balls. */
function guardRail([ax, az], [bx, bz], { h = 3.2, mat = 'railYellow' } = {}) {
  const out = [];
  const L = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.round(L / 4));
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    out.push(cyl([ax + (bx - ax) * t, h / 2, az + (bz - az) * t], 0.14, h / 2, mat, { surface: 'metal', tag: 'rail', seg: 8 }));
  }
  out.push(capsule([ax, h, az], [bx, h, bz], 0.13, mat, { surface: 'metal', tag: 'rail' }));
  out.push(capsule([ax, 0.14, az], [bx, 0.14, bz], 0.14, mat, { surface: 'metal', tag: 'rail' }));
  return out;
}

/**
 * The broken breakroom mug, lying on its side: a ring of hidden staves (the
 * colliders) around a horizontal axis, a slatted base, and the `brokenMug`
 * prop that draws the very same staves as a smooth ceramic shell.
 */
function brokenMug({ base: [bx, bz], yaw, R: Ro = 1.7, thick = 0.18, len = 5.2, n = 20, chip }) {
  const out = [];
  const rho = Ro - thick / 2;
  const cy = Ro;
  const ax = Math.sin(yaw), az = Math.cos(yaw); // the axis, base → mouth
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  const toWorld = (lx, ly, lz) => [bx + lx * cosY + lz * sinY, cy + ly, bz - lx * sinY + lz * cosY];
  const ends = [];
  const w = 2 * rho * Math.tan(Math.PI / n) * 1.12;
  for (let i = 0; i < n; i += 1) {
    const th = (i / n) * Math.PI * 2;
    const s1 = len - chip(th);
    ends.push(Math.round(s1 * 1000) / 1000);
    const mid = s1 / 2;
    const c = toWorld(-Math.sin(th) * rho, Math.cos(th) * rho, mid);
    out.push(box(c, [w / 2, thick / 2, s1 / 2], 'mugRed', { yaw, roll: th, surface: 'plastic', tag: 'mug', hidden: true }));
  }
  // The closed base: horizontal slats inside the circle.
  const k = 6;
  for (let j = 0; j < k; j += 1) {
    const y0 = -Ro + (j * 2 * Ro) / k, y1 = y0 + (2 * Ro) / k;
    const far = Math.max(Math.abs(y0), Math.abs(y1));
    const half = Math.sqrt(Math.max(0, Ro * Ro - far * far)) * 0.98;
    if (half < 0.05) continue;
    out.push(box(toWorld(0, (y0 + y1) / 2, 0.09), [half, (y1 - y0) / 2, 0.09], 'mugRed', { yaw, surface: 'plastic', tag: 'mug', hidden: true }));
  }
  out.push(prop('brokenMug', [bx, 0, bz], { yaw, R: Ro, thick, len, n, ends, axis: [ax, az] }));
  return out;
}

/* ── holes ───────────────────────────────────────────────────────────────── */

export const PALETTE = {
  p1: { color: 0x3a6fd8, accent: 0xd8443a, name: 'Rulie', label: 'P1', pattern: 'ruled', accessory: 'tie' },
  p2: { color: 0x2f9d6a, accent: 0xf2b533, name: 'Gridley', label: 'P2', pattern: 'grid', accessory: 'visor' },
};

// Hazard geometry is shared by the physics and the puddle the renderer draws.
const BREAKROOM_SPILL = [[-2.5, -21.6, 2.0], [-0.9, -19.4, 2.4], [0.6, -15.8, 1.8], [-2.7, -25.4, 1.7]];
const TONER_SPILL = [[7.5, -22, 2.4], [9.5, -27, 2.2], [6, -30.5, 1.9]];
const COOLER_RING = (() => {
  // A horseshoe of puddles round the cooler green, open toward the tee.
  const out = [];
  for (let a = 0.62; a <= Math.PI * 2 - 0.62 + 1e-6; a += 0.42) {
    out.push([Math.round(Math.sin(a) * 9.2 * 100) / 100, Math.round((-24 + Math.cos(a) * 8.6) * 100) / 100, 1.55]);
  }
  return out.filter(([x, z]) => z < -16.2);
})();

const HOLE_DEFS = [
  /* 1 ─ Reception Warm-Up ─────────────────────────────────────────────── */
  {
    id: 'reception', name: 'Orientation Day', par: 3, floor: 1,
    blurb: 'Under the reception desk, up the folder ramp, into the cup.',
    teach: 'Aim, try a practice swing (P), then strike. Finish with the putter.',
    landmark: 'The oversized reception desk',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -34.5, y: 0.36, r: 0.2 },
    bounds: [-14, -44, 14, 8],
    route: [[0, 0], [0, -18], [0, -26], [0, -34.5]],
    light: 'warm',
    perks: [{ id: 'reception-side', x: 4.8, z: -10, lift: 0.25 }],
    fire: [[-8, 11, -19], [8.5, 11, -17], [11.5, 4.6, 4.5], [-10.5, 4.9, -4], [10, 11, -20.6]],
    build: () => [
      contouredFloor(-14, -44, 14, 8, [[0, -7, 7, 4, 0.24], [0.8, -13, 9, 6, -0.43], [-1, -19, 6, 4, 0.23]], { mat: 'carpetBlue' }),
      ...room(-14, -44, 14, 8, { mat: 'wallWarm' }),
      // The reception desk: a canopy with a modesty panel the ball rolls under.
      ...desk({ x: 0, z: -18, w: 22, d: 6.4, h: 11, top: 0.6, leg: 0.9, inset: 0.3, mat: 'woodLight', extraLegs: [[-3.8, -2.6], [3.8, -2.6], [-3.8, 2.6], [3.8, 2.6]] }),
      box([0, 7.3, -15.0], [11, 3.4, 0.2], 'woodLight', { surface: 'wood', fade: true, tag: 'panel' }),
      prop('sign', [0, 8.2, -14.75], { text: 'RECEPTION', sub: 'Please ring for golf', w: 9, h: 2 }),
      prop('deskBell', [3.5, 11, -18]), prop('monitor', [-4, 11, -19.5], { yaw: Math.PI }),
      prop('artist', [-4, 11, -23.1], { job: 'type', scale: 0.86 }), prop('keyboard', [-4, 11, -18.8]), prop('paperStack', [6.5, 11, -18.5]),
      // Folder ramp and the manila green.
      ramp([0, -23.2, 0], [0, -27, 0.36], 12, { mat: 'sticky', surface: 'paper' }),
      stack({ x: 0, z: -33, w: 12, d: 12, h: 0.36, mat: 'manila', surface: 'paper', tag: 'green' }),
      prop('folderTabs', [0, 0.36, -33], { w: 12, d: 12 }),
      prop('stickySign', [-6.6, 0, -24.5], { text: 'FOLDER\nRAMP ↑', color: 'yellow', yaw: 0.25 }),
      // Lobby furniture, all well wide of the line.
      ...chair({ x: -10.5, z: -4, yaw: Math.PI / 2 }), ...chair({ x: -10.5, z: -7.2, yaw: Math.PI / 2 }),
      ...chair({ x: 10.5, z: -4, yaw: -Math.PI / 2 }),
      cyl([11.5, 2.2, 4.5], 1.1, 2.2, 'plastic', { surface: 'plastic', tag: 'cooler' }), prop('cooler', [11.5, 4.4, 4.5]),
      prop('plant', [-12, 0, 5.5], { scale: 2.6 }), prop('plant', [12, 0, -41], { scale: 3 }), prop('plant', [-12, 0, -41], { scale: 2.4 }),
      prop('poster', [-13.65, 9, -26], { yaw: Math.PI / 2, text: 'PAPER LEAGUE & CO.', sub: 'Est. this morning', w: 10, h: 4, logo: true }),
      prop('clock', [13.65, 15, -14], { yaw: -Math.PI / 2 }),
    ],
  },

  /* 2 ─ Cubicle Dogleg ─────────────────────────────────────────────────── */
  {
    id: 'cubicles', name: 'Cubicle Chaos', par: 4, floor: 1,
    blurb: 'Bank round the cambered corner on carpet, or thread the desk legs and hop the cable channel.',
    landmark: 'The cambered cubicle corner',
    tee: [0, 0],
    goal: { type: 'cup', x: 25, z: -35, y: 0, r: 0.2 },
    bounds: [-6, -42, 34, 4],
    route: [[0, 0], [0, -20], [0, -35], [13, -35], [25, -35]],
    light: 'cool',
    perks: [{ id: 'camber-low', x: -3, z: -30, lift: 0.25 }],
    fire: [[9, 7.4, -14], [18.6, 7.4, -15], [32.5, 0, -40.5], [-4.5, 0, 2.5], [10, 4.9, -25]],
    build: () => {
      // The corner floor is banked: it rises toward the outer walls so a firm
      // ball rides the camber round the bend instead of dying in the corner.
      const bank = (x, z) => {
        const r = Math.hypot(Math.max(0, 5.5 - x), Math.max(0, -29 - z));
        return 1.15 * ss(6.5, 11.3, r) * ss(-22, -28, z) * (1 - ss(10, 16, x));
      };
      return [
        contouredFloor(-6, -42, 34, 4, [[-0.5, -5.5, 5.2, 3.8, 0.21], [-3.7, -12.5, 3.5, 5.7, -0.31], [11, -18, 4.3, 3.5, 0.17]], { mat: 'carpetGrey' }),
        heightfield(-6, -42, 5.5, -22, bank, { mat: 'carpetGrey', tag: 'camber' }),
        heightfield(5.5, -42, 16, -29.5, bank, { mat: 'carpetGrey', tag: 'camber' }),
        prop('camberChevrons', [0, 0, 0], { pts: [[-2.5, -33.5], [-1, -38], [3.5, -39.2]] }),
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
        cable([-5.6, -14], [-1.5, -21.5], { r: 0.045 }), cable([8, -33], [12, -41.5], { r: 0.045, mat: 'cableBlue' }),
        ...chair({ x: 10, z: -25, yaw: 0.3, mat: 'fabricBlue' }),
        prop('sticky', [5.2, 9, -18], { yaw: Math.PI / 2, color: 'yellow' }), prop('sticky', [5.2, 10, -21], { yaw: Math.PI / 2, color: 'pink' }),
        prop('stickySign', [4.9, 3.2, -8.6], { text: 'SHORTCUT\n(LEGS!)', color: 'pink', yaw: -Math.PI / 2, wall: true }),
        prop('sign', [33.65, 9, -35], { yaw: -Math.PI / 2, text: 'ACCOUNTS', sub: 'Dogleg right', w: 8, h: 2.2 }),
        prop('plant', [-4.5, 0, 2.5], { scale: 2.3 }), prop('plant', [32.5, 0, -40.5], { scale: 2.6 }),
        prop('arrowFloor', [0, 0, -30], { yaw: -Math.PI / 2 }),
      ];
    },
  },

  /* 3 ─ Breakroom Spill ───────────────────────────────────────────────── */
  {
    id: 'breakroom', name: 'Grounds for Termination', par: 4, floor: 1,
    blurb: 'Swing right round the coaster to the folded ramp, or chip straight over the spill from the broken mug.',
    landmark: 'The giant broken mug: "I CAN\'T HANDLE THIS"',
    tee: [0, 0],
    goal: { type: 'cup', x: 1.5, z: -41.5, y: 0.45, r: 0.2 },
    bounds: [-12, -50, 12, 4],
    route: [[0, 0], [7.5, -12], [7.8, -28], [6, -38], [1.5, -41.5]],
    light: 'warm',
    hazards: [{ id: 'spill', label: 'Coffee spill', shape: 'circles', top: 0, circles: BREAKROOM_SPILL }],
    perks: [{ id: 'past-the-spill', x: -2, z: -31, lift: 0.25 }],
    fire: [[-10.6, 9, -5.5], [-10.6, 9, 1.2], [10.6, 18, -46.5], [-8.4, 7.4, -43.5], [10.6, 0, 2]],
    build: () => [
      contouredFloor(-12, -50, 12, 4, [[1, -5, 5, 3.7, 0.17], [6.8, -13.8, 5.0, 6.5, -0.29], [8.6, -24.2, 4.0, 6.3, 0.16]], { mat: 'tileCheck', surface: 'tile' }),
      ...room(-12, -50, 12, 4, { mat: 'wallMint' }),
      // The napkin-stack green with a vertical lip, and a folded-paper ramp on the right.
      stack({ x: 2, z: -43, w: 14, d: 14, h: 0.45, mat: 'napkin', surface: 'felt', tag: 'green' }), // back edge meets the wall: no slot behind the green
      ramp([7.25, -29.8, 0], [7.25, -36, 0.45], 3.5, { mat: 'foldedPaper', surface: 'paper' }),
      prop('folds', [7.25, 0, -33], { w: 3.5, l: 6.2 }),
      // The giant mug: broken, on its side, its coffee across the floor.
      ...brokenMug({
        base: [-9.8, -22], yaw: Math.PI / 2, len: 5.2,
        // A broad chipped bite out of the rim on the top and back.
        chip: (th) => {
          const a = Math.atan2(Math.sin(th), Math.cos(th)); // −π..π, 0 = top, +π/2 = front (toward the tee)
          if (a < -1.7 || a > 0.75) return 0;
          const k = Math.cos(((a + 0.475) / 1.225) * (Math.PI / 2));
          return Math.max(0, 2.3 * k + 0.35 * Math.sin(a * 9));
        },
      }),
      prop('spill', [0, 0.004, 0], { circles: BREAKROOM_SPILL }),
      prop('mugShards', [-4.2, 0, -24.6], { pts: [[0, 0, 0.5], [1.3, 1.4, 2.1], [-0.6, 2.7, 4], [2.6, -0.9, 5.5], [-1.9, -2.2, 1]] }),
      // The detached handle: a fair, visible ceramic C on the floor behind the mug.
      ...[[-1.75, -0.35], [-0.6, 0.62], [0.6, 0.62], [1.75, -0.35]].reduce((acc, p, i, arr) => {
        if (i) acc.push(capsule([-9 + arr[i - 1][0], 0.26, -30 + arr[i - 1][1] * 1.3], [-9 + p[0], 0.26, -30 + p[1] * 1.3], 0.26, 'mugRed', { surface: 'plastic', tag: 'mug', hidden: true }));
        return acc;
      }, []),
      prop('mugHandle', [-9, 0, -30], { pts: [[-1.75, -0.35], [-0.6, 0.62], [0.6, 0.62], [1.75, -0.35]], sx: 1, sz: 1.3, r: 0.26 }),
      // A stack of cork coasters: the marker the safe line goes round.
      cyl([4.6, 0.12, -10], 1.5, 0.12, 'cork', { surface: 'cork', tag: 'coaster' }),
      // Breakroom furniture.
      box([-10.6, 4.5, -2], [1.4, 4.5, 5.6], 'counter', { surface: 'plastic', fade: true, tag: 'counter' }),
      prop('coffeeMachine', [-10.6, 9, -3.5]), prop('donuts', [-10.6, 9, 0.5]),
      box([10.6, 9, -46.5], [1.4, 9, 2.4], 'fridge', { surface: 'metal', fade: true, tag: 'fridge' }),
      ...desk({ x: -8.4, z: -43.5, w: 4.4, d: 4.4, h: 7.4, mat: 'woodLight', legMat: 'chrome' }),
      prop('artist', [-8.4, 7.4, -47.6], { job: 'sip', scale: 0.75 }),
      prop('poster', [-11.65, 10, -38], { yaw: Math.PI / 2, text: 'CLEAN UP', sub: 'your own spills', w: 7, h: 3 }),
      prop('stickySign', [9.2, 0, -19], { text: 'SAFE\nLINE →', color: 'yellow', yaw: -0.2 }),
      prop('wetFloor', [3.4, 0, -21.5], { yaw: -0.5 }),
      prop('plant', [10.5, 0, 2.5], { scale: 2.2 }),
    ],
  },

  /* 4 ─ Going Up ───────────────────────────────────────────────────────── */
  {
    id: 'going-up', name: 'Corporate Ladder', par: 3, floor: 1,
    blurb: 'Putt or chip over the beveled threshold into the marked pocket inside the elevator.',
    landmark: 'The open elevator',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -40, y: 0.22, r: 1.1, depth: 0.16, pocket: true, label: 'Elevator pocket' },
    bounds: [-8, -48, 8, 4],
    route: [[0, 0], [0, -20], [0, -30], [0, -40]],
    cutscene: 'elevator',
    elevator: { at: [0, -31], floorY: 0.22, doorHalf: 4, depth: 14.2, width: 14 },
    light: 'cool',
    perks: [{ id: 'call-button-side', x: 3.1, z: -12.4, lift: 0.25 }],
    fire: [[-4.6, 4.4, -12], [4.6, 0, 2.6], [-5, 0, -20], [5, 0, -24]],
    build: () => [
      contouredFloor(-6, -31, 6, 4, [[0, -7, 5.8, 4.5, 0.2], [0.4, -13.5, 5.4, 6, -0.32], [-0.6, -21.2, 5.2, 6, 0.18]], { mat: 'carpetGrey' }),
      wall(-6, 4, 6, 4, { mat: 'wallCool' }), wall(-6, -31, -6, 4, { mat: 'wallCool' }), wall(6, -31, 6, 4, { mat: 'wallCool' }),
      // Elevator lobby wall with the open doors, a tall office door frame round them.
      wall(-8, -31, -4, -31, { t: 0.8, mat: 'steelWall', surface: 'metal', fade: false, tag: 'elevatorFrame' }),
      wall(4, -31, 8, -31, { t: 0.8, mat: 'steelWall', surface: 'metal', fade: false, tag: 'elevatorFrame' }),
      box([0, 24, -31], [4, 2, 0.4], 'steelWall', { surface: 'metal', tag: 'elevatorFrame' }),
      box([-4.35, 11.1, -30.45], [0.35, 11.1, 0.18], 'doorFrame', { surface: 'metal', tag: 'jamb' }),
      box([4.35, 11.1, -30.45], [0.35, 11.1, 0.18], 'doorFrame', { surface: 'metal', tag: 'jamb' }),
      box([0, 22.5, -30.45], [4.7, 0.3, 0.18], 'doorFrame', { surface: 'metal', tag: 'jamb' }),
      // Beveled metal threshold and the cabin.
      ramp([0, -30.0, 0], [0, -31.8, 0.22], 8, { mat: 'chrome', surface: 'metal', thick: 0.3 }),
      prop('doorTracks', [0, 0.225, -31.6], { half: 4 }),
      floor(-7, -46, 7, -31.8, { y: 0.22, mat: 'cabinFloor', surface: 'plastic', thick: 1.2 }),
      wall(-7, -31.8, -7, -46, { h: 24, mat: 'cabinWall', surface: 'metal', tag: 'cabin' }),
      wall(7, -31.8, 7, -46, { h: 24, mat: 'cabinWall', surface: 'metal', tag: 'cabin' }),
      wall(-7, -46, 7, -46, { h: 24, mat: 'cabinWall', surface: 'metal', tag: 'cabin' }),
      prop('elevatorCabin', [0, 0.22, -38.9], { w: 14, d: 14.2, floorNumber: 1 }),
      prop('elevatorDoors', [0, 0, -31], { half: 4, open: 1 }),
      prop('elevatorPanel', [5.2, 9, -30.55], { up: true }),
      prop('floorDisplay', [0, 21.2, -30.5], { text: '1 ▲' }),
      prop('sign', [0, 4.2, -45.65], { text: 'POCKET ↓', sub: 'Next stop: copy room', w: 7, h: 2.2 }),
      prop('stickySign', [-5.4, 7.5, -30.55], { text: 'GOING\nUP?', color: 'yellow', wall: true }),
      cyl([-4.6, 2.2, -12], 1.1, 2.2, 'plastic', { surface: 'plastic', tag: 'cooler' }), prop('cooler', [-4.6, 4.4, -12]),
      prop('poster', [5.65, 10, -14], { yaw: -Math.PI / 2, text: 'GOING UP?', sub: 'Mind the threshold', w: 7, h: 3 }),
      prop('plant', [4.6, 0, 2.6], { scale: 2 }),
    ],
  },

  /* 5 ─ Copy Room Carry ───────────────────────────────────────────────── */
  {
    id: 'copy-room', name: 'Copy That', par: 4, floor: 2,
    blurb: 'Carry the ream wall and the recycling trough, or walk the folded-sheet bridge.',
    landmark: 'The copier that will not stop dancing',
    tee: [0, 0],
    goal: { type: 'cup', x: -2, z: -55, y: 0, r: 0.2 },
    bounds: [-10, -64, 10, 18],
    route: [[0, 0], [0, -8], [0, -24], [-2, -55]],
    arrival: 'elevator',
    elevator: { at: [0, 3.5], floorY: 0.22, doorHalf: 4, depth: 14.2, width: 14, facing: -1 },
    light: 'warm',
    perks: [{ id: 'paper-bridge', x: 5, z: -17, lift: 0.25 }],
    hazards: [{ id: 'trough', label: 'Recycling trough', shape: 'box', c: [0, -1.0, -16], h: [10, 0.35, 4] }],
    fire: [[-7.2, 9.2, -3.8], [7.6, 1.5, -30], [-7.4, 1.0, -36], [6.5, 0, -57], [-6, 0, -62]],
    build: () => [
      floor(-10, -12, 10, 3.5, { mat: 'carpetWarm', thick: 1.6 }),
      contouredFloor(-10, -64, 10, -20, [[0, -28, 8.5, 6, 0.21], [-1.0, -36, 8.5, 8, -0.44], [1.0, -44.8, 7, 6.3, 0.19]], { mat: 'carpetWarm', base: -1.6 }),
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
      prop('sign', [-9.65, 14.2, -3.5], { yaw: Math.PI / 2, text: 'PAPER JAM.', sub: 'PLEASE STOP DANCING.', w: 8, h: 2.6 }),
      stack({ x: 7.6, z: -30, w: 3.2, d: 3.2, h: 1.5, mat: 'cardboard', surface: 'paper' }),
      stack({ x: -7.4, z: -36, w: 3.6, d: 3, h: 1.0, mat: 'cardboard', surface: 'paper' }),
      prop('shelf', [8.6, 0, -50]),
      stack({ x: 4, z: -44, w: 2.6, d: 2.6, h: 1.2, mat: 'cardboard', surface: 'paper' }),
      prop('poster', [-9.65, 10, -24], { yaw: Math.PI / 2, text: 'PC LOAD LETTER', sub: '?!', w: 7, h: 3 }),
      prop('stickySign', [6.6, 0, -9], { text: 'BRIDGE\n↓', color: 'yellow', yaw: 0.2 }),
      prop('plant', [-8.5, 0, -62], { scale: 2.4 }),
    ],
  },

  /* 6 ─ Filing Cabinet Canyon ─────────────────────────────────────────── */
  {
    id: 'filing', name: 'File Not Found', par: 5, floor: 2,
    blurb: 'Climb the open drawers tier by tier, then ride the valley between the folder ridges.',
    landmark: 'The towering filing cabinets',
    tee: [0, 0],
    goal: { type: 'cup', x: -3, z: -96, y: 2.0, r: 0.2 },
    bounds: [-10, -106, 10, 4],
    route: [[0, 0], [-5.5, -18], [-5.5, -30], [0, -40], [5.5, -52], [0, -66], [0, -84], [-3, -96]],
    light: 'cool',
    perks: [{ id: 'drawer-ramp', x: -7.6, z: -33, lift: 0.25 }, { id: 'cabinet-corner', x: 7.5, z: -6, lift: 0.25 }],
    fire: [[-11.5, 26, -20], [11.5, 26, -40], [-11.5, 26, -70], [11.5, 26, -95], [5, 0.6, -10]],
    build: () => {
      // The valley: sunk between two banks, flush with the tier at both ends.
      const valley = (x, z) => {
        const along = Math.sin(Math.PI * clamp01((-62 - z) / 26));
        const prof = -0.62 + 1.05 * ss(1.4, 6.4, Math.abs(x));
        return 2 + along * prof;
      };
      return [
        contouredFloor(-10, -24, 10, 4, [[-2.3, -6, 6.5, 4, 0.18], [-2.1, -12, 7, 5.4, -0.33], [2, -17, 5.5, 4.5, 0.17]], { mat: 'carpetGrey' }),
        // Tier 1: an open drawer, 10 cm up, reached by a folder ramp on the left.
        ramp([-5.5, -19.8, 0], [-5.5, -24, 1.0], 7.4, { mat: 'manila', surface: 'paper' }),
        box([0, 0.5, -36], [10, 0.5, 12], 'drawer', { surface: 'paper', tag: 'tier' }),
        // Tier 2: 20 cm up, ramp on the right, then the valley and the green tier.
        ramp([5.5, -43.8, 1.0], [5.5, -48, 2.0], 7.4, { mat: 'manila', surface: 'paper' }),
        box([0, 1.0, -55], [10, 1.0, 7], 'drawer', { surface: 'paper', tag: 'tier' }),
        heightfield(-10, -88, 10, -62, valley, { mat: 'drawerValley', surface: 'paper', base: 0, tag: 'valley' }),
        box([0, 1.0, -97], [10, 1.0, 9], 'drawer', { surface: 'paper', tag: 'tier' }),
        prop('drawerFronts', [0, 0, -24], { w: 20, h: 1.0 }), prop('drawerFronts', [0, 1.0, -48], { w: 20, h: 1.0 }),
        // The canyon walls: towering cabinets.
        box([-11.5, 13, -51], [1.5, 13, 55], 'cabinet', { surface: 'metal', fade: true, tag: 'cabinet' }),
        box([11.5, 13, -51], [1.5, 13, 55], 'cabinet', { surface: 'metal', fade: true, tag: 'cabinet' }),
        prop('cabinetFaces', [-10, 0, -51], { side: 1, length: 110 }), prop('cabinetFaces', [10, 0, -51], { side: -1, length: 110 }),
        wall(-10, 4, 10, 4, { mat: 'wallCool' }), wall(-10, -106, 10, -106, { mat: 'wallCool' }),
        // Folder stacks on each tier, and the folder-stack ridges either side of the valley.
        stack({ x: 5, z: -10, w: 3, d: 2.2, h: 0.6, mat: 'folderBlue' }),
        stack({ x: 4.5, z: -33, w: 3.4, d: 2.4, h: 0.6, y: 1.0, mat: 'folderRed' }),
        stack({ x: -5, z: -57, w: 3.4, d: 2.4, h: 0.7, y: 2.0, mat: 'folderGreen' }),
        stack({ x: -8.4, z: -75, w: 2.6, d: 14, h: 1.15, y: 1.75, mat: 'folderBlue', tag: 'ridge' }),
        stack({ x: 8.4, z: -75, w: 2.6, d: 14, h: 1.15, y: 1.75, mat: 'folderRed', tag: 'ridge' }),
        prop('valleyArrows', [0, 0, -75], { from: -64, to: -86 }),
        prop('label', [-9.9, 6, -36], { yaw: Math.PI / 2, text: 'Q3 REPORTS' }),
        prop('label', [9.9, 7, -60], { yaw: -Math.PI / 2, text: 'DO NOT FILE' }),
        prop('stickySign', [9.9, 4.2, -75], { text: 'VALLEY\nLOW ROAD', color: 'yellow', yaw: -Math.PI / 2, wall: true }),
      ];
    },
  },

  /* 7 ─ Vent Draft ─────────────────────────────────────────────────────── */
  {
    id: 'vent', name: 'Office Airheads', par: 3, floor: 2,
    blurb: 'The vent pushes airborne shots right. Putts along the floor ignore it.',
    landmark: 'The signposted HVAC vent',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -24, y: 0, r: 0.2 },
    bounds: [-8, -30, 8, 4],
    route: [[0, 0], [0, -12], [0, -24]],
    light: 'cool',
    drafts: [{ id: 'vent', c: [0, 4.3, -13], h: [8, 4, 5.5], force: [7, 0, 0], label: 'Vent draft →', strength: 7 }],
    perks: [{ id: 'low-and-right', x: 4.5, z: -21, lift: 0.25 }],
    fire: [[-7, 0, -24], [6.4, 0, 2.4], [-6.6, 0, -28.6], [6.8, 0, -28.4]],
    build: () => [
      contouredFloor(-8, -30, 8, 4, [[0, -6, 5, 3.8, 0.22], [0.6, -13, 6.3, 5.5, -0.35]], { mat: 'carpetBlue' }),
      ...room(-8, -30, 8, 4, { mat: 'wallCool' }),
      prop('vent', [-7.65, 2.2, -13], { yaw: Math.PI / 2, w: 8, h: 3 }),
      prop('streamers', [-7.5, 2.2, -13], { count: 5, length: 3.2, dir: [1, 0, 0] }),
      prop('draftArrows', [0, 0.01, -13], { w: 16, d: 11, dir: [1, 0, 0] }),
      box([2.6, 0.45, -7], [0.7, 0.45, 2.1], 'stapler', { surface: 'metal', tag: 'stapler' }), prop('stapler', [2.6, 0, -7]),
      capsule([-3.2, 0.07, -18.5], [0.6, 0.07, -18.8], 0.07, 'pen', { surface: 'plastic', tag: 'pen' }), prop('penCap', [0.6, 0.07, -18.8]),
      prop('sign', [7.65, 9, -20], { yaw: -Math.PI / 2, text: 'HVAC', sub: 'Draft ahead →', w: 6, h: 2.2 }),
      prop('stickySign', [-7.65, 5.2, -2.5], { text: 'KEEP IT\nLOW', color: 'yellow', yaw: Math.PI / 2, wall: true }),
      prop('plant', [6.4, 0, 2.4], { scale: 2 }),
    ],
  },

  /* 8 ─ Boardroom Negotiations ────────────────────────────────────────── */
  {
    id: 'boardroom', name: 'Bored Meeting', par: 5, floor: 2,
    blurb: 'The safe lane runs past the chairs, or drive up the folded document and negotiate the tabletop.',
    landmark: 'The boardroom table and its laptop',
    tee: [3, 9],
    goal: { type: 'cup', x: -3, z: -92, y: 0, r: 0.2 },
    bounds: [-16, -102, 16, 12],
    route: [[3, 9], [12.5, -14], [12.5, -45], [12.5, -80], [4, -88], [-3, -92]],
    light: 'boardroom',
    perks: [{ id: 'tabletop', x: 2.4, z: -40, lift: 0.25, below: 8 }, { id: 'window-lane', x: 14.5, z: -30, lift: 0.25 }],
    fire: [[-12, 0, 4.4], [-13.5, 0, -10], [-14, 0, -96], [10, 5.5, -94], [-9.6, 5.5, -86]],
    build: () => {
      const out = [
        contouredFloor(-16, -102, 16, 12, [[8.2, -7.7, 6.9, 7.1, 0.27], [11.2, -19, 6.5, 8.5, -0.45], [12.7, -48, 4.7, 14, -0.38], [12.5, -65, 4.8, 9.4, 0.22]], { mat: 'carpetDark' }),
        ...room(-16, -102, 16, 12, { mat: 'wallBoard' }),
        // The table: a ceiling to a paper golfer, and a fast wooden fairway on top.
        box([0, 5.4, -53], [5.5, 0.2, 25], 'woodDark', { surface: 'wood', fade: true, tag: 'table' }),
        box([0, 2.6, -36], [2.5, 2.6, 1.2], 'woodDark', { surface: 'wood', tag: 'pedestal' }),
        box([0, 2.6, -53], [2.5, 2.6, 1.2], 'woodDark', { surface: 'wood', tag: 'pedestal' }),
        box([0, 2.6, -70], [2.5, 2.6, 1.2], 'woodDark', { surface: 'wood', tag: 'pedestal' }),
        // The folded-document ramp: the narrow route up onto the table.
        ramp([2.4, 6, 0], [2.4, -28.3, 5.65], 4.4, { mat: 'paperWhite', surface: 'wood' }),
        prop('documentRamp', [0, 0, 0], { a: [2.4, 6, 0], b: [2.4, -28.3, 5.65], w: 4.4 }),
        // On the table: a laptop, glasses and a pitcher (all solid), documents (flat).
        box([-3.2, 5.66, -49.5], [1.9, 0.06, 1.4], 'laptop', { surface: 'metal', tag: 'laptop' }),
        box([-3.2, 6.6, -51.05], [1.9, 1.0, 0.05], 'laptop', { surface: 'metal', tag: 'laptop', pitch: -0.18 }),
        prop('laptop', [-3.2, 5.72, -49.5], { w: 3.8, d: 2.8 }),
        cyl([3.2, 6.15, -60], 0.6, 0.55, 'glass', { surface: 'plastic', tag: 'pitcher' }),
        cyl([-3.4, 5.95, -37], 0.35, 0.35, 'glass', { surface: 'plastic', tag: 'glass' }),
        cyl([3.6, 5.95, -68], 0.35, 0.35, 'glass', { surface: 'plastic', tag: 'glass' }),
        prop('documents', [0, 5.605, -53], { pts: [[-3.4, -12, 0.2], [3.2, -6, -0.3], [-3.1, 8, 0.1], [0.4, 17, 0.4], [3.4, 4, 0.2]] }),
        prop('whiteboard', [0, 10, -101.65], { text: 'Q4 STRATEGY', sub: 'sink more putts', w: 14, h: 6 }),
        prop('papers', [12.5, 0.005, -30], { count: 4, spread: 4 }),
        prop('papers', [3, 0.005, -84], { count: 3, spread: 3 }),
        prop('stickySign', [5.6, 0, 6.6], { text: 'TABLE\nTHIS ↑', color: 'pink', yaw: -0.25 }),
        prop('plant', [14, 0, 10], { scale: 2.8 }), prop('plant', [-14, 0, -100], { scale: 2.8 }),
        prop('window', [15.65, 12, -50], { yaw: -Math.PI / 2, w: 40, h: 10 }),
      ];
      for (const z of [-32, -40, -48, -56, -64, -72]) {
        out.push(...chair({ x: -7.7, z, yaw: -Math.PI / 2, mat: 'leather', seat: 3.3, size: 2.4 }));
        out.push(...chair({ x: 7.7, z, yaw: Math.PI / 2, mat: 'leather', seat: 3.3, size: 2.4 }));
      }
      out.push(...chair({ x: -9.6, z: -86, yaw: Math.PI * 0.75, mat: 'leather', seat: 5, size: 2.8 }));
      out.push(...chair({ x: 10, z: -94, yaw: -Math.PI * 0.8, mat: 'leather', seat: 5, size: 2.8 }));
      return out;
    },
  },

  /* 9 ─ Executive Sign-Off ────────────────────────────────────────────── */
  {
    id: 'executive', name: 'Management Material', par: 5, floor: 2,
    blurb: 'A long approach over the rug, a chip onto the book step, a final putt into the cup in the inbox.',
    landmark: 'The executive inbox',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -95.3, y: 0.6, r: 0.22, label: 'Executive inbox' },
    bounds: [-14, -106, 14, 4],
    route: [[0, 0], [0, -36], [-8.25, -68], [-8.25, -80], [-3, -88], [0, -92]],
    light: 'executive',
    perks: [{ id: 'rug-side', x: 5.8, z: -18, lift: 0.25 }],
    fire: [[-9.5, 8, -40], [-11.5, 8, -48], [12.6, 20, -48], [12.6, 20, -56], [11, 0, -10]],
    build: () => [
      contouredFloor(-14, -106, 14, 4, [[-1, -6, 8, 4.5, 0.18], [1, -13.1, 10, 6.6, -0.32], [-7.7, -66, 5.1, 5.5, -0.34]], { mat: 'hardwood', surface: 'wood' }),
      ...room(-14, -106, 14, 4, { mat: 'wallExec' }),
      box([0, 0.02, -40], [9, 0.02, 20], 'rug', { surface: 'rug', cast: false, tag: 'rug' }),
      // Book step and its sticky-note side ramp.
      // The step runs back to the wall, so an overshoot stays on it instead of dropping into a slot behind.
      box([0, 0.3, -92], [10, 0.3, 14], 'blotter', { surface: 'felt', tag: 'step' }),
      prop('bookSpines', [0, 0, -78], { w: 20, h: 0.6 }),
      ramp([-8.25, -72, 0], [-8.25, -78, 0.6], 3.5, { mat: 'sticky', surface: 'paper' }),
      // The executive inbox: a tray with an open scoop front, the cup recessed into its floor.
      box([0, 0.72, -97.0], [1.72, 0.12, 0.08], 'inbox', { surface: 'plastic', tag: 'inbox' }),
      box([-1.66, 0.72, -95.3], [0.08, 0.12, 1.7], 'inbox', { surface: 'plastic', tag: 'inbox' }),
      box([1.66, 0.72, -95.3], [0.08, 0.12, 1.7], 'inbox', { surface: 'plastic', tag: 'inbox' }),
      prop('inboxTray', [0, 0.6, -95.3], { w: 3.4, d: 3.4, cup: [0, 0, 0.22], text: 'IN' }),
      // The executive desk, chair, shelf and globe — off to the side of play.
      ...desk({ x: -9.5, z: -44, w: 8, d: 11, h: 8, mat: 'woodDark', legMat: 'woodDark', leg: 0.9 }),
      prop('monitor', [-9.5, 8, -46]), prop('deskLamp', [-11.5, 8, -40]), prop('nameplate', [-7, 8, -44], { text: 'THE BOSS' }),
      ...chair({ x: -12.4, z: -44, yaw: -Math.PI / 2, mat: 'leather', seat: 5, size: 2.8 }),
      box([12.8, 10, -52], [1.2, 10, 8], 'woodDark', { surface: 'wood', fade: true, tag: 'shelf' }), prop('bookshelf', [11.6, 0, -52]),
      cyl([10, 1.6, -14], 0.25, 1.6, 'brass', { surface: 'metal', tag: 'globe' }), prop('globe', [10, 3.2, -14]),
      prop('plant', [-12, 0, 2], { scale: 3 }), prop('plant', [12, 0, -104], { scale: 3 }),
      prop('window', [-13.65, 12, -80], { yaw: Math.PI / 2, w: 24, h: 10 }),
      prop('stickySign', [3.4, 0.6, -93.6], { text: 'SIGN\nHERE', color: 'yellow', yaw: -0.3 }),
    ],
  },

  /* ── the back nine: floor 3 and the roof ─────────────────────────────── */

  /* 10 ─ Reply All ──────────────────────────────────────────────────────── */
  {
    id: 'reply-all', name: 'Reply All', par: 4, floor: 3,
    blurb: 'Three sorting lanes: soft envelope stacks down the middle, or the angled envelope ramp onto the fast sorting table.',
    landmark: 'The mailroom pigeonhole sorters',
    tee: [0, 0],
    goal: { type: 'cup', x: 4, z: -55, y: 0, r: 0.2 },
    bounds: [-15, -66, 15, 6],
    route: [[0, 0], [0, -12], [0, -30], [0, -44], [4, -55]],
    light: 'cool',
    perks: [{ id: 'left-lane', x: -10, z: -20, lift: 0.25 }, { id: 'lane-mouth', x: 2.6, z: -14.5, lift: 0.25 }],
    fire: [[-5, 9, -16], [5, 9, -38], [-12.6, 4.4, -58], [12.6, 0, 3.8], [-12, 0, 2.6]],
    build: () => [
      floor(-15, -66, 15, 6, { mat: 'carpetMail' }),
      ...room(-15, -66, 15, 6, { mat: 'wallCool' }),
      // The pigeonhole sorters split the room into three lanes.
      box([-5, 4.5, -27], [0.7, 4.5, 14], 'pigeonhole', { surface: 'plastic', fade: true, tag: 'sorter' }),
      box([5, 4.5, -27], [0.7, 4.5, 14], 'pigeonhole', { surface: 'plastic', fade: true, tag: 'sorter' }),
      // Centre lane: soft envelope stacks, staggered.
      stack({ x: -1.8, z: -19, w: 3.6, d: 2.2, h: 0.55, mat: 'envelope', surface: 'felt', tag: 'envelopes' }),
      stack({ x: 2, z: -27, w: 3.6, d: 2.2, h: 0.55, mat: 'envelope', surface: 'felt', tag: 'envelopes' }),
      stack({ x: -1.8, z: -35, w: 3.6, d: 2.2, h: 0.55, mat: 'envelope', surface: 'felt', tag: 'envelopes' }),
      // Right lane: an angled envelope ramp up onto the long sorting table.
      ramp([11.2, -14, 0], [10, -21.2, 0.8], 3.4, { mat: 'envelope', surface: 'paper' }),
      stack({ x: 10, z: -31.6, w: 5.6, d: 21, h: 0.8, mat: 'woodLight', surface: 'wood', tag: 'sortTable' }),
      // The outbox end: a mail cart and the cup beyond the lanes.
      box([-6, 1.6, -54], [1.6, 0.55, 2.4], 'cart', { surface: 'metal', tag: 'cart' }),
      ...[[-7.3, -56.1], [-4.7, -56.1], [-7.3, -51.9], [-4.7, -51.9]].map(([x, z]) => cyl([x, 0.5, z], 0.12, 0.5, 'chrome', { surface: 'metal', tag: 'leg', seg: 8 })),
      prop('mailCart', [-6, 2.15, -54]),
      stack({ x: -12.6, z: -58, w: 4, d: 6, h: 4.4, mat: 'cardboard', surface: 'paper' }),
      prop('envelopeFan', [0, 0.56, -19]),
      prop('sign', [0, 11, -65.65], { text: 'REPLY ALL', sub: 'Outgoing mail only', w: 10, h: 2.6 }),
      prop('sign', [-14.65, 9, -20], { yaw: Math.PI / 2, text: 'FLOOR 3', sub: 'Mailroom · Supplies · Roof stairs', w: 9, h: 2.4 }),
      prop('stickySign', [12.2, 0, -10.6], { text: 'EXPRESS\nLANE →', color: 'pink', yaw: -0.4 }),
      prop('pigeonFaces', [0, 0, -27], { xs: [-5, 5], d: 28, h: 9 }),
      prop('plant', [12.6, 0, 3.8], { scale: 2.2 }),
    ],
  },

  /* 11 ─ Cable Management ───────────────────────────────────────────────── */
  {
    id: 'cable-management', name: 'Cable Management', par: 3, floor: 3,
    blurb: 'Snake the cable chicane or chip over it, then putt low under the monitor stand.',
    landmark: 'The giant monitor on its stand',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -27, y: 0, r: 0.2 },
    bounds: [-10, -34, 10, 4],
    route: [[0, 0], [5.6, -8.8], [-4, -13.6], [0, -18], [0, -27]],
    light: 'cool',
    perks: [{ id: 'cable-corner', x: -6, z: -5, lift: 0.25 }, { id: 'stand-side', x: 7.5, z: -20, lift: 0.25 }],
    fire: [[-7.6, 1.6, -31.5], [7.4, 2.6, -31.4], [8.4, 0, 2.2], [-8.4, 0, 2.2]],
    build: () => [
      floor(-10, -34, 10, 4, { mat: 'laminate', surface: 'wood' }),
      ...room(-10, -34, 10, 4, { mat: 'wallCubicle', h: 18 }),
      // The cable chicane: thick cables lying across the desk, alternating gaps.
      capsule([-9.7, 0.11, -7.6], [2.6, 0.11, -10.2], 0.11, 'cable', { surface: 'plastic', tag: 'cable' }),
      capsule([9.7, 0.11, -12.2], [-1.6, 0.11, -14.6], 0.11, 'cableBlue', { surface: 'plastic', tag: 'cable' }),
      capsule([-9.7, 0.11, -15.4], [-6.2, 0.11, -16.0], 0.11, 'cableRed', { surface: 'plastic', tag: 'cable' }),
      // The monitor stand: a low bridge you can only putt under.
      box([-5.2, 0.17, -18], [0.6, 0.17, 1.6], 'stand', { surface: 'plastic', tag: 'stand' }),
      box([5.2, 0.17, -18], [0.6, 0.17, 1.6], 'stand', { surface: 'plastic', tag: 'stand' }),
      box([0, 0.42, -18], [5.8, 0.08, 1.6], 'stand', { surface: 'plastic', tag: 'stand' }),
      box([0, 1.45, -18.6], [0.45, 0.95, 0.3], 'black', { surface: 'plastic', tag: 'monitor' }),
      box([0, 6.2, -18.8], [7.5, 3.8, 0.3], 'black', { surface: 'plastic', fade: true, tag: 'monitor' }),
      prop('bigMonitor', [0, 6.2, -18.45], { w: 14.4, h: 7 }),
      // Router, mug and an organiser — the IT desk dressing, off the line.
      box([-7.6, 0.8, -31.5], [1.8, 0.8, 1.6], 'black', { surface: 'plastic', tag: 'router' }), prop('router', [-7.6, 1.6, -31.5]),
      cyl([7.4, 1.3, -31.4], 1.0, 1.3, 'mugBlue', { surface: 'plastic', tag: 'mug' }),
      prop('cableSpaghetti', [0, 0, -32.5], { w: 12 }),
      prop('stickySign', [9.65, 4, -9], { text: 'LABEL YOUR\nCABLES', color: 'yellow', yaw: -Math.PI / 2, wall: true }),
      prop('stickySign', [-6.4, 0.84, -17], { text: 'PUTT\nUNDER', color: 'pink', yaw: 0.1, flat: true }),
      prop('sign', [0, 13, -33.65], { text: 'IT HELP DESK', sub: 'Have you tried turning it off and on?', w: 12, h: 2.6 }),
    ],
  },

  /* 12 ─ Low Toner ──────────────────────────────────────────────────────── */
  {
    id: 'low-toner', name: 'Low Toner', par: 4, floor: 3,
    blurb: 'Past the supply shelves and the toner spill, up the shallow bank to the clean-paper landing.',
    landmark: 'The supply shelves and the clean-paper landing',
    tee: [0, 0],
    goal: { type: 'cup', x: 5, z: -53, y: 0.9, r: 0.2 },
    bounds: [-14, -62, 14, 4],
    route: [[0, 0], [-6.5, -12], [-6.5, -32], [0, -42], [5, -53]],
    light: 'warm',
    hazards: [{ id: 'toner', label: 'Toner spill', shape: 'circles', top: 0, circles: TONER_SPILL }],
    perks: [{ id: 'toner-dodge', x: 11.4, z: -14, lift: 0.25 }, { id: 'bank-left', x: -10, z: -41, lift: 0.25 }],
    fire: [[-13, 9.2, -18], [13, 9.2, -40], [0, 6, -20], [-12, 2.1, -58.6], [12.6, 0, 2.4]],
    build: () => {
      const bank = (x, z) => {
        const u = clamp01((-38 - z) / 5);
        return 0.9 * ss(0, 1, u) + 0.35 * u * (1 - u) * 4 * (x / 14);
      };
      return [
        floor(-14, -38, 14, 4, { mat: 'carpetWarm' }),
        heightfield(-14, -43, 14, -38, bank, { mat: 'paperBank', surface: 'paper', tag: 'bank' }),
        stack({ x: 0, z: -52.5, w: 28, d: 19, h: 0.9, mat: 'ream', surface: 'paper', tag: 'landing' }),
        prop('reamEdge', [0, 0, -43], { w: 28, h: 0.9 }),
        ...room(-14, -62, 14, 4, { mat: 'wallWarm' }),
        // Supply shelves: tall units along each wall, and an island shelf mid-room.
        box([-13, 4.6, -18], [1.0, 4.6, 8], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        box([13, 4.6, -40], [1.0, 4.6, 5], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        box([0, 3, -20], [2.2, 3, 6], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        prop('supplyShelf', [-12, 0, -18], { side: 1, len: 16, h: 9.2 }),
        prop('supplyShelf', [12, 0, -40], { side: -1, len: 10, h: 9.2 }),
        prop('supplyShelf', [-2.2, 0, -20], { side: -1, len: 12, h: 6 }),
        prop('supplyShelf', [2.2, 0, -20], { side: 1, len: 12, h: 6 }),
        prop('spill', [0, 0.004, 0], { circles: TONER_SPILL, kind: 'toner' }),
        box([9.4, 0.6, -33.6], [1.2, 0.6, 0.8], 'toner', { surface: 'plastic', tag: 'toner', yaw: 0.6 }),
        prop('tonerCart', [9.4, 1.2, -33.6], { yaw: 0.6 }),
        stack({ x: -12, z: -58.6, w: 3.4, d: 4, h: 1.2, y: 0.9, mat: 'cardboard', surface: 'paper' }),
        prop('sign', [0, 10, -61.65], { text: 'CLEAN PAPER', sub: 'Landing · please do not crease', w: 11, h: 2.6 }),
        prop('sign', [13.65, 10, -18], { yaw: -Math.PI / 2, text: 'LOW TONER', sub: 'Mind the powder', w: 7.5, h: 2.4 }),
        prop('stickySign', [-6.2, 0, -36.5], { text: 'BANK\nUP ↑', color: 'yellow', yaw: 0.2 }),
        prop('plant', [12.6, 0, 2.4], { scale: 2.2 }),
      ];
    },
  },

  /* 13 ─ Exit Interview ─────────────────────────────────────────────────── */
  {
    id: 'exit-interview', name: 'Exit Interview', par: 4, floor: 3,
    blurb: 'Through the wedged-open door, up the switchback ramps beside the stairwell, or chip straight up the landings.',
    landmark: 'The stairwell and the exit door',
    tee: [0, 0],
    goal: { type: 'cup', x: 0, z: -52, y: 2.4, r: 0.2 },
    bounds: [-14, -60, 14, 4],
    route: [[0, 0], [0, -10], [-10, -14], [-10, -30], [0, -32], [10, -32], [10, -45], [0, -52]],
    light: 'cool',
    perks: [{ id: 'past-the-wedge', x: -1.6, z: -13.6, lift: 0.25 }, { id: 'lobby-corner', x: -10.5, z: -6, lift: 0.25 }],
    fire: [[-12.6, 0, 2.6], [12.6, 0, 2.6], [-12.4, 2.4, -57.6], [12.4, 2.4, -57.6], [-12.6, 0.8, -40]],
    build: () => [
      floor(-14, -12, 14, 4, { mat: 'carpetGrey' }),
      floor(-14, -28, 2, -12, { mat: 'carpetGrey' }),
      ...room(-14, -60, 14, 4, { mat: 'wallStair' }),
      // The doorway wall, the door held open by a giant rubber wedge.
      wall(-14, -10, -4, -10, { mat: 'wallStair' }), wall(4, -10, 14, -10, { mat: 'wallStair' }),
      box([0, 17.5, -10], [4, 8.5, 0.3], 'wallStair', { surface: 'plastic', fade: true, tag: 'wall' }),
      ramp([-1.6, -9.6, 0], [-1.6, -12.2, 0.55], 1.8, { mat: 'rubber', surface: 'plastic', tag: 'wedge' }),
      box([4.3, 4.5, -7.6], [0.12, 4.5, 2.1], 'door', { surface: 'wood', fade: true, tag: 'door' }),
      prop('doorHardware', [4.3, 4.2, -5.6]),
      prop('exitSign', [0, 9.6, -9.6]),
      // Switchback: ramp A up the left, landing, ramp B east, landing, ramp C up to the top.
      ramp([-10.5, -16, 0], [-10.5, -28.05, 0.8], 7, { mat: 'concrete', surface: 'carpet' }),
      box([-6.5, 0.4, -32], [7.5, 0.4, 4], 'concrete', { surface: 'carpet', tag: 'landing' }),
      box([-3.5, 0.4, -40], [10.5, 0.4, 4], 'concrete', { surface: 'carpet', tag: 'landing' }),
      box([4, 0.4, -32], [3, 0.4, 4], 'concrete', { surface: 'carpet', tag: 'landing' }),
      ramp([-1, -32, 0.8], [7.05, -32, 1.6], 8, { mat: 'concrete', surface: 'carpet' }),
      box([10.5, 0.8, -32], [3.5, 0.8, 4], 'concrete', { surface: 'carpet', tag: 'landing' }),
      box([10.5, 0.8, -40], [3.5, 0.8, 4], 'concrete', { surface: 'carpet', tag: 'landing' }),
      ramp([10.5, -36, 1.6], [10.5, -44.05, 2.4], 7, { mat: 'concrete', surface: 'carpet' }),
      box([0, 1.2, -52], [14, 1.2, 8], 'concrete', { surface: 'carpet', tag: 'landing' }),
      prop('stepNosing', [0, 0, 0], { edges: [[-13, -28, -1, -28, 0.8], [-13, -44, 7, -44, 2.4], [7, -28, 13, -28, 1.6]] }),
      // The stairwell: an open well with guard rails and a kick rail.
      ...guardRail([2.15, -12.15], [13.6, -12.15]), ...guardRail([2.15, -12.15], [2.15, -27.7]),
      wall(1.8, -27.9, 14, -27.9, { h: 2.6, t: 0.4, mat: 'concrete', surface: 'plastic', fade: false, tag: 'balustrade' }),
      prop('stairwell', [8, 0, -20], { w: 12, d: 16 }),
      prop('sign', [13.65, 8, -40], { yaw: -Math.PI / 2, text: 'EXIT INTERVIEW', sub: 'Up the stairs, past HR', w: 9, h: 2.4 }),
      prop('stickySign', [-7.5, 0.8, -30.5], { text: 'SWITCH\nBACK →', color: 'yellow', yaw: 0.15 }),
      prop('plant', [-12.4, 2.4, -57.6], { scale: 2.2 }),
    ],
  },

  /* 14 ─ Expense Report ─────────────────────────────────────────────────── */
  {
    id: 'expense-report', name: 'Expense Report', par: 3, floor: 3,
    blurb: 'Round the binder to the sloped calculator tray, or ride the curved receipt rail straight in.',
    landmark: 'The giant calculator',
    tee: [0, 0],
    goal: { type: 'cup', x: -2, z: -29, y: 'auto', r: 0.2 },
    bounds: [-12, -40, 12, 4],
    route: [[0, 0], [8, -8], [8, -19], [0, -22], [-2, -29]],
    light: 'warm',
    perks: [{ id: 'receipt-rail', x: -6.6, z: -13, lift: 0.25 }],
    fire: [[-8, 3.3, -38.5], [8.5, 3.3, -38.5], [-10, 0.2, 2.4], [10.6, 0.2, 2.4], [1.6, 2.9, -11.4]],
    build: () => {
      // The calculator tray rises from the floor and tilts across; the cup sits on level ground.
      const tray = flatCore((x, z) => {
        const t = clamp01((-22 - z) / 12);
        return t * (1.6 + 0.45 * (x + 2) / 6);
      }, -2, -29, 1.4, 2.4);
      // The receipt rail: a curved, rounded trough round the binder.
      const rail = (x, z) => {
        // centre line: an arc of radius 9 round (2, -13), from the tee side to the tray front
        const dx = x - 2, dz = z + 13;
        const ang = Math.atan2(dz, dx); // π at (−7, −13)
        const onArc = ang > Math.PI * 0.42 || ang < -Math.PI * 0.62;
        const d = Math.abs(Math.hypot(dx, dz) - 8.6);
        const lip = 0.55 * ss(0.85, 2.0, d) * (1 - ss(2.4, 3.6, d));
        const ends = ss(-4.5, -7, z) * ss(-22, -19.5, z);
        return onArc ? lip * ends : 0;
      };
      return [
        floor(-12, -22, 12, 4, { mat: 'carpetBlue' }),
        heightfield(-12, -34, 12, -22, tray, { mat: 'trayPlastic', surface: 'plastic', tag: 'tray' }),
        heightfield(-12, -22, 0, -4, rail, { mat: 'carpetBlue', surface: 'paper', tag: 'rail' }),
        // The calculator itself, the full width of the room behind its tray.
        box([0, 1.6, -37], [12, 1.6, 3], 'calc', { surface: 'plastic', fade: true, tag: 'calculator' }),
        prop('calculator', [0, 3.2, -37], { w: 24, d: 6 }),
        prop('trayLines', [0, 0, -28], { x0: -12, x1: 12, z0: -34, z1: -22 }),
        // The expense binder that blocks the direct line.
        box([1.6, 1.4, -13], [4.2, 1.4, 2.6], 'binder', { surface: 'plastic', tag: 'binder' }),
        prop('binder', [1.6, 2.8, -13], { w: 8.4, d: 5.2 }),
        prop('receiptStrip', [0, 0, 0], { c: [2, -13], r: 8.6, a0: Math.PI * 0.42, a1: Math.PI * 1.38 }),
        ...room(-12, -40, 12, 4, { mat: 'wallWarm' }),
        prop('sign', [0, 10, -39.65], { text: 'EXPENSE REPORT', sub: 'Itemise every stroke', w: 11, h: 2.6 }),
        prop('stickySign', [-10.2, 0, -3.6], { text: 'RECEIPT\nRAIL ↶', color: 'pink', yaw: 0.4 }),
        prop('plant', [-10, 0, 2], { scale: 2.4 }),
      ];
    },
  },

  /* 15 ─ Open Enrollment ────────────────────────────────────────────────── */
  {
    id: 'open-enrollment', name: 'Open Enrollment', par: 5, floor: 3,
    blurb: 'Two gaps in the supply annex: roll the rolled-blueprint bridges or carry them. Misses land on low ledges.',
    landmark: 'The rolled blueprint bridges',
    tee: [0, 0],
    goal: { type: 'cup', x: 4, z: -94, y: 0, r: 0.2 },
    bounds: [-14, -104, 14, 4],
    route: [[0, 0], [-4.5, -14], [-4.5, -38], [4.5, -52], [4.5, -76], [4, -94]],
    light: 'warm',
    perks: [{ id: 'low-ledge', x: 6, z: -25, lift: 0.25 }, { id: 'annex-corner', x: 9.5, z: -10, lift: 0.25 }],
    fire: [[-13, 8, -12], [13, 8, -46], [-13, 8, -82], [13, 8, -98], [-9, 0, 1.5]],
    build: () => {
      const bridge = (x, z0, z1) => [
        box([x, -0.06, (z0 + z1) / 2], [1.5, 0.06, (z1 - z0) / 2 + 0.3], 'blueprint', { surface: 'paper', tag: 'bridge' }),
        capsule([x - 1.5, 0.16, z0 - 0.2], [x - 1.5, 0.16, z1 + 0.2], 0.16, 'blueprintRoll', { surface: 'paper', tag: 'roll' }),
        capsule([x + 1.5, 0.16, z0 - 0.2], [x + 1.5, 0.16, z1 + 0.2], 0.16, 'blueprintRoll', { surface: 'paper', tag: 'roll' }),
        prop('blueprintBridge', [x, 0, (z0 + z1) / 2], { len: z1 - z0 }),
      ];
      return [
        floor(-14, -22, 14, 4, { mat: 'carpetWarm' }),
        floor(-14, -60, 14, -34, { mat: 'carpetWarm' }),
        floor(-14, -104, 14, -72, { mat: 'carpetWarm' }),
        // The gaps: low recovery ledges a step down, with a ramp back up on the far side.
        floor(-14, -34, 14, -22, { y: -1, mat: 'concrete', surface: 'carpet' }),
        floor(-14, -72, 14, -60, { y: -1, mat: 'concrete', surface: 'carpet' }),
        ramp([11, -24, -1], [11, -34.05, 0], 5, { mat: 'manila', surface: 'paper' }),
        ramp([-11, -62, -1], [-11, -72.05, 0], 5, { mat: 'manila', surface: 'paper' }),
        ...bridge(-4.5, -34, -22), ...bridge(4.5, -72, -60),
        ...room(-14, -104, 14, 4, { mat: 'wallWarm' }),
        // Supply annex shelving and boxes, against the walls.
        box([-13, 4, -12], [1.0, 4, 8], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        box([13, 4, -46], [1.0, 4, 8], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        box([-13, 4, -82], [1.0, 4, 8], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        box([13, 4, -96], [1.0, 4, 6], 'shelfUnit', { surface: 'wood', fade: true, tag: 'shelf' }),
        prop('supplyShelf', [-12, 0, -12], { side: 1, len: 16, h: 8 }), prop('supplyShelf', [12, 0, -46], { side: -1, len: 16, h: 8 }),
        prop('supplyShelf', [-12, 0, -82], { side: 1, len: 16, h: 8 }), prop('supplyShelf', [12, 0, -96], { side: -1, len: 12, h: 8 }),
        stack({ x: 8.5, z: -46, w: 3, d: 3, h: 1.4, mat: 'cardboard', surface: 'paper' }),
        stack({ x: -8, z: -84, w: 3.4, d: 3, h: 1.2, mat: 'cardboard', surface: 'paper' }),
        prop('blueprintRolls', [-9, 0, -2]),
        prop('sign', [0, 10, -103.65], { text: 'OPEN ENROLLMENT', sub: 'Choose your plan by Friday', w: 12, h: 2.6 }),
        prop('stickySign', [-7.6, 0, -19.6], { text: 'BRIDGE\n↑', color: 'yellow', yaw: 0.1 }),
        prop('stickySign', [7.6, 0, -57.6], { text: 'BRIDGE\n↑', color: 'yellow', yaw: -0.1 }),
      ];
    },
  },

  /* 16 ─ Water Cooler ───────────────────────────────────────────────────── */
  {
    id: 'water-cooler', name: 'Water Cooler', par: 3, floor: 3,
    blurb: 'A cross-sloped green inside a marked spill perimeter: putt the dry gap or chip over the puddles.',
    landmark: 'The water cooler and its curved counter',
    tee: [0, 0],
    goal: { type: 'cup', x: 2, z: -25, y: 'auto', r: 0.2 },
    bounds: [-12, -38, 12, 4],
    route: [[0, 0], [0, -12], [0, -17], [2, -25]],
    light: 'cool',
    hazards: [{ id: 'water', label: 'Water spill', shape: 'circles', top: 0, circles: COOLER_RING }],
    perks: [{ id: 'mound-left', x: -3.5, z: -21, lift: 0.25 }],
    fire: [[-8.6, 6.4, -32.4], [8.6, 6.4, -32.4], [-10.6, 0, 2.4], [10.4, 0, 2.4], [-5.4, 6.4, -34.4]],
    build: () => {
      // A mound inside the puddle ring, higher on the right: every putt breaks left.
      const green = flatCore((x, z) => {
        const rr = Math.min(1, Math.hypot(x / 7, (z + 24) / 6.8));
        const w = Math.cos(rr * Math.PI / 2) ** 2;
        return w * (0.5 + 0.45 * (x / 7));
      }, 2, -25, 1.3, 2.6);
      return [
        floor(-12, -38, 12, 4, { mat: 'tileBlue', surface: 'tile' }),
        heightfield(-9, -33, 9, -15, green, { mat: 'tileBlue', surface: 'tile', tag: 'green' }),
        prop('spill', [0, 0.004, 0], { circles: COOLER_RING, kind: 'water' }),
        // The curved countertop behind the green, and the cooler on its end.
        ...Array.from({ length: 7 }, (_, i) => {
          const a = -0.95 + (i * 1.9) / 6;
          return box([Math.sin(a) * 12.0, 3.2, -24 - Math.cos(a) * 11.4], [2.05, 3.2, 1.4], 'counter', { yaw: -a, surface: 'plastic', fade: true, tag: 'counter' });
        }),
        prop('curvedCounterTop', [0, 6.4, -24], { rx: 12.0, rz: 11.4, a0: -1.12, a1: 1.12, depth: 3.0 }),
        prop('cooler', [0, 6.4, -35.2], { scale: 1.3, big: true }),
        prop('wetFloor', [-3.6, 0, -15], { yaw: 0.3 }), prop('wetFloor', [3.6, 0, -15], { yaw: -0.3 }),
        ...room(-12, -38, 12, 4, { mat: 'wallMint' }),
        prop('sign', [0, 11, -37.65], { text: 'WATER COOLER', sub: 'Gossip-free zone', w: 10, h: 2.6 }),
        prop('stickySign', [-2.2, 0, -12.6], { text: 'DRY\nGAP ↑', color: 'yellow', yaw: 0.1 }),
        prop('plant', [10.4, 0, 2.4], { scale: 2.2 }),
      ];
    },
  },

  /* 17 ─ Corner Office ──────────────────────────────────────────────────── */
  {
    id: 'corner-office', name: 'Corner Office', par: 5, floor: 3,
    blurb: 'Z-fold through the bookcases over the creased rug, or take the ramp onto the straight window ledge.',
    landmark: 'The corner office window ledge',
    tee: [-6, 0],
    goal: { type: 'cup', x: 3, z: -92, y: 0, r: 0.2 },
    bounds: [-16, -100, 16, 4],
    route: [[-6, 0], [8.5, -16], [8.5, -30], [-11, -44], [-11, -56], [8.5, -68], [8.5, -80], [3, -92]],
    light: 'executive',
    perks: [{ id: 'reading-corner', x: -12, z: -14, lift: 0.25 }, { id: 'bookcase-nook', x: 2, z: -21, lift: 0.25 }],
    fire: [[-11, 8, -94], [-14.6, 0, -20], [-14.6, 0, -64], [6, 0, -4.6], [-13.8, 0, 2.4]],
    build: () => {
      // The z-fold crease: a mountain fold running across the middle bay.
      const crease = (x, z) => {
        const ax = -16, az = -25, bx = 11.5, bz = -50;
        const L = Math.hypot(bx - ax, bz - az);
        const d = Math.abs((x - ax) * (bz - az) / L - (z - az) * (bx - ax) / L);
        const t = clamp01(d / 4.2);
        return 0.75 * Math.cos(t * Math.PI / 2) ** 2;
      };
      return [
        floor(-16, -25, 16, 4, { mat: 'carpetExec' }),
        floor(-16, -100, 16, -50, { mat: 'carpetExec' }),
        floor(11.5, -50, 16, -25, { mat: 'carpetExec' }),
        heightfield(-16, -50, 11.5, -25, crease, { mat: 'rugCrease', surface: 'carpet', tag: 'crease' }),
        ...room(-16, -100, 16, 4, { mat: 'wallExec' }),
        // The window ledge: a straight, raised, narrow shortcut along the glass.
        ramp([13.75, -1, 0], [13.75, -10.2, 1.0], 4.3, { mat: 'woodLight', surface: 'wood' }),
        box([13.75, 0.5, -51], [2.15, 0.5, 41], 'woodLight', { surface: 'wood', tag: 'ledge' }),
        prop('window', [15.65, 9, -50], { yaw: -Math.PI / 2, w: 90, h: 12, city: true }),
        // Bookcases fold the floor route into a Z.
        wall(-16, -25, 6, -25, { h: 3.2, t: 0.9, mat: 'woodDark', surface: 'wood', fade: false, tag: 'bookcase' }),
        wall(-6, -50, 11.6, -50, { h: 3.2, t: 0.9, mat: 'woodDark', surface: 'wood', fade: false, tag: 'bookcase' }),
        wall(-16, -75, 6, -75, { h: 3.2, t: 0.9, mat: 'woodDark', surface: 'wood', fade: false, tag: 'bookcase' }),
        prop('bookRow', [-5, 3.2, -25], { w: 22 }), prop('bookRow', [2.8, 3.2, -50], { w: 17.6 }), prop('bookRow', [-5, 3.2, -75], { w: 22 }),
        // The corner desk and its big chair, far from the line.
        ...desk({ x: -11, z: -94, w: 9, d: 9, h: 8, mat: 'woodDark', legMat: 'woodDark', leg: 0.9 }),
        prop('nameplate', [-11, 8, -90.5], { text: 'CORNER OFFICE' }), prop('deskLamp', [-14, 8, -96]),
        prop('plant', [-14, 0, -60], { scale: 2.6 }), prop('plant', [6, 0, -4.6], { scale: 2.4 }),
        prop('stickySign', [10.6, 0, -2.6], { text: 'LEDGE\nRAMP →', color: 'yellow', yaw: -0.3 }),
        prop('sign', [-15.65, 9, -36], { yaw: Math.PI / 2, text: 'CORNER OFFICE', sub: 'Knock first', w: 9, h: 2.4 }),
      ];
    },
  },

  /* 18 ─ Clocking Out ───────────────────────────────────────────────────── */
  {
    id: 'clocking-out', name: 'Clocking Out', par: 4, floor: 'roof',
    blurb: 'The rooftop finale: one long shot over the roof crease, then a gently breaking green by the time clock.',
    landmark: 'The rooftop time clock',
    tee: [0, 0],
    goal: { type: 'cup', x: -4, z: -70, y: 'auto', r: 0.2 },
    bounds: [-16, -80, 16, 6],
    route: [[0, 0], [0, -20], [0, -46], [-4, -70]],
    light: 'roof',
    perkEligible: false,
    hazards: [{ id: 'crease', label: 'Roof crease', shape: 'box', c: [0, -1.1, -31], h: [16, 0.45, 5] }],
    fire: [[-12.5, 2.8, -10], [12.5, 2.8, -16], [12.5, 2.4, -50], [-13, 0, -48], [9.5, 6, -76.4]],
    build: () => {
      const green = flatCore((x, z) => {
        const t = ss(-58, -62.5, z);
        return t * (0.42 + 0.34 * (x / 16) + 0.08 * Math.sin((z + 58) * 0.35));
      }, -4, -70, 1.4, 2.6);
      return [
        floor(-16, -26, 16, 6, { mat: 'roofDeck' }),
        floor(-16, -58, 16, -36, { mat: 'roofDeck' }),
        floor(-16, -36, 16, -26, { y: -1.4, mat: 'gravel', surface: 'carpet', thick: 0.6 }),
        heightfield(-16, -80, 16, -58, green, { mat: 'roofGreen', tag: 'green' }),
        prop('creaseFill', [0, -1.4, -31], { w: 32, d: 10 }),
        // Parapets.
        wall(-16, 6, 16, 6, { h: 2.2, t: 0.8, mat: 'parapet', fade: false }), wall(-16, -80, 16, -80, { h: 2.2, t: 0.8, mat: 'parapet', fade: false }),
        wall(-16, -80, -16, 6, { h: 2.2, t: 0.8, mat: 'parapet', fade: false }), wall(16, -80, 16, 6, { h: 2.2, t: 0.8, mat: 'parapet', fade: false }),
        // Rooftop kit, all off the line.
        box([-12.5, 1.4, -10], [2.6, 1.4, 3.2], 'hvac', { surface: 'metal', tag: 'hvac' }), prop('hvacFan', [-12.5, 2.8, -10]),
        box([12.5, 1.4, -16], [2.6, 1.4, 3.2], 'hvac', { surface: 'metal', tag: 'hvac' }), prop('hvacFan', [12.5, 2.8, -16]),
        box([12.5, 1.2, -50], [2.4, 1.2, 4], 'hvac', { surface: 'metal', tag: 'hvac' }),
        // The time clock: the finale's landmark, behind the green.
        box([9.5, 3, -76.4], [2.4, 3, 1.4], 'timeClock', { surface: 'metal', tag: 'clock' }),
        prop('timeClock', [9.5, 6, -76.4], { w: 4.8, h: 6 }),
        prop('skyline', [0, 0, -140], { w: 260, h: 70 }),
        prop('sign', [-9, 4.6, -79.2], { text: 'CLOCKING OUT', sub: 'Last one out, turn off the lights', w: 11, h: 2.6, standing: true }),
        prop('stickySign', [-6.4, 0, -21.6], { text: 'CARRY\nTHE CREASE', color: 'pink', yaw: 0.2 }),
      ];
    },
  },
];

/* ── layout: holes sit side by side, one strip per floor ─────────────────── */

const FLOOR_Z = { 1: 0, 2: -600, 3: -1200, roof: -1800 };

function layoutOrigins(defs) {
  const origins = [];
  const x = {};
  for (const d of defs) {
    const fl = d.floor;
    const ox = (x[fl] ?? 0) - d.bounds[0];
    origins.push([ox, FLOOR_Z[fl]]);
    x[fl] = ox + d.bounds[2] + 10;
  }
  return origins;
}

/** Height of the walkable top under local (x, z) among a hole's prims (heightfields, level boxes, cylinders), below `below`. */
function surfaceY(prims, x, z, below = 3) {
  let best = -Infinity;
  for (const p of prims) {
    if (!p.collide) continue;
    let top = -Infinity;
    if (p.prim === 'heightfield') {
      const fx = (x - p.x0) / p.cell, fz = (z - p.z0) / p.cell;
      if (fx < 0 || fz < 0 || fx > p.nx || fz > p.nz) continue;
      const ix = Math.min(p.nx - 1, Math.floor(fx)), iz = Math.min(p.nz - 1, Math.floor(fz));
      const u = fx - ix, w = fz - iz, W = p.nx + 1;
      const ha = p.h[iz * W + ix], hb = p.h[iz * W + ix + 1], hc = p.h[(iz + 1) * W + ix], hd = p.h[(iz + 1) * W + ix + 1];
      top = u >= w ? ha + (hb - ha) * u + (hd - hb) * w : ha + (hc - ha) * w + (hd - hc) * u;
    } else if (p.prim === 'box' && !p.yaw && !p.pitch && !p.roll) {
      if (Math.abs(x - p.c[0]) <= p.h[0] && Math.abs(z - p.c[2]) <= p.h[2]) top = p.c[1] + p.h[1];
    } else if (p.prim === 'cyl') {
      if (Math.hypot(x - p.c[0], z - p.c[2]) <= p.r) top = p.c[1] + p.hy;
    }
    if (top <= below && top > best) best = top;
  }
  return best;
}

// Cups and perk anchors on terrain are set at the true surface height.
for (const d of HOLE_DEFS) {
  const prims = d.build();
  if (d.goal.type === 'cup' && d.goal.y === 'auto') d.goal = { ...d.goal, y: Math.round(surfaceY(prims, d.goal.x, d.goal.z) * 1e4) / 1e4 };
  for (const p of d.perks || []) {
    if (p.lift !== undefined) p.at = [p.x, Math.round((surfaceY(prims, p.x, p.z, p.below ?? 3) + p.lift) * 1e4) / 1e4, p.z];
  }
}

const ORIGINS = layoutOrigins(HOLE_DEFS);

// Each front-nine fan sweeps across a route. The stand is off the direct
// putt line so timing a chip and staying low are both viable.
const FAN_POSITIONS = {
  reception: [-2.3, -11.5, 1.85],
  cubicles: [-2.8, -13.4, 1.90],
  breakroom: [9.5, -15, -1.22],
  'going-up': [2.45, -15.4, -1.24],
  'copy-room': [-3.3, -32.2, 1.92],
  filing: [0.9, -13.1, -1.32],
  vent: [3.0, -11.8, -1.50],
  boardroom: [8.3, -10, 1.85],
  executive: [-2.6, -13.0, 1.76],
};

function shiftPrim(p, ox, oz) {
  const s = { ...p };
  if (p.prim === 'box' || p.prim === 'cyl') s.c = [p.c[0] + ox, p.c[1], p.c[2] + oz];
  else if (p.prim === 'capsule') { s.a = [p.a[0] + ox, p.a[1], p.a[2] + oz]; s.b = [p.b[0] + ox, p.b[1], p.b[2] + oz]; }
  else if (p.prim === 'heightfield') { s.x0 = p.x0 + ox; s.z0 = p.z0 + oz; }
  else if (p.prim === 'prop') {
    s.at = [p.at[0] + ox, p.at[1], p.at[2] + oz];
    if (p.params?.circles) s.params = { ...p.params, circles: p.params.circles.map(([x, z, r]) => [x + ox, z + oz, r]) };
  }
  return s;
}

function toCollider(p) {
  if (p.prim === 'box') return { type: 'box', c: p.c, h: p.h, yaw: p.yaw, pitch: p.pitch, roll: p.roll, surface: p.surface, tag: p.tag };
  if (p.prim === 'cyl') return { type: 'cyl', c: p.c, r: p.r, hy: p.hy, surface: p.surface, tag: p.tag };
  if (p.prim === 'heightfield') return { type: 'heightfield', x0: p.x0, z0: p.z0, cell: p.cell, nx: p.nx, nz: p.nz, h: p.h, base: p.base, surface: p.surface, tag: p.tag };
  return { type: 'capsule', a: p.a, b: p.b, r: p.r, surface: p.surface, tag: p.tag };
}


/** Everything a hole needs, in world units, ready for the renderer and the physics. */
// One-hole party challenge. Its results stay separate from the office scorecards.
const INK_SPILL = [[-6.9, -10, 2.1], [-4.7, -10.4, 1.4], [-3.3, -9.7, 0.65], [-2.4, -10.5, 0.24]];
export const DOODLE = {
  id: 'doodle', name: 'Doodle Break', floor: 1, par: 3, light: 'warm',
  blurb: 'Bank off the eraser or chip past the coffee. Use the folded ramp to reach the mint page.',
  landmark: 'The illustrator’s sketchbook',
  tee: [0, 0], goal: { type: 'cup', x: 0, y: 0.48, z: -24, r: 0.23 },
  bounds: [-15, -31, 15, 6], route: [[0, 0], [0, -11], [0, -19], [0, -24]],
  hazards: [{ id: 'spill', label: 'Coffee spill', shape: 'circles', top: 0, circles: INK_SPILL }],
  build: () => [
    box([0, -1.08, -12.5], [15, 0.65, 18.5], 'woodLight', { surface: 'wood', tag: 'table' }),
    box([0, -0.215, -12.5], [8, 0.215, 17], 'napkin', { surface: 'paper', tag: 'page' }),
    stack({ x: 0, z: -24, w: 10, d: 10, h: 0.48, mat: 'mintPage', tag: 'green' }),
    ramp([0, -14, 0], [0, -19, 0.48], 5, { mat: 'sticky', surface: 'paper' }),
    prop('folds', [0, 0, -16.5], { w: 5, l: 5 }),
    box([4.1, 0.56, -10], [1.05, 0.56, 3.2], 'eraser', { yaw: -0.32, surface: 'plastic', tag: 'eraser' }),
    capsule([-6.9, 0.34, -1], [-6.9, 0.34, -7], 0.32, 'sticky', { surface: 'wood', tag: 'pencil' }),
    cyl([-10.6, 1.57, -10], 2.4, 2, 'mugRed', { surface: 'plastic', tag: 'mug' }),
    prop('spill', [0, 0.008, 0], { circles: INK_SPILL }),
    box([10, -0.14, -24], [4.5, 0.29, 5], 'manila', { surface: 'paper', tag: 'pad' }),
    prop('studio', [0, 0, 0]), prop('artist', [4, 0, -32], { job: 'draw' }),
    prop('plant', [-12, -0.43, -26], { scale: 4 }),
    prop('deskLamp', [12, -0.43, -13], { scale: 3 }),
  ],
};

export function buildHole(index) {
  const d = index === DOODLE.id ? DOODLE : HOLE_DEFS[index];
  if (!d) throw new Error(`no hole ${index}`);
  const [ox, oz] = d === DOODLE ? [0, 0] : ORIGINS[index];
  const local = d.build();
  const fanPosition = FAN_POSITIONS[d.id];
  let fan = null;
  if (fanPosition) {
    const [x, z, yaw] = fanPosition;
    const y = surfaceY(local, x, z, 1);
    // The grille towers over a 0.8-unit player. Keep the low stand narrow
    // so players can still putt past it and under the sweeping head.
    const scale = 2.8, hub = 0.8 * scale, radius = 0.555 * scale;
    fan = { id: 'paper-fan', shape: 'fan', c: [x + ox, y + hub, z + oz], scale, yaw, sweep: 0.45, phase: index * 0.73, range: 6.5, label: 'Oscillating fan' };
    local.push(
      cyl([x, y + 0.13, z], 0.89, 0.18, 'fanBase', { surface: 'plastic', tag: 'fan' }),
      cyl([x, y + hub / 2, z], 0.22, hub / 2, 'chrome', { surface: 'metal', tag: 'fan' }),
      // Static collision envelope includes the head's full oscillation.
      box([x, y + hub, z], [radius, radius, 0.28 * scale + radius * Math.sin(fan.sweep)], 'chrome', { yaw, surface: 'metal', tag: 'fan', hidden: true }),
      prop('paperFan', [x, y + hub, z], fan),
    );
  }
  const prims = local.map((p) => shiftPrim(p, ox, oz));
  const g = d.goal;
  const goal = g.type === 'cup'
    ? { ...g, x: g.x + ox, z: g.z + oz }
    : { ...g, c: [g.c[0] + ox, g.c[1], g.c[2] + oz] };
  const hazards = (d.hazards || []).map((h) => (h.shape === 'circles'
    ? { ...h, circles: h.circles.map(([x, z, r]) => [x + ox, z + oz, r]) }
    : { ...h, c: [h.c[0] + ox, h.c[1], h.c[2] + oz] }));
  const drafts = (d.drafts || []).map((f) => ({ ...f, c: [f.c[0] + ox, f.c[1], f.c[2] + oz] }));
  if (fan) drafts.push(fan);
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
  const perkEligible = d.perkEligible !== false && Boolean(d.perks?.length);
  return {
    index,
    number: d === DOODLE ? 1 : index + 1,
    id: d.id,
    name: d.name,
    par: d.par,
    floor: d.floor,
    blurb: d.blurb,
    teach: d.teach || null,
    landmark: d.landmark,
    light: d.light,
    cutscene: d.cutscene || null,
    arrival: d.arrival || null,
    elevator: d.elevator ? { ...d.elevator, at: [d.elevator.at[0] + ox, d.elevator.at[1] + oz] } : null,
    origin: [ox, oz],
    bounds: [d.bounds[0] + ox, d.bounds[1] + oz, d.bounds[2] + ox, d.bounds[3] + oz],
    prims,
    colliders: prims.filter((p) => p.collide).map(toCollider),
    goal,
    goalPoint,
    cups: (d.cups || []).map((k) => ({ ...k, x: k.x + ox, z: k.z + oz })),
    hazards,
    drafts,
    route,
    tees,
    teeCentre: t,
    killY: -4,
    perkEligible,
    perkAnchors: perkEligible ? (d.perks || []).map((p) => ({ id: p.id, at: [p.at[0] + ox, p.at[1], p.at[2] + oz], route: 'optional' })) : [],
    fireAnchors: (d.fire || []).map(([x, y, z]) => [x + ox, y, z + oz]),
  };
}

export const HOLE_COUNT = HOLE_DEFS.length;
export const COURSE = HOLE_DEFS.map((d, i) => ({ index: i, number: i + 1, id: d.id, name: d.name, par: d.par, floor: d.floor, cutscene: d.cutscene || null, blurb: d.blurb }));
/** Par of the classic front nine (the default nine-hole round). */
export const COURSE_PAR = HOLE_DEFS.slice(0, 9).reduce((a, d) => a + d.par, 0);

export function courseFor(length = ROUND_LENGTH) {
  return COURSE.slice(0, LENGTHS.includes(length) ? length : ROUND_LENGTH).map(h => h.index);
}

export function courseSummary(length) {
  return courseFor(length).map(i => COURSE[i]);
}

export { R as BALL_RADIUS_UNITS };
