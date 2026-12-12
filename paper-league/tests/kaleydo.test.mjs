import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  KALEYDO_SPORTS,
  kaleydoUrl,
  kaleydoSport,
  kaleydoScreen,
  kaleydoOpenSport,
  kaleydoLiveMatch,
  kaleydoSettleMatch,
  kaleydoControllerUrl,
} from '../shared/kaleydo.js';
import { PAPER_ATHLETE, paperClip, paperSportClip } from '../shared/paper-athlete.js';

const SPORT_IDS = KALEYDO_SPORTS.map((sport) => sport.id);

/** A stand-in for Kaleydo's own `window.flow`, with the screens it builds. */
function fakeFlow({ kaleido = true } = {}) {
  const calls = [];
  return {
    settings: { kaleido },
    setupScreen: (mode) => ({ name: 'tennis', mode }),
    bowlSetup: () => ({ name: 'bowling' }),
    duelSetup: () => ({ name: 'duel' }),
    archerySetup: () => ({ name: 'archery' }),
    baseballSetup: () => ({ name: 'baseball' }),
    go(screen) {
      calls.push(screen);
    },
    calls,
  };
}

const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const wrapper = readFileSync(new URL('../public/js/kaleydo.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/css/screen.css', import.meta.url), 'utf8');

test('the five Kaleydo sports are exactly the copied build’s five', () => {
  assert.deepEqual(SPORT_IDS, ['tennis', 'bowling', 'duel', 'archery', 'baseball']);
  assert.equal(new Set(SPORT_IDS).size, 5);
  for (const sport of KALEYDO_SPORTS) {
    assert.ok(sport.name && sport.setup, `${sport.id} needs a name and setup`);
  }
});

test('a missing sport falls back to tennis, never to nothing', () => {
  assert.equal(kaleydoSport('duel').id, 'duel');
  assert.equal(kaleydoSport('golf').id, 'tennis');
  assert.equal(kaleydoSport(undefined).id, 'tennis');
});

test('the TV page is the exact build forced to the big screen', () => {
  const url = kaleydoUrl();
  assert.equal(url, '/kaleydo/?tv=1');
  assert.ok(url.startsWith('/kaleydo/'));
  assert.match(url, /[?&]tv=1/);
});

test('tennis opens its quick or Kaleydo setup exactly as its own menu would', () => {
  const quick = fakeFlow({ kaleido: false });
  assert.deepEqual(kaleydoScreen(quick, 'tennis'), { name: 'tennis', mode: 'quick' });
  const kaleido = fakeFlow({ kaleido: true });
  assert.deepEqual(kaleydoScreen(kaleido, 'tennis'), { name: 'tennis', mode: 'kaleido' });
});

test('each of the other sports opens its own setup screen', () => {
  const flow = fakeFlow();
  assert.deepEqual(kaleydoScreen(flow, 'bowling'), { name: 'bowling' });
  assert.deepEqual(kaleydoScreen(flow, 'duel'), { name: 'duel' });
  assert.deepEqual(kaleydoScreen(flow, 'archery'), { name: 'archery' });
  assert.deepEqual(kaleydoScreen(flow, 'baseball'), { name: 'baseball' });
});

test('a sport drives the copied app through its own go()', () => {
  const flow = fakeFlow();
  assert.equal(kaleydoOpenSport(flow, 'bowling'), true);
  assert.deepEqual(flow.calls, [{ name: 'bowling' }]);
  assert.equal(kaleydoOpenSport(null, 'tennis'), false);
  const broken = { settings: {}, go() {} };
  assert.equal(kaleydoOpenSport(broken, 'archery'), false);
  assert.equal(kaleydoScreen(null, 'tennis'), null);
});

test('switching sports mid-match quits the copied game first', () => {
  const calls = [];
  const live = {
    kaleido: { attract: false, match: {} },
    flow: {
      screen: null,
      quitToMenu() {
        calls.push('quit');
      },
    },
  };
  assert.equal(kaleydoLiveMatch(live), true);
  assert.equal(kaleydoSettleMatch(live), true);
  assert.deepEqual(calls, ['quit']);
  // The app's game fields, including bowling's `bowl`, are all live matches.
  for (const field of ['match', 'bowl', 'duel', 'archery', 'baseball']) {
    const win = { kaleido: { attract: false, [field]: {} }, flow: { screen: null } };
    assert.equal(kaleydoLiveMatch(win), true, field);
  }
  const bowling = {
    kaleido: { attract: false, bowl: {} },
    flow: { screen: null, quitToMenu() { calls.push('bowl quit'); } },
  };
  assert.equal(kaleydoSettleMatch(bowling), true);
  assert.deepEqual(calls, ['quit', 'bowl quit']);
  assert.equal(kaleydoLiveMatch({ kaleido: { attract: true, match: {} }, flow: { screen: null } }), false);
  assert.equal(kaleydoSettleMatch({ kaleido: { attract: true, match: {} }, flow: { quitToMenu() {} } }), false);
  assert.equal(kaleydoSettleMatch({ kaleido: { attract: false }, flow: { screen: 'title', quitToMenu() {} } }), false);
  assert.equal(kaleydoLiveMatch(null), false);
});

test('the phone controller is on the same origin, without a doubled slash', () => {
  assert.equal(
    kaleydoControllerUrl('https://paper.example/'),
    'https://paper.example/kaleydo/controller.html',
  );
  assert.equal(
    kaleydoControllerUrl('https://paper.example'),
    'https://paper.example/kaleydo/controller.html',
  );
  assert.equal(kaleydoControllerUrl(''), '/kaleydo/controller.html');
});

test('the lobby offers every sport as its own card, and the view has the frame', () => {
  assert.match(index, /id="view-kaleydo"/);
  assert.match(index, /id="kaleydo-frame"/);
  assert.match(index, /id="kaleydo-athlete"/);
  assert.match(index, /id="kaleydo-splash"/);
  assert.match(index, /id="kaleydo-qr"/);
  assert.match(index, /id="kaleydo-pad-link"/);
  assert.match(index, /id="back-kaleydo"/);
  for (const id of SPORT_IDS) {
    assert.match(index, new RegExp(`data-kaleydo-open="${id}"`), `lobby tile for ${id}`);
    assert.match(index, new RegExp(`data-kaleydo-sport="${id}"`), `title tab for ${id}`);
  }
  // No separate "Kaleydo World" menu tile or callout: the sports are front-page games.
  assert.doesNotMatch(index, /data-kaleydo-open="world"/);
  assert.doesNotMatch(index, /kaleydo-callout/);
  assert.doesNotMatch(index, />[^<]*Kaleydo[^<]*</, 'no visible Kaleydo text on the page');
});

test('the view is wired into the shell and torn down when it is left', () => {
  assert.match(wrapper, /kaleydoOpenSport\(win\.flow, id\)/);
  assert.match(wrapper, /kaleydoSettleMatch\(win\)/);
  assert.match(wrapper, /frame\.src = kaleydoUrl\(\)/);
  assert.match(wrapper, /frame\.src = 'about:blank'/);
  assert.match(server, /app\.get\('\/api\/kaleydo\/pad'/);
  assert.match(server, /\/kaleydo\/controller\.html/);
  assert.match(css, /\.kaleido-pad img \{[^}]*width: 72px/);
});

test('the sports build carries Paper League branding, not Kaleydo', () => {
  const app = readFileSync(new URL('../kaleydo/index.html', import.meta.url), 'utf8');
  assert.match(app, /<title>Paper League<\/title>/);
  assert.doesNotMatch(app, /Paper Edition/);
  const main = readFileSync(new URL('../kaleydo/src/tv/main.ts', import.meta.url), 'utf8');
  assert.match(main, /startAttract\('park'\)/);
  assert.doesNotMatch(main, /startAttract\('paper'\)/);
  const flow = readFileSync(new URL('../kaleydo/src/tv/flow.ts', import.meta.url), 'utf8');
  assert.match(flow, /world: 'park'/);
  assert.doesNotMatch(flow, /world: 'paper'/);
  const served = readFileSync(new URL('../public/kaleydo/index.html', import.meta.url), 'utf8');
  assert.match(served, /<title>Paper League<\/title>/);
  for (const gone of ["'Kaleydo mode'", "'Kaleydo Rally'", "'KALEYDO'", 'Play Kaleydo World', '— Kaleydo picks']) {
    assert.ok(!flow.includes(gone), `no "${gone}" in the menus`);
  }
  assert.doesNotMatch(flow, /lockup\.png/, 'no Kaleydo wordmark image on the title or menu');
  assert.doesNotMatch(served, /Paper Edition/);
});

test('the controller page is Paper League branded, with no Kaleydo title', () => {
  const copied = readFileSync(new URL('../public/kaleydo/controller.html', import.meta.url), 'utf8');
  assert.doesNotMatch(copied, /<title>[^<]*Kaleydo/i);
  assert.match(copied, /<title>Paper League Remote<\/title>/);
  assert.doesNotMatch(copied, /\.cert\s*\{[^}]*display/);
});

test('the splash athlete is one of the Blender clips and every sport maps to one', () => {
  assert.deepEqual(PAPER_ATHLETE.clips, ['idle', 'ready', 'swing', 'pickup', 'celebrate', 'shoot']);
  for (const id of SPORT_IDS) {
    assert.ok(PAPER_ATHLETE.clips.includes(paperSportClip(id)), `${id} needs a clip`);
  }
  assert.ok(PAPER_ATHLETE.clips.includes(paperSportClip('world')));
  assert.equal(paperClip('nope'), 'idle');
  assert.equal(paperSportClip('golf'), 'idle');
});

test('a hidden stage canvas is never sized from a stale drawing buffer', () => {
  const stage = readFileSync(new URL('../public/js/paper-blender.js', import.meta.url), 'utf8');
  assert.match(stage, /const w = canvas\.clientWidth;/);
  assert.match(stage, /const h = canvas\.clientHeight;/);
  assert.match(stage, /if \(!w \|\| !h\) return false;/);
  assert.doesNotMatch(stage, /canvas\.clientWidth \|\| canvas\.width/);
  assert.match(css, /\.kaleido-stage \{[^}]*min-height: 240px/);
});

test('the copied Kaleydo build is only driven, never rewritten', () => {
  // The five sports exist in the copied source and in the built bundle, and
  // the wrapper only drives their runtime entry points.
  const shared = readFileSync(new URL('../shared/kaleydo.js', import.meta.url), 'utf8');
  for (const method of ['setupScreen', 'bowlSetup', 'duelSetup', 'archerySetup', 'baseballSetup']) {
    assert.ok(shared.includes(method), method);
  }
  assert.doesNotMatch(wrapper, /writeFile|rmSync|unlinkSync|cpSync/);
});
