import test from 'node:test';
import assert from 'node:assert/strict';

import { DEATH_QUIPS } from '../shared/quips.js';
import { LOADING_MESSAGES } from '../shared/loading.js';
import { RIVAL_NAMES } from '../shared/rivals.js';
import { ACHIEVEMENTS } from '../shared/achievements.js';

test('the death quips are the exact requested copy', () => {
  assert.deepEqual(DEATH_QUIPS, [
    "You've been folded.",
    'Rest in Pieces.',
    'Skill issue? More like sheet issue.',
    'Your plans have been scrapped.',
    'Sent to the recycling bin.',
    "You couldn't handle the crease.",
    'Absolutely shredded.',
    'Folded under pressure.',
    'You had one sheet to live.',
    'Your career is paper thin.',
    "You've been permanently uncreased.",
    'Return to sender.',
    "You've been turned into homework.",
    'Reduced to confetti.',
    'Consider yourself stationery.',
  ]);
});

test('the loading messages are the exact requested copy', () => {
  assert.deepEqual(LOADING_MESSAGES, [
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
  ]);
});

test('the five AI rivals keep their names, first and in order', () => {
  assert.deepEqual(RIVAL_NAMES.slice(0, 5), [
    'Foldemort',
    'Crease Witherspoon',
    'Dwayne "the paper" Johnson',
    'Ron Creasely',
    'HOLY sheet',
  ]);
  assert.equal(new Set(RIVAL_NAMES).size, RIVAL_NAMES.length);
});

test('all fifteen achievements keep their exact names and descriptions', () => {
  assert.equal(ACHIEVEMENTS.length, 15);
  assert.deepEqual(
    ACHIEVEMENTS.map(({ name, desc }) => [name, desc]),
    [
      ['First Fold', 'Complete your first game'],
      ['Holy Sheet!', 'Win with 1 HP remaining'],
      ['Paper Chaser', 'Collect 1,000 coins'],
      ['Fold Blooded', 'Eliminate 100 players'],
      ['Certified Sheet Disturber', 'Eliminate three players in five seconds'],
      ['Water You Doing?', 'Fall into water ten times'],
      ['Fold Digger', 'Unlock a legendary skin'],
      ['Origami Mommy', 'Revive 50 teammates'],
      ['Unfoldable', 'Win ten consecutive games'],
      ['Paper Trail', 'Travel 100 km'],
      ['Office Supplies', 'Collect every basic avatar'],
      ['Touch Grass, Not Paper', 'Play for 100 hours'],
      ['Academic Weapon', 'Complete every tutorial'],
      ['Not Worth the Paper', 'Lose within five seconds'],
      ['The Foldfather', 'Reach maximum level'],
    ],
  );
});
