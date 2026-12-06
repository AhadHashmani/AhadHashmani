/**
 * Fold Voxels — editable paper blocks.
 *
 * Adapted from Zylann/godot_voxel (MIT, vendored at
 * `vendor/third_party/godot-voxel`): a sparse voxel volume with face-culled
 * surface extraction, so a block world is only as heavy as its skin. The
 * toolkit uses it for destructible paper props: chip a voxel board and the
 * missing cells become flying scraps, then the board folds itself back.
 *
 * A voxel is one object in a Map, so a large empty volume costs nothing.
 */

const key = (x, y, z) => `${x},${y},${z}`;

export class VoxelGrid {
  constructor({ cell = 1 } = {}) {
    this.cell = cell;
    this.map = new Map();
  }

  set(x, y, z, color = '#f8f2e2') {
    this.map.set(key(x, y, z), { x, y, z, color });
    return this;
  }

  get(x, y, z) {
    return this.map.get(key(x, y, z)) || null;
  }

  has(x, y, z) {
    return this.map.has(key(x, y, z));
  }

  remove(x, y, z) {
    return this.map.delete(key(x, y, z));
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }

  cells() {
    return [...this.map.values()];
  }

  /** Cells within a radius, for a local dent rather than a whole-volume scan. */
  around(cx, cy, cz, radius) {
    const r = Math.max(0, radius);
    const out = [];
    for (const cell of this.map.values()) {
      const dx = cell.x - cx;
      const dy = cell.y - cy;
      const dz = cell.z - cz;
      if (dx * dx + dy * dy + dz * dz <= r * r + 1e-6) out.push(cell);
    }
    return out;
  }

  /**
   * Knock a hole in the volume. Returns the removed cells, each with the
   * outward direction from the impact — enough to hand straight to a debris
   * emitter without a second pass.
   */
  fracture(cx, cy, cz, radius, { seed = 1 } = {}) {
    const removed = [];
    let n = 0;
    for (const cell of this.around(cx, cy, cz, radius)) {
      this.map.delete(key(cell.x, cell.y, cell.z));
      const dx = cell.x - cx;
      const dy = cell.y - cy;
      const dz = cell.z - cz;
      const len = Math.hypot(dx, dy, dz) || 1;
      // A little seeded jitter so the hole reads as torn paper, not a sphere.
      const j = ((Math.sin((cell.x * 17.1 + cell.y * 31.7 + cell.z * 7.3 + seed) * 12.9898) * 43758.5453) % 1 + 1) % 1;
      removed.push({
        ...cell,
        nx: dx / len,
        ny: dy / len,
        nz: dz / len,
        jitter: j,
        n: n += 1,
      });
    }
    return removed;
  }
}

/** Six faces, each as four corners in counter-clockwise winding. */
const FACES = [
  { n: [1, 0, 0], q: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { n: [-1, 0, 0], q: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], q: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { n: [0, -1, 0], q: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], q: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], q: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
];

const hex = (value) => {
  const h = String(value || '#f8f2e2').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, 'f');
  const n = parseInt(full.slice(0, 6), 16) || 0xf8f2e2;
  // three.js vertex colours are linear; a plain sRGB read is close enough for
  // matte paper, and avoids importing a colour module into a pure test file.
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/**
 * Extract only the faces that touch empty space. Interior voxels cost nothing,
 * which is the whole point of a voxel surface for a paper prop.
 */
export function surfaceQuads(grid, { scale = null, origin = [0, 0, 0] } = {}) {
  const s = scale ?? grid.cell;
  const positions = [];
  const colors = [];
  const indices = [];
  let v = 0;
  for (const cell of grid.map.values()) {
    const [r, g, b] = hex(cell.color);
    for (const face of FACES) {
      if (grid.has(cell.x + face.n[0], cell.y + face.n[1], cell.z + face.n[2])) continue;
      for (const [qx, qy, qz] of face.q) {
        positions.push(
          origin[0] + (cell.x + qx) * s,
          origin[1] + (cell.y + qy) * s,
          origin[2] + (cell.z + qz) * s,
        );
        colors.push(r, g, b);
      }
      indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
      v += 4;
    }
  }
  return { positions, colors, indices };
}

/** Fill an axis-aligned block; the backboard and crate helper. */
export function fillBox(grid, x0, y0, z0, x1, y1, z1, color) {
  for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x += 1) {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y += 1) {
      for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z += 1) {
        grid.set(x, y, z, color);
      }
    }
  }
  return grid;
}

/** Growth rule: fill a face, a hollow shell or a solid box in one call. */
export function boardGrid({ cols = 12, rows = 8, color = '#fffdf5', frame = '#c9a46a' } = {}) {
  const grid = new VoxelGrid();
  for (let x = 0; x < cols; x += 1) {
    for (let y = 0; y < rows; y += 1) {
      const edge = x === 0 || y === 0 || x === cols - 1 || y === rows - 1;
      grid.set(x, y, 0, edge ? frame : color);
    }
  }
  return grid;
}
