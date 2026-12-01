/**
 * The pun drawer.
 *
 * One place for every crease, fold and sheet joke in the product, so the copy
 * stays in a single voice instead of being sprinkled one-liner at a time. Each
 * bucket is a list; `rotatePun` hangs one on an element and swaps it on a timer.
 */

export const PUNS = {
  boot: [
    'Unfolding Paper League…',
    'Creasing the court…',
    'Teaching the paper to serve…',
    'Mountain-folding the stands…',
    'Valley-folding the baseline…',
    'Sharpening the corners…',
  ],
  fold: [
    'Folding the court…',
    'Creasing the net…',
    'Origami-nation time…',
    'Paper cut to the chase…',
    'One more fold and we rally…',
    'Squaring up the corners…',
  ],
  flight: [
    'Wing and a prayer.',
    'Folded for takeoff.',
    'This is how paper planes feel.',
    'No creases, no glory.',
    'Burning rings, not pages.',
    'Catch you on the fold side.',
    'Paper-thin altitude.',
    'Sharper than a darted note.',
    'Seat backs up, folds down.',
  ],
  lobby: [
    'Origami-nation is all you need.',
    'Fold your horses.',
    'Crease to meet you.',
    'Paper beats rock. It also beats a backhand.',
    "It's not a crease, it's a feature.",
    'Valley fold, mountain fold, victory fold.',
    'Fold in the right direction.',
    'A clean sheet and a clean winner.',
    'Sheet happens. Bring a racket.',
    'Un-fold-gettable.',
  ],
  locker: [
    'Every crease tells a story.',
    'Your paper trail of wins.',
    'Fold yourself a legend.',
    'Origami-nary talent.',
    'Nice to crease you.',
    'Choose your fold, own your crease.',
  ],
  phone: [
    'Crease to meet you.',
    'Your racket is already in your hand.',
    'Swing first, fold later.',
    'Tilt to run, swing to rally.',
    'Fold it like you mean it.',
    'Warm up those wrist folds.',
    'Crease and desist.',
  ],
  win: [
    'The paper folds your way.',
    'You creased it.',
    'Tear-ific tennis.',
    'A win, clean as a fresh sheet.',
    'You really folded them.',
    'Folded flat by your forehand.',
  ],
  race: [
    'You really folded them.',
    'Kart before the horse? Never.',
    'Folded the field, lap after lap.',
    'Glide, sail, win. In that order.',
    'A clean sheet and a checkered flag.',
    'Tyre-less, but terrific.',
  ],
  raceLoss: [
    'Beaten by a crease.',
    'The paper trail got away.',
    'Folded on the final straight.',
    'Rough seas, rough race.',
    'A lap behind, a crease ahead.',
    'Unfold, refuel, go again.',
  ],
  loss: [
    'Folded flat.',
    'A crease in the plan.',
    'Paper-thin margins.',
    'You got folded — unfold and go again.',
    'Ruffled, not torn.',
    'Sheet out of luck.',
  ],
  idle: [
    'Origami-nation!',
    'Fold hard, play hard.',
    'Run of the fold.',
    'The fold standard.',
    'Make no creases about it.',
    'A crease in time.',
    "Swing when you're folding.",
    'Racketeering, but polite.',
    'Paper cut to the chase.',
    'Crease and desist.',
  ],
  toast: [
    'Saved. Crease to meet you.',
    'Locker updated — nicely folded.',
    'Noted in the paper trail.',
    'Creased and filed.',
    'Folded into your record.',
  ],
};

const counters = {};

/** One pun by index; wraps, so callers can just keep counting. */
export function pun(bucket = 'idle', index = 0) {
  const list = PUNS[bucket] || PUNS.idle;
  return list[Math.abs(index) % list.length];
}

/** The next pun in a bucket, advancing a private counter per bucket. */
export function nextPun(bucket = 'idle') {
  counters[bucket] = (counters[bucket] ?? -1) + 1;
  return pun(bucket, counters[bucket]);
}

/**
 * Fill an element now and swap it every `ms`. Returns a stop function, which is
 * what a rematch or a view change needs.
 */
export function rotatePun(el, bucket = 'idle', ms = 9000) {
  if (!el) return () => {};
  let i = Math.floor(Math.random() * 10);
  const paint = () => {
    el.textContent = pun(bucket, i);
    i += 1;
  };
  paint();
  const id = setInterval(paint, ms);
  return () => clearInterval(id);
}
