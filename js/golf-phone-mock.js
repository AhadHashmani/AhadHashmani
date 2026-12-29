/**
 * DEV ONLY — /golf.html?mock=1
 *
 * A fake server + display behind a Socket.IO-shaped object so every phone
 * screen can be reached without the real room: join (and every join error),
 * seats, turns, acks, ball in play, hole results, disconnect/reclaim, the
 * final review and a Promotion unlock. It is only imported when mock=1.
 *
 * Magic inputs on the join form:
 *   room XXXX → room-missing · OLDY → room-expired · FULL → room-full · LIVE → joins benched (round running)
 *   name "Taken" → name-taken (reclaimable) · "Boss" → name-taken (not reclaimable)
 */
import { EVENTS, JOIN_ERRORS, SEAT_LOOKS, PRESETS, cleanName, profileKey } from '/AhadHashmani/shared/golf-protocol.js';
import { promotionView, upNext, emptyStats } from '/AhadHashmani/shared/golf-promotions.js';

const BOTS = [
  { seat: 0, name: 'Priya', preset: 'paper-tiger', input: 'motion' },
  { seat: 1, name: '<b>Marco</b>', preset: 'new-hire', input: 'touch' }, // exercises escaping
];
const ME = 2;
const CLUBS = [
  { id: 'driver', name: 'Driver', object: 'paperclip', role: 'long', range: '160–230 ft' },
  { id: 'iron', name: 'Iron', object: 'staple', role: 'mid', range: '90–160 ft' },
  { id: 'loft', name: 'Loft', object: 'binder clip', role: 'loft', range: '60–120 ft' },
  { id: 'wedge', name: 'Wedge', object: 'eraser', role: 'chip', range: '15–60 ft' },
  { id: 'putter', name: 'Putter', object: 'coated clip', role: 'putt', range: '1–40 ft' },
];
const HOLES = [
  { number: 1, name: 'Reception Ramp', par: 3, floor: 2 },
  { number: 2, name: 'Copier Canyon', par: 4, floor: 5 },
];

function makeProfile(name, { rounds = 0, achievements = {}, owned } = {}) {
  const stats = emptyStats();
  stats.roundsCompleted.total = rounds;
  stats.roundsCompleted[9] = rounds;
  const p = {
    key: profileKey(name), name, createdAt: Date.now() - 86400000, orientationDone: true,
    equipped: { preset: 'new-hire', cosmetics: [] },
    owned: owned || { presets: ['new-hire'], cosmetics: ['nameplate-new-hire'] },
    stats, achievements: { 'orientation-complete': { unlockedAt: Date.now() - 86000000 }, ...achievements },
    history: [],
  };
  p.promotions = promotionView(p);
  p.upNext = upNext(p);
  return p;
}

export function createMockSocket({ getApp }) {
  const handlers = new Map();
  const ioHandlers = new Map();
  const timers = new Set();
  const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const clearAll = () => { for (const t of timers) clearTimeout(t); timers.clear(); };
  const fire = (ev, payload) => later(40 + Math.random() * 60, () => (handlers.get(ev) || []).forEach((fn) => fn(structuredClone(payload))));

  const W = {
    room: null, token: null, me: null, bench: false, running: false,
    seats: [], phase: 'lobby', holeIndex: 0, active: null, order: [], turn: 0,
    strokes: {}, totals: {}, done: {}, you: null, practice: false, club: 'iron', aim: 0,
    connected: false, auto: true, profile: null,
  };

  const sock = {
    connected: false,
    on(ev, fn) { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push(fn); return sock; },
    off(ev, fn) { handlers.set(ev, (handlers.get(ev) || []).filter((f) => f !== fn)); },
    io: { on(ev, fn) { if (!ioHandlers.has(ev)) ioHandlers.set(ev, []); ioHandlers.get(ev).push(fn); } },
    connect() { if (!sock.connected) goOnline(); },
    emit(ev, p = {}) { log('→', ev, p); onClient(ev, p); },
  };

  function log(...a) { console.debug('[golf mock]', ...a); }
  function goOnline() { sock.connected = true; W.connected = true; fire('connect'); }
  function goOffline() {
    sock.connected = false; W.connected = false;
    const me = W.seats.find((s) => s.seat === ME); if (me) { me.connected = false; me.ready = false; }
    (handlers.get('disconnect') || []).forEach((fn) => fn('transport close'));
    let n = 0;
    const tick = () => { n++; (ioHandlers.get('reconnect_attempt') || []).forEach((fn) => fn(n)); if (n < 3) later(900, tick); else later(700, goOnline); };
    later(600, tick);
  }

  function roster() {
    return { room: W.room, options: { length: 3, perks: true, pickupOver: 6 }, running: W.running, seats: W.seats.map((s) => ({ ...s })) };
  }
  function players() {
    return W.seats.filter((s) => !s.benched).map((s) => ({
      seat: s.seat, name: s.name, preset: s.preset, look: s.look, holeStrokes: W.strokes[s.seat] || 0, penalties: 0,
      total: W.totals[s.seat] || 0, relative: (W.totals[s.seat] || 0) - HOLES.slice(0, W.holeIndex).reduce((a, h) => a + h.par, 0) - (W.done[s.seat] ? HOLES[W.holeIndex].par : 0),
      done: Boolean(W.done[s.seat]), pickedUp: false, dnf: false, connected: s.connected, place: null,
    }));
  }
  function state(extra = {}) {
    const hole = HOLES[W.holeIndex] || HOLES[0];
    const active = W.active;
    return {
      matchId: 'mock-1', phase: W.phase, length: 3, holeIndex: W.holeIndex, holeCount: HOLES.length, turn: W.turn,
      hole, active, order: [...W.order],
      status: W.phase === 'aim' ? (active === ME ? (W.practice ? 'Practice' : 'Ready to swing') : `Waiting for ${W.seats.find((s) => s.seat === active)?.name || '…'}`)
        : W.phase === 'moving' ? 'Ball in play' : W.phase === 'holeResult' ? 'Holed out' : W.phase === 'intro' ? 'Hole intro' : '…',
      players: players(), perk: null, scene: null, ...extra,
    };
  }
  function you(extra = {}) {
    const mine = W.active === ME && W.phase === 'aim';
    return {
      seat: ME, yourTurn: mine, canSwing: mine, practice: W.practice, club: W.club, clubs: CLUBS,
      suggested: (W.strokes[ME] || 0) === 0 ? 'iron' : 'putter', aimDeg: Math.round(W.aim * 180 / Math.PI * 10) / 10,
      lie: (W.strokes[ME] || 0) === 0 ? 'Carpet tee' : 'Desk green', carry: 120, carryNote: 'Clear the stapler',
      ...extra,
    };
  }
  const pushState = (extra) => fire(EVENTS.state, state(extra));
  const pushYou = (extra) => { W.you = you(extra); fire(EVENTS.you, W.you); };
  const pushRoster = () => fire(EVENTS.roster, roster());

  function seatBots() {
    W.seats = BOTS.map((b) => ({ seat: b.seat, name: b.name, key: profileKey(b.name), preset: b.preset, look: b.seat, ready: true, connected: true, input: b.input, benched: false, departedAt: null, overdue: false }));
  }

  function joinOk(name, preset, { reclaimed = false } = {}) {
    W.token = W.token || `mocktoken${Math.random().toString(16).slice(2, 10)}`;
    let me = W.seats.find((s) => s.seat === ME);
    if (!me) {
      me = { seat: ME, name, key: profileKey(name), preset: preset || 'new-hire', look: ME, ready: false, connected: true, input: 'touch', benched: W.running, departedAt: null, overdue: false };
      W.seats.push(me);
    }
    me.connected = true;
    W.me = me;
    W.profile = W.profile || makeProfile(name, { rounds: 2, owned: { presets: ['new-hire', 'sticky-note-pup'], cosmetics: ['nameplate-new-hire'] }, achievements: { 'filed-and-finished': { unlockedAt: Date.now() - 3600000 } } });
    W.profile.history = [{ matchId: 'old-1', at: Date.now() - 86400000, length: 9, total: 38, relative: 3, place: 2, tied: false, dnf: false, holes: [], holeInOnes: 0, elevatorFinish: true, perks: ['paper-jam'] }];
    W.profile.stats.bestByLength[9] = { total: 38, relative: 3 };
    W.profile.stats.elevatorFinishes = 1;
    W.profile.stats.perksClaimed['paper-jam'] = 1;
    W.profile.promotions = promotionView(W.profile); W.profile.upNext = upNext(W.profile);
    fire(EVENTS.joined, { room: W.room, seat: ME, token: W.token, name, key: me.key, preset: me.preset, look: SEAT_LOOKS[ME], benched: me.benched, reclaimed, profile: W.profile });
    pushRoster();
    if (W.running) { pushState(); if (W.you) pushYou(); }
  }

  function onClient(ev, p) {
    if (!W.connected) return;
    switch (ev) {
      case EVENTS.join: {
        const room = String(p.room || '').toUpperCase();
        const name = cleanName(p.name);
        if (room === 'XXXX') return fire(EVENTS.joinError, { code: 'room-missing', message: JOIN_ERRORS['room-missing'], reclaimable: false });
        if (room === 'OLDY') return fire(EVENTS.joinError, { code: 'room-expired', message: JOIN_ERRORS['room-expired'], reclaimable: false });
        if (room === 'FULL') return fire(EVENTS.joinError, { code: 'room-full', message: JOIN_ERRORS['room-full'], reclaimable: false });
        if (!name) return fire(EVENTS.joinError, { code: 'bad-name', message: JOIN_ERRORS['bad-name'], reclaimable: false });
        if (/^taken$/i.test(name) && !p.reclaim) return fire(EVENTS.joinError, { code: 'name-taken', message: JOIN_ERRORS['name-taken'], reclaimable: true });
        if (/^boss$/i.test(name)) return fire(EVENTS.joinError, { code: 'name-taken', message: JOIN_ERRORS['name-taken'], reclaimable: false });
        W.room = room;
        if (!W.seats.length) seatBots();
        if (room === 'LIVE' && !W.running) { W.running = true; W.phase = 'aim'; W.active = 0; W.order = [0, 1]; }
        return joinOk(name, p.preset, { reclaimed: Boolean(p.reclaim) });
      }
      case EVENTS.reclaim: {
        if (!W.token || p.token !== W.token) {
          if (p.name && W.seats.find((s) => s.key === profileKey(p.name) && !s.connected)) return joinOk(cleanName(p.name), null, { reclaimed: true });
          return fire(EVENTS.joinError, { code: 'room-missing', message: JOIN_ERRORS['room-missing'], reclaimable: false });
        }
        return joinOk(W.me.name, null, { reclaimed: true });
      }
      case EVENTS.ready: {
        const me = W.seats.find((s) => s.seat === ME); if (!me) return;
        if (p.ready !== undefined) me.ready = Boolean(p.ready);
        if (p.preset && (W.profile.owned.presets.includes(p.preset))) me.preset = p.preset;
        if (p.input) me.input = p.input;
        pushRoster();
        if (me.ready && W.phase === 'lobby' && W.auto) later(1500, startMatch);
        if (me.ready && W.phase === 'review' && W.auto) later(2500, () => { W.phase = 'lobby'; W.running = false; pushState(); pushRoster(); later(1200, startMatch); });
        return;
      }
      case EVENTS.leave: {
        W.seats = W.seats.filter((s) => s.seat !== ME); W.token = null; W.profile = null; pushRoster(); return;
      }
      case EVENTS.profile: return fire(EVENTS.profile, { profile: W.profile, unlocked: [] });
      case EVENTS.input: return onInput(p);
      default: return undefined;
    }
  }

  function ack(seq, ok = true, reason) { fire(EVENTS.ack, { seat: ME, seq, ok, ...(reason ? { reason } : {}), ...(ok ? { shotId: `s${seq}` } : {}) }); }

  function onInput(m) {
    switch (m.kind) {
      case 'aim': W.aim = Math.max(-1.2, Math.min(1.2, W.aim + Number(m.delta || 0))); ack(m.seq); pushYou(); break;
      case 'club': ack(m.seq); W.club = m.club; later(250, () => pushYou()); break;
      case 'practice': ack(m.seq); W.practice = Boolean(m.on); pushYou(); pushState(); break;
      case 'overview': case 'grid': case 'mode': case 'arm': case 'cancel': case 'pose': ack(m.seq); break;
      case 'emote': ack(m.seq); fire(EVENTS.event, { id: `e${m.seq}`, type: 'emote', text: `${W.me?.name || 'You'} sent a sticker`, seat: ME }); break;
      case 'swing': {
        if (W.active !== ME || W.phase !== 'aim') { ack(m.seq, false, 'not-your-turn'); break; }
        if (Number.isInteger(m.turn) && m.turn !== W.turn) { ack(m.seq, false, 'stale-turn'); break; }
        ack(m.seq, true);
        if (W.practice) { later(600, () => pushYou({ result: { text: `Practice: ${Math.round(m.power * 100)}% power, ${Math.abs(m.accuracy) < 0.1 ? 'on line' : m.accuracy > 0 ? 'right' : 'left'}`, strokes: W.strokes[ME] || 0 } })); break; }
        W.phase = 'committed'; pushState(); pushYou();
        later(500, () => { W.phase = 'moving'; pushState(); });
        later(2600, () => {
          W.strokes[ME] = (W.strokes[ME] || 0) + 1;
          const holed = W.strokes[ME] >= 2;
          const text = holed ? (W.strokes[ME] <= HOLES[W.holeIndex].par - 1 ? 'Birdie! Filed under excellent.' : 'In the cup. Par for the course.') : `Nice ${Math.round(m.power * 100)}% ${m.source} swing — on the desk, 14 ft from the cup.`;
          pushYou({ result: { text, strokes: W.strokes[ME] } });
          if (holed) W.done[ME] = true;
          nextTurn();
        });
        break;
      }
      default: break;
    }
  }

  function startMatch() {
    if (W.phase !== 'lobby') return;
    W.running = true; W.holeIndex = 0; W.turn = 0; W.strokes = {}; W.totals = {}; W.done = {};
    for (const s of W.seats) s.benched = false;
    pushRoster();
    W.phase = 'intro'; W.active = null; W.order = [0, ME, 1];
    pushState({ scene: { id: 'intro', line: { who: 'Facilities', text: 'Welcome to Reception Ramp. Mind the umbrella stand.' } } });
    later(1600, () => beginTurn(0));
  }

  function beginTurn(seat) {
    W.turn++;
    W.phase = 'aim'; W.active = seat;
    const remaining = W.seats.filter((s) => !s.benched && !W.done[s.seat]).map((s) => s.seat);
    const i = remaining.indexOf(seat);
    W.order = [...remaining.slice(i), ...remaining.slice(0, i)];
    W.practice = false; W.club = (W.strokes[ME] || 0) === 0 ? 'iron' : 'putter'; W.aim = 0;
    pushState(); pushYou();
    if (seat !== ME && W.auto) later(2600, () => botSwing(seat));
  }

  function botSwing(seat) {
    if (W.active !== seat || W.phase !== 'aim') return;
    W.phase = 'moving'; pushState();
    fire(EVENTS.event, { id: `b${Date.now()}`, type: 'callout', text: `${W.seats.find((s) => s.seat === seat)?.name} swings… ${Math.random() > 0.5 ? 'right down the hallway!' : 'off the filing cabinet!'}`, seat });
    later(1800, () => {
      W.strokes[seat] = (W.strokes[seat] || 0) + 1;
      if (W.strokes[seat] >= 2) W.done[seat] = true;
      nextTurn();
    });
  }

  function nextTurn() {
    const live = W.seats.filter((s) => !s.benched).map((s) => s.seat);
    const left = live.filter((s) => !W.done[s]);
    if (!left.length) return holeOver();
    const after = W.order.slice(1).find((s) => !W.done[s]);
    beginTurn(after ?? left[0]);
  }

  function holeOver() {
    W.phase = 'holeResult'; W.active = null; W.order = [];
    for (const s of W.seats) W.totals[s.seat] = (W.totals[s.seat] || 0) + (W.strokes[s.seat] || 0);
    pushState(); pushYou();
    later(2200, () => {
      if (W.holeIndex + 1 < HOLES.length) {
        W.holeIndex++; W.strokes = {}; W.done = {};
        W.phase = 'transition'; pushState();
        later(1200, () => beginTurn(0));
      } else review();
    });
  }

  function review() {
    W.phase = 'review'; W.running = false; W.active = null;
    const par = HOLES.reduce((a, h) => a + h.par, 0);
    const live = W.seats.filter((s) => !s.benched);
    const sorted = [...live].sort((a, b) => (W.totals[a.seat] || 0) - (W.totals[b.seat] || 0));
    const totals = sorted.map((s) => {
      const t = W.totals[s.seat] || 0;
      const place = 1 + sorted.filter((o) => (W.totals[o.seat] || 0) < t).length;
      const tied = sorted.filter((o) => (W.totals[o.seat] || 0) === t).length > 1;
      return { seat: s.seat, total: t, relative: t - par, place, tied, dnf: false };
    });
    if (totals.length > 2) { totals[totals.length - 1].dnf = true; }
    const rows = live.map((s) => ({ seat: s.seat, holes: HOLES.map((h) => ({ strokes: 2, penalties: s.seat === 1 ? 1 : 0, par: h.par, pickedUp: false })) }));
    for (const s of W.seats) s.ready = s.seat !== ME;
    pushRoster();
    pushState({ review: { totals, rows } });
    later(1400, () => grantUnlock());
  }

  function grantUnlock() {
    if (!W.profile) return;
    W.profile.stats.roundsCompleted.total += 1;
    W.profile.stats.roundsCompleted[3] += 1;
    W.profile.achievements['paper-tiger'] = { unlockedAt: Date.now() };
    if (!W.profile.owned.presets.includes('paper-tiger')) W.profile.owned.presets.push('paper-tiger');
    W.profile.history.unshift({ matchId: 'mock-1', at: Date.now(), length: 3, total: W.totals[ME] || 0, relative: (W.totals[ME] || 0) - 7, place: 1, tied: true, dnf: false, holes: [], holeInOnes: 0, elevatorFinish: false, perks: [] });
    W.profile.promotions = promotionView(W.profile); W.profile.upNext = upNext(W.profile);
    fire(EVENTS.profile, { profile: W.profile, unlocked: ['paper-tiger'] });
  }

  /* ── synthetic motion (so the motion path can be exercised on a desktop) ── */
  let sensorTimer = 0;
  let swingQueue = [];
  function startSensors() {
    if (sensorTimer) return;
    let t = 0;
    sensorTimer = setInterval(() => {
      t += 1000 / 60;
      const r = swingQueue.length ? swingQueue.shift() : { alpha: (Math.random() - 0.5) * 0.6, beta: (Math.random() - 0.5) * 0.6, gamma: (Math.random() - 0.5) * 0.6 };
      try {
        window.dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: r, accelerationIncludingGravity: { x: 0, y: 9.81, z: 0.3 }, acceleration: { x: 0, y: 0, z: 0 }, interval: 16 }));
      } catch { /* very old browser */ }
    }, 1000 / 60);
  }
  /** Queue one synthetic swing (peak degrees) while holding the main control. */
  function motionSwing(peak = 110, { padName = 'turnPad' } = {}) {
    startSensors();
    const app = getApp();
    const pad = app[padName];
    const hz = 60, out = [];
    const seg = (deg, T) => { const n = Math.round(T * hz); for (let i = 0; i < n; i++) out.push({ alpha: deg * (Math.PI / (2 * T)) * Math.sin(Math.PI * (i + 0.5) / n), beta: 0, gamma: deg > 0 ? 0 : 3 }); };
    for (let i = 0; i < 12; i++) out.push({ alpha: 0, beta: 0, gamma: 0 });
    seg(peak, 0.6); for (let i = 0; i < 5; i++) out.push({ alpha: 0, beta: 0, gamma: 0 });
    seg(-peak * 1.5, 0.5);
    if (!pad.start(performance.now())) return false;
    swingQueue = out;
    setTimeout(() => { if (pad.active) pad.strike(performance.now()); }, (out.length / hz) * 1000 + 250);
    return true;
  }

  /* ── dev panel ───────────────────────────────────────────────────────── */
  function panel() {
    const wrap = document.createElement('div');
    wrap.className = 'mock-panel';
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.textContent = 'MOCK ▾'; toggle.setAttribute('aria-expanded', 'false');
    const menu = document.createElement('div'); menu.className = 'mock-menu'; menu.hidden = true;
    toggle.onclick = () => { menu.hidden = !menu.hidden; toggle.setAttribute('aria-expanded', String(!menu.hidden)); };
    const add = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; menu.append(b); };
    add('Fake motion sensors on', startSensors);
    add('Motion swing (full)', () => motionSwing(130));
    add('Motion swing (putt 10°)', () => motionSwing(10));
    add('Practice-pad motion swing', () => motionSwing(90, { padName: 'practicePad' }));
    add('Drop connection', goOffline);
    add('Start match now', () => { W.phase = 'lobby'; startMatch(); });
    add('Jump: my turn', () => { if (W.phase === 'lobby') { W.running = true; } beginTurn(ME); });
    add('Jump: someone else plays', () => beginTurn(0));
    add('Jump: ball in play (mine)', () => { W.active = ME; W.phase = 'moving'; pushState(); pushYou(); });
    add('Jump: review', () => { W.totals = { 0: 7, 1: 9, [ME]: 7 }; review(); });
    add('Grant a Promotion', grantUnlock);
    add('Reject next swing (stale)', () => { W.turn += 100; });
    add('Toggle auto-play bots', () => { W.auto = !W.auto; });
    wrap.append(toggle, menu);
    document.body.append(wrap);
  }

  window.__golfMock = { W, goOffline, startMatch, beginTurn, botSwing, review, grantUnlock, motionSwing, startSensors, pushState, pushYou, ME, clearAll };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', panel); else panel();
  later(300, goOnline);
  return sock;
}
