/**
 * Loading-screen messages.
 *
 * These rotate on the boot screen and on the fold transition between games.
 * They are intentionally silly: the loading screen is the one place the game
 * can admit it is held together with tape.
 */
export const LOADING_MESSAGES = [
  'Folding reality...',
  'Manufacturing unnecessary creases...',
  'Waiting for the printer to connect...',
  'PC stands for Paper Computer.',
  'Downloading more RAM. Really Awesome Materials.',
  'Please do not laminate your teammates.',
  'Your enemies are 100% recyclable.',
  'This game is held together by hopes and Scotch tape.',
  'No trees were harmed. Emotionally, maybe.',
  'Remember: scissors are a natural predator.',
  "Loading... we're working on a tight paper budget.",
  'Connecting to the Fold Wide Web.',
];

/** Rotate messages on an element without repeating the previous one. */
export function rotateLoading(el, ms = 1800) {
  if (!el) return () => {};
  let index = Math.floor(Math.random() * LOADING_MESSAGES.length);
  const paint = () => {
    el.textContent = LOADING_MESSAGES[index % LOADING_MESSAGES.length];
    index += 1;
  };
  paint();
  const timer = setInterval(paint, ms);
  return () => clearInterval(timer);
}

/** The message for a one-shot transition, advancing a private cursor. */
let cursor = Math.floor(Math.random() * LOADING_MESSAGES.length);
export function nextLoadingMessage() {
  const message = LOADING_MESSAGES[cursor % LOADING_MESSAGES.length];
  cursor += 1;
  return message;
}
