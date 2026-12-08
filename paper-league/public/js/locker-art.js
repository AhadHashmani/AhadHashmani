/**
 * Locker drawings, shared by the phone's shelf and the race craft on the TV:
 * die-cut stickers, a side-on plane or boat, a trail swatch and a golf shirt.
 * Plain 2D canvas, so the phone shows the Locker without WebGL.
 */
import { colorHex, golfOutfit } from '/shared/locker.js';

const INK = '#2a2b3d';
const CREAM = '#fffaf0';

const SHAPES = {
  star(g, r) {
    for (let i = 0; i < 10; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const d = i % 2 ? r * 0.45 : r;
      g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * d, Math.sin(a) * d);
    }
    g.closePath();
  },
  bolt(g, r) {
    const pts = [[0.2, -1], [-0.55, 0.12], [-0.05, 0.12], [-0.25, 1], [0.55, -0.18], [0.05, -0.18]];
    pts.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * r, y * r));
    g.closePath();
  },
  heart(g, r) {
    g.moveTo(0, r * 0.85);
    g.bezierCurveTo(-r * 1.2, -r * 0.1, -r * 0.6, -r * 1.05, 0, -r * 0.45);
    g.bezierCurveTo(r * 0.6, -r * 1.05, r * 1.2, -r * 0.1, 0, r * 0.85);
    g.closePath();
  },
  eye(g, r) {
    g.ellipse(0, 0, r, r * 0.62, 0, 0, Math.PI * 2);
  },
  crown(g, r) {
    const pts = [[-1, 0.6], [-1, -0.5], [-0.5, 0], [0, -0.85], [0.5, 0], [1, -0.5], [1, 0.6]];
    pts.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * r, y * r));
    g.closePath();
  },
  duck(g, r) {
    g.ellipse(-r * 0.1, r * 0.25, r * 0.8, r * 0.55, 0, 0, Math.PI * 2);
    g.moveTo(r * 0.73, -r * 0.45);
    g.arc(r * 0.35, -r * 0.45, r * 0.38, 0, Math.PI * 2);
  },
};

const FILL = { star: '#ffc94d', bolt: '#ffd23f', heart: '#ef476f', eye: '#fffdf6', crown: '#f2b134', duck: '#ffd23f' };

const DETAIL = {
  eye(g, r) {
    g.beginPath();
    g.arc(0, 0, r * 0.42, 0, Math.PI * 2);
    g.fillStyle = '#3e7cb1';
    g.fill();
    g.beginPath();
    g.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    g.fillStyle = INK;
    g.fill();
    g.beginPath();
    g.arc(r * 0.1, -r * 0.12, r * 0.08, 0, Math.PI * 2);
    g.fillStyle = CREAM;
    g.fill();
  },
  duck(g, r) {
    g.beginPath();
    g.moveTo(r * 0.68, -r * 0.5);
    g.lineTo(r * 1.08, -r * 0.4);
    g.lineTo(r * 0.68, -r * 0.3);
    g.closePath();
    g.fillStyle = '#ff8a3d';
    g.fill();
    g.beginPath();
    g.arc(r * 0.42, -r * 0.55, r * 0.07, 0, Math.PI * 2);
    g.fillStyle = INK;
    g.fill();
  },
};

/** One sticker centred on (x, y) with radius r, in the context's own units. */
export function drawSticker(g, id, x, y, r) {
  const shape = SHAPES[id];
  if (!shape) return;
  g.save();
  g.translate(x, y);
  g.lineJoin = 'round';
  // Die-cut: a cream margin first, then the print.
  g.beginPath();
  shape(g, r);
  g.lineWidth = r * 0.34;
  g.strokeStyle = CREAM;
  g.stroke();
  g.fillStyle = FILL[id];
  g.fill();
  g.lineWidth = r * 0.08;
  g.strokeStyle = INK;
  g.stroke();
  DETAIL[id]?.(g, r);
  g.restore();
}

/** Trail colours; the race steps through them slowly (no fast flashing on a TV). */
export const TRAIL_COLORS = {
  paper: ['#ffffff'],
  ink: ['#2a2b3d'],
  confetti: ['#ef476f', '#ffd23f', '#06d6a0', '#118ab2'],
  rainbow: ['#e4572e', '#f2b134', '#3aa676', '#2f7fd8', '#9b5de5'],
  gold: ['#d4a72c', '#ffe08a'],
};

export function trailColor(id, t) {
  const list = TRAIL_COLORS[id] || TRAIL_COLORS.paper;
  return list[Math.floor(t * 1.5) % list.length];
}

function fit(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.lineJoin = 'round';
  return { g, w, h };
}

function poly(g, pts, fill, stroke = INK, width = 2) {
  g.beginPath();
  pts.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x, y));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = width;
  g.strokeStyle = stroke;
  g.stroke();
}

/** The craft as the TV folds it: a dart seen from above, or a boat side-on. */
export function paintCraft(canvas, kind, part = {}) {
  const { g, w, h } = fit(canvas);
  const color = colorHex(part.color);
  const s = Math.min(w / 2.4, h);
  g.save();
  g.translate(w / 2, h / 2);
  g.scale(s, s);
  if (kind === 'boat') {
    g.beginPath();
    for (let x = -1.1; x <= 1.1; x += 0.05) g.lineTo(x, 0.3 + Math.sin(x * 9) * 0.025);
    g.lineTo(1.1, 0.5);
    g.lineTo(-1.1, 0.5);
    g.fillStyle = '#9fd8f0';
    g.fill();
    poly(g, [[-0.55, 0.12], [0, -0.42], [0.55, 0.12]], color, INK, 0.025);
    poly(g, [[-0.85, 0.12], [0.85, 0.12], [0.62, 0.34], [-0.62, 0.34]], color, INK, 0.025);
    g.fillStyle = 'rgba(42,43,61,0.18)';
    g.fillRect(-0.85, 0.12, 1.7, 0.05);
    drawSticker(g, part.sticker, 0, -0.08, 0.15);
  } else {
    poly(g, [[0.95, 0], [-0.75, -0.42], [-0.5, 0], [-0.75, 0.42]], color, INK, 0.025);
    g.strokeStyle = 'rgba(42,43,61,0.38)';
    g.lineWidth = 0.02;
    g.beginPath();
    g.moveTo(0.95, 0);
    g.lineTo(-0.5, 0);
    g.stroke();
    g.fillStyle = 'rgba(255,250,236,0.6)';
    g.beginPath();
    g.moveTo(0.95, 0);
    g.lineTo(-0.6, -0.06);
    g.lineTo(-0.6, 0.06);
    g.closePath();
    g.fill();
    drawSticker(g, part.sticker, -0.22, -0.2, 0.13);
  }
  g.restore();
}

/** A swoosh in the trail's colours. */
export function paintTrail(canvas, id) {
  const { g, w, h } = fit(canvas);
  const list = TRAIL_COLORS[id] || TRAIL_COLORS.paper;
  const n = 24;
  for (let i = 0; i < n; i += 1) {
    const a = i / n;
    const b = (i + 1) / n;
    const y = (t) => h * (0.62 - Math.sin(t * Math.PI) * 0.28);
    g.beginPath();
    g.moveTo(w * (0.1 + a * 0.8), y(a));
    g.lineTo(w * (0.1 + b * 0.8), y(b));
    g.lineCap = 'round';
    g.lineWidth = 4 + a * 7;
    g.strokeStyle = id === 'paper' ? INK : list[i % list.length];
    g.stroke();
    if (id === 'paper') {
      g.lineWidth = 2 + a * 7;
      g.strokeStyle = '#ffffff';
      g.stroke();
    }
  }
}

/** The golf shirt over the same pilot: colour, ruled or grid print, optional tie. */
export function paintGolf(canvas, id) {
  const { g, w, h } = fit(canvas);
  const o = golfOutfit(id);
  const s = Math.min(w, h) * 0.9;
  g.save();
  g.translate(w / 2, h * 0.08);
  g.scale(s, s);
  const shirt = [[-0.22, 0], [-0.46, 0.14], [-0.38, 0.34], [-0.28, 0.3], [-0.28, 0.86], [0.28, 0.86], [0.28, 0.3], [0.38, 0.34], [0.46, 0.14], [0.22, 0], [0.08, 0.06], [-0.08, 0.06]];
  poly(g, shirt, o.color, INK, 0.02);
  g.save();
  g.beginPath();
  shirt.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x, y));
  g.closePath();
  g.clip();
  g.strokeStyle = o.accent;
  g.globalAlpha = 0.55;
  g.lineWidth = 0.012;
  for (let y = 0.12; y < 0.9; y += 0.07) {
    g.beginPath();
    g.moveTo(-0.5, y);
    g.lineTo(0.5, y);
    g.stroke();
  }
  if (o.pattern === 'grid') {
    for (let x = -0.42; x < 0.5; x += 0.07) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 0.9);
      g.stroke();
    }
  }
  g.restore();
  poly(g, [[-0.08, 0.06], [0, 0.16], [0.08, 0.06], [0.22, 0], [0, 0.12], [-0.22, 0]], CREAM, INK, 0.015);
  if (o.accessory === 'tie') poly(g, [[-0.035, 0.14], [0.035, 0.14], [0.05, 0.5], [0, 0.57], [-0.05, 0.5]], o.accent, INK, 0.012);
  g.restore();
}
