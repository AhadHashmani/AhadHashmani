/**
 * Paper Wildlife — pigeons on the apron, gulls over the islands.
 *
 * Two of the vendored engines meet here: Recast-style navigation gives each
 * bird a corridor around the court, and the ozz-style blend graph gives it a
 * flap that fades into a glide. The birds are drawn as folded paper, so they
 * belong to the set even when they wander onto it.
 */
import { NavGrid, Wanderer } from './nav.js';
import { MotionBlend, proceduralClip } from './anim.js';
import { rng } from './noise.js';

const TAU = Math.PI * 2;

function wingClip(rate = 1) {
  return proceduralClip('wing', 0.42 / rate, { wing: 10 }, (channel, t) => Math.sin(t * TAU));
}

/**
 * A flock in a world-space rectangle. `blocked` gets world metres, which is
 * easier to reason about than cells when the court is already a rectangle.
 */
export function createFlock({
  count = 5, minX = -10, maxX = 10, minZ = -15, maxZ = 15,
  cell = 1.4, blocked = () => false, seed = 7, kind = 'pigeon', speed = 2.4,
  palette = null,
} = {}) {
  const cols = Math.max(2, Math.round((maxX - minX) / cell));
  const rows = Math.max(2, Math.round((maxZ - minZ) / cell));
  const grid = new NavGrid({
    cols,
    rows,
    cell,
    blocked: (cx, cy) => {
      const x = minX + (cx + 0.5) * cell;
      const z = minZ + (cy + 0.5) * cell;
      return blocked(x, z);
    },
  });
  const rand = rng(seed);
  const birds = [];
  for (let i = 0; i < count; i += 1) {
    let x = minX + rand() * (maxX - minX);
    let z = minZ + rand() * (maxZ - minZ);
    if (blocked(x, z)) {
      x = minX + 0.8;
      z = minZ + 0.8;
    }
    const mixer = new MotionBlend({ wing: 0 });
    mixer.add(wingClip(0.8 + rand() * 0.7));
    mixer.play('wing', { fade: 0.05, weight: 0.5, speed: 0.7 + rand() * 0.6 });
    birds.push({
      x,
      z,
      walk: 0,
      flip: 1,
      kind,
      color: palette ? palette[i % palette.length] : null,
      wanderer: new Wanderer({
        x: x - minX,
        y: z - minZ,
        speed: speed * (0.8 + rand() * 0.5),
        rng: rand,
        radius: kind === 'gull' ? 0.16 : 0.09,
        kind,
        pause: kind === 'gull' ? [1.6, 4.2] : [0.6, 2.8],
      }),
      mixer,
      seed: rand() * 100,
    });
  }
  grid.path({ cx: 0, cy: 0 }, { cx: cols - 1, cy: rows - 1 });
  return { birds, grid, minX, minZ, maxX, maxZ, kind };
}

/** Step the flock; `avoid` is in world coordinates. */
export function updateFlock(flock, dt, { avoid = [] } = {}) {
  for (const bird of flock.birds) {
    const localAvoid = avoid.map((a) => ({ x: a.x - flock.minX, y: a.z - flock.minZ, r: a.r }));
    bird.wanderer.update(dt, flock.grid, { avoid: localAvoid });
    // Sidestepping a player must never park a pigeon on the court: if the
    // avoid push landed in a blocked cell, step back to the nearest apron
    // cell instead of leaving the bird in the playing area.
    const cx = Math.floor(bird.wanderer.x / flock.grid.cell);
    const cz = Math.floor(bird.wanderer.y / flock.grid.cell);
    if (flock.grid.blocked(cx, cz)) {
      const open = flock.grid.nearestOpen(cx, cz, 4);
      if (open) {
        const spot = flock.grid.cellToWorld(open.cx, open.cy);
        bird.wanderer.x = spot.x;
        bird.wanderer.y = spot.y;
        // Drop the old corridor too; otherwise the next step steers straight
        // back toward the court and the bird jitters on the boundary.
        bird.wanderer.path = [];
        bird.wanderer.index = 0;
        bird.wanderer.wait = 0.15;
        bird.wanderer.target = null;
        bird.wanderer.pickTarget(flock.grid);
      }
    }
    const x = flock.minX + bird.wanderer.x;
    const z = flock.minZ + bird.wanderer.y;
    const dx = x - bird.x;
    const dz = z - bird.z;
    bird.x = x;
    bird.z = z;
    bird.speed = Math.hypot(dx, dz) / Math.max(0.0001, dt);
    if (Math.abs(dx) > 0.01) bird.flip = dx < 0 ? -1 : 1;
    bird.walk += dt * (bird.wanderer.moving ? 9 : 1.2);
    const mixer = bird.mixer;
    if (bird.wanderer.moving) mixer.play('wing', { fade: 0.12, weight: 1, speed: 1.1 });
    else mixer.play('wing', { fade: 0.3, weight: 0.15, speed: 0.4 });
    mixer.update(dt);
  }
}

function poly(ctx, pts, fill, stroke = 'rgba(42,43,61,0.5)', width = 0.8) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

/**
 * Draw the flock through a game projector: `project(x, y, z)` returns
 * `{x, y, s}` in screen pixels. The birds stand on the ground plane.
 */
export function drawFlock(ctx, flock, project, time) {
  for (const bird of flock.birds) {
    const p = project(bird.x, 0.03, bird.z);
    if (!p) continue;
    const gull = bird.kind === 'gull';
    const s = p.s * (gull ? 0.11 : 0.075);
    if (s < 0.6) continue;
    const hop = Math.abs(Math.sin(bird.walk)) * s * 0.18;
    const wing = bird.mixer.channels.wing || 0;
    const body = bird.color || (gull ? '#fffdf5' : '#9aa1b2');
    const belly = gull ? '#e9eef3' : '#c7ccd8';

    // contact shadow
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = '#2a2b3d';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + s * 0.08, s * 0.9, s * 0.26, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(p.x, p.y - hop);
    ctx.scale(bird.flip * s, -s);
    // tail
    poly(ctx, [[-0.9, 0.38], [-1.55, 0.62], [-1.35, 0.18], [-0.8, 0.18]], bird.color ? body : '#c3c7d1');
    // body: a folded teardrop
    poly(ctx, [[-0.95, 0.32], [-0.35, 0.72], [0.42, 0.58], [0.7, 0.28], [0.1, 0.02], [-0.7, 0.08]], body);
    poly(ctx, [[-0.6, 0.12], [0.1, 0.06], [0.45, 0.3], [-0.2, 0.28]], belly, null);
    // neck and head
    poly(ctx, [[0.55, 0.34], [0.95, 0.72], [1.18, 0.58], [0.95, 0.26]], body);
    ctx.beginPath();
    ctx.arc(1.03, 0.66, 0.17, 0, TAU);
    ctx.fillStyle = bird.color ? body : (gull ? '#fffdf5' : '#8c93a4');
    ctx.fill();
    ctx.strokeStyle = 'rgba(42,43,61,0.4)';
    ctx.lineWidth = 0.03;
    ctx.stroke();
    // beak
    poly(ctx, [[1.18, 0.66], [1.5, 0.6], [1.2, 0.54]], gull ? '#ffc94d' : '#e8a2b4', 'rgba(42,43,61,0.35)', 0.03);
    // eye
    ctx.beginPath();
    ctx.arc(1.09, 0.72, 0.035, 0, TAU);
    ctx.fillStyle = '#2a2b3d';
    ctx.fill();
    // legs
    if (!gull) {
      ctx.strokeStyle = '#e08a6a';
      ctx.lineWidth = 0.045;
      for (const lx of [-0.32, -0.08]) {
        ctx.beginPath();
        ctx.moveTo(lx, 0.06);
        ctx.lineTo(lx - 0.05, -0.28);
        ctx.lineTo(lx + 0.12, -0.28);
        ctx.stroke();
      }
    }
    // wings: the blend graph's wing channel is the flap angle
    const flap = wing * 0.55;
    ctx.save();
    ctx.translate(-0.15, 0.42);
    ctx.rotate(flap);
    poly(ctx, [[0, 0], [-0.75, 0.5], [-1.25, 0.28], [-0.55, -0.06]], gull ? '#f2f4f6' : '#b8bdc9', 'rgba(42,43,61,0.35)', 0.035);
    ctx.restore();
    ctx.save();
    ctx.translate(-0.02, 0.44);
    ctx.rotate(-flap * 0.55);
    poly(ctx, [[0, 0], [0.4, 0.52], [0.75, 0.34], [0.35, -0.04]], bird.color ? body : '#a9afbd', 'rgba(42,43,61,0.3)', 0.03);
    ctx.restore();
    // a cheerful head bob, so a standing pigeon is never a still image
    ctx.restore();
  }
}
