/**
 * Paper League Golf — match and turn rules (1–8 golfers).
 *
 * Pure state + guarded transitions. Nothing here knows about Three, sockets or
 * the DOM; the display calls these functions and renders whatever they say.
 *
 *   intro → aim → committed → moving → (aim … ) → holeResult → [cutscene] → intro … → matchOver
 *
 * Scoring is stored, never summed into a combined counter:
 *   shotsTaken     += 1 exactly once per real impact
 *   penaltyStrokes += 1 exactly once per assessed penalty
 *   holeTotal       = shotsTaken + penaltyStrokes
 *
 * Turn order: each hole rotates the roster so the opener moves along, then
 * strokes go round-robin in that order, skipping anyone who has finished.
 * An optional timer passes an unplayed turn. A golfer the host marks DNF keeps their score so far, takes
 * no more turns and is left out of the final placing.
 *
 * Every side effect is keyed (impact:<shotId>, resolve:<shotId>, hole:<i>,
 * advance:<i>, scene:<i>, dnf:<p>) so a duplicated callback, key repeat or
 * network echo can never apply it twice.
 */

import { randomToken } from './golf-protocol.js';

export const PHASES = ['intro', 'aim', 'timeout', 'committed', 'moving', 'holeResult', 'cutscene', 'transition', 'matchOver'];
export const PICKUP_OVER_PAR = 6;

export function createMatch({ holes, players = 2, matchId = null, pickupOver = null, timerSeconds = 0 } = {}) {
  if (!Array.isArray(holes) || holes.length === 0) throw new Error('a match needs holes');
  const n = Math.max(1, Math.min(8, Math.floor(players)));
  const id = matchId || `m${randomToken()}`;
  return {
    matchId: id,
    holes: holes.map((h) => ({ id: h.id, name: h.name, par: h.par, cutscene: h.cutscene || null })),
    playerCount: n,
    pickupOver,
    timerSeconds,
    timeouts: Array(n).fill(0),
    holeIndex: 0,
    phase: 'intro',
    activePlayer: 0,
    order: [],
    turn: 0,
    shotSeq: 0,
    pending: null,
    lastResolved: null,
    dnf: Array(n).fill(false),
    scores: Array.from({ length: n }, () => holes.map(() => ({ shotsTaken: 0, penaltyStrokes: 0, done: false, played: false, pickedUp: false }))),
    applied: new Set(),
    log: [],
    sceneState: holes.map(() => 'none'),
    result: null,
  };
}

function once(m, key) {
  if (m.applied.has(key)) return false;
  m.applied.add(key);
  return true;
}

function cell(m, player, hole = m.holeIndex) {
  return m.scores[player][hole];
}

export function holeTotal(c) {
  return c.shotsTaken + c.penaltyStrokes;
}

/** The player who opens hole i: the opener rotates through the roster. */
export function starterFor(holeIndex, players = 2) {
  return holeIndex % Math.max(1, players);
}

/** The pickup cap for a hole: par + pickupOver strokes, penalties included. */
export function pickupCap(m, holeIndex = m.holeIndex) {
  return m.pickupOver == null ? null : m.holes[holeIndex].par + m.pickupOver;
}

function finished(m, p) {
  return cell(m, p).done || m.dnf[p];
}

/** The rotated roster order for a hole. */
export function holeOrder(m, holeIndex = m.holeIndex) {
  const n = m.playerCount;
  const s = starterFor(holeIndex, n);
  return Array.from({ length: n }, (_, k) => (s + k) % n);
}

/** Who plays after `player` this hole (round-robin, skipping finished and DNF). */
function nextAfter(m, player) {
  const order = holeOrder(m);
  const i = order.indexOf(player);
  for (let k = 1; k <= order.length; k += 1) {
    const p = order[(i + k) % order.length];
    if (!finished(m, p)) return p;
  }
  return null;
}

/** Remaining order this hole, active player first (for the HUD and phones). */
export function remainingOrder(m) {
  if (m.phase === 'holeResult' || m.phase === 'matchOver') return [];
  const out = [];
  let p = finished(m, m.activePlayer) ? nextAfter(m, m.activePlayer) : m.activePlayer;
  const seen = new Set();
  while (p !== null && !seen.has(p)) { out.push(p); seen.add(p); p = nextAfter(m, p); }
  return out;
}

export function beginHole(m, holeIndex = m.holeIndex) {
  if (holeIndex !== m.holeIndex) return { ok: false, reason: 'stale-hole' };
  if (!once(m, `begin:${holeIndex}`)) return { ok: false, reason: 'duplicate' };
  for (let p = 0; p < m.playerCount; p += 1) {
    const c = cell(m, p);
    c.played = !m.dnf[p];
  }
  const order = holeOrder(m);
  const first = order.find((p) => !m.dnf[p]);
  m.turn += 1;
  if (first === undefined) { m.phase = 'holeResult'; return { ok: true, active: null, empty: true }; }
  m.phase = 'aim';
  m.activePlayer = first;
  m.log.push({ t: 'hole', hole: holeIndex, starter: first });
  return { ok: true, active: m.activePlayer };
}

export function canShoot(m, player) {
  return m.phase === 'aim' && player === m.activePlayer && !finished(m, player);
}

/**
 * Freeze an immutable shot spec at the moment of forward commitment. Practice
 * swings never reach here (they never touch match state).
 */
export function commitShot(m, { player, aim, club, power, accuracy, holeIndex = m.holeIndex, turn = m.turn }) {
  if (holeIndex !== m.holeIndex) return { ok: false, reason: 'stale-hole' };
  if (turn !== m.turn) return { ok: false, reason: 'stale-turn' };
  if (!canShoot(m, player)) return { ok: false, reason: m.phase !== 'aim' ? `phase-${m.phase}` : 'not-your-turn' };
  const p = Number(power), a = Number(accuracy), y = Number(aim);
  if (!Number.isFinite(p) || p < 0 || p > 1.12) return { ok: false, reason: 'bad-power' };
  if (!Number.isFinite(a) || a < -1 || a > 1) return { ok: false, reason: 'bad-accuracy' };
  if (!Number.isFinite(y)) return { ok: false, reason: 'bad-aim' };
  m.shotSeq += 1;
  const spec = Object.freeze({
    matchId: m.matchId,
    holeIndex: m.holeIndex,
    player,
    turn: m.turn,
    shotId: `${m.matchId}:${m.holeIndex}:${m.shotSeq}`,
    aim: y,
    club: String(club),
    power: p,
    accuracy: a,
    practice: false,
  });
  m.pending = spec;
  m.phase = 'committed';
  return { ok: true, spec };
}

/** The animated club reached the ball: count the stroke once. */
export function impact(m, shotId) {
  if (!m.pending || m.pending.shotId !== shotId) return { ok: false, reason: 'no-such-shot' };
  if (!once(m, `impact:${shotId}`)) return { ok: false, reason: 'duplicate' };
  cell(m, m.pending.player).shotsTaken += 1;
  m.timeouts[m.pending.player] = 0;
  m.phase = 'moving';
  m.log.push({ t: 'impact', shotId, player: m.pending.player });
  return { ok: true };
}

function afterTurn(m, player, replay) {
  const unfinished = holeOrder(m).filter((p) => !finished(m, p));
  if (unfinished.length === 0) {
    m.phase = 'holeResult';
    return { holeComplete: true, next: null };
  }
  if (!replay || finished(m, player)) m.activePlayer = nextAfter(m, player) ?? unfinished[0];
  m.turn += 1;
  m.phase = 'aim';
  return { holeComplete: false, next: m.activePlayer };
}

/**
 * The ball finished: holed, at rest, a penalty (hazard / out of bounds) or a
 * confirmed simulation fault (replayed, never punished). Applies the pickup
 * cap, then selects the next turn.
 */
export function resolveShot(m, shotId, outcome) {
  if (!m.pending || m.pending.shotId !== shotId) return { ok: false, reason: 'no-such-shot' };
  if (!m.applied.has(`impact:${shotId}`)) return { ok: false, reason: 'no-impact' };
  if (!once(m, `resolve:${shotId}`)) return { ok: false, reason: 'duplicate' };
  const player = m.pending.player;
  const c = cell(m, player);
  const type = outcome?.type;
  let replay = false;
  if (type === 'holed') c.done = true;
  else if (type === 'hazard' || type === 'oob') c.penaltyStrokes += 1;
  else if (type === 'fault') {
    // Keep the recorded impact, restore the lie and assess no penalty.
    replay = true;
  }
  let pickedUp = false;
  const cap = pickupCap(m);
  if (!c.done && cap !== null && holeTotal(c) >= cap) {
    c.done = true;
    c.pickedUp = true;
    pickedUp = true;
  }
  m.lastResolved = { shotId, player, type, pickedUp };
  m.log.push({ t: 'resolve', shotId, player, type, pickedUp });
  m.pending = null;
  const next = afterTurn(m, player, replay);
  return { ok: true, ...next, replay, pickedUp };
}

/** Expire the address timer once for this turn, without recording a stroke. */
export function expireTurn(m, turn) {
  if (!m.timerSeconds || !canShoot(m, m.activePlayer) || m.turn !== turn) return { ok: false };
  const player = m.activePlayer;
  m.timeouts[player] += 1;
  m.log.push({ t: 'timeout', player, turn });
  if (m.timeouts[player] >= 2) {
    m.phase = 'timeout';
    return { ok: true, needsDecision: true };
  }
  return { ok: true, ...afterTurn(m, player, false) };
}

export function resumeTimedTurn(m, turn) {
  if (m.phase !== 'timeout' || m.turn !== turn) return { ok: false };
  m.timeouts[m.activePlayer] = 0;
  return { ok: true, ...afterTurn(m, m.activePlayer, true) };
}

/**
 * The host marks a departed player DNF. Their score so far stays; they take no
 * more turns and are left out of the final placing. If it was their turn (and
 * no shot is in flight), play moves on.
 */
export function markDnf(m, player) {
  if (player < 0 || player >= m.playerCount) return { ok: false, reason: 'no-such-player' };
  if (!once(m, `dnf:${player}`)) return { ok: false, reason: 'duplicate' };
  m.dnf[player] = true;
  m.log.push({ t: 'dnf', player, hole: m.holeIndex });
  if (['aim', 'timeout'].includes(m.phase) && m.activePlayer === player) {
    const next = afterTurn(m, player, false);
    return { ok: true, ...next };
  }
  if (m.phase === 'aim' && holeOrder(m).every((p) => finished(m, p))) m.phase = 'holeResult';
  return { ok: true, holeComplete: m.phase === 'holeResult', next: m.activePlayer };
}

/** Record the finished hole once; says whether a shared scene must play next. */
export function completeHole(m, holeIndex = m.holeIndex) {
  if (holeIndex !== m.holeIndex || m.phase !== 'holeResult') return { ok: false, reason: 'not-complete' };
  if (!once(m, `hole:${holeIndex}`)) return { ok: false, reason: 'duplicate' };
  const totals = m.scores.map((row) => holeTotal(row[holeIndex]));
  m.log.push({ t: 'holeDone', hole: holeIndex, totals });
  const scene = m.holes[holeIndex].cutscene;
  if (scene && m.sceneState[holeIndex] === 'none') m.sceneState[holeIndex] = 'pending';
  return { ok: true, totals, scene: scene && m.sceneState[holeIndex] === 'pending' ? scene : null };
}

export function startScene(m, holeIndex = m.holeIndex) {
  if (holeIndex !== m.holeIndex || m.sceneState[holeIndex] !== 'pending') return { ok: false, reason: 'no-scene' };
  if (!once(m, `scene:${holeIndex}:start`)) return { ok: false, reason: 'duplicate' };
  m.sceneState[holeIndex] = 'playing';
  m.phase = 'cutscene';
  return { ok: true };
}

/** Both the natural end and Skip call this; only the first one counts. */
export function endScene(m, holeIndex = m.holeIndex, how = 'played') {
  if (holeIndex !== m.holeIndex || m.sceneState[holeIndex] !== 'playing') return { ok: false, reason: 'no-scene' };
  if (!once(m, `scene:${holeIndex}:end`)) return { ok: false, reason: 'duplicate' };
  m.sceneState[holeIndex] = how === 'skipped' ? 'skipped' : 'done';
  m.phase = 'holeResult';
  return { ok: true };
}

/** Move to the next hole exactly once (or end the match after the last). */
export function advanceHole(m, fromHole = m.holeIndex) {
  if (fromHole !== m.holeIndex) return { ok: false, reason: 'stale-hole' };
  if (m.phase !== 'holeResult') return { ok: false, reason: `phase-${m.phase}` };
  if (!m.applied.has(`hole:${fromHole}`)) return { ok: false, reason: 'unrecorded' };
  if (m.sceneState[fromHole] === 'pending' || m.sceneState[fromHole] === 'playing') return { ok: false, reason: 'scene-unfinished' };
  if (!once(m, `advance:${fromHole}`)) return { ok: false, reason: 'duplicate' };
  if (fromHole + 1 >= m.holes.length) {
    m.phase = 'matchOver';
    m.result = matchResult(m);
    return { ok: true, matchOver: true, result: m.result };
  }
  m.holeIndex = fromHole + 1;
  m.phase = 'intro';
  m.pending = null;
  return { ok: true, matchOver: false, holeIndex: m.holeIndex };
}

/** Totals derived only from the recorded per-hole cells. */
export function playerTotals(m, player) {
  let strokes = 0, par = 0, holesDone = 0, penalties = 0, pickups = 0;
  m.scores[player].forEach((c, i) => {
    if (c.done) {
      strokes += holeTotal(c); par += m.holes[i].par; holesDone += 1;
      penalties += c.penaltyStrokes; pickups += c.pickedUp ? 1 : 0;
    } else if (m.dnf[player] && c.played) {
      // Score to date on an unfinished hole is kept for the card.
      strokes += holeTotal(c);
    }
  });
  return { strokes, parPlayed: par, relative: strokes - par, holesDone, penalties, pickups, dnf: m.dnf[player] };
}

/** Standard competition ranking (1, 2, 2, 4); DNF players are unplaced. */
export function placeTotals(totals, dnf = []) {
  const live = totals.map((t, i) => ({ t, i })).filter(({ i }) => !dnf[i]);
  const places = totals.map(() => null);
  const tied = totals.map(() => false);
  for (const { t, i } of live) {
    places[i] = 1 + live.filter((o) => o.t < t).length;
    tied[i] = live.filter((o) => o.t === t).length > 1;
  }
  return { places, tied };
}

export function matchResult(m) {
  const totals = m.scores.map((_, p) => playerTotals(m, p));
  const complete = totals.every((t, p) => m.dnf[p] || t.holesDone === m.holes.length);
  const { places, tied } = placeTotals(totals.map((t) => t.strokes), m.dnf);
  const winners = places.map((pl, i) => (pl === 1 ? i : -1)).filter((i) => i >= 0);
  return {
    complete,
    totals: totals.map((t, i) => ({ ...t, place: places[i], tied: tied[i] })),
    par: m.holes.reduce((a, h) => a + h.par, 0),
    winner: winners.length === 1 ? winners[0] : null,
    draw: winners.length > 1,
  };
}

/** Pure helper for fixtures and the scorecard: rows of per-hole totals → result. */
export function resultFromRows(rows, pars) {
  const totals = rows.map((r) => r.reduce((a, b) => a + b, 0));
  const par = pars.reduce((a, b) => a + b, 0);
  const { places, tied } = placeTotals(totals);
  const winners = places.map((pl, i) => (pl === 1 ? i : -1)).filter((i) => i >= 0);
  return {
    totals,
    relative: totals.map((t) => t - par),
    par,
    places,
    tied,
    winner: winners.length === 1 ? winners[0] : null,
    draw: winners.length > 1,
  };
}

export function formatRelative(n) {
  if (n === 0) return 'E';
  return n > 0 ? `+${n}` : `${n}`;
}
