/**
 * The phone remote.
 *
 * Streams orientation and motion at ~120 Hz and shows a small locker card with
 * your folded player. The screen decides what a swing means — it has the ball,
 * the court and the hand — but the phone reports which hand holds it, so the
 * direction of the sweep can be read as a forehand or a backhand.
 */
import { tiltFromSample } from '/shared/motion.js';
import { drawAvatar, idlePose } from './avatar.js';
import { rotatePun } from './puns.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const room = String(params.get('room') || '').toUpperCase().slice(0, 6);
const TOKEN_KEY = 'paper-league-token';
const HAND_KEY = 'paper-league-hand';

let token = localStorage.getItem(TOKEN_KEY) || null;
let hand = localStorage.getItem(HAND_KEY) === 'left' ? 'left' : 'right';
let mode = 'tennis';
let slot = null;
let streaming = false;
let latest = null;
let motion = null;
let lastEmit = 0;
let lastPulse = 0;
let sensorEvents = 0;
let rawEvents = 0;
let orientationSource = null;
let lastTilt = 0;
let calOffset = 0;
let profileCache = null;
let formLabel = 'DART';
let heldItem = null;
let dragTilt = null;
let shot = localStorage.getItem('paper-league-shot') || 'auto';
let precision = Number(localStorage.getItem('paper-league-gyro')) || 1;
const SHOT_LABELS = { auto: 'AUTO', flat: 'FLAT', topspin: 'TOP', slice: 'SLICE', lob: 'LOB', drop: 'DROP', smash: 'SMASH' };

const socket = window.io({ transports: ['websocket', 'polling'] });

function setState(text, live) {
  $('state-text').textContent = text;
  $('dot').classList.toggle('on', Boolean(live));
}

socket.on('connect', () => {
  setState('linking…', false);
  socket.emit('register', { role: 'phone', room, token, hand });
});
socket.on('disconnect', () => setState('offline', false));
socket.on('connect_error', () => setState('cannot reach the screen', false));

socket.on('registered', (payload) => {
  slot = payload.slot;
  if (payload.room) $('room').textContent = payload.room;
  setState(slot === null ? 'waiting' : `player ${slot + 1}`, true);
});
socket.on('room-missing', () => {
  setState('room not found', false);
  $('room').textContent = room || '—';
  showDiag('That room has closed', 'Ask the big screen for a fresh QR code and scan again.');
});
socket.on('slot-denied', (payload) => showDiag('Room full', payload.reason || 'Four phones are already in this room.'));

// The screen tells the phone which game it is holding; the controls are the
// same, but the labels should not lie about it.
socket.on('command', (cmd) => {
  if (!cmd) return;
  if (cmd.type === 'mode') setMode(cmd.mode);
  else if (cmd.type === 'form' && (cmd.target === undefined || cmd.target === slot)) {
    formLabel = String(cmd.form || 'dart').toUpperCase();
    paintAction();
    pulse($('chip'), 220);
  } else if (cmd.type === 'item' && (cmd.target === undefined || cmd.target === slot)) {
    heldItem = cmd.item || null;
    paintAction();
    if (heldItem) {
      pulse($('chip'), 220);
      navigator.vibrate?.([8, 30, 12]);
    }
  }
});

// The locker is rewritten whenever the relay records a result on this account.
socket.on('profile:update', (profile) => {
  if (!profile) return;
  profileCache = profile;
  renderLocker(profile);
  if (!$('career').hidden) renderCareer(profile);
});

// The TV pushes the live score; the phone is the second screen.
let hudAt = 0;
socket.on('hud', (h) => {
  if (!h) return;
  hudAt = performance.now();
  $('live').hidden = false;
  $('live-label').textContent = String(h.game || 'live').toUpperCase();
  $('live-big').textContent = h.big ?? '—';
  $('live-small').textContent = h.small || '';
  $('live-detail').textContent = h.detail || '';
  $('live-fill').style.width = `${Math.round((Number(h.progress) || 0) * 100)}%`;
});
setInterval(() => {
  if (hudAt && performance.now() - hudAt > 6000) {
    $('live').hidden = true;
    hudAt = 0;
  }
}, 1000);

socket.on('feedback', (msg) => {
  if (msg && typeof msg.slot === 'number' && msg.slot !== slot) return;
  if (!navigator.vibrate) return;
  if (msg.type === 'slice') navigator.vibrate([12, 18, 22]);
  else if (msg.type === 'hit') navigator.vibrate(14);
});

/* ── sensors ────────────────────────────────────────────────────────────── */

function showDiag(title, body) {
  const el = $('diag');
  el.innerHTML = `<b>${title}</b><br />${body}`;
  el.classList.add('on');
}

function pulse(el, ms = 260) {
  if (!el) return;
  el.classList.add('pulse');
  setTimeout(() => el.classList.remove('pulse'), ms);
}

/**
 * Android fires both deviceorientation (relative yaw) and
 * deviceorientationabsolute (true north); letting both write interleaves two
 * yaw origins and turns deltas into noise. Pick one stream and stay on it.
 */
function onOrientation(e) {
  rawEvents += 1;
  if (e.alpha === null && e.beta === null && e.gamma === null) return;
  if (e.type === 'deviceorientationabsolute') orientationSource = e.type;
  else if (orientationSource === null) orientationSource = e.type;
  if (e.type !== orientationSource) return;

  sensorEvents += 1;
  latest = {
    alpha: e.alpha || 0,
    beta: e.beta || 0,
    gamma: e.gamma || 0,
  };
  flush();
}

function onMotion(e) {
  const a = e.accelerationIncludingGravity || e.acceleration;
  const r = e.rotationRate;
  if (!a && !r) return;
  motion = {
    a: a ? { x: a.x || 0, y: a.y || 0, z: a.z || 0 } : null,
    r: r ? { x: r.beta || 0, y: r.gamma || 0, z: r.alpha || 0 } : null,
  };
  flush();
}

function flush() {
  if (!streaming) return;
  const now = performance.now();
  if (now - lastEmit < 8) return;      // ~120 Hz ceiling
  lastEmit = now;
  // `hand` travels with every sample: the screen needs both halves of the
  // stroke, the hand and the direction the phone is moving.
  const packet = {
    ...(latest || {}), ...(motion || {}), hand, cal: calOffset, t: now,
    // The shot the player armed on the phone, and how twitchy they want the
    // gyro to be. The screen applies both; the phone stays a sensor.
    shot: shot === 'auto' ? null : shot,
    precision,
  };
  // No working sensors (or a refused permission) still gets a controller: the
  // rail doubles as a touch pad, which is how the pocket-gyro fallback works.
  if (!sensorEvents && dragTilt !== null) packet.gamma = dragTilt * 34;
  socket.emit('motion', packet);

  const r = motion?.r;
  if (r) {
    const speed = Math.hypot(r.x || 0, r.y || 0);
    if (speed > 170 && now - lastPulse > 320) {
      lastPulse = now;
      pulse($('swing'));
    }
  }

  const raw = sensorEvents || dragTilt === null
    ? tiltFromSample({ a: motion?.a, gamma: latest?.gamma })
    : dragTilt;
  const tilt = Math.max(-1, Math.min(1, raw - calOffset));
  lastTilt += (tilt - lastTilt) * 0.2;
  $('marker').style.left = `${50 + lastTilt * 42}%`;
}

async function enableSensors() {
  if (!window.isSecureContext) {
    showDiag('Not a secure page', 'Motion sensors are blocked on http://. Open the https:// link from the QR code.');
    return;
  }
  try {
    // iOS gates motion behind a user gesture, and the prompt only resolves
    // inside the gesture's own task, so this must be called directly from click.
    if (typeof DeviceOrientationEvent !== 'undefined'
        && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const answer = await DeviceOrientationEvent.requestPermission();
      if (answer !== 'granted') {
        showDiag('Motion was denied', 'On iOS: Settings → Apps → Safari → Motion & Orientation Access.');
        return;
      }
    }
    if (typeof DeviceMotionEvent !== 'undefined'
        && typeof DeviceMotionEvent.requestPermission === 'function') {
      try { await DeviceMotionEvent.requestPermission(); } catch { /* optional */ }
    }
  } catch {
    showDiag('Motion was denied', 'Allow motion access for this page and reload.');
    return;
  }

  window.addEventListener('deviceorientation', onOrientation, true);
  window.addEventListener('deviceorientationabsolute', onOrientation, true);
  window.addEventListener('devicemotion', onMotion, true);
  streaming = true;
  $('gate').style.display = 'none';
  $('play').classList.add('live');
  setState(slot === null ? 'waiting' : `player ${slot + 1}`, true);
  navigator.vibrate?.([10, 40, 18]);
  requestWakeLock();

  setTimeout(() => {
    if (sensorEvents > 0) return;
    showDiag(
      rawEvents > 0 ? 'Sensors report nothing' : 'No sensor data yet',
      rawEvents > 0
        ? 'Events fire but arrive empty — move the phone in a figure-8 to settle the compass.'
        : 'This browser may block motion. Chrome: ⋮ → Settings → Site settings → Motion sensors.',
    );
  }, 2600);
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) await navigator.wakeLock.request('screen');
  } catch { /* not fatal */ }
}

/* ── buttons ────────────────────────────────────────────────────────────── */

function tap(el, fn) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    navigator.vibrate?.(10);
    fn();
  });
}

function paintHand() {
  $('hand').textContent = hand === 'right' ? 'HAND: R' : 'HAND: L';
  $('hand').classList.toggle('armed', hand === 'left');
  const which = hand === 'right' ? 'right' : 'left';
  $('stroke').textContent = mode === 'flight'
    ? `${which} hand · swing to boost`
    : mode === 'race'
      ? `${which} hand · swing to boost`
      : `${which} hand · swing across`;
}

/** The second button is the mode's own verb: chip, fold or throw. */
function paintAction() {
  if (mode === 'flight') {
    $('chip').textContent = `FOLD · ${formLabel}`;
  } else if (mode === 'race') {
    $('chip').textContent = heldItem ? `ITEM · ${heldItem.toUpperCase()}` : 'ITEM';
  } else {
    $('chip').textContent = 'CHIP';
  }
  $('chip').classList.toggle('armed', mode === 'race' && Boolean(heldItem));
}

function setMode(next) {
  mode = next === 'flight' ? 'flight' : next === 'race' ? 'race' : 'tennis';
  $('mode').textContent = mode === 'race' ? 'GRAND PRIX' : mode.toUpperCase();
  $('hand').style.visibility = mode === 'tennis' ? 'visible' : 'hidden';
  $('rail-note').innerHTML = mode === 'flight'
    ? 'Tilt to bank <b>·</b> swing to boost <b>·</b> FOLD changes the paper'
    : mode === 'race'
      ? 'Tilt to steer <b>·</b> swing to boost <b>·</b> ITEM throws the powerup'
      : 'Tilt to run <b>·</b> swing across for a forehand, back for a backhand';
  paintHand();
  paintAction();
}

function paintShot() {
  document.querySelectorAll('#shots button').forEach((b) => b.classList.toggle('on', b.dataset.shot === shot));
  $('shot-name').textContent = SHOT_LABELS[shot] || 'AUTO';
}

document.querySelectorAll('#shots button').forEach((b) => {
  b.addEventListener('click', () => {
    shot = b.dataset.shot || 'auto';
    localStorage.setItem('paper-league-shot', shot);
    navigator.vibrate?.(8);
    paintShot();
    socket.emit('command', { type: 'shot', shot: shot === 'auto' ? null : shot });
  });
});

$('precision')?.addEventListener('input', (e) => {
  precision = Number(e.target.value) / 100;
  localStorage.setItem('paper-league-gyro', String(precision));
  $('precision-v').textContent = `${precision.toFixed(2)}×`;
  socket.emit('command', { type: 'precision', value: precision });
});

function paintPrecision() {
  const input = $('precision');
  if (!input) return;
  input.value = String(Math.round(precision * 100));
  $('precision-v').textContent = `${precision.toFixed(2)}×`;
}

paintShot();
paintPrecision();

 tap($('swing'), () => socket.emit('command', { type: 'button', button: 'A' }));
tap($('chip'), () => socket.emit('command', { type: 'button', button: 'B' }));
tap($('pause'), () => socket.emit('command', { type: 'pause' }));
tap($('use'), () => socket.emit('command', { type: 'use' }));
tap($('hand'), () => {
  hand = hand === 'right' ? 'left' : 'right';
  localStorage.setItem(HAND_KEY, hand);
  paintHand();
  socket.emit('command', { type: 'hand' });
});

/* ── locker ─────────────────────────────────────────────────────────────── */

function paintMini(avatar, time) {
  const canvas = $('mini');
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(40, rect.width || 92);
  const h = Math.max(40, rect.height || 112);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // 2.35 m of headroom for a 1.7 m figure plus the raised racket.
  const px = h / 2.35;
  ctx.save();
  ctx.translate(w / 2, h * 0.95);
  ctx.scale(px, -px);
  drawAvatar(ctx, avatar, idlePose(time), px, false);
  ctx.restore();
}

async function loadProfile() {
  if (!token) return null;
  try {
    const res = await fetch('/api/me', { headers: { authorization: `Bearer ${token}` } });
    // Only a real rejection signs the phone out: a flaky network on the way to
    // the court should not quietly turn a signed-in player into a guest.
    if (res.status === 401) {
      token = null;
      localStorage.removeItem(TOKEN_KEY);
      return null;
    }
    if (!res.ok) throw new Error(`profile ${res.status}`);
    const { profile } = await res.json();
    return profile;
  } catch (err) {
    console.warn('profile load failed', err);
    return null;
  }
}

function renderLocker(profile) {
  const stats = $('who-stats');
  profileCache = profile || profileCache;
  if (!profile) {
    $('who-handle').textContent = 'Guest';
    $('who-line').textContent = 'Sign in to save every match';
    stats.innerHTML = '';
    $('auth-form').hidden = false;
    $('career-open').hidden = false;
    paintMini({ species: 'crane', palette: 0 }, performance.now() / 1000);
    return;
  }
  const o = profile.overall || { played: 0, wins: 0, losses: 0 };
  $('who-handle').textContent = profile.handle;
  $('who-line').textContent = o.played
    ? `${o.played} games · level ${profile.level || 1}`
    : 'First game is waiting';
  stats.innerHTML = `<span><b>${o.wins || 0}–${o.losses || 0}</b>all games</span>
       <span><b>${o.winRate || 0}%</b>win rate</span>`;
  $('auth-form').hidden = true;
  paintMini(profile.avatar, performance.now() / 1000);
  if (!$('career').hidden) renderCareer(profile);
}

/* ── career sheet ───────────────────────────────────────────────────────── */

function renderCareer(profile) {
  const p = profile || profileCache;
  if (!p) {
    $('career-handle').textContent = 'Guest';
    $('career-line').textContent = 'Sign in and every fold is written down.';
    $('career-overall').innerHTML = '';
    $('career-modes').innerHTML = '';
    $('career-rivals').innerHTML = '<div class="rival none">No paper trail yet.</div>';
    return;
  }
  const o = p.overall || {};
  $('career-handle').textContent = p.handle;
  $('career-line').textContent = o.played
    ? `${o.played} games folded · best streak ${o.bestStreak || 0}`
    : 'First game is waiting.';
  $('career-overall').innerHTML = [
    [`${o.wins || 0}–${o.losses || 0}`, 'record'],
    [`${o.winRate || 0}%`, 'win rate'],
    [`${o.played || 0}`, 'played'],
    [`L${p.level || 1}`, `${p.xp || 0} xp`],
  ].map(([value, key]) => `<div><b>${value}</b><span>${key}</span></div>`).join('');

  const t = p.stats?.tennis?.stats || {};
  const f = p.stats?.flight?.stats || {};
  const r = p.stats?.race?.stats || {};
  const mode = (title, rows) => `<div class="mode"><p class="mode-t">${title}</p>${rows
    .map(([k, v]) => `<div class="mode-row"><span>${k}</span><b>${v}</b></div>`)
    .join('')}</div>`;
  $('career-modes').innerHTML = [
    mode('Tennis', [
      ['Record', `${t.wins || 0}W – ${t.losses || 0}L`],
      ['Perfect hits', t.perfect || 0],
      ['Best rally', `${t.longestRally || 0} shots`],
    ]),
    mode('Flight', [
      ['Best run', `${f.bestScore || 0} pts`],
      ['Gates flown', f.rings || 0],
      ['Best combo', `×${f.bestCombo || 0}`],
    ]),
    mode('Grand prix', [
      ['Podiums', r.podiums || 0],
      ['Best finish', r.bestPlace ? `${r.bestPlace}` : '—'],
      ['Powerups thrown', r.items || 0],
    ]),
  ].join('');

  const labels = p.rivals?.labels || {};
  const rivalry = (key, empty) => {
    const row = p.rivals?.[key];
    if (!row) return `<div class="rival none">${empty}</div>`;
    const label = labels[key]?.label || (key === 'nemesis' ? 'Paper Cut' : 'Folded Duck');
    const record = key === 'nemesis'
      ? `${row.losses}L – ${row.wins}W`
      : `${row.wins}W – ${row.losses}L`;
    return `<div class="rival">
        <div class="rival-body"><p class="rival-k">${label}</p><p class="rival-n">${row.name}</p></div>
        <span class="rival-r">${record}</span>
      </div>`;
  };
  $('career-rivals').innerHTML = [
    rivalry('nemesis', 'No paper cuts yet. Lose a final and we will name someone.'),
    rivalry('favourite', 'No folded ducks yet. Beat someone twice and they are yours.'),
  ].join('');
}

$('career-open').addEventListener('click', () => {
  renderCareer(profileCache);
  $('career').hidden = false;
  rotatePun($('career-pun'), 'locker', 9000);
});
$('career-close').addEventListener('click', () => { $('career').hidden = true; });
$('career').addEventListener('click', (e) => {
  if (e.target === $('career')) $('career').hidden = true;
});

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const handle = $('handle').value.trim();
  const pin = $('pin').value.trim();
  $('auth-error').textContent = '';
  try {
    let res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ handle, pin }),
    });
    if (res.status === 401) {
      res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle, pin }),
      });
    }
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload.error || 'Could not sign in.');
    token = payload.token;
    localStorage.setItem(TOKEN_KEY, token);
    renderLocker(payload.profile);
    profileCache = payload.profile;
    socket.emit('register', { role: 'phone', room, token, hand });
    navigator.vibrate?.(20);
  } catch (err) {
    $('auth-error').textContent = err.message;
  }
});

/* ── boot ───────────────────────────────────────────────────────────────── */

$('enable').addEventListener('click', enableSensors);
if (!window.isSecureContext) {
  $('enable').textContent = 'Needs HTTPS';
  $('gate-note').textContent = 'This page is on http:// — motion sensors are blocked. Scan the QR again.';
}

/* ── calibration ────────────────────────────────────────────────────────── */

/**
 * Tap the rail to make "level" mean level. Gravity is already absolute, but a
 * phone held at a comfortable angle should read centre, not a permanent lean —
 * the same trick pocket-gyro-game uses, and the reason a tilting player isn't
 * fighting their own posture for three rounds.
 */
function calibrate() {
  calOffset = tiltFromSample({ a: motion?.a, gamma: latest?.gamma });
  lastTilt = 0;
  dragTilt = 0;
  $('marker').style.left = '50%';
  $('rail-note').style.opacity = '0.4';
  setTimeout(() => { $('rail-note').style.opacity = ''; }, 260);
  navigator.vibrate?.([8, 26, 8]);
}

/**
 * One gesture for the rail: a tap re-centres, a drag steers. Dragging only
 * drives the game on phones with no sensors, so a tilt player can still tap to
 * calibrate without fighting a finger.
 */
$('rail').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const rail = $('rail');
  const rect = rail.getBoundingClientRect();
  const startX = e.clientX;
  let moved = false;
  const apply = (ev) => {
    dragTilt = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
    if (Math.abs(ev.clientX - startX) > 8) moved = true;
  };
  if (!sensorEvents) apply(e);
  const move = (ev) => apply(ev);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (!moved) calibrate();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

setMode('tennis');
rotatePun($('pun'), 'phone', 11000);

loadProfile().then((profile) => {
  renderLocker(profile);
  setInterval(() => {
    const avatar = profile?.avatar || { species: 'crane', palette: 0 };
    paintMini(avatar, performance.now() / 1000);
  }, 1000 / 12);
});

document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
