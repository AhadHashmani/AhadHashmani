import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAPER_CLIPS,
  Hinge,
  PaperRig,
  rigFor,
  sampleClip,
  sampleTrack,
} from '../public/js/paper-motion.js';

test('clip sampling interpolates between authored keys and holds the ends', () => {
  const points = [[0, 0], [1, 1], [2, -1]];
  assert.equal(sampleTrack(points, -1), 0);
  assert.equal(sampleTrack(points, 0.5), 0.5);
  assert.equal(sampleTrack(points, 1.5), 0);
  assert.equal(sampleTrack(points, 9), -1);
});

test('looping clips wrap and non-looping clips clamp', () => {
  const start = sampleClip('idle', 0);
  const wrapped = sampleClip('idle', PAPER_CLIPS.idle.duration);
  assert.deepEqual(wrapped, start);
  const swingEnd = sampleClip('swing', 99);
  assert.equal(swingEnd.armR, PAPER_CLIPS.swing.tracks.armR.at(-1)[1]);
});

test('every looping clip has matching first and last keys', () => {
  for (const [name, clip] of Object.entries(PAPER_CLIPS)) {
    if (!clip.loop) continue;
    for (const [channel, points] of Object.entries(clip.tracks)) {
      assert.equal(points[0][1], points.at(-1)[1], `${name}.${channel} should loop cleanly`);
    }
  }
});

test('same-named athletes get separate rigs when the renderer supplies a seat key', () => {
  const a = rigFor({ name: 'Rookie' }, 'slot:0:Rookie');
  const b = rigFor({ name: 'Rookie' }, 'slot:1:Rookie');
  assert.notEqual(a, b);
  assert.equal(rigFor({ name: 'Rookie' }, 'slot:0:Rookie'), a);
});

test('a hinge chases its target with damping and settles', () => {
  const hinge = new Hinge({ rest: 0, stiffness: 160, length: 0.3, damping: 0.8 });
  for (let i = 0; i < 120; i += 1) hinge.step(1, 1 / 60);
  assert.ok(hinge.angle > 0.9 && hinge.angle < 1.1, `angle ${hinge.angle}`);
  const moved = Math.abs(hinge.velocity);
  assert.ok(moved < 0.2, `velocity ${moved}`);
  assert.ok(hinge.fold > 0, 'a hard bend should leave a visible crease');
});

test('a hinge remembers a little of its fold after release', () => {
  const hinge = new Hinge({ rest: 0, stiffness: 120, length: 0.3, damping: 0.72 });
  for (let i = 0; i < 20; i += 1) hinge.step(1.4, 1 / 60);
  const crease = hinge.fold;
  assert.ok(crease > 0.2, `crease ${crease}`);
  for (let i = 0; i < 30; i += 1) hinge.step(0, 1 / 60);
  assert.ok(hinge.memory > 0, 'paper keeps a set');
  assert.ok(hinge.fold < crease, 'the set relaxes once the hinge opens');
});

test('the shared rig adds follow-through without changing the requested pose', () => {
  const rig = new PaperRig();
  const target = { armR: 1.2, armL: -0.5, lean: 0.3, squash: 0.2, legs: 3, racket: true };
  let pose = target;
  for (let i = 0; i < 40; i += 1) pose = rig.follow(target, 1 / 60);
  for (const key of ['armR', 'armL', 'lean', 'squash']) {
    assert.ok(Math.abs(pose[key] - target[key]) < 0.2, `${key} should follow the target`);
  }
  assert.equal(pose.legs, 3);
  assert.equal(pose.racket, true);
  assert.ok(pose.fold && typeof pose.fold.armR === 'number');
});
