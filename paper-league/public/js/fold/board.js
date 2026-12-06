/**
 * Paper Board — a destructible, self-repairing sheet of card.
 *
 * A reusable slice of the two destruction engines: `voxel.js` supplies the
 * sparse cell volume and `physics.js` (shaped after Jolt) drives the chips
 * that come out of it. Hoops uses it for the backboard, but any prop can:
 * create a board, project a hit point onto it, and let the class handle the
 * hole, the flying scraps, the rebuild clock and the clipping paths.
 *
 * The board owns state only — it does not draw the face, because every game
 * projects its cells differently. It does draw its own loose chips, which are
 * screen-space bodies.
 */
import { boardGrid } from './voxel.js';
import { PaperBody, PaperPhysics } from './physics.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class PaperBoard {
  constructor({
    cols = 12,
    rows = 8,
    width = 1.84,
    height = 1.21,
    originY = 0,
    color = '#fffdf5',
    frame = '#f2e3c4',
    gravity = 1450,
    maxBodies = 90,
    shardCap = 60,
    rebuildTime = 2.7,
  } = {}) {
    this.cols = Math.max(1, cols | 0);
    this.rows = Math.max(1, rows | 0);
    this.width = width;
    this.height = height;
    // `originY` is the bottom edge in the caller's units: Hoops draws the
    // board from y 2.73 to 3.94, a muscle-car prop might start at 0.
    this.originY = originY;
    this.color = color;
    this.frame = frame;
    this.rebuildTime = rebuildTime;
    this.grid = this.makeGrid();
    this.physics = new PaperPhysics({ gravity, maxBodies, sleepSpeed: 9 });
    this.shards = [];
    this.rebuildIn = 0;
    this.shardCap = shardCap;
    this.repairs = 0;
  }

  makeGrid() {
    return boardGrid({
      cols: this.cols,
      rows: this.rows,
      color: this.color,
      frame: this.frame,
    });
  }

  get cells() {
    return this.grid.cells();
  }

  get size() {
    return this.grid.size;
  }

  has(cx, cy, cz = 0) {
    return this.grid.has(cx, cy, cz);
  }

  cellAt(u, v) {
    return {
      cx: Math.floor(clamp(u, 0, 0.999) * this.cols),
      cy: Math.floor(clamp(v, 0, 0.999) * this.rows),
    };
  }

  /**
   * Chip the board at a board-space point (x, y in the same units as the
   * drawn board). `project` turns that point into `{x, y, s}` so the chips
   * leave from the right place on screen. Returns the removed cells and the
   * projected impact.
   */
  chipAt(x, y, { project = null, seed = 1, radius = null } = {}) {
    const u = (x + this.width / 2) / this.width;
    const v = (this.originY + this.height - y) / this.height;
    const { cx, cy } = this.cellAt(u, v);
    if (!this.grid.has(cx, cy, 0)) return { removed: [], point: null };
    const reach = radius == null ? 1.25 + Math.random() * 0.9 : radius;
    const removed = this.grid.fracture(cx, cy, 0, reach, { seed });
    if (!removed.length) return { removed: [], point: null };
    this.rebuildIn = this.rebuildTime;
    const point = project ? project(x, y) : null;
    if (point) this.spawn(removed, point, cx, cy);
    return { removed, point };
  }

  /** The hole becomes paper bodies: fly out, tumble, settle on the given floor. */
  spawn(removed, p, cx, cy) {
    const scale = Math.max(0.6, Math.min(1.6, (p.s || 1) / 40));
    for (const cell of removed.slice(0, 20)) {
      const jitter = (cell.jitter ?? 0.5) - 0.5;
      const angle = Math.atan2(cell.ny, cell.nx) + jitter * 1.3;
      const speed = 70 + (cell.jitter ?? 0.5) * 190;
      const w = (4 + (cell.jitter ?? 0.5) * 7) * scale;
      const h = (3 + (1 - (cell.jitter ?? 0.5)) * 6) * scale;
      const body = new PaperBody({
        x: p.x + (cell.x - cx) * 9 * scale,
        y: p.y + (cell.y - cy) * 8 * scale,
        r: Math.max(w, h) * 0.45,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 90,
        spin: jitter * 12,
        restitution: 0.32,
        friction: 0.5,
        drag: 0.55,
        color: cell.color || this.color,
        data: { w, h },
      });
      this.physics.add(body);
      this.shards.push({ body, life: 1.1 + (cell.jitter ?? 0.5) * 0.9 });
      if (this.shards.length > this.shardCap) {
        const old = this.shards.shift();
        this.physics.remove(old.body);
      }
    }
  }

  /**
   * Advance the chips and the rebuild clock. Returns true on the frame the
   * board folds itself shut, so the caller can add its own pop.
   */
  update(dt, { floor = null, left = null, right = null } = {}) {
    this.physics.floor = floor;
    this.physics.left = left;
    this.physics.right = right;
    this.physics.step(dt);
    if (this.shards.length) {
      for (const shard of this.shards) shard.life -= dt;
      this.shards = this.shards.filter((shard) => {
        if (shard.life > 0) return true;
        this.physics.remove(shard.body);
        return false;
      });
    }
    let rebuilt = false;
    if (this.rebuildIn > 0) {
      this.rebuildIn = Math.max(0, this.rebuildIn - dt);
      if (this.rebuildIn === 0) {
        this.grid = this.makeGrid();
        this.repairs += 1;
        rebuilt = true;
      }
    }
    return rebuilt;
  }

  /** The surviving cells, as paths ready for `ctx.clip()`. */
  clipPath(ctx, project) {
    let drawn = 0;
    ctx.beginPath();
    for (let cy = 0; cy < this.rows; cy += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        if (!this.grid.has(cx, cy, 0)) continue;
        const x0 = -this.width / 2 + (cx / this.cols) * this.width;
        const x1 = -this.width / 2 + ((cx + 1) / this.cols) * this.width;
        const y0 = this.originY + this.height - ((cy + 1) / this.rows) * this.height;
        const y1 = this.originY + this.height - (cy / this.rows) * this.height;
        const cell = [
          project(x0, y1),
          project(x1, y1),
          project(x1, y0),
          project(x0, y0),
        ];
        if (cell.some((q) => !q)) continue;
        ctx.moveTo(cell[0].x, cell[0].y);
        for (let i = 1; i < cell.length; i += 1) ctx.lineTo(cell[i].x, cell[i].y);
        ctx.closePath();
        drawn += 1;
      }
    }
    return drawn;
  }

  drawShards(ctx) {
    for (const shard of this.shards) {
      const b = shard.body;
      const { w, h } = b.data;
      const fade = Math.min(1, shard.life / 0.35);
      ctx.save();
      ctx.globalAlpha = 0.95 * fade;
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      ctx.fillStyle = b.color;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = 'rgba(42,43,61,0.26)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.beginPath();
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, -h * 0.18);
      ctx.strokeStyle = 'rgba(42,43,61,0.16)';
      ctx.stroke();
      ctx.restore();
    }
  }
}
