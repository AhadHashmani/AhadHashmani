/**
 * Fold Nav — a tiny pathfinding grid for the paper wildlife.
 *
 * Adapted from recastnavigation (Zlib, vendored at
 * `vendor/third_party/recastnavigation`): walkable cells, A* over an
 * 8-connected grid, no corner cutting, and a steering layer that follows the
 * resulting corridor. Recast is a full navmesh generator; the arcade only
 * needs a flat apron for pigeons and gulls, so this keeps the useful half.
 */

class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(node, score) {
    const item = { node, score };
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].score <= item.score) break;
      this.items[i] = this.items[p];
      i = p;
    }
    this.items[i] = item;
  }

  pop() {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length && last) {
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        if (l >= this.items.length) break;
        const pick = r < this.items.length && this.items[r].score < this.items[l].score ? r : l;
        if (this.items[pick].score >= last.score) break;
        this.items[i] = this.items[pick];
        i = pick;
      }
      this.items[i] = last;
    }
    return top;
  }
}

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142],
];

export class NavGrid {
  /**
   * `blocked(cx, cy)` is asked once per cell, lazily, and the answer cached.
   * `cell` is the world size of one cell.
   */
  constructor({
    cols, rows, cell = 1, blocked = () => false,
  }) {
    this.cols = Math.max(1, cols | 0);
    this.rows = Math.max(1, rows | 0);
    this.cell = cell;
    this.blockedFn = blocked;
    this.cache = new Map();
  }

  index(cx, cy) {
    return cy * this.cols + cx;
  }

  inBounds(cx, cy) {
    return cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows;
  }

  blocked(cx, cy) {
    if (!this.inBounds(cx, cy)) return true;
    const i = this.index(cx, cy);
    if (this.cache.has(i)) return this.cache.get(i);
    const value = Boolean(this.blockedFn(cx, cy));
    this.cache.set(i, value);
    return value;
  }

  isOpen(cx, cy) {
    return !this.blocked(cx, cy);
  }

  /** Nearest open cell, spiralling out from a blocked one. */
  nearestOpen(cx, cy, maxRadius = 12) {
    if (this.isOpen(cx, cy)) return { cx, cy };
    for (let r = 1; r <= maxRadius; r += 1) {
      for (let dy = -r; dy <= r; dy += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this.isOpen(cx + dx, cy + dy)) return { cx: cx + dx, cy: cy + dy };
        }
      }
    }
    return null;
  }

  /** A* from one cell to another. Returns [{cx,cy}…] including both ends. */
  path(from, to, { limit = 4000 } = {}) {
    if (!from || !to) return [];
    const start = this.nearestOpen(from.cx, from.cy);
    const goal = this.nearestOpen(to.cx, to.cy);
    if (!start || !goal) return [];
    if (start.cx === goal.cx && start.cy === goal.cy) return [start];

    const startI = this.index(start.cx, start.cy);
    const goalI = this.index(goal.cx, goal.cy);
    const g = new Map([[startI, 0]]);
    const came = new Map();
    const open = new MinHeap();
    const closed = new Set();
    open.push({ cx: start.cx, cy: start.cy, i: startI }, this.heuristic(start, goal));
    let visited = 0;

    while (open.size) {
      const { node } = open.pop();
      if (closed.has(node.i)) continue;
      closed.add(node.i);
      visited += 1;
      if (node.i === goalI) break;
      if (visited > limit) break;
      const current = g.get(node.i) ?? 0;
      for (const [dx, dy, cost] of DIRS) {
        const nx = node.cx + dx;
        const ny = node.cy + dy;
        if (!this.isOpen(nx, ny)) continue;
        if (dx && dy) {
          // Do not squeeze diagonally between two blocked cells.
          if (!this.isOpen(node.cx + dx, node.cy) || !this.isOpen(node.cx, node.cy + dy)) continue;
        }
        const ni = this.index(nx, ny);
        if (closed.has(ni)) continue;
        const tentative = current + cost;
        if (tentative < (g.get(ni) ?? Infinity)) {
          g.set(ni, tentative);
          came.set(ni, node.i);
          open.push({ cx: nx, cy: ny, i: ni }, tentative + this.heuristic({ cx: nx, cy: ny }, goal));
        }
      }
    }

    if (!came.has(goalI) && goalI !== startI) return [];
    const out = [{ cx: goal.cx, cy: goal.cy }];
    let cur = goalI;
    let guard = 0;
    while (cur !== startI && guard < 10_000) {
      const prev = came.get(cur);
      if (prev === undefined) return [];
      out.push({ cx: prev % this.cols, cy: Math.floor(prev / this.cols) });
      cur = prev;
      guard += 1;
    }
    out.reverse();
    return out;
  }

  heuristic(a, b) {
    const dx = Math.abs(a.cx - b.cx);
    const dy = Math.abs(a.cy - b.cy);
    // octile distance: exact for an 8-connected grid with 1/√2 costs
    return (dx + dy) + (1.4142 - 2) * Math.min(dx, dy);
  }

  worldToCell(x, y) {
    return { cx: Math.floor(x / this.cell), cy: Math.floor(y / this.cell) };
  }

  cellToWorld(cx, cy) {
    return { x: (cx + 0.5) * this.cell, y: (cy + 0.5) * this.cell };
  }

  invalidate() {
    this.cache.clear();
  }
}

/**
 * A paper bird or a pigeon: follows a corridor from the nav grid, sidesteps
 * the player, and picks a new destination when it arrives.
 */
export class Wanderer {
  constructor({
    x = 0, y = 0, speed = 34, rng = Math.random, color = '#f4ecd8',
    radius = 7, kind = 'bird', pause = [0.4, 2.2],
  } = {}) {
    this.x = x;
    this.y = y;
    this.speed = speed;
    this.rng = rng;
    this.color = color;
    this.radius = radius;
    this.kind = kind;
    this.pauseRange = pause;
    this.path = [];
    this.index = 0;
    this.wait = 0;
    this.flip = 1;
    this.bob = rng() * Math.PI * 2;
    this.moving = false;
    this.target = null;
  }

  pickTarget(grid) {
    for (let tries = 0; tries < 18; tries += 1) {
      const cx = Math.floor(this.rng() * grid.cols);
      const cy = Math.floor(this.rng() * grid.rows);
      if (!grid.isOpen(cx, cy)) continue;
      const here = grid.worldToCell(this.x, this.y);
      const path = grid.path(here, { cx, cy });
      if (path.length > 2) {
        this.path = path;
        this.index = 0;
        this.target = { cx, cy };
        return true;
      }
    }
    return false;
  }

  /**
   * `avoid` is a list of {x, y, r} the bird politely steps around; the steer
   * is added on top of the corridor so it never looks like it is on rails.
   */
  update(dt, grid, { avoid = [], onArrive = null } = {}) {
    this.bob += dt * (this.moving ? 9 : 2.4);
    if (this.wait > 0) {
      this.wait = Math.max(0, this.wait - dt);
      this.moving = false;
      return;
    }
    if (!this.path.length || this.index >= this.path.length) {
      this.moving = false;
      if (this.target && onArrive) onArrive(this.target);
      this.target = null;
      this.wait = this.pauseRange[0] + this.rng() * (this.pauseRange[1] - this.pauseRange[0]);
      this.pickTarget(grid);
      return;
    }

    const node = this.path[this.index];
    const p = grid.cellToWorld(node.cx, node.cy);
    let dx = p.x - this.x;
    let dy = p.y - this.y;
    const dist = Math.hypot(dx, dy);
    if (dist < Math.max(2, grid.cell * 0.24)) {
      this.index += 1;
      return;
    }
    dx /= dist;
    dy /= dist;
    for (const a of avoid) {
      const ax = this.x - a.x;
      const ay = this.y - a.y;
      const d = Math.hypot(ax, ay) || 1;
      const reach = (a.r || 20) + this.radius;
      if (d < reach) {
        const push = (reach - d) / reach;
        dx += (ax / d) * push * 1.8;
        dy += (ay / d) * push * 1.8;
      }
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const speed = this.speed * (this.kind === 'gull' ? 1.5 : 1);
    this.x += dx * speed * dt;
    this.y += dy * speed * dt;
    if (Math.abs(dx) > 0.08) this.flip = dx < 0 ? -1 : 1;
    this.moving = true;
  }
}

/** A light separation rule for a small flock (boids, minus the drama). */
export function flockStep(birds, dt, { width, height, speed = 60 } = {}) {
  for (let i = 0; i < birds.length; i += 1) {
    const a = birds[i];
    let alignX = 0;
    let alignY = 0;
    let sepX = 0;
    let sepY = 0;
    let count = 0;
    for (let j = 0; j < birds.length; j += 1) {
      if (i === j) continue;
      const b = birds[j];
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < (a.r || 20) + (b.r || 20)) {
        sepX += (dx / d) * (1 - d / 60);
        sepY += (dy / d) * (1 - d / 60);
        alignX += b.vx || 0;
        alignY += b.vy || 0;
        count += 1;
      }
    }
    a.vx = (a.vx || 0) + sepX * 240 * dt + (alignX / Math.max(1, count)) * 0.02;
    a.vy = (a.vy || 0) + sepY * 240 * dt + (alignY / Math.max(1, count)) * 0.02;
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    a.vx *= 1 - 0.9 * dt;
    a.vy *= 1 - 0.9 * dt;
    if (a.x < 0 || a.x > width) a.vx *= -0.8;
    if (a.y < 0 || a.y > height) a.vy *= -0.8;
    a.x = Math.max(0, Math.min(width, a.x));
    a.y = Math.max(0, Math.min(height, a.y));
    // keep a cruising speed so a flock never stalls in mid-air
    const v = Math.hypot(a.vx, a.vy) || 1;
    a.vx = (a.vx / v) * speed;
    a.vy = (a.vy / v) * speed;
  }
}
