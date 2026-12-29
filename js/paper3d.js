/**
 * Paper, in three dimensions.
 *
 * The cut-paper helpers here are adapted from Kaleydo World's paper world
 * (`src/tv/worlds/paper.ts` and `mats.ts`, MIT © the Kaleydo authors):
 *
 *   - a cut-out is extruded card with a printed face and a cream cut edge;
 *   - the backdrop is built from sheets whose top edge is a ridge function;
 *   - clouds are paper shapes hanging on strings;
 *   - a little paper grain and fibre is drawn into every texture.
 *
 * Nothing is loaded from a file: every texture is painted into a canvas the
 * first time it is asked for, then shared.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';

export const CREAM = '#f4ecd8';
export const INK = '#2a2b3d';
export const PALETTE = {
  paper: '#fbf5e7',
  cream: CREAM,
  kraft: '#d9b27c',
  card: '#c9a46a',
  wood: '#a9744f',
  red: '#d95d4a',
  orange: '#f1652f',
  gold: '#ffc65c',
  green: '#93d36b',
  deepGreen: '#54a35f',
  teal: '#4f9faf',
  blue: '#5f9fc8',
  deepBlue: '#4a6f9e',
  sky: '#8ccbeb',
  pink: '#e8a2b4',
  white: '#fffdf5',
  ink: INK,
};

const canvasOf = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

export function textureFromCanvas(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

let grain = null;
/** A sheet of cartridge paper: warm off-white with fibres and a little tooth. */
export function paperTexture() {
  if (grain) return grain;
  const size = 256;
  const canvas = canvasOf(size, size);
  const x = canvas.getContext('2d');
  x.fillStyle = '#fbf6ea';
  x.fillRect(0, 0, size, size);
  const img = x.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = 240 + Math.random() * 15;
    img.data[i] = n;
    img.data[i + 1] = n - 2;
    img.data[i + 2] = n - 10;
  }
  x.putImageData(img, 0, 0);
  x.strokeStyle = 'rgba(150, 136, 110, 0.16)';
  for (let i = 0; i < 180; i++) {
    x.lineWidth = Math.random() * 1.1;
    const px = Math.random() * size;
    const py = Math.random() * size;
    x.beginPath();
    x.moveTo(px, py);
    x.bezierCurveTo(px + 14, py - 5, px + 28, py + 7, px + 46, py + 2);
    x.stroke();
  }
  grain = textureFromCanvas(canvas);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  return grain;
}

/** The paper grain at a given repeat, cached so materials do not clone forever. */
const maps = new Map();
export function paperMap(repeat = 1) {
  const key = Number(repeat).toFixed(2);
  if (maps.has(key)) return maps.get(key);
  const t = paperTexture().clone();
  t.needsUpdate = true;
  t.repeat.set(repeat, repeat);
  maps.set(key, t);
  return t;
}

/** A paper material: flat-ish Lambert so folds read as facets rather than gloss. */
export function paper(color, { repeat = 1, side = THREE.FrontSide, transparent = false, opacity = 1 } = {}) {
  return new THREE.MeshLambertMaterial({
    color,
    map: paperMap(repeat),
    side,
    transparent,
    opacity,
  });
}

export function flat(color) {
  return new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
}

/** A cardboard desk: warm timber with long grain, knots and a soft sheen. */
export function woodTexture() {
  const w = 512;
  const h = 512;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  const grad = x.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#a97850');
  grad.addColorStop(0.45, '#b98a60');
  grad.addColorStop(0.7, '#ad7d54');
  grad.addColorStop(1, '#94663f');
  x.fillStyle = grad;
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const px = Math.random() * w;
    x.strokeStyle = `rgba(70, 40, 20, ${0.03 + Math.random() * 0.09})`;
    x.lineWidth = 0.6 + Math.random() * 2.4;
    x.beginPath();
    x.moveTo(px, -10);
    x.bezierCurveTo(px + Math.random() * 30 - 15, h * 0.3, px + Math.random() * 40 - 20, h * 0.7, px + Math.random() * 18 - 9, h + 10);
    x.stroke();
  }
  for (let i = 0; i < 7; i++) {
    const px = Math.random() * w;
    const py = Math.random() * h;
    x.strokeStyle = 'rgba(80, 45, 22, 0.24)';
    x.lineWidth = 3;
    x.beginPath();
    x.ellipse(px, py, 4 + Math.random() * 9, 16 + Math.random() * 26, Math.random() * 0.4, 0, Math.PI * 2);
    x.stroke();
    x.strokeStyle = 'rgba(255, 235, 205, 0.16)';
    x.lineWidth = 2;
    x.beginPath();
    x.ellipse(px + 2, py + 3, 3 + Math.random() * 6, 12 + Math.random() * 18, Math.random() * 0.4, 0, Math.PI * 2);
    x.stroke();
  }
  const t = textureFromCanvas(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 3);
  return t;
}

/** A printed book page: cream, faint ruled lines and a margin. */
/** A working sketch on the desk: the hoop course, a test dart and notes. */
export function sketchTexture() {
  const w = 512;
  const h = 384;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#f8f0dd';
  x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(120, 145, 170, 0.14)';
  x.lineWidth = 1;
  for (let gx = 0; gx < w; gx += 24) {
    x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, h); x.stroke();
  }
  for (let gy = 0; gy < h; gy += 24) {
    x.beginPath(); x.moveTo(0, gy); x.lineTo(w, gy); x.stroke();
  }
  x.strokeStyle = 'rgba(62, 66, 74, 0.55)';
  x.lineWidth = 2.4;
  // three overlapping hoops and the line of flight
  for (const [cx, cy, r] of [[170, 185, 58], [255, 168, 50], [334, 192, 42]]) {
    x.beginPath();
    x.arc(cx, cy, r, 0, Math.PI * 2);
    x.stroke();
  }
  x.setLineDash([7, 8]);
  x.strokeStyle = 'rgba(241, 101, 47, 0.72)';
  x.beginPath();
  x.moveTo(46, 300);
  x.bezierCurveTo(150, 310, 230, 246, 388, 250);
  x.stroke();
  x.setLineDash([]);
  // a little dart and arrowhead
  x.fillStyle = 'rgba(241, 101, 47, 0.8)';
  x.beginPath(); x.moveTo(48, 300); x.lineTo(28, 292); x.lineTo(30, 308); x.closePath(); x.fill();
  x.strokeStyle = 'rgba(62, 66, 74, 0.6)';
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(395, 232); x.lineTo(438, 250); x.lineTo(395, 268); x.lineTo(405, 250); x.closePath();
  x.stroke();
  x.fillStyle = 'rgba(62, 66, 74, 0.62)';
  x.font = '700 18px "Baloo 2", sans-serif';
  x.fillText('RING RUN — 18', 34, 40);
  x.font = '700 13px "Baloo 2", sans-serif';
  x.fillText('throw flat · hold the line · land slow', 34, 266);
  x.fillStyle = 'rgba(217, 93, 74, 0.8)';
  x.beginPath(); x.arc(438, 72, 25, 0, Math.PI * 2); x.fill();
  x.strokeStyle = 'rgba(62, 66, 74, 0.4)';
  x.lineWidth = 1.2;
  x.strokeRect(18, 18, w - 36, h - 36);
  const fibers = x.getImageData(0, 0, w, h);
  for (let i = 0; i < fibers.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 4;
    fibers.data[i] += n;
    fibers.data[i + 1] += n;
    fibers.data[i + 2] += n;
  }
  x.putImageData(fibers, 0, 0);
  return textureFromCanvas(canvas);
}

export function pageTexture() {
  const w = 512;
  const h = 512;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#f8f1df';
  x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(120, 150, 180, 0.22)';
  x.lineWidth = 1;
  for (let y = 54; y < h - 24; y += 26) {
    x.beginPath();
    x.moveTo(36, y);
    x.lineTo(w - 24, y);
    x.stroke();
  }
  x.strokeStyle = 'rgba(210, 120, 100, 0.28)';
  x.beginPath();
  x.moveTo(28, 20);
  x.lineTo(28, h - 20);
  x.stroke();
  x.fillStyle = 'rgba(120, 100, 80, 0.35)';
  x.font = '700 13px "Baloo 2", sans-serif';
  x.fillText('PAPER ISLES', 40, 34);
  // a little ink spot, as if a pen rested here
  x.fillStyle = 'rgba(50, 60, 90, 0.16)';
  x.beginPath();
  x.arc(w * 0.72, h * 0.58, 23, 0, Math.PI * 2);
  x.fill();
  return textureFromCanvas(canvas);
}

/**
 * The studio wall: warm oat paper with a hand-printed stripe and a scatter of
 * tiny cut-paper motifs. Repetition is hidden by the shelf clutter in front.
 */
let wallpaperMap = null;
export function wallpaperTexture() {
  if (wallpaperMap) return wallpaperMap;
  const w = 512;
  const h = 512;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#eadfc9';
  x.fillRect(0, 0, w, h);
  // broad, barely-there bands, like a screen print that missed a pass
  for (let i = 0; i < 8; i++) {
    x.fillStyle = i % 2 ? 'rgba(184, 142, 100, 0.055)' : 'rgba(255, 250, 236, 0.12)';
    x.fillRect(i * 64, 0, 32, h);
  }
  x.fillStyle = 'rgba(103, 117, 101, 0.15)';
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const cx = 32 + gx * 128 + (gy % 2) * 64;
      const cy = 42 + gy * 128;
      x.save();
      x.translate(cx, cy);
      x.rotate(Math.PI / 4);
      x.fillRect(-2, -7, 4, 14);
      x.fillRect(-7, -2, 14, 4);
      x.restore();
      x.beginPath();
      x.arc(cx + 32, cy + 40, 2.6, 0, Math.PI * 2);
      x.fill();
      x.beginPath();
      x.arc(cx - 28, cy + 34, 1.8, 0, Math.PI * 2);
      x.fill();
    }
  }
  x.strokeStyle = 'rgba(130, 108, 78, 0.11)';
  for (let i = 0; i < 90; i++) {
    const px = Math.random() * w;
    const py = Math.random() * h;
    x.lineWidth = Math.random() * 0.8;
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + 18 + Math.random() * 30, py + Math.random() * 4 - 2);
    x.stroke();
  }
  const t = textureFromCanvas(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  wallpaperMap = t;
  return t;
}

/** Wide, warm oak boards for the studio floor. */
export function floorTexture() {
  const w = 1024;
  const h = 1024;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#8e6644';
  x.fillRect(0, 0, w, h);
  const tones = ['#9b704a', '#8a5f3d', '#a77b52', '#946744', '#7f5738', '#a07048'];
  const rowH = 128;
  for (let row = 0; row < 8; row++) {
    let px = row % 2 ? -180 : 0;
    while (px < w) {
      const len = 240 + Math.random() * 240;
      x.fillStyle = tones[Math.floor(Math.random() * tones.length)];
      x.fillRect(px + 3, row * rowH + 3, len - 6, rowH - 6);
      // long grain and a lighter worn patch in each board
      x.strokeStyle = 'rgba(58, 34, 20, 0.16)';
      for (let g = 0; g < 8; g++) {
        const gy = row * rowH + 14 + Math.random() * (rowH - 28);
        x.lineWidth = 0.7 + Math.random() * 1.6;
        x.beginPath();
        x.moveTo(px + 8, gy);
        x.bezierCurveTo(px + len * 0.35, gy + Math.random() * 8 - 4, px + len * 0.7, gy + Math.random() * 8 - 4, px + len - 8, gy + Math.random() * 6 - 3);
        x.stroke();
      }
      const grad = x.createLinearGradient(px, 0, px + len, 0);
      grad.addColorStop(0, 'rgba(255, 226, 184, 0.1)');
      grad.addColorStop(0.5, 'rgba(255, 226, 184, 0)');
      grad.addColorStop(1, 'rgba(40, 20, 8, 0.1)');
      x.fillStyle = grad;
      x.fillRect(px + 3, row * rowH + 3, len - 6, rowH - 6);
      px += len;
    }
    x.fillStyle = 'rgba(45, 26, 13, 0.5)';
    x.fillRect(0, row * rowH - 2, w, 4);
  }
  const t = textureFromCanvas(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}

/**
 * A woven studio rug: a rust border, a cream field and a diamond lattice in
 * the palette of the book. It is the desk's stage from the air.
 */
export function rugTexture() {
  const w = 1024;
  const h = 720;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#dfcba8';
  x.fillRect(0, 0, w, h);
  x.fillStyle = '#b95d43';
  x.fillRect(0, 0, w, 58);
  x.fillRect(0, h - 58, w, 58);
  x.fillRect(0, 0, 58, h);
  x.fillRect(w - 58, 0, 58, h);
  x.strokeStyle = '#f1e1c2';
  x.lineWidth = 12;
  x.strokeRect(84, 84, w - 168, h - 168);
  x.strokeStyle = '#6e8b82';
  x.lineWidth = 4;
  x.strokeRect(104, 104, w - 208, h - 208);
  // woven herringbone tooth in the field
  x.strokeStyle = 'rgba(110, 78, 48, 0.09)';
  x.lineWidth = 2;
  for (let y = 68; y < h - 60; y += 12) {
    for (let px = 68; px < w - 60; px += 22) {
      x.beginPath();
      x.moveTo(px, y);
      x.lineTo(px + 9, y + 6);
      x.stroke();
    }
  }
  // the paper isles diamond, repeated across the field
  const drawDiamond = (cx, cy, r, color) => {
    x.strokeStyle = color;
    x.lineWidth = 9;
    x.beginPath();
    x.moveTo(cx, cy - r);
    x.lineTo(cx + r, cy);
    x.lineTo(cx, cy + r);
    x.lineTo(cx - r, cy);
    x.closePath();
    x.stroke();
    x.fillStyle = 'rgba(241, 101, 47, 0.34)';
    x.beginPath();
    x.arc(cx, cy, r * 0.17, 0, Math.PI * 2);
    x.fill();
  };
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = 214 + col * 200 + (row % 2) * 100;
      const cy = 190 + row * 190;
      drawDiamond(cx, cy, 62, 'rgba(95, 125, 118, 0.75)');
    }
  }
  // fringed short ends
  x.strokeStyle = '#c9ae85';
  x.lineWidth = 5;
  for (let i = 0; i < 40; i++) {
    const px = 20 + i * 25;
    x.beginPath();
    x.moveTo(px, 0);
    x.lineTo(px + 3, 12);
    x.moveTo(px, h);
    x.lineTo(px + 3, h - 12);
    x.stroke();
  }
  const t = textureFromCanvas(canvas);
  t.anisotropy = 8;
  return t;
}

/**
 * What is outside the studio window: a deep blue afternoon, one low sun, paper
 * clouds and three ranges of hills sinking into warm haze.
 */
let windowSkyMap = null;
export function windowSkyTexture() {
  if (windowSkyMap) return windowSkyMap;
  const w = 1024;
  const h = 640;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  const sky = x.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#3f8fc9');
  sky.addColorStop(0.34, '#71b9de');
  sky.addColorStop(0.62, '#b9dfe6');
  sky.addColorStop(0.8, '#f4d9ad');
  sky.addColorStop(1, '#eea96f');
  x.fillStyle = sky;
  x.fillRect(0, 0, w, h);

  // the sun, low over the hills, with a broad paper-coloured halo
  const sunX = 755;
  const sunY = 300;
  const glow = x.createRadialGradient(sunX, sunY, 8, sunX, sunY, 250);
  glow.addColorStop(0, 'rgba(255, 248, 221, 1)');
  glow.addColorStop(0.18, 'rgba(255, 229, 171, 0.72)');
  glow.addColorStop(0.55, 'rgba(255, 208, 145, 0.18)');
  glow.addColorStop(1, 'rgba(255, 202, 137, 0)');
  x.fillStyle = glow;
  x.fillRect(0, 0, w, h);
  x.fillStyle = '#fff8df';
  x.beginPath();
  x.arc(sunX, sunY, 46, 0, Math.PI * 2);
  x.fill();

  // soft paper clouds: stacked discs with flat little shadows beneath
  const cloud = (cx, cy, s, alpha) => {
    x.fillStyle = `rgba(255, 250, 238, ${alpha})`;
    const puffs = [[-1.5, 0.15, 0.55], [-0.6, -0.25, 0.8], [0.35, -0.15, 0.7], [1.15, 0.12, 0.48], [0.1, 0.25, 0.62]];
    for (const [dx, dy, r] of puffs) {
      x.beginPath();
      x.ellipse(cx + dx * s, cy + dy * s, r * s, r * s * 0.75, 0, 0, Math.PI * 2);
      x.fill();
    }
    x.fillStyle = `rgba(218, 190, 168, ${alpha * 0.22})`;
    x.beginPath();
    x.ellipse(cx, cy + s * 0.4, s * 1.8, s * 0.18, 0, 0, Math.PI * 2);
    x.fill();
  };
  cloud(185, 160, 55, 0.92);
  cloud(430, 105, 38, 0.72);
  cloud(560, 210, 30, 0.65);
  cloud(905, 150, 42, 0.8);
  cloud(80, 270, 26, 0.5);

  // three ranges, each a different cut of blue paper
  const range = (base, amp, color, seed) => {
    x.fillStyle = color;
    x.beginPath();
    x.moveTo(-40, h);
    for (let px = -40; px <= w + 40; px += 18) {
      const n = Math.sin(px * 0.006 + seed) * amp + Math.sin(px * 0.017 + seed * 2.7) * amp * 0.42 + Math.sin(px * 0.041 + seed) * amp * 0.15;
      x.lineTo(px, base - n);
    }
    x.lineTo(w + 40, h);
    x.closePath();
    x.fill();
  };
  range(474, 56, '#9db4c6', 1.2);
  range(508, 42, '#6d8e9f', 3.4);
  range(548, 30, '#4c7279', 5.1);
  // a distant village on the near ridge
  x.fillStyle = 'rgba(244, 226, 192, 0.85)';
  for (let i = 0; i < 8; i++) {
    const bx = 90 + i * 58 + (i % 3) * 14;
    const by = 548 - Math.sin(bx * 0.017 + 5.1) * 30 - 20;
    x.fillRect(bx, by, 15, 15);
    x.beginPath();
    x.moveTo(bx - 2, by);
    x.lineTo(bx + 7, by - 10);
    x.lineTo(bx + 17, by);
    x.fill();
  }
  // a curl of birds
  x.strokeStyle = 'rgba(54, 62, 68, 0.55)';
  x.lineWidth = 2;
  for (let i = 0; i < 7; i++) {
    const bx = 300 + i * 22 + (i % 2) * 8;
    const by = 235 - i * 5 + (i % 3) * 8;
    x.beginPath();
    x.moveTo(bx - 7, by);
    x.quadraticCurveTo(bx - 2, by - 5, bx, by);
    x.quadraticCurveTo(bx + 3, by - 6, bx + 9, by - 1);
    x.stroke();
  }
  windowSkyMap = textureFromCanvas(canvas);
  return windowSkyMap;
}

/** A self-healing cutting mat: the one work surface every paper studio has. */
let cuttingMatMap = null;
export function cuttingMatTexture() {
  if (cuttingMatMap) return cuttingMatMap;
  const s = 1024;
  const canvas = canvasOf(s, s);
  const x = canvas.getContext('2d');
  x.fillStyle = '#7b8b79';
  x.fillRect(0, 0, s, s);
  for (let i = 0; i < 5000; i++) {
    const a = Math.random() * 0.03;
    x.fillStyle = Math.random() < 0.5 ? `rgba(255,246,224,${a})` : `rgba(30,46,38,${a})`;
    x.fillRect(Math.random() * s, Math.random() * s, 1.6, 1.6);
  }
  for (let i = 0; i <= 64; i++) {
    const p = (i / 64) * s;
    x.strokeStyle = i % 8 === 0 ? 'rgba(246,237,214,0.18)' : 'rgba(246,237,214,0.065)';
    x.lineWidth = i % 8 === 0 ? 2 : 1;
    x.beginPath();
    x.moveTo(p, 0);
    x.lineTo(p, s);
    x.moveTo(0, p);
    x.lineTo(s, p);
    x.stroke();
  }
  x.strokeStyle = 'rgba(47,63,51,0.55)';
  x.lineWidth = 12;
  x.strokeRect(6, 6, s - 12, s - 12);
  x.strokeStyle = 'rgba(246,237,214,0.42)';
  x.lineWidth = 2;
  for (let i = 0; i < 64; i++) {
    const p = 16 + (i / 64) * (s - 32);
    x.beginPath();
    x.moveTo(p, 12);
    x.lineTo(p, i % 8 === 0 ? 32 : 22);
    x.stroke();
  }
  cuttingMatMap = textureFromCanvas(canvas);
  return cuttingMatMap;
}

/** A soft round light, for sun flares, lamps, dust and the next hoop's halo. */
let glowMap = null;
export function glowTexture() {
  if (glowMap) return glowMap;
  const size = 128;
  const canvas = canvasOf(size, size);
  const x = canvas.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 252, 238, 1)');
  g.addColorStop(0.22, 'rgba(255, 236, 190, 0.72)');
  g.addColorStop(0.55, 'rgba(255, 203, 138, 0.18)');
  g.addColorStop(1, 'rgba(255, 190, 120, 0)');
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  glowMap = textureFromCanvas(canvas);
  return glowMap;
}

/**
 * The landing strip painted onto a sheet of paper. The sheet's long axis is
 * the canvas's height, because the strip is built with its length along z.
 */
export function runwayTexture() {
  const w = 256;
  const h = 512;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#f6efdd';
  x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(160, 145, 120, 0.42)';
  x.lineWidth = 6;
  x.strokeRect(10, 10, w - 20, h - 20);
  // threshold bars at both ends
  x.fillStyle = '#f1652f';
  for (let i = 0; i < 6; i++) {
    x.fillRect(24 + i * 36, 26, 18, 30);
    x.fillRect(24 + i * 36, h - 56, 18, 30);
  }
  // a dashed centre line down the runway
  x.fillStyle = '#f1642e';
  for (let y = 96; y < h - 96; y += 58) x.fillRect(w / 2 - 5, y, 10, 34);
  // two landing chevrons
  x.strokeStyle = 'rgba(241, 101, 47, 0.55)';
  x.lineWidth = 8;
  x.lineJoin = 'round';
  for (const yy of [150, 358]) {
    x.beginPath();
    x.moveTo(78, yy + 22);
    x.lineTo(w / 2, yy - 16);
    x.lineTo(w - 78, yy + 22);
    x.stroke();
  }
  x.fillStyle = 'rgba(42,43,61,0.72)';
  x.font = '800 22px "Baloo 2", sans-serif';
  x.textAlign = 'center';
  x.fillText('LAND', w / 2, h - 18);
  x.fillStyle = 'rgba(42,43,61,0.5)';
  x.font = '700 15px "Baloo 2", sans-serif';
  x.save();
  x.translate(20, h / 2);
  x.rotate(-Math.PI / 2);
  x.fillText('PAPER ISLES  ·  KEEP IT SLOW', 0, 0);
  x.restore();
  return textureFromCanvas(canvas);
}

/** Ruler ticks and numbers, drawn for the wooden ruler on the desk. */
export function rulerTexture() {
  const w = 1024;
  const h = 128;
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  x.fillStyle = '#f2d79a';
  x.fillRect(0, 0, w, h);
  x.fillStyle = 'rgba(120, 80, 30, 0.14)';
  x.fillRect(0, 0, w, 8);
  x.fillRect(0, h - 8, w, 8);
  x.strokeStyle = 'rgba(70, 50, 30, 0.72)';
  for (let i = 0; i <= 100; i++) {
    const px = 16 + (i / 100) * (w - 32);
    const big = i % 10 === 0;
    x.lineWidth = big ? 3 : 1.4;
    x.beginPath();
    x.moveTo(px, big ? 12 : 22);
    x.lineTo(px, big ? h - 12 : h - 22);
    x.stroke();
    if (big && i % 20 === 0) {
      x.fillStyle = 'rgba(70, 50, 30, 0.8)';
      x.font = '800 26px "Baloo 2", sans-serif';
      x.textAlign = 'center';
      x.fillText(String(i), px, h / 2 + 9);
    }
  }
  return textureFromCanvas(canvas);
}

/** A tiny label on a card, for hoop numbers and the "PAPER ISLES" sign. */
export function labelTexture(text, { w = 256, h = 128, color = INK, bg = '#fffdf6', size = 64 } = {}) {
  const canvas = canvasOf(w, h);
  const x = canvas.getContext('2d');
  if (bg) {
    x.fillStyle = bg;
    x.fillRect(0, 0, w, h);
  }
  x.fillStyle = color;
  x.font = `800 ${size}px "Baloo 2", sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(String(text), w / 2, h / 2 + 2);
  return textureFromCanvas(canvas);
}

/**
 * A cut-out: `shape` extruded `depth` thick. Faces are `face`, the cut edge is
 * `edge` (cream, like a real cut through printed card), and both sides are
 * drawn so a shape seen from behind is still paper.
 */
export function cutout(shape, depth, face, edge = CREAM, curveSegments = 12) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments });
  const mesh = new THREE.Mesh(geo, [paper(face, { repeat: 0.4 }), paper(edge, { repeat: 0.4 })]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A cut-out lying flat: its shape is a footprint in x/z, its depth goes up. */
export function flatCutout(shape, depth, face, edge = CREAM) {
  const mesh = cutout(shape, depth, face, edge);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

/** An axis-aligned paper box. */
export function box(w, h, d, color, repeat = 0.6) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), paper(color, { repeat }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A small stack: the box and its cream cut edges, which flat boxes lack. */
export function card(w, h, d, color) {
  return box(w, h, d, color, 0.8);
}

/** A rounded ridge function: a base, a slow wave and a few raised hills. */
export function ridge(base, hills = [], wave = 0.3, phase = 0) {
  return (x) => {
    let h = base + Math.sin(x * 0.55 + phase) * wave + Math.sin(x * 1.4 + phase * 2.1) * wave * 0.35;
    for (const [centre, radius, height] of hills) {
      const d = Math.abs(x - centre);
      if (d < radius) h += height * (0.5 + 0.5 * Math.cos((d / radius) * Math.PI));
    }
    return h;
  };
}

/** Pointed peaks, each a triangle with slightly bowed flanks. */
export function peaks(base, list) {
  return (x) => {
    let h = base;
    for (const [centre, half, height] of list) {
      const d = Math.abs(x - centre) / half;
      if (d < 1) h = Math.max(h, base + height * Math.pow(1 - d, 1.25));
    }
    return h;
  };
}

/** A sheet: a vertical slab of paper whose top edge follows `top(x)`. */
export function sheet(x0, x1, top, color, depth = 0.12, segments = 2) {
  const shape = new THREE.Shape();
  shape.moveTo(x0, -0.2);
  const n = Math.max(8, Math.ceil((x1 - x0) / segments));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    shape.lineTo(x, top(x));
  }
  shape.lineTo(x1, -0.2);
  shape.lineTo(x0, -0.2);
  return cutout(shape, depth, color, CREAM, 4);
}

/** White caps for the parts of a peak that rise above a snow line. */
export function snowCaps(x0, x1, top, line, depth = 0.1) {
  const out = [];
  const step = 0.16;
  let x = x0;
  while (x < x1) {
    if (top(x) <= line) {
      x += step;
      continue;
    }
    const topPoints = [];
    while (x < x1 && top(x) > line) {
      topPoints.push([x, top(x)]);
      x += step;
    }
    if (topPoints.length < 2) continue;
    const shape = new THREE.Shape();
    shape.moveTo(topPoints[0][0], line);
    for (const [px, py] of topPoints) shape.lineTo(px, py + 0.02);
    for (let i = topPoints.length - 1; i >= 0; i--) {
      const [px, py] = topPoints[i];
      const drip = (i % 3 === 1 ? 0.42 : 0.2) + (py - line) * 0.05;
      shape.lineTo(px, Math.max(line - 0.1, py - drip));
    }
    out.push(cutout(shape, depth, '#fbfdff', CREAM, 2));
  }
  return out;
}

/** The silhouette of a paper cloud: three arcs and a flat bottom. */
export function cloudShape(r) {
  const s = new THREE.Shape();
  s.moveTo(-r * 2, 0);
  s.absarc(-r * 1.3, r * 0.3, r * 0.7, Math.PI, Math.PI * 0.35, true);
  s.absarc(-r * 0.2, r * 0.75, r * 0.95, Math.PI * 0.95, Math.PI * 0.1, true);
  s.absarc(r * 1.1, r * 0.35, r * 0.75, Math.PI * 0.7, 0, true);
  s.lineTo(r * 1.85, 0);
  s.lineTo(-r * 2, 0);
  return s;
}

/** A little pop-up tree: a trunk and two folded cones of paper. */
export function tree(color, height = 1) {
  const group = new THREE.Group();
  const trunk = box(0.16 * height, 0.5 * height, 0.16 * height, PALETTE.kraft);
  trunk.position.y = 0.25 * height;
  const lower = new THREE.Mesh(
    new THREE.ConeGeometry(0.52 * height, 0.9 * height, 6),
    paper(color, { repeat: 0.6 }),
  );
  lower.position.y = 0.9 * height;
  lower.castShadow = true;
  const upper = new THREE.Mesh(
    new THREE.ConeGeometry(0.36 * height, 0.72 * height, 6),
    paper(color, { repeat: 0.6 }),
  );
  upper.position.y = 1.42 * height;
  upper.castShadow = true;
  group.add(trunk, lower, upper);
  return group;
}

/** A paper cottage: walls, a folded gable roof, a door and two windows. */
export function cottage(wall = '#fff4e0', roof = '#e76f51') {
  const g = new THREE.Group();
  const w = 1;
  const h = 0.78;
  const d = 0.8;
  const body = box(w, h, d, wall);
  body.position.y = h / 2;
  const gable = new THREE.Shape();
  gable.moveTo(-w * 0.62, 0);
  gable.lineTo(w * 0.62, 0);
  gable.lineTo(0, 0.58);
  gable.lineTo(-w * 0.62, 0);
  const roofMesh = cutout(gable, d + 0.22, roof, roof, 1);
  roofMesh.position.set(0, h, -0.11);
  const door = box(0.22, 0.42, 0.04, '#7a5236');
  door.position.set(-0.2, 0.21, d / 2 + 0.02);
  const win = box(0.2, 0.2, 0.04, '#9fd3f0');
  win.position.set(0.22, 0.5, d / 2 + 0.02);
  g.add(body, roofMesh, door, win);
  return g;
}

/** A paper boat: a folded hull and a triangular sail. */
export function boat(color = '#fffdf6') {
  const g = new THREE.Group();
  const hull = new THREE.Shape();
  hull.moveTo(-0.42, 0.1);
  hull.lineTo(0.42, 0.1);
  hull.lineTo(0.26, -0.14);
  hull.lineTo(-0.26, -0.14);
  hull.lineTo(-0.42, 0.1);
  const hullMesh = cutout(hull, 0.24, color, CREAM, 2);
  hullMesh.rotation.x = -Math.PI / 2;
  hullMesh.position.y = 0.02;
  const sail = new THREE.Shape();
  sail.moveTo(0, 0.14);
  sail.lineTo(0, 0.72);
  sail.lineTo(0.34, 0.2);
  sail.lineTo(0, 0.14);
  const sailMesh = cutout(sail, 0.03, '#fff6df', CREAM, 1);
  g.add(hullMesh, sailMesh);
  return g;
}

/** A paper bird: two folded wings and a body, for the sky over the book. */
export function bird(color = '#fffdf6') {
  const g = new THREE.Group();
  const wing = new THREE.Shape();
  wing.moveTo(0, 0);
  wing.lineTo(0.42, 0.1);
  wing.lineTo(0.2, -0.06);
  wing.lineTo(0, 0);
  const left = cutout(wing, 0.02, color, CREAM, 1);
  left.position.x = -0.2;
  const right = cutout(wing, 0.02, color, CREAM, 1);
  right.scale.x = -1;
  right.position.x = 0.2;
  const body = box(0.1, 0.06, 0.26, color);
  g.add(left, right, body);
  return g;
}

/** Dispose a tree of geometries and materials, for the end of a run. */
export function dispose(object) {
  object.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (m.map && m.map !== paperTexture()) m.map.dispose();
        m.dispose();
      }
    }
  });
}
