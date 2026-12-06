/**
 * Fold Materials — the paper mill.
 *
 * Adapted from RodZill4/material-maker (MIT, vendored at
 * `vendor/third_party/material-maker`): a material is a graph of small
 * procedural passes (fill, noise, warp, grain, highlight) baked to a texture.
 * Material Maker exports Godot/Unity textures; this module bakes the same
 * kinds of paper stocks straight into canvases the browser can draw or hand
 * to three.js.
 *
 * Kind names: paper, kraft, card, marble, foil, halftone, ink, sky.
 * Every function is cached by its options, so a game can ask for the same
 * stock on every frame without allocating.
 */
import { fbm2, cellular2, rng, warp2 } from './noise.js';

const cache = new Map();

export const PAPER_STOCKS = {
  paper: { base: '#fbf5e7', ink: '#c9b99a', fibre: '#a8997a', grain: 0.05 },
  kraft: { base: '#d9b27c', ink: '#a9744f', fibre: '#8a5a36', grain: 0.11 },
  card: { base: '#c9a46a', ink: '#8a6a3f', fibre: '#6f5330', grain: 0.09 },
  marble: { base: '#f3ede2', ink: '#b9a9b2', fibre: '#7d6d8a', grain: 0.04 },
  foil: { base: '#ffe6a8', ink: '#e79ac0', fibre: '#9fd7e8', grain: 0.03 },
  halftone: { base: '#f6e8cc', ink: '#2a2b3d', fibre: '#d95d4a', grain: 0.06 },
  ink: { base: '#20232f', ink: '#3d4560', fibre: '#7c8aa6', grain: 0.04 },
  sky: { base: '#8ccbeb', ink: '#e8f4fb', fibre: '#6da8c6', grain: 0.02 },
};

const canvasOf = (w, h) => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, w | 0);
  c.height = Math.max(1, h | 0);
  return c;
};

const hex = (value) => {
  const h = String(value).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16) || 0;
  return [((n >> 16) & 255), ((n >> 8) & 255), (n & 255)];
};

const rgba = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/**
 * Bake one stock. Returns an HTMLCanvasElement (or null in a headless test
 * environment, in which case the metadata is still useful).
 */
export function materialCanvas(kind = 'paper', opts = {}) {
  const spec = PAPER_STOCKS[kind] || PAPER_STOCKS.paper;
  const {
    size = 256, seed = 1, repeat = 1, contrast = 1, tint = null,
  } = opts;
  const key = `${kind}|${size}|${seed}|${repeat}|${contrast}|${tint || ''}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = canvasOf(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const base = hex(tint || spec.base);
  const ink = hex(spec.ink);
  const fibre = hex(spec.fibre);

  // 1. the sheet
  ctx.fillStyle = rgba(base);
  ctx.fillRect(0, 0, size, size);

  // 2. tooth: a fine per-pixel dither, the same trick as paper3d's grain
  const img = ctx.getImageData(0, 0, size, size);
  const rand = rng(seed * 7919 + 13);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rand() - 0.5) * 14 * contrast;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n * 0.8));
  }
  ctx.putImageData(img, 0, 0);

  // 3. long fibres, warped around the sheet
  ctx.lineWidth = 1;
  const fibreCount = kind === 'foil' ? 40 : 150;
  for (let i = 0; i < fibreCount; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const [wx, wy] = warp2(x * 0.02, y * 0.02, { seed: seed + 3, amount: 0.6, frequency: 1.4 });
    ctx.strokeStyle = rgba(fibre, 0.05 + rand() * 0.09);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(
      x + Math.cos(wx) * 14, y + Math.sin(wy) * 5,
      x + 22 + Math.sin(wx) * 9, y + 7 + Math.cos(wy) * 4,
      x + 30 + rand() * 18, y + 2,
    );
    ctx.stroke();
  }

  // 4. stock-specific passes
  if (kind === 'marble') {
    for (let i = 0; i < 9; i += 1) {
      const y0 = rand() * size;
      ctx.strokeStyle = rgba(ink, 0.12 + rand() * 0.14);
      ctx.lineWidth = 0.6 + rand() * 2.2;
      ctx.beginPath();
      for (let x = 0; x <= size; x += 6) {
        const n = fbm2(x * 0.012, (y0 + i * 20) * 0.012, { seed: seed + i, octaves: 4 });
        const y = y0 + n * 28 + Math.sin(x * 0.03 + i) * 6;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (kind === 'foil') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, 'rgba(255,255,255,0.02)');
    grad.addColorStop(0.35, 'rgba(255,170,220,0.35)');
    grad.addColorStop(0.55, 'rgba(160,240,255,0.3)');
    grad.addColorStop(0.8, 'rgba(255,225,120,0.34)');
    grad.addColorStop(1, 'rgba(255,255,255,0.02)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < 26; i += 1) {
      ctx.fillStyle = i % 2 ? '#ffffff' : rgba(ink, 0.6);
      ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 22, 0.6);
    }
    ctx.globalAlpha = 1;
  } else if (kind === 'halftone') {
    const cellSize = Math.max(4, Math.round(size / 28));
    ctx.fillStyle = rgba(ink, 0.24);
    for (let y = 0; y < size; y += cellSize) {
      for (let x = 0; x < size; x += cellSize) {
        const n = fbm2(x * 0.02, y * 0.02, { seed, octaves: 3 }) * 0.5 + 0.5;
        const r = n * cellSize * 0.34;
        if (r > 0.3) {
          ctx.beginPath();
          ctx.arc(x + cellSize / 2, y + cellSize / 2, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  } else if (kind === 'kraft' || kind === 'card') {
    for (let i = 0; i < 90; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rgba(ink, 0.03 + rand() * 0.07);
      ctx.beginPath();
      ctx.ellipse(x, y, 1 + rand() * 3, 0.4 + rand() * 1.4, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'ink') {
    for (let i = 0; i < 26; i += 1) {
      const x = rand() * size;
      const y = rand() * size;
      const c = cellular2(x * 0.02, y * 0.02, { seed: seed + i, frequency: 1.2 });
      ctx.fillStyle = rgba(ink, 0.06 + c.edge * 0.2);
      ctx.beginPath();
      ctx.arc(x, y, 1 + c.f1 * 16, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'sky') {
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, rgba(base, 1));
    grad.addColorStop(0.7, 'rgba(232,244,251,0.35)');
    grad.addColorStop(1, 'rgba(255,253,247,0.65)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    ctx.globalAlpha = 0.3;
    for (let i = 0; i < 24; i += 1) {
      const x = rand() * size;
      const y = rand() * size * 0.7;
      ctx.fillStyle = '#fffdf7';
      ctx.beginPath();
      ctx.ellipse(x, y, 4 + rand() * 20, 1.4 + rand() * 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // 5. a faint crease grid, so a tiled surface still reads as folded paper
  ctx.strokeStyle = rgba(ink, 0.035);
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i += 1) {
    const p = (i / 4) * size + 0.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  if (repeat > 1) {
    // repeat is a hint for the caller; the canvas itself stays one tile
    canvas.dataset.repeat = String(repeat);
  }
  cache.set(key, canvas);
  return canvas;
}

/** A data URL for CSS/three.js (`map.src`). Null when there is no DOM. */
export function materialDataURL(kind, opts) {
  const canvas = materialCanvas(kind, opts);
  return canvas ? canvas.toDataURL('image/png') : null;
}

/** Metadata for the material shelf; no canvas needed. */
export function materialSpec(kind = 'paper', opts = {}) {
  const spec = PAPER_STOCKS[kind] || PAPER_STOCKS.paper;
  return { ...spec, ...opts, kind: PAPER_STOCKS[kind] ? kind : 'paper' };
}

/**
 * A tight, tileable paper grain for the post layer: no fibres, just tooth, so
 * it can sit over any scene without a visible repeat.
 */
export function grainCanvas({ size = 128, seed = 9, strength = 0.08 } = {}) {
  const key = `grain|${size}|${seed}|${strength}`;
  if (cache.has(key)) return cache.get(key);
  const canvas = canvasOf(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const rand = rng(seed);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = 128 + (rand() - 0.5) * 255 * strength * 2;
    img.data[i] = n;
    img.data[i + 1] = n - 1;
    img.data[i + 2] = n - 3;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  cache.set(key, canvas);
  return canvas;
}

/** Forget every baked stock (tests, quality changes, a new sheet size). */
export function clearMaterialCache() {
  cache.clear();
}
