import { drawAvatar, idlePose, SPECIES } from './avatar.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const tiles = new Map();
let tray;

function joinEffect(canvas, image) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const colors = image.getContext('2d').getImageData(0, 0, width, height).data;
  const pieces = [];
  for (let y = 3; y < height; y += 4) {
    for (let x = 3; x < width; x += 4) {
      const i = (y * width + x) * 4;
      if (colors[i + 3] < 190) continue;
      const angle = Math.random() * Math.PI * 2;
      const distance = 26 + Math.random() * 68;
      pieces.push({
        x, y, dx: Math.cos(angle) * distance, dy: Math.sin(angle) * distance,
        twist: (Math.random() - 0.5) * 7,
        color: `rgb(${colors[i]} ${colors[i + 1]} ${colors[i + 2]})`,
      });
    }
  }
  const start = performance.now();
  const render = (now) => {
    if (!canvas.isConnected) return;
    const t = Math.min(1, (now - start) / 820);
    const travel = (1 - t) ** 3;
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = Math.min(1, t * 4);
    for (const piece of pieces) {
      ctx.save();
      ctx.translate(piece.x + piece.dx * travel, piece.y + piece.dy * travel);
      ctx.rotate(piece.twist * travel);
      ctx.fillStyle = piece.color;
      ctx.fillRect(-2, -2, 4, 4);
      ctx.restore();
    }
    if (t > 0.55) {
      ctx.globalAlpha = (t - 0.55) / 0.45;
      ctx.drawImage(image, 0, 0);
    }
    ctx.globalAlpha = 1;
    if (t < 1) requestAnimationFrame(render);
    else {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0);
    }
  };
  requestAnimationFrame(render);
}

export function renderPartyPortraits(presence, phones) {
  if (!tray) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/AhadHashmani/css/party-portraits.css';
    document.head.append(style);
    tray = document.createElement('div');
    tray.className = 'party-portraits';
    presence.after(tray);
  }
  const present = new Set();
  for (const phone of phones) {
    const key = phone.member || phone.slot;
    present.add(key);
    let tile = tiles.get(key);
    const arriving = !tile;
    if (arriving) {
      const el = document.createElement('figure');
      const caption = document.createElement('figcaption');
      tile = { el, caption };
      el.append(caption);
      tiles.set(key, tile);
    }
    const avatar = phone.avatar || { species: SPECIES[(phone.slot + 1) % SPECIES.length].id, palette: phone.slot };
    const stamp = JSON.stringify(avatar);
    tile.caption.textContent = phone.ready ? 'Ready' : phone.handle || `Player ${phone.slot + 1}`;
    tray.append(tile.el);
    if (tile.stamp !== stamp) {
      const canvas = document.createElement('canvas');
      const image = document.createElement('canvas');
      canvas.width = image.width = 96;
      canvas.height = image.height = 108;
      canvas.setAttribute('aria-hidden', 'true');
      if (tile.canvas) tile.canvas.remove();
      tile.el.prepend(canvas);
      const ctx = image.getContext('2d', { willReadFrequently: true });
      ctx.translate(48, 100);
      ctx.scale(43, -43);
      drawAvatar(ctx, avatar, idlePose(0), 43, false);
      if (arriving && !reducedMotion.matches) joinEffect(canvas, image);
      else canvas.getContext('2d').drawImage(image, 0, 0);
      Object.assign(tile, { canvas, stamp });
    }
  }
  for (const [key, tile] of tiles) {
    if (present.has(key)) continue;
    tile.el.remove();
    tiles.delete(key);
  }
  tray.hidden = phones.length === 0;
}
