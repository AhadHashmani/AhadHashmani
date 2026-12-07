/**
 * Build the paper athlete's glTF 2.0 asset.
 *
 * The canonical source is `blender/paper-athlete.py`; Blender is not installed
 * on the build machine, so this script builds the same rig from the same
 * numbers with three's GLTFExporter and writes the checked-in GLB the browser
 * loads. Run it from the project root:
 *
 *   node tools/build-paper-athlete.mjs
 *
 * The names, clip lengths and loop flags all come from `shared/paper-athlete.js`
 * (which the browser stage also imports), so the asset and the game cannot
 * drift apart. Every joint is an empty node that carries one paper part; a
 * rotation folds the sheet at that hinge instead of bending a skinned tube.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAPER_ATHLETE } from '../shared/paper-athlete.js';

/** three's GLTFExporter still reaches for FileReader for its final buffers. */
class NodeFileReader {
  constructor() {
    this.result = null;
    this.onloadend = null;
    this.onerror = null;
  }

  readAsArrayBuffer(blob) {
    blob.arrayBuffer()
      .then((buffer) => {
        this.result = buffer;
        this.onloadend?.();
      })
      .catch((err) => this.onerror?.(err));
  }

  readAsDataURL(blob) {
    blob.arrayBuffer()
      .then((buffer) => {
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buffer).toString('base64')}`;
        this.onloadend?.();
      })
      .catch((err) => this.onerror?.(err));
  }
}
globalThis.FileReader = NodeFileReader;

const THREE = await import('three');
const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');

/* ── the paper kit ─────────────────────────────────────────────────────── */

const CREAM = '#f7edda';
// The cut edge is a clear step darker than the face, so every card reads as
// card stock with a visible thickness, not a flat-shaded box.
const EDGE = '#c9ad82';
const INK = '#2b2a38';
const ACCENT = '#ff6a3d';

function kit() {
  const make = (name, color, roughness = 0.94) => {
    const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, flatShading: true });
    mat.name = name;
    return mat;
  };
  return {
    cream: make('Paper Cream', CREAM),
    edge: make('Paper Edge', EDGE),
    ink: make('Paper Ink', INK, 0.82),
    accent: make('Paper Accent', ACCENT, 0.9),
  };
}

/** An empty hinge: a three group with no geometry, only a name and a pivot. */
function joint(parent, name, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

/**
 * A cut card: six box faces, cream on the front and back and a darker cut
 * edge on the four sides (BoxGeometry's material groups run +X, -X, +Y, -Y,
 * +Z, -Z).
 */
function card(parent, name, size, at, materials, { front = 'cream', side = 'edge' } = {}) {
  const [w, h, d] = size;
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    [materials[side], materials[side], materials[side], materials[side], materials[front], materials[front]],
  );
  mesh.name = name;
  mesh.position.set(at[0], at[1], at[2]);
  parent.add(mesh);
  return mesh;
}

/* ── the athlete ──────────────────────────────────────────────────────── */

function buildAthlete() {
  const m = kit();
  const paper = new THREE.Group();
  paper.name = PAPER_ATHLETE.root;

  // hips at 0.93 m: thigh 0.44 + shin 0.42 + foot 0.07 puts the soles on 0.
  const hips = joint(paper, 'Hips', 0, 0.93, 0);
  card(hips, 'HipsBox', [0.34, 0.20, 0.22], [0, 0.0, 0], m);

  const torso = joint(hips, 'Torso');
  card(torso, 'TorsoBox', [0.38, 0.52, 0.24], [0, 0.28, 0], m);
  // a jersey sash: the only saturated colour on the sheet
  card(torso, 'Sash', [0.09, 0.36, 0.02], [0.05, 0.30, 0.125], m, { front: 'accent', side: 'accent' });
  card(torso, 'Collar', [0.24, 0.05, 0.16], [0, 0.53, 0], m, { front: 'accent', side: 'accent' });

  const head = joint(torso, 'Head', 0, 0.58, 0.01);
  card(head, 'HeadBox', [0.26, 0.28, 0.26], [0, 0.14, 0], m);
  card(head, 'HairFold', [0.27, 0.035, 0.27], [0, 0.285, 0], m, { front: 'ink', side: 'edge' });
  card(head, 'EyeL', [0.034, 0.048, 0.012], [0.062, 0.16, 0.132], m, { front: 'ink', side: 'ink' });
  card(head, 'EyeR', [0.034, 0.048, 0.012], [-0.062, 0.16, 0.132], m, { front: 'ink', side: 'ink' });
  card(head, 'NoseFold', [0.035, 0.035, 0.02], [0, 0.085, 0.135], m, { front: 'edge', side: 'edge' });

  // the left arm (+X): shoulder → forearm → hand
  const armL = joint(torso, 'ArmL', 0.245, 0.455, 0);
  card(armL, 'ArmLBox', [0.125, 0.30, 0.135], [0, -0.14, 0], m);
  const forearmL = joint(armL, 'ForearmL', 0, -0.30, 0);
  card(forearmL, 'ForearmLBox', [0.11, 0.27, 0.12], [0, -0.125, 0], m);
  const handL = joint(forearmL, 'HandL', 0, -0.27, 0);
  card(handL, 'HandLBox', [0.105, 0.12, 0.105], [0, -0.05, 0], m);

  // the right arm (-X), with the paper racket hanging from its hand
  const armR = joint(torso, 'ArmR', -0.245, 0.455, 0);
  card(armR, 'ArmRBox', [0.125, 0.30, 0.135], [0, -0.14, 0], m);
  const forearmR = joint(armR, 'ForearmR', 0, -0.30, 0);
  card(forearmR, 'ForearmRBox', [0.11, 0.27, 0.12], [0, -0.125, 0], m);
  const handR = joint(forearmR, 'HandR', 0, -0.27, 0);
  card(handR, 'HandRBox', [0.105, 0.12, 0.105], [0, -0.05, 0], m);

  const racket = joint(handR, 'Racket', 0, -0.10, 0.02);
  card(racket, 'RacketHandle', [0.04, 0.24, 0.03], [0, -0.10, 0], m, { front: 'edge', side: 'edge' });
  card(racket, 'RacketThroat', [0.09, 0.08, 0.024], [0, -0.24, 0], m, { front: 'cream', side: 'edge' });
  // the head: a card disc whose face points down the court (+Z)
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.155, 0.155, 0.014, 16),
    [m.edge, m.cream, m.cream],
  );
  disc.name = 'RacketHead';
  disc.rotation.x = Math.PI / 2;
  disc.position.set(0, -0.385, 0);
  racket.add(disc);
  const string = (name, size, at) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), [m.ink, m.ink, m.ink, m.ink, m.ink, m.ink]);
    mesh.name = name;
    mesh.position.set(at[0], at[1], at[2]);
    racket.add(mesh);
  };
  for (let i = -1; i <= 1; i += 1) string(`StringV${i + 2}`, [0.006, 0.282, 0.006], [i * 0.062, -0.385, 0.009]);
  for (let i = -1; i <= 1; i += 1) string(`StringH${i + 2}`, [0.282, 0.006, 0.006], [0, -0.385 + i * 0.062, 0.009]);

  // The ball attachment: an empty on the palm side of the right hand, so a
  // basketball's surface sits on the palm. Games parent the ball here through
  // the gather and lift and let go of it on the accepted snap.
  joint(handR, 'BallSocket', 0, -0.07, 0.106 + 0.0525);

  // the legs, toeing out a little in the natural stance
  const leg = (side, x, toe) => {
    const thigh = joint(hips, `Thigh${side}`, x, 0, 0);
    card(thigh, `Thigh${side}Box`, [0.15, 0.44, 0.16], [0, -0.22, 0], m);
    const shin = joint(thigh, `Shin${side}`, 0, -0.44, 0);
    card(shin, `Shin${side}Box`, [0.13, 0.42, 0.14], [0, -0.21, 0], m);
    const foot = joint(shin, `Foot${side}`, 0, -0.42, 0);
    const shoe = card(foot, `Foot${side}Box`, [0.14, 0.075, 0.26], [0, -0.037, 0.045], m);
    shoe.rotation.y = toe;
    // A darker sole slab whose underside is the floor: heel and toe both
    // touch, so the planted foot reads as weight.
    const sole = card(foot, `Sole${side}Box`, [0.15, 0.018, 0.27], [0, -0.066, 0.045], m, { front: 'ink', side: 'ink' });
    sole.rotation.y = toe;
  };
  leg('L', 0.115, 0.08);
  leg('R', -0.115, -0.08);

  return paper;
}

/* ── poses ────────────────────────────────────────────────────────────── */

/** degrees to radians, for poses that read like a coach drew them */
const d = (deg) => (deg * Math.PI) / 180;

/** Every joint has an Euler rotation; the hips also move. */
const STANCE = {
  Hips: [0, 0, 0],
  Torso: [d(1), 0, 0],
  Head: [d(-1), 0, 0],
  ArmL: [d(3), 0, d(-7)],
  ForearmL: [d(-9), 0, 0],
  HandL: [0, 0, 0],
  ArmR: [d(3), 0, d(7)],
  ForearmR: [d(-9), 0, 0],
  HandR: [0, 0, 0],
  Racket: [d(5), 0, 0],
  ThighL: [d(1), 0, d(1)],
  ShinL: [d(2), 0, 0],
  FootL: [d(-2), 0, 0],
  ThighR: [d(1), 0, d(-1)],
  ShinR: [d(2), 0, 0],
  FootR: [d(-2), 0, 0],
};
const STANCE_HIPS = [0, 0.93, 0];

/** A ready stance, as offsets added to the natural stance. */
const READY = {
  Hips: [d(2), 0, 0],
  Torso: [d(11), 0, 0],
  Head: [d(-9), 0, 0],
  ArmL: [d(-28), 0, d(-9)],
  ForearmL: [d(-26), 0, 0],
  ArmR: [d(-28), 0, d(9)],
  ForearmR: [d(-26), 0, 0],
  Racket: [d(19), 0, 0],
  ThighL: [d(-13), 0, d(2)],
  ShinL: [d(29), 0, 0],
  FootL: [d(-16), 0, 0],
  ThighR: [d(-13), 0, d(-2)],
  ShinR: [d(29), 0, 0],
  FootR: [d(-16), 0, 0],
};
const READY_HIPS = [0, -0.03, 0];

const add = (a, b) => [a[0] + (b?.[0] || 0), a[1] + (b?.[1] || 0), a[2] + (b?.[2] || 0)];
const addPos = (a, b) => [a[0] + (b?.[0] || 0), a[1] + (b?.[1] || 0), a[2] + (b?.[2] || 0)];

/** The ready pose is the stance plus READY's offsets; a clip frame is that plus its own. */
function poseAt(base, baseHips, frame = {}, frameHips = [0, 0, 0]) {
  const rot = {};
  for (const name of PAPER_ATHLETE.joints) rot[name] = add(base[name] || [0, 0, 0], frame[name]);
  return { rot, hips: addPos(baseHips, frameHips) };
}

const READY_POSE = poseAt(STANCE, STANCE_HIPS, READY, READY_HIPS);

/** The five clips: [time, joint offsets, hip offset]. */
const FRAMES = {
  idle: [
    [0, {}, [0, 0, 0]],
    [0.5, { Torso: [d(2), d(2), 0], Head: [d(-2), d(3), 0], ArmL: [d(2), 0, d(-1)], ArmR: [d(2), 0, d(1)] }, [0, 0.006, 0]],
    [1, { Torso: [d(1), 0, 0] }, [0, -0.003, 0]],
    [1.5, { Torso: [d(2), d(-2), 0], Head: [d(-2), d(-3), 0], ArmL: [d(2), 0, d(-1)], ArmR: [d(2), 0, d(1)] }, [0, 0.006, 0]],
    [2, {}, [0, 0, 0]],
  ],
  ready: [
    [0, {}, [0, 0, 0]],
    [0.6, { Torso: [d(4), 0, 0], Head: [d(-2), 0, 0] }, [0, -0.008, 0]],
    [1.2, {}, [0, 0, 0]],
  ],
  swing: [
    [0, {}, [0, 0, 0]],
    [0.14, { Hips: [0, d(-14), 0], Torso: [d(3), d(-29), 0], Head: [0, d(14), 0], ArmR: [d(-31), 0, d(-20)], ForearmR: [d(-11), 0, 0] }, [0, 0, -0.01]],
    [0.30, { Hips: [0, d(19), 0], Torso: [d(4), d(29), 0], Head: [0, d(-14), 0], ArmR: [d(3), 0, d(54)], ForearmR: [d(29), 0, 0] }, [0, 0, 0.01]],
    [0.50, { Hips: [0, d(23), 0], Torso: [d(1), d(36), 0], ArmR: [d(8), 0, d(66)], ForearmR: [d(17), 0, 0] }, [0, 0, 0.01]],
    [0.80, {}, [0, 0, 0]],
  ],
  pickup: [
    [0, {}, [0, 0, 0]],
    [0.35, { Torso: [d(26), 0, 0], Head: [d(-12), 0, 0], ThighL: [d(-17), 0, 0], ThighR: [d(-17), 0, 0], ShinL: [d(26), 0, 0], ShinR: [d(26), 0, 0], FootL: [d(-9), 0, 0], FootR: [d(-9), 0, 0], ArmL: [d(23), 0, d(13)], ArmR: [d(23), 0, d(-13)], ForearmL: [d(23), 0, 0], ForearmR: [d(23), 0, 0] }, [0, -0.16, 0.02]],
    [0.65, { Torso: [d(40), 0, 0], Head: [d(-20), 0, 0], ThighL: [d(-31), 0, 0], ThighR: [d(-31), 0, 0], ShinL: [d(43), 0, 0], ShinR: [d(43), 0, 0], FootL: [d(-14), 0, 0], FootR: [d(-14), 0, 0], ArmL: [d(32), 0, d(17)], ArmR: [d(32), 0, d(-17)], ForearmL: [d(29), 0, 0], ForearmR: [d(29), 0, 0] }, [0, -0.32, 0.03]],
    [1.0, { Torso: [d(38), 0, 0], Head: [d(-18), 0, 0], ThighL: [d(-30), 0, 0], ThighR: [d(-30), 0, 0], ShinL: [d(41), 0, 0], ShinR: [d(41), 0, 0], FootL: [d(-13), 0, 0], FootR: [d(-13), 0, 0], ArmL: [d(30), 0, d(16)], ArmR: [d(30), 0, d(-16)], ForearmL: [d(27), 0, 0], ForearmR: [d(27), 0, 0] }, [0, -0.3, 0.03]],
    [1.35, { Torso: [d(17), 0, 0], Head: [d(-8), 0, 0], ThighL: [d(-14), 0, 0], ThighR: [d(-14), 0, 0], ShinL: [d(20), 0, 0], ShinR: [d(20), 0, 0], FootL: [d(-7), 0, 0], FootR: [d(-7), 0, 0], ArmL: [d(14), 0, d(8)], ArmR: [d(14), 0, d(-8)], ForearmL: [d(13), 0, 0], ForearmR: [d(13), 0, 0] }, [0, -0.14, 0.01]],
    [1.6, {}, [0, 0, 0]],
  ],
  // Hoops: gather → set → snap → follow-through, on the Canvas hoopsShot beats.
  // Negative X raises an arm forward; a negative forearm X flexes the elbow.
  shoot: [
    [0, {}, [0, 0, 0]],
    [0.28, { Torso: [d(12), 0, 0], Head: [d(-8), 0, 0], ThighL: [d(-25), 0, 0], ThighR: [d(-25), 0, 0], ShinL: [d(38), 0, 0], ShinR: [d(38), 0, 0], FootL: [d(-13), 0, 0], FootR: [d(-13), 0, 0], ArmR: [d(-40), 0, 0], ForearmR: [d(-60), 0, 0], ArmL: [d(-40), 0, d(-10)], ForearmL: [d(-60), 0, 0] }, [0, -0.12, 0.01]],
    [0.46, { Torso: [d(-2), 0, 0], Head: [d(-14), 0, 0], ThighL: [d(-6), 0, 0], ThighR: [d(-6), 0, 0], ShinL: [d(8), 0, 0], ShinR: [d(8), 0, 0], ArmR: [d(-85), 0, 0], ForearmR: [d(-45), 0, 0], HandR: [d(-25), 0, 0], ArmL: [d(-75), 0, d(-14)], ForearmL: [d(-40), 0, 0] }, [0, -0.02, 0]],
    [0.51, { Torso: [d(-4), 0, 0], Head: [d(-16), 0, 0], ArmR: [d(-95), 0, 0], ForearmR: [d(-5), 0, 0], HandR: [d(45), 0, 0], ArmL: [d(-70), 0, d(-18)], ForearmL: [d(-30), 0, 0] }, [0, 0.03, 0]],
    [0.78, { Torso: [d(-3), 0, 0], Head: [d(-14), 0, 0], ArmR: [d(-100), 0, 0], ForearmR: [d(0), 0, 0], HandR: [d(70), 0, 0], ArmL: [d(-55), 0, d(-14)], ForearmL: [d(-20), 0, 0] }, [0, 0.01, 0]],
    [1.05, { Torso: [d(4), 0, 0], ThighL: [d(-8), 0, 0], ThighR: [d(-8), 0, 0], ShinL: [d(12), 0, 0], ShinR: [d(12), 0, 0], ArmR: [d(-30), 0, 0], ForearmR: [d(-20), 0, 0], HandR: [d(10), 0, 0] }, [0, -0.03, 0]],
    [1.25, {}, [0, 0, 0]],
  ],
  celebrate: [
    [0, {}, [0, 0, 0]],
    // arms up and out, not across the face: the torso lifts and the head stays visible
    [0.30, { Torso: [d(-16), 0, 0], Head: [d(-18), 0, 0], ArmL: [d(20), 0, d(150)], ArmR: [d(20), 0, d(-150)], ForearmL: [d(25), 0, 0], ForearmR: [d(25), 0, 0] }, [0, 0.01, 0]],
    [0.55, { ArmL: [d(20), 0, d(150)], ArmR: [d(20), 0, d(-150)] }, [0, 0.07, 0]],
    [0.80, { Torso: [d(-16), 0, 0], Head: [d(-18), 0, 0], ArmL: [d(20), 0, d(150)], ArmR: [d(20), 0, d(-150)], ForearmL: [d(25), 0, 0], ForearmR: [d(25), 0, 0] }, [0, 0.0, 0]],
    [1.05, { Torso: [d(-16), 0, 0], Head: [d(-18), 0, 0], ArmL: [d(20), 0, d(140)], ArmR: [d(20), 0, d(-140)], ForearmL: [d(25), 0, 0], ForearmR: [d(25), 0, 0] }, [0, 0.05, 0]],
    [1.35, { Torso: [d(-16), 0, 0], Head: [d(-18), 0, 0], ArmL: [d(20), 0, d(150)], ArmR: [d(20), 0, d(-150)], ForearmL: [d(25), 0, 0], ForearmR: [d(25), 0, 0] }, [0, 0.0, 0]],
    [1.80, {}, [0, 0, 0]],
  ],
};

function clipFor(name) {
  const frames = FRAMES[name];
  const pose = name === 'idle' ? poseAt(STANCE, STANCE_HIPS) : READY_POSE;
  const times = frames.map(([t]) => t);
  const tracks = [];

  for (const jointName of PAPER_ATHLETE.joints) {
    const values = [];
    for (const [, frame] of frames) {
      const offset = frame[jointName] || [0, 0, 0];
      const euler = new THREE.Euler(
        (pose.rot[jointName]?.[0] || 0) + offset[0],
        (pose.rot[jointName]?.[1] || 0) + offset[1],
        (pose.rot[jointName]?.[2] || 0) + offset[2],
        'XYZ',
      );
      const q = new THREE.Quaternion().setFromEuler(euler);
      values.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${jointName}.quaternion`, times, values));
  }

  const hipValues = [];
  for (const [, , hipOffset] of frames) {
    const hip = addPos(pose.hips, hipOffset || [0, 0, 0]);
    hipValues.push(hip[0], hip[1], hip[2]);
  }
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, hipValues));

  return new THREE.AnimationClip(name, PAPER_ATHLETE.durations[name], tracks);
}

/* ── export ───────────────────────────────────────────────────────────── */

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const outFile = path.join(project, 'public', 'assets', 'blender', 'paper-athlete.glb');

const scene = new THREE.Scene();
scene.name = 'PaperAthleteScene';
scene.add(buildAthlete());
const clips = PAPER_ATHLETE.clips.map(clipFor);

const exporter = new GLTFExporter();
const glb = await new Promise((resolve, reject) => {
  exporter.parse(scene, resolve, reject, { binary: true, animations: clips, onlyVisible: true });
});

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, Buffer.from(glb));

const jsonLength = Buffer.from(glb).readUInt32LE(12);
const json = JSON.parse(Buffer.from(glb).subarray(20, 20 + jsonLength).toString('utf8'));
console.log(`wrote ${path.relative(project, outFile)} (${Buffer.from(glb).length} bytes)`);
console.log(`nodes: ${json.nodes.map((n) => n.name).join(', ')}`);
console.log(`animations: ${json.animations.map((a) => a.name).join(', ')}`);
console.log(`materials: ${json.materials.map((m) => m.name).join(', ')}`);
