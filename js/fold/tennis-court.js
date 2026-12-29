/** Court palettes are drawn by the same perspective camera in every venue. */
export const TENNIS_ARENAS = [
  {
    name: 'First Fold', ridge: 1, sky: ['#9ed6ec', '#cfeaf3', '#f6f0dd'], sun: ['#f4dcab', '#f7e9cd', '#f9f1d8'],
    hills: ['#d4dec7', '#c9d6c0'], grass: '#b6c8a3', berm: ['#91ac85', '#b9cf9b', '#a6bd91'],
    apron: '#e7d4ad', trim: '#f0e0bf', court: '#8fc7b6', card: '#fff0cb',
    leaves: ['#cbdcc0', '#bad0aa', '#a9c29a'],
  },
  {
    name: 'Ember Canyon', ridge: 1.6, sky: ['#efa683', '#f6c093', '#fae2b8'], sun: ['#efaa71', '#f9cf86', '#fff1c3'],
    hills: ['#cd8574', '#b57470'], grass: '#d69b79', berm: ['#a45d55', '#e7ab7e', '#c47c65'],
    apron: '#dca67e', trim: '#eec294', court: '#ae5f4c', card: '#ffddac',
    leaves: ['#f4c28c', '#d99268', '#b96d55'],
  },
  {
    name: 'Midnight Press', ridge: 1.24, sky: ['#273c73', '#6b74a6', '#c9a8bf'], sun: ['#d5c4ee', '#beb6d9', '#ece7fc'],
    hills: ['#6973a3', '#515b96'], grass: '#777ca3', berm: ['#4c507d', '#989bc3', '#666f99'],
    apron: '#7673a5', trim: '#aaa3ca', court: '#435985', card: '#ddd9f7',
    leaves: ['#bcc9e6', '#9caddb', '#657fad'],
  },
  {
    name: 'Confetti Gardens', ridge: 0.8, sky: ['#a8d6c6', '#dbebc1', '#fae9c7'], sun: ['#e7cc7d', '#f5e4b0', '#fff5c9'],
    hills: ['#9eb791', '#8c9c8f'], grass: '#a9b482', berm: ['#798b65', '#d1cc91', '#aab27d'],
    apron: '#e0ba97', trim: '#eec3a4', court: '#a95d78', card: '#f7dacd',
    leaves: ['#e7b3bc', '#cb8ca7', '#a66286'],
  },
];

const STYLES = ['fold', 'tear', 'shred'];
const DURATIONS = { fold: 2.05, tear: 1.7, shred: 2.55 };
const unit = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = unit(t); return t * t * (3 - 2 * t); };

export function canChangeTennisCourt({ rally, ball, hit, alreadyChanged }) {
  return !alreadyChanged && ball.live && ball.fire >= 4 && rally >= 11 && hit.type === 'hit'
    && (hit.kind === 'power' || hit.kind === 'smash' || (hit.grade === 'perfect' && hit.speed >= 32));
}

export function makeTennisCourtChange(number, reducedMotion, impact = 0.5) {
  const style = STYLES[(number - 1) % STYLES.length];
  return { style, elapsed: 0, duration: reducedMotion ? 0.48 : DURATIONS[style], reducedMotion, impact };
}

export function tennisCourtLift(change, seat = 0) {
  if (!change || change.reducedMotion) return 0;
  const t = unit(change.elapsed / change.duration);
  const envelope = ease(t / 0.25) * (1 - ease((t - 0.73) / 0.27));
  return envelope * (1.05 + Math.sin(t * 9 + seat * 1.3) * 0.13);
}

function polygon(ctx, points, closed = true) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  if (closed) ctx.closePath();
}

function paint(ctx, points, fill, stroke, width = 1) {
  polygon(ctx, points);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function drawTriangle(ctx, source, src, dst, shadow) {
  const [[ux, uy], [vx, vy], [wx, wy]] = src;
  const [[x, y], [xx, yy], [xxx, yyy]] = dst;
  const det = (vx - ux) * (wy - uy) - (wx - ux) * (vy - uy);
  function coeff(one, two) {
    return [(one * (wy - uy) - two * (vy - uy)) / det, ((vx - ux) * two - (wx - ux) * one) / det];
  }
  const [a, c] = coeff(xx - x, xxx - x);
  const [b, d] = coeff(yy - y, yyy - y);
  ctx.save();
  polygon(ctx, dst);
  ctx.clip();
  ctx.transform(a, b, c, d, x - a * ux - c * uy, y - b * ux - d * uy);
  ctx.drawImage(source, 0, 0);
  ctx.restore();
  paint(ctx, dst, shadow);
}

/** Four linked slabs share a projected 3D accordion hinge. */
function drawFold(ctx, source, w, h, t, card) {
  const fold = ease(t / 0.65) * Math.PI * 0.49;
  const exit = ease((t - 0.46) / 0.54);
  const slab = w / 4;
  const left = w / 2 - w * 0.5 * Math.cos(fold) + w * exit * 1.3;
  const project = (i, y) => {
    const z = (i % 2) * slab * Math.sin(fold);
    const scale = 1 + z / w * 0.62;
    return [left + i * slab * Math.cos(fold), h / 2 + (y - h / 2) * scale - h * 0.13 * exit];
  };
  for (let i = 0; i < 4; i += 1) {
    const a = project(i, 0);
    const b = project(i + 1, 0);
    const c = project(i + 1, h);
    const d = project(i, h);
    const u = i * slab;
    const v = u + slab;
    const shadow = i % 2 ? `rgba(53,32,47,${0.32 * ease(t * 4)})` : `rgba(255,246,224,${0.17 * ease(t * 4)})`;
    drawTriangle(ctx, source, [[u, 0], [v, 0], [v, h]], [a, b, c], shadow);
    drawTriangle(ctx, source, [[u, 0], [v, h], [u, h]], [a, c, d], shadow);
    if (i) paint(ctx, [a, d], null, card, 2 * ease(t * 8));
  }
}

function drawTear(ctx, source, w, h, t, card, impact) {
  const split = ease(t);
  const origin = w * mix(0.33, 0.67, unit(impact));
  const edge = Array.from({ length: 26 }, (_, i) => [
    origin + w * (Math.sin(i * 2.2) * 0.017 + Math.sin(i * 0.59) * 0.029), (i / 25) * h,
  ]);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(origin + side * w * split * 0.9, h * 0.52 + side * split * h * 0.17);
    ctx.rotate(side * split * 0.24);
    ctx.translate(-origin, -h * 0.52);
    const far = side === -1 ? -3 : w + 3;
    ctx.save();
    polygon(ctx, [[far, 0], ...edge, [far, h]]);
    ctx.clip();
    ctx.drawImage(source, 0, 0, w, h);
    ctx.restore();
    ctx.globalAlpha *= ease(t * 8);
    ctx.shadowColor = '#3b2a36';
    ctx.shadowBlur = 15;
    polygon(ctx, edge, false);
    ctx.strokeStyle = card;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#faf4e0';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

const JIGSAW_EDGE = [[0, 0], [0.34, 0], [0.42, 0.17], [0.58, 0.17], [0.66, 0]];
const JIGSAW = JIGSAW_EDGE.concat(JIGSAW_EDGE.map(([x, y]) => [1 - y, x]))
  .concat(JIGSAW_EDGE.map(([x, y]) => [1 - x, 1 + y]))
  .concat(JIGSAW_EDGE.map(([x, y]) => [-y, 1 - x]));

function drawShredder(ctx, source, incoming, w, h, t, card, court) {
  const x = w * 0.5;
  const y = h * mix(0.16, 0.54, ease((t - 0.17) / 0.45));
  const feed = ease((t - 0.09) / 0.43);
  ctx.save();
  ctx.globalAlpha *= ease(t / 0.19) * (1 - ease((t - 0.86) / 0.14));
  ctx.fillStyle = '#33293b';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(254,240,215,0.12)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 8; i += 1) {
    ctx.beginPath();
    ctx.moveTo(w * i / 8, 0);
    ctx.lineTo(w * i / 8, h);
    ctx.stroke();
  }
  ctx.restore();
  if (feed < 1) ctx.drawImage(source, x - w * 0.5 * (1 - feed), y * feed, w * (1 - feed), h * (1 - feed));
  const width = w * 0.36;
  const height = h * 0.085;
  const open = ease(t / 0.12) * (1 - ease((t - 0.68) / 0.2));
  if (open > 0) {
    ctx.save();
    ctx.globalAlpha *= open;
    const l = x - width / 2;
    const r = x + width / 2;
    paint(ctx, [[l, y], [l + width * 0.08, y - height], [r - width * 0.08, y - height], [r, y]], card, '#594250', 2);
    paint(ctx, [[l, y], [r, y], [r, y + height * 0.46], [l, y + height * 0.46]], court, '#49343b', 2);
    ctx.fillStyle = '#291922';
    ctx.fillRect(l + width * 0.045, y - height * 0.095, width * 0.91, Math.max(3, height * 0.25));
    ctx.restore();
  }
  if (t < 0.19) return;

  const cols = 8;
  const rows = 5;
  for (let i = 0; i < cols * rows; i += 1) {
    const drop = unit((t - 0.19 - ((i * 23) % 37) / 155) / 0.51);
    if (!drop) continue;
    const land = ease((drop - 0.72) / 0.28);
    const endX = (i % cols) * w / cols;
    const endY = Math.floor(i / cols) * h / rows;
    const fallX = mix(x + Math.sin(i * 8) * width * 0.45, endX, drop);
    const fallY = mix(y, endY, drop * drop) + Math.sin(Math.PI * drop) * h * 0.23;
    const size = mix(0.095, 1, land);
    ctx.save();
    ctx.globalAlpha *= 1 - ease((t - 0.87) / 0.13);
    ctx.translate(fallX, fallY);
    ctx.rotate(Math.sin(i * 7 + drop * 12) * (1 - land) * 1.2);
    const tw = w / cols;
    const th = h / rows;
    ctx.scale(Math.max(0.08, size * mix(Math.abs(Math.cos(i + drop * 10)), 1, land)), size);
    const points = JIGSAW.map(([u, v]) => [
      mix((u - 0.5) * tw * 0.28, u * tw, land), v * th,
    ]);
    if (incoming && land > 0.02) {
      ctx.save();
      polygon(ctx, points);
      ctx.clip();
      ctx.drawImage(incoming, -endX, -endY, w, h);
      ctx.restore();
      paint(ctx, points, null, card, mix(1, 0.4, land));
    } else {
      paint(ctx, points, i % 3 ? card : court, '#fdf0d8', 1.5);
    }
    ctx.restore();
  }
}

export function drawTennisCourtChange(ctx, change, w, h, card, court) {
  if (!change?.previous) return;
  const t = unit(change.elapsed / change.duration);
  ctx.save();
  ctx.scale(w / change.previous.width, h / change.previous.height);
  const oldW = change.previous.width;
  const oldH = change.previous.height;
  if (change.reducedMotion) {
    ctx.globalAlpha *= 1 - ease(t);
    ctx.drawImage(change.previous, 0, 0);
  } else if (change.style === 'fold') {
    drawFold(ctx, change.previous, oldW, oldH, t, card);
  } else if (change.style === 'tear') {
    drawTear(ctx, change.previous, oldW, oldH, t, card, change.impact);
  } else {
    drawShredder(ctx, change.previous, change.incoming, oldW, oldH, t, card, court);
  }
  ctx.restore();
}
