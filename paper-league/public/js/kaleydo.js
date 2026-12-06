/**
 * Kaleydo World, inside Paper League.
 *
 * The five sports in `kaleydo/` are the exact Kaleydo World build: the copied
 * bundle under `public/kaleydo/` is served verbatim and nothing here edits it.
 * Paper League only gives it a big-screen frame: a title bar, its five sport
 * buttons, a phone QR, and a Blender paper athlete while the build unfolds.
 *
 * The app exposes its own `window.flow` and `window.kaleido`, so a sport opens
 * the same setup screen its home menu would open (`kaleydoOpenSport` in
 * `shared/kaleydo.js`). One rule follows from that: the copied app unlocks its
 * audio on its first real click or key press. The first gesture is therefore
 * left to the app, and the sport the player asked for opens right after it.
 */
import {
  KALEYDO_SPORTS,
  kaleydoOpenSport,
  kaleydoSettleMatch,
  kaleydoUrl,
  kaleydoControllerUrl,
} from '/shared/kaleydo.js';
import { paperSportClip } from '/shared/paper-athlete.js';
import { mountPaperAthlete } from './paper-blender.js';

const $ = (id) => document.getElementById(id);

const SPORTS = new Map(KALEYDO_SPORTS.map((sport) => [sport.id, sport]));

const state = {
  /** main.js's view switcher, handed in by initKaleydo */
  show: null,
  frame: null,
  win: null,
  stage: null,
  ornament: null,
  ready: false,
  unlocked: false,
  pending: null,
  active: null,
  bootToken: 0,
  gestureBound: false,
  qrTried: false,
  bound: false,
};

const nameOf = (id) => SPORTS.get(id)?.name || 'Kaleydo World';
const srcIsLive = () => {
  const src = state.frame?.getAttribute('src') || '';
  return Boolean(src) && src !== 'about:blank';
};

/* ── the lobby card ─────────────────────────────────────────────────────── */

/** Mount the Blender athlete on the lobby card only when the page is idle. */
function mountOrnament() {
  const canvas = $('kaleydo-ornament');
  if (!canvas || state.ornament) return;
  const start = () => {
    if (state.ornament) return;
    // The card is hidden in a narrow lobby; mounting a 0×0 canvas would give
    // the renderer nothing to draw. Wait for the card to be laid out.
    if (!canvas.clientWidth || !canvas.clientHeight) {
      if (typeof ResizeObserver === 'function') {
        const watch = new ResizeObserver(() => {
          if (!canvas.clientWidth || !canvas.clientHeight) return;
          watch.disconnect();
          start();
        });
        watch.observe(canvas);
      }
      return;
    }
    try {
      state.ornament = mountPaperAthlete(canvas, { clip: 'idle', background: '#f7edda', maxFps: 24 });
    } catch (err) {
      // No WebGL (or no GLB): the lobby card stays a plain sheet.
      console.warn('[kaleydo] no paper athlete on the lobby card', err);
    }
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 1800 });
  else setTimeout(start, 900);
}

function previewOrnament(id) {
  if (!state.ornament) return;
  state.ornament.setClip(id && SPORTS.has(id) ? paperSportClip(id) : 'idle');
}

/* ── the splash: the Blender athlete while the exact build boots ────────── */

function mountSplash(sport) {
  const splash = $('kaleydo-splash');
  if (!splash) return;
  splash.hidden = false;
  splash.classList.remove('off');
  $('kaleydo-retry').hidden = true;
  $('kaleydo-splash-title').textContent = sport ? nameOf(sport) : 'Kaleydo World';
  $('kaleydo-splash-note').textContent = sport
    ? `${nameOf(sport)} is unfolding from the exact Kaleydo build…`
    : 'Unfolding the exact Kaleydo build…';
  const canvas = $('kaleydo-athlete');
  if (!canvas) return;
  if (!canvas.clientWidth || !canvas.clientHeight) {
    // Hidden splash art (a narrow phone) needs no renderer.
    state.stage = null;
    return;
  }
  try {
    state.stage?.dispose();
    state.stage = mountPaperAthlete(canvas, {
      clip: paperSportClip(sport || 'idle'),
      background: '#f7edda',
      maxFps: 30,
    });
  } catch (err) {
    state.stage = null;
    console.warn('[kaleydo] no paper athlete in the splash', err);
  }
}

function hideSplash(after = 220) {
  const splash = $('kaleydo-splash');
  if (!splash || splash.hidden) return;
  splash.classList.add('off');
  setTimeout(() => {
    if (!splash.classList.contains('off')) return;
    splash.hidden = true;
    // The splash's athlete is only for the wait; release its WebGL context.
    state.stage?.dispose();
    state.stage = null;
  }, after);
}

function splashFail() {
  const splash = $('kaleydo-splash');
  if (splash) {
    splash.hidden = false;
    splash.classList.remove('off');
    $('kaleydo-splash-note').textContent = 'The copied build did not boot. Try again, or open /kaleydo/ directly.';
    $('kaleydo-retry').hidden = false;
  }
  hint('Kaleydo World did not boot — try again.');
}

function reloadFrame() {
  const frame = state.frame;
  if (!frame) return;
  $('kaleydo-retry').hidden = true;
  state.bootToken += 1;
  state.ready = false;
  state.unlocked = false;
  state.win = null;
  mountSplash(state.pending);
  frame.src = `${kaleydoUrl()}&retry=${Date.now()}`;
}

/* ── the frame and the first click ──────────────────────────────────────── */

function waitForFlow(frame, token) {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (token !== state.bootToken) return reject(new Error('stale boot'));
      let win = null;
      try {
        win = frame.contentWindow;
      } catch {
        win = null;
      }
      if (win && win.flow && typeof win.flow.go === 'function') return resolve(win);
      if (performance.now() - started > 22000) return reject(new Error('Kaleydo did not boot in time'));
      setTimeout(tick, 120);
    };
    tick();
  });
}

/**
 * The copied app unlocks its audio on the title screen's own click or key.
 * Wait for that gesture, let the app finish it, then open the sport that was
 * chosen from Paper League's title bar.
 */
function bindFirstGesture(win) {
  if (state.gestureBound) return;
  let doc = null;
  try {
    doc = win.document;
  } catch {
    return;
  }
  if (!doc) return;
  state.gestureBound = true;
  // A click (or a key) is the app's own unlock gesture; schedule the sport
  // jump after that same event's handler has started its audio and menu.
  const types = ['click', 'keydown'];
  const onGesture = () => {
    for (const type of types) doc.removeEventListener(type, onGesture, true);
    state.gestureBound = false;
    state.unlocked = true;
    if (state.pending) {
      // The app's own handler is running on this same event; let it start its
      // audio and its menu before Paper League opens the requested sport.
      setTimeout(applySport, 300);
    } else {
      hint('Kaleydo’s menu is live. Pick a sport above, or from its own cards.');
    }
  };
  for (const type of types) doc.addEventListener(type, onGesture, true);
}

function onFrameLoad() {
  const frame = state.frame;
  if (!frame || !srcIsLive()) return;
  const token = state.bootToken;
  state.ready = false;
  state.unlocked = false;
  state.win = null;
  waitForFlow(frame, token)
    .then((win) => {
      if (token !== state.bootToken) return;
      state.win = win;
      state.ready = true;
      bindFirstGesture(win);
      if (state.pending) {
        hint(`Click the game once — then it starts ${nameOf(state.pending)}.`);
      } else {
        hint('Click the game once — the exact Kaleydo title and QR are inside.');
      }
      // Let the app paint its title screen (with the QR), then reveal it.
      setTimeout(() => hideSplash(180), 340);
    })
    .catch((err) => {
      if (token !== state.bootToken) return;
      console.warn('[kaleydo] the copied build did not boot', err);
      splashFail();
    });
}

/* ── opening a sport ───────────────────────────────────────────────────── */

function applySport() {
  const win = state.win;
  if (!state.pending || !win) return;
  // Switching tabs while the copied app is mid-match would leave that game
  // simulating behind the setup. Use its own quit path first, then open.
  if (kaleydoSettleMatch(win)) {
    setTimeout(() => {
      if (state.win === win) openPending();
    }, 240);
    return;
  }
  openPending();
}

function openPending() {
  const id = state.pending;
  const win = state.win;
  if (!id || !win) return;
  if (kaleydoOpenSport(win.flow, id)) {
    opened(id, win);
    return;
  }
  setTimeout(() => {
    if (state.win !== win) return;
    if (kaleydoOpenSport(win.flow, id)) opened(id, win);
    else hint('Kaleydo is busy — pick the sport again in a moment.');
  }, 460);
}

function opened(id, win) {
  if (state.win !== win) return;
  state.active = id;
  paintTabs();
  setHeadline(id);
  hideSplash(0);
  hint(`${nameOf(id)} is live. Click inside to play, or press ◀ ▶ and A. A phone joins from the QR.`);
}

function chooseSport(id) {
  if (!SPORTS.has(id)) return;
  state.pending = id;
  paintTabs();
  setHeadline(id);
  previewOrnament(id);
  state.stage?.setClip(paperSportClip(id));
  if (!srcIsLive()) {
    openKaleydo(id);
    return;
  }
  if (!state.ready) {
    $('kaleydo-splash-title').textContent = nameOf(id);
    $('kaleydo-splash-note').textContent = `${nameOf(id)} will open as soon as the build is ready…`;
    hint(`Kaleydo is still unfolding — ${nameOf(id)} will open once it is ready.`);
    return;
  }
  if (!state.unlocked) {
    hint(`Click the game once — then it starts ${nameOf(id)}.`);
    return;
  }
  applySport();
}

export function openKaleydo(id = null) {
  const sport = id && SPORTS.has(id) ? id : null;
  state.pending = sport;
  state.active = null;
  if (!state.bound) initKaleydo({ show: state.show });
  state.show?.('kaleydo');
  paintTabs();
  setHeadline(sport);
  loadPad();
  previewOrnament(sport);
  const frame = state.frame;
  if (!frame) return;
  if (!srcIsLive()) {
    mountSplash(sport);
    state.bootToken += 1;
    frame.src = kaleydoUrl();
    return;
  }
  if (state.ready && state.unlocked && sport) applySport();
  else if (state.ready && sport) hint(`Click the game once — then it starts ${nameOf(sport)}.`);
  else hint('Unfolding the exact build…');
}

export function closeKaleydo() {
  stopKaleydo();
  state.show?.('lobby');
}

/** Tear the copied app down: leaving the view must stop its sound and clocks. */
export function stopKaleydo() {
  const frame = state.frame || $('kaleydo-frame');
  state.bootToken += 1;
  state.ready = false;
  state.unlocked = false;
  state.win = null;
  state.pending = null;
  state.active = null;
  state.gestureBound = false;
  state.stage?.dispose();
  state.stage = null;
  const splash = $('kaleydo-splash');
  if (splash) {
    splash.hidden = true;
    splash.classList.remove('off');
  }
  $('kaleydo-retry')?.setAttribute('hidden', '');
  $('kaleydo-hint')?.classList.remove('on');
  if (frame && srcIsLive()) frame.src = 'about:blank';
  document.body.classList.remove('kaleido-open');
  paintTabs();
  setHeadline(null);
  document.title = 'Paper League — the origami sports arcade';
}

/* ── the title bar and the phone card ──────────────────────────────────── */

function hint(text) {
  const el = $('kaleydo-hint');
  if (!el) return;
  el.textContent = text;
  el.classList.add('on');
}

function paintTabs() {
  const chosen = state.active || state.pending;
  for (const tab of document.querySelectorAll('[data-kaleydo-sport]')) {
    const on = tab.dataset.kaleydoSport === chosen;
    tab.classList.toggle('sel', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  }
}

function setHeadline(id) {
  const sport = id ? SPORTS.get(id) : null;
  const title = $('kaleydo-title');
  if (title) title.textContent = sport ? sport.name : 'Kaleydo World';
  const sub = $('kaleydo-sub');
  if (sub) {
    sub.textContent = sport
      ? `The exact ${sport.name} from the Kaleydo build, plus the Foldverse paper overlay${sport.note ? ` · ${sport.note}` : ''}.`
      : 'The exact five sports from the Kaleydo build, plus the Foldverse paper overlay.';
  }
  // Only a visible view owns the tab title; initKaleydo() also calls this.
  if (document.getElementById('view-kaleydo')?.hidden === false) {
    document.title = sport ? `Paper League — Kaleydo ${sport.name}` : 'Paper League — Kaleydo World';
  }
}

/** The phone remote, on the same origin the TV is being watched on. */
async function loadPad() {
  if (state.qrTried) return;
  const img = $('kaleydo-qr');
  if (!img) return;
  state.qrTried = true;
  try {
    const res = await fetch(`/api/kaleydo/pad?origin=${encodeURIComponent(location.origin)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`pad ${res.status}`);
    const data = await res.json();
    if (data.qr) img.src = data.qr;
    if (data.qr) img.hidden = false;
    if (data.url) {
      const link = $('kaleydo-pad-link');
      if (link) link.href = data.url;
      img.title = data.url;
    }
  } catch (err) {
    // The copied app's own title screen still shows its join card.
    state.qrTried = false;
    img.hidden = true;
    console.warn('[kaleydo] no phone card', err);
    const link = $('kaleydo-pad-link');
    if (link) link.href = kaleydoControllerUrl(location.origin);
  }
}

/* ── wiring ────────────────────────────────────────────────────────────── */

export function initKaleydo({ show } = {}) {
  if (state.bound) {
    if (typeof show === 'function') state.show = show;
    return;
  }
  state.show = typeof show === 'function' ? show : () => {};
  state.frame = $('kaleydo-frame');
  state.bound = true;
  state.frame?.addEventListener('load', onFrameLoad);
  $('back-kaleydo')?.addEventListener('click', closeKaleydo);
  $('kaleydo-retry')?.addEventListener('click', reloadFrame);
  for (const tab of document.querySelectorAll('[data-kaleydo-sport]')) {
    tab.addEventListener('click', () => chooseSport(tab.dataset.kaleydoSport));
    tab.addEventListener('pointerenter', () => previewOrnament(tab.dataset.kaleydoSport));
    tab.addEventListener('focus', () => previewOrnament(tab.dataset.kaleydoSport));
  }
  for (const tile of document.querySelectorAll('[data-kaleydo-open]')) {
    tile.addEventListener('click', () => openKaleydo(tile.dataset.kaleydoOpen));
    tile.addEventListener('pointerenter', () => previewOrnament(tile.dataset.kaleydoOpen));
    tile.addEventListener('focus', () => previewOrnament(tile.dataset.kaleydoOpen));
  }
  mountOrnament();
  paintTabs();
  setHeadline(null);
}
