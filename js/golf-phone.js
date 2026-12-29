import { playtest } from './playtest.js';
import { pulse, latency, soundOn } from './phone-feedback.js';
/**
 * Paper League Golf — the phone controller.
 *
 * Builds strictly to shared/golf-protocol.js. The display is the authority;
 * this page only sends seated, sequenced inputs and renders what the display
 * says (golf:state, golf:you, golf:ack, golf:event) plus the name-keyed
 * profile (golf:joined.profile / golf:profile).
 *
 * Every typed name reaches the DOM through textContent (the h() helper) —
 * innerHTML is only used for fixed SVG art from golf-phone-art.js.
 */
import {
  EVENTS, JOIN_ERRORS, PRESETS, EMOTES, EMOTE_COOLDOWN_MS, CLUB_IDS, NAME_MAX, COSMETICS,
  RECONNECT_GRACE_MS, cleanName, escapeHtml,
} from '/AhadHashmani/shared/golf-protocol.js';
import { promotionView, upNext, CATEGORIES, PROMOTIONS } from '/AhadHashmani/shared/golf-promotions.js';
import { createSwing, spaceDown, spaceTick, spaceUp, cancel as cancelTouchSwing, swingActive } from '/AhadHashmani/shared/golf-swing.js';
import { createMotionSwing, MOTION } from '/AhadHashmani/shared/golf-motion.js';
import { createSensors } from './golf-phone-sensors.js';
import { lookOf, swatchSVG, golferSVG, clubSVG, CLUB_INFO, ICONS } from './golf-phone-art.js';

const $ = (id) => document.getElementById(id);
document.body.classList.add('phone-shell');
const params = new URLSearchParams(location.search);
const party = params.get('party');
const partySession = new URLSearchParams(location.hash.slice(1)).get('partySession');
const MOCK = params.get('mock') === '1';

/* ── small DOM helper: text only, never HTML, for anything typed ─────────── */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'svg') el.innerHTML = v; // fixed art only
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

/* ── storage (every access wrapped: private mode, blocked storage) ───────── */
const store = {
  get(k, area = 'local') { try { const v = (area === 'session' ? sessionStorage : localStorage).getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
  set(k, v, area = 'local') { try { (area === 'session' ? sessionStorage : localStorage).setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch { /* ignore */ } },
};
const SEAT_KEY = 'pl-golf-seat';
const SETTINGS_KEY = 'pl-golf-settings';
const INPUT_KEY = 'pl-golf-input';
const NAME_KEY = 'pl-golf-name';

const DEFAULT_SETTINGS = { music: 0, sfx: 60, mute: true, haptics: true, caption: 100, motionPref: 'auto', latch: false, fineAim: false };
const settings = { ...DEFAULT_SETTINGS, ...(store.get(SETTINGS_KEY) || {}) };
const inputPrefs = { input: null, handed: 'right', gentle: false, ...(store.get(INPUT_KEY) || {}) };

/* ── app state ───────────────────────────────────────────────────────────── */
const S = {
  online: false, everOnline: false, attempt: 0,
  room: String(params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
  name: store.get(NAME_KEY) || '',
  token: null, seat: null, key: null, preset: 'new-hire', look: null, benched: false,
  joined: false, joining: false, reclaiming: false, step: null, // step: 'look' | 'setup' | null
  setupStep: 'choose',
  profile: null, newUnlocks: [],
  roster: null, state: null, you: null,
  input: inputPrefs.input, motionLive: false,
  pending: new Map(), swingSeq: null, swingMsg: null, swingAt: 0,
  swingUi: { kind: 'idle', text: '' },
  overview: false, grid: false,
  lastEmoteAt: 0, rewardQueue: [], screen: null, sheet: null,
  lastSeq: 0, lastPoseAt: 0, nextCueShown: false,
};

{ // a stored seat for this room (or any room when the link has none) → auto-reclaim
  const saved = store.get(SEAT_KEY, 'session') || store.get(SEAT_KEY);
  if (saved && saved.token && (!S.room || saved.room === S.room) && Date.now() - (saved.at || 0) < 6 * 3600 * 1000) {
    S.room = saved.room; S.token = saved.token; S.name = saved.name || S.name;
  }
}

function saveSeat() {
  const v = { room: S.room, token: S.token, name: S.name, at: Date.now(), setupDone: !S.step, preset: S.preset };
  store.set(SEAT_KEY, v, 'session');
  store.set(SEAT_KEY, v);
}
function forgetSeat() { store.del(SEAT_KEY); S.token = null; }

/* ── sound + haptics (IT Department) ─────────────────────────────────────── */
const audio = {
  ctx: null, musicNodes: null,
  ensure() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { this.ctx = null; } }
    if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
    this.syncMusic();
  },
  sfx(kind) {
    if (!this.ctx || settings.mute || !settings.sfx) return;
    const v = (settings.sfx / 100) * 0.18;
    const spec = { tick: [660, 0.05], arm: [440, 0.08], hit: [180, 0.16], ok: [880, 0.12], turn: [523, 0.22], err: [150, 0.2], pop: [990, 0.06] }[kind] || [600, 0.06];
    try {
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator(); const g = this.ctx.createGain();
      o.type = kind === 'hit' ? 'triangle' : 'sine';
      o.frequency.setValueAtTime(spec[0], t);
      if (kind === 'turn') o.frequency.setValueAtTime(spec[0] * 1.5, t + 0.1);
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + spec[1]);
      o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + spec[1] + 0.02);
    } catch { /* ignore */ }
  },
  syncMusic() {
    const want = this.ctx && !settings.mute && settings.music > 0 && S.joined && document.visibilityState === 'visible';
    if (!want) { if (this.musicNodes) { try { this.musicNodes.forEach((n) => n.stop?.()); } catch { /* ignore */ } this.musicNodes = null; } return; }
    const level = (settings.music / 100) * 0.05;
    if (this.musicNodes) { this.musicNodes.gain.gain.value = level; return; }
    try { // a soft "office radio" pad: two detuned chords breathing slowly
      const g = this.ctx.createGain(); g.gain.value = level; g.connect(this.ctx.destination);
      const nodes = [261.6, 329.6, 392.0, 196.0].map((f, i) => {
        const o = this.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.detune.value = i * 4 - 6;
        const og = this.ctx.createGain(); og.gain.value = 0.25; o.connect(og).connect(g); o.start(); return o;
      });
      const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.08; const lg = this.ctx.createGain(); lg.gain.value = level * 0.6;
      lfo.connect(lg).connect(g.gain); lfo.start();
      this.musicNodes = [...nodes, lfo]; this.musicNodes.gain = g;
    } catch { this.musicNodes = null; }
  },
};
latency(document.querySelector('.topbar'));
settings.mute = !soundOn();
function buzz(pattern) {
  if (settings.haptics) pulse(Array.isArray(pattern) ? (pattern[0] > 30 ? 'big' : 'hit') : 'confirm');
}
document.addEventListener('pointerdown', () => audio.ensure(), { capture: true, passive: true });
document.addEventListener('keydown', () => audio.ensure(), { capture: true });

function applySettings() {
  document.documentElement.style.setProperty('--cap-scale', String(settings.caption / 100));
  if (settings.motionPref === 'auto') delete document.documentElement.dataset.motion;
  else document.documentElement.dataset.motion = settings.motionPref;
  try { localStorage.setItem('phone-audio', settings.mute ? 'no' : 'yes'); } catch {}
  store.set(SETTINGS_KEY, settings);
  audio.syncMusic();
}

/* ── transport ───────────────────────────────────────────────────────────── */
let socket = null;
const logPlay = playtest($('playtest'), () => socket, () => 'golf', () => S.input === 'motion' && S.motionLive);

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.append(s);
  });
}

const SEQ_KEY = 'pl-golf-seq';
function nextSeq() {
  // Strictly increasing per seat, also across a refresh/reclaim: the last seq
  // is persisted in sessionStorage with the token, and a time-based floor
  // covers blocked storage.
  const saved = store.get(SEQ_KEY, 'session');
  const persisted = saved && saved.token === S.token ? Number(saved.seq) || 0 : 0;
  S.lastSeq = Math.max(S.lastSeq + 1, persisted + 1, Math.floor((Date.now() - 1.7e12) / 10));
  store.set(SEQ_KEY, { token: S.token, seq: S.lastSeq }, 'session');
  return S.lastSeq;
}

/** Send one golf:input. Returns the message (with seq) or null when it can't go. */
function sendInput(kind, fields = {}, { track = true } = {}) {
  if (!socket || !S.online || !S.joined) return null;
  const msg = { seq: nextSeq(), kind, ...turnStamp(), ...fields };
  socket.emit(EVENTS.input, msg);
  if (track) S.pending.set(msg.seq, { kind, at: Date.now(), ...fields });
  return msg;
}

function turnStamp() {
  return { matchId: S.you?.matchId, turn: S.you?.turn, hole: S.you?.hole };
}

function sendReady(fields) {
  if (!socket || !S.online || !S.joined) return;
  socket.emit(EVENTS.ready, fields);
  if (party && window.parent !== window && typeof fields.ready === 'boolean') {
    window.parent.postMessage({ type: 'paper:pad-ready', ready: fields.ready }, location.origin);
  }
}

/* ── derived helpers ─────────────────────────────────────────────────────── */
const rosterSeat = (seat) => S.roster?.seats?.find((x) => x.seat === seat) || null;
const playerOf = (seat) => S.state?.players?.find((p) => p.seat === seat) || null;
const nameOf = (seat) => playerOf(seat)?.name || rosterSeat(seat)?.name || (seat === S.seat ? S.name : `Seat ${seat + 1}`);
const lookFor = (seat) => (seat === S.seat && S.look) ? S.look : lookOf(rosterSeat(seat)?.look ?? playerOf(seat)?.look, seat);
const myRoster = () => rosterSeat(S.seat);
const roundRunning = () => Boolean(S.state && !['lobby', 'review'].includes(S.state.phase)) || Boolean(S.roster?.running);
const ownedPresets = () => new Set(['new-hire', ...PRESETS.filter((p) => p.starter).map((p) => p.id), ...(S.profile?.owned?.presets || [])]);
const ownedCosmetics = () => new Set(S.profile?.owned?.cosmetics || []);
const isMyTurn = () => Boolean(S.you?.yourTurn) && S.you?.seat === S.seat;
const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][((n / 10) % 10 ^ 1) && n % 10] || 'th'}`;
const rel = (r) => (!Number.isFinite(Number(r)) ? '—' : Number(r) === 0 ? 'E' : Number(r) > 0 ? `+${r}` : String(r));
const placeText = (t) => (t?.dnf ? 'DNF' : Number.isFinite(Number(t?.place)) ? `${t.tied ? 'T' : ''}${t.place}` : '—');

function who(seat, { sub, size = 28 } = {}) {
  const look = lookFor(seat);
  return h('span', { class: 'who' },
    h('span', { svg: swatchSVG(look, { size, label: look.label }) }),
    h('span', {}, h('span', { class: 'nm', text: nameOf(seat) }), sub ? h('small', { text: sub }) : null));
}

/* ── screens ─────────────────────────────────────────────────────────────── */
const SCREENS = ['join', 'look', 'setup', 'lobby', 'turn', 'resolve', 'wait', 'final'];

function screenFor() {
  if (!S.joined) return 'join';
  if (S.step === 'look') return 'look';
  if (S.step === 'setup') return 'setup';
  const ph = S.state?.phase;
  if (ph === 'review') return 'final';
  const benched = Boolean(myRoster()?.benched ?? S.benched) && roundRunning();
  if (!ph || ph === 'lobby' || benched) return 'lobby';
  const mine = S.state.active === S.seat;
  if (mine && (ph === 'committed' || ph === 'moving')) return 'resolve';
  if (isMyTurn() && (ph === 'aim' || ph === 'orientation')) return 'turn';
  if (mine && S.swingSeq !== null && (ph === 'aim' || ph === 'orientation')) return 'turn';
  return 'wait';
}

function render() {
  const scr = screenFor();
  const testable = !MOCK && S.joined && !S.step;
  $('playtest').hidden = !testable;
  document.querySelector('.topbar .brand').hidden = testable;
  if (!S.joined) logPlay.stop();
  const prev = S.screen;
  for (const id of SCREENS) $(`scr-${id}`).hidden = id !== scr;
  document.body.classList.toggle('playing', scr === 'turn');
  S.screen = scr;
  renderConn();
  ({ join: renderJoin, look: renderLook, setup: renderSetup, lobby: renderLobby, turn: renderTurn, resolve: renderResolve, wait: renderWait, final: renderFinal })[scr]();
  $('offline').hidden = !(S.everOnline && !S.online && S.joined);
  $('offline-touch').hidden = S.input !== 'motion';
  setInert();
  if (prev !== scr) {
    const keep = (scr === 'turn' && activePad === turnPad) || (scr === 'setup' && (activePad === practicePad || activePad === touchPracticePad));
    if (activePad && !keep) activePad.cancel('screen');
    onScreenChange(scr, prev);
  }
}

function onScreenChange(scr, prev) {
  if (S.sheet && scr === 'turn' && S.sheet !== 'clockout') closeSheet({ restore: false });
  if (S.sheet) return;
  if (scr === 'turn') {
    turnPad.focus();
  } else if (prev !== null || scr !== 'join') {
    const hd = $(`scr-${scr}`).querySelector('h1');
    hd?.focus({ preventScroll: false });
  }
  if (scr !== 'turn' && prev === 'turn') flushRewards();
  if (scr !== 'turn' && S.rewardQueue.length) flushRewards();
  window.scrollTo(0, 0);
}

function renderConn() {
  const dot = $('conn-dot');
  let text;
  if (S.online && S.joined) text = `${S.room} · Seat ${S.seat + 1}`;
  else if (S.online) text = 'Connected';
  else if (S.everOnline) text = S.attempt ? `Reconnecting (try ${S.attempt})` : 'Reconnecting…';
  else text = 'Connecting…';
  if (MOCK) text = `Mock ${text}`;
  $('conn-text').textContent = text;
  dot.className = `dot ${S.online ? 'on' : S.everOnline ? 'warn' : ''}`;
}

/* ── 1 · join ────────────────────────────────────────────────────────────── */
const joinErr = { room: '', name: '', reclaimable: false };

function renderJoin() {
  const ri = $('room-input'), ni = $('name-input');
  if (document.activeElement !== ri && !ri.value) ri.value = S.room;
  if (document.activeElement !== ni && !ni.value) ni.value = S.name;
  $('room-err').textContent = joinErr.room;
  $('name-err').textContent = joinErr.name;
  ri.setAttribute('aria-invalid', joinErr.room ? 'true' : 'false');
  ni.setAttribute('aria-invalid', joinErr.name ? 'true' : 'false');
  $('reclaim-box').hidden = !joinErr.reclaimable;
  const busy = S.joining || S.reclaiming;
  $('join-btn').disabled = busy || !S.online;
  $('join-btn').textContent = !S.online ? 'Connecting…' : S.reclaiming ? 'Reclaiming your seat…' : S.joining ? 'Joining…' : 'Join the Meeting Room';
}

function readJoinForm() {
  const room = $('room-input').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const name = cleanName($('name-input').value);
  joinErr.room = ''; joinErr.name = ''; joinErr.reclaimable = false;
  if (room.length < 4) joinErr.room = 'Type the 4-letter room code from the big screen.';
  if (!name || [...name].length > NAME_MAX) joinErr.name = JOIN_ERRORS['bad-name'];
  return { room, name, ok: !joinErr.room && !joinErr.name };
}

$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = readJoinForm();
  if (!f.ok) { render(); (joinErr.room ? $('room-input') : $('name-input')).focus(); return; }
  S.room = f.room; S.name = f.name;
  store.set(NAME_KEY, f.name);
  // A token is only reused for the same room.
  const saved = store.get(SEAT_KEY);
  const token = saved && saved.room === f.room && saved.name && cleanName(saved.name).toLowerCase() === f.name.toLowerCase() ? saved.token : undefined;
  S.joining = true;
  socket.emit(EVENTS.join, { room: f.room, name: f.name, preset: S.preset || 'new-hire', ...(token ? { token } : {}) });
  render();
});
$('room-input').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); });
$('reclaim-btn').addEventListener('click', () => {
  const f = readJoinForm();
  if (!f.ok) { render(); return; }
  S.room = f.room; S.name = f.name; S.joining = true;
  const saved = store.get(SEAT_KEY);
  if (saved?.token && saved.room === f.room) socket.emit(EVENTS.reclaim, { room: f.room, token: saved.token, name: f.name });
  else { S.joining = false; render(); return; }
  render();
});
$('change-name-btn').addEventListener('click', () => {
  joinErr.name = ''; joinErr.reclaimable = false;
  render();
  const ni = $('name-input'); ni.focus(); ni.select();
});

/* ── 1b · look ───────────────────────────────────────────────────────────── */
function renderLook() {
  $('look-seat').textContent = S.seat === null ? '—' : String(S.seat + 1);
  $('look-name').textContent = S.name;
  const grid = $('look-grid');
  const owned = ownedPresets();
  const sig = `${[...owned].join()}|${S.preset}|${S.look?.pattern}`;
  if (grid.dataset.sig === sig) return;
  grid.dataset.sig = sig;
  grid.replaceChildren(...PRESETS.filter((p) => owned.has(p.id)).map((p) => {
    const sel = p.id === S.preset;
    return h('button', {
      type: 'button', class: 'look', role: 'radio', 'aria-checked': sel ? 'true' : 'false', tabindex: sel ? '0' : '-1',
      'data-preset': p.id, onclick: () => { S.preset = p.id; render(); grid.querySelector(`[data-preset="${p.id}"]`)?.focus(); },
      onkeydown: radioKeys,
    }, h('span', { svg: golferSVG(p.id, S.look, { size: 64 }) }), h('span', { text: p.name }), h('small', { text: p.starter ? `${S.look?.label || 'Seat'} starter` : 'Unlocked' }));
  }));
}
function radioKeys(e) {
  const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  if (!(e.key in keys)) return;
  e.preventDefault();
  const items = [...e.currentTarget.parentElement.querySelectorAll('[role="radio"]:not([aria-disabled="true"])')];
  const i = items.indexOf(e.currentTarget);
  const next = items[(i + keys[e.key] + items.length) % items.length];
  next?.click(); next?.focus();
}
$('look-next').addEventListener('click', () => {
  if (S.setupDoneOnce && S.input) {
    S.step = null;
    sendReady({ preset: S.preset });
  } else {
    S.step = 'setup';
    S.setupStep = 'choose';
  }
  saveSeat();
  render();
});

/* ── 2 · input setup ─────────────────────────────────────────────────────── */
const sensors = createSensors();
const motion = createMotionSwing({ handed: inputPrefs.handed, gentle: inputPrefs.gentle, adaptivePlane: true,
  config: {
    // full power takes a real full backswing; small strokes stay small (curved), every real swing hits at least 12 %
    fullBack: 135, fullBackPutter: 95, powerCurve: 1.6, powerCurvePutter: 1.7, powerFloor: 0.12, powerFloorPutter: 0.02,
    // the putter: a wide, gentle range and no overhit, so a firm stroke doesn't fly past the cup
    maxPowerPutter: 1,
    // past full, power keeps climbing to 130 % with only a light accuracy cost
    maxPower: 1.3, overSlope: 0.75, overErrSlope: 1.2, overErrMax: 0.3,
    minBackMs: 160, maxForwardMs: 1600, strikeShare: 0.8, stillRate: 40,
  },
});

const SETUP_TITLES = {
  choose: ['How do you want to ', 'swing', '?'], probe: ['Checking ', 'motion', ''], 'motion-fail': ['Motion ', 'unavailable', ''],
  calibrate: ['Calibrate your ', 'stance', ''], 'motion-options': ['Your ', 'swing', ' settings'], practice: ['One ', 'practice', ' swing'],
  'touch-intro': ['Touch ', 'controls', ''],
};
function renderSetup() {
  for (const el of document.querySelectorAll('#scr-setup .setup-step')) el.hidden = el.dataset.step !== S.setupStep;
  const [a, b, c] = SETUP_TITLES[S.setupStep] || SETUP_TITLES.choose;
  $('setup-h').replaceChildren(a, h('em', { text: b }), c);
  if (S.setupStep === 'motion-options') {
    for (const r of document.querySelectorAll('input[name="handed"]')) r.checked = r.value === inputPrefs.handed;
    $('gentle-toggle').checked = inputPrefs.gentle;
  }
  if (S.setupStep === 'touch-intro') $('latch-toggle').checked = settings.latch;
  practicePad.refresh(); touchPracticePad.refresh();
}
function setSetupStep(step) {
  S.setupStep = step;
  render();
  const first = document.querySelector(`#scr-setup .setup-step[data-step="${step}"] button, #scr-setup .setup-step[data-step="${step}"] input`);
  if (step === 'motion-fail') $('motion-fail-text').focus?.();
  else if (step !== 'probe') first?.focus();
}

const FAIL_TEXT = {
  insecure: 'Motion needs a secure page (https://). Open the https link from the QR code on the big screen — or use touch, which works everywhere.',
  denied: 'Motion access was declined. On iPhone: Settings → Apps → Safari → Motion & Orientation Access, then reload. Touch works right now.',
  unsupported: 'This browser has no motion sensors. Use touch instead.',
  none: 'No motion readings arrived within 1.5 seconds. Some browsers and laptops block or lack sensors. Use touch, or try again.',
  'no-gyro': 'Your phone reports movement but not rotation (no gyroscope readings), so motion swings would be unreliable. Use touch instead.',
  slow: 'Motion readings are arriving too slowly for a reliable swing. Use touch, or try again.',
};

/** Must run from a tap: iOS only resolves the permission prompt inside the gesture. */
let setupRun = 0;
async function enableMotion({ fromSettings = false } = {}) {
  if (activePad) activePad.cancel('mode');
  if (fromSettings) { S.step = 'setup'; S.setupFromSettings = true; }
  const run = ++setupRun;
  setSetupStep('probe');
  $('probe-note').textContent = 'Hold upright and still, screen facing you…';
  const r = await sensors.request();
  if (run !== setupRun) {
    if (S.input === 'touch' && !S.step) sensors.stop();
    return;
  }
  if (!r.ok) return motionFailed(r.reason, fromSettings);
  const [p, samples] = await Promise.all([sensors.probe(1100), sensors.capture(1100)]);
  if (run !== setupRun || S.step !== 'setup') return;
  if (!p.ok) return motionFailed(p.reason, fromSettings, p);
  S.motionLive = true;
  const result = motion.calibrate(samples);
  samples.length = 0;
  if (result.ok && !result.flat) {
    buzz(15);
    setSetupStep('motion-options');
    return true;
  }
  setSetupStep('calibrate');
  $('cal-note').textContent = result.flat ? 'Lift the top edge, then try again.' : 'Hold still and tap Calibrate.';
  $('cal-fill').style.width = '0%';
  return true;
}
function motionFailed(reason, fromSettings, probe) {
  S.motionLive = false;
  let text = FAIL_TEXT[reason] || FAIL_TEXT.none;
  if (reason === 'slow' && probe?.hz) text = `Motion readings arrive about ${probe.hz} times a second — too slow for a reliable swing. Use touch, or try again.`;
  $('motion-fail-text').textContent = text;
  $('motion-fail-text').setAttribute('tabindex', '-1');
  setSetupStep('motion-fail');
  return false;
}

$('pick-motion').addEventListener('click', () => enableMotion());
$('motion-retry').addEventListener('click', () => enableMotion());
$('touch-tutorial').addEventListener('click', () => setSetupStep('touch-intro'));
$('pick-touch').addEventListener('click', chooseTouch);
$('turn-input').addEventListener('click', () => {
  if (S.input === 'motion') chooseTouch();
  else enableMotion({ fromSettings: true });
});
for (const b of document.querySelectorAll('[data-action="use-touch"]')) b.addEventListener('click', () => chooseTouch());
$('touch-try-motion').addEventListener('click', () => enableMotion());

function chooseTouch() {
  setInputMode('touch');
  if (S.step === 'setup') finishSetup();
  else render();
}

function setInputMode(mode) {
  if (mode === 'touch') {
    setupRun++;
    sensors.stop();
    S.motionLive = false;
  }
  const changed = S.input !== mode;
  S.input = mode;
  inputPrefs.input = mode;
  store.set(INPUT_KEY, inputPrefs);
  if (activePad) activePad.cancel('mode');
  if (changed && S.joined && !S.step) {
    sendReady({ input: mode });
    sendInput('mode', { input: mode }, { track: false });
  }
  turnPad.refresh(); practicePad.refresh();
}

$('cal-start').addEventListener('click', async () => {
  const run = ++setupRun;
  const btn = $('cal-start');
  btn.disabled = true;
  $('cal-note').textContent = 'Hold still…';
  const fill = $('cal-fill');
  const t0 = performance.now();
  const tick = () => { if (run !== setupRun) return; const u = Math.min(1, (performance.now() - t0) / 1200); fill.style.width = `${u * 100}%`; if (u < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  let samples = await sensors.capture(1200);
  btn.disabled = false;
  if (run !== setupRun) return;
  const r = motion.calibrate(samples);
  samples.length = 0; samples = null; // raw readings are discarded right away
  if (r.ok) {
    $('cal-note').textContent = r.flat ? 'Calibrated — but the phone looked flat. Hold it upright like a club grip for best results.' : 'Calibrated. Nice and still.';
    buzz(15);
    setTimeout(() => { if (run === setupRun) setSetupStep('motion-options'); }, r.flat ? 1300 : 200);
  } else {
    fill.style.width = '0%';
    $('cal-note').textContent = r.reason === 'moving' ? 'That moved a little. Grip firmly, stay still, and try again.' : 'Not enough readings arrived. Try again, or use touch.';
    btn.focus();
  }
});
for (const r of document.querySelectorAll('input[name="handed"]')) r.addEventListener('change', () => { inputPrefs.handed = r.value; motion.set({ handed: r.value }); store.set(INPUT_KEY, inputPrefs); });
$('gentle-toggle').addEventListener('change', (e) => { inputPrefs.gentle = e.target.checked; motion.set({ gentle: e.target.checked }); store.set(INPUT_KEY, inputPrefs); });
$('to-practice').addEventListener('click', () => { setInputMode('motion'); $('practice-feedback').textContent = ''; setSetupStep('practice'); practicePad.focus(); });
$('latch-toggle').addEventListener('change', (e) => { settings.latch = e.target.checked; applySettings(); touchPracticePad.refresh(); turnPad.refresh(); });

function finishSetup() {
  S.step = null;
  // The first setup ends with Ready; a later change (from the IT Department) only updates the input.
  if (S.setupFromSettings || S.setupDoneOnce) sendReady({ input: S.input || 'touch' });
  else sendReady({ ready: true, preset: S.preset, input: S.input || 'touch' });
  S.setupFromSettings = false; S.setupDoneOnce = true;
  saveSeat();
  render();
}
for (const id of ['setup-done', 'motion-ready']) $(id).addEventListener('click', () => { setInputMode('motion'); finishSetup(); });
$('touch-done').addEventListener('click', () => { setInputMode('touch'); finishSetup(); });

/* ── the main control (touch hold / latch, or motion hold & swing) ───────── */
let activePad = null;

const CANCEL_TEXT = {
  released: 'Cancelled — you let go before the forward swing. No shot.',
  cancelled: 'Cancelled. No shot.',
  tap: 'Too short to count. Hold a little longer.',
  'wrong-way': 'That went forward first. Take the phone back first — or check left/right-handed in the IT Department.',
  'too-slow': 'Too slow to count as a swing. Swing through your start position a little more briskly.',
  'sensor-gap': 'Motion readings paused, so the swing was cancelled.',
  timeout: 'Held too long without a swing. Hold again when ready.',
  orientation: 'The screen rotated, so the swing was cancelled. Hold again when ready.',
  hidden: 'The page was hidden, so the swing was cancelled.',
  sheet: 'Cancelled while a sheet opened.',
  disconnected: 'Connection dropped — swing cancelled. No shot was sent.',
  mode: 'Input changed — swing cancelled.',
  screen: 'Cancelled.',
};

function accuracyWords(a) {
  if (Math.abs(a) < 0.08) return 'right on line';
  const side = a > 0 ? 'right' : 'left';
  return Math.abs(a) < 0.3 ? `drifts a little ${side}` : `drifts well ${side}`;
}

function createPad(wrap, opts) {
  const cancelBtn = h('button', { type: 'button', class: 'pad-cancel', hidden: true, text: 'Cancel (slide here or press Esc)' });
  const meter = h('i', { class: 'meter' });
  const label = h('b', { text: 'Swing' });
  const small = h('small', { text: '' });
  const pad = h('div', { class: 'pad', role: 'button', tabindex: '0', 'aria-describedby': '' },
    h('span', { class: 'full-line', 'aria-hidden': 'true' }, h('span', { text: 'FULL' })), meter, label, small);
  wrap.replaceChildren(cancelBtn, pad);

  const P = {
    active: false, kind: null, swing: createSwing(), pointerId: null, overCancel: false,
    raf: 0, unsub: null, latchedRun: false, keyHeld: false,
    mode() { return opts.mode(); },
    latched() { return this.mode() === 'motion' || (this.mode() === 'touch' && settings.latch); },
    enabled() { return opts.enabled(); },
    focus() { pad.focus({ preventScroll: true }); },
    setMeter(v, over) {
      meter.style.height = `${Math.max(0, Math.min(1.3, v)) / 1.3 * 100}%`;
      pad.classList.toggle('over', Boolean(over));
      pad.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    },
    refresh() {
      const en = this.enabled();
      const m = this.mode();
      pad.classList.toggle('motion', m === 'motion');
      pad.setAttribute('aria-disabled', en ? 'false' : 'true');
      if (this.active) return;
      this.setMeter(0, false);
      cancelBtn.hidden = true;
      if (!en) { label.textContent = opts.disabledLabel?.() || 'Wait'; small.textContent = opts.disabledText?.() || ''; return; }
      if (m === 'motion' && !S.motionLive) { label.textContent = 'Resume motion'; small.textContent = 'Tap to turn the motion sensors back on'; return; }
      if (m === 'motion') { label.textContent = 'Tap, then swing'; small.textContent = 'Tap once, take the phone back and swing through. No need to hold.'; return; }
      if (this.latched()) { label.textContent = 'Tap to start'; small.textContent = 'Tap again to strike · Cancel any time'; return; }
      label.textContent = 'Hold for power'; small.textContent = 'Let go to strike · slide onto Cancel to stop';
    },
    start(t) {
      if (this.active || !this.enabled()) return false;
      const m = this.mode();
      if (m === 'motion' && !S.motionLive) { resumeMotion(); return false; }
      this.active = true; this.kind = m; activePad = this;
      pad.classList.add('active'); cancelBtn.hidden = false; cancelBtn.classList.remove('hot');
      if (m === 'touch') {
        this.swing = createSwing();
        spaceDown(this.swing, t);
        label.textContent = this.latched() ? 'Tap to strike' : 'Building…';
        small.textContent = this.latched() ? 'Same power curve · Cancel above' : 'Let go to strike';
        const loop = () => {
          if (!this.active) return;
          const v = spaceTick(this.swing, performance.now());
          this.setMeter(v, v > 1);
          label.textContent = `${Math.round(v * 100)}%`;
          opts.onPose?.(v);
          this.raf = requestAnimationFrame(loop);
        };
        this.raf = requestAnimationFrame(loop);
      } else {
        motion.set({ handed: inputPrefs.handed, gentle: inputPrefs.gentle, club: opts.club?.() || 'iron' });
        this.handle(motion.arm(t));
        let last = performance.now();
        this.back = 0;
        this.unsub = sensors.subscribe((s) => {
          if (s.rotationRate && Object.values(s.rotationRate).some(Number.isFinite)) last = performance.now();
          this.handle(motion.sample(s, inputPrefs.handed));
        });
        this.watch = setInterval(() => {
          if (performance.now() - last < 650) {
            if (performance.now() - S.lastPoseAt > 180) opts.onPose?.(this.back);
            return;
          }
          logPlay.record('stalled');
          this.cancel('cancelled');
          chooseTouch();
          toast({ title: 'Switched to touch', text: 'Motion stopped. No shot taken. Hold and release to swing.' });
        }, 200);
        label.textContent = 'Swing!';
        small.textContent = 'Take the phone back, then swing through · Cancel above';
      }
      buzz(8); audio.sfx('arm');
      opts.onArm?.();
      return true;
    },
    handle(events) {
      for (const e of events) {
        if (!this.active) return;
        if (e.type === 'backswing') {
          this.back = e.backswing;
          this.setMeter(e.backswing, e.backswing > 1);
          if (e.backswing > 0.02) label.textContent = `${Math.round(e.backswing * 100)}%`;
          opts.onPose?.(e.backswing);
        } else if (e.type === 'commit') {
          this.finish();
          opts.onCommit({ power: e.power, accuracy: e.accuracy, tempo: e.tempo, source: 'motion' });
        } else if (e.type === 'cancel') {
          this.finish();
          opts.onCancel(e.reason);
        }
      }
    },
    strike(t) {
      if (!this.active) return;
      if (this.kind === 'touch') {
        const r = spaceUp(this.swing, t);
        this.finish();
        if (r.commit) opts.onCommit({ power: r.commit.power, accuracy: r.commit.accuracy, tempo: r.commit.tempo, source: 'touch' });
        else opts.onCancel('tap');
      } else {
        // Motion swings strike by themselves; a second tap while armed just cancels.
        this.cancel('cancelled');
      }
    },
    cancel(reason = 'cancelled') {
      if (!this.active) return;
      if (this.kind === 'touch') cancelTouchSwing(this.swing, reason);
      else motion.cancel(reason);
      this.finish();
      opts.onCancel(reason);
    },
    finish() {
      this.active = false;
      clearInterval(this.watch);
      cancelAnimationFrame(this.raf);
      this.unsub?.(); this.unsub = null;
      this.pointerId = null; this.overCancel = false; this.keyHeld = false;
      pad.classList.remove('active', 'over');
      if (activePad === this) activePad = null;
      this.refresh();
    },
  };

  const inCancel = (x, y) => { const r = cancelBtn.getBoundingClientRect(); return !cancelBtn.hidden && x >= r.left && x <= r.right && y >= r.top - 12 && y <= r.bottom + 12; };
  pad.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    if (!P.enabled()) return;
    if (P.mode() === 'motion' && !S.motionLive) { resumeMotion(); return; }
    if (P.latched()) return; // latched works on click
    if (P.start(performance.now())) { P.pointerId = e.pointerId; try { pad.setPointerCapture(e.pointerId); } catch { /* ignore */ } }
  });
  pad.addEventListener('pointermove', (e) => {
    if (!P.active || e.pointerId !== P.pointerId) return;
    P.overCancel = inCancel(e.clientX, e.clientY);
    cancelBtn.classList.toggle('hot', P.overCancel);
    if (P.overCancel) small.textContent = 'Let go to cancel';
  });
  pad.addEventListener('pointerup', (e) => {
    if (!P.active || e.pointerId !== P.pointerId) return;
    if (P.overCancel || inCancel(e.clientX, e.clientY)) P.cancel('cancelled');
    else P.strike(performance.now());
  });
  pad.addEventListener('pointercancel', (e) => { if (P.active && e.pointerId === P.pointerId) P.cancel('cancelled'); });
  pad.addEventListener('lostpointercapture', (e) => { if (P.active && e.pointerId === P.pointerId && P.kind === 'touch') P.cancel('cancelled'); });
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  pad.addEventListener('click', () => {
    if (!P.latched() || P.pointerId !== null) return;
    if (P.active) P.strike(performance.now()); else P.start(performance.now());
  });
  pad.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (P.active) { e.preventDefault(); P.cancel('cancelled'); } return; }
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;
    if (P.mode() === 'motion' && !S.motionLive) { resumeMotion(); return; }
    if (P.latched()) { if (P.active) P.strike(performance.now()); else P.start(performance.now()); return; }
    if (!P.active && P.start(performance.now())) P.keyHeld = true;
  });
  pad.addEventListener('keyup', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && P.active && P.keyHeld && !P.latched()) { e.preventDefault(); P.strike(performance.now()); }
  });
  pad.addEventListener('blur', () => { if (P.active && P.keyHeld) P.cancel('cancelled'); });
  cancelBtn.addEventListener('click', () => P.cancel('cancelled'));
  pad.setAttribute('aria-label', 'Main swing control');
  pad.setAttribute('aria-roledescription', 'swing control');
  P.refresh();
  return P;
}

async function resumeMotion() {
  const run = ++setupRun;
  const r = await sensors.request();
  if (run !== setupRun) {
    if (S.input === 'touch' && !S.step) sensors.stop();
    return;
  }
  const p = r.ok ? await sensors.probe(1500) : { ok: false, reason: r.reason };
  if (run !== setupRun) return;
  S.motionLive = Boolean(p.ok);
  if (!p.ok) toast({ title: 'Motion unavailable', text: `${FAIL_TEXT[p.reason] || FAIL_TEXT.none}`, action: { label: 'Switch to touch', fn: () => setInputMode('touch') } });
  turnPad.refresh(); practicePad.refresh();
  render();
}

// Setup practice pads (local only — nothing is sent).
const practicePad = createPad($('practice-pad-wrap'), {
  mode: () => 'motion', enabled: () => S.screen === 'setup' && S.setupStep === 'practice' && !S.sheet,
  club: () => 'iron',
  onCommit: (c) => { $('practice-feedback').textContent = `Power ${Math.round(c.power * 100)}% · ${accuracyWords(c.accuracy)}${c.tempo > MOTION.tempoFast ? ' · a bit of a flick' : c.tempo < MOTION.tempoSlow ? ' · a touch slow' : ''}. Nice — try again or tap “I'm ready”.`; buzz([10, 30, 20]); audio.sfx('hit'); },
  onCancel: (r) => { $('practice-feedback').textContent = CANCEL_TEXT[r] || CANCEL_TEXT.cancelled; },
});
const touchPracticePad = createPad($('touch-pad-wrap'), {
  mode: () => 'touch', enabled: () => S.screen === 'setup' && S.setupStep === 'touch-intro' && !S.sheet,
  onCommit: (c) => { $('touch-feedback').textContent = `Power ${Math.round(c.power * 100)}%${c.power > 1 ? ' — overhit: extra distance, pulls left' : ''}. Practice only — nothing was sent.`; buzz([10, 30, 20]); audio.sfx('hit'); },
  onCancel: (r) => { $('touch-feedback').textContent = CANCEL_TEXT[r] || CANCEL_TEXT.cancelled; },
});

/* ── 3 · active turn ─────────────────────────────────────────────────────── */
let gestureStamp = null;

const turnPad = createPad($('turn-pad-wrap'), {
  mode: () => S.input || 'touch',
  enabled: () => S.screen === 'turn' && !S.sheet && S.online && isMyTurn() && S.you?.canSwing !== false && S.swingSeq === null,
  club: () => S.you?.club || 'iron',
  disabledLabel: () => (S.swingSeq !== null ? 'Sent' : !S.online ? 'Offline' : 'Wait'),
  disabledText: () => (S.swingSeq !== null ? 'Waiting for the big screen…' : S.sheet ? 'Close the sheet to swing' : isMyTurn() ? 'The big screen is getting ready' : 'Not your turn yet'),
  onArm: () => { S.lastPoseAt = -Infinity; gestureStamp = turnStamp(); if (!sendInput('arm', gestureStamp, { track: false })) gestureStamp = null; setSwingUi('armed', S.input === 'motion' ? 'Armed — take it back, then swing through.' : 'Building power…'); },
  onPose: (v) => {
    const now = performance.now();
    if (now - S.lastPoseAt < 32) return; // roughly 30 Hz
    S.lastPoseAt = now;
    if (!gestureStamp) return;
    sendInput('pose', { ...gestureStamp, backswing: Math.max(0, Math.min(1.3, Math.round(v * 1000) / 1000)) }, { track: false });
  },
  onCommit: (c) => commitSwing(c),
  onCancel: (reason) => {
    logPlay.record('cancel');
    if (gestureStamp) sendInput('cancel', gestureStamp, { track: false });
    gestureStamp = null;
    setSwingUi('cancel', CANCEL_TEXT[reason] || CANCEL_TEXT.cancelled);
    if (reason !== 'screen') audio.sfx('tick');
  },
});

function commitSwing(c) {
  const stamp = gestureStamp;
  gestureStamp = null;
  if (!stamp) return;
  const power = Math.max(0, Math.min(1.3, c.power));
  const accuracy = Math.max(-1, Math.min(1, c.accuracy));
  const msg = sendInput('swing', { power, accuracy, source: c.source, practice: Boolean(S.you?.practice), ...stamp });
  buzz([12, 30, 30]); audio.sfx('hit');
  if (!msg) { setSwingUi('bad', 'Not sent — the connection dropped. Swing again when reconnected.'); return; }
  logPlay.record('swing');
  S.swingSeq = msg.seq; S.swingMsg = msg; S.swingAt = Date.now();
  setSwingUi('sent', `Sending… power ${Math.round(power * 100)}%${power > 1 ? ' (overhit)' : ''}`);
  setTimeout(() => { // one idempotent retry with the same seq
    if (S.swingSeq === msg.seq && S.online && socket) { socket.emit(EVENTS.input, msg); setSwingUi('sent', 'Still waiting for the big screen…'); }
  }, 4000);
  render();
}

function setSwingUi(kind, text) {
  S.swingUi = { kind, text };
  const el = $('swing-state');
  el.textContent = text;
  el.className = `swing-state caption-text ${kind === 'ok' ? 'good' : kind === 'bad' ? 'bad' : ''}`;
}

let clubsSig = '';
function renderTurn() {
  const st = S.state || {}, you = S.you || {};
  const hole = st.hole || {};
  const holeTxt = `Hole ${hole.number ?? (Number.isInteger(st.holeIndex) ? st.holeIndex + 1 : '—')}${st.holeCount ? ` of ${st.holeCount}` : ''}${hole.par ? ` · Par ${hole.par}` : ''}`;
  $('turn-hole').textContent = holeTxt;
  $('turn-input').textContent = S.input === 'motion' ? 'Use touch' : 'Use motion';
  $('turn-status').textContent = st.status || 'Ready to swing';

  // clubs
  const ids = (Array.isArray(you.clubs) && you.clubs.length ? you.clubs.map((c) => c.id) : CLUB_IDS).filter((id) => CLUB_IDS.includes(id));
  const clubs = $('clubs');
  const sig = ids.join();
  if (sig !== clubsSig) {
    clubsSig = sig;
    clubs.replaceChildren(...ids.map((id) => h('button', {
      type: 'button', class: 'club', role: 'radio', 'data-club': id, 'aria-checked': 'false', tabindex: '-1',
      onclick: () => pickClub(id), onkeydown: radioKeys,
    }, h('span', { svg: clubSVG(id, 36) }), h('span', { text: CLUB_INFO[id].name.replace(/^The /, '') }), h('span', { class: 'sugg', hidden: true, text: 'Suggested' }))));
  }
  const cur = you.club || ids[0];
  const pendingClub = [...S.pending.values()].find((p) => p.kind === 'club')?.club;
  for (const b of clubs.children) {
    const id = b.dataset.club;
    const on = id === (pendingClub || cur);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
    b.classList.toggle('pending', id === pendingClub);
    b.querySelector('.sugg').hidden = id !== you.suggested;
    const info = CLUB_INFO[id];
    const range = you.clubs?.find((c) => c.id === id)?.range;
    b.setAttribute('aria-label', `${info.name} (${id}): ${info.object}, ${info.role}${range ? `, range ${range}` : ''}${id === you.suggested ? ', suggested' : ''}`);
  }
  const info = CLUB_INFO[pendingClub || cur] || CLUB_INFO.iron;
  const range = you.clubs?.find((c) => c.id === (pendingClub || cur))?.range;
  const note = $('club-note');
  $('turn-last-hit').textContent = you.lastHit ? `Last hit · ${you.lastHit}` : '';
  note.replaceChildren(h('b', { text: info.name }), ` — ${pendingClub || cur}: ${info.object.toLowerCase()}, ${info.role.toLowerCase()}${range ? ` · ${range}` : ''}${you.lie ? ` · Lie: ${you.lie}` : ''}${you.carryNote ? ` · ${you.carryNote}` : ''}`);

  // aim
  const a = Number(you.aimDeg);
  $('aim-read').textContent = !Number.isFinite(a) ? 'Aim —' : Math.abs(a) < 0.05 ? 'Aim straight' : `Aim ${Math.abs(a).toFixed(1)}° ${a > 0 ? 'right' : 'left'}`;
  $('aim-fine').setAttribute('aria-pressed', settings.fineAim ? 'true' : 'false');

  // toggles
  const pend = (k) => [...S.pending.values()].some((p) => p.kind === k);
  setTog('tog-practice', Boolean(you.practice), pend('practice'));
  setTog('tog-overview', S.overview, pend('overview'));
  setTog('tog-grid', S.grid, pend('grid'));

  // state line
  if (S.swingUi.kind === 'idle' || !$('swing-state').textContent) {
    const strokes = playerOf(S.seat)?.holeStrokes;
    setSwingUi('idle', you.result?.text || `${you.perk ? `${you.perk} · ` : ''}Stroke ${Number.isFinite(strokes) ? strokes + 1 : 1}${you.practice ? ' · practice swings do not count' : ''}`);
  }
  turnPad.refresh();
}
function setTog(id, on, pending) {
  const b = $(id);
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.classList.toggle('pending', pending);
}

function pickClub(id) {
  if (!isMyTurn() || turnPad.active) return;
  if (id === S.you?.club) return;
  sendInput('club', { club: id });
  audio.sfx('tick');
  render();
  $('clubs').querySelector(`[data-club="${id}"]`)?.focus();
}

// Aim: a tap is one step; holding repeats; "Fine" makes each step small.
const AIM_STEP = 0.035, AIM_FINE = 0.006; // radians per step (display bearing units)
function aimButton(btn, dir) {
  let timer = 0, rep = 0;
  const step = () => { if (isMyTurn() && !turnPad.active) { sendInput('aim', { delta: dir * (settings.fineAim ? AIM_FINE : AIM_STEP) }, { track: false }); audio.sfx('tick'); } };
  const stop = () => { clearTimeout(timer); clearInterval(rep); timer = 0; rep = 0; btn.classList.remove('held'); };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (S.sheet) return;
    btn.classList.add('held');
    step();
    timer = setTimeout(() => { rep = setInterval(step, 90); }, 380);
    try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) btn.addEventListener(ev, stop);
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(); } });
  btn.addEventListener('click', (e) => { if (e.detail === 0) step(); }); // assistive-tech activation
}
aimButton($('aim-left'), -1);
aimButton($('aim-right'), 1);
$('aim-fine').addEventListener('click', () => { settings.fineAim = !settings.fineAim; applySettings(); render(); });
$('tog-practice').addEventListener('click', () => { if (isMyTurn()) { sendInput('practice', { on: !S.you?.practice }); render(); } });
$('tog-overview').addEventListener('click', () => { S.overview = !S.overview; sendInput('overview', { on: S.overview }); render(); });
$('tog-grid').addEventListener('click', () => { S.grid = !S.grid; sendInput('grid', { on: S.grid }); render(); });

/* ── 4 · resolving ───────────────────────────────────────────────────────── */
function renderResolve() {
  const t = S.you?.result?.text || (S.swingUi.kind === 'ok' ? 'Shot accepted. Watch the big screen.' : 'Watch the big screen.');
  $('resolve-text').textContent = t;
}

/* ── lobby ───────────────────────────────────────────────────────────────── */
function meCard() {
  const preset = PRESETS.find((p) => p.id === (myRoster()?.preset || S.preset)) || PRESETS[0];
  return [h('span', { svg: golferSVG(preset.id, S.look, { size: 70 }) }),
    h('div', {}, h('p', { class: 'kicker', text: `Seat ${S.seat + 1} · ${S.input === 'motion' ? 'Motion' : 'Touch'} input` }),
      h('h2', { text: S.name }), h('p', { class: 'help', text: `${preset.name} · ${S.look?.label || ''}` }))];
}
function quickButtons(container, list) {
  container.replaceChildren(...list.map(([label, fn]) => h('button', { type: 'button', class: 'btn', text: label, onclick: (e) => fn(e.currentTarget) })));
}
const QUICK = [['Scorecard', (b) => openSheet('scorecard', b)], ['Promotions', (b) => openSheet('promotions', b)], ['Dress Code', (b) => openSheet('dress', b)], ['Paper Trail', (b) => openSheet('trail', b)]];

function renderLobby() {
  $('lobby-me').replaceChildren(...meCard());
  $('lobby-room').textContent = S.room;
  const me = myRoster();
  const running = roundRunning();
  const benched = Boolean(me?.benched ?? S.benched) && running;
  $('lobby-note').textContent = benched
    ? "You're in for the next round. A round is in progress — watch the big screen; your seat joins the Follow-Up Meeting."
    : 'When everyone is ready, the host starts the round on the big screen.';
  const ul = $('lobby-roster');
  ul.replaceChildren(...(S.roster?.seats || []).map((s) => h('li', { class: s.seat === S.seat ? 'me' : '' },
    who(s.seat, { sub: s.seat === S.seat ? 'You' : (s.input === 'motion' ? 'Motion' : 'Touch') }),
    h('span', { class: `tag ${!s.connected ? 'off' : s.benched ? '' : s.ready ? 'ok' : ''}`, text: !s.connected ? 'Away' : s.benched ? 'Next round' : s.ready ? 'Ready' : 'Not ready' }))));
  const ready = Boolean(me?.ready);
  const rb = $('ready-toggle');
  rb.hidden = benched;
  rb.textContent = ready ? '✓ Ready — tap to un-ready' : "I'm ready";
  rb.setAttribute('aria-pressed', ready ? 'true' : 'false');
  rb.classList.toggle('ok', ready);
  rb.classList.toggle('primary', !ready);
  if (!$('lobby-quick').childElementCount) quickButtons($('lobby-quick'), [['Change look', () => { S.step = 'look'; render(); }], ...QUICK, ['IT Department', (b) => openSheet('settings', b)]]);
}
$('ready-toggle').addEventListener('click', () => { sendReady({ ready: !myRoster()?.ready, preset: S.preset, input: S.input || 'touch' }); });

/* ── 5 · waiting ─────────────────────────────────────────────────────────── */
let emotesSig = null; // null until first render: a new profile's empty signature is '' too
function renderWait() {
  const st = S.state || {};
  const hole = st.hole || {};
  $('wait-hole').textContent = `Hole ${hole.number ?? '—'}${st.holeCount ? ` of ${st.holeCount}` : ''}${hole.par ? ` · Par ${hole.par}` : ''}${hole.floor ? ` · Floor ${hole.floor}` : ''}`;
  const active = st.active;
  $('wait-h').textContent = Number.isInteger(active) ? (active === S.seat ? 'You are playing' : 'Now playing') : (st.phase === 'holeResult' ? 'Hole result' : 'Between shots');
  $('wait-now').replaceChildren(Number.isInteger(active) ? who(active, { size: 36, sub: st.status || '' }) : h('span', { class: 'help', text: st.status || 'Watch the big screen.' }));
  $('wait-status').textContent = [S.you?.result?.text, S.you?.lastHit].filter(Boolean).join(' · ');

  const me = playerOf(S.seat) || {};
  const order = Array.isArray(st.order) ? st.order : [];
  const idx = order.indexOf(S.seat);
  let line;
  if (me.dnf) line = 'Marked DNF (did not finish) for this round.';
  else if (me.done || me.pickedUp) line = me.pickedUp ? 'Picked up on this hole. Sit tight.' : 'Holed out. Sit tight.';
  else if (idx === 1) line = "You're up next.";
  else if (idx > 1) line = `${ordinal(idx + 1)} in line — ${idx} ${idx === 1 ? 'player' : 'players'} ahead.`;
  else if (idx === 0) line = 'You are up.';
  else line = 'Waiting for the next shot.';
  const stats = h('div', { class: 'stats' },
    h('div', {}, h('b', { text: String(me.holeStrokes ?? 0) }), h('span', { text: 'This hole' })),
    h('div', {}, h('b', { text: String(me.total ?? 0) }), h('span', { text: 'Total' })),
    h('div', {}, h('b', { text: rel(me.relative) }), h('span', { text: 'Vs par' })));
  $('wait-me').replaceChildren(who(S.seat, { sub: line }), stats);

  const next = idx === 1 && !me.done;
  $('wait-cue').hidden = !next;
  if (next && !S.nextCueShown) { S.nextCueShown = true; buzz(20); }
  if (!next) S.nextCueShown = false;

  // emotes
  const owned = ownedCosmetics();
  const sig = [...owned].join();
  const box = $('emotes');
  if (sig !== emotesSig) {
    emotesSig = sig;
    box.replaceChildren(...EMOTES.map((e) => {
      const locked = e.unlock && !owned.has(e.unlock);
      const promo = locked ? PROMOTIONS.find((p) => p.reward.ids.includes(e.unlock)) : null;
      return h('button', {
        type: 'button', class: `emote${locked ? ' locked' : ''}`, 'data-emote': e.id,
        disabled: locked ? true : undefined,
        'aria-label': locked ? `${e.text} — locked${promo ? `: earn the ${promo.name} Promotion` : ''}` : `Send sticker: ${e.text}`,
        onclick: () => sendEmote(e.id),
      }, locked ? h('span', { svg: ICONS.lock }) : null, ` ${e.text}`);
    }));
  }
  updateEmoteCooldown();
  if (!$('wait-quick').childElementCount) quickButtons($('wait-quick'), [...QUICK, ['IT Department', (b) => openSheet('settings', b)]]);
}
let coolTimer = 0;
function updateEmoteCooldown() {
  const left = EMOTE_COOLDOWN_MS - (Date.now() - S.lastEmoteAt);
  const owned = ownedCosmetics();
  for (const b of $('emotes').children) {
    const e = EMOTES.find((x) => x.id === b.dataset.emote);
    b.disabled = left > 0 || Boolean(e?.unlock && !owned.has(e.unlock));
  }
  $('emote-cool').textContent = left > 0 ? `next in ${Math.ceil(left / 1000)} s` : '';
  clearTimeout(coolTimer);
  if (left > 0) coolTimer = setTimeout(updateEmoteCooldown, Math.min(500, left));
}
function sendEmote(id) {
  if (Date.now() - S.lastEmoteAt < EMOTE_COOLDOWN_MS) return;
  if (sendInput('emote', { id }, { track: false })) {
    S.lastEmoteAt = Date.now();
    buzz(10); audio.sfx('pop');
    updateEmoteCooldown();
  }
}

/* ── 7 · final ───────────────────────────────────────────────────────────── */
function renderFinal() {
  const rv = S.state?.review || {};
  const totals = Array.isArray(rv.totals) ? rv.totals : [];
  const mine = totals.find((t) => t.seat === S.seat);
  $('final-h').textContent = !mine ? 'Round complete' : mine.dnf ? 'DNF — did not finish' : `You placed ${mine.tied ? 'tied ' : ''}${ordinal(Number(mine.place) || 0)}`;
  $('final-sub').textContent = mine && !mine.dnf ? `${mine.total} strokes · ${rel(mine.relative)} vs par` : 'Thanks for coming to the meeting.';

  // own card
  const row = (rv.rows || []).find((r) => r.seat === S.seat);
  const holes = row?.holes || [];
  const table = h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Hole' }), h('th', { scope: 'col', text: 'Par' }), h('th', { scope: 'col', text: 'Strokes' }), h('th', { scope: 'col', text: '±' }))),
    h('tbody', {}, ...holes.map((x, i) => {
      const n = Number(x.strokes) + Number(x.penalties || 0);
      const d = x.done ? n - Number(x.par) : null;
      return h('tr', {}, h('td', { text: `${i + 1}. ${x.name || ''}` }), h('td', { text: String(x.par ?? '—') }),
        h('td', { text: `${n || x.done ? n : '—'}${x.penalties ? ` (${x.penalties} pen.)` : ''}${x.pickedUp ? ' · picked up' : ''}` }),
        h('td', { class: d < 0 ? 'under' : d > 0 ? 'over' : '', text: Number.isFinite(d) ? rel(d) : '—' }));
    })));
  $('final-card').replaceChildren(holes.length ? table : h('p', { class: 'help', text: 'No holes recorded.' }));

  // party totals
  const sorted = [...totals].sort((a, b) => (a.dnf - b.dnf) || ((a.place ?? 99) - (b.place ?? 99)));
  $('final-totals').replaceChildren(...sorted.map((t) => h('li', { class: t.seat === S.seat ? 'me' : '' },
    h('span', { class: 'place', text: placeText(t), 'aria-label': t.dnf ? 'Did not finish' : `${t.tied ? 'Tied ' : ''}${ordinal(Number(t.place) || 0)} place` }),
    who(t.seat, { sub: t.seat === S.seat ? 'You' : undefined }),
    h('span', { class: 'score' }, t.dnf ? 'DNF' : String(t.total ?? '—'), h('small', { text: t.dnf ? 'did not finish' : rel(t.relative) })))));

  // promotions
  const box = $('final-promos');
  const kids = [];
  const earned = S.profile?.history?.find((row) => row.matchId === S.state?.matchId)?.reward;
  if (earned) kids.push(h('p', { class: 'big-note', text: `Earned ${earned.xp} XP and ${earned.currency} Paper Bucks` }));
  for (const id of S.newUnlocks) {
    const promo = PROMOTIONS.find((p) => p.id === id);
    if (!promo) continue;
    kids.push(h('div', { class: 'promo done' }, h('h3', {}, `Promoted: ${promo.name}`, h('small', { text: 'New' })), h('p', { text: promo.criteria }),
      ...promo.reward.ids.map((rid) => rewardPreview(promo.reward.kind, rid))));
  }
  const nxt = S.profile ? (S.profile.upNext || upNext(S.profile)) : null;
  if (nxt) kids.push(promoCard(nxt, { next: true }));
  if (!kids.length) kids.push(h('p', { class: 'help', text: S.profile ? 'Every Promotion is complete. Corner office energy.' : 'Profile progress appears here after the round is filed.' }));
  box.replaceChildren(...kids);

  const ready = Boolean(myRoster()?.ready);
  const fr = $('final-ready');
  fr.textContent = ready ? '✓ Ready for the Follow-Up Meeting' : 'Ready for the Follow-Up Meeting';
  fr.setAttribute('aria-pressed', ready ? 'true' : 'false');
  fr.classList.toggle('ok', ready); fr.classList.toggle('primary', !ready);
  if (!$('final-quick').childElementCount) quickButtons($('final-quick'), [...QUICK, ['IT Department', (b) => openSheet('settings', b)]]);
}
$('final-ready').addEventListener('click', () => sendReady({ ready: !myRoster()?.ready, preset: S.preset }));

function rewardPreview(kind, id) {
  if (kind === 'preset') {
    const p = PRESETS.find((x) => x.id === id);
    const equipped = (myRoster()?.preset || S.preset) === id;
    return h('div', { class: 'who' }, h('span', { svg: golferSVG(id, S.look, { size: 54 }) }),
      h('span', {}, h('span', { class: 'nm', text: p?.name || id }), h('small', { text: p?.blurb || '' })),
      h('button', { type: 'button', class: `btn ${equipped ? 'ok' : ''}`, disabled: equipped || roundRunning() ? true : undefined, text: equipped ? 'Equipped' : 'Equip', onclick: () => equip(id) }));
  }
  const item = COSMETICS.find((x) => x.id === id);
  return h('p', { class: 'help', text: `Unlocked: ${item?.name || id.replace(/-/g, ' ')}` });
}
function equip(id) {
  if (roundRunning()) { toast({ title: 'Between rounds', text: 'Change looks when the round is over.' }); return; }
  S.preset = id; saveSeat();
  sendReady({ ready: Boolean(myRoster()?.ready), preset: id });
  toast({ title: 'Dress Code updated', text: `${PRESETS.find((p) => p.id === id)?.name || id} equipped.` });
  render();
}

/* ── sheets ──────────────────────────────────────────────────────────────── */
let sheetOpener = null;
let promoFilter = 'All';

function setInert() {
  const blocked = Boolean(S.sheet) || !$('offline').hidden;
  for (const el of [$('main'), document.querySelector('.topbar'), $('caption')]) {
    if (blocked) el.setAttribute('inert', ''); else el.removeAttribute('inert');
  }
  if (S.sheet) $('offline').setAttribute('inert', ''); else $('offline').removeAttribute('inert');
}

function openSheet(kind, opener) {
  if (activePad) activePad.cancel('sheet');
  S.sheet = kind;
  sheetOpener = opener || document.activeElement;
  $('sheet').hidden = false;
  fillSheet();
  setInert();
  turnPad.refresh();
  $('sheet-title').focus();
}
function closeSheet({ restore = true } = {}) {
  if (!S.sheet) return;
  S.sheet = null;
  $('sheet').hidden = true;
  setInert();
  render();
  if (restore && sheetOpener && document.contains(sheetOpener) && !sheetOpener.closest('[hidden]')) sheetOpener.focus();
  else if (S.screen === 'turn') turnPad.focus();
}
$('sheet-close').addEventListener('click', () => closeSheet());
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.sheet) { e.preventDefault(); closeSheet(); } });

const SHEET_TITLES = { settings: 'IT Department', promotions: 'Promotions', dress: 'Dress Code', trail: 'Paper Trail', scorecard: 'Scorecard', clockout: 'Clock Out?' };

function fillSheet() {
  const kind = S.sheet;
  if (!kind) return;
  $('sheet-title').textContent = SHEET_TITLES[kind] || '';
  const body = $('sheet-body');
  const build = { settings: sheetSettings, promotions: sheetPromotions, dress: sheetDress, trail: sheetTrail, scorecard: sheetScorecard, clockout: sheetClockOut }[kind];
  body.replaceChildren(...build());
}

function promoCard(p, { next = false } = {}) {
  const pct = Math.round((Number(p.value) / Math.max(1, Number(p.target))) * 100);
  const rewards = (p.rewardNames || []).join(', ');
  return h('div', { class: `promo${p.done ? ' done' : ''}${next ? ' next' : ''}` },
    h('h3', {}, next ? `Up next: ${p.name}` : p.name, h('small', { text: p.done ? '✓ Complete' : p.category })),
    h('p', { text: p.criteria }),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(p.target), 'aria-valuenow': String(p.value), 'aria-label': `${p.name} progress` }, h('i', { style: `width:${pct}%` })),
    h('div', { class: 'meta' }, h('span', { text: `${p.value} / ${p.target}` }), h('span', { text: rewards ? `${p.done ? 'Unlocked' : 'Unlocks'}: ${rewards}` : '' })));
}

function sheetPromotions() {
  if (!S.profile) return [h('p', { class: 'help', text: 'Your profile is still loading. Promotions track rounds, skill shots and office antics for this name.' })];
  const rows = Array.isArray(S.profile.promotions) && S.profile.promotions.length ? S.profile.promotions : promotionView(S.profile);
  const nxt = S.profile.upNext || rows.find((r) => !r.done);
  const cats = ['All', ...CATEGORIES.filter((c) => rows.some((r) => r.category === c))];
  const filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter by category' }, ...cats.map((c) => h('button', {
    type: 'button', 'aria-pressed': promoFilter === c ? 'true' : 'false', 'data-cat': c, text: c,
    onclick: () => { promoFilter = c; fillSheet(); $('sheet-body').querySelector(`[data-cat="${c}"]`)?.focus(); },
  })));
  const done = rows.filter((r) => r.done).length;
  const list = rows.filter((r) => promoFilter === 'All' || r.category === promoFilter).filter((r) => !nxt || r.id !== nxt.id || promoFilter !== 'All');
  return [
    h('p', { class: 'help', text: `${done} of ${rows.length} complete for “${S.profile.name || S.name}”.` }),
    wallet(),
    nxt ? promoCard(nxt, { next: true }) : h('p', { class: 'big-note', text: 'Every Promotion is complete.' }),
    filters,
    ...list.map((r) => promoCard(r)),
  ];
}

function wallet() {
  const p = S.profile?.progress;
  return h('p', { class: 'big-note', text: p
    ? `Level ${p.level} · ${p.rank} · ${p.xp} XP${p.next ? ` / ${p.next} XP` : ''} · ${p.currency} Paper Bucks`
    : 'Profile loading…' });
}

function sheetDress() {
  const owned = ownedPresets();
  const current = myRoster()?.preset || S.preset;
  const running = roundRunning();
  const viewFor = (id) => (S.profile ? (S.profile.promotions || promotionView(S.profile)).find((r) => r.reward?.kind === 'preset' && r.reward.ids.includes(id)) : null);
  return [
    wallet(),
    h('p', { class: 'help', text: running ? 'Looks change between rounds. Pick one now and equip it when this round ends.' : 'Every look plays the same. Locked looks show the Promotion that earns them.' }),
    h('div', { class: 'dress' }, ...PRESETS.map((p) => {
      const has = owned.has(p.id);
      const v = has ? null : viewFor(p.id);
      return h('div', { class: `look${has ? '' : ' locked'}` },
        h('span', { svg: golferSVG(p.id, S.look, { size: 60, locked: !has }) }),
        h('span', { text: p.name }),
        h('small', { text: has ? p.blurb : `Locked — ${v ? `${v.name}: ${v.criteria} (${v.value}/${v.target})` : p.price ? `${p.price} Paper Bucks` : 'earn its Promotion'}` }),
        has ? h('button', { type: 'button', class: `btn ${current === p.id ? 'ok' : ''}`, disabled: current === p.id || running ? true : undefined, text: current === p.id ? 'Equipped' : 'Equip', onclick: () => { equip(p.id); fillSheet(); } })
          : p.price ? h('button', {
            type: 'button', class: 'btn', text: `Buy · ${p.price}`, disabled: !S.online || (S.profile?.progress?.currency || 0) < p.price,
            onclick: () => socket?.emit(EVENTS.buy, { id: p.id }),
          }) : null);
    })),
  ];
}

function sheetTrail() {
  const pr = S.profile;
  if (!pr) return [h('p', { class: 'help', text: 'No paper trail yet for this name.' })];
  const st = pr.stats || {};
  const best = st.bestByLength || {};
  const perks = st.perksClaimed || {};
  const hist = Array.isArray(pr.history) ? pr.history : [];
  const lenName = { 3: 'Quick Sync (3)', 9: 'Standard (9)', 18: 'All-Hands (18)' };
  return [
    h('div', { class: 'stats' },
      h('div', {}, h('b', { text: String(st.roundsCompleted?.total ?? 0) }), h('span', { text: 'Rounds' })),
      h('div', {}, h('b', { text: String(st.holeInOnes ?? 0) }), h('span', { text: 'Hole-in-ones' })),
      h('div', {}, h('b', { text: String(st.elevatorFinishes ?? 0) }), h('span', { text: 'Elevator finishes' }))),
    h('h3', { class: 'sub', text: 'Bests by length' }),
    h('ul', { class: 'trail-list' }, ...[3, 9, 18].map((len) => h('li', {}, h('b', { text: lenName[len] }), ` — ${best[len] ? `${best[len].total} (${rel(best[len].relative)})` : 'no round yet'}`))),
    h('h3', { class: 'sub', text: 'Office Perks claimed' }),
    h('ul', { class: 'trail-list' }, ...Object.entries(perks).map(([id, n]) => h('li', {}, h('b', { text: id.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) }), ` × ${n}`))),
    h('h3', { class: 'sub', text: 'Recent rounds' }),
    hist.length ? h('ul', { class: 'trail-list' }, ...hist.map((r) => h('li', {},
      h('b', { text: `${r.length || '?'} holes` }),
      ` · ${r.dnf ? 'DNF' : `${r.total} (${rel(r.relative)})`} · ${r.abandoned ? 'abandoned' : `place ${placeText(r)}`}${r.holeInOnes ? ` · ${r.holeInOnes} hole-in-one` : ''}${r.elevatorFinish ? ' · elevator finish' : ''}${r.at ? ` · ${new Date(r.at).toLocaleDateString()}` : ''}`)))
      : h('p', { class: 'help', text: 'No rounds filed yet.' }),
  ];
}

function sheetScorecard() {
  const st = S.state;
  if (!st || !Array.isArray(st.players) || !st.players.length) return [h('p', { class: 'help', text: 'The scorecard fills in once a round starts.' })];
  const rows = [...st.players].sort((a, b) => (a.dnf - b.dnf) || ((a.place ?? 99) - (b.place ?? 99)) || (a.seat - b.seat));
  return [
    h('p', { class: 'help', text: `Hole ${st.hole?.number ?? '—'}${st.holeCount ? ` of ${st.holeCount}` : ''}` }),
    h('ol', { class: 'totals' }, ...rows.map((p) => h('li', { class: p.seat === S.seat ? 'me' : '' },
      h('span', { class: 'place', text: placeText(p) }),
      who(p.seat, { sub: `${p.holeStrokes ?? 0} this hole${p.penalties ? ` · ${p.penalties} pen.` : ''}${p.done ? ' · holed out' : ''}${p.pickedUp ? ' · picked up' : ''}${p.connected === false ? ' · away' : ''}` }),
      h('span', { class: 'score' }, p.dnf ? 'DNF' : String(p.total ?? 0), h('small', { text: p.dnf ? 'did not finish' : rel(p.relative) }))))),
  ];
}

function sheetClockOut() {
  return [
    h('p', { class: 'lede', text: roundRunning() ? 'A round is in progress. Clocking out frees your seat now; the host may mark your round DNF (did not finish).' : 'Clocking out frees your seat in this Meeting Room.' }),
    h('div', { class: 'row2' },
      h('button', { type: 'button', class: 'btn danger', text: 'Clock Out', onclick: clockOut }),
      h('button', { type: 'button', class: 'btn', text: 'Stay', onclick: () => closeSheet() })),
  ];
}
function clockOut() {
  if (activePad) activePad.cancel('screen');
  socket?.emit(EVENTS.leave, {});
  forgetSeat();
  Object.assign(S, { joined: false, seat: null, step: null, state: null, you: null, roster: null, swingSeq: null, joining: false, reclaiming: false });
  S.pending.clear();
  joinErr.room = ''; joinErr.name = ''; joinErr.reclaimable = false;
  closeSheet({ restore: false });
  toast({ title: 'Clocked out', text: 'Your seat is free. Join again any time.' });
  render();
}

function range(label, key, { min = 0, max = 100, step = 5, unit = '%' } = {}) {
  const id = `set-${key}`;
  const out = h('output', { for: id, text: `${settings[key]}${unit}` });
  const input = h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), value: String(settings[key]) });
  input.addEventListener('input', () => { settings[key] = Number(input.value); out.textContent = `${settings[key]}${unit}`; applySettings(); });
  return h('label', { class: 'range', for: id }, h('span', { text: label }), out, input);
}
function check(label, key, help, onChange) {
  const id = `set-${key}`;
  const input = h('input', { type: 'checkbox', id });
  input.checked = Boolean(settings[key]);
  input.addEventListener('change', () => { settings[key] = input.checked; applySettings(); onChange?.(); });
  return h('label', { class: 'switch', for: id }, input, h('span', {}, h('b', { text: label }), help ? h('small', { text: help }) : null));
}

function sheetSettings() {
  const modeSeg = h('fieldset', { class: 'seg' }, h('legend', { text: 'Swing input' }),
    ...['motion', 'touch'].map((m) => {
      const input = h('input', { type: 'radio', name: 'set-input', value: m });
      input.checked = (S.input || 'touch') === m;
      input.addEventListener('change', () => {
        if (m === 'touch') { setInputMode('touch'); fillSheet(); return; }
        closeSheet({ restore: false });
        enableMotion({ fromSettings: true }); // from this tap (iOS permission)
      });
      return h('label', {}, input, h('span', { text: m === 'motion' ? 'Motion' : 'Touch' }));
    }));
  const handSeg = h('fieldset', { class: 'seg' }, h('legend', { text: 'Swing hand' }),
    ...['right', 'left'].map((v) => {
      const input = h('input', { type: 'radio', name: 'set-handed', value: v });
      input.checked = inputPrefs.handed === v;
      input.addEventListener('change', () => { inputPrefs.handed = v; motion.set({ handed: v }); store.set(INPUT_KEY, inputPrefs); });
      return h('label', {}, input, h('span', { text: v === 'right' ? 'Right-handed' : 'Left-handed' }));
    }));
  const gentle = h('input', { type: 'checkbox', id: 'set-gentle' });
  gentle.checked = inputPrefs.gentle;
  gentle.addEventListener('change', () => { inputPrefs.gentle = gentle.checked; motion.set({ gentle: gentle.checked }); store.set(INPUT_KEY, inputPrefs); });
  const reduce = h('select', { id: 'set-reduce', class: 'btn' }, ...[['auto', 'Follow my device'], ['reduce', 'Reduce motion'], ['full', 'Full animation']].map(([v, t]) => {
    const o = h('option', { value: v, text: t }); if (settings.motionPref === v) o.selected = true; return o;
  }));
  reduce.addEventListener('change', () => { settings.motionPref = reduce.value; applySettings(); });
  return [
    h('div', { class: 'settings-group' }, h('h3', { text: 'Controls' }), modeSeg, handSeg,
      h('label', { class: 'switch', for: 'set-gentle' }, gentle, h('span', {}, h('b', { text: 'Seated / small gesture' }), h('small', { text: 'Smaller motion swings count as full ones.' }))),
      check('Tap-to-latch (touch)', 'latch', 'Tap to start the meter, tap again to strike.', () => { turnPad.refresh(); touchPracticePad.refresh(); }),
      check('Fine aim', 'fineAim', 'Aim buttons move in small steps.'),
      S.input === 'motion' ? h('button', { type: 'button', class: 'btn', text: 'Recalibrate motion', onclick: () => { closeSheet({ restore: false }); enableMotion({ fromSettings: true }); } }) : null,
      h('p', { class: 'help', text: 'Motion readings are processed on this phone and discarded after each swing; only the finished shot (and a coarse backswing preview) is sent.' })),
    h('div', { class: 'settings-group' }, h('h3', { text: 'Sound & feel' }),
      range('Music', 'music'), range('Sound effects', 'sfx'),
      check('Mute everything', 'mute'),
      check('Haptics (vibration)', 'haptics', navigator.vibrate ? 'Short buzzes on arm, strike and your turn.' : 'This browser does not support vibration.')),
    h('div', { class: 'settings-group' }, h('h3', { text: 'Display' }),
      range('Caption text size', 'caption', { min: 100, max: 175, step: 5 }),
      h('label', { class: 'range', for: 'set-reduce' }, h('span', { text: 'Animation' }), reduce)),
    S.joined ? h('div', { class: 'settings-group' }, h('h3', { text: 'Seat' }),
      h('p', { class: 'help', text: `${S.name} · Seat ${S.seat + 1} · Room ${S.room}` }),
      h('button', { type: 'button', class: 'btn danger', text: 'Clock Out…', onclick: (e) => { S.sheet = 'clockout'; fillSheet(); $('sheet-title').focus(); } })) : null,
  ];
}

$('open-settings').innerHTML = ICONS.gear;
$('sheet-close').innerHTML = ICONS.close;
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = ICONS[el.dataset.icon] || '';
$('open-settings').addEventListener('click', (e) => openSheet('settings', e.currentTarget));

/* ── toasts (reward toasts wait until it is not your turn) ───────────────── */
function toast({ title, text, reward = false, action } = {}) {
  if (reward && S.screen === 'turn') { S.rewardQueue.push({ title, text, reward }); return; }
  const el = h('div', { class: `toast${reward ? ' reward' : ''}`, role: 'status' }, h('b', { text: title }), text ? h('span', { text }) : null,
    action ? h('button', { type: 'button', class: 'btn', text: action.label, onclick: () => { action.fn(); el.remove(); } }) : null);
  $('toasts').append(el);
  setTimeout(() => el.remove(), action ? 9000 : reward ? 6000 : 3800);
}
function flushRewards() {
  const q = S.rewardQueue.splice(0);
  q.forEach((t, i) => setTimeout(() => toast(t), i * 900));
}
function caption(text) {
  const c = $('caption');
  if (!text) { c.hidden = true; return; }
  c.textContent = text;
  c.hidden = false;
  clearTimeout(caption.t);
  caption.t = setTimeout(() => { c.hidden = true; }, 5500);
}

/* ── page lifecycle: hide/show, orientation, wake lock ───────────────────── */
let wakeLock = null;
async function keepAwake() { try { if (document.visibilityState === 'visible' && 'wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { wakeLock = null; } }

document.addEventListener('visibilitychange', async () => {
  audio.syncMusic();
  if (document.visibilityState === 'hidden') {
    if (activePad) activePad.cancel('hidden');
    return;
  }
  keepAwake();
  if (S.input === 'motion' && sensors.listening) {
    const p = await sensors.probe(1500);
    if (!p.ok) {
      S.motionLive = false;
      toast({ title: 'Motion paused', text: 'Sensor readings stopped while the page was hidden. Tap the main button to resume.', action: { label: 'Switch to touch', fn: () => setInputMode('touch') } });
    }
    render();
  }
});
const onRotate = () => { if (activePad) activePad.cancel('orientation'); };
window.addEventListener('orientationchange', onRotate);
try { screen.orientation?.addEventListener('change', onRotate); } catch { /* old browsers */ }
window.addEventListener('pagehide', () => { if (activePad) activePad.cancel('hidden'); });

/* ── offline overlay ─────────────────────────────────────────────────────── */
$('offline-retry').addEventListener('click', () => { try { socket?.connect?.(); } catch { /* ignore */ } });
$('offline-touch').addEventListener('click', () => { setInputMode('touch'); render(); });

/* ── wire up the socket ──────────────────────────────────────────────────── */
function onJoined(p = {}) {
  const wasSetupDone = (store.get(SEAT_KEY, 'session') || store.get(SEAT_KEY))?.setupDone && (store.get(SEAT_KEY, 'session') || store.get(SEAT_KEY))?.token === p.token;
  const reclaim = S.reclaiming || Boolean(p.reclaimed) || wasSetupDone;
  Object.assign(S, {
    joined: true, joining: false, reclaiming: false,
    room: String(p.room || S.room), seat: p.seat, token: p.token, name: p.name || S.name, key: p.key,
    preset: p.preset || S.preset, look: lookOf(p.look, p.seat), benched: Boolean(p.benched),
  });
  if (p.profile) S.profile = p.profile;
  joinErr.room = ''; joinErr.name = ''; joinErr.reclaimable = false;
  if (!reclaim || (!wasSetupDone && !S.input)) { S.step = 'look'; }
  else if (!S.input) { S.step = 'setup'; S.setupStep = 'choose'; }
  else { S.step = null; S.setupDoneOnce = true; }
  saveSeat();
  S.pending.clear();
  // An unacked swing from before the drop is re-sent with the SAME seq (idempotent at the display).
  if (S.swingMsg && S.swingSeq !== null && Date.now() - S.swingAt < 20000) socket.emit(EVENTS.input, S.swingMsg);
  else { S.swingSeq = null; S.swingMsg = null; }
  if (reclaim && !S.step) toast({ title: p.reclaimed || S.everOnline ? 'Back in your seat' : 'Seat restored', text: `Seat ${S.seat + 1} in room ${S.room}.` });
  keepAwake();
  audio.syncMusic();
  render();
}

function onJoinError(p = {}) {
  const code = p.code in JOIN_ERRORS ? p.code : 'room-missing';
  const msg = JOIN_ERRORS[code];
  const wasAuto = S.reclaiming;
  S.joining = false; S.reclaiming = false;
  if (wasAuto) {
    // The stored seat is gone (room closed, seat freed, token replaced): fall back to the join form.
    forgetSeat();
    S.joined = false;
  }
  joinErr.room = ''; joinErr.name = ''; joinErr.reclaimable = false;
  if (code === 'name-taken' || code === 'bad-name') { joinErr.name = msg; joinErr.reclaimable = code === 'name-taken' && Boolean(p.reclaimable); }
  else joinErr.room = msg;
  render();
  if (S.screen === 'join') (joinErr.reclaimable ? $('reclaim-btn') : joinErr.name ? $('name-input') : $('room-input')).focus();
}

function onState(st = {}) {
  const prevPhase = S.state?.phase;
  S.state = st;
  if (st.phase === 'review' && prevPhase !== 'review') S.newUnlocks = S.newUnlocks || [];
  if (prevPhase === 'review' && st.phase !== 'review') S.newUnlocks = [];
  if (S.swingSeq !== null && st.active !== S.seat) { S.swingSeq = null; S.swingMsg = null; }
  if (st.scene?.line?.text) caption(`${st.scene.line.who ? `${st.scene.line.who}: ` : ''}${st.scene.line.text}`);
  render();
  if (S.sheet === 'scorecard') fillSheet();
}

function onYou(you = {}) {
  if (S.seat !== null && you.seat !== S.seat) return;
  const was = isMyTurn();
  S.you = you;
  const now = isMyTurn();
  if (now && !was) {
    S.swingSeq = null; S.swingMsg = null;
    setSwingUi('idle', '');
    buzz([20, 60, 20]); audio.sfx('turn');
  }
  if (!now && was) { if (activePad === turnPad) turnPad.cancel('screen'); }
  // the display echoes the club: settle any pending club change
  for (const [seq, p] of S.pending) if (p.kind === 'club' && p.club === you.club) S.pending.delete(seq);
  render();
}

function onAck(a = {}) {
  if (S.seat !== null && Number.isInteger(a.seat) && a.seat !== S.seat) return;
  S.pending.delete(a.seq);
  if (a.seq === S.swingSeq) {
    if (S.swingMsg) logPlay.record(a.ok ? 'accepted' : 'rejected');
    S.swingMsg = null;
    if (a.ok) {
      setSwingUi('ok', 'Shot accepted');
      buzz(15); audio.sfx('ok');
      // keep swingSeq set until the turn moves on so the pad stays locked
    } else {
      S.swingSeq = null;
      const why = a.reason === 'stale-turn' ? 'that swing belonged to an earlier turn' : a.reason ? String(a.reason) : '';
      setSwingUi('bad', `Not taken${why ? `: ${why}` : ''}. You can swing again.`);
      audio.sfx('err');
    }
  }
  render();
}

function onEvent(ev = {}) {
  if (ev.type === 'bonk' && S.seat !== null && ev.seat === S.seat) buzz([45, 35, 70]);
  const text = String(ev.text || '');
  if (!text) return;
  caption(text);
  if (ev.seat === S.seat && ['unlock', 'promotion', 'reward'].includes(ev.type)) toast({ title: 'Promotion', text, reward: true });
}

function onProfile(p = {}) {
  if (p.profile) S.profile = p.profile;
  const unlocked = Array.isArray(p.unlocked) ? p.unlocked : [];
  for (const id of unlocked) {
    const promo = PROMOTIONS.find((x) => x.id === id);
    if (!promo) continue;
    if (!S.newUnlocks.includes(id)) S.newUnlocks.push(id);
    const names = (S.profile?.promotions || []).find((r) => r.id === id)?.rewardNames || promo.reward.ids;
    toast({ title: `Promoted: ${promo.name}`, text: id === 'bonk' ? promo.criteria : `Unlocked ${names.join(', ')}. See Dress Code to equip.`, reward: true });
  }
  emotesSig = null;
  if (S.sheet && ['promotions', 'dress', 'trail'].includes(S.sheet)) fillSheet();
  render();
}

function onRoster(r = {}) {
  if (S.room && r.room && r.room !== S.room) return;
  S.roster = r;
  const mine = r.seats?.find((x) => x.seat === S.seat);
  if (S.joined && !S.reclaiming && S.seat !== null && !mine) {
    // The host freed this seat (or another tab clocked out).
    forgetSeat();
    Object.assign(S, { joined: false, seat: null, step: null, swingSeq: null });
    joinErr.room = 'Your seat was released by the host. Join again to play.';
  } else if (mine) {
    S.benched = Boolean(mine.benched);
    if (mine.preset) S.preset = mine.preset;
  }
  render();
}

async function boot() {
  applySettings();
  if (MOCK) {
    const { createMockSocket } = await import('./golf-phone-mock.js');
    socket = createMockSocket({ getApp: () => ({ S, turnPad, practicePad, sensors, render }) });
  } else {
    try {
      await loadScript('/AhadHashmani/socket.js');
      socket = window.io({ transports: ['websocket', 'polling'] });
    } catch {
      $('conn-text').textContent = 'Cannot reach the game server';
      return;
    }
  }
  socket.on('connect', () => {
    S.online = true; S.everOnline = true; S.attempt = 0;
    S.pending.clear(); // pending indicators never survive a reconnect
    if (party && partySession && S.room) {
      S.joining = !S.joined;
      S.reclaiming = S.joined;
      socket.emit(EVENTS.join, { room: S.room, party, partySession, preset: S.preset });
    } else if (S.token && S.room) {
      S.reclaiming = true;
      socket.emit(EVENTS.reclaim, { room: S.room, token: S.token, name: S.name });
    }
    render();
  });
  socket.on('disconnect', () => {
    S.online = false;
    if (activePad) activePad.cancel('disconnected');
    S.pending.clear();
    render();
  });
  socket.on('connect_error', () => { S.online = false; render(); });
  socket.io?.on?.('reconnect_attempt', (n) => { S.attempt = n; $('offline-progress').textContent = `Attempt ${n} · seat held for about ${Math.round(RECONNECT_GRACE_MS / 1000)} s after the drop`; renderConn(); });
  socket.on(EVENTS.joined, onJoined);
  socket.on(EVENTS.joinError, onJoinError);
  socket.on(EVENTS.roster, onRoster);
  socket.on(EVENTS.state, onState);
  socket.on(EVENTS.you, onYou);
  socket.on(EVENTS.ack, onAck);
  socket.on(EVENTS.event, onEvent);
  socket.on(EVENTS.profile, onProfile);
  socket.on(EVENTS.purchase, (p) => toast({ title: p.ok ? 'Dress Code' : 'Purchase unavailable', text: p.message }));
  render();
}

// Exposed for the dev mock and in-browser checks only (no secrets here).
window.__golfPhone = { S, render, openSheet, closeSheet, escapeHtml };
boot();
