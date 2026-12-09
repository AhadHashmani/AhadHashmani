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
 * Effects (all reset at hole change):
 *   double-overtime     2× launch power for every remaining shot by everyone on this hole
 *   paper-jam           the collector's ball grows from their next valid shot to the end of the hole
 *   everything-is-fine  a short cutaway gag and cosmetic flames; no gameplay change
 */

export const PERK_DEFS = [
  { id: 'double-overtime', name: 'Double Overtime', short: '2× Power', affects: 'Everyone, for the rest of this hole', blurb: 'All shots launch with twice the power.' },
  { id: 'paper-jam', name: 'Paper Jam', short: 'Big Ball', affects: 'The collector, from their next shot to the end of this hole', blurb: 'Your ball swells up like a jammed sheet.' },
  { id: 'everything-is-fine', name: 'Everything Is Fine', short: 'Everything Is Fine', affects: 'Nobody — it is purely decorative', blurb: 'The office is on fire. It is fine.' },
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

export function createPerks({ seed = 1, enabled = true, players = 2, spawnChance = 0.75 } = {}) {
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
    effects: { hole: null, powerMult: 1, bigBall: new Set(), pendingBig: new Set(), fire: false },
    claims: [],          // history: { hole, perkId, player, shotId }
    applied: new Set(),
  };
}

function weightedPick(ps, candidates) {
  // Fewer prior first-chances → more weight; the previous first golfer is avoided when possible.
  const pool = candidates.length > 1 ? candidates.filter((p) => p !== ps.lastFirst) : candidates;
  const weights = pool.map((p) => 1 / (1 + ps.opportunities[p] * 2));
  const total = weights.reduce((a, b) => a + b, 0);
  let x = ps.rng() * total;
  for (let i = 0; i < pool.length; i += 1) { x -= weights[i]; if (x <= 0) return pool[i]; }
  return pool[pool.length - 1];
}

/**
 * Decide this hole's perk (if any). `active` = players still in the match (not DNF).
 * Returns the plan or null. Deterministic for a given seed and call sequence.
 */
export function planHole(ps, holeIndex, hole, active) {
  ps.plan = null;
  ps.pickup = null;
  ps.effects = { hole: holeIndex, powerMult: 1, bigBall: new Set(), pendingBig: new Set(), fire: false };
  if (!ps.enabled || !hole?.perkEligible || !hole.perkAnchors?.length || !active.length) return null;
  // Consume the same random numbers whether or not a perk spawns, so seeds replay cleanly.
  const roll = ps.rng();
  const perkRoll = ps.rng();
  const anchorRoll = ps.rng();
  if (roll > ps.spawnChance) return null;
  const perkId = PERK_DEFS[Math.floor(perkRoll * PERK_DEFS.length) % PERK_DEFS.length].id;
  const anchor = hole.perkAnchors[Math.floor(anchorRoll * hole.perkAnchors.length) % hole.perkAnchors.length];
  const firstPlayer = weightedPick(ps, active);
  ps.opportunities[firstPlayer] += 1;
  ps.lastFirst = firstPlayer;
  ps.plan = { hole: holeIndex, perkId, anchor, firstPlayer, revealed: false };
  return ps.plan;
}

/** A turn is starting: reveal the pickup at the first golfer's turn. */
export function onTurn(ps, holeIndex, player) {
  const plan = ps.plan;
  if (!plan || plan.hole !== holeIndex || plan.revealed || player !== plan.firstPlayer) return null;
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
export function onShotSettled(ps, { holeIndex, shotId, holeComplete = false }) {
  const p = ps.pickup;
  if (!p || p.state !== 'claimed' || p.claimShotId !== shotId || p.hole !== holeIndex) return null;
  const key = `effect:${holeIndex}:${p.anchorId}`;
  if (ps.applied.has(key)) return null;
  ps.applied.add(key);
  p.state = 'spent';
  if (holeComplete) return { perkId: p.perkId, player: p.claimedBy, effect: 'none', reason: 'hole-complete' };
  if (p.perkId === 'double-overtime') ps.effects.powerMult = 2;
  else if (p.perkId === 'paper-jam') ps.effects.pendingBig.add(p.claimedBy);
  else if (p.perkId === 'everything-is-fine') ps.effects.fire = true;
  return { perkId: p.perkId, player: p.claimedBy, effect: p.perkId };
}

/** Shot-time modifiers for a golfer's next real shot (Paper Jam starts here). */
export function shotModifiers(ps, holeIndex, player) {
  const e = ps.effects;
  if (e.hole !== holeIndex) return { powerMult: 1, radius: null };
  if (e.pendingBig.has(player)) { e.pendingBig.delete(player); e.bigBall.add(player); }
  return { powerMult: e.powerMult, radius: e.bigBall.has(player) ? BIG_BALL_RADIUS : null };
}

/** Peek without consuming (HUD / preview). */
export function previewModifiers(ps, holeIndex, player) {
  const e = ps.effects;
  if (e.hole !== holeIndex) return { powerMult: 1, radius: null, big: false };
  const big = e.bigBall.has(player) || e.pendingBig.has(player);
  return { powerMult: e.powerMult, radius: big ? BIG_BALL_RADIUS : null, big };
}

/** Hole over: expire anything unclaimed and clear every effect. */
export function endHole(ps, holeIndex) {
  if (ps.pickup && ps.pickup.hole === holeIndex && ps.pickup.state === 'available') ps.pickup.state = 'expired';
  const expired = ps.pickup?.state === 'expired';
  ps.effects = { hole: null, powerMult: 1, bigBall: new Set(), pendingBig: new Set(), fire: false };
  ps.plan = null;
  return { expired };
}

/** For the HUD and phones. */
export function perkStatus(ps, holeIndex, names = []) {
  const p = ps.pickup;
  const e = ps.effects;
  if (e.hole === holeIndex && e.powerMult > 1) return { id: 'double-overtime', name: 'Double Overtime', state: 'active', affects: PERK_DEFS[0].affects, text: '2× POWER for everyone on this hole' };
  if (e.hole === holeIndex && (e.bigBall.size || e.pendingBig.size)) {
    const who = [...e.bigBall, ...e.pendingBig][0];
    return { id: 'paper-jam', name: 'Paper Jam', state: 'active', owner: who, affects: PERK_DEFS[1].affects, text: `BIG BALL for ${names[who] || `P${who + 1}`} this hole` };
  }
  if (e.hole === holeIndex && e.fire) return { id: 'everything-is-fine', name: 'Everything Is Fine', state: 'active', affects: PERK_DEFS[2].affects, text: 'The office is on fire. Everything is fine.' };
  if (p && p.hole === holeIndex && p.state === 'available') {
    const def = PERK_DEFS.find((d) => d.id === p.perkId);
    return { id: p.perkId, name: def.name, state: 'available', first: p.firstPlayer, affects: def.affects, text: `Office Perk up for grabs: hit the ${def.short} pickup` };
  }
  return null;
}
