/**
 * Paper League Golf — the swing gesture.
 *
 * A pure state machine fed with pointer / key events (with their own
 * timestamps), never with frames, so frame rate cannot change a shot.
 *
 * Mouse: hold in the play area (stance) → pull DOWN to raise the club
 * (backswing; distance normalised to the control height = power) → push back
 * UP through the address line while still holding (downswing). Crossing the
 * commitment threshold freezes the shot. Releasing / Esc / pointer-cancel /
 * blur before that cancels with no stroke.
 *
 * Space: hold to build the backswing on a fixed curve, release to commit.
 */

export const SWING = {
  fullPull: 0.34,        // share of the viewport height (capped) that is a full backswing
  maxControl: 980,       // px: control height never grows past this on huge screens
  minControl: 260,
  overhit: 1.1,          // top of the optional overhit region
  maxPower: 1.12,
  minBackswing: 0.035,   // smaller pulls are a waggle, not a swing
  forwardStart: 0.035,   // upward travel (of control height) that starts the downswing
  commitShare: 0.78,     // the downswing commits once it has returned this share of the backswing
  minCommit: 0.05,
  tempoSlow: 1.4,        // control heights per second
  tempoFast: 7.5,
  lateralDeadzone: 0.06,
  lateralGain: 1.5,
  spaceFull: 1.05,       // seconds of Space for a full backswing
  spaceOver: 1.35,       // seconds to the top of the overhit region
};

export function controlHeight(viewportHeight) {
  const h = Math.max(SWING.minControl, Math.min(SWING.maxControl, Number(viewportHeight) || 720));
  return h * SWING.fullPull;
}

export function createSwing() {
  return {
    phase: 'idle',          // idle | stance | backswing | downswing | committed | cancelled
    source: null,
    x0: 0, y0: 0, H: 1,
    peak: 0, peakX: 0, peakY: 0,
    forwardAt: 0, startedAt: 0,
    lastX: 0, lastY: 0, lastT: 0,
    backswing: 0,
    forward: 0,
    spec: null,
    cancelReason: null,
    trail: [],
  };
}

function reset(s) {
  Object.assign(s, createSwing());
  return s;
}

export function swingActive(s) {
  return s.phase === 'stance' || s.phase === 'backswing' || s.phase === 'downswing';
}

/** Start a mouse / touch swing. */
export function pointerDown(s, { x, y, t, viewportHeight }) {
  if (swingActive(s) || s.phase === 'committed') return { ok: false };
  reset(s);
  s.phase = 'stance';
  s.source = 'pointer';
  s.x0 = x; s.y0 = y; s.H = controlHeight(viewportHeight);
  s.peakX = x; s.peakY = y; s.startedAt = t;
  s.lastX = x; s.lastY = y; s.lastT = t;
  s.trail = [[0, 0]];
  return { ok: true };
}

/** Feed a pointer move. Returns { commit } exactly once when the downswing commits. */
export function pointerMove(s, { x, y, t }) {
  if (s.source !== 'pointer' || !swingActive(s)) return {};
  const prevT = s.lastT;
  s.lastX = x; s.lastY = y; s.lastT = t;
  const pull = (y - s.y0) / s.H;
  if (s.trail.length < 240) s.trail.push([(x - s.x0) / s.H, pull]);
  if (s.phase === 'stance' || s.phase === 'backswing') {
    if (pull > s.peak) {
      s.peak = Math.min(SWING.maxPower, pull);
      s.peakX = x; s.peakY = y;
    }
    s.backswing = Math.max(0, Math.min(SWING.maxPower, pull));
    if (s.peak >= SWING.minBackswing) s.phase = 'backswing';
    if (s.phase !== 'backswing' || (s.peakY - y) / s.H < SWING.forwardStart) return {};
    // The forward motion began somewhere after the previous sample. Fall through,
    // so one large sample (a fast flick, or coalesced events) can also commit.
    s.phase = 'downswing';
    s.forwardAt = prevT;
  }
  // downswing
  const travelled = (s.peakY - y) / s.H;
  if (pull > s.peak) {
    // Pulled back down past the old peak: still a backswing.
    s.peak = Math.min(SWING.maxPower, pull);
    s.peakX = x; s.peakY = y;
    s.phase = 'backswing';
    s.backswing = s.peak;
    return {};
  }
  s.forward = Math.max(0, travelled / Math.max(1e-6, s.peak));
  s.backswing = Math.max(0, pull);
  const need = Math.max(SWING.minCommit, s.peak * SWING.commitShare);
  if (travelled >= need) return { commit: commitPointer(s, x, y, t) };
  return {};
}

function commitPointer(s, x, y, t) {
  const dt = Math.max(0.016, (t - s.forwardAt) / 1000);
  const tempo = ((s.peakY - y) / s.H) / dt;
  let factor = 1, tempoErr = 0;
  if (tempo < SWING.tempoSlow) {
    const k = Math.min(1, (SWING.tempoSlow - tempo) / SWING.tempoSlow);
    factor = 1 - 0.08 * k;
    tempoErr = 0.22 * k;
  } else if (tempo > SWING.tempoFast) {
    const k = Math.min(1, (tempo - SWING.tempoFast) / SWING.tempoFast);
    factor = 1 + 0.03 * k;
    tempoErr = -0.25 * k;
  }
  const lateral = (x - s.peakX) / s.H;
  const dz = Math.abs(lateral) <= SWING.lateralDeadzone ? 0 : (lateral - Math.sign(lateral) * SWING.lateralDeadzone);
  const over = Math.max(0, s.peak - 1);
  const overErr = over > 0 ? Math.min(0.5, over * 4) * Math.sign(dz || 1) : 0;
  const accuracy = Math.max(-1, Math.min(1, dz * SWING.lateralGain + tempoErr + overErr));
  const power = Math.max(0, Math.min(SWING.maxPower, s.peak * factor));
  s.phase = 'committed';
  s.spec = { power, accuracy, tempo, lateral, backswing: s.peak, source: 'pointer' };
  return s.spec;
}

export function pointerUp(s) {
  if (s.source !== 'pointer') return {};
  if (swingActive(s)) return { cancel: cancel(s, 'released') };
  return {};
}

/** Esc, pointer-cancel, lost focus or a menu click before commitment. */
export function cancel(s, reason = 'cancelled') {
  if (!swingActive(s)) return null;
  s.phase = 'cancelled';
  s.cancelReason = reason;
  return reason;
}

/* ── Space fallback ──────────────────────────────────────────────────────── */

export function spacePower(heldSeconds) {
  const t = Math.max(0, heldSeconds);
  if (t <= SWING.spaceFull) {
    const u = t / SWING.spaceFull;
    return u * u * (3 - 2 * u) * 0.25 + u * 0.75; // gentle ease in, still linear-ish
  }
  const u = Math.min(1, (t - SWING.spaceFull) / (SWING.spaceOver - SWING.spaceFull));
  return 1 + (SWING.overhit - 1) * u;
}

export function spaceDown(s, t) {
  if (swingActive(s) || s.phase === 'committed') return { ok: false };
  reset(s);
  s.phase = 'backswing';
  s.source = 'space';
  s.startedAt = t;
  return { ok: true };
}

export function spaceTick(s, t) {
  if (s.source !== 'space' || !swingActive(s)) return 0;
  s.backswing = spacePower((t - s.startedAt) / 1000);
  s.peak = s.backswing;
  return s.backswing;
}

export function spaceUp(s, t) {
  if (s.source !== 'space' || !swingActive(s)) return {};
  const power = spacePower((t - s.startedAt) / 1000);
  if (power < SWING.minBackswing) return { cancel: cancel(s, 'tap') };
  const over = Math.max(0, power - 1);
  // The overhit region trades a little accuracy (always a pull) for distance.
  const accuracy = over > 0 ? -Math.min(0.5, over * 5) : 0;
  s.phase = 'committed';
  s.spec = { power, accuracy, tempo: 4, lateral: 0, backswing: power, source: 'space' };
  return { commit: s.spec };
}

/** A phone swing arrives as one finished gesture: power from the peak, true accuracy. */
export function phoneSwing(s, power) {
  if (swingActive(s) || s.phase === 'committed') return {};
  reset(s);
  const p = Math.max(SWING.minBackswing, Math.min(1, Number(power) || 0));
  s.phase = 'committed';
  s.source = 'phone';
  s.peak = p;
  s.backswing = p;
  s.spec = { power: p, accuracy: 0, tempo: 4, lateral: 0, backswing: p, source: 'phone' };
  return { commit: s.spec };
}

export function release(s) {
  return reset(s);
}
