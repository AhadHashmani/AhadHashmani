/**
 * The big screen.
 *
 * Owns the shell (lobby, locker, avatar editor) and hands the court to
 * TennisGame. Accounts are handle + PIN; the token lives in localStorage so a
 * refresh keeps you signed in.
 */
import { PALETTES, SPECIES, drawAvatar, idlePose } from './avatar.js';
import { FoldLoader, playFoldTransition } from './fold.js';
import { startArt } from './hero.js';
import { pun, nextPun, rotatePun } from './puns.js';
import { TennisGame } from './tennis.js';
import { FlightGame } from './flight.js';
import { RaceGame } from './race.js';
import { RIVAL_NAMES } from '/shared/race.js';

const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'paper-league-token';

const state = {
  token: localStorage.getItem(TOKEN_KEY) || null,
  profile: null,
  room: null,
  pairing: null,
  socket: null,
  phones: [],
  game: null,
  flight: null,
  race: null,
  mode: 'tennis',
  draft: null,
  rival: null,
  track: 'harbour',
};

/* ── api ────────────────────────────────────────────────────────────────── */

async function api(path, { method = 'GET', body, auth = false } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (auth && state.token) headers.authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || 'Request failed');
  return payload;
}

/* ── views ──────────────────────────────────────────────────────────────── */

function show(view) {
  for (const name of ['lobby', 'locker', 'court', 'sky', 'race']) {
    const el = $(`view-${name}`);
    if (el) el.hidden = name !== view;
  }
  const playing = view === 'court' || view === 'sky' || view === 'race';
  document.body.classList.toggle('playing', playing);
  if (!playing) {
    stopAll();
    setPaused(false);
  }
  for (const [btn, name] of [[$('nav-lobby'), 'lobby'], [$('nav-locker'), 'locker']]) {
    if (btn) btn.classList.toggle('sel', view === name);
  }
  window.scrollTo(0, 0);
}

/* ── pause ──────────────────────────────────────────────────────────────── */

/**
 * One pause menu for every game. The games own their own clocks, so they are
 * told to stop rather than having their frames skipped from out here — that
 * keeps a paused match exactly where it was left.
 */
function setPaused(on) {
  const overlay = $('pause');
  if (!overlay) return;
  const game = state.game || state.flight || state.race;
  if (on && !game) return;
  state.paused = Boolean(on && game);
  overlay.hidden = !state.paused;
  const target = state.game || state.flight || state.race;
  target?.setPaused?.(state.paused);
  if (state.paused) {
    const label = state.mode === 'flight' ? 'flight' : state.mode === 'race' ? 'grand prix' : 'match';
    $('pause-sub').textContent = `Your ${label} is holding its place.`;
  }
}

window.addEventListener('paper:pause', () => setPaused(true));

function stopAll() {
  stopGame();
  stopFlight();
  stopRace();
}

/** The court is fixed below the top bar, whose height is not a constant. */
function measureChrome() {
  const bar = document.querySelector('.topbar');
  if (bar) document.documentElement.style.setProperty('--topbar-h', `${bar.offsetHeight}px`);
}

/* ── avatar rendering ───────────────────────────────────────────────────── */

function paintAvatar(canvas, avatar, time, scale = null) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(40, rect.width || canvas.width);
  const h = Math.max(40, rect.height || canvas.height);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const paper = PALETTES[(avatar.palette || 0) % PALETTES.length];
  const floor = h * 0.93;

  // A pool of light behind the figure, so the locker reads as a stage rather
  // than a character floating on a white rectangle.
  const halo = ctx.createRadialGradient(w / 2, h * 0.46, 6, w / 2, h * 0.46, Math.max(w, h) * 0.62);
  halo.addColorStop(0, '#fffdf6');
  halo.addColorStop(0.62, paper.paper);
  halo.addColorStop(1, 'rgba(255,253,246,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // Contact shadow: a soft ellipse, then a folded paper plinth on top of it.
  const shadow = ctx.createRadialGradient(w / 2, floor + 4, 2, w / 2, floor + 4, Math.min(w * 0.34, h * 0.26));
  shadow.addColorStop(0, 'rgba(42,43,61,0.26)');
  shadow.addColorStop(1, 'rgba(42,43,61,0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(w / 2, floor + 4, Math.min(w * 0.34, h * 0.26), Math.min(w * 0.075, h * 0.055), 0, 0, Math.PI * 2);
  ctx.fill();

  const plinth = Math.min(w * 0.3, h * 0.24);
  ctx.beginPath();
  ctx.moveTo(w / 2, floor - plinth * 0.16);
  ctx.lineTo(w / 2 + plinth, floor + plinth * 0.1);
  ctx.lineTo(w / 2, floor + plinth * 0.36);
  ctx.lineTo(w / 2 - plinth, floor + plinth * 0.1);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,253,246,0.75)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(42,43,61,0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2.35 m of headroom for a 1.7 m figure plus the raised racket.
  const px = h / 2.35;
  ctx.save();
  ctx.translate(w / 2, floor);
  ctx.scale(px, -px);
  drawAvatar(ctx, avatar, idlePose(time), px, false);
  ctx.restore();
}

/* ── lobby ──────────────────────────────────────────────────────────────── */

async function ensureRoom() {
  if (state.room) return state.room;
  try {
    const { code } = await api('/api/rooms', { method: 'POST' });
    state.room = code;
    $('room-code').textContent = code;
    const origin = `${location.origin}`;
    const pairing = await api(`/api/pairing?room=${encodeURIComponent(code)}&origin=${encodeURIComponent(origin)}`);
    state.pairing = pairing;
    const img = new Image();
    img.src = pairing.qr;
    img.alt = 'Pairing QR code';
    $('qr').replaceChildren(img);
    $('pair-link').textContent = pairing.url;
    $('pair-link').href = pairing.url;
    connectSocket();
    return code;
  } catch (err) {
    $('pair-hint').textContent = `Could not create a room: ${err.message}`;
    return null;
  }
}

function setPresence(phones) {
  const arriving = (phones || []).length > state.phones.length;
  state.phones = phones || [];
  // A phone that joins mid-run still needs to know which game it is holding.
  if (arriving) announceMode(state.mode);
  const el = $('presence');
  if (!el) return;
  if (!state.phones.length) {
    el.textContent = 'No phones connected — the keyboard works too.';
    el.classList.remove('live');
    return;
  }
  el.classList.add('live');
  el.textContent = state.phones
    .map((p) => `P${(p.slot ?? 0) + 1}${p.handle ? ` ${p.handle}` : ''}`)
    .join(' · ');
}

/* ── socket ─────────────────────────────────────────────────────────────── */

function connectSocket() {
  if (state.socket || !window.io) return;
  const socket = window.io({ transports: ['websocket', 'polling'] });
  state.socket = socket;
  socket.on('connect', () => {
    socket.emit('register', { role: 'screen', room: state.room, token: state.token });
    $('net-dot').classList.add('on');
  });
  socket.on('disconnect', () => $('net-dot').classList.remove('on'));
  socket.on('presence', (payload) => setPresence(payload.phones));
  socket.on('command', (cmd) => {
    if (cmd?.type === 'pause') setPaused(true);
  });
  socket.on('profile:update', (profile) => {
    if (!profile) return;
    state.profile = { ...state.profile, ...profile };
    renderProfile();
    loadTable();
    toast(nextPun('toast'));
  });
}

/* ── auth ───────────────────────────────────────────────────────────────── */

async function loadProfile() {
  if (!state.token) return null;
  try {
    const { profile } = await api('/api/me', { auth: true });
    state.profile = profile;
    return profile;
  } catch {
    localStorage.removeItem(TOKEN_KEY);
    state.token = null;
    return null;
  }
}

function defaultAvatar() {
  return { species: 'crane', palette: 0, number: 7, hand: 'right', name: 'Rookie' };
}

function renderAuth() {
  const signedIn = Boolean(state.profile);
  $('auth-panel').hidden = signedIn;
  $('profile-panel').hidden = !signedIn;
  $('guest-note').hidden = signedIn;
  if (signedIn) renderProfile();
}

function renderProfile() {
  const profile = state.profile;
  if (!profile) return;
  state.draft = { ...profile.avatar };
  $('handle-label').textContent = profile.handle;
  $('level-label').textContent = `LEVEL ${profile.level} · ${profile.xp} XP`;
  renderEditor();
  renderStats();
}

function renderStats() {
  const tennis = state.profile?.stats?.tennis?.stats;
  const flight = state.profile?.stats?.flight?.stats;
  const race = state.profile?.stats?.race?.stats;
  const group = (title, rows) => [
    `<p class="stat-head">${title}</p>`,
    ...rows.map(([label, value]) => `<div class="stat"><span>${label}</span><strong>${value}</strong></div>`),
  ].join('');
  $('stat-grid').innerHTML = [
    group('Tennis', [
      ['Record', tennis ? `${tennis.wins}W – ${tennis.losses}L` : '0W – 0L'],
      ['Perfect hits', tennis ? tennis.perfect : 0],
      ['Winners', tennis ? tennis.winners : 0],
      ['Best rally', tennis ? tennis.longestRally : 0],
    ]),
    group('Flight', [
      ['Best run', flight ? flight.bestScore : 0],
      ['Gates flown', flight ? flight.rings : 0],
      ['Runs', flight ? flight.played : 0],
      ['Best combo', flight ? `×${flight.bestCombo || 0}` : '×0'],
    ]),
    group('Grand Prix', [
      ['Podiums', race ? race.podiums : 0],
      ['Best finish', race && race.bestPlace ? `${race.bestPlace}` : '—'],
      ['Races', race ? race.played : 0],
      ['Planes put down', race ? race.knockouts : 0],
    ]),
  ].join('');
}

let tableSport = 'tennis';

/** The lobby's leaderboard. Decoration, so a failed fetch is swallowed. */
async function loadTable(sport = tableSport) {
  tableSport = sport === 'flight' ? 'flight' : 'tennis';
  for (const btn of document.querySelectorAll('[data-table]')) {
    btn.classList.toggle('sel', btn.dataset.table === tableSport);
  }
  const el = $('paper-table');
  if (!el) return;
  try {
    const { rows } = await api(`/api/leaderboard?sport=${tableSport}&limit=5`);
    if (!rows.length) {
      el.innerHTML = `<li class="empty">${tableSport === 'flight'
        ? 'No flights logged yet — fold a plane.'
        : tableSport === 'race'
          ? 'No grand prix yet — take a seat.'
          : 'No matches yet — be the first fold.'}</li>`;
      return;
    }
    el.innerHTML = rows.map((r, i) => `<li>
        <b>${i + 1}</b>
        <span class="pt-name">${r.handle}</span>
        <span class="pt-val">${tableSport === 'flight' ? `${r.bestScore} pts` : tableSport === 'race' ? `${r.wins}W · ${r.podiums}P` : `${r.wins}W`}</span>
      </li>`).join('');
  } catch {
    /* the table is decoration: a failed fetch must never break the lobby */
  }
}

function renderEditor() {
  const draft = state.draft;
  if (!draft) return;

  $('species-row').innerHTML = SPECIES
    .map((s) => `<button class="species ${draft.species === s.id ? 'sel' : ''}" data-species="${s.id}">
        <canvas data-preview="${s.id}" width="90" height="110"></canvas>
        <b>${s.label}</b><small>${s.blurb}</small>
      </button>`)
    .join('');
  for (const canvas of document.querySelectorAll('[data-preview]')) {
    paintAvatar(canvas, { ...draft, species: canvas.dataset.preview }, 0.4);
  }

  $('palette-row').innerHTML = PALETTES
    .map((p, i) => `<button class="swatch ${draft.palette === i ? 'sel' : ''}" data-palette="${i}"
        style="--sw:${p.paper};--sa:${p.accent}" aria-label="${p.id}"></button>`)
    .join('');

  $('name-input').value = draft.name;
  $('number-input').value = draft.number;
  $('hand-row').innerHTML = ['right', 'left']
    .map((h) => `<button class="chip ${draft.hand === h ? 'sel' : ''}" data-hand="${h}">${h === 'right' ? 'Right' : 'Left'} handed</button>`)
    .join('');
}

function editDraft(patch) {
  state.draft = { ...state.draft, ...patch };
  renderEditor();
}

async function saveAvatar() {
  if (!state.profile) return;
  try {
    const name = $('name-input').value.trim().slice(0, 16) || 'Rookie';
    const number = Number($('number-input').value) || 0;
    const { profile } = await api('/api/me/avatar', {
      method: 'PATCH',
      auth: true,
      body: { ...state.draft, name, number },
    });
    state.profile = profile;
    renderProfile();
    toast(`Avatar saved. ${nextPun('idle')}`);
  } catch (err) {
    toast(err.message);
  }
}

async function submitAuth(kind) {
  const handle = $('auth-handle').value.trim();
  const pin = $('auth-pin').value.trim();
  const url = kind === 'register' ? '/api/accounts' : '/api/session';
  try {
    const { token, profile } = await api(url, {
      method: 'POST',
      body: { handle, pin, avatar: defaultAvatar() },
    });
    state.token = token;
    state.profile = profile;
    localStorage.setItem(TOKEN_KEY, token);
    renderAuth();
    state.socket?.emit('register', { role: 'screen', room: state.room, token });
    toast(kind === 'register' ? `Welcome, ${profile.handle}.` : `Welcome back, ${profile.handle}.`);
  } catch (err) {
    $('auth-error').textContent = err.message;
  }
}

function signOut() {
  api('/api/session', { method: 'DELETE', auth: true }).catch(() => {});
  localStorage.removeItem(TOKEN_KEY);
  state.token = null;
  state.profile = null;
  state.draft = null;
  renderAuth();
  state.socket?.emit('register', { role: 'screen', room: state.room, token: null });
  toast('Signed out.');
}

/* ── match ──────────────────────────────────────────────────────────────── */

function playerAvatar() {
  const phone = state.phones.find((p) => p.avatar);
  if (phone?.avatar) {
    return { ...phone.avatar, handle: phone.handle };
  }
  if (state.profile) return { ...state.profile.avatar, handle: state.profile.handle };
  return { ...defaultAvatar(), name: 'You' };
}

function rivalAvatar() {
  const mine = playerAvatar();
  const others = SPECIES.filter((s) => s.id !== mine.species);
  const pick = others[Math.floor(Math.random() * others.length)];
  return {
    species: pick.id,
    palette: ((mine.palette || 0) + 3) % PALETTES.length,
    number: 11,
    hand: 'right',
    name: 'Rival',
  };
}

async function playTennis() {
  await ensureRoom();
  const canvas = $('fold-canvas');
  $('fold').hidden = false;
  $('fold-label').textContent = nextPun('fold');
  await playFoldTransition(canvas, { duration: 1200, target: 'crane' });
  $('fold').hidden = true;

  show('court');
  $('result').hidden = true;
  announceMode('tennis');
  startGame();
}

async function playRace() {
  await ensureRoom();
  const canvas = $('fold-canvas');
  $('fold').hidden = false;
  $('fold-label').textContent = 'Folding the grid…';
  await playFoldTransition(canvas, { duration: 1300, target: 'plane' });
  $('fold').hidden = true;

  show('race');
  $('result').hidden = true;
  announceMode('race');
  startRace();
}

async function playFlight() {
  await ensureRoom();
  const canvas = $('fold-canvas');
  $('fold').hidden = false;
  $('fold-label').textContent = nextPun('flight');
  await playFoldTransition(canvas, { duration: 1300, target: 'plane' });
  $('fold').hidden = true;

  show('sky');
  $('result').hidden = true;
  announceMode('flight');
  startFlight();
}

function announceMode(mode) {
  state.mode = mode === 'flight' ? 'flight' : mode === 'race' ? 'race' : 'tennis';
  state.socket?.emit('command', { type: 'mode', mode: state.mode });
  if (state.mode === 'flight') state.socket?.emit('command', { type: 'form', form: 'dart', target: 0 });
}

/**
 * Four seats on the court: every phone gets one, the empty ones become paper
 * partners and rivals. Slot 1 is your doubles partner; slots 2 and 3 are the
 * other team.
 */
function tennisRoster() {
  const me = playerAvatar();
  const roster = state.phones
    .filter((p) => p.avatar || p.handle)
    .slice(0, 4)
    .map((p, i) => ({
      slot: Number.isInteger(p.slot) ? p.slot : i,
      name: p.handle || p.avatar?.name || `Player ${i + 1}`,
      avatar: p.avatar,
      human: true,
    }));
  if (!roster.length) roster.push({ slot: 0, name: me.handle || 'You', avatar: me, human: true });

  let bot = 0;
  for (const slot of [0, 1, 2, 3]) {
    if (roster.some((r) => r.slot === slot)) continue;
    const species = SPECIES[(slot + 1) % SPECIES.length];
    roster.push({
      slot,
      name: RIVAL_NAMES[bot++ % RIVAL_NAMES.length],
      avatar: { species: species.id, palette: (slot + 1) % PALETTES.length, number: 5 + slot, hand: 'right', name: 'Rival' },
      human: false,
    });
  }
  roster.sort((a, b) => a.slot - b.slot);
  return roster;
}

function startGame() {
  stopGame();
  const canvas = $('court');
  const roster = tennisRoster();
  state.tennisRoster = roster;
  state.rival = roster[2]?.avatar || rivalAvatar();
  state.game = new TennisGame({
    canvas,
    socket: state.socket,
    room: state.room,
    players: roster,
    avatar: roster[0]?.avatar || playerAvatar(),
    rival: state.rival,
    onEnd: (summary) => finishMatch(summary),
  });
}

function stopGame() {
  if (state.game) {
    state.game.destroy();
    state.game = null;
  }
}

function startFlight() {
  stopFlight();
  state.flight = new FlightGame({
    canvas: $('sky'),
    socket: state.socket,
    avatar: playerAvatar(),
    onEnd: (summary) => finishFlight(summary),
  });
}

function stopFlight() {
  if (state.flight) {
    state.flight.destroy();
    state.flight = null;
  }
}

/**
 * Four seats, filled by whoever is holding a phone and topped up with paper
 * rivals. Every phone's slot is its seat, so four people on four phones each get
 * their own viewport and their own controls.
 */
function raceRoster() {
  const me = playerAvatar();
  const roster = state.phones
    .filter((p) => p.avatar || p.handle)
    .slice(0, 4)
    .map((p, i) => ({
      slot: Number.isInteger(p.slot) ? p.slot : i,
      name: p.handle || p.avatar?.name || `Player ${i + 1}`,
      avatar: p.avatar,
      human: true,
    }));

  if (!roster.length) roster.push({ slot: 0, name: me.handle || 'You', avatar: me, human: true });

  let bot = 0;
  for (const slot of [0, 1, 2, 3]) {
    if (roster.some((r) => r.slot === slot)) continue;
    const species = SPECIES[slot % SPECIES.length];
    roster.push({
      slot,
      name: RIVAL_NAMES[bot++ % RIVAL_NAMES.length],
      avatar: { species: species.id, palette: (slot + 2) % PALETTES.length, number: 3 + slot, hand: 'right', name: RIVAL_NAMES[0] },
      human: false,
    });
  }
  return roster;
}

function startRace() {
  stopRace();
  const roster = raceRoster();
  state.race = new RaceGame({
    canvas: $('race'),
    socket: state.socket,
    players: roster,
    track: state.track,
    onEnd: (summary) => finishRace(summary),
  });
}

function stopRace() {
  if (state.race) {
    state.race.destroy();
    state.race = null;
  }
}

function finishRace(summary) {
  state.socket?.emit('match:end', { sport: 'race', result: summary });
  const saved = state.profile || state.phones.some((p) => p.handle)
    ? 'Result saved to the logged-in locker.'
    : 'Racing as a guest — sign in to save results.';
  const rows = summary.standings || [];

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <p class="eyebrow">${summary.place === 1 ? 'Grand prix won' : `Finished ${summary.place} of ${summary.of}`}</p>
      <h2>${pun(summary.place === 1 ? 'race' : 'raceLoss', Math.floor(Math.random() * 6))}</h2>
      <p class="scoreline">${summary.place}${['st', 'nd', 'rd', 'th'][Math.min(3, summary.place - 1)]} place</p>
      <ol class="race-order">
        ${rows.map((r) => `<li class="${r.human ? 'me' : ''}"><b>${r.place}</b> ${r.name}${r.human && !/^you$/i.test(r.name) ? ' <i>you</i>' : ''}</li>`).join('')}
      </ol>
      <div class="result-stats">
        <div><span>Track</span><strong>${summary.trackName}</strong></div>
        <div><span>Powerups</span><strong>${summary.items}</strong></div>
        <div><span>Wrecked</span><strong>${summary.knockouts}</strong></div>
        <div><span>Set alight</span><strong>${summary.burned}</strong></div>
      </div>
      <div class="result-actions">
        <button id="race-again" class="btn primary">Race again</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${saved}</p>
    </div>`;
  $('race-again').onclick = () => { overlay.hidden = true; playRace(); };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  setTimeout(() => { loadTable('race'); renderStats(); }, 900);
}

function finishFlight(summary) {
  state.socket?.emit('match:end', { sport: 'flight', result: summary });
  const previous = state.profile?.stats?.flight?.stats?.bestScore ?? 0;
  const isBest = summary.score > previous;
  const saved = state.profile || state.phones.some((p) => p.handle)
    ? 'Run saved to the logged-in locker.'
    : 'Flying as a guest — sign in to save runs.';

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <p class="eyebrow">${isBest ? 'New best run' : 'Run logged'}</p>
      <h2>${pun('flight', Math.floor(Math.random() * 9))}</h2>
      <p class="scoreline">${summary.score} pts</p>
      <div class="result-stats">
        <div><span>Gates</span><strong>${summary.rings}</strong></div>
        <div><span>Best combo</span><strong>×${summary.bestCombo}</strong></div>
        <div><span>Boost pads</span><strong>${summary.pads ?? 0}</strong></div>
        <div><span>Item boxes</span><strong>${summary.boxes ?? 0}</strong></div>
        <div><span>Distance</span><strong>${summary.distance} m</strong></div>
        <div><span>Top speed</span><strong>${summary.topSpeed} km/h</strong></div>
      </div>
      <div class="result-actions">
        <button id="fly-again" class="btn primary">Fly again</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${saved}</p>
    </div>`;
  $('fly-again').onclick = () => { overlay.hidden = true; playFlight(); };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  setTimeout(() => loadTable(), 900);
}

function finishMatch(summary) {
  const won = summary.winner === 0;
  state.socket?.emit('match:end', {
    sport: 'tennis',
    result: {
      result: won ? 'win' : 'loss',
      pointsWon: summary.pointsWon,
      pointsLost: summary.pointsLost,
      aces: summary.aces,
      winners: summary.winners,
      errors: summary.errors,
      perfect: summary.perfect,
      longestRally: summary.longestRally,
      rival: state.rival?.name || null,
    },
  });

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <p class="eyebrow">${won ? 'Match won' : 'Match lost'}</p>
      <h2>${pun(won ? 'win' : 'loss', Math.floor(Math.random() * 6))}</h2>
      <p class="scoreline">${summary.games[0]} – ${summary.games[1]} games</p>
      <div class="result-stats">
        <div><span>Perfect hits</span><strong>${summary.perfect}</strong></div>
        <div><span>Winners</span><strong>${summary.winners}</strong></div>
        <div><span>Errors</span><strong>${summary.errors}</strong></div>
        <div><span>Longest rally</span><strong>${summary.longestRally}</strong></div>
      </div>
      <div class="result-actions">
        <button id="rematch" class="btn primary">Rematch</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${state.profile || state.phones.some((p) => p.handle)
        ? 'Result saved to the logged-in locker.'
        : 'Playing as a guest — sign in to save results.'}</p>
    </div>`;
  $('rematch').onclick = () => { overlay.hidden = true; playTennis(); };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  // The result is recorded by the relay, so give it a beat before re-reading.
  setTimeout(() => loadTable(), 900);
}

/* ── misc ───────────────────────────────────────────────────────────────── */

let toastTimer = 0;
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}

function boot() {
  measureChrome();
  window.addEventListener('resize', measureChrome);
  startArt();
  const loader = new FoldLoader($('boot-fold'), { cycle: 1800 }).start();
  $('boot').hidden = false;
  const stopBootPuns = rotatePun($('boot-note'), 'boot', 1500);
  rotatePun($('lobby-pun'), 'lobby', 9000);

  document.addEventListener('click', (e) => {
    const table = e.target.closest('[data-table]');
    if (table) {
      loadTable(table.dataset.table);
      return;
    }
    const track = e.target.closest('[data-track]');
    if (track) {
      state.track = ['harbour', 'rainbow', 'volcano', 'candy'].includes(track.dataset.track) ? track.dataset.track : 'harbour';
      for (const btn of document.querySelectorAll('[data-track]')) {
        btn.classList.toggle('sel', btn.dataset.track === state.track);
      }
      return;
    }
    const play = e.target.closest('[data-play]');
    if (play) {
      if (play.dataset.play === 'flight') playFlight();
      else if (play.dataset.play === 'race') playRace();
      else playTennis();
      return;
    }
    const target = e.target.closest('[data-species],[data-palette],[data-hand]');
    if (!target) return;
    if (target.dataset.species) editDraft({ species: target.dataset.species });
    else if (target.dataset.palette) editDraft({ palette: Number(target.dataset.palette) });
    else if (target.dataset.hand) editDraft({ hand: target.dataset.hand });
  });

  $('tab-register').onclick = () => setAuthTab('register');
  $('tab-login').onclick = () => setAuthTab('login');
  $('auth-submit').onclick = () => submitAuth($('auth-submit').dataset.kind);
  $('save-avatar').onclick = saveAvatar;
  $('name-input').oninput = (e) => editDraft({ name: e.target.value.slice(0, 16) });
  $('number-input').oninput = (e) => editDraft({ number: Number(e.target.value) || 0 });
  $('sign-out').onclick = signOut;

  $('play-tennis').onclick = playTennis;
  $('play-flight').onclick = playFlight;
  $('play-race').onclick = playRace;
  $('open-locker').onclick = () => show('locker');
  $('nav-lobby').onclick = () => show('lobby');
  $('nav-locker').onclick = () => show('locker');
  $('back-lobby').onclick = () => { stopAll(); show('lobby'); };
  $('resume').onclick = () => setPaused(false);
  $('pause-quit').onclick = () => { setPaused(false); stopAll(); show('lobby'); };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key.toLowerCase() !== 'p') return;
    const game = state.game || state.flight || state.race;
    if (!game) return;
    e.preventDefault();
    setPaused(!state.paused);
  });

  // The phone is the second screen: it shows the live score, lives and
  // progress while the TV shows the game, so nobody has to squint across the
  // room to know whether they are winning.
  setInterval(() => {
    if (state.paused || !state.socket?.connected) return;
    const game = state.game || state.flight || state.race;
    const hud = game?.hud?.();
    if (hud) state.socket.emit('hud', { mode: state.mode, ...hud });
  }, 220);

  ensureRoom();
  loadTable('tennis');
  loadProfile().then(() => {
    $('boot').hidden = true;
    loader.stop();
    stopBootPuns();
    renderAuth();
    if (!state.profile) setAuthTab('register');
    requestAnimationFrame(function tick(now) {
      const preview = $('avatar-preview');
      if (preview && !$('view-locker').hidden) {
        paintAvatar(preview, state.draft || state.profile?.avatar || defaultAvatar(), now / 1000);
      }
      requestAnimationFrame(tick);
    });
  });
}

function setAuthTab(kind) {
  $('auth-submit').dataset.kind = kind;
  $('tab-register').classList.toggle('sel', kind === 'register');
  $('tab-login').classList.toggle('sel', kind === 'login');
  $('auth-submit').textContent = kind === 'register' ? 'Create player' : 'Sign in';
  $('auth-pin').autocomplete = kind === 'register' ? 'new-password' : 'current-password';
  $('auth-error').textContent = '';
}

document.addEventListener('DOMContentLoaded', boot);
