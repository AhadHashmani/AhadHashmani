// Foldverse effects over the TV picture.
//
// Kaleydo's worlds already have 3D particles; this is the paper-cut layer on
// top: confetti, ink, crease shockwaves and star pops, drawn in screen space so
// every sport (which all render through different worlds and cameras) gets the
// same Foldverse reaction to a big moment.
//
// The engine is the same idea as `public/js/fold/fx.js`: effects are data
// (count, speed, life, size, colour) and one small renderer draws folded paper
// shapes. The canvas is a sibling of the WebGL canvas, fixed over it, and never
// takes pointer events.

type BitKind = 'shard' | 'confetti' | 'ink' | 'ring' | 'star' | 'strip';

interface Bit {
  kind: BitKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  rot: number;
  spin: number;
  grav: number;
  drag: number;
  color: string;
  alpha: number;
  phase: number;
  grow?: number;
}

const PAPER = '#fbf5e7';
const GOLD = '#ffc94d';
const INK = '#22232f';
const CORAL = '#d95d4a';
const TEAL = '#4f9faf';
const MINT = '#93d36b';

const TAU = Math.PI * 2;

const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

export class FoldFx {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bits: Bit[] = [];
  private w = 1;
  private h = 1;
  private dpr = 1;

  constructor(host: HTMLCanvasElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.dataset.foldfx = 'tv';
    this.canvas.style.cssText = [
      'position:fixed', 'inset:0', 'width:100%', 'height:100%',
      'pointer-events:none', 'z-index:1',
    ].join(';');
    host.insertAdjacentElement('afterend', this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Foldverse effects need a 2D context');
    this.ctx = ctx;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Fire a named paper moment. Coordinates default to the middle of the TV. */
  burst(kind: 'confetti' | 'crease' | 'ink' | 'firework' | 'star', x?: number, y?: number, scale = 1) {
    const cx = x ?? this.w / 2;
    const cy = y ?? this.h * 0.3;
    const start = this.bits.length;
    if (kind === 'confetti') {
      this.emit('confetti', 42, { x: cx, y: cy - this.h * 0.05, up: -this.h * 0.12, speed: this.h * 0.5, life: [1.1, 2.1], size: [4, 9], grav: this.h * 0.55, drag: 0.5, colors: [GOLD, CORAL, TEAL, PAPER, MINT, '#e8a2b4'], spin: 14, flutter: 3 });
      this.emit('star', 10, { x: cx, y: cy, speed: this.h * 0.35, life: [0.25, 0.5], size: [5, 12], colors: [GOLD, PAPER] });
    } else if (kind === 'crease') {
      this.emit('ring', 2, { x: cx, y: cy, speed: [0, 0], life: [0.3, 0.45], size: [26, 44], colors: [GOLD, PAPER], grow: this.h * 0.28 });
      this.emit('shard', 28, { x: cx, y: cy, speed: this.h * 0.42, life: [0.5, 1.1], size: [4, 10], colors: [PAPER, GOLD, CORAL, TEAL], grav: this.h * 0.9, spin: 16 });
      this.emit('ink', 8, { x: cx, y: cy, speed: this.h * 0.2, life: [0.3, 0.6], size: [6, 15], colors: [INK, CORAL], grav: this.h * 0.2, drag: 1.3 });
    } else if (kind === 'ink') {
      this.emit('ink', 16, { x: cx, y: cy, speed: this.h * 0.28, life: [0.35, 0.8], size: [5, 17], colors: [INK, INK, CORAL], grav: this.h * 0.35, drag: 1.1 });
      this.emit('shard', 8, { x: cx, y: cy, speed: this.h * 0.2, life: [0.4, 0.8], size: [2, 5], colors: [PAPER, '#f4ecd8'], grav: this.h * 0.6, spin: 10 });
    } else if (kind === 'firework') {
      this.emit('star', 34, { x: cx, y: cy, speed: this.h * 0.5, life: [0.6, 1.2], size: [5, 12], colors: [GOLD, '#e8a2b4', TEAL, PAPER], grav: this.h * 0.35, drag: 0.6 });
      this.emit('ring', 1, { x: cx, y: cy, speed: [0, 0], life: [0.55, 0.8], size: [14, 22], colors: ['#e8a2b4'], grow: this.h * 0.22 });
    } else {
      this.emit('star', 14, { x: cx, y: cy, speed: this.h * 0.25, life: [0.2, 0.45], size: [5, 13], colors: [GOLD, PAPER] });
    }
    // scale is a size multiplier on the batch that was just emitted
    if (scale !== 1) {
      for (let i = start; i < this.bits.length; i += 1) {
        const b = this.bits[i];
        b.size *= scale;
        b.vx *= scale;
        b.vy *= scale;
      }
    }
    if (this.bits.length > 520) this.bits.splice(0, this.bits.length - 520);
  }

  private emit(kind: BitKind, count: number, o: {
    x: number; y: number; speed?: number | [number, number]; up?: number;
    life: [number, number]; size: [number, number]; colors: string[];
    grav?: number; drag?: number; spin?: number; grow?: number; flutter?: number;
  }) {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * TAU;
      const speed = Array.isArray(o.speed)
        ? rand(o.speed[0], o.speed[1])
        : (o.speed ?? 0) * rand(0.35, 1);
      const life = rand(o.life[0], o.life[1]);
      this.bits.push({
        kind,
        x: o.x + rand(-6, 6),
        y: o.y + rand(-4, 4),
        vx: Math.cos(a) * speed + (o.flutter ? Math.cos(a + Math.PI / 2) * rand(10, 40) : 0),
        vy: Math.sin(a) * speed + (o.up ?? 0),
        life,
        max: life,
        size: rand(o.size[0], o.size[1]),
        rot: rand(0, TAU),
        spin: rand(-(o.spin ?? 6), o.spin ?? 6),
        grav: o.grav ?? 0,
        drag: o.drag ?? 0.4,
        color: pick(o.colors),
        alpha: 1,
        phase: rand(0, TAU),
      });
      const bit = this.bits[this.bits.length - 1];
      if (kind === 'ring') bit.grow = o.grow ?? 120;
    }
  }

  update(dt: number) {
    const step = Math.min(Math.max(dt, 0), 0.05);
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    if (!this.bits.length) return;
    let alive = 0;
    for (const b of this.bits) {
      if (b.life <= 0) continue;
      b.life -= step;
      if (b.life <= 0) continue;
      b.vy += b.grav * step;
      const drag = 1 - Math.min(0.9, b.drag * step);
      b.vx *= drag;
      b.vy *= drag;
      b.x += b.vx * step;
      b.y += b.vy * step;
      b.rot += b.spin * step;
      this.draw(b, 1 - b.life / b.max);
      alive += 1;
    }
    if (!alive) this.bits.length = 0;
    else this.bits = this.bits.filter((b) => b.life > 0);
  }

  private draw(b: Bit, t: number) {
    const ctx = this.ctx;
    const fade = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, fade) * b.alpha;
    if (b.kind === 'ring') {
      const r = b.size + (b.grow ?? 120) * t;
      ctx.translate(b.x, b.y);
      ctx.scale(1, 0.5);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = Math.max(1, 4 * (1 - t));
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
    } else if (b.kind === 'shard') {
      const s = b.size * (1 - t * 0.2);
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.moveTo(-s, -s * 0.6);
      ctx.lineTo(s * 0.9, -s * 0.4);
      ctx.lineTo(s * 0.6, s);
      ctx.lineTo(-s * 0.85, s * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(34,35,47,0.3)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    } else if (b.kind === 'confetti') {
      const s = b.size;
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.scale(Math.max(0.15, Math.abs(Math.cos(b.rot * 2 + b.phase))), 1);
      ctx.fillStyle = b.color;
      ctx.fillRect(-s, -s * 0.4, s * 2, s * 0.8);
    } else if (b.kind === 'ink') {
      const s = b.size * (0.8 + t * 0.7);
      ctx.translate(b.x, b.y);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * TAU;
        const r = s * (0.72 + 0.28 * Math.sin(i * 3.3 + b.phase));
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    } else if (b.kind === 'star') {
      const s = b.size * (1 - t * 0.4);
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * TAU;
        const r = i % 2 ? s * 0.26 : s;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
    } else {
      const s = b.size;
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.fillStyle = b.color;
      ctx.fillRect(-s, -s * 0.25, s * 2, s * 0.5);
    }
    ctx.restore();
  }

  clear() {
    this.bits.length = 0;
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  destroy() {
    this.canvas.remove();
  }
}
