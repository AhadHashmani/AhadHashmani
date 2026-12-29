/**
 * Paper League Golf — Office Perks.
 *
 * At most one unresolved pickup at a time. On a designated eligible hole, a
 * seeded scheduler picks one active golfer's upcoming turn as the first
 * opportunity (spreading first chances across the party, never favouring the
 * same seat), and reveals a shootable stationery pickup at an authored anchor.
 * Once revealed it stays for every later eligible shot (including the first
 * golfer's next one) until claimed or the hole ends. A real shot's live ball
 * must strike it; the claim resolves once and its effect starts after that
 * shot settles. Everything is reproducible from the match seed.
 *
 * Only the collector receives a gameplay effect. Each collector has one
 * modifier until the hole ends or a later pickup replaces it.
 */

export const PERK_DEFS = [
  { id: 'double-overtime', name: 'Overtime', short: '2× Power', affects: 'The collector, for the rest of this hole', blurb: 'Your shots launch with up to double power.' },
  { id: 'paper-jam', name: 'Big Promotion', short: 'Big Ball', affects: 'The collector, from their next shot to the end of this hole', blurb: 'Your ball swells up like a jammed sheet.' },
  { id: 'everything-is-fine', name: 'Everything Is Fine', short: 'Everything Is Fine', affects: 'The collector, for the rest of this hole', blurb: 'Your shots bounce higher and leave a fire trail.' },
];

export const PERK_TRIGGER_RADIUS = 0.35;
export const BIG_BALL_RADIUS = 0.13;

/** mulberry32: tiny, fast, seedable. */
export function seededRandom(seed) {
  let a = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(text) {
  let h = 2166136261;
  for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function createPerks({ seed = 1, enabled = true, players = 2, spawnChance = 1 } = {}) {
  return {
    enabled: Boolean(enabled),
    rng: seededRandom(seed),
    seed,
    players,
    spawnChance,
    opportunities: Array(players).fill(0),
    lastFirst: null,
    plan: null,          // { hole, perkId, anchor, firstPlayer, revealed }
    pickup: null,        // { hole, perkId, anchorId, at, state: 'available'|'claimed'|'expired', claimedBy, claimShotId }
    effects: Array(players).fill(null),
    effectHole: null,
    claims: [],          // history: { hole, perkId, player, shotId }
    applied: new Set(),
  };
}

function firstOpportunity(ps, candidates) {
  const pool = candidates.length > 1 ? candidates.filter((player) => player !== ps.lastFirst) : candidates;
  const fewest = Math.min(...pool.map((player) => ps.opportunities[player]));
  const eligible = pool.filter((player) => ps.opportunities[player] === fewest);
  return eligible[Math.floor(ps.rng() * eligible.length)];
}

/**
 * Decide this hole's perk (if any). `active` = players still in the match (not DNF).
 * Returns the plan or null. Deterministic for a given seed and call sequence.
 */
export function planHole(ps, holeIndex, hole, active) {
  ps.plan = null;
  ps.pickup = null;
  ps.effects.fill(null);
  ps.effectHole = holeIndex;
  ps.rng = seededRandom(seedFrom(`${ps.seed}:hole:${holeIndex}`));
  if (!ps.enabled || !hole?.perkEligible || !hole.perkAnchors?.length || !active.length) return null;
  // Consume the same random numbers whether or not a perk spawns, so seeds replay cleanly.
  const roll = ps.rng();
  const perkRoll = ps.rng();
  const anchorRoll = ps.rng();
  if (roll > ps.spawnChance) return null;
  const perkId = PERK_DEFS[Math.floor(perkRoll * PERK_DEFS.length) % PERK_DEFS.length].id;
  const anchor = hole.perkAnchors[Math.floor(anchorRoll * hole.perkAnchors.length) % hole.perkAnchors.length];
  const firstPlayer = firstOpportunity(ps, active);
  ps.opportunities[firstPlayer] += 1;
  ps.lastFirst = firstPlayer;
  const alternatives = hole.perkAnchors.filter((a) => a.id !== anchor.id);
  const second = alternatives.length && ps.rng() < 0.30
    ? { anchor: alternatives[Math.floor(ps.rng() * alternatives.length)], perkId: PERK_DEFS[Math.floor(ps.rng() * PERK_DEFS.length)].id }
    : null;
  ps.plan = { hole: holeIndex, perkId, anchor, firstPlayer, revealed: false, second };
  return ps.plan;
}

/** A turn is starting: reveal the pickup at the first golfer's turn. */
export function onTurn(ps, holeIndex, player) {
  const plan = ps.plan;
  if (!plan || plan.hole !== holeIndex) return null;
  if (plan.revealed) {
    if (ps.pickup?.state !== 'spent' || !plan.second) return null;
    Object.assign(plan, plan.second, { second: null, firstPlayer: player });
  }
  if (player !== plan.firstPlayer) return null;
  plan.revealed = true;
  ps.pickup = { hole: holeIndex, perkId: plan.perkId, anchorId: plan.anchor.id, at: plan.anchor.at, state: 'available', claimedBy: null, claimShotId: null, firstPlayer: player };
  return ps.pickup;
}

/** The trigger the physics should test this shot (null when nothing is out). */
export function liveTrigger(ps) {
  const p = ps.pickup;
  return p && p.state === 'available' ? { id: `perk:${p.anchorId}`, c: p.at, r: PERK_TRIGGER_RADIUS } : null;
}

/**
 * The live ball of a real shot struck the pickup. Resolves once, whatever the
 * duplicate messages or swept crossings. Practice never calls this.
 */
export function claim(ps, { holeIndex, player, shotId, triggerId }) {
  const p = ps.pickup;
  if (!p || p.state !== 'available' || p.hole !== holeIndex) return { ok: false, reason: 'nothing-available' };
  if (triggerId !== `perk:${p.anchorId}`) return { ok: false, reason: 'wrong-trigger' };
  const key = `claim:${holeIndex}:${p.anchorId}`;
  if (ps.applied.has(key)) return { ok: false, reason: 'duplicate' };
  ps.applied.add(key);
  p.state = 'claimed';
  p.claimedBy = player;
  p.claimShotId = shotId;
  ps.claims.push({ hole: holeIndex, perkId: p.perkId, player, shotId });
  return { ok: true, perk: PERK_DEFS.find((d) => d.id === p.perkId), player };
}

/**
 * The claiming shot has settled: start the effect (the collecting shot itself
 * kept its original launch). Returns what changed, once.
 */
export function onShotSettled(ps, { holeIndex, shotId, holeComplete = false, playerDone = false }) {
  const p = ps.pickup;
  if (!p || p.state !== 'claimed' || p.claimShotId !== shotId || p.hole !== holeIndex) return null;
  const key = `effect:${holeIndex}:${p.anchorId}`;
  if (ps.applied.has(key)) return null;
  ps.applied.add(key);
  p.state = 'spent';
  if (!holeComplete && !playerDone) ps.effects[p.claimedBy] = p.perkId;
  return { perkId: p.perkId, player: p.claimedBy, effect: holeComplete || playerDone ? 'none' : p.perkId };
}

export function shotModifiers(ps, holeIndex, player) {
  const id = ps.effectHole === holeIndex ? ps.effects[player] : null;
  return {
    powerMult: id === 'double-overtime' ? 2 : 1,
    radius: id === 'paper-jam' ? BIG_BALL_RADIUS : null,
    big: id === 'paper-jam',
    fire: id === 'everything-is-fine',
    bounce: id === 'everything-is-fine' ? 1.45 : 1,
  };
}

export const previewModifiers = shotModifiers;

/** Hole over: expire anything unclaimed and clear every effect. */
export function endHole(ps, holeIndex) {
  if (ps.pickup && ps.pickup.hole === holeIndex && ps.pickup.state === 'available') ps.pickup.state = 'expired';
  const expired = ps.pickup?.state === 'expired';
  ps.effects.fill(null);
  ps.effectHole = null;
  ps.plan = null;
  return { expired };
}

/** Show a live pickup first, then each active effect and its owner. */
export function perkStatus(ps, holeIndex, names = []) {
  const p = ps.pickup;
  if (p && p.hole === holeIndex && p.state === 'available') {
    const def = PERK_DEFS.find((d) => d.id === p.perkId);
    return { id: p.perkId, name: def.name, state: 'available', first: p.firstPlayer, affects: def.affects, text: `Office Perk up for grabs: hit the ${def.short} pickup` };
  }
  if (ps.effectHole !== holeIndex) return null;
  const owners = ps.effects.flatMap((id, player) => id ? [{ id, player, def: PERK_DEFS.find((def) => def.id === id) }] : []);
  if (!owners.length) return null;
  const { id, player, def } = owners[0];
  return { id, name: def.name, state: 'active', owner: player, affects: def.affects,
    text: owners.map(({ player, def }) => `${names[player] || `P${player + 1}`}: ${def.name}`).join(' · ') };
}

export function savePerks(ps) {
  const { seed, opportunities, lastFirst, plan, pickup, effects, effectHole, claims, applied } = ps;
  return { seed, opportunities, lastFirst, plan, pickup, effects, effectHole, claims, applied: [...applied] };
}

export function restorePerks(ps, saved) {
  if (!saved) return;
  const { opportunities, lastFirst, plan, pickup, effects, effectHole, claims, applied } = saved;
  Object.assign(ps, {
    opportunities: opportunities || ps.opportunities, lastFirst: lastFirst ?? null,
    plan: plan || null, pickup: pickup || null, effects: effects || ps.effects, effectHole: effectHole ?? null,
    claims: claims || [], applied: new Set(applied || []),
  });
}
