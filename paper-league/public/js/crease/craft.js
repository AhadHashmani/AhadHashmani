/**
 * The race craft on screen: one printed sheet on hinges (shared/paper-craft.js)
 * that folds between plane and boat, the player's paper pilot standing in it,
 * the rips and tape it carries, its name, its shadow and its trail.
 */
import * as THREE from '/vendor/three.module.js';
import { PANELS, PANEL_ORDER, SHEET, SEATS, RIDE, POSES, panelAt } from '/shared/paper-craft.js';
import { drawAvatar, idlePose } from '../avatar.js';
import { drawSticker } from '../locker-art.js';

const K = SHEET.keel;
const W = K + SHEET.wing;
const T = W + SHEET.tip;
const SPAN = SHEET.tail - SHEET.nose;
const DEG = Math.PI / 180;

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function tex(c, { flipY = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.flipY = flipY;
  return t;
}

/** The printed sheet: colour, a cream stripe, inked creases, the number and a Locker sticker. */
function sheetTexture(color, number, mirror, sticker = null) {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  const X = (x) => (x / T) * 256;
  const Z = (z) => ((z - SHEET.nose) / SPAN) * 256;
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i += 1) {
    g.fillStyle = `rgba(255,255,255,${Math.random() * 0.07})`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2.5, 1);
  }
  g.fillStyle = 'rgba(255,250,236,0.92)';
  g.fillRect(X(K + 0.16), Z(-0.35), X(0.12), Z(SHEET.tail) - Z(-0.35));
  g.fillStyle = 'rgba(42,43,61,0.5)';
  g.fillRect(X(W), 0, 256 - X(W), 256);
  g.strokeStyle = 'rgba(42,43,61,0.38)';
  g.lineWidth = 2;
  for (const x of [K, W]) {
    g.beginPath();
    g.moveTo(X(x), 0);
    g.lineTo(X(x), 256);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(0, Z(SHEET.bowCut));
  g.lineTo(X(K), Z(SHEET.bowCut));
  g.stroke();
  g.save();
  g.translate(X(K + 0.46), Z(0.62));
  g.rotate(-Math.PI / 2);
  if (mirror) g.scale(1, -1);
  g.fillStyle = '#fffaf0';
  g.font = '800 58px "Baloo 2", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(number), 0, 4);
  g.restore();
  if (sticker) {
    // Drawn in sheet units so it stays round on the stretched texture; the left half reads mirrored.
    g.save();
    g.translate(X(K + 0.4), Z(-0.3));
    g.scale((256 / T) * (mirror ? -1 : 1), 256 / SPAN);
    drawSticker(g, sticker, 0, 0, 0.2);
    g.restore();
  }
  const t = tex(c, { flipY: false });
  t.repeat.set(1 / T, 1 / SPAN);
  t.offset.set(0, -SHEET.nose / SPAN);
  return t;
}

function panelGeometry(id) {
  const shape = new THREE.Shape(PANELS[id].outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(Math.PI / 2);
  return geo;
}
const PANEL_GEO = Object.fromEntries(PANEL_ORDER.map((id) => [id, panelGeometry(id)]));

/** A torn hole: ink in the middle, a cream torn ring around it. */
function ripGeometry(seed) {
  const pts = [];
  const n = 9;
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const r = i % 2 ? 0.42 + ((seed * (i + 3)) % 0.2) : 1;
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  const geo = new THREE.ShapeGeometry(new THREE.Shape(pts));
  geo.rotateX(Math.PI / 2);
  return geo;
}
const RIP_GEOS = [0.13, 0.37, 0.71].map(ripGeometry);
const RIP_INK = new THREE.MeshBasicMaterial({ color: '#2a2b3d', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
const RIP_EDGE = new THREE.MeshBasicMaterial({ color: '#fbf3dc', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const TAPE_GEO = (() => { const g = new THREE.PlaneGeometry(0.12, 1); g.rotateX(-Math.PI / 2); return g; })();
const TAPE_MAT = new THREE.MeshBasicMaterial({ color: '#f1df95', transparent: true, opacity: 0.82, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const BACKING = new THREE.MeshLambertMaterial({ color: '#b98a52', side: THREE.DoubleSide });

/** The player's paper pilot, front and back, cut out with a cream die-cut edge. */
function pilotTexture(avatar, back) {
  const S = 256;
  const art = canvas(S, S);
  const g = art.getContext('2d');
  const px = S / 1.15;
  g.save();
  g.translate(S / 2, S + 0.66 * px);
  g.scale(px, -px);
  try {
    drawAvatar(g, avatar || {}, idlePose(0.4, { yaw: back ? Math.PI : 0 }), px, false);
  } catch {
    g.fillStyle = '#e4572e';
    g.beginPath();
    g.arc(0, 1.45, 0.2, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  // Die-cut: the silhouette, fattened in cream, under the art.
  const out = canvas(S, S);
  const o = out.getContext('2d');
  const edge = canvas(S, S);
  const e = edge.getContext('2d');
  for (let a = 0; a < 12; a += 1) {
    const ang = (a / 12) * Math.PI * 2;
    e.drawImage(art, Math.cos(ang) * 6, Math.sin(ang) * 6);
  }
  e.globalCompositeOperation = 'source-in';
  e.fillStyle = '#fbf3dc';
  e.fillRect(0, 0, S, S);
  o.drawImage(edge, 0, 0);
  o.drawImage(art, 0, 0);
  return tex(out);
}

function labelTexture(name, color, tag) {
  const c = canvas(512, 128);
  const g = c.getContext('2d');
  g.font = '800 54px "Baloo 2", sans-serif';
  const text = tag ? `${tag} · ${name}` : name;
  const w = Math.min(500, g.measureText(text).width + 56);
  const x = (512 - w) / 2;
  g.fillStyle = 'rgba(42,43,61,0.85)';
  g.beginPath();
  g.roundRect(x, 18, w, 92, 30);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x + 6, 24, w - 12, 80, 26);
  g.fill();
  g.fillStyle = '#fffdf6';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 67, 470);
  return tex(c);
}

let shadowMap = null;
function shadowTexture() {
  if (shadowMap) return shadowMap;
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(20,18,30,0.75)');
  grad.addColorStop(1, 'rgba(20,18,30,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  shadowMap = tex(c);
  return shadowMap;
}

let trailMap = null;
function trailTexture() {
  if (trailMap) return trailMap;
  const c = canvas(128, 8);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 8);
  trailMap = tex(c);
  return trailMap;
}

/** A ribbon through a list of [left, right] points; newest first. */
export class Ribbon {
  constructor(count, color) {
    this.count = count;
    const pos = new Float32Array(count * 2 * 3);
    const uv = new Float32Array(count * 2 * 2);
    const index = [];
    for (let i = 0; i < count; i += 1) {
      uv.set([i / (count - 1), 0, i / (count - 1), 1], i * 4);
      if (i < count - 1) {
        const a = i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(index);
    this.mat = new THREE.MeshBasicMaterial({ color, map: trailTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  set(points) {
    const pos = this.geo.attributes.position.array;
    const n = this.count;
    for (let i = 0; i < n; i += 1) {
      const p = points[Math.min(i, points.length - 1)];
      if (!p) break;
      pos.set([p[0], p[1], p[2], p[3], p[4], p[5]], i * 6);
    }
    this.geo.attributes.position.needsUpdate = true;
  }
}

/**
 * Build one racer's craft. Hinge groups mirror `PANELS`: keel at the centre
 * crease, bow off the keel's front, wing off the keel's edge, tip off the wing.
 */
export function buildCraft(racer, number, look = null) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  const sheet = new THREE.Group();
  root.add(body);
  body.add(sheet);

  const halves = {};
  const pivots = {};
  const panels = {};
  const backings = [];
  // The Locker prints the plane side and the boat side; the fold swaps them at its midpoint.
  const maps = [];
  for (const side of [1, -1]) {
    const plane = sheetTexture(racer.color, number, side < 0, look?.planeSticker);
    const boat = look ? sheetTexture(look.boatColor || racer.color, number, side < 0, look.boatSticker) : plane;
    const mat = new THREE.MeshLambertMaterial({ map: plane, side: THREE.DoubleSide });
    maps.push({ mat, plane, boat });
    const half = new THREE.Group();
    half.scale.x = side;
    sheet.add(half);
    const piv = {};
    const mesh = {};
    for (const id of PANEL_ORDER) {
      const p = PANELS[id];
      const pivot = new THREE.Group();
      const parent = p.parent ? piv[p.parent] : half;
      // Pivot sits on the hinge, in the parent's sheet coordinates.
      const px = p.parent ? p.hinge.x - PANELS[p.parent].hinge.x : p.hinge.x;
      const pz = p.parent ? p.hinge.z - PANELS[p.parent].hinge.z : p.hinge.z;
      pivot.position.set(px, 0, pz);
      parent.add(pivot);
      const m = new THREE.Mesh(PANEL_GEO[id], mat);
      m.position.set(-p.hinge.x, 0, -p.hinge.z);
      pivot.add(m);
      const back = new THREE.Mesh(PANEL_GEO[id], BACKING);
      back.position.y = -0.045;
      back.visible = false;
      m.add(back);
      backings.push(back);
      piv[id] = pivot;
      mesh[id] = m;
    }
    halves[side] = half;
    pivots[side] = piv;
    panels[side] = mesh;
  }

  // The pilot: a paper cut-out, printed front and back.
  const pilot = new THREE.Group();
  const fig = new THREE.PlaneGeometry(0.78, 0.78);
  const backFace = new THREE.Mesh(fig, new THREE.MeshLambertMaterial({ map: pilotTexture(racer.avatar, true), transparent: true, alphaTest: 0.4, side: THREE.FrontSide }));
  const frontFace = new THREE.Mesh(fig, new THREE.MeshLambertMaterial({ map: pilotTexture(racer.avatar, false), transparent: true, alphaTest: 0.4, side: THREE.FrontSide }));
  frontFace.rotation.y = Math.PI;
  backFace.position.y = frontFace.position.y = 0.36;
  pilot.add(backFace, frontFace);
  body.add(pilot);

  // A chunky staple through the sheet while pinned.
  const staple = new THREE.Group();
  const steel = new THREE.MeshLambertMaterial({ color: '#c9ced8' });
  for (const x of [-0.32, 0.32]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.75, 0.07), steel);
    leg.position.set(x, 0, 0);
    staple.add(leg);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.71, 0.07, 0.07), steel);
  bar.position.y = 0.37;
  staple.add(bar);
  staple.position.set(0, 0.25, 0.55);
  staple.visible = false;
  body.add(staple);

  // The stapler, mounted on the craft while its magazine has shots.
  const stapler = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.9), new THREE.MeshLambertMaterial({ color: '#2a2b3d' }));
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.86), new THREE.MeshLambertMaterial({ color: '#d84a3a' }));
  arm.position.set(0, 0.13, -0.02);
  arm.rotation.x = 0.08;
  stapler.add(base, arm);
  stapler.position.set(0, 0.7, -0.35);
  stapler.visible = false;
  body.add(stapler);

  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(racer.name, racer.color, racer.human ? `P${(racer.slot ?? 0) + 1}` : null), depthTest: false, transparent: true }));
  label.renderOrder = 10;
  label.position.y = 2.2;
  label.scale.set(0.34, 0.085, 1);
  label.material.sizeAttenuation = false;
  root.add(label);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1;

  const trail = new Ribbon(34, '#ffffff');

  return {
    racer,
    root,
    body,
    sheet,
    halves,
    pivots,
    panels,
    backings,
    pilot,
    staple,
    stapler,
    label,
    shadow,
    trail,
    maps,
    trailStyle: look?.trail || null,
    history: [],
    historyAt: 0,
    rips: new Map(),
    tapes: [],
    tapeCount: 0,
    pose: { ...POSES.plane },
    shred: null,
  };
}

/**
 * Put the sheet into a set of hinge angles (degrees, right half). `boatness`
 * runs 0 (plane) to 1 (boat) and carries the pilot's seat and the ride height.
 */
export function poseCraft(craft, angles, boatness) {
  for (const side of [1, -1]) {
    const p = craft.pivots[side];
    p.keel.rotation.z = angles.keel * DEG;
    p.wing.rotation.z = angles.wing * DEG;
    p.tip.rotation.z = angles.tip * DEG;
    p.bow.rotation.x = angles.bow * DEG;
  }
  const a = SEATS.plane;
  const b = SEATS.boat;
  const w = boatness;
  craft.pilot.position.set(a.x + (b.x - a.x) * w, a.y + (b.y - a.y) * w, a.z + (b.z - a.z) * w);
  craft.sheet.position.y = RIDE.plane + (RIDE.boat - RIDE.plane) * w;
  for (const m of craft.maps) {
    const want = w > 0.5 ? m.boat : m.plane;
    if (m.mat.map !== want) m.mat.map = want;
  }
}

/** Keep rip and tape marks in step with the sim; they ride on their panel. */
export function syncDamage(craft, racer) {
  const seen = new Set();
  for (const rip of racer.rips) {
    seen.add(rip.id);
    let mark = craft.rips.get(rip.id);
    if (!mark) {
      const where = panelAt(rip.u, rip.v);
      const panel = craft.panels[where.side][where.id];
      const geo = RIP_GEOS[rip.id % RIP_GEOS.length];
      mark = new THREE.Group();
      const ring = new THREE.Mesh(geo, RIP_EDGE);
      ring.scale.setScalar(1.35);
      const hole = new THREE.Mesh(geo, RIP_INK);
      mark.add(ring, hole);
      mark.position.set(where.x, 0, where.z);
      mark.rotation.y = rip.id * 1.7;
      panel.add(mark);
      craft.rips.set(rip.id, mark);
    }
    mark.scale.setScalar(0.08 + rip.size * 0.55);
  }
  for (const [id, mark] of craft.rips) {
    if (seen.has(id)) continue;
    mark.parent?.remove(mark);
    craft.rips.delete(id);
  }
  // Tape strips stay where the damage was (the sim keeps the last ten).
  if (racer.tapes.length !== craft.tapeCount || (racer.tapes.length && craft.tapes.length && craft.tapes[0].userData.at !== racer.tapes[0].at)) {
    for (const t of craft.tapes) t.parent?.remove(t);
    craft.tapes = racer.tapes.map((tp, i) => {
      const where = panelAt(tp.u, tp.v);
      const m = new THREE.Mesh(TAPE_GEO, TAPE_MAT);
      m.position.set(where.x, 0, where.z);
      m.rotation.y = 0.6 + i * 1.1;
      m.scale.z = Math.max(0.15, tp.len * 1.6);
      m.userData.at = tp.at;
      craft.panels[where.side][where.id].add(m);
      return m;
    });
    craft.tapeCount = racer.tapes.length;
  }
}

export function setCardstock(craft, on) {
  for (const b of craft.backings) b.visible = on;
}

export function disposeCraft(craft) {
  for (const m of craft.maps) {
    m.plane.dispose();
    m.boat.dispose();
  }
  craft.root.traverse((n) => {
    if (n.material && n.material !== RIP_INK && n.material !== RIP_EDGE && n.material !== TAPE_MAT && n.material !== BACKING) {
      if (n.material.map && n.material.map !== shadowMap && n.material.map !== trailMap) n.material.map.dispose();
      n.material.dispose?.();
    }
  });
  craft.trail.geo.dispose();
  craft.trail.mat.dispose();
  craft.shadow.geometry.dispose();
  craft.shadow.material.dispose();
}
