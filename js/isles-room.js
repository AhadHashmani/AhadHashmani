/**
 * The room around the desk.
 *
 * Paper Isles used to float in a grey void. This builds the studio it belongs
 * in: a sunlit craft room with a big window, paper hills outside, shelves of
 * folded books, a woven rug, hanging lamps and dust turning in the light.
 *
 * The construction follows the cut-paper language of Kaleydo World's paper
 * set (`src/tv/worlds/paper.ts`, MIT © the Kaleydo authors): every prop is a
 * flat cardboard cut-out with a cream edge, and depth comes from layers rather
 * than from glossy materials.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import {
  CREAM, PALETTE, paper, paperMap, cutout, box, ridge, sheet, cloudShape,
  wallpaperTexture, floorTexture, rugTexture, windowSkyTexture, glowTexture,
  labelTexture,
} from './paper3d.js';

const FLOOR = -4.6;
const CEIL = 30;
const FRONT = 38;
const BACK = -42;
const SIDE = 54;

const wallMat = () => new THREE.MeshLambertMaterial({
  color: '#fff6e5',
  map: wallpaperTexture(),
});

const trimMat = (color = '#f1e3c9') => paper(color, { repeat: 0.55 });
const woodMat = (color = '#8b5f3d') => paper(color, { repeat: 1.4 });

function slab(w, h, d, mat, x, y, z, { cast = true, receive = true } = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

/** A row of books, leaning and stacked, for a shelf edge. */
function books(x, y, z, length, face = 'x') {
  const g = new THREE.Group();
  const colors = ['#d95d4a', '#4f9faf', '#e8b15d', '#708a5c', '#e8a2b4', '#4a6f9e', '#f1e6cb', '#a9744f'];
  let cursor = 0;
  let i = 0;
  while (cursor < length - 1.2) {
    const h = 2.1 + ((i * 7) % 11) * 0.11;
    const w = 0.72 + ((i * 5) % 7) * 0.05;
    const depth = 0.42 + (i % 3) * 0.08;
    const b = box(w, h, depth, colors[i % colors.length], 0.8);
    const lean = i % 9 === 4 ? 0.16 : i % 13 === 7 ? -0.12 : 0;
    b.rotation.z = lean;
    b.position.set(cursor + w / 2 + Math.abs(lean) * h * 0.5, h / 2 + (lean ? 0 : 0), 0);
    g.add(b);
    cursor += (w + 0.13) * (lean ? 1.6 : 1);
    i++;
  }
  if (face === 'x') {
    g.position.set(x, y, z);
  } else {
    g.rotation.y = Math.PI / 2;
    g.position.set(x, y, z);
  }
  return g;
}

/** A small potted plant, made of paper leaves. */
function plant(scale = 1) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55 * scale, 0.4 * scale, 0.9 * scale, 10),
    paper('#c97852', { repeat: 0.6 }),
  );
  pot.position.y = 0.45 * scale;
  pot.castShadow = true;
  g.add(pot);
  const leaf = new THREE.Shape();
  leaf.moveTo(0, 0);
  leaf.bezierCurveTo(0.45, 0.4, 0.55, 1.1, 0, 1.65);
  leaf.bezierCurveTo(-0.55, 1.1, -0.45, 0.4, 0, 0);
  for (let i = 0; i < 7; i++) {
    const m = cutout(leaf, 0.035, i % 2 ? '#7ba66c' : '#5d8f5c', '#e6edcf', 3);
    m.scale.setScalar(scale * (0.8 + (i % 3) * 0.15));
    m.position.y = 0.8 * scale;
    m.rotation.y = (i / 7) * Math.PI * 2;
    m.rotation.z = 0.42 + (i % 3) * 0.12;
    g.add(m);
  }
  return g;
}

/** A framed print on a wall; `axis` is the wall whose normal it faces. */
function framedPrint(w, h, colors, x, y, z, axis = 'x') {
  const g = new THREE.Group();
  const frame = box(0.28, h + 0.5, w + 0.5, '#8d6345');
  const matt = box(0.1, h, w, '#f6ecd6');
  matt.position.x = 0.18;
  const art = new THREE.Shape();
  art.moveTo(-w * 0.38, -h * 0.34);
  art.lineTo(-w * 0.12, h * 0.2);
  art.lineTo(w * 0.08, -h * 0.04);
  art.lineTo(w * 0.22, h * 0.13);
  art.lineTo(w * 0.38, -h * 0.34);
  art.lineTo(-w * 0.38, -h * 0.34);
  const hill = cutout(art, 0.02, colors[0], CREAM, 2);
  hill.rotation.y = -Math.PI / 2;
  hill.position.x = 0.27;
  const sun = new THREE.Mesh(
    new THREE.CircleGeometry(Math.min(w, h) * 0.09, 20),
    new THREE.MeshBasicMaterial({ color: colors[1] }),
  );
  sun.rotation.y = -Math.PI / 2;
  sun.position.set(0.29, h * 0.22, w * 0.23);
  g.add(frame, matt, hill, sun);
  // The print is modelled facing +x. Turn it toward the room it hangs in.
  if (axis === 'back') g.rotation.y = -Math.PI / 2;
  else if (axis === 'front') g.rotation.y = Math.PI / 2;
  else if (axis === 'right') g.rotation.y = Math.PI;
  g.position.set(x, y, z);
  return g;
}

function buildFrontWall(group) {
  const wall = wallMat();
  // left, right, below and above the window
  group.add(slab(30, CEIL - FLOOR, 1, wall, -39, (CEIL + FLOOR) / 2, FRONT));
  group.add(slab(36, CEIL - FLOOR, 1, wall, 36, (CEIL + FLOOR) / 2, FRONT));
  group.add(slab(42, 6.8, 1, wall, -3, -1.2, FRONT));
  group.add(slab(42, 5, 1, wall, -3, 27.5, FRONT));

  // painted wainscot all the way across the foot of the wall
  const wainscot = new THREE.MeshLambertMaterial({ color: '#8e9d8c', map: paperMap(3) });
  group.add(slab(108, 3.2, 0.32, wainscot, 0, -2.9, FRONT - 0.66));
  group.add(slab(108, 0.28, 0.6, trimMat('#e9d8bb'), 0, -1.2, FRONT - 0.7));
  for (let bx = -52; bx <= 52; bx += 6.5) {
    group.add(slab(0.32, 3.2, 0.5, trimMat('#7e8e7e'), bx, -2.9, FRONT - 0.84));
  }

  // window opening: deep cream casing, a chunky sill, three wide panes
  const frame = trimMat('#f6e9d0');
  group.add(slab(47, 0.9, 3.4, frame, -3, 1.9, FRONT - 1.3)); // sill
  group.add(slab(47, 0.55, 1.2, frame, -3, 25.4, FRONT - 0.8)); // head
  group.add(slab(0.9, 23.5, 1.2, frame, -24.5, 13.5, FRONT - 0.8));
  group.add(slab(0.9, 23.5, 1.2, frame, 18.5, 13.5, FRONT - 0.8));
  group.add(slab(0.46, 23.1, 1.15, frame, -10, 13.5, FRONT - 0.8));
  group.add(slab(0.46, 23.1, 1.15, frame, 4, 13.5, FRONT - 0.8));
  group.add(slab(42.4, 0.42, 1.15, frame, -3, 14.2, FRONT - 0.8));
  // inner lip in a slightly darker cut so the opening reads as thick card
  group.add(slab(44, 0.22, 0.3, trimMat('#c9a46a'), -3, 24.8, FRONT - 1.36));
  group.add(slab(0.22, 22.6, 0.3, trimMat('#c9a46a'), -24.05, 13.4, FRONT - 1.36));
  group.add(slab(0.22, 22.6, 0.3, trimMat('#c9a46a'), 18.05, 13.4, FRONT - 1.36));

  // glass: a barely-there blue sheet and one diagonal highlight per pane
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(42, 22.8),
    new THREE.MeshBasicMaterial({
      color: '#d6f0f7', transparent: true, opacity: 0.1,
      depthWrite: false, side: THREE.DoubleSide,
    }),
  );
  glass.rotation.y = Math.PI;
  glass.position.set(-3, 13.4, FRONT - 1.15);
  group.add(glass);
  for (const px of [-17, -3, 11]) {
    const shine = new THREE.Mesh(
      new THREE.PlaneGeometry(7.5, 23),
      new THREE.MeshBasicMaterial({
        color: '#fff8e8', transparent: true, opacity: 0.055,
        depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }),
    );
    shine.rotation.y = Math.PI;
    shine.rotation.z = 0.28;
    shine.position.set(px, 13.4, FRONT - 1.1);
    group.add(shine);
  }

  // what is outside: the painted sky, a low sun and real paper clouds
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(66, 38),
    new THREE.MeshBasicMaterial({ map: windowSkyTexture(), fog: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  sky.rotation.y = Math.PI;
  sky.position.set(-3, 13, FRONT + 5.2);
  group.add(sky);

  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: '#ffdca1', transparent: true, opacity: 0.38,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
  }));
  sunGlow.scale.set(6, 6, 1);
  sunGlow.position.set(11.8, 15.2, FRONT + 4.6);
  group.add(sunGlow);

  for (const [cx, cy, s, tint] of [[-15, 18.5, 2.4, '#fff8e8'], [7, 21, 1.5, '#fff3dc'], [-2, 8.2, 1.2, '#fff8e8']]) {
    const cloud = new THREE.Mesh(
      new THREE.ExtrudeGeometry(cloudShape(1), { depth: 0.08, bevelEnabled: false, curveSegments: 10 }),
      new THREE.MeshLambertMaterial({ color: tint, transparent: true, opacity: 0.92 }),
    );
    cloud.scale.set(s, s, s);
    cloud.position.set(cx, cy, FRONT + 4.2);
    group.add(cloud);
  }

  // soft shafts of afternoon light falling from the panes onto the desk
  const shaft = (a, b, c, d) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
      a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2],
    ], 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: '#ffe9bd', transparent: true, opacity: 0.022,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    mesh.renderOrder = 2;
    return mesh;
  };
  const shafts = new THREE.Group();
  shafts.add(
    shaft([-20, 24, FRONT - 2], [-5, 24, FRONT - 2], [-15, 0.1, 7], [0, 0.1, 7]),
    shaft([-3, 24, FRONT - 2], [10, 24, FRONT - 2], [1, 0.1, 7], [14, 0.1, 7]),
    shaft([12, 24, FRONT - 2], [17, 24, FRONT - 2], [18, 0.1, 7], [23, 0.1, 7]),
  );
  group.add(shafts);

  // curtains gathered at either side of the opening, with a wooden rod
  const curtain = (x, mirror) => {
    const geo = new THREE.PlaneGeometry(7.5, 24, 18, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      pos.setZ(i, Math.sin((px + 4) * 2.1) * 0.32 + Math.sin((px + 2) * 0.6) * 0.18);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
      color: '#d5a17c', map: paperMap(1.4), side: THREE.DoubleSide,
      transparent: true, opacity: 0.95,
    }));
    mesh.scale.x = mirror ? -1 : 1;
    mesh.position.set(x, 13.3, FRONT - 2.1);
    mesh.castShadow = true;
    return mesh;
  };
  group.add(curtain(-25.2, false), curtain(19.2, true));
  group.add(slab(52, 0.28, 0.28, woodMat('#8b6140'), -3, 25.9, FRONT - 2.1));
  for (const fx of [-29.2, 23.2]) {
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.48, 10, 8), woodMat('#8b6140'));
    finial.position.set(fx, 25.9, FRONT - 2.1);
    group.add(finial);
  }

  // a potted fern on the sill
  const fern = plant(0.9);
  fern.position.set(14.5, 2.35, FRONT - 2.2);
  group.add(fern);

  // a little card leaning against the glass
  const card = box(2.6, 3.2, 0.12, '#f5e6c8');
  card.rotation.z = -0.08;
  card.position.set(-20, 4.2, FRONT - 1.7);
  group.add(card);

  // shelves either side of the window, so the wall is a working studio and
  // not a flat backdrop even before the player looks at the desk.
  for (const [sx, len] of [[-39, 17], [36, 13]]) {
    group.add(slab(len + 2, 0.55, 3.2, trimMat('#8d6345'), sx, 8.7, FRONT - 2.5));
    const row = books(0, 0, 0, len);
    row.position.set(sx - len / 2 + 0.4, 9.0, FRONT - 2.1);
    group.add(row);
    for (const bx of [sx - len / 2, sx + len / 2]) {
      const bracket = box(0.3, 2.1, 2.4, '#7d5637');
      bracket.position.set(bx, 7.6, FRONT - 3.2);
      group.add(bracket);
    }
    const shelfPlant = plant(0.75);
    shelfPlant.position.set(sx + len / 2 - 1.2, 9.0, FRONT - 2.2);
    group.add(shelfPlant);
  }
  group.add(framedPrint(7, 5, ['#6b9690', '#e8b15d'], -39, 3.3, FRONT - 0.9, 'front'));
  group.add(framedPrint(6, 4.5, ['#b95f43', '#f1dfb0'], 36, 3.1, FRONT - 0.9, 'front'));

  // a paper clock over the window, its hands set to a golden afternoon
  const clock = new THREE.Group();
  clock.position.set(32, 15, BACK + 1.1);
  clock.rotation.y = 0;
  const face = new THREE.Mesh(new THREE.CircleGeometry(1.65, 32), new THREE.MeshLambertMaterial({ color: '#f7ecd6' }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.12, 6, 36), paper('#8d6345'));
  clock.add(face, ring);
  for (let i = 0; i < 12; i++) {
    const tick = box(0.07, 0.24, 0.06, '#6b5b4d');
    const a = (i / 12) * Math.PI * 2;
    tick.position.set(Math.sin(a) * 1.38, Math.cos(a) * 1.38, 0.08);
    tick.rotation.z = -a;
    clock.add(tick);
  }
  const hourHand = box(0.12, 0.9, 0.07, '#4b433e');
  hourHand.position.set(0.22, 0.32, 0.12);
  hourHand.rotation.z = -0.75;
  const minHand = box(0.09, 1.25, 0.06, '#4b433e');
  minHand.position.set(-0.36, 0.48, 0.14);
  minHand.rotation.z = 0.9;
  clock.add(hourHand, minHand);
  clock.add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshBasicMaterial({ color: '#d95d4a' })));
  group.add(clock);

  // bunting across the head of the window
  const bunting = new THREE.Group();
  const thread = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 52, 5),
    new THREE.MeshBasicMaterial({ color: '#7d6a55' }),
  );
  thread.rotation.z = Math.PI / 2;
  thread.position.set(0, 21.85, FRONT - 2.0);
  bunting.add(thread);
  const flagColors = ['#d95d4a', '#4f9faf', '#e8b15d', '#6f8f63'];
  for (let i = 0; i < 17; i++) {
    const flagShape = new THREE.Shape();
    flagShape.moveTo(-0.9, 0);
    flagShape.lineTo(0.9, 0);
    flagShape.lineTo(0, -1.7);
    flagShape.lineTo(-0.9, 0);
    const flag = cutout(flagShape, 0.045, flagColors[i % flagColors.length], CREAM, 3);
    flag.position.set(-24 + i * 3.0, 21.8, FRONT - 2.0);
    flag.rotation.z = Math.sin(i * 0.8) * 0.05;
    bunting.add(flag);
  }
  group.add(bunting);

  group.userData.shafts = shafts;
  group.userData.sunGlow = sunGlow;
}

function buildBackWall(group) {
  const wall = wallMat();
  group.add(slab(108, CEIL - FLOOR, 1, wall, 0, (CEIL + FLOOR) / 2, BACK));
  const wainscot = new THREE.MeshLambertMaterial({ color: '#8e9d8c', map: paperMap(3) });
  group.add(slab(108, 3.2, 0.32, wainscot, 0, -2.9, BACK + 0.66));
  group.add(slab(108, 0.28, 0.6, trimMat('#e9d8bb'), 0, -1.2, BACK + 0.7));

  // a working corkboard covered in folded studies
  const board = new THREE.Group();
  board.position.set(-2, 10.5, BACK + 1.1);
  const cork = slab(30, 16, 0.42, paper('#c69a64'), 0, 0, 0);
  board.add(cork);
  const frame = trimMat('#775237');
  board.add(slab(31.2, 0.6, 0.8, frame, 0, 8.2, 0.1));
  board.add(slab(31.2, 0.6, 0.8, frame, 0, -8.2, 0.1));
  board.add(slab(0.6, 17, 0.8, frame, -15.3, 0, 0.1));
  board.add(slab(0.6, 17, 0.8, frame, 15.3, 0, 0.1));
  const sheets = [
    ['#f7ecd6', -10, 4, 5.6, 6.4, 0.06],
    ['#dbe8e2', -3.8, 5.2, 4.4, 5.2, -0.04],
    ['#f3d8c8', 2, 3.9, 5.8, 6.8, 0.03],
    ['#f7ecd6', 8.5, 4.6, 4.8, 6, -0.06],
    ['#e7dfef', -7, -2.5, 6.2, 5, 0.05],
    ['#f8edd5', 3.2, -2.1, 6.6, 5.2, -0.03],
    ['#f1dfba', 10.6, -3, 3.6, 4.2, 0.08],
  ];
  for (const [color, sx, sy, sw, sh, rot] of sheets) {
    const sheetMesh = slab(sw, sh, 0.08, paper(color), sx, sy, 0.3);
    sheetMesh.rotation.z = rot;
    board.add(sheetMesh);
    // a quick pencil sketch on each sheet: wing, ridge, or a ring
    const ink = new THREE.Mesh(
      new THREE.PlaneGeometry(sw * 0.62, sh * 0.08),
      new THREE.MeshBasicMaterial({ color: '#5b5a55', transparent: true, opacity: 0.36 }),
    );
    ink.position.set(sx, sy + sh * 0.16, 0.36);
    ink.rotation.z = rot + (sx % 2 ? 0.25 : -0.18);
    board.add(ink);
    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 8, 6),
      new THREE.MeshBasicMaterial({ color: sx % 3 ? '#d95d4a' : '#4f9faf' }),
    );
    pin.position.set(sx + sw * 0.1, sy + sh * 0.42, 0.42);
    board.add(pin);
  }
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(7.5, 2.4),
    new THREE.MeshBasicMaterial({ map: labelTexture('PAPER ISLES', { w: 512, h: 164, size: 84, bg: '#f7ecd6' }) }),
  );
  sign.position.set(0, -6.5, 0.34);
  board.add(sign);
  group.add(board);

  // a low cabinet and a few storage boxes under the board
  group.add(slab(34, 4.6, 5.5, woodMat('#8f6242'), -2, -2.3, BACK + 4.1));
  group.add(slab(34.6, 0.3, 6, trimMat('#6d4a32'), -2, 0.1, BACK + 4.1));
  for (let i = 0; i < 4; i++) {
    const drawer = slab(7.1, 2.8, 0.22, trimMat('#e3cdaa'), -15 + i * 8.7, -2.4, BACK + 6.95);
    group.add(drawer);
    const pull = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.08, 6, 12), woodMat('#5d3e2a'));
    pull.position.set(-15 + i * 8.7, -2.4, BACK + 7.1);
    group.add(pull);
  }

  // framed paper studies on the wall, left and right of the board
  group.add(framedPrint(8, 6, ['#76a0a6', '#e7b15b'], -42, 11, BACK + 0.8, 'back'));
  group.add(framedPrint(6, 5, ['#b95f43', '#f0d79e'], 39, 13, BACK + 0.8, 'back'));
  const shelf = slab(22, 0.7, 3, trimMat('#8d6345'), 40, 6.5, BACK + 2.2);
  group.add(shelf);
  const shelfBooks = books(0, 7.1, 0, 20);
  shelfBooks.position.set(29.5, 6.9, BACK + 2.2);
  group.add(shelfBooks);
}

function buildSideWalls(group) {
  const wall = wallMat();
  group.add(slab(1, CEIL - FLOOR, 82, wall, -SIDE, (CEIL + FLOOR) / 2, -2));
  // The right wall is cut around its window instead of being a solid sheet
  // with a sky plane pasted in front: the reveal is real, so the opening still
  // reads as a window when the chase camera swings past it.
  const sideWinZ = 14;
  group.add(slab(1, CEIL - FLOOR, 33, wall, SIDE, (CEIL + FLOOR) / 2, -26.5));
  group.add(slab(1, 6.6, 48, wall, SIDE, -1.2, sideWinZ));
  group.add(slab(1, 5, 48, wall, SIDE, 27.5, sideWinZ));
  group.add(slab(1, CEIL - FLOOR, 1, wall, SIDE, (CEIL + FLOOR) / 2, 38.5));
  for (const side of [-1, 1]) {
    const x = side * (SIDE - 0.66);
    group.add(slab(0.3, 3.2, 82, new THREE.MeshLambertMaterial({ color: '#8e9d8c', map: paperMap(3) }), x, -2.9, -2));
    group.add(slab(0.6, 0.28, 82, trimMat('#e9d8bb'), side * (SIDE - 0.7), -1.2, -2));
  }

  // shelves running down the left wall, filled with folded books and jars
  for (let level = 0; level < 3; level++) {
    const y = 1.8 + level * 5.1;
    group.add(slab(1.2, 0.55, 40, trimMat('#8d6345'), -SIDE + 1.1, y, -2));
    const row = books(0, 0, 0, 38);
    row.position.set(-SIDE + 1.65, y + 0.28, -21);
    row.rotation.y = Math.PI / 2;
    group.add(row);
    if (level === 0) {
      const p = plant(0.7);
      p.position.set(-SIDE + 1.8, y + 0.3, 13);
      group.add(p);
      const stack = box(2.8, 2.4, 2.2, '#c9a46a');
      stack.position.set(-SIDE + 1.8, y + 1.5, 5);
      group.add(stack);
    }
    if (level === 1) group.add(framedPrint(7, 5, ['#5f8f8a', '#e7b15b'], -SIDE + 0.8, y + 5.5, -13, 'left'));
  }

  // The second window is on the right wall, exactly where the launch run
  // points: a folded dart takes off toward a wall of afternoon sky instead of
  // an empty backdrop. It is a shallow studio window rather than a cut wall,
  // so the flight silhouette and the course stay legible against it.
  const winZ = sideWinZ;
  const frame = trimMat('#f6e9d0');
  group.add(slab(3.8, 0.9, 49, frame, SIDE - 2.0, 1.9, winZ));
  group.add(slab(1.5, 0.55, 48, frame, SIDE - 0.9, 25.3, winZ));
  group.add(slab(1.5, 23.5, 0.9, frame, SIDE - 0.9, 13.5, winZ - 24));
  group.add(slab(1.5, 23.5, 0.9, frame, SIDE - 0.9, 13.5, winZ + 24));
  group.add(slab(1.3, 23.1, 0.46, frame, SIDE - 0.9, 13.5, winZ - 8));
  group.add(slab(1.3, 23.1, 0.46, frame, SIDE - 0.9, 13.5, winZ + 8));
  group.add(slab(1.3, 0.42, 47.5, frame, SIDE - 0.9, 14.0, winZ));

  const sideSky = new THREE.Mesh(
    new THREE.PlaneGeometry(47, 25),
    new THREE.MeshBasicMaterial({ map: windowSkyTexture(), fog: false, toneMapped: false, side: THREE.DoubleSide }),
  );
  sideSky.rotation.y = -Math.PI / 2;
  sideSky.position.set(SIDE + 4.5, 13.1, winZ);
  group.add(sideSky);

  const sideSun = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: '#ffd79e', transparent: true, opacity: 0.4,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
  }));
  sideSun.scale.set(8, 8, 1);
  sideSun.position.set(SIDE + 3.9, 17.2, winZ + 9);
  group.add(sideSun);

  for (const [cz, cy, s] of [[winZ - 11, 20, 2.0], [winZ + 9, 8.5, 1.3]]) {
    const c = new THREE.Mesh(
      new THREE.ExtrudeGeometry(cloudShape(1), { depth: 0.1, bevelEnabled: false, curveSegments: 10 }),
      new THREE.MeshLambertMaterial({ color: '#fff7e7', transparent: true, opacity: 0.9 }),
    );
    c.scale.set(s, s, s);
    c.rotation.y = -Math.PI / 2;
    c.position.set(SIDE + 3.7, cy, cz);
    group.add(c);
  }

  // curtains at the sides of the side window, gathered against the wall
  for (const cz of [winZ - 20, winZ + 20]) {
    const geo = new THREE.PlaneGeometry(7, 24, 18, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      pos.setZ(i, Math.sin((px + 4) * 2.1) * 0.3);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
      color: '#d5a17c', map: paperMap(1.4), side: THREE.DoubleSide,
      transparent: true, opacity: 0.95,
    }));
    mesh.rotation.y = -Math.PI / 2;
    mesh.position.set(SIDE - 2.3, 13.2, cz);
    mesh.castShadow = true;
    group.add(mesh);
  }
  group.add(slab(1.4, 0.28, 0.28, woodMat('#8b6140'), SIDE - 2.2, 25.8, winZ));
  for (const cz of [winZ - 22, winZ + 22]) {
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.48, 10, 8), woodMat('#8b6140'));
    finial.position.set(SIDE - 2.2, 25.8, cz);
    group.add(finial);
  }

  // bunting across the side window, the same festival paper as the front one
  const sideBunting = new THREE.Group();
  const sideThread = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 45, 5),
    new THREE.MeshBasicMaterial({ color: '#7d6a55' }),
  );
  sideThread.rotation.x = Math.PI / 2;
  sideThread.position.set(SIDE - 2.15, 23.9, winZ);
  sideBunting.add(sideThread);
  for (let i = 0; i < 15; i++) {
    const flagShape = new THREE.Shape();
    flagShape.moveTo(-0.82, 0);
    flagShape.lineTo(0.82, 0);
    flagShape.lineTo(0, -1.5);
    flagShape.lineTo(-0.82, 0);
    const flag = cutout(flagShape, 0.045, ['#d95d4a', '#4f9faf', '#e8b15d', '#6f8f63'][i % 4], CREAM, 3);
    flag.rotation.y = -Math.PI / 2;
    flag.position.set(SIDE - 2.1, 23.8, winZ - 21 + i * 3);
    sideBunting.add(flag);
  }
  group.add(sideBunting);
  const sideFern = plant(0.8);
  sideFern.position.set(SIDE - 2.2, 2.3, winZ - 18);
  group.add(sideFern);

  // a low window seat with a cushion and two books
  group.add(slab(4.5, 3.2, 16, woodMat('#8d6345'), SIDE - 2.8, 0.2, winZ - 2));
  const cushion = box(4.2, 1.2, 14.5, '#d98b64');
  cushion.position.set(SIDE - 3.0, 2.15, winZ - 2);
  group.add(cushion);
  const seatBooks = books(0, 0, 0, 8);
  seatBooks.position.set(SIDE - 3.4, 2.8, winZ + 2);
  seatBooks.rotation.y = Math.PI / 2;
  group.add(seatBooks);
}

function buildFloor(group) {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 96),
    new THREE.MeshLambertMaterial({ map: floorTexture(), color: '#fff5e4' }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, FLOOR, -2);
  floor.receiveShadow = true;
  group.add(floor);

  const rug = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 56),
    new THREE.MeshLambertMaterial({ map: rugTexture() }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, FLOOR + 0.035, 1);
  rug.receiveShadow = true;
  group.add(rug);

  // the desk stands on turned timber legs, with a cross brace at either end
  const leg = woodMat('#7c5235');
  for (const x of [-26.5, 26.5]) {
    for (const z of [-18.5, 18.5]) {
      const l = slab(1.1, 4.6, 1.1, leg, x, FLOOR + 2.4, z);
      l.castShadow = true;
      group.add(l);
      const foot = slab(1.7, 0.35, 1.7, trimMat('#5c3c27'), x, FLOOR + 0.2, z);
      group.add(foot);
    }
    const brace = slab(0.7, 0.7, 36.4, leg, x, FLOOR + 1.0, 0);
    group.add(brace);
  }
}

function buildCeiling(group) {
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(112, 84),
    new THREE.MeshLambertMaterial({ color: '#efe2cb', map: paperMap(6) }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, CEIL, -2);
  group.add(ceiling);

  for (let z = -34; z <= 30; z += 12.8) {
    group.add(slab(112, 1.15, 1.45, woodMat('#8c6445'), 0, CEIL - 0.75, z, { cast: false }));
  }

  const lamps = new THREE.Group();
  for (const [x, z] of [[-22, 6], [22, -8]]) {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 8, 6), paper('#4b433e'));
    cord.position.set(x, CEIL - 4, z);
    lamps.add(cord);
    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(2.6, 2.1, 8, 1, true),
      new THREE.MeshLambertMaterial({ color: '#e8b15d', side: THREE.DoubleSide, map: paperMap(1) }),
    );
    shade.position.set(x, CEIL - 8.4, z);
    shade.rotation.x = Math.PI;
    shade.castShadow = true;
    lamps.add(shade);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 12, 8),
      new THREE.MeshBasicMaterial({ color: '#fff1be' }),
    );
    bulb.position.set(x, CEIL - 9.2, z);
    lamps.add(bulb);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: '#ffd08a', transparent: true, opacity: 0.45,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    glow.scale.set(4.8, 4.8, 1);
    glow.position.set(x, CEIL - 9.2, z);
    lamps.add(glow);
  }
  group.add(lamps);
  group.userData.lamps = lamps;
}

function buildDust(group) {
  const count = 150;
  const positions = new Float32Array(count * 3);
  const base = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = -30 + Math.random() * 60;
    const y = 0.4 + Math.random() * 20;
    const z = -4 + Math.random() * 36;
    positions.set([x, y, z], i * 3);
    base.set([x, y, z], i * 3);
    phase[i] = Math.random() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geo, new THREE.PointsMaterial({
    map: glowTexture(), color: '#ffe9bb', size: 0.24, transparent: true,
    opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  }));
  points.frustumCulled = false;
  group.add(points);
  return { points, positions, base, phase };
}

/**
 * Build the whole studio. The caller puts the returned group in the scene and
 * calls `animate(time)` once a frame; the desk and book stay where they were.
 */
export function buildStudio() {
  const group = new THREE.Group();
  buildFloor(group);
  buildBackWall(group);
  buildSideWalls(group);
  buildFrontWall(group);
  buildCeiling(group);
  const dust = buildDust(group);

  const animate = (time) => {
    const { points, positions, base, phase } = dust;
    for (let i = 0; i < phase.length; i++) {
      const p = phase[i];
      positions[i * 3] = base[i * 3] + Math.sin(time * 0.19 + p) * 0.65;
      positions[i * 3 + 1] = base[i * 3 + 1] + Math.sin(time * 0.33 + p * 1.7) * 0.7;
      positions[i * 3 + 2] = base[i * 3 + 2] + Math.cos(time * 0.16 + p) * 0.5;
    }
    points.geometry.attributes.position.needsUpdate = true;
    if (group.userData.shafts) {
      group.userData.shafts.children.forEach((s, i) => {
        s.material.opacity = 0.026 + Math.sin(time * 0.35 + i * 1.7) * 0.009;
      });
    }
    if (group.userData.sunGlow) {
      group.userData.sunGlow.material.opacity = 0.55 + Math.sin(time * 0.5) * 0.08;
    }
  };

  return { group, animate, dust };
}
