/**
 * Fold Mesh — weld, cache-sort and decimate the paper geometry.
 *
 * Adapted from zeux/meshoptimizer (MIT, vendored at
 * `vendor/third_party/meshoptimizer`): welding duplicate vertices, reordering
 * triangles for the vertex cache, and collapsing detail into fewer triangles.
 * The browser build uses these on generated terrain, voxel surfaces and the
 * 3D confetti mesh, where a few thousand vertices per burst add up.
 *
 * All functions are pure arrays-in/arrays-out so they can run in a build tool,
 * a test and the page with the same code.
 */

const keyOf = (x, y, z, eps) => {
  const q = 1 / eps;
  return `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`;
};

/**
 * Merge vertices that land on the same point (within `eps`) and rewrite the
 * index buffer. Attributes (colours, normals) are merged only when equal, so a
 * hard colour seam is never accidentally smoothed away.
 */
export function weldVertices(positions, indices, {
  colors = null, normals = null, eps = 1e-4,
} = {}) {
  const count = positions.length / 3;
  const map = new Map();
  const remap = new Uint32Array(count);
  const outPos = [];
  const outCol = colors ? [] : null;
  const outNor = normals ? [] : null;
  for (let i = 0; i < count; i += 1) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    let key = keyOf(x, y, z, eps);
    if (colors) key += `|${colors[i * 3].toFixed(3)},${colors[i * 3 + 1].toFixed(3)},${colors[i * 3 + 2].toFixed(3)}`;
    if (normals) key += `|${normals[i * 3].toFixed(2)},${normals[i * 3 + 1].toFixed(2)},${normals[i * 3 + 2].toFixed(2)}`;
    let at = map.get(key);
    if (at === undefined) {
      at = outPos.length / 3;
      map.set(key, at);
      outPos.push(x, y, z);
      if (outCol) outCol.push(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]);
      if (outNor) outNor.push(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]);
    }
    remap[i] = at;
  }
  const outIdx = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]];
    const b = remap[indices[i + 1]];
    const c = remap[indices[i + 2]];
    if (a === b || b === c || a === c) continue;
    outIdx.push(a, b, c);
  }
  return {
    positions: outPos,
    indices: outIdx,
    colors: outCol,
    normals: outNor,
    remap,
  };
}

/** Average number of cache misses per triangle (lower is friendlier to the GPU). */
export function cacheScore(indices, cacheSize = 32) {
  const cache = [];
  let misses = 0;
  for (let i = 0; i < indices.length; i += 1) {
    const v = indices[i];
    const at = cache.indexOf(v);
    if (at >= 0) {
      cache.splice(at, 1);
      cache.unshift(v);
    } else {
      misses += 1;
      cache.unshift(v);
      if (cache.length > cacheSize) cache.pop();
    }
  }
  return indices.length ? misses / (indices.length / 3) : 0;
}

/**
 * Greedy triangle ordering: always take the next triangle that reuses the most
 * vertices already in the cache. This is the cheap half of meshoptimizer's
 * reorder; it never changes what the mesh looks like.
 */
export function reorderTriangles(indices, { cacheSize = 32 } = {}) {
  const tris = [];
  for (let i = 0; i < indices.length; i += 3) tris.push([indices[i], indices[i + 1], indices[i + 2]]);
  const cache = [];
  const out = [];
  const used = new Uint8Array(tris.length);
  while (out.length < indices.length) {
    let best = -1;
    let bestScore = -1;
    for (let t = 0; t < tris.length; t += 1) {
      if (used[t]) continue;
      const tri = tris[t];
      let score = 0;
      for (const v of tri) if (cache.includes(v)) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = t;
        if (score === 3) break;
      }
    }
    if (best < 0) break;
    used[best] = 1;
    const tri = tris[best];
    out.push(tri[0], tri[1], tri[2]);
    for (const v of tri) {
      const at = cache.indexOf(v);
      if (at >= 0) cache.splice(at, 1);
      cache.unshift(v);
      if (cache.length > cacheSize) cache.pop();
    }
  }
  return out;
}

/**
 * Cluster decimation: snap vertices to a grid, keep one per cell and drop
 * triangles that collapse. Ratio 0.5 means a grid twice as coarse, which is
 * usually about half the triangles on a smooth paper surface.
 */
export function simplify(positions, indices, ratio = 0.5) {
  if (!(ratio > 0 && ratio < 1)) return { positions: positions.slice(), indices: indices.slice() };
  const count = positions.length / 3;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i += 1) {
    minX = Math.min(minX, positions[i * 3]);
    minY = Math.min(minY, positions[i * 3 + 1]);
    minZ = Math.min(minZ, positions[i * 3 + 2]);
    maxX = Math.max(maxX, positions[i * 3]);
    maxY = Math.max(maxY, positions[i * 3 + 1]);
    maxZ = Math.max(maxZ, positions[i * 3 + 2]);
  }
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const cell = span * Math.max(0.005, ratio) * 0.12;
  const map = new Map();
  const remap = new Uint32Array(count);
  const outPos = [];
  for (let i = 0; i < count; i += 1) {
    const key = keyOf(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], cell);
    let at = map.get(key);
    if (at === undefined) {
      at = outPos.length / 3;
      map.set(key, at);
      outPos.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
    }
    remap[i] = at;
  }
  const outIdx = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]];
    const b = remap[indices[i + 1]];
    const c = remap[indices[i + 2]];
    if (a === b || b === c || a === c) continue;
    outIdx.push(a, b, c);
  }
  return { positions: outPos, indices: outIdx };
}

/** Stats for tests and the dev overlay. */
export function meshStats(positions, indices) {
  return {
    vertices: positions.length / 3,
    triangles: indices.length / 3,
    cache: cacheScore(indices),
  };
}

/** The whole recipe, in the order a build step would apply it. */
export function optimizeMesh(positions, indices, {
  colors = null, ratio = 1, sort = true,
} = {}) {
  let mesh = weldVertices(positions, indices, { colors });
  if (ratio < 1) {
    const simple = simplify(mesh.positions, mesh.indices, ratio);
    mesh = { ...mesh, positions: simple.positions, indices: simple.indices };
  }
  if (sort) mesh.indices = reorderTriangles(mesh.indices);
  return mesh;
}
