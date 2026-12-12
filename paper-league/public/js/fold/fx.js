/**
 * Fold Effects — effects as data, paper as the medium.
 *
 * Adapted from effekseer/Effekseer (MIT, vendored at
 * `vendor/third_party/effekseer`): an effect is a stack of emitters, each with
 * a count, speed range, lifetime, size curve and colour set; the renderer is
 * one small switch. Effekseer plays `.efkefc` files through a WebGL runtime;
 * this plays the same idea through a canvas, with paper shards, ink blobs,
 * crease rings and confetti instead of sprites.
 *
 * The presets are the vocabulary every game shares, so a crease boom in
 * tennis reads like a crease boom in basketball.
 */
import { rng } from './noise.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const pick = (list, rand) => list[Math.floor(rand() * list.length)];
const between = (range, rand) => {
  if (Array.isArray(range)) return range[0] + rand() * (range[1] - range[0]);
  return range;
};

export const FX_COLORS = {
  paper: '#fbf5e7',
  cream: '#f4ecd8',
  ink: '#2a2b3d',
  coral: '#d95d4a',
  orange: '#f1652f',
  gold: '#ffc94d',
  green: '#93d36b',
  teal: '#4f9faf',
  blue: '#5f9fc8',
  pink: '#e8a2b4',
  white: '#fffdf5',
};

const PAPER_MIX = [FX_COLORS.paper, FX_COLORS.white, FX_COLORS.cream, FX_COLORS.gold, FX_COLORS.coral, FX_COLORS.teal];

/**
 * The shared effect shelf. Every layer is declarative; `amount` scales counts
 * at spawn time, so a big moment can triple the same effect without a second
 * preset.
 */
export const FX_PRESETS = {
  courtBounce: {
    layers: [
      { kind: 'ring', count: 1, life: [0.16, 0.22], size: [5, 8], grow: [45, 65], width: [1.5, 2], color: [FX_COLORS.paper], alpha: 0.75 },
      { kind: 'shard', count: 6, speed: [55, 120], life: [0.18, 0.3], size: [2, 4], color: PAPER_MIX, gravity: 360, drag: 1, spin: [-4, 4], alpha: 0.8 },
    ],
  },
  /** A hit that folds the air: ring, shards, ink and star flecks. */
  creaseBoom: {
    layers: [
      {
        kind: 'ring', count: 2, life: [0.34, 0.5], size: [22, 44], grow: [120, 220],
        color: [FX_COLORS.gold, FX_COLORS.paper], width: [4, 2.2], alpha: 0.9,
      },
      {
        kind: 'shard', count: 26, speed: [140, 420], life: [0.55, 1.1], size: [3, 8],
        color: PAPER_MIX, gravity: 820, drag: 0.55, spin: [-12, 12], alpha: 1,
      },
      {
        kind: 'ink', count: 9, speed: [50, 200], life: [0.28, 0.58], size: [5, 13],
        color: [FX_COLORS.ink, FX_COLORS.coral, FX_COLORS.ink], gravity: 120, drag: 1.4, alpha: 0.62,
      },
      {
        kind: 'star', count: 12, speed: [100, 330], life: [0.22, 0.5], size: [5, 13],
        color: [FX_COLORS.gold, FX_COLORS.white, FX_COLORS.orange], gravity: 60, drag: 1.6, alpha: 0.95,
      },
    ],
  },

  /** A flat splat of ink under a landing or a miss, plus a few flying drops. */
  inkSplat: {
    layers: [
      {
        kind: 'ink', count: 10, speed: [40, 190], life: [0.3, 0.7], size: [4, 16],
        color: [FX_COLORS.ink, FX_COLORS.ink, FX_COLORS.coral], gravity: 260, drag: 1.1, alpha: 0.55,
      },
      {
        kind: 'shard', count: 7, speed: [60, 200], life: [0.4, 0.8], size: [2, 5],
        color: [FX_COLORS.cream, FX_COLORS.paper], gravity: 500, drag: 0.8, alpha: 0.8,
      },
    ],
  },

  /** Paper confetti fired from a point; the scoring and finish effect. */
  confetti: {
    layers: [
      {
        kind: 'confetti', count: 34, speed: [160, 460], life: [0.8, 1.8], size: [3, 7],
        color: [FX_COLORS.gold, FX_COLORS.coral, FX_COLORS.teal, FX_COLORS.white, FX_COLORS.green],
        gravity: 330, drag: 0.45, spin: [-16, 16], flutter: 3.2, alpha: 1,
      },
      {
        kind: 'star', count: 8, speed: [120, 360], life: [0.3, 0.55], size: [5, 11],
        color: [FX_COLORS.white, FX_COLORS.gold], gravity: 40, drag: 1.2, alpha: 0.9,
      },
    ],
  },

  /** A slow paper firework: a rising shell that bursts into layered rings. */
  paperFirework: {
    layers: [
      {
        kind: 'star', count: 22, speed: [120, 340], life: [0.6, 1.2], size: [4, 10],
        color: [FX_COLORS.gold, FX_COLORS.pink, FX_COLORS.teal, FX_COLORS.white],
        gravity: 240, drag: 0.6, alpha: 0.95, shape: 'sparkle',
      },
      {
        kind: 'ring', count: 1, life: [0.6, 0.9], size: [10, 18], grow: [160, 260],
        color: [FX_COLORS.pink], width: [3, 1], alpha: 0.7,
      },
      {
        kind: 'smoke', count: 5, speed: [15, 60], life: [0.7, 1.3], size: [12, 26],
        color: ['rgba(42,43,61,0.22)'], gravity: 10, drag: 1.2, alpha: 0.35,
      },
    ],
  },

  /** A little pop for a pickup or a token: bright, quick, gone. */
  starPop: {
    layers: [
      {
        kind: 'star', count: 10, speed: [70, 240], life: [0.18, 0.4], size: [5, 12],
        color: [FX_COLORS.gold, FX_COLORS.white], gravity: 50, drag: 2, alpha: 1,
      },
      {
        kind: 'ring', count: 1, life: [0.16, 0.26], size: [8, 12], grow: [60, 90],
        color: [FX_COLORS.white], width: [2.4, 1], alpha: 0.8,
      },
    ],
  },

  /** Dust: a paper thing settling, not a spark. */
  dust: {
    layers: [
      {
        kind: 'smoke', count: 9, speed: [20, 90], life: [0.35, 0.8], size: [6, 15],
        color: ['rgba(231,212,173,0.5)', 'rgba(248,242,226,0.5)'], gravity: -20, drag: 1.5, alpha: 0.5,
      },
      {
        kind: 'shard', count: 5, speed: [40, 140], life: [0.3, 0.6], size: [1.5, 3.4],
        color: [FX_COLORS.cream, FX_COLORS.ink], gravity: 420, drag: 0.8, alpha: 0.6,
      },
    ],
  },

  /** A funnel of paper scraps; used for big folds and juggernaut moments. */
  tornado: {
    layers: [
      {
        kind: 'shard', count: 40, speed: [50, 240], life: [0.7, 1.5], size: [2.5, 7],
        color: PAPER_MIX, gravity: -140, drag: 0.4, spin: [-18, 18], swirl: [60, 150], alpha: 1,
      },
      {
        kind: 'confetti', count: 16, speed: [40, 180], life: [0.7, 1.3], size: [3, 6],
        color: [FX_COLORS.gold, FX_COLORS.pink, FX_COLORS.white], gravity: -80, drag: 0.4, swirl: [40, 100], alpha: 1,
      },
    ],
  },

  /** A tear across the screen: long paper strips and a chalk-white flash. */
  tornEdge: {
    layers: [
      {
        kind: 'strip', count: 11, speed: [140, 340], life: [0.28, 0.55], size: [20, 60],
        color: [FX_COLORS.paper, FX_COLORS.cream], gravity: 300, drag: 0.9, spin: [-8, 8], alpha: 0.95,
      },
      {
        kind: 'ring', count: 1, life: [0.18, 0.3], size: [40, 60], grow: [180, 260],
        color: [FX_COLORS.white], width: [3, 1], alpha: 0.6,
      },
    ],
  },
};

/** One effect director. Games own one each; particles are plain objects. */
export class FoldFx {
  constructor({ seed = 1, limit = 640, gravityScale = 1 } = {}) {
    this.rand = rng(seed * 7919 + 17);
    this.items = [];
    this.limit = limit;
    this.gravityScale = gravityScale;
    this.budget = 0;
  }

  get count() {
    return this.items.length;
  }

  /**
   * Fire one preset at a screen point. `scale` grows sizes and speeds, `amount`
   * multiplies particle counts (rounded), `tint` replaces the colour set.
   */
  burst(name, x, y, {
    scale = 1, amount = 1, tint = null, angle = null, spread = TAU,
    gravity = null, floor = null, speed = 1,
  } = {}) {
    const preset = FX_PRESETS[name];
    if (!preset) return 0;
    let added = 0;
    for (const layer of preset.layers) {
      const count = Math.max(0, Math.round(layer.count * amount));
      for (let i = 0; i < count; i += 1) {
        const a = angle === null ? this.rand() * TAU : angle + (this.rand() - 0.5) * spread;
        const v = between(layer.speed || [0, 0], this.rand) * scale * speed;
        const item = {
          kind: layer.kind,
          x: x + (this.rand() - 0.5) * 6,
          y: y + (this.rand() - 0.5) * 6,
          vx: Math.cos(a) * v + (layer.swirl ? Math.cos(a + Math.PI / 2) * between(layer.swirl, this.rand) * scale : 0),
          vy: Math.sin(a) * v + (layer.swirl ? Math.sin(a + Math.PI / 2) * between(layer.swirl, this.rand) * scale : 0),
          life: between(layer.life || [0.4, 0.8], this.rand),
          max: 0,
          size: between(layer.size || [3, 6], this.rand) * scale,
          grow: between(layer.grow || [0, 0], this.rand) * scale,
          width: between(layer.width || [2, 2], this.rand),
          gravity: (layer.gravity ?? 400) * (gravity ?? this.gravityScale),
          drag: layer.drag ?? 0.4,
          color: tint || pick(layer.color || PAPER_MIX, this.rand),
          alpha: layer.alpha ?? 1,
          rot: this.rand() * TAU,
          spin: between(layer.spin || [-6, 6], this.rand),
          flutter: layer.flutter || 0,
          shape: layer.shape || null,
          phase: this.rand() * TAU,
          floor,
          bounce: layer.kind === 'confetti' || layer.kind === 'shard' ? 0.35 : 0,
          seed: this.rand() * 1000,
        };
        item.max = item.life;
        this.items.push(item);
        added += 1;
      }
    }
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
    return added;
  }

  /** One emitter kind, for call sites that want a single flavour. */
  emit(kind, x, y, opts = {}) {
    const preset = {
      layers: [{
        kind,
        count: opts.count ?? 8,
        speed: opts.speed ?? [40, 200],
        life: opts.life ?? [0.3, 0.8],
        size: opts.size ?? [2, 8],
        color: opts.color ?? PAPER_MIX,
        gravity: opts.gravity ?? 400,
        drag: opts.drag ?? 0.6,
        spin: opts.spin,
        alpha: opts.alpha ?? 1,
        grow: opts.grow,
        width: opts.width,
      }],
    };
    const key = `__${kind}`;
    FX_PRESETS[key] = preset;
    try {
      return this.burst(key, x, y, opts);
    } finally {
      delete FX_PRESETS[key];
    }
  }

  update(dt, { floor = null, width = null, height = null } = {}) {
    if (!(dt > 0)) return;
    const step = Math.min(dt, 0.05);
    let alive = 0;
    for (const p of this.items) {
      if (p.life <= 0) continue;
      p.life -= step;
      if (p.life <= 0) continue;
      p.vy += p.gravity * step;
      const d = 1 - Math.min(0.85, p.drag * step);
      p.vx *= d;
      p.vy *= d;
      if (p.flutter) {
        p.vx += Math.sin(p.phase + (p.max - p.life) * p.flutter) * 26 * step;
      }
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.rot += p.spin * step;
      const fl = floor ?? p.floor;
      if (fl !== null && p.y + p.size * 0.4 > fl) {
        p.y = fl - p.size * 0.4;
        if (p.vy > 0) {
          p.vy = -p.vy * p.bounce;
          p.vx *= 0.76;
          p.spin *= 0.8;
          if (Math.abs(p.vy) < 18) p.vy = 0;
        }
      }
      if (width !== null && height !== null) {
        if (p.x < -80 || p.x > width + 80 || p.y > height + 120) {
          p.life = 0;
          continue;
        }
      }
      alive += 1;
    }
    this.items = this.items.filter((p) => p.life > 0);
    this.budget = alive;
  }

  draw(ctx) {
    if (!this.items.length) return;
    ctx.save();
    for (const p of this.items) {
      const t = 1 - p.life / p.max; // 0 → 1
      const fade = t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
      const alpha = clamp(p.alpha * fade, 0, 1);
      if (alpha <= 0.01) continue;
      ctx.globalAlpha = alpha;
      switch (p.kind) {
        case 'ring':
          this.drawRing(ctx, p, t);
          break;
        case 'ink':
          this.drawInk(ctx, p, t);
          break;
        case 'star':
          this.drawStar(ctx, p, t);
          break;
        case 'smoke':
          this.drawSmoke(ctx, p, t);
          break;
        case 'confetti':
          this.drawConfetti(ctx, p, t);
          break;
        case 'strip':
          this.drawStrip(ctx, p, t);
          break;
        case 'shard':
        default:
          this.drawShard(ctx, p, t);
          break;
      }
    }
    ctx.restore();
  }

  drawRing(ctx, p, t) {
    const r = p.size + p.grow * t;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(1, 0.55);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(0.6, p.width * (1 - t));
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha *= 0.45;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  drawInk(ctx, p, t) {
    const r = p.size * (0.8 + t * 0.8);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * 0.35);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU;
      const wob = 0.72 + 0.28 * Math.sin(i * 3.7 + p.seed);
      const rr = r * wob;
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr * 0.8;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    // a satellite drop, because ink never lands alone
    ctx.beginPath();
    ctx.arc(r * 1.15, -r * 0.5, Math.max(0.7, r * 0.2), 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawStar(ctx, p, t) {
    const r = p.size * (1 - t * 0.35);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU - Math.PI / 2;
      const rr = i % 2 === 0 ? r : r * 0.28;
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha *= 0.5;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-r * 1.4, 0);
    ctx.lineTo(r * 1.4, 0);
    ctx.stroke();
    ctx.restore();
  }

  drawSmoke(ctx, p, t) {
    const r = p.size * (0.6 + t * 1.9);
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    g.addColorStop(0, p.color);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawConfetti(ctx, p, t) {
    const s = p.size;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    // a twist as it falls: the strip vanishes edge-on and comes back
    const twist = Math.cos(p.rot * 2.2 + p.phase);
    ctx.scale(Math.max(0.12, Math.abs(twist)), 1);
    ctx.fillStyle = p.color;
    ctx.fillRect(-s, -s * 0.42, s * 2, s * 0.84);
    ctx.strokeStyle = 'rgba(42,43,61,0.22)';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(-s, -s * 0.42, s * 2, s * 0.84);
    ctx.restore();
  }

  drawStrip(ctx, p, t) {
    const s = p.size * (1 - t * 0.4);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.18);
    ctx.lineTo(s, -s * 0.32);
    ctx.lineTo(s * 0.85, s * 0.2);
    ctx.lineTo(-s * 0.9, s * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(42,43,61,0.25)';
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  }

  drawShard(ctx, p, t) {
    const s = p.size * (1 - t * 0.25);
    const h = s * (0.55 + 0.25 * Math.sin(p.seed));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    // a folded scrap: light face, cream cut edge, a crease down the middle
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(-s, -h);
    ctx.lineTo(s * 0.92, -h * 0.6);
    ctx.lineTo(s * 0.6, h);
    ctx.lineTo(-s * 0.85, h * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(42,43,61,0.3)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.moveTo(-s * 0.85, h * 0.55);
    ctx.lineTo(s * 0.2, -h * 0.15);
    ctx.stroke();
    ctx.restore();
  }

  clear() {
    this.items.length = 0;
  }
}

/** Convenience for a game with a single effect system. */
export function createFoldFx(opts = {}) {
  return new FoldFx(opts);
}
