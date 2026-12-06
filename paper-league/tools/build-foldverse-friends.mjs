/**
 * Build the five Foldverse friends' glTF 2.0 assets: the paper animals that
 * stand in for Kaleydo World's little athletes.
 *
 * The canonical source is `blender/foldverse-friends.py`; Blender is not
 * installed on the build machine, so this script builds the same folded-paper
 * rig from the same numbers with three's GLTFExporter and writes the checked-in
 * GLBs the browser loads. Run it from the project root:
 *
 *   node tools/build-foldverse-friends.mjs
 *
 * Every friend is a handful of cut cards hinged at empty joints: a rotation
 * folds the sheet at that hinge instead of bending a skinned tube. The clips
 * (idle, move, swing, celebrate) are node animations, so the game can play
 * them with a plain AnimationMixer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

/* ── the five friends ─────────────────────────────────────────────────── */

/**
 * Each friend: its slug (the GLB name), the sport it plays, its paper colours,
 * and the little folded extras that make it read as that animal. Sizes are in
 * author units: feet at 0, head top around 1.05.
 */
export const FRIENDS = [
  {
    slug: 'pip-the-fox',
    sport: 'tennis',
    animal: 'fox',
    name: 'Pip the Fox',
    main: '#ff8a4c',
    shade: '#d9692f',
    belly: '#fff1d8',
    ink: '#2b2a38',
    accent: '#ffc94d',
    extras: ['pointy ears', 'bushy tail', 'white tail tip'],
  },
  {
    slug: 'waddles-the-penguin',
    sport: 'bowling',
    animal: 'penguin',
    name: 'Waddles the Penguin',
    main: '#2f3e5c',
    shade: '#1f2a40',
    belly: '#fdf7ea',
    ink: '#1a1a26',
    accent: '#ffb347',
    extras: ['white belly', 'flippers', 'orange beak and feet'],
  },
  {
    slug: 'stilts-the-crane',
    sport: 'archery',
    animal: 'crane',
    name: 'Stilts the Crane',
    main: '#fdf7ea',
    shade: '#e3d2b0',
    belly: '#ffffff',
    ink: '#2b2a38',
    accent: '#d94a22',
    extras: ['long neck', 'red crown', 'black wing tips'],
  },
  {
    slug: 'hops-the-rabbit',
    sport: 'duel',
    animal: 'rabbit',
    name: 'Hops the Rabbit',
    main: '#f4e6cf',
    shade: '#dcc6a4',
    belly: '#fffaf0',
    ink: '#2b2a38',
    accent: '#ff8fa3',
    extras: ['long ears', 'pink inner ears', 'round tail'],
  },
  {
    slug: 'bruno-the-bear',
    sport: 'baseball',
    animal: 'bear',
    name: 'Bruno the Bear',
    main: '#a9744a',
    shade: '#7d5232',
    belly: '#e9d3b4',
    ink: '#2b2a38',
    accent: '#ffc94d',
    extras: ['round ears', 'muzzle', 'big paws'],
  },
];

const JOINTS = ['Body', 'Head', 'ArmL', 'ArmR', 'LegL', 'LegR', 'Tail'];

const CLIPS = {
  idle: 2.4,
  move: 0.9,
  swing: 0.95,
  celebrate: 1.8,
};

const LOOP = { idle: true, move: true, swing: false, celebrate: false };

/* ── the paper kit ────────────────────────────────────────────────────── */

function kit(friend) {
  const make = (name, color, roughness = 0.95) => {
    const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, flatShading: true });
    mat.name = name;
    return mat;
  };
  return {
    main: make(`${friend.name} Paper`, friend.main),
    shade: make(`${friend.name} Crease`, friend.shade),
    belly: make(`${friend.name} Belly`, friend.belly),
    ink: make(`${friend.name} Ink`, friend.ink, 0.8),
    accent: make(`${friend.name} Accent`, friend.accent),
  };
}

/** A cut card: a flat-shaded box, front/back in one paper, sides in the crease. */
function card(parent, name, size, at, mats, { front = 'main', side = 'shade', rot = [0, 0, 0] } = {}) {
  const [w, h, d] = size;
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, [
    mats[side], mats[side], mats[side], mats[side], mats[front], mats[front],
  ]);
  mesh.name = name;
  mesh.position.set(at[0], at[1], at[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

/** A folded triangle (an ear, a wing tip): a cone with three sides. */
function fold(parent, name, radius, height, at, mat, rot = [0, 0, 0]) {
  const geo = new THREE.ConeGeometry(radius, height, 3);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(at[0], at[1], at[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function joint(parent, name, x = 0, y = 0, z = 0) {
  const node = new THREE.Group();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

/* ── the friends' bodies ──────────────────────────────────────────────── */

function buildFriend(friend) {
  const mats = kit(friend);
  const root = new THREE.Group();
  root.name = 'FoldverseFriend';
  root.userData = { slug: friend.slug, sport: friend.sport, animal: friend.animal, name: friend.name };

  const body = joint(root, 'Body', 0, 0.46, 0);
  // a paper body: a broad chest that tapers into the hips
  card(body, 'Chest', [0.36, 0.42, 0.28], [0, 0.1, 0], mats);
  card(body, 'Belly', [0.22, 0.3, 0.06], [0, 0.02, 0.15], mats, { front: 'belly', side: 'belly' });
  card(body, 'Hips', [0.3, 0.16, 0.24], [0, -0.19, 0], mats, { front: 'shade', side: 'shade' });

  const head = joint(body, 'Head', 0, 0.32, 0);
  card(head, 'Face', [0.3, 0.28, 0.28], [0, 0.02, 0], mats);
  card(head, 'Muzzle', [0.16, 0.12, 0.12], [0, -0.06, 0.17], mats, { front: 'belly', side: 'belly' });
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), mats.ink);
    eye.name = s < 0 ? 'EyeL' : 'EyeR';
    eye.position.set(s * 0.075, 0.04, 0.145);
    head.add(eye);
  }

  const tail = joint(body, 'Tail', 0, -0.08, -0.16);
  const armL = joint(body, 'ArmL', -0.2, 0.16, 0);
  const armR = joint(body, 'ArmR', 0.2, 0.16, 0);
  const legL = joint(root, 'LegL', -0.1, 0.26, 0);
  const legR = joint(root, 'LegR', 0.1, 0.26, 0);
  card(armL, 'ArmLPaw', [0.1, 0.3, 0.12], [0, -0.2, 0], mats, { front: 'shade', side: 'shade' });
  card(armR, 'ArmRPaw', [0.1, 0.3, 0.12], [0, -0.2, 0], mats, { front: 'shade', side: 'shade' });
  card(legL, 'LegLPaw', [0.12, 0.26, 0.16], [0, -0.13, 0], mats, { front: 'shade', side: 'shade' });
  card(legR, 'LegRPaw', [0.12, 0.26, 0.16], [0, -0.13, 0], mats, { front: 'shade', side: 'shade' });

  // ── the animal's own folded extras ────────────────────────────────────
  if (friend.animal === 'fox') {
    for (const s of [-1, 1]) {
      fold(head, s < 0 ? 'EarL' : 'EarR', 0.09, 0.22, [s * 0.1, 0.19, 0], mats.main, [0, 0, s * -0.18]);
    }
    card(tail, 'Brush', [0.16, 0.5, 0.16], [0, 0.12, -0.1], mats, { front: 'shade', side: 'shade', rot: [0.5, 0, 0] });
    card(tail, 'Tip', [0.12, 0.14, 0.12], [0, 0.36, -0.24], mats, { front: 'belly', side: 'belly' });
  } else if (friend.animal === 'penguin') {
    card(body, 'Bib', [0.26, 0.4, 0.05], [0, 0.12, 0.15], mats, { front: 'belly', side: 'belly' });
    for (const s of [-1, 1]) {
      card(s < 0 ? armL : armR, 'Flipper', [0.06, 0.3, 0.2], [s * 0.02, -0.16, 0], mats, { front: 'main', side: 'shade' });
    }
    fold(head, 'Beak', 0.06, 0.14, [0, -0.05, 0.2], mats.accent, [Math.PI / 2, 0, 0]);
    for (const s of [-1, 1]) {
      card(s < 0 ? legL : legR, 'WebFoot', [0.16, 0.05, 0.22], [s * 0.02, -0.3, 0.05], mats, { front: 'accent', side: 'accent' });
    }
  } else if (friend.animal === 'crane') {
    card(body, 'Neck', [0.1, 0.3, 0.1], [0, 0.42, 0.02], mats, { front: 'main', side: 'shade' });
    card(head, 'Crown', [0.1, 0.06, 0.1], [0, 0.16, 0], mats, { front: 'accent', side: 'accent' });
    fold(head, 'BeakLong', 0.035, 0.26, [0, 0.0, 0.2], mats.accent, [Math.PI / 2, 0, 0]);
    for (const s of [-1, 1]) {
      card(s < 0 ? armL : armR, 'Wing', [0.06, 0.34, 0.24], [s * 0.02, -0.16, 0.02], mats, { front: 'ink', side: 'ink' });
      card(s < 0 ? legL : legR, 'Stilt', [0.04, 0.34, 0.04], [s * 0.02, -0.14, 0], mats, { front: 'accent', side: 'accent' });
    }
  } else if (friend.animal === 'rabbit') {
    for (const s of [-1, 1]) {
      card(head, s < 0 ? 'EarL' : 'EarR', [0.07, 0.3, 0.06], [s * 0.09, 0.26, 0], mats, { front: 'main', side: 'shade', rot: [0, 0, s * 0.16] });
      card(head, s < 0 ? 'InnerEarL' : 'InnerEarR', [0.035, 0.22, 0.03], [s * 0.09, 0.26, 0.02], mats, { front: 'accent', side: 'accent', rot: [0, 0, s * 0.16] });
    }
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), mats.belly);
    puff.name = 'Puff';
    puff.position.set(0, 0.06, -0.1);
    tail.add(puff);
  } else if (friend.animal === 'bear') {
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), mats.shade);
      ear.name = s < 0 ? 'EarL' : 'EarR';
      ear.position.set(s * 0.12, 0.18, 0);
      head.add(ear);
    }
    card(head, 'Snout', [0.15, 0.11, 0.1], [0, -0.06, 0.17], mats, { front: 'belly', side: 'belly' });
    card(body, 'Shoulder', [0.44, 0.14, 0.28], [0, 0.24, 0], mats, { front: 'shade', side: 'shade' });
  }

  return { root, body, head, armL, armR, legL, legR, tail };
}

/* ── clips ───────────────────────────────────────────────────────────── */

const d = (deg) => (deg * Math.PI) / 180;

const FRAMES = {
  idle: [
    [0, {}, [0, 0, 0]],
    [0.6, { Body: [d(1.5), 0, 0], Head: [d(-2), 0, 0], Tail: [0, d(6), 0], ArmL: [0, 0, d(4)], ArmR: [0, 0, d(-4)] }, [0, 0.012, 0]],
    [1.2, { Head: [d(1), 0, d(3)], Tail: [0, d(-4), 0] }, [0, -0.004, 0]],
    [1.8, { Body: [d(1), 0, 0], Head: [d(-2), 0, d(-2)], Tail: [0, d(5), 0], ArmL: [0, 0, d(-2)], ArmR: [0, 0, d(2)] }, [0, 0.008, 0]],
    [2.4, {}, [0, 0, 0]],
  ],
  move: [
    [0, {}, [0, 0, 0]],
    [0.225, { LegL: [d(-26), 0, 0], LegR: [d(24), 0, 0], ArmL: [d(18), 0, d(-8)], ArmR: [d(-18), 0, d(8)], Body: [d(4), 0, 0], Tail: [0, d(-5), 0] }, [0, 0.03, 0]],
    [0.45, {}, [0, 0, 0]],
    [0.675, { LegL: [d(24), 0, 0], LegR: [d(-26), 0, 0], ArmL: [d(-18), 0, d(-8)], ArmR: [d(18), 0, d(8)], Body: [d(4), 0, 0], Tail: [0, d(5), 0] }, [0, 0.03, 0]],
    [0.9, {}, [0, 0, 0]],
  ],
  swing: [
    [0, {}, [0, 0, 0]],
    [0.16, { Body: [0, d(-16), 0], Head: [0, d(10), 0], ArmR: [d(-20), 0, d(-46)], Tail: [0, d(-18), 0] }, [0, -0.01, 0]],
    [0.34, { Body: [d(3), d(18), 0], Head: [0, d(-12), 0], ArmR: [d(10), 0, d(64)], Tail: [0, d(20), 0] }, [0, 0.01, 0]],
    [0.55, { Body: [d(2), d(26), 0], ArmR: [d(6), 0, d(78)], Tail: [0, d(24), 0] }, [0, 0.0, 0]],
    [0.95, {}, [0, 0, 0]],
  ],
  celebrate: [
    [0, {}, [0, 0, 0]],
    [0.3, { Body: [d(-6), 0, 0], Head: [d(-10), 0, 0], ArmL: [d(10), 0, d(120)], ArmR: [d(10), 0, d(-120)], Tail: [0, d(16), 0] }, [0, 0.06, 0]],
    [0.6, { Body: [0, d(360), 0], Head: [0, d(24), 0], ArmL: [d(10), 0, d(140)], ArmR: [d(10), 0, d(-140)] }, [0, 0.1, 0]],
    [0.95, { Body: [d(-4), d(720), 0], Head: [d(-8), 0, 0], ArmL: [d(10), 0, d(120)], ArmR: [d(10), 0, d(-120)], Tail: [0, d(-14), 0] }, [0, 0.02, 0]],
    [1.3, { Body: [0, d(720), 0], ArmL: [d(6), 0, d(80)], ArmR: [d(6), 0, d(-80)] }, [0, 0.0, 0]],
    [1.8, { Body: [0, d(720), 0] }, [0, 0, 0]],
  ],
};

function clipFor(name, rig) {
  const frames = FRAMES[name];
  const times = frames.map(([t]) => t);
  const tracks = [];
  for (const jointName of JOINTS) {
    const key = jointName[0].toLowerCase() + jointName.slice(1);
    if (!rig[key]) continue;
    const values = [];
    for (const [, frame] of frames) {
      const rot = frame[jointName] || [0, 0, 0];
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'));
      values.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${jointName}.quaternion`, times, values));
  }
  const body = rig.body;
  const values = [];
  for (const [, , offset] of frames) {
    values.push(body.position.x + (offset?.[0] || 0), body.position.y + (offset?.[1] || 0), body.position.z + (offset?.[2] || 0));
  }
  tracks.push(new THREE.VectorKeyframeTrack('Body.position', times, values));
  const clip = new THREE.AnimationClip(name, CLIPS[name], tracks);
  clip.userData = { loop: LOOP[name] };
  return clip;
}

/* ── export ──────────────────────────────────────────────────────────── */

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const outDir = path.join(project, 'public', 'assets', 'blender', 'foldverse');

const exporter = new GLTFExporter();
fs.mkdirSync(outDir, { recursive: true });

for (const friend of FRIENDS) {
  const rig = buildFriend(friend);
  const scene = new THREE.Scene();
  scene.name = `${friend.name}Scene`;
  scene.add(rig.root);
  const clips = Object.keys(CLIPS).map((name) => clipFor(name, rig));
  const glb = await new Promise((resolve, reject) => {
    exporter.parse(scene, resolve, reject, { binary: true, animations: clips, onlyVisible: true });
  });
  const outFile = path.join(outDir, `${friend.slug}.glb`);
  fs.writeFileSync(outFile, Buffer.from(glb));
  const jsonLength = Buffer.from(glb).readUInt32LE(12);
  const json = JSON.parse(Buffer.from(glb).subarray(20, 20 + jsonLength).toString('utf8'));
  console.log(
    `${path.relative(project, outFile)} · ${Buffer.from(glb).length} bytes · ` +
      `${json.nodes.length} nodes · ${json.animations.map((a) => a.name).join('/')}`,
  );
}
