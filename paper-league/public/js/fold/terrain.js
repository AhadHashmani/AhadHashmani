/**
 * Fold Terrain — layered paper landscapes.
 *
 * Adapted from TokisanGames/Terrain3D (MIT, vendored at
 * `vendor/third_party/terrain3d`): a heightfield is the ground truth, and
 * texture layers are chosen from height and slope. Terrain3D does that on a
 * GPU in Godot; the arcade does the paper-craft version in canvas: a seeded
 * ridge line per depth layer, strata colours quantised by height, and a
 * little grain on every fold.
 *
 * The same field is used by the flat backgrounds (race, flight) and the 3D
 * island set, so a hill on the horizon agrees with the hill under the plane.
 */
import { fbm2, simplex2, warp2 } from './noise.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Heights in [0, 1] across a strip, sampled from ridged fBm. `count` points
 * is enough for a canvas ridge; the field is continuous between them.
 */
export function ridgeHeights({
  count = 64, seed = 1, frequency = 1.7, octaves = 4,
  ridged = true, warp = 0.35, gain = 0.52, lacunarity = 2.1,
  bias = 0.5, amplitude = 0.5,
} = {}) {
  const out = new Array(Math.max(2, count));
  for (let i = 0; i < count; i += 1) {
    const u = i / (count - 1);
    let x = u * frequency;
    let y = seed * 0.173;
    if (warp) {
      const [wx, wy] = warp2(x, y, { seed, amount: warp, frequency: 0.9 });
      x = wx;
      y = wy;
    }
    const n = fbm2(x, y, { seed, octaves, gain, lacunarity, ridged });
    out[i] = clamp(bias + n * amplitude, 0, 1);
  }
  return out;
}

/** The same ridge, smoothly sampled at any x in [0, 1]. */
export function ridgeAt(heights, u) {
  const t = clamp(u, 0, 1) * (heights.length - 1);
  const i = Math.floor(t);
  const f = t - i;
  const a = heights[i] ?? heights[heights.length - 1];
  const b = heights[Math.min(heights.length - 1, i + 1)] ?? a;
  return a + (b - a) * f;
}

/** A height field for the 3D island hills: metres, deterministic, continuous. */
export function heightAt(x, z, {
  seed = 1, height = 2.2, frequency = 0.35, octaves = 4, ridged = true, flat = 0.35,
} = {}) {
  const n = fbm2(x * frequency, z * frequency, {
    seed, octaves, ridged, gain: 0.5, lacunarity: 2.05,
  });
  const island = 1 - clamp(Math.hypot(x * 0.16, z * 0.1), 0, 1);
  return Math.max(0, (n * 0.5 + 0.5) * height * (flat + island * (1 - flat)));
}

/**
 * Build a parallax stack of ridges. Layer 0 is the far haze, the last layer
 * is the nearest and tallest; each gets its own quantised strata palette.
 */
export function terrainLayers({
  layers = 5, count = 80, seed = 1, palette = null,
  frequency = 1.1, spread = 0.22,
} = {}) {
  const colors = palette || ['#c7d8e6', '#a9c4cf', '#8fae9a', '#7a9b7d', '#5f8068'];
  const out = [];
  for (let l = 0; l < layers; l += 1) {
    const t = layers === 1 ? 1 : l / (layers - 1);
    const heights = ridgeHeights({
      count,
      seed: seed + l * 37,
      frequency: frequency * (0.7 + t * 0.9),
      octaves: 3 + Math.round(t * 2),
      ridged: true,
      warp: 0.25 + t * 0.2,
      bias: 0.42 + t * 0.06,
      amplitude: 0.36 + t * 0.2,
    });
    out.push({
      heights,
      color: colors[l % colors.length],
      depth: t,
      shade: 0.06 + t * 0.1,
      // subtle per-layer drift for a diorama that breathes
      drift: (l % 2 ? 1 : -1) * (0.15 + t * 0.35),
      spread: spread * (1 - t * 0.35),
    });
  }
  return out;
}

/**
 * Paint one ridge into a canvas context between `baseline` and the top of the
 * frame. `fill` is the paper stock; a darker edge makes the fold read.
 */
export function drawRidge(ctx, layer, {
  w, h, baseline = h * 0.72, height = h * 0.26, offset = 0,
  fill = null, ink = 'rgba(42,43,61,0.18)', lineWidth = 1, grain = 0,
} = {}) {
  const pts = layer.heights || layer;
  const color = fill || layer.color || '#a9c4cf';
  const n = pts.length;
  if (n < 2 || w <= 0) return;
  const step = w / (n - 1);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-step + offset, h + 2);
  for (let i = 0; i < n; i += 1) {
    const x = -step + offset + i * step;
    const y = baseline - pts[i] * height;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w + step + offset, h + 2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (ink) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  // Fold shadow: a soft wash under the crest, like the sheet lifting off the page.
  const shade = ctx.createLinearGradient(0, baseline - height, 0, baseline + 4);
  shade.addColorStop(0, 'rgba(42,43,61,0)');
  shade.addColorStop(1, `rgba(42,43,61,${layer.shade ?? 0.08})`);
  ctx.fillStyle = shade;
  ctx.fill();
  if (grain > 0) {
    ctx.globalAlpha = grain;
    ctx.globalCompositeOperation = 'multiply';
    for (let i = 0; i < n; i += 2) {
      const x = -step + offset + i * step;
      const y = baseline - pts[i] * height;
      ctx.fillStyle = i % 4 ? 'rgba(251,245,231,0.28)' : 'rgba(42,43,61,0.12)';
      ctx.fillRect(x + (i % 3) * 0.7, y + 2 + (i % 5), Math.max(1, step * 0.28), 1);
    }
  }
  ctx.restore();
}

/** A flat-shaded heightfield ribbon for the 3D set: rows of folded facets. */
export function terrainQuads({
  cols = 32, rows = 12, width = 18, depth = 14, seed = 1,
  height = 1.4, frequency = 0.35, quantise = 5,
} = {}) {
  const positions = [];
  const colors = [];
  const indices = [];
  const stocks = ['#93d36b', '#82c764', '#74b85c', '#67b45c', '#549d63', '#7f9fbd'];
  const hAt = (cx, rz) => {
    const x = (cx / cols - 0.5) * width;
    const z = (rz / rows - 0.5) * depth;
    const y = heightAt(x, z, { seed, height, frequency, flat: 0.2 });
    const band = Math.round((y / Math.max(0.001, height)) * quantise) / quantise;
    return { x, y: band * height, z };
  };
  let v = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const p00 = hAt(c, r);
      const p10 = hAt(c + 1, r);
      const p11 = hAt(c + 1, r + 1);
      const p01 = hAt(c, r + 1);
      positions.push(p00.x, p00.y, p00.z, p10.x, p10.y, p10.z, p11.x, p11.y, p11.z, p01.x, p01.y, p01.z);
      const band = Math.floor((p00.y / Math.max(0.001, height)) * stocks.length) % stocks.length;
      const [rC, gC, bC] = stock(stocks[Math.max(0, band)]);
      for (let k = 0; k < 4; k += 1) colors.push(rC, gC, bC);
      indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
      v += 4;
    }
  }
  return { positions, colors, indices };
}

function stock(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A cheap contour: the height field's strata lines, drawn as dashed creases. */
export function drawStrata(ctx, heights, {
  w, h, baseline = h * 0.72, height = h * 0.26, bands = 5, alpha = 0.18,
} = {}) {
  const n = heights.length;
  if (n < 2) return;
  ctx.save();
  ctx.strokeStyle = `rgba(42,43,61,${alpha})`;
  ctx.setLineDash([2, 5]);
  ctx.lineWidth = 1;
  for (let b = 1; b < bands; b += 1) {
    const level = baseline - (b / bands) * height;
    ctx.beginPath();
    let on = false;
    for (let i = 0; i < n; i += 1) {
      const x = (i / (n - 1)) * w;
      const y = baseline - heights[i] * height;
      if (y < level) {
        if (!on) {
          ctx.moveTo(x, level);
          on = true;
        }
      } else if (on) {
        ctx.lineTo(x, level);
        on = false;
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

export { clamp, simplex2 };
