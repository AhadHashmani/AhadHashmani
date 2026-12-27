/**
 * Paper League Golf — the room contract.
 *
 * One shared display (the authority for rules, physics, scores and turns),
 * up to eight phones as controllers, and the server in between that owns
 * seats, reconnect tokens and name-keyed local profiles. Everything that
 * crosses the wire is named and validated here so the display, the phone
 * page, the server and the tests agree.
 *
 *   phone  → server : golf:join, golf:reclaim, golf:ready, golf:input, golf:profile
 *   server → display: golf:roster, golf:input (with seat + seq)
 *   display→ server : golf:host, golf:state, golf:you, golf:ack, golf:event,
 *                     golf:snapshot, golf:result, golf:seat
 *   server → phones : golf:joined | golf:join-error, golf:state, golf:you,
 *                     golf:ack, golf:event, golf:profile, golf:roster
 */

export const MAX_SEATS = 8;
export const NAME_MAX = 16;
export const ROOM_TTL_MS = 6 * 60 * 60 * 1000;   // an idle room code expires after six hours
export const RECONNECT_GRACE_MS = 90 * 1000;      // a dropped seat is held this long before "departed"
export const EMOTE_COOLDOWN_MS = 2500;

export const EVENTS = {
  join: 'golf:join',
  joined: 'golf:joined',
  joinError: 'golf:join-error',
  reclaim: 'golf:reclaim',
  ready: 'golf:ready',
  input: 'golf:input',
  roster: 'golf:roster',
  host: 'golf:host',
  state: 'golf:state',
  you: 'golf:you',
  ack: 'golf:ack',
  event: 'golf:event',
  snapshot: 'golf:snapshot',
  restore: 'golf:restore',
  result: 'golf:result',
  profile: 'golf:profile',
  seat: 'golf:seat',          // display → server: host marks a seat departed / DNF, or frees it
  leave: 'golf:leave',        // phone leaves on purpose (Clock Out)
  buy: 'golf:buy',
  purchase: 'golf:purchase',
  progress: 'golf:progress',  // display → server: { seat, kind: 'orientation' } progress outside a scored round
};

export const JOIN_ERRORS = {
  'display-only': 'Open the Meeting Room from the shared screen.',
  'room-missing': 'That room code does not exist. Check the code on the big screen.',
  'room-expired': 'That room has closed. Ask the host to open a new Meeting Room.',
  'room-full': 'All eight seats are taken. You can watch the big screen, or wait for a seat.',
  'name-taken': 'This name belongs to an existing seat. Pick another name or reconnect from the original browser.',
  'seat-missing': 'This browser no longer has a seat in this room. Choose a name to join.',
  'bad-name': 'Type a name between 1 and 16 characters.',
  'match-running': 'A round is in progress. You can join the next Follow-Up Meeting.',
  'seat-moved': 'This seat was opened on another device or tab. Reclaim it here if this is the phone you are using.',
};

/* ── names and profile keys ──────────────────────────────────────────────── */

/** Clean a typed display name: NFKC, no control characters, single spaces, bounded. */
// Control, zero-width, bidi and line/paragraph-separator characters never belong in a name.
const UNSAFE_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f]', 'g');

export function cleanName(raw) {
  const s = String(raw ?? '')
    .normalize('NFKC')
    .replace(UNSAFE_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...s].slice(0, NAME_MAX).join('');
}

/** The stable profile key for a name: case- and spacing-insensitive. */
export function profileKey(raw) {
  const name = cleanName(raw);
  if (!name) return null;
  return name.toLocaleLowerCase('en').normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/** HTML-escape anything typed by a player before it reaches markup. */
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ── seats, looks and presets ─────────────────────────────────────────────── */

/** Eight starter seat looks: the New Hire in a distinct colour AND pattern. */
export const SEAT_LOOKS = [
  { color: 0x3a6fd8, accent: 0xd8443a, pattern: 'ruled', label: 'Blue ruled' },
  { color: 0x2f9d6a, accent: 0xf2b533, pattern: 'grid', label: 'Green grid' },
  { color: 0xe0673a, accent: 0x2a2b3d, pattern: 'dots', label: 'Orange dots' },
  { color: 0x8a4fd0, accent: 0xffd23f, pattern: 'stripes', label: 'Purple stripes' },
  { color: 0xd8b51f, accent: 0x3a6fd8, pattern: 'checks', label: 'Yellow checks' },
  { color: 0x1fa8b5, accent: 0xff6a3d, pattern: 'waves', label: 'Teal waves' },
  { color: 0xd83a8a, accent: 0x2f9d6a, pattern: 'stars', label: 'Pink stars' },
  { color: 0x5a5f6a, accent: 0xff6a3d, pattern: 'zigzag', label: 'Graphite zigzag' },
];

/**
 * Presets: every one has identical gameplay. `starter` presets are always
 * owned; the rest unlock through Promotions (shared/golf-promotions.js).
 * `shape` tells the 3D golfer which silhouette parts to build.
 */
export const PRESETS = [
  { id: 'new-hire', name: 'New Hire', blurb: 'Crumpled, keen, tie slightly crooked.', starter: true, shape: { ears: 'none', tie: 'crooked', hat: 'none', tail: 'none' } },
  { id: 'sticky-note-pup', name: 'Sticky-Note Pup', blurb: 'Floppy sticky-note ears. Very good boy.', shape: { ears: 'floppy', tie: 'none', hat: 'none', tail: 'stub' } },
  { id: 'paper-tiger', name: 'Paper Tiger', blurb: 'Fierce on paper. Stripes included.', shape: { ears: 'round', tie: 'none', hat: 'none', tail: 'long', stripes: true } },
  { id: 'executive-fold', name: 'Executive Fold', blurb: 'Corner office posture and a folded top hat.', shape: { ears: 'none', tie: 'straight', hat: 'top', tail: 'none' } },
  { id: 'fox-temp', name: 'Fox Temp', blurb: 'Contract ends Friday. Pointed ears today.', shape: { ears: 'pointed', tie: 'none', hat: 'none', tail: 'brush' } },
  { id: 'rabbit-intern', name: 'Rabbit Intern', blurb: 'Hops between meetings.', shape: { ears: 'tall', tie: 'none', hat: 'none', tail: 'puff' } },
  { id: 'frog-it', name: 'Frog from IT', blurb: 'Have you tried turning it off and on again?', shape: { ears: 'eyes', tie: 'none', hat: 'none', tail: 'none' } },
  { id: 'after-hours-cat', name: 'After Hours Cat', price: 40, blurb: 'Pointed ears and a very straight tie.', shape: { ears: 'pointed', tie: 'straight', hat: 'none', tail: 'long' } },
  { id: 'reception-rabbit', name: 'Reception Rabbit', price: 85, blurb: 'Long ears for calls from the lobby.', shape: { ears: 'tall', tie: 'crooked', hat: 'none', tail: 'puff' } },
  { id: 'crane-ceo', name: 'Crane CEO', blurb: 'Folded a thousand times. Still on schedule.', shape: { ears: 'crest', tie: 'straight', hat: 'none', tail: 'none' } },
];

export const COSMETICS = [
  { id: 'nameplate-new-hire', name: 'New Hire nameplate', kind: 'nameplate' },
  { id: 'badge-elevator', name: 'Elevator badge', kind: 'badge' },
  { id: 'reaction-ding', name: 'Ding reaction', kind: 'emote' },
  { id: 'club-gold-paperclip', name: 'Gold paperclip', kind: 'club' },
  { id: 'stamp-approved', name: '“Approved” stamp', kind: 'emote' },
];

export function presetById(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[0];
}

/* ── clubs (ids shared by the phone picker and the physics) ──────────────── */

export const CLUB_IDS = ['driver', 'iron', 'loft', 'wedge', 'putter'];

/* ── reactions (spectator stickers) ──────────────────────────────────────── */

export const EMOTES = [
  { id: 'approved', text: 'Approved' },
  { id: 'please-advise', text: 'Please Advise' },
  { id: 'yikes', text: 'Filed Under Yikes' },
  { id: 'per-my-last', text: 'Per My Last Email' },
  { id: 'circle-back', text: 'Let’s Circle Back' },
  { id: 'ding', text: 'Ding!', unlock: 'reaction-ding' },
  { id: 'stamp', text: 'APPROVED ✓', unlock: 'stamp-approved' },
];

/* ── match options ────────────────────────────────────────────────────────── */

// Supported round lengths for hosts, phones and saved cards.
export const LENGTHS = [3, 9, 18];
export const ROUND_LENGTH = 9;
export const SHOT_TIMERS = [0, 25, 35, 45];
export const DEFAULT_OPTIONS = { length: ROUND_LENGTH, perks: false, timerSeconds: 0 };

export function cleanOptions(o = {}) {
  const timerSeconds = Number(o.timerSeconds);
  return {
    length: LENGTHS.includes(Number(o.length)) ? Number(o.length) : ROUND_LENGTH,
    perks: o.perks === undefined ? DEFAULT_OPTIONS.perks : Boolean(o.perks),
    timerSeconds: SHOT_TIMERS.includes(timerSeconds) ? timerSeconds : DEFAULT_OPTIONS.timerSeconds,
  };
}

/* ── phone input validation (bounded, typed; anything else is dropped) ──── */

const num = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : null);

/**
 * Returns a clean input or null. `seq` is a per-seat increasing integer the
 * display uses to deduplicate retries; the display acks every seq it sees.
 */
export function cleanInput(msg = {}) {
  const seq = Number.isSafeInteger(msg?.seq) && msg.seq >= 0 ? msg.seq : null;
  if (seq === null) return null;
  const kind = String(msg.kind || '');
  const stamp = {
    matchId: typeof msg.matchId === 'string' && msg.matchId.length <= 64 ? msg.matchId : null,
    turn: Number.isSafeInteger(msg.turn) ? msg.turn : null,
    hole: Number.isSafeInteger(msg.hole) ? msg.hole : null,
  };
  switch (kind) {
    case 'aim': {
      const delta = num(msg.delta, -0.5, 0.5);
      return delta === null ? null : { seq, kind, delta, ...stamp };
    }
    case 'club':
      return CLUB_IDS.includes(msg.club) ? { seq, kind, club: msg.club, ...stamp } : null;
    case 'practice':
    case 'overview':
    case 'grid':
      return { seq, kind, on: Boolean(msg.on), ...stamp };
    case 'arm':
    case 'cancel':
      return { seq, kind, ...stamp };
    case 'pose': {
      const backswing = num(msg.backswing, 0, 1.3);
      return backswing === null ? null : { seq, kind, backswing, ...stamp };
    }
    case 'swing': {
      const power = num(msg.power, 0, 1.3);
      const accuracy = num(msg.accuracy, -1, 1);
      const source = msg.source === 'motion' ? 'motion' : 'touch';
      if (power === null || accuracy === null) return null;
      return { seq, kind, power, accuracy, source, practice: Boolean(msg.practice), ...stamp };
    }
    case 'emote': {
      const e = EMOTES.find((x) => x.id === msg.id);
      return e ? { seq, kind, id: e.id } : null;
    }
    case 'mode':
      return { seq, kind, input: msg.input === 'motion' ? 'motion' : 'touch' };
    case 'skip':
    case 'continue':
      return { seq, kind };
    default:
      return null;
  }
}

/** Display-side de-duplication: accept each seat's seq once, in order. */
export function createSeqGate() {
  const last = new Map();
  return {
    accept(seat, seq) {
      const prev = last.has(seat) ? last.get(seat) : -1;
      if (!(seq > prev)) return false;
      last.set(seat, seq);
      return true;
    },
    reset(seat) { if (seat === undefined) last.clear(); else last.delete(seat); },
  };
}

/** A short random token (hex). Works in Node and browsers. */
export function randomToken(bytes = 16) {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ── message shapes (documentation for every side of the wire) ───────────── */
/**
 * golf:join      phone→server  { room, name, preset, token? }
 * golf:joined    server→phone  { room, seat, token, name, key, preset, look, profile }
 * golf:join-error server→phone { code: keyof JOIN_ERRORS, message, reclaimable?: boolean }
 * golf:reclaim   phone→server  { room, token }            → golf:joined or golf:join-error
 * golf:ready     phone→server  { ready: boolean, preset?, input?: 'motion'|'touch' }
 * golf:leave     phone→server  {}                          (Clock Out: frees the seat)
 * golf:input     phone→server  cleanInput() shape; server adds { seat } and forwards to the display
 *   Units: aim `delta` is radians on the display bearing, positive turns right (+x side).
 *   swing `accuracy` −1..1: positive pushes right, negative pulls left; 0 is on line.
 *   swing `power` 0..1.3: 1.0 is a full swing, above 1 is the optional overhit.
 *
 * golf:roster    server→all    { room, options, running: boolean, seats: [RosterSeat] }
 *   RosterSeat = { seat, name, key, preset, look (index into SEAT_LOOKS), ready, connected, input,
 *                  benched (joined mid-round: plays next match), departedAt?, overdue (past the reconnect grace) }
 *
 * golf:host      display→server { room, options }          (opens/updates the Meeting Room)
 * golf:seat      display→server { seat, action: 'dnf' | 'free' }
 * golf:progress  display→server { seat, kind: 'orientation' }   (server updates the profile, sends golf:profile)
 *
 * golf:state     display→server→phones (broadcast, every change, ~4 Hz max)
 *   { matchId, phase: 'lobby'|'orientation'|'intro'|'aim'|'committed'|'moving'|'holeResult'|'cutscene'|'transition'|'review',
 *     length, holeIndex, holeCount, hole: { number, name, par, floor },
 *     active: seat|null, order: [seat...]  (remaining order this hole, active first),
 *     status: 'Practice'|'Ready to swing'|'Ball in play'|'Holed out'|'Waiting for …'|…,
 *     players: [{ seat, name, preset, look, holeStrokes, penalties, total, relative, done, pickedUp, dnf, connected, place }],
 *     perk: null | { id, name, state: 'available'|'active', owner?, affects, text },
 *     scene: null | { id, line?: { who, text } },
 *     review?: { totals:[{ seat, total, relative, place, tied, dnf }], rows:[{ seat, holes:[{ strokes, penalties, par, pickedUp }] }] } }
 *
 * `look` in golf:state.players and golf:roster is an index into SEAT_LOOKS; golf:joined.look is the SEAT_LOOKS entry itself.
 *
 * golf:you       display→server→one phone (targeted by seat)
 *   { seat, yourTurn, canSwing, practice, club, clubs: [{ id, name, object, role, range }],
 *     suggested, aimDeg, lie, carry, carryNote, overview, grid, holeStrokes, done, pickedUp, dnf, turn, hole,
 *     perk?: text, result?: { text, strokes } }
 *
 * golf:ack       display→server→one phone { seat, seq, ok, reason?, shotId? }
 * golf:event     display→server→phones { id, type, text, who?, seat? }
 *   type: 'callout' (trigger, text) | 'caption' (who, text, seat) | 'scene' (scene, speakers, lines)
 *         | 'bonk' (player, seat = hit golfer, text)
 *         | 'perk-spawn' (perk, text, seat = first chance) | 'perk-claim' (perk, who, seat, text).
 *   Reward unlocks are not events: they arrive in golf:profile.unlocked.
 * golf:snapshot  display→server { room, snapshot }  (server caches the latest for a display refresh)
 * golf:restore   server→display { snapshot }        (sent to a display that re-hosts the same room)
 * golf:result    display→server { matchId, length, completed, players: [ResultPlayer] }
 *   ResultPlayer = { seat, key, name, total, relative, place, tied, dnf, holes: [{ id, par, strokes, penalties, pickedUp }],
 *                    events: { holeInOnes, elevatorFinish, perks: [perkId], bonked } }
 * golf:profile   server→phone  { profile: publicProfile (incl. promotions view + upNext + recent history), unlocked: [promotion ids] }
 *   (see shared/golf-promotions.js and lib/golf-profiles.js)
 */
