import * as THREE from '/AhadHashmani/vendor/three.module.js';

// Low-poly cutouts share a small palette and reusable solids within each prop.
function paper(kit) {
  const mats = new Map();
  function add(parent, shape, color, x, y, z, w = 1, h = 1, d = 1) {
    if (!mats.has(color)) mats.set(color, kit.toon({ color }));
    const mesh = new THREE.Mesh(shape, mats.get(color));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    parent.add(mesh);
    return mesh;
  }
  const block = new THREE.BoxGeometry();
  const round = new THREE.IcosahedronGeometry(1, 1);
  const box = (p, ...args) => add(p, block, ...args);
  const oval = (p, ...args) => add(p, round, ...args);
  const ring = (p, color, x, y, z, r, t) => add(p, new THREE.TorusGeometry(r, t, 6, 32), color, x, y, z);
  return { add, box, oval, ring };
}

const ink = 0x282339, cream = 0xfff4d9, melon = 0xff674b, gold = 0xffbb31, jade = 0x167e78;
const group = (parent, x, y, z) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

export function artist(kit, ctx, job, scale) {
  const drawing = job === 'draw', typing = job === 'type';
  const { add, box, oval, ring } = paper(kit);
  const root = new THREE.Group();
  root.scale.setScalar(scale);
  root.userData.noOutline = true; // moving parts cannot join the baked outline
  const skin = drawing ? 0xdf895c : typing ? 0x995136 : 0xf1b488;
  const hair = drawing ? 0x392238 : typing ? 0x251d30 : 0x763625;
  const shirt = drawing ? jade : typing ? 0x425fb9 : melon;
  oval(root, shirt, 0, 0, 0, 5, 4.7, 2.35);
  oval(root, cream, 0, 3.6, 0.45, 2.1, 0.8, 1.5);
  oval(root, skin, 0, 4.25, 0.55, 1.3, 1.5, 1.2);
  for (let i = 0; i < 3; i++) oval(root, gold, 0, 2.7 - i * 1.1, 2 + i * 0.17, 0.18, 0.18, 0.1);
  const head = group(root, 0, 7.3, 1.6);
  oval(head, hair, 0, 0.65, -0.5, 3.86, 3.9, 3.35);
  oval(head, skin, 0, 0, 0.42, 3.45, 3.36, 3.04);
  if (drawing) {
    oval(head, melon, -1.4, 4, -0.7, 1.55, 0.65, 1.36);
    oval(head, hair, -1.7, 5.15, -0.76, 1.84, 1.57, 1.75);
  }
  const eyes = [];
  for (const side of [-1, 1]) {
    oval(head, skin, side * 3.3, -0.35, 0.35, 0.65, 0.96, 0.54);
    if (drawing) oval(head, gold, side * 3.58, -1.1, 0.75, 0.28, 0.36, 0.23);
    const lock = oval(head, hair, side * 1.78, 2.35, 2.12, 2.27, 1.08, 1.06);
    lock.rotation.z = -side * (side === 1 ? 0.67 : 0.44);
    oval(head, 0xed765f, side * 2.07, -1.05, 2.55, 0.62, 0.25, 0.17);
    const eye = group(head, side * 1.28, -0.17, 3.25);
    oval(eye, ink, 0, 0, 0, 0.26, 0.48, 0.2);
    oval(eye, cream, 0.07, 0.16, 0.18, 0.08, 0.11, 0.05);
    eyes.push(eye);
    oval(head, hair, side * 1.36, 1.06, 3.02, 0.6, 0.14, 0.14).rotation.z = side * 0.16;
    if (!typing) {
      ring(head, ink, side * 1.36, -0.08, 3.38, 1.13, 0.106);
      box(head, ink, side * 3, 0, 2.06, 0.16, 0.16, 3.04).rotation.y = -side * 0.38;
    }
  }
  if (!typing) box(head, ink, 0, 0, 3.48, 0.58, 0.17, 0.14);
  oval(head, skin, 0, -0.64, 3.28, 0.35, 0.32, 0.45);
  const smile = add(head, new THREE.TorusGeometry(0.55, 0.085, 5, 16, 2), ink, 0, -1.08, 3.05);
  smile.rotation.z = -Math.PI / 2 - 1;

  // Each sleeve follows a shoulder, elbow and moving wrist. All coordinates
  // below are desk-relative, with the pencil tip at y=0 on its own page.
  const up = new THREE.Vector3(0, 1, 0), delta = new THREE.Vector3();
  function arm(side) {
    const hand = group(root, 0, 0, 0);
    oval(hand, skin, 0, 0, 0, 1.14, 0.84, 1.06);
    for (let i = 0; i < 4; i++) oval(hand, skin, (i - 1.5) * 0.43, -0.16, 0.84, 0.28, 0.42, 0.55 - Math.abs(i - 1.5) * 0.09);
    oval(hand, skin, -side * 0.92, 0.03, 0.45, 0.46, 0.42, 0.76).rotation.y = -side * 0.48;
    const shoulder = new THREE.Vector3(side * 3.6, 1.94, 0);
    const elbow = new THREE.Vector3(side * 5.6, 1.34, 3.25);
    const limb = (color, a, b) => {
      const m = add(root, new THREE.CylinderGeometry(a, b, 1, 9), color, 0, 0, 0);
      return (start, end) => {
        delta.subVectors(end, start);
        m.position.lerpVectors(start, end, 0.5);
        m.scale.y = delta.length();
        m.quaternion.setFromUnitVectors(up, delta.normalize());
      };
    };
    limb(shirt, 1.28, 1.57)(shoulder, elbow);
    oval(root, shirt, elbow.x, elbow.y, elbow.z, 1.32, 1.34, 1.32);
    const sleeve = limb(shirt, 1, 1.28), cuff = limb(cream, 0.94, 1.03);
    const wrist = new THREE.Vector3();
    return { hand, move(x, y, z) {
      hand.position.set(x, y, z);
      wrist.lerpVectors(elbow, hand.position, 0.78);
      sleeve(elbow, wrist);
      cuff(wrist, hand.position);
    } };
  }
  const left = arm(-1), right = arm(1);
  let pen, stroke;
  const path = [];
  if (drawing) {
    pen = group(root, 0, 0, 0);
    pen.rotation.z = -0.38;
    const section = (a, b, y, h, color) => add(pen, new THREE.CylinderGeometry(a, b, h, 6), color, 0, y, 0);
    section(0.09, 0.01, 0.14, 0.28, ink);
    section(0.31, 0.09, 0.62, 0.68, 0xe7bc87);
    section(0.31, 0.31, 4.41, 6.9, gold);
    section(0.33, 0.33, 8.15, 0.6, 0xa9b7c9);
    section(0.31, 0.31, 8.8, 0.7, melon);
    for (let i = 0; i <= 160; i++) {
      const u = i / 160, a = u * Math.PI * 12;
      path.push(new THREE.Vector3(3.3 + u * 4.4 - Math.sin(a) * 0.29, 0.17, 7.8 + 0.62 * Math.cos(a)));
    }
    stroke = new THREE.Line(new THREE.BufferGeometry().setFromPoints(path), new THREE.LineBasicMaterial({ color: ink }));
    root.add(stroke);
  } else if (!typing) {
    const mug = group(right.hand, -1.25, 0.3, 0.5);
    add(mug, new THREE.CylinderGeometry(1.04, 0.91, 2.1, 16), gold, 0, 0, 0);
    ring(mug, gold, 1.06, 0, 0, 0.57, 0.16);
    add(mug, new THREE.CylinderGeometry(0.93, 0.93, 0.02, 16), hair, 0, 1.06, 0);
  }
  let attention = 0, clock = 0;
  const update = (dt, follow) => {
    attention += (Number(follow) - attention) * (1 - Math.exp(-dt * 6));
    clock += dt * (1 - attention);
    head.rotation.x = 0.36 - attention * 0.3 + Math.sin(clock * 2) * 0.033;
    head.rotation.y = (drawing ? 0.44 : -0.16) * (1 - attention) - attention * 0.13;
    head.rotation.z = Math.sin(clock) * 0.045 + attention * 0.1;
    for (const eye of eyes) eye.scale.y = (clock + 1) % 4.8 < 0.12 ? 0.1 : 1 + attention * 0.25;
    if (!typing) left.move(drawing ? -6 : -3.7, drawing ? 1.24 : 0.92, 5.3);
    if (drawing) {
      const u = clock % 6 / 6;
      const i = Math.min(160, Math.floor(u * 200));
      const lift = u > 0.8 ? Math.sin((u - 0.8) * Math.PI * 5) : 0;
      pen.position.copy(path[i]);
      if (u > 0.8) pen.position.lerp(path[0], (u - 0.8) * 5);
      pen.position.y += lift + attention * 1.65;
      stroke.geometry.setDrawRange(0, i + 1);
      right.move(pen.position.x + 1.38, pen.position.y + 1.48, pen.position.z - 0.6);
    } else if (typing) {
      left.move(-1.15, 0.97 + Math.sin(clock * 14) * 0.18, 5.1);
      right.move(1.15, 0.97 - Math.sin(clock * 14) * 0.18, 5.1);
    } else {
      const sip = Math.max(0, Math.sin(clock)) ** 3;
      right.move(4.3 - sip * 3, 1.1 + sip * 3.6, 5.1 + sip * 0.5);
      right.hand.rotation.z = sip * 0.35;
    }
  };
  update(0, false);
  ctx.animated.push({ kind: 'artist', update });
  return root;
}

// Printed details are drawn once, in page coordinates. The outline and
// obstacles are separate solids so the ball can roll across the pencil marks.
export function studio(kit, ctx) {
  const root = new THREE.Group();
  root.userData.noOutline = true;
  const { add, box, oval, ring } = paper(kit);
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 2176;
  const g = c.getContext('2d');
  g.scale(64, 64);
  g.fillStyle = '#fff9e7'; g.fillRect(0, 0, 16, 34);
  g.fillStyle = '#b3d6de';
  for (let i = 0; i < 34; i++) g.fillRect(0, i, 16, 0.028);
  g.fillStyle = '#ef9c95'; g.fillRect(1.95, 0, 0.04, 34);
  g.lineWidth = 0.062; g.lineJoin = g.lineCap = 'round';
  const line = (points, color = '#34578d') => {
    g.strokeStyle = color;
    g.beginPath();
    for (const [x, y] of points) g.lineTo(x, y);
    g.stroke();
  };
  // Marginalia: stars, a paper glider and its dotted flight path.
  for (const [x, y, r] of [[3.1, 26, 0.78], [4.6, 26.6, 0.32], [12.9, 11.4, 0.52], [10.6, 28, 0.32], [3, 14.5, 0.45]]) {
    line([0, 4, 8, 2, 6, 0].map(i => [x + r * Math.sin(i * Math.PI / 5), y - r * Math.cos(i * Math.PI / 5)]), '#e96f40');
  }
  line([[11, 25], [14.7, 23.4], [13, 26.8], [12.6, 25.4], [11, 25]]);
  line([[12.6, 25.4], [14.7, 23.4], [12.1, 25.1], [12.1, 26], [12.6, 25.4]]);
  g.setLineDash([0.22, 0.19]);
  g.beginPath(); g.moveTo(12, 26.4); g.bezierCurveTo(9, 29, 16, 29.3, 14, 32); g.stroke();
  g.setLineDash([]);
  for (let i = 0; i < 3; i++) line([[7.35, 17.6 + i * 0.6], [8, 17.2 + i * 0.6], [8.65, 17.6 + i * 0.6]], '#178c80');
  g.font = 'italic bold 0.56px sans-serif'; g.fillStyle = '#34578d';
  g.fillText('TEE OFF', 3.1, 29.7);
  g.fillText('P. 01', 13.6, 33.2);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  ctx.ownTextures.push(map);
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(16, 34), kit.toon({ map }));
  sheet.position.set(0, 0.003, -12.5);
  sheet.rotation.x = -Math.PI / 2;
  sheet.userData.noShadow = true;
  root.add(sheet);
  box(root, jade, 0, -0.39, -12.5, 16.4, 0.08, 34.4);
  for (let i = 0; i < 17; i++) ring(root, ink, -7.96, 0.02, 3.6 - i * 2, 0.48, 0.075);
  for (let i = 0; i < 4; i++) {
    box(root, [melon, gold, jade, 0x7065cc][i], 8.32, -0.09, -16 + i * 2.7, 0.85, 0.08, 2.3);
    box(root, cream, 0, 0.07 + i * 0.1, -24, 10.02, 0.045, 10.02);
  }
  // A foil ferrule and a pink rubber end make the pencil legible from the tee.
  for (const [z, color] of [[-1.95, 0xbabcc3], [-1.32, melon]]) {
    add(root, new THREE.CylinderGeometry(0.331, 0.331, 0.63, 12), color, -6.9, 0.34, z).rotation.x = Math.PI / 2;
  }
  const sleeve = box(root, jade, 4.1, 0.56, -10, 2.15, 1.16, 3.52);
  sleeve.rotation.y = -0.32;
  for (const z of [-1.35, 1.35]) box(sleeve, cream, 0, 0, z / 3.52, 1.01, 1.01, 0.032);
  box(root, cream, 10, 0.153, -24, 8.1, 0.012, 9);
  for (let i = 0; i < 6; i++) box(root, 0xa9c8ce, 10, 0.16, -27 + i * 1.1, 7.3, 0.003, 0.028);
  box(root, cream, 9.99, 0.165, -27.7, 3.3, 0.014, 0.7);
  const mug = group(root, -10.6, 3.57, -10);
  ring(mug, cream, 0, 0, 0, 2.33, 0.11).rotation.x = Math.PI / 2;
  add(mug, new THREE.CylinderGeometry(2.25, 2.25, 0.05, 32), 0x633525, 0, 0.01, 0);
  ring(mug, melon, -2.4, -1.7, 0, 1.16, 0.32);
  for (const x of [-0.67, 0.67]) oval(mug, cream, x, -1.7, 2.31, 0.16, 0.28, 0.13);
  // A sunlit studio window and a cut-paper city beyond the table.
  box(root, 0xffd29c, 0, 5, -48, 120, 68, 1);
  box(root, 0x95dbee, 0, 10, -46, 61, 31, 1);
  oval(root, 0xffed9b, -12, 13, -45, 4, 4, 0.45);
  for (let i = 0; i < 15; i++) {
    const x = i * 4 - 28, h = 7 + 4 * Math.sin(i * 9);
    box(root, i % 2 ? 0x709dbc : 0x8bb5cb, x, -5 + h / 2, -44, 4, h, 1);
    for (let j = 0; j < 3; j++) box(root, cream, x, -6 + h - j * 1.4, -43.4, 1.9, 0.5, 0.1);
  }
  for (let i = -2; i <= 2; i++) box(root, cream, i * 15, 10, -42, 0.8, 32, 1);
  for (const y of [-4, 10, 25]) box(root, cream, 0, y, -42, 61, 0.8, 1);
  return root;
}
