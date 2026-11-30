/**
 * Paper, made to look like paper.
 *
 * Every shape in the game is a flat polygon, which is the right model for
 * origami but the wrong look on its own: real folded paper never has one tone.
 * Each fold catches the light on the side that faces it and darkens into the
 * crease. This module gives every polygon that treatment — a gradient across
 * the fold, a soft contact shadow, a crisp ink edge and a crease highlight —
 * so a stack of polygons reads as a sculpture rather than a diagram.
 *
 * The helpers are deliberately plain canvas: no dependencies, no offscreen
 * render passes, cheap enough to run on every frame of a 4-way split screen.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function rgbOf(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function mix(a, b, t) {
  const A = rgbOf(a);
  const B = rgbOf(b);
  const k = clamp(t, 0, 1);
  return `rgb(${Math.round(A.r + (B.r - A.r) * k)},${Math.round(A.g + (B.g - A.g) * k)},${Math.round(A.b + (B.b - A.b) * k)})`;
}

/** Multiply a hex colour toward black (k < 1) or white (k > 1). */
export function shade(hex, k) {
  const { r, g, b } = rgbOf(hex);
  const f = (v) => clamp(Math.round(k > 1 ? v + (255 - v) * (k - 1) : v * k), 0, 255);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

export function withAlpha(hex, a) {
  const { r, g, b } = rgbOf(hex);
  return `rgba(${r},${g},${b},${a})`;
}

function path(ctx, pts) {
  if (!pts || !pts.length) return false;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  return true;
}

function bounds(pts) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/**
 * One folded facet.
 *
 * `fill` is the paper stock; `lit` and `dim` override the two ends of the
 * gradient when a piece faces away from the light. Gradients run top-left to
 * bottom-right, which is where every scene's key light has been placed since
 * the tennis court, so a stack of them agrees about where the sun is.
 */
export function facet(ctx, pts, opts = {}) {
  if (!path(ctx, pts)) return;
  const {
    fill = '#f8f2e2',
    lit = null,
    dim = null,
    ink = 'rgba(35,39,51,0.42)',
    width = 1,
    shadow = 0,
    shadowColor = 'rgba(30,26,22,0.28)',
    glow = null,
    glowSize = 12,
    crease = 0.5,
  } = opts;

  const b = bounds(pts);
  const save = ctx.shadowBlur;
  if (shadow > 0) {
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadow;
    ctx.shadowOffsetX = shadow * 0.18;
    ctx.shadowOffsetY = shadow * 0.32;
  }
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = glowSize;
  }

  const solid = fill[0] !== '#';
  if (solid) {
    ctx.fillStyle = fill;
    ctx.fill();
  } else {
    const g = ctx.createLinearGradient(b.x0, b.y0, b.x1, b.y1);
    g.addColorStop(0, lit || shade(fill, 1.1));
    g.addColorStop(crease, fill);
    g.addColorStop(1, dim || shade(fill, 0.85));
    ctx.fillStyle = g;
    ctx.fill();
  }

  ctx.shadowBlur = save;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  if (ink) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/** A crease: the pale line where a fold peaks, plus the shadow beside it. */
export function creaseLine(ctx, x1, y1, x2, y2, {
  alpha = 0.35,
  width = 1,
  light = 'rgba(255,255,255,0.7)',
  dark = 'rgba(35,39,51,0.16)',
} = {}) {
  ctx.save();
  ctx.lineWidth = width;
  ctx.strokeStyle = light;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = dark;
  ctx.beginPath();
  ctx.moveTo(x1 + width, y1 + width);
  ctx.lineTo(x2 + width, y2 + width);
  ctx.stroke();
  ctx.restore();
}

let grainTile = null;

/**
 * Paper tooth: a small tiled speckle. Built once and reused, because drawing
 * thousands of dots per frame is the one thing that actually costs frames.
 */
function grainPattern(ctx) {
  if (grainTile) return grainTile;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  for (let i = 0; i < 900; i += 1) {
    const a = Math.random() * 0.06;
    g.fillStyle = Math.random() > 0.5 ? `rgba(35,39,51,${a})` : `rgba(255,255,255,${a * 1.4})`;
    const x = Math.random() * size;
    const y = Math.random() * size;
    g.fillRect(x, y, 1.4, 1.4);
  }
  grainTile = ctx.createPattern(c, 'repeat');
  return grainTile;
}

export function paperGrain(ctx, x, y, w, h, alpha = 0.5) {
  const pattern = grainPattern(ctx);
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pattern;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/** A soft blob of light, used behind gates, the sun and every pickup. */
export function glow(ctx, x, y, r, color, alpha = 0.5) {
  if (r <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, withAlpha(color, alpha));
  g.addColorStop(0.45, withAlpha(color, alpha * 0.45));
  g.addColorStop(1, withAlpha(color, 0));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** A polygon with a bright rim, for anything the player should fly at. */
export function rimLight(ctx, pts, color, width = 2, alpha = 0.8) {
  if (!path(ctx, pts)) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = withAlpha(color, alpha);
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

/** A rounded, chunky game panel with a hard paper shadow. */
export function panel(ctx, x, y, w, h, {
  fill = 'rgba(250,246,236,0.94)',
  ink = 'rgba(35,39,51,0.55)',
  radius = 14,
  shadow = 'rgba(30,26,22,0.22)',
  shadowY = 4,
  stroke = 2,
} = {}) {
  ctx.save();
  ctx.shadowColor = shadow;
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = shadowY;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.strokeStyle = ink;
  ctx.lineWidth = stroke;
  ctx.stroke();
}

/** A chevron, the navigation arrow of choice for anything with a heading. */
export function chevron(ctx, x, y, size, angle, color, { alpha = 1, width = 4 } = {}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-size, -size * 0.62);
  ctx.lineTo(0, 0);
  ctx.lineTo(-size, size * 0.62);
  ctx.stroke();
  ctx.restore();
}
