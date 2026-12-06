/**
 * Choose the paper plane's wing clip from the simulation state.
 *
 * Pure so the selection can be tested without a canvas or a WebGL context.
 * The names match the clips in `paper-wing-clips.js`.
 */
export function wingClipFor(state = 'ready', plane = {}) {
  if (state === 'crashed') return 'crumple';
  if (state !== 'flying') return 'level';
  const speed = Number(plane.speed) || 0;
  const roll = Number(plane.roll) || 0;
  if (speed < 2.45) return 'stall';
  if (roll > 0.14) return 'bankLeft';
  if (roll < -0.14) return 'bankRight';
  return 'level';
}
