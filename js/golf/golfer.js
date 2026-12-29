/**
 * Paper League Golf — a tiny crumpled-paper golfer.
 *
 * ~0.8 units (8 cm) tall. Local +z faces the ball; the target is on the
 * golfer's left (+x). The arms and club swing about the local z axis through
 * the shoulders: θ < 0 is the backswing, 0 is address/impact, θ > 0 the
 * follow-through. Waiting poses drive shared capsule collisions.
 */
import { GLTFLoader } from '/AhadHashmani/vendor/GLTFLoader.js';
import * as THREE from '/AhadHashmani/vendor/three.module.js';

/**
 * Seat patterns: each starting seat has its own print, so golfers read apart by
 * pattern as well as colour (eight looks: ruled, grid, dots, stripes, checks,
 * waves, stars, zigzag). Drawn here so the golfer needs nothing from the course.
 */
function patternTexture(kind, base, ink, stripes = false) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  let seed = kind.length * 977;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1200; i += 1) { g.fillStyle = `rgba(60,60,80,${r() * 0.05})`; g.fillRect(r() * 256, r() * 256, 2, 2); }
  g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = 4; g.globalAlpha = 0.55;
  const line = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  switch (kind) {
    case 'ruled': for (let y = 18; y < 256; y += 32) line(0, y, 256, y); g.strokeStyle = '#d8443a'; line(52, 0, 52, 256); break;
    case 'grid': g.lineWidth = 2; for (let i = 0; i < 256; i += 24) { line(i, 0, i, 256); line(0, i, 256, i); } break;
    case 'dots': for (let y = 16; y < 256; y += 32) for (let x = (y / 32) % 2 ? 32 : 16; x < 256; x += 32) { g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill(); } break;
    case 'stripes': for (let x = -256; x < 256; x += 40) line(x, 256, x + 256, 0); break;
    case 'checks': g.globalAlpha = 0.28; for (let y = 0; y < 256; y += 32) for (let x = (y / 32) % 2 ? 32 : 0; x < 256; x += 64) g.fillRect(x, y, 32, 32); break;
    case 'waves': for (let y = 16; y < 256; y += 36) { g.beginPath(); for (let x = 0; x <= 256; x += 8) g.lineTo(x, y + Math.sin(x / 20) * 7); g.stroke(); } break;
    case 'stars': for (let y = 20; y < 256; y += 48) for (let x = (y / 48) % 2 ? 44 : 20; x < 256; x += 48) { g.beginPath(); for (let k = 0; k < 10; k += 1) { const a = (k / 10) * Math.PI * 2 - Math.PI / 2; const rr = k % 2 ? 4 : 10; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.fill(); } break;
    case 'zigzag': for (let y = 16; y < 256; y += 32) { g.beginPath(); for (let x = 0; x <= 256; x += 16) g.lineTo(x, y + ((x / 16) % 2 ? 8 : -8)); g.stroke(); } break;
    default: break;
  }
  if (stripes) { g.globalAlpha = 0.85; g.strokeStyle = '#2a2b3d'; g.lineWidth = 12; for (let x = 10; x < 256; x += 46) { g.beginPath(); g.moveTo(x, 0); g.quadraticCurveTo(x + 18, 128, x - 4, 256); g.stroke(); } }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const hex = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;

const TAU = Math.PI * 2;
const ease = (t) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));

function crumpledGeometry(radius, seed, detail) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.attributes.pos || g.attributes.position;
  const v = new THREE.Vector3();
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  // A few random "fold" planes push vertices in and out, which reads as crumpled sheets.
  const folds = Array.from({ length: 9 }, () => ({ n: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), k: (r() - 0.5) * 0.16 }));
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    let d = 0;
    for (const f of folds) d += Math.abs(n.dot(f.n)) * f.k;
    v.multiplyScalar(1 + d);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function wirePath(points, material, radius = 0.006, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)), closed);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, 24, radius, 5, closed), material);
}

function stationeryHead(id, material, wire) {
  const head = new THREE.Group();
  const addBox = (size, at, mat = material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    mesh.position.set(...at);
    head.add(mesh);
  };
  if (id === 'driver' || id === 'putter') {
    const width = id === 'driver' ? 0.07 : 0.06;
    const depth = id === 'driver' ? 0.05 : 0.022;
    const loop = [[-width, 0, 0], [-width * 0.65, 0, depth], [width * 0.72, 0, depth],
      [width, 0, 0], [width * 0.7, 0, -depth], [-width * 0.67, 0, -depth]];
    head.add(wirePath(loop, material, id === 'putter' ? 0.011 : 0.008, true));
    head.add(wirePath(loop.map(([x, y, z]) => [x * 0.66, y - 0.004, z * 0.5]), material, 0.005, true));
  } else if (id === 'iron') {
    addBox([0.12, 0.016, 0.03], [0, 0, 0]);
    addBox([0.016, 0.045, 0.032], [-0.05, 0.013, 0]);
    addBox([0.016, 0.045, 0.032], [0.05, 0.013, 0]);
  } else if (id === 'loft') {
    const clip = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.052, 0.06, 3), material);
    clip.rotation.z = Math.PI / 2;
    clip.scale.y = 1.6;
    head.add(clip);
    for (const x of [-0.025, 0.025]) head.add(wirePath([[x, 0.01, 0.023], [x, 0.052, 0.025], [x, 0.054, -0.026], [x, 0.01, -0.026]], wire));
  } else {
    addBox([0.096, 0.037, 0.035], [0, -0.003, 0.002]);
    addBox([0.065, 0.028, 0.029], [0.01, 0.022, 0], wire);
  }
  head.traverse((part) => { if (part.isMesh) part.castShadow = true; });
  return head;
}

/**
 * Cardstock edges, the same rule as the Canvas athlete: every cut card part
 * carries a thin ink outline on its edges, so it reads as card, not plastic.
 */
function cardEdges(mesh, material) {
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 20), material);
  lines.name = `${mesh.name || 'part'}-edge`;
  mesh.add(lines);
  return lines;
}

// The club owns the gloves. Only the links between shoulder, elbow and wrist
// change length, so a long follow-through never stretches fingers or feathers.
function golfGrip(body, hands, scene, jersey, trim, ink, mats) {
  const group = new THREE.Group();
  body.add(group);
  const handle = new THREE.Group();
  hands.add(handle);
  const glove = new THREE.MeshStandardMaterial({ color: 0xfff6dc, roughness: 0.88 });
  const seam = new THREE.MeshStandardMaterial({ color: 0xc8b797, roughness: 0.9 });
  mats.push(glove, seam);
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  function oval(parent, material, x, y, z, w, h, d) {
    const m = new THREE.Mesh(sphere, material);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    m.castShadow = true;
    parent.add(m);
    return m;
  }
  // Low-profile shoes follow the animated leg bones, including during a hop.
  for (const side of ['L', 'R']) {
    const leg = scene.getObjectByName('Leg' + side);
    for (const child of leg.children) {
      if (/Foot|Toe|Stilt/.test(child.name)) child.visible = false;
    }
    oval(leg, ink, 0, -0.23, 0.04, 0.089, 0.03, 0.14);
    oval(leg, glove, 0, -0.204, 0.04, 0.088, 0.05, 0.136);
    oval(leg, jersey, 0, -0.178, 0.002, 0.082, 0.053, 0.102);
    for (const z of [0.056, 0.078]) oval(leg, glove, 0, -0.128 - z * 0.4, z, 0.047, 0.007, 0.007);
  }
  const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.011, 0.186, 12), ink);
  wrap.position.set(0, -0.014, 0.012);
  handle.add(wrap);
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3(), bend = new THREE.Vector3();
  function link(material, r0, r1) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 1, 12), material);
    m.castShadow = true;
    group.add(m);
    return (a, b) => {
      axis.subVectors(b, a);
      m.position.lerpVectors(a, b, 0.5);
      m.scale.y = axis.length();
      m.quaternion.setFromUnitVectors(up, axis.normalize());
    };
  }
  const sides = [-1, 1].map(side => {
    const palm = new THREE.Group();
    // +X points down the target line. The lead hand sits at the butt of
    // the club and the trail palm wraps over its thumb, below it.
    const lead = side > 0;
    palm.name = lead ? 'LeadGlove' : 'TrailGlove';
    palm.position.set(0, side * 0.029, 0.012);
    palm.rotation.y = lead ? 0.32 : -0.22;
    handle.add(palm);
    oval(palm, glove, side * 0.021, 0, -0.003, 0.031, 0.036, 0.036);
    // Folded knuckles around the shaft and an opposing thumb.
    oval(palm, seam, -side * 0.007, 0, 0.01, 0.031, 0.031, 0.023);
    for (const n of [-1, 0, 1]) {
      oval(palm, glove, -side * 0.007, n * 0.017, 0.014,
        0.032 - 0.003 * Math.abs(n), 0.011, 0.022).rotation.z = side * 0.17;
    }
    oval(palm, glove, -side * 0.009, -0.014, -0.019, 0.015, 0.035, 0.016).rotation.z = -side * 0.37;

    const shoulder = oval(group, jersey, 0, 0, 0, 0.052, 0.052, 0.052).position;
    const elbow = oval(group, trim, 0, 0, 0, 0.039, 0.039, 0.039).position;
    const wrist = new THREE.Vector3(), cuff = new THREE.Vector3(), band = new THREE.Vector3();
    const sleeve = link(jersey, 0.052, 0.046), hem = link(glove, 0.047, 0.046);
    const forearm = link(trim, 0.039, 0.029), strap = link(ink, 0.033, 0.034);
    return (joint, swing) => {
      joint.getWorldPosition(shoulder);
      body.worldToLocal(shoulder);
      palm.localToWorld(wrist.set(side * 0.031, 0.012, -0.009));
      body.worldToLocal(wrist);
      // The trail elbow folds on the way back. The lead elbow folds after
      // release. At address both arms hang under the shoulders.
      axis.subVectors(wrist, shoulder).normalize();
      const fold = THREE.MathUtils.clamp(side * swing, 0, 1);
      bend.set(side * 0.36, -1, -0.31);
      bend.addScaledVector(axis, -bend.dot(axis)).normalize();
      const flex = (lead ? 0.014 : 0.03) + 0.079 * fold;
      elbow.lerpVectors(shoulder, wrist, 0.51).addScaledVector(bend, flex);
      cuff.lerpVectors(shoulder, elbow, 0.78);
      band.lerpVectors(elbow, wrist, 0.82);
      sleeve(shoulder, cuff);
      hem(cuff, elbow);
      forearm(elbow, band);
      strap(band, wrist);
    };
  });
  return (joints, holding, swing) => {
    group.visible = handle.visible = holding;
    joints.forEach((joint, i) => {
      joint.visible = !holding;
      if (holding) sides[i](joint, swing);
    });
  };
}

export class PaperGolfer {
  /**
   * palette: { color, accent, pattern, label ('P3'), name }
   * shape (from the preset): { ears, tie, hat, tail, stripes } — silhouettes only, never stats.
   */
  constructor({ player, kit, palette, seed = 3, detail = 3, shape = { tie: 'crooked' } }) {
    this.palette = palette;
    this.shape = shape;
    this.root = new THREE.Group();
    this.root.name = `golfer-${palette.label}`;
    this.body = new THREE.Group();
    this.root.add(this.body);
    this.textures = [];
    this.geos = [];
    this.mats = [];

    const tex = patternTexture(palette.pattern || 'ruled', '#fbf8ef', hex(palette.color), Boolean(shape.stripes));
    this.textures.push(tex);
    const paper = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, flatShading: true });
    this.mats.push(paper);
    const ink = new THREE.MeshStandardMaterial({ color: 0x23242f, roughness: 0.7 });
    const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const accent = new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 0.7 });
    const team = new THREE.MeshStandardMaterial({ color: palette.color, roughness: 0.75 });
    this.mats.push(ink, white, accent, team);
    const edgeInk = new THREE.LineBasicMaterial({ color: 0x23242f, transparent: true, opacity: 0.55 });
    const sole = new THREE.MeshStandardMaterial({ color: 0x23242f, roughness: 0.85 });
    this.mats.push(edgeInk, sole);

    // Crumpled torso/head (one paper ball, like the game's mascots).
    const torsoGeo = crumpledGeometry(0.27, seed * 7919 + 11, detail);
    this.geos.push(torsoGeo);
    this.torso = new THREE.Mesh(torsoGeo, paper);
    this.torso.position.y = 0.5;
    this.torso.scale.set(1, 1.12, 0.95);
    this.torso.castShadow = true;
    this.body.add(this.torso);

    // Eyes with pupils that can look around, and lids for blinks.
    this.eyes = [];
    for (const sx of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(sx * 0.085, 0.6, 0.23);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.062, 16, 12), white);
      ball.scale.set(1, 1.2, 0.6);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), ink);
      pupil.position.z = 0.032;
      eye.add(ball, pupil);
      this.body.add(eye);
      this.eyes.push({ eye, pupil, ball });
    }
    // Brows give the embarrassed / proud reads.
    this.brows = [-1, 1].map((sx) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.016, 0.02), ink);
      b.position.set(sx * 0.085, 0.705, 0.25);
      this.body.add(b);
      return b;
    });
    // A little ink mouth.
    this.mouth = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.008, 6, 16, Math.PI), ink);
    this.mouth.position.set(0, 0.5, 0.262);
    this.mouth.rotation.z = Math.PI;
    this.body.add(this.mouth);

    // Preset silhouette parts (cosmetic only): ties, ears, hats, tails.
    const add = (mesh, x, y, z, rx = 0, ry = 0, rz = 0) => { mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz); mesh.castShadow = true; this.body.add(mesh); return mesh; };
    if (shape.tie === 'crooked' || shape.tie === 'straight') {
      const tilt = shape.tie === 'crooked' ? 0.32 : 0;
      add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.03), accent), 0, 0.41, 0.255, 0, 0, tilt * 0.5);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 4), accent), Math.sin(tilt) * 0.03, 0.33, 0.25, 0.25, Math.PI / 4, Math.PI + tilt);
    }
    const ear = (geo, sx, y, rz) => add(new THREE.Mesh(geo, team), sx * 0.15, y, 0.02, 0, 0, rz * sx);
    switch (shape.ears) {
      case 'floppy': ear(new THREE.BoxGeometry(0.12, 0.16, 0.012), -1, 0.62, 0.9); ear(new THREE.BoxGeometry(0.12, 0.16, 0.012), 1, 0.62, 0.9); break;
      case 'round': for (const sx of [-1, 1]) add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 14), team), sx * 0.15, 0.74, 0, Math.PI / 2, 0, 0); break;
      case 'pointed': for (const sx of [-1, 1]) add(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.15, 4), team), sx * 0.13, 0.8, 0, 0, 0, -sx * 0.3); break;
      case 'tall': for (const sx of [-1, 1]) add(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.025), team), sx * 0.08, 0.88, -0.02, 0, 0, -sx * 0.12); break;
      case 'eyes': for (const sx of [-1, 1]) add(new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), white), sx * 0.1, 0.76, 0.12); break;
      case 'crest': add(new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.2, 4), accent), 0, 0.84, -0.04, -0.4, 0, 0); break;
      default: break;
    }
    if (shape.hat === 'top') {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.015, 20), ink), 0, 0.76, 0);
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.16, 20), ink), 0, 0.84, 0);
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.112, 0.03, 20), accent), 0, 0.78, 0);
    }
    switch (shape.tail) {
      case 'stub': add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.05), team), 0, 0.34, -0.27, -0.6); break;
      case 'long': add(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.32, 8), team), 0, 0.42, -0.36, -1.0); break;
      case 'brush': add(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.26, 6), team), 0, 0.36, -0.34, -1.9); break;
      case 'puff': add(new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), white), 0, 0.33, -0.27); break;
      default: break;
    }
    // A number tag on the back makes the player readable from behind.
    const tagCanvas = document.createElement('canvas'); tagCanvas.width = 128; tagCanvas.height = 128;
    const tctx = tagCanvas.getContext('2d');
    tctx.fillStyle = `#${palette.color.toString(16).padStart(6, '0')}`; tctx.beginPath(); tctx.arc(64, 64, 60, 0, TAU); tctx.fill();
    tctx.fillStyle = '#fff'; tctx.font = '900 64px "Baloo 2", system-ui'; tctx.textAlign = 'center'; tctx.textBaseline = 'middle';
    tctx.fillText(palette.label.replace('P', ''), 64, 68);
    const tagTex = new THREE.CanvasTexture(tagCanvas); tagTex.colorSpace = THREE.SRGBColorSpace; this.textures.push(tagTex);
    const tagMat = new THREE.MeshStandardMaterial({ map: tagTex, roughness: 0.8 });
    this.mats.push(tagMat);
    const tag = new THREE.Mesh(new THREE.CircleGeometry(0.075, 24), tagMat);
    tag.position.set(0, 0.52, -0.262); tag.rotation.y = Math.PI;
    this.body.add(tag);

    // Folded-strip legs and little feet. Each foot carries a dark sole slab
    // whose underside is the floor, and is counter-rotated against its leg in
    // setSwing(), so the feet stay planted while the hips turn.
    this.feet = [];
    this.legs = [-1, 1].map((sx) => {
      const leg = new THREE.Group();
      leg.position.set(sx * 0.09, 0.27, 0);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.05), paper);
      strip.position.y = -0.12;
      cardEdges(strip, edgeInk);
      const foot = new THREE.Group();
      foot.position.set(0, -0.245, 0.03);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 0.14), team);
      cardEdges(shoe, edgeInk);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.01, 0.146), sole);
      slab.position.y = -0.0175 + 0.005;
      foot.add(shoe, slab);
      leg.add(strip, foot);
      this.body.add(leg);
      this.feet.push(foot);
      return leg;
    });

    // Arms + club pivot at the shoulders.
    this.arms = new THREE.Group();
    this.arms.position.set(0, 0.5, 0.12);
    this.body.add(this.arms);
    this.armMeshes = [-1, 1].map((sx) => {
      const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.023, 0.19, 4, 10), paper);
      a.position.set(sx * 0.04, -0.1, 0); a.rotation.set(0, 0, -sx * 0.2);
      this.arms.add(a);
      return a;
    });
    this.hands = new THREE.Group();
    this.hands.position.set(0, -0.2, 0);
    this.arms.add(this.hands);
    this.headOffset = new THREE.Vector3(0.018, -0.32, 0.02);
    this.gripOffset = new THREE.Vector3();
    this.grip = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), team);
    this.hands.add(this.grip);

    // Every silhouette keeps the same strike point relative to the grip.
    this.clubs = {};
    const wire = new THREE.MeshStandardMaterial({ color: 0xd9e0e6, roughness: 0.32, metalness: 0.65 });
    const pencil = new THREE.MeshStandardMaterial({ color: 0xe5a44b, roughness: 0.8 });
    this.mats.push(wire, pencil);
    const heads = { driver: 0xdfe6ea, iron: 0xcfd6dc, loft: 0x2a2b3d, wedge: 0xf2a0b0, putter: 0x70aee6 };
    for (const [id, color] of Object.entries(heads)) {
      const club = new THREE.Group();
      const gauge = id === 'driver' ? 0.009 : 0.006;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(gauge, gauge, 0.32, 6), id === 'wedge' ? pencil : wire);
      shaft.position.set(0, -0.16, 0.012);
      club.add(shaft);
      const material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: id === 'iron' ? 0.65 : 0.15 });
      this.mats.push(material);
      const head = stationeryHead(id, material, wire);
      head.position.copy(this.headOffset);
      club.add(head);
      club.visible = false;
      this.hands.add(club);
      this.clubs[id] = club;
    }
    this.setClub('iron');

    // Floating label (DOM is handled by the game; this is a small paper flag above the head).
    this.flagCanvas = document.createElement('canvas');
    this.flagCanvas.width = 512; this.flagCanvas.height = 128;
    this.flagTex = new THREE.CanvasTexture(this.flagCanvas);
    this.flagTex.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(this.flagTex);
    this.label = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flagTex, transparent: true, depthWrite: false, depthTest: false }));
    this.label.scale.set(0.52, 0.13, 1);
    this.label.position.y = 1.08;
    this.label.renderOrder = 20;
    this.root.add(this.label);
    this.setLabel(palette.label, palette.name);

    // State.
    this.theta = 0;
    this.squash = 1;
    this.mood = 'idle';
    this.moodT = 0;
    this.look = new THREE.Vector2(0, 0);
    this.lookTarget = new THREE.Vector2(0, 0);
    this.blinkT = 2 + Math.random() * 2;
    this.hop = null;
    this.headTurn = 0;
    this.headTurnTarget = 0;
    this.yaw = 0;
    this.bodyTurn = 0;
    const friends = ['pip-the-fox', 'hops-the-rabbit', 'bruno-the-bear', 'leap-the-frog', 'waddles-the-penguin', 'stilts-the-crane'];
    this.loadFriend(player?.friend || friends[seed % friends.length], player?.color).catch(err => console.warn('Using paper golfer', err));
  }

  async loadFriend(slug, color) {
    const { scene, animations } = await new GLTFLoader().loadAsync('/AhadHashmani/assets/blender/foldverse/' + slug + '.glb');
    if (!this.root.parent) return;
    scene.scale.setScalar(0.8);
    const ink = new THREE.MeshBasicMaterial({ color: 0x222235, side: THREE.BackSide });
    this.mats.push(ink);
    const meshes = [];
    scene.traverse(o => {
      // The crane also plays archery. Hide the whole strap group, including
      // the individual faces exported for its different paper materials.
      if (/^(Quiver|Fletch)/.test(o.name)) o.visible = false;
      if (o.isMesh) meshes.push(o);
    });
    for (const mesh of meshes) {
      mesh.castShadow = true;
      if (color && /^(Chest|Arm[LR]Sleeve)$/.test(mesh.name)) {
        mesh.material = mesh.material.clone();
        mesh.material.color.set(color);
      }
      this.mats.push(mesh.material);
      const hull = new THREE.Mesh(mesh.geometry, ink);
      hull.scale.setScalar(1.032);
      mesh.add(hull);
    }
    for (const child of this.body.children) child.visible = child === this.arms;
    this.armMeshes.forEach(arm => { arm.visible = false; });
    this.body.add(scene);
    this.joints = ['ArmL','ArmR'].map(name => scene.getObjectByName(name));
    this.spine = scene.getObjectByName('Body');
    this.friendHead = scene.getObjectByName('Head');
    this.baseSpine = this.spine.quaternion.clone();
    this.baseHead = this.friendHead.quaternion.clone();
    this.grip.visible = false;
    const jersey = scene.getObjectByName('Chest').material;
    const trim = scene.getObjectByName('ArmLPaw').material;
    const strap = new THREE.MeshStandardMaterial({ color: 0x343141, roughness: 0.8 });
    this.mats.push(strap);
    if (this.club) this.poseGrip = golfGrip(this.body, this.hands, scene, jersey, trim, strap, this.mats);
    this.mixer = new THREE.AnimationMixer(scene);
    this.moves = Object.fromEntries(animations.map(clip => [clip.name, this.mixer.clipAction(clip)]));
  }

  // Unarmed workers retain their animated paws.
  reachForHands(dt) {
    const action = this.moves[this.hop ? 'move' : 'idle'];
    if (this.action !== action) {
      this.action?.fadeOut(0.1);
      this.action = action.reset().fadeIn(0.1).play();
    }
    // Restore the clip pose before mixing. Three can skip writing a track
    // on identical frames, so additive offsets must never feed back in.
    this.spine.quaternion.copy(this.baseSpine);
    this.friendHead.quaternion.copy(this.baseHead);
    this.mixer.update(dt);
    this.baseSpine.copy(this.spine.quaternion);
    this.baseHead.copy(this.friendHead.quaternion);
    if (this.club) {
      // Begin with a slight forward lean. Let the shoulders turn through
      // the swing while the eyes stay on the ball until the follow-through.
      const coil = this.club === 'putter' ? 0 : Math.sin(this.theta * 0.64);
      this.spine.rotation.x += 0.24;
      this.spine.rotation.z += 0.065 + 0.14 * coil;
      this.spine.rotation.y += 0.36 * coil;
      this.friendHead.rotation.x += 0.16 - Math.max(0, this.theta) * 0.1;
      this.friendHead.rotation.y -= 0.30 * coil + Math.min(0, this.bodyTurn);
    }
    this.poseGrip?.(this.joints, !!this.club, this.club === 'putter' ? 0 : this.theta * 0.67);
  }

  setClub(id) {
    for (const [k, g] of Object.entries(this.clubs)) g.visible = k === id;
    this.club = id;
  }

  setLabel(main, sub = '', tone = 'normal') {
    const c = this.flagCanvas, ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    const col = `#${this.palette.color.toString(16).padStart(6, '0')}`;
    ctx.fillStyle = tone === 'done' ? '#2a2b3d' : '#fffdf6';
    ctx.strokeStyle = col; ctx.lineWidth = 10;
    const r = 26;
    ctx.beginPath();
    ctx.moveTo(12 + r, 12); ctx.arcTo(500, 12, 500, 116, r); ctx.arcTo(500, 116, 12, 116, r); ctx.arcTo(12, 116, 12, 12, r); ctx.arcTo(12, 12, 500, 12, r);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(70, 64, 36, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '900 46px "Baloo 2", system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(main.replace('P', ''), 70, 68);
    ctx.textAlign = 'left';
    ctx.fillStyle = tone === 'done' ? '#fffdf6' : '#2a2b3d';
    ctx.font = '800 42px "Baloo 2", system-ui';
    ctx.fillText(sub, 124, 68, 360);
    this.flagTex.needsUpdate = true;
  }

  showLabel(on) { this.label.visible = on; }

  /** Place the golfer at the ball's address: standing to the side, facing it. */
  addressPose(ballPos, aim) {
    const rx = Math.cos(aim), rz = Math.sin(aim);
    const reach = 0.42;
    return { x: ballPos.x - rx * reach, y: ballPos.y - 0.08, z: ballPos.z - rz * reach, yaw: Math.atan2(rx, rz) };
  }

  placeAt(p) {
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.y = p.yaw;
    this.yaw = p.yaw;
    this.hop = null;
    this.legs[0].rotation.x = this.legs[1].rotation.x = 0;
  }

  /** A short paper hop to a new spot (presentation only, never timed for scoring). */
  hopTo(p, duration = 0.55, height = 0.35) {
    const from = { x: this.root.position.x, y: this.root.position.y, z: this.root.position.z, yaw: this.root.rotation.y };
    let dy = p.yaw - from.yaw;
    while (dy > Math.PI) dy -= TAU;
    while (dy < -Math.PI) dy += TAU;
    const dist = Math.hypot(p.x - from.x, p.z - from.z);
    this.hop = { from, to: p, dyaw: dy, t: 0, duration: Math.max(0.25, Math.min(1.4, duration + dist * 0.04)), height: Math.min(1.2, height + dist * 0.03) };
  }

  walkTo(p) {
    const { x, z } = this.root.position;
    const distance = Math.hypot(p.x - x, p.z - z);
    this.hopTo(p);
    this.hop.walking = true;
    this.hop.duration = Math.min(3, 0.4 + distance / 5);
    this.hop.heading = Math.atan2(p.x - x, p.z - z);
  }

  get hopping() { return Boolean(this.hop); }

  setMood(m) {
    if (this.mood === m) return;
    this.mood = m;
    this.moodT = 0;
  }

  lookAt(x, y) { this.lookTarget.set(x, y); }

  bonk(reduced) {
    if (!this.star) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const ctx = canvas.getContext('2d');
      ctx.translate(64, 64);
      for (let i = 0; i < 10; i++) {
        const a = i * Math.PI / 5, r = i % 2 ? 26 : 58;
        ctx.lineTo(Math.sin(a) * r, -Math.cos(a) * r);
      }
      ctx.closePath();
      ctx.fillStyle = '#ffda43';
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#392654';
      ctx.stroke();
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      this.textures.push(map);
      const mat = new THREE.SpriteMaterial({ map, depthWrite: false, depthTest: false });
      this.mats.push(mat);
      this.star = new THREE.Sprite(mat);
      // Pop beside the name flag, clear of the centred toast.
      this.star.center.set(-0.65, 0.5);
      this.star.renderOrder = 21;
      this.root.add(this.star);
    }
    this.bonkTime = 0.85;
    this.stagger = !reduced;
  }

  update(dt, time, watch = null) {
    this.moodT += dt;
    // Hop between spots.
    if (this.hop) {
      const h = this.hop;
      h.t += dt;
      const u = Math.min(1, h.t / h.duration);
      const e = h.walking ? u : ease(u);
      const stride = Math.sin(h.t * 13);
      const lift = h.walking ? Math.abs(stride) * 0.035 : Math.sin(u * Math.PI) * h.height;
      this.root.position.set(
        h.from.x + (h.to.x - h.from.x) * e,
        h.from.y + (h.to.y - h.from.y) * e + lift,
        h.from.z + (h.to.z - h.from.z) * e,
      );
      if (h.walking) {
        this.root.rotation.y = h.heading;
        this.legs[0].rotation.x = stride * 0.55;
        this.legs[1].rotation.x = -stride * 0.55;
      } else {
        this.root.rotation.y = h.from.yaw + h.dyaw * e;
        this.squash = 1 + Math.sin(u * Math.PI * 2) * 0.12;
      }
      if (u >= 1) this.placeAt(h.to);
    } else {
      const { x, z } = this.root.position;
      const target = watch ? Math.atan2(watch[0] - x, watch[2] - z) : this.yaw;
      const delta = target - this.root.rotation.y;
      this.root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt * 9);
    }

    // Blink.
    this.blinkT -= dt;
    let lid = 1;
    if (this.blinkT < 0) { lid = Math.max(0.1, Math.abs(this.blinkT + 0.08) / 0.08); if (this.blinkT < -0.16) this.blinkT = 2.2 + Math.random() * 2.8; }

    // Mood poses.
    let lean = 0, armsUp = 0, sq = this.squash, browTilt = 0, mouthSmile = 1;
    const breath = 1 + Math.sin(time * 2.4) * 0.015;
    switch (this.mood) {
      case 'cheer': {
        const k = Math.sin(this.moodT * 9);
        sq = 1 + Math.max(0, k) * 0.12; armsUp = 1; browTilt = 0.25; mouthSmile = 1.4;
        this.body.position.y = Math.max(0, k) * 0.12;
        break;
      }
      case 'oops':
        sq = 0.88 + Math.sin(this.moodT * 3) * 0.02; browTilt = -0.35; mouthSmile = -1; lean = 0.15;
        this.lookTarget.set(0, -0.8);
        this.body.position.y = 0;
        break;
      case 'crumple':
        sq = 0.78; browTilt = -0.2; mouthSmile = 0.2;
        this.body.position.y = 0;
        break;
      case 'wait':
        this.body.position.y = 0;
        if (Math.floor(this.moodT / 2.6) % 2 === 1) this.lookTarget.set(Math.sin(this.moodT) * 0.6, 0.1);
        break;
      default:
        this.body.position.y = 0;
    }
    if (this.bonkTime > 0) {
      this.bonkTime = Math.max(0, this.bonkTime - dt);
      const u = 1 - this.bonkTime / 0.85;
      const wobble = this.stagger ? Math.sin(u * Math.PI * 4) * (1 - u) : 0;
      this.body.rotation.z = wobble * 0.48;
      this.body.position.x = -wobble * 0.1;
      this.star.visible = this.bonkTime > 0;
      this.star.position.y = 1.04 + (this.stagger ? 0.15 * Math.sin(u * Math.PI) : 0);
      this.star.material.rotation = wobble * 0.5;
      this.star.scale.setScalar(this.stagger ? 0.56 * Math.min(1, 12 * u, 5 * (1 - u)) : 0.5);
      browTilt = -0.35;
      mouthSmile = -1;
    }
    this.squash += (1 - this.squash) * Math.min(1, dt * 6);
    this.body.scale.set(1 / Math.sqrt(sq * breath), sq * breath, 1 / Math.sqrt(sq * breath));
    this.body.rotation.x = lean;
    this.headTurn += (this.headTurnTarget - this.headTurn) * Math.min(1, dt * 7);
    this.body.rotation.y = this.bodyTurn + this.headTurn;

    this.look.lerp(this.lookTarget, Math.min(1, dt * 10));
    for (const e of this.eyes) {
      e.pupil.position.x = this.look.x * 0.022;
      e.pupil.position.y = this.look.y * 0.022;
      e.eye.scale.y = lid;
    }
    this.brows[0].rotation.z = -browTilt; this.brows[1].rotation.z = browTilt;
    this.brows[0].position.y = this.brows[1].position.y = 0.705 + Math.abs(browTilt) * 0.02;
    this.mouth.rotation.z = mouthSmile >= 0 ? Math.PI : 0;
    this.mouth.scale.setScalar(0.8 + Math.abs(mouthSmile) * 0.25);

    // Pivot the address grip about the club head to keep impact fixed.
    // Irons have a little forward shaft lean, putts stay a pendulum.
    const putt = this.club === 'putter';
    const leanAngle = putt ? 0 : this.club === 'driver' ? -0.025 : -0.085;
    this.hands.rotation.set(-0.13, 0, leanAngle);
    this.gripOffset.copy(this.headOffset).applyQuaternion(this.hands.quaternion);
    this.hands.position.subVectors(this.headOffset, this.gripOffset);
    this.hands.position.y -= 0.2;

    // Let the wrists cock progressively while the hands travel a shorter arc.
    // Unhinge through the ball and rehinge over the opposite shoulder.
    const lift = putt ? 0 : (1 - Math.cos(this.theta)) / 2;
    const hinge = this.theta * lift * 0.43;
    this.hands.rotation.z += hinge;
    this.arms.position.z = 0.12 + 0.20 * lift;
    if (armsUp > 0 && this.mood === 'cheer') {
      this.arms.rotation.set(0, 0, Math.PI * 0.95 + Math.sin(this.moodT * 9) * 0.1);
    } else {
      this.arms.rotation.set(-0.59 + 0.79 * lift, 0, this.theta - hinge);
    }
    if (this.mixer) this.reachForHands(dt);
  }

  /** Swing angle in radians, plus body weight shift that follows it. */
  setSwing(theta) {
    this.theta = theta;
    // The body coils on the backswing and unwinds through the ball toward the
    // target. A putt is a shoulder rock: the hips barely turn and the legs stay
    // still, so only the arms and putter pendulum.
    const putt = this.club === 'putter';
    const turn = putt ? 0.06 : 0.22;
    const shift = putt ? 0.015 : 0.08;
    this.bodyTurn = Math.max(-0.5, Math.min(0.7, theta * turn));
    this.legs[0].rotation.z = Math.max(0, theta) * shift;
    this.legs[1].rotation.z = Math.min(0, theta) * shift;
    // Planted feet: undo the leg's tilt so each sole stays flat on the floor.
    this.feet[0].rotation.z = -this.legs[0].rotation.z;
    this.feet[1].rotation.z = -this.legs[1].rotation.z;
  }

  /** World position of the club head (for contact effects). */
  clubHeadWorld(out = new THREE.Vector3()) {
    const head = this.clubs[this.club];
    head.updateWorldMatrix(true, true);
    return out.setFromMatrixPosition(head.children[1].matrixWorld);
  }

  dispose() {
    this.root.traverse((o) => { if (o.isMesh || o.isLineSegments) o.geometry?.dispose?.(); });
    for (const m of this.mats) m.dispose();
    for (const t of this.textures) t.dispose();
    this.label.material.dispose();
  }
}
