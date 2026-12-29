/**
 * Paper Isles, the set.
 *
 * A pop-up book opened on a very big desk. The book is the island: layered
 * paper hills with snow on the far ones, a paper sea with sliding waves, a
 * lighthouse, a pinwheel, cottages, trees, boats, clouds on strings and a few
 * paper birds. Around it stand the things a desk has on it: a pencil, a mug, a
 * ruler, scissors, sticky notes, tape and a desk lamp.
 *
 * The set is adapted from Kaleydo World's Paper Isles (`src/tv/worlds/paper.ts`,
 * MIT © the Kaleydo authors) — the sheets, cut edges, clouds on strings and
 * the pop-up construction are theirs; the desk, its props, the hoops and the
 * runway layout are this project's.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import {
  PALETTE, CREAM, paper, paperMap, woodTexture, pageTexture, sketchTexture, cuttingMatTexture, runwayTexture,
  rulerTexture, cutout, flatCutout, box, ridge, peaks, sheet,
  snowCaps, cloudShape, tree, cottage, boat, bird, glowTexture,
} from './paper3d.js';
import { RING_COURSE, ISLES, ISLES_MODES } from '/AhadHashmani/shared/isles.js';
import { buildStudio } from './isles-room.js';

function shadowed(object) {
  object.traverse((n) => {
    if (n.isMesh) {
      n.castShadow = true;
      n.receiveShadow = true;
    }
  });
  return object;
}

/** A wall of paper hills, one sheet behind the next, standing on the book. */
function buildHills() {
  const group = new THREE.Group();
  const hills = [
    { z: -1.1, color: '#9ad06f', base: 1.12, hills: [[-3.2, 1.8, 0.9], [1.6, 2.1, 1.1], [4.2, 1.4, 0.7]], wave: 0.16, half: 4.9 },
    { z: -1.7, color: '#82c764', base: 1.25, hills: [[-4.1, 2.2, 1.15], [0.2, 2.5, 1.35], [3.4, 1.9, 0.95]], wave: 0.22, half: 5.2 },
    { z: -2.4, color: '#67b45c', base: 1.4, hills: [[-2.4, 2.4, 1.35], [2.8, 2.2, 1.2], [5.0, 1.6, 0.8]], wave: 0.25, half: 5.4 },
    { z: -3.2, color: '#549d63', base: 1.55, hills: [[-3.6, 2.6, 1.5], [1.0, 2.8, 1.6]], wave: 0.3, half: 5.6 },
    { z: -4.0, color: '#5d9a83', base: 1.7, hills: [[-1.8, 2.6, 1.7], [3.8, 2.2, 1.2]], wave: 0.34, half: 5.8 },
    { z: -4.9, color: '#7f9fbd', base: 1.85, peaks: [[-3.4, 1.8, 1.9], [2.6, 2.0, 2.1], [5.2, 1.2, 1.2]], wave: 0.3, half: 5.8, snow: 3.0 },
    { z: -5.9, color: '#a3b9d4', base: 2.0, peaks: [[-4.4, 2.2, 2.2], [0.4, 2.6, 2.5], [4.6, 1.8, 1.7]], wave: 0.26, half: 5.6, snow: 3.3 },
  ];
  for (const def of hills) {
    const top = def.peaks
      ? peaks(def.base, def.peaks)
      : ridge(def.base, def.hills, def.wave, def.z);
    const mesh = sheet(-def.half, def.half, top, def.color, 0.12);
    mesh.position.set(0, 0.52, def.z);
    group.add(mesh);
    if (def.snow !== undefined) {
      for (const cap of snowCaps(-def.half, def.half, top, def.snow, 0.1)) {
        cap.position.set(0, 0.52, def.z + 0.09);
        group.add(cap);
      }
    }
    // a soft strip of shadow on the sheet behind, as each layer lifts off the page
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(def.half * 2, 0.22),
      new THREE.MeshBasicMaterial({ color: '#4f5038', transparent: true, opacity: 0.07, depthWrite: false }),
    );
    shadow.position.set(0, 0.55, def.z + 0.2);
    group.add(shadow);
  }
  return group;
}

/** The book: a cloth cover, two cream page blocks and the printed pages. */
function buildBook() {
  const group = new THREE.Group();
  const cover = box(19.8, 0.2, 15.8, '#8e4b3c');
  cover.position.y = 0.1;
  group.add(cover);
  const spine = box(0.9, 0.46, 15.6, '#72382d');
  spine.position.set(0, 0.23, 0);
  group.add(spine);
  const pageMat = paper('#f8f1df', { repeat: 0.5 });
  const pageGeo = new THREE.BoxGeometry(9.1, 0.34, 15.1);
  for (const side of [-1, 1]) {
    const pages = new THREE.Mesh(pageGeo, pageMat);
    pages.position.set(side * 4.75, 0.35, 0);
    pages.castShadow = true;
    pages.receiveShadow = true;
    group.add(pages);
  }
  const printed = pageTexture();
  for (const side of [-1, 1]) {
    const top = new THREE.Mesh(
      new THREE.PlaneGeometry(8.8, 14.8),
      new THREE.MeshLambertMaterial({ map: printed, color: '#ffffff' }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.set(side * 4.75, 0.525, 0);
    top.receiveShadow = true;
    group.add(top);
  }
  // a ribbon bookmark, hanging over the front edge
  const ribbon = box(0.34, 0.035, 2.2, PALETTE.red, 0.2);
  ribbon.position.set(2.4, 0.54, 8.1);
  ribbon.rotation.x = -0.12;
  group.add(ribbon);
  const tassel = box(0.3, 0.02, 0.7, PALETTE.red, 0.2);
  tassel.position.set(2.45, 0.2, 9.2);
  group.add(tassel);
  group.userData.isBook = true;
  return group;
}

/** The island itself, its beach, the paper sea and everything that stands on it. */
function buildIsland() {
  const group = new THREE.Group();
  group.position.y = 0.53;

  const seaShape = new THREE.Shape();
  const beachShape = new THREE.Shape();
  const groundShape = new THREE.Shape();
  const outline = (shape, rx, rz, wobble = 0) => {
    for (let i = 0; i < 84; i++) {
      const a = (i / 84) * Math.PI * 2;
      const w = 1 + wobble * Math.sin(a * 3 + 1) + wobble * 0.6 * Math.sin(a * 7 + 2);
      const x = Math.cos(a) * rx * w;
      const z = Math.sin(a) * rz * w;
      // shape space: (x, −z), so the island's front is at +z in the scene
      if (i === 0) shape.moveTo(x, -z);
      else shape.lineTo(x, -z);
    }
    shape.closePath();
  };
  outline(seaShape, 6.9, 5.4, 0.055);
  outline(beachShape, 6.4, 4.9, 0.05);
  outline(groundShape, 5.5, 4.2, 0.06);

  const sea = flatCutout(seaShape, 0.12, '#77bfe0', CREAM);
  sea.position.y = 0;
  const beach = flatCutout(beachShape, 0.18, '#f2dcaa', CREAM);
  beach.position.y = 0.1;
  const land = flatCutout(groundShape, 0.36, '#96cc78', CREAM);
  land.position.y = 0.24;
  group.add(sea, beach, land);

  // a few low ridges, so the island is not a pancake
  const ridgeTop = ridge(0.64, [[-3.0, 1.6, 0.16], [2.0, 2.0, 0.2]], 0.08, 3);
  const ridgeMesh = sheet(-4.4, 4.4, ridgeTop, '#a6d488', 0.1);
  ridgeMesh.position.set(0, 0.6, -1.1);
  group.add(ridgeMesh);

  // ---- cottages and trees around the edge, on the flat page
  const cottageSpots = [
    [-3.3, 1.0, 0.35], [3.2, 0.2, -0.5], [-2.0, -0.9, 0.1], [2.1, 1.5, 0.8],
  ];
  const walls = ['#fff4e0', '#ffe6d0', '#e8f2ff', '#fff0b3'];
  const roofs = ['#e76f51', '#6d8ed8', '#e9a23b', '#d95d7a'];
  for (let i = 0; i < cottageSpots.length; i++) {
    const [x, z, rot] = cottageSpots[i];
    const house = cottage(walls[i % walls.length], roofs[i % roofs.length]);
    house.position.set(x, 0.6, z);
    house.rotation.y = rot;
    house.scale.setScalar(0.9);
    group.add(house);
  }
  const treeSpots = [
    [-4.6, 2.2], [-4.2, 0.2], [-3.5, -1.6], [-1.2, 2.4], [0.4, 2.8],
    [2.6, 2.6], [4.4, 1.4], [4.6, -0.6], [3.6, -2.2], [1.4, -2.4],
  ];
  const greens = ['#5fae5c', '#79c06a', '#4d9a58', '#8ccc72'];
  for (let i = 0; i < treeSpots.length; i++) {
    const [x, z] = treeSpots[i];
    const t = tree(greens[i % greens.length], 0.7 + (i % 3) * 0.12);
    t.position.set(x, 0.6, z);
    t.rotation.y = i * 0.7;
    group.add(t);
  }

  // ---- the lighthouse, with its sweeping beam
  const lighthouse = new THREE.Group();
  lighthouse.position.set(-4.2, 0.6, 1.9);
  const tower = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.55, 2.3, 12),
    paper('#fbf5e6', { repeat: 0.6 }),
  );
  tower.position.y = 1.15;
  tower.castShadow = true;
  const stripeMat = paper('#e2604c', { repeat: 0.6 });
  for (const y of [0.68, 1.5]) {
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.25, 12), stripeMat);
    stripe.position.y = y;
    stripe.castShadow = true;
    lighthouse.add(stripe);
  }
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.14, 12), paper('#6b4a36'));
  gallery.position.y = 2.36;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.5, 10), paper('#cc5a46'));
  roof.position.y = 2.62;
  roof.castShadow = true;
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.19, 10, 8),
    new THREE.MeshBasicMaterial({ color: '#ffe6a8' }),
  );
  lamp.position.y = 2.42;
  const light = new THREE.PointLight('#ffd9a0', 2.2, 16, 2);
  light.position.y = 2.42;
  const beam = new THREE.Group();
  const beamMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.9, 7.5, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: '#ffe8bd', transparent: true, opacity: 0.12,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }),
  );
  beamMesh.rotation.z = Math.PI / 2;
  beamMesh.position.x = 3.7;
  beam.add(beamMesh);
  beam.position.y = 2.42;
  lighthouse.add(tower, gallery, roof, lamp, light, beam);
  group.add(lighthouse);

  // ---- the pinwheel on the other side
  const pinwheel = new THREE.Group();
  pinwheel.position.set(4.0, 0.6, 1.6);
  const stick = box(0.1, 2.5, 0.1, '#c89b62');
  stick.position.y = 1.25;
  const blades = new THREE.Group();
  blades.position.y = 2.5;
  const bladeColors = ['#ff6b6b', '#ffd166', '#4ecdc4', '#6c8cff'];
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(1.2, 0);
    s.lineTo(1.2, 1.2);
    s.lineTo(0, 0);
    const blade = cutout(s, 0.03, bladeColors[i], CREAM, 1);
    blade.rotation.z = (i * Math.PI) / 2;
    blades.add(blade);
  }
  const hub = box(0.2, 0.2, 0.12, '#fffdf5');
  blades.add(hub);
  pinwheel.add(stick, blades);
  group.add(pinwheel);

  // ---- the sea: sliding paper waves and three boats
  const waves = [];
  const blues = ['#5fb2dc', '#72bfe4', '#86cbea', '#9ad6ef'];
  for (let row = 0; row < 4; row++) {
    const shape = new THREE.Shape();
    const x0 = -6.4;
    const x1 = 6.4;
    const zRow = 3.2 + row * 0.62;
    const n = 56;
    shape.moveTo(x0, zRow - 0.26);
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const u = (((x - x0) / 1.5) % 1 + 1) % 1;
      const top = zRow + Math.pow(Math.sin(u * Math.PI), 0.7) * 0.16;
      shape.lineTo(x, top);
    }
    shape.lineTo(x1, zRow - 0.26);
    shape.lineTo(x0, zRow - 0.26);
    const wave = flatCutout(shape, 0.09, blues[row % blues.length], CREAM);
    wave.position.y = 0.16 + row * 0.004;
    wave.userData.phase = row * 1.7;
    wave.userData.baseX = 0;
    group.add(wave);
    waves.push(wave);
  }
  const boats = [];
  const boatSpots = [[-3.6, 3.5], [2.5, 4.0], [-0.4, 4.5]];
  for (let i = 0; i < boatSpots.length; i++) {
    const b = boat(i === 1 ? '#ffe9c8' : '#fffdf6');
    b.position.set(boatSpots[i][0], 0.32, boatSpots[i][1]);
    b.rotation.y = i * 0.8;
    b.userData.phase = i * 1.4;
    b.userData.baseY = 0.32;
    group.add(b);
    boats.push(b);
  }

  // ---- clouds on strings, high over the book
  const clouds = [];
  const strings = new THREE.Group();
  const cloudSpots = [
    [-4.2, 5.2, -1.8, 0.9], [3.8, 5.8, -0.6, 1.1], [-2.4, 6.4, 2.2, 0.8],
    [1.6, 5.5, 3.0, 0.7], [4.8, 6.7, 1.4, 0.65],
  ];
  for (let i = 0; i < cloudSpots.length; i++) {
    const [x, y, z, r] = cloudSpots[i];
    const cloud = cutout(cloudShape(r * 0.7), 0.05, '#fffdf5', CREAM, 3);
    cloud.position.set(x, y, z);
    cloud.userData = { phase: i * 1.1, baseX: x, baseY: y, z };
    group.add(cloud);
    clouds.push(cloud);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, y - r * 0.1, z),
        new THREE.Vector3(x * 0.9, 2.2, z * 0.9),
      ]),
      new THREE.LineBasicMaterial({ color: '#8c7f6a', transparent: true, opacity: 0.35 }),
    );
    strings.add(line);
  }
  group.add(strings);

  // ---- bunting between two poles at the back of the book
  const bunting = new THREE.Group();
  const flagColors = ['#f1652f', '#ffc65c', '#6fb267', '#5f9fc8', '#e8a2b4'];
  for (const z of [-4.6, -5.4]) {
    const poleMat = paper('#c89b62');
    for (const side of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4.1, 8), poleMat);
      pole.position.set(side * 5.2, 2.05, z);
      pole.castShadow = true;
      bunting.add(pole);
    }
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const x = -5.2 + 10.4 * t;
      const y = 3.85 - Math.sin(t * Math.PI) * 0.55;
      pts.push(new THREE.Vector3(x, y, z));
      if (i > 0 && i < 14) {
        const s = new THREE.Shape();
        s.moveTo(-0.16, 0);
        s.lineTo(0.16, 0);
        s.lineTo(0, -0.3);
        s.lineTo(-0.16, 0);
        const flag = cutout(s, 0.02, flagColors[i % flagColors.length], CREAM, 1);
        flag.position.set(x, y, z);
        flag.rotation.y = Math.PI / 2;
        bunting.add(flag);
      }
    }
    bunting.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: '#6b5b45' }),
    ));
  }
  group.add(bunting);

  // ---- paper birds, circling slowly
  const birds = [];
  for (let i = 0; i < 4; i++) {
    const b = bird(i % 2 ? '#f6f1e4' : '#fffaf0');
    b.userData = { phase: i * 1.6, radius: 4.4 + i * 0.5, y: 5.3 + i * 0.25 };
    group.add(b);
    birds.push(b);
  }

  // ---- the pop-up fold under the island, so it rises from the page
  const fold = new THREE.Mesh(
    new THREE.ConeGeometry(3.2, 1.6, 4, 1, false),
    paper('#f0e2c4', { repeat: 0.5 }),
  );
  fold.position.set(0, -0.4, 0);
  fold.rotation.y = Math.PI / 4;
  fold.scale.set(1.7, 1, 1.3);
  group.add(fold);

  group.userData = { waves, boats, clouds, birds, pinwheel: blades, beam };
  shadowed(group);
  // the waves and clouds are paper thin: they do not need to cast a shadow
  waves.forEach((w) => { w.castShadow = false; });
  clouds.forEach((c) => { c.castShadow = false; });
  return group;
}

/** Everything else on the desk: the lamp, pencil, mug, scissors and notes. */
function buildDeskProps() {
  const group = new THREE.Group();

  // ---- the desk lamp, with a warm pool under its shade
  const lamp = new THREE.Group();
  lamp.position.set(-24.5, 0, -15);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 0.34, 24), paper('#415065'));
  base.position.y = 0.17;
  base.castShadow = true;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 12, 10), paper('#46556b'));
  stem.position.y = 6;
  stem.castShadow = true;
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 9.5, 10), paper('#46556b'));
  arm.position.set(3.4, 11.4, 0.4);
  arm.rotation.z = -0.62;
  arm.rotation.x = 0.16;
  arm.castShadow = true;
  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 2.5, 2.3, 20, 1, true),
    new THREE.MeshLambertMaterial({ color: '#f2c46a', side: THREE.DoubleSide }),
  );
  shade.position.set(7.1, 12.4, 0.6);
  shade.rotation.z = -0.4;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffe9b0' }));
  bulb.position.set(6.9, 11.9, 0.6);
  const light = new THREE.PointLight('#ffd9a3', 90, 48, 2);
  light.position.set(6.2, 11.6, 0.6);
  lamp.add(base, stem, arm, shade, bulb, light);
  group.add(lamp);

  // a soft pool of lamp light on the desk, additive and unobtrusive
  const glow = new THREE.Mesh(
    new THREE.CircleGeometry(9, 40),
    new THREE.MeshBasicMaterial({
      color: '#ffe7b8', transparent: true, opacity: 0.14,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.set(-17.5, 0.012, -14.5);
  group.add(glow);

  // ---- the pencil, lying across the desk
  const pencil = new THREE.Group();
  pencil.position.set(-23.5, 0.62, -0.5);
  pencil.rotation.y = 0.18;
  const hex = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 15, 6), paper('#f2c245', { repeat: 0.35 }));
  hex.rotation.x = Math.PI / 2;
  hex.position.z = -1.5;
  hex.castShadow = true;
  const wood = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.2, 1.4, 8), paper('#e9cfa8'));
  wood.rotation.x = Math.PI / 2;
  wood.position.z = -9.7;
  const lead = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.7, 8), new THREE.MeshLambertMaterial({ color: '#3b3a42' }));
  lead.rotation.x = Math.PI / 2;
  lead.position.z = -10.7;
  const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.7, 12), paper('#c8ccd2'));
  ferrule.rotation.x = Math.PI / 2;
  ferrule.position.z = 6.35;
  const eraser = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 1.2, 12), paper('#e8a2b4'));
  eraser.rotation.x = Math.PI / 2;
  eraser.position.z = 7.3;
  pencil.add(hex, wood, lead, ferrule, eraser);
  group.add(pencil);

  // ---- a mug, seen from above as a ring
  const mug = new THREE.Group();
  mug.position.set(23, 0, -10);
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.5, 2.8, 24),
    paper('#fdf8ea', { repeat: 0.4 }),
  );
  body.position.y = 1.4;
  body.castShadow = true;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.68, 0.12, 8, 24), paper('#f1652f'));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 2.8;
  const coffee = new THREE.Mesh(
    new THREE.CircleGeometry(1.56, 24),
    new THREE.MeshLambertMaterial({ color: '#5a3a26' }),
  );
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.y = 2.72;
  const handle = new THREE.Mesh(
    new THREE.TorusGeometry(0.8, 0.16, 8, 18, Math.PI),
    paper('#fdf8ea'),
  );
  handle.position.set(1.7, 1.6, 0);
  handle.rotation.y = Math.PI / 2;
  mug.add(body, rim, coffee, handle);
  group.add(mug);

  // ---- scissors, folded shut
  const scissors = new THREE.Group();
  scissors.position.set(-17, 0.1, -17);
  scissors.rotation.y = -0.4;
  for (const side of [-1, 1]) {
    const blade = box(4.8, 0.06, 0.5, '#d6dbe2', 0.3);
    blade.position.set(0, 0.1, side * 0.31);
    blade.rotation.y = side * 0.16;
    const handle = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.13, 8, 18),
      paper(side > 0 ? '#e2604c' : '#f1652f'),
    );
    handle.position.set(-3.2, 0.1, side * 0.5);
    handle.rotation.x = Math.PI / 2;
    scissors.add(blade, handle);
  }
  const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.18, 10), paper('#8d939c'));
  screw.position.y = 0.2;
  scissors.add(screw);
  group.add(scissors);

  // ---- the wooden ruler
  const ruler = new THREE.Group();
  ruler.position.set(8, 0.05, 19.5);
  ruler.rotation.y = -0.05;
  const rulerBody = box(18, 0.1, 2.2, '#efd49a', 0.6);
  rulerBody.position.y = 0.05;
  const rulerTop = new THREE.Mesh(
    new THREE.PlaneGeometry(17.6, 2),
    new THREE.MeshLambertMaterial({ map: rulerTexture(), color: '#ffffff' }),
  );
  rulerTop.rotation.x = -Math.PI / 2;
  rulerTop.position.y = 0.11;
  ruler.add(rulerBody, rulerTop);
  group.add(ruler);

  // ---- sticky notes
  const noteColors = ['#ffe58a', '#ffc7d6', '#bfe3ff'];
  for (let i = 0; i < 3; i++) {
    const note = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.03, 2.4),
      paper(noteColors[i], { repeat: 0.4 }),
    );
    note.position.set(12 + i * 2.2, 0.03 + i * 0.034, -17 + (i % 2) * 1.3);
    note.rotation.y = -0.25 + i * 0.18;
    note.receiveShadow = true;
    group.add(note);
  }

  // ---- a roll of tape, kept off the launch lane
  const tape = new THREE.Group();
  tape.position.set(-4, 0, -18);
  const roll = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.36, 10, 28), paper('#f0e6cf'));
  roll.rotation.x = -Math.PI / 2;
  roll.position.y = 0.3;
  const hole = new THREE.Mesh(
    new THREE.CircleGeometry(0.94, 24),
    new THREE.MeshLambertMaterial({ color: '#b9a98d' }),
  );
  hole.rotation.x = -Math.PI / 2;
  hole.position.y = 0.59;
  tape.add(roll, hole);
  group.add(tape);

  // ---- paper clips
  for (let i = 0; i < 4; i++) {
    const clip = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.07, 6, 14, Math.PI * 1.6),
      new THREE.MeshLambertMaterial({ color: '#aeb6c2' }),
    );
    clip.rotation.x = -Math.PI / 2;
    clip.rotation.z = i * 0.8;
    clip.position.set(18 + i * 0.9, 0.08, 18 + (i % 2) * 0.7);
    group.add(clip);
  }

  // ---- a working sketch of the hoop course, and the scraps around it
  // A proper self-healing cutting mat under the launch lane. It gives the
  // chase-camera foreground a believable scale and grid instead of a big empty
  // sweep of desk wood.
  const mat = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 16),
    new THREE.MeshLambertMaterial({ map: cuttingMatTexture(), color: '#ffffff' }),
  );
  mat.rotation.set(-Math.PI / 2, 0, 0.02);
  mat.position.set(0, 0.008, 22);
  mat.receiveShadow = true;
  group.add(mat);

  const sketch = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 7.6),
    new THREE.MeshLambertMaterial({ map: sketchTexture(), color: '#ffffff' }),
  );
  sketch.rotation.set(-Math.PI / 2, 0, Math.PI / 2 + 0.16);
  sketch.position.set(-4, 0.022, 18.2);
  sketch.receiveShadow = true;
  group.add(sketch);
  const sketchShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(10.4, 8),
    new THREE.MeshBasicMaterial({ color: '#4a3a28', transparent: true, opacity: 0.08 }),
  );
  sketchShadow.rotation.set(-Math.PI / 2, 0, Math.PI / 2 + 0.16);
  sketchShadow.position.set(-3.9, 0.014, 18.3);
  group.add(sketchShadow);
  const notes = new THREE.Mesh(
    new THREE.PlaneGeometry(5.2, 7),
    new THREE.MeshLambertMaterial({ map: pageTexture(), color: '#ffffff' }),
  );
  notes.rotation.set(-Math.PI / 2, 0, 0.04);
  notes.position.set(-9, 0.024, 12.6);
  notes.receiveShadow = true;
  group.add(notes);
  for (const [sx, sz, sw, sd, rot, color] of [
    [-2.5, 18.2, 3.2, 2.4, -0.4, '#f4e3b8'],
    [3.2, 21.2, 2.6, 3.4, 0.22, '#dbe9e6'],
    [-12.8, 18.6, 2.1, 2.8, -0.12, '#f2d2bd'],
  ]) {
    const scrap = box(sw, 0.035, sd, color, 0.8);
    scrap.rotation.y = rot;
    scrap.position.set(sx, 0.04, sz);
    group.add(scrap);
  }
  const stub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 4.2, 6),
    paper('#e8b15d', { repeat: 0.4 }),
  );
  stub.rotation.z = Math.PI / 2;
  stub.rotation.y = 0.4;
  stub.position.set(-4.2, 0.28, 22.2);
  group.add(stub);

  // ---- washi tape, a closed sketchbook and a fat eraser in the near field:
  // the chase camera skims over this part of the desk, so it needs marks to
  // read as a real worktable rather than an empty plane of wood.
  const washi = [['#4f9faf', -8.5, 16.6, 0.12, 10, 0.65], ['#e8b15d', -1.5, 20.8, -0.2, 8, 0.5], ['#d95d4a', 4.2, 13.2, 0.45, 7, 0.45]];
  for (const [color, wx, wz, rot, wlen, wid] of washi) {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(wlen, wid),
      new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    strip.rotation.set(-Math.PI / 2, 0, rot);
    strip.position.set(wx, 0.026, wz);
    group.add(strip);
  }
  const closedBook = new THREE.Group();
  closedBook.position.set(-26, 0, 6.5);
  closedBook.rotation.y = 0.2;
  const cover = box(5.8, 0.7, 7.4, '#4a6f9e', 0.5);
  cover.position.y = 0.35;
  const pages = box(5.4, 0.45, 6.9, '#f6ecd6', 0.5);
  pages.position.y = 0.78;
  const band = box(0.5, 0.05, 7.5, '#d95d4a', 0.3);
  band.position.y = 1.02;
  closedBook.add(cover, pages, band);
  group.add(closedBook);
  const bigEraser = box(2.4, 0.9, 1.3, '#e8a2b4', 0.6);
  bigEraser.position.set(11, 0.45, 21.5);
  group.add(bigEraser);

  // ---- a coffee ring, left on the desk
  const stain = new THREE.Mesh(
    new THREE.RingGeometry(1.9, 2.14, 34),
    new THREE.MeshBasicMaterial({ color: '#8a5a35', transparent: true, opacity: 0.12 }),
  );
  stain.rotation.x = -Math.PI / 2;
  stain.position.set(16, 0.012, 8);
  group.add(stain);

  // ---- a stack of spare paper, tucked behind the launch lane so it cannot
  // fill the first chase-camera frame with a blank white page
  for (let i = 0; i < 4; i++) {
    const sheetPaper = box(8.4, 0.03, 11.2, '#fbf5e7', 0.8);
    sheetPaper.position.set(-25 + (i % 2) * 0.18, 0.03 + i * 0.032, 4.5 + (i % 3) * 0.12);
    sheetPaper.rotation.y = -0.12 + i * 0.012;
    group.add(sheetPaper);
  }

  shadowed(group);
  group.userData.mat = mat;
  return group;
}

/** The runway: a sheet taped to the desk, a windsock and a tall light. */
function buildStrip(strip) {
  const group = new THREE.Group();
  group.position.set(strip.x, 0, strip.z);
  group.rotation.y = strip.dir;
  const paperSheet = new THREE.Mesh(
    new THREE.PlaneGeometry(strip.halfW * 2, strip.halfL * 2),
    new THREE.MeshLambertMaterial({ map: runwayTexture(), color: '#ffffff' }),
  );
  paperSheet.rotation.x = -Math.PI / 2;
  paperSheet.position.y = 0.012;
  paperSheet.receiveShadow = true;
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(strip.halfW * 2 + 0.4, strip.halfL * 2 + 0.4),
    new THREE.MeshBasicMaterial({ color: '#4a3a28', transparent: true, opacity: 0.12 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.004;
  group.add(shadow, paperSheet);

  // the tape at each corner
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const tapeStrip = new THREE.Mesh(
        new THREE.PlaneGeometry(0.5, 0.22),
        new THREE.MeshLambertMaterial({ color: '#ffd9a0', transparent: true, opacity: 0.65 }),
      );
      tapeStrip.rotation.x = -Math.PI / 2;
      tapeStrip.rotation.z = 0.6;
      tapeStrip.position.set(x * strip.halfW * 0.96, 0.02, z * strip.halfL * 0.94);
      group.add(tapeStrip);
    }
  }

  // a windsock on a little pole at the side of the runway
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 3.2, 8), paper('#b8b2a4'));
  pole.position.set(strip.halfW + 0.75, 1.6, -strip.halfL * 0.5);
  pole.castShadow = true;
  const sock = new THREE.Mesh(
    new THREE.ConeGeometry(0.34, 1.15, 10, 1, true),
    new THREE.MeshLambertMaterial({ color: '#f1652f', side: THREE.DoubleSide }),
  );
  sock.rotation.z = -Math.PI / 2;
  sock.position.set(strip.halfW + 1.4, 3.05, -strip.halfL * 0.5);
  group.add(pole, sock);

  // the landing light, only bright while the strip is open
  const light = new THREE.PointLight('#9affc4', 0, 26, 2);
  light.position.set(0, 2.2, 0);
  const halo = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.7, 8, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: '#8effc0', transparent: true, opacity: 0,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    }),
  );
  halo.position.y = 4;
  group.add(light, halo);
  group.userData = { light, halo, sock };
  return group;
}

/** One hoop of paper, plus a thin glow ring for the next one. */
function buildHoop(x, y, z, dir, index) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = dir;
  const accent = ['#4f9faf', '#f1652f', '#e8b15d'][index % 3];
  // A hoop is a cut annulus of card, not a torus of foam: a flat cream band,
  // a cut edge in accent, and a hairline of ink around the outside. That keeps
  // the paper language even when the camera is right on top of one.
  const outer = new THREE.Mesh(
    new THREE.RingGeometry(1.38, 1.72, 56, 1),
    paper('#fbf4e2', { repeat: 0.35, side: THREE.DoubleSide }),
  );
  outer.castShadow = true;
  outer.receiveShadow = true;
  const outline = new THREE.Mesh(
    new THREE.TorusGeometry(1.74, 0.026, 5, 56),
    new THREE.MeshBasicMaterial({ color: '#6b4a35', transparent: true, opacity: 0.6 }),
  );
  const inner = new THREE.Mesh(
    new THREE.RingGeometry(1.43, 1.49, 56, 1),
    new THREE.MeshLambertMaterial({ color: accent, side: THREE.DoubleSide }),
  );
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(1.33, 0.055, 6, 56),
    new THREE.MeshLambertMaterial({ color: '#fff6df', emissive: accent, emissiveIntensity: 0.12 }),
  );
  const glow = new THREE.Mesh(
    new THREE.TorusGeometry(1.8, 0.12, 6, 44),
    new THREE.MeshBasicMaterial({
      color: '#ffd166', transparent: true, opacity: 0.14,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }),
  );
  const aura = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: '#ffdba2', transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  aura.scale.set(5.4, 5.4, 1);
  aura.position.z = -0.18;
  // three strips of paper trailing from the bottom of the hoop, like the
  // tails on Kaleydo's wind props
  const ribbons = new THREE.Group();
  ribbons.position.y = -1.48;
  for (let i = 0; i < 3; i++) {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.95 + i * 0.16, 1, 3),
      new THREE.MeshLambertMaterial({
        color: i === 1 ? accent : i === 0 ? '#f7ecd6' : '#d95d4a',
        side: THREE.DoubleSide,
        map: paperMap(0.5),
      }),
    );
    strip.position.set(-0.28 + i * 0.28, -(0.5 + i * 0.08), 0);
    strip.rotation.z = (i - 1) * 0.2;
    strip.castShadow = true;
    ribbons.add(strip);
  }
  group.add(outer, outline, inner, rim, glow, aura, ribbons);
  group.userData = { outer, outline, inner, rim, glow, aura, ribbons, baseY: y, accent };
  return group;
}

/** Build the whole room. The renderer is only used for capability queries. */
export function buildIslesWorld(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1d1522');
  scene.fog = new THREE.Fog('#ddc9ac', 74, 168);

  // The studio is lit from its big south window: a warm key, a cool bounce
  // from the room, and the two low lamps over the desk. The key light sits
  // outside so the window casing throws the frame's shadow across the desk.
  scene.add(new THREE.HemisphereLight('#fff1d7', '#6d5741', 1.95));
  const sun = new THREE.DirectionalLight('#ffe2b2', 3.35);
  sun.position.set(-12, 29, 50);
  sun.target.position.set(-2, 1.2, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -62;
  sun.shadow.camera.right = 62;
  sun.shadow.camera.top = 58;
  sun.shadow.camera.bottom = -58;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 150;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);

  const fill = new THREE.DirectionalLight('#bcd7ee', 0.55);
  fill.position.set(-34, 22, -32);
  scene.add(fill);

  // Warm bounce from the room back toward the window. The sun is behind the
  // book in the establishing shot, so without this the island reads as a
  // silhouette; this is the light the studio walls would actually throw back.
  const bounce = new THREE.DirectionalLight('#ffe3ba', 2.05);
  bounce.position.set(-18, 24, -36);
  bounce.target.position.set(0, 2, 0);
  scene.add(bounce, bounce.target);

  // second window, on the right wall; the launch run points straight at it
  const sideSun = new THREE.DirectionalLight('#ffe0b4', 1.05);
  sideSun.position.set(60, 24, 14);
  sideSun.target.position.set(0, 1, 4);
  scene.add(sideSun, sideSun.target);

  const windowGlow = new THREE.PointLight('#ffd8a2', 95, 74, 2);
  windowGlow.position.set(-2, 12, 32);
  scene.add(windowGlow);

  const lampLight = new THREE.PointLight('#ffd09b', 42, 40, 2);
  lampLight.position.set(-22, 20.4, 6);
  const lampLight2 = lampLight.clone();
  lampLight2.position.set(22, 20.4, -8);
  scene.add(lampLight, lampLight2);

  const room = new THREE.Group();
  const studio = buildStudio();
  room.add(studio.group);

  // the very big desk itself

  const wood = woodTexture();
  const deskTop = new THREE.Mesh(
    new THREE.BoxGeometry(ISLES.desk.halfX * 2, 1.1, ISLES.desk.halfZ * 2),
    new THREE.MeshLambertMaterial({ map: wood, color: '#ffffff' }),
  );
  deskTop.position.y = -0.55;
  deskTop.receiveShadow = true;
  room.add(deskTop);

  // the desk's lip, so it reads as a slab rather than a plane
  const edge = new THREE.Mesh(
    new THREE.BoxGeometry(ISLES.desk.halfX * 2 + 0.3, 0.18, ISLES.desk.halfZ * 2 + 0.3),
    new THREE.MeshLambertMaterial({ color: '#7d5637' }),
  );
  // Keep the lip below the desk surface: this slab is wider than the top and
  // used to cover every flat prop on the desk, including the runway paper.
  edge.position.y = -0.16;
  room.add(edge);

  // The paper on the desk: the book, the desk props and a soft pool of light.
  // The pop-up faces the window. Turning the whole book around (instead of
  // moving the window) puts its open page toward the establishing camera while
  // keeping the hoops, strip and flight path in their existing world positions.
  const book = buildBook();
  book.position.y = 0;
  const island = buildIsland();
  const hills = buildHills();
  const popup = new THREE.Group();
  popup.rotation.y = Math.PI;
  popup.add(book, island, hills);
  room.add(popup);
  const deskProps = buildDeskProps();
  room.add(deskProps);
  const mat = deskProps.userData.mat;

  // a broad, soft patch of window light lying across the desk
  const lightPool = new THREE.Mesh(
    new THREE.PlaneGeometry(38, 27),
    new THREE.MeshBasicMaterial({
      color: '#ffe8b8', transparent: true, opacity: 0.1,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  lightPool.rotation.x = -Math.PI / 2;
  lightPool.rotation.z = -0.08;
  lightPool.position.set(-5, 0.009, 7);
  room.add(lightPool);

  const strips = {
    rings: buildStrip(ISLES.strip),
    landing: buildStrip({ ...ISLES_MODES.landing.strip }),
    free: buildStrip({ ...ISLES_MODES.free.strip }),
  };
  Object.values(strips).forEach((s) => room.add(s));
  const strip = strips.rings;

  const hoops = RING_COURSE.map((p, i) => {
    const next = RING_COURSE[Math.min(RING_COURSE.length - 1, i + 1)];
    const prev = RING_COURSE[Math.max(0, i - 1)];
    const dir = Math.atan2(next.x - prev.x, next.z - prev.z);
    const hoop = buildHoop(p.x, p.y, p.z, dir, i);
    room.add(hoop);
    return hoop;
  });

  scene.add(room);
  scene.updateMatrixWorld(true);

  const rig = island.userData;
  rig.book = book;
  rig.hoops = hoops;
  rig.strips = strips;
  rig.strip = strip;
  rig.sun = sun;
  rig.studio = studio;

  const animate = (time, dt) => {
    for (const wave of rig.waves) {
      wave.position.x = Math.sin(time * 0.7 + wave.userData.phase) * 0.24;
      wave.position.z = Math.sin(time * 0.5 + wave.userData.phase) * 0.08;
    }
    for (const b of rig.boats) {
      b.position.y = b.userData.baseY + Math.sin(time * 1.6 + b.userData.phase) * 0.06;
      b.rotation.z = Math.sin(time * 1.3 + b.userData.phase) * 0.08;
    }
    for (const cloud of rig.clouds) {
      cloud.position.x = cloud.userData.baseX + Math.sin(time * 0.45 + cloud.userData.phase) * 0.22;
      cloud.position.y = cloud.userData.baseY + Math.sin(time * 0.7 + cloud.userData.phase) * 0.07;
      cloud.rotation.z = Math.sin(time * 0.4 + cloud.userData.phase) * 0.035;
    }
    for (const b of rig.birds) {
      const a = time * 0.26 + b.userData.phase;
      b.position.set(
        Math.cos(a) * b.userData.radius,
        b.userData.y + Math.sin(time * 0.9 + b.userData.phase) * 0.18,
        Math.sin(a) * b.userData.radius - 1.2,
      );
      b.rotation.y = -a;
      b.rotation.z = Math.sin(time * 4 + b.userData.phase) * 0.22;
    }
    if (rig.pinwheel) rig.pinwheel.rotation.z -= dt * 2.4;
    if (rig.beam) rig.beam.rotation.y = time * 0.42;
    for (const strip of Object.values(strips)) {
      const sock = strip.userData.sock;
      if (sock) sock.rotation.z = -Math.PI / 2 + Math.sin(time * 2.2 + strip.position.x) * 0.12;
    }
    studio.animate(time);
  };

  const dispose = () => {
    // The paper textures are shared by every material in the game and cached
    // across runs, so only the geometries and the materials themselves go.
    scene.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const m of mats) m.dispose();
      }
    });
  };

  return { scene, room, rig, animate, dispose, sun, mat };
}
