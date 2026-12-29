/**
 * Kaleydo World's five sports, as Paper League offers them.
 *
 * The app itself is copied verbatim into `public/kaleydo/` (see `kaleydo/`) and
 * is served from `/AhadHashmani/kaleydo/`. Nothing here edits it: `kaleydoScreen()` only
 * opens the screens its own `window.flow` already builds, exactly as a click on
 * its home screen would.
 *
 * Kept pure (no DOM, no three.js) so the tests can drive a fake flow.
 */

export const KALEYDO_SPORTS = [
  {
    id: 'tennis',
    name: 'Tennis',
    setup: 'setupScreen',
    note: 'Phone as racket',
  },
  {
    id: 'bowling',
    name: 'Bowling',
    setup: 'bowlSetup',
    note: 'Swing and let go',
  },
  {
    id: 'duel',
    name: 'Sword Duel',
    setup: 'duelSetup',
    note: 'Beta · slash with the phone',
  },
  {
    id: 'archery',
    name: 'Archery',
    setup: 'archerySetup',
    note: 'Beta · pull the string',
  },
  {
    id: 'baseball',
    name: 'Home Run Derby',
    setup: 'baseballSetup',
    note: 'Beta · bat with the phone',
  },
];

/** The exact TV page, forced to the big-screen build. */
export function kaleydoUrl() {
  return '/AhadHashmani/kaleydo/?tv=1';
}

export function kaleydoSport(id) {
  return KALEYDO_SPORTS.find((sport) => sport.id === id) || KALEYDO_SPORTS[0];
}

/**
 * The screen a sport opens inside the copied app.
 *
 * Tennis has two setup modes ('quick' or Kaleydo's 'kaleido'); the app's own
 * setting decides, exactly as its home screen does. The other sports have one
 * setup screen each.
 */
export function kaleydoScreen(flow, id) {
  if (!flow) return null;
  const sport = kaleydoSport(id);
  if (sport.setup === 'setupScreen') {
    const mode = flow.settings?.kaleido ? 'kaleido' : 'quick';
    return flow.setupScreen(mode);
  }
  return typeof flow[sport.setup] === 'function' ? flow[sport.setup]() : null;
}

/**
 * Drive the app to a sport through the globals it already exposes
 * (`window.flow`). Returns false when the app has not booted or the screen is
 * missing, so the caller can keep the phone QR up long enough to join.
 */
export function kaleydoOpenSport(flow, id) {
  if (!flow || typeof flow.go !== 'function') return false;
  const screen = kaleydoScreen(flow, id);
  if (!screen) return false;
  flow.go(screen);
  return true;
}

/**
 * A live match in the copied app. The app keeps the current game object for
 * whichever sport is running (`match`, `bowl`, `duel`, `archery`,
 * `baseball`); attract mode is the only CPU background, and a setup screen
 * has no game object. Bowling's field is `bowl`, not `bowling`.
 */
export function kaleydoLiveMatch(win) {
  const app = win?.kaleido;
  if (!app || app.attract) return false;
  return Boolean(app.match || app.bowl || app.duel || app.archery || app.baseball);
}

/**
 * End a live match through the app's own `quitToMenu()`: it stops the sport,
 * removes its HUD and starts a fresh attract. A tab switch must do this first,
 * or the old game keeps simulating and sounding behind the new setup screen.
 */
export function kaleydoSettleMatch(win) {
  if (!kaleydoLiveMatch(win)) return false;
  const quit = win?.flow?.quitToMenu;
  if (typeof quit !== 'function') return false;
  quit.call(win.flow);
  return true;
}

/** The phone remote, on the same origin the TV is being watched on. */
export function kaleydoControllerUrl(origin) {
  const base = String(origin || '').replace(/\/+$/, '');
  return `${base}/kaleydo/controller.html`;
}
