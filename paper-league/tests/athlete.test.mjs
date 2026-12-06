import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ATHLETE_LOOKS, BASIC_AVATARS, HEAD_FOLDS, HEAD_SHAPES, JERSEY_CUTS, EMBLEMS,
  lookById, resolveLook, lookCard, shirtName, printedName,
} from '../shared/athlete-looks.js';
import {
  ATHLETE_ATTACHMENTS, ATHLETE_JOINTS, ATHLETE_PARTS, RIG_BODY,
  defaultAthletePose, rigReport, solveAthleteSkeleton,
} from '../shared/athlete-rig.js';
import {
  ATHLETE_ACTIONS, sampleAction, sampleActionProgress, blendPose,
} from '../shared/athlete-motion.js';

test('six animal cutouts, one per printed look', () => {
  assert.equal(ATHLETE_LOOKS.length, 6);
  assert.equal(BASIC_AVATARS, 6);
  assert.deepEqual(ATHLETE_LOOKS.map((l) => l.id), ['crane', 'fox', 'frog', 'rabbit', 'moth', 'tortoise']);
  assert.equal(new Set(ATHLETE_LOOKS.map((l) => l.label)).size, 6);
  for (const look of ATHLETE_LOOKS) {
    assert.equal(look.blurb.length > 0, true, look.id);
    assert.equal(HEAD_SHAPES.includes(look.head), true, look.id);
    assert.equal(HEAD_FOLDS.includes(look.back), true, look.id);
    assert.equal(JERSEY_CUTS.includes(look.jersey), true, look.id);
    assert.equal(EMBLEMS.includes(look.emblem), true, look.id);
    assert.equal(Number.isInteger(look.number), true, look.id);
    assert.equal(look.neck > 0, true, look.id);
  }
});

test('a look resolves by look, by the legacy species field, or to the crane', () => {
  assert.equal(lookById('fox').label, 'Fox');
  assert.equal(resolveLook({ look: 'frog' }).id, 'frog');
  assert.equal(resolveLook({ species: 'rabbit' }).id, 'rabbit');
  assert.equal(resolveLook({}).id, 'crane');
  const card = lookCard({ species: 'moth', palette: 5, number: 99, name: 'Moth', hand: 'left' });
  assert.equal(card.id, 'moth');
  assert.equal(card.palette, 5);
  assert.equal(card.number, 99);
  assert.equal(card.name, 'MOTH');
  assert.equal(card.hand, 'left');
  // The look's own printed number is only a fallback.
  assert.equal(lookCard({ look: 'fox' }).number, 3);
});

test('the shirt name is the chosen handle, sanitized and capped', () => {
  assert.equal(shirtName('look test7'), 'LOOK TEST7');
  assert.equal(shirtName(''), 'PAPER');
  assert.equal(shirtName('', 'Crane'), 'CRANE');
  assert.equal(shirtName('a'.repeat(30)).length, 16);
  assert.equal(shirtName('look_test7'), 'LOOK_TEST7');
  assert.equal(lookCard({ handle: 'looktest7', name: 'Crane' }).name, 'CRANE');
  assert.equal(printedName({ handle: 'looktest7', name: 'Rookie' }), 'LOOKTEST7');
  assert.equal(printedName({ handle: 'looktest7', name: 'Crane' }), 'CRANE');
  assert.equal(printedName({ handle: 'looktest7', name: 'Fox' }), 'FOX');
  assert.equal(printedName({ handle: 'looktest7', name: 'Star' }), 'STAR', 'a custom shirt name wins');
});

test('the parented rig has every joint and both prop attachments', () => {
  const report = rigReport();
  assert.equal(report.parts, 20);
  assert.deepEqual(report.roots, ['Root']);
  assert.deepEqual(report.leaves.sort(), ['FootL', 'FootR', 'HandL', 'HandR', 'Head'].sort());
  assert.equal(ATHLETE_JOINTS.length, Object.keys(ATHLETE_PARTS).length);
  for (const name of ATHLETE_JOINTS) {
    const parent = ATHLETE_PARTS[name].parent;
    if (parent) assert.equal(Boolean(ATHLETE_PARTS[parent]), true, `${name} parent`);
  }
  assert.equal(ATHLETE_ATTACHMENTS.ball.part, 'HandR');
  assert.equal(ATHLETE_ATTACHMENTS.racket.part, 'HandR');
  assert.equal(ATHLETE_ATTACHMENTS.guide.part, 'HandL');
  assert.equal(ATHLETE_ATTACHMENTS.backNumber.part, 'Torso');
});

test('the renderer prints the look number on the shell, not a hardcoded 17', () => {
  const source = readFileSync(new URL('../public/js/avatar.js', import.meta.url), 'utf8');
  assert.equal(source.includes('String(17)'), false);
  assert.match(source, /drawShell\(ctx, sk, p, view, detail, number, playerName\)/);
});

test('the renderer draws the resolved player name on the jersey', () => {
  const source = readFileSync(new URL('../public/js/avatar.js', import.meta.url), 'utf8');
  assert.match(source, /const playerName = printedName\(avatar \|\| \{\}, look\.label\)/);
  assert.match(source, /textOnPaper\(ctx, playerName, chest\.x, chest\.y - 0\.16/);
  assert.match(source, /drawUnfoldCard\(ctx, look, p, u, number, flip, playerName\)/);
  const hoops = readFileSync(new URL('../public/js/hoops.js', import.meta.url), 'utf8');
  assert.match(hoops, /avatar: seat \? \{ \.\.\.seat, handle \} : seat/);
});

test('the locker and phone carry the account handle into the painted avatar', () => {
  const main = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  const phone = readFileSync(new URL('../public/js/controller.js', import.meta.url), 'utf8');
  assert.match(main, /state\.draft = \{/);
  assert.match(main, /handle: profile\.handle,/);
  assert.match(main, /name: placeholder \|\| !storedName \? profile\.handle : storedName/);
  assert.match(main, /avatar: defaultAvatar\(handle\)/);
  assert.match(phone, /paintMini\(\{ \.\.\.profile\.avatar, handle: profile\.handle \}/);
});

test('the primary tennis entry waits for its room before starting', () => {
  const source = readFileSync(new URL('../public/js/main.js', import.meta.url), 'utf8');
  assert.match(source, /async function playTennis\(\)[\s\S]{0,600}await ensureRoom\(\)/);
});

test('both hands expose a ball and racket attachment for a left-handed account', () => {
  const sk = solveAthleteSkeleton(defaultAthletePose());
  for (const key of ['ball', 'ballL', 'racket', 'racketL']) {
    assert.equal(Number.isFinite(sk[key].x) && Number.isFinite(sk[key].y), true, `${key} is a point`);
  }
  assert.ok(sk.ballL.x < sk.ball.x, 'the left prop sits on the left hand');
  assert.ok(sk.racketL.x < sk.racket.x, 'the left racket sits on the left hand');
});

test('bending the knees moves the hips but leaves both soles planted', () => {
  const straight = solveAthleteSkeleton(defaultAthletePose({ crouch: 0 }));
  const bent = solveAthleteSkeleton(defaultAthletePose({ crouch: 0.45 }));
  assert.ok(bent.hips.y < straight.hips.y, 'hips drop');
  assert.equal(bent.footL.y, RIG_BODY.footHeight);
  assert.equal(bent.footR.y, RIG_BODY.footHeight);
  assert.equal(bent.footL.x, straight.footL.x);
  assert.equal(bent.footR.x, straight.footR.x);
  assert.ok(bent.kneeL.y > bent.hips.y - 0.37, 'knee stays on the thigh chain');
});

test('a lifted foot is the only foot that can leave the floor', () => {
  const pose = solveAthleteSkeleton(defaultAthletePose({ liftL: 0.12 }));
  assert.ok(pose.footL.y > RIG_BODY.footHeight);
  assert.equal(pose.footR.y, RIG_BODY.footHeight);
});

test('the authored clips cover the sports and hand off cleanly', () => {
  const required = [
    'idle', 'hoopsReady', 'hoopsShot', 'swish', 'miss', 'sidestep',
    'tennisSplit', 'forehand', 'backhand', 'serve', 'lunge',
    'pilot', 'brace', 'unfold',
  ];
  for (const name of required) {
    assert.ok(ATHLETE_ACTIONS[name], name);
    const a = sampleAction(name, 0);
    assert.equal(a.action, name);
    assert.equal(Number.isFinite(a.crouch ?? 0), true, `${name} crouch`);
    assert.ok(ATHLETE_ACTIONS[name].beats.load <= ATHLETE_ACTIONS[name].beats.snap);
    assert.ok(ATHLETE_ACTIONS[name].beats.snap <= ATHLETE_ACTIONS[name].beats.settle);
  }
  // A loop wraps at its duration; a one-shot clamps at its settle beat.
  const idle = sampleAction('idle', 2.4);
  const idleStart = sampleAction('idle', 0);
  assert.equal(idle.crouch, idleStart.crouch);
  const shotEnd = sampleAction('hoopsShot', 99);
  const shotSettle = sampleAction('hoopsShot', ATHLETE_ACTIONS.hoopsShot.duration);
  assert.equal(shotEnd.armR, shotSettle.armR);
  // Progress sampling is the same curve as time sampling.
  const progress = sampleActionProgress('forehand', 0.5);
  const byTime = sampleAction('forehand', 0.5 * ATHLETE_ACTIONS.forehand.duration);
  assert.equal(progress.armR, byTime.armR);
  // A blend keeps the endpoints exact.
  const a = sampleAction('idle', 0.2);
  const b = sampleAction('serve', 0.4);
  assert.equal(blendPose(a, b, 0).armR, a.armR);
  assert.equal(blendPose(a, b, 1).armR, b.armR);
});

test('the unfold card uses the same printed number and emblem as the look', () => {
  const card = lookCard({ look: 'tortoise', number: 33 });
  assert.equal(card.number, 33);
  assert.equal(card.emblem, 'diamond');
  // Every action has a finite settle beat, including the card rise.
  assert.equal(ATHLETE_ACTIONS.unfold.beats.settle, ATHLETE_ACTIONS.unfold.duration);
});

test('all six looks can be stored through the legacy species field', async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'paper-league-athlete-'));
  const accounts = await import('../lib/accounts.js');
  for (const [index, look] of ATHLETE_LOOKS.entries()) {
    const { profile } = await accounts.register({
      handle: `look${index}`,
      pin: '1234',
      avatar: { species: look.id, palette: index, number: look.number, name: look.label },
    });
    assert.equal(profile.avatar.species, look.id);
    assert.equal(profile.avatar.number, look.number);
    assert.equal(profile.avatar.palette, index);
  }
});
