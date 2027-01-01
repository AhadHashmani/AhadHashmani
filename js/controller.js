import { playtest } from './playtest.js';
import { pulse as buzz, latency, soundToggle, soundOn } from './phone-feedback.js';
/**
 * The phone remote.
 *
 * Streams orientation and motion at ~120 Hz and shows a small locker card with
 * your folded player. The screen decides what a swing means — it has the ball,
 * the court and the hand — but the phone reports which hand holds it, so the
 * direction of the sweep can be read as a forehand or a backhand.
 */
import { RaceWheel, tiltFromSample } from '/AhadHashmani/shared/motion.js';
import { meterMax, tapMeter } from '/AhadHashmani/shared/hoops-motion.js';
import { MotionFront } from '/AhadHashmani/shared/gyro-fusion.js';
import { drawAvatar, idlePose } from './avatar.js';
import { ATHLETE_LOOKS } from '/AhadHashmani/shared/athlete-looks.js';
import { rotatePun } from './puns.js';
import { ACHIEVEMENT_TOTAL, achievementPercent, achievementProgressText } from './achievements.js';

const $ = (id) => document.getElementById(id);
const setup = $('setup');
const params = new URLSearchParams(location.search);
const room = String(params.get('room') || '').toUpperCase().slice(0, 6);
const TOKEN_KEY = 'paper-league-token';
const HAND_KEY = 'paper-league-hand';
const PARTY_KEY = `paper-league-party:${room}`;
const SPORT_NAMES = {
  tennis: 'Tennis', hoops: 'Paper Hoops', golf: 'Golf', hockey: 'Desk Air Hockey',
  flight: 'Flight', race: 'Grand Prix', isles: 'Paper Isles',
  bowling: 'Bowling', baseball: 'Home Run Derby', archery: 'Archery', duel: 'Sword Duel',
};

const store = {
  getItem(k) { try { return localStorage.getItem(k); } catch { return null; } },
  setItem(k,v) { try { localStorage.setItem(k,v); } catch {} },
  removeItem(k) { try { localStorage.removeItem(k); } catch {} },
};
const guest = { name: store.getItem('player-name'), species: store.getItem('player-look') || 'crane' };
let token = store.getItem(TOKEN_KEY) || null;
let hand = store.getItem(HAND_KEY) === 'left' ? 'left' : 'right';
let mode = 'tennis';
const driving = () => mode === 'flight' || mode === 'race';
let cancelSteer = null;
let slot = null;
let streaming = false;
let latest = null;
let motion = null;
let lastEmit = 0;
let lastPulse = 0;
let sensorEvents = 0;
let rawEvents = 0;
let listening = false;
let lastSample = -Infinity;
let steadySince = 0;
let gripReference = 0;

function sampleReceived() {
  const now = performance.now();
  if (!sensorEvents) updateInput(true);
  sensorEvents++;
  if (!$('grip').hidden && setup.open) {
    const tilt = tiltFromSample({ a: motion?.a, gamma: latest?.gamma });
    const rate = motion?.r;
    if (now - lastSample > 300 || !steadySince || Math.abs(tilt - gripReference) > 0.06 ||
        (rate && Math.hypot(rate.x, rate.y, rate.z) > 16)) {
      steadySince = now;
      gripReference = tilt;
    }
  }
  lastSample = now;
}

function steeringHint(live) {
  const water = $('rail').dataset.terrain === 'water';
  const tip = !water ? 'Release to center.' : mode === 'race'
    ? 'Turn hard, then center to boost.'
    : 'Center two gates to boost.';
  $('rail-note').textContent = (live ? 'Tilt to steer. ' : 'Drag to steer. ') +
    (live && !water ? 'Tap the track to center.' : tip);
  $('stroke').textContent = live ? 'Tap or swing' : 'Tap to surge';
}

function updateInput(live) {
  $('input-status').textContent = live ? 'Motion' : listening ? 'Waiting…' : 'Touch';
  $('input-status').dataset.live = String(live);
  $('center-grip').hidden = !live;
  $('switch-input').textContent = listening ? 'Use touch' : 'Enable motion';
  if (mode === 'isles') {
    $('isle-hint').textContent = live ? 'Tilt to bank. Tip forward to dive.' : 'Drag the plane to steer. Slide up to climb.';
    $('isle-launch').querySelector('small').textContent = live ? 'Hold, swing, release' : 'Hold, then release';
  }
  if (driving()) steeringHint(live);
  if (mode === 'hockey') {
    $('rail-note').textContent = live ? 'Tilt to move. Swipe the mallet into the puck to hit harder.'
      : 'Drag in any direction. Slide up to attack or down to defend.';
    if (live) $('marker').style.removeProperty('top');
  }
  if (mode === 'hoops') {
    $('swing').querySelector('b').textContent = live ? 'GRAB' : 'HOLD';
    $('rail-note').textContent = live
      ? 'Tap Grab or tip down. Lift, then flick forward in the green.'
      : 'Hold to grab and raise. Slide to aim. Release in the green.';
  }
  if (mode === 'lobby') $('rail-note').textContent = live ? 'Tilt to test your grip. Tap Center to reset.' : 'Drag the ball to test your controls.';
}

function stopSensors() {
  wheel.reset();
  window.removeEventListener('deviceorientation', onOrientation, true);
  window.removeEventListener('deviceorientationabsolute', onOrientation, true);
  window.removeEventListener('devicemotion', onMotion, true);
  listening = false;
  latest = motion = fused = orientationSource = null;
  sensorEvents = lastTilt = steadySince = 0;
  lastSample = -Infinity;
  $('marker').style.left = '50%';
  $('marker').style.removeProperty('rotate');
  updateInput(false);
}
let orientationSource = null;
const wheel = new RaceWheel();
let lastTilt = 0;
let calOffset = Number(store.getItem('player-grip')) || 0;
let profileCache = null;
let partySession = null;
let partyState = null;
let pairedHandle = null;
try { partySession = sessionStorage.getItem(PARTY_KEY); } catch { /* private mode */ }
let formLabel = 'DART';
let heldItem = null;
let dragTilt = null;
let malletLean = 0;
let shot = store.getItem('paper-league-shot') || 'auto';
let precision = Number(store.getItem('paper-league-gyro')) || 1;
let islesLaunch = null;
let islesPitch = 0;
// Shared Kaleydo sensor fusion: gyro-integrated quaternion pulled toward the OS orientation,
// with the gyro axis order learned from the phone itself instead of assumed.
const front = new MotionFront();
const GYRO_MAP_KEY = 'paper-league-gyro-map';
try { const saved = store.getItem(GYRO_MAP_KEY); if (saved) front.axes.load(saved); } catch { /* private mode */ }
front.axes.onSure = (m) => { try { store.setItem(GYRO_MAP_KEY, m); } catch { /* ignore */ } };
let fused = null; // latest { q, w } from the fusion, null until the sensors report
const SHOT_LABELS = { auto: 'AUTO', flat: 'FLAT', topspin: 'TOP', slice: 'SLICE', lob: 'LOB', drop: 'DROP', smash: 'SMASH', power: 'CANNON', chip: 'CHIP' };

let tones;
const bar = document.querySelector('header');
latency(bar);
soundToggle(bar, () => { tones ??= new AudioContext(); });
document.addEventListener('click', e => {
  if (!soundOn() || !e.target.closest('button') || !window.AudioContext) return;
  tones ??= new AudioContext();
  const osc = tones.createOscillator(), gain = tones.createGain();
  gain.gain.value = 0.045;
  gain.gain.exponentialRampToValueAtTime(0.001, tones.currentTime + 0.08);
  osc.connect(gain).connect(tones.destination);
  osc.start(); osc.stop(tones.currentTime + 0.08);
});
const socket = window.io({ transports: ['websocket', 'polling'], reconnectionDelay: 350, reconnectionDelayMax: 1500 });

const logPlay = playtest($('playtest'), () => socket, () => mode, () => listening);

function registerPhone() {
  socket.emit('register', { role: 'phone', room, token, hand, partySession, name: guest.name, avatar: guest });
}

function renderParty() {
  // A game can be selected while the phone is still choosing its input.
  if (setup.open) return;
  const selected = partyState?.mode || 'lobby';
  const sport = SPORT_NAMES[partyState?.game || selected] || 'Arcade';
  const embedded = selected === 'golf' || selected === 'arcade';
  const waiting = selected === 'lobby';
  const ready = Boolean(partyState?.ready);
  const pad = $('party-pad');
  if (embedded) {
    const search = new URLSearchParams({ party: room });
    let url;
    if (selected === 'golf') {
      search.set('room', partyState.golfRoom);
      url = `/AhadHashmani/golf.html?${search}#${new URLSearchParams({ partySession })}`;
    } else {
      search.set('auto', '1');
      search.set('partyName', pairedHandle || `Player ${slot + 1}`);
      search.set('sport', partyState.game);
      url = `/AhadHashmani/kaleydo/controller.html?${search}#${new URLSearchParams({ partySession })}`;
    }
    if (pad.getAttribute('src') !== url) pad.src = url;
    pad.title = `${sport} controls`;
  } else if (pad.hasAttribute('src')) pad.removeAttribute('src');
  if (embedded || waiting) logPlay.stop();
  pad.hidden = !embedded;
  $('play').hidden = embedded;
  $('gate').style.display = streaming || waiting || embedded || !ready ? 'none' : '';
  $('play').classList.toggle('live', waiting || !ready || streaming);
  document.body.classList.toggle('party-locker', waiting || !ready);
  setMode(waiting || !ready || embedded ? 'lobby' : selected);
  $('party-status').hidden = !partyState || embedded || (ready && streaming);
  $('party-game').textContent = waiting ? 'Party lobby' : sport;
  $('party-note').textContent = waiting
    ? 'Choose a game on the big screen. Keep this page open to play.'
    : 'Connecting your controls…';
  $('party-ready').hidden = waiting || ready;
  // Native controls use this socket. Embedded pads acknowledge their own connection.
  if (!waiting && !embedded && !ready) readyParty(true);
}

function setState(text, live) {
  $('state-text').textContent = text;
  $('dot').classList.toggle('on', Boolean(live));
}

socket.on('connect', () => {
  setState('linking…', false);
  if (!setup.open || $('identity').hidden) registerPhone();
});
socket.on('disconnect', () => setState('Reconnecting…', false));
socket.on('connect_error', () => setState('Reconnecting…', false));

socket.on('registered', (payload) => {
  slot = payload.slot;
  document.body.style.setProperty('--seat', ['#2776b2','#bf5022','#24875d','#9355bb'][slot % 4]);
  pairedHandle = payload.handle || guest.name;
  requestWakeLock();
  if (payload.room) $('room').textContent = payload.room;
  setState(slot === null ? 'waiting' : `player ${slot + 1}`, true);
  if (payload.partySession) {
    partySession = payload.partySession;
    try { sessionStorage.setItem(PARTY_KEY, partySession); } catch { /* private mode */ }
  } else {
    $('gate').style.display = streaming ? 'none' : '';
    $('play').classList.toggle('live', streaming);
    setMode('tennis');
  }
});
socket.on('party:state', (selection) => {
  if (!partySession) return;
  if (selection.revision !== partyState?.revision) {
    $('live').hidden = true;
    $('death').hidden = true;
    $('career').hidden = true;
    heldItem = null;
  }
  partyState = selection;
  renderParty();
});
socket.on('party:replaced', () => {
  socket.disconnect();
  partyState = null;
  renderParty();
  setState('open on another tab', false);
});
function readyParty(ready) {
  if (partyState) socket.emit('party:ready', { revision: partyState.revision, ready });
}
$('party-ready').addEventListener('click', () => readyParty(true));
window.addEventListener('message', (event) => {
  const pad = $('party-pad');
  if (event.origin !== location.origin || pad.hidden || event.source !== pad.contentWindow
    || event.data?.type !== 'paper:pad-ready') return;
  readyParty(Boolean(event.data.ready));
});
socket.on('room-missing', () => {
  setState('room not found', false);
  $('room').textContent = room || '—';
  showDiag('That room has closed', 'Ask the big screen for a fresh QR code and scan again.');
});
socket.on('slot-denied', (payload) => showDiag('Room full', payload.reason || 'All player slots are full.'));

// The screen tells the phone which game it is holding; the controls are the
// same, but the labels should not lie about it.
socket.on('command', (cmd) => {
  if (!cmd) return;
  if (cmd.type === 'mode') {
    if (partySession) return;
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
  } else if (cmd.type === 'item' && (cmd.target === undefined || cmd.target === slot)) {
    heldItem = cmd.item || null;
    paintAction();
    if (heldItem) {
      pulse($('chip'), 220);
      buzz('confirm');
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
  if (partyState && (partyState.mode === 'lobby' || !partyState.ready)) return;
  hudAt = performance.now();
  if (driving()) {
    if (mode === 'flight') {
      const item = h.items?.[0];
      $('use').textContent = item ? 'USE · ' + String(item).toUpperCase() : 'NO ITEM';
      $('use').classList.toggle('armed', Boolean(item));
    }
    if (mode === 'race' && h.seats?.[slot]) {
      h = { ...h, ...h.seats[slot] };
      if (heldItem !== h.item) {
        heldItem = h.item;
        paintAction();
      }
    }
    const terrain = (mode === 'race' ? h.terrain : h.mode) || 'air';
    if ($('rail').dataset.terrain !== terrain) {
      $('rail').dataset.terrain = terrain;
      steeringHint(sensorEvents > 0);
    }
  }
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
  if (msg.release) logPlay.record('release');
  else if (msg.type === 'hit') logPlay.record('hit');
  if (mode === 'hoops' && msg.game === 'hoops') {
    if (msg.type === 'gather') {
      const [lo, hi] = msg.band;
      const rail = $('rail').style;
      rail.setProperty('--shot-zone', (84 - (lo + hi) * 34) + '%');
      rail.setProperty('--shot-band', (hi - lo) * 68 + '%');
      hoopsGrip = msg.grip ?? latest?.beta ?? 0;
      $('stroke').textContent = sensorEvents ? 'Ball ready · lift and flick' : 'Release in the green';
      buzz('tap');
    } else if (msg.release) {
      resetLift();
      $('stroke').textContent = msg.release;
    }
  }
  if (msg.type === 'death') {
    const byline = msg.multi >= 3
      ? `SHEET DISTURBER · ×${msg.multi}`
      : msg.killer ? `${msg.killer} folded ${msg.victim}` : 'SENT TO RECYCLING';
    showBanner(msg.quip || "You've been folded.", byline);
    buzz('confirm');
    return;
  }
  if (msg.type === 'slice') buzz('big');
  else if (msg.type === 'hit') buzz('hit');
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


  // Fusion gets the real readings (null stays null: a missing axis is not a level phone).
  front.orientEvent({ t: performance.now(), alpha: e.alpha, beta: e.beta, gamma: e.gamma });
  latest = {
    alpha: e.alpha || 0,
    beta: e.beta || 0,
    gamma: e.gamma || 0,
  };
  sampleReceived();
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
  if (m && rr && (Number.isFinite(rr.alpha) || Number.isFinite(rr.beta) || Number.isFinite(rr.gamma))) sampleReceived();
  flush();
}

function flush() {
  if (mode === 'lobby' && sensorEvents && !setup.open) {
    const axis = tiltFromSample({ a: motion?.a, gamma: latest?.gamma });
    $('marker').style.left = `${50 + 38 * Math.max(-1, Math.min(1, axis - calOffset))}%`;
  }
  if (mode === 'lobby' || setup.open || !streaming || (partySession && (!partyState?.ready || !$('party-pad').hidden))) return;
  const now = performance.now();
  const swing = (mode === 'tennis' || mode === 'golf') && motion?.r &&
    Math.max(Math.abs(motion.r.x), Math.abs(motion.r.y), Math.abs(motion.r.z)) > 90;
  if (now - lastEmit < (swing ? 8 : 16)) return;
  lastEmit = now;
  // `hand` travels with every sample: the screen needs both halves of the
  // stroke, the hand and the direction the phone is moving.
  // The paper plane climbs when the phone lies flat and dives when it is stood
  // upright. Beta is the phone's angle from the table, so it is a free pitch
  // stick whenever the screen is in Paper Isles; the other games ignore it.
  let beta = Number(latest?.beta);
  if (sensorEvents && front.orient.have) {
    const up = front.orient.upDeviceInto([0, 0, 0]);
    beta = Math.atan2(up[1], up[2]) * 180 / Math.PI; // 0 flat, 90 upright, stable past vertical
  }
  if (sensorEvents && Number.isFinite(beta)) {
    const targetPitch = Math.max(-1, Math.min(1, (60 - beta) / 55));
    islesPitch += (targetPitch - islesPitch) * 0.2;
  }
  const packet = {
    ...(latest || {}), ...(motion || {}), hand, cal: sensorEvents ? calOffset : 0, t: now,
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
  if (mode === 'hockey' && !sensorEvents && dragTilt !== null) packet.mallet = { aim: dragTilt, lean: malletLean };
  if (mode === 'race') packet.steer = sensorEvents ? wheel.update(packet) : (dragTilt ?? 0);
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
  const tilt = Math.max(-1, Math.min(1, raw - (sensorEvents ? calOffset : 0)));
  lastTilt = packet.steer ?? (lastTilt + (tilt - lastTilt) * 0.2);
  if (driving()) $('marker').style.rotate = (sensorEvents ? lastTilt : dragTilt) * 28 + 'deg';
  if (mode === 'hoops' && sensorEvents && hoopsGrip !== null && !hoopsHold) {
    showLift((packet.beta - hoopsGrip) / meterMax());
  }
  if (!hoopsHold && sensorEvents) $('marker').style.left = `${50 + lastTilt * 38}%`;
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
  stopSensors();
  // Phones without a working gyro still get the full button path: SWING sends
  // the same button-A command the screen already understands, and the rail
  // emits the drag tilt on the same motion channel as a real gyro.
  streaming = true;
  dragTilt = 0;
  if (driving()) {
    lastEmit = 0;
    flush();
  }
  $('gate').style.display = 'none';
  $('play').classList.add('live');
  if (partyState) renderParty();
  setState(slot === null ? 'waiting' : `player ${slot + 1}`, true);
  if (navigator.userActivation?.hasBeenActive) buzz('tap');
  requestWakeLock();
  flush();
}

async function enableSensors() {
  const note = $(setup.open ? 'setup-error' : 'gate-note');
  note.textContent = '';
  if (!window.isSecureContext) {
    note.textContent = 'Motion needs HTTPS. Scan the new QR code on the big screen or use buttons.';
    return false;
  }
  try {
    // Both permission requests must start in the tap, before the first await.
    const results = await Promise.all([window.DeviceMotionEvent, window.DeviceOrientationEvent]
      .filter(sensor => typeof sensor?.requestPermission === 'function')
      .map(sensor => sensor.requestPermission()));
    if (results.some(result => result !== 'granted')) {
      note.textContent = 'Motion is blocked. Allow motion for this site in your browser settings, then try again.';
      return false;
    }
  } catch {
    note.textContent = 'Open this page in Safari or Chrome and tap Enable motion again.';
    return false;
  }

  listening = true;
  updateInput(false);
  window.addEventListener('deviceorientation', onOrientation, true);
  window.addEventListener('deviceorientationabsolute', onOrientation, true);
  window.addEventListener('devicemotion', onMotion, true);
  streaming = true;
  $('gate').style.display = 'none';
  $('play').classList.add('live');
  if (partyState) renderParty();
  setState(slot === null ? 'waiting' : `player ${slot + 1}`, true);
  if (navigator.userActivation?.hasBeenActive) buzz('confirm');
  requestWakeLock();

  setTimeout(() => {
    if (!listening || sensorEvents > 0) return;
    if (driving()) {
      playWithButtons();
      $('input-note').textContent = 'No motion signal. Drag to steer or try enabling motion again.';
      $('input-note').hidden = false;
      return;
    }
    showDiag(
      rawEvents > 0 ? 'Sensors report nothing' : 'No sensor data yet',
      rawEvents > 0
        ? 'Events fire but arrive empty — move the phone in a figure-8 to settle the compass.'
        : 'This browser may block motion. Chrome: ⋮ → Settings → Site settings → Motion sensors.',
    );
  }, 2600);
  return true;
}

let wake;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && socket.connected) requestWakeLock();
});
async function requestWakeLock() {
  try {
    if (!wake || wake.released) wake = await navigator.wakeLock?.request('screen');
    await screen.orientation?.lock?.('portrait');
  } catch { /* not fatal */ }
}

/* ── buttons ────────────────────────────────────────────────────────────── */

function tap(el, fn) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    buzz('tap');
    fn();
  });
}

/*
 * Paper Hoops fallback pad. Press and hold the big button to raise (the TV's
 * release meter climbs), slide sideways to aim, let go to shoot. It sends
 * commands, never fake motion, so the motion reader is untouched.
 */
let hoopsHold = null;
let hoopsGrip = null;

function showLift(value) {
  $('rail').style.setProperty('--shot-lift', (84 - 68 * Math.max(0, Math.min(1, value))) + '%');
}

function resetLift() {
  hoopsGrip = null;
  if (hoopsHold) cancelAnimationFrame(hoopsHold.frame);
  hoopsHold = null;
  showLift(0);
}

function holdLift() {
  if (!hoopsHold) return;
  showLift(tapMeter(performance.now() - hoopsHold.at));
  hoopsHold.frame = requestAnimationFrame(holdLift);
}
let hoopsMoveAt = 0;
function hoopsAim(e) {
  const width = Math.max(120, $('swing')?.getBoundingClientRect().width || 240);
  return Math.max(-1, Math.min(1, (e.clientX - hoopsHold.x0) / (width * 0.4)));
}
$('swing')?.addEventListener('pointerdown', (e) => {
  if (mode !== 'hoops' || !e.isPrimary || hoopsHold) return;
  if (sensorEvents) {
    socket.emit('command', { type: 'hoops-grab', slot });
    buzz('tap');
    return;
  }
  hoopsHold = { x0: e.clientX, id: e.pointerId, at: performance.now() };
  holdLift();
  $('swing').setPointerCapture?.(e.pointerId);
  socket.emit('command', { type: 'hoops-tap', phase: 'down', aim: 0, slot });
});
$('swing')?.addEventListener('pointermove', (e) => {
  if (mode !== 'hoops' || hoopsHold?.id !== e.pointerId) return;
  const now = performance.now();
  if (now - hoopsMoveAt < 50) return;
  hoopsMoveAt = now;
  $('marker').style.left = `${50 + hoopsAim(e) * 38}%`;
  socket.emit('command', { type: 'hoops-tap', phase: 'move', aim: hoopsAim(e), slot });
});
for (const type of ['pointerup', 'pointercancel']) {
  $('swing')?.addEventListener(type, (e) => {
    if (mode !== 'hoops' || hoopsHold?.id !== e.pointerId) return;
    socket.emit('command', { type: 'hoops-tap', phase: type === 'pointercancel' ? 'cancel' : 'up', aim: hoopsAim(e), slot });
    resetLift();
    $('marker').style.left = `${50 + lastTilt * 38}%`;
    buzz('tap');
  });
}

function paintHand() {
  $('hand').textContent = hand === 'right' ? 'HAND: R' : 'HAND: L';
  $('hand').classList.toggle('armed', hand === 'left');
  const which = hand === 'right' ? 'right' : 'left';
  if (driving()) return;
  $('stroke').textContent = mode === 'isles'
    ? `${which} hand · swing to flap`
    : mode === 'hoops'
      ? (sensorEvents ? 'grab · lift · flick' : 'hold · aim · release')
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
    $('chip').textContent = heldItem ? `USE · ${heldItem.toUpperCase()}` : 'NO ITEM';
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
  if (next !== mode) {
    if (mode === 'hoops') resetLift();
    wheel.reset();
    cancelSteer?.();
    $('use').textContent = next === 'flight' ? 'NO ITEM' : 'USE';
    $('use').classList.remove('armed');
    formLabel = 'DART';
    delete $('rail').dataset.terrain;
    $('marker').style.removeProperty('rotate');
    $('marker').style.removeProperty('top');
  }
  mode = ['flight', 'race', 'isles', 'hoops', 'golf', 'hockey', 'lobby'].includes(next) ? next : 'tennis';
  const isles = mode === 'isles';
  const hoops = mode === 'hoops';
  $('sport-title').textContent = SPORT_NAMES[mode] || 'Paper League';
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
  $('hand').hidden = mode !== 'tennis';
  $('rail-note').innerHTML = isles
    ? 'Tilt to bank <b>·</b> hold THROW, swing, release <b>·</b> BOOST flaps'
    : hoops
      ? 'Hold still to lock your grip <b>·</b> raise the phone, flick in the green <b>·</b> point left/right to aim <b>·</b> RESET recalibrates'
      : golf
        ? 'When you are up: tilt to aim <b>·</b> swing to hit <b>·</b> CLUB cycles driver, iron, wedge, putter <b>·</b> A is a gentle putt'
        : hockey
          ? ''
          : lobby
            ? 'Pick a game on the big screen to pick up its controls.'
            : 'Tilt to run <b>·</b> swing across for a forehand, back for a backhand';
  const shots = document.querySelector('.shots-card');
  const pad = document.querySelector('.pad');
  const rail = document.querySelector('.rail-card');
  if (shots) shots.hidden = mode !== 'tennis';
  // Golf keeps the big SWING button as a putt fallback. Air hockey is
  // tilt-only, so its pad goes away and only pause/reset remain.
  if (pad) pad.hidden = isles || lobby || hockey;
  if ($('swing')) $('swing').hidden = hockey;
  const swingLabel = $('swing')?.querySelector('b');
  if (swingLabel) swingLabel.textContent = hoops ? 'GRAB' : ['race', 'flight'].includes(mode) ? 'BOOST' : 'SWING';
  if ($('chip')) $('chip').hidden = hockey;
  if ($('use')) $('use').hidden = mode !== 'tennis' && mode !== 'flight';
  if ($('enable-buttons')) $('enable-buttons').hidden = false;
  // Golf and hockey keep the tilt rail; it is the aim/mallet axis.
  if (rail) rail.hidden = isles;
  document.body.dataset.game = mode;
  updateInput(sensorEvents > 0);
  // The auth form is the way a guest signs in; keep it in the lobby, hide it
  // while a one-screen game is using its height.
  if ($('auth-form')) $('auth-form').hidden = fullScreen || Boolean(profileCache);
  if ($('auth-error')) $('auth-error').hidden = fullScreen;
  if ($('auth-page')) $('auth-page').hidden = fullScreen;
  if ($('isle-pad')) $('isle-pad').hidden = !isles;
  if (isles && $('isle-mode-label')) $('isle-mode-label').textContent = formLabel;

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
      ? 'Hold still to calibrate. Tap Grab, lift the phone, then flick forward in the green.'
      : golf
        ? 'Tilt the phone to aim the white line. Swing to putt; the harder the swing, the longer the roll. B changes the paperclip club.'
        : hockey
          ? 'Tilt the phone to slide your mallet. Move it fast into the puck — the pace comes from the mallet, not a button.'
          : 'Motion needs permission and a secure page. Tap once, then swing like you mean it.';
  }
  if (driving()) {
    $('gate-title').textContent = 'Steer your paper racer';
    $('gate-copy').textContent = 'Tilt your phone to turn, or use the touch track. Tap Boost for a burst of speed.';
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
    store.setItem('paper-league-shot', shot);
    buzz('tap');
    paintShot();
    socket.emit('command', { type: 'shot', shot: shot === 'auto' ? null : shot });
  });
});

$('precision')?.addEventListener('input', (e) => {
  precision = Number(e.target.value) / 100;
  store.setItem('paper-league-gyro', String(precision));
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
    buzz('tap');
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
  buzz('confirm');
}

window.addEventListener('pointerup', releaseIslesLaunch);
window.addEventListener('pointercancel', releaseIslesLaunch);

const boostBtn = $('isle-boost');
if (boostBtn) tap(boostBtn, () => socket.emit('command', { type: 'boost' }));
tap($('hand'), () => {
  hand = hand === 'right' ? 'left' : 'right';
  store.setItem(HAND_KEY, hand);
  paintHand();
  socket.emit('command', { type: 'hand' });
});

/* ── locker ─────────────────────────────────────────────────────────────── */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let portrait;
let loadingPortrait;

function paintMini(avatar, time) {
  paintLookThumb($('mini'), avatar, time);
}

async function loadProfile() {
  if (!token) return null;
  try {
    const res = await fetch('/api/me', { headers: { authorization: `Bearer ${token}` } });
    // Only a real rejection signs the phone out: a flaky network on the way to
    // the court should not quietly turn a signed-in player into a guest.
    if (res.status === 401) {
      token = null;
      store.removeItem(TOKEN_KEY);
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
    $('who-handle').textContent = guest.name || 'Guest';
    $('who-line').textContent = 'Sign in to keep your player and locker';
    stats.innerHTML = '';
    $('auth-form').hidden = mode === 'isles';
    $('career-open').hidden = false;
    paintMini(guest, performance.now() / 1000);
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
}

function paintLookThumb(canvas, avatar, time) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  loadingPortrait ??= import('./phone-friends.js').then(({ createPortrait }) => {
    portrait = createPortrait();
  }).catch(() => { /* Keep the 2D portrait on unsupported devices. */ });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(w * dpr), height = Math.round(h * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (portrait?.(ctx, w, h, avatar, time)) return true;
  const scale = Math.min(w / 1.8, h / 2.1);
  ctx.translate(w / 2, h - 2);
  ctx.scale(scale, -scale);
  drawAvatar(ctx, avatar, idlePose(time, { yaw: 0.18 }), scale, false);
}

function animatePortraits() {
  if (document.hidden) return;
  const t = reducedMotion.matches ? 0.8 : performance.now() / 1000;
  if (setup.open) {
    if (!$('identity').hidden) paintLookThumb($('friend-preview'), { species: $('friend').value }, t);
  } else if (!$('career').hidden) {
    for (const canvas of $('look-picker').querySelectorAll('[data-look-preview]')) {
      const active = canvas.closest('.sel');
      if (!active && canvas.dataset.painted) continue;
      const look = canvas.dataset.lookPreview;
      if (paintLookThumb(canvas, { ...profileCache?.avatar, look, species: look }, active ? t : 0.8)) {
        canvas.dataset.painted = '1';
      }
    }
  } else if (!$('play').hidden && mode === 'lobby') {
    paintMini(profileCache?.avatar || guest, t);
  }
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
      ['Best shootout', `${h.bestHoopsScore || 0} pts`],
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
  renderCareer(profileCache);
  $('career').hidden = false;
  rotatePun($('career-pun'), 'locker', 9000);
});

$('look-picker').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-look]');
  if (!button || !profileCache || !token) return;
  const look = button.dataset.look;
  if (look === (profileCache.avatar?.look || profileCache.avatar?.species)) return;
  button.disabled = true;
  try {
    const res = await fetch('/api/me/avatar', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...profileCache.avatar, look, species: look }),
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error || `look ${res.status}`);
    profileCache = payload.profile;
    renderLocker(profileCache);
    renderCareer(profileCache);
    registerPhone();
  } catch (err) {
    console.warn('look change failed', err);
    button.disabled = false;
    $('who-line').textContent = 'Could not change look — try again';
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
    store.setItem(TOKEN_KEY, token);
    renderLocker(payload.profile);
    profileCache = payload.profile;
    registerPhone();
    buzz('tap');
  } catch (err) {
    $('auth-error').textContent = err.message;
  }
});

/* ── boot ───────────────────────────────────────────────────────────────── */

$('enable').onclick = enableSensors;
$('enable-buttons').addEventListener('click', playWithButtons);
if (!window.isSecureContext) {
  const message = 'Motion needs HTTPS. Scan the new QR code on the big screen or use buttons.';
  $('gate-note').textContent = $('setup-error').textContent = message;
  for (const id of ['enable', 'grant']) $(id).hidden = true;
  if (room) fetch(`/api/pairing?room=${encodeURIComponent(room)}`).then(r => r.json()).then(({ url }) => {
    if (!url?.startsWith('https://')) return;
    $('permission').querySelector('p').textContent = $('gate-copy').textContent =
      'Open the secure controller to use motion, or stay here to use buttons.';
    $('gate-note').textContent = $('setup-error').textContent = '';
    for (const id of ['enable', 'grant']) {
      const button = $(id);
      button.hidden = false;
      button.textContent = 'Open secure controller';
      button.onclick = () => location.assign(url);
    }
  }).catch(() => {});

}

/* ── calibration ────────────────────────────────────────────────────────── */

/**
 * Tap the rail to make "level" mean level. Gravity is already absolute, but a
 * phone held at a comfortable angle should read centre, not a permanent lean —
 * the same trick pocket-gyro-game uses, and the reason a tilting player isn't
 * fighting their own posture for three rounds.
 */
function calibrate() {
  wheel.reset();
  front.orient.calibrate(); // "I'm facing the screen": works however the phone is held
  calOffset = tiltFromSample({ a: motion?.a, gamma: latest?.gamma });
  store.setItem('player-grip', String(calOffset));
  lastTilt = 0;
  dragTilt = 0;
  $('marker').style.left = '50%';
  $('rail-note').style.opacity = '0.4';
  setTimeout(() => { $('rail-note').style.opacity = ''; }, 260);
  buzz('confirm');
}

// A held touch must keep feeding the TV even when the finger stops moving.
for (const surface of [$('rail'), document.querySelector('.isle-cross')]) {
  surface.addEventListener('pointerdown', e => {
    // A second thumb can start steering while the first holds Boost.
    if (mode === 'hoops' || (driving() ? cancelSteer : !e.isPrimary)) return;
    e.preventDefault();
    const rect = surface.getBoundingClientRect();
    const flight = ['race', 'flight', 'isles'].includes(mode);
    const hockey = mode === 'hockey';
    let moved = false;
    const axis = n => Math.max(-1, Math.min(1, 2 * n - 1));
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      if (Math.abs(ev.clientX - e.clientX) > 8) moved = true;
      if (sensorEvents) return;
      const x = (ev.clientX - rect.left) / rect.width;
      // Match the marker's 12–88% range and keep a small neutral zone.
      const turn = (x - 0.5) / 0.38;
      dragTilt = driving() ? Math.sign(turn) * Math.min(1, Math.max(0, (Math.abs(turn) - .06) / .94)) : axis(x);
      if (hockey) {
        malletLean = -axis((ev.clientY - rect.top - 24) / Math.max(1, rect.height - 48));
        $('marker').style.top = `calc(${50 - malletLean * 50}% + ${malletLean * 24}px)`;
      }
      if (mode === 'isles') islesPitch = -axis((ev.clientY - rect.top) / rect.height);
      $('marker').style.left = `${50 + dragTilt * 38}%`;
      flush();
    };
    const keep = !sensorEvents && (flight || hockey) ? setInterval(flush, 33) : 0;
    const up = (ev, cancelled = false) => {
      if (ev.pointerId !== e.pointerId) return;
      clearInterval(keep);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('lostpointercapture', up);
      if (cancelSteer === cancel) {
        cancelSteer = null;
        window.removeEventListener('blur', cancel);
      }
      if (!moved && sensorEvents && !cancelled) calibrate();
      if (!sensorEvents && flight) {
        dragTilt = islesPitch = lastTilt = 0;
        $('marker').style.left = '50%';
        lastEmit = 0;
        flush();
      }
    };
    const cancel = () => up(e, true);
    if (driving() || hockey) {
      cancelSteer = cancel;
      window.addEventListener('blur', cancel);
    }
    surface.setPointerCapture(e.pointerId);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('lostpointercapture', up);
    move(e);
  });
}


const authPage = $('auth-page');
if (authPage) {
  authPage.href = `/login.html?next=controller${room ? `&room=${encodeURIComponent(room)}` : ''}`;
}

renderParty();
rotatePun($('pun'), 'phone', 11000);

loadProfile().then((profile) => {
  renderLocker(profile);
  setInterval(animatePortraits, 1000 / 15);
});

document.addEventListener('touchmove', (e) => {
  if (e.target.closest('.rail,.pad,.isle-pad')) e.preventDefault();
}, { passive: false });


// Keep the relay seat while the player chooses a grip. Reconnects never reopen setup.
const joined = 'joined-room';
let countdown;
function finishSetup(input) {
  clearInterval(countdown);
  store.setItem(joined, room);
  store.setItem('player-input', input);
  setup.close();
  if (input === 'buttons') playWithButtons();
  else if (partyState) renderParty();
}
function chooseButtons() {
  finishSetup('buttons');
}
$('buttons-only').onclick = $('skip-motion').onclick = chooseButtons;
$('identity').onsubmit = event => {
  event.preventDefault();
  guest.name = $('nickname').value.trim() || 'Player';
  guest.species = $('friend').value;
  hand = $('dominant').value;
  if (socket.connected) registerPhone();
  store.setItem('player-name', guest.name);
  store.setItem('player-look', guest.species);
  store.setItem(HAND_KEY, hand);
  paintHand();
  renderLocker(profileCache);
  $('identity').hidden = true;
  $('permission').hidden = false;
};
$('grant').onclick = async () => {
  if (!(await enableSensors()) || !setup.open) return;
  $('permission').hidden = true;
  $('grip').hidden = false;
  $('progress').value = steadySince = 0;
  const start = performance.now();
  countdown = setInterval(() => {
    const now = performance.now();
    const fresh = now - lastSample < 300;
    const held = fresh && steadySince ? now - steadySince : 0;
    $('seconds').textContent = fresh ? 'Hold still…' : 'Finding motion…';
    $('progress').value = held / 15;
    if (held >= 1500) {
      calibrate();
      finishSetup('motion');
    } else if (now - start > 10000) {
      clearInterval(countdown);
      stopSensors();
      $('grip').hidden = true;
      $('permission').hidden = false;
      $('setup-error').textContent = fresh ? 'Keep the phone still for a moment and retry.' : 'No motion detected. Check browser permissions or use buttons.';
    }
  }, 100);
};

$('center-grip').onclick = () => {
  calibrate();
  $('input-status').textContent = 'Centered';
  setTimeout(() => updateInput(sensorEvents > 0), 950);
};
$('switch-input').onclick = async () => {
  const note = $('input-note');
  note.hidden = true;
  if (listening) {
    playWithButtons();
    store.setItem('player-input', 'buttons');
  } else if (await enableSensors()) {
    store.setItem('player-input', 'motion');
  } else {
    note.textContent = $('gate-note').textContent;
    note.hidden = false;
  }
};
setInterval(() => {
  if (!listening || !sensorEvents || document.hidden || performance.now() - lastSample < 2400) return;
  logPlay.record('stalled');
  sensorEvents = 0;
  latest = motion = fused = orientationSource = null;
  if (driving()) playWithButtons();
  updateInput(false);
}, 1000);
if (room && store.getItem(joined) === room) {
  if (store.getItem('player-input') !== 'motion') playWithButtons();
  else if (window.DeviceMotionEvent?.requestPermission || window.DeviceOrientationEvent?.requestPermission || !window.isSecureContext) {
    $('identity').hidden = true;
    $('permission').hidden = false;
    setup.showModal();
  } else enableSensors();
} else if (room && !token) {
  $('nickname').value = guest.name || '';
  for (const look of ATHLETE_LOOKS) $('friend').add(new Option(look.label, look.id));
  $('friend').value = guest.species;
  $('dominant').value = hand;
  setup.showModal();
  $('friend').onchange = animatePortraits;
  animatePortraits();
}
