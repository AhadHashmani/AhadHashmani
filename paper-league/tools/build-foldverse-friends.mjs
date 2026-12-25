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
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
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
    gear: '#3fa7d6',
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
    gear: '#e4572e',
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
    gear: '#8a5a3b',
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
    gear: '#e63946',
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
    slug: 'leap-the-frog',
    gear: '#ffc94d',
    sport: 'tennis',
    animal: 'frog',
    name: 'Leap the Frog',
    main: '#5cc96a',
    shade: '#3f9c4f',
    belly: '#e8f7c8',
    ink: '#1f2a20',
    accent: '#ff8fa3',
    extras: ['bulging eyes on top', 'wide grin', 'long springy legs'],
  },
  {
    slug: 'bruno-the-bear',
    gear: '#2a6fdb',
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
    white: make(`${friend.name} Eye White`, '#fffdf6', 0.55),
    shine: make(`${friend.name} Eye Shine`, '#ffffff', 0.2),
    blush: make(`${friend.name} Blush`, friend.blush || '#ff9aa8', 0.9),
    gear: make(`${friend.name} Gear`, friend.gear || friend.accent, 0.7),
  };
}

/**
 * A folded-paper solid: a low-poly sphere squashed to `size`, flat shaded so
 * every facet reads as a crease. Rounder than a box, still clearly paper.
 */
function facet(parent, name, size, at, mat, { seg = [7, 5], rot = [0, 0, 0] } = {}) {
  const geo = new THREE.SphereGeometry(0.5, seg[0], seg[1]);
  geo.scale(size[0], size[1], size[2]);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(at[0], at[1], at[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

/** A tapered folded limb: a six-sided prism, wider at the top. */
function limb(parent, name, top, bottom, length, at, mat, rot = [0, 0, 0]) {
  const geo = new THREE.CylinderGeometry(top, bottom, length, 6, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(at[0], at[1], at[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Big cartoon eyes: a paper white, an ink pupil and a catch-light. */
function eyes(head, mats, { x = 0.075, y = 0.04, z = 0.14, r = 0.05 } = {}) {
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'L' : 'R';
    facet(head, `EyeWhite${side}`, [r * 2, r * 2.3, r * 0.9], [s * x, y, z], mats.white, { seg: [10, 8] });
    const pupil = facet(head, `Eye${side}`, [r * 1.15, r * 1.45, r * 0.6], [s * x * 0.96, y - r * 0.12, z + r * 0.4], mats.ink, { seg: [10, 8] });
    facet(head, `EyeShine${side}`, [r * 0.42, r * 0.42, r * 0.3], [s * x * 0.9 + r * 0.22, y + r * 0.35, z + r * 0.68], mats.shine, { seg: [6, 4] });
    // a little cut-paper brow and a blush dot under each eye
    card(head, `Brow${side}`, [r * 1.6, r * 0.32, 0.012], [s * x, y + r * 1.55, z + 0.004], mats, { front: 'ink', side: 'ink', rot: [0, 0, s * -0.18] });
    facet(head, `Cheek${side}`, [r * 1.1, r * 0.6, 0.02], [s * (x + r * 0.9), y - r * 1.5, z - 0.01], mats.blush, { seg: [8, 4] });
    pupil.userData.eye = true;
  }
}

/** Mitten paws: a rounded fold with three toe beans. */
function paw(parent, name, at, mats, mat = 'shade', toe = 'belly') {
  const p = facet(parent, name, [0.13, 0.11, 0.13], at, mats[mat], { seg: [8, 5] });
  for (const t of [-1, 0, 1]) {
    facet(p, `${name}Toe${t + 1}`, [0.032, 0.022, 0.02], [t * 0.032, -0.01, 0.06], mats[toe], { seg: [6, 4] });
  }
  return p;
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

// Rebuild the two additional locker friends with Forma 0.4.6 on PATH:
// node tools/build-foldverse-friends.mjs --locker
const lockerFriends = [
  { slug: 'luma-the-moth', animal: 'moth', name: 'Luma the Moth', sport: 'tennis',
    main: '#a383df', shade: '#583c98', belly: '#fff3ca', ink: '#221735', gear: '#ef8859', accent: '#ffc855' },
  { slug: 'moss-the-tortoise', animal: 'tortoise', name: 'Moss the Tortoise', sport: 'golf',
    main: '#96c862', shade: '#285f55', belly: '#ffe1a4', ink: '#212936', gear: '#407781', accent: '#ffae47' },
];

function formaPart(recipe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'league-'));
  try {
    const file = path.join(dir, 'part.obj');
    execFileSync('forma', ['eval', '--strict', '--out', file], { input: recipe });
    const mesh = new OBJLoader().parse(fs.readFileSync(file, 'utf8')).children[0];
    mesh.geometry.computeVertexNormals();
    return mesh.geometry;
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

function lockerDetails(animal, body, head, mats) {
  const part = (parent, name, geo, mat, xyz, scale = [1, 1, 1]) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position.set(...xyz);
    mesh.scale.set(...scale);
    parent.add(mesh);
    return mesh;
  };
  const jewel = formaPart('box(1,1,1) | bevel(all,.26)');
  if (animal === 'moth') {
    const wing = formaPart('extrude2d([(0,0),(.12,.19),(.36,.3),(.42,.27),(.37,.08),(.24,-.04)],-.014,.014) | bevel(all,.005)');
    const inset = formaPart('extrude2d([(0,0),(.21,.18),(.29,.19),(.22,.06)],-.005,.005)');
    for (const side of [-1,1]) {
      const fan = joint(body, side < 0 ? 'FanL' : 'FanR', side * .04,.055,-.14);
      fan.rotation.y = side * .34;
      fan.scale.x = side;
      part(fan, 'Forewing', wing, mats.shade, [0,0,0]);
      part(fan, 'Hindwing', wing, mats.gear, [0,.025,.004],[.79,-.83,1]);
      for (const face of [-1,1]) {
        part(fan, 'Streak', inset, mats.belly, [.055,.02,face*.016]);
        part(fan, 'Spot', jewel, mats.accent, [.295,.108,face*.019],[.067,.069,.012]).rotation.z = .7;
        part(fan, 'Moon', jewel, mats.belly, [.225,-.084,face*.021],[.065,.08,.014]).rotation.z = .4;
      }
      part(head,'Feeler',jewel,mats.ink,[side*.112,.214,0],[.021,.185,.022]).rotation.z = -side*.5;
      part(head,'Lantern',jewel,mats.accent,[side*.158,.297,0],[.063,.076,.063]).rotation.z = -.5*side;
    }
    part(body,'Sash',jewel,mats.gear,[0,.03,.174],[.055,.325,.023]).rotation.z = -.63;
  } else {
    const dome = formaPart('revolve([(0,0),(.26,0),(.24,.066),(.16,.135),(.087,.166),(0,.17)],segs=10)');
    const tile = formaPart('cyl(1,1,segs=6) | bevel(all,.095)');
    part(body,'Rim',dome,mats.belly,[0,.045,-.075],[1,1.08,1]).rotation.y = Math.PI;
    part(body,'Shell',dome,mats.shade,[0,.045,-.102],[.96,1.02,1]).rotation.y = Math.PI;
    part(body,'Crown',tile,mats.gear,[0,.045,-.286],[.086,.09,.025]);
    for (let i=0;i<6;i++) {
      const a = (i+.5)*Math.PI/3, x = Math.cos(a), y = Math.sin(a);
      const plate = part(body,'Scute'+i,tile,i%2 ? mats.main : mats.gear,[x*.144,.045+y*.144,-.247],[.078,.078,.026]);
      plate.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),new THREE.Vector3(-x*.6,-y*.6,1).normalize());
    }
    part(head,'Knot',jewel,mats.gear,[.142,.123,-.082],[.064,.062,.071]);
    part(head,'Ribbon',jewel,mats.gear,[.189,.079,-.127],[.052,.157,.034]).rotation.z = .68;
    part(head,'Band',jewel,mats.gear,[0,.13,0],[.34,.047,.315]);
    part(body,'Badge',jewel,mats.accent,[0,.08,.18],[.076,.076,.021]).rotation.z = Math.PI/4;
  }
}

function buildFriend(friend) {
  const mats = kit(friend);
  const root = new THREE.Group();
  root.name = 'FoldverseFriend';
  root.userData = { slug: friend.slug, sport: friend.sport, animal: friend.animal, name: friend.name };

  const body = joint(root, 'Body', 0, 0.46, 0);
  // a folded-paper body: a rounded chest over a pear-shaped belly and hips
  facet(body, 'Chest', [0.4, 0.44, 0.32], [0, 0.08, 0], mats.main, { seg: [8, 6] });
  facet(body, 'Belly', [0.26, 0.32, 0.08], [0, 0.02, 0.14], mats.belly, { seg: [8, 6] });
  facet(body, 'Hips', [0.34, 0.2, 0.28], [0, -0.15, 0], mats.shade, { seg: [8, 4] });
  // a centre crease down the chest, like the sheet was folded in half
  card(body, 'Crease', [0.006, 0.3, 0.01], [0, 0.06, 0.172], mats, { front: 'shade', side: 'shade' });

  const head = joint(body, 'Head', 0, 0.34, 0);
  facet(head, 'Face', [0.36, 0.32, 0.32], [0, 0.03, 0], mats.main, { seg: [9, 7] });
  facet(head, 'Muzzle', [0.18, 0.12, 0.12], [0, -0.05, 0.14], mats.belly, { seg: [8, 5] });
  facet(head, 'Nose', [0.05, 0.035, 0.035], [0, -0.025, 0.205], mats.ink, { seg: [6, 4] });
  card(head, 'Mouth', [0.05, 0.008, 0.01], [0, -0.085, 0.198], mats, { front: 'ink', side: 'ink' });
  eyes(head, mats, { x: 0.085, y: 0.055, z: 0.135, r: 0.042 });

  const tail = joint(body, 'Tail', 0, -0.08, -0.16);
  const armL = joint(body, 'ArmL', -0.21, 0.16, 0);
  const armR = joint(body, 'ArmR', 0.21, 0.16, 0);
  const legL = joint(root, 'LegL', -0.1, 0.26, 0);
  const legR = joint(root, 'LegR', 0.1, 0.26, 0);
  for (const [arm, side] of [[armL, 'L'], [armR, 'R']]) {
    limb(arm, `Arm${side}Sleeve`, 0.055, 0.045, 0.22, [0, -0.11, 0], mats.main);
    paw(arm, `Arm${side}Paw`, [0, -0.25, 0.01], mats, 'shade', 'belly');
  }
  for (const [leg, side] of [[legL, 'L'], [legR, 'R']]) {
    limb(leg, `Leg${side}Shin`, 0.065, 0.055, 0.2, [0, -0.09, 0], mats.shade);
    facet(leg, `Leg${side}Foot`, [0.14, 0.08, 0.2], [0, -0.22, 0.04], mats.shade, { seg: [8, 4] });
    for (const t of [-1, 0, 1]) {
      facet(leg, `Leg${side}Toe${t + 1}`, [0.035, 0.03, 0.03], [t * 0.035, -0.23, 0.13], mats.belly, { seg: [6, 4] });
    }
  }

  // ── the animal's own folded extras ────────────────────────────────────
  if (friend.animal === 'moth' || friend.animal === 'tortoise') {
    lockerDetails(friend.animal, body, head, mats);
  } else if (friend.animal === 'fox') {
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      fold(head, `Ear${side}`, 0.1, 0.24, [s * 0.11, 0.22, -0.02], mats.main, [0, 0, s * -0.22]);
      fold(head, `InnerEar${side}`, 0.055, 0.15, [s * 0.11, 0.2, 0.02], mats.belly, [0, 0, s * -0.22]);
      fold(head, `EarTip${side}`, 0.04, 0.07, [s * 0.135, 0.32, -0.02], mats.ink, [0, 0, s * -0.22]);
      // cheek ruff: two cream folds flaring out below the eyes
      fold(head, `Ruff${side}`, 0.06, 0.14, [s * 0.17, -0.06, 0.06], mats.belly, [0, 0, s * 1.9]);
    }
    fold(body, 'ChestRuff', 0.12, 0.16, [0, 0.2, 0.15], mats.belly, [Math.PI, 0, 0]);
    // a three-fold brush tail, getting fuller, with a white tip
    facet(tail, 'Brush', [0.16, 0.34, 0.16], [0, 0.08, -0.1], mats.main, { seg: [7, 5], rot: [0.6, 0, 0] });
    facet(tail, 'BrushMid', [0.2, 0.26, 0.2], [0, 0.26, -0.22], mats.shade, { seg: [7, 5], rot: [0.4, 0, 0] });
    facet(tail, 'Tip', [0.16, 0.18, 0.16], [0, 0.42, -0.28], mats.belly, { seg: [7, 5] });
    // tennis gear: a sweatband on the racket arm and a visor
    limb(armR, 'Sweatband', 0.06, 0.06, 0.05, [0, -0.18, 0], mats.gear);
    facet(head, 'Visor', [0.3, 0.03, 0.16], [0, 0.16, 0.12], mats.gear, { seg: [8, 3] });
  } else if (friend.animal === 'penguin') {
    facet(body, 'Bib', [0.3, 0.44, 0.1], [0, 0.06, 0.13], mats.belly, { seg: [8, 6] });
    facet(head, 'Mask', [0.24, 0.2, 0.06], [0, 0.03, 0.14], mats.belly, { seg: [8, 5] });
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      facet(s < 0 ? armL : armR, 'Flipper', [0.07, 0.34, 0.2], [s * 0.03, -0.16, 0], mats.main, { seg: [6, 5], rot: [0, 0, s * 0.18] });
      facet(s < 0 ? legL : legR, 'WebFoot', [0.18, 0.05, 0.24], [s * 0.02, -0.25, 0.06], mats.accent, { seg: [6, 3] });
      // a little crest tuft above each eye
      fold(head, `Tuft${side}`, 0.025, 0.08, [s * 0.11, 0.17, 0.08], mats.accent, [0.3, 0, s * -0.6]);
    }
    fold(head, 'Beak', 0.06, 0.14, [0, -0.04, 0.22], mats.accent, [Math.PI / 2, 0, 0]);
    fold(head, 'BeakLower', 0.045, 0.1, [0, -0.07, 0.2], mats.shade, [Math.PI / 2, 0, 0]);
    // bowling gear: a striped bowler's collar and a wrist guard
    limb(body, 'Collar', 0.15, 0.17, 0.05, [0, 0.28, 0], mats.gear);
    limb(armR, 'WristGuard', 0.05, 0.05, 0.08, [0, -0.24, 0], mats.gear);
  } else if (friend.animal === 'crane') {
    limb(body, 'Neck', 0.04, 0.06, 0.3, [0, 0.36, 0.03], mats.main);
    limb(body, 'NeckRing', 0.05, 0.05, 0.03, [0, 0.27, 0.03], mats.ink);
    facet(head, 'Crown', [0.12, 0.06, 0.12], [0, 0.18, 0], mats.accent, { seg: [6, 3] });
    fold(head, 'BeakLong', 0.035, 0.28, [0, -0.02, 0.27], mats.accent, [Math.PI / 2, 0, 0]);
    for (const s of [-1, 1]) {
      const wing = s < 0 ? armL : armR;
      // three layered feather cards, the last tipped in ink
      card(wing, 'Wing', [0.05, 0.34, 0.26], [s * 0.03, -0.14, 0.0], mats, { front: 'main', side: 'shade', rot: [0, 0, s * 0.1] });
      card(wing, 'WingMid', [0.04, 0.28, 0.2], [s * 0.05, -0.2, -0.06], mats, { front: 'shade', side: 'shade', rot: [0, 0, s * 0.16] });
      card(wing, 'WingTip', [0.035, 0.16, 0.16], [s * 0.07, -0.3, -0.1], mats, { front: 'ink', side: 'ink', rot: [0, 0, s * 0.2] });
      limb(s < 0 ? legL : legR, 'Stilt', 0.02, 0.018, 0.34, [0, -0.12, 0], mats.accent);
    }
    for (const t of [-1, 0, 1]) {
      card(tail, `TailFeather${t + 1}`, [0.05, 0.03, 0.24], [t * 0.05, 0.02, -0.12], mats, { front: 'ink', side: 'ink', rot: [0.3, t * 0.25, 0] });
    }
    // archery gear: a quiver strap across the chest and a quiver on the back
    card(body, 'QuiverStrap', [0.05, 0.46, 0.34], [0, 0.08, 0], mats, { front: 'gear', side: 'gear', rot: [0, 0, 0.6] });
    limb(body, 'Quiver', 0.06, 0.05, 0.34, [0.08, 0.14, -0.18], mats.gear, [0, 0, -0.35]);
    for (const a of [-1, 1]) fold(body, `Fletch${a}`, 0.03, 0.08, [0.15 + a * 0.02, 0.34, -0.18], mats.accent, [0, 0, -0.35]);
  } else if (friend.animal === 'rabbit') {
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      const ear = joint(head, `EarJoint${side}`, s * 0.09, 0.17, -0.02);
      ear.rotation.set(0, 0, s * -0.16);
      facet(ear, `Ear${side}`, [0.09, 0.34, 0.06], [0, 0.16, 0], mats.main, { seg: [7, 5] });
      facet(ear, `InnerEar${side}`, [0.05, 0.25, 0.03], [0, 0.16, 0.025], mats.accent, { seg: [7, 5] });
      // one ear flops forward at the tip
      if (s > 0) facet(ear, 'EarFlop', [0.08, 0.12, 0.05], [0.02, 0.32, 0.04], mats.main, { seg: [6, 4], rot: [0.9, 0, 0] });
      for (const w of [-1, 1]) {
        card(head, `Whisker${side}${w}`, [0.12, 0.005, 0.005], [s * 0.15, -0.04 + w * 0.02, 0.17], mats, { front: 'ink', side: 'ink', rot: [0, 0, s * w * 0.12] });
      }
    }
    card(head, 'Teeth', [0.04, 0.035, 0.01], [0, -0.1, 0.19], mats, { front: 'white', side: 'white' });
    facet(tail, 'Puff', [0.2, 0.2, 0.2], [0, 0.06, -0.1], mats.belly, { seg: [8, 6] });
    // duel gear: a hero's headband with trailing tails
    limb(head, 'Headband', 0.185, 0.185, 0.045, [0, 0.1, 0], mats.gear);
    card(head, 'BandTail1', [0.03, 0.16, 0.01], [0.04, 0.03, -0.18], mats, { front: 'gear', side: 'gear', rot: [0.3, 0, 0.3] });
    card(head, 'BandTail2', [0.03, 0.13, 0.01], [-0.02, 0.03, -0.18], mats, { front: 'gear', side: 'gear', rot: [0.4, 0, -0.2] });
  } else if (friend.animal === 'frog') {
    // bulging eyes sit on top of a wide, flat head; a long grin; big springy legs and webbed feet
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      facet(head, `EyeBulge${side}`, [0.16, 0.15, 0.15], [s * 0.1, 0.17, 0.04], mats.main, { seg: [10, 8] });
      facet(head, `TopEyeWhite${side}`, [0.11, 0.11, 0.06], [s * 0.1, 0.19, 0.11], mats.white, { seg: [10, 8] });
      facet(head, `TopPupil${side}`, [0.06, 0.07, 0.04], [s * 0.1, 0.19, 0.14], mats.ink, { seg: [8, 6] });
      // longer, bent back legs and big flat feet
      facet(s < 0 ? legL : legR, 'Thigh', [0.16, 0.2, 0.22], [s * 0.03, -0.05, -0.03], mats.main, { seg: [8, 5] });
      facet(s < 0 ? legL : legR, 'WebFoot', [0.22, 0.05, 0.28], [s * 0.04, -0.25, 0.08], mats.shade, { seg: [8, 3] });
    }
    card(head, 'Grin', [0.22, 0.014, 0.012], [0, -0.07, 0.17], mats, { front: 'ink', side: 'ink' });
    facet(head, 'Throat', [0.2, 0.1, 0.1], [0, -0.12, 0.1], mats.belly, { seg: [8, 5] });
    // tennis gear: a yellow cap turned backwards
    facet(head, 'Cap', [0.3, 0.1, 0.28], [0, 0.12, -0.04], mats.gear, { seg: [9, 5] });
    facet(head, 'CapBrim', [0.18, 0.02, 0.12], [0, 0.1, -0.2], mats.gear, { seg: [8, 3] });
  } else if (friend.animal === 'bear') {
    for (const s of [-1, 1]) {
      const side = s < 0 ? 'L' : 'R';
      facet(head, `Ear${side}`, [0.12, 0.12, 0.06], [s * 0.14, 0.17, -0.02], mats.shade, { seg: [8, 5] });
      facet(head, `InnerEar${side}`, [0.065, 0.065, 0.03], [s * 0.14, 0.17, 0.01], mats.belly, { seg: [8, 5] });
    }
    facet(head, 'Snout', [0.18, 0.13, 0.12], [0, -0.06, 0.15], mats.belly, { seg: [8, 5] });
    facet(body, 'Shoulder', [0.48, 0.16, 0.32], [0, 0.22, 0], mats.shade, { seg: [8, 4] });
    facet(body, 'BellyPatch', [0.24, 0.26, 0.06], [0, -0.02, 0.16], mats.belly, { seg: [8, 6] });
    // baseball gear: a cap with a brim and a button
    facet(head, 'Cap', [0.34, 0.16, 0.32], [0, 0.15, -0.01], mats.gear, { seg: [9, 5] });
    facet(head, 'CapBrim', [0.22, 0.025, 0.16], [0, 0.11, 0.17], mats.gear, { seg: [8, 3] });
    facet(head, 'CapButton', [0.035, 0.03, 0.035], [0, 0.235, -0.01], mats.accent, { seg: [6, 3] });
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

for (const friend of process.argv.includes('--locker') ? lockerFriends : FRIENDS) {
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
