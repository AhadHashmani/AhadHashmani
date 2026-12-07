import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RIG_HAND, RIG_PROPS, solveAthleteSkeleton,
} from '../shared/athlete-rig.js';
import { ATHLETE_ACTIONS, hoopsShotProgress, sampleActionProgress } from '../shared/athlete-motion.js';
import { PAPER_ATHLETE } from '../shared/paper-athlete.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('the ball surface sits on the palm in every shot pose, not its centre on the wrist', () => {
  for (let p = 0; p <= 1.0001; p += 0.05) {
    const sk = solveAthleteSkeleton(sampleActionProgress('hoopsShot', p));
    const r = RIG_PROPS.basketball;
    assert.ok(Math.abs(dist(sk.ball, sk.palmR) - r * RIG_HAND.grip) < 1e-9, `progress ${p.toFixed(2)}`);
    assert.equal(sk.ballRadius, r);
  }
  const tennis = solveAthleteSkeleton({ ballRadius: RIG_PROPS.tennis });
  assert.ok(Math.abs(dist(tennis.ball, tennis.palmR) - RIG_PROPS.tennis * RIG_HAND.grip) < 1e-9);
});

test('fingertips sit past the palm along the wrist, on both hands', () => {
  const sk = solveAthleteSkeleton({});
  for (const side of ['L', 'R']) {
    const hand = sk[`hand${side}`];
    assert.ok(Math.abs(dist(hand, sk[`fingertips${side}`]) - RIG_HAND.fingertips) < 1e-9);
    assert.ok(dist(hand, sk[`palm${side}`]) < RIG_HAND.fingertips);
  }
});

test('planted soles are on the floor through a crouch, and a lifted foot leaves it', () => {
  for (const crouch of [0, 0.2, 0.42]) {
    const sk = solveAthleteSkeleton({ crouch });
    assert.ok(Math.abs(sk.soleL.y) < 1e-9 && Math.abs(sk.soleR.y) < 1e-9, `crouch ${crouch}`);
  }
  const step = solveAthleteSkeleton({ liftL: 0.07 });
  assert.ok(step.soleL.y > 0.06);
  assert.ok(Math.abs(step.soleR.y) < 1e-9);
});

test('a held ball never plays past the set point, however long the lift', () => {
  const { beats, duration } = ATHLETE_ACTIONS.hoopsShot;
  const snap = beats.snap / duration;
  let last = 0;
  for (const gather of [0, 0.05, 0.1, 0.2, 0.6]) {
    const p = hoopsShotProgress({ held: true, gather });
    assert.ok(p >= last - 1e-9 && p <= beats.load / duration + 1e-9);
    last = p;
  }
  for (const lift of [0.01, 0.1, 0.42, 1, 5]) {
    const p = hoopsShotProgress({ held: true, gather: 1, lift });
    assert.ok(p >= last - 1e-9, `lift ${lift} keeps moving forward`);
    assert.ok(p < snap, `lift ${lift} stays before the snap`);
    last = p;
  }
});

test('the follow-through starts exactly at the snap on the accepted release', () => {
  const { beats, duration } = ATHLETE_ACTIONS.hoopsShot;
  assert.equal(hoopsShotProgress({ held: false, follow: 0 }), beats.snap / duration);
  assert.ok(hoopsShotProgress({ follow: 0.2 }) < beats.settle / duration);
  assert.ok(hoopsShotProgress({ follow: 2 }) <= 1);
});

test('the editable 3D asset carries the same ball socket, soles and shot clip', () => {
  assert.equal(PAPER_ATHLETE.attachments.ball, 'BallSocket');
  assert.equal(PAPER_ATHLETE.attachments.ballRadius, RIG_PROPS.basketball);
  assert.ok(PAPER_ATHLETE.joints.includes('BallSocket'));
  assert.ok(PAPER_ATHLETE.clips.includes('shoot'));
  const { beats, duration } = ATHLETE_ACTIONS.hoopsShot;
  assert.equal(PAPER_ATHLETE.durations.shoot, duration);
  assert.equal(PAPER_ATHLETE.beats.shoot.snap, beats.snap);
  assert.equal(PAPER_ATHLETE.beats.shoot.settle, beats.settle);
  const py = fs.readFileSync(new URL('../blender/paper-athlete.py', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../tools/build-paper-athlete.mjs', import.meta.url), 'utf8');
  for (const src of [py, js]) {
    assert.ok(src.includes('BallSocket') && /Sole\$?\{side\}Box/.test(src) && src.includes('shoot'));
  }
  const glb = fs.readFileSync(new URL('../public/assets/blender/paper-athlete.glb', import.meta.url));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
  const names = new Set(json.nodes.map((n) => n.name));
  for (const name of ['BallSocket', 'SoleLBox', 'SoleRBox']) assert.ok(names.has(name), name);
  assert.ok(json.animations.some((a) => a.name === 'shoot'));
});
