/**
 * The big screen.
 *
 * Owns the shell (lobby, locker, avatar editor) and hands the court to
 * TennisGame. Accounts are handle + PIN; the token lives in localStorage so a
 * refresh keeps you signed in.
 */
import { PALETTES, SPECIES, drawAvatar, idlePose, paletteOf } from './avatar.js';
import { isPlaceholderName } from '../shared/athlete-looks.js';
import { resetPaperMotion } from './paper-motion.js';
import { FoldLoader, playFoldTransition } from './fold.js';
import { startArt } from './hero.js';
import { pun, nextPun, rotatePun } from './puns.js';
import { TennisGame } from './tennis.js';
import { FlightGame } from './flight.js';
import { RaceGame } from './race.js';
import { IslesGame } from './isles.js';
import { HoopsGame } from './hoops.js';
import { DeskGolfGame } from './desk-golf.js';
import { DeskHockeyGame } from './desk-hockey.js';
import { initKaleydo, openKaleydo, closeKaleydo, stopKaleydo } from './kaleydo.js';
import { RIVAL_NAMES } from '/shared/rivals.js';
import { nextLoadingMessage, rotateLoading } from '/shared/loading.js';
import { achievementCountLabel, achievementPercent, achievementProgressText } from './achievements.js';
import { DESK_GOLF_SCRAMBLE, scrambleSeatsForRound, strokeWord } from '/shared/desk-golf.js';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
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
  isles: null,
  hoops: null,
  golf: null,
  hockey: null,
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
  for (const name of ['lobby', 'locker', 'court', 'sky', 'race', 'isles', 'hoops', 'golf', 'hockey', 'kaleydo']) {
    const el = $(`view-${name}`);
    if (el) el.hidden = name !== view;
  }
  const playing = view === 'court' || view === 'sky' || view === 'race' || view === 'isles' || view === 'hoops'
    || view === 'golf' || view === 'hockey';
  document.body.classList.toggle('playing', playing);
  document.body.classList.toggle('kaleido-open', view === 'kaleydo');
  // The copied Kaleydo app stops when its frame leaves the screen: its audio and
  // clocks must not run behind the lobby. Its own view keeps the frame alive.
  if (view !== 'kaleydo') stopKaleydo();
  if (!playing) {
    stopAll();
    setPaused(false);
    // Leaving a game must hand the phone back too. Otherwise a controller keeps
    // the last game's pad (and a newcomer is told the old mode on arrival).
    if (state.mode !== 'lobby') {
      state.mode = 'lobby';
      state.socket?.emit('command', { type: 'mode', mode: 'lobby' });
    }
  }
  for (const [btn, name] of [[$('nav-lobby'), 'lobby'], [$('nav-locker'), 'locker']]) {
    if (btn) btn.classList.toggle('sel', view === name);
  }
  if (view === 'locker') state.lockerAt = performance.now();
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
  const game = state.game || state.flight || state.race || state.isles || state.hoops || state.golf || state.hockey;
  if (on && !game) return;
  state.paused = Boolean(on && game);
  overlay.hidden = !state.paused;
  const target = state.game || state.flight || state.race || state.isles || state.hoops || state.golf || state.hockey;
  target?.setPaused?.(state.paused);
  if (state.paused) {
    const label = state.mode === 'flight' ? 'flight' : state.mode === 'race' ? 'grand prix' : state.mode === 'isles' ? 'Paper Isles run' : state.mode === 'hoops' ? 'three-point contest' : state.mode === 'golf' ? 'office putt' : state.mode === 'golf-scramble' ? 'two-phone scramble' : state.mode === 'hockey' ? 'air hockey match' : 'match';
    $('pause-sub').textContent = `Your ${label} is holding its place.`;
  }
}

window.addEventListener('paper:pause', () => setPaused(true));

function stopAll() {
  stopGame();
  stopFlight();
  stopRace();
  stopIsles();
  stopHoops();
  stopGolf();
  stopHockey();
}

/** The court is fixed below the top bar, whose height is not a constant. */
function measureChrome() {
  const bar = document.querySelector('.topbar');
  if (bar) document.documentElement.style.setProperty('--topbar-h', `${bar.offsetHeight}px`);
}

/* ── avatar rendering ───────────────────────────────────────────────────── */

function paintAvatar(canvas, avatar, time, scale = null, extra = {}) {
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
  drawAvatar(ctx, avatar, idlePose(time, extra), px, false);
  ctx.restore();
}

/** A small settled/celebrating portrait for the result card. The same rig,
 * colour and number as the locker, so a win is still your player's win. */
function paintResultAthlete(avatar, celebrate = false) {
  const canvas = $('result-avatar');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(44, rect.width || 74);
  const h = Math.max(58, rect.height || 92);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const s = Math.min(w / 1.55, h / 2.05);
  ctx.save();
  ctx.translate(w / 2, h * 0.94);
  ctx.scale(s, -s);
  // Results reuse the same settled locker pose. A celebration here made the
  // card a second action clip and changed the silhouette from the player the
  // locker had just shown.
  const pose = idlePose(celebrate ? 1.4 : 1.1, { yaw: 0.2 });
  drawAvatar(ctx, avatar || playerAvatar(), pose, s, false);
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
  if (el) {
    if (!state.phones.length) {
      el.textContent = state.mode === 'hoops'
        ? 'No phones connected — connect a phone to shoot.'
        : 'No phones connected — the keyboard works too.';
      el.classList.remove('live');
    } else {
      el.classList.add('live');
      el.textContent = state.phones
        .map((p) => `P${(p.slot ?? 0) + 1}${p.handle ? ` ${p.handle}` : ''}`)
        .join(' · ');
    }
  }

  // Scramble is a two-seat race. If an actual seat leaves after the round
  // began, end it cleanly instead of leaving a ghost body and a still-startable
  // match. Counting phones is not enough: a spare third phone would keep the
  // room at two while one of the two balls has no owner.
  const seatedGone = Boolean(state.golf?.scramble)
    && state.golf.golfers.some((g) => !state.phones.some((p) => p.slot === g.slot));
  if (state.mode === 'golf-scramble' && state.golf?.scramble
    && (seatedGone || state.phones.filter((p) => Number.isInteger(p.slot)).length < 2)) {
    $('result').hidden = true; // do not leave the fixed result card over the lobby
    stopGolf();
    show('lobby');
    toast('Scramble ended — both phones need to stay paired.');
    return;
  }

  // A shootout is a two-phone mode. Phones often join after the court is on
  // screen (scan the QR, then look up), so rebuild a not-yet-started shootout
  // with the current seats rather than locking in a lonely one-player roster.
  if (state.mode === 'hoops' && state.hoops) {
    state.hoops.setPhoneAvailable(state.phones.some((p) => Number.isInteger(p.slot)));
  }
  // Air hockey seats its second human at kick-off. A second phone that joins
  // while the table is already open gets a fresh face-off, not a spectator seat.
  if (state.mode === 'hockey' && state.hockey && arriving
    && state.phones.filter((p) => Number.isInteger(p.slot)).length >= 2
    && state.hockey.players.length < 2) {
    startHockey();
    toast('Player 2 seated · face-off');
  }
  const hoops = state.mode === 'hoops' ? state.hoops : null;
  // Before the first practice release there is no round to protect; a phone
  // that joins now can still be seated. After that, a late seat waits for the
  // next match rather than replacing a player mid-gesture.
  const freshPractice = hoops?.session?.state === 'practice'
    && hoops.session.practiceLeft === hoops.session.practiceShots
    && !hoops.session.heldBall
    && !hoops.session.pending.length;
  if (hoops && !hoops.hasPhone && freshPractice) {
    // The only controller left before the first practice release. Return to
    // the start card (which will wait for a phone) instead of leaving an
    // unplayable practice clock on screen.
    const keepMoney = hoops.moneyRack;
    startHoops();
    if (state.hoops && Number.isInteger(keepMoney)) {
      state.hoops.moneyRack = keepMoney;
      state.hoops.session.setMoneyRack(keepMoney);
      state.hoops.buildMoneyRacks();
    }
    return;
  }
  if (hoops && (hoops.session.state === 'ready' || freshPractice)) {
    const want = hoopsRoster();
    const have = hoops.players || [];
    if (want.length !== have.length || want.some((p, i) => p.slot !== have[i]?.slot)) {
      const keepMoney = hoops.moneyRack;
      startHoops();
      // A phone joining while the court is open must not silently reset the
      // player's chosen Money Rack.
      if (state.hoops && Number.isInteger(keepMoney)) {
        state.hoops.moneyRack = keepMoney;
        state.hoops.session.setMoneyRack(keepMoney);
        state.hoops.buildMoneyRacks();
      }
      if (freshPractice && state.phones.length) toast('Phone joined — start practice again');
    }
  }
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
    const fresh = profile.newAchievements || [];
    toast(fresh.length
      ? `Achievement stamped: ${fresh.map((a) => a.name).join(', ')}`
      : nextPun('toast'));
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

function defaultAvatar(handle = 'Rookie') {
  return { species: 'crane', palette: 0, number: 7, hand: 'right', name: handle || 'Rookie' };
}

function renderAuth() {
  const signedIn = Boolean(state.profile);
  $('auth-panel').hidden = signedIn;
  $('profile-panel').hidden = !signedIn;
  $('guest-note').hidden = signedIn;
  const accountLink = $('nav-account');
  if (accountLink) accountLink.textContent = signedIn ? 'Account' : 'Sign in';
  if (signedIn) renderProfile();
}

function renderProfile() {
  const profile = state.profile;
  if (!profile) return;
  // The account handle is the printed shirt name; the avatar's stored name may
  // be an old species label or 'Rookie'. Keep a genuinely custom shirt name.
  const storedName = String(profile.avatar?.name || '').trim();
  const placeholder = isPlaceholderName(storedName);
  state.draft = {
    ...profile.avatar,
    handle: profile.handle,
    name: placeholder || !storedName ? profile.handle : storedName,
  };
  $('handle-label').textContent = profile.handle;
  $('level-label').textContent = `LEVEL ${profile.level} / ${profile.maxLevel || 30} · ${profile.xp} XP`;
  renderEditor();
  renderStats();
  renderAchievements();
}

function renderStats() {
  const tennis = state.profile?.stats?.tennis?.stats;
  const flight = state.profile?.stats?.flight?.stats;
  const race = state.profile?.stats?.race?.stats;
  const isles = state.profile?.stats?.isles?.stats;
  const hoops = state.profile?.stats?.hoops?.stats;
  const golf = state.profile?.stats?.golf?.stats;
  const scramble = state.profile?.stats?.['golf-scramble']?.stats;
  const hockey = state.profile?.stats?.hockey?.stats;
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
      ['Eliminations', race ? race.eliminations || 0 : 0],
    ]),
    group('Paper Isles', [
      ['Best run', isles ? isles.bestIslesScore || 0 : 0],
      ['Hoops flown', isles ? isles.islesRings || 0 : 0],
      ['Landings', isles ? isles.landings || 0 : 0],
      ['Best landing', isles && isles.bestLanding ? `${isles.bestLanding}%` : '—'],
    ]),
    group('Paper Hoops', [
      ['Best 3-point contest', hoops ? hoops.bestHoopsScore || 0 : 0],
      ['Makes', hoops ? hoops.hoopsMakes || 0 : 0],
      ['Swishes', hoops ? hoops.hoopsSwishes || 0 : 0],
      ['Best streak', hoops ? `×${hoops.bestHoopsStreak || 0}` : '×0'],
    ]),
    group('Desk Mini Golf', [
      ['Best round', golf && golf.bestGolfStrokes ? `${golf.bestGolfStrokes} ${strokeWord(golf.bestGolfStrokes)}` : '—'],
      ['Best to par', golf && golf.golfRounds ? `${golf.bestGolfRelative > 0 ? '+' : ''}${golf.bestGolfRelative || 0}` : '—'],
      ['Birdies', golf ? golf.golfBirdies || 0 : 0],
      ['Rounds', golf ? golf.golfRounds || 0 : 0],
    ]),
    group('Desk Golf Scramble', [
      ['Record', scramble ? `${scramble.scrambleWins || 0}W – ${scramble.losses || 0}L` : '0W – 0L'],
      ['Best scramble', scramble && scramble.bestScrambleStrokes ? `${scramble.bestScrambleStrokes} ${strokeWord(scramble.bestScrambleStrokes)}` : '—'],
      ['Rounds', scramble ? scramble.scrambleRounds || 0 : 0],
      ['Cups', scramble ? scramble.scrambleWins || 0 : 0],
    ]),
    group('Desk Air Hockey', [
      ['Record', hockey ? `${hockey.wins}W – ${hockey.losses}L` : '0W – 0L'],
      ['Goals for', hockey ? hockey.hockeyGoalsFor || 0 : 0],
      ['Best match', hockey ? hockey.bestHockeyScore || 0 : 0],
      ['Shutouts', hockey ? hockey.hockeyShutouts || 0 : 0],
    ]),
    group('The shelf', [
      ['Coins', state.profile?.coins || 0],
      ['Achievements', achievementCountLabel(state.profile)],
      ['Tutorials', state.profile?.career?.tutorials || 0],
      ['Play time', `${Math.floor((state.profile?.career?.seconds || 0) / 3600)}h`],
    ]),
  ].join('');
}

function renderAchievements() {
  const el = $('achievement-shelf');
  if (!el) return;
  const profile = state.profile;
  if (!profile) {
    el.innerHTML = '<p class="fine">Sign in to start stamping the sheet.</p>';
    return;
  }
  const rows = profile.achievements || [];
  el.innerHTML = `
    <div class="ach-summary"><b>${achievementCountLabel(profile)}</b> stamped <span>◉ ${profile.coins || 0} coins</span></div>
    <div class="ach-grid">${rows.map((a) => `
      <article class="ach ${a.unlocked ? 'on' : ''}" title="${a.desc}">
        <span class="ach-icon">${a.icon}</span>
        <div class="ach-copy">
          <b>${a.name}</b>
          <small>${a.desc}</small>
          <div class="ach-bar"><i style="width:${achievementPercent(a)}%"></i></div>
          <em>${a.unlocked ? 'Stamped' : achievementProgressText(a)}</em>
        </div>
      </article>`).join('')}</div>`;
}

let tableSport = 'tennis';

/** The lobby's leaderboard. Decoration, so a failed fetch is swallowed. */
async function loadTable(sport = tableSport) {
  tableSport = ['flight', 'race', 'isles', 'hoops'].includes(sport) ? sport : 'tennis';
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
          : tableSport === 'isles'
            ? 'No isles runs yet — throw a plane.'
            : tableSport === 'hoops'
              ? 'No three-point contests yet — tip off.'
              : 'No matches yet — be the first fold.'}</li>`;
      return;
    }
    el.innerHTML = rows.map((r, i) => `<li>
        <b>${i + 1}</b>
        <span class="pt-name">${r.handle}</span>
        <span class="pt-val">${tableSport === 'flight' || tableSport === 'isles' || tableSport === 'hoops' ? `${r.bestScore} pts` : tableSport === 'race' ? `${r.wins}W · ${r.podiums}P` : `${r.wins}W`}</span>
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
    .map((p, i) => {
      const locked = i === 5 && (state.profile?.level || 1) < 5;
      return `<button class="swatch ${draft.palette === i ? 'sel' : ''} ${locked ? 'locked' : ''}" data-palette="${i}"
        style="--sw:${p.paper};--sa:${p.accent}" aria-label="${p.id}${i === 5 ? ' — legendary, level 5' : ''}"
        title="${i === 5 ? 'Legendary Slate · unlocks at level 5' : p.id}">${locked ? '🔒' : ''}</button>`;
    })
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
    const fresh = profile.newAchievements || [];
    toast(fresh.length
      ? `Achievement stamped: ${fresh.map((a) => a.name).join(', ')}`
      : `Avatar saved. ${nextPun('idle')}`);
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
      body: {
        handle,
        pin,
        ...(kind === 'register' ? { avatar: defaultAvatar(handle) } : {}),
      },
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
  // The front door is the shared-athlete court: the look selected in the
  // locker is the player on the court, in the result card and on the phone.
  // Kaleydo's own Rush build stays one click away as the arcade variant.
  resetPaperMotion();
  await ensureRoom();
  show('court');
  $('result').hidden = true;
  announceMode('tennis');
  startGame();
}

function playKaleydoTennis() {
  resetPaperMotion();
  openKaleydo('tennis');
}

async function playRace() {
  await ensureRoom();
  const canvas = $('fold-canvas');
  $('fold').hidden = false;
  $('fold-label').textContent = nextLoadingMessage();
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
  $('fold-label').textContent = nextLoadingMessage();
  await playFoldTransition(canvas, { duration: 1300, target: 'plane' });
  $('fold').hidden = true;

  show('sky');
  $('result').hidden = true;
  announceMode('flight');
  startFlight();
}

async function playIsles() {
  resetPaperMotion();
  await ensureRoom();
  const canvas = $('fold-canvas');
  $('fold').hidden = false;
  $('fold-label').textContent = nextLoadingMessage();
  await playFoldTransition(canvas, { duration: 1200, target: 'plane' });
  $('fold').hidden = true;

  show('isles');
  $('result').hidden = true;
  announceMode('isles');
  startIsles();
}

async function playGolf() {
  resetPaperMotion();
  await ensureRoom();
  show('golf');
  $('result').hidden = true;
  announceMode('golf');
  startGolf(false);
}

/**
 * Scramble is a separate two-phone card. Both paired phones take a seat and
 * the screen owns one shared office. A solo phone cannot start it: the mode is
 * a race between two actual balls.
 */
async function playGolfScramble() {
  const seated = state.phones.filter((p) => Number.isInteger(p.slot));
  if (seated.length < 2) {
    toast('Scramble needs two phones — scan the QR with a second phone.');
    return;
  }
  resetPaperMotion();
  await ensureRoom();
  // A phone can drop while the room is being prepared. Fail closed rather than
  // letting the construction fall back to a solo round under a Scramble badge.
  if (state.phones.filter((p) => Number.isInteger(p.slot)).length < 2) {
    toast('Scramble needs two phones — scan the QR with a second phone.');
    return;
  }
  show('golf');
  $('result').hidden = true;
  announceMode('golf-scramble');
  startGolf(true);
}

async function playHockey() {
  resetPaperMotion();
  await ensureRoom();
  show('hockey');
  $('result').hidden = true;
  announceMode('hockey');
  startHockey();
}

async function playHoops() {
  resetPaperMotion();
  await ensureRoom();
  const canvas = $('fold-canvas');
  $('fold').hidden = false;
  $('fold-label').textContent = nextLoadingMessage();
  await playFoldTransition(canvas, { duration: 1200, target: 'crane' });
  $('fold').hidden = true;

  show('hoops');
  $('result').hidden = true;
  announceMode('hoops');
  if (!state.phones.length && $('presence')) {
    $('presence').textContent = 'No phones connected — connect a phone to shoot.';
  }
  startHoops();
}

function announceMode(mode) {
  state.mode = ['flight', 'race', 'isles', 'hoops', 'golf', 'golf-scramble', 'hockey', 'lobby'].includes(mode) ? mode : 'tennis';
  // Scramble has exactly two seats. As soon as the game exists, its golfers
  // decide who owns them: a phone joining a gap in the pairing slots (0 and 2
  // playing, then slot 1 arriving) must not take the second ball away from
  // slot 2, even while the start card is still up.
  const seats = state.mode === 'golf-scramble'
    ? scrambleSeatsForRound(state.golf, state.phones)
    : null;
  state.socket?.emit('command', { type: 'mode', mode: state.mode, ...(seats ? { seats } : {}) });
  if (state.mode === 'flight') state.socket?.emit('command', { type: 'form', form: 'dart', target: 0 });
  if (state.mode === 'isles') state.socket?.emit('command', { type: 'form', form: 'isles', target: 0 });
}

/**
 * Turn connected phones into seats. A guest phone still gets a paper avatar;
 * otherwise a friend who has not signed in would vanish from the roster.
 */
function phoneSeats(limit = 4) {
  const me = playerAvatar();
  const roster = state.phones
    .filter((p) => Number.isInteger(p.slot))
    .slice(0, limit)
    .map((p) => {
      const species = SPECIES[(p.slot + 1) % SPECIES.length];
      return {
        slot: p.slot,
        name: p.handle || p.avatar?.name || (p.slot === 0 ? (me.handle || 'You') : `Player ${p.slot + 1}`),
        avatar: p.avatar ? { ...p.avatar, handle: p.handle || p.avatar.handle } : (p.slot === 0 ? me : {
          species: species.id,
          palette: (p.slot + 1) % PALETTES.length,
          number: 5 + p.slot,
          hand: 'right',
          name: `Player ${p.slot + 1}`,
        }),
        human: true,
      };
    });
  if (!roster.length) roster.push({ slot: 0, name: me.handle || 'You', avatar: me, human: true });
  roster.sort((a, b) => a.slot - b.slot);
  return roster;
}

/**
 * Four seats on the court: every phone gets one, the empty ones become paper
 * partners and rivals. Slot 1 is your doubles partner; slots 2 and 3 are the
 * other team.
 */
function tennisRoster() {
  const roster = phoneSeats(4);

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
  const roster = phoneSeats(4);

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
  state.socket?.emit('match:end', { sport: 'race', result: summary, seats: summary.seats || [] });
  const saved = state.profile || state.phones.some((p) => p.handle)
    ? 'Result saved to the logged-in locker.'
    : 'Racing as a guest — sign in to save results.';
  const rows = summary.standings || [];

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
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
        <div><span>Eliminated</span><strong>${summary.eliminations || 0}</strong></div>
        <div><span>Sheets left</span><strong>${summary.hp ?? 3}/3</strong></div>
      </div>
      <div class="result-actions">
        <button id="race-again" class="btn primary">Race again</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${saved}</p>
    </div>`;
  paintResultAthlete(playerAvatar(), summary.place === 1);
  $('race-again').onclick = () => { overlay.hidden = true; playRace(); };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  setTimeout(() => { loadTable('race'); renderStats(); }, 900);
}

function startIsles() {
  stopIsles();
  try {
    state.isles = new IslesGame({
      canvas: $('isles'),
      socket: state.socket,
      avatar: playerAvatar(),
      onEnd: (summary) => finishIsles(summary),
    });
  } catch (err) {
    stopIsles();
    show('lobby');
    toast(`Paper Isles could not start: ${err.message}`);
  }
}

function stopIsles() {
  if (state.isles) {
    state.isles.destroy();
    state.isles = null;
  }
}

/**
 * Two phones share a shootout, so the roster is the phones themselves: no
 * paper opponent is invented for a mode where the second seat is a person.
 */
function hoopsRoster() {
  return phoneSeats(2);
}

function startHoops() {
  stopHoops();
  const roster = hoopsRoster();
  try {
    state.hoops = new HoopsGame({
      canvas: $('hoops-canvas'),
      socket: state.socket,
      players: roster,
      avatar: roster[0]?.avatar || playerAvatar(),
      hasPhone: state.phones.some((p) => Number.isInteger(p.slot)),
      onEnd: (summary) => finishHoops(summary),
    });
  } catch (err) {
    stopHoops();
    show('lobby');
    toast(`Paper Hoops could not start: ${err.message}`);
  }
}

function stopHoops() {
  if (state.hoops) {
    state.hoops.destroy();
    state.hoops = null;
  }
}

function startGolf(scramble = false) {
  stopGolf();
  try {
    const seats = scramble
      ? phoneSeats(DESK_GOLF_SCRAMBLE.players).map((seat, index) => ({
        ...seat,
        // Derive the ball/name-tag colour from the phone's own avatar palette
        // so a custom look never gets a mismatched sheet.
        color: paletteOf(seat.avatar?.palette ?? index).accent,
        name: seat.handle || seat.name || `Player ${index + 1}`,
        tee: DESK_GOLF_SCRAMBLE.teeSpots[index],
      }))
      : null;
    state.golf = new DeskGolfGame({
      canvas: $('golf-canvas'),
      socket: state.socket,
      avatar: playerAvatar(),
      seats,
      scramble,
      onEnd: (summary) => (summary.mode === 'scramble' ? finishGolfScramble(summary) : finishGolf(summary)),
    });
  } catch (err) {
    stopGolf();
    show('lobby');
    toast(`Desk Mini Golf could not start: ${err.message}`);
  }
}

function stopGolf() {
  if (state.golf) {
    state.golf.destroy();
    state.golf = null;
  }
}

function finishGolfScramble(summary) {
  const players = summary.players || [];
  const winner = summary.winner || players[0] || { name: 'Player 1', strokes: 0, slot: 0 };
  // A separate sport key keeps these wins and strokes away from the solo
  // best-to-par shelf. Each seat is credited with its own result.
  const seats = players.map((p) => ({
    slot: p.slot,
    result: {
      result: p.slot === winner.slot ? 'win' : 'loss',
      strokes: p.strokes,
      place: p.finishOrder || players.length,
      duration: summary.duration,
    },
  }));
  state.socket?.emit('match:end', {
    sport: 'golf-scramble',
    result: seats.find((s) => s.slot === winner.slot)?.result || seats[0]?.result,
    seats,
  });

  const overlay = $('result');
  overlay.hidden = false;
  const rows = players.map((p) => `
    <div><span><i class="scramble-dot" style="background:${esc(p.color || '#e4572e')}"></i>${esc(p.name)}</span><strong>${p.strokes} ${strokeWord(p.strokes)}${p.holed ? ' · in' : ''}</strong></div>`).join('');
  overlay.innerHTML = `
    <div class="result-card">
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
      <p class="eyebrow">Desk Golf Scramble · first in the cup</p>
      <h2>${esc(winner.name === 'You' ? 'You take' : `${winner.name} takes`)} the long fold</h2>
      <p class="scoreline">${winner.strokes} ${strokeWord(winner.strokes)} · par ${summary.par} · ${summary.distance}</p>
      <div class="result-stats scramble-result-rows">${rows}</div>
      <div class="result-actions">
        <button id="golf-again" class="btn primary">Rematch</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">Scramble record kept separately from solo best-to-par.</p>
    </div>`;
  const winnerSeat = state.golf?.golfers?.find((p) => p.slot === winner.slot);
  paintResultAthlete(winnerSeat?.avatar || playerAvatar(), true);
  $('golf-again').onclick = () => {
    overlay.hidden = true;
    if (state.golf) state.golf.restart();
    else playGolfScramble();
  };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
}

function finishGolf(summary) {
  // The server credits the logged-in phone in this room, else the screen's
  // account. The round is one long hole, so par or better is the win.
  // Desk golf reads motion from seat 0 only (the keyboard is the fallback).
  // Credit that seat even when it is a guest; the relay then falls back to the
  // signed-in screen instead of handing the round to an unused slot 1 phone.
  const slot = 0;
  const result = {
    result: summary.relative <= 0 ? 'win' : 'loss',
    strokes: summary.strokes,
    par: summary.par,
    relative: summary.relative,
    duration: summary.duration,
    club: summary.club,
    distance: 63,
  };
  state.socket?.emit('match:end', { sport: 'golf', result, seats: [{ slot, result }] });

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
      <p class="eyebrow">The long fold · ${summary.strokes} ${strokeWord(summary.strokes)}</p>
      <h2>${summary.scoreName === 'PAR' ? 'A par on the paper' : summary.scoreName === 'HOLE IN ONE' ? 'One sheet, one stroke' : summary.relative < 0 ? 'Under par, over achiever' : 'The cup is in the boardroom'}</h2>
      <p class="scoreline">${summary.strokes} ${strokeWord(summary.strokes)} · par ${summary.par}</p>
      <div class="result-stats">
        <div><span>Route</span><strong>${summary.distance}</strong></div>
        <div><span>Score</span><strong>${summary.scoreName}</strong></div>
        <div><span>Last club</span><strong>${summary.club}</strong></div>
        <div><span>Time</span><strong>${Math.floor(summary.duration / 60)}:${String(summary.duration % 60).padStart(2, '0')}</strong></div>
      </div>
      <div class="result-actions">
        <button id="golf-again" class="btn primary">Tee off again</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${state.profile || state.phones.some((p) => p.handle)
        ? 'Round saved to the logged-in locker.'
        : 'Playing as a guest — the office remembers, the locker does not.'}</p>
    </div>`;
  paintResultAthlete(state.golf?.avatar || playerAvatar(), summary.relative <= 0);
  $('golf-again').onclick = () => {
    overlay.hidden = true;
    if (state.golf) state.golf.restart();
    else playGolf();
  };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
}

function startHockey() {
  stopHockey();
  try {
    state.hockey = new DeskHockeyGame({
      canvas: $('hockey-canvas'),
      socket: state.socket,
      players: phoneSeats(2),
      onEnd: (summary) => finishHockey(summary),
    });
  } catch (err) {
    stopHockey();
    show('lobby');
    toast(`Desk Air Hockey could not start: ${err.message}`);
  }
}

function finishHockey(summary) {
  const [left, right] = summary.score || [0, 0];
  const resultFor = (mine, theirs) => ({
    result: mine > theirs ? 'win' : mine < theirs ? 'loss' : 'draw',
    score: mine,
    goalsFor: mine,
    goalsAgainst: theirs,
    duration: summary.duration,
  });
  const roster = state.hockey?.players || [{ slot: 0 }];
  const seats = roster.slice(0, 2).map((player, index) => ({
    slot: player.slot,
    result: resultFor(index === 0 ? left : right, index === 0 ? right : left),
  }));
  state.socket?.emit('match:end', {
    sport: 'hockey',
    result: seats[0]?.result,
    seats,
  });
  // The profile:update socket event can arrive after this frame; repaint the
  // shelf once the server has recorded both seats.
  setTimeout(() => renderStats(), 900);
}

function stopHockey() {
  if (state.hockey) {
    state.hockey.destroy();
    state.hockey = null;
  }
}

function finishHoops(summary) {
  const players = summary.players || [];
  const two = players.length > 1;
  const winner = players[summary.winner] || players[0];
  const seats = players.map((player, index) => {
    const draw = Boolean(summary.tie);
    const won = !draw && (two ? index === summary.winner : summary.score > 0);
    return {
      slot: player.slot,
      result: {
        result: draw ? 'draw' : won ? 'win' : 'loss',
        score: player.score,
        makes: player.makes,
        attempts: player.attempts,
        swishes: player.swishes,
        bestStreak: player.bestStreak,
        pointsWon: player.score,
        duration: summary.duration,
      },
    };
  });
  const base = seats[0]?.result || {
    result: summary.tie ? 'draw' : summary.score > 0 ? 'win' : 'loss',
    score: summary.score,
    makes: summary.makes,
    attempts: summary.attempts,
    swishes: summary.swishes,
    bestStreak: summary.bestStreak,
    duration: summary.duration,
  };
  state.socket?.emit('match:end', { sport: 'hoops', result: base, seats });

  const saved = state.profile || state.phones.some((p) => p.handle)
    ? 'Contest saved to the logged-in locker.'
    : 'Shooting as a guest — sign in to save the three-point contest.';
  const eyebrow = two
    ? summary.tie ? 'Contest tied' : `${winner?.name || 'P1'} takes the three-point contest`
    : 'Three-point contest over';
  const headline = two
    ? (summary.tie ? 'A draw on the paper' : 'The net found a winner')
    : summary.score >= 40
      ? 'One sheet. Forty points.'
      : summary.score >= 24 ? 'A hot sheet from deep'
        : summary.score > 0 ? 'Some shots found paper' : 'The iron stayed cold';
  const expired = summary.endReason === 'time'
    || (summary.endReason == null && Number(summary.timeLeft) <= 0);
  const clockLeft = Number(summary.timeLeft ?? 0);
  const maxAttempts = summary.maxShots * (two ? players.length : 1);
  // A two-phone contest is a head-to-head: the headline tallies belong to the
  // winner's own 27-ball card, not a misleading /54 team total. The scorecards
  // below still show both players.
  const focus = two ? (winner || players[0]) : null;
  const focusLabel = two ? (summary.tie ? 'Leader ' : 'Winner ') : '';
  const tallyPoints = two ? (focus?.score ?? 0) : summary.score;
  const tallyAttempts = two ? (focus?.attempts ?? 0) : summary.attempts;
  const tallyMakes = two ? (focus?.makes ?? 0) : summary.makes;
  const tallyMax = two ? summary.maxShots : maxAttempts;
  const tallyUnused = Math.max(0, tallyMax - tallyAttempts);
  const scoreline = two
    ? players.map((p) => `${p.name} ${p.score}`).join('  ·  ')
    : `${summary.score} pts earned`;
  const rows = two
    ? players.map((p) => `<div><span>${p.name}</span><strong>${p.score} pts</strong></div>`).join('')
    : '';
  const accuracy = tallyAttempts ? Math.round((tallyMakes / tallyAttempts) * 100) : 0;
  const scorecards = players.map((player) => {
    const stationRows = (player.stations || []).map((station) => {
      const reached = station.reached ?? station.attempts > 0;
      return `
      <div class="hoops-score-row${station.kind === 'splash' ? ' splash' : ''}${reached ? '' : ' not-reached'}">
        <span>${station.label}${station.kind === 'splash' ? ' · 3PT' : ''}</span>
        ${reached
          ? `<b>${station.makes}/${station.attempts}</b><strong>${station.points}</strong>`
          : '<b>Not reached</b><strong>—</strong>'}
      </div>`;
    }).join('');
    return `<div class="hoops-scorecard">
      <div class="hoops-scorecard-head"><span>${player.name || 'YOU'}</span><strong>${player.score} PTS</strong></div>
      <div class="hoops-scorecard-meta">${player.makes}/${player.attempts} makes · ${player.attempts}/${summary.maxShots} attempts</div>
      <div class="hoops-scorecard-labels"><span>STATION</span><b>MAKES/ATT</b><strong>PTS</strong></div>
      ${stationRows}
    </div>`;
  }).join('');

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card hoops-result">
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
      <p class="eyebrow">${eyebrow}</p>
      <h2>${headline}</h2>
      <p class="scoreline">${scoreline}</p>
      ${expired
        ? `<p class="hoops-end-reason"><b>Time expired</b><span>${clockLeft.toFixed(1)}s on the clock</span></p>`
        : summary.endReason === 'shots'
          ? `<p class="hoops-end-reason shots"><b>${summary.maxShots} attempts used</b><span>${clockLeft.toFixed(1)}s left</span></p>`
          : ''}
      <div class="hoops-tallies">
        <div class="hoops-tally"><span>${focusLabel}Points earned</span><strong>${tallyPoints}</strong></div>
        <div class="hoops-tally"><span>${focusLabel}Attempts used</span><strong>${tallyAttempts}<em> / ${tallyMax}</em></strong></div>
        <div class="hoops-tally"><span>${focusLabel}Makes</span><strong>${tallyMakes}<em> / ${tallyAttempts}</em></strong></div>
      </div>
      <div class="result-stats">
        ${rows}
        <div><span>Accuracy</span><strong>${accuracy}%</strong></div>
        <div><span>${expired ? 'Horn' : 'Clock'}</span><strong>${expired ? 'Time expired' : `${clockLeft.toFixed(1)}s left`}</strong></div>
      </div>
      <div class="result-actions hoops-result-actions">
        <button id="hoops-again" class="btn primary">Instant rematch</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <div class="result-scorecards">${scorecards}</div>
      <p class="fine hoops-scorecard-note">Money Rack: ${summary.moneyRack != null ? ['LEFT CORNER', 'LEFT WING', 'TOP OF KEY', 'RIGHT WING', 'RIGHT CORNER'][summary.moneyRack] : '—'} · max ${summary.maxPoints} points · ${tallyAttempts}/${tallyMax} used${tallyUnused ? ` · ${tallyUnused} unused` : ''}${two ? ' · winner card' : ''}</p>
      <p class="fine">${saved}</p>
    </div>`;
  paintResultAthlete(
    state.hoops?.avatars?.get(focus?.slot) || state.hoops?.avatar || playerAvatar(),
    !summary.tie && (two || summary.score > 0),
  );
  $('hoops-again').onclick = () => {
    overlay.hidden = true;
    // Reuse the game object: the session resets every rack and the same
    // calibrated grip carries into the next practice. No reload, no new lobby.
    if (state.hoops?.rematch) {
      state.hoops.rematch();
      state.hoops.start({ preserveGrip: true });
    } else {
      playHoops();
    }
  };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  setTimeout(() => { loadTable('hoops'); renderStats(); }, 900);
}

function finishIsles(summary) {
  const result = {
    result: summary.landed ? 'win' : 'loss',
    mode: summary.mode,
    score: summary.score,
    rings: summary.rings,
    landings: summary.landed ? 1 : 0,
    bestLanding: summary.landing || 0,
    distance: summary.distance,
    duration: summary.time,
    topSpeed: summary.topSpeed,
    bestCombo: summary.bestCombo,
  };
  // The phone seat owns the run if one is signed in; otherwise the relay
  // falls back to the signed-in screen's account.
  // The run belongs to the first signed-in phone, wherever its seat is. A
  // guest in slot 0 must not swallow a slot-1 account's result.
  const controller = state.phones.find((p) => p.handle) || state.phones[0] || null;
  const slot = Number.isInteger(controller?.slot) ? controller.slot : 0;
  state.socket?.emit('match:end', {
    sport: 'isles',
    result,
    seats: [{ slot, result }],
  });

  const saved = state.profile || state.phones.some((p) => p.handle)
    ? 'Run saved to the logged-in locker.'
    : 'Flying as a guest — sign in to save runs.';
  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
      <p class="eyebrow">${summary.modeLabel} · ${summary.landed ? 'touchdown' : 'run over'}</p>
      <h2>${pun(summary.landed ? 'win' : 'loss', Math.floor(Math.random() * 6))}</h2>
      <p class="scoreline">${summary.score} pts</p>
      <div class="result-stats">
        <div><span>Hoops</span><strong>${summary.rings}/${summary.ringTotal || '—'}</strong></div>
        <div><span>Landing</span><strong>${summary.landed ? `${summary.landing}%` : '—'}</strong></div>
        <div><span>Best combo</span><strong>×${summary.bestCombo}</strong></div>
        <div><span>Distance</span><strong>${summary.distance} m</strong></div>
        <div><span>Top speed</span><strong>${summary.topSpeed} km/h</strong></div>
        <div><span>Time</span><strong>${summary.time}s</strong></div>
      </div>
      <div class="result-actions">
        <button id="isle-again" class="btn primary">Fly again</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${saved}</p>
    </div>`;
  paintResultAthlete(state.isles?.avatar || playerAvatar(), summary.landed);
  $('isle-again').onclick = () => { overlay.hidden = true; playIsles(); };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  setTimeout(() => { loadTable('isles'); renderStats(); }, 900);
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
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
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
        <div><span>Splashes</span><strong>${summary.waterFalls || 0}</strong></div>
      </div>
      <div class="result-actions">
        <button id="fly-again" class="btn primary">Fly again</button>
        <button id="to-locker" class="btn">Locker</button>
      </div>
      <p class="fine">${saved}</p>
    </div>`;
  paintResultAthlete(state.flight?.avatar || playerAvatar(), isBest);
  $('fly-again').onclick = () => { overlay.hidden = true; playFlight(); };
  $('to-locker').onclick = () => { overlay.hidden = true; show('locker'); };
  setTimeout(() => loadTable(), 900);
}

function finishMatch(summary) {
  const won = summary.winner === 0;
  const result = {
    result: won ? 'win' : 'loss',
    pointsWon: summary.pointsWon,
    pointsLost: summary.pointsLost,
    aces: summary.aces,
    winners: summary.winners,
    errors: summary.errors,
    perfect: summary.perfect,
    longestRally: summary.longestRally,
    revives: summary.revives,
    duration: summary.duration,
    rival: state.rival?.name || null,
  };
  // Doubles has two humans per side. Both need the win/loss, but only seat 0
  // receives the single shared stat sheet so aces are not counted twice.
  const seats = (state.tennisRoster || [])
    .filter((p) => p.human)
    .map((p) => ({
      slot: p.slot,
      result: p.slot === 0
        ? result
        : { result: ((p.slot < 2) === won) ? 'win' : 'loss', duration: summary.duration },
    }));
  state.socket?.emit('match:end', { sport: 'tennis', result, seats });

  const overlay = $('result');
  overlay.hidden = false;
  overlay.innerHTML = `
    <div class="result-card">
      <div class="result-athlete"><canvas id="result-avatar" aria-hidden="true"></canvas></div>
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
  paintResultAthlete(state.game?.avatar || playerAvatar(), won);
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
  const stopBootPuns = rotateLoading($('boot-note'), 1600);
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
      else if (play.dataset.play === 'isles') playIsles();
      else if (play.dataset.play === 'hoops') playHoops();
      else if (play.dataset.play === 'golf') playGolf();
      else if (play.dataset.play === 'golf-scramble') playGolfScramble();
      else if (play.dataset.play === 'hockey') playHockey();
      else if (play.dataset.play === 'tennis-kaleydo') playKaleydoTennis();
      else playTennis();
      return;
    }
    const target = e.target.closest('[data-species],[data-palette],[data-hand]');
    if (!target) return;
    if (target.dataset.species) editDraft({ species: target.dataset.species });
    else if (target.dataset.palette) {
      const index = Number(target.dataset.palette);
      if (index === 5 && (state.profile?.level || 1) < 5) {
        toast('Legendary Slate unlocks at level 5. Keep folding.');
        return;
      }
      editDraft({ palette: index });
    } else if (target.dataset.hand) editDraft({ hand: target.dataset.hand });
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
  $('play-isles').onclick = playIsles;
  $('play-hoops')?.addEventListener('click', playHoops);
  $('play-golf')?.addEventListener('click', playGolf);
  $('play-hockey')?.addEventListener('click', playHockey);
  $('open-locker').onclick = () => show('locker');
  // The Kaleydo tiles and sport tabs live in kaleydo.js; it needs the shell's
  // view switcher so "← Directory" can hand the screen back.
  initKaleydo({ show });
  $('nav-lobby').onclick = () => show('lobby');
  $('nav-locker').onclick = () => show('locker');
  $('back-lobby').onclick = () => { stopAll(); show('lobby'); };
  $('resume').onclick = () => setPaused(false);
  $('pause-quit').onclick = () => { setPaused(false); stopAll(); show('lobby'); };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('view-kaleydo').hidden) {
      e.preventDefault();
      closeKaleydo();
      return;
    }
    if (e.key !== 'Escape' && e.key.toLowerCase() !== 'p') return;
    const game = state.game || state.flight || state.race || state.isles || state.hoops || state.golf || state.hockey;
    if (!game) return;
    e.preventDefault();
    setPaused(!state.paused);
  });

  // The phone is the second screen: it shows the live score, lives and
  // progress while the TV shows the game, so nobody has to squint across the
  // room to know whether they are winning.
  setInterval(() => {
    if (state.paused || !state.socket?.connected) return;
    const game = state.game || state.flight || state.race || state.isles || state.hoops || state.golf || state.hockey;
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
        const since = state.lockerAt ? (now - state.lockerAt) / 1000 : 9;
        const unfold = Math.min(1, Math.max(0, since / 1.05));
        paintAvatar(
          preview,
          state.draft || state.profile?.avatar || defaultAvatar(),
          now / 1000,
          null,
          unfold < 1 ? { unfold, yaw: 0.16 } : { yaw: 0.16 },
        );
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
