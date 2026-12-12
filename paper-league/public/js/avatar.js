/**
 * Paper League's reusable animal athlete.
 *
 * Six folded animals share one humanoid card rig: the crane, fox, frog, rabbit,
 * moth and tortoise. The head, ear/crest fold, jersey cut and chest emblem are
 * printed panels; everything else — shoulders, elbows, wrists, hips, knees,
 * feet and the ball/racket attachments — is the same skeleton.
 *
 * The figure is drawn in metres with +y up, origin between the feet. Callers
 * set the world transform (feet position, scale, optional mirror). No gradients
 * outside the paper facets: cut edges are cream, creases are darker ink.
 */
import { facet, shade, mix } from './paper.js';
import { animatePaperPose } from './paper-motion.js';
import {
  ATHLETE_LOOKS, BASIC_AVATARS, resolveLook, printedName,
} from '../shared/athlete-looks.js';
import {
  defaultAthletePose, solveAthleteSkeleton, RIG_PROPS,
} from '../shared/athlete-rig.js';
import {
  ATHLETE_ACTIONS, sampleAction, sampleActionProgress, hoopsShotProgress,
} from '../shared/athlete-motion.js';

export const PALETTES = [
  { id: 'cream', paper: '#f8f2e2', shade: '#e7dcc4', accent: '#e4572e', ink: '#232733' },
  { id: 'indigo', paper: '#e2e7f4', shade: '#c6cee3', accent: '#3d5a9b', ink: '#1b2233' },
  { id: 'sage', paper: '#e6efdc', shade: '#cbdcc0', accent: '#6f8f5f', ink: '#22291f' },
  { id: 'rose', paper: '#f8e4e0', shade: '#ecc8c2', accent: '#c8556a', ink: '#2b1e21' },
  { id: 'sand', paper: '#f5e8cd', shade: '#e4d1ac', accent: '#c78b2f', ink: '#2a2318' },
  { id: 'slate', paper: '#e8eaec', shade: '#d0d4d8', accent: '#5c6b7a', ink: '#1c2024' },
];

/** Legacy selector shape: six animals, one per printed look. */
export const SPECIES = ATHLETE_LOOKS.map(({ id, label, blurb }) => ({ id, label, blurb }));
export { ATHLETE_LOOKS, BASIC_AVATARS };

export function paletteOf(index) {
  return PALETTES[Math.abs(Number(index) || 0) % PALETTES.length];
}

export function defaultPose(overrides = {}) {
  return defaultAthletePose({
    squash: 0,
    mood: 'ready',
    racket: false,
    ball: null,
    ...overrides,
  });
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

/* ── paper primitives ───────────────────────────────────────────────────── */

/**
 * Cardstock thickness. Every faceted part is cut from card with a visible edge:
 * the same outline, offset down and away from the light, filled a shade darker
 * and inked, then the face is laid on top. What shows is a thin wall along the
 * lower edges — the sheet reads as card, and the doubled ink is a bolder
 * silhouette at gameplay size. drawAvatar() sets the thickness for the scale it
 * is drawn at, so the wall stays about 1.5 px at range and ~2.5 px up close.
 */
const CARD = { edge: 0.016, dx: 0.55, dy: -1, on: true };

function cardEdge(ctx, points, fill, ink, width) {
  if (!CARD.on || !points || points.length < 3) return;
  const ox = CARD.dx * CARD.edge;
  const oy = CARD.dy * CARD.edge;
  ctx.beginPath();
  ctx.moveTo(points[0][0] + ox, points[0][1] + oy);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0] + ox, points[i][1] + oy);
  ctx.closePath();
  ctx.fillStyle = shade(fill, 0.66);
  ctx.fill();
  if (ink) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = width * 1.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function pathPoints(ctx, points) {
  if (!points || points.length < 3) return false;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  return true;
}

function poly(ctx, points, fill, ink, width = 0.012, opts = {}) {
  if (!points || points.length < 3) return;
  if (fill && fill[0] === '#' && opts.flat !== true) {
    // The card's cut edge first, so the face covers all of it but the wall.
    if (opts.edge !== false) cardEdge(ctx, points, fill, ink, width);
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
  } else {
    if (!pathPoints(ctx, points)) return;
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
  if (opts.cut !== false) cutEdge(ctx, points, width);
}

/** The warm cut edge of cardstock: a fine cream line just inside the ink. */
function cutEdge(ctx, points, width = 0.012) {
  if (!pathPoints(ctx, points)) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,247,225,0.66)';
  ctx.lineWidth = Math.max(0.004, width * 0.42);
  ctx.globalAlpha = 0.6;
  ctx.stroke();
  ctx.restore();
}

function bounds(points) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1, w: Math.max(0.001, x1 - x0), h: Math.max(0.001, y1 - y0) };
}

/**
 * Printed ink grain. At locker size it gives the paper tooth; at a phone-sized
 * gameplay figure the specks are sub-pixel and cost only a clipped loop.
 */
function inkGrain(ctx, points, scale, seed = 1) {
  if (!Number.isFinite(scale) || scale < 48) return;
  const b = bounds(points);
  if (b.w < 0.03 || b.h < 0.03) return;
  const n = Math.min(22, Math.max(6, Math.round(scale * 0.1)));
  ctx.save();
  if (!pathPoints(ctx, points)) { ctx.restore(); return; }
  ctx.clip();
  ctx.fillStyle = 'rgba(31,28,24,0.2)';
  for (let i = 0; i < n; i += 1) {
    const r = Math.sin((i + 1) * 78.233 + seed * 37.71) * 43758.5453;
    const g = Math.sin((i + 2) * 12.9898 + seed * 19.19) * 43758.5453;
    const x = b.x0 + (r - Math.floor(r)) * b.w;
    const y = b.y0 + (g - Math.floor(g)) * b.h;
    const size = 0.0014 + ((i * 17 + seed) % 5) * 0.0007;
    ctx.fillRect(x, y, size * 1.8, size);
  }
  ctx.restore();
}

function strip(ctx, x1, y1, x2, y2, w1, w2, fill, ink, width = 0.012, opts = {}) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const points = [
    [x1 + nx * w1, y1 + ny * w1],
    [x2 + nx * w2, y2 + ny * w2],
    [x2 - nx * w2, y2 - ny * w2],
    [x1 - nx * w1, y1 - ny * w1],
  ];
  poly(ctx, points, fill, ink, width, opts);
  return points;
}

/**
 * A limb folded lengthwise: one strip of card with a valley fold down its
 * middle, so the far half turns away from the light. Two planes per limb is
 * what makes the figure read as folded paper rather than flat cut-outs.
 */
function foldStrip(ctx, x1, y1, x2, y2, w1, w2, fill, ink, width = 0.012) {
  const points = strip(ctx, x1, y1, x2, y2, w1, w2, fill, ink, width);
  const half = [
    [(points[0][0] + points[3][0]) / 2, (points[0][1] + points[3][1]) / 2],
    [(points[1][0] + points[2][0]) / 2, (points[1][1] + points[2][1]) / 2],
    points[2],
    points[3],
  ];
  pathPoints(ctx, half);
  ctx.fillStyle = 'rgba(28,24,40,0.14)';
  ctx.fill();
  ctx.save();
  ctx.strokeStyle = 'rgba(255,246,222,0.55)';
  ctx.lineWidth = Math.max(0.003, width * 0.45);
  ctx.beginPath();
  ctx.moveTo(half[0][0], half[0][1]);
  ctx.lineTo(half[1][0], half[1][1]);
  ctx.stroke();
  ctx.restore();
  return points;
}

function circle(ctx, x, y, r, fill, ink, width = 0.012) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (ink) { ctx.strokeStyle = ink; ctx.lineWidth = width; ctx.stroke(); }
}

/** Darker ink inside a crease, with a pale card edge beside it. */
function crease(ctx, x, y, dx, dy, width, bend, ink, paper) {
  if (!Number.isFinite(bend) || bend < 0.025) return;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const half = Math.max(0.012, width * 1.3);
  ctx.save();
  ctx.globalAlpha = 0.1 + bend * 0.3;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.008;
  ctx.beginPath();
  ctx.moveTo(x - nx * half, y - ny * half);
  ctx.lineTo(x + nx * half, y + ny * half);
  ctx.stroke();
  ctx.globalAlpha = 0.2 + bend * 0.23;
  ctx.strokeStyle = '#ffeeca';
  ctx.lineWidth = 0.006;
  ctx.beginPath();
  ctx.moveTo(x - nx * half + dx * 0.012, y - ny * half + dy * 0.012);
  ctx.lineTo(x + nx * half + dx * 0.012, y + ny * half + dy * 0.012);
  ctx.stroke();
  ctx.restore();
}

function textOnPaper(ctx, text, x, y, size, color, flip, weight = 900, rotate = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotate);
  // The caller is in a y-up space (and may be mirrored for the far player);
  // flip only the text so a jersey number still reads left-to-right.
  ctx.scale(flip ? -1 : 1, -1);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${size}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
  ctx.fillText(String(text), 0, 0);
  ctx.restore();
}

/* ── printed panels ─────────────────────────────────────────────────────── */

function emblem(ctx, kind, x, y, r, color, ink, flip = false) {
  ctx.save();
  ctx.translate(x, y);
  if (flip) ctx.scale(-1, 1);
  if (kind === 'star') {
    const pts = [];
    for (let i = 0; i < 10; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.43 : r;
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    poly(ctx, pts, color, ink, r * 0.11, { cut: false });
  } else if (kind === 'moon') {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.9, 0.2, Math.PI * 1.75);
    ctx.arc(r * 0.28, -r * 0.1, r * 0.62, Math.PI * 1.65, 0.35, true);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = r * 0.12;
    ctx.stroke();
  } else if (kind === 'leaf') {
    poly(ctx, [[0, r], [r * 0.78, 0], [0, -r], [-r * 0.78, 0]], color, ink, r * 0.12, { cut: false });
    ctx.strokeStyle = ink;
    ctx.lineWidth = r * 0.08;
    ctx.beginPath();
    ctx.moveTo(0, r * 0.8);
    ctx.lineTo(0, -r * 0.7);
    ctx.stroke();
  } else if (kind === 'bolt') {
    poly(ctx, [[-r * 0.1, r], [r * 0.72, r * 0.12], [r * 0.14, r * 0.12], [r * 0.3, -r], [-r * 0.72, -r * 0.05], [-r * 0.16, -r * 0.05]], color, ink, r * 0.1, { cut: false });
  } else if (kind === 'ring') {
    circle(ctx, 0, 0, r * 0.78, null, color, r * 0.2);
    circle(ctx, 0, 0, r * 0.28, color, null);
  } else {
    poly(ctx, [[0, r], [r * 0.72, 0], [0, -r], [-r * 0.72, 0]], color, ink, r * 0.12, { cut: false });
  }
  ctx.restore();
}

/* ── the athlete ────────────────────────────────────────────────────────── */

export function drawAvatar(ctx, avatar, pose = {}, scale = 110, flip = false) {
  const look = resolveLook(avatar || {});
  const p = paletteOf(avatar?.palette ?? look.palette);
  const base = defaultPose(pose);
  if (avatar?.hand) base.hand = avatar.hand;
  const animated = animatePaperPose(avatar, base);
  // The account's hand swaps the two action arms and the prop attachment.
  // The jersey number stays unmirrored, so a left-handed player still reads
  // the same printed panel as the locker.
  const leftHanded = animated.hand === 'left';
  if (leftHanded) {
    [animated.armR, animated.armL] = [animated.armL, animated.armR];
    [animated.elbowR, animated.elbowL] = [animated.elbowL, animated.elbowR];
    [animated.wristR, animated.wristL] = [animated.wristL, animated.wristR];
  }
  const view = Number(base.yaw ?? 0);
  const front = Math.cos(view) >= -0.05;
  const back = Math.cos(view) < -0.22;
  const side = Math.sin(view);
  const widthScale = 0.78 + 0.22 * Math.abs(Math.cos(view));
  const ballR = animated.ball?.type === 'tennis' ? RIG_PROPS.tennis : (animated.ball?.radius || RIG_PROPS.basketball);
  const sk = solveAthleteSkeleton({ ...animated, yaw: view, ballRadius: ballR });
  const detail = scale;
  // ~1.5 px of card wall at range, a little more up close (rig units are metres).
  CARD.edge = clamp(1.6 / Math.max(1, Number(scale) || 110), 0.009, 0.02);
  CARD.on = pose.cardEdge !== false;

  const ink = p.ink;
  const paper = p.paper;
  const paperShade = p.shade;
  const accent = p.accent;
  const cream = '#f4e4c4';
  const number = Number.isInteger(avatar?.number) ? avatar.number : look.number;
  const playerName = printedName(avatar || {}, look.label);

  ctx.save();
  ctx.translate(0, -(animated.squash || 0) * 0.025);
  if (flip) ctx.scale(-1, 1);

  const u = clamp(Number(base.unfold ?? 1), 0, 1);
  if (u < 1) drawUnfoldCard(ctx, look, p, u, number, flip, playerName);

  // The body grows out of the flat card. The feet are the hinge, so the feet
  // snap first and the torso finishes the fold.
  const fold = easeOut(clamp((u - 0.14) / 0.86, 0, 1));
  if (u < 0.999) {
    ctx.save();
    ctx.translate(0, (1 - fold) * 0.035);
    ctx.scale(1, 0.06 + 0.94 * fold);
  }

  // Only the Locker canvas supplies an exploded-view amount.
  const exploded = clamp(Number(ctx.canvas?.dataset?.foldExplode) || 0, 0, 1);
  if (exploded) {
    const fit = 1 - exploded * 0.2;
    ctx.translate(0, 0.23 * exploded);
    ctx.scale(fit, fit);

    ctx.save();
    ctx.strokeStyle = 'rgba(83, 58, 38, 0.46)';
    ctx.lineWidth = 0.009;
    ctx.setLineDash([0.022, 0.019]);
    ctx.beginPath();
    for (const [joint, x, y] of [
      [sk.shoulderL, -0.37, 0.04],
      [sk.shoulderR, 0.37, 0.04],
      [sk.hipL, -0.22, -0.24],
      [sk.hipR, 0.22, -0.24],
      [sk.neck, 0, 0.31],
    ]) {
      ctx.moveTo(joint.x, joint.y);
      ctx.lineTo(joint.x + x * exploded, joint.y + y * exploded);
    }
    ctx.stroke();
    ctx.restore();
  }

  const drawPart = (x, y, draw, ...args) => {
    if (!exploded) return draw(ctx, ...args);
    ctx.save();
    ctx.translate(x * exploded, y * exploded);
    draw(ctx, ...args);
    ctx.restore();
  };

  const nearSide = front ? 1 : -1;
  const far = (part) => part * nearSide < 0;

  // Moth wings and the tortoise shell sit behind the torso and are the first
  // silhouette cue from across the room.
  if (look.back === 'wings') drawPart(-0.16, 0.18, drawWings, sk, p, view, detail);
  if (look.back === 'shell') drawPart(-0.46, 0.29, drawShell, sk, p, view, detail, number, playerName);
  if (look.back === 'brush') drawPart(-0.44, -0.02, drawTail, sk, p, view);
  if (look.back === 'tuft') drawPart(-0.44, -0.02, drawTail, sk, p, view, true);

  // Hips and shorts.
  drawShorts(ctx, sk, look, p, widthScale, detail);

  // Far leg, far arm; the painter's order changes with the view.
  const leftFar = far(-1);
  drawPart(-0.22, -0.24, drawLeg, sk, -1, leftFar, look, p, detail);
  drawPart(0.22, -0.24, drawLeg, sk, 1, !leftFar, look, p, detail);
  drawShortsLegs(ctx, sk, p, widthScale);
  const rightFar = far(1);
  drawPart(-0.37, 0.04, drawArm, sk, -1, leftFar, look, p, detail, flip);
  drawTorso(ctx, sk, look, p, widthScale, detail, front, back, number, flip, playerName);
  drawPart(0.37, 0.04, drawArm, sk, 1, !leftFar, look, p, detail, flip);

  // Neck and head. A long crane neck uses the extra neck panel stored in the
  // look, so the head still attaches to the same Neck joint.
  const neckTop = {
    x: sk.neck.x + Math.sin(animated.lean || 0) * 0.02 + side * 0.02,
    y: sk.neck.y + (look.neck || 0.06),
  };
  strip(ctx, sk.neck.x, sk.neck.y - 0.035, neckTop.x, neckTop.y, 0.058, 0.045, paperShade, ink, 0.009);
  if (look.id === 'crane') {
    // The crane's neck is a folded tube with a pale cut edge and a small ruff
    // where the print meets the jersey. Two short crease strokes are enough to
    // keep it from reading as a bare stick.
    strip(ctx, sk.neck.x - 0.018, sk.neck.y - 0.01, neckTop.x - 0.012, neckTop.y - 0.015, 0.014, 0.011, paper, null, 0);
    crease(ctx, sk.neck.x - 0.005, sk.neck.y + 0.02, neckTop.x - sk.neck.x, neckTop.y - sk.neck.y, 0.042, 0.3, ink, paper);
    poly(ctx, [
      [sk.neck.x - 0.085, sk.neck.y + 0.005],
      [sk.neck.x - 0.035, sk.neck.y + 0.09],
      [sk.neck.x + 0.055, sk.neck.y + 0.055],
      [sk.neck.x + 0.028, sk.neck.y - 0.005],
    ], paper, ink, 0.008, { flat: true, cut: false });
  } else {
    crease(ctx, sk.neck.x, sk.neck.y + 0.015, neckTop.x - sk.neck.x, neckTop.y - sk.neck.y, 0.05, 0.26, ink, paper);
  }
  drawPart(0, 0.31, drawHead, neckTop, look, p, view, front, back, side, detail, flip);

  if (animated.racket) {
    const racket = leftHanded ? sk.racketL : sk.racket;
    const angle = leftHanded ? sk.wristAngleL : sk.wristAngleR;
    drawRacket(ctx, racket.x, racket.y, angle, accent, ink, paper);
  }

  // The shooting hand's ball follows the palm attachment: its surface sits on
  // the palm, the fingers are painted over its near edge, and the guide hand
  // is painted over the side, so contact reads as a grip, not a floating prop.
  let ballAt = null;
  if (animated.ball) {
    let b = leftHanded ? sk.ballL : sk.ball;
    // A reference clip can pin the ball to the strings instead of the palm.
    // Games keep the palm attachment so the ball leaves the hand on release.
    if (animated.ballAtRacket && animated.racket) b = leftHanded ? sk.racketFaceL : sk.racketFace;
    if (typeof animated.ballPainter === 'function') {
      animated.ballPainter(ctx, b.x, b.y, ballR, animated.ball.type || 'orange', animated.ball.spin || 0);
    } else {
      drawSimpleBall(ctx, b.x, b.y, ballR, accent, paper, ink, animated.ball.spin || 0);
    }
    ballAt = b;
    if (!(animated.ballAtRacket && animated.racket)) {
      drawGripFingers(ctx, sk, leftHanded, b, ballR, p);
    }
    // The guide palm only joins once the ball is up near it (the lift and set);
    // the gather is one-handed, so a far support arm is not stretched across.
    const guideAt = leftHanded ? sk.handR : sk.handL;
    if (animated.guide !== false && Math.hypot(guideAt.x - b.x, guideAt.y - b.y) <= ballR * 2.8) {
      // Bound to the left wrist so the support hand does not float away from
      // the ball when the arm pose changes. When that arm is on the far side,
      // its forearm is painted over the jersey so the two-hand contact reads.
      const guideHand = leftHanded ? sk.handR : sk.handL;
      const guideElbow = leftHanded ? sk.elbowR : sk.elbowL;
      // The support palm sits on the side of the ball nearest its own wrist,
      // so it stays in contact through the gather and the lift.
      let ox = guideHand.x - b.x;
      let oy = guideHand.y - b.y;
      const od = Math.hypot(ox, oy) || 1;
      ox /= od;
      oy /= od;
      const gx = b.x + ox * ballR * 1.02;
      const gy = b.y + oy * ballR * 1.02;
      if ((leftHanded ? rightFar : leftFar) || od > ballR * 1.4) {
        strip(ctx, guideElbow.x, guideElbow.y, gx, gy, 0.046, 0.04, paperShade, ink, 0.009, { edge: false });
      }
      circle(ctx, gx, gy, 0.032, paper, ink, 0.009);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.006;
      for (let i = -1; i <= 1; i += 1) {
        ctx.beginPath();
        ctx.moveTo(gx + 0.018, gy + i * 0.015);
        ctx.lineTo(gx + 0.048, gy + i * 0.021);
        ctx.stroke();
      }
    }
  }

  inkGrain(ctx, [
    [sk.chest.x - 0.2, sk.chest.y - 0.24],
    [sk.chest.x + 0.2, sk.chest.y - 0.24],
    [sk.chest.x + 0.23, sk.chest.y + 0.04],
    [sk.chest.x - 0.23, sk.chest.y + 0.04],
  ], detail, 3);

  if (u < 0.999) ctx.restore();
  ctx.restore();

  // The attachments, in the caller's frame (the same one the figure was drawn
  // in): a game hands a released ball off from exactly where it was drawn.
  const lift = -(animated.squash || 0) * 0.025;
  const mx = flip ? -1 : 1;
  const tips = leftHanded ? sk.fingertipsL : sk.fingertipsR;
  const face = leftHanded ? sk.racketFaceL : sk.racketFace;
  return {
    racketFace: animated.racket ? { x: face.x * mx, y: face.y + lift } : null,
    ball: ballAt ? { x: ballAt.x * mx, y: ballAt.y + lift } : null,
    ballRadius: ballR,
    fingertips: { x: tips.x * mx, y: tips.y + lift },
    soleL: { x: sk.soleL.x * mx, y: sk.soleL.y + lift },
    soleR: { x: sk.soleR.x * mx, y: sk.soleR.y + lift },
  };
}

/**
 * The shooting fingers over the ball's near edge: three spread fingers and a
 * thumb, folded paper like the mitt, ending on the ball's surface. They are
 * attached to the same palm the ball hangs from, so they cannot drift apart.
 */
function drawGripFingers(ctx, sk, leftHanded, b, r, p) {
  const palm = leftHanded ? sk.palmL : sk.palmR;
  const angle = leftHanded ? sk.wristAngleL : sk.wristAngleR;
  const ink = p.ink;
  // Unit vector palm → ball centre, and its perpendicular.
  let ux = b.x - palm.x;
  let uy = b.y - palm.y;
  const d = Math.hypot(ux, uy) || 1;
  ux /= d;
  uy /= d;
  const vx = -uy;
  const vy = ux;
  // Fingers reach along the wrist direction, wrapping round the ball.
  const fx = Math.sin(angle);
  const fy = -Math.cos(angle);
  const side = fx * vx + fy * vy >= 0 ? 1 : -1;
  for (let i = -1; i <= 1; i += 1) {
    const a0x = palm.x + vx * side * 0.012 * i;
    const a0y = palm.y + vy * side * 0.012 * i;
    // The fingertip lands on the surface, a little round the curve.
    const t = 0.5 + i * 0.21;
    const ex = b.x + (-ux * Math.cos(t) + vx * side * Math.sin(t)) * r * 0.98;
    const ey = b.y + (-uy * Math.cos(t) + vy * side * Math.sin(t)) * r * 0.98;
    strip(ctx, a0x, a0y, ex, ey, 0.016, 0.012, p.paper, ink, 0.007, { edge: false, cut: false });
  }
  // Thumb on the other side of the palm.
  const tx = b.x + (-ux * 0.7 - vx * side * 0.71) * r;
  const ty = b.y + (-uy * 0.7 - vy * side * 0.71) * r;
  strip(ctx, palm.x, palm.y, tx, ty, 0.017, 0.013, p.paper, ink, 0.007, { edge: false, cut: false });
}

function drawUnfoldCard(ctx, look, p, u, number, flip, playerName) {
  ctx.save();
  const k = 1 - u;
  const w = 0.88;
  const h = 0.54;
  const lift = 0.012 + k * 0.008;
  ctx.translate(0, lift);
  ctx.globalAlpha = clamp(1 - u * 0.58, 0.28, 1);
  // A flat printed card on the floor: the portrait has the same jersey, number
  // and emblem as the standing figure, so the rise reads as the same sheet.
  poly(ctx, [[-w / 2, 0], [0, h * 0.2], [w / 2, 0], [0, -h * 0.14]], p.paper, p.ink, 0.012, { flat: true, cut: false });
  poly(ctx, [[-w / 2 + 0.02, 0.005], [0, h * 0.18], [w / 2 - 0.02, 0.005], [0, -h * 0.11]], p.accent, null, 0, { flat: true, cut: false });
  ctx.save();
  ctx.scale(2.15, 2.15);
  poly(ctx, [[-0.15, 0.02], [0.15, 0.02], [0.1, 0.16], [-0.1, 0.16]], p.paper, p.ink, 0.006, { flat: true, cut: false });
  textOnPaper(ctx, number, 0, 0.09, 0.105, p.accent, flip, 900);
  textOnPaper(ctx, playerName, 0, -0.012, playerName.length > 12 ? 0.024 : playerName.length > 9 ? 0.032 : 0.042, p.paper, flip, 800, 0.006);
  emblem(ctx, look.emblem, 0.17, 0.055, 0.022, p.paper, p.ink, flip);
  ctx.strokeStyle = 'rgba(42,43,61,0.25)';
  ctx.lineWidth = 0.006;
  ctx.beginPath();
  ctx.moveTo(-0.16, -0.015);
  ctx.lineTo(0, 0.06);
  ctx.lineTo(0.16, -0.015);
  ctx.stroke();
  ctx.restore();
  ctx.restore();
}

function drawShorts(ctx, sk, look, p, widthScale, detail) {
  const { hips } = sk;
  const w = 0.19 * widthScale;
  const shorts = [
    [hips.x - w, hips.y + 0.12],
    [hips.x + w, hips.y + 0.12],
    [hips.x + w * 1.12, hips.y - 0.13],
    [hips.x + w * 0.28, hips.y - 0.16],
    [hips.x, hips.y - 0.06],
    [hips.x - w * 0.28, hips.y - 0.16],
    [hips.x - w * 1.12, hips.y - 0.13],
  ];
  poly(ctx, shorts, p.ink, p.ink, 0.012);
  // The shorts are a dark navy paper, with the player's accent on the split.
  ctx.save();
  if (!pathPoints(ctx, shorts)) { ctx.restore(); return; }
  ctx.fillStyle = p.ink;
  ctx.globalAlpha = 0.83;
  ctx.fill();
  ctx.restore();
  poly(ctx, [
    [hips.x - w * 0.88, hips.y + 0.07],
    [hips.x - w * 0.95, hips.y - 0.12],
    [hips.x - w * 0.68, hips.y - 0.14],
    [hips.x - w * 0.7, hips.y + 0.07],
  ], p.accent, null, 0, { flat: true, cut: false });
  poly(ctx, [
    [hips.x + w * 0.84, hips.y + 0.07],
    [hips.x + w * 0.95, hips.y - 0.12],
    [hips.x + w * 0.68, hips.y - 0.14],
    [hips.x + w * 0.7, hips.y + 0.07],
  ], p.accent, null, 0, { flat: true, cut: false });
  poly(ctx, [[hips.x - w, hips.y + 0.075], [hips.x + w, hips.y + 0.075], [hips.x + w, hips.y + 0.02], [hips.x - w, hips.y + 0.02]], '#1d2233', null, 0, { flat: true, cut: false });
  const b = { w: w * 2, h: 0.28 };
  inkGrain(ctx, shorts, 80, 7 + b.w);
}

/**
 * The short legs of the uniform, printed on the upper thigh after the leg is
 * drawn. A single dark trapezoid behind the legs was invisible at gameplay
 * size; this gives the shorts a hem and a lit cut edge.
 */
function drawShortsLegs(ctx, sk, p, widthScale) {
  for (const side of [-1, 1]) {
    const hip = side < 0 ? sk.hipL : sk.hipR;
    const knee = side < 0 ? sk.kneeL : sk.kneeR;
    const t = 0.34;
    const x = hip.x + (knee.x - hip.x) * t;
    const y = hip.y + (knee.y - hip.y) * t;
    const w = (0.086 + Math.abs(knee.x - hip.x) * 0.08) * widthScale;
    strip(ctx, hip.x, hip.y + 0.025, x, y, w, w * 0.94, p.ink, p.ink, 0.01);
    strip(ctx, x, y, x + (knee.x - hip.x) * 0.025, y + (knee.y - hip.y) * 0.025, w * 0.94, w * 0.9, '#f4e4c4', p.ink, 0.007);
    // One accent piping on the outside seam.
    const out = side < 0 ? -1 : 1;
    strip(ctx, hip.x + out * w * 0.9, hip.y, x + out * w * 0.84, y - 0.01, 0.012, 0.009, p.accent, null, 0);
    poly(ctx, [
      [hip.x - w * 0.72, hip.y + 0.02],
      [hip.x + w * 0.72, hip.y + 0.02],
      [hip.x + w * 0.54, hip.y + 0.105],
      [hip.x - w * 0.54, hip.y + 0.105],
    ], 'rgba(255,255,255,0.04)', null, 0, { flat: true, cut: false });
  }
  // Close the crotch between the two short legs. Without this gusset the
  // paper pelvis showed through as a pale notch at gameplay size.
  const centre = sk.hips?.x ?? 0;
  const hy = sk.hips?.y ?? 0.5;
  const gw = 0.082 * widthScale;
  poly(ctx, [
    [centre - gw, hy + 0.128],
    [centre + gw, hy + 0.128],
    [centre + gw * 0.72, hy + 0.012],
    [centre, hy - 0.018],
    [centre - gw * 0.72, hy + 0.012],
  ], p.ink, p.ink, 0.008);
}

function drawTorso(ctx, sk, look, p, widthScale, detail, front, back, number, flip, playerName) {
  const { hips, chest } = sk;
  const w = 0.21 * widthScale;
  const lean = chest.x - hips.x;
  const torso = [
    [hips.x - 0.15, hips.y + 0.055],
    [hips.x + 0.15, hips.y + 0.055],
    [hips.x + 0.178, hips.y + 0.2],
    [chest.x + w, chest.y - 0.015],
    [chest.x - w, chest.y - 0.015],
    [hips.x - 0.178, hips.y + 0.2],
  ];
  poly(ctx, torso, p.accent, p.ink, 0.014, { shadow: 0.015, lit: shade(p.accent, 1.14), dim: shade(p.accent, 0.83) });
  inkGrain(ctx, torso, detail, 5);

  // The side panel and a darker far shoulder make the jersey a folded box.
  const sideColor = shade(p.accent, 0.78);
  poly(ctx, [
    [hips.x + 0.055, hips.y + 0.055],
    [hips.x + 0.178, hips.y + 0.2],
    [chest.x + w, chest.y - 0.015],
    [chest.x + w * 0.38, chest.y - 0.02],
  ], sideColor, null, 0, { flat: true, cut: false });
  poly(ctx, [
    [hips.x - 0.178, hips.y + 0.2],
    [hips.x - 0.055, hips.y + 0.055],
    [chest.x - w * 0.38, chest.y - 0.02],
    [chest.x - w, chest.y - 0.015],
  ], 'rgba(20,24,36,0.12)', null, 0, { flat: true, cut: false });

  // A pale cut hem at the waist separates the jersey from the shorts. Without
  // it the accent jersey and the navy shorts meet as one dark block at range.
  poly(ctx, [
    [hips.x - 0.151, hips.y + 0.058],
    [hips.x + 0.151, hips.y + 0.058],
    [hips.x + 0.156, hips.y + 0.018],
    [hips.x, hips.y + 0.005],
    [hips.x - 0.156, hips.y + 0.018],
  ], '#f4e4c4', p.ink, 0.007, { flat: true, cut: false });

  // Collar, shoulder caps, and the paper fold down the back/front.
  poly(ctx, [
    [chest.x - 0.085, chest.y - 0.005],
    [chest.x + 0.085, chest.y - 0.005],
    [chest.x + 0.055, chest.y - 0.075],
    [chest.x - 0.055, chest.y - 0.075],
  ], p.ink, null, 0, { flat: true, cut: false });
  for (const side of [-1, 1]) {
    const sx = chest.x + side * w;
    poly(ctx, [
      [sx - side * 0.02, chest.y - 0.005],
      [sx + side * 0.085, chest.y - 0.055],
      [sx + side * 0.048, chest.y - 0.14],
      [sx - side * 0.028, chest.y - 0.09],
    ], shade(p.accent, 0.9), p.ink, 0.008);
  }

  ctx.strokeStyle = 'rgba(30,25,20,0.22)';
  ctx.lineWidth = 0.006;
  ctx.beginPath();
  ctx.moveTo(hips.x - 0.03, hips.y + 0.06);
  ctx.lineTo(chest.x - 0.055, chest.y - 0.02);
  ctx.stroke();

  // The jersey cut is a printed panel, not a new body.
  if (look.jersey === 'sash') {
    poly(ctx, [
      [hips.x - 0.14, hips.y + 0.04],
      [chest.x - 0.13, chest.y - 0.03],
      [chest.x - 0.04, chest.y - 0.03],
      [hips.x - 0.045, hips.y + 0.04],
    ], p.paper, null, 0, { flat: true, cut: false });
  } else if (look.jersey === 'panel') {
    poly(ctx, [
      [chest.x - 0.06, chest.y - 0.02],
      [chest.x + 0.06, chest.y - 0.02],
      [hips.x + 0.07, hips.y + 0.06],
      [hips.x - 0.07, hips.y + 0.06],
    ], 'rgba(255,247,228,0.2)', null, 0, { flat: true, cut: false });
  } else {
    for (let i = -1; i <= 1; i += 2) {
      ctx.strokeStyle = 'rgba(255,247,228,0.46)';
      ctx.lineWidth = 0.009;
      ctx.beginPath();
      ctx.moveTo(chest.x + i * w * 0.72, chest.y - 0.035);
      ctx.lineTo(hips.x + i * 0.11, hips.y + 0.055);
      ctx.stroke();
    }
  }

  // Printed last, over the sash and cut panels, so the name is never hidden by
  // the jersey graphic. The cream nameplate is part of the print.
  const panelY = chest.y - 0.3;
  const visible = front ? 1 : back ? -1 : 0;
  if (visible !== 0) {
    textOnPaper(ctx, number, chest.x + lean * 0.15, panelY, 0.205, front ? p.paper : '#fff9e9', flip, 900, visible * 0.025);
    const nameSize = playerName.length > 12 ? 0.03 : playerName.length > 9 ? 0.038 : 0.047;
    const nameW = Math.min(0.19, nameSize * playerName.length * 0.32 + 0.04);
    if (front) {
      emblem(ctx, look.emblem, chest.x - 0.1, chest.y - 0.3, 0.024, p.paper, p.ink, flip);
    } else {
      emblem(ctx, look.emblem, chest.x + 0.1, chest.y - 0.3, 0.021, p.paper, p.ink, flip);
    }
    // Both faces carry the same cream nameplate, printed over the jersey cut.
    poly(ctx, [
      [chest.x - nameW, chest.y - 0.19],
      [chest.x + nameW, chest.y - 0.19],
      [chest.x + nameW, chest.y - 0.13],
      [chest.x - nameW, chest.y - 0.13],
    ], p.paper, p.ink, 0.006, { flat: true, cut: false });
    textOnPaper(ctx, playerName, chest.x, chest.y - 0.16, nameSize, p.accent, flip, 800, 0.004);
  }
}

function drawLeg(ctx, sk, side, far, look, p, detail) {
  const hip = side < 0 ? sk.hipL : sk.hipR;
  const knee = side < 0 ? sk.kneeL : sk.kneeR;
  const foot = side < 0 ? sk.footL : sk.footR;
  const fill = far ? p.shade : p.paper;
  const sock = far ? shade(look.palette === undefined ? '#fdf8e9' : '#fdf8e9', 0.86) : '#fdf8e9';
  const width = look.id === 'frog' ? 0.074 : look.id === 'tortoise' ? 0.088 : 0.074;
  foldStrip(ctx, hip.x, hip.y, knee.x, knee.y, width, width * 0.86, fill, p.ink, 0.011);
  foldStrip(ctx, knee.x, knee.y, foot.x, foot.y + 0.075, width * 0.82, width * 0.62, fill, p.ink, 0.011);
  crease(ctx, knee.x, knee.y, foot.x - knee.x, foot.y - knee.y, width, 0.25 + (sk.pose.crouch || 0) * 1.1, p.ink, fill);
  // Sock band and the species shoe silhouette.
  strip(ctx, foot.x, foot.y + 0.1, foot.x, foot.y + 0.045, width * 0.62, width * 0.66, sock, p.ink, 0.008);
  drawShoe(ctx, side < 0 ? sk.soleL : sk.soleR, look, p, far);
  inkGrain(ctx, [
    [hip.x - width, hip.y],
    [knee.x + width, knee.y],
    [foot.x + width, foot.y],
    [foot.x - width, foot.y + 0.08],
  ], detail * 0.7, side + 11);
}

function drawShoe(ctx, sole, look, p, far) {
  const ink = p.ink;
  const fill = far ? p.shade : p.paper;
  const x = sole.x;
  // The shoe is built up from the sole line, which is the floor when planted.
  const y = sole.y + 0.016;
  // Sole slab: a darker card wedge with a flat bottom on the floor. Heel and
  // toe both touch, so a planted foot reads as weight, not a tiptoe.
  poly(ctx, [[x - 0.105, sole.y + 0.022], [x - 0.112, sole.y], [x + 0.2, sole.y], [x + 0.208, sole.y + 0.02]],
    shade(far ? p.shade : '#e9dcc0', 0.78), ink, 0.01, { flat: true, cut: false });
  if (sole.y < 0.012) {
    // Floor contact: the card presses a short dark line into the floor.
    ctx.save();
    ctx.strokeStyle = 'rgba(30,26,38,0.45)';
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.moveTo(x - 0.12, sole.y - 0.004);
    ctx.lineTo(x + 0.215, sole.y - 0.004);
    ctx.stroke();
    ctx.restore();
  }
  if (look.foot === 'long') {
    poly(ctx, [[x - 0.075, y + 0.085], [x - 0.11, y + 0.02], [x + 0.19, y], [x + 0.22, y + 0.052], [x + 0.11, y + 0.1]], fill, ink, 0.012);
    poly(ctx, [[x - 0.03, y + 0.06], [x + 0.2, y + 0.045], [x + 0.21, y + 0.018], [x - 0.015, y + 0.03]], p.accent, null, 0, { flat: true, cut: false });
  } else if (look.foot === 'web') {
    poly(ctx, [[x - 0.1, y + 0.075], [x - 0.13, y + 0.02], [x + 0.14, y + 0.015], [x + 0.22, y + 0.055], [x + 0.1, y + 0.08]], fill, ink, 0.012);
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 0.012;
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(x + 0.03, y + 0.04);
      ctx.lineTo(x + 0.19, y + 0.045 + i * 0.012);
      ctx.stroke();
    }
  } else if (look.foot === 'block') {
    poly(ctx, [[x - 0.08, y + 0.11], [x - 0.105, y + 0.02], [x + 0.155, y + 0.015], [x + 0.175, y + 0.08], [x + 0.06, y + 0.12]], fill, ink, 0.014);
    poly(ctx, [[x - 0.07, y + 0.06], [x + 0.17, y + 0.045], [x + 0.17, y + 0.02], [x - 0.08, y + 0.03]], p.shade, null, 0, { flat: true, cut: false });
  } else if (look.foot === 'hop') {
    poly(ctx, [[x - 0.07, y + 0.1], [x - 0.09, y + 0.03], [x + 0.14, y], [x + 0.18, y + 0.055], [x + 0.1, y + 0.11]], fill, ink, 0.012);
    poly(ctx, [[x - 0.04, y + 0.075], [x + 0.16, y + 0.045], [x + 0.165, y + 0.02], [x - 0.03, y + 0.042]], p.accent, null, 0, { flat: true, cut: false });
  } else if (look.foot === 'soft') {
    poly(ctx, [[x - 0.085, y + 0.07], [x - 0.11, y + 0.015], [x + 0.17, y], [x + 0.14, y + 0.06]], fill, ink, 0.011);
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 0.008;
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.moveTo(x - 0.04 + i * 0.055, y + 0.035);
      ctx.quadraticCurveTo(x + 0.02 + i * 0.055, y + 0.085, x + 0.08 + i * 0.055, y + 0.04);
      ctx.stroke();
    }
  } else {
    poly(ctx, [[x - 0.08, y + 0.09], [x - 0.1, y + 0.025], [x + 0.15, y], [x + 0.18, y + 0.055], [x + 0.08, y + 0.1]], fill, ink, 0.012);
    poly(ctx, [[x - 0.05, y + 0.065], [x + 0.17, y + 0.045], [x + 0.175, y + 0.02], [x - 0.04, y + 0.035]], p.accent, null, 0, { flat: true, cut: false });
  }
}

function drawArm(ctx, sk, side, far, look, p, detail, flip) {
  const shoulder = side < 0 ? sk.shoulderL : sk.shoulderR;
  const elbow = side < 0 ? sk.elbowL : sk.elbowR;
  const hand = side < 0 ? sk.handL : sk.handR;
  const fill = far ? p.shade : p.paper;
  const width = 0.055;
  foldStrip(ctx, shoulder.x, shoulder.y, elbow.x, elbow.y, width, width * 0.88, fill, p.ink, 0.01);
  foldStrip(ctx, elbow.x, elbow.y, hand.x, hand.y, width * 0.84, width * 0.7, fill, p.ink, 0.01);
  crease(ctx, elbow.x, elbow.y, hand.x - elbow.x, hand.y - elbow.y, width, 0.45, p.ink, fill);
  // A jersey sleeve cap on the upper arm. It ends above the elbow so the pale
  // paper forearm stays visible and the arm reads as a limb, not another box.
  const sleeveX = shoulder.x + (elbow.x - shoulder.x) * 0.34;
  const sleeveY = shoulder.y + (elbow.y - shoulder.y) * 0.34;
  poly(ctx, [
    [shoulder.x - 0.058, shoulder.y + 0.026],
    [shoulder.x + 0.06, shoulder.y + 0.012],
    [sleeveX + 0.038, sleeveY - 0.025],
    [sleeveX - 0.04, sleeveY + 0.01],
  ], shade(p.accent, far ? 0.72 : 0.94), p.ink, 0.007);
  // The hand is a folded mitt, not a circle. The thumb sits on the leading
  // edge so a ball can visibly rest in the palm.
  const angle = side < 0 ? sk.wristAngleL : sk.wristAngleR;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const nx = -dy;
  const ny = dx;
  const hx = hand.x + dx * 0.032;
  const hy = hand.y + dy * 0.032;
  const lit = far ? p.shade : p.paper;
  poly(ctx, [
    [hx - nx * 0.047, hy - ny * 0.047],
    [hx + nx * 0.047, hy + ny * 0.047],
    [hx + dx * 0.082 + nx * 0.036, hy + dy * 0.082 + ny * 0.036],
    [hx + dx * 0.1 - nx * 0.03, hy + dy * 0.1 - ny * 0.03],
  ], lit, p.ink, 0.01);
  if (!far) {
    ctx.strokeStyle = 'rgba(35,39,51,0.28)';
    ctx.lineWidth = 0.006;
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.moveTo(hx + nx * i * 0.018, hy + ny * i * 0.018);
      ctx.lineTo(hx + dx * 0.07 + nx * i * 0.018, hy + dy * 0.07 + ny * i * 0.018);
      ctx.stroke();
    }
  }
  inkGrain(ctx, [
    [shoulder.x - width, shoulder.y],
    [hand.x + width, hand.y],
    [elbow.x + width, elbow.y],
    [elbow.x - width, elbow.y],
  ], detail * 0.8, side + 21);
}

function drawHead(ctx, neckTop, look, p, view, front, back, side, detail, flip) {
  const ink = p.ink;
  const paper = p.paper;
  const accent = p.accent;
  const x = neckTop.x + (look.id === 'crane' ? -0.02 : 0);
  const y = neckTop.y + 0.035;
  const headFill = look.id === 'fox' ? mix(paper, accent, 0.18) : paper;
  const mask = shade(headFill, 0.9);
  ctx.save();
  ctx.translate(x, y);
  const headScale = look.id === 'crane' ? 1.28 : look.id === 'rabbit' ? 1.12 : 1.18;
  ctx.scale(headScale, headScale);

  if (look.id === 'crane') {
    // A narrow folded head on a long neck; the beak is the distance cue.
    poly(ctx, [[-0.068, 0.02], [-0.045, 0.115], [0.025, 0.16], [0.085, 0.08], [0.07, -0.03], [-0.025, -0.08]], headFill, ink, 0.014);
    if (!back) {
      poly(ctx, [[0.05, 0.095], [0.255, 0.03], [0.055, 0.005]], accent, ink, 0.01);
      poly(ctx, [[0.048, 0.035], [0.21, 0.027], [0.052, -0.012]], shade(accent, 0.82), null, 0, { flat: true, cut: false });
    }
    // Crest, always visible, but folded down at the back.
    poly(ctx, [[-0.06, 0.12], [0.005, 0.2], [0.02, 0.1], [-0.04, 0.075]], accent, ink, 0.01);
    if (!back) {
      circle(ctx, 0.028 + side * 0.012, 0.075, 0.018, ink, null);
      if (front) circle(ctx, -0.028 + side * 0.012, 0.079, 0.016, ink, null);
    } else {
      // Rear of the crane's head: a folded nape panel, not a blank helmet.
      poly(ctx, [[-0.06, 0.115], [0.0, 0.165], [0.07, 0.085], [0.055, -0.035], [0.0, -0.07], [-0.055, -0.02]], mask, ink, 0.011);
      crease(ctx, 0.0, 0.13, 0.0, -0.05, 0.04, 0.3, ink, paper);
      poly(ctx, [[-0.04, 0.09], [0.0, 0.14], [0.045, 0.075], [0.025, 0.02]], shade(headFill, 0.84), null, 0, { flat: true, cut: false });
      // A rear three-quarter still needs a little beak and one eye; at dead
      // rear these fold away, leaving only the printed nape.
      if (Math.abs(side) > 0.25) {
        poly(ctx, [[0.055, 0.055], [0.17 + Math.abs(side) * 0.03, 0.045], [0.06, 0.005]], accent, ink, 0.008);
        circle(ctx, 0.04 + side * 0.01, 0.085, 0.013, ink, null);
      }
    }
  } else if (look.id === 'fox') {
    // Pointed ears, a wedge muzzle and a brush-like back fold.
    poly(ctx, [[-0.155, 0.05], [-0.19, 0.3], [-0.03, 0.16]], headFill, ink, 0.013);
    poly(ctx, [[0.11, 0.055], [0.19, 0.29], [0.02, 0.17]], headFill, ink, 0.013);
    poly(ctx, [[-0.13, 0.09], [-0.155, 0.245], [-0.055, 0.16]], accent, ink, 0.008);
    poly(ctx, [[0.085, 0.095], [0.155, 0.235], [0.045, 0.165]], accent, ink, 0.008);
    poly(ctx, [[-0.15, 0.02], [-0.12, 0.16], [0.02, 0.22], [0.16, 0.13], [0.17, -0.015], [0.03, -0.12], [-0.13, -0.06]], headFill, ink, 0.014);
    if (!back) {
      poly(ctx, [[0.05, 0.04], [0.25, -0.045], [0.06, -0.1]], mask, ink, 0.009);
      circle(ctx, 0.23, -0.043, 0.022, accent, ink, 0.008);
      circle(ctx, 0.01 + side * 0.012, 0.06, 0.018, ink, null);
      if (front) circle(ctx, -0.085 + side * 0.012, 0.066, 0.017, ink, null);
    } else {
      poly(ctx, [[-0.1, 0.13], [0.02, 0.19], [0.11, 0.12], [0.02, 0.075], [-0.08, 0.075]], shade(headFill, 0.8), null, 0, { flat: true, cut: false });
      poly(ctx, [[0.09, 0.04], [0.24, 0.13], [0.15, -0.05]], accent, ink, 0.008);
    }
  } else if (look.id === 'frog') {
    poly(ctx, [[-0.2, 0.02], [-0.16, 0.16], [0.16, 0.16], [0.2, 0.01], [0.15, -0.12], [-0.14, -0.12]], headFill, ink, 0.014);
    for (const s of [-1, 1]) {
      circle(ctx, s * 0.105, 0.18, 0.06, paper, ink, 0.012);
      circle(ctx, s * 0.105 + side * 0.014, 0.185, 0.025, ink, null);
      if (back) {
        poly(ctx, [[s * 0.06, 0.2], [s * 0.1, 0.245], [s * 0.145, 0.19]], paperShade, ink, 0.008);
      }
    }
    if (!back) {
      poly(ctx, [[-0.11, -0.015], [0.11, -0.015], [0.08, -0.085], [-0.08, -0.085]], accent, ink, 0.009);
    } else {
      poly(ctx, [[-0.12, 0.02], [0, 0.08], [0.12, 0.02], [0.07, -0.1], [-0.07, -0.1]], shade(headFill, 0.82), null, 0, { flat: true, cut: false });
    }
  } else if (look.id === 'rabbit') {
    for (const s of [-1, 1]) {
      poly(ctx, [
        [-0.035 + s * 0.075, 0.1], [0.005 + s * 0.08, 0.36], [0.075 + s * 0.08, 0.34], [0.035 + s * 0.075, 0.085],
      ], paper, ink, 0.013);
      poly(ctx, [
        [0.0 + s * 0.08, 0.14], [0.035 + s * 0.08, 0.31], [0.06 + s * 0.08, 0.3], [0.035 + s * 0.08, 0.14],
      ], accent, null, 0, { flat: true, cut: false });
    }
    poly(ctx, [[-0.13, 0.02], [-0.11, 0.15], [0.03, 0.2], [0.14, 0.1], [0.15, -0.04], [0.02, -0.13], [-0.12, -0.09]], paper, ink, 0.014);
    if (!back) {
      circle(ctx, 0.015 + side * 0.018, 0.07, 0.017, ink, null);
      if (front) circle(ctx, -0.085 + side * 0.018, 0.076, 0.016, ink, null);
      circle(ctx, 0.135, -0.012, 0.018, accent, ink, 0.008);
    } else {
      poly(ctx, [[-0.08, 0.12], [0.03, 0.18], [0.1, 0.06], [0.01, 0.03]], shade(paper, 0.8), null, 0, { flat: true, cut: false });
    }
  } else if (look.id === 'moth') {
    // Antennae and two big eyes; the wings are behind the torso.
    for (const s of [-1, 1]) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 0.012;
      ctx.beginPath();
      ctx.moveTo(s * 0.06, 0.14);
      ctx.quadraticCurveTo(s * 0.18, 0.28, s * 0.25, 0.24);
      ctx.stroke();
      circle(ctx, s * 0.25, 0.24, 0.016, accent, ink, 0.006);
    }
    poly(ctx, [[-0.15, 0.0], [-0.13, 0.16], [0.02, 0.22], [0.16, 0.13], [0.16, -0.02], [0.02, -0.13], [-0.13, -0.09]], paper, ink, 0.014);
    if (!back) {
      for (const s of [-1, 1]) circle(ctx, s * 0.075 + side * 0.01, 0.09, 0.04, paper, ink, 0.009);
      circle(ctx, 0.07, 0.09, 0.023, ink, null);
      circle(ctx, -0.085, 0.09, 0.023, ink, null);
      poly(ctx, [[-0.04, -0.02], [0.05, -0.02], [0.02, -0.08]], highlight(p.accent), null, 0, { flat: true, cut: false });
    } else {
      poly(ctx, [[-0.12, 0.08], [0.03, 0.17], [0.14, 0.07], [0.02, -0.05]], shade(paper, 0.75), null, 0, { flat: true, cut: false });
    }
  } else {
    // Tortoise: a square head, a blunt beak and a hard neck fold.
    poly(ctx, [[-0.15, 0.01], [-0.13, 0.15], [0.03, 0.19], [0.16, 0.1], [0.16, -0.03], [0.03, -0.12], [-0.13, -0.09]], paper, ink, 0.014);
    if (!back) {
      poly(ctx, [[0.1, 0.06], [0.23, 0.01], [0.1, -0.04]], accent, ink, 0.008);
      circle(ctx, 0.05, 0.075, 0.016, ink, null);
      if (front) circle(ctx, -0.08 + side * 0.015, 0.08, 0.015, ink, null);
    } else {
      poly(ctx, [[-0.1, 0.09], [0.02, 0.14], [0.12, 0.07], [0.02, -0.02]], shade(paper, 0.8), null, 0, { flat: true, cut: false });
    }
  }
  inkGrain(ctx, [[-0.2, -0.14], [0.2, -0.14], [0.2, 0.3], [-0.2, 0.3]], detail * 0.9, 17);
  ctx.restore();
}

const highlight = (hex) => shade(hex, 1.26);
const paperShade = '#e7dcc4';

function drawWings(ctx, sk, p, view, detail) {
  const { chest } = sk;
  const spread = 0.58;
  for (const side of [-1, 1]) {
    const pts = [
      [chest.x + side * 0.12, chest.y + 0.08],
      [chest.x + side * spread, chest.y + 0.02],
      [chest.x + side * 0.74, chest.y - 0.28],
      [chest.x + side * 0.3, chest.y - 0.38],
      [chest.x + side * 0.08, chest.y - 0.2],
    ];
    poly(ctx, pts, side < 0 ? p.shade : p.paper, p.ink, 0.012);
    poly(ctx, [
      [chest.x + side * 0.22, chest.y - 0.02],
      [chest.x + side * 0.58, chest.y - 0.08],
      [chest.x + side * 0.38, chest.y - 0.27],
    ], p.accent, null, 0, { flat: true, cut: false });
    crease(ctx, chest.x + side * 0.24, chest.y, side * 0.36, -0.22, 0.05, 0.4, p.ink, p.paper);
    inkGrain(ctx, pts, detail * 0.6, side + 31);
  }
}

function drawShell(ctx, sk, p, view, detail, number, playerName) {
  const { chest } = sk;
  const wide = 0.34;
  const top = chest.y + 0.06;
  const bottom = chest.y - 0.32;
  const shell = [
    [chest.x - wide, top], [chest.x - wide * 0.72, top + 0.12], [chest.x + wide * 0.72, top + 0.12], [chest.x + wide, top],
    [chest.x + wide * 0.76, bottom], [chest.x, bottom - 0.06], [chest.x - wide * 0.76, bottom],
  ];
  poly(ctx, shell, p.accent, p.ink, 0.014);
  poly(ctx, [
    [chest.x - wide * 0.7, top + 0.06], [chest.x, top + 0.13], [chest.x + wide * 0.7, top + 0.06],
    [chest.x + wide * 0.5, bottom + 0.06], [chest.x, bottom], [chest.x - wide * 0.5, bottom + 0.06],
  ], 'rgba(255,247,228,0.18)', p.ink, 0.007, { flat: true, cut: false });
  ctx.strokeStyle = 'rgba(255,247,228,0.38)';
  ctx.lineWidth = 0.008;
  for (let i = -1; i <= 1; i += 1) {
    ctx.beginPath();
    ctx.moveTo(chest.x + i * 0.12, top + 0.03);
    ctx.lineTo(chest.x + i * 0.18, bottom + 0.03);
    ctx.stroke();
  }
  textOnPaper(ctx, String(number), chest.x, chest.y - 0.11, 0.17, p.paper, false, 900, 0.02);
  textOnPaper(ctx, playerName, chest.x, chest.y + 0.015, playerName.length > 12 ? 0.024 : playerName.length > 9 ? 0.028 : 0.036, p.paper, false, 800, 0.012);
  inkGrain(ctx, shell, detail * 0.7, 43);
}

function drawTail(ctx, sk, p, view, tuft = false) {
  const { hips } = sk;
  const side = Math.cos(view) >= 0 ? -1 : 1;
  if (tuft) {
    circle(ctx, hips.x + side * 0.16, hips.y - 0.02, 0.075, p.paper, p.ink, 0.012);
    return;
  }
  const pts = [
    [hips.x + side * 0.13, hips.y + 0.05],
    [hips.x + side * 0.34, hips.y + 0.16],
    [hips.x + side * 0.44, hips.y + 0.02],
    [hips.x + side * 0.27, hips.y - 0.15],
    [hips.x + side * 0.16, hips.y - 0.04],
  ];
  poly(ctx, pts, p.paper, p.ink, 0.012);
  poly(ctx, [[hips.x + side * 0.18, hips.y + 0.02], [hips.x + side * 0.36, hips.y + 0.12], [hips.x + side * 0.34, hips.y - 0.02]], p.accent, null, 0, { flat: true, cut: false });
}

function drawSimpleBall(ctx, x, y, r, accent, paper, ink, spin = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(spin);
  circle(ctx, 0, 0, r, accent, ink, Math.max(0.006, r * 0.1));
  ctx.globalAlpha = 0.65;
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(0.004, r * 0.07);
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.9, r * 0.28, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.27, r * 0.9, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawRacket(ctx, x, y, angle, accent, ink, paper) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-angle + Math.PI / 2);
  poly(ctx, [[-0.022, 0], [0.022, 0], [0.022, 0.17], [-0.022, 0.17]], accent, ink, 0.01);
  // The frame is card too: a darker rim offset under it reads as its edge.
  if (CARD.on) {
    ctx.beginPath();
    ctx.ellipse(CARD.edge * 0.6, 0.35 - CARD.edge * 0.8, 0.118, 0.163, 0, 0, Math.PI * 2);
    ctx.strokeStyle = shade(accent, 0.62);
    ctx.lineWidth = 0.03;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(0, 0.35, 0.115, 0.16, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.58)';
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.018;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(35,39,51,0.55)';
  ctx.lineWidth = 0.006;
  for (let i = -2; i <= 2; i += 1) {
    ctx.beginPath();
    ctx.moveTo(-0.11, 0.35 + i * 0.05);
    ctx.lineTo(0.11, 0.35 + i * 0.05);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i * 0.045, 0.19);
    ctx.lineTo(i * 0.045, 0.51);
    ctx.stroke();
  }
  ctx.restore();
}

/* ── pose helpers ───────────────────────────────────────────────────────── */

/** Idle breathing, used by menus and the phone's player card. */
export function idlePose(time, extra = {}) {
  const clip = sampleAction(extra.ready ? 'tennisSplit' : 'idle', time);
  return {
    ...defaultPose(),
    t: time,
    ...clip,
    ...extra,
    racket: extra.racket ?? false,
    yaw: extra.yaw ?? 0,
  };
}

/** One of the shared actions, as a pose the renderer can draw at any t. */
export function actionPose(name, time, extra = {}) {
  return {
    ...defaultPose(),
    ...sampleAction(name, time),
    ...extra,
    racket: extra.racket ?? false,
  };
}

/** A swing arc: wind-up, contact, follow-through, recover. */
export function swingPose(progress, side = 1, kind = 'flat') {
  const name = side < 0 ? 'backhand' : 'forehand';
  const clip = sampleActionProgress(name, progress);
  const power = kind === 'power' || kind === 'smash';
  return {
    ...defaultPose(),
    ...clip,
    swing: progress,
    swingSide: side,
    mood: 'hit',
    racket: true,
    crouch: (clip.crouch || 0) + (power ? 0.12 : 0),
    lean: (clip.lean || 0) * (power ? 1.25 : 1),
    stance: (clip.stance || 0.17) + (power ? 0.1 : 0),
    yaw: side < 0 ? -2.42 : 2.42,
  };
}

/**
 * Basketball pose from the session's real event timing. `gather`, `lift` and
 * `follow` are seconds since the grab, lift and release; the authored clip's
 * load → snap → settle beats are mapped onto them. The ball is handed to the
 * rig only while the session says it is held, so contact and release cannot
 * drift from the rules.
 */
export function hoopsPose({
  held = false,
  liveGrip = null,
  gather = 0,
  lift = 0,
  follow = 99,
  celebrate = 0,
  miss = 0,
  sidestep = 0,
  ball = null,
  ballPainter = null,
  slot = 0,
} = {}) {
  // A held ball never plays past the set point, and the follow-through starts
  // at the snap on the frame the session accepts the release (see
  // hoopsShotProgress in shared/athlete-motion.js).
  const clip = sampleActionProgress('hoopsShot', hoopsShotProgress({ held, gather, lift, follow }));
  const pose = {
    ...defaultPose(),
    ...clip,
    yaw: 2.55,
    stance: 0.24,
    crouch: Math.max(clip.crouch || 0, held ? 0.28 : 0.18),
    hipSway: -0.015,
    rigKey: `hoops:${slot}`,
    ball: held ? { type: ball?.id || 'orange', spin: 0, radius: 0.145 } : null,
    ballPainter,
    guide: held,
    racket: false,
  };
  if (held) {
    // The left palm supports the ball; lift that arm without letting the
    // shoulder cross the shooting arm.
    pose.armL = 0.3;
    pose.elbowL = 1.85;
    pose.wristL = -0.16;
    if (liveGrip) {
      pose.armR += liveGrip.rise * 0.48;
      pose.elbowR -= liveGrip.rise * 0.22;
      pose.wristR += liveGrip.side * 0.38;
      pose.armL += liveGrip.rise * 0.2;
      pose.wristL += liveGrip.side * 0.18;
    }
  }
  if (sidestep > 0) {
    const side = sampleActionProgress('sidestep', sidestep);
    pose.hipSway = (pose.hipSway || 0) + (side.hipSway || 0);
    pose.stance = Math.max(pose.stance || 0, side.stance || 0);
    pose.liftL = Math.max(pose.liftL || 0, side.liftL || 0);
    pose.crouch = Math.max(pose.crouch || 0, side.crouch || 0);
  }
  if (miss > 0) {
    const reaction = sampleActionProgress('miss', miss);
    pose.armR = reaction.armR;
    pose.armL = reaction.armL;
    pose.lean = reaction.lean;
    pose.head = reaction.head;
    pose.crouch = Math.max(pose.crouch, reaction.crouch || 0);
  }
  if (celebrate > 0) {
    const cheer = sampleActionProgress('swish', celebrate);
    pose.armR = cheer.armR;
    pose.armL = cheer.armL;
    pose.head = cheer.head;
    pose.crouch = Math.max(pose.crouch, cheer.crouch || 0);
  }
  return pose;
}
