/**
 * Origami athletes, drawn from polygons.
 *
 * Everything is paper: flat fills, hard ink creases, no gradients. Each species
 * is a silhouette plus a head shape, and every one shares the same four-limb
 * skeleton, so the animation code is written once and every character gets the
 * same swing, serve and celebration.
 *
 * Coordinates are metres with +y up, origin between the feet. The caller sets
 * the transform (translate to the feet, flip y) and passes pixels-per-metre.
 */

import { facet, shade } from './paper.js';

export const PALETTES = [
  { id: 'cream', paper: '#f8f2e2', shade: '#e7dcc4', accent: '#e4572e', ink: '#232733' },
  { id: 'indigo', paper: '#e2e7f4', shade: '#c6cee3', accent: '#3d5a9b', ink: '#1b2233' },
  { id: 'sage', paper: '#e6efdc', shade: '#cbdcc0', accent: '#6f8f5f', ink: '#22291f' },
  { id: 'rose', paper: '#f8e4e0', shade: '#ecc8c2', accent: '#c8556a', ink: '#2b1e21' },
  { id: 'sand', paper: '#f5e8cd', shade: '#e4d1ac', accent: '#c78b2f', ink: '#2a2318' },
  { id: 'slate', paper: '#e8eaec', shade: '#d0d4d8', accent: '#5c6b7a', ink: '#1c2024' },
];

export const SPECIES = [
  { id: 'crane', label: 'Crane', blurb: 'Long reach, elegant serve.' },
  { id: 'fox', label: 'Fox', blurb: 'Quick feet, sharp angles.' },
  { id: 'frog', label: 'Frog', blurb: 'Low centre, heavy returns.' },
  { id: 'rabbit', label: 'Rabbit', blurb: 'Fastest first step.' },
];

export function paletteOf(index) {
  return PALETTES[Math.abs(Number(index) || 0) % PALETTES.length];
}

export function defaultPose(overrides = {}) {
  return {
    t: 0,
    lean: 0,
    swing: 0,        // 0..1 progress of a swing
    swingSide: 1,    // +1 forehand, -1 backhand
    armR: -0.25,
    armL: 0.35,
    legs: 0,
    squash: 0,
    mood: 'ready',
    racket: true,
    ...overrides,
  };
}

/* ── paper primitives ───────────────────────────────────────────────────── */

/**
 * One folded plate. A paper colour goes through `facet`, so it picks up the
 * light gradient and the crease that makes it read as folded rather than cut;
 * anything already tinted (an ink crease, a glassy racket head) fills flat.
 */
function poly(ctx, points, fill, ink, width = 0.016, opts = {}) {
  if (fill && fill[0] === '#' && opts.flat !== true) {
    facet(ctx, points, {
      fill,
      ink,
      width,
      crease: 0.46,
      lit: opts.lit,
      dim: opts.dim,
      shadow: opts.shadow || 0,
      shadowColor: 'rgba(30,26,22,0.22)',
    });
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (ink) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/** A tapered paper strip between two joints — every limb is one of these. */
function strip(ctx, x1, y1, x2, y2, w1, w2, fill, ink, width = 0.014) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  poly(ctx, [
    [x1 + nx * w1, y1 + ny * w1],
    [x2 + nx * w2, y2 + ny * w2],
    [x2 - nx * w2, y2 - ny * w2],
    [x1 - nx * w1, y1 - ny * w1],
  ], fill, ink, width);
}

function circle(ctx, x, y, r, fill, ink, width = 0.014) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (ink) { ctx.strokeStyle = ink; ctx.lineWidth = width; ctx.stroke(); }
}

/* ── the athlete ────────────────────────────────────────────────────────── */

/**
 * Draw one athlete. `scale` is pixels per metre.
 * `flip` mirrors the figure so both players face the middle of the court.
 */
export function drawAvatar(ctx, avatar, pose = {}, scale = 110, flip = false) {
  const p = paletteOf(avatar?.palette ?? 0);
  const look = defaultPose(pose);
  const species = SPECIES.some((s) => s.id === avatar?.species) ? avatar.species : 'crane';

  ctx.save();
  ctx.translate(0, -look.squash * 0.06);
  if (flip) ctx.scale(-1, 1);

  const ink = p.ink;
  const paper = p.paper;
  const shade = p.shade;
  const accent = p.accent;

  // Legs bend with the lean, and pump while running.
  const stride = Math.sin(look.legs) * 0.32;
  const hipY = 0.76;
  const thigh = 0.36;
  const shin = 0.36;
  const legW = 0.075;

  for (const side of [-1, 1]) {
    const hipX = side * 0.1;
    const swing = side === 1 ? stride : -stride;
    const a1 = swing + look.lean * 0.08;
    const kneeX = hipX + Math.sin(a1) * thigh;
    const kneeY = hipY - Math.cos(a1) * thigh;
    const a2 = a1 - Math.max(0, -swing) * 0.9 - (species === 'frog' ? 0.55 : 0.12);
    const footX = kneeX + Math.sin(a2) * shin;
    const footY = kneeY - Math.cos(a2) * shin;
    const back = side === -1;
    strip(ctx, hipX, hipY, kneeX, kneeY, legW, legW * 0.85, back ? shade : paper, ink);
    strip(ctx, kneeX, kneeY, footX, Math.max(0.03, footY), legW * 0.8, legW * 0.6, back ? shade : paper, ink);
    // Foot: a flat paper wedge, longer on the frog.
    const footLen = species === 'frog' ? 0.2 : 0.14;
    poly(ctx, [
      [footX - 0.04, Math.max(0.01, footY)],
      [footX + footLen, Math.max(0.01, footY) + 0.005],
      [footX + footLen, Math.max(0.01, footY) - 0.05],
      [footX - 0.05, Math.max(0.01, footY) - 0.05],
    ], back ? shade : paper, ink, 0.012);
  }

  // Torso: a folded trapezoid, wider at the shoulders, leaning into the shot.
  const lean = look.lean * 0.09;
  const shoulderY = 1.31;
  const torso = [
    [-0.17 + lean * 0.2, hipY - 0.02],
    [0.17 + lean * 0.2, hipY - 0.02],
    [0.21 + lean, shoulderY],
    [-0.21 + lean, shoulderY],
  ];
  poly(ctx, torso, paper, ink, 0.018, { shadow: 0.04 });
  // The front panel of the chest catches the key light; the far panel falls
  // into shade. Without these two facets the torso is a flat trapezoid.
  poly(ctx, [
    [0.01 + lean * 0.25, hipY + 0.01],
    [0.21 + lean, shoulderY - 0.005],
    [0.04 + lean, shoulderY - 0.005],
    [0.02 + lean * 0.2, hipY + 0.02],
  ], 'rgba(255,255,255,0.22)', null, 0, { flat: true });
  poly(ctx, [
    [-0.17 + lean * 0.2, hipY + 0.01],
    [-0.05 + lean * 0.4, hipY + 0.02],
    [-0.09 + lean, shoulderY - 0.005],
    [-0.21 + lean, shoulderY - 0.005],
  ], 'rgba(35,39,51,0.07)', null, 0, { flat: true });
  // One crease down the chest: the fold that makes it read as paper.
  poly(ctx, [
    [0 + lean * 0.2, hipY],
    [0.02 + lean * 0.6, shoulderY - 0.01],
  ], null, shade, 0.01);

  // Arms. The right arm carries the racket.
  const armW = 0.058;
  const upper = 0.29;
  const fore = 0.27;
  for (const side of [1, -1]) {
    const shoulderX = side * 0.2 + lean;
    const angle = side === 1 ? look.armR : look.armL;
    const bend = side === 1 ? 0.25 : 0.4;
    const elbowX = shoulderX + Math.sin(angle) * upper;
    const elbowY = shoulderY - Math.cos(angle) * upper;
    const handAngle = angle + bend;
    const handX = elbowX + Math.sin(handAngle) * fore;
    const handY = elbowY - Math.cos(handAngle) * fore;
    const back = side === -1;
    strip(ctx, shoulderX, shoulderY, elbowX, elbowY, armW, armW * 0.9, back ? shade : paper, ink);
    strip(ctx, elbowX, elbowY, handX, handY, armW * 0.85, armW * 0.7, back ? shade : paper, ink);

    if (side === 1 && look.racket) {
      drawRacket(ctx, handX, handY, handAngle, accent, ink);
    } else {
      circle(ctx, handX, handY, 0.045, back ? shade : paper, ink, 0.012);
      // A knuckle crease: four pixels that turn a dot into a folded mitt.
      ctx.beginPath();
      ctx.moveTo(handX - 0.03, handY + 0.01);
      ctx.lineTo(handX + 0.03, handY + 0.01);
      ctx.strokeStyle = 'rgba(35,39,51,0.2)';
      ctx.lineWidth = 0.008;
      ctx.stroke();
    }
  }

  drawHead(ctx, species, lean, shoulderY, p, accent);
  ctx.restore();
}

function drawRacket(ctx, x, y, angle, accent, ink) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-angle + Math.PI / 2);
  // Handle.
  poly(ctx, [[-0.02, 0], [0.02, 0], [0.02, 0.16], [-0.02, 0.16]], accent, ink, 0.012);
  // Head: an oval outline with a paper cross.
  ctx.beginPath();
  ctx.ellipse(0, 0.33, 0.115, 0.155, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.02;
  ctx.stroke();
  ctx.lineWidth = 0.008;
  for (let i = -1; i <= 1; i += 1) {
    ctx.beginPath();
    ctx.moveTo(-0.1, 0.33 + i * 0.075);
    ctx.lineTo(0.1, 0.33 + i * 0.075);
    ctx.moveTo(i * 0.06, 0.19);
    ctx.lineTo(i * 0.06, 0.47);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHead(ctx, species, lean, shoulderY, p, accent) {
  const ink = p.ink;
  const paper = p.paper;
  const shade = p.shade;
  const baseX = lean;
  const baseY = shoulderY;

  if (species === 'crane') {
    // Long folded neck, small head, a beak that points at the ball.
    strip(ctx, baseX, baseY, baseX - 0.03, baseY + 0.36, 0.05, 0.038, paper, ink);
    const hx = baseX - 0.03;
    const hy = baseY + 0.42;
    poly(ctx, [[hx - 0.07, hy - 0.05], [hx + 0.07, hy - 0.03], [hx + 0.05, hy + 0.07], [hx - 0.06, hy + 0.06]], paper, ink);
    // Beak.
    poly(ctx, [[hx + 0.05, hy + 0.03], [hx + 0.26, hy - 0.005], [hx + 0.05, hy - 0.03]], accent, ink, 0.012);
    // Red crown.
    poly(ctx, [[hx - 0.05, hy + 0.06], [hx + 0.02, hy + 0.075], [hx - 0.01, hy + 0.115], [hx - 0.06, hy + 0.1]], accent, ink, 0.01);
    circle(ctx, hx + 0.01, hy + 0.02, 0.018, ink, null);
    return;
  }

  if (species === 'fox') {
    const hy = baseY + 0.2;
    // Ears first, so the head covers their bases.
    poly(ctx, [[-0.13, hy + 0.08], [-0.16, hy + 0.33], [-0.02, hy + 0.16]], paper, ink);
    poly(ctx, [[0.1, hy + 0.09], [0.17, hy + 0.32], [0.02, hy + 0.17]], paper, ink);
    poly(ctx, [[-0.1, hy + 0.12], [-0.13, hy + 0.27], [-0.05, hy + 0.17]], accent, ink, 0.008);
    poly(ctx, [[0.07, hy + 0.13], [0.14, hy + 0.26], [0.04, hy + 0.18]], accent, ink, 0.008);
    poly(ctx, [
      [-0.15, hy], [-0.13, hy + 0.17], [0.02, hy + 0.22], [0.16, hy + 0.14],
      [0.17, hy - 0.02], [0.03, hy - 0.12], [-0.13, hy - 0.07],
    ], paper, ink, 0.016);
    // Muzzle + nose.
    poly(ctx, [[0.06, hy + 0.02], [0.25, hy - 0.05], [0.06, hy - 0.1]], shade, ink, 0.01);
    circle(ctx, 0.24, hy - 0.05, 0.022, accent, ink, 0.01);
    circle(ctx, 0.02, hy + 0.07, 0.019, ink, null);
    circle(ctx, -0.09, hy + 0.08, 0.019, ink, null);
    return;
  }

  if (species === 'frog') {
    const hy = baseY + 0.14;
    poly(ctx, [
      [-0.21, hy], [-0.17, hy + 0.16], [0.17, hy + 0.16], [0.21, hy],
      [0.15, hy - 0.12], [-0.15, hy - 0.12],
    ], paper, ink, 0.016);
    // Eyes ride on top.
    for (const side of [-1, 1]) {
      circle(ctx, side * 0.11, hy + 0.18, 0.062, paper, ink, 0.014);
      circle(ctx, side * 0.11 + 0.012, hy + 0.185, 0.026, ink, null);
    }
    poly(ctx, [[-0.11, hy - 0.02], [0.11, hy - 0.02]], null, shade, 0.012);
    return;
  }

  // Rabbit.
  const hy = baseY + 0.18;
  for (const side of [-1, 1]) {
    const tilt = side * 0.08;
    poly(ctx, [
      [-0.045 + side * 0.08 + tilt, hy + 0.1],
      [0.005 + side * 0.08 + tilt * 1.6, hy + 0.3],
      [0.075 + side * 0.08 + tilt * 1.6, hy + 0.29],
      [0.03 + side * 0.08 + tilt, hy + 0.09],
    ], paper, ink, 0.014);
    poly(ctx, [
      [0.0 + side * 0.08 + tilt, hy + 0.14],
      [0.03 + side * 0.08 + tilt * 1.5, hy + 0.26],
      [0.06 + side * 0.08 + tilt * 1.5, hy + 0.255],
      [0.035 + side * 0.08 + tilt, hy + 0.14],
    ], accent, null, 0);
  }
  poly(ctx, [
    [-0.13, hy], [-0.11, hy + 0.14], [0.03, hy + 0.19], [0.14, hy + 0.1],
    [0.15, hy - 0.04], [0.02, hy - 0.13], [-0.12, hy - 0.09],
  ], paper, ink, 0.016);
  circle(ctx, 0.02, hy + 0.06, 0.018, ink, null);
  circle(ctx, -0.085, hy + 0.07, 0.018, ink, null);
  circle(ctx, 0.135, hy - 0.01, 0.02, accent, ink, 0.009);
}

/* ── pose helpers ───────────────────────────────────────────────────────── */

/** Idle breathing, used by menus and the phone's player card. */
export function idlePose(time, extra = {}) {
  return {
    t: time,
    lean: Math.sin(time * 1.3) * 0.08,
    armR: -0.25 + Math.sin(time * 1.9) * 0.05,
    armL: 0.35 + Math.sin(time * 1.9 + 1) * 0.05,
    legs: 0,
    racket: true,
    ...extra,
  };
}

/** A swing arc: wind-up, contact, follow-through, recover. */
export function swingPose(progress, side = 1) {
  const p = Math.max(0, Math.min(1, progress));
  const wind = Math.min(1, p / 0.25);
  const through = Math.max(0, (p - 0.25) / 0.75);
  const from = side > 0 ? -1.1 : 1.6;
  const to = side > 0 ? 1.9 : -1.5;
  const angle = from + (to - from) * (wind * 0.25 + through * 0.75);
  return {
    swing: p,
    swingSide: side,
    armR: angle,
    armL: -angle * 0.25 + 0.3,
    lean: side * 0.35 * Math.sin(p * Math.PI),
    legs: 0,
    squash: Math.sin(p * Math.PI) * 0.5,
    mood: 'hit',
  };
}
