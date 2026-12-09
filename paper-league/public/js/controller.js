/**
 * The phone remote.
 *
 * Streams orientation and motion at ~120 Hz and shows a small locker card with
 * your folded player. The screen decides what a swing means — it has the ball,
 * the court and the hand — but the phone reports which hand holds it, so the
 * direction of the sweep can be read as a forehand or a backhand.
 */
import { tiltFromSample } from '/shared/motion.js';
import { MotionFront } from '/shared/gyro-fusion.js';
import { drawAvatar, idlePose } from './avatar.js';
import { ATHLETE_LOOKS } from '/shared/athlete-looks.js';
import { normalizeKit } from '/shared/locker.js';
import { drawSticker, paintCraft, paintGolf, paintTrail } from './locker-art.js';
import { rotatePun } from './puns.js';
import { ACHIEVEMENT_TOTAL, achievementPercent, achievementProgressText } from './achievements.js';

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
// Paper Hoops difficulty, as the TV's start card last announced it.
let hoopsLevel = 'easy';
let dragTilt = null;
let shot = localStorage.getItem('paper-league-shot') || 'auto';
let precision = Number(localStorage.getItem('paper-league-gyro')) || 1;
let islesLaunch = null;
let islesPitch = 0;
// Shared Kaleydo sensor fusion: gyro-integrated quaternion pulled toward the OS orientation,
// with the gyro axis order learned from the phone itself instead of assumed.
const front = new MotionFront();
const GYRO_MAP_KEY = 'paper-league-gyro-map';
try { const saved = localStorage.getItem(GYRO_MAP_KEY); if (saved) front.axes.load(saved); } catch { /* private mode */ }
front.axes.onSure = (m) => { try { localStorage.setItem(GYRO_MAP_KEY, m); } catch { /* ignore */ } };
let fused = null; // latest { q, w } from the fusion, null until the sensors report
const SHOT_LABELS = { auto: 'AUTO', flat: 'FLAT', topspin: 'TOP', slice: 'SLICE', lob: 'LOB', drop: 'DROP', smash: 'SMASH', power: 'CANNON', chip: 'CHIP' };

const socket = window.io({ transports: ['websocket', 'polling'] });

// A per-room seat key: if this phone drops and comes back, the relay gives it
// the same slot, so the player returns to their own racer.
const SEAT_KEY = `paper-league-seat-${room}`;
let seatKey = null;
try { seatKey = localStorage.getItem(SEAT_KEY); } catch { /* private mode */ }
if (!seatKey) {
  seatKey = Math.random().toString(36).slice(2, 12);
  try { localStorage.setItem(SEAT_KEY, seatKey); } catch { /* private mode */ }
}

function setState(text, live) {
  $('state-text').textContent = text;
  $('dot').classList.toggle('on', Boolean(live));
}

socket.on('connect', () => {
  setState('linking…', false);
  socket.emit('register', { role: 'phone', room, token, hand, seat: seatKey });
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
  if (cmd.type === 'mode') {
    // Golf is a two-player mode: phones in slots 0 and 1 each play their own
    // golfer. Phones beyond that keep their lobby face.
    if (cmd.mode === 'golf' && Number.isInteger(slot) && slot > 1) return;
    setMode(cmd.mode);
  }
  else if (cmd.type === 'form' && (cmd.target === undefined || cmd.target === slot)) {
    formLabel = String(cmd.form || 'dart').toUpperCase();
    if (mode === 'isles' && $('isle-mode-label')) $('isle-mode-label').textContent = formLabel;
    paintAction();
    pulse($('chip'), 220);
  } else if (cmd.type === 'race-seat' && cmd.target === slot) {
    paintRaceSeat(cmd);
  } else if (cmd.type === 'hoops-difficulty') {
    // The TV's start card picks Easy or Hard; the copy here follows it.
    hoopsLevel = cmd.difficulty === 'easy' ? 'easy' : 'hard';
    if (mode === 'hoops') setMode('hoops');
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
  const fresh = profile.newAchievements || [];
  if (fresh.length) showBanner(`Achievement: ${fresh[0].name}`, 'STAMPED IN YOUR LOCKER · +50 COINS');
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
  const two = h.game === 'hoops' && Number(h.players) > 1;
  const mine = Number(h.turn) === slot;
  $('live-detail').textContent = two
    ? `${mine ? 'YOUR BALL' : `P${Number(h.turn) + 1} BALL`}${h.detail ? ` · ${h.detail}` : ''}`
    : h.detail || '';
  $('live-fill').style.width = `${Math.round((Number(h.progress) || 0) * 100)}%`;
});
setInterval(() => {
  if (hudAt && performance.now() - hudAt > 6000) {
    $('live').hidden = true;
    hudAt = 0;
  }
}, 1000);

let bannerTimer = 0;
function showBanner(quip, byline) {
  const el = $('death');
  if (!el) return;
  $('death-quip').textContent = quip;
  $('death-by').textContent = byline;
  el.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.hidden = true; }, 4300);
}

socket.on('feedback', (msg) => {
  if (!msg) return;
  const target = Number.isInteger(msg.target) ? msg.target : msg.slot;
  if (msg.type === 'death' && !Number.isInteger(target)) return;
  if (Number.isInteger(target) && target !== slot) return;
  if (msg.type === 'death') {
    const byline = msg.multi >= 3
      ? `SHEET DISTURBER · ×${msg.multi}`
      : msg.killer ? `${msg.killer} folded ${msg.victim}` : 'SENT TO RECYCLING';
    showBanner(msg.quip || "You've been folded.", byline);
    navigator.vibrate?.([18, 30, 45, 30, 70]);
    return;
  }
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
  // Fusion gets the real readings (null stays null: a missing axis is not a level phone).
  front.orientEvent({ t: performance.now(), alpha: e.alpha, beta: e.beta, gamma: e.gamma });
  latest = {
    alpha: e.alpha || 0,
    beta: e.beta || 0,
    gamma: e.gamma || 0,
  };
  flush();
}

function onMotion(e) {
  const rr = e.rotationRate, ac = e.acceleration, ig = e.accelerationIncludingGravity;
  const m = front.motionEvent({
    t: performance.now(),
    ra: rr?.alpha ?? null, rb: rr?.beta ?? null, rg: rr?.gamma ?? null,
    ax: ac?.x ?? null, ay: ac?.y ?? null, az: ac?.z ?? null,
    gx: ig?.x ?? null, gy: ig?.y ?? null, gz: ig?.z ?? null,
  });
  fused = m && m.q ? { q: [m.q[0], m.q[1], m.q[2], m.q[3]], w: { x: m.rx, y: m.ry, z: m.rz } } : null;
  const a = e.accelerationIncludingGravity || e.acceleration;
  const r = e.rotationRate;
  if (!a && !r) return;
  motion = {
    a: a ? { x: a.x || 0, y: a.y || 0, z: a.z || 0 } : null,
    r: r ? { x: r.beta || 0, y: r.gamma || 0, z: r.alpha || 0 } : null,
    // Tell the screen whether the magnitude includes gravity. A phone that
    // only exposes linear acceleration reports ~0 at rest, which must not be
    // mistaken for a snap.
    hasGravity: Boolean(e.accelerationIncludingGravity),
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
  // The paper plane climbs when the phone lies flat and dives when it is stood
  // upright. Beta is the phone's angle from the table, so it is a free pitch
  // stick whenever the screen is in Paper Isles; the other games ignore it.
  let beta = Number(latest?.beta);
  if (front.orient.have) {
    const up = front.orient.upDeviceInto([0, 0, 0]);
    beta = Math.atan2(up[1], up[2]) * 180 / Math.PI; // 0 flat, 90 upright, stable past vertical
  }
  if (Number.isFinite(beta)) {
    const targetPitch = Math.max(-1, Math.min(1, (60 - beta) / 55));
    islesPitch += (targetPitch - islesPitch) * 0.2;
  }
  const packet = {
    ...(latest || {}), ...(motion || {}), hand, cal: calOffset, t: now,
    // The shot the player armed on the phone, and how twitchy they want the
    // gyro to be. The screen applies both; the phone stays a sensor.
    shot: shot === 'auto' ? null : shot,
    precision,
    pitch: islesPitch,
  };
  // Additive fields: older screens ignore them, newer ones can use the fused pose.
  if (fused) {
    packet.q = fused.q;           // device→earth quaternion [x,y,z,w]
    packet.w = fused.w;           // angular velocity, device axes, rad/s
    packet.heading = front.orient.heading; // radians, or null until calibrated
    packet.gmap = front.axes.name;
    packet.gsure = front.axes.sure;
  }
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
  if (mode === 'isles') {
    const dot = $('isle-dot');
    if (dot) {
      dot.style.left = `${50 + lastTilt * 40}%`;
      dot.style.top = `${50 - islesPitch * 34}%`;
    }
    const tiltLabel = $('isle-tilt');
    if (tiltLabel) tiltLabel.textContent = lastTilt.toFixed(2);
    if (islesLaunch) {
      const fill = $('isle-launch-fill');
      if (fill) fill.style.width = `${Math.min(100, Math.round(((now - islesLaunch.since) / 1400) * 100))}%`;
    }
  }
}

function playWithButtons() {
  // Phones without a working gyro still get the full button path: SWING sends
  // the same button-A command the screen already understands, and the rail
  // emits the drag tilt on the same motion channel as a real gyro.
  streaming = true;
  dragTilt = 0;
  $('gate').style.display = 'none';
  $('play').classList.add('live');
  setState(slot === null ? 'waiting' : `player ${slot + 1}`, true);
  navigator.vibrate?.(10);
  requestWakeLock();
  flush();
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
      : mode === 'isles'
        ? `${which} hand · swing to flap`
        : mode === 'hoops'
          ? (hoopsLevel === 'easy' ? `EASY · ${which} hand · raise & snap to shoot` : `HARD · ${which} hand · dip to grab · snap to shoot`)
          : mode === 'golf'
            ? `${which} hand · swing to hit when you are up`
            : mode === 'hockey'
              ? 'tilt to slide your mallet'
              : `${which} hand · swing across`;
}

/** The second button is the mode's own verb: chip, club, fold or throw. */
function paintAction() {
  if (mode === 'flight') {
    $('chip').textContent = `FOLD · ${formLabel}`;
  } else if (mode === 'race') {
    $('chip').textContent = heldItem ? `ITEM · ${heldItem.toUpperCase()}` : 'ITEM';
  } else if (mode === 'isles') {
    $('chip').textContent = 'BOOST';
  } else if (mode === 'hoops') {
    $('chip').textContent = 'RESET';
  } else if (mode === 'golf') {
    $('chip').textContent = 'CLUB';
  } else if (mode === 'hockey') {
    $('chip').textContent = 'RESET';
  } else {
    $('chip').textContent = 'CHIP';
  }
  $('chip').classList.toggle('armed', (mode === 'race' && Boolean(heldItem)) || mode === 'golf');
}

function setMode(next) {
  mode = ['flight', 'race', 'isles', 'hoops', 'golf', 'hockey', 'lobby'].includes(next) ? next : 'tennis';
  const isles = mode === 'isles';
  const hoops = mode === 'hoops';
  const golf = mode === 'golf';
  const hockey = mode === 'hockey';
  const lobby = mode === 'lobby';
  const fullScreen = isles || hoops || golf || hockey;
  $('mode').textContent = isles ? 'PAPER ISLES'
    : hoops ? 'PAPER HOOPS'
      : golf ? 'PAPER LEAGUE GOLF'
        : hockey ? 'DESK AIR HOCKEY'
          : lobby ? 'PAPER LEAGUE'
            : mode === 'race' ? 'GRAND PRIX' : mode.toUpperCase();
  $('hand').style.visibility = mode === 'tennis' ? 'visible' : 'hidden';
  $('rail-note').innerHTML = isles
    ? 'Tilt to bank <b>·</b> hold THROW, swing, release <b>·</b> BOOST flaps'
    : hoops
      ? (hoopsLevel === 'easy'
        ? '<b>EASY</b> Hold still to lock your grip <b>·</b> your athlete picks up each ball <b>·</b> raise &amp; snap in the gold window <b>·</b> RESET recalibrates'
        : '<b>HARD</b> Hold still to lock your grip <b>·</b> dip down/out to grab <b>·</b> raise &amp; snap in the gold window <b>·</b> RESET recalibrates')
      : golf
        ? 'When you are up: tilt to aim <b>·</b> swing to hit <b>·</b> CLUB cycles driver, iron, wedge, putter <b>·</b> A is a gentle putt'
        : hockey
          ? 'Tilt to slide your mallet <b>·</b> move it fast into the puck for pace <b>·</b> no button needed'
          : lobby
            ? 'Pick a game on the big screen to pick up its controls.'
            : mode === 'flight'
              ? 'Tilt to bank <b>·</b> swing to boost <b>·</b> FOLD changes the paper'
              : mode === 'race'
                ? 'Tilt to steer <b>·</b> hold a turn to drift <b>·</b> ITEM throws the powerup'
                : '2v2 doubles <b>·</b> tilt to run, left and right as your own view shows them <b>·</b> swing across for a forehand, back for a backhand';
  const shots = document.querySelector('.shots-card');
  const pad = document.querySelector('.pad');
  const rail = document.querySelector('.rail-card');
  if (shots) shots.hidden = isles || lobby || hoops || golf || hockey;
  // Golf keeps the big SWING button as a putt fallback. Air hockey is
  // tilt-only, so its pad goes away and only pause/reset remain.
  if (pad) pad.hidden = isles || lobby || hockey;
  if ($('swing')) $('swing').hidden = hoops || hockey;
  if ($('chip')) $('chip').hidden = hockey;
  if ($('use')) $('use').hidden = isles || hoops || golf || hockey;
  // No sensor fallback exists in hoops: there is no button shot at all.
  if ($('enable-buttons')) $('enable-buttons').hidden = hoops;
  // Golf and hockey keep the tilt rail; it is the aim/mallet axis.
  if (rail) rail.hidden = isles || lobby || hoops;
  // The auth form is the way a guest signs in; keep it in the lobby, hide it
  // while a one-screen game is using its height.
  if ($('auth-form')) $('auth-form').hidden = fullScreen;
  if ($('auth-error')) $('auth-error').hidden = fullScreen;
  if ($('auth-page')) $('auth-page').hidden = fullScreen;
  if ($('isle-pad')) $('isle-pad').hidden = !isles;
  // The race pad needs no sensors: skip the motion gate and show the pad.
  const racing = mode === 'race';
  document.body.classList.toggle('racing', racing);
  if ($('race-pad')) $('race-pad').hidden = !racing;
  if (racing) {
    if (shots) shots.hidden = true;
    if (pad) pad.hidden = true;
    if (rail) rail.hidden = true;
    for (const id of ['auth-form', 'auth-error', 'auth-page']) if ($(id)) $(id).hidden = true;
    $('gate').style.display = 'none';
    $('play').classList.add('live');
  } else {
    releaseDrive();
    if (!streaming) {
      $('gate').style.display = '';
      $('play').classList.remove('live');
    }
  }
  if (isles && $('isle-mode-label')) $('isle-mode-label').textContent = formLabel;
  if (isles && $('isle-hint')) $('isle-hint').textContent = 'Hold THROW, swing, release. Tilt down to dive.';
  if ($('gate-title')) {
    $('gate-title').innerHTML = hoops
      ? 'Fold your phone<br /><em>into a shot.</em>'
      : golf
        ? 'Fold your phone<br /><em>into a golf club.</em>'
        : hockey
          ? 'Fold your phone<br /><em>into a mallet.</em>'
          : 'Fold your phone<br /><em>into a racket.</em>';
  }
  if ($('gate-copy')) {
    $('gate-copy').textContent = hoops
      ? (hoopsLevel === 'easy'
        ? 'Easy: hold still to calibrate your grip. Your athlete picks up every ball — raise the phone and snap. No fire button — the phone is the shot.'
        : 'Hard: hold still to calibrate your grip, dip down and out to grab, then raise and snap. No fire button — the phone is the shot.')
      : golf
        ? 'Tilt the phone to aim the white line. Swing to putt; the harder the swing, the longer the roll. B changes the paperclip club.'
        : hockey
          ? 'Tilt the phone to slide your mallet. Move it fast into the puck — the pace comes from the mallet, not a button.'
          : 'Motion needs permission and a secure page. Tap once, then swing like you mean it.';
  }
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

 // Carry the seat with the button. The relay also stamps the socket slot, but
// sending it here keeps the command meaningful if it is ever routed locally.
tap($('swing'), () => socket.emit('command', { type: 'button', button: 'A', slot }));
tap($('chip'), () => socket.emit('command', { type: 'button', button: 'B', slot }));
tap($('pause'), () => socket.emit('command', { type: 'pause' }));
tap($('use'), () => socket.emit('command', { type: 'use' }));

/* ── paper isles: hold, swing, release ─────────────────────────────────── */

const launchBtn = $('isle-launch');
if (launchBtn) {
  launchBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (islesLaunch) return;
    islesLaunch = { since: performance.now() };
    launchBtn.classList.add('charging');
    navigator.vibrate?.(8);
  });
}

function releaseIslesLaunch() {
  if (!islesLaunch) return;
  const held = (performance.now() - islesLaunch.since) / 1000;
  islesLaunch = null;
  launchBtn?.classList.remove('charging');
  const fill = $('isle-launch-fill');
  if (fill) fill.style.width = '0%';
  // The hold is the wind-up; the phone's line when it lets go is the throw's
  // direction. That is Kaleydo's bowling release, handed to a paper plane.
  const power = Math.max(0.3, Math.min(1, 0.32 + Math.min(0.46, (held / 1.4) * 0.46) + Math.min(0.22, Math.abs(lastTilt) * 0.22)));
  socket.emit('command', { type: 'throw', power, angle: lastTilt, spin: 0 });
  navigator.vibrate?.([10, 20, 12]);
}

window.addEventListener('pointerup', releaseIslesLaunch);
window.addEventListener('pointercancel', releaseIslesLaunch);

const boostBtn = $('isle-boost');
if (boostBtn) tap(boostBtn, () => socket.emit('command', { type: 'boost' }));
tap($('hand'), () => {
  hand = hand === 'right' ? 'left' : 'right';
  localStorage.setItem(HAND_KEY, hand);
  paintHand();
  socket.emit('command', { type: 'hand' });
});

/* ── race pad: stick + GAS / BRAKE / ITEM, all at once ─────────────────── */

// Each control owns its own pointer id, so a thumb on the stick and a thumb
// on GAS (or GAS and BRAKE together) never steal each other's touch.
const drive = { steer: 0, gas: false, brake: false };
let driveSentAt = 0;
let driveSentSteer = 0;
const raceStick = $('race-stick');
const raceKnob = $('race-knob');
const raceRing = $('race-ring');
let stickId = null;
let stickOrigin = null;
const holdReleases = [];

function sendDrive(force = false) {
  if (mode !== 'race' && !force) return;
  driveSentAt = performance.now();
  driveSentSteer = drive.steer;
  socket.emit('command', { type: 'drive', steer: Math.round(drive.steer * 100) / 100, gas: drive.gas, brake: drive.brake });
}

function paintStick(dx = 0, dy = 0) {
  if (!raceKnob) return;
  raceKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  raceStick?.setAttribute('aria-valuenow', drive.steer.toFixed(2));
}

/** Let go of everything: touch cancel, the page hidden, leaving the race. */
function releaseDrive() {
  const was = drive.gas || drive.brake || drive.steer !== 0;
  drive.steer = 0;
  drive.gas = false;
  drive.brake = false;
  stickId = null;
  stickOrigin = null;
  if (raceRing) { raceRing.style.left = '50%'; raceRing.style.top = '50%'; }
  if (raceKnob) { raceKnob.style.left = '50%'; raceKnob.style.top = '50%'; }
  paintStick();
  for (const off of holdReleases) off();
  if (was) sendDrive(true);
}

function holdButton(el, key) {
  if (!el) return;
  let id = null;
  const up = (e) => {
    if (e && e.pointerId !== id) return;
    id = null;
    drive[key] = false;
    el.classList.remove('down');
    sendDrive();
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (id !== null) return;
    id = e.pointerId;
    try { el.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
    drive[key] = true;
    el.classList.add('down');
    navigator.vibrate?.(6);
    sendDrive();
  });
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
  holdReleases.push(() => { id = null; drive[key] = false; el.classList.remove('down'); });
}

if (raceStick) {
  // A floating stick: centre is wherever the thumb lands.
  const moveStick = (e) => {
    if (e.pointerId !== stickId || !stickOrigin) return;
    const reach = stickOrigin.reach;
    const dx = Math.max(-reach, Math.min(reach, e.clientX - stickOrigin.x));
    const dy = Math.max(-reach, Math.min(reach, e.clientY - stickOrigin.y)) * 0.35;
    const k = dx / reach;
    const dead = 0.08;
    drive.steer = Math.abs(k) < dead ? 0 : Math.sign(k) * ((Math.abs(k) - dead) / (1 - dead));
    paintStick(dx, dy);
    if (Math.abs(drive.steer - driveSentSteer) > 0.04 || performance.now() - driveSentAt > 60) sendDrive();
  };
  raceStick.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (stickId !== null) return;
    stickId = e.pointerId;
    try { raceStick.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
    const rect = raceStick.getBoundingClientRect();
    stickOrigin = { x: e.clientX, y: e.clientY, reach: Math.max(40, Math.min(70, rect.width * 0.3)) };
    const left = `${e.clientX - rect.left}px`;
    const top = `${e.clientY - rect.top}px`;
    if (raceRing) { raceRing.style.left = left; raceRing.style.top = top; }
    if (raceKnob) { raceKnob.style.left = left; raceKnob.style.top = top; }
    moveStick(e);
  });
  raceStick.addEventListener('pointermove', moveStick);
  const stickUp = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    stickOrigin = null;
    drive.steer = 0;
    paintStick();
    sendDrive();
  };
  raceStick.addEventListener('pointerup', stickUp);
  raceStick.addEventListener('pointercancel', stickUp);
  raceStick.addEventListener('lostpointercapture', stickUp);
}
holdButton($('race-gas'), 'gas');
holdButton($('race-brake'), 'brake');
if ($('race-item')) {
  $('race-item').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    $('race-item').classList.add('down');
    navigator.vibrate?.(10);
    socket.emit('command', { type: 'race-item' });
  });
  const off = () => $('race-item').classList.remove('down');
  $('race-item').addEventListener('pointerup', off);
  $('race-item').addEventListener('pointercancel', off);
}
// A phone in a pocket or another app must not keep its thumb on GAS.
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseDrive(); });
window.addEventListener('pagehide', releaseDrive);
window.addEventListener('blur', releaseDrive);
// Heartbeat: the screen drops held inputs if it hears nothing for a moment.
setInterval(() => {
  if (mode === 'race' && !document.hidden && socket.connected) sendDrive();
}, 150);

let wasStapled = false;
/** The TV tells this seat what its ITEM button means right now. */
function paintRaceSeat(s) {
  const btn = $('race-item');
  if (!btn) return;
  const stapled = Boolean(s.stapled);
  btn.classList.toggle('mash', stapled);
  btn.classList.toggle('armed', !stapled && Boolean(s.item));
  $('race-item-label').textContent = stapled ? 'BREAK FREE!' : s.item ? String(s.itemLabel || s.item).toUpperCase() : 'ITEM';
  $('race-item-sub').textContent = stapled
    ? 'mash it'
    : s.blocked || (s.item ? (s.count > 1 ? `${s.count} left · press` : 'press to use') : 'drive through a box');
  if (stapled && !wasStapled) navigator.vibrate?.([30, 30, 30]);
  // This phone's own place and lap: the shared HUD broadcast is one seat's.
  if (Number.isInteger(s.place)) {
    hudAt = performance.now();
    $('live').hidden = false;
    $('live-label').textContent = 'THE LONG CREASE';
    $('live-big').textContent = `${s.place}${['st', 'nd', 'rd'][((s.place + 90) % 100 - 10) % 10 - 1] || 'th'}`;
    $('live-small').textContent = s.finished ? 'FINISHED' : `LAP ${s.lap}/${s.laps}`;
    $('live-detail').textContent = `of ${s.of}`;
    $('live-fill').style.width = `${Math.round((Number(s.progress) || 0) * 100)}%`;
  }
  wasStapled = stapled;
  if ($('race-tip')) $('race-tip').textContent = s.tip || '';
}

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
  const pose = idlePose(time, { racket: mode === 'tennis' });
  ctx.save();
  ctx.translate(w / 2, h * 0.95);
  ctx.scale(px, -px);
  drawAvatar(ctx, avatar, pose, px, false);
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
    $('auth-form').hidden = mode === 'isles';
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
  paintMini({ ...profile.avatar, handle: profile.handle }, performance.now() / 1000);
  if (!$('career').hidden) renderCareer(profile);
}

/* ── career sheet ───────────────────────────────────────────────────────── */

/** Six printed looks, tappable from the phone and saved to the same profile. */
function renderLooks(p) {
  const picker = $('look-picker');
  if (!picker) return;
  const current = p.avatar?.look || p.avatar?.species || 'crane';
  const look = ATHLETE_LOOKS.find((l) => l.id === current) || ATHLETE_LOOKS[0];
  $('career-look-name').textContent = look.label.toUpperCase();
  picker.hidden = false;
  picker.innerHTML = ATHLETE_LOOKS.map((l) => `
    <button class="look-btn ${l.id === current ? 'sel' : ''}" data-look="${l.id}" type="button" aria-pressed="${l.id === current}">
      <canvas width="60" height="58" data-look-preview="${l.id}" aria-hidden="true"></canvas>
      <span>${l.label}</span>
    </button>`).join('');
  for (const canvas of picker.querySelectorAll('[data-look-preview]')) {
    paintLookThumb(canvas, { ...p.avatar, handle: p.handle, look: canvas.dataset.lookPreview, species: canvas.dataset.lookPreview });
  }
}

let kitTab = 'plane';

/** The Locker shelf for one tab: what is equipped, and how to unlock the rest. */
function renderKit(p) {
  const box = $('kit');
  if (!p?.locker) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const kit = normalizeKit(p.avatar?.kit);
  const shelf = p.locker;
  for (const b of box.querySelectorAll('[data-kit-tab]')) b.setAttribute('aria-selected', String(b.dataset.kitTab === kitTab));
  const piece = (part, it, on, art) => `
    <button type="button" class="kit-btn ${on ? 'sel' : ''} ${it.unlocked ? '' : 'locked'}" data-kit-part="${part}" data-kit-id="${it.id}" aria-pressed="${on}" ${it.unlocked ? '' : 'disabled'}>
      ${art}<span>${it.label}</span><small>${on ? 'Equipped' : it.unlocked ? '' : `Locked · ${it.how}`}</small>
    </button>`;
  const row = (title, part, list, current, art) => `<p>${title}</p><div class="kit-row">${list.map((it) => piece(part, it, it.id === current, art(it))).join('')}</div>`;
  const swatch = (it) => `<i style="background:${it.hex}"></i>`;
  const thumb = (kind) => (it) => `<canvas data-kit-art="${kind}" data-kit-art-id="${it.id}" aria-hidden="true"></canvas>`;
  const label = (list, id) => list.find((x) => x.id === id)?.label || id;
  const preview = $('kit-preview');
  let html;
  let name;
  if (kitTab === 'plane' || kitTab === 'boat') {
    const k = kit[kitTab];
    html = row('Colour', `${kitTab}.color`, shelf.colors, k.color, swatch)
      + row('Sticker', `${kitTab}.sticker`, shelf.stickers, k.sticker, thumb('sticker'));
    name = `${label(shelf.colors, k.color)} · ${label(shelf.stickers, k.sticker)}`;
    paintCraft(preview, kitTab, k);
  } else if (kitTab === 'trail') {
    html = row('Trail', 'trail', shelf.trails, kit.trail, thumb('trail'));
    name = label(shelf.trails, kit.trail);
    paintTrail(preview, kit.trail);
  } else {
    html = row('Golf outfit · same pilot', 'golf', shelf.golf, kit.golf, thumb('golf'));
    name = label(shelf.golf, kit.golf);
    paintGolf(preview, kit.golf);
  }
  $('kit-name').textContent = name.toUpperCase();
  preview.setAttribute('aria-label', `Equipped ${kitTab}: ${name}`);
  $('kit-shelf').innerHTML = html;
  for (const c of $('kit-shelf').querySelectorAll('[data-kit-art]')) {
    const id = c.dataset.kitArtId;
    if (c.dataset.kitArt === 'trail') paintTrail(c, id);
    else if (c.dataset.kitArt === 'golf') paintGolf(c, id);
    else {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.round((c.clientWidth || 40) * dpr);
      c.height = Math.round((c.clientHeight || 24) * dpr);
      drawSticker(c.getContext('2d'), id, c.width / 2, c.height / 2, c.height * 0.36);
    }
  }
}

/** Save avatar fields (look or kit) to the profile; the TV hears it through presence. */
async function saveAvatar(patch) {
  const res = await fetch('/api/me/avatar', {
    method: 'PATCH',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...profileCache.avatar, ...patch }),
  });
  const payload = await res.json();
  if (!res.ok) throw new Error(payload.error || `avatar ${res.status}`);
  profileCache = payload.profile;
  renderLocker(profileCache);
  renderCareer(profileCache);
}

function paintLookThumb(canvas, avatar) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 50;
  const h = canvas.clientHeight || 45;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const s = Math.min(w / 1.8, h / 2.1);
  ctx.save();
  ctx.translate(w / 2, h - 2);
  ctx.scale(s, -s);
  drawAvatar(ctx, avatar, idlePose(0.8, { yaw: 0.18 }), s, false);
  ctx.restore();
}

function renderCareer(profile) {
  const p = profile || profileCache;
  if (!p) {
    $('career-handle').textContent = 'Guest';
    $('career-line').textContent = 'Sign in and every fold is written down.';
    $('career-overall').innerHTML = '';
    $('career-ach-count').textContent = `0/${ACHIEVEMENT_TOTAL}`;
    $('career-achievements').innerHTML = '<div class="rival none">Sign in to start a paper trail.</div>';
    $('career-modes').innerHTML = '';
    $('look-picker').hidden = true;
    $('look-picker').innerHTML = '';
    $('career-look-name').textContent = 'CRANE';
    $('kit').hidden = true;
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
    [`◉ ${p.coins || 0}`, 'coins'],
  ].map(([value, key]) => `<div><b>${value}</b><span>${key}</span></div>`).join('');
  renderLooks(p);
  renderKit(p);

  const achievements = p.achievements || [];
  $('career-ach-count').textContent = `${p.achievementCount || 0}/${achievements.length || ACHIEVEMENT_TOTAL}`;
  $('career-achievements').innerHTML = achievements.length
    ? achievements.map((a) => `
      <div class="ach ${a.unlocked ? 'on' : ''}">
        <span class="ach-icon">${a.icon}</span>
        <div class="ach-body">
          <p class="ach-name">${a.name}</p>
          <p class="ach-desc">${a.desc}</p>
          <div class="ach-bar"><i style="width:${achievementPercent(a)}%"></i></div>
          <div class="ach-meta"><span>${a.unlocked ? 'STAMPED' : 'LOCKED'}</span><span>${a.unlocked ? '+50 COINS' : achievementProgressText(a)}</span></div>
        </div>
      </div>`).join('')
    : '<div class="rival none">Sign in to start a paper trail.</div>';

  const t = p.stats?.tennis?.stats || {};
  const f = p.stats?.flight?.stats || {};
  const r = p.stats?.race?.stats || {};
  const i = p.stats?.isles?.stats || {};
  const h = p.stats?.hoops?.stats || {};
  const g = p.stats?.golf?.stats || {};
  const k = p.stats?.hockey?.stats || {};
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
    mode('Paper Isles', [
      ['Record', `${i.wins || 0}W – ${i.losses || 0}L`],
      ['Hoops', i.islesRings || 0],
      ['Best landing', i.bestLanding ? `${i.bestLanding}%` : '—'],
      ['Best run', `${i.bestIslesScore || 0} pts`],
    ]),
    mode('Paper Hoops', [
      ['Record', `${h.wins || 0}W – ${h.losses || 0}L`],
      ['Makes', `${h.hoopsMakes || 0}/${h.hoopsAttempts || 0}`],
      ['Swishes', h.hoopsSwishes || 0],
      ['Best · Easy', `${h.bestHoopsScoreEasy || 0} pts`],
      ['Best · Hard', `${Math.max(h.bestHoopsScoreHard || 0, h.bestHoopsScore || 0)} pts`],
    ]),
    mode('Paper League Golf', [
      ['Rounds', g.golfRounds || 0],
      ['Best round', g.bestGolfStrokes ? `${g.bestGolfStrokes} strokes` : '—'],
      ['Best to par', g.golfRounds ? `${g.bestGolfRelative > 0 ? '+' : ''}${g.bestGolfRelative || 0}` : '—'],
      ['Birdies', g.golfBirdies || 0],
    ]),
    mode('Desk Air Hockey', [
      ['Record', `${k.wins || 0}W – ${k.losses || 0}L`],
      ['Goals for', k.hockeyGoalsFor || 0],
      ['Goals against', k.hockeyGoalsAgainst || 0],
      ['Shutouts', k.hockeyShutouts || 0],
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
  // Unhide first so the preview canvases measure their real size.
  $('career').hidden = false;
  renderCareer(profileCache);
  rotatePun($('career-pun'), 'locker', 9000);
});

$('look-picker').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-look]');
  if (!button || !profileCache || !token) return;
  const look = button.dataset.look;
  if (look === (profileCache.avatar?.look || profileCache.avatar?.species)) return;
  button.disabled = true;
  try {
    await saveAvatar({ look, species: look });
  } catch (err) {
    console.warn('look change failed', err);
    button.disabled = false;
    $('who-line').textContent = 'Could not change look — try again';
  }
});

$('kit').addEventListener('click', async (event) => {
  const tab = event.target.closest('[data-kit-tab]');
  if (tab) {
    kitTab = tab.dataset.kitTab;
    renderKit(profileCache);
    return;
  }
  const button = event.target.closest('[data-kit-part]');
  if (!button || button.disabled || !profileCache || !token) return;
  if (button.classList.contains('sel')) return;
  const [side, field] = button.dataset.kitPart.split('.');
  const kit = normalizeKit(profileCache.avatar?.kit);
  if (field) kit[side] = { ...kit[side], [field]: button.dataset.kitId };
  else kit[side] = button.dataset.kitId;
  button.disabled = true;
  try {
    await saveAvatar({ kit });
    $('kit-note').textContent = 'Equipped. The TV shows it next match.';
  } catch (err) {
    button.disabled = false;
    $('kit-note').textContent = err.message || 'Could not equip that — try again';
  }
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
    socket.emit('register', { role: 'phone', room, token, hand, seat: seatKey });
    navigator.vibrate?.(20);
  } catch (err) {
    $('auth-error').textContent = err.message;
  }
});

/* ── boot ───────────────────────────────────────────────────────────────── */

$('enable').addEventListener('click', enableSensors);
$('enable-buttons').addEventListener('click', playWithButtons);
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
  front.orient.calibrate(); // "I'm facing the screen": works however the phone is held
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
    // In button-only mode this is the only way the screen learns the aim.
    if (streaming && !sensorEvents) flush();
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

const authPage = $('auth-page');
if (authPage) {
  authPage.href = `/login.html?next=controller${room ? `&room=${encodeURIComponent(room)}` : ''}`;
}

setMode('tennis');
rotatePun($('pun'), 'phone', 11000);

loadProfile().then((profile) => {
  renderLocker(profile);
  setInterval(() => {
    const avatar = profile?.avatar
      ? { ...profile.avatar, handle: profile.handle }
      : { species: 'crane', palette: 0 };
    paintMini(avatar, performance.now() / 1000);
  }, 1000 / 12);
});

document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
