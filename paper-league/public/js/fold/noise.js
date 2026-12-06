/**
 * Fold Noise — the little noise bench behind every new surface in the arcade.
 *
 * Adapted from the ideas in Auburn/FastNoise2 (MIT, vendored at
 * `vendor/third_party/fastnoise2`): seeded gradient noise, fractal stacks,
 * ridged multifractal, domain warping and cellular fields. FastNoise2 is a
 * C++ library, so the browser build re-implements the same family of fields
 * in plain JS — deterministic, allocation-free per sample, and small enough
 * to run inside a 60 fps canvas loop.
 *
 * Everything takes a seed and returns the same numbers on every device.
 */

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const F3 = 1 / 3;
const G3 = 1 / 6;

const GRAD2 = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

const GRAD3 = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** A tiny fast PRNG (mulberry32). Returns floats in [0, 1). */
export function rng(seed = 1) {
  let a = (seed | 0) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit integer hash of two coordinates and a seed, in [0, 1). */
export function hash2i(x, y, seed = 0) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const perms = new Map();
function permFor(seed) {
  const key = seed | 0;
  const cached = perms.get(key);
  if (cached) return cached;
  const rand = rng(key * 2654435761 + 0x9e37);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;
  for (let i = 255; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  const full = new Uint8Array(512);
  for (let i = 0; i < 512; i += 1) full[i] = p[i & 255];
  perms.set(key, full);
  return full;
}

/**
 * 2D simplex noise, about [-1, 1]. Seeded by a shuffled permutation table, so
 * two seeds give independent fields; calling it a million times allocates
 * nothing.
 */
export function simplex2(x, y, seed = 0) {
  const p = permFor(seed);
  const s = (x + y) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const t = (i + j) * G2;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = x0 > y0 ? 0 : 1;
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255;
  const jj = j & 255;

  let n = 0;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 > 0) {
    const g = GRAD2[p[ii + p[jj]] & 7];
    t0 *= t0;
    n += t0 * t0 * (g[0] * x0 + g[1] * y0);
  }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 > 0) {
    const g = GRAD2[p[ii + i1 + p[jj + j1]] & 7];
    t1 *= t1;
    n += t1 * t1 * (g[0] * x1 + g[1] * y1);
  }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 > 0) {
    const g = GRAD2[p[ii + 1 + p[jj + 1]] & 7];
    t2 *= t2;
    n += t2 * t2 * (g[0] * x2 + g[1] * y2);
  }
  return 70 * n;
}

/** 3D simplex noise, about [-1, 1]; used by the voxel and paper-volume work. */
export function simplex3(x, y, z, seed = 0) {
  const p = permFor(seed);
  const s = (x + y + z) * F3;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const k = Math.floor(z + s);
  const t = (i + j + k) * G3;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const z0 = z - (k - t);
  const [i1, j1, k1, i2, j2, k2] =
    x0 >= y0
      ? y0 >= z0
        ? [1, 0, 0, 1, 1, 0]
        : x0 >= z0
          ? [1, 0, 0, 1, 0, 1]
          : [0, 0, 1, 1, 0, 1]
      : y0 < z0
        ? [0, 0, 1, 0, 1, 1]
        : x0 < z0
          ? [0, 1, 0, 0, 1, 1]
          : [0, 1, 0, 1, 1, 0];
  const ii = i & 255;
  const jj = j & 255;
  const kk = k & 255;

  const corner = (gi, xc, yc, zc) => {
    const tt = 0.6 - xc * xc - yc * yc - zc * zc;
    if (tt <= 0) return 0;
    const g = GRAD3[p[gi] % 12];
    return tt * tt * tt * tt * (g[0] * xc + g[1] * yc + g[2] * zc);
  };

  let n = 0;
  n += corner(ii + p[jj + p[kk]], x0, y0, z0);
  n += corner(ii + i1 + p[jj + j1 + p[kk + k1]], x0 - i1 + G3, y0 - j1 + G3, z0 - k1 + G3);
  n += corner(ii + i2 + p[jj + j2 + p[kk + k2]], x0 - i2 + 2 * G3, y0 - j2 + 2 * G3, z0 - k2 + 2 * G3);
  n += corner(ii + 1 + p[jj + 1 + p[kk + 1]], x0 - 1 + 3 * G3, y0 - 1 + 3 * G3, z0 - 1 + 3 * G3);
  return 32 * n;
}

/** Classic Perlin-style fractal sum of simplex octaves, normalised to [-1, 1]. */
export function fbm2(x, y, {
  seed = 0, octaves = 4, frequency = 1, lacunarity = 2, gain = 0.5, ridged = false,
} = {}) {
  let total = 0;
  let amp = 1;
  let norm = 0;
  let f = frequency;
  for (let o = 0; o < octaves; o += 1) {
    let n = simplex2(x * f, y * f, seed + o * 101);
    if (ridged) n = 1 - Math.abs(n) * 2;
    total += n * amp;
    norm += amp;
    amp *= gain;
    f *= lacunarity;
  }
  return norm ? clamp(total / norm, -1, 1) : 0;
}

/** Warp a point through two offset noise fields: the wobbly edge of a torn sheet. */
export function warp2(x, y, {
  seed = 0, amount = 0.5, frequency = 1, octaves = 2,
} = {}) {
  const nx = fbm2(x + 17.3, y - 9.1, { seed: seed + 31, octaves, frequency });
  const ny = fbm2(x - 4.7, y + 23.9, { seed: seed + 71, octaves, frequency });
  return [x + nx * amount, y + ny * amount];
}

/**
 * Cellular (Worley) field. Returns the nearest feature distance and the id of
 * its cell — the seed pattern on a sheet of handmade paper.
 */
export function cellular2(x, y, { seed = 0, frequency = 1 } = {}) {
  const px = x * frequency;
  const py = y * frequency;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  let best = Infinity;
  let second = Infinity;
  let id = 0;
  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const cx = ix + ox;
      const cy = iy + oy;
      const fx = cx + hash2i(cx, cy, seed + 1);
      const fy = cy + hash2i(cx, cy, seed + 2);
      const d = Math.hypot(px - fx, py - fy);
      if (d < best) {
        second = best;
        best = d;
        id = hash2i(cx, cy, seed + 3);
      } else if (d < second) {
        second = d;
      }
    }
  }
  return { f1: best, f2: second, edge: second - best, id };
}

/** Quantise a [-1, 1] field into paper strata bands (0 … bands-1). */
export function strata(value, bands = 6) {
  const t = clamp((value + 1) / 2, 0, 0.99999);
  return Math.floor(t * bands);
}

/** A small object-shaped front door, so game code can pass one seed around. */
export class Noise2D {
  constructor(seed = 1) {
    this.seed = seed | 0;
  }

  get(x, y) {
    return simplex2(x, y, this.seed);
  }

  fbm(x, y, opts = {}) {
    return fbm2(x, y, { seed: this.seed, ...opts });
  }

  ridged(x, y, opts = {}) {
    return fbm2(x, y, { seed: this.seed, ridged: true, ...opts });
  }

  warp(x, y, opts = {}) {
    return warp2(x, y, { seed: this.seed, ...opts });
  }

  cellular(x, y, opts = {}) {
    return cellular2(x, y, { seed: this.seed, ...opts });
  }
}

/** Interpolation helper used by callers building meshes from a field. */
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
}

export { clamp, lerp };
