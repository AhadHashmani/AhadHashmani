import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DESK_GOLF, DESK_GOLF_GUIDE, DESK_GOLF_SCRAMBLE, SCRAMBLE_RULES,
  bearingToHole, isShortcutTriggered, nextRouteMarker, routeProgress, scrambleSeat, scrambleSeatSlots, scrambleSeatsForRound, strokeWord,
} from '../shared/desk-golf.js';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the cup arrow points at the next reachable route marker', () => {
  assert.equal(nextRouteMarker(DESK_GOLF.tee).label, 'THE RAMP');
  assert.equal(nextRouteMarker({ x: 0, z: 3.4 }).label, 'THE CORRIDOR');
  assert.equal(nextRouteMarker({ x: 0, z: -14.5 }).label, 'ELEVATOR BANK');
  assert.equal(nextRouteMarker({ x: 0.55, z: -17 }).label, 'BREAKROOM');
  assert.equal(nextRouteMarker({ x: -0.6, z: -25 }).label, 'STAIRS');
  // A ball actually on the stair run may be pointed at the upper floor.
  assert.equal(nextRouteMarker({ x: 0, z: -31.4 }).label, 'UPPER FLOOR');
  assert.equal(nextRouteMarker({ x: 0, z: -36.2 }).label, 'BOARDROOM');
  assert.equal(nextRouteMarker({ x: -2.1, z: -51.4 }).label, 'THE CUP');
});

test('the guide never asks a lower-floor ball to fly through the ceiling', () => {
  const marker = nextRouteMarker({ x: 0, z: -27 });
  assert.equal(marker.label, 'STAIRS');
  assert.equal(marker.floor, DESK_GOLF.lowerFloor);
  const onStairs = nextRouteMarker({ x: 0, z: -33.9 });
  assert.equal(onStairs.floor, DESK_GOLF.upperFloor);
  assert.equal(onStairs.label, 'UPPER FLOOR');
});

test('route progress is monotonic and cup distance stays available', () => {
  const points = [10.2, 6, 0, -8, -16, -24, -30, -36, -45, -52.6];
  let last = -1;
  for (const z of points) {
    const p = routeProgress({ x: 0, z });
    assert.equal(p.along > last, true, `progress at z=${z}`);
    last = p.along;
    assert.equal(Number.isFinite(nextRouteMarker({ x: 0, z }).cupDistance), true);
  }
  const cup = nextRouteMarker({ x: 0, z: 10.2 });
  assert.equal(cup.cupDistance > 50, true);
  assert.equal(cup.cupBearing, bearingToHole({ x: 0, z: 10.2 }));
});

test('a mid-round joiner cannot take a seat from a ball already on the course', () => {
  const round = [{ slot: 0 }, { slot: 2 }];
  const paired = [{ slot: 0 }, { slot: 1 }, { slot: 2 }];
  assert.deepEqual(scrambleSeatSlots(round, paired), [0, 2]);
  assert.deepEqual(scrambleSeatSlots(null, paired), [0, 1], 'before the round, the first two paired slots are the seats');
  assert.deepEqual(scrambleSeatSlots(round, [{ slot: 0 }, { slot: 1 }]), [0, 2], 'the live roster wins over pairing order');
  // The start card is still up in this case: constructed, not started. The
  // round already owns slots 0 and 2, so a joiner at slot 1 stays a spectator.
  assert.deepEqual(scrambleSeatsForRound({ scramble: true, started: false, ended: false, golfers: round }, paired), [0, 2]);
  assert.deepEqual(scrambleSeatsForRound({ scramble: true, started: true, ended: false, golfers: round }, paired), [0, 2]);
  // Once the round has ended, the next round may be paired from scratch.
  assert.deepEqual(scrambleSeatsForRound({ scramble: true, started: true, ended: true, golfers: round }, paired), [0, 1]);
});

test('scramble seats start apart, with distinct colours and shared rules', () => {
  assert.equal(DESK_GOLF_SCRAMBLE.players, 2);
  assert.equal(DESK_GOLF_SCRAMBLE.teeSpots.length, 2);
  assert.equal(new Set(DESK_GOLF_SCRAMBLE.colors).size, 2);
  assert.notDeepEqual(DESK_GOLF_SCRAMBLE.teeSpots[0], DESK_GOLF_SCRAMBLE.teeSpots[1]);
  assert.equal(DESK_GOLF_SCRAMBLE.teeSpots.every((t) => Math.abs(t.z - DESK_GOLF.tee.z) < 0.2), true);
  assert.equal(scrambleSeat(0).color, DESK_GOLF_SCRAMBLE.colors[0]);
  assert.equal(scrambleSeat(1).color, DESK_GOLF_SCRAMBLE.colors[1]);
  assert.equal(scrambleSeat(2).index, 0);
  assert.equal(SCRAMBLE_RULES.wakeSpeed > SCRAMBLE_RULES.settleSpeed, true);
  assert.equal(SCRAMBLE_RULES.settleSeconds > 0.2, true);
});

test('the binder-clip trigger is a small radius in the breakroom', () => {
  assert.equal(isShortcutTriggered({ x: DESK_GOLF.shortcut.x, z: DESK_GOLF.shortcut.z }), true);
  assert.equal(isShortcutTriggered({ x: DESK_GOLF.shortcut.x + 3, z: DESK_GOLF.shortcut.z }), false);
  assert.equal(DESK_GOLF.shortcut.z < -20, true);
});

test('stroke copy is singular only at one', () => {
  assert.equal(strokeWord(0), 'strokes');
  assert.equal(strokeWord(1), 'stroke');
  assert.equal(strokeWord(2), 'strokes');
});

test('the big screen owns one Jolt world with one state per scramble seat', () => {
  const game = source('../public/js/desk-golf.js');
  assert.match(game, /scramble = false/);
  assert.match(game, /this\.golfers = roster\.map/);
  assert.match(game, /_puttFor\(p, power/);
  assert.match(game, /_updateGolfer\(p\)/);
  assert.match(game, /_bump\(p, speed\)/);
  assert.match(game, /wakeSpeed/);
  assert.match(game, /_golferForSlot\(slot\)/);
  assert.match(game, /isShortcutTriggered\(p\.pos\)/);
  assert.match(game, /_openShortcut\('ball', p\)/);
  assert.match(game, /_ensureShortcutCollider\(\)/);
  assert.match(game, /WAIT · THE RAMP IS UNFOLDING/);
  assert.match(game, /_resetShortcut/);
  // No screen-side bypass or production debug handle for the shortcut.
  assert.doesNotMatch(game, /__deskGolf|KeyF/);
  // The collider is laid down before the unfold animation, not after it.
  const open = game.indexOf('_openShortcut(source');
  const ensure = game.indexOf('this._ensureShortcutCollider()', open);
  const unfold = game.indexOf('s.t += dt;', ensure);
  assert.equal(ensure > open && ensure < unfold, true);
  // One world, shared by both balls.
  assert.equal((game.match(/await createJoltWorld\(\)/g) || []).length, 1);
  assert.equal((game.match(/new J\.SphereShape/g) || []).length, 1);
  // The accepted shot owns the strike frame.
  assert.match(game, /STRIKE_DELAY/);
  assert.match(game, /pendingShot/);
});

test('the paper-office layer and paperclip rails are built from the shared sheet', () => {
  const game = source('../public/js/desk-golf.js');
  assert.match(game, /_fairway\(/);
  assert.match(game, /_paperclipRail\(/);
  assert.match(game, /this\.mats\.felt/);
  assert.match(game, /this\.mats\.cardEdge/);
  assert.match(game, /_softShadow\(/);
  assert.match(game, /FoldBurst3D/);
  assert.match(game, /from '\.\/fold\/fx3d\.js'/);
});

test('the shell offers scramble as its own two-phone card and sport key', () => {
  const page = source('../public/index.html');
  const main = source('../public/js/main.js');
  const controller = source('../public/js/controller.js');
  const accounts = source('../lib/accounts.js');
  assert.match(page, /data-play="golf-scramble"/);
  assert.match(page, /Desk Golf Scramble/);
  assert.match(main, /playGolfScramble/);
  assert.match(main, /sport: 'golf-scramble'/);
  assert.match(main, /seats,/);
  assert.match(main, /strokeWord\(winner\.strokes\)/);
  assert.match(main, /paletteOf\(seat\.avatar\?\.palette/);
  assert.match(main, /Scramble ended — both phones/);
  assert.match(controller, /golf-scramble/);
  assert.match(accounts, /scrambleRounds/);
  assert.match(accounts, /bestScrambleStrokes/);
  assert.match(accounts, /sport === 'golf-scramble'/);
});
