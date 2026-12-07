import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DESK_GOLF, GOLF_CLUBS, aimVector, bearingTo, clubAt, clubById, cycleClub, formatDistance, relativeBearing, scoreName, suggestClub,
} from '../shared/desk-golf.js';
import { COURSE, COURSE_PAR, HOLE_COUNT, PALETTE } from '../shared/golf-course.js';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the course: nine named holes on two floors, pars totalling 36', () => {
  assert.equal(DESK_GOLF.holes, 9);
  assert.equal(HOLE_COUNT, 9);
  assert.deepEqual(COURSE.map((h) => h.name), [
    'Reception Warm-Up', 'Cubicle Dogleg', 'Breakroom Spill', 'Going Up', 'Copy Room Carry',
    'Filing Cabinet Canyon', 'Vent Draft', 'Boardroom Negotiations', 'Executive Sign-Off',
  ]);
  assert.deepEqual(COURSE.map((h) => h.par), [3, 4, 4, 3, 4, 5, 3, 5, 5]);
  assert.equal(COURSE_PAR, 36);
  assert.deepEqual(COURSE.map((h) => h.floor), [1, 1, 1, 1, 2, 2, 2, 2, 2]);
  assert.equal(COURSE[3].cutscene, 'elevator');
  assert.equal(COURSE.filter((h) => h.cutscene).length, 1);
});

test('four club roles with sane relative tuning', () => {
  assert.deepEqual(GOLF_CLUBS.map((c) => c.id), ['driver', 'iron', 'wedge', 'putter']);
  const [d, i, w, p] = GOLF_CLUBS;
  assert.ok(d.maxSpeed > i.maxSpeed && i.maxSpeed > w.maxSpeed && w.maxSpeed > p.maxSpeed);
  assert.ok(w.launch > i.launch && i.launch > d.launch);
  assert.equal(p.launch, 0);
  assert.ok(p.spread < w.spread);
  assert.equal(clubById('wedge').name, 'Wedge');
  assert.equal(clubAt(5).id, 'iron');
  assert.equal(cycleClub(3), 0);
  assert.equal(cycleClub(0, -1), 3);
});

test('club suggestions follow the lie and the shot ahead', () => {
  assert.equal(suggestClub({ distance: 4, rise: 0, onGreen: true }), 'putter');
  assert.equal(suggestClub({ distance: 12, rise: 0.45, lip: true }), 'wedge');
  assert.equal(suggestClub({ distance: 40 }), 'driver');
  assert.equal(suggestClub({ distance: 22 }), 'iron');
  assert.equal(suggestClub({ distance: 22, lowCeiling: true }), 'driver');
});

test('aim convention and office distances', () => {
  assert.deepEqual(aimVector(0), { x: 0, y: 0, z: -1 });
  assert.equal(bearingTo({ x: 0, z: 0 }, { x: 10, z: 0 }), Math.PI / 2);
  assert.ok(Math.abs(relativeBearing(Math.PI * 2.1, 0) - Math.PI * 0.1) < 1e-12);
  assert.equal(formatDistance(34.5), '3.5 m');
  assert.equal(formatDistance(4.2), '42 cm');
  assert.equal(scoreName(1, 3), 'HOLE IN ONE');
  assert.equal(scoreName(3, 4), 'BIRDIE');
  assert.equal(scoreName(5, 4), 'BOGEY');
});

test('players are distinguishable by more than colour', () => {
  assert.notEqual(PALETTE.p1.accessory, PALETTE.p2.accessory);
  assert.notEqual(PALETTE.p1.pattern, PALETTE.p2.pattern);
  assert.notEqual(PALETTE.p1.label, PALETTE.p2.label);
});

test('the screen build wires the shared rules, swing, physics and course', () => {
  const game = source('../public/js/desk-golf.js');
  for (const mod of ['golf-match', 'golf-swing', 'golf-physics', 'golf-course', 'desk-golf']) {
    assert.match(game, new RegExp(`from '/shared/${mod}\\.js'`));
  }
  assert.match(game, /M\.commitShot\(/);
  assert.match(game, /M\.impact\(/);
  assert.match(game, /M\.resolveShot\(/);
  assert.match(game, /M\.advanceHole\(/);
  assert.match(game, /S\.pointerDown\(/);
  assert.match(game, /S\.spaceDown\(/);
  assert.match(game, /setPointerCapture/);
  assert.match(game, /addEventListener\('blur'/);
  const scene = source('../public/js/golf/elevator.js');
  assert.match(scene, /So\.\.\. moving up in the company\?/);
  assert.match(scene, /I was hoping for a raise\./);
  assert.match(scene, /There it is\./);
  const page = source('../public/index.html');
  for (const id of ['golf-canvas', 'golf-hud', 'gh-clubs', 'gh-meter', 'golf-card', 'golf-caption', 'golf-settings', 'golf-start-btn']) {
    assert.match(page, new RegExp(`id="${id}"`));
  }
});

test('results reach the locker for both seats, and the copied party sports keep their rules', () => {
  const main = source('../public/js/main.js');
  assert.match(main, /sport: 'golf'/);
  assert.match(main, /onEnd: \(summary\) => finishGolf\(summary\)/);
  assert.match(main, /onEnd: \(summary\) => finishHockey\(summary\)/);
  const accounts = source('../lib/accounts.js');
  assert.match(accounts, /SPORTS = \['tennis', 'flight', 'race', 'isles', 'hoops', 'golf', 'hockey'\]/);
  const hockey = source('../public/js/party/airhockey.js');
  assert.match(hockey, /const WIN_SCORE = 7;/);
  const party = source('../public/js/party/golf.js');
  assert.match(party, /const CAPTURE_SPEED = 3\.4;/);
  assert.equal((party.match(/\{ par:/g) || []).length, 9);
});
