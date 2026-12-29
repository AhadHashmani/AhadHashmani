/**
 * Paper League Golf phone — inline SVG art (clubs, seat swatches, golfer looks).
 * Every string here is built from fixed tables, never from typed names.
 */
import { SEAT_LOOKS, PRESETS } from '/AhadHashmani/shared/golf-protocol.js';

let uid = 0;
const hex = (n) => `#${(Number(n) >>> 0).toString(16).padStart(6, '0').slice(-6)}`;

/** Resolve a look from an index, a SEAT_LOOKS object or nothing. */
export function lookOf(look, seat = 0) {
  if (Number.isInteger(look) && SEAT_LOOKS[look]) return SEAT_LOOKS[look];
  if (look && typeof look === 'object' && Number.isFinite(Number(look.color))) return look;
  return SEAT_LOOKS[(Number(seat) || 0) % SEAT_LOOKS.length];
}

function patternMarkup(id, look) {
  const c = hex(look.color), a = hex(look.accent);
  const bg = `<rect width="12" height="12" fill="${c}"/>`;
  const ink = 'rgba(255,253,246,0.85)';
  const p = {
    ruled: `${bg}<path d="M0 3h12M0 9h12" stroke="${ink}" stroke-width="1.6"/><path d="M3 0v12" stroke="${a}" stroke-width="1.4"/>`,
    grid: `${bg}<path d="M0 6h12M6 0v12" stroke="${ink}" stroke-width="1.4"/>`,
    dots: `${bg}<circle cx="3" cy="3" r="1.8" fill="${ink}"/><circle cx="9" cy="9" r="1.8" fill="${a}"/>`,
    stripes: `${bg}<path d="M-3 9l6-6M3 15l12-12M9 15l6-6" stroke="${ink}" stroke-width="2.4"/>`,
    checks: `${bg}<rect width="6" height="6" fill="${ink}"/><rect x="6" y="6" width="6" height="6" fill="${ink}"/>`,
    waves: `${bg}<path d="M0 4q3-3 6 0t6 0M0 10q3-3 6 0t6 0" fill="none" stroke="${ink}" stroke-width="1.6"/>`,
    stars: `${bg}<path d="M6 1.5l1.2 3 3.2.2-2.5 2 .8 3.1L6 8.1 3.3 9.8l.8-3.1-2.5-2 3.2-.2z" fill="${ink}"/>`,
    zigzag: `${bg}<path d="M0 8l3-4 3 4 3-4 3 4" fill="none" stroke="${ink}" stroke-width="1.8"/>`,
  }[look.pattern] || bg;
  return `<pattern id="${id}" width="12" height="12" patternUnits="userSpaceOnUse">${p}</pattern>`;
}

/** A small rounded square filled with the seat's colour AND pattern (never colour alone). */
export function swatchSVG(look, { size = 28, label } = {}) {
  const L = lookOf(look);
  const id = `pl-pat-${++uid}`;
  const title = label ? `<title>${label}</title>` : '';
  return `<svg class="swatch" viewBox="0 0 28 28" width="${size}" height="${size}" ${label ? 'role="img"' : 'aria-hidden="true"'} focusable="false">${title}<defs>${patternMarkup(id, L)}</defs><rect x="1.5" y="1.5" width="25" height="25" rx="7" fill="url(#${id})" stroke="#2a2b3d" stroke-width="2.5"/></svg>`;
}

/** The folded golfer in a preset's silhouette, wearing the seat's colour + pattern. */
export function golferSVG(presetId, look, { size = 72, locked = false } = {}) {
  const P = PRESETS.find((p) => p.id === presetId) || PRESETS[0];
  const L = lookOf(look);
  const id = `pl-gp-${++uid}`;
  const sh = P.shape || {};
  const c = locked ? '#cfc6b3' : `url(#${id})`;
  const a = locked ? '#a79f8c' : hex(L.accent);
  const ink = '#2a2b3d';
  const ears = {
    floppy: `<path d="M20 22c-6 2-8 10-5 15 3-2 6-7 7-12zM44 22c6 2 8 10 5 15-3-2-6-7-7-12z" fill="#ffe27a" stroke="${ink}" stroke-width="2"/>`,
    round: `<circle cx="22" cy="17" r="5" fill="${c}" stroke="${ink}" stroke-width="2"/><circle cx="42" cy="17" r="5" fill="${c}" stroke="${ink}" stroke-width="2"/>`,
    pointed: `<path d="M19 22l3-13 7 9zM45 22l-3-13-7 9z" fill="${c}" stroke="${ink}" stroke-width="2" stroke-linejoin="round"/>`,
    tall: `<path d="M24 17c-2-10 0-15 3-15s3 7 2 15zM40 17c2-10 0-15-3-15s-3 7-2 15z" fill="#fffdf6" stroke="${ink}" stroke-width="2"/>`,
    eyes: `<circle cx="25" cy="14" r="5" fill="#9be08a" stroke="${ink}" stroke-width="2"/><circle cx="39" cy="14" r="5" fill="#9be08a" stroke="${ink}" stroke-width="2"/><circle cx="25" cy="14" r="1.6" fill="${ink}"/><circle cx="39" cy="14" r="1.6" fill="${ink}"/>`,
    crest: `<path d="M32 8l-3-7 6 3 4-3-2 8z" fill="#ff6a3d" stroke="${ink}" stroke-width="2" stroke-linejoin="round"/>`,
  }[sh.ears] || '';
  const hat = sh.hat === 'top' ? `<rect x="22" y="2" width="20" height="12" rx="2" fill="${ink}"/><rect x="18" y="12" width="28" height="4" rx="2" fill="${ink}"/>` : '';
  const tie = sh.tie === 'crooked'
    ? `<path d="M32 37l-3 4 4 12 4-11-2-5z" fill="${a}" stroke="${ink}" stroke-width="1.6" transform="rotate(-12 32 44)"/>`
    : sh.tie === 'straight' ? `<path d="M32 37l-3 4 3 12 3-12z" fill="${a}" stroke="${ink}" stroke-width="1.6"/>` : '';
  const tail = {
    stub: `<circle cx="47" cy="56" r="3.5" fill="${c}" stroke="${ink}" stroke-width="2"/>`,
    long: `<path d="M46 56c8 0 10-6 8-12" fill="none" stroke="${ink}" stroke-width="3.5" stroke-linecap="round"/>`,
    brush: `<path d="M46 54c9 1 12-5 11-11-4 3-8 6-12 7z" fill="#e0673a" stroke="${ink}" stroke-width="2"/>`,
    puff: `<circle cx="47" cy="57" r="4.5" fill="#fffdf6" stroke="${ink}" stroke-width="2"/>`,
  }[sh.tail] || '';
  const stripes = sh.stripes && !locked ? `<path d="M22 44h6M36 44h6M23 52h5M36 52h5" stroke="${ink}" stroke-width="2.4" stroke-linecap="round"/>` : '';
  const lock = locked ? `<g transform="translate(40 40)"><rect x="0" y="7" width="18" height="14" rx="3" fill="${ink}"/><path d="M4 8v-3a5 5 0 0 1 10 0v3" fill="none" stroke="${ink}" stroke-width="2.6"/></g>` : '';
  return `<svg class="golfer" viewBox="0 0 64 72" width="${size}" height="${Math.round(size * 72 / 64)}" aria-hidden="true" focusable="false"><defs>${patternMarkup(id, L)}</defs>
  ${tail}${ears}
  <path d="M19 36l2-2 22 0 3 3 1 26-3 3H21l-3-3z" fill="${c}" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>
  ${stripes}
  <path d="M20 16l4-3 17 0 4 4 1 17-4 3H23l-4-4z" fill="#fffdf6" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>
  <circle cx="27" cy="25" r="2.2" fill="${ink}"/><circle cx="38" cy="25" r="2.2" fill="${ink}"/>
  <path d="M29 31q3.5 2.5 7 0" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"/>
  ${tie}${hat}${lock}</svg>`;
}

/** Office-supply club silhouettes (64×64). */
export const CLUB_ART = {
  driver: `<path d="M20 56V14a8 8 0 0 1 16 0v38a5 5 0 0 1-10 0V20a2.5 2.5 0 0 1 5 0v28" fill="none" stroke="#2a2b3d" stroke-width="6" stroke-linecap="round"/><path d="M20 56V14a8 8 0 0 1 16 0v38a5 5 0 0 1-10 0V20a2.5 2.5 0 0 1 5 0v28" fill="none" stroke="#c9d1d8" stroke-width="3" stroke-linecap="round"/>`,
  iron: `<path d="M14 18v28c0 4 3 6 7 6h22c4 0 7-2 7-6V30" fill="none" stroke="#2a2b3d" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 18v28c0 4 3 6 7 6h22c4 0 7-2 7-6V30" fill="none" stroke="#b9c2ca" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`,
  loft: `<path d="M22 30L16 8M42 30l6-22M16 8h32" fill="none" stroke="#2a2b3d" stroke-width="5" stroke-linecap="round"/><path d="M22 30L16 8M42 30l6-22M16 8h32" fill="none" stroke="#c9d1d8" stroke-width="2.2" stroke-linecap="round"/><path d="M12 30h40l-6 26H18z" fill="#2a2b3d" stroke="#2a2b3d" stroke-width="3" stroke-linejoin="round"/><path d="M18 36h28" stroke="#6b6e86" stroke-width="2.5"/>`,
  wedge: `<g transform="rotate(-35 32 32)"><rect x="24" y="4" width="16" height="12" rx="4" fill="#ff8fa3" stroke="#2a2b3d" stroke-width="3"/><rect x="24" y="15" width="16" height="7" fill="#c9d1d8" stroke="#2a2b3d" stroke-width="3"/><path d="M24 22h16v22H24z" fill="#ffc94d" stroke="#2a2b3d" stroke-width="3"/><path d="M24 44h16l-8 14z" fill="#f2d8a7" stroke="#2a2b3d" stroke-width="3" stroke-linejoin="round"/><path d="M30 54l2 4 2-4z" fill="#2a2b3d"/></g>`,
  putter: `<path d="M14 46h34a6 6 0 0 0 0-12H20a4 4 0 0 0 0 8h24" fill="none" stroke="#2a2b3d" stroke-width="8" stroke-linecap="round"/><path d="M14 46h34a6 6 0 0 0 0-12H20a4 4 0 0 0 0 8h24" fill="none" stroke="#ff6a3d" stroke-width="4.5" stroke-linecap="round"/>`,
};

export function clubSVG(id, size = 40) {
  return `<svg class="club-art" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true" focusable="false">${CLUB_ART[id] || CLUB_ART.iron}</svg>`;
}

/** The phone's joke names for each club (what the player reads). */
export const CLUB_INFO = {
  driver: { name: 'The Corporate Driver', object: 'Long silver paperclip', role: 'Strongest carry and rollout' },
  iron: { name: 'Staple Investment', object: 'Bent stapler staple', role: 'Reliable midrange iron' },
  loft: { name: 'Clip Happens', object: 'Binder clip', role: 'Loft club to clear desks and folder edges' },
  wedge: { name: 'Damage Control', object: 'Eraser on a pencil stub', role: 'Short, high recovery chip with little rollout' },
  putter: { name: 'Final Draft', object: 'Flattened plastic-coated paperclip', role: 'Precision ground putter' },
};

export const ICONS = {
  gear: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm8.6 4.9l1.9 1.5-2 3.4-2.3-.9a7.7 7.7 0 0 1-2 1.2l-.4 2.4h-3.9l-.4-2.4a7.7 7.7 0 0 1-2-1.2l-2.3.9-2-3.4 1.9-1.5a7.8 7.8 0 0 1 0-2.3L1.5 9.6l2-3.4 2.3.9a7.7 7.7 0 0 1 2-1.2l.4-2.4h3.9l.4 2.4a7.7 7.7 0 0 1 2 1.2l2.3-.9 2 3.4-1.9 1.5a7.8 7.8 0 0 1 0 2.3z" fill="currentColor"/></svg>',
  left: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M15 4L7 12l8 8" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  right: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M9 4l8 8-8 8" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><rect x="5" y="10" width="14" height="11" rx="2.5" fill="currentColor"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  phone: '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true" focusable="false"><rect x="14" y="4" width="20" height="40" rx="5" fill="#fffdf6" stroke="#2a2b3d" stroke-width="3"/><path d="M8 18c-3 6-3 12 0 18M40 18c3 6 3 12 0 18" fill="none" stroke="#ff6a3d" stroke-width="3" stroke-linecap="round"/></svg>',
  finger: '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true" focusable="false"><rect x="14" y="4" width="20" height="40" rx="5" fill="#fffdf6" stroke="#2a2b3d" stroke-width="3"/><circle cx="24" cy="30" r="6" fill="#ff6a3d" stroke="#2a2b3d" stroke-width="2.5"/><path d="M24 22v-8" stroke="#2a2b3d" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="2 3"/></svg>',
};
