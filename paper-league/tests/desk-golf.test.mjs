import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DESK_GOLF, GOLF_CLUBS, MAX_SHOT_SPEED,
  aimVector, bearingToHole, clubAt, cupDistance, cycleClub, formatMetres,
  isHoled, relativeBearing, scoreName,
} from '../shared/desk-golf.js';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('desk golf is one long hole from the desk to the boardroom', () => {
  assert.equal(DESK_GOLF.name, 'Desk Mini Golf');
  assert.equal(DESK_GOLF.holeName, 'The Long Fold');
  assert.equal(DESK_GOLF.par, 18);
  assert.equal(DESK_GOLF.tee.y > DESK_GOLF.lowerFloor, true);
  assert.equal(DESK_GOLF.cup.y, DESK_GOLF.upperFloor);
  assert.equal(DESK_GOLF.cup.z < DESK_GOLF.stairTopZ, true);
  assert.equal(DESK_GOLF.route.length >= 10, true);
  assert.equal(DESK_GOLF.zones.some((z) => /elevator/i.test(z.label)), true);
  assert.equal(DESK_GOLF.zones.some((z) => /stairs/i.test(z.label)), true);
  assert.equal(DESK_GOLF.zones.some((z) => /boardroom/i.test(z.label)), true);
  assert.equal(DESK_GOLF.zones.some((z) => /bullpen/i.test(z.label)), true);
  assert.equal(DESK_GOLF.tour.length >= 6, true);
  assert.equal(new Set(DESK_GOLF.route.map((p) => `${p.x},${p.z}`)).size, DESK_GOLF.route.length);
  assert.equal(cupDistance(DESK_GOLF.tee).toFixed(2), '62.84');
  assert.equal(cupDistance(DESK_GOLF.tee) > 60, true);
});

test('three paperclip clubs cycle and change the shot', () => {
  assert.equal(GOLF_CLUBS.length, 3);
  assert.deepEqual(GOLF_CLUBS.map((c) => c.id), ['clip', 'bent', 'jumbo']);
  assert.equal(new Set(GOLF_CLUBS.map((c) => c.name)).size, 3);
  assert.equal(GOLF_CLUBS.every((c) => c.speed > 0 && c.loft >= 0 && c.gauge > 0), true);
  assert.equal(GOLF_CLUBS[1].loft > GOLF_CLUBS[0].loft, true);
  assert.equal(GOLF_CLUBS[2].speed > 1, true);
  assert.equal(MAX_SHOT_SPEED > 9, true);
  assert.equal(cycleClub(0), 1);
  assert.equal(cycleClub(2), 0);
  assert.equal(cycleClub(0, -1), 2);
  assert.equal(cycleClub(-1, 1), 0);
  assert.equal(clubAt(4).id, 'bent');
  assert.equal(clubAt(-1).id, 'jumbo');
});

test('aim points down the course at zero and right at +PI/2', () => {
  const forward = aimVector(0);
  assert.deepEqual(forward, { x: 0, y: 0, z: -1 });
  const right = aimVector(Math.PI / 2);
  assert.equal(Math.abs(right.x - 1) < 1e-12, true);
  assert.equal(Math.abs(right.z) < 1e-12, true);
  assert.equal(bearingToHole({ x: 0, z: 0 }, { x: 0, z: -10 }), 0);
  assert.equal(bearingToHole({ x: 0, z: 0 }, { x: 10, z: 0 }), Math.PI / 2);
  assert.equal(bearingToHole({ x: 0, z: 0 }, { x: -10, z: 0 }), -Math.PI / 2);
});

test('the hole arrow is always the shortest turn from the aim line', () => {
  assert.equal(relativeBearing(0, 0), 0);
  assert.equal(relativeBearing(Math.PI / 2, 0), Math.PI / 2);
  assert.equal(relativeBearing(-Math.PI / 2, 0), -Math.PI / 2);
  assert.equal(Math.abs(relativeBearing(-3.1, 0)) < Math.PI, true);
  assert.equal(Math.abs(relativeBearing(-3.1, 0) - (-3.1)) < 1e-12, true);
  assert.equal(Math.abs(relativeBearing(Math.PI, Math.PI / 2) - Math.PI / 2) < 1e-12, true);
  const wrapped = relativeBearing(Math.PI * 1.8, 0);
  assert.equal(wrapped <= Math.PI && wrapped >= -Math.PI, true);
  assert.equal(relativeBearing(Math.PI * 2.1, 0), Math.PI * 0.1);
});

test('the cup only captures a ball that reaches it slowly', () => {
  assert.equal(isHoled({ x: DESK_GOLF.cup.x, y: DESK_GOLF.upperFloor + 0.13, z: DESK_GOLF.cup.z, speed: 2 }), true);
  assert.equal(isHoled({ x: DESK_GOLF.cup.x, y: DESK_GOLF.upperFloor + 0.13, z: DESK_GOLF.cup.z, speed: 4.3 }), false);
  assert.equal(isHoled({ x: DESK_GOLF.cup.x + 1, y: DESK_GOLF.upperFloor + 0.13, z: DESK_GOLF.cup.z, speed: 0 }), false);
  assert.equal(isHoled({ x: DESK_GOLF.cup.x, y: DESK_GOLF.upperFloor + 1, z: DESK_GOLF.cup.z, speed: 0 }), false);
});

test('score names are golf names, not points', () => {
  assert.equal(scoreName(1), 'HOLE IN ONE');
  assert.equal(scoreName(16, 18), 'EAGLE');
  assert.equal(scoreName(17, 18), 'BIRDIE');
  assert.equal(scoreName(18, 18), 'PAR');
  assert.equal(scoreName(19, 18), 'BOGEY');
  assert.equal(scoreName(20, 18), 'DOUBLE BOGEY');
  assert.equal(scoreName(22, 18), '+4');
  assert.equal(formatMetres(63.2), '63 m');
  assert.equal(formatMetres(4.25), '4.3 m');
});

test('the copied phone-party-games sports keep their exact rules', () => {
  const hockey = source('../public/js/party/airhockey.js');
  assert.match(hockey, /const HALF_W = 0\.5;/);
  assert.match(hockey, /const FRICTION = 0\.16;/);
  assert.match(hockey, /const WIN_SCORE = 7;/);
  assert.match(hockey, /const STALL_LIMIT = 4\.0;/);
  assert.match(hockey, /class AirHockeyGame/);
  assert.match(hockey, /_stallCheck\(dt\)/);
  assert.match(hockey, /this\.puckVel\.x -= 2 \* along \* nx;/);
  assert.match(hockey, /from "\/vendor\/three\.module\.js"/);

  const golf = source('../public/js/party/golf.js');
  assert.match(golf, /const FRICTION = 0\.62;/);
  assert.match(golf, /const STOP_SPEED = 0\.22;/);
  assert.match(golf, /const CAPTURE_SPEED = 3\.4;/);
  assert.equal((golf.match(/\{ par:/g) || []).length, 9);
  assert.match(golf, /class GolfGame/);
  assert.match(golf, /this\.vel\.x \*= -0\.72;/);
});

test('the big-screen desk golf imports Jolt and the shared course sheet', () => {
  const game = source('../public/js/desk-golf.js');
  assert.match(game, /from '\/vendor\/jolt\/jolt-physics\.js'/);
  assert.match(game, /new J\.SphereShape/);
  assert.match(game, /new J\.BoxShape/);
  assert.match(game, /jolt\.Step\(/);
  assert.match(game, /from '\/shared\/desk-golf\.js'/);
  assert.match(game, /_buildStairs\(\)/);
  assert.match(game, /_elevator\(/);
  assert.match(game, /_buildCup\(\)/);
  assert.match(game, /_buildAimGuide\(/);
  assert.match(game, /_drawMinimap\(/);
  assert.match(game, /_drop\(/);
  const page = source('../public/index.html');
  assert.match(page, /NEXT REACHABLE MARKER/);
  assert.match(page, /id="golf-cup-dist"/);
  assert.match(page, /id="golf-minimap"/);
  assert.match(page, /id="golf-arrow"/);
});

test('a re-entered round re-arms its start card and results reach the locker', () => {
  const game = source('../public/js/desk-golf.js');
  // destroy() retires the start card, so the next instance must bring it back
  // instead of opening onto an empty course with no way to begin.
  assert.match(game, /this\.el\.start\.hidden = false;/);
  assert.match(game, /this\.el\.hud\.hidden = true;/);
  assert.match(game, /this\.el\.startBtn\.disabled = true;/);

  const main = source('../public/js/main.js');
  assert.match(main, /sport: 'golf'/);
  assert.match(main, /sport: 'hockey'/);
  assert.match(main, /onEnd: \(summary\) => finishHockey\(summary\)/);

  const accounts = source('../lib/accounts.js');
  assert.match(accounts, /SPORTS = \['tennis', 'flight', 'race', 'isles', 'hoops', 'golf', 'hockey', 'golf-scramble'\]/);
});
