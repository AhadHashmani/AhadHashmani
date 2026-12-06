/**
 * The Blender paper athlete: the checked-in GLB, its clip data and the files
 * that load it.
 *
 * The tests read the GLB the same way a loader does (the JSON chunk of the
 * binary container), so a stale asset or a renamed clip fails here before a
 * browser ever asks for the model.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PAPER_ATHLETE } from '../shared/paper-athlete.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (rel) => path.join(root, rel);
const glbPath = file('public/assets/blender/paper-athlete.glb');
const glb = fs.readFileSync(glbPath);

function jsonChunk(buffer) {
  assert.equal(buffer.subarray(0, 4).toString('ascii'), 'glTF', 'GLB magic');
  assert.equal(buffer.readUInt32LE(4), 2, 'glTF 2.0');
  assert.equal(buffer.readUInt32LE(8), buffer.length, 'GLB length matches the header');
  const length = buffer.readUInt32LE(12);
  assert.equal(buffer.readUInt32LE(16), 0x4e4f534a, 'first chunk is JSON');
  const json = JSON.parse(buffer.subarray(20, 20 + length).toString('utf8'));
  const binOffset = 20 + length;
  if (binOffset < buffer.length) {
    assert.equal(buffer.readUInt32LE(binOffset + 4), 0x004e4942, 'second chunk is BIN');
  }
  return json;
}

const json = jsonChunk(glb);

test('the Blender export is checked in and small enough to load with the page', () => {
  assert.ok(fs.existsSync(glbPath), 'the GLB is committed');
  assert.ok(glb.length > 20_000, 'the model has geometry');
  assert.ok(glb.length < 2 * 1024 * 1024, 'the splash asset stays under two megabytes');
});

test('the GLB carries every joint and the paper root', () => {
  const names = new Set(json.nodes.map((node) => node.name));
  assert.ok(names.has(PAPER_ATHLETE.root), 'the PaperAthlete root');
  for (const joint of PAPER_ATHLETE.joints) {
    assert.ok(names.has(joint), `the ${joint} hinge is in the asset`);
  }
  assert.ok(json.nodes.length >= PAPER_ATHLETE.joints.length + 6, 'the card meshes came with the joints');
  const materials = new Set((json.materials || []).map((mat) => mat.name));
  for (const name of ['Paper Cream', 'Paper Edge', 'Paper Ink', 'Paper Accent']) {
    assert.ok(materials.has(name), `the ${name} material`);
  }
});

test('the five clips are the five names the stage plays', () => {
  const names = (json.animations || []).map((clip) => clip.name).sort();
  assert.deepEqual(names, [...PAPER_ATHLETE.clips].sort());
  assert.equal(json.animations.length, PAPER_ATHLETE.clips.length);
});

test('every clip folds at least ten joints and drives the hips', () => {
  for (const clip of json.animations) {
    const targets = clip.channels.map((channel) => json.nodes[channel.target.node].name);
    const joints = new Set(targets.filter((name) => PAPER_ATHLETE.joints.includes(name)));
    assert.ok(joints.size >= 10, `${clip.name} folds ${joints.size} joints`);
    assert.ok(
      clip.channels.some((channel) => json.nodes[channel.target.node].name === 'Hips' && channel.target.path === 'translation'),
      `${clip.name} moves the hips`,
    );
    for (const channel of clip.channels) {
      assert.ok(
        ['rotation', 'translation', 'scale'].includes(channel.target.path),
        `${clip.name} only writes TRS channels`,
      );
      const sampler = clip.samplers[channel.sampler];
      assert.ok(sampler && sampler.input !== undefined && sampler.output !== undefined, `${clip.name} sampler`);
      const input = json.accessors[sampler.input];
      assert.equal(input.max.length, 1, `${clip.name} time accessor`);
    }
  }
});

test('each clip is as long as the shared metadata says', () => {
  for (const clip of json.animations) {
    const times = clip.samplers.map((sampler) => json.accessors[sampler.input].max[0]);
    const longest = Math.max(...times);
    const shortest = Math.min(...clip.samplers.map((sampler) => json.accessors[sampler.input].min[0]));
    const expected = PAPER_ATHLETE.durations[clip.name];
    assert.ok(Math.abs(longest - expected) < 0.05, `${clip.name} ends at ${longest}, expected ${expected}`);
    assert.ok(shortest >= 0 && shortest < 0.05, `${clip.name} starts at zero`);
  }
});

test('the browser stage and the exporter parse', () => {
  for (const rel of ['public/js/paper-blender.js', 'tools/build-paper-athlete.mjs']) {
    assert.ok(fs.existsSync(file(rel)), `${rel} exists`);
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', file(rel)], { stdio: 'pipe' }), `${rel} parses`);
  }
  for (const rel of ['public/vendor/GLTFLoader.js', 'public/vendor/BufferGeometryUtils.js']) {
    assert.ok(fs.existsSync(file(rel)), `${rel} exists`);
    const body = fs.readFileSync(file(rel), 'utf8');
    assert.ok(body.includes("from '/vendor/three.module.js'"), `${rel} points at the vendored three`);
    assert.ok(!body.includes("from 'three'"), `${rel} has no bare three import left`);
  }
});

test('the Blender source names the same clips and joints', () => {
  const py = fs.readFileSync(file('blender/paper-athlete.py'), 'utf8');
  for (const clip of PAPER_ATHLETE.clips) {
    assert.ok(py.includes(`"${clip}"`), `blender/paper-athlete.py builds ${clip}`);
  }
  for (const joint of PAPER_ATHLETE.joints) {
    assert.ok(py.includes(`"${joint}"`), `blender/paper-athlete.py builds ${joint}`);
  }
});
