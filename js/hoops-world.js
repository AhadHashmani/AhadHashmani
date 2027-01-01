/**
 * Paper Hoops — the 3D gym.
 *
 * Everything that lives in the world (the floor, the hoop, the racks, the
 * athlete, the balls and the crowd) is a small three.js scene drawn on a WebGL
 * canvas under the 2D HUD canvas. The renderer only reads the game's state; it
 * never touches the rules. World units are the metres of /shared/hoops.js, so
 * the simulated ball path runs through the drawn iron.
 *
 * The look is folded cardstock: flat-shaded low-poly parts, warm paper
 * colours, inked back-face outlines on the figures and soft lamp shadows.
 */
import { GLTFLoader } from '/AhadHashmani/vendor/GLTFLoader.js';
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { HOOPS, STATIONS } from '/AhadHashmani/shared/hoops.js';
import { lookCard, FRIEND_SLUGS } from '/AhadHashmani/shared/athlete-looks.js';
import { paletteOf } from './avatar.js';

const INK = 0x2a2b3d;
const NAVY = 0x2b3150;
const NAVY_DEEP = 0x1d2238;
const CREAM = 0xf4e4c4;
const PAPER = 0xfffdf5;
const ORANGE = 0xff6a3d;
const KRAFT = 0xd2ab73;

/** The board the shared physics flies against (shared/hoops.js BOARD). */
const BOARD = { half: 0.92, bottom: 2.73, top: 3.94, z: HOOPS.backboardZ };
const BASELINE_Z = -1.4;
const ARC_R = HOOPS.arcRadius;
const CORNER_X = HOOPS.cornerX;
const KEY_HALF = 2.45;
const FT_Z = BASELINE_Z + 5.8;
const SIDELINE_X = 7.5;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k); };
const hash = (i) => { const v = Math.sin(i * 91.733 + 17.31) * 43758.5453; return v - Math.floor(v); };
const hex = (c) => `#${new THREE.Color(c).getHexString()}`;

function paper(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color, roughness: 0.92, metalness: 0, flatShading: true, ...opts,
  });
}

const OUTLINE = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });

/** An inked edge: the same shape, a hair bigger, drawn from the inside. */
function inked(mesh, grow = 0.012) {
  const hull = new THREE.Mesh(mesh.geometry, OUTLINE);
  mesh.geometry.computeBoundingSphere();
  const r = mesh.geometry.boundingSphere?.radius || 0.2;
  hull.scale.setScalar(1 + grow / r);
  hull.position.copy(mesh.geometry.boundingSphere.center).multiplyScalar(-grow / r);
  mesh.add(hull);
  return mesh;
}

function box(w, h, d, mat, { shadow = true, receive = false } = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.castShadow = shadow;
  mesh.receiveShadow = receive;
  return mesh;
}

function canvasTexture(w, h, draw, { srgb = true, repeat = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/* ── balls ─────────────────────────────────────────────────────────────── */

const BALL_LOOK = {
  orange: { fill: '#ff6a3d', ink: '#6b2411', accent: null },
  stripe: { fill: '#ff6a3d', ink: '#6b2411', accent: '#fffdf7' },
  money: { fill: '#ffc94d', ink: '#5b3410', accent: '#d94b25' },
  splash: { fill: '#2c8f9e', ink: '#0d2f35', accent: '#ffe9ac' },
};

function ballTexture(type) {
  const look = BALL_LOOK[type] || BALL_LOOK.orange;
  return canvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = look.fill;
    ctx.fillRect(0, 0, w, h);
    // A pebbled paper surface: a light speckle.
    for (let i = 0; i < 900; i += 1) {
      ctx.fillStyle = `rgba(0,0,0,${0.03 + hash(i) * 0.05})`;
      ctx.fillRect(hash(i * 3.1) * w, hash(i * 7.7) * h, 2, 2);
    }
    if (type === 'stripe') {
      ctx.fillStyle = look.accent;
      ctx.fillRect(0, h * 0.4, w, h * 0.2);
    } else if (type === 'money') {
      ctx.fillStyle = look.accent;
      for (let i = 0; i < 10; i += 1) {
        const x = (i + 0.5) * (w / 10);
        const y = i % 2 ? h * 0.3 : h * 0.7;
        ctx.beginPath();
        for (let k = 0; k < 10; k += 1) {
          const a = -Math.PI / 2 + k * Math.PI / 5;
          const r = k % 2 ? 7 : 16;
          ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        ctx.fill();
      }
    } else if (type === 'splash') {
      ctx.strokeStyle = look.accent;
      ctx.lineWidth = 8;
      for (const y of [0.32, 0.5, 0.68]) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * y + Math.sin(x / w * Math.PI * 8) * 9);
        ctx.stroke();
      }
    }
    // Seams: the equator, one full meridian circle and two curved panels.
    // An asymmetric paper patch and broad channels make rotation legible
    // even when the ball is a few pixels wide above the rim.
    ctx.fillStyle = '#fff1c7';
    ctx.fillRect(w * .31, h * .28, w * .12, h * .075);
    ctx.strokeStyle = look.ink;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
    ctx.moveTo(w * 0.25, 0); ctx.lineTo(w * 0.25, h);
    ctx.moveTo(w * 0.75, 0); ctx.lineTo(w * 0.75, h);
    ctx.stroke();
    for (const cx of [0, 0.5, 1]) {
      ctx.beginPath();
      for (let y = 0; y <= h; y += 4) {
        const bend = Math.sin((y / h) * Math.PI) * w * 0.12;
        ctx.lineTo(cx * w + bend, y);
      }
      ctx.stroke();
      ctx.beginPath();
      for (let y = 0; y <= h; y += 4) {
        const bend = Math.sin((y / h) * Math.PI) * w * 0.12;
        ctx.lineTo(cx * w - bend, y);
      }
      ctx.stroke();
    }
  });
}

/* ── the court ─────────────────────────────────────────────────────────── */

/** The painted floor, in world metres: x −10..10, z −4..16. */
function courtTexture(anisotropy) {
  const S = 100;
  const X0 = -10;
  const Z0 = -4;
  const tex = canvasTexture(2000, 2000, (ctx, w, h) => {
    const px = (x) => (x - X0) * S;
    const pz = (z) => (z - Z0) * S;
    // Maple planks run the length of the court.
    const plank = 0.16 * S;
    for (let i = 0; i * plank < w; i += 1) {
      let y = -hash(i) * 3 * S;
      let k = 0;
      while (y < h) {
        const len = (2.2 + hash(i * 13 + k) * 2.6) * S;
        const t = hash(i * 7 + k * 3);
        ctx.fillStyle = `hsl(${31 + t * 6}, ${52 + t * 10}%, ${66 + t * 7}%)`;
        ctx.fillRect(i * plank, y, plank, len);
        ctx.fillStyle = 'rgba(90,55,25,0.18)';
        ctx.fillRect(i * plank, y, 1.5, len);
        ctx.fillRect(i * plank, y, plank, 1.5);
        y += len;
        k += 1;
      }
    }
    // Out of bounds: the navy apron.
    ctx.fillStyle = 'rgba(43,49,80,0.92)';
    ctx.fillRect(0, 0, w, pz(BASELINE_Z));
    ctx.fillRect(0, 0, px(-SIDELINE_X), h);
    ctx.fillRect(px(SIDELINE_X), 0, w - px(SIDELINE_X), h);
    // The key, painted.
    ctx.fillStyle = 'rgba(214, 88, 52, 0.82)';
    ctx.fillRect(px(-KEY_HALF), pz(BASELINE_Z), KEY_HALF * 2 * S, (FT_Z - BASELINE_Z) * S);
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = 0.06 * S;
    ctx.lineCap = 'butt';
    const line = (pts) => {
      ctx.beginPath();
      pts.forEach(([x, z], i) => (i ? ctx.lineTo(px(x), pz(z)) : ctx.moveTo(px(x), pz(z))));
      ctx.stroke();
    };
    // Boundary, half-court line and centre circle.
    line([[-SIDELINE_X, 16], [-SIDELINE_X, BASELINE_Z], [SIDELINE_X, BASELINE_Z], [SIDELINE_X, 16]]);
    line([[-SIDELINE_X, BASELINE_Z + 14], [SIDELINE_X, BASELINE_Z + 14]]);
    ctx.beginPath();
    ctx.arc(px(0), pz(BASELINE_Z + 14), 1.8 * S, 0, Math.PI * 2);
    ctx.stroke();
    // Key and free-throw circle (solid outside, dashed inside the lane).
    line([[-KEY_HALF, BASELINE_Z], [-KEY_HALF, FT_Z], [KEY_HALF, FT_Z], [KEY_HALF, BASELINE_Z]]);
    ctx.beginPath();
    ctx.arc(px(0), pz(FT_Z), 1.8 * S, 0, Math.PI);
    ctx.stroke();
    ctx.save();
    ctx.setLineDash([0.32 * S, 0.26 * S]);
    ctx.beginPath();
    ctx.arc(px(0), pz(FT_Z), 1.8 * S, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    // Lane hash marks.
    for (const z of [0.4, 1.3, 2.2, 3.1]) {
      for (const s of [-1, 1]) line([[s * KEY_HALF, z], [s * (KEY_HALF + 0.2), z]]);
    }
    // Restricted area under the iron.
    ctx.beginPath();
    ctx.arc(px(0), pz(0), 1.25 * S, 0, Math.PI);
    ctx.stroke();
    // Trace the corner straights and arc together, with a navy tape edge
    // that stays visible against the maple even from the far corner.
    // Short tangent arcs join the straights without a kink at the wings.
    const bend = 1.35;
    const cx = CORNER_X - bend;
    const angle = Math.acos(cx / (ARC_R - bend));
    const cz = (ARC_R - bend) * Math.sin(angle);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(px(CORNER_X), pz(BASELINE_Z));
    ctx.arc(px(cx), pz(cz), bend * S, 0, angle);
    ctx.arc(px(0), pz(0), ARC_R * S, angle, Math.PI - angle);
    ctx.arc(px(-cx), pz(cz), bend * S, Math.PI - angle, Math.PI);
    ctx.lineTo(px(-CORNER_X), pz(BASELINE_Z));
    ctx.strokeStyle = '#303755';
    ctx.lineWidth = 0.15 * S;
    ctx.stroke();
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = 0.075 * S;
    ctx.stroke();
    ctx.restore();
    // Shooting marks: a cream tape cross at each station.
    ctx.lineWidth = 0.05 * S;
    for (const st of STATIONS) {
      const r = 0.16;
      line([[st.x - r, st.z - r], [st.x + r, st.z + r]]);
      line([[st.x - r, st.z + r], [st.x + r, st.z - r]]);
    }
    // League mark on the baseline apron.
    ctx.save();
    ctx.translate(px(0), pz(-2.55));
    ctx.scale(1, -1);
    ctx.rotate(Math.PI);
    ctx.scale(-1, 1);
    ctx.font = `900 ${0.62 * S}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,250,240,0.85)';
    ctx.fillText('PAPER  LEAGUE', 0, 0);
    ctx.restore();
  });
  tex.anisotropy = anisotropy;
  return tex;
}

/* ── the athlete ───────────────────────────────────────────────────────── */

const UP = new THREE.Vector3(0, 1, 0);
const LIMB = { thigh: 0.47, shin: 0.47, upper: 0.31, fore: 0.29 };

/** A limb segment: a low-poly tapered prism from point a to point b. */
class Segment {
  constructor(parent, rTop, rBottom, mat, outline = true) {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, 1, 7, 1);
    geo.translate(0, 0.5, 0);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = true;
    if (outline) {
      const hullGeo = new THREE.CylinderGeometry(rTop + 0.011, rBottom + 0.011, 1.02, 7, 1);
      hullGeo.translate(0, 0.5, 0);
      this.mesh.add(new THREE.Mesh(hullGeo, OUTLINE));
    }
    parent.add(this.mesh);
    this.dir = new THREE.Vector3();
  }

  set(a, b) {
    this.dir.subVectors(b, a);
    const len = this.dir.length() || 0.001;
    this.mesh.position.copy(a);
    this.mesh.quaternion.setFromUnitVectors(UP, this.dir.multiplyScalar(1 / len));
    this.mesh.scale.set(1, len, 1);
  }
}

/** Two-bone IK: the middle joint for a root, a target and a bend direction. */
function solveLimb(root, target, l1, l2, pole, outMid, outEnd) {
  const d = new THREE.Vector3().subVectors(target, root);
  const dist = clamp(d.length(), 0.02, l1 + l2 - 0.002);
  d.normalize();
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const bend = pole.clone().addScaledVector(d, -pole.dot(d));
  if (bend.lengthSq() < 1e-6) bend.set(0, 0, 1);
  bend.normalize();
  outMid.copy(root).addScaledVector(d, a).addScaledVector(bend, h);
  outEnd.copy(root).addScaledVector(d, dist);
}

function jerseyTexture(card, pal) {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = pal.accent;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, h - 22, w, 22);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 34px "Baloo 2", ui-rounded, system-ui, sans-serif';
    ctx.fillStyle = pal.paper;
    ctx.fillText(String(card.name || '').toUpperCase().slice(0, 9), w / 2, 52);
    ctx.font = '900 132px "Baloo 2", ui-rounded, system-ui, sans-serif';
    ctx.lineWidth = 10;
    ctx.strokeStyle = pal.ink;
    ctx.strokeText(String(card.number ?? 8), w / 2, 150);
    ctx.fillStyle = pal.paper;
    ctx.fillText(String(card.number ?? 8), w / 2, 150);
  });
}

const down = new THREE.Vector3(0, -1, 0);

class Athlete {
  constructor(avatar) {
    this.group = new THREE.Group();
    this.build(avatar);
    this.loadFriend().catch(err => console.warn('Using paper athlete', err));
    this.pose = null;
    this.hand = new THREE.Vector3();
    this.tips = new THREE.Vector3();
    this.ballLocal = new THREE.Vector3(0.1, 1.1, 0.26);
  }

  async loadFriend() {
    const slug = FRIEND_SLUGS[this.card.id];
    const { scene, animations } = await new GLTFLoader().loadAsync('/AhadHashmani/assets/blender/foldverse/' + slug + '.glb');
    if (!this.group.parent) return;
    scene.scale.setScalar(1.55);
    scene.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      if (/^(Chest|Arm[LR]Sleeve)$/.test(o.name)) {
        o.material = o.material.clone();
        o.material.color.set(paletteOf(this.card.palette).accent);
      }
      o.material.emissive?.copy(o.material.color).multiplyScalar(0.18);
    });
    const arms = ['ArmL', 'ArmR'].map(name => scene.getObjectByName(name));
    if (this.side > 0) arms.reverse();
    // Keep the crane's long flight feathers tucked behind its paws.
    for (const arm of arms) {
      const sleeve = arm.getObjectByName(arm.name + 'Sleeve');
      if (sleeve) {
        sleeve.position.y = -0.125;
        sleeve.scale.y = 1.16;
      }
      for (const feather of arm.children.filter(o => o.name.startsWith('Wing'))) {
        feather.position.y *= 0.52;
        feather.scale.setScalar(0.58);
      }
    }
    this.arms = arms;
    this.paws = arms.map(arm => arm.getObjectByName(arm.name + 'Paw'));
    this.mixer = new THREE.AnimationMixer(scene);
    this.mixer.clipAction(animations.find(clip => clip.name === 'idle')).play();
    for (const child of this.group.children) child.visible = false;
    this.group.add(scene);
    this.friend = scene;
  }

  // Foldverse reachForHands: aim each arm down its local -Y axis toward the
  // same world-space hand target used by the procedural athlete.
  reachForHands() {
    const delta = new THREE.Vector3();
    this.arms.forEach((joint, i) => {
      this.hands[i].getWorldPosition(delta);
      joint.parent.worldToLocal(delta).sub(joint.position);
      const length = delta.length();
      if (length < 0.0001) return;
      joint.quaternion.setFromUnitVectors(down, delta.normalize());
      joint.scale.y = clamp(length / 0.25, 0.55, 2.7);
      this.paws[i].scale.y = 1 / joint.scale.y;
    });
  }

  build(avatar) {
    const card = lookCard(avatar || {});
    const pal = paletteOf(card.palette);
    this.card = card;
    // A right-hander's shooting hand is three.js −x when the figure faces +z.
    this.side = card.hand === 'left' ? 1 : -1;
    const fur = paper(pal.paper);
    const furShade = paper(pal.shade);
    const jersey = paper(pal.accent);
    const shorts = paper(pal.ink === '#232733' ? 0x2b3150 : pal.ink);
    const shoe = paper(0xfdf8e9);
    const g = this.group;

    this.thighs = [new Segment(g, 0.085, 0.075, shorts), new Segment(g, 0.085, 0.075, shorts)];
    this.shins = [new Segment(g, 0.07, 0.055, fur), new Segment(g, 0.07, 0.055, fur)];
    this.uppers = [new Segment(g, 0.058, 0.05, fur), new Segment(g, 0.058, 0.05, fur)];
    this.fores = [new Segment(g, 0.05, 0.042, fur), new Segment(g, 0.05, 0.042, fur)];
    this.feet = [0, 1].map(() => {
      const m = inked(box(0.13, 0.08, 0.27, shoe));
      g.add(m);
      return m;
    });
    this.hands = [0, 1].map(() => {
      const m = inked(box(0.085, 0.1, 0.05, furShade), 0.008);
      g.add(m);
      return m;
    });
    this.socks = [0, 1].map(() => {
      const m = box(0.075, 0.07, 0.075, paper(pal.accent));
      g.add(m);
      return m;
    });

    // Torso: a jersey box with the number printed front and back.
    this.torso = new THREE.Group();
    g.add(this.torso);
    const printed = new THREE.MeshStandardMaterial({
      map: jerseyTexture(card, pal), roughness: 0.92, flatShading: true,
    });
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.52, 0.25), [jersey, jersey, jersey, jersey, printed, printed]);
    chest.position.y = 0.3;
    chest.castShadow = true;
    inked(chest);
    this.torso.add(chest);
    const waist = inked(box(0.4, 0.24, 0.27, shorts));
    waist.position.y = -0.02;
    this.torso.add(waist);
    // Jersey straps: the shoulder line of a sleeveless top.
    for (const s of [-1, 1]) {
      const strap = inked(box(0.13, 0.07, 0.22, jersey), 0.008);
      strap.position.set(s * 0.16, 0.55, 0);
      this.torso.add(strap);
      const cap = inked(new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 0), fur), 0.008);
      cap.castShadow = true;
      cap.position.set(s * 0.25, 0.5, 0);
      this.torso.add(cap);
    }
    for (const s of [-1, 1]) {
      const leg = inked(box(0.18, 0.2, 0.24, shorts));
      leg.position.set(s * 0.1, -0.16, 0);
      this.torso.add(leg);
    }

    // Head: a folded paper box with the animal's features.
    this.head = new THREE.Group();
    g.add(this.head);
    const skull = inked(box(0.27, 0.27, 0.27, fur));
    skull.position.y = 0.13;
    this.head.add(skull);
    const nape = box(0.24, 0.2, 0.03, furShade, { shadow: false });
    nape.position.set(0, 0.12, -0.14);
    this.head.add(nape);
    const neck = box(0.1, 0.12, 0.1, furShade);
    neck.position.y = -0.04;
    this.head.add(neck);
    const cone = (r, h, mat) => {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 4), mat);
      m.castShadow = true;
      return inked(m, 0.008);
    };
    if (card.ears === 'pointed') {
      for (const s of [-1, 1]) {
        const ear = cone(0.06, 0.16, furShade);
        ear.position.set(s * 0.09, 0.33, -0.02);
        this.head.add(ear);
      }
    } else if (card.ears === 'long') {
      for (const s of [-1, 1]) {
        const ear = inked(box(0.06, 0.26, 0.04, fur), 0.008);
        ear.position.set(s * 0.07, 0.38, -0.03);
        ear.rotation.z = s * -0.12;
        this.head.add(ear);
      }
    } else if (card.ears === 'eyes') {
      for (const s of [-1, 1]) {
        const eye = inked(box(0.09, 0.08, 0.09, fur), 0.008);
        eye.position.set(s * 0.09, 0.3, 0.06);
        this.head.add(eye);
      }
    } else if (card.ears === 'antennae') {
      for (const s of [-1, 1]) {
        const ant = box(0.02, 0.22, 0.02, paper(pal.ink));
        ant.position.set(s * 0.06, 0.36, 0.02);
        ant.rotation.z = s * -0.35;
        this.head.add(ant);
      }
    }
    if (card.head === 'crest') {
      const crest = cone(0.05, 0.2, jersey);
      crest.position.set(0, 0.3, -0.08);
      crest.rotation.x = -0.6;
      this.head.add(crest);
    }
    if (card.beak === 'long' || card.beak === 'muzzle') {
      const beak = cone(0.045, card.beak === 'long' ? 0.24 : 0.12, paper(card.beak === 'long' ? 0xf2a33a : pal.shade));
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.1, 0.18 + (card.beak === 'long' ? 0.06 : 0));
      this.head.add(beak);
    }
    // A headband in the team colour reads from behind.
    const band = box(0.285, 0.045, 0.285, jersey, { shadow: false });
    band.position.y = 0.2;
    this.head.add(band);
  }

  /** Shooter space (+x = shooting hand, +z = toward the hoop) to figure space. */
  m(v, out = new THREE.Vector3()) {
    return out.set(v.x * this.side, v.y, v.z);
  }

  /**
   * One frame of the shooter. `st` is read from the game: the held ball, the
   * gather and raise, the release follow-through, the reactions and the jog.
   * Every target is eased, so state changes blend instead of snapping.
   */
  update(st, dt) {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const t = st.time;
    if (!this.pose) {
      this.pose = {
        crouch: 0.15, jump: 0, lean: 0.06, head: 0, flick: 0, bob: 0,
        handR: V(0.26, 0.98, 0.14), handL: V(-0.26, 0.98, 0.14), ball: V(0.06, 1.12, 0.3),
        footR: V(0.16, 0.08, 0.1), footL: V(-0.16, 0.08, -0.02),
      };
    }
    const P = this.pose;
    const breathe = Math.sin(t * 3.4);
    let crouch = 0.12 + breathe * 0.025;
    let lean = 0.06;
    let head = 0;
    let flick = 0;
    let handR = V(0.25, 0.98, 0.16);
    let handL = V(-0.25, 0.98, 0.16);
    let handRate = 12;
    let ballTarget = null;

    // The jump shot: up through the release, down by the time the next ball comes.
    const follow = st.followT;
    let jump = follow < 0.62 ? 0.2 * Math.sin(Math.PI * clamp(follow / 0.62, 0, 1)) : 0;
    if (follow < 0.8 && !st.held) {
      crouch = follow < 0.48 ? 0.02 : 0.2 * smooth((follow - 0.48) / 0.18);
      handR = V(0.1, 2.3, 0.36);
      handL = V(-0.22, 1.95, 0.24);
      flick = smooth(follow / 0.12);
      lean = 0.02;
      handRate = 32;
    }

    if (st.held) {
      const e = st.lifting ? smooth(st.raise) : 0;
      const pocket = V(0.34, 1.52 + breathe * 0.012, 0.38);
      const set = V(0.31, 1.97, 0.28);
      ballTarget = pocket.clone().lerp(set, e);
      ballTarget.z += Math.sin(e * Math.PI) * 0.08;
      crouch = st.lifting ? lerp(0.44, 0.16, e) : 0.3 + breathe * 0.02;
      lean = st.lifting ? lerp(0.16, 0.04, e) : 0.14;
    }

    // Reactions sit on top of whatever the hands are doing.
    if (st.celebrate) {
      const { age, dur } = st.celebrate;
      const w = smooth(age / 0.15) * (1 - smooth((age - dur + 0.3) / 0.3));
      const pump = Math.sin(age * 14) * 0.07;
      jump += 0.19 * w;
      head = lerp(head, -0.3, w);
      if (!st.held) {
        handR.lerp(V(0.44, 2.2 + pump, 0.08), w);
        handL.lerp(V(-0.44, 2.2 - pump, 0.08), w);
        handRate = 16;
      } else {
        handL.lerp(V(-0.34, 1.85 + pump, 0.1), w);
      }
    }
    if (st.miss != null) {
      const age = st.miss;
      const w = smooth(age / 0.15) * (1 - smooth((age - 0.65) / 0.25));
      head = lerp(head, 0.6, w);
      crouch += 0.08 * w;
      lean += 0.14 * w;
      if (!st.held) {
        handR.lerp(V(0.27, 0.98, -0.04), w);
        handL.lerp(V(-0.27, 0.98, -0.04), w);
      }
    }

    // The jog between marks: strides, bob and an arm swing.
    let footR = V(0.16, 0.08, 0.1);
    let footL = V(-0.16, 0.08, -0.02);
    let bob = 0;
    if (st.jog != null) {
      const amp = Math.sin(Math.PI * clamp(st.jog, 0, 1));
      const ph = st.jog * Math.PI * 2 * 2.5;
      footR.z += Math.sin(ph) * 0.3 * amp;
      footL.z -= Math.sin(ph) * 0.3 * amp;
      footR.y += Math.max(0, Math.cos(ph)) * 0.14 * amp;
      footL.y += Math.max(0, -Math.cos(ph)) * 0.14 * amp;
      bob = Math.abs(Math.sin(ph)) * 0.05 * amp;
      crouch = lerp(crouch, 0.2, amp);
      lean = lerp(lean, 0.2, amp);
      if (!st.held) {
        handR.z -= Math.sin(ph) * 0.25 * amp;
        handL.z += Math.sin(ph) * 0.25 * amp;
      }
    }

    // Ease everything.
    const r = (rate) => 1 - Math.exp(-rate * dt);
    P.crouch = lerp(P.crouch, crouch, r(14));
    P.lean = lerp(P.lean, lean, r(12));
    P.head = lerp(P.head, head, r(10));
    P.flick = lerp(P.flick, flick, r(30));
    P.jump = lerp(P.jump, jump, r(30));
    P.bob = lerp(P.bob, bob, r(20));
    P.footR.lerp(footR, r(22));
    P.footL.lerp(footL, r(22));
    if (st.snapBall) P.ball.copy(st.snapBall);
    if (ballTarget) {
      P.ball.lerp(ballTarget, r(st.lifting ? 22 : 13));
      // Hands live on the ball while it is held: the palm under it, the
      // guide hand on its side.
      const e = clamp((P.ball.y - 1.12) / 0.86, 0, 1);
      handR = P.ball.clone().add(V(lerp(0.15, 0.03, e), lerp(-0.03, -0.12, e), lerp(-0.02, -0.1, e)));
      handL = P.ball.clone().add(V(lerp(-0.15, -0.14, e), lerp(-0.01, -0.02, e), lerp(0, -0.02, e)));
      handRate = st.snapBall ? 60 : 40;
    }
    P.handR.lerp(handR, r(handRate));
    P.handL.lerp(handL, r(handRate * (st.held ? 1 : 0.8)));

    this.mixer?.update(dt);
    this.pose_(P, st);
  }

  pose_(P, st) {
    const g = this.group;
    g.position.y = P.jump;
    if (this.friend) {
      this.friend.rotation.x = P.lean;
      this.friend.position.y = P.bob - P.crouch * 0.16;
    }
    const hips = new THREE.Vector3(0, 0.97 - P.crouch * 0.24 + P.bob, -P.crouch * 0.06);
    const lean = P.lean;
    const rot = (x, y, z) => new THREE.Vector3(
      x, y * Math.cos(lean) - z * Math.sin(lean), y * Math.sin(lean) + z * Math.cos(lean),
    ).add(hips);
    const M = (v) => this.m(v);

    this.torso.position.copy(M(hips));
    this.torso.rotation.set(lean, 0, 0);
    const neck = rot(0, 0.6, 0);
    this.head.position.copy(M(neck));
    this.head.rotation.set(lean + P.head, 0, 0);

    // Legs: planted feet, knees forward.
    const knee = new THREE.Vector3();
    const ankle = new THREE.Vector3();
    [[P.footR, 1, 0], [P.footL, -1, 1]].forEach(([foot, s, i]) => {
      const hip = M(new THREE.Vector3(s * 0.1, hips.y - 0.05, hips.z));
      const target = M(foot);
      target.y -= P.jump * 0.25;
      solveLimb(hip, target, LIMB.thigh, LIMB.shin, new THREE.Vector3(s * this.side * 0.15, 0, 1), knee, ankle);
      this.thighs[i].set(hip, knee);
      this.shins[i].set(knee, ankle);
      this.socks[i].position.copy(ankle).y += 0.02;
      this.feet[i].position.set(ankle.x, ankle.y - 0.035, ankle.z + 0.06);
      this.feet[i].rotation.x = P.jump > 0.04 ? -0.5 * clamp(P.jump / 0.2, 0, 1) : 0;
    });

    // Arms: two-bone IK from the shoulders to the hand targets.
    const elbow = new THREE.Vector3();
    const wrist = new THREE.Vector3();
    const dir = new THREE.Vector3();
    [[P.handR, 1, 0], [P.handL, -1, 1]].forEach(([hand, s, i]) => {
      const shoulder = M(rot(s * 0.25, 0.5, 0));
      const raised = clamp((hand.y - 1.3) / 0.6, 0, 1);
      const pole = M(new THREE.Vector3(s * lerp(0.7, 0.3, raised), lerp(-0.4, -0.7, raised), lerp(-0.6, 0.7, raised)));
      solveLimb(shoulder, M(hand), LIMB.upper, LIMB.fore, pole, elbow, wrist);
      this.uppers[i].set(shoulder, elbow);
      this.fores[i].set(elbow, wrist);
      dir.subVectors(wrist, elbow).normalize();
      const h = this.hands[i];
      h.quaternion.setFromUnitVectors(UP, dir);
      if (i === 0 && P.flick > 0.01) h.rotateX(P.flick * 1.1);
      h.position.copy(wrist);
      const along = new THREE.Vector3(0, 1, 0).applyQuaternion(h.quaternion);
      h.position.addScaledVector(along, 0.05);
      if (i === 0) {
        this.hand.copy(wrist);
        this.tips.copy(wrist).addScaledVector(along, 0.12);
      }
    });
    g.updateMatrixWorld(true);
    if (this.friend && !st.waiting) this.reachForHands();
    else if (this.friend) {
      for (const part of [...this.arms, ...this.paws]) part.scale.y = 1;
    }
    this.hand.applyMatrix4(g.matrixWorld);
    this.tips.applyMatrix4(g.matrixWorld);
  }

  /** The held ball in world space. */
  ballWorld(out) {
    return this.m(this.pose.ball, out).applyMatrix4(this.group.matrixWorld);
  }

  /** A world point in shooter space (for the rack hand-off). */
  toShooter(world) {
    const v = this.group.worldToLocal(world.clone());
    v.x *= this.side;
    return v;
  }
}

/* ── the world ─────────────────────────────────────────────────────────── */

export class HoopsWorld {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(NAVY_DEEP);
    this.scene.fog = new THREE.Fog(0x3a3550, 22, 48);
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 120);
    this.w = 1;
    this.h = 1;
    this.tmp = new THREE.Vector3();
    this.time = 0;

    this.buildLights();
    this.buildGym();
    this.buildCourt();
    this.buildHoop();
    this.buildRacks();
    this.buildBalls();
    this.buildCrowd();
    this.athletes = new Map();
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.5, 40),
      new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.75, depthWrite: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.position.y = 0.006;
    this.scene.add(this.marker);
  }

  /* ── build ── */

  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xfff1dc, 0x7a5a3e, 1.15));
    const sun = new THREE.DirectionalLight(0xfff0d6, 1.9);
    sun.position.set(-4, 16, 9);
    sun.target.position.set(0, 0, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const s = sun.shadow.camera;
    s.left = -11; s.right = 11; s.top = 12; s.bottom = -9; s.near = 2; s.far = 40;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    this.scene.add(sun, sun.target);
    // A warm rim light from behind the hoop lifts the athlete off the floor.
    const back = new THREE.DirectionalLight(0xffd9b0, 0.45);
    back.position.set(3, 8, -12);
    this.scene.add(back);
  }

  buildGym() {
    const s = this.scene;
    const wallMat = paper(0xefdfc0);
    const navy = paper(NAVY);
    const navyLight = paper(0x3a4266);
    // Far floor around the court.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), paper(0x2e3352));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    ground.receiveShadow = true;
    s.add(ground);
    // Back wall and side walls: cream paper above a navy wainscot.
    const back = box(40, 14, 0.4, wallMat, { shadow: false });
    back.position.set(0, 7, -12.5);
    s.add(back);
    for (const x of [-17, 17]) {
      const side = box(0.4, 14, 40, wallMat, { shadow: false });
      side.position.set(x, 7, 6);
      s.add(side);
    }
    // Folded paper pilasters and tall pale windows break up the back wall.
    const windowMat = paper(0xbfd6dc, { emissive: 0x9fc0c8, emissiveIntensity: 0.25 });
    for (let i = -3; i <= 3; i += 1) {
      const col = box(0.7, 14, 0.5, navyLight, { shadow: false });
      col.position.set(i * 5.2, 7, -12.2);
      s.add(col);
      if (i < 3 && Math.abs(i + 0.5) > 1) {
        const win = box(2.6, 2.4, 0.1, windowMat, { shadow: false });
        win.position.set(i * 5.2 + 2.6, 9.9, -12.25);
        s.add(win);
      }
    }
    for (const x of [-17, 17]) {
      for (let k = 0; k < 6; k += 1) {
        const col = box(0.5, 14, 0.7, navyLight, { shadow: false });
        col.position.set(x * 0.985, 7, -8 + k * 5.5);
        s.add(col);
      }
    }
    const ceiling = box(40, 0.4, 40, paper(NAVY_DEEP), { shadow: false });
    ceiling.position.set(0, 13, 6);
    s.add(ceiling);
    // Lamps: flat bright cards in the ceiling.
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff6dc });
    for (let i = -2; i <= 2; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.5), lampMat);
        lamp.position.set(i * 6, 12.75, -6 + j * 8);
        s.add(lamp);
      }
    }
    // Bleachers: stepped card rows behind the baseline and down both sides.
    this.seats = [];
    for (let row = 0; row < 7; row += 1) {
      const y = 0.45 * (row + 1);
      const step = box(30, y, 0.8, row % 2 ? navy : navyLight, { shadow: false, receive: true });
      step.position.set(0, y / 2, -4.6 - row * 0.8);
      s.add(step);
      for (let i = 0; i < 52; i += 1) {
        const x = -14 + i * 0.55 + (row % 2) * 0.27;
        if (Math.abs(x) < 1.3 && row < 6) continue;
        this.seats.push({ x, y, z: -4.6 - row * 0.8 - 0.1, row, face: 0 });
      }
      for (const sx of [-1, 1]) {
        const side = box(0.8, y, 18, row % 2 ? navy : navyLight, { shadow: false, receive: true });
        side.position.set(sx * (11.6 + row * 0.8), y / 2, 5.5);
        s.add(side);
        for (let i = 0; i < 31; i += 1) {
          const z = -3 + i * 0.55 + (row % 2) * 0.27;
          this.seats.push({ x: sx * (11.6 + row * 0.8 + 0.1), y, z, row, face: sx });
        }
      }
    }
    // Pennants and a big printed banner on the back wall.
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 1.7),
      new THREE.MeshBasicMaterial({
        map: canvasTexture(1024, 192, (ctx, w, h) => {
          ctx.fillStyle = hex(NAVY);
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#ffc94d';
          ctx.lineWidth = 8;
          ctx.strokeRect(12, 12, w - 24, h - 24);
          ctx.fillStyle = '#fffdf5';
          ctx.font = '900 112px "Baloo 2", ui-rounded, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('PAPER HOOPS', w / 2, h / 2 + 6);
        }),
      }),
    );
    banner.position.set(0, 8.2, -11.86);
    s.add(banner);
    const flagColors = [0xff6a3d, 0xffc94d, 0xfffdf5, 0x3d5a9b, 0x6f8f5f];
    for (let i = 0; i < 26; i += 1) {
      const flag = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.8, 3),
        paper(flagColors[i % flagColors.length], { side: THREE.DoubleSide }),
      );
      flag.rotation.z = Math.PI;
      flag.position.set(-15 + i * 1.2, 6.4, -11.78);
      s.add(flag);
    }
    // Side banners: home and fold.
    for (const [x, text, color] of [[-9, 'HOME', ORANGE], [9, 'FOLD', NAVY]]) {
      const b = new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 4),
        new THREE.MeshBasicMaterial({
          map: canvasTexture(128, 320, (ctx, w, h) => {
            ctx.fillStyle = hex(color);
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#fffdf5';
            ctx.font = '900 34px "Baloo 2", ui-rounded, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(text, w / 2, 70);
            ctx.beginPath();
            ctx.moveTo(0, h); ctx.lineTo(w / 2, h - 40); ctx.lineTo(w, h);
            ctx.fillStyle = '#efdfc0';
            ctx.fill();
          }),
        }),
      );
      b.position.set(x, 7.4, -12.25);
      s.add(b);
    }
  }

  buildCourt() {
    const max = this.renderer.capabilities.getMaxAnisotropy();
    const court = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 20),
      new THREE.MeshStandardMaterial({ map: courtTexture(max), roughness: 0.62, metalness: 0 }),
    );
    court.rotation.x = -Math.PI / 2;
    court.position.set(0, 0, 6);
    court.receiveShadow = true;
    this.scene.add(court);
  }

  buildHoop() {
    const s = new THREE.Group();
    this.scene.add(s);
    const pad = paper(NAVY);
    const steel = paper(0x59627a);
    const z = BOARD.z;
    const boardW = BOARD.half * 2;
    const boardH = BOARD.top - BOARD.bottom;
    const midY = (BOARD.top + BOARD.bottom) / 2;

    // Stanchion: a padded base behind the baseline, a post and an arm.
    const baseZ = -2.75;
    const base = inked(box(1.1, 0.5, 1.5, pad));
    base.position.set(0, 0.25, baseZ - 0.2);
    s.add(base);
    const baseCap = box(1.12, 0.06, 1.52, paper(ORANGE));
    baseCap.position.set(0, 0.52, baseZ - 0.2);
    s.add(baseCap);
    const post = inked(box(0.24, 3.4, 0.24, steel));
    post.position.set(0, 0.5 + 1.7, baseZ);
    s.add(post);
    const postPad = inked(box(0.4, 1.5, 0.4, pad));
    postPad.position.set(0, 0.5 + 0.75, baseZ);
    s.add(postPad);
    for (let i = 0; i < 3; i += 1) {
      const stripe = box(0.41, 0.05, 0.41, paper(CREAM), { shadow: false });
      stripe.position.set(0, 0.75 + i * 0.45, baseZ);
      s.add(stripe);
    }
    // The arm runs level into the back of the board, with a diagonal brace.
    const armTop = 3.55;
    const armLen = Math.abs(baseZ - (z - 0.08));
    const arm = inked(box(0.18, 0.18, armLen, steel));
    arm.position.set(0, armTop, (baseZ + z - 0.08) / 2);
    s.add(arm);
    const brace = new Segment(s, 0.05, 0.05, steel);
    brace.set(new THREE.Vector3(0, 2.4, baseZ), new THREE.Vector3(0, armTop - 0.05, -1.2));
    const mount = box(0.7, 0.7, 0.06, steel);
    mount.position.set(0, midY + 0.05, z - 0.09);
    s.add(mount);

    // The board: a printed card face over kraft backing. A chip knocks cells
    // out of the face (an alpha map), showing the kraft card under it.
    const backing = box(boardW - 0.04, boardH - 0.04, 0.04, paper(0xb68c5a));
    backing.position.set(0, midY, z - 0.05);
    s.add(backing);
    const faceTex = canvasTexture(1024, 674, (ctx, w, h) => {
      const sx = w / boardW;
      const sy = h / boardH;
      ctx.fillStyle = '#fffdf5';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1200; i += 1) {
        ctx.fillStyle = `rgba(120,90,50,${0.02 + hash(i) * 0.03})`;
        ctx.fillRect(hash(i * 2.3) * w, hash(i * 5.1) * h, 2, 2);
      }
      // A soft reflection sweep.
      ctx.fillStyle = 'rgba(210,228,240,0.35)';
      ctx.beginPath();
      ctx.moveTo(w * 0.04, 0); ctx.lineTo(w * 0.36, 0); ctx.lineTo(w * 0.12, h); ctx.lineTo(0, h); ctx.lineTo(0, h * 0.2);
      ctx.fill();
      // Border stripe and the shooter's square.
      ctx.strokeStyle = '#ff6a3d';
      ctx.lineWidth = 0.05 * sx;
      ctx.strokeRect(0.07 * sx, 0.07 * sy, w - 0.14 * sx, h - 0.14 * sy);
      const sqW = 0.78;
      const sqH = 0.48;
      const sqBottom = HOOPS.rim + 0.03 - BOARD.bottom;
      ctx.strokeStyle = '#2a2b3d';
      ctx.lineWidth = 0.05 * sx;
      ctx.strokeRect(w / 2 - (sqW / 2) * sx, h - (sqBottom + sqH) * sy, sqW * sx, sqH * sy);
      ctx.fillStyle = 'rgba(42,43,61,0.4)';
      ctx.font = `900 ${0.09 * sy}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('PAPER · FOLD', w / 2, 0.24 * sy);
    });
    this.boardMaskCanvas = document.createElement('canvas');
    this.boardMaskCanvas.width = 12;
    this.boardMaskCanvas.height = 8;
    this.boardMask = new THREE.CanvasTexture(this.boardMaskCanvas);
    this.boardMask.magFilter = THREE.NearestFilter;
    this.boardMask.minFilter = THREE.NearestFilter;
    this.boardMask.generateMipmaps = false;
    this.boardFace = new THREE.Mesh(
      new THREE.PlaneGeometry(boardW, boardH),
      new THREE.MeshStandardMaterial({
        map: faceTex, alphaMap: this.boardMask, alphaTest: 0.5, roughness: 0.5, metalness: 0,
      }),
    );
    this.boardFace.position.set(0, midY, z + 0.002);
    this.boardFace.castShadow = true;
    s.add(this.boardFace);
    this.boardSig = '';
    // The frame is hardware: it survives a chipped face.
    const frameMat = paper(NAVY);
    const t = 0.05;
    for (const [w, h, x, y] of [
      [boardW + t * 2, t, 0, BOARD.top + t / 2], [boardW + t * 2, t, 0, BOARD.bottom - t / 2],
      [t, boardH, -BOARD.half - t / 2, midY], [t, boardH, BOARD.half + t / 2, midY],
    ]) {
      const bar = box(w, h, 0.09, frameMat);
      bar.position.set(x, y, z - 0.02);
      s.add(bar);
    }
    const bottomPad = inked(box(boardW + 0.14, 0.1, 0.14, pad));
    bottomPad.position.set(0, BOARD.bottom - 0.1, z - 0.02);
    s.add(bottomPad);

    // Mount the clock above the glass, outside the shooting square.
    this.clockCanvas = document.createElement('canvas');
    this.clockCanvas.width = 128;
    this.clockCanvas.height = 64;
    this.clockTex = new THREE.CanvasTexture(this.clockCanvas);
    this.clockTex.colorSpace = THREE.SRGBColorSpace;
    const clockFace = new THREE.MeshBasicMaterial({ map: this.clockTex });
    const clock = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.16), [pad, pad, pad, pad, clockFace, pad]);
    clock.scale.setScalar(1.35);
    clock.position.set(0, BOARD.top + 0.23, z);
    s.add(clock);
    this.clockValue = null;

    // Rim, bracket and net share a group so a rattle moves them together.
    this.rimGroup = new THREE.Group();
    s.add(this.rimGroup);
    this.rimMat = new THREE.MeshStandardMaterial({
      color: ORANGE, roughness: 0.45, metalness: 0.15, emissive: 0xffc94d, emissiveIntensity: 0,
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(HOOPS.rimRadius, 0.026, 8, 40), this.rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = HOOPS.rim;
    rim.castShadow = true;
    this.rimGroup.add(rim);
    // Soft local halo without a full-screen bloom pass.
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(HOOPS.rimRadius, 0.058, 8, 40),
      new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false }));
    this.halo.rotation.copy(rim.rotation);
    this.halo.position.copy(rim.position);
    this.rimGroup.add(this.halo);
    const bracket = box(0.16, 0.05, Math.abs(z) - HOOPS.rimRadius + 0.02, this.rimMat);
    bracket.position.set(0, HOOPS.rim - 0.01, (z - HOOPS.rimRadius) / 2);
    this.rimGroup.add(bracket);
    const plate = box(0.26, 0.2, 0.03, steel);
    plate.position.set(0, HOOPS.rim - 0.06, z + 0.015);
    this.rimGroup.add(plate);

    // The net: a diamond weave of line segments hung from twelve hooks.
    this.netN = 14;
    this.netRows = 6;
    const pairs = [];
    const idx = (k, i) => k * this.netN + ((i % this.netN) + this.netN) % this.netN;
    for (let k = 0; k < this.netRows - 1; k += 1) {
      for (let i = 0; i < this.netN; i += 1) {
        pairs.push(idx(k, i), idx(k + 1, i), idx(k, i), idx(k + 1, i - 1));
      }
    }
    for (let i = 0; i < this.netN; i += 1) pairs.push(idx(this.netRows - 1, i), idx(this.netRows - 1, i + 1));
    this.netPoints = new Float32Array(this.netN * this.netRows * 3);
    this.netPairs = pairs;
    this.cord = new THREE.Object3D();
    this.net = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 5, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfffdf5 }), pairs.length / 2);
    this.net.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.net.frustumCulled = false;
    this.rimGroup.add(this.net);
  }

  buildRacks() {
    this.racks = STATIONS.map((station, index) => {
      const g = new THREE.Group();
      const len = Math.hypot(station.x, station.z) || 1;
      const fx = -station.x / len;
      const fz = -station.z / len;
      const rx = -fz;
      const rz = fx;
      g.position.set(station.x + rx * 1.2, 0, station.z + rz * 1.2);
      g.rotation.y = Math.atan2(fx, fz);
      // Figure-local +x is the shooter's left; slots run along −x.
      const kraft = paper(KRAFT);
      const kraftDark = paper(0xb88d55);
      const rail = paper(CREAM);
      const balls = [];
      if (station.kind === 'splash') {
        const column = inked(box(0.26, 0.92, 0.26, kraft));
        column.position.y = 0.46;
        g.add(column);
        const cup = inked(box(0.36, 0.06, 0.36, kraftDark));
        cup.position.y = 0.95;
        g.add(cup);
        balls.push(new THREE.Vector3(0, 0.95 + HOOPS.ballRadius, 0));
      } else {
        const width = 1.12;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const leg = box(0.05, sz > 0 ? 1.18 : 0.88, 0.05, kraftDark);
            leg.position.set(sx * width / 2, (sz > 0 ? 1.18 : 0.88) / 2 + 0.08, sz * 0.2);
            g.add(leg);
            const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 8), paper(INK));
            wheel.rotation.z = Math.PI / 2;
            wheel.position.set(sx * width / 2, 0.06, sz * 0.2);
            g.add(wheel);
          }
        }
        // Two shelves: the front three low, the back two higher.
        for (const [y, zz] of [[0.84, -0.08], [1.14, 0.2]]) {
          const shelf = inked(box(width + 0.06, 0.05, 0.3, kraft));
          shelf.position.set(0, y, zz);
          g.add(shelf);
          for (const dz of [-0.11, 0.11]) {
            const r = box(width + 0.1, 0.035, 0.035, rail);
            r.position.set(0, y + 0.07, zz + dz);
            g.add(r);
          }
        }
        const sign = new THREE.Mesh(
          new THREE.PlaneGeometry(0.5, 0.2),
          new THREE.MeshBasicMaterial({
            map: canvasTexture(160, 64, (ctx, w, h) => {
              ctx.fillStyle = '#fffdf5';
              ctx.fillRect(0, 0, w, h);
              ctx.strokeStyle = '#2a2b3d';
              ctx.lineWidth = 5;
              ctx.strokeRect(2, 2, w - 4, h - 4);
              ctx.fillStyle = '#2a2b3d';
              ctx.font = '900 40px "Baloo 2", ui-rounded, system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(station.short, w / 2, h / 2 + 3);
            }),
          }),
        );
        sign.position.set(0, 0.6, -0.235);
        sign.rotation.y = Math.PI;
        g.add(sign);
        const money = new THREE.Mesh(
          new THREE.PlaneGeometry(0.5, 0.2),
          new THREE.MeshBasicMaterial({
            map: canvasTexture(160, 64, (ctx, w, h) => {
              ctx.fillStyle = '#ffc94d';
              ctx.fillRect(0, 0, w, h);
              ctx.fillStyle = '#5b3410';
              ctx.font = '900 34px "Baloo 2", ui-rounded, system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('MONEY', w / 2, h / 2 + 3);
            }),
          }),
        );
        money.position.set(0, 0.36, -0.235);
        money.rotation.y = Math.PI;
        g.add(money);
        g.userData.money = money;
        // Group +x is the shooter's side of the cart, so slot 0 (the first
        // ball fed) is the front ball nearest the hand.
        const pitch = 0.34;
        for (const [x, y, zz] of [
          [pitch, 0.84, -0.08], [0, 0.84, -0.08], [-pitch, 0.84, -0.08],
          [pitch / 2, 1.14, 0.2], [-pitch / 2, 1.14, 0.2],
        ]) balls.push(new THREE.Vector3(x, y + 0.18, zz));
      }
      const meshes = balls.map((p) => {
        const m = new THREE.Mesh(this.ballGeo || (this.ballGeo = new THREE.SphereGeometry(HOOPS.ballRadius, 22, 14)), paper(ORANGE));
        m.position.copy(p);
        m.rotation.set(hash(index * 9 + p.x) * 6, hash(p.y + index) * 6, 0);
        m.castShadow = true;
        g.add(m);
        return m;
      });
      g.traverse((o) => { if (o.isMesh && o.material !== OUTLINE) o.castShadow = true; });
      this.scene.add(g);
      return { group: g, sockets: balls, meshes, station };
    });
  }

  buildBalls() {
    this.ballGeo = this.ballGeo || new THREE.SphereGeometry(HOOPS.ballRadius, 22, 14);
    this.ballMats = {};
    for (const type of Object.keys(BALL_LOOK)) {
      this.ballMats[type] = new THREE.MeshStandardMaterial({
        map: ballTexture(type), roughness: 0.78, metalness: 0,
      });
    }
    this.racks.forEach((rack) => rack.meshes.forEach((m) => { m.material = this.ballMats.orange; }));
    this.heldMesh = new THREE.Mesh(this.ballGeo, this.ballMats.orange);
    this.heldMesh.castShadow = true;
    this.heldMesh.visible = false;
    this.scene.add(this.heldMesh);
    this.flightMeshes = [];
    const blobTex = canvasTexture(64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(30,25,40,0.55)');
      g.addColorStop(1, 'rgba(30,25,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false });
    this.blobGeo = new THREE.PlaneGeometry(1, 1);
    this.blobGeo.rotateX(-Math.PI / 2);
  }

  flightMesh(i) {
    while (this.flightMeshes.length <= i) {
      const m = new THREE.Mesh(this.ballGeo, this.ballMats.orange);
      m.castShadow = true;
      const blob = new THREE.Mesh(this.blobGeo, this.blobMat);
      blob.renderOrder = 1;
      this.scene.add(m, blob);
      this.flightMeshes.push({ mesh: m, blob });
    }
    return this.flightMeshes[i];
  }

  buildCrowd() {
    const n = this.seats.length;
    const bodyGeo = new THREE.BoxGeometry(0.36, 0.48, 0.26);
    bodyGeo.translate(0, 0.24, 0);
    const headGeo = new THREE.BoxGeometry(0.22, 0.22, 0.2);
    headGeo.translate(0, 0.62, 0);
    const mat = paper(0xffffff);
    this.crowdBodies = new THREE.InstancedMesh(bodyGeo, mat, n);
    this.crowdHeads = new THREE.InstancedMesh(headGeo, mat, n);
    const shirts = [0x3d5a9b, 0x6f8f5f, 0xc8556a, 0x5c6b7a, 0xe7dcc4, 0x8db7c7, 0xc78b2f, 0x4b3f72];
    const skins = [0xf8f2e2, 0xe7dcc4, 0xcbdcc0, 0xecc8c2, 0xe4d1ac, 0xd0d4d8];
    const c = new THREE.Color();
    const navyC = new THREE.Color(NAVY);
    this.seats.forEach((seat, i) => {
      seat.seed = hash(i * 3.7) * 6.28;
      seat.occupied = hash(i * 1.3) < 0.62;
      // Muted toward the bleacher navy: texture, never a second focal point.
      this.crowdBodies.setColorAt(i, c.set(shirts[Math.floor(hash(i * 5.1) * shirts.length)]).lerp(navyC, 0.4));
      this.crowdHeads.setColorAt(i, c.set(skins[Math.floor(hash(i * 2.9) * skins.length)]).lerp(navyC, 0.25));
    });
    this.crowdDummy = new THREE.Object3D();
    this.scene.add(this.crowdBodies, this.crowdHeads);
    this.updateCrowd(0);
  }

  updateCrowd(hype) {
    const d = this.crowdDummy;
    this.seats.forEach((seat, i) => {
      const hop = seat.occupied
        ? Math.max(0, Math.sin(this.time * (6 + hype * 5) + seat.seed)) * (0.03 + hype * 0.22 * (0.5 + hash(i) * 0.5))
        : 0;
      d.position.set(seat.x, seat.occupied ? seat.y + hop : -5, seat.z);
      d.rotation.set(0, seat.face ? -seat.face * Math.PI / 2 : 0, Math.sin(this.time * 2 + seat.seed) * 0.05 * (1 + hype * 2));
      d.updateMatrix();
      this.crowdBodies.setMatrixAt(i, d.matrix);
      this.crowdHeads.setMatrixAt(i, d.matrix);
    });
    this.crowdBodies.instanceMatrix.needsUpdate = true;
    this.crowdHeads.instanceMatrix.needsUpdate = true;
  }

  /* ── per frame ── */

  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    // Keep the text HUD sharp while limiting MSAA work on high-DPI screens.
    this.renderer.setPixelRatio(Math.min(dpr, Math.sqrt(2073600 / (w * h))));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setCamera({ x, y, z, tx = 0, ty, tz = -0.08, fov }, shakeX = 0, shakeY = 0) {
    const cam = this.camera;
    if (fov && Math.abs(cam.fov - fov) > 1e-3) cam.fov = fov;
    cam.aspect = this.w / this.h;
    cam.position.set(x, y, z);
    cam.lookAt(tx, ty, tz);
    cam.setViewOffset(this.w, this.h, -shakeX, -shakeY, this.w, this.h);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.focal = (this.h / 2) / Math.tan((cam.fov * Math.PI) / 360);
  }

  /** A world point in CSS pixels, with pixels-per-metre at its depth. */
  project(p) {
    const v = this.tmp.set(p.x, p.y, p.z ?? 0);
    v.applyMatrix4(this.camera.matrixWorldInverse);
    const depth = -v.z;
    if (depth < 0.2) return null;
    v.applyMatrix4(this.camera.projectionMatrix);
    return {
      x: (v.x + 1) / 2 * this.w,
      y: (1 - v.y) / 2 * this.h,
      s: (this.focal || 1) / depth,
      depth,
    };
  }

  athleteFor(slot, avatar) {
    let a = this.athletes.get(slot);
    if (!a) {
      a = new Athlete(avatar);
      this.athletes.set(slot, a);
      this.scene.add(a.group);
    }
    return a;
  }

  updateBoard(board) {
    let sig = '';
    for (let cy = 0; cy < board.rows; cy += 1) {
      for (let cx = 0; cx < board.cols; cx += 1) sig += board.has(cx, cy, 0) ? '1' : '0';
    }
    if (sig === this.boardSig) return;
    this.boardSig = sig;
    const ctx = this.boardMaskCanvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 12, 8);
    ctx.fillStyle = '#fff';
    for (let cy = 0; cy < board.rows; cy += 1) {
      for (let cx = 0; cx < board.cols; cx += 1) {
        if (sig[cy * board.cols + cx] === '1') ctx.fillRect(cx, cy, 1, 1);
      }
    }
    this.boardMask.needsUpdate = true;
  }

  updateClock(value, score) {
    if (value === this.clockValue && score === this.displayScore) return;
    this.displayScore = score;
    this.clockValue = value;
    const ctx = this.clockCanvas.getContext('2d');
    ctx.fillStyle = '#1e2234';
    ctx.fillRect(0, 0, 128, 64);
    ctx.shadowBlur = 12;
    ctx.shadowColor = '#ff6429';
    ctx.fillStyle = '#ffcf75';
    ctx.font = '900 31px "Baloo 2", ui-rounded, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), 33, 42);
    ctx.shadowColor = '#20cb98';
    ctx.fillStyle = '#97ffe0';
    ctx.fillText(String(score), 95, 42);
    ctx.font = '800 12px system-ui';
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fffdf5';
    ctx.fillText('LEFT', 33, 13);
    ctx.fillText('PTS', 95, 13);
    this.clockTex.needsUpdate = true;
  }

  updateNet(ripple, rimPulse, flights, age = 0) {
    const N = this.netN;
    const R = HOOPS.rimRadius;
    const pts = this.netPoints;
    for (let k = 0; k < this.netRows; k += 1) {
      const f = k / (this.netRows - 1);
      const radius = R * (0.97 - 0.42 * f);
      const drop = 0.46 * f;
      // A downward travelling pulse, followed by a damped recoil. The
      // top row stays tied to the rim even when the lower cords flare.
      const wave = Math.max(0, age - .055 * f);
      const kick = f * ripple * Math.sin(wave * 23) * Math.exp(-wave * 4);
      const flare = .09 * kick;
      const stretch = .18 * kick;
      for (let i = 0; i < N; i += 1) {
        const a = ((i + 0.5 * k) / N) * Math.PI * 2;
        let x = Math.cos(a) * (radius + flare);
        let y = HOOPS.rim - drop - stretch;
        let z = Math.sin(a) * (radius + flare) - .065 * kick;
        // A ball inside the net pushes the cords out around it.
        for (const b of flights) {
          const dy = y - b.y;
          if (Math.abs(dy) > 0.3) continue;
          const bx = x - b.x;
          const bz = z - b.z;
          const d = Math.hypot(bx, bz);
          const want = HOOPS.ballRadius * Math.cos(clamp(dy / 0.3, -1, 1) * Math.PI / 2) + 0.02;
          if (d < want && d > 1e-4 && Math.hypot(b.x, b.z) < R) {
            x = b.x + (bx / d) * want;
            z = b.z + (bz / d) * want;
          }
        }
        const o = (k * N + i) * 3;
        pts[o] = x; pts[o + 1] = y; pts[o + 2] = z;
      }
    }
    const dir = this.tmp, cord = this.cord;
    for (let j = 0; j < this.netPairs.length; j += 2) {
      cord.position.fromArray(pts, this.netPairs[j] * 3);
      dir.fromArray(pts, this.netPairs[j + 1] * 3).sub(cord.position);
      cord.position.addScaledVector(dir, 0.5);
      cord.scale.y = dir.length();
      cord.quaternion.setFromUnitVectors(UP, dir.normalize());
      cord.updateMatrix();
      this.net.setMatrixAt(j / 2, cord.matrix);
    }
    this.net.instanceMatrix.needsUpdate = true;
    this.halo.material.opacity = rimPulse * 0.35;
    this.rimMat.emissiveIntensity = clamp(rimPulse, 0, 1) * 0.55;
  }

  updateRacks(view, activeIndex) {
    const cam = this.camera.position;
    this.racks.forEach((rack, index) => {
      const info = view[index];
      // A spare cart right under the lens would fill the frame: hide it.
      const p = rack.group.position;
      rack.group.visible = index === activeIndex || Math.hypot(p.x - cam.x, p.z - cam.z) > 6.5;
      if (rack.group.userData.money) rack.group.userData.money.visible = Boolean(info?.money);
      rack.meshes.forEach((m, slot) => {
        const ball = info && slot >= info.taken ? info.balls[slot - info.taken] : null;
        m.visible = Boolean(ball);
        if (ball) m.material = this.ballMats[ball.id] || this.ballMats.orange;
      });
    });
  }

  /** The socket the last gathered ball came out of, in world space. */
  socketWorld(stationIndex, slot, out) {
    const rack = this.racks[stationIndex];
    if (!rack) return null;
    const p = rack.sockets[clamp(slot, 0, rack.sockets.length - 1)];
    rack.group.updateMatrixWorld();
    return out.copy(p).applyMatrix4(rack.group.matrixWorld);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}


export const Vec3 = THREE.Vector3;
