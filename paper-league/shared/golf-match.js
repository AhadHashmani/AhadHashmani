/**
 * Paper League Golf — match and turn rules.
 *
 * Pure state + guarded transitions. Nothing here knows about Three, sockets or
 * the DOM; the screen calls these functions and renders whatever they say.
 *
 *   intro → aim → committed → moving → (aim … ) → holeResult → [cutscene] → intro … → matchOver
 *
 * Scoring is stored, never summed into a combined counter:
 *   shotsTaken     += 1 exactly once per real impact
 *   penaltyStrokes += 1 exactly once per assessed penalty
 *   holeTotal       = shotsTaken + penaltyStrokes
 *
 * Every side effect is keyed (impact:<shotId>, resolve:<shotId>, hole:<i>,
 * advance:<i>, scene:<i>) so a duplicated callback, key repeat or network
 * echo can never apply it twice.
 */

export const PHASES = ['intro', 'aim', 'committed', 'moving', 'holeResult', 'cutscene', 'transition', 'matchOver'];

let matchCounter = 0;

export function createMatch({ holes, players = 2, matchId = null } = {}) {
  if (!Array.isArray(holes) || holes.length === 0) throw new Error('a match needs holes');
  matchCounter += 1;
  const id = matchId || `m${Date.now().toString(36)}${matchCounter}`;
  return {
    matchId: id,
    holes: holes.map((h) => ({ id: h.id, name: h.name, par: h.par, cutscene: h.cutscene || null })),
    playerCount: players,
    holeIndex: 0,
    phase: 'intro',
    activePlayer: 0,
    turn: 0,
    shotSeq: 0,
    pending: null,
    lastResolved: null,
    scores: Array.from({ length: players }, () => holes.map(() => ({ shotsTaken: 0, penaltyStrokes: 0, done: false, played: false }))),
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

/** Player who opens hole i: P1 opens hole 1, then the opener alternates. */
export function starterFor(holeIndex, players = 2) {
  return holeIndex % players;
}

export function beginHole(m, holeIndex = m.holeIndex) {
  if (holeIndex !== m.holeIndex) return { ok: false, reason: 'stale-hole' };
  if (!once(m, `begin:${holeIndex}`)) return { ok: false, reason: 'duplicate' };
  m.phase = 'aim';
  m.activePlayer = starterFor(holeIndex, m.playerCount);
  m.turn += 1;
  for (let p = 0; p < m.playerCount; p += 1) cell(m, p).played = true;
  m.log.push({ t: 'hole', hole: holeIndex, starter: m.activePlayer });
  return { ok: true, active: m.activePlayer };
}

export function canShoot(m, player) {
  return m.phase === 'aim' && player === m.activePlayer && !cell(m, player).done;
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
  m.phase = 'moving';
  m.log.push({ t: 'impact', shotId, player: m.pending.player });
  return { ok: true };
}

/**
 * The ball finished: holed, at rest, a penalty (hazard / out of bounds) or a
 * confirmed simulation fault (replayed, never punished). Selects the next turn.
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
    // Not the player's fault: the stroke is voided and the same player replays from the same lie.
    c.shotsTaken -= 1;
    replay = true;
  }
  m.lastResolved = { shotId, player, type };
  m.log.push({ t: 'resolve', shotId, player, type });
  m.pending = null;

  const unfinished = [];
  for (let p = 0; p < m.playerCount; p += 1) if (!cell(m, p).done) unfinished.push(p);
  if (unfinished.length === 0) {
    m.phase = 'holeResult';
    return { ok: true, holeComplete: true, next: null };
  }
  if (!replay) {
    // Strict alternation between unfinished players.
    let next = player;
    for (let k = 1; k <= m.playerCount; k += 1) {
      const cand = (player + k) % m.playerCount;
      if (!cell(m, cand).done) { next = cand; break; }
    }
    m.activePlayer = next;
  }
  m.turn += 1;
  m.phase = 'aim';
  return { ok: true, holeComplete: false, next: m.activePlayer, replay };
}

/** Record the finished hole once; says whether a shared scene must play next. */
export function completeHole(m, holeIndex = m.holeIndex) {
  if (holeIndex !== m.holeIndex || m.phase !== 'holeResult') return { ok: false, reason: 'not-complete' };
  if (!once(m, `hole:${holeIndex}`)) return { ok: false, reason: 'duplicate' };
  const totals = m.scores.map((row) => holeTotal(row[holeIndex]));
  m.log.push({ t: 'holeDone', hole: holeIndex, totals });
  const scene = m.holes[holeIndex].cutscene;
  if (scene && m.sceneState[holeIndex] === 'none') {
    m.sceneState[holeIndex] = 'pending';
  }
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

/** Move to the next hole exactly once (or end the match after the ninth). */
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
  let strokes = 0, par = 0, holesDone = 0;
  m.scores[player].forEach((c, i) => {
    if (c.done) { strokes += holeTotal(c); par += m.holes[i].par; holesDone += 1; }
  });
  return { strokes, parPlayed: par, relative: strokes - par, holesDone };
}

export function matchResult(m) {
  const totals = m.scores.map((_, p) => playerTotals(m, p));
  const complete = totals.every((t) => t.holesDone === m.holes.length);
  const best = Math.min(...totals.map((t) => t.strokes));
  const leaders = totals.map((t, p) => (t.strokes === best ? p : -1)).filter((p) => p >= 0);
  return {
    complete,
    totals,
    par: m.holes.reduce((a, h) => a + h.par, 0),
    winner: leaders.length === 1 ? leaders[0] : null,
    draw: leaders.length > 1,
  };
}

/** Pure helper for fixtures and the scorecard: rows of per-hole totals → result. */
export function resultFromRows(rows, pars) {
  const totals = rows.map((r) => r.reduce((a, b) => a + b, 0));
  const par = pars.reduce((a, b) => a + b, 0);
  const best = Math.min(...totals);
  const leaders = totals.map((t, i) => (t === best ? i : -1)).filter((i) => i >= 0);
  return {
    totals,
    relative: totals.map((t) => t - par),
    par,
    winner: leaders.length === 1 ? leaders[0] : null,
    draw: leaders.length > 1,
  };
}

export function formatRelative(n) {
  if (n === 0) return 'E';
  return n > 0 ? `+${n}` : `${n}`;
}
