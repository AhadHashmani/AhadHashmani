/**
 * The race HUD: drawn in 2D over the split-screen, one block per seat. Big,
 * plain and high-contrast so it reads from the sofa: place, lap, the item
 * slot, speed and damage, plus the seat's banners, the CALC calculator and
 * any ink on that seat's view.
 */
import { ITEMS, TUNE, ripEffects } from '/shared/crease-race.js';

const INK = '#2a2b3d';
const CREAM = '#fffdf6';
const FONT = '"Baloo 2", ui-rounded, system-ui, sans-serif';
const ord = (n) => `${n}${['st', 'nd', 'rd'][((n + 90) % 100 - 10) % 10 - 1] || 'th'}`;

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/** Small vector icons, one per item. */
const ICON = {
  stapler(g) {
    g.fillStyle = INK; g.fillRect(-0.8, 0.25, 1.6, 0.3);
    g.fillStyle = '#d84a3a'; g.beginPath(); g.moveTo(-0.8, 0.15); g.lineTo(0.8, -0.1); g.lineTo(0.8, 0.15); g.lineTo(-0.8, 0.25); g.fill();
  },
  shredder(g) {
    g.fillStyle = '#6b7280'; g.fillRect(-0.8, -0.6, 1.6, 0.8);
    g.fillStyle = CREAM; for (let i = 0; i < 5; i += 1) g.fillRect(-0.7 + i * 0.3, 0.25, 0.14, 0.5 + (i % 2) * 0.2);
  },
  scissors(g) {
    g.strokeStyle = INK; g.lineWidth = 0.16;
    g.beginPath(); g.moveTo(-0.7, -0.7); g.lineTo(0.6, 0.5); g.moveTo(0.7, -0.7); g.lineTo(-0.6, 0.5); g.stroke();
    g.fillStyle = '#e4572e'; for (const x of [-0.55, 0.55]) { g.beginPath(); g.arc(x, 0.62, 0.22, 0, Math.PI * 2); g.fill(); }
  },
  calc(g) {
    g.fillStyle = INK; rr(g, -0.6, -0.8, 1.2, 1.6, 0.15); g.fill();
    g.fillStyle = '#b6e3a1'; g.fillRect(-0.45, -0.65, 0.9, 0.4);
    g.fillStyle = CREAM; for (let i = 0; i < 6; i += 1) g.fillRect(-0.42 + (i % 3) * 0.3, -0.1 + Math.floor(i / 3) * 0.35, 0.22, 0.22);
  },
  pins(g) {
    for (const [x, y, c] of [[-0.45, 0.1, '#e4572e'], [0.35, -0.2, '#2f7fd8'], [0.1, 0.45, '#3aa676']]) {
      g.fillStyle = '#9aa0aa'; g.fillRect(x - 0.03, y, 0.06, 0.4);
      g.fillStyle = c; g.beginPath(); g.arc(x, y, 0.24, 0, Math.PI * 2); g.fill();
    }
  },
  cardstock(g) {
    g.fillStyle = '#b98a52'; g.fillRect(-0.7, -0.35, 1.4, 0.9);
    g.fillStyle = '#e9c79a'; g.fillRect(-0.8, -0.55, 1.4, 0.9);
  },
  tape(g) {
    g.fillStyle = '#f1df95'; g.beginPath(); g.arc(0, 0, 0.75, 0, Math.PI * 2); g.fill();
    g.fillStyle = CREAM; g.beginPath(); g.arc(0, 0, 0.32, 0, Math.PI * 2); g.fill();
  },
  fan(g) {
    g.fillStyle = '#63c3e8';
    for (let i = 0; i < 3; i += 1) { g.save(); g.rotate((i * Math.PI * 2) / 3); g.beginPath(); g.ellipse(0, -0.42, 0.22, 0.42, 0, 0, Math.PI * 2); g.fill(); g.restore(); }
    g.fillStyle = INK; g.beginPath(); g.arc(0, 0, 0.16, 0, Math.PI * 2); g.fill();
  },
  refold(g) {
    g.fillStyle = '#ff6a3d'; g.beginPath(); g.moveTo(-0.8, 0.5); g.lineTo(0, -0.8); g.lineTo(0.8, 0.5); g.lineTo(0, 0.1); g.fill();
  },
  glue(g) {
    g.fillStyle = CREAM; g.fillRect(-0.4, -0.3, 0.8, 1.0);
    g.fillStyle = '#e4572e'; g.beginPath(); g.moveTo(-0.2, -0.3); g.lineTo(0, -0.85); g.lineTo(0.2, -0.3); g.fill();
    g.strokeStyle = INK; g.lineWidth = 0.08; g.strokeRect(-0.4, -0.3, 0.8, 1.0);
  },
  pen(g) {
    g.fillStyle = '#2f3a8f'; g.beginPath(); g.moveTo(-0.7, 0.7); g.lineTo(0.45, -0.45); g.lineTo(0.7, -0.2); g.lineTo(-0.45, 0.95); g.fill();
    g.fillStyle = '#ffc94d'; g.beginPath(); g.moveTo(0.45, -0.45); g.lineTo(0.85, -0.85); g.lineTo(0.7, -0.2); g.fill();
  },
  duck(g) {
    g.fillStyle = '#ffd23f'; g.beginPath(); g.ellipse(0, 0.25, 0.75, 0.45, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(0.35, -0.35, 0.35, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f08a24'; g.beginPath(); g.moveTo(0.65, -0.35); g.lineTo(1.0, -0.25); g.lineTo(0.65, -0.18); g.fill();
    g.fillStyle = INK; g.beginPath(); g.arc(0.42, -0.45, 0.06, 0, Math.PI * 2); g.fill();
  },
};

export function drawIcon(g, kind, x, y, size) {
  const fn = ICON[kind];
  if (!fn) return;
  g.save();
  g.translate(x, y);
  g.scale(size / 2, size / 2);
  fn(g);
  g.restore();
}

export class RaceHud {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
  }

  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  begin() {
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
  }

  /** One seat's HUD inside its viewport rectangle. */
  view(rect, v, race) {
    const g = this.g;
    const r = v.racer;
    const t = race.t;
    const k = Math.min(rect.w, rect.h * 1.6) / 900; // scale with the tile
    const u = (n) => Math.max(1, n * Math.max(0.55, k));
    g.save();
    g.beginPath();
    g.rect(rect.x, rect.y, rect.w, rect.h);
    g.clip();

    this.ink(rect, v, t);

    const pad = u(18);
    // A corner that sits on the screen centre gives way to the minimap there.
    const hole = this.hole || 0;
    const onCentre = (x, y) => hole > 0 && Math.abs(x - this.w / 2) < 3 && Math.abs(y - this.h / 2) < 3;
    const L = rect.x;
    const R = rect.x + rect.w;
    const TOP = rect.y;
    const B = rect.y + rect.h;
    const tl = onCentre(L, TOP) ? hole : 0;
    const bl = onCentre(L, B) ? hole : 0;
    const tr = onCentre(R, TOP) ? hole : 0;
    const br = onCentre(R, B) ? hole : 0;
    // Name strip in the seat colour.
    g.font = `800 ${u(26)}px ${FONT}`;
    const tag = `P${(r.slot ?? 0) + 1} · ${r.name}${r.away ? ' · BOT HOLDING' : ''}`;
    const tw = g.measureText(tag).width + u(28);
    g.fillStyle = r.color;
    rr(g, rect.x + pad + tl, rect.y + pad, tw, u(40), u(12));
    g.fill();
    g.fillStyle = CREAM;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(tag, rect.x + pad + tl + u(14), rect.y + pad + u(21));

    // Place, big, bottom left; lap under it.
    const place = race.placeOf(r);
    const finished = r.finishedAt !== null;
    g.textBaseline = 'alphabetic';
    g.font = `800 ${u(96)}px ${FONT}`;
    g.lineWidth = u(10);
    g.strokeStyle = INK;
    g.fillStyle = place === 1 ? '#ffc94d' : CREAM;
    const pl = ord(finished ? r.place : place);
    g.strokeText(pl, rect.x + pad + bl, rect.y + rect.h - pad - u(44));
    g.fillText(pl, rect.x + pad + bl, rect.y + rect.h - pad - u(44));
    g.font = `800 ${u(30)}px ${FONT}`;
    g.lineWidth = u(6);
    const lapText = finished ? 'FINISHED' : `LAP ${Math.min(race.laps, r.lap)}/${race.laps}`;
    g.strokeText(lapText, rect.x + pad + bl + u(4), rect.y + rect.h - pad - u(8));
    g.fillText(lapText, rect.x + pad + bl + u(4), rect.y + rect.h - pad - u(8));

    // Item slot, top right.
    const box = u(92);
    const bx = rect.x + rect.w - pad - box - tr;
    const by = rect.y + pad;
    g.fillStyle = 'rgba(42,43,61,0.78)';
    rr(g, bx, by, box, box, u(18));
    g.fill();
    g.strokeStyle = r.item ? '#ffc94d' : 'rgba(255,253,246,0.45)';
    g.lineWidth = u(4);
    rr(g, bx + u(5), by + u(5), box - u(10), box - u(10), u(14));
    g.stroke();
    const stapled = t < r.stapledUntil;
    if (stapled) {
      g.fillStyle = (Math.floor(t * 8) % 2) ? '#ff6a3d' : '#d94a22';
      rr(g, bx + u(8), by + u(8), box - u(16), box - u(16), u(12));
      g.fill();
      g.fillStyle = CREAM;
      g.font = `800 ${u(20)}px ${FONT}`;
      g.textAlign = 'center';
      g.fillText('BREAK', bx + box / 2, by + box / 2 - u(4));
      g.fillText('FREE!', bx + box / 2, by + box / 2 + u(18));
    } else if (r.item) {
      // The fresh item drops in.
      const drop = Math.min(1, (t - r.itemAt) / 0.35);
      drawIcon(g, r.item.kind, bx + box / 2, by + box / 2 - (1 - drop) * box * 0.6, box * 0.55);
      if (r.item.count > 1) {
        g.font = `800 ${u(24)}px ${FONT}`;
        g.textAlign = 'right';
        g.fillStyle = '#ffc94d';
        g.fillText(`×${r.item.count}`, bx + box - u(10), by + box - u(10));
      }
    }
    g.textAlign = 'right';
    g.font = `800 ${u(20)}px ${FONT}`;
    g.fillStyle = CREAM;
    g.strokeStyle = INK;
    g.lineWidth = u(5);
    const itemName = stapled ? 'mash ITEM' : r.item ? ITEMS[r.item.kind].label : 'no item';
    g.strokeText(itemName, bx + box, by + box + u(24));
    g.fillText(itemName, bx + box, by + box + u(24));
    if (t - r.blockedAt < 2.6 && r.blockedWhy) {
      g.font = `700 ${u(18)}px ${FONT}`;
      g.strokeText(r.blockedWhy, bx + box, by + box + u(48));
      g.fillStyle = '#ffd5c7';
      g.fillText(r.blockedWhy, bx + box, by + box + u(48));
    }

    // Speed and damage, bottom right.
    const top = 50;
    const sp = Math.min(1.25, r.v / top);
    const sw = u(200);
    const sx = rect.x + rect.w - pad - sw - br;
    const sy = rect.y + rect.h - pad - u(22);
    g.fillStyle = 'rgba(42,43,61,0.7)';
    rr(g, sx, sy, sw, u(18), u(9));
    g.fill();
    g.fillStyle = t < r.surgeUntil ? '#ffc94d' : r.drift ? '#63c3e8' : '#6fb267';
    rr(g, sx + u(3), sy + u(3), Math.max(u(6), (sw - u(6)) * Math.min(1, sp)), u(12), u(6));
    g.fill();
    const fx = ripEffects(r.rips);
    g.textAlign = 'right';
    g.font = `800 ${u(22)}px ${FONT}`;
    g.lineWidth = u(5);
    g.strokeStyle = INK;
    g.fillStyle = CREAM;
    const label = `${Math.round(r.v * 3.6)} km/h${fx.total > 0.02 ? ` · ${Math.max(1, Math.round((fx.drag / TUNE.dragCap) * 100))}% torn` : ''}`;
    g.strokeText(label, sx + sw, sy - u(8));
    g.fillText(label, sx + sw, sy - u(8));

    // Drift charge: three notches that fill while the drift holds clean.
    if (r.drift) {
      const charge = t - r.drift.since;
      const tiers = TUNE.driftTiers;
      for (let i = 0; i < 3; i += 1) {
        g.fillStyle = charge >= tiers[i] && r.drift.clean ? ['#63c3e8', '#ffc94d', '#ff6a3d'][i] : 'rgba(255,253,246,0.35)';
        g.beginPath();
        g.arc(rect.x + rect.w / 2 + (i - 1) * u(30), rect.y + rect.h - pad - u(30), u(10), 0, Math.PI * 2);
        g.fill();
      }
    }

    this.calc(rect, v, race, u);

    // Banners: the newest event for this seat, centre of the tile.
    if (v.banner && t < v.banner.until) {
      const a = Math.min(1, (v.banner.until - t) / 0.3, (t - v.banner.at) / 0.12);
      g.globalAlpha = Math.max(0, a);
      g.textAlign = 'center';
      g.font = `800 ${u(v.banner.big ? 74 : 50)}px ${FONT}`;
      g.lineWidth = u(10);
      g.strokeStyle = INK;
      g.fillStyle = v.banner.color || CREAM;
      const y = rect.y + rect.h * 0.34;
      g.strokeText(v.banner.text, rect.x + rect.w / 2, y);
      g.fillText(v.banner.text, rect.x + rect.w / 2, y);
      if (v.banner.sub) {
        g.font = `800 ${u(24)}px ${FONT}`;
        g.lineWidth = u(6);
        g.fillStyle = CREAM;
        g.strokeText(v.banner.sub, rect.x + rect.w / 2, y + u(40));
        g.fillText(v.banner.sub, rect.x + rect.w / 2, y + u(40));
      }
      g.globalAlpha = 1;
    }
    g.restore();
  }

  /** CALC: a little calculator types the line out in the unused corner. */
  calc(rect, v, race, u) {
    const r = v.racer;
    const t = race.t;
    if (t >= r.calcUntil) return;
    const g = this.g;
    const since = t - (r.calcUntil - TUNE.calcTime);
    const w = u(120);
    const h = u(160);
    const x = rect.x + rect.w - w - u(18);
    const y = rect.y + rect.h * 0.42;
    g.fillStyle = INK;
    rr(g, x, y, w, h, u(14));
    g.fill();
    g.fillStyle = '#b6e3a1';
    rr(g, x + u(10), y + u(10), w - u(20), u(36), u(6));
    g.fill();
    const text = 'FASTEST LINE'.slice(0, Math.floor(since * 9));
    g.fillStyle = INK;
    g.font = `800 ${u(15)}px ui-monospace, monospace`;
    g.textAlign = 'right';
    g.fillText(text || '0', x + w - u(16), y + u(34));
    const hot = Math.floor(since * 9) % 12;
    for (let i = 0; i < 12; i += 1) {
      g.fillStyle = i === hot ? '#ffc94d' : CREAM;
      g.fillRect(x + u(12) + (i % 3) * u(34), y + u(56) + Math.floor(i / 3) * u(25), u(26), u(19));
    }
    if (since < 0.8) {
      g.textAlign = 'center';
      g.font = `800 ${u(70)}px ${FONT}`;
      g.lineWidth = u(10);
      g.strokeStyle = INK;
      g.fillStyle = '#b6e3a1';
      g.strokeText('CALC', rect.x + rect.w / 2, rect.y + rect.h * 0.22);
      g.fillText('CALC', rect.x + rect.w / 2, rect.y + rect.h * 0.22);
    }
  }

  /** Fountain-pen ink on this seat's view: big blots, the middle of the road clear. */
  ink(rect, v, t) {
    const r = v.racer;
    if (t >= r.inkUntil) return;
    const g = this.g;
    const left = r.inkUntil - t;
    const alpha = Math.min(0.92, left / 0.8);
    if (!v.inkBlots || v.inkFor !== r.inkUntil) {
      v.inkFor = r.inkUntil;
      v.inkBlots = [];
      // Blots stay off the middle third, so the road ahead stays readable.
      for (let i = 0; i < 6; i += 1) {
        const side = i % 2 ? 1 : -1;
        v.inkBlots.push({
          x: 0.5 + side * (0.3 + Math.random() * 0.16),
          y: 0.1 + Math.random() * 0.62,
          r: 0.07 + Math.random() * 0.06,
          drips: 2 + Math.floor(Math.random() * 2),
        });
      }
      v.inkBlots.push({ x: 0.5, y: 0.02, r: 0.08, drips: 3 });
    }
    g.save();
    g.globalAlpha = alpha;
    g.fillStyle = '#1b1f4a';
    for (const b of v.inkBlots) {
      const cx = rect.x + b.x * rect.w;
      const cy = rect.y + b.y * rect.h;
      const rad = b.r * Math.min(rect.w, rect.h);
      g.beginPath();
      for (let a = 0; a <= 12; a += 1) {
        const ang = (a / 12) * Math.PI * 2;
        const rr2 = rad * (0.75 + 0.25 * Math.sin(ang * 3 + b.x * 10));
        g.lineTo(cx + Math.cos(ang) * rr2, cy + Math.sin(ang) * rr2);
      }
      g.fill();
      for (let d = 0; d < b.drips; d += 1) {
        const dx = cx + (d - b.drips / 2) * rad * 0.5;
        g.fillRect(dx, cy, rad * 0.16, rad * (0.8 + d * 0.4) * Math.min(1, (TUNE.inkTime - left) * 1.5));
      }
    }
    g.restore();
  }

  countdown(text, k) {
    if (!text) return;
    const g = this.g;
    g.save();
    g.globalAlpha = Math.max(0, Math.min(1, k));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const size = Math.min(this.w, this.h) * 0.22 * (1.2 - 0.2 * k);
    g.font = `800 ${size}px ${FONT}`;
    g.lineWidth = size * 0.12;
    g.strokeStyle = INK;
    g.fillStyle = text === 'GO' ? '#6fb267' : '#ffc94d';
    g.strokeText(text, this.w / 2, this.h / 2);
    g.fillText(text, this.w / 2, this.h / 2);
    g.restore();
  }

  /** The fourth tile when three play: the standings and the map. */
  standings(rect, race, course) {
    const g = this.g;
    g.fillStyle = '#f4ecd8';
    g.fillRect(rect.x, rect.y, rect.w, rect.h);
    g.strokeStyle = 'rgba(42,43,61,0.12)';
    g.lineWidth = 1;
    for (let y = rect.y + 30; y < rect.y + rect.h; y += 30) {
      g.beginPath();
      g.moveTo(rect.x, y);
      g.lineTo(rect.x + rect.w, y);
      g.stroke();
    }
    const rows = race.standings();
    const lh = Math.min(46, (rect.h - 70) / rows.length);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillStyle = INK;
    g.font = `800 ${lh * 0.8}px ${FONT}`;
    g.fillText(course.name.toUpperCase(), rect.x + 24, rect.y + 34);
    rows.forEach((row, i) => {
      const y = rect.y + 70 + i * lh;
      g.fillStyle = row.color;
      rr(g, rect.x + 24, y - lh * 0.38, lh * 0.76, lh * 0.76, 6);
      g.fill();
      g.fillStyle = INK;
      g.font = `800 ${lh * 0.62}px ${FONT}`;
      g.fillText(`${row.place}`, rect.x + 24 + lh * 0.2, y + 1);
      g.font = `${row.human ? 800 : 600} ${lh * 0.6}px ${FONT}`;
      g.fillText(`${row.name}${row.finished ? ' ✓' : ''}`, rect.x + 34 + lh, y + 1, rect.w * 0.45);
      g.fillStyle = 'rgba(42,43,61,0.6)';
      g.fillText(row.finished ? 'done' : `lap ${Math.min(race.laps, row.lap)} · ${row.form}`, rect.x + rect.w * 0.5 + lh, y + 1);
    });
    this.minimap(rect.x + rect.w * 0.78, rect.y + rect.h * 0.62, Math.min(rect.w, rect.h) * 0.3, race, course);
  }

  minimap(cx, cy, size, race, course) {
    const g = this.g;
    if (!this.mapPts || this.mapFor !== course.id) {
      this.mapFor = course.id;
      const pts = [];
      let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
      for (let s = 0; s < course.length; s += 8) {
        const f = course.frame(s);
        pts.push([f.x, f.z, course.surfaceAt(s) === 'water']);
        minX = Math.min(minX, f.x); maxX = Math.max(maxX, f.x);
        minZ = Math.min(minZ, f.z); maxZ = Math.max(maxZ, f.z);
      }
      this.mapPts = pts;
      this.mapBox = { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, span: Math.max(maxX - minX, maxZ - minZ) };
    }
    const b = this.mapBox;
    const sc = size / b.span;
    const P = (x, z) => [cx + (x - b.cx) * sc, cy + (z - b.cz) * sc];
    g.save();
    g.fillStyle = 'rgba(255,253,246,0.82)';
    g.beginPath();
    g.arc(cx, cy, size * 0.62, 0, Math.PI * 2);
    g.fill();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(3, size * 0.05);
    for (let i = 0; i < this.mapPts.length; i += 1) {
      const a = this.mapPts[i];
      const c2 = this.mapPts[(i + 1) % this.mapPts.length];
      g.strokeStyle = a[2] ? '#4f9fcf' : '#2a2b3d';
      g.beginPath();
      g.moveTo(...P(a[0], a[1]));
      g.lineTo(...P(c2[0], c2[1]));
      g.stroke();
    }
    for (const r of [...race.racers].sort((a, c3) => a.human - c3.human)) {
      const f = course.frame(r.p, r.x);
      const [x, y] = P(f.x, f.z);
      g.fillStyle = r.color;
      g.strokeStyle = INK;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, r.human ? size * 0.07 : size * 0.045, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    g.restore();
  }

  /** The over-the-line card once every seat is home. */
  finish(text) {
    const g = this.g;
    g.save();
    g.fillStyle = 'rgba(42,43,61,0.45)';
    g.fillRect(0, 0, this.w, this.h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const size = Math.min(this.w, this.h) * 0.12;
    g.font = `800 ${size}px ${FONT}`;
    g.lineWidth = size * 0.12;
    g.strokeStyle = INK;
    g.fillStyle = '#ffc94d';
    g.strokeText(text, this.w / 2, this.h / 2);
    g.fillText(text, this.w / 2, this.h / 2);
    g.restore();
  }
}
