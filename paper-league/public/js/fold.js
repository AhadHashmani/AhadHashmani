/**
 * The folding loader.
 *
 * A sheet of paper folds itself into a crane, holds for a beat, and unfolds.
 * It is the loading state, the match intro and the "saving" spinner, so the
 * paper metaphor is doing real work rather than sitting in the corner as a
 * logo.
 *
 * Drawn on a canvas at whatever size it is given, in a 1×1 local space.
 */

const SHEET = '#f8f2e2';
const SHADE = '#e7dcc4';
const INK = '#232733';
const ACCENT = '#e4572e';

function poly(ctx, pts, fill, stroke, width = 0.01) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

/**
 * One frame. `p` is 0..1 through the fold cycle.
 * 0.00–0.24  flat sheet with creases
 * 0.24–0.44  right half folds over
 * 0.44–0.62  bottom half folds up
 * 0.62–0.86  the crane opens out
 * 0.86–1.00  back to a sheet
 */
/** The plane a crane folds into: a dart, seen almost head-on. */
function planeShape(ctx, grow) {
  ctx.scale(grow, grow);
  poly(ctx, [[-0.46, 0.22], [-0.06, -0.02], [0.06, -0.02], [0.46, 0.22], [0.3, 0.32], [-0.3, 0.32]], SHADE, INK, 0.012);
  poly(ctx, [[-0.07, -0.36], [0.07, -0.36], [0.11, 0.16], [0, 0.46], [-0.11, 0.16]], SHEET, INK, 0.013);
  poly(ctx, [[-0.16, -0.3], [-0.32, -0.14], [0.32, -0.14], [0.16, -0.3]], SHEET, INK, 0.011);
  poly(ctx, [[0, 0.46], [0.11, 0.16], [0.03, 0.1]], ACCENT, INK, 0.008);
  ctx.beginPath();
  ctx.moveTo(0, 0.4);
  ctx.lineTo(0, -0.34);
  ctx.strokeStyle = 'rgba(35,39,51,0.35)';
  ctx.lineWidth = 0.01;
  ctx.stroke();
}

function frame(ctx, p, target = 'crane') {
  // Local space is centred on the canvas: (0, 0) is the middle, one unit is the
  // canvas's short side. The sheet is 0.68 units across.
  const s = 0.34;
  ctx.save();
  ctx.rotate(-0.08 + Math.sin(p * Math.PI * 2) * 0.05);

  if (p < 0.24) {
    const p2 = p / 0.24;
    const scale = 0.85 + p2 * 0.15;
    ctx.scale(scale, scale);
    poly(ctx, [[-s, -s], [s, -s], [s, s], [-s, s]], SHEET, INK, 0.016);
    ctx.strokeStyle = SHADE;
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.moveTo(-s, -s); ctx.lineTo(s, s);
    ctx.moveTo(s, -s); ctx.lineTo(-s, s);
    ctx.moveTo(0, -s); ctx.lineTo(0, s);
    ctx.stroke();
  } else if (p < 0.44) {
    // Right half swings left and closes.
    const k = (p - 0.24) / 0.2;
    const open = 1 - k;
    poly(ctx, [[-s, -s], [s, -s], [s, s], [-s, s]], SHADE, INK, 0.016);
    poly(ctx, [[0, -s], [0 + s * open, -s * open * 0.18], [0 + s * open, s * open * 0.18], [0, s]], SHEET, INK, 0.016);
  } else if (p < 0.62) {
    // Bottom half swings up.
    const k = (p - 0.44) / 0.18;
    const open = 1 - k;
    poly(ctx, [[-s, -s], [s, -s], [s, s], [-s, s]], SHADE, INK, 0.014);
    poly(ctx, [[-s, 0], [s, 0], [s, 0 + s * open], [-s, 0 + s * open]], SHEET, INK, 0.014);
  } else if (p < 0.86) {
    const k = (p - 0.62) / 0.24;
    const grow = 0.55 + Math.sin(Math.min(1, k) * Math.PI * 0.5) * 0.65;
    if (target === 'plane') {
      planeShape(ctx, grow);
      ctx.restore();
      return;
    }
    // The crane: body, long neck, beak, wing and tail.
    ctx.scale(grow, grow);
    poly(ctx, [[-0.3, 0.02], [-0.02, 0.16], [0.24, 0.04], [0.2, -0.12], [-0.12, -0.1]], SHEET, INK, 0.012);
    poly(ctx, [[-0.16, 0.06], [-0.44, 0.26], [-0.2, 0.2], [0.02, 0.1]], SHADE, INK, 0.01);
    poly(ctx, [[-0.22, -0.06], [-0.46, -0.22], [-0.18, -0.14]], SHADE, INK, 0.01);
    poly(ctx, [[0.22, 0.03], [0.3, 0.34], [0.4, 0.3], [0.28, -0.02]], SHEET, INK, 0.011);
    poly(ctx, [[0.34, 0.36], [0.58, 0.3], [0.36, 0.25]], ACCENT, INK, 0.01);
    ctx.beginPath();
    ctx.arc(0.31, 0.35, 0.014, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
  } else {
    // Unfold back to a sheet.
    const k = (p - 0.86) / 0.14;
    const open = k;
    poly(ctx, [[-s, -s], [s, -s], [s, s], [-s, s]], SHADE, INK, 0.014);
    poly(ctx, [[-s * open, -s * open], [s * open, -s * open], [s * open, s * open], [-s * open, s * open]], SHEET, INK, 0.014);
  }

  ctx.restore();
}

export class FoldLoader {
  constructor(canvas, { cycle = 2600, target = 'crane' } = {}) {
    this.canvas = canvas;
    this.cycle = cycle;
    this.target = target === 'plane' ? 'plane' : 'crane';
    this.raf = null;
    this.startedAt = 0;
  }

  size() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return { w, h };
  }

  render(now) {
    const { w, h } = this.size();
    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // Local space is 1×1, so one local unit is the canvas's short side.
    const unit = Math.min(w, h);
    ctx.translate(w / 2, h / 2);
    ctx.scale(unit, unit);
    const p = ((now - this.startedAt) % this.cycle) / this.cycle;
    frame(ctx, p, this.target);
  }

  start() {
    if (this.raf) return this;
    this.startedAt = performance.now();
    const tick = (now) => {
      this.render(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    return this;
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    return this;
  }
}

/** Full-screen overlay: fold in, reveal the court, fold away. */
export function playFoldTransition(canvas, { duration = 1500, target = 'crane' } = {}) {
  return new Promise((resolve) => {
    const loader = new FoldLoader(canvas, { cycle: 900, target }).start();
    const started = performance.now();
    const tick = (now) => {
      if (now - started >= duration) {
        loader.stop();
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
