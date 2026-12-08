/**
 * The race world: built from the sampled course (`shared/crease-course.js`).
 *
 * Everything static is merged by colour so a four-way split stays cheap: the
 * cut-paper props, hills, cliffs, pylons and banks are a few dozen draw calls
 * however much is on the bench. Animated pieces (water, the updraft, item
 * boxes, sorting arms) stay separate meshes.
 */
import * as THREE from '/vendor/three.module.js';
import { mergeGeometries } from '/vendor/BufferGeometryUtils.js';
import { WATER_Y } from '/shared/crease-course.js';
import { cloudShape, cuttingMatTexture, woodTexture, paperMap } from '../paper3d.js';

const TAU = Math.PI * 2;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasTex(c, repeat = null) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

/** Collects static geometry per colour, then merges it into one mesh each. */
class Batch {
  constructor() {
    this.byColor = new Map();
  }

  add(geo, color, matrix = null) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (matrix) g.applyMatrix4(matrix);
    if (!this.byColor.has(color)) this.byColor.set(color, []);
    this.byColor.get(color).push(g);
  }

  build(group, { flatShade = false } = {}) {
    for (const [color, list] of this.byColor) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mat = new THREE.MeshLambertMaterial({ color, map: paperMap(0.25), side: THREE.DoubleSide, flatShading: flatShade });
      group.add(new THREE.Mesh(merged, mat));
    }
  }
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const V = new THREE.Vector3();
const S = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
function place(x, y, z, yaw = 0, sx = 1, sy = 1, sz = 1) {
  Q.setFromAxisAngle(UP, yaw);
  return M.clone().compose(V.set(x, y, z), Q, S.set(sx, sy, sz));
}

/**
 * A strip along the course: for s in [s0, s1], from lateral x = left(s) to
 * right(s), at height y(s). `v` runs along the course so textures scroll.
 */
function strip(c, s0, s1, step, left, right, y, vScale = 0.1) {
  const pos = [];
  const uv = [];
  const idx = [];
  let i = 0;
  for (let s = s0; s <= s1 + 1e-6; s += step) {
    const fl = c.frame(s, left(s));
    const fr = c.frame(s, right(s));
    const yy = typeof y === 'function' ? y(s) : y;
    const yl = Array.isArray(yy) ? yy[0] : yy;
    const yr = Array.isArray(yy) ? yy[1] : yy;
    pos.push(fl.x, yl, fl.z, fr.x, yr, fr.z);
    uv.push(0, s * vScale, 1, s * vScale);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    i += 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** A vertical wall along the course at lateral x(s), from y0(s) to y1(s). */
function wall(c, s0, s1, step, x, y0, y1) {
  const pos = [];
  const uv = [];
  const idx = [];
  let i = 0;
  for (let s = s0; s <= s1 + 1e-6; s += step) {
    const f = c.frame(s, x(s));
    pos.push(f.x, y0(s), f.z, f.x, y1(s), f.z);
    uv.push(s * 0.1, 0, s * 0.1, 1);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    i += 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function waterTexture() {
  const c = canvas(256, 256);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, '#3f8fb8');
  grad.addColorStop(0.5, '#5fb2d6');
  grad.addColorStop(1, '#3f8fb8');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255,255,255,0.35)';
  g.lineWidth = 3;
  for (let i = 0; i < 14; i += 1) {
    const y = (i / 14) * 256;
    g.beginPath();
    for (let x = 0; x <= 256; x += 8) g.lineTo(x, y + Math.sin((x / 256) * TAU * 2 + i) * 5);
    g.stroke();
  }
  return canvasTex(c, [1, 1]);
}

function streakTexture(color = 'rgba(255,255,255,0.85)') {
  const c = canvas(64, 256);
  const g = c.getContext('2d');
  g.clearRect(0, 0, 64, 256);
  g.fillStyle = color;
  for (let i = 0; i < 4; i += 1) {
    const y = i * 64 + 8;
    g.beginPath();
    g.moveTo(32, y);
    g.lineTo(54, y + 30);
    g.lineTo(42, y + 30);
    g.lineTo(42, y + 48);
    g.lineTo(22, y + 48);
    g.lineTo(22, y + 30);
    g.lineTo(10, y + 30);
    g.closePath();
    g.fill();
  }
  return canvasTex(c, [1, 1]);
}

function boxFaceTexture() {
  const c = canvas(128, 128);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0, '#ffd45e');
  grad.addColorStop(1, '#f39b3a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(42,43,61,0.5)';
  g.lineWidth = 6;
  g.strokeRect(6, 6, 116, 116);
  g.beginPath();
  g.moveTo(6, 6);
  g.lineTo(122, 122);
  g.moveTo(122, 6);
  g.lineTo(6, 122);
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = '#fffdf6';
  g.font = '800 84px "Baloo 2", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('?', 64, 70);
  return canvasTex(c);
}

function bannerTexture(text, a = '#2a2b3d', b = '#fffdf6') {
  const c = canvas(512, 64);
  const g = c.getContext('2d');
  for (let i = 0; i < 32; i += 1) {
    g.fillStyle = (i + (i > 15 ? 1 : 0)) % 2 ? a : b;
    g.fillRect(i * 16, 0, 16, 32);
    g.fillStyle = i % 2 ? b : a;
    g.fillRect(i * 16, 32, 16, 32);
  }
  if (text) {
    g.fillStyle = '#ff6a3d';
    g.fillRect(150, 6, 212, 52);
    g.fillStyle = '#fffdf6';
    g.font = '800 40px "Baloo 2", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 34);
  }
  return canvasTex(c);
}

/** True when s lies inside the half-open waypoint range [a, b) on the loop. */
function within(c, s, a, b) {
  const L = c.length;
  const w = c.wrap(s);
  const d = (w - a + L) % L;
  return d < (b - a + L) % L;
}

export function buildWorld(c, { quality = 1 } = {}) {
  const group = new THREE.Group();
  const anim = []; // (t) => void
  const L = c.length;
  const random = rng(c.id === 'mailroom' ? 77 : 41);
  const gray = c.graybox;
  const batch = new Batch();
  const facets = new Batch();
  const waterS = c.water ? [c.sOfU(c.water[0]), c.sOfU(c.ramp ? c.ramp[0] : c.water[1])] : null;
  const rampS = c.ramp ? [c.sOfU(c.ramp[0]), c.sOfU(c.ramp[1])] : null;
  const isWater = (s) => waterS && within(c, s, waterS[0], waterS[1]);
  const isRamp = (s) => rampS && within(c, s, rampS[0], rampS[1]);

  // Bounds of the course, for the bench and the backdrop.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let s = 0; s < L; s += 10) {
    const f = c.frame(s);
    minX = Math.min(minX, f.x);
    maxX = Math.max(maxX, f.x);
    minZ = Math.min(minZ, f.z);
    maxZ = Math.max(maxZ, f.z);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const radius = Math.max(maxX - minX, maxZ - minZ) / 2 + 220;

  /* ── the bench ───────────────────────────────────────────────────────── */
  const wood = woodTexture().clone();
  wood.needsUpdate = true;
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
  wood.repeat.set(8, 8);
  const bench = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2.4, radius * 2.4), new THREE.MeshLambertMaterial({ color: gray ? '#9a9a9a' : '#e7cfa8', map: wood }));
  bench.rotation.x = -Math.PI / 2;
  bench.position.set(cx, -0.02, cz);
  group.add(bench);
  if (!gray) {
    const mat = cuttingMatTexture().clone();
    mat.needsUpdate = true;
    const start = c.frame(0);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), new THREE.MeshLambertMaterial({ map: mat }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = 0.12;
    mesh.position.set(start.x + 40, 0.01, start.z - 40);
    group.add(mesh);
  }

  // The studio wall all round, and a soft sky through the skylight.
  const wallC = canvas(1024, 256);
  {
    const g = wallC.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, gray ? '#b8bcc4' : '#cfe6f3');
    grad.addColorStop(0.55, gray ? '#a9adb5' : '#f4e7cf');
    grad.addColorStop(1, gray ? '#8f939b' : '#e3cfa9');
    g.fillStyle = grad;
    g.fillRect(0, 0, 1024, 256);
    // A long shelf of paper reams and jars along the bottom of the wall.
    g.fillStyle = gray ? 'rgba(70,74,80,0.35)' : 'rgba(110,78,48,0.35)';
    g.fillRect(0, 214, 1024, 6);
    for (let x = 0; x < 1024; x += 18 + random() * 40) {
      const h = 10 + random() * 26;
      g.fillStyle = `rgba(${gray ? '90,94,100' : '120,90,60'},${0.12 + random() * 0.12})`;
      g.fillRect(x, 214 - h, 10 + random() * 22, h);
    }
  }
  const backdrop = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 1.15, radius * 1.15, 260, 48, 1, true),
    new THREE.MeshBasicMaterial({ map: canvasTex(wallC, [3, 1]), side: THREE.BackSide, fog: false }),
  );
  backdrop.position.set(cx, 110, cz);
  group.add(backdrop);

  /* ── the course: tracing-paper lane in the air, water, ramp ─────────── */
  const laneMat = new THREE.MeshBasicMaterial({ color: '#fffdf6', transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  const step = 3;
  // Air lane in runs (it stops at the water and the ramp).
  let runStart = null;
  const airRuns = [];
  for (let s = 0; s <= L; s += step) {
    const air = !isWater(s) && !isRamp(s);
    if (air && runStart === null) runStart = s;
    if ((!air || s + step > L) && runStart !== null) {
      airRuns.push([runStart, air ? L : s]);
      runStart = null;
    }
  }
  const laneY = (s) => c.heightAt(s) - 1.05;
  for (const [a, b] of airRuns) {
    const lane = new THREE.Mesh(strip(c, a, b, step, (s) => -c.halfWidthAt(s), (s) => c.halfWidthAt(s), laneY), laneMat);
    group.add(lane);
    // Centre dashes and edge bunting, for speed and for where the edge is.
    for (let s = a; s < b; s += 8) {
      const f = c.frame(s);
      const y = laneY(s) + 0.02;
      batch.add(new THREE.PlaneGeometry(0.35, 3).rotateX(-Math.PI / 2), '#fffdf6', place(f.x, y, f.z, -f.heading));
    }
    for (const side of [-1, 1]) {
      const edge = (s) => side * c.halfWidthAt(s);
      batch.add(wall(c, a, b, step, edge, (s) => laneY(s) + 0.9, (s) => laneY(s) + 1.0), '#2a2b3d');
      for (let s = a; s < b; s += 4.5) {
        const f = c.frame(s, edge(s));
        const tri = new THREE.BufferGeometry();
        tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.9, 0, 0, 0.9, 0, 0, 0, -1.3, 0], 3));
        tri.computeVertexNormals();
        const k = Math.floor(s / 4.5) % 4;
        batch.add(tri, ['#ff6a3d', '#ffc94d', '#63c3e8', '#6fb267'][k], place(f.x, laneY(s) + 0.95, f.z, -f.heading + Math.PI / 2));
      }
    }
  }

  // Water: a blue sheet through the water leg, wider than the lane.
  let water = null;
  if (waterS) {
    const wt = waterTexture();
    wt.repeat.set(1, 1);
    const a = waterS[0] - 30;
    const b = waterS[1] + 30;
    water = new THREE.Mesh(
      strip(c, a, b, step, (s) => -c.halfWidthAt(s) - 26, (s) => c.halfWidthAt(s) + 26, WATER_Y - 0.06, 0.04),
      new THREE.MeshLambertMaterial({ color: gray ? '#7f97a8' : '#ffffff', map: wt, side: THREE.DoubleSide }),
    );
    group.add(water);
    anim.push((t) => { wt.offset.set(Math.sin(t * 0.4) * 0.02, -t * 0.06); });

    // Shoreline: three die-cut layers each side, stepping up and back.
    const layers = gray
      ? [['#a7a7a7', 0.0, 3, 0.75], ['#959595', 3, 8, 1.5], ['#868686', 8, 17, 2.6]]
      : [['#e8cf98', 0.0, 3, 0.75], ['#8fc46e', 3, 8, 1.5], ['#5d9a56', 8, 17, 2.6]];
    const jag = (s, k) => Math.sin(s * 0.21 + k * 1.7) * 0.8 + Math.sin(s * 0.53 + k) * 0.5;
    for (const side of [-1, 1]) {
      layers.forEach(([color, from, to, h], k) => {
        const inner = (s) => side * (c.halfWidthAt(s) + from + (k ? jag(s, k) * 0.6 : 0));
        const outer = (s) => side * (c.halfWidthAt(s) + to + jag(s, k + 3));
        const lo = side < 0 ? outer : inner;
        const hi = side < 0 ? inner : outer;
        batch.add(strip(c, a + 10, b - 10, step, lo, hi, h), color);
        // The cut face, a shade darker, down to the water.
        batch.add(wall(c, a + 10, b - 10, step, inner, () => WATER_Y - 0.1, () => h), k === 0 ? '#c9ad74' : k === 1 ? '#6f9e53' : '#477a41');
      });
      // Reeds and little pop-up trees on the banks.
      for (let s = a + 14; s < b - 14; s += 9 + random() * 8) {
        const x = side * (c.halfWidthAt(s) + 10 + random() * 6);
        const f = c.frame(s, x);
        const hgt = 3 + random() * 3;
        batch.add(new THREE.ConeGeometry(1.2, hgt, 6), gray ? '#7d7d7d' : '#3f8a4c', place(f.x, 2.6 + hgt / 2, f.z, random() * TAU));
      }
    }
  }

  // The folded ramp: corrugated card from the water up to the lip.
  if (rampS) {
    const rampY = (s) => c.heightAt(s) - 0.15;
    const ramp = strip(c, rampS[0], rampS[1], 1.5, (s) => -c.halfWidthAt(s) - 0.5, (s) => c.halfWidthAt(s) + 0.5, rampY, 0.3);
    const rc = canvas(64, 64);
    const g = rc.getContext('2d');
    g.fillStyle = '#d2a368';
    g.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 8; i += 1) {
      g.fillStyle = i % 2 ? 'rgba(120,80,40,0.28)' : 'rgba(255,240,210,0.25)';
      g.fillRect(0, i * 8, 64, 8);
    }
    const rampMesh = new THREE.Mesh(ramp, new THREE.MeshLambertMaterial({ map: canvasTex(rc, [1, 1]), side: THREE.DoubleSide }));
    group.add(rampMesh);
    for (const side of [-1, 1]) {
      batch.add(wall(c, rampS[0], rampS[1], 1.5, (s) => side * (c.halfWidthAt(s) + 0.5), () => 0, (s) => rampY(s) + 0.8), '#b8864e');
    }
    // Chevrons up the ramp.
    for (let s = rampS[0] + 4; s < rampS[1] - 2; s += 7) {
      const f = c.frame(s);
      const tri = new THREE.BufferGeometry();
      tri.setAttribute('position', new THREE.Float32BufferAttribute([-2.4, 0, 1.2, 2.4, 0, 1.2, 0, 0, -1.4], 3));
      tri.computeVertexNormals();
      batch.add(tri, '#fffdf6', place(f.x, rampY(s) + 0.05, f.z, -f.heading));
    }
  }

  /* ── splits: cliffs / envelope stacks / islands, updraft and current ── */
  const updrafts = [];
  for (const sp of c.splits) {
    const a = sp.s0;
    const b = sp.s0 + sp.span;
    const wet = isWater(a + sp.span / 2);
    const top = (s) => (wet ? WATER_Y + 2.6 : c.heightAt(s) + (sp.id === 'slot' ? 10 : 9));
    const lo = (s) => (c.dividerAt(s)?.lo ?? 0);
    const hi = (s) => (c.dividerAt(s)?.hi ?? 0);
    const has = (s) => c.dividerAt(s) !== null;
    let segStart = null;
    for (let s = a; s <= b; s += 2) {
      if (has(s) && segStart === null) segStart = s;
      if ((!has(s) || s + 2 > b) && segStart !== null) {
        const e = has(s) ? s : s - 2;
        if (e - segStart > 2) {
          const base = () => (wet ? WATER_Y - 0.1 : 0);
          const colA = gray ? '#a5a5a5' : sp.id === 'cliffs' ? '#c98b5a' : sp.id === 'slot' ? '#f1ead8' : '#8fc46e';
          const colB = gray ? '#8d8d8d' : sp.id === 'cliffs' ? '#a86d45' : sp.id === 'slot' ? '#d9cfb6' : '#6f9e53';
          // Folded faces: alternate light and dark every few metres, like an accordion fold.
          for (let s = segStart; s < e; s += 6) {
            const s2 = Math.min(e, s + 6);
            const col = Math.floor(s / 6) % 2 ? colA : colB;
            facets.add(wall(c, s, s2, 2, lo, base, top), col);
            facets.add(wall(c, s, s2, 2, hi, base, top), Math.floor(s / 6) % 2 ? colB : colA);
          }
          facets.add(strip(c, segStart, e, 2, lo, hi, top), gray ? '#b5b5b5' : sp.id === 'cliffs' ? '#93d36b' : sp.id === 'slot' ? '#fffdf6' : '#93d36b');
          if (sp.id === 'slot' && !gray) {
            // The envelope stack: pale bands on the faces.
            for (let s = segStart; s < e; s += 3) {
              const f = c.frame(s, lo(s));
              batch.add(new THREE.BoxGeometry(0.2, 0.25, 3), '#e3a35a', place(f.x, c.heightAt(s) + 4, f.z, -f.heading));
            }
          }
        }
        segStart = null;
      }
    }
    // The fast side's visible feature.
    const side = sp.side;
    const gapMid = (s) => {
      const d = c.dividerAt(s);
      const half = c.halfWidthAt(s);
      if (!d) return side * (half - 3);
      return side > 0 ? (d.hi + half) / 2 : (d.lo - half) / 2;
    };
    if (sp.inside.zone === 'updraft') {
      const tex = streakTexture('rgba(255,255,255,0.75)');
      tex.repeat.set(1, 3);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, color: '#bfe8ff' });
      for (let s = a + sp.taper; s < b - sp.taper; s += 18) {
        const f = c.frame(s, gapMid(s));
        const col = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 30, 12, 1, true), mat);
        col.position.set(f.x, c.heightAt(s) - 4, f.z);
        group.add(col);
      }
      anim.push((t) => { tex.offset.y = -t * 0.9; });
      updrafts.push(sp);
    } else if (sp.inside.zone === 'current') {
      const tex = streakTexture('rgba(255,255,255,0.7)');
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
      const geo = strip(c, a + sp.taper, b - sp.taper, 2, (s) => gapMid(s) - 1.6, (s) => gapMid(s) + 1.6, WATER_Y + 0.03, 0.08);
      group.add(new THREE.Mesh(geo, mat));
      anim.push((t) => { tex.offset.y = -t * 1.6; });
      // Buoys line the outside route.
      for (let s = a + 6; s < b - 6; s += 11) {
        const d = c.dividerAt(s);
        if (!d) continue;
        const half = c.halfWidthAt(s);
        for (const x of side > 0 ? [-half + 1.2, d.lo - 1] : [half - 1.2, d.hi + 1]) {
          const f = c.frame(s, x);
          batch.add(new THREE.CylinderGeometry(0.55, 0.7, 1.4, 10), Math.floor(s / 11) % 2 ? '#e4572e' : '#fffdf6', place(f.x, WATER_Y + 0.5, f.z));
        }
      }
    } else if (sp.inside.zone === 'slot' && gray) {
      // The mailbox slot: a frame the fast route flies through.
      for (const s of [a + sp.taper + 4, b - sp.taper - 4]) {
        const f = c.frame(s, gapMid(s));
        batch.add(new THREE.BoxGeometry(7, 0.8, 0.8), '#c8c8c8', place(f.x, c.heightAt(s) + 3, f.z, -f.heading));
        batch.add(new THREE.BoxGeometry(7, 0.8, 0.8), '#c8c8c8', place(f.x, c.heightAt(s) - 2.4, f.z, -f.heading));
      }
    }
  }

  /* ── gates: paper pylons from the bench, a banner across the top ───── */
  const bannerMat = new THREE.MeshLambertMaterial({ map: bannerTexture(''), side: THREE.DoubleSide });
  const finishMat = new THREE.MeshLambertMaterial({ map: bannerTexture('FINISH'), side: THREE.DoubleSide });
  for (const gs of c.gates) {
    const s = gs % L;
    const f = c.frame(s);
    const wet = isWater(s) || isRamp(s);
    const y = wet ? c.heightAt(s) + 6 : c.heightAt(s) + 4.5;
    const base = wet ? WATER_Y : 0;
    const half = c.halfWidthAt(s) + 1.4;
    for (const side of [-1, 1]) {
      const p = c.frame(s, side * half);
      const hgt = y - base + 1.2;
      batch.add(new THREE.CylinderGeometry(0.45, 0.8, hgt, 3), s === 0 || gs === L ? '#2a2b3d' : '#ff6a3d', place(p.x, base + hgt / 2, p.z, -f.heading));
    }
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, 1.6), gs === L ? finishMat : bannerMat);
    banner.position.set(f.x, y, f.z);
    banner.rotation.y = -f.heading;
    group.add(banner);
  }

  /* ── scenery by course ───────────────────────────────────────────────── */
  const along = (from, to, every, fn) => {
    const a = c.sOfU(from);
    const span = (c.sOfU(to) - a + L) % L;
    for (let d = 0; d < span; d += every) fn(a + d);
  };
  if (c.scenery === 'studio') {
    // Hanging paper clouds on strings, both sides of the lane and above it.
    const cloudMatA = new THREE.MeshLambertMaterial({ color: '#fffdf6', map: paperMap(0.4), side: THREE.DoubleSide });
    const cloudMatB = new THREE.MeshLambertMaterial({ color: '#e9eef6', map: paperMap(0.4), side: THREE.DoubleSide });
    const cloudGeo = new THREE.ExtrudeGeometry(cloudShape(2.2), { depth: 0.4, bevelEnabled: false, curveSegments: 8 });
    const cloudGroup = new THREE.Group();
    along(1.6, 5.2, 13, (s) => {
      for (const side of [-1, 1]) {
        if (random() < 0.25) continue;
        const half = c.halfWidthAt(s);
        const x = side * (half + 3 + random() * 9);
        const f = c.frame(s, x);
        const y = c.heightAt(s) - 2 + random() * 9;
        const cloud = new THREE.Mesh(cloudGeo, random() < 0.5 ? cloudMatA : cloudMatB);
        const sc = 0.8 + random() * 0.9;
        cloud.scale.set(sc, sc, 1);
        cloud.position.set(f.x, y, f.z);
        cloud.rotation.y = -f.heading + Math.PI / 2 + (random() - 0.5) * 0.6;
        cloud.userData.sway = random() * TAU;
        cloudGroup.add(cloud);
        batch.add(new THREE.CylinderGeometry(0.03, 0.03, 80, 3), '#8d8577', place(f.x, y + 40 + 1.5 * sc, f.z));
      }
      if (random() < 0.5) {
        const f = c.frame(s, (random() - 0.5) * 8);
        const cloud = new THREE.Mesh(cloudGeo, cloudMatA);
        cloud.position.set(f.x, c.heightAt(s) + 8 + random() * 4, f.z);
        cloud.rotation.y = -f.heading + Math.PI / 2;
        cloud.userData.sway = random() * TAU;
        cloudGroup.add(cloud);
        batch.add(new THREE.CylinderGeometry(0.03, 0.03, 80, 3), '#8d8577', place(f.x, cloud.position.y + 42, f.z));
      }
    });
    group.add(cloudGroup);
    anim.push((t) => {
      for (const cl of cloudGroup.children) cl.rotation.z = Math.sin(t * 0.6 + cl.userData.sway) * 0.05;
    });

    // The pop-up landscape: folded hills, trees and cottages on the bench.
    along(5, 11, 7, (s) => {
      for (const side of [-1, 1]) {
        const half = c.halfWidthAt(s);
        const x = side * (half + 8 + random() * 26);
        const f = c.frame(s, x);
        const hgt = 5 + random() * 12;
        const r = 4 + random() * 7;
        facets.add(new THREE.ConeGeometry(r, hgt, 4 + Math.floor(random() * 3)), ['#93d36b', '#7cbf5e', '#a8db7c', '#6fae55'][Math.floor(random() * 4)], place(f.x, hgt / 2, f.z, random() * TAU));
        if (random() < 0.6) {
          const t = c.frame(s + random() * 5, side * (half + 4 + random() * 30));
          const th = 2 + random() * 2.5;
          batch.add(new THREE.CylinderGeometry(0.2, 0.25, th * 0.5, 5), '#a9744f', place(t.x, th * 0.25, t.z));
          facets.add(new THREE.ConeGeometry(th * 0.45, th, 6), '#3f8a4c', place(t.x, th * 0.85, t.z));
        }
        if (random() < 0.12) {
          const h = c.frame(s, side * (half + 14 + random() * 18));
          batch.add(new THREE.BoxGeometry(4, 3, 3.4), '#fff4e0', place(h.x, 1.5, h.z, random() * TAU));
          facets.add(new THREE.ConeGeometry(3.1, 2.4, 4), '#e76f51', place(h.x, 4.2, h.z, Math.PI / 4));
        }
      }
    });

    // The craft studio: giant pencils, a ruler, paper reams, a lamp.
    along(18.3, 21, 12, (s) => {
      for (const side of [-1, 1]) {
        if (random() < 0.35) continue;
        const half = c.halfWidthAt(s);
        const f = c.frame(s, side * (half + 6 + random() * 18));
        const kind = random();
        if (kind < 0.4) {
          const h = 14 + random() * 14;
          batch.add(new THREE.CylinderGeometry(0.9, 0.9, h, 6), ['#f2b134', '#2f7fd8', '#e4572e', '#3aa676'][Math.floor(random() * 4)], place(f.x, h / 2, f.z));
          batch.add(new THREE.ConeGeometry(0.9, 2.2, 6), '#e9c79a', place(f.x, h + 1.1, f.z));
          batch.add(new THREE.ConeGeometry(0.3, 0.8, 6), '#2a2b3d', place(f.x, h + 2.0, f.z));
        } else if (kind < 0.75) {
          const n = 3 + Math.floor(random() * 5);
          for (let i = 0; i < n; i += 1) batch.add(new THREE.BoxGeometry(8, 1.1, 11), i % 2 ? '#fffdf6' : '#f4ecd8', place(f.x + (random() - 0.5), 0.55 + i * 1.1, f.z + (random() - 0.5), random() * 0.2));
        } else {
          batch.add(new THREE.BoxGeometry(2.4, 0.4, 30), '#f2d36b', place(f.x, 0.2, f.z, random() * TAU));
        }
      }
    });
    // A desk lamp standing off to the side of the start straight.
    {
      const p = c.frame(60, -c.halfWidthAt(60) - 42);
      batch.add(new THREE.CylinderGeometry(4, 4.6, 1, 16), '#2a2b3d', place(p.x, 0.5, p.z));
      batch.add(new THREE.CylinderGeometry(0.6, 0.6, 30, 8), '#ff6a3d', place(p.x, 15.5, p.z));
      batch.add(new THREE.ConeGeometry(5, 6, 16, 1, true), '#ff6a3d', place(p.x, 31, p.z));
    }
  } else {
    // Mailroom graybox: stacks of parcels and pigeonholes by the lane.
    along(0, c.def.points.length - 0.05, 11, (s) => {
      for (const side of [-1, 1]) {
        if (random() < 0.4) continue;
        const half = c.halfWidthAt(s);
        const f = c.frame(s, side * (half + 6 + random() * 16));
        const n = 1 + Math.floor(random() * 4);
        for (let i = 0; i < n; i += 1) {
          const w = 4 + random() * 5;
          batch.add(new THREE.BoxGeometry(w, w * 0.6, w), i % 2 ? '#b9b9b9' : '#a1a1a1', place(f.x, w * 0.3 + i * w * 0.6, f.z, random()));
        }
      }
    });
  }

  batch.build(group);
  facets.build(group, { flatShade: true });

  /* ── item boxes and tape strips ──────────────────────────────────────── */
  const boxMat = new THREE.MeshLambertMaterial({ map: boxFaceTexture() });
  const boxGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5);
  const boxes = new Map();
  for (const bx of c.boxes) {
    const f = c.frame(bx.s, bx.x);
    const y = bx.water ? WATER_Y + 1.1 : c.heightAt(bx.s) + 0.2;
    const m = new THREE.Mesh(boxGeo, boxMat);
    m.position.set(f.x, y, f.z);
    m.userData.y = y;
    group.add(m);
    boxes.set(bx.id, m);
  }
  const tapes = new Map();
  const tapeMat = new THREE.MeshLambertMaterial({ color: '#f1df95' });
  const tapeGeo = new THREE.TorusGeometry(0.7, 0.32, 8, 16);
  for (const tp of c.tapes) {
    const f = c.frame(tp.s, tp.x);
    const y = isWater(tp.s) ? WATER_Y + 1 : c.heightAt(tp.s) + 0.2;
    const m = new THREE.Mesh(tapeGeo, tapeMat);
    m.position.set(f.x, y, f.z);
    m.userData.y = y;
    group.add(m);
    tapes.set(tp.id, m);
  }

  /* ── movers: sorting arms and parcel trays ───────────────────────────── */
  const movers = new Map();
  for (const m of c.movers) {
    const geo = m.kind === 'arm' ? new THREE.BoxGeometry(m.wide, 1.2, m.len) : new THREE.BoxGeometry(m.wide, 0.8, m.len);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: m.kind === 'arm' ? '#d0d0d0' : '#bdbdbd' }));
    group.add(mesh);
    movers.set(m.id, mesh);
    if (m.kind === 'arm') {
      // The arm's post on the bench.
      const f = c.frame(m.s, c.halfWidthAt(m.s) + 3);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, c.heightAt(m.s) + 2, 8), mesh.material);
      post.position.set(f.x, (c.heightAt(m.s) + 2) / 2, f.z);
      group.add(post);
    }
  }

  return {
    group,
    boxes,
    tapes,
    movers,
    water,
    update(t, race) {
      for (const fn of anim) fn(t);
      for (const [id, m] of boxes) {
        const taken = race.boxTaken.get(id);
        m.visible = taken === undefined || race.t - taken > 2.5;
        m.rotation.y = t * 1.4 + id;
        m.rotation.x = 0.35;
        m.position.y = m.userData.y + Math.sin(t * 2 + id) * 0.25;
      }
      for (const [id, m] of tapes) {
        const taken = race.tapeTaken.get(id);
        m.visible = taken === undefined || race.t - taken > 6;
        m.rotation.y = t * 2 + id;
      }
      for (const m of c.movers) {
        const mesh = movers.get(m.id);
        const x = race.moverX(m);
        const f = c.frame(m.s, x);
        const y = isWater(m.s) ? WATER_Y + 0.5 : c.heightAt(m.s) + 0.3;
        mesh.position.set(f.x, y, f.z);
        mesh.rotation.y = -f.heading;
      }
    },
  };
}
