/**
 * Paper League Golf — captions and callouts.
 *
 * Short, family-friendly office lines, grouped by trigger, drawn from a
 * shuffled pool with no immediate repeats and a cooldown for minor events.
 * The display picks once per room event and broadcasts the chosen line, so
 * the big screen and every phone agree. No voiceover.
 */
import { seededRandom } from './golf-perks.js';

/** Two-line elevator exchanges: A then B. `needs` marks a fact-dependent line. */
export const ELEVATOR_EXCHANGES = [
  { a: 'What floor are you on?', b: 'Emotionally? Basement.' },
  { a: 'They said there was room to grow.', b: 'Then why are we all folded?' },
  { a: 'You putt like you work here.', b: 'I’m waiting for approval.' },
  { a: 'Think this counts as a break?', b: 'Only if we get stuck.' },
  { a: 'This meeting could’ve been a putt.', b: 'It was. You took {n}.', needs: 'six', fallback: 'It was. We played the whole thing.' },
  { a: 'Did you bring the files?', b: 'We are the files.' },
  { a: 'Is this the express elevator?', b: 'Yes. It expresses disappointment.' },
  { a: 'Did you press the button?', b: 'I put in a request.' },
  { a: 'So… moving up in the company?', b: 'I was hoping for a raise.' },
  { a: 'Nice putt back there.', b: 'Thanks. I’ll be taking questions offline.' },
];

export const SOLO_ELEVATOR = { line: 'Any feedback?', display: 'PLEASE WAIT' };

export const CALLOUTS = {
  holeInOne: ['One stroke. No revisions.', 'Approved on first draft.', 'Filed in one. Nobody saw the paperwork.'],
  underPar: ['Under budget. Finance is confused.', 'Ahead of schedule for once.', 'Exceeds expectations.'],
  par: ['Meets expectations.', 'Par for the course. Literally.'],
  longPutt: ['Sent from way outside the office.', 'Long-distance call accepted.', 'That putt had a commute.'],
  perk: ['Management has authorized chaos.', 'Perk unlocked. HR has been notified.', 'Benefits enrollment complete.'],
  hazard: ['That one needs a second draft.', 'Back to the last saved version.'],
  coffee: ['Your ball is on a coffee break.', 'Spilled it. Classic Monday.'],
  lipOut: ['Returned for minor revisions.', 'So close. Please resubmit.', 'Rejected on a technicality.'],
  pickup: ['Picked up. Let’s take this offline.', 'Parked in the backlog.'],
  roundComplete: ['Performance review complete. Nobody read the attachments.', 'Round filed. Please reply-all with your feelings.', 'That concludes this quarter.'],
  copier: ['PAPER JAM. PLEASE STOP DANCING.'],
};

/** Minor events get a cooldown so they never spam the screen. */
export const COOLDOWN_MS = { hazard: 6000, coffee: 6000, lipOut: 5000, par: 8000, pickup: 4000 };

/**
 * A picker per room: each trigger has its own shuffled deck; the deck reshuffles
 * when empty and never repeats the line that was just shown.
 */
export function createLinePicker(seed = 7, now = () => Date.now()) {
  const rng = seededRandom(seed);
  const decks = new Map();
  const last = new Map();
  const lastAt = new Map();
  const shuffled = (n) => {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i -= 1) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  function draw(key, pool) {
    if (!pool.length) return null;
    let deck = decks.get(key);
    if (!deck || !deck.length) {
      deck = shuffled(pool.length);
      if (pool.length > 1 && deck[deck.length - 1] === last.get(key)) deck.unshift(deck.pop());
      decks.set(key, deck);
    }
    const i = deck.pop();
    last.set(key, i);
    return i;
  }
  return {
    /** A callout for a trigger, or null if that trigger is cooling down. */
    callout(trigger) {
      const pool = CALLOUTS[trigger];
      if (!pool) return null;
      const cd = COOLDOWN_MS[trigger];
      if (cd && lastAt.has(trigger) && now() - lastAt.get(trigger) < cd) return null;
      lastAt.set(trigger, now());
      return pool[draw(trigger, pool)];
    },
    /**
     * An elevator exchange. `facts.strokes` = strokes on the elevator hole per
     * golfer; the fact-dependent line uses the number only when it is true.
     */
    elevator(facts = {}) {
      const i = draw('elevator', ELEVATOR_EXCHANGES);
      const ex = ELEVATOR_EXCHANGES[i];
      let b = ex.b;
      if (ex.needs === 'six') {
        const n = (facts.strokes || []).find((s) => s === 6);
        b = n ? ex.b.replace('{n}', 'six') : ex.fallback;
      }
      return { index: i, a: ex.a, b };
    },
  };
}
