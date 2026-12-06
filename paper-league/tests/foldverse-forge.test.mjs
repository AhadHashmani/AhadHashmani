/**
 * Foldverse Forge wiring: every game uses the toolkit, every engine is still
 * vendored with its licence, and the map in the docs matches the shelf.
 *
 * The toolkit's own maths is covered by `foldverse-kit.test.mjs`; this file is
 * about the seams — a game that stops importing its effects, a vendor folder
 * that loses its licence, a doc that lists an engine that is no longer there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (rel) => path.join(root, rel);
const read = (rel) => fs.readFileSync(file(rel), 'utf8');
const exists = (rel) => fs.existsSync(file(rel));

const lock = JSON.parse(read('vendor/VENDOR.lock.json'));
const notices = read('vendor/THIRD_PARTY_NOTICES.md');
const vendorReadme = read('vendor/README.md');
const forgeDoc = read('docs/foldverse-forge.md');

test('all ten engines are vendored, pinned, licensed and mapped', () => {
  assert.equal(lock.engines.length, 10);
  const expected = [
    'jolt-physics', 'terrain3d', 'effekseer', 'godot-voxel', 'recastnavigation',
    'material-maker', 'ozz-animation', 'meshoptimizer', 'fastnoise2', 'the-forge',
  ];
  assert.deepEqual(lock.engines.map((e) => e.slug), expected);
  for (const engine of lock.engines) {
    assert.match(engine.commit, /^[0-9a-f]{7,40}$/, `${engine.slug} has a pinned commit`);
    assert.ok(engine.repo.startsWith('https://github.com/'), `${engine.slug} repo`);
    assert.ok(engine.webCounterpart.includes('public/js/fold/') || engine.webCounterpart.includes('kaleydo/src/'), `${engine.slug} web counterpart`);
    const dir = path.join('vendor/third_party', engine.slug);
    assert.ok(exists(dir), `${engine.slug} is on the shelf`);
    assert.ok(exists(path.join(dir, 'LICENSE')) || exists(path.join(dir, 'LICENSE.md')) || exists(path.join(dir, 'LICENSE.txt')) || exists(path.join(dir, 'License.txt')), `${engine.slug} keeps its licence`);
    assert.ok(notices.includes(engine.name), `${engine.slug} is in the notices`);
    assert.ok(vendorReadme.includes(engine.repo), `${engine.slug} is in the vendor map`);
    assert.ok(forgeDoc.includes(engine.name) || forgeDoc.includes(engine.slug), `${engine.slug} is in the Forge doc`);
  }
});

test('the shared toolkit exposes every module the games import', () => {
  const modules = ['noise', 'physics', 'fx', 'voxel', 'board', 'nav', 'terrain', 'materials', 'anim', 'meshopt', 'forge', 'fx3d', 'birds'];
  for (const name of modules) {
    assert.ok(exists(`public/js/fold/${name}.js`), `${name}.js is on disk`);
  }
  const forests = ['noise', 'physics', 'fx', 'voxel', 'nav', 'terrain', 'anim', 'meshopt', 'forge'];
  for (const name of forests) {
    const source = read(`public/js/fold/${name}.js`);
    assert.match(source, /vendor\/third_party|\.js|fold/i);
    assert.ok(source.length > 800, `${name}.js has real code`);
  }
});

test('each canvas game wires its effects and grade into the loop and the frame', () => {
  const games = [
    ['tennis', "from './fold/fx.js'", 'this.fold.update', 'this.fold.draw'],
    ['flight', "from './fold/fx.js'", 'this.fold.update', 'this.fold.draw'],
    ['race', "from './fold/fx.js'", 'this.fold.update', 'this.fold.draw'],
    ['hoops', "from './fold/fx.js'", 'this.fold.update', 'this.fold.draw'],
  ];
  for (const [name, importLine, updateLine, drawLine] of games) {
    const source = read(`public/js/${name}.js`);
    assert.ok(source.includes(importLine), `${name} imports the effect engine`);
    assert.ok(source.includes(updateLine), `${name} advances the effect engine`);
    assert.ok(source.includes(drawLine), `${name} draws the effect engine`);
    assert.ok(source.includes('PaperGrade'), `${name} uses the paper grade`);
    assert.ok(source.includes("burst('"), `${name} fires at least one preset`);
  }
});

test('the speciality integrations are in place', () => {
  const tennis = read('public/js/tennis.js');
  assert.ok(tennis.includes('createFlock') && tennis.includes('drawFlock'), 'tennis has the pigeon flock');
  assert.ok(tennis.includes("burst('creaseBoom'"), 'a perfect strike folds the air');

  const flight = read('public/js/flight.js');
  assert.ok(flight.includes('ridgeHeights') && flight.includes('drawRidge'), 'flight has the noise horizon');
  assert.ok(flight.includes("burst('tornado'"), 'the fold morph has a paper tornado');

  const hoops = read('public/js/hoops.js');
  assert.ok(hoops.includes('PaperBoard') && hoops.includes('chipBoard'), 'hoops has the destructible paper backboard');
  assert.ok(hoops.includes('this.board.chipAt'), 'the backboard actually fractures');
  assert.ok(hoops.includes('this.board.update'), 'the backboard folds itself back');
  assert.ok(hoops.includes('new PaperBoard'), 'the board is the reusable kit class');
  assert.ok(hoops.includes('boardChipPoint(shot)'), 'only a board clip dents the board');

  const isles = read('public/js/isles.js');
  assert.ok(isles.includes('FoldBurst3D'), 'isles has the 3D paper burst');
  assert.ok(isles.includes('this.fx3d.update(dt)'), 'the 3D burst advances');

  const race = read('public/js/race.js');
  assert.ok(race.includes('this.gradeFx.streaks'), 'race feeds its speed into the grade');
  assert.ok(race.includes("burst('paperFirework'"), 'the podium gets fireworks');
});

test('Kaleydo keeps the five sports and gains the screen-space paper overlay', () => {
  assert.ok(exists('kaleydo/src/tv/render/foldfx.ts'));
  const fx = read('kaleydo/src/tv/render/foldfx.ts');
  assert.ok(fx.includes('confetti') && fx.includes('crease') && fx.includes('ink'), 'all three paper vocabularies exist');
  assert.ok(fx.includes('pointer-events:none'), 'the overlay never takes a phone tap');
  const app = read('kaleydo/src/tv/app.ts');
  assert.ok(app.includes("from './render/foldfx'"), 'Kaleydo imports the overlay');
  assert.ok(app.includes('this.foldfx.update(realDt)'), 'the overlay advances every frame');
  for (const hook of ['e.type === \'point\'', "e.mark === 'strike'", 'e.ball.homeRun', 'e.points >= 10', 'e.type === \'splash\'']) {
    assert.ok(app.includes(hook), `Kaleydo reacts to ${hook}`);
  }
  const built = read('public/kaleydo/index.html');
  assert.ok(built.includes('/kaleydo/assets/'), 'the rebuilt Kaleydo copy is in public/');
});

test('the Forge doc names every module and every game it reaches', () => {
  for (const module of ['noise.js', 'physics.js', 'fx.js', 'voxel.js', 'board.js', 'nav.js', 'terrain.js', 'materials.js', 'anim.js', 'meshopt.js', 'forge.js']) {
    assert.ok(forgeDoc.includes(module), `${module} is documented`);
  }
  for (const game of ['Tennis', 'Flight', 'Paper Grand Prix', 'Paper Hoops', 'Paper Isles', 'Kaleydo World']) {
    assert.ok(forgeDoc.includes(game), `${game} is documented`);
  }
  assert.ok(read('NOTICE.md').includes('Foldverse Forge vendored engines'), 'NOTICE has the vendor section');
});
