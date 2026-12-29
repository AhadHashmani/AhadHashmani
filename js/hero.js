/**
 * Lobby artwork.
 *
 * The front page of an arcade should show the arcade. These are small, live
 * paper scenes painted straight onto the page's canvases: a folded world with a
 * plane in it, a court with two athletes, a sky gate, and a ribbon of road.
 * Each one is drawn from the same facets as the games themselves, so the lobby
 * and the court are visibly cut from the same sheet.
 */
import { facet, shade, withAlpha, glow, chevron } from './paper.js';
import { drawAvatar, idlePose, PALETTES } from './avatar.js';

const INK = '#2a2b3d';
const PAPER = '#fffdf7';
const ACCENT = '#ff6a3d';

function skyWash(ctx, w, h, pal) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, pal[0]);
  g.addColorStop(0.6, pal[1]);
  g.addColorStop(1, pal[2]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function sun(ctx, x, y, r, t) {
  glow(ctx, x, y, r * 2.4, '#ffe9b0', 0.3);
  for (let i = 0; i < 10; i += 1) {
    const a0 = (i / 10) * Math.PI * 2 + t * 0.05;
    const a1 = ((i + 1) / 10) * Math.PI * 2 + t * 0.05;
    facet(ctx, [
      [x, y],
      [x + Math.cos(a0) * r, y + Math.sin(a0) * r],
      [x + Math.cos(a1) * r, y + Math.sin(a1) * r],
    ], { fill: i % 2 ? '#fff6d8' : '#ffeab6', ink: null });
  }
}

function mountains(ctx, w, h, base, drift, pal) {
  const range = (color, lit, dim, height, speed, alpha) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    for (let i = -1; i < 5; i += 1) {
      const x = i * (w * 0.34) - drift * speed;
      const peak = base - height * (0.75 + Math.sin(i * 2.1) * 0.25);
      facet(ctx, [[x, base], [x + w * 0.17, peak], [x + w * 0.175, base]], {
        fill: lit, ink: null, lit: shade(lit, 1.1), dim: lit,
      });
      facet(ctx, [[x + w * 0.17, peak], [x + w * 0.34, base], [x + w * 0.175, base]], {
        fill: dim, ink: null, lit: dim, dim: shade(dim, 0.85),
      });
    }
    ctx.restore();
  };
  range(pal[0], pal[1], pal[2], h * 0.42, 0.3, 0.85);
  range(pal[1], shade(pal[1], 1.1), pal[0], h * 0.28, 0.55, 0.95);
}

function clouds(ctx, w, h, base, drift, count = 4) {
  for (let i = 0; i < count; i += 1) {
    const x = ((i * w * 0.37 + base * 0.6 - drift * (0.4 + i * 0.12)) % (w + 220)) - 80;
    const y = h * (0.12 + (i % 3) * 0.11);
    const s = 16 + (i % 3) * 9;
    facet(ctx, [
      [x - s * 2.4, y + s * 0.4], [x - s * 1.2, y - s * 0.5], [x, y + s * 0.1],
      [x + s * 1.3, y - s * 0.4], [x + s * 2.2, y + s * 0.4], [x, y + s * 0.7],
    ], { fill: PAPER, ink: 'rgba(42,43,61,0.1)', width: 1, lit: '#ffffff', dim: '#ece4d2' });
  }
}

/** The paper dart, small, with its banner trailing. */
export function miniPlane(ctx, x, y, size, t, { tilt = 0, banner = true } = {}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(size / 100, size / 100);
  facet(ctx, [[-6, -8], [-92, 40], [-76, 58], [0, 34]], { fill: '#ece0c2', ink: INK, width: 3, lit: '#f9f0d9', dim: '#cdbc97' });
  facet(ctx, [[6, -8], [92, 40], [76, 58], [0, 34]], { fill: '#fffaf0', ink: INK, width: 3, lit: '#ffffff', dim: '#e8dabc' });
  facet(ctx, [[0, -62], [20, 22], [0, 58], [-20, 22]], { fill: PAPER, ink: INK, width: 3.2, lit: '#ffffff', dim: '#e6d8ba' });
  facet(ctx, [[0, -62], [7, -16], [0, 58], [-7, -16]], { fill: ACCENT, ink: 'rgba(42,43,61,0.2)', width: 1.4, lit: '#ff9a6c', dim: '#c4471c' });
  ctx.restore();
  if (!banner) return;
  // A paper pennant on a trailing string.
  ctx.save();
  const sway = Math.sin(t * 2) * 4;
  ctx.strokeStyle = 'rgba(42,43,61,0.35)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - size * 0.7, y + size * 0.1);
  ctx.quadraticCurveTo(x - size * 0.95, y + size * 0.25 + sway, x - size * 1.15, y + size * 0.2 + sway);
  ctx.stroke();
  facet(ctx, [
    [x - size * 1.15, y + size * 0.2 + sway],
    [x - size * 1.4, y + size * 0.32 + sway],
    [x - size * 1.15, y + size * 0.44 + sway],
  ], { fill: ACCENT, ink: 'rgba(42,43,61,0.3)', width: 1, lit: '#ff9a6c', dim: '#d0501f' });
  ctx.restore();
}

function gate(ctx, x, y, r, t) {
  glow(ctx, x, y, r * 2.4, '#ffb089', 0.35);
  const sides = 12;
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2 + t * 0.2;
    const a1 = ((i + 1) / sides) * Math.PI * 2 + t * 0.2;
    const inner = r * 0.72;
    facet(ctx, [
      [x + Math.cos(a0) * r, y + Math.sin(a0) * r],
      [x + Math.cos(a1) * r, y + Math.sin(a1) * r],
      [x + Math.cos(a1) * inner, y + Math.sin(a1) * inner],
      [x + Math.cos(a0) * inner, y + Math.sin(a0) * inner],
    ], { fill: i % 2 ? '#fff4e0' : '#f2dcb8', ink: 'rgba(42,43,61,0.3)', width: 1.2, lit: '#fffdf4', dim: '#dcc59e' });
  }
}

/* ── scenes ────────────────────────────────────────────────────────────── */

function sceneWorld(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#9ed8f2', '#d6ecf5', '#fbf2dd']);
  sun(ctx, w * 0.8, h * 0.3, Math.min(w, h) * 0.08, t);
  clouds(ctx, w, h, 0, t * 16, 3);
  mountains(ctx, w, h, h * 0.74, t * 14, ['#b7c9a8', '#d3e0c2', '#93a98a']);
  // Fields.
  ctx.fillStyle = '#dfe7c8';
  ctx.fillRect(0, h * 0.74, w, h * 0.26);
  for (let i = 0; i < 6; i += 1) {
    const x = i * (w / 6) - ((t * 18) % (w / 6));
    facet(ctx, [
      [x, h * 0.78], [x + w / 6, h * 0.77], [x + w / 6, h], [x, h],
    ], {
      fill: ['#dfe7c8', '#d3ddb8', '#e7edce', '#d9e2c0'][i % 4],
      ink: 'rgba(120,140,100,0.12)', width: 1,
    });
  }
  gate(ctx, w * 0.25, h * 0.46, Math.min(w, h) * 0.16, t);
  miniPlane(ctx, w * 0.63, h * 0.38 + Math.sin(t * 1.5) * 6, Math.min(w, h) * 0.24, t, { tilt: Math.sin(t * 0.9) * 0.1 });
  // A dashed guide back to the gate.
  for (let i = 1; i <= 3; i += 1) {
    chevron(ctx, w * 0.42 + i * 16, h * 0.45 + i * 4, 8, Math.PI, 'rgba(255,255,255,0.7)', { alpha: 0.55 });
  }
}

// Project a spinning folded ball without loading a game's WebGL renderer.
function paperBall(ctx, x, y, r, spin, colors) {
  const vertex = (i, j) => {
    const a = i * Math.PI / 5 + spin, b = j * Math.PI / 6;
    const z = Math.sin(b) * Math.cos(a), k = r * 5 / (5 - z);
    return [x + k * Math.sin(b) * Math.sin(a), y - k * Math.cos(b)];
  };
  for (let i = 0; i < 10; i++) for (let j = 0; j < 6; j++) {
    const points = [vertex(i,j), vertex(i+1,j), vertex(i+1,j+1), vertex(i,j+1)];
    const [a,b,c,d] = points;
    if ((c[0]-a[0])*(d[1]-b[1]) <= (c[1]-a[1])*(d[0]-b[0])) continue;
    const shade = (a[0]+c[0]-2*x+a[1]+c[1]-2*y) / r;
    facet(ctx, points, { fill: colors[shade < -1 ? 0 : shade < 1 ? 1 : 2], ink: 'rgba(42,43,61,.12)', width:.6 });
  }
}

function sceneTennis(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#94d6ed', '#ffedcd', '#fff9ea']);
  sun(ctx, w * .18, h * .21, h * .1, t);
  clouds(ctx, w, h, 340, (t * 12) % (w + 220), 5);
  mountains(ctx, w, h, h * .46, (t * 2) % (w * .34), ['#71a7a4', '#acd7b9', '#639694']);
  // Folded firs frame the court. Work in fractions of the postcard.
  ctx.save();
  ctx.scale(w, h);
  for (let i = 0; i < 18; i++) {
    const x = i / 17, y = .37 - .1 * Math.cos(13 * i);
    facet(ctx, [[x - .055, .5], [x, y], [x + .055, .5]], {
      fill: '#30766c', ink: null, lit: '#589c7c', dim: '#235766',
    });
  }
  ctx.fillStyle = '#19495b';
  ctx.fillRect(0, .45, 1, .1);
  ctx.fillStyle = '#fffbdf';
  ctx.fillRect(0, .45, 1, .009);
  ctx.fillStyle = '#448e87';
  ctx.fillRect(0, .55, 1, .45);
  // Perspective service boxes and tramlines.
  facet(ctx, [[.22,.55],[.78,.55],[1.22,1.04],[-.22,1.04]], {
    fill: '#ed8357', ink: null, lit: '#ffa469', dim: '#db664c',
  });
  ctx.strokeStyle = '#fff9de';
  ctx.lineWidth = .006;
  ctx.beginPath();
  for (const x of [.22, .275, .5, .725, .78]) {
    ctx.moveTo(x,.55);
    ctx.lineTo(.5 + (x - .5) * 2.45,1);
  }
  for (const y of [.55, .64, .88]) {
    const span = .28 + (y - .55) * .9;
    ctx.moveTo(.5 - span,y);
    ctx.lineTo(.5 + span,y);
  }
  ctx.stroke();
  ctx.fillStyle = '#23304b55';
  ctx.fillRect(.07,.6,.86,.12);
  ctx.fillStyle = '#23304b99';
  for (let i = 0; i <= 48; i++) ctx.fillRect(.07 + i * .86 / 48,.6,.002,.12);
  for (let i = 0; i <= 5; i++) ctx.fillRect(.07,.6 + i * .024,.86,.003);
  ctx.fillStyle = PAPER;
  ctx.fillRect(.06,.59,.88,.014);
  for (const x of [.06,.93]) {
    ctx.fillStyle = INK;
    ctx.fillRect(x,.56,.014,.17);
  }
  // A short run of pennants at each top corner.
  for (const side of [0,1]) {
    ctx.save();
    ctx.translate(side,0);
    if (side) ctx.scale(-1,1);
    for (let i = 0; i < 6; i++) {
      const x = .057 * i, y = .097 - .018 * i;
      ctx.fillStyle = [ACCENT, PAPER, '#206474'][i % 3];
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x + .054,y - .017);
      ctx.lineTo(x + .03 + .007 * Math.sin(t * 2 + i),y + .055);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
  const phase = Math.cos(t * 2.6);
  // Two athletes, one each side.
  const scale = h / 3.1;
  const pose = idlePose(t);
  ctx.save();
  ctx.translate(w * 0.34, h * 0.9);
  ctx.scale(scale, -scale);
  drawAvatar(ctx, { species: 'fox', palette: 3 }, { ...pose, armR: -0.6 }, scale, false);
  ctx.restore();
  ctx.save();
  ctx.translate(w * 0.66, h * 0.87);
  ctx.scale(scale, -scale);
  drawAvatar(ctx, { species: 'crane', palette: 0 }, { ...pose, armR: -0.2, lean: -0.1 }, scale * 0.86, true);
  ctx.restore();
  const x = w * (.5 + .26 * phase), y = h * (.17 + .16 * phase ** 2);
  ctx.save();
  ctx.fillStyle = '#3924303d';
  ctx.beginPath();
  ctx.ellipse(x, h * .91, h * .05, h * .014, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  paperBall(ctx, x, y, h * (.04 + .009 * phase), t * 4, ['#fffec2','#d4e951','#809d21']);
}

function sceneFlight(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#8fd0ee', '#cfeaf6', '#f6f0dc']);
  sun(ctx, w * 0.74, h * 0.26, Math.min(w, h) * 0.1, t);
  clouds(ctx, w, h, 100, t * 26, 2);
  mountains(ctx, w, h, h * 0.68, t * 30, ['#b9cdb0', '#d9e7ca', '#94ab8c']);
  // Two gates receding.
  gate(ctx, w * 0.44, h * 0.44, Math.min(w, h) * 0.13, t);
  gate(ctx, w * 0.58, h * 0.34, Math.min(w, h) * 0.06, t + 1);
  miniPlane(ctx, w * 0.6, h * 0.58 + Math.sin(t * 2) * 4, Math.min(w, h) * 0.42, t, { tilt: Math.sin(t * 1.2) * 0.08, banner: true });
  for (let i = 1; i <= 3; i += 1) {
    chevron(ctx, w * 0.5, h * 0.44 + i * 12, 8, -Math.PI / 2, '#ffffff', { alpha: 0.18 + i * 0.16 });
  }
}

function sceneRace(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#ffbd8f', '#ffd9b0', '#ffeccd']);
  sun(ctx, w * 0.5, h * 0.34, Math.min(w, h) * 0.13, t);
  const horizon = h * 0.42;
  // Rainbow bands on the horizon.
  const cols = ['#f5a3a3', '#f6c78e', '#f5e79b', '#a8d8a0', '#9cc7e8', '#b5a6e0'];
  for (let b = 0; b < cols.length; b += 1) {
    ctx.save();
    ctx.strokeStyle = cols[b];
    ctx.lineWidth = Math.max(5, h * 0.02);
    ctx.beginPath();
    ctx.arc(w * 0.5, horizon + h * 0.06, w * (0.46 - b * 0.05), Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  // Road, banded toward the viewer.
  const bands = 9;
  for (let i = 0; i < bands; i += 1) {
    const k = i / bands;
    const y0 = horizon + Math.pow(k, 2.1) * (h - horizon);
    const y1 = horizon + Math.pow((i + 1) / bands, 2.1) * (h - horizon);
    const hw0 = w * 0.03 + k * w * 0.42;
    const hw1 = w * 0.03 + (i + 1) / bands * w * 0.42;
    facet(ctx, [
      [w / 2 - hw0, y0], [w / 2 + hw0, y0], [w / 2 + hw1, y1], [w / 2 - hw1, y1],
    ], {
      fill: i % 2 ? '#efe6d6' : '#e2d6c0',
      ink: null,
      lit: '#f7f0e2',
      dim: '#d8cab2',
    });
    // Rumble strips.
    for (const side of [-1, 1]) {
      facet(ctx, [
        [w / 2 + side * hw0, y0], [w / 2 + side * (hw0 - w * 0.01 - k * w * 0.02), y0],
        [w / 2 + side * (hw1 - w * 0.01 - (i + 1) / bands * w * 0.02), y1], [w / 2 + side * hw1, y1],
      ], { fill: i % 2 ? '#ff6a3d' : '#ffffff', ink: null });
    }
  }
  miniPlane(ctx, w / 2, h * 0.78, Math.min(w, h) * 0.3, t, { tilt: Math.sin(t * 1.6) * 0.12, banner: false });
}

function sceneIsles(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#b8d6e8', '#f1dfc2', '#f7edd8']);
  sun(ctx, w * 0.79, h * 0.2, Math.min(w, h) * 0.1, t);
  clouds(ctx, w, h, h * 0.12, t * 8, 3);

  // The giant desk, then the pop-up book opening on it.
  facet(ctx, [[0, h * 0.58], [w, h * 0.54], [w, h], [0, h]], {
    fill: '#c9a877', ink: null, lit: '#ddc093', dim: '#b19060',
  });
  const bx = w * 0.5;
  const by = h * 0.6;
  const bw = w * 0.46;
  const bh = h * 0.19;
  facet(ctx, [[bx - bw / 2, by], [bx, by - bh * 0.32], [bx, by + bh], [bx - bw / 2, by + bh * 0.64]], {
    fill: '#fffdf6', ink: INK, width: 2.4, lit: '#ffffff', dim: '#e8dcc6',
  });
  facet(ctx, [[bx + bw / 2, by], [bx, by - bh * 0.32], [bx, by + bh], [bx + bw / 2, by + bh * 0.64]], {
    fill: '#fffaf0', ink: INK, width: 2.4, lit: '#ffffff', dim: '#dccfb5',
  });
  ctx.strokeStyle = 'rgba(42,43,61,0.14)';
  ctx.lineWidth = 1.4;
  for (let i = 1; i <= 4; i += 1) {
    const y = by + (bh * 0.64 * i) / 5;
    ctx.beginPath();
    ctx.moveTo(bx - bw / 2 + 7, y);
    ctx.lineTo(bx - 8, y - (bh * 0.32 * i) / 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx + bw / 2 - 7, y);
    ctx.lineTo(bx + 8, y - (bh * 0.32 * i) / 5);
    ctx.stroke();
  }

  // The folded island standing out of the spread.
  facet(ctx, [[bx - w * 0.15, by + 3], [bx, by - bh * 0.44], [bx + w * 0.15, by + 3], [bx, by + bh * 0.18]], {
    fill: '#a6d488', ink: INK, width: 2.2, lit: '#bfe3a1', dim: '#7fb265',
  });
  facet(ctx, [[bx - w * 0.1, by - bh * 0.1], [bx - w * 0.03, by - bh * 0.42], [bx + w * 0.04, by - bh * 0.08], [bx, by + 2]], {
    fill: '#e9f3d8', ink: INK, width: 1.6, lit: '#ffffff', dim: '#c8ddb4',
  });
  for (const [dx, s] of [[-0.1, 0.8], [0.11, 1], [0.03, 0.6]]) {
    const x = bx + w * dx;
    const y = by - bh * 0.1;
    const size = Math.min(w, h) * 0.05 * s;
    facet(ctx, [[x, y], [x + size * 0.36, y - size], [x + size * 0.72, y]], {
      fill: '#6fb267', ink: INK, width: 1.4, lit: '#8fce85', dim: '#4d8b48',
    });
    ctx.fillStyle = '#8a6b48';
    ctx.fillRect(x + size * 0.32, y, size * 0.08, size * 0.28);
  }
  facet(ctx, [[bx + w * 0.16, by - bh * 0.02], [bx + w * 0.19, by - bh * 0.26], [bx + w * 0.22, by - bh * 0.02]], {
    fill: '#fffdf6', ink: INK, width: 1.6, lit: '#ffffff', dim: '#e4d7bd',
  });

  // The hoops the plane threads, larger as they get closer.
  for (let i = 0; i < 3; i += 1) {
    const rx = w * (0.68 + i * 0.1);
    const ry = h * (0.28 + i * 0.055) + Math.sin(t * 1.2 + i) * 2;
    const r = Math.min(w, h) * (0.066 + i * 0.024);
    ctx.save();
    ctx.strokeStyle = i === 0 ? 'rgba(241,101,47,0.45)' : '#f1652f';
    ctx.lineWidth = Math.max(2.2, r * 0.17);
    ctx.beginPath();
    ctx.ellipse(rx, ry, r * 0.55, r, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // A dashed flight line into the first hoop.
  ctx.save();
  ctx.setLineDash([4, 5]);
  ctx.strokeStyle = 'rgba(42,43,61,0.28)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(w * 0.44, h * 0.44);
  ctx.quadraticCurveTo(w * 0.56, h * 0.28, w * 0.67, h * 0.29);
  ctx.stroke();
  ctx.restore();

  miniPlane(ctx, w * 0.43, h * 0.43 + Math.sin(t * 2) * 3, Math.min(w, h) * 0.32, t, {
    tilt: Math.sin(t * 1.7) * 0.1,
    banner: false,
  });
}

function sceneHoops(ctx, w, h, t) {
  // A gym folded from the same warm sheet, with a paper crowd and one orange
  // iron. The arc is the whole story: a ball leaving a cutout athlete.
  const wall = ctx.createLinearGradient(0, 0, 0, h);
  wall.addColorStop(0, '#24283f');
  wall.addColorStop(0.16, '#e9d8b9');
  wall.addColorStop(1, '#d4ba93');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, w, h * 0.15);
  ctx.fillStyle = '#343a55';
  ctx.fillRect(0, h * 0.12, w, h * 0.03);

  // Windows full of pale sky, with a folded cloud in each.
  for (let i = 0; i < 4; i += 1) {
    const x = w * (0.1 + i * 0.205);
    const y = h * 0.19;
    const ww = w * 0.17;
    const wh = h * 0.1;
    ctx.fillStyle = i % 2 ? '#b7dce5' : '#cae8ea';
    ctx.fillRect(x, y, ww, wh);
    ctx.strokeStyle = 'rgba(42,43,61,0.3)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x, y, ww, wh);
    facet(ctx, [[x + ww * 0.16, y + wh * 0.62], [x + ww * 0.4, y + wh * 0.38], [x + ww * 0.5, y + wh * 0.62], [x + ww * 0.68, y + wh * 0.48], [x + ww * 0.78, y + wh * 0.64]], {
      fill: 'rgba(255,253,247,0.7)', ink: null,
    });
  }

  ctx.textAlign = 'center';
  ctx.font = `900 ${Math.round(Math.min(w * 0.052, h * 0.12))}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(42,43,61,0.15)';
  ctx.fillText('PAPER HOOPS', w / 2 + 2, h * 0.35 + 2);
  ctx.fillStyle = 'rgba(255,253,247,0.55)';
  ctx.fillText('PAPER HOOPS', w / 2, h * 0.35);

  // Bleachers and a crowd of folded heads.
  ctx.fillStyle = '#2b3049';
  ctx.fillRect(0, h * 0.4, w, h * 0.3);
  for (let row = 0; row < 3; row += 1) {
    ctx.fillStyle = row % 2 ? '#252a42' : '#303651';
    ctx.fillRect(0, h * (0.42 + row * 0.07), w, h * 0.05);
  }
  const crowdColors = ['#f1652f', '#ffc94d', '#fffdf6', '#8db7c7'];
  for (let row = 0; row < 3; row += 1) {
    for (let i = 0; i < 18; i += 1) {
      const x = (i + 0.5) * w / 18;
      const y = h * (0.42 + row * 0.07) + Math.sin(t * 1.4 + i * 1.7 + row) * 1.2;
      if (Math.abs(x - w * 0.5) < w * 0.13 && row > 0) continue;
      ctx.fillStyle = crowdColors[(i + row) % crowdColors.length];
      ctx.beginPath();
      ctx.arc(x, y, Math.min(w, h) * (0.009 + (row % 2) * 0.003), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Court floor, key and free-throw ring in perspective.
  facet(ctx, [[0, h * 0.58], [w, h * 0.56], [w, h], [0, h]], {
    fill: '#e6cfa8', ink: null, lit: '#f3e1c2', dim: '#d5ba90',
  });
  facet(ctx, [[w * 0.4, h * 0.64], [w * 0.6, h * 0.64], [w * 0.67, h], [w * 0.33, h]], {
    fill: 'rgba(241,101,47,0.22)', ink: 'rgba(217,75,37,0.6)', width: 1.4,
  });

  // The backboard, pole and iron.
  ctx.strokeStyle = '#4e5366';
  ctx.lineWidth = Math.max(2, h * 0.02);
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.61);
  ctx.lineTo(w * 0.5, h * 0.22);
  ctx.stroke();
  facet(ctx, [[w * 0.455, h * 0.24], [w * 0.545, h * 0.24], [w * 0.545, h * 0.37], [w * 0.455, h * 0.37]], {
    fill: '#fffdf7', ink: INK, width: 2, lit: '#ffffff', dim: '#eadfc9',
  });
  facet(ctx, [[w * 0.475, h * 0.27], [w * 0.525, h * 0.27], [w * 0.525, h * 0.34], [w * 0.475, h * 0.34]], {
    fill: 'transparent', ink: '#f1652f', width: 1.8,
  });
  ctx.strokeStyle = '#f1652f';
  ctx.lineWidth = Math.max(3, h * 0.015);
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.375, w * 0.042, h * 0.012, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,253,247,0.8)';
  ctx.lineWidth = Math.max(0.8, h * 0.004);
  for (let i = 0; i < 8; i += 1) {
    const x = w * 0.48 + i * w * 0.0057;
    ctx.beginPath();
    ctx.moveTo(x, h * 0.38);
    ctx.lineTo(w * 0.5 + (x - w * 0.5) * 0.7, h * 0.43);
    ctx.stroke();
  }

  // Arc and ball.
  ctx.save();
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = 'rgba(42,43,61,0.35)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(w * 0.31, h * 0.76);
  ctx.quadraticCurveTo(w * 0.34, h * 0.2, w * 0.5, h * 0.38);
  ctx.stroke();
  ctx.restore();
  const ballT = (t * 0.6) % 1;
  const bx = w * (0.31 + 0.19 * ballT);
  const by = h * (0.76 - 2.1 * ballT + 1.35 * ballT * ballT);
  paperBall(ctx, bx, by, Math.min(w,h) * .045, t*4, ['#ffa251','#f1652f','#ac391c']);

  // The cutout athlete, feet on the free-throw line.
  const s = Math.min(w, h) * 0.15;
  ctx.save();
  ctx.translate(w * 0.38, h * 0.78);
  ctx.fillStyle = 'rgba(42,43,61,0.2)';
  ctx.beginPath();
  ctx.ellipse(0, 1, s * 0.4, s * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.scale(s, -s);
  drawAvatar(ctx, { species: 'crane', palette: 1, number: 8 }, idlePose(t, { armR: -1.1, armL: -1.3 }), s, false);
  ctx.restore();
}

function sceneGolf(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#91c8f1', '#daf3f7', '#fff4cd']);
  sun(ctx, w * .76, h * .21, h * .09, t);
  mountains(ctx, w, h, h * .64, t * 3, ['#a4c4ba', '#bed6c0', '#73998e']);

  const fold = (points, fill) => facet(ctx, points.map(([x, y]) => [w * x, h * y]), { fill, ink: null });
  fold([[0, .68], [.4, .48], [.74, .61], [1, .48], [1, 1], [0, 1]], '#638e61');
  fold([[0, .79], [.34, .55], [.53, .69], [.69, .62], [1, .76], [1, 1], [0, 1]], '#93bc70');
  fold([[0, .79], [.36, .73], [.5, .85], [.76, .69], [1, .76], [1, 1], [0, 1]], '#78a863');
  fold([[.14, .88], [.44, .63], [.65, .61], [.75, .72], [.62, .87], [.37, .95]], '#c4d985');
  fold([[.14, .88], [.37, .95], [.62, .87], [.75, .72], [.66, .89], [.37, .97]], '#466e48');
  fold([[.14, .88], [.42, .69], [.51, .78], [.68, .76], [.62, .87], [.37, .95]], '#b0cb79');
  fold([[.05, .8], [.19, .75], [.27, .78], [.22, .83], [.09, .85]], '#ffe0a4');

  const pinX = w * .63;
  const pinY = h * .72;
  ctx.fillStyle = '#375341';
  ctx.beginPath();
  ctx.ellipse(pinX, pinY, w * .029, h * .018, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff5e0';
  ctx.fillRect(pinX - 1.5, h * .43, 3, h * .29);
  const flutter = Math.sin(t * 3) * .016;
  fold([[.63, .43], [.81 + flutter, .46], [.63, .52]], '#ff784b');
  fold([[.63, .43], [.72, .468], [.63, .52]], '#d55438');

  const roll = .2 + .23 * Math.sin(t * 1.24) ** 2;
  const x = w * (.31 + roll * .46);
  const y = h * (.88 - roll * .18);
  facet(ctx, [[x, y], [x + h * .059, y + 2], [x + h * .034, y + h * .021]], {
    fill: '#597d50', ink: null,
  });
  const ballY = y - h * .021;
  const r = h * .024;
  paperBall(ctx, x, ballY, r, t*3, ['#ffffff','#fffdf3','#bccabb']);
}

function sceneBowling(ctx, w, h, t) {
  skyWash(ctx, w, h, ['#34285c', '#5a387b', '#a86b90']);
  const fold = (points, fill) => facet(ctx, points.map(([x, y]) => [w * x, h * y]), { fill, ink: null });
  fold([[0, .13], [.5, .34], [1, .13], [1, .2], [.5, .39], [0, .2]], '#ff84a2');
  fold([[.09, 1], [.4, .45], [.6, .45], [.91, 1]], '#281b49');
  fold([[.17, 1], [.42, .45], [.58, .45], [.83, 1]], '#f5bf7b');
  for (let i = 1; i < 7; i += 1) {
    const rail = i / 7;
    fold([
      [.17 + rail * .66, 1], [.42 + rail * .16, .45],
      [.425 + rail * .16, .45], [.182 + rail * .66, 1],
    ], i % 2 ? '#ca8659' : '#f9d298');
  }

  const roll = (t / 2.8 + .13) % 1;
  const x = w * (.44 + Math.sin(roll * 2.3) * .07);
  const y = h * (.89 - roll * .45);
  const r = h * (.094 - roll * .065);
  ctx.fillStyle = '#995b57';
  ctx.beginPath();
  ctx.ellipse(x, y + r * .7, r * 1.23, r * .38, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(roll * Math.PI * 4);
  paperBall(ctx, 0, 0, r, t*3, ['#9173ce','#6b4daf','#533990']);
  ctx.fillStyle = '#35254f';
  for (const [dx, dy] of [[-.2, -.29], [.14, -.29], [-.04, .08]]) {
    ctx.beginPath();
    ctx.arc(r * dx, r * dy, r * .092, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  if (roll > .8) {
    const hit = Math.min(1, (roll - .8) / .17);
    for (let i = 0; i < 8; i += 1) {
      const a = i * Math.PI / 4;
      const px = .5 + Math.cos(a) * hit * .16;
      const py = .47 + Math.sin(a) * hit * .14;
      fold([[px, py], [px + .018, py - .009], [px + .012, py + .018]], i % 2 ? '#ffe7ab' : '#ff9a9d');
    }
  }

  for (const [i, px] of [.448, .5, .552, .473, .527, .5].entries()) {
    const py = .45 + Math.floor(i / 3) * .033 + (i === 5 ? .035 : 0);
    const sway = roll > .8 ? (i - 2.5) * (roll - .8) * .16 : 0;
    fold([[px - .014, py], [px - .019, py - .03], [px - .011 + sway, py - .067],
      [px - .008 + sway, py - .091], [px + .008 + sway, py - .091], [px + .011 + sway, py - .067],
      [px + .019, py - .03], [px + .014, py]], '#fff8df');
    fold([[px - .012 + sway, py - .064], [px + .012 + sway, py - .064],
      [px + .01 + sway, py - .073], [px - .01 + sway, py - .073]], '#ff5572');
  }
}

const SCENES = {
  world: sceneWorld,
  tennis: sceneTennis,
  flight: sceneFlight,
  race: sceneRace,
  isles: sceneIsles,
  hoops: sceneHoops,
  golf: sceneGolf,
  bowling: sceneBowling,
};

/**
 * Paint and animate every `[data-art]` canvas on the page. Sizing is driven by
 * the element's own box, so the artwork stays crisp on a retina screen without
 * hard-coding a resolution.
 */
export function startArt(root = document) {
  const pieces = [...root.querySelectorAll('[data-art]')].map((canvas) => ({
    canvas,
    ctx: canvas.getContext('2d'),
    lastStill: null,
    w: 0,
    h: 0,
    dpr: 1,
  }));
  if (!pieces.length) return () => {};

  let raf = null;
  const frame = (now) => {
    const t = now / 1000;
    for (const p of pieces) {
      const rect = p.canvas.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const kind = p.canvas.dataset.art;
      const still = p.canvas.hasAttribute('data-art-still') || matchMedia('(prefers-reduced-motion: reduce)').matches;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (p.w !== Math.round(rect.width) || p.h !== Math.round(rect.height) || p.dpr !== dpr) {
        p.w = Math.round(rect.width);
        p.h = Math.round(rect.height);
        p.dpr = dpr;
        p.canvas.width = Math.round(p.w * dpr);
        p.canvas.height = Math.round(p.h * dpr);
        p.lastStill = null;
      }
      if (still && p.lastStill === kind) continue;
      p.lastStill = still ? kind : null;
      p.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      p.ctx.clearRect(0, 0, p.w, p.h);
      (SCENES[kind] || sceneWorld)(p.ctx, p.w, p.h, still ? 0 : t);
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
