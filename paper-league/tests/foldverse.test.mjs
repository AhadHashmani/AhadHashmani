import test from 'node:test';
import { LOOK_IDS, FRIEND_SLUGS } from '../shared/athlete-looks.js';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const read = (p) => readFileSync(new URL(p, here), 'utf8');

const app = read('../kaleydo/src/tv/chars/foldverse.ts');
const rig = read('../kaleydo/src/tv/chars/rig.ts');
const base = read('../kaleydo/src/tv/worlds/base.ts');
const games = read('../kaleydo/src/tv/app.ts');
const flow = read('../kaleydo/src/tv/flow.ts');
const server = read('../server.js');
const phone = read('../public/controller.html');
const generator = read('../tools/build-foldverse-friends.mjs');
const blender = read('../blender/foldverse-friends.py');

const SPORTS = ['tennis', 'bowling', 'duel', 'archery', 'baseball'];
const SLUGS = [
  'pip-the-fox',
  'waddles-the-penguin',
  'stilts-the-crane',
  'hops-the-rabbit',
  'bruno-the-bear',
];

test('five Foldverse friends, one per Kaleydo sport', () => {
  assert.equal(SPORTS.length, 5);
  for (const sport of SPORTS) assert.match(app, new RegExp(`${sport}: \\{`), sport);
  for (const slug of SLUGS) {
    assert.match(app, new RegExp(`slug: '${slug}'`), slug);
    assert.ok(existsSync(new URL(`../public/assets/blender/foldverse/${slug}.glb`, here)), slug);
  }
});

test('every friend GLB is a paper animal with all four clips', () => {
  assert.deepEqual(Object.keys(FRIEND_SLUGS).sort(), [...LOOK_IDS].sort());
  assert.equal(new Set(Object.values(FRIEND_SLUGS)).size, LOOK_IDS.length);
  for (const slug of new Set([...SLUGS, ...Object.values(FRIEND_SLUGS)])) {
    assert.ok(app.includes(`slug: '${slug}'`));
    const glb = readFileSync(new URL(`../public/assets/blender/foldverse/${slug}.glb`, here));
    assert.equal(glb.toString('utf8', 0, 4), 'glTF');
    const length = glb.readUInt32LE(12);
    const json = JSON.parse(glb.subarray(20, 20 + length).toString('utf8'));
    assert.deepEqual(json.animations.map((a) => a.name).sort(), ['celebrate', 'idle', 'move', 'swing'], slug);
    for (const node of ['Body', 'Head', 'ArmL', 'ArmR', 'LegL', 'LegR', 'Tail']) {
      assert.ok(json.nodes.some((n) => n.name === node), `${slug} has ${node}`);
    }
    assert.ok(json.materials.length >= 3, `${slug} has paper materials`);
  }
});

test('the rig attaches its friend, animates it from the pose and disposes it', () => {
  assert.match(rig, /equipFoldverse\(this, this\.sport\)/);
  assert.match(rig, /updateFoldverse\(this, Math\.min\(0\.08/);
  assert.match(rig, /disposeFoldverse\(this\)/);
  assert.match(rig, /public sport: FoldverseSport/);
  assert.match(app, /\/assets\/blender\/foldverse\/\$\{friend\.slug\}\.glb/);
});

test('each sport maps to its own friend, with its own quips', () => {
  const expected = {
    tennis: 'pip-the-fox',
    bowling: 'waddles-the-penguin',
    duel: 'hops-the-rabbit',
    archery: 'stilts-the-crane',
    baseball: 'bruno-the-bear',
  };
  for (const [sport, slug] of Object.entries(expected)) {
    const block = app.match(new RegExp(`  ${sport}: \\{([\\s\\S]*?)\\n  \\}`))?.[1] ?? '';
    assert.match(block, new RegExp(`slug: '${slug}'`), sport);
    const quips = block.match(/quips: \[([\s\S]*?)\]/)?.[1] ?? '';
    assert.ok(quips.split('\n').filter((line) => line.trim().startsWith("'")).length >= 2, `${sport} has quips`);
  }
});

test('the world converts when its venue arrives and dresses its athletes', () => {
  assert.match(base, /new Rig\(l, this\.kit, this\.sport as FoldverseSport\)/);
  // a rebuilt rig in the lanes starts with its racket already put away
  assert.match(base, /if \(this\.sport === 'bowling'\) r\.racket\.visible = false/);
  // a world converts when its venue arrives (the lanes on a court, the range in
  // a park): its athletes put on that sport's friend
  assert.match(base, /setFoldverseSport\(r, sport as FoldverseSport\)/);
  assert.match(app, /export function setFoldverseSport/);
  for (const start of ['startBowling', 'startDuel', 'startArchery', 'startBaseball', 'startMatch']) {
    assert.match(games, new RegExp(`${start}\\(`), start);
  }
});

test('each Kaleydo game opens with a Foldverse quip', () => {
  for (const sport of SPORTS) assert.match(flow, new RegExp(`foldverseQuip\\('${sport}'\\)`), sport);
  assert.match(flow, /import \{ foldverseQuip \} from '\.\/chars\/foldverse'/);
});

test('the phone page hosts the exact Kaleydo remote from our phone link', () => {
  assert.match(server, /isPartyRoom\(room\) \? `room=\$\{room\}` : 'kaleydo=1'/);
  assert.match(phone, /get\('kaleydo'\) === '1'/);
  assert.match(phone, /location\.replace\('\/kaleydo\/controller\.html'/);
});

test('the Blender source mirrors the exported friends', () => {
  for (const slug of SLUGS) assert.match(blender, new RegExp(`slug="${slug}"`), slug);
  assert.match(blender, /export_animations=True/);
  assert.match(generator, /GLTFExporter/);
});

test('golf grip anchors and materials are present on every locker friend', () => {
  for (const slug of new Set([...SLUGS, ...Object.values(FRIEND_SLUGS)])) {
    const glb = readFileSync(new URL(`../public/assets/blender/foldverse/${slug}.glb`, here));
    const { nodes } = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
    for (const name of ['Chest', 'ArmLPaw', 'ArmRPaw']) {
      assert.ok(Number.isInteger(nodes.find(n => n.name === name)?.mesh), slug + ' ' + name);
    }
  }
});
