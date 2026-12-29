/**
 * Fold Forge — the light and paper in front of the game.
 *
 * Adapted from ConfettiFX/The-Forge (Apache-2.0, vendored at
 * `vendor/third_party/the-forge`): The Forge is a frame graph — render
 * passes, each one a full-screen operation over the last — and this is the
 * same idea reduced to a canvas: a list of named passes (tooth, vignette,
 * light-leak, speed lines, ink blot, misregistration, fold wipe) that run in
 * order after the scene. No framebuffer reads except during a short
 * misregistration punch, so it is cheap enough for split-screen.
 *
 * The grade is additive: remove it and the game still plays, it just loses
 * the print-shop finish.
 */
import { rng } from './noise.js';
import { grainCanvas } from './materials.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

export class PaperGrade {
  constructor({ seed = 3, grain = 0.16, vignette = 0.2, leak = 0.06 } = {}) {
    this.seed = seed;
    this.rand = rng(seed * 131 + 7);
    this.grainAmount = grain;
    this.vignetteAmount = vignette;
    this.leakAmount = leak;
    this.time = 0;
    this.flash = 0;
    this.flashColor = '#fff6dc';
    this.streaks = 0;
    this.ink = 0;
    this.wipe = 0;
    this.wipeColor = '#fffdf6';
    this.registration = 0;
    this.blots = Array.from({ length: 7 }, () => ({
      x: this.rand(), y: this.rand(), r: 0.02 + this.rand() * 0.05, spin: this.rand() * TAU,
    }));
    this.tile = null;
    this.width = 0;
    this.height = 0;
  }

  /** A big moment: flash, streak and ink at once. */
  punch({ flash = 0.22, color = '#fff6dc', streaks = 0.5, ink = 0.3, registration = 0.35 } = {}) {
    this.flash = Math.max(this.flash, flash);
    this.flashColor = color;
    this.streaks = Math.max(this.streaks, streaks);
    this.ink = Math.max(this.ink, ink);
    this.registration = Math.max(this.registration, registration);
  }

  fold(color = '#fffdf6') {
    this.wipe = 1;
    this.wipeColor = color;
  }

  update(dt) {
    if (!(dt > 0)) return;
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 2.6);
    this.streaks = Math.max(0, this.streaks - dt * 2.2);
    this.ink = Math.max(0, this.ink - dt * 1.6);
    this.registration = Math.max(0, this.registration - dt * 3.4);
    this.wipe = Math.max(0, this.wipe - dt * 1.4);
    if (!this.tile) this.tile = grainCanvas({ size: 128, seed: this.seed, strength: 0.1 });
  }

  /** Draw the whole stack. `source` enables the optional misregistration pass. */
  draw(ctx, w, h, { source = null, strength = 1 } = {}) {
    this.width = w;
    this.height = h;
    if (this.grainAmount > 0) this.passTooth(ctx, w, h);
    if (this.vignetteAmount > 0) this.passVignette(ctx, w, h);
    if (this.leakAmount > 0) this.passLeak(ctx, w, h);
    if (this.streaks > 0.01) this.passStreaks(ctx, w, h);
    if (this.ink > 0.01) this.passInkBlots(ctx, w, h);
    if (this.registration > 0.01 && source) this.passRegistration(ctx, w, h, source);
    if (this.flash > 0.005) this.passFlash(ctx, w, h, strength);
    if (this.wipe > 0.005) this.passWipe(ctx, w, h);
  }

  passTooth(ctx, w, h) {
    if (!this.tile) return;
    ctx.save();
    ctx.globalAlpha = this.grainAmount;
    ctx.globalCompositeOperation = 'multiply';
    const pattern = ctx.createPattern(this.tile, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }

  passVignette(ctx, w, h) {
    ctx.save();
    const g = ctx.createRadialGradient(w / 2, h * 0.48, Math.min(w, h) * 0.34, w / 2, h * 0.52, Math.max(w, h) * 0.78);
    g.addColorStop(0, 'rgba(30,26,22,0)');
    g.addColorStop(0.7, `rgba(30,26,22,${this.vignetteAmount * 0.35})`);
    g.addColorStop(1, `rgba(30,26,22,${this.vignetteAmount})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  passLeak(ctx, w, h) {
    const t = this.time;
    const x = w * (0.78 + Math.sin(t * 0.13) * 0.08);
    const y = h * (0.12 + Math.cos(t * 0.09) * 0.05);
    const r = Math.max(w, h) * 0.46;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,238,196,${this.leakAmount})`);
    g.addColorStop(0.5, `rgba(255,206,140,${this.leakAmount * 0.35})`);
    g.addColorStop(1, 'rgba(255,206,140,0)');
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  passStreaks(ctx, w, h) {
    const cx = w / 2;
    const cy = h / 2;
    const k = this.streaks;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 22; i += 1) {
      const a = (i / 22) * TAU + this.time * 0.4 + this.rand() * 0.01;
      const inner = Math.max(w, h) * (0.3 + (i % 4) * 0.02);
      const outer = inner + Math.max(w, h) * (0.12 + (i % 5) * 0.05) * k;
      ctx.strokeStyle = `rgba(255,250,232,${0.1 + (i % 3) * 0.05})`;
      ctx.lineWidth = i % 4 ? 1 : 2.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner * 0.62);
      ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer * 0.62);
      ctx.stroke();
    }
    ctx.restore();
  }

  passInkBlots(ctx, w, h) {
    ctx.save();
    for (let i = 0; i < this.blots.length; i += 1) {
      const blot = this.blots[i];
      const a = clamp(this.ink * (0.25 + (i % 3) * 0.16), 0, 1);
      if (a <= 0.01) continue;
      const x = blot.x * w;
      const y = blot.y * h;
      const r = blot.r * Math.min(w, h) * (1 + Math.sin(this.time * 1.7 + i) * 0.08);
      ctx.globalAlpha = a;
      ctx.fillStyle = i % 2 ? 'rgba(42,43,61,0.5)' : 'rgba(217,93,74,0.4)';
      ctx.beginPath();
      for (let k = 0; k < 9; k += 1) {
        const ang = (k / 9) * TAU;
        const rr = r * (0.7 + 0.3 * Math.sin(k * 2.3 + i * 1.7));
        const px = x + Math.cos(ang) * rr;
        const py = y + Math.sin(ang) * rr * 0.85;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Printer misregistration: the scene is redrawn a hair off in cyan and coral
   * with `screen`, like a comic book printed a colour plate late. The source is
   * the game's own canvas; only used for a few frames after a big hit.
   */
  passRegistration(ctx, w, h, source) {
    const k = this.registration;
    const dx = 2 + k * 5;
    try {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = k * 0.16;
      ctx.drawImage(source, -dx, 0, w, h);
      ctx.drawImage(source, dx, 0, w, h);
      ctx.restore();
    } catch {
      // A tainted or not-yet-sized canvas just skips this pass.
    }
  }

  passFlash(ctx, w, h, strength) {
    ctx.save();
    ctx.globalAlpha = clamp(this.flash * strength, 0, 0.8);
    ctx.fillStyle = this.flashColor;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  passWipe(ctx, w, h) {
    const k = this.wipe;
    // three folded bands sweep across, like a sheet being folded shut
    ctx.save();
    ctx.fillStyle = this.wipeColor;
    const bands = 3;
    for (let i = 0; i < bands; i += 1) {
      const y0 = (i / bands) * h;
      const bh = h / bands;
      const width = w * clamp(k * 1.8 - i * 0.12, 0, 1);
      ctx.globalAlpha = 0.85 * clamp(k * 1.4 - i * 0.08, 0, 1);
      ctx.fillRect(-width, y0, width, bh + 1);
    }
    ctx.restore();
  }
}

/** One grade per scene, made in the game's constructor. */
export function createGrade(opts = {}) {
  return new PaperGrade(opts);
}

export { clamp, lerp };
