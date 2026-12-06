import test from 'node:test';
import assert from 'node:assert/strict';
import { wingClipFor } from '../public/js/paper-wing-state.js';

test('the plane picks a wing clip from speed, bank and crash state', () => {
  assert.equal(wingClipFor('ready', { speed: 0, roll: 0 }), 'level');
  assert.equal(wingClipFor('flying', { speed: 4, roll: 0 }), 'level');
  assert.equal(wingClipFor('flying', { speed: 4, roll: 0.3 }), 'bankLeft');
  assert.equal(wingClipFor('flying', { speed: 4, roll: -0.3 }), 'bankRight');
  assert.equal(wingClipFor('flying', { speed: 2, roll: 0 }), 'stall');
  assert.equal(wingClipFor('crashed', { speed: 4, roll: 0 }), 'crumple');
});
