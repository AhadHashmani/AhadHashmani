import './roomgate';
import { LiftDetector } from './lift';
import '@fontsource/fredoka/latin-400.css';
import '@fontsource/fredoka/latin-600.css';
import '@fontsource/fredoka/latin-700.css';
import './pad.css';

import { PadLink, type LinkStatus } from './link';
import { SwingDetector, type MotionSample, type SwingEvent } from './swing';
import { BowlDetector, swipeThrow, MIN_SPEED, MAX_SPEED, type BowlSample, type BowlThrow, type SwipePoint } from './bowl';
import { BowlStatsView } from './bowlstats';
import { SwordDetector, swipeStrike, guardLine, type GuardLine, type SwordSample, type SwordStrike } from './sword';
import { qrot, type Vec3 } from './orient';
import { MotionFront, bowlSample, rawMotion, swordSample, swingSample, type Motion, type RawMotion, type RawOrient } from './pipeline';
import { Recorder, captureName } from './capture';
import { PadAudio } from './audio';
import { keepPortrait, toDevice } from './portrait';
// @ts-ignore Shared browser module also used by the two plain JS controllers.
import { pulse, soundToggle, soundOn } from '../../../public/js/phone-feedback.js';
function haptic(strength: number) {
  pulse(strength >= 0.9 ? 'big' : strength >= 0.5 ? 'hit' : strength >= 0.4 ? 'confirm' : 'tap');
}
import type { BowlStats, Handed, LookPrefs, PadButton, PadFx, PadMode, PadMsg, ServerToPad } from '../shared/protocol';
import { HAIRS, HAIR_NAMES, EYES, SKIN_TONES, HAIR_TONES } from '../shared/protocol';
import { hashStr } from '../shared/hash';
import { playerLook } from '../tv/chars/look';
import { avatarSvg } from './avatar';
import { PLAYER_COLORS } from '../shared/protocol';

// ------------------------------------------------------------------ prefs

const store = {
  get(k: string, d = '') {
    try {
      return localStorage.getItem('kaleido.' + k) ?? d;
    } catch {
      return d;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem('kaleido.' + k, v);
    } catch {}
  },
};

function uuid() {
  const c = globalThis.crypto;
  if (c && 'randomUUID' in c) return c.randomUUID();
  return 'p' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// One remote per tab: a reloaded tab keeps its id (and its player slot); a
// second tab on the same phone gets a fresh one.
function choosePid(): string {
  try {
    const mine = sessionStorage.getItem('kaleido.tabpid');
    if (mine) return mine;
  } catch {}
  let id = store.get('pid');
  const lock = Number(store.get('lock.' + id, '0'));
  if (!id || Date.now() - lock < 3500) {
    const fresh = uuid();
    if (!id) store.set('pid', fresh);
    id = fresh;
  }
  try {
    sessionStorage.setItem('kaleido.tabpid', id);
  } catch {}
  return id;
}
const pid = choosePid();
setInterval(() => store.set('lock.' + pid, String(Date.now())), 1000);
store.set('lock.' + pid, String(Date.now()));

function loadLook(): LookPrefs | null {
  try {
    const v = JSON.parse(store.get('look', 'null'));
    return v && typeof v.hair === 'string' && typeof v.skin === 'string' ? v : null;
  } catch {
    return null;
  }
}
const prefs = {
  name: store.get('name', ''),
  handed: (store.get('handed', 'R') as Handed) || 'R',
  sens: Number(store.get('sens', '1')) || 1,
  /** the character you made (null = the one the TV picks for this phone) */
  look: loadLook(),
};

// ------------------------------------------------------------------ dom

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids) el.append(kid);
  return el;
}

keepPortrait();
const app = document.getElementById('app')!;
document.body.classList.add('phone-shell');
const root = h('div', { class: 'pad', 'data-screen': 'join' });
app.append(root);

// icons: a small line icon (`stroke` drawn as a line, `fill` as a solid shape)
const SVG = 'http://www.w3.org/2000/svg';
function icon(stroke: string, fill: string, width = 2.6) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [d, filled] of [
    [stroke, false],
    [fill, true],
  ] as const) {
    if (!d) continue;
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', filled ? 'currentColor' : 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', filled ? '1.6' : String(width));
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.append(p);
  }
  return svg;
}
const ICON = {
  // (settings: three sliders)
  gear: () => icon('M4 7h9M18.5 7h1.5M4 12h3M11.5 12h8.5M4 17h11M19.5 17h.5', 'M16 4.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4zM9 9.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4zM17 14.8a2.2 2.2 0 1 0 0 4.4a2.2 2.2 0 1 0 0-4.4z', 2.3),
  tv: () => icon('M3.5 6.5h17v11h-17zM9 21h6M12 17.5V21', '', 2.2),
  swipe: () => icon('M4 12h16M15 7l5 5-5 5M9 7 4 12l5 5', '', 2.4),
};

// join screen
const nameInput = h('input', {
  class: 'name-input',
  maxlength: '12',
  placeholder: 'Your name',
  autocomplete: 'off',
  autocapitalize: 'words',
  spellcheck: 'false',
  'aria-label': 'Your name',
});
const partyName = new URLSearchParams(location.search).get('partyName');
nameInput.value = partyName || prefs.name;
nameInput.readOnly = Boolean(partyName);
const handL = h('button', { class: 'seg-btn', 'data-h': 'L' }, 'Left hand');
const handR = h('button', { class: 'seg-btn', 'data-h': 'R' }, 'Right hand');
const joinBtn = h('button', { class: 'join-btn' }, h('span', {}, partyName ? 'Ready' : 'Join game'));
const joinNote = h('p', { class: 'join-note' }, 'Your phone will ask to use motion: tap ', h('b', {}, 'Allow'), '.');
// your character: tap to change it
const joinFace = h('button', { class: 'face-btn', 'aria-label': 'Change your character' }, h('i', { class: 'face' }), h('span', {}, 'Edit'));
// opened over https the phone doesn't trust yet (tapped through Safari's warning): how to stop the warnings
const certHelp = h(
  'details',
  { class: 'cert' },
  h('summary', {}, 'Seeing a security warning? Remove it for good'),
  h(
    'ol',
    {},
    h('li', {}, h('a', { href: '/kaleido.mobileconfig' }, 'Download the profile'), ', then tap ', h('b', {}, 'Allow'), '.'),
    h('li', {}, 'Settings → General → VPN & Device Management → KALEIDO Local CA → ', h('b', {}, 'Install'), '.'),
    h('li', {}, 'Settings → General → About → Certificate Trust Settings → turn on ', h('b', {}, 'KALEIDO Local CA'), '.'),
  ),
  h('p', {}, 'It only trusts the game on your own Mac, and makes the remote connect faster.'),
);
certHelp.hidden = location.protocol !== 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const joinScreen = h(
  'section',
  { class: 'join' },
  h('div', { class: 'logo wordmark' }, h('b', {}, 'Paper'), h('em', {}, 'League')),
  h('div', { class: 'tagline' }, 'Your phone is the remote'),
  h('div', { class: 'card' }, joinFace, nameInput, h('div', { class: 'seg' }, handL, handR), joinBtn, joinNote),
  certHelp,
);

// remote screen: who you are, the link to the TV, settings
const badge = h('span', { class: 'badge' }, 'P?');
const nameLabel = h('span', { class: 'who' }, '');
const scoreLine = h('span', { class: 'score' }, '');
const netDot = h('i', { class: 'dot connecting' });
const netMs = h('b', {}, 'Connecting');
const netPill = h('span', { class: 'net connecting', role: 'status' }, netDot, netMs);
const gearBtn = h('button', { class: 'gear', 'aria-label': 'Settings' }, ICON.gear());
const header = h('header', {}, h('div', { class: 'me' }, h('i', { class: 'face mini' }), badge), h('div', { class: 'id' }, nameLabel, scoreLine), netPill, gearBtn);
// lost the TV mid-game: say so over the panel (inputs don't reach it meanwhile)
const netBar = h('div', { class: 'netbar', role: 'alert' }, h('i', { class: 'mini-spin' }), h('span', {}, 'Reconnecting to the TV…'));

function padBtn(b: PadButton, cls: string, label: string | Node) {
  const el = h('button', { class: `pb ${cls}`, 'data-b': b }, label);
  return el;
}

/** a game panel's pause button, up in the corner, away from the thumb (the TV's home = pause) */
function pauseBtn(cls = '') {
  // (the house turns into a pause sign up here: see .stop .house)
  const el = padBtn('home', `small home ${cls}`, h('i', { class: 'house' }));
  el.setAttribute('aria-label', 'Pause');
  return el;
}
/** a game panel's top row: pause · the title and what to do now · (a corner button) */
function panelTop(pause: HTMLElement, title: HTMLElement, hint: HTMLElement, right?: HTMLElement) {
  return h('div', { class: 'stop' }, h('div', { class: 'sbtn' }, pause, h('span', {}, 'PAUSE')), h('div', { class: 'shead' }, title, hint), right ?? h('div', { class: 'sbtn' }));
}

const dpad = h(
  'div',
  { class: 'dpad' },
  padBtn('up', 'd-up', h('i', { class: 'tri up' })),
  padBtn('left', 'd-left', h('i', { class: 'tri left' })),
  h('div', { class: 'd-mid' }),
  padBtn('right', 'd-right', h('i', { class: 'tri right' })),
  padBtn('down', 'd-down', h('i', { class: 'tri down' })),
);
const aBtn = padBtn('a', 'a-btn', 'A');
const bBtn = padBtn('b', 'b-btn', 'B');
// the TV's screen (main menu, paused, results…) and what the pad does there
const menuTitle = h('div', { class: 'ptitle' }, '');
const menuHint = h('div', { class: 'phint' }, '');
const menuPanel = h('div', { class: 'panel menu' }, h('div', { class: 'mhead' }, menuTitle, menuHint), dpad, aBtn, bBtn);

const gaugeRing = h('div', { class: 'ring' });
const gaugeLive = h('div', { class: 'live' });
const gaugeText = h('div', { class: 'gtext' }, h('b', {}, 'SWING'), h('span', {}, ''));
// a smash chance: the pad goes red and gold and shouts
const smashBadge = h('div', { class: 'smash-badge' }, h('b', {}, 'SMASH!'), h('span', {}, 'swing hard!'));
const shotLine = h('div', { class: 'shotline' }, '');
const tvLine = h('div', { class: 'tvline' }, '');
const playTitle = h('div', { class: 'ptitle' }, '');
const playHint = h('div', { class: 'phint' }, 'Swing like a racket');
const swipeZone = h('div', { class: 'swipe-zone' }, ICON.swipe(), h('b', {}, 'SWIPE TO SWING'), h('span', {}, 'no motion sensor: swipe across here'));

// ---- the item in your hand, drawn as the phone is held right now (see heldMatrix)
type HeldKind = 'racket' | 'bat' | 'sword' | 'bow';
function svgPaths(viewBox: string, parts: [string, string, string, number][]) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('aria-hidden', 'true');
  for (const [d, fill, stroke, w] of parts) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', fill);
    p.setAttribute('stroke', stroke);
    p.setAttribute('stroke-width', String(w));
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.append(p);
  }
  return svg;
}
/** Each item points up the phone's top (-y here), its grip at the bottom where the hand is. */
function heldSvg(kind: HeldKind) {
  const ink = '#1d1c2b';
  if (kind === 'racket') {
    let strings = '';
    for (let x = -24; x <= 24; x += 8) strings += `M${x} ${-96 + Math.abs(x) * 0.9}V${-28 - Math.abs(x) * 0.9}`;
    for (let y = -88; y <= -36; y += 8) strings += `M-30 ${y}H30`;
    return svgPaths('-50 -110 100 220', [
      ['M0 -100C24 -100 36 -82 36 -62C36 -40 22 -24 0 -24C-22 -24 -36 -40 -36 -62C-36 -82 -24 -100 0 -100z', 'rgba(255,255,255,.18)', 'var(--pc, #8a7dff)', 7],
      [strings, 'none', 'rgba(255,255,255,.55)', 1.3],
      ['M-10 -26L-4 14H4L10 -26', 'none', 'var(--pc, #8a7dff)', 6],
      ['M-5 14H5V96a5 5 0 0 1-10 0z', '#f4ecdb', ink, 2.5],
      ['M-5 30H5M-5 46H5M-5 62H5M-5 78H5', 'none', 'rgba(29,28,43,.35)', 1.5],
    ]);
  }
  if (kind === 'bat') {
    return svgPaths('-50 -110 100 220', [
      ['M-11 -104C-11 -110 11 -110 11 -104L7 40H-7z', '#e7c08b', ink, 3],
      ['M-7 40H7L5 92H-5z', '#d8b07a', ink, 3],
      ['M-9 92H9a3 3 0 0 1 0 6H-9a3 3 0 0 1 0-6z', '#b98a52', ink, 2.5],
      ['M-4 -96L-2 30', 'none', 'rgba(255,255,255,.5)', 2.5],
    ]);
  }
  if (kind === 'sword') {
    return svgPaths('-50 -110 100 220', [
      ['M0 -106L8 -92V40H-8V-92z', '#f2f5fa', ink, 2.5],
      ['M0 -92V36', 'none', 'rgba(29,28,43,.22)', 2],
      ['M-26 40H26a5 5 0 0 1 0 10H-26a5 5 0 0 1 0-10z', 'var(--pc, #8a7dff)', ink, 2.5],
      ['M-6 50H6V90H-6z', '#5a4a3a', ink, 2.5],
      ['M0 90a8 8 0 1 1 0 16a8 8 0 1 1 0-16z', 'var(--pc, #8a7dff)', ink, 2.5],
    ]);
  }
  return svgPaths('-50 -110 100 220', [
    ['M-20 -100C26 -70 26 70 -20 100', 'none', '#b98a52', 8],
    ['M-20 -100L-20 100', 'none', 'rgba(255,255,255,.8)', 1.6],
    ['M-20 -8h12v16h-12z', '#5a4a3a', ink, 2],
  ]);
}
function heldEl(kind: HeldKind) {
  const inner = h('i', { class: 'held-item' }, heldSvg(kind));
  return { wrap: h('div', { class: `held ${kind}` }, inner, h('i', { class: 'held-shadow' })), inner };
}
const heldRacket = heldEl('racket');
const heldBat = heldEl('bat');
// tap buttons: a stroke without the motion (or to try the game first)
const bhBtn = h('button', { class: 'hit-btn bh' }, h('b', {}, 'BACKHAND'), h('span', {}, 'tap'));
const fhBtn = h('button', { class: 'hit-btn fh' }, h('b', {}, 'FOREHAND'), h('span', {}, 'tap'));
// the character's ability (arcade tennis): fills as it charges, glows when ready, one tap fires it
const abilFill = h('i', { class: 'abil-fill' });
const abilName = h('b', {}, 'ABILITY');
const abilSub = h('span', {}, 'charging');
const abilBtn = h('button', { class: 'abil-btn' }, abilFill, abilName, abilSub);
abilBtn.hidden = true;
const hitRow = h('div', { class: 'hit-row' }, bhBtn, abilBtn, fhBtn);
const playPanel = h(
  'div',
  { class: 'panel play' },
  panelTop(pauseBtn(), playTitle, playHint),
  h('div', { class: 'sstage' }, tvLine, heldRacket.wrap, heldBat.wrap, h('div', { class: 'gauge' }, gaugeLive, gaugeRing, gaugeText, smashBadge), shotLine),
  hitRow,
  swipeZone,
);

const tossBtn = h('button', { class: 'toss' }, h('i', { class: 'toss-ball' }), h('b', {}, 'LIFT TO TOSS'), h('span', {}, 'raise the phone (or tap here), then swing'));
const serveTitle = h('div', { class: 'ptitle' }, 'Your serve!');
const serveHint = h('div', { class: 'phint' }, '');
const servePanel = h('div', { class: 'panel serve' }, panelTop(pauseBtn(), serveTitle, serveHint), tossBtn);

const skipBtn = h('button', { class: 'toss skip' }, h('b', {}, 'SKIP'), h('span', {}, 'replay'));
const skipPanel = h('div', { class: 'panel skip' }, panelTop(pauseBtn(), h('div', { class: 'ptitle' }, 'Replay'), h('div', { class: 'phint' }, 'Tap to skip it')), skipBtn);

const waitTitle = h('div', { class: 'wtitle' }, 'Connecting…');
const waitHint = h('div', { class: 'whint' }, '');
const waitPanel = h('div', { class: 'panel wait' }, h('div', { class: 'wicon' }, h('div', { class: 'spinner' }), h('i', { class: 'tvglyph' }, ICON.tv())), waitTitle, waitHint);
// bowling: while someone else bowls, the game's stats fill the waiting screen
const bowlStatsView = new BowlStatsView();
waitPanel.append(bowlStatsView.el);
let bowlStats: BowlStats | null = null;
function showBowlStats() {
  const on = !!bowlStats && (mode === 'wait' || mode === 'watch');
  waitPanel.classList.toggle('stats', on);
  if (on) bowlStatsView.show(bowlStats!);
}

// bowling: the phone is the ball. Hold the big grip pad (the ball is in your
// hand), swing back and forward, let go at the bottom. Move (◀ ▶) and aim
// (↖ ↗) sit low in the corners, well away from where the thumb rests.
/** move/aim buttons repeat while held */
function bowlBtn(b: PadButton, label: string, glyph: SVGSVGElement) {
  return h('button', { class: 'pb step', 'data-b': b, 'data-rep': '', 'aria-label': label }, glyph);
}
/** one control: ◀ label ▶ in a single pill */
function stepper(label: string, left: HTMLElement, right: HTMLElement) {
  return h('div', { class: 'stepper' }, left, h('span', {}, label), right);
}
const bowlTitle = h('div', { class: 'ptitle' }, '');
const bowlHint = h('div', { class: 'phint' }, '');
const bowlTv = h('div', { class: 'tvline' }, '');
const gripBig = h('b', {}, 'HOLD');
const gripSub = h('span', {}, 'swing & let go');
const gripBall = h(
  'div',
  { class: 'grip', role: 'button', 'aria-label': 'Hold to pick up the ball, swing, and let go to bowl' },
  h('i', { class: 'holes' }, h('i'), h('i'), h('i')),
  gripBig,
  gripSub,
);
const gripWrap = h('div', { class: 'grip-wrap' }, h('div', { class: 'grip-meter' }), gripBall);
const bowlShot = h('div', { class: 'shotline' }, '');
let curveAssist = 0;
const curveButtons = [1, 0, -1].map((direction, i) =>
  h('button', { type: 'button', 'aria-pressed': String(direction === 0) }, ['↶ Left', 'Natural', 'Right ↷'][i]));
curveButtons.forEach((button, i) => button.addEventListener('click', () => {
  curveAssist = 1 - i;
  curveButtons.forEach((item, j) => item.setAttribute('aria-pressed', String(i === j)));
}));
// pause: up in a corner, where a thumb sliding off the grip mid-throw can't reach
const bowlHome = pauseBtn('bhome');
bowlHome.dataset.lock = '';
const bowlPanel = h(
  'div',
  { class: 'panel bowl' },
  panelTop(bowlHome, bowlTitle, bowlHint),
  h('div', { class: 'sstage' }, bowlTv, gripWrap, bowlShot),
  h('div', { class: 'bowl-curve', role: 'group', 'aria-label': 'Bowling curve assist' }, ...curveButtons),
  h(
    'div',
    { class: 'bowl-row' },
    stepper('Move', bowlBtn('left', 'Step left', icon('', 'M15.5 5.5 7.5 12l8 6.5z')), bowlBtn('right', 'Step right', icon('', 'M8.5 5.5 16.5 12l-8 6.5z'))),
    stepper('Aim', bowlBtn('minus', 'Aim left', icon('M16.5 16.5 9 9', 'M6.5 6.5h7.5l-7.5 7.5z')), bowlBtn('plus', 'Aim right', icon('M7.5 16.5 15 9', 'M17.5 6.5H10l7.5 7.5z'))),
  ),
);

// sword duel: the phone is the sword. Swing to slash, push it at the screen
// to thrust, hold the big GUARD pad with your thumb to block — a guard stops
// a slash when the blade lies across it, so the pad shows how the blade lies
// right now. Pause and re-center sit up in the corners, out of the thumb's
// way. Without motion sensors: swipe to slash, tap to thrust, and a toggle
// sets the guard's angle.
/** a sword pointing up (turned to show how the blade lies across your view) */
function swordGlyph() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '-32 -32 64 64');
  svg.setAttribute('aria-hidden', 'true');
  for (const [d, fill] of [
    ['M0 -30 3.6 -23V8h-7.2v-31z', '#fff'],
    ['M0 -22V5', ''],
    ['M-12 8h24a2.5 2.5 0 0 1 0 5h-24a2.5 2.5 0 0 1 0-5z', 'rgba(29,28,43,.78)'],
    ['M-2.7 13h5.4v12h-5.4z', 'rgba(29,28,43,.62)'],
    ['M0 24.5a3.4 3.4 0 1 1 0 6.8a3.4 3.4 0 1 1 0-6.8z', 'rgba(29,28,43,.78)'],
  ]) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    if (fill) p.setAttribute('fill', fill);
    else {
      // the fuller down the middle of the blade
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'rgba(29,28,43,.16)');
      p.setAttribute('stroke-width', '1.6');
    }
    svg.append(p);
  }
  return svg;
}
const swordTitle = h('div', { class: 'ptitle' }, '');
const swordHint = h('div', { class: 'phint' }, '');
const swordTv = h('div', { class: 'tvline' }, '');
const bladeEl = h('i', { class: 'blade' }, swordGlyph());
const guardBig = h('b', {}, 'GUARD');
const guardSub = h('span', {}, '');
const guardPad = h('div', { class: 'guard', role: 'button', 'aria-label': 'Hold to guard' }, bladeEl, guardBig, guardSub);
const guardWrap = h('div', { class: 'guard-wrap' }, h('div', { class: 'guard-meter' }), guardPad);
const swordShot = h('div', { class: 'shotline' }, '');
const swordHome = padBtn('home', 'small home', h('i', { class: 'house' }));
swordHome.dataset.lock = '';
swordHome.setAttribute('aria-label', 'Pause');
// "point the phone at the TV and tap": which way the screen is
const swordRecenter = h(
  'button',
  { class: 'small', 'aria-label': 'Re-center: point the phone at the TV and tap' },
  icon('M12 3.5v3.2M12 17.3v3.2M3.5 12h3.2M17.3 12h3.2M12 6.6a5.4 5.4 0 1 0 0 10.8a5.4 5.4 0 1 0 0-10.8', 'M12 10.3a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4'),
);
// no motion sensor: the swipe pad and the guard's angle
const slashZone = h('div', { class: 'slash-zone' }, h('b', {}, 'SWIPE TO SLASH'), h('span', {}, 'tap to thrust'));
const guardVert = h('button', { class: 'gseg-btn', 'data-g': 'vertical' }, h('i', { class: 'gl v' }), 'Vertical');
const guardHorz = h('button', { class: 'gseg-btn', 'data-g': 'horizontal' }, h('i', { class: 'gl h' }), 'Horizontal');
const swordPanel = h(
  'div',
  { class: 'panel sword' },
  h(
    'div',
    { class: 'stop' },
    h('div', { class: 'sbtn' }, swordHome, h('span', {}, 'PAUSE')),
    h('div', { class: 'shead' }, swordTitle, swordHint),
    h('div', { class: 'sbtn recenter-wrap' }, swordRecenter, h('span', {}, 'RE-CENTER')),
  ),
  // the TV's verdict, the guard and your last blow stay together in the middle
  h('div', { class: 'sstage' }, swordTv, slashZone, guardWrap, swordShot),
  h('div', { class: 'gseg' }, guardVert, guardHorz),
);

// archery: point the phone at the target, hold DRAW to pull the string, let go
// to shoot. The TV aims from how the phone turns while you draw, so it never
// drifts; without motion sensors, drag on the pad to aim.
function bowGlyph() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('aria-hidden', 'true');
  for (const [d, stroke, w] of [
    ['M20 6C40 14 40 50 20 58', '#fff', 5],
    ['M20 6L20 58', 'rgba(255,255,255,.75)', 1.6],
    ['M8 32H56', 'rgba(29,28,43,.8)', 3],
    ['M56 32l-7-5v10z', 'rgba(29,28,43,.8)', 1],
    ['M8 32l-4-4M8 32l-4 4', 'rgba(29,28,43,.8)', 2.4],
  ] as const) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', d.endsWith('z') ? stroke : 'none');
    p.setAttribute('stroke', stroke);
    p.setAttribute('stroke-width', String(w));
    p.setAttribute('stroke-linecap', 'round');
    svg.append(p);
  }
  return svg;
}
const bowTitle = h('div', { class: 'ptitle' }, '');
const bowHint = h('div', { class: 'phint' }, '');
const bowTv = h('div', { class: 'tvline' }, '');
const drawBig = h('b', {}, 'DRAW');
const drawSub = h('span', {}, 'hold · aim · let go');
const drawPad = h('div', { class: 'guard draw', role: 'button', 'aria-label': 'Hold to draw the bow, point at the target, let go to shoot' }, h('i', { class: 'blade bowglyph' }, bowGlyph()), drawBig, drawSub);
const drawWrap = h('div', { class: 'guard-wrap' }, h('div', { class: 'guard-meter' }), drawPad);
const bowShot = h('div', { class: 'shotline' }, '');
const bowHome = pauseBtn();
bowHome.dataset.lock = '';
const bowPanel = h(
  'div',
  { class: 'panel bow' },
  panelTop(bowHome, bowTitle, bowHint),
  h('div', { class: 'sstage' }, bowTv, drawWrap, bowShot),
);

// the first-time demo: the TV acts the game out with your own character while this panel acts it out with a phone.
// What you've seen is remembered here (kaleido.demo.tennis: '1' = all of it, else 'serve' and / or 'rally') and told
// to the TV in hello / prefs, so it plays once per phone, whichever TV it joins.
const DEMO_KEY = 'demo.tennis';
function demoSeen(): string[] {
  const v = store.get(DEMO_KEY);
  if (v === '1') return ['tennis'];
  const parts = v.split(',').filter((x) => x === 'serve' || x === 'rally');
  return parts.length === 2 ? ['tennis'] : parts.map((x) => 'tennis:' + x);
}
function demoMark(part: 'serve' | 'rally' | 'all') {
  if (part === 'all') return store.set(DEMO_KEY, '1');
  const have = store.get(DEMO_KEY);
  if (have === '1') return;
  const parts = new Set(have.split(',').filter(Boolean));
  parts.add(part);
  store.set(DEMO_KEY, parts.size >= 2 ? '1' : [...parts].join(','));
}
/** the demo is showing / what it showed last (to know on leaving it whether it ran to its end), and whether this phone skipped it */
let demoStep = '';
let demoSkipped = false;
const demoTitle = h('div', { class: 'ptitle' }, 'Quick demo');
const demoHint = h('div', { class: 'phint' }, 'watch the big screen');
const demoCap = h('div', { class: 'dcap' }, '');
// the glyph: a phone that acts out the step (its CSS animation is chosen by the panel's data-step)
const demoPhone = h('div', { class: 'dphone' }, h('i', { class: 'dscreen' }), h('i', { class: 'dnotch' }));
const demoRing = h('i', { class: 'dring' });
const demoStage = h('div', { class: 'dstage' }, demoRing, h('div', { class: 'darm' }, demoPhone), h('i', { class: 'dwhoosh' }));
const demoSkip = h('button', { class: 'toss skip dskip' }, h('b', {}, 'A'), h('span', {}, '— skip'));
const demoPanel = h('div', { class: 'panel demo' }, panelTop(pauseBtn(), demoTitle, demoHint), h('div', { class: 'sstage' }, demoStage, demoCap), demoSkip);

// A faint how-to-play guide at the bottom of each game panel: the steps, greyed out so it
// never competes with the controls. Each panel shows its own; bat shares the tennis panel.
const HOWTO: Partial<Record<PadMode, [string, string][]>> = {
  serve: [['↑', 'Raise the phone up to toss the ball'], ['↻', 'Swing to hit the serve']],
  play: [['↻', 'Swing like a racket to hit'], ['⇆', 'Forehand on your side, backhand across'], ['☝', 'Or tap a button below']],
  bat: [['⏱', 'Watch the pitch come in'], ['↻', 'Swing as it reaches the plate'], ['☝', 'Or tap SWING']],
  bowl: [['✊', 'Hold the ball pad'], ['↺', 'Swing back, then forward'], ['✋', 'Let go at the bottom to bowl']],
  sword: [['↻', 'Swing to slash'], ['→', 'Push toward the TV to thrust'], ['✊', 'Hold GUARD to block']],
  bow: [['✊', 'Hold DRAW to pull the string'], ['◎', 'Point the phone at the target'], ['✋', 'Let go to shoot']],
};
const howtoEls = new Map<PadMode, HTMLElement>();
function howto(m: PadMode) {
  const steps = HOWTO[m] ?? [];
  const el = h('ol', { class: 'howto', 'aria-label': 'How to play' }, ...steps.map(([icon, text]) => h('li', {}, h('i', {}, icon), h('span', {}, text))));
  howtoEls.set(m, el);
  return el;
}
servePanel.append(howto('serve'));
bowlPanel.append(howto('bowl'));
swordPanel.append(howto('sword'));
bowPanel.append(howto('bow'));
const playHowto = howto('play');
const batHowto = howto('bat');
playPanel.append(playHowto, batHowto);

const panels: Record<PadMode, HTMLElement> = {
  menu: menuPanel,
  play: playPanel,
  serve: servePanel,
  wait: waitPanel,
  watch: waitPanel,
  skip: skipPanel,
  bowl: bowlPanel,
  sword: swordPanel,
  bow: bowPanel,
  bat: playPanel,
  demo: demoPanel,
};

const flash = h('div', { class: 'flash' });
const toast = h('div', { class: 'toast' });
const shell = h('div', { class: 'shell' }, menuPanel, playPanel, servePanel, waitPanel, skipPanel, demoPanel, bowlPanel, swordPanel, bowPanel, netBar);
const needsMotionTap = () => typeof (window.DeviceMotionEvent as { requestPermission?: unknown } | undefined)?.requestPermission === 'function';
const motionRetry = h('button', { class: 'motion-retry' }, 'Enable motion');
motionRetry.hidden = true;
const gyroRate = h('span', { class: 'gyro-rate' }, 'Motion on');
const quickCenter = h('button', {}, 'Center');
const useTouch = h('button', {}, 'Use touch');
const gyroStrip = h('div', { class: 'gyro-strip' }, gyroRate, quickCenter, useTouch);
gyroStrip.hidden = true;
const remoteScreen = h(
  'section',
  { class: 'remote' },
  header,
  motionRetry,
  gyroStrip,
  shell,
  flash,
  toast,
);

// settings sheet
const sensBtns = ([
  ['Big swings', '0.75'],
  ['Normal', '1'],
  ['Light swings', '1.35'],
] as const).map(([label, v]) => h('button', { class: 'seg-btn', 'data-s': v }, label));
const setName = h('input', { class: 'name-input', maxlength: '12', autocomplete: 'off', 'aria-label': 'Your name', placeholder: 'Your name' });
const setL = h('button', { class: 'seg-btn', 'data-h': 'L' }, 'Left hand');
const setR = h('button', { class: 'seg-btn', 'data-h': 'R' }, 'Right hand');
const sheetClose = h('button', { class: 'join-btn small' }, h('span', {}, 'Done'));
const motionState = h('span', { class: 'chip' }, '');
const linkState = h('span', { class: 'chip' }, '');
// the character editor: a face that shows every change, and the pieces
const faceBig = h('i', { class: 'face big' });
const cycleRow = (label: string) => {
  const v = h('b', {});
  const prev = h('button', { class: 'cyc', 'aria-label': `Previous ${label}` }, '◀');
  const next = h('button', { class: 'cyc', 'aria-label': `Next ${label}` }, '▶');
  return { row: h('div', { class: 'look-row' }, h('span', { class: 'label' }, label), h('div', { class: 'cycle' }, prev, v, next)), v, prev, next };
};
const swatchRow = (label: string, colors: readonly string[], key: 'hairColor' | 'skin') => {
  const btns = colors.map((c) => h('button', { class: 'sw', style: `--c:${c}`, 'data-c': c, 'aria-label': `${label} ${c}` }));
  for (const b of btns) b.addEventListener('click', () => editLook({ [key]: b.dataset.c! }));
  return { row: h('div', { class: 'look-row' }, h('span', { class: 'label' }, label), h('div', { class: 'swatches' }, ...btns)), btns };
};
const hairRow = cycleRow('Hair');
const hairColRow = swatchRow('Hair colour', HAIR_TONES, 'hairColor');
const skinRow = swatchRow('Skin', SKIN_TONES, 'skin');
const eyesRow = cycleRow('Eyes');
const surprise = h('button', { class: 'seg-btn surprise' }, 'Surprise me');
const EYE_NAMES: Record<string, string> = { oval: 'Round', dot: 'Dots', tall: 'Tall', wide: 'Wide', sleepy: 'Sleepy' };
const lookCard = h('div', { class: 'look' }, faceBig, h('div', { class: 'look-rows' }, hairRow.row, hairColRow.row, skinRow.row, eyesRow.row, surprise));
const recenterBtn = h('button', { class: 'join-btn small recenter' }, h('span', {}, 'Recenter aim'));
const practiceBtn = h('button', { class: 'join-btn small recenter' }, h('span', {}, 'Practice swings again'));
const recenterNote = h('p', { class: 'join-note' }, 'Point the top of your phone at the screen, then tap.');
const sheet = h(
  'section',
  { class: 'sheet' },
  h(
    'div',
    { class: 'sheet-card' },
    h('i', { class: 'grabber' }),
    h('h2', {}, 'Remote settings'),
    h('div', { class: 'chips' }, motionState, linkState),
    h('div', { class: 'label' }, 'Name'),
    setName,
    h('div', { class: 'seg' }, setL, setR),
    h('div', { class: 'label' }, 'Your character'),
    lookCard,
    h('div', { class: 'label' }, 'Swing sensitivity'),
    h('div', { class: 'seg three' }, ...sensBtns),
    recenterBtn,
    recenterNote,
    practiceBtn,
    sheetClose,
  ),
);

// first-time practice: tunes the remote to this hand before the first game
const trainStep = h('div', { class: 'tstep' }, '');
const trainTitle = h('div', { class: 'ptitle' }, '');
const trainHint = h('div', { class: 'phint' }, '');
const trainHeld = heldEl('racket');
const trainDots = h('div', { class: 'tdots' });
const trainGo = h('button', { class: 'join-btn' }, h('span', {}, 'Ready'));
const trainSkip = h('button', { class: 'tskip' }, 'Skip practice');
const trainPanel = h('section', { class: 'train', role: 'dialog', 'aria-label': 'Practice swings' }, trainStep, trainTitle, trainHint, trainHeld.wrap, trainDots, trainGo, trainSkip);
trainPanel.hidden = true;

root.append(joinScreen, remoteScreen, sheet, trainPanel);
// a text field's keyboard scrolls the whole remote up to it: once it's gone, put the remote back
root.addEventListener('focusout', () => requestAnimationFrame(() => (root.scrollTop = 0)));

// ------------------------------------------------------------------ state

const playerAudio = new PadAudio();
let contactAudio: AudioContext | undefined;
function contactFeedback(label: string, speed: number, offset: number) {
  tvLine.textContent = label;
  showToast(label, 900);
  haptic(label === 'CLEAN' ? 1 : label === 'FRAME' ? 0.3 : 0.5);
  if (label === 'FRAME') window.setTimeout(() => haptic(0.3), 85);
  const ctx = contactAudio;
  if (!soundOn() || !ctx) return;
  const tone = ctx.createOscillator(), gain = ctx.createGain();
  const t = ctx.currentTime;
  tone.frequency.value = 240 + 220 * speed - 150 * offset;
  gain.gain.setValueAtTime((0.05 + 0.12 * speed) * (1 - 0.6 * offset), t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  tone.connect(gain).connect(ctx.destination);
  tone.start(t);
  tone.stop(t + 0.1);
}
soundToggle(header, () => {
  playerAudio.unlock();
  if (window.AudioContext) (contactAudio ??= new AudioContext()).resume();
});
const audio = new Proxy(playerAudio, {
  get(target, key) {
    const value = Reflect.get(target, key);
    if (typeof value !== 'function') return value;
    return soundOn() ? value.bind(target) : () => {};
  },
});
const detector = new SwingDetector();
detector.sensitivity = prefs.sens;
detector.handed = prefs.handed === 'L' ? -1 : 1;
// iOS reports accelerometer & gravity with the opposite sign to the W3C spec
detector.upSign = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? -1 : 1;
// the sensors: gyro axes found from the OS's own orientation, fused orientation (pipeline.ts)
const front = new MotionFront();
// (remembered from last time, so the first swings are read right; it's checked again as you play)
front.axes.load(store.get('gyroAxes'));
front.axes.onSure = (saved) => store.set('gyroAxes', saved);
const orient = front.orient;
const bowl = new BowlDetector();
bowl.sensitivity = prefs.sens;
const sword = new SwordDetector();
sword.sensitivity = prefs.sens;
sword.upSign = detector.upSign;
const link = new PadLink(pid, () => prefs.name || 'Player');
// ?rec (or ?rec=<name>): record the raw motion, the buttons and what the TV said while playing, to
// captures/<name>-<date>.jsonl on the server (capture.ts; replay with scripts/tools/replay-capture.ts)
const recParam = new URLSearchParams(location.search).get('rec');
const rec = recParam !== null ? new Recorder(captureName(recParam || 'play'), { page: 'controller' }) : null;
if (rec) {
  // (a functional marker, not part of the design: recording is on)
  const badge = document.createElement('div');
  badge.textContent = '● REC';
  badge.setAttribute('style', 'position:fixed;top:max(6px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:99;font:700 11px system-ui;color:#ff6b7a;pointer-events:none');
  document.body.append(badge);
  addEventListener('pagehide', () => rec.stop());
}
let slot = -1;
let mode: PadMode = 'wait';
let motionOK = false;
let firstMotion: (() => void) | undefined;
let motionTimeout = 0;
let lastGyroAt = 0;
let motionRate = 0;
let lastRatePaint = 0;
let seq = 0;
let joined = false;
/** which game the TV's fx lines are about (they can arrive while on 'watch') */
const initialSport = new URLSearchParams(location.search).get('sport');
let sport: 'tennis' | 'bowl' | 'duel' | 'archery' | 'baseball' =
  initialSport === 'bowling' ? 'bowl' :
  initialSport === 'duel' || initialSport === 'archery' || initialSport === 'baseball' ? initialSport : 'tennis';
/** bowling: the pointer holding the grip (the ball is in the hand), or null */
let gripId: number | null = null;
/** sword: the guard pad is held (by these pointers) */
let guarding = false;
const guardPtrs = new Set<number>();
/** sword without motion sensors: the guard's angle, from the toggle */
let touchGuard: 'vertical' | 'horizontal' = store.get('guard') === 'horizontal' ? 'horizontal' : 'vertical';
/** the locked buttons (bowling's move/aim, pause) ignore presses until then:
 *  a thumb sliding off the grip or the guard, a hand flailing after a blow */
let lockUntil = 0;

let myColor = '#8a7dff';
function setColor(c: string) {
  myColor = c;
  root.style.setProperty('--pc', c);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', c);
  drawFaces();
}

/** Your character as the TV will build it: the look you made, or this phone's default. */
function faceLook() {
  const d = playerLook(myColor, hashStr(pid));
  const L = prefs.look;
  return { skin: L?.skin ?? d.skin, hair: L?.hair ?? d.hair, hairColor: L?.hairColor ?? d.hairColor, eyes: L?.eyes ?? d.eyes, shirt: myColor };
}

function drawFaces() {
  const f = faceLook();
  for (const el of document.querySelectorAll('.face')) el.replaceChildren(avatarSvg(f));
  hairRow.v.textContent = HAIR_NAMES[f.hair] ?? f.hair;
  eyesRow.v.textContent = EYE_NAMES[f.eyes] ?? f.eyes;
  for (const b of hairColRow.btns) b.classList.toggle('on', b.dataset.c === f.hairColor);
  for (const b of skinRow.btns) b.classList.toggle('on', b.dataset.c === f.skin);
}

/** Change a piece of your character: saved on the phone and sent to the TV (it shows from the next game). */
function editLook(change: Partial<LookPrefs>) {
  const f = faceLook();
  prefs.look = { hair: f.hair, hairColor: f.hairColor, skin: f.skin, eyes: f.eyes, ...change };
  store.set('look', JSON.stringify(prefs.look));
  drawFaces();
  sendPrefs();
  audio.tick();
}

const cycle = (list: readonly string[], cur: string, d: number) => list[(Math.max(0, list.indexOf(cur)) + d + list.length) % list.length];
hairRow.prev.addEventListener('click', () => editLook({ hair: cycle(HAIRS, faceLook().hair, -1) }));
hairRow.next.addEventListener('click', () => editLook({ hair: cycle(HAIRS, faceLook().hair, 1) }));
eyesRow.prev.addEventListener('click', () => editLook({ eyes: cycle(EYES, faceLook().eyes, -1) }));
eyesRow.next.addEventListener('click', () => editLook({ eyes: cycle(EYES, faceLook().eyes, 1) }));
surprise.addEventListener('click', () => {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
  editLook({ hair: pick(HAIRS.filter((x) => x !== 'none')), hairColor: pick(HAIR_TONES), skin: pick(SKIN_TONES), eyes: pick(EYES) });
});
setColor('#8a7dff');

function syncHandButtons() {
  for (const b of [handL, handR, setL, setR]) b.classList.toggle('on', b.dataset.h === prefs.handed);
  for (const b of sensBtns) b.classList.toggle('on', Number(b.dataset.s) === prefs.sens);
}
syncHandButtons();

for (const b of [handL, handR, setL, setR]) {
  b.addEventListener('click', () => {
    prefs.handed = b.dataset.h as Handed;
    detector.handed = prefs.handed === 'L' ? -1 : 1;
    store.set('handed', prefs.handed);
    syncHandButtons();
    showGuardAngle();
    audio.tick();
    sendPrefs();
  });
}
for (const b of sensBtns) {
  b.addEventListener('click', () => {
    prefs.sens = Number(b.dataset.s);
    detector.sensitivity = prefs.sens;
    bowl.sensitivity = prefs.sens;
    sword.sensitivity = prefs.sens;
    store.set('sens', String(prefs.sens));
    syncHandButtons();
    audio.tick();
  });
}

function sendPrefs() {
  if (joined) link.send({ type: 'prefs', name: prefs.name || 'Player', handed: prefs.handed, ...(prefs.look ? { look: prefs.look } : {}), demo: demoSeen() });
}

/**
 * Play an element's one-shot "pop" again. Taking the class off and putting it back needs a forced
 * layout between (`void el.offsetWidth`), which holds the main thread — and with it the motion
 * events — for a moment, right when a swing is being read out. Flipping between two class names that
 * run the same animation under different names restarts it with no layout at all.
 */
function popAgain(el: HTMLElement) {
  const was = el.classList.contains('pop');
  el.classList.toggle('pop', !was);
  el.classList.toggle('pop2', was);
}

let toastTimer = 0;
function showToast(text: string, ms = 1400) {
  toast.textContent = text;
  toast.classList.remove('show');
  void toast.offsetWidth;
  toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), ms);
}

/** a white flash in the player's colour; 'red' when you're hit, 'steel' when your guard holds, 'gold' for a smash */
function doFlash(strong = false, tint: '' | 'red' | 'steel' | 'gold' = '') {
  flash.classList.remove('go', 'strong', 'red', 'steel', 'gold');
  shell.classList.remove('rumble', 'big');
  void flash.offsetWidth;
  flash.classList.add('go');
  // the remote kicks in the hand (as a rumble would), harder for the big ones
  shell.classList.add('rumble');
  if (strong) {
    flash.classList.add('strong');
    shell.classList.add('big');
  }
  if (tint) flash.classList.add(tint);
  haptic(strong ? 1 : 0.5);
}

/** the bowling / bow panel is showing but not taking input (your ball is rolling, your arrow flying) */
let locked = false;

let modeSig = '';
/** long headings ("At bat · pitch 3 of 10") a size down, so they stay on one line */
function fitTitles() {
  for (const el of root.querySelectorAll<HTMLElement>('.panel .ptitle')) {
    const n = (el.textContent ?? '').length;
    el.classList.toggle('long', n > 14 && n <= 19);
    el.classList.toggle('xlong', n > 19);
  }
}
let smashTimer = 0;
/** the smash chance state on the tennis panel: on (red/gold, pulsing), 'hit' (the flare after), or off */
function smashState(on: boolean | 'hit') {
  window.clearTimeout(smashTimer);
  playPanel.classList.toggle('smash', on === true);
  playPanel.classList.toggle('smashed', on === 'hit');
  if (on === true) smashTimer = window.setTimeout(() => smashState(false), 4000);
  else if (on === 'hit') smashTimer = window.setTimeout(() => smashState(false), 1300);
}

let panelTitle: string | undefined;
let panelHint: string | undefined;
let panelStep: string | undefined;
function setMode(m: PadMode, title?: string, hint?: string, lock = false, step?: string) {
  panelTitle = title;
  panelHint = hint;
  panelStep = step;
  const prev = mode;
  if (m !== 'play') smashState(false);
  // leaving the demo: it is remembered if it ran to its end or was skipped here (the next prefs tell the TV)
  if (prev === 'demo' && m !== 'demo') demoLeft();
  // a new mode, or new words on it: the heading pops (the panel slides in when it changes)
  const sig = `${m === 'watch' ? 'wait' : m === 'bat' ? 'play' : m}|${title ?? ''}|${hint ?? ''}`;
  if (sig !== modeSig && panels[m].classList.contains('on')) {
    for (const el of panels[m].querySelectorAll<HTMLElement>('.ptitle, .wtitle')) popAgain(el);
  }
  modeSig = sig;
  setTimeout(fitTitles);
  mode = m;
  if (m !== prev) rec?.event('mode', { mode: m });
  locked = lock && (m === 'bowl' || m === 'bow');
  bowlPanel.classList.toggle('locked', locked && m === 'bowl');
  bowPanel.classList.toggle('locked', locked && m === 'bow');
  // (the stats belong to the bowling game: anything but its turns and waits means it's over)
  if (m !== 'bowl' && m !== 'wait' && m !== 'watch') bowlStats = null;
  if (m === 'bowl') sport = 'bowl';
  else if (m === 'sword') sport = 'duel';
  else if (m === 'bow') sport = 'archery';
  else if (m === 'bat') sport = 'baseball';
  else if (m === 'play' || m === 'serve') sport = 'tennis';
  root.style.setProperty('--sport-title', JSON.stringify(({ tennis: 'Tennis', bowl: 'Bowling', duel: 'Duel', archery: 'Archery', baseball: 'Baseball' })[sport]));
  if (prev === 'bowl' && m !== 'bowl') {
    // the game moved on with the ball still in the hand: drop it, don't throw
    gripCancel();
    // and whatever the tennis detector made of the bowling swings is forgotten
    detector.reset();
  }
  if (prev === 'bow' && m !== 'bow') {
    // the game moved on mid-draw (a pause): let go of the string (the TV doesn't shoot then)
    drawCancel();
    detector.reset();
  }
  if (prev === 'sword' && m !== 'sword') {
    // the duel moved on with the guard up: let go of it (the TV hears so)
    guardCancel();
    detector.reset();
  }
  for (const el of new Set(Object.values(panels))) if (el !== panels[m]) el.classList.remove('on');
  panels[m].classList.add('on');
  if (m === 'wait' || m === 'watch') {
    waitTitle.textContent = title || (m === 'watch' ? 'Watching' : 'You’re in!');
    waitHint.textContent = hint || 'Look at the big screen';
    // waiting on the link: a spinner; otherwise the TV is where it's at
    waitPanel.classList.toggle('busy', link.status !== 'online' || slot < 0);
  }
  showBowlStats();
  if (m === 'menu') {
    menuTitle.textContent = title || 'PAPER LEAGUE';
    menuHint.textContent = hint || 'Use the pad · A to choose';
  }
  if (m === 'play') {
    playTitle.textContent = title || '';
    playHint.textContent = hint || 'Swing like a racket';
  }
  playPanel.classList.toggle('bat', m === 'bat');
  (fhBtn.firstChild as HTMLElement).textContent = m === 'bat' ? 'SWING' : 'FOREHAND';
  if (m === 'bat') {
    if (prev !== 'bat') {
      // a fresh turn at bat: the last swing's read-out (and a tennis one) is old news
      gaugeRing.style.setProperty('--p', '0.04');
      (gaugeText.children[0] as HTMLElement).textContent = 'SWING';
      (gaugeText.children[1] as HTMLElement).textContent = '';
      shotLine.textContent = '';
      tvLine.textContent = '';
    }
    playTitle.textContent = title || 'At bat!';
    playHint.textContent = hint || (motionOK ? 'Hold the phone like a bat · swing as the ball arrives' : 'Swipe across the pad to swing');
  }
  if (m === 'demo') {
    if (prev !== 'demo') demoSkipped = false;
    if (step) {
      demoStep = step;
      demoPanel.dataset.step = step;
      demoPanel.dataset.kind = step[0] === 'r' ? 'rally' : 'serve';
    }
    demoTitle.textContent = 'Quick demo';
    demoHint.textContent = hint || 'watch the big screen';
    demoCap.textContent = title || '';
    popAgain(demoCap);
    sport = 'tennis';
  }
  if (m === 'skip') {
    skipBtn.querySelector('b')!.textContent = title || 'SKIP';
    skipBtn.querySelector('span')!.textContent = hint || 'replay';
  }
  if (m === 'serve') {
    serveTitle.textContent = /second/i.test(title || '') ? 'Second serve!' : 'Your serve!';
    serveHint.textContent = motionOK ? 'Lift the phone to toss · then swing' : 'Tap to toss · then swipe';
    tossBtn.classList.remove('tossed');
    tossBtn.querySelector('b')!.textContent = title || (motionOK ? 'LIFT TO TOSS' : 'TAP TO TOSS');
    tossBtn.querySelector('span')!.textContent = hint || (motionOK ? 'raise the phone (or tap here), then swing' : 'then swing to serve');
  }
  if (m === 'bowl') {
    bowlTitle.textContent = title || 'Your turn!';
    bowlHint.textContent = hint || (motionOK ? 'Hold the ball, swing back, then forward' : 'Hold the ball, drag up and let go');
    // (locked: the throw's read-out stays on the ball until the next turn)
    if (gripId === null && !locked) gripIdle();
  }
  if (m === 'bow') {
    bowTitle.textContent = title || 'Your turn!';
    bowHint.textContent = hint || (motionOK ? 'Point at the target · hold DRAW · let go' : 'Hold DRAW · drag to aim · let go');
    if (drawId === null) drawIdle();
    if (locked) {
      drawBig.textContent = 'LOOSED';
      drawSub.textContent = 'watch the target';
    }
  }
  if (m === 'sword') {
    // a fresh duel: the motion so far was something else
    if (prev !== 'sword') {
      sword.reset();
      // (the ring on the guard rests; it isn't animated while another panel is up)
      meterHoldUntil = 0;
      setSwordMeter(0);
    }
    // (a new round: the last one's blow is old news)
    if (prev !== 'sword' || (title || 'Duel!') !== swordTitle.textContent) swordShot.textContent = '';
    swordTitle.textContent = title || 'Duel!';
    swordHint.textContent = hint || (motionOK ? 'Swing to slash · hold GUARD to block' : 'Swipe to slash · hold GUARD to block');
    swordPanel.classList.toggle('touch', !motionOK);
    showGuardAngle();
  }
  // (the tap buttons replace the old no-sensor swipe box)
  swipeZone.classList.toggle('on', false);
  servePanel.classList.toggle('swipe', !motionOK);
  wakeLive();
}

function setStatus(s: LinkStatus) {
  netDot.className = 'dot ' + s;
  netPill.className = 'net ' + s;
  if (s !== 'online') netMs.textContent = s === 'connecting' ? 'Connecting' : 'Offline';
  else netMs.textContent = 'Connected';
  // lost the TV mid-game (a player slot, but no link): say so over the panel
  remoteScreen.classList.toggle('lost', s !== 'online' && slot >= 0);
  if (mode === 'wait' || mode === 'watch') waitPanel.classList.toggle('busy', s !== 'online' || slot < 0);
  if (s === 'offline' || s === 'connecting') {
    if (slot < 0) setMode('wait', s === 'connecting' ? 'Connecting…' : 'Disconnected', 'Make sure the game is open on the big screen');
  } else if (joined) {
    link.send({ type: 'hello', name: prefs.name || 'Player', handed: prefs.handed, ver: 1, motion: motionOK, ...(prefs.look ? { look: prefs.look } : {}), demo: demoSeen() });
  }
}

function onMessage(m: ServerToPad) {
  switch (m.type) {
    case 'ability':
      showAbility(m);
      break;
    case 'welcome':
      slot = m.slot;
      setColor(m.color || PLAYER_COLORS[m.slot] || '#8a7dff');
      badge.textContent = 'P' + (m.slot + 1);
      nameLabel.textContent = m.name;
      remoteScreen.classList.remove('lost');
      waitPanel.classList.remove('busy');
      if (mode === 'wait') setMode('menu');
      break;
    case 'full':
      setMode('wait', 'Game is full', 'Four remotes are already connected');
      break;
    case 'mode':
      setMode(m.mode, m.title, m.hint, !!m.lock, m.step);
      break;
    case 'score':
      scoreLine.textContent = m.line;
      break;
    case 'bowlstats':
      bowlStats = m.s;
      sport = 'bowl';
      showBowlStats();
      break;
    case 'fx': {
      if (m.fx === 'hit' && (m.label === 'CLEAN' || m.label === 'OK' || m.label === 'FRAME')) {
        contactFeedback(m.label, m.power ?? 0.5, Number(m.detail) || 0);
        break;
      }
      if (sport === 'duel') {
        duelFx(m);
        break;
      }
      if (sport === 'baseball') {
        batFx(m);
        break;
      }
      const bowling = sport === 'bowl' || sport === 'archery';
      // bowling / archery: the TV's verdict on the throw or the shot, e.g. "STRIKE! · 7.6 m/s · hook"
      const line = [m.label, m.detail].filter(Boolean).join(' · ');
      if (bowling && line) {
        const tv = sport === 'bowl' ? bowlTv : bowTv;
        tv.textContent = line;
        popAgain(tv);
        // on 'watch' while the ball rolls (the arrow flies) the panel isn't showing: say it anyway
        if ((mode !== 'bowl' && mode !== 'bow') || m.fx === 'perfect') showToast(m.label || line, 1800);
      }
      if (m.fx !== 'smash-chance' && m.fx !== 'smash') smashState(false);
      if (mode === 'demo') {
        // the demo's beats: the ball tossed, the ball struck. Felt, not read.
        if (m.fx === 'toss') {
          audio.toss();
          haptic(0.4);
          demoPanel.classList.remove('beat');
        } else if (m.fx === 'hit') {
          audio.hit(m.power ?? 0.7);
          doFlash();
        }
        break;
      }
      switch (m.fx) {
        case 'smash-chance':
          (smashBadge.lastChild as HTMLElement).textContent = 'swing hard!';
          smashState(true);
          audio.smashRiser();
          doFlash(false, 'gold');
          break;
        case 'smash':
          (smashBadge.lastChild as HTMLElement).textContent = m.detail || '';
          smashState('hit');
          audio.smash(/PERFECT/.test(m.label ?? ''));
          doFlash(true, 'gold');
          showToast(m.label || 'SMASH!', 1800);
          tvLine.textContent = line;
          break;
        case 'hit':
          audio.hit(m.power ?? 0.6);
          doFlash();
          if (m.label && !bowling) tvLine.textContent = line;
          break;
        case 'perfect':
          audio.hit(m.power ?? 0.8, true);
          doFlash(true);
          if (!bowling) {
            showToast('PERFECT!');
            if (m.label) tvLine.textContent = line;
          }
          break;
        case 'whiff':
          if (!bowling) tvLine.textContent = m.label ? `MISS · ${m.label}` : 'MISS';
          break;
        case 'toss':
          audio.toss();
          break;
        case 'select':
          audio.select();
          break;
        case 'move':
          audio.tick();
          break;
        case 'back':
          audio.back();
          break;
        case 'point-won':
        case 'win':
          audio.jingle(true);
          break;
        case 'point-lost':
        case 'lose':
          audio.jingle(false);
          break;
      }
      break;
    }
    case 'move':
      // (the link is already on its way to the new room; the screen carries on as it was)
      if (m.host) showToast(`Joining ${m.host}’s game`, 1800);
      break;
    case 'bye':
      if (m.reason === 'replaced') setMode('wait', 'Opened elsewhere', 'This remote is active in another tab');
      break;
  }
}

/** The TV's verdict at bat — "HOME RUN! · 124 m", "FOUL · a touch early" — with the crack of the bat. */
function batFx(m: Extract<ServerToPad, { type: 'fx' }>) {
  const line = [m.label, m.detail].filter(Boolean).join(' · ');
  if (line) {
    tvLine.textContent = line;
    popAgain(tvLine);
    // between turns the bat panel isn't showing: say it anyway
    if (mode !== 'bat' && m.fx !== 'select' && m.fx !== 'move' && m.fx !== 'back') showToast(m.label || line, 1800);
  }
  switch (m.fx) {
    case 'hit':
      audio.crack(m.power ?? 0.6);
      doFlash();
      break;
    case 'perfect':
      audio.crack(m.power ?? 0.9, true);
      doFlash(true);
      if (mode === 'bat' && m.label) showToast(m.label, 1600);
      break;
    case 'select':
      audio.select();
      break;
    case 'move':
      audio.tick();
      break;
    case 'back':
      audio.back();
      break;
    case 'point-won':
    case 'win':
      audio.jingle(true);
      break;
    case 'point-lost':
    case 'lose':
      audio.jingle(false);
      break;
  }
}

/** words for the duel's verdicts when the TV sends none */
const DUEL_WORD: Partial<Record<PadFx, string>> = {
  block: 'BLOCKED!',
  ouch: 'OUCH!',
  hit: 'HIT!',
  'point-won': 'ROUND WON',
  'point-lost': 'ROUND LOST',
  win: 'YOU WIN!',
  lose: 'YOU LOSE',
};

/** The TV's verdict in a duel: the line, a sound, a flash. */
function duelFx(m: Extract<ServerToPad, { type: 'fx' }>) {
  rec?.event('fx', { fx: m.fx, label: m.label ?? '' });
  const word = m.label || DUEL_WORD[m.fx] || '';
  const line = [word, m.detail].filter(Boolean).join(' · ');
  if (line) {
    swordTv.textContent = line;
    popAgain(swordTv);
    // between rounds the sword panel isn't showing: say it anyway
    if (mode !== 'sword' && m.fx !== 'select' && m.fx !== 'move' && m.fx !== 'back') showToast(word || line, 1800);
  }
  switch (m.fx) {
    case 'block':
      audio.clank(m.power ?? 0.7);
      doFlash(false, 'steel');
      guardWrap.classList.remove('clank');
      void guardWrap.offsetWidth;
      guardWrap.classList.add('clank');
      break;
    case 'ouch':
      audio.thud(m.power ?? 0.7);
      doFlash(true, 'red');
      break;
    case 'hit':
    case 'perfect':
      audio.thwack(m.power ?? 0.7);
      doFlash(m.fx === 'perfect');
      break;
    case 'point-won':
    case 'win':
      audio.jingle(true);
      break;
    case 'point-lost':
    case 'lose':
      audio.jingle(false);
      break;
    case 'select':
      audio.select();
      break;
    case 'move':
      audio.tick();
      break;
    case 'back':
      audio.back();
      break;
  }
}

link.onMessage = onMessage;
link.onStatus = (status) => {
  setStatus(status);
  if (partyName && window.parent !== window) {
    window.parent.postMessage({ type: 'paper:pad-ready', ready: status === 'online' }, location.origin);
  }
};
// (moved to another room by the TV: the new TV needs our name, hand and look again)
link.onRejoin = () => {
  if (joined) link.send({ type: 'hello', name: prefs.name || 'Player', handed: prefs.handed, ver: 1, motion: motionOK, ...(prefs.look ? { look: prefs.look } : {}), demo: demoSeen() });
};
setInterval(() => {
  if (link.status === 'online') netMs.textContent = `${link.lat > 60 ? "⚠ " : ""}${Math.round(link.lat * 2)} ms`;
}, 1000);

// ------------------------------------------------------------------ buttons

/** the phone is held to be looked at (screen facing up-ish), so its top points the way you face */
function lookingAtPhone() {
  return orient.have && orient.toEarth([0, 0, 1])[2] > 0.35;
}

/** the locked buttons (bowling's move/aim/home, the duel's pause) that are down: let go of them all */
const lockedBtnUps: (() => void)[] = [];
/** the thumb is on the grip or the guard, or just came off it */
const handBusy = () => gripId !== null || guarding || drawId !== null || performance.now() < lockUntil;

for (const el of root.querySelectorAll<HTMLButtonElement>('.pb')) {
  const b = el.dataset.b as PadButton;
  // bowling's move/aim buttons repeat while held, like a held key: more downs, one up
  const rep = el.dataset.rep !== undefined;
  // bowling's buttons (move, aim, home) wait while the ball is in the hand; the duel's pause while guarding
  const lock = rep || el.dataset.lock !== undefined;
  let repTimer = 0;
  const up = () => {
    clearTimeout(repTimer);
    clearInterval(repTimer);
    if (!el.classList.contains('down')) return;
    el.classList.remove('down');
    link.send({ type: 'btn', b, down: false });
  };
  if (lock) lockedBtnUps.push(up);
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    // not while the ball is in the hand (or the guard is held) or just after
    // letting go: that's a palm or a thumb sliding off the pad, not a press
    if (lock && handBusy()) return;
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {}
    link.send({ type: 'btn', b, down: true }); // (first: the sound and the look come after)
    el.classList.add('down');
    audio.tick();
    // pressing A in a menu means you're looking at the phone, facing the screen:
    // a good moment to refresh which way "towards the screen" is (the same for
    // the bowling buttons, if the phone is held to be looked at)
    if (b === 'a' && mode === 'menu') orient.calibrate();
    if (rep && lookingAtPhone()) orient.calibrate();
    if (rep) {
      repTimer = window.setTimeout(() => {
        repTimer = window.setInterval(() => {
          link.send({ type: 'btn', b, down: true });
          audio.tick();
        }, 110);
      }, 380);
    }
  });
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
}

function doToss() {
  if (!joined || tossBtn.classList.contains('tossed')) return;
  link.send({ type: 'toss', lat: link.lat });
  audio.toss();
  tossBtn.classList.add('tossed');
  tossBtn.querySelector('b')!.textContent = 'SWING!';
  tossBtn.querySelector('span')!.textContent = motionOK ? 'hit it at the top' : 'swipe up here to serve';
}

tossBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  doToss();
});

/** the demo's panel is being left (the TV moved on): it counts as seen when it got to its last step, or when skipped here */
function demoLeft() {
  if (demoSkipped) demoMark('all');
  else if (demoStep === 's4') demoMark('serve');
  else if (demoStep === 'r4') demoMark('rally');
  demoStep = '';
  demoPanel.removeAttribute('data-step');
  // (the TV keeps its own note of it; this tells it again, for the next TV)
  sendPrefs();
}
demoSkip.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  demoSkipped = true;
  link.send({ type: 'btn', b: 'a', down: true });
  link.send({ type: 'btn', b: 'a', down: false });
  audio.select();
});

// Lift to toss (Switch Sports-style; lift.ts): while it's your serve, raising the
// phone tosses the ball — on the way up, never as it comes back down.
const lift = new LiftDetector();
let noSwingUntil = 0;
function liftCheck(now: number, m: Motion) {
  if (mode !== 'serve' || !joined || tossBtn.classList.contains('tossed')) {
    lift.reset();
    return;
  }
  // vertical acceleration (the sign quirks of iOS cancel in this product)
  const gx0 = m.igx - m.ax,
    gy0 = m.igy - m.ay,
    gz0 = m.igz - m.az;
  const gl = Math.hypot(gx0, gy0, gz0);
  const aUp = gl > 1 ? (m.ax * gx0 + m.ay * gy0 + m.az * gz0) / gl : 0;
  if (lift.push(now, aUp, Math.hypot(m.rx, m.ry, m.rz), m.dt)) {
    noSwingUntil = now + 320;
    doToss();
  }
}

skipBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  link.send({ type: 'btn', b: 'a', down: true });
  link.send({ type: 'btn', b: 'a', down: false });
  audio.select();
});

joinFace.addEventListener('click', () => gearBtn.click());
gearBtn.addEventListener('click', () => {
  setName.value = prefs.name;
  motionState.textContent = motionOK ? 'Motion sensor on' : 'No motion sensor: swipe pads';
  motionState.className = 'chip ' + (motionOK ? 'good' : 'meh');
  linkState.textContent = link.status !== 'online' ? 'Not connected' : link.transport === 'ws' ? `Connected · ${Math.round(link.lat * 2)} ms` : `Connected (fallback) · ${Math.round(link.lat * 2)} ms`;
  linkState.className = 'chip ' + (link.status === 'online' ? 'good' : 'bad');
  motionState.title = motionOK ? `gyro axes: ${front.axes.sure ? front.axes.name : 'not yet checked'}` : '';
  sheet.classList.add('open');
  audio.tick();
});
sheetClose.addEventListener('click', () => {
  setName.blur();
  window.scrollTo(0, 0);
  prefs.name = setName.value.trim().slice(0, 12);
  store.set('name', prefs.name);
  sheet.classList.remove('open');
  sendPrefs();
  audio.select();
});

// ------------------------------------------------------------------ swings

const SIDE_NAME = { fh: 'FOREHAND', bh: 'BACKHAND', oh: 'OVERHEAD' } as const;
let pathOk = false;

/** Horizontal direction the racket head was moving at the peak, degrees (player frame). */
function swingPath(sw: SwingEvent): number | null {
  if (!sw.q || orient.heading === null) return null;
  const e = (v: [number, number, number]) => orient.toPlayer(qrot(sw.q!, v));
  const w = e(sw.omega);
  const shaft = e([0, 1, 0]);
  // racket-head velocity ∝ ω × shaft
  const vx = w[1] * shaft[2] - w[2] * shaft[1];
  const vy = w[2] * shaft[0] - w[0] * shaft[2];
  if (Math.hypot(vx, vy) < 0.5) return null;
  return (Math.atan2(vx, vy) * 180) / Math.PI;
}

/**
 * Whether a swing (or a wind-up) means anything now. Bowling: the arm swing is a throw, not a
 * racket swing; the duel and the bow have their own. The swing detector is only fed while this
 * holds (so it is exactly when emitSwing and onPrep would act on what it found).
 */
const swingWanted = () => mode !== 'bowl' && mode !== 'sword' && mode !== 'bow';

function emitSwing(sw: SwingEvent, touch = false) {
  if (training) {
    if (!touch) trainSwing(sw);
    return;
  }
  if (!swingWanted()) return;
  // (a swing during the demo is the TV's cue to skip it: this phone has seen enough)
  if (mode === 'demo') demoSkipped = true;
  if (!touch && sw.t < noSwingUntil) return;
  const path = touch ? null : swingPath(sw);
  pathOk = path !== null;
  // (the message leaves first; the sound and the screen come after it. Its age is read as late as
  // possible: the TV puts the contact that long ago)
  link.send({
    type: 'swing',
    seq: ++seq,
    curve: touch ? 0 : swingCurve(sw),
    power: +sw.power.toFixed(3),
    spin: +sw.spin.toFixed(3),
    peak: +sw.peak.toFixed(2),
    age: Math.round(Math.max(0, performance.now() - sw.t)),
    lat: Math.round(link.lat),
    touch,
    side: sw.side,
    attack: Math.round(sw.attack),
    path: path === null ? null : Math.round(path),
  });
  audio.swish(sw.power);
  showSwing(sw, path);
}

function showSwing(sw: SwingEvent, path: number | null) {
  const pct = Math.round(sw.power * 100);
  gaugeRing.style.setProperty('--p', String(Math.max(0.04, sw.power)));
  popAgain(gaugeRing);
  if (mode === 'bat') {
    // a bat: how hard, and the swing's plane (the TV judges the timing)
    const a = Math.round(sw.attack);
    (gaugeText.children[0] as HTMLElement).textContent = 'SWING';
    (gaugeText.children[1] as HTMLElement).textContent = a >= 10 ? `Uppercut ${a}°` : a <= -10 ? `Chop ${-a}°` : 'Level';
    shotLine.textContent = `${pct}% power`;
    tvLine.textContent = '';
    return;
  }
  const spin = sw.spin > 0.25 ? `Topspin ${Math.round(sw.attack)}°` : sw.spin < -0.25 ? `Slice ${Math.round(sw.attack)}°` : 'Flat';
  (gaugeText.children[0] as HTMLElement).textContent = SIDE_NAME[sw.side];
  (gaugeText.children[1] as HTMLElement).textContent = spin;
  const aim = path === null ? '' : Math.abs(path) < 8 ? ' · aim ↑' : path < 0 ? ` · aim ← ${Math.round(-path)}°` : ` · aim → ${Math.round(path)}°`;
  shotLine.textContent = `${pct}% power${aim}`;
  tvLine.textContent = '';
}

detector.onSwing = (s) => emitSwing(s);
// A swing has just begun: tell the TV at once so the stroke starts now, not when the swing is confirmed
// (~35 ms after its peak, plus the trip). Tennis only, real motion only (the detector is fed by the sensor;
// a swipe never comes here), nothing else done first: no sound, no screen.
detector.onStart = (e) => {
  if (training) return;
  if ((mode !== 'play' && mode !== 'serve') || e.t < noSwingUntil) return;
  link.send({ type: 'swing-start', side: e.side, age: Math.round(Math.max(0, performance.now() - e.t)), lat: Math.round(link.lat) });
};
detector.onPrep = (side) => {
  if (!training && swingWanted()) link.send({ type: 'prep', side, lat: Math.round(link.lat) });
};

// Live motion meter — reassures players that the sensor works. It only runs while something on the
// panel moves with the phone (the tennis / bat gauge, the ball being held, the sword's blade and
// ring) and the page is showing: anywhere else, a frame loop is main-thread time the motion events
// could have had.
let liveRaf = 0;
let liveScale = '';
let liveOpacity = '';
function liveWanted() {
  if (!joined || document.hidden) return false;
  if (training) return true;
  return mode === 'play' || mode === 'bat' || mode === 'sword' || mode === 'bow' || mode === 'serve' || (mode === 'bowl' && gripId !== null && motionOK);
}

/**
 * The phone's pose as a CSS matrix: the item's shaft runs up the phone's top and its face is the
 * phone's screen, seen from behind you looking at the TV. Player frame is x right, y towards the
 * screen, z up; CSS is x right, y down, z towards the viewer.
 */
const heldLast = new WeakMap<HTMLElement, string>();
function heldMatrix(): string | null {
  if (!motionOK || !orient.have || orient.heading === null) return null;
  const s = orient.devToPlayer([0, 1, 0]);
  const n = orient.devToPlayer([0, 0, 1]);
  const x: Vec3 = [s[1] * n[2] - s[2] * n[1], s[2] * n[0] - s[0] * n[2], s[0] * n[1] - s[1] * n[0]];
  const c = (v: Vec3) => [v[0], -v[2], -v[1]];
  const X = c(x), Y = c(s).map((v) => -v), Z = c(n);
  const f = (v: number) => v.toFixed(3);
  return `matrix3d(${f(X[0])},${f(X[1])},${f(X[2])},0,${f(Y[0])},${f(Y[1])},${f(Y[2])},0,${f(Z[0])},${f(Z[1])},${f(Z[2])},0,0,0,0,1)`;
}
function drawHeld(el: HTMLElement, m: string | null) {
  const t = m ?? 'none';
  if (heldLast.get(el) === t) return;
  heldLast.set(el, t);
  el.style.transform = t;
}
/** (re)start the loop if it's needed and isn't going */
function wakeLive() {
  if (!liveRaf && liveWanted()) liveRaf = requestAnimationFrame(liveLoop);
}
function liveLoop() {
  liveRaf = 0;
  if (!liveWanted()) return;
  const m = heldMatrix();
  if (training) drawHeld(trainHeld.inner, m);
  else if (mode === 'play' || mode === 'serve') drawHeld(heldRacket.inner, m);
  else if (mode === 'bat') drawHeld(heldBat.inner, m);
  else if (mode === 'sword' && m) drawHeld(bladeEl, `${m} rotate(0deg)`);
  else if (mode === 'bow' && m) drawHeld(drawPad.querySelector<HTMLElement>('.bowglyph')!, m);
  if (mode === 'play' || mode === 'bat') {
    const v = Math.min(1, detector.live / 20);
    // (only what changed: the same value written again is still work for the style system)
    const scale = `scale(${(0.72 + v * 0.45).toFixed(3)})`,
      opacity = (0.15 + v * 0.7).toFixed(3);
    if (scale !== liveScale) gaugeLive.style.transform = liveScale = scale;
    if (opacity !== liveOpacity) gaugeLive.style.opacity = liveOpacity = opacity;
  }
  // bowling: the ring round the ball fills with the swing (and falls back slowly)
  if (mode === 'bowl' && gripId !== null && motionOK) setMeter(Math.max(Math.min(1, bowl.live / 14), gripMeter * 0.94));
  // the duel: how the blade lies, and the ring round the guard fills with the swing
  if (mode === 'sword') {
    showGuardAngle();
    // (a hand holding still wobbles at up to ~1 rad/s: that's not a swing); a blow's
    // power stays up a moment to be read, then drops
    const held = performance.now() < meterHoldUntil;
    if (motionOK) setSwordMeter(Math.max(Math.min(1, Math.max(0, sword.live - 1) / 17), held ? swordMeter : swordMeter * 0.9));
  }
  liveRaf = requestAnimationFrame(liveLoop);
}

const orientBuf: RawOrient = { t: 0, alpha: null, beta: null, gamma: null };
function onOrient(e: DeviceOrientationEvent) {
  const now = performance.now();
  rec?.orient(e, now);
  const o = orientBuf;
  o.t = now;
  o.alpha = e.alpha;
  o.beta = e.beta;
  o.gamma = e.gamma;
  front.orientEvent(o);
  if (orient.heading === null && joined) orient.calibrate();
}

// Stream the racket's orientation so the in-game racket mirrors the phone —
// and while bowling with the ball in the hand, the arm's swing, so the bowler
// on screen mirrors that. In the duel it's the sword (without motion sensors,
// held the way the guard toggle says).
function sendOri(): boolean {
  if (link.status !== 'online') return false;
  if (mode === 'sword' && !motionOK) {
    const p = touchPose();
    link.send({ type: 'ori', s: p.s, n: p.n });
    return true;
  }
  if (mode === 'bow' && !motionOK) {
    // no motion sensor: the drag on the DRAW pad turns an imaginary phone pointed at the screen
    const a = -dragAim.dx * 0.0011,
      b = -dragAim.dy * 0.0011;
    const r2 = (x: number) => Math.round(x * 1000) / 1000;
    const s: [number, number, number] = [r2(-Math.sin(a) * Math.cos(b)), r2(Math.cos(a) * Math.cos(b)), r2(Math.sin(b))];
    const n: [number, number, number] = [r2(Math.sin(a) * Math.sin(b)), r2(-Math.cos(a) * Math.sin(b)), r2(Math.cos(b))];
    link.send({ type: 'ori', s, n });
    return true;
  }
  if (!motionOK || !orient.have || orient.heading === null) return false;
  const r2 = (v: [number, number, number]) => v.map((x) => Math.round(x * 100) / 100) as [number, number, number];
  const msg: Extract<PadMsg, { type: 'ori' }> = { type: 'ori', s: r2(orient.devToPlayer([0, 1, 0])), n: r2(orient.devToPlayer([0, 0, 1])) };
  if (mode === 'bowl' && gripId !== null && motionOK) msg.arm = Math.round(bowl.arm * 100) / 100;
  link.send(msg);
  return true;
}

// How often the pose goes out: the sword follows the phone 1:1 and the guard's angle decides blocks,
// so the duel and the bow are a little quicker; the HTTP fallback is slow.
const oriFast = () => mode === 'sword' || mode === 'bow';
// (not in a menu: the TV draws no pose there — a phone on a table in a menu sends nothing but the keepalive)
const oriSlow = () => mode === 'play' || mode === 'serve' || mode === 'bowl';
const oriPeriod = (fast: boolean) => (link.transport === 'http' ? 100 : fast ? 33 : 50);
// The pose is sent from the motion handler, every Nth sample (60 Hz sensors: every 2nd for the duel,
// every 3rd for the rest, every 6th over HTTP): the freshest pose there is, at a steady beat — a timer
// fires between two samples, so it sent a pose up to a sample old, at an uneven pace. (N follows the
// sensor's own pace, which not every phone keeps to 60 Hz.)
let oriCount = 0;
let oriDt = 1000 / 60;
// The idle detector: the phone "moved" when its orientation is more than ~6 degrees from where it was when it last did (a phone on a
// table stays put; a hand never does for long). In the cloud the timed ping (which keeps a room's Durable Object awake) runs only
// while the remote is in a play mode or moved in the last 30 s (link.isActive); otherwise the link sends only a keepalive.
const PING_MODES = new Set<string>(['play', 'serve', 'bowl', 'sword', 'bow', 'bat', 'demo']);
const MOVED_MS = 30_000;
let movedAt = performance.now();
let moveRef: [number, number, number, number] | null = null;
function moveCheck(now: number) {
  const q = orient.q;
  const r = moveRef;
  if (!r) {
    moveRef = [q[0], q[1], q[2], q[3]];
    return;
  }
  // (|q . r| = cos(half the angle between them); 0.9987 is 5.8 degrees)
  if (Math.abs(q[0] * r[0] + q[1] * r[1] + q[2] * r[2] + q[3] * r[3]) < 0.9987) {
    movedAt = now;
    r[0] = q[0];
    r[1] = q[1];
    r[2] = q[2];
    r[3] = q[3];
  }
}
link.isActive = () => PING_MODES.has(mode) || performance.now() - movedAt < MOVED_MS;
/** when the motion handler last sent the pose: the timers below only step in when it hasn't (no motion events) */
let motionOriAt = -1e9;
function motionOri(now: number, dtMs: number, speed: number) {
  if (motionOK) moveCheck(now);
  if (dtMs > 0 && dtMs < 60) oriDt += (dtMs - oriDt) * 0.05;
  const fast = oriFast();
  if (!motionOK || (!fast && !oriSlow())) return;
  const rally = mode === 'play' && sport === 'tennis' && link.transport !== 'http';
  const period = rally ? (speed > 0.8 ? 1000 / 60 : 33) : oriPeriod(fast);
  // (a bunch of samples delivered together doesn't send a bunch of poses)
  if (++oriCount < Math.max(1, Math.round(period / oriDt)) || now - motionOriAt < 0.5 * period) return;
  oriCount = 0;
  if (sendOri()) motionOriAt = now;
}
let oriTimer = 0;
let swordOriTimer = 0;
/** a timer's beat, for when no motion is arriving (touch-only modes, a desktop, a sensor that stopped) */
function timerOri(fast: boolean) {
  if (fast ? !oriFast() : !oriSlow()) return;
  if (motionOK && performance.now() - motionOriAt < 2.5 * oriPeriod(fast)) return;
  sendOri();
}
function startOriStream() {
  clearInterval(oriTimer);
  clearInterval(swordOriTimer);
  oriTimer = window.setInterval(() => timerOri(false), link.transport === 'http' ? 100 : 50);
  swordOriTimer = window.setInterval(() => timerOri(true), link.transport === 'http' ? 100 : 33);
}

// One object of each kind, refilled for every sample (a sensor delivers 60–100 a second: garbage
// makes the collector pause the page, and a pause drops motion events). The detectors copy what they
// need into their own rings and keep no reference to a sample.
const rawBuf: RawMotion = { t: 0, ra: null, rb: null, rg: null };
const bowlBuf: BowlSample = { t: 0, rx: 0, ry: 0, rz: 0 };
const swordBuf: SwordSample = { t: 0, rx: 0, ry: 0, rz: 0 };
const swingBuf: MotionSample = { t: 0, up: undefined, q: undefined, rx: 0, ry: 0, rz: 0, ax: 0, ay: 0, az: 0, gx: 0, gy: 0, gz: 0 };
// Each detector only runs while its sport is up (the orientation and the pose stream always do).
// When one starts being fed again its ring holds old motion: it starts afresh.
let swingFed = false;
let bowlFed = false;
let swordFed = false;

function onMotion(e: DeviceMotionEvent) {
  const now = performance.now();
  rec?.motion(e, now);
  const m = front.motionEvent(rawMotion(e, now, rawBuf));
  if (!m) return;
  const elapsed = now - lastGyroAt;
  lastGyroAt = now;
  if (elapsed > 3 && elapsed < 150) {
    const hz = 1000 / elapsed;
    motionRate = motionRate ? motionRate * 0.9 + hz * 0.1 : hz;
  }
  if (motionRate && now - lastRatePaint > 750) {
    lastRatePaint = now;
    gyroRate.textContent = `Motion · ${Math.round(motionRate)} Hz`;
  }
  if (firstMotion && !handBusy()) firstMotion();
  liftCheck(now, m);
  const inBowl = mode === 'bowl';
  if (inBowl) {
    if (!bowlFed) bowl.reset();
    bowl.heading = orient.heading;
    // (the acceleration only if the phone reports it: some Androids don't)
    bowl.push(bowlSample(m, bowlBuf));
  }
  bowlFed = inBowl;
  // the duel: "towards the screen" keeps itself honest while the sword is held still facing it
  if (mode === 'sword') orient.autoCenter(m.dt);
  // (the pose goes out before the detectors think: nothing they do may hold it back)
  motionOri(now, m.dt * 1000, Math.hypot(m.rx, m.ry, m.rz));
  const inDuel = mode === 'sword';
  if (inDuel) {
    if (!swordFed) sword.reset();
    sword.heading = orient.heading;
    sword.push(swordSample(m, swordBuf));
  }
  swordFed = inDuel;
  const swinging = swingWanted();
  if (swinging) {
    if (!swingFed) detector.restart();
    detector.push(swingSample(m, orient, swingBuf));
  }
  swingFed = swinging;
}

function requestMotion(): Promise<boolean> {
  const DME = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (!DME || !window.isSecureContext) return Promise.resolve(false);
  const start = () => {
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientation', onOrient);
    // Offer swipe while a slow sensor warms up, but accept its first valid sample later.
    return new Promise<boolean>((resolve) => {
      clearTimeout(motionTimeout);
      motionTimeout = window.setTimeout(() => {
        if (!motionOK) {
          setMotionReady(false);
          showToast('Waiting for motion. Touch controls are ready.', 2300);
        }
      }, 1200);
      firstMotion = () => {
        firstMotion = undefined;
        clearTimeout(motionTimeout);
        resolve(true);
      };
    });
  };
  if (typeof DME.requestPermission === 'function') {
    // Must be invoked synchronously inside the tap handler.
    return DME.requestPermission()
      .then((res) => {
        if (res === 'granted') return start();
        showToast('Allow motion in browser settings, then retry', 3000);
        return false;
      })
      .catch(() => false);
  }
  return start();
}

/** Where a touch is, in the phone's own portrait axes (the page may be turned: see portrait.ts). */
const at = (e: PointerEvent) => toDevice(e.clientX, e.clientY);

// Swipe fallback (desktop testing, or phones without a gyroscope).
function attachSwipe(el: HTMLElement) {
  let sx = 0,
    sy = 0,
    st = 0,
    active = false;
  el.addEventListener('pointerdown', (e) => {
    active = true;
    ({ x: sx, y: sy } = at(e));
    st = performance.now();
  });
  el.addEventListener('pointerup', (e) => {
    if (!active) return;
    active = false;
    const dt = Math.max(16, performance.now() - st);
    const p = at(e);
    const dx = p.x - sx,
      dy = p.y - sy;
    const dist = Math.hypot(dx, dy);
    if (dist < 40) return;
    const speed = dist / dt; // px per ms
    const power = Math.max(0, Math.min(1, (speed - 0.4) / 2.6));
    const spin = Math.max(-1, Math.min(1, -dy / Math.max(60, dist)));
    // right→left swipe = forehand for a right-hander
    const side = Math.abs(dx) < dist * 0.4 ? 'oh' : (dx < 0) === (prefs.handed !== 'L') ? 'fh' : 'bh';
    emitSwing({ t: performance.now(), power, spin: Math.abs(spin) < 0.35 ? 0 : spin, peak: speed, duration: dt, side, yaw: 0, attack: Math.round(Math.asin(spin) * 57.3), omega: [0, 0, 0], q: null }, true);
  });
}
attachSwipe(swipeZone);
attachSwipe(tossBtn);

// ------------------------------------------------------------------ bowling

// Hold the grip pad = the ball is in your hand. With motion: swing back, then
// forward, and let go at the bottom — the detector measures the swing. Without:
// drag up the pad and let go (the swipe gives the speed, line and curve).
// Either way: 'grip' down on touch, 'grip' up then 'bowl' on letting go.

let gripPts: SwipePoint[] = [];
let gripMeter = 0;
let gripIdleTimer = 0;

function setMeter(v: number) {
  if (Math.abs(v - gripMeter) < 0.002 && v !== 0) return;
  gripMeter = v;
  gripWrap.style.setProperty('--p', v.toFixed(3));
}

function gripLabels(big: string, sub: string) {
  gripBig.textContent = big;
  gripSub.textContent = sub;
}

/** ready for the next ball */
function gripIdle() {
  clearTimeout(gripIdleTimer);
  gripBall.classList.remove('held', 'thrown');
  gripLabels('HOLD', motionOK ? 'swing & let go' : 'drag up & let go');
}

gripBall.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (mode !== 'bowl' || locked || !joined || gripId !== null) return;
  gripId = e.pointerId;
  try {
    gripBall.setPointerCapture(e.pointerId);
  } catch {}
  for (const up of lockedBtnUps) up(); // the palm on ◀ ▶ as the thumb lands isn't a move
  const now = performance.now();
  bowl.heading = orient.heading;
  bowl.grip(now);
  gripPts = [{ t: now, ...at(e) }];
  link.send({ type: 'grip', down: true, lat: Math.round(link.lat) });
  audio.tick();
  clearTimeout(gripIdleTimer);
  gripBall.classList.remove('thrown');
  gripBall.classList.add('held');
  gripLabels(motionOK ? 'SWING' : 'DRAG UP', 'let go to bowl');
  bowlTv.textContent = '';
  setMeter(0);
  wakeLive();
});

gripBall.addEventListener('pointermove', (e) => {
  if (e.pointerId !== gripId) return;
  const p = at(e);
  gripPts.push({ t: performance.now(), ...p });
  if (gripPts.length > 400) gripPts.splice(1, 200); // (keep the start: the stroke is measured from it)
  // no motion sensor: the meter follows the drag up
  if (!motionOK) setMeter(Math.max(0, Math.min(1, (gripPts[0].y - p.y) / 300)));
});

const gripUp = (e: PointerEvent) => {
  if (e.pointerId !== gripId) return;
  // (the finger left the glass when the event says, which a busy main thread may make well before now)
  const released = stamp(e);
  if (e.type === 'pointerup') gripPts.push({ t: performance.now(), ...at(e) });
  throwBall(released);
};
gripBall.addEventListener('pointerup', gripUp);
gripBall.addEventListener('pointercancel', gripUp);
gripBall.addEventListener('lostpointercapture', gripUp);
gripBall.addEventListener('contextmenu', (e) => e.preventDefault());

/** The grip was let go (at `released`, ms): the throw. */
function throwBall(released = performance.now()) {
  const touch = !motionOK;
  const lat = Math.round(link.lat);
  if (!touch) sendOri(); // the pose (and arm) it left the hand in
  gripId = null;
  lockUntil = performance.now() + 700;
  // tell the TV at once; the measurement takes a moment
  link.send({ type: 'grip', down: false, lat });
  const r = touch ? swipeThrow(gripPts) : bowl.release(performance.now());
  r.spin = Math.max(-1, Math.min(1, r.spin + curveAssist * 0.48));
  bowl.cancel();
  link.send({ type: 'bowl', speed: +r.speed.toFixed(2), angle: +r.angle.toFixed(3), spin: +r.spin.toFixed(2), lat, touch, age: Math.round(Math.max(0, performance.now() - released)) });
  showThrow(r);
}

/** The game left the bowling screen with the ball still in the hand: drop it, no throw. */
function gripCancel() {
  if (gripId === null) return;
  const id = gripId;
  gripId = null;
  bowl.cancel();
  try {
    gripBall.releasePointerCapture(id);
  } catch {}
  link.send({ type: 'grip', down: false, lat: Math.round(link.lat) });
  gripIdle();
  setMeter(0);
}

function showThrow(r: BowlThrow) {
  gripBall.classList.remove('held');
  gripBall.classList.add('thrown');
  const mph = (r.speed * 2.23694).toFixed(1);
  gripLabels(mph, 'mph');
  const p = (r.speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED);
  setMeter(Math.max(0.02, p));
  popAgain(gripWrap);
  const deg = Math.round((Math.abs(r.angle) * 180) / Math.PI);
  const line = deg < 1 ? 'straight' : `${deg}° ${r.angle > 0 ? 'right' : 'left'}`;
  // the hook in proportion to the twist (and, with motion, how far the wrist turned)
  const turned = !motionOK || !r.twist ? '' : ` (${Math.round((Math.abs(r.twist) * 180) / Math.PI)}° twist)`;
  const hook = Math.abs(r.spin) < 0.05 ? 'no hook' : `hook ${Math.round(Math.abs(r.spin) * 100)}% ${r.spin > 0 ? '←' : '→'}${turned}`;
  const timing = r.releaseMs == null ? 'No peak' : `${r.releaseMs} ms after peak`;
  bowlShot.textContent = `${mph} mph · ${line} · ${hook} · ${timing}`;
  audio.swish(p);
  clearTimeout(gripIdleTimer);
  gripIdleTimer = window.setTimeout(() => {
    if (gripId === null) gripIdle();
  }, 2600);
}

// ------------------------------------------------------------------ sword duel

// Hold the GUARD pad = guard: 'guard' down, the sword guards at whatever
// angle the phone is held (streamed as 'ori'), and swings only move it. Let
// go to attack, as in Chambara — a swing then is a 'slash', a push at the
// screen a 'thrust'. Without motion: swipe the pad above the guard to slash,
// tap it to thrust, and the toggle sets the guard's angle.

let swordMeter = 0;
let meterHoldUntil = 0;
let shownLine: GuardLine | '' = '';
let shownTurn = 0;
const LINE_NAME: Record<GuardLine, string> = {
  vertical: 'vertical',
  horizontal: 'horizontal',
  rising: 'diagonal ╱',
  falling: 'diagonal ╲',
  forward: 'pointed ahead',
};

/** without motion sensors: the sword held upright or across the body (a right hand's blade points left), screen to the face */
function touchPose(): { s: Vec3; n: Vec3 } {
  if (touchGuard === 'vertical') return { s: [0, 0.25, 0.97], n: [0, -0.97, 0.25] };
  const x = prefs.handed === 'L' ? 1 : -1;
  return { s: [0.97 * x, 0.25, 0], n: [0.25 * x, -0.97, 0] };
}

/** the guard pad's sword lies as the blade does across your view, and says how */
function showGuardAngle() {
  let s: Vec3;
  if (!motionOK) s = touchPose().s;
  else if (orient.have) s = orient.devToPlayer([0, 1, 0]);
  else return;
  const { angle, line } = guardLine(s);
  // clockwise from pointing up, the nearest way round from where it is (no spin through 180°)
  let turn = Math.round(90 - (angle * 180) / Math.PI);
  turn += 360 * Math.round((shownTurn - turn) / 360);
  if (turn !== shownTurn && !motionOK) {
    shownTurn = turn;
    bladeEl.style.transform = `rotate(${turn}deg)`;
  }
  if (line !== shownLine) {
    shownLine = line;
    guardSub.textContent = LINE_NAME[line];
    guardPad.dataset.line = line;
  }
}

function setSwordMeter(v: number) {
  if (v < 0.01) v = 0; // (fall right back to empty, not stop just short of it)
  if (Math.abs(v - swordMeter) < 0.002 && v !== 0) return;
  if (v === 0 && swordMeter === 0) return;
  swordMeter = v;
  guardWrap.style.setProperty('--p', v.toFixed(3));
}

guardPad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (mode !== 'sword' || !joined) return;
  try {
    guardPad.setPointerCapture(e.pointerId);
  } catch {}
  guardPtrs.add(e.pointerId);
  if (!guarding) guardDown();
});
// held while any finger is on it: a thumb shifting its grip doesn't drop the guard
const guardLift = (e: PointerEvent) => {
  if (!guardPtrs.delete(e.pointerId) || guardPtrs.size) return;
  guardUp();
};
guardPad.addEventListener('pointerup', guardLift);
guardPad.addEventListener('pointercancel', guardLift);
guardPad.addEventListener('lostpointercapture', guardLift);
guardPad.addEventListener('contextmenu', (e) => e.preventDefault());

function guardDown() {
  guarding = true;
  for (const up of lockedBtnUps) up(); // the palm on pause as the thumb lands isn't a press
  sword.guard(true, performance.now());
  sendOri(); // the angle it went up at
  link.send({ type: 'guard', down: true, lat: Math.round(link.lat) });
  rec?.event('guard', { down: true });
  guardPad.classList.add('held');
  audio.guard();
}

function guardUp() {
  guarding = false;
  const now = performance.now();
  sword.guard(false, now);
  sendOri();
  link.send({ type: 'guard', down: false, lat: Math.round(link.lat) });
  rec?.event('guard', { down: false });
  guardPad.classList.remove('held');
  lockUntil = Math.max(lockUntil, now + 300);
}

/** The duel moved on with the guard held: let go of it. */
function guardCancel() {
  if (!guarding) return;
  const ids = [...guardPtrs];
  guardPtrs.clear();
  guardUp();
  for (const id of ids)
    try {
      guardPad.releasePointerCapture(id);
    } catch {}
}

/** A slash or a thrust — from the motion, or a swipe on the pad. Never with the guard held. */
function attack(s: SwordStrike, touch: boolean) {
  const sent = mode === 'sword' && joined && !guarding;
  if (sent) {
    sendOri(); // the pose it struck in
    // (the message leaves before anything else is done; its age — the peak was that long ago — is read
    // as late as possible, and the TV puts the strike that far back)
    link.send({ type: 'slash', kind: s.kind, dir: +s.dir.toFixed(3), power: +s.power.toFixed(2), lat: Math.round(link.lat), touch, age: Math.round(Math.max(0, performance.now() - s.t)) });
  }
  rec?.event('strike', { kind: s.kind, dir: +s.dir.toFixed(3), power: +s.power.toFixed(3), peak: +s.peak.toFixed(2), at: +s.t.toFixed(1), touch, sent });
  if (!sent) return;
  // a hand flailing after a blow isn't pressing pause
  lockUntil = Math.max(lockUntil, performance.now() + 400);
  showStrike(s);
}
sword.onStrike = (s) => attack(s, false);
// a swing that was nearly one, or one made with the guard held: say so, or it feels like the phone missed it
let hintUntil = 0;
function swordHintLine(text: string) {
  const now = performance.now();
  if (mode !== 'sword' || !joined || now < hintUntil) return;
  hintUntil = now + 900;
  swordShot.textContent = text;
  swordTv.textContent = '';
}
sword.onNear = (n) => {
  rec?.event('near', { peak: +n.peak.toFixed(2), need: +n.need.toFixed(2), dir: +n.dir.toFixed(3), at: +n.t.toFixed(1) });
  swordHintLine(`${ARROWS[(Math.round(n.dir / (Math.PI / 4)) + 8) % 8]} Swing harder!`);
  audio.tick();
};
sword.onGuarded = (s) => {
  rec?.event('guarded', { kind: s.kind, dir: +s.dir.toFixed(3), peak: +s.peak.toFixed(2), at: +s.t.toFixed(1) });
  swordHintLine('Guarding — let go of GUARD to strike');
};

const ARROWS = ['→', '↗', '↑', '↖', '←', '↙', '↓', '↘'];
function showStrike(s: SwordStrike) {
  const what = s.kind === 'thrust' ? 'THRUST' : `SLASH ${ARROWS[(Math.round(s.dir / (Math.PI / 4)) + 8) % 8]}`;
  swordShot.textContent = `${what} · ${Math.round(s.power * 100)}%`;
  swordTv.textContent = '';
  setSwordMeter(Math.max(0.04, s.power));
  meterHoldUntil = performance.now() + 600;
  popAgain(guardWrap);
  if (s.kind === 'thrust') audio.thrust(s.power);
  else audio.slash(s.power);
  haptic(0.3 + 0.5 * s.power); // (Android: every swing the phone saw, you feel)
}

swordRecenter.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (handBusy()) return;
  if (orient.calibrate()) {
    audio.select();
    showToast('Re-centered on the TV');
    sendOri();
  } else {
    audio.back();
    showToast(orient.have ? 'Point the phone at the TV, not up' : 'No motion sensor');
  }
});

// no motion sensor: swipe to slash, tap to thrust (timed by the events
// themselves: a busy main thread hands them over in bunches)
let swipeId: number | null = null;
let swipePts: SwipePoint[] = [];
const stamp = (e: PointerEvent) => (e.timeStamp > 0 && Math.abs(e.timeStamp - performance.now()) < 1000 ? e.timeStamp : performance.now());
slashZone.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (mode !== 'sword' || motionOK || !joined || swipeId !== null) return;
  swipeId = e.pointerId;
  try {
    slashZone.setPointerCapture(e.pointerId);
  } catch {}
  swipePts = [{ t: stamp(e), ...at(e) }];
  slashZone.classList.add('down');
});
slashZone.addEventListener('pointermove', (e) => {
  if (e.pointerId !== swipeId) return;
  swipePts.push({ t: stamp(e), ...at(e) });
  if (swipePts.length > 300) swipePts.splice(1, 150); // (keep the start: the stroke is measured from it)
});
const swipeEnd = (e: PointerEvent) => {
  if (e.pointerId !== swipeId) return;
  swipeId = null;
  slashZone.classList.remove('down');
  if (e.type !== 'pointerup') return; // cancelled: nothing
  swipePts.push({ t: stamp(e), ...at(e) });
  const s = swipeStrike(swipePts);
  if (s) attack(s, true);
};
slashZone.addEventListener('pointerup', swipeEnd);
slashZone.addEventListener('pointercancel', swipeEnd);
slashZone.addEventListener('lostpointercapture', swipeEnd);

function syncGuardToggle() {
  for (const b of [guardVert, guardHorz]) b.classList.toggle('on', b.dataset.g === touchGuard);
}
syncGuardToggle();
for (const b of [guardVert, guardHorz]) {
  // (not locked while guarding: flipping the guard with the other hand is the point)
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    touchGuard = b.dataset.g === 'horizontal' ? 'horizontal' : 'vertical';
    store.set('guard', touchGuard);
    syncGuardToggle();
    showGuardAngle();
    audio.tick();
    if (mode === 'sword') sendOri();
  });
}

// ------------------------------------------------------------------ archery

/** the pointer holding DRAW (the string is pulled back), or null */
let drawId: number | null = null;
let drawT0 = 0;
let drawRaf = 0;
/** no motion sensor: how far the finger has dragged since the draw began (px) */
const dragAim = { x0: 0, y0: 0, dx: 0, dy: 0 };
/** as the TV's RANGE.drawT: the ring fills as the string comes back */
const DRAW_T = 900;

function drawIdle() {
  drawPad.classList.remove('held');
  drawBig.textContent = 'DRAW';
  drawSub.textContent = motionOK ? 'hold · aim · let go' : 'hold · drag · let go';
  drawWrap.style.setProperty('--p', '0');
}

function drawMeter() {
  if (drawId === null) return;
  drawWrap.style.setProperty('--p', Math.min(1, (performance.now() - drawT0) / DRAW_T).toFixed(3));
  drawRaf = requestAnimationFrame(drawMeter);
}

drawPad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (mode !== 'bow' || locked || !joined || drawId !== null) return;
  drawId = e.pointerId;
  try {
    drawPad.setPointerCapture(e.pointerId);
  } catch {}
  for (const up of lockedBtnUps) up(); // the palm on pause as the thumb lands isn't a press
  drawT0 = performance.now();
  ({ x: dragAim.x0, y: dragAim.y0 } = at(e));
  dragAim.dx = dragAim.dy = 0;
  sendOri(); // where the aim starts from
  link.send({ type: 'draw', down: true, lat: Math.round(link.lat) });
  drawPad.classList.add('held');
  drawBig.textContent = 'AIM';
  drawSub.textContent = motionOK ? 'point · let go' : 'drag · let go';
  bowTv.textContent = '';
  audio.creak();
  cancelAnimationFrame(drawRaf);
  drawRaf = requestAnimationFrame(drawMeter);
});

drawPad.addEventListener('pointermove', (e) => {
  if (e.pointerId !== drawId) return;
  const p = at(e);
  dragAim.dx = p.x - dragAim.x0;
  dragAim.dy = p.y - dragAim.y0;
});

const drawLift = (e: PointerEvent) => {
  if (e.pointerId !== drawId) return;
  drawId = null;
  cancelAnimationFrame(drawRaf);
  sendOri(); // the aim it left the bow on
  link.send({ type: 'draw', down: false, lat: Math.round(link.lat) });
  const held = performance.now() - drawT0;
  // a hand coming off the pad after a shot isn't pressing pause
  lockUntil = Math.max(lockUntil, performance.now() + 400);
  if (held > DRAW_T * 0.25) {
    audio.twang(Math.min(1, held / DRAW_T));
    bowShot.textContent = held >= DRAW_T ? 'LOOSED · full draw' : `LOOSED · ${Math.round((held / DRAW_T) * 100)}% draw`;
    popAgain(drawWrap);
  } else bowShot.textContent = 'hold DRAW longer to shoot';
  drawIdle();
};
drawPad.addEventListener('pointerup', drawLift);
drawPad.addEventListener('pointercancel', drawLift);
drawPad.addEventListener('lostpointercapture', drawLift);
drawPad.addEventListener('contextmenu', (e) => e.preventDefault());

/** The game moved on mid-draw: let go of the string. */
function drawCancel() {
  if (drawId === null) return;
  const id = drawId;
  drawId = null;
  cancelAnimationFrame(drawRaf);
  try {
    drawPad.releasePointerCapture(id);
  } catch {}
  link.send({ type: 'draw', down: false, lat: Math.round(link.lat) });
  drawIdle();
}

// ------------------------------------------------------------------ character ability

abilBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (!joined || !abilBtn.classList.contains('ready')) return;
  link.send({ type: 'ability' });
  popAgain(abilBtn);
  haptic(0.8);
});

/** the TV's word on this player's ability: its name, colour, charge and whether it is running */
function showAbility(m: { name: string; color: string; charge: number; active: boolean }) {
  abilBtn.hidden = false;
  abilBtn.style.setProperty('--ac', m.color);
  abilFill.style.height = `${Math.round(Math.min(1, m.charge) * 100)}%`;
  abilName.textContent = m.name.toUpperCase();
  const ready = m.charge >= 1 && !m.active;
  abilSub.textContent = m.active ? 'ACTIVE!' : ready ? 'TAP!' : `${Math.round(m.charge * 100)}%`;
  abilBtn.classList.toggle('ready', ready);
  abilBtn.classList.toggle('active', m.active);
}

/**
 * A curve from the wrist: how fast the phone was rolling about its own long axis (the racket's shaft) at the
 * swing's peak, −1..1, mirrored for a left hand. Small rolls are ignored, so a normal swing stays straight.
 */
function swingCurve(sw: SwingEvent): number {
  const roll = (sw.omega?.[1] ?? 0) * detector.handed;
  const k = Math.max(-1, Math.min(1, roll / 12));
  return Math.abs(k) < 0.25 ? 0 : +(Math.sign(k) * (Math.abs(k) - 0.25) / 0.75).toFixed(2);
}

// ------------------------------------------------------------------ tap to hit

/** A stroke from a button: a solid, flat shot (motion swings still read power, spin and aim). */
function tapHit(side: 'fh' | 'bh') {
  if (!joined || (mode !== 'play' && mode !== 'bat')) return;
  emitSwing({ t: performance.now(), power: 0.72, spin: 0, peak: 14, duration: 180, side, yaw: 0, attack: 0, omega: [0, 0, 0], q: null }, true);
  haptic(0.5);
}
for (const [btn, side] of [[fhBtn, 'fh'], [bhBtn, 'bh']] as const) {
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    popAgain(btn);
    tapHit(side);
  });
}

// ------------------------------------------------------------------ practice swings

/**
 * The first time a phone joins (and from the settings any time): hold it like a racket to set
 * "straight ahead", turn the wrist so the gyro's axes lock onto the OS's orientation, then three
 * forehands and three backhands. The swings never reach the TV; they tune this phone: which hand
 * it is in (forehands read as backhands mean the other hand), and how hard this player swings
 * (the sensitivity puts their own natural swing near full power).
 */
let training = false;
let trainAt: 'hold' | 'turn' | 'fh' | 'bh' | 'done' = 'hold';
let trainPeaks: number[] = [];
let trainWrong = 0;
let trainCount = 0;
let trainTurnStart = 0;
const TRAIN_SWINGS = 3;
const TRAIN_STEPS = ['hold', 'turn', 'fh', 'bh', 'done'] as const;

function trainShow() {
  const i = TRAIN_STEPS.indexOf(trainAt);
  trainStep.textContent = trainAt === 'done' ? 'All set' : `Practice · step ${i + 1} of 4`;
  trainDots.replaceChildren();
  const side = trainAt === 'fh' ? 'FOREHAND' : 'BACKHAND';
  if (trainAt === 'hold') {
    trainTitle.textContent = 'Hold it like a racket';
    trainHint.textContent = 'Grip the bottom of the phone like a handle, screen facing you, top pointing up, and face the big screen. Then tap Ready.';
    trainGo.hidden = false;
    (trainGo.firstChild as HTMLElement).textContent = 'Ready';
  } else if (trainAt === 'turn') {
    trainTitle.textContent = 'Turn your wrist';
    trainHint.textContent = 'Slowly tip and twist the phone. The racket below should turn exactly like your hand.';
    trainGo.hidden = false;
    (trainGo.firstChild as HTMLElement).textContent = 'It follows my hand';
  } else if (trainAt === 'fh' || trainAt === 'bh') {
    trainTitle.textContent = `${TRAIN_SWINGS} ${side.toLowerCase()} swings`;
    trainHint.textContent = trainAt === 'fh'
      ? `Swing across your body from your ${prefs.handed === 'L' ? 'left' : 'right'} side, like a real forehand. Full speed.`
      : `Now swing the other way, from across your body, like a backhand.`;
    for (let k = 0; k < TRAIN_SWINGS; k += 1) trainDots.append(h('i', { class: k < trainCount ? 'on' : '' }));
    trainGo.hidden = true;
  } else {
    const k = prefs.sens;
    trainTitle.textContent = 'Tuned to your swing';
    trainHint.textContent = `${prefs.handed === 'L' ? 'Left' : 'Right'} hand · swing strength ${k > 1.1 ? 'light' : k < 0.9 ? 'big' : 'normal'}. Your normal swing now hits near full power.`;
    trainGo.hidden = false;
    (trainGo.firstChild as HTMLElement).textContent = 'Play';
  }
}

function trainStart() {
  if (!motionOK) return;
  training = true;
  trainAt = 'hold';
  trainPeaks = [];
  trainWrong = 0;
  trainCount = 0;
  // catch gentle practice swings too: the real peaks are measured in rad/s and set the tuning after
  detector.sensitivity = 1.6;
  detector.restart();
  trainPanel.hidden = false;
  trainShow();
  wakeLive();
}

function trainEnd(save: boolean) {
  training = false;
  trainPanel.hidden = true;
  if (save) store.set('trained', '1');
  detector.sensitivity = prefs.sens;
  detector.restart();
  wakeLive();
}

function trainSwing(sw: SwingEvent) {
  if (trainAt !== 'fh' && trainAt !== 'bh') return;
  if (sw.side === 'oh') return; // an overhead isn't what was asked
  if (sw.side !== trainAt) trainWrong += 1;
  trainPeaks.push(sw.peak);
  trainCount += 1;
  audio.swish(Math.min(1, sw.peak / 20));
  haptic(0.4);
  popAgain(trainHeld.wrap);
  if (trainCount < TRAIN_SWINGS) return trainShow();
  trainCount = 0;
  if (trainAt === 'fh') {
    trainAt = 'bh';
    return trainShow();
  }
  // Forehands that read as backhands (and the other way round), most of the time: the other hand.
  if (trainWrong >= TRAIN_SWINGS + 1) {
    prefs.handed = prefs.handed === 'L' ? 'R' : 'L';
    detector.handed = prefs.handed === 'L' ? -1 : 1;
    store.set('handed', prefs.handed);
    syncHandButtons();
    sendPrefs();
  }
  // Put this player's own median swing at ~85% of the full-power speed (FULL = 22 / sqrt(k)).
  const sorted = [...trainPeaks].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)] || 14;
  const k = Math.min(1.8, Math.max(0.6, ((22 * 0.85) / med) ** 2));
  prefs.sens = Math.round(k * 100) / 100;
  store.set('sens', String(prefs.sens));
  bowl.sensitivity = sword.sensitivity = prefs.sens;
  syncHandButtons();
  trainAt = 'done';
  audio.select();
  trainShow();
}

trainGo.addEventListener('click', () => {
  if (trainAt === 'hold') {
    if (!orient.calibrate()) {
      showToast(orient.have ? 'Face the big screen with the phone upright' : 'No motion sensor yet: move the phone a little');
      return;
    }
    audio.select();
    trainAt = 'turn';
    trainTurnStart = performance.now();
  } else if (trainAt === 'turn') {
    if (performance.now() - trainTurnStart < 1500) return showToast('Turn it a little longer');
    trainAt = 'fh';
    detector.restart();
  } else if (trainAt === 'done') {
    trainEnd(true);
    return;
  }
  trainShow();
});
trainSkip.addEventListener('click', () => trainEnd(true));
practiceBtn.addEventListener('click', () => {
  sheetClose.click();
  if (!motionOK) return showToast('Practice needs the motion sensor');
  trainStart();
});

// ------------------------------------------------------------------ join

let wakeLock: { release(): Promise<void> } | null = null;
async function keepAwake() {
  try {
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
    if (nav.wakeLock) wakeLock = await nav.wakeLock.request('screen');
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && joined) void keepAwake();
  wakeLive();
});

joinBtn.addEventListener('click', (event) => {
  nameInput.blur();
  window.scrollTo(0, 0);
  prefs.name = nameInput.value.trim().slice(0, 12);
  store.set('name', prefs.name);
  audio.unlock();
  // Embedded remotes can join automatically, but iOS permissions need a real tap.
  let touchOnly = store.get('input') === 'touch';
  if (partyName) {
    try { touchOnly = localStorage.getItem('player-input') === 'buttons'; } catch { /* private tab */ }
  }
  const motion = touchOnly || (!event.isTrusted && needsMotionTap())
    ? Promise.resolve(false) : requestMotion();
  void keepAwake();
  joined = true;
  root.dataset.screen = 'remote';
  root.scrollTop = 0;
  nameLabel.textContent = prefs.name || 'Player';
  setMode('wait', 'Connecting…', '');
  link.connect();
  motion.then(setMotionReady);
});

quickCenter.addEventListener('click', () => {
  if (handBusy()) return showToast('Release first, then center', 1400);
  recenterBtn.click();
});

useTouch.addEventListener('click', () => {
  if (handBusy()) return showToast('Release first, then switch', 1400);
  window.removeEventListener('devicemotion', onMotion);
  window.removeEventListener('deviceorientation', onOrient);
  firstMotion = undefined;
  clearTimeout(motionTimeout);
  swingFed = bowlFed = swordFed = false;
  motionRate = lastGyroAt = 0;
  store.set('input', 'touch');
  setMotionReady(false);
});

// Do not keep showing live readings or sending a frozen pose after a suspension.
window.setInterval(() => {
  if (!motionOK || document.hidden || performance.now() - lastGyroAt < 2500 || handBusy()) return;
  if (training) trainEnd(false);
  setMotionReady(false);
  firstMotion = () => {
    firstMotion = undefined;
    queueMicrotask(() => setMotionReady(true));
  };
}, 1000);

motionRetry.addEventListener('click', () => {
  if (handBusy()) return showToast('Release first, then switch', 1400);
  motionRetry.disabled = true;
  motionRetry.textContent = 'Checking motion…';
  requestMotion().then(setMotionReady);
});

function setMotionReady(ok: boolean) {
  motionRetry.disabled = false;
  motionRetry.hidden = ok || !window.isSecureContext || !window.DeviceMotionEvent;
  motionRetry.textContent = 'Enable motion';
  motionOK = ok;
  gyroStrip.hidden = !ok;
  if (ok) {
    store.set('input', 'motion');
    gyroRate.textContent = 'Motion on';
  }
  if (!ok && motionRetry.hidden) showToast(window.isSecureContext ? 'Swipe to play' : 'Scan the HTTPS QR code for motion', 2600);
  setMode(mode, panelTitle, panelHint, locked, panelStep);
  if (link.status === 'online') {
    link.send({ type: 'hello', name: prefs.name || 'Player', handed: prefs.handed, ver: 1, motion: motionOK, ...(prefs.look ? { look: prefs.look } : {}), demo: demoSeen() });
  }
  cancelAnimationFrame(liveRaf);
  liveRaf = 0;
  wakeLive();
  startOriStream();
  if (ok && sport === 'tennis' && !store.get('trained') && !PING_MODES.has(mode)) trainStart();
}
recenterBtn.addEventListener('click', () => {
  if (orient.calibrate()) {
    audio.select();
    showToast('Aim recentered');
  } else {
    audio.back();
    showToast(orient.have ? 'Point the phone at the screen, not up' : 'No motion sensor');
  }
});

// Also unlock audio on any later tap (iOS can suspend the context).
root.addEventListener('pointerdown', (e) => {
  if (joined && audio.ctx && audio.ctx.state !== 'running') audio.unlock();
  // a tap you can feel on everything you press (where the phone can)
  if (joined && (e.target as Element).closest?.('.pb, .grip, .guard, .toss, .gseg-btn, .sbtn button, .slash-zone')) haptic(0.3);
});

document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

if (new URLSearchParams(location.search).has('auto')) joinBtn.click();
