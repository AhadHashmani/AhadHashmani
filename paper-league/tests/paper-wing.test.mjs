import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildWingClips, WING_TRACKS } from '../public/js/paper-wing-clips.js';

test('the wing clips are built with the expected channels and durations', () => {
  const clips = buildWingClips(THREE);
  assert.deepEqual(Object.keys(clips), Object.keys(WING_TRACKS));
  assert.equal(clips.bankLeft.duration, WING_TRACKS.bankLeft.duration);
  assert.deepEqual(
    clips.bankLeft.tracks.map((track) => track.name).sort(),
    ['fin.rotation[y]', 'left.rotation[z]', 'right.rotation[z]'],
  );
  assert.equal(clips.crumple.tracks[0].times.length, 3);
});

test('an AnimationMixer binds the wing tracks to the named paper nodes', () => {
  const root = new THREE.Group();
  for (const name of ['left', 'right', 'fin']) {
    const node = new THREE.Group();
    node.name = name;
    root.add(node);
  }
  const clips = buildWingClips(THREE);
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clips.bankLeft);
  action.play();
  mixer.update(0.35);
  const left = root.getObjectByName('left');
  const right = root.getObjectByName('right');
  assert.ok(left.rotation.z > 0.07, `left wing should fold, got ${left.rotation.z}`);
  assert.ok(right.rotation.z < -0.05, `right wing should fold, got ${right.rotation.z}`);
});
