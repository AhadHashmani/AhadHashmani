/**
 * Paper League Golf — the office, drawn.
 *
 * Builds Three meshes from the course primitives. A colliding primitive is
 * drawn from the exact same numbers the physics uses; props are decoration.
 *
 * The look is a simple animated-sitcom one: cel-shaded matte paper (toon
 * materials over a three-step gradient), flat graphic colour blocks, soft
 * procedural textures that stay behind the ball, and thin dark ink outlines
 * on furniture, props and landmarks (never on floors or walls). All static
 * outlines of a hole are merged into ONE LineSegments draw call; only
 * furniture that fades out of the camera's way carries its own outline,
 * which hides with it.
 *
 * Heightfields are drawn with the physics' own triangulation, cups are real
 * recessed holes cut into the floor, and `buildFire` draws the cosmetic
 * flames of the "Everything Is Fine" perk.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { buildOfficeProp, drawPaperLeagueMark } from './art-office.js';
import { artist, studio } from './studio.js';
import { buildFire } from './art-fire.js';
import { fanBearing, heightAt } from '/AhadHashmani/shared/golf-physics.js';

/* ── procedural textures ─────────────────────────────────────────────────── */

let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function canvas(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')];
}

function texFrom(c, { repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// Textures are deliberately quiet: colour blocks with a little hand-made grain.
const PAINTERS = {
  grain(ctx, s, base, fleck = '70,60,46', n = 1400, a = 0.05) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < n; i += 1) {
      ctx.fillStyle = `rgba(${fleck},${rnd() * a})`;
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  },
  carpet(ctx, s, base, dark) {
    PAINTERS.grain(ctx, s, base, dark, 5000, 0.09);
    ctx.globalAlpha = 0.05;
    for (let y = 0; y < s; y += 8) { ctx.fillStyle = y % 16 ? '#000' : '#fff'; ctx.fillRect(0, y, s, 2); }
    ctx.globalAlpha = 1;
  },
  check(ctx, s, a, b) {
    const n = 2; const w = s / n;
    for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) { ctx.fillStyle = (i + j) % 2 ? a : b; ctx.fillRect(i * w, j * w, w, w); }
    ctx.strokeStyle = 'rgba(0,0,0,0.07)'; ctx.lineWidth = 2;
    for (let i = 0; i <= n; i += 1) { ctx.beginPath(); ctx.moveTo(i * w, 0); ctx.lineTo(i * w, s); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, i * w); ctx.lineTo(s, i * w); ctx.stroke(); }
  },
  wood(ctx, s, base, line) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 18; i += 1) {
      ctx.strokeStyle = `rgba(${line},${0.06 + rnd() * 0.1})`;
      ctx.lineWidth = 2 + rnd() * 3;
      ctx.beginPath();
      const y = rnd() * s;
      ctx.moveTo(0, y);
      for (let x = 0; x <= s; x += 32) ctx.lineTo(x, y + Math.sin(x * 0.02 + i) * 4);
      ctx.stroke();
    }
  },
  ruled(ctx, s, base) {
    PAINTERS.grain(ctx, s, base, '60,60,80', 1200, 0.05);
    ctx.strokeStyle = 'rgba(70,110,200,0.55)'; ctx.lineWidth = 3;
    for (let y = 18; y < s; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(220,70,60,0.6)'; ctx.beginPath(); ctx.moveTo(52, 0); ctx.lineTo(52, s); ctx.stroke();
  },
  grid(ctx, s, base) {
    PAINTERS.grain(ctx, s, base, '60,80,60', 1200, 0.05);
    ctx.strokeStyle = 'rgba(40,150,100,0.5)'; ctx.lineWidth = 2;
    for (let i = 0; i < s; i += 24) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(s, i); ctx.stroke();
    }
  },
  stripes(ctx, s, base, line, n = 12) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = line;
    for (let i = 0; i < n; i += 1) ctx.fillRect(0, (i + 0.5) * (s / n), s, s / n * 0.12);
  },
  shred(ctx, s) {
    ctx.fillStyle = '#e8e2d4'; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 600; i += 1) {
      ctx.strokeStyle = ['#fffdf6', '#d9d2c2', '#cfe0f0', '#f5e7b8'][i % 4];
      ctx.lineWidth = 3;
      ctx.beginPath();
      const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI;
      ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * 18, y + Math.sin(a) * 18); ctx.stroke();
    }
  },
  envelope(ctx, s) {
    ctx.fillStyle = '#fbf6ea'; ctx.fillRect(0, 0, s, s);
    // airmail edge stripes, one per sheet in the stack
    for (let y = 0; y < s; y += 32) {
      for (let x = 0; x < s; x += 24) { ctx.fillStyle = (x / 24) % 2 ? '#d8443a' : '#3a6fd8'; ctx.fillRect(x, y + 26, 16, 4); }
    }
  },
  pigeon(ctx, s) {
    ctx.fillStyle = '#c9b48f'; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#8a7656';
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) ctx.fillRect(x * 64 + 6, y * 64 + 6, 52, 52);
    ctx.fillStyle = '#fffdf6';
    for (let i = 0; i < 9; i += 1) ctx.fillRect(((i * 5) % 4) * 64 + 14, ((i * 3) % 4) * 64 + 30, 36, 24);
  },
  dots(ctx, s, base, dot, step = 32) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = dot;
    for (let y = step / 2; y < s; y += step) for (let x = step / 2; x < s; x += step) { ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill(); }
  },
  blueprint(ctx, s) {
    ctx.fillStyle = '#2f5fae'; ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
    for (let i = 0; i < s; i += 16) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, s); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(s, i); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
    ctx.strokeRect(40, 40, 120, 80); ctx.beginPath(); ctx.moveTo(40, 160); ctx.lineTo(200, 160); ctx.lineTo(200, 220); ctx.stroke();
    ctx.beginPath(); ctx.arc(190, 80, 28, 0, Math.PI * 1.5); ctx.stroke();
  },
  receipt(ctx, s) {
    ctx.fillStyle = '#fffdf3'; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(42,43,61,0.28)';
    for (let y = 12; y < s; y += 22) { const w = 60 + rnd() * 120; ctx.fillRect(20, y, w, 5); ctx.fillRect(s - 70, y, 44, 5); }
  },
};

export function patternTexture(kind, base) {
  seed = 99;
  const [c, ctx] = canvas(256);
  if (kind === 'ruled') PAINTERS.ruled(ctx, 256, base);
  else PAINTERS.grid(ctx, 256, base);
  return texFrom(c);
}

/** name → { color, paint, tile (units per repeat), emissive, transparent, opacity } */
const MAT_DEFS = {
  mintPage: { paint: ['grain', '#72d5aa', '30,95,80', 1100, 0.07], tile: 4 },
  eraser: { color: 0xff786a },
  carpetBlue: { paint: ['carpet', '#5d73a0', '20,26,40'], tile: 6 },
  carpetGrey: { paint: ['carpet', '#868a94', '30,30,36'], tile: 6 },
  carpetWarm: { paint: ['carpet', '#a78a72', '50,36,26'], tile: 6 },
  carpetDark: { paint: ['carpet', '#56495a', '20,14,22'], tile: 6 },
  carpetMail: { paint: ['carpet', '#6d8a83', '20,36,30'], tile: 6 },
  carpetExec: { paint: ['carpet', '#7b6a8e', '30,20,40'], tile: 6 },
  wallWarm: { paint: ['grain', '#f1e5d0', '90,74,52'], tile: 30 },
  wallCool: { paint: ['grain', '#e1e8eb', '60,70,80'], tile: 30 },
  wallMint: { paint: ['grain', '#d6ecdf', '50,80,60'], tile: 30 },
  wallBoard: { paint: ['stripes', '#d3c6b4', 'rgba(90,70,50,0.08)', 16], tile: 26 },
  wallExec: { paint: ['stripes', '#335047', 'rgba(255,240,210,0.07)', 10], tile: 20 },
  wallCubicle: { paint: ['grain', '#c9d3de', '40,50,60', 4000, 0.08], tile: 8 },
  wallStair: { paint: ['grain', '#e6e1d4', '80,70,50'], tile: 30 },
  woodLight: { paint: ['wood', '#d2a46c', '90,55,25'], tile: 12 },
  wood: { paint: ['wood', '#c08d58', '80,48,20'], tile: 12 },
  woodDark: { paint: ['wood', '#77492c', '30,15,5'], tile: 12 },
  hardwood: { paint: ['wood', '#b17f50', '60,35,15'], tile: 8 },
  laminate: { paint: ['wood', '#e3d2b0', '120,90,50'], tile: 10 },
  metal: { color: 0x9aa4ae },
  chrome: { color: 0xdfe6ea },
  fanBase: { color: 0x273b62 },
  brass: { color: 0xd4a94e },
  steelWall: { color: 0xb8c0c6 },
  steelDoor: { color: 0xcdd4d8 },
  doorFrame: { color: 0x5c6670 },
  cabinWall: { paint: ['stripes', '#dbe1e4', 'rgba(140,120,90,0.14)', 6], tile: 8 },
  cabinFloor: { paint: ['check', '#a8a294', '#948e80'], tile: 3 },
  sticky: { color: 0xffe066, paint: ['grain', '#ffe066', '120,90,0', 600, 0.05], tile: 3 },
  manila: { paint: ['grain', '#ebcd8e', '110,80,30', 1000, 0.06], tile: 4 },
  felt: { paint: ['grain', '#728b9a', '20,30,40', 4000, 0.1], tile: 4 },
  fabric: { paint: ['grain', '#62727f', '20,30,40', 4000, 0.1], tile: 3 },
  fabricBlue: { paint: ['grain', '#4265a0', '10,20,40', 4000, 0.1], tile: 3 },
  leather: { color: 0x4a332a },
  plastic: { color: 0xf3f1ec },
  rubber: { color: 0x34373f },
  cable: { color: 0x26292f },
  cableBlue: { color: 0x2f62b7 },
  cableRed: { color: 0xd8443a },
  napkin: { paint: ['grain', '#fbf7ee', '120,110,90', 1600, 0.04], tile: 4 },
  foldedPaper: { paint: ['grain', '#fffdf6', '100,90,70', 1000, 0.04], tile: 3 },
  paperWhite: { paint: ['grain', '#fffdf6', '100,90,70', 1000, 0.04], tile: 3 },
  paperBank: { paint: ['stripes', '#fbfaf3', 'rgba(70,110,200,0.12)', 10], tile: 4 },
  ream: { paint: ['stripes', '#fbfaf5', 'rgba(60,60,60,0.1)', 24], tile: 2 },
  mugRed: { color: 0xd04a3b },
  mugBlue: { color: 0x3a6fd8 },
  ceramic: { color: 0xfaf3e6 },
  cork: { paint: ['grain', '#c49360', '60,30,10', 3000, 0.16], tile: 2 },
  counter: { color: 0xeae4d8 },
  fridge: { color: 0xf1f3f4 },
  tileCheck: { paint: ['check', '#f1ebde', '#cddccf'], tile: 4 },
  tileBlue: { paint: ['check', '#e7f0f4', '#cfe2ea'], tile: 4 },
  shred: { paint: ['shred'], tile: 3 },
  copier: { color: 0xe8e6e1 },
  cardboard: { paint: ['grain', '#c09663', '80,50,20', 2000, 0.08], tile: 4 },
  drawer: { paint: ['stripes', '#dccca6', 'rgba(80,60,30,0.1)', 10], tile: 6 },
  drawerValley: { paint: ['stripes', '#e7d7ae', 'rgba(80,60,30,0.12)', 8], tile: 6 },
  cabinet: { paint: ['stripes', '#9fabb5', 'rgba(255,255,255,0.12)', 5], tile: 13 },
  folderBlue: { color: 0x4f7fc9 },
  folderRed: { color: 0xd25b4a },
  folderGreen: { color: 0x5e9f6b },
  stapler: { color: 0x2d2f36 },
  pen: { color: 0x2f5fbf },
  rug: { paint: ['carpet', '#963f3f', '40,10,10'], tile: 5 },
  rugCrease: { paint: ['dots', '#8d7aa3', 'rgba(255,255,255,0.25)', 32], tile: 4 },
  blotter: { paint: ['grain', '#336350', '10,30,20', 3000, 0.08], tile: 6 },
  inbox: { color: 0x2b2d33 },
  ink: { color: 0x2a2b3d },
  black: { color: 0x1b1d24 },
  screen: { color: 0x1f2a40, emissive: 0x2a4a7a, emissiveIntensity: 0.55 },
  plant: { color: 0x58944f },
  pot: { color: 0xd0804f },
  coffee: { color: 0x3b2314 },
  spill: { color: 0x4a2a14, decal: true },
  toner: { color: 0x22232a, decal: true },
  water: { color: 0x8fd0ef, decal: true },
  yellow: { color: 0xffd23f },
  glass: { color: 0xbfe3ef, transparent: true, opacity: 0.4 },
  light: { color: 0xfff6e0, emissive: 0xfff2d0, emissiveIntensity: 1 },
  pigeonhole: { paint: ['pigeon'], tile: 4.5 },
  envelope: { paint: ['envelope'], tile: 3 },
  cart: { color: 0x3f6f9f },
  stand: { color: 0x3b3e47 },
  shelfUnit: { paint: ['wood', '#a8b4bd', '60,70,80'], tile: 10 },
  concrete: { paint: ['grain', '#c9c5bb', '60,55,45', 3000, 0.08], tile: 6 },
  door: { paint: ['wood', '#c9925a', '90,55,25'], tile: 9 },
  railYellow: { color: 0xf2b533 },
  trayPlastic: { paint: ['grain', '#a7d0c4', '20,60,50', 1500, 0.06], tile: 5 },
  receipt: { paint: ['receipt'], tile: 6 },
  calc: { color: 0x3e4250 },
  binder: { color: 0x2f9d6a },
  blueprint: { paint: ['blueprint'], tile: 4 },
  blueprintRoll: { color: 0x2f5fae },
  roofDeck: { paint: ['grain', '#a9b2b6', '40,50,55', 4000, 0.09], tile: 8 },
  gravel: { paint: ['grain', '#8d8a83', '30,30,30', 9000, 0.25], tile: 3 },
  roofGreen: { paint: ['carpet', '#6fae6a', '20,50,20'], tile: 5 },
  parapet: { color: 0xd8d2c4 },
  hvac: { color: 0xc5ccd1 },
  timeClock: { color: 0x2f4a6a },
  laptop: { color: 0xb9c1c9 },
};

/** The three-step toon ramp every material shares. */
function toonRamp() {
  const t = new THREE.DataTexture(new Uint8Array([96, 168, 222, 255]), 4, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

export class ArtKit {
  constructor() {
    this.mats = new Map();
    this.textures = [];
    this.geoCache = new Map();
    this.ramp = toonRamp();
    // The shared ink: one line material for every outline on the course.
    this.ink = new THREE.LineBasicMaterial({ color: 0x23242f, transparent: true, opacity: 0.82 });
    this.mats.set('__ink', this.ink);
  }

  /** A cel-shaded material on the shared toon ramp (optionally with a map). */
  toon(opts = {}) {
    return new THREE.MeshToonMaterial({ gradientMap: this.ramp, ...opts });
  }

  mat(name) {
    if (this.mats.has(name)) return this.mats.get(name);
    const d = MAT_DEFS[name] || { color: 0xff00ff };
    let map = null;
    if (d.paint) {
      seed = 7 + name.length * 13;
      const [c, ctx] = canvas(256);
      const [fn, ...args] = d.paint;
      PAINTERS[fn](ctx, 256, ...args);
      map = texFrom(c);
      this.textures.push(map);
    }
    const m = this.toon({
      color: map ? 0xffffff : (d.color ?? 0xffffff),
      map,
      emissive: d.emissive ?? 0x000000,
      emissiveIntensity: d.emissiveIntensity ?? 1,
      transparent: Boolean(d.transparent),
      opacity: d.opacity ?? 1,
    });
    m.userData.tile = d.tile || 4;
    // Floor decals (puddles) win the depth fight against the floor and their own perimeter rings.
    if (d.decal) { m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -6; }
    this.mats.set(name, m);
    return m;
  }

  /** A per-mesh clone that can fade without fading its siblings. */
  fadeMat(name) {
    const m = this.mat(name).clone();
    m.transparent = true;
    m.userData.tile = this.mat(name).userData.tile;
    m.userData.fadeClone = true;
    return m;
  }

  /** A shared geometry by key (built once per kit). */
  geo(key, make) {
    let g = this.geoCache.get(key);
    if (!g) { g = make(); this.geoCache.set(key, g); }
    return g;
  }

  dispose() {
    for (const m of this.mats.values()) m.dispose();
    for (const t of this.textures) t.dispose();
    for (const g of this.geoCache.values()) g.dispose();
    this.ramp.dispose();
    this.mats.clear();
    this.textures = [];
    this.geoCache.clear();
  }
}

/** Box geometry whose UVs are in world units / tile, so textures never stretch. */
function worldBox(w, h, d, tile) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f += 1) {
    for (let k = 0; k < 4; k += 1) {
      const i = f * 4 + k;
      uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
    }
  }
  uv.needsUpdate = true;
  return g;
}

/** Concatenate non-indexed copies of geometries (position, normal, uv). */
function mergeGeometries(list) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const total = parts.reduce((a, g) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += n;
  }
  for (const g of parts) g.dispose();
  for (const g of list) g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** A world-UV box whose top face has round holes cut in it (cups recessed into a floor). */
function boxWithHoles(w, h, d, tile, holes) {
  const body = worldBox(w, h, d, tile);
  const top = body.groups[2];
  const idx = body.index.array;
  const keep = [];
  for (let i = 0; i < idx.length; i += 1) if (i < top.start || i >= top.start + top.count) keep.push(idx[i]);
  body.setIndex(keep);
  body.clearGroups();
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, -d / 2); shape.lineTo(w / 2, -d / 2); shape.lineTo(w / 2, d / 2); shape.lineTo(-w / 2, d / 2); shape.closePath();
  for (const k of holes) {
    const p = new THREE.Path();
    p.absarc(k.x, -k.z, k.r, 0, Math.PI * 2, true);
    shape.holes.push(p);
  }
  const cap = new THREE.ShapeGeometry(shape, 28);
  cap.rotateX(-Math.PI / 2);
  cap.translate(0, h / 2, 0);
  const uv = cap.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / tile, uv.getY(i) / tile);
  return mergeGeometries([body, cap]);
}

/**
 * Terrain with the physics' own triangulation: cell (ix,iz) → (a,b,d) and
 * (a,d,c) with a=(ix,iz), b=(ix+1,iz), c=(ix,iz+1), d=(ix+1,iz+1) (wound
 * to face up), plus skirts down to the base. Cells round a cup are left
 * open for the cup's own level collar.
 */
function heightfieldGeometry(p, tile, cups) {
  const W = p.nx + 1;
  const pos = [], uv = [], index = [];
  for (let iz = 0; iz <= p.nz; iz += 1) {
    for (let ix = 0; ix <= p.nx; ix += 1) {
      const x = p.x0 + ix * p.cell, z = p.z0 + iz * p.cell;
      pos.push(x, p.h[iz * W + ix], z);
      uv.push(x / tile, -z / tile);
    }
  }
  const open = (ax, az) => cups.some((k) => Math.hypot(ax - k.x, az - k.z) < k.r + 0.55);
  for (let iz = 0; iz < p.nz; iz += 1) {
    for (let ix = 0; ix < p.nx; ix += 1) {
      const a = iz * W + ix, b = a + 1, c = a + W, d = c + 1;
      const x0 = p.x0 + ix * p.cell, z0 = p.z0 + iz * p.cell, s = p.cell;
      if (!open(x0 + s * 2 / 3, z0 + s / 3)) index.push(a, d, b);
      if (!open(x0 + s / 3, z0 + s * 2 / 3)) index.push(a, c, d);
    }
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  top.setIndex(index);
  top.computeVertexNormals();
  // Skirts: the solid terrain's sides, down to its base.
  const base = p.base ?? Math.min(...p.h) - 1;
  const sp = [], sn = [], su = [];
  const edge = (pts, nx, nz) => {
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x1, y1, z1] = pts[i], [x2, y2, z2] = pts[i + 1];
      const quad = [[x1, y1, z1], [x2, y2, z2], [x2, base, z2], [x1, y1, z1], [x2, base, z2], [x1, base, z1]];
      for (const q of quad) { sp.push(...q); sn.push(nx, 0, nz); su.push((q[0] + q[2]) / tile, q[1] / tile); }
    }
  };
  const row = (iz) => Array.from({ length: W }, (_, ix) => [p.x0 + ix * p.cell, p.h[iz * W + ix], p.z0 + iz * p.cell]);
  const col = (ix) => Array.from({ length: p.nz + 1 }, (_, iz) => [p.x0 + ix * p.cell, p.h[iz * W + ix], p.z0 + iz * p.cell]);
  edge(row(0), 0, -1);
  edge(row(p.nz).reverse(), 0, 1);
  edge(col(0).reverse(), -1, 0);
  edge(col(p.nx), 1, 0);
  const skirt = new THREE.BufferGeometry();
  skirt.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  skirt.setAttribute('normal', new THREE.Float32BufferAttribute(sn, 3));
  skirt.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2));
  return mergeGeometries([top, skirt]);
}

function textTexture(text, sub = '', { w = 1024, h = 256, bg = '#fffdf6', fg = '#2a2b3d', accent = '#ff6a3d', font = 'Baloo 2', logo = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(42,43,61,0.85)'; ctx.lineWidth = 10; ctx.strokeRect(5, 5, w - 10, h - 10);
  let x0 = 72;
  if (logo) { drawPaperLeagueMark(ctx, 30, h * 0.14, h * 0.72); x0 = 30 + h * 0.72 + 30; } else { ctx.fillStyle = accent; ctx.fillRect(34, h * 0.22, 14, h * 0.56); }
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * (sub ? 0.34 : 0.46))}px "${font}", system-ui, sans-serif`;
  ctx.fillText(text, x0, sub ? h * 0.38 : h * 0.52, w - x0 - 28);
  if (sub) {
    ctx.fillStyle = 'rgba(42,43,61,0.7)';
    ctx.font = `700 ${Math.round(h * 0.2)}px "Nunito", system-ui, sans-serif`;
    ctx.fillText(sub, x0 + 2, h * 0.74, w - x0 - 28);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* ── outlines ────────────────────────────────────────────────────────────── */

// Tags that are architecture (floors, walls, terrain): never outlined.
const NO_OUTLINE_TAGS = new Set(['floor', 'wall', 'terrain', 'camber', 'valley', 'bank', 'tray', 'rail', 'green', 'crease', 'rug', 'cabin', 'partition', 'elevatorFrame', 'balustrade']);
// Fading furniture keeps its own outline only when the silhouette matters.
const FADE_OUTLINE_TAGS = new Set(['desk', 'chair', 'table', 'counter', 'fridge', 'copier', 'shelf', 'sorter', 'calculator', 'monitor', 'door', 'panel']);
const EDGE_ANGLE = 35;

function edgePositions(geo, cache) {
  let e = cache.get(geo.uuid);
  if (!e) { const eg = new THREE.EdgesGeometry(geo, EDGE_ANGLE); e = eg.attributes.position.array.slice(); eg.dispose(); cache.set(geo.uuid, e); }
  return e;
}

/** Wants an outline: a solid, opaque, lit mesh that is not marked out. */
function outlineable(o) {
  if (!o.isMesh || o.userData.noOutline) return false;
  const m = o.material;
  if (!m || Array.isArray(m) || m.transparent || m.isMeshBasicMaterial) return false;
  return o.geometry.attributes.position.count < 4000;
}

/* ── the builder ─────────────────────────────────────────────────────────── */

export function buildHoleArt(kit, hole) {
  const group = new THREE.Group();
  group.name = `hole-${hole.number}`;
  const fadeables = [];
  const doors = {};
  const animated = [];
  const ownTextures = [];
  const outlined = [];   // meshes whose edges join the merged ink
  const fadeLines = [];  // [mesh, line] pairs that hide with their fading mesh
  const cups = [...(hole.goal.type === 'cup' ? [{ depth: 0.3, ...hole.goal }] : []), ...(hole.cups || []).map((k) => ({ depth: 0.3, ...k }))];
  const edgeCache = new Map();
  const add = (mesh, prim) => {
    if (prim?.tag) mesh.name = prim.tag;
    mesh.castShadow = prim?.cast !== false;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (prim?.fade) fadeables.push(mesh);
    const tagged = prim && !NO_OUTLINE_TAGS.has(prim.tag) && prim.outline !== false;
    if (tagged && !prim.fade) outlined.push(mesh);
    else if (tagged && prim.fade && FADE_OUTLINE_TAGS.has(prim.tag)) {
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, EDGE_ANGLE), kit.ink);
      line.name = `${prim.tag}-ink`;
      mesh.add(line);
      fadeLines.push([mesh, line]);
    }
    return mesh;
  };

  for (const p of hole.prims) {
    if (p.hidden) continue;
    if (p.prim === 'box') {
      const m = p.fade ? kit.fadeMat(p.mat) : kit.mat(p.mat);
      // A level box with a cup on its top gets a real hole cut in it.
      const level = !p.yaw && !p.pitch && !p.roll;
      const top = p.c[1] + p.h[1];
      const holes = level ? cups.filter((k) => Math.abs(k.y - top) < 0.02 && Math.abs(k.x - p.c[0]) + k.r < p.h[0] && Math.abs(k.z - p.c[2]) + k.r < p.h[2]) : [];
      const geo = holes.length
        ? boxWithHoles(p.h[0] * 2, p.h[1] * 2, p.h[2] * 2, m.userData.tile, holes.map((k) => ({ x: k.x - p.c[0], z: k.z - p.c[2], r: k.r })))
        : worldBox(p.h[0] * 2, p.h[1] * 2, p.h[2] * 2, m.userData.tile);
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(p.c[0], p.c[1], p.c[2]);
      mesh.rotation.set(p.pitch || 0, p.yaw || 0, p.roll || 0, 'YXZ');
      add(mesh, p);
    } else if (p.prim === 'cyl') {
      const m = p.fade ? kit.fadeMat(p.mat) : kit.mat(p.mat);
      const seg = p.seg || (p.r < 0.3 ? 10 : 28);
      const mesh = new THREE.Mesh(kit.geo(`cyl:${p.r}:${p.hy}:${seg}`, () => new THREE.CylinderGeometry(p.r, p.r, p.hy * 2, seg)), m);
      mesh.position.set(p.c[0], p.c[1], p.c[2]);
      add(mesh, p);
    } else if (p.prim === 'capsule') {
      const a = new THREE.Vector3(...p.a), b = new THREE.Vector3(...p.b);
      const len = a.distanceTo(b);
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(p.r, len, 4, 10), kit.mat(p.mat));
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      mesh.userData.noOutline = true; // round: the cel ramp gives it its edge
      add(mesh, p);
    } else if (p.prim === 'heightfield') {
      // Its own copy of the material, pulled forward a hair so flush floor edges never z-fight.
      const m = kit.mat(p.mat).clone();
      m.userData.tile = kit.mat(p.mat).userData.tile;
      m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -2;
      const holes = cups.filter((k) => k.x > p.x0 && k.x < p.x0 + p.nx * p.cell && k.z > p.z0 && k.z < p.z0 + p.nz * p.cell && Math.abs(heightAt(p, k.x, k.z) - k.y) < 0.04);
      const mesh = new THREE.Mesh(heightfieldGeometry(p, m.userData.tile, holes), m);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      group.add(mesh);
      // Level collars round any cups on this terrain (the cells there were left open).
      for (const k of holes) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(k.r, k.r + 1.05, 40, 1), m);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(k.x, k.y, k.z);
        const uv = ring.geometry.attributes.uv;
        for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * (k.r + 1.05) * 2 / m.userData.tile, uv.getY(i) * (k.r + 1.05) * 2 / m.userData.tile);
        ring.receiveShadow = true;
        group.add(ring);
      }
    } else if (p.prim === 'prop') {
      const before = animated.length;
      const obj = buildProp(kit, p, { doors, animated, ownTextures, hole });
      if (obj && animated.length === before && p.name !== 'elevatorDoors') bakeStatic(obj);
      if (obj) {
        obj.position.set(p.at[0], p.at[1], p.at[2]);
        if (p.yaw && !obj.userData.keepRotation) obj.rotation.y = p.yaw;
        obj.traverse((o) => {
          if (o.isMesh) { o.castShadow = !o.userData.noShadow; o.receiveShadow = true; }
          if (outlineable(o) && !obj.userData.noOutline) outlined.push(o);
        });
        group.add(obj);
      }
    }
  }

  // The goal itself: a recessed cup with its flag, or the elevator's marked pocket.
  for (const k of cups) {
    const cup = buildCup(kit, k, ownTextures, hole.id === 'doodle' ? 1.7 : 1);
    group.add(cup);
    if (cup.userData.cloth) animated.push({ kind: 'flag', obj: cup.userData.cloth });
    cup.traverse((o) => { if (o.isMesh && o.userData.ink) outlined.push(o); });
  }

  // One merged ink outline for every static silhouette on the hole: one draw call.
  group.updateMatrixWorld(true);
  const chunks = [];
  let total = 0;
  const v = new THREE.Vector3();
  for (const mesh of outlined) {
    const src = edgePositions(mesh.geometry, edgeCache);
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      v.set(src[i], src[i + 1], src[i + 2]).applyMatrix4(mesh.matrixWorld);
      out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
    }
    chunks.push(out);
    total += out.length;
  }
  if (total) {
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(all, 3));
    const ink = new THREE.LineSegments(g, kit.ink);
    ink.name = 'ink';
    ink.matrixAutoUpdate = false;
    group.add(ink);
  }
  if (fadeLines.length) animated.push({ kind: 'inkFade', pairs: fadeLines });
  return { group, fadeables, doors, animated, ownTextures };
}

/**
 * Draw-call diet for static props: child meshes that share a material are
 * baked into one mesh (transforms applied). Animated or door props are left alone.
 */
function bakeStatic(obj) {
  obj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  const byMat = new Map();
  obj.traverse((o) => {
    if (!o.isMesh || o === obj || Array.isArray(o.material) || o.children.length) return;
    const k = `${o.material.uuid}|${o.userData.noOutline ? 1 : 0}|${o.userData.noShadow ? 1 : 0}`;
    if (!byMat.has(k)) byMat.set(k, []);
    byMat.get(k).push(o);
  });
  for (const list of byMat.values()) {
    if (list.length < 3) continue;
    const geos = list.map((o) => {
      const g = o.geometry.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    });
    const merged = new THREE.Mesh(mergeGeometries(geos), list[0].material);
    merged.userData = { ...list[0].userData };
    for (const o of list) o.parent.remove(o);
    obj.add(merged);
  }
}

/** A real cup: the hole is cut in the floor, so we see an open lip, a dark wall and a bottom. */
function buildCup(kit, g, ownTextures, flagScale) {
  const grp = new THREE.Group();
  grp.position.set(g.x, g.y, g.z);
  const depth = g.depth ?? 0.3;
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(g.r, g.r, depth, 40, 1, true), kit.toon({ color: g.pocket ? 0x8d969d : 0x2a2c33, side: THREE.BackSide }));
  wall.position.y = -depth / 2;
  wall.userData.noShadow = true;
  grp.add(wall);
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(g.r, 40), g.pocket ? null : kit.toon({ color: 0x15161b }));
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = -depth + 0.002;
  grp.add(bottom);
  if (g.pocket) {
    // The elevator pocket: a marked target ring, no flag.
    const t = document.createElement('canvas'); t.width = t.height = 256;
    const c2 = t.getContext('2d');
    ['#fffdf6', '#ff6a3d', '#fffdf6', '#ff6a3d', '#2a2b3d'].forEach((col, i) => { c2.fillStyle = col; c2.beginPath(); c2.arc(128, 128, 126 - i * 25, 0, Math.PI * 2); c2.fill(); });
    c2.fillStyle = '#fffdf6'; c2.font = '900 34px "Baloo 2", system-ui, sans-serif'; c2.textAlign = 'center'; c2.textBaseline = 'middle'; c2.fillText('UP', 128, 130);
    const tex = new THREE.CanvasTexture(t); tex.colorSpace = THREE.SRGBColorSpace; ownTextures.push(tex);
    bottom.material = kit.toon({ map: tex });
    // Hazard-striped rim so the mouth reads from the tee.
    const s = document.createElement('canvas'); s.width = 256; s.height = 16;
    const c3 = s.getContext('2d');
    for (let i = 0; i < 16; i += 1) { c3.fillStyle = i % 2 ? '#2a2b3d' : '#ffd23f'; c3.fillRect(i * 16, 0, 16, 16); }
    const st = new THREE.CanvasTexture(s); st.colorSpace = THREE.SRGBColorSpace; st.wrapS = THREE.RepeatWrapping; st.repeat.set(3, 1); ownTextures.push(st);
    const rim = new THREE.Mesh(new THREE.RingGeometry(g.r, g.r + 0.16, 48, 1), new THREE.MeshBasicMaterial({ map: st }));
    rim.rotation.x = -Math.PI / 2; rim.position.y = 0.004;
    rim.userData.noShadow = true;
    grp.add(rim);
    // From the tee the pocket is edge-on, so mark it in the air too: a camera-facing
    // "▼ UP" card hanging over the mouth and a faint light column. Neither collides.
    const sc = document.createElement('canvas'); sc.width = 256; sc.height = 160;
    const c4 = sc.getContext('2d');
    c4.fillStyle = '#ff6a3d'; c4.strokeStyle = '#2a2b3d'; c4.lineWidth = 10;
    c4.beginPath(); c4.roundRect(8, 8, 240, 144, 22); c4.fill(); c4.stroke();
    c4.fillStyle = '#fffdf6'; c4.font = '900 64px "Baloo 2", system-ui, sans-serif'; c4.textAlign = 'center'; c4.textBaseline = 'middle';
    c4.fillText('▼ UP', 128, 84);
    const signTex = new THREE.CanvasTexture(sc); signTex.colorSpace = THREE.SRGBColorSpace; ownTextures.push(signTex);
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTex, depthWrite: false }));
    sign.scale.set(1.6, 1.0, 1);
    sign.position.y = 1.7;
    grp.add(sign);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(g.r * 0.9, g.r, 1.0, 32, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
    column.position.y = 0.5;
    column.userData.noShadow = true;
    grp.add(column);
    grp.userData.pocketSign = sign;
    return grp;
  }
  // Open circular lip: a white paper collar right at the floor edge.
  const rim = new THREE.Mesh(new THREE.RingGeometry(g.r, g.r + 0.035, 40), new THREE.MeshBasicMaterial({ color: 0xfffdf6 }));
  rim.rotation.x = -Math.PI / 2; rim.position.y = 0.004;
  grp.add(rim);
  // A rolled-paper pin and a folded-paper flag.
  const pin = new THREE.Mesh(kit.geo('cupPin', () => new THREE.CylinderGeometry(0.014, 0.014, 1.5, 8)), kit.mat('plastic'));
  pin.scale.setScalar(flagScale);
  pin.position.y = 0.75 * flagScale - depth * 0.3;
  grp.add(pin);
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26, 6, 2), kit.toon({ color: 0xff6a3d, side: THREE.DoubleSide }));
  cloth.scale.setScalar(flagScale);
  cloth.position.set(0.21 * flagScale, 1.36 * flagScale, 0);
  cloth.material = cloth.material.clone();
  cloth.userData.wave = { value: 0 };
  cloth.material.onBeforeCompile = shader => {
    shader.uniforms.wave = cloth.userData.wave;
    shader.vertexShader = 'uniform float wave;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n transformed.z += 0.052 * uv.x * sin(wave - 7.0 * uv.x + uv.y);');
  };
  cloth.userData.ink = true;
  grp.add(cloth);
  grp.userData.cloth = cloth;
  // A soft beacon ring so the cup reads from far away.
  const beacon = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.4, 40), new THREE.MeshBasicMaterial({ color: 0xff6a3d, transparent: true, opacity: 0.55, depthWrite: false }));
  beacon.rotation.x = -Math.PI / 2; beacon.position.y = 0.006;
  beacon.userData.noShadow = true;
  grp.add(beacon);
  return grp;
}

/* ── props ───────────────────────────────────────────────────────────────── */

function mesh(geo, mat) { return new THREE.Mesh(geo, mat); }

function plant(kit, s = 1) {
  const g = new THREE.Group();
  const pot = mesh(kit.geo(`pot${s}`, () => new THREE.CylinderGeometry(0.5 * s, 0.38 * s, 0.9 * s, 10)), kit.mat('pot'));
  pot.position.y = 0.45 * s; g.add(pot);
  const leafGeo = kit.geo(`leaf${s}`, () => new THREE.ConeGeometry(0.2 * s, 1.4 * s, 4));
  for (let i = 0; i < 7; i += 1) {
    const leaf = mesh(leafGeo, kit.mat('plant'));
    const a = (i / 7) * Math.PI * 2;
    leaf.position.set(Math.cos(a) * 0.22 * s, 1.4 * s, Math.sin(a) * 0.22 * s);
    leaf.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
    g.add(leaf);
  }
  return g;
}

function panel(kit, w, h, tex, { emissive = false } = {}) {
  const m = kit.toon({ map: tex, emissive: emissive ? 0xffffff : 0x000000, emissiveMap: emissive ? tex : null, emissiveIntensity: emissive ? 0.6 : 0 });
  const p = mesh(new THREE.PlaneGeometry(w, h), m);
  p.userData.noShadow = true;
  return p;
}

const H = { THREE, mesh, panel, plant, textTexture, rnd: () => rnd(), worldBox };

function buildProp(kit, p, ctx) {
  const o = p.params || {};
  const g = new THREE.Group();
  const s = p.scale || 1;
  switch (p.name) {
    case 'studio': return studio(kit, ctx);
    case 'artist': return artist(kit, ctx, o.job, s);
    case 'plant': return plant(kit, s);
    case 'sign':
    case 'poster': {
      const t = textTexture(o.text || '', o.sub || '', { accent: p.name === 'poster' ? '#3a6fd8' : '#ff6a3d', logo: Boolean(o.logo) });
      ctx.ownTextures.push(t);
      const pl = panel(kit, o.w || 6, o.h || 2, t);
      g.add(pl);
      if (o.standing) {
        for (const sx of [-1, 1]) { const post = mesh(new THREE.BoxGeometry(0.25, 4.6, 0.25), kit.mat('ink')); post.position.set(sx * (o.w || 6) * 0.4, -2.3, -0.15); g.add(post); }
      }
      return g;
    }
    case 'label':
    case 'nameplate': {
      const t = textTexture(o.text || '', '', { w: 512, h: 128, accent: '#d8443a' });
      ctx.ownTextures.push(t);
      g.add(panel(kit, p.name === 'label' ? 4 : 1.6, p.name === 'label' ? 1 : 0.4, t));
      if (p.name === 'nameplate') g.children[0].position.y = 0.25;
      return g;
    }
    case 'whiteboard': {
      const t = textTexture(o.text || '', o.sub || '', { bg: '#fbfdff', accent: '#2f9d6a' });
      ctx.ownTextures.push(t);
      const frame = mesh(new THREE.BoxGeometry((o.w || 10) + 0.4, (o.h || 5) + 0.4, 0.2), kit.mat('chrome'));
      g.add(frame);
      const pl = panel(kit, o.w || 10, o.h || 5, t); pl.position.z = 0.11; g.add(pl);
      return g;
    }
    case 'window': {
      const w = o.w || 20, h = o.h || 8;
      let mat;
      if (o.city) {
        const c = document.createElement('canvas'); c.width = 1024; c.height = 256;
        const x2 = c.getContext('2d');
        const grd = x2.createLinearGradient(0, 0, 0, 256); grd.addColorStop(0, '#9fd3f2'); grd.addColorStop(1, '#f7d9a8');
        x2.fillStyle = grd; x2.fillRect(0, 0, 1024, 256);
        seed = 41;
        for (let x = 0; x < 1024;) { const bw = 30 + rnd() * 60, bh = 50 + rnd() * 140; x2.fillStyle = rnd() > 0.5 ? '#7d97b3' : '#93abc4'; x2.fillRect(x, 256 - bh, bw, bh); x += bw + 6; }
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; ctx.ownTextures.push(t);
        mat = new THREE.MeshBasicMaterial({ map: t });
      } else {
        mat = new THREE.MeshBasicMaterial({ color: 0xd3ecf7 });
      }
      const glass = mesh(new THREE.PlaneGeometry(w, h), mat);
      glass.userData.noOutline = true;
      g.add(glass);
      const n = Math.max(4, Math.round(w / 8));
      for (let i = 0; i <= n; i += 1) { const bar = mesh(new THREE.BoxGeometry(0.25, h, 0.2), kit.mat('steelWall')); bar.position.x = -w / 2 + (i * w) / n; g.add(bar); }
      return g;
    }
    case 'clock': {
      const face = mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.15, 32), kit.mat('plastic'));
      face.rotation.x = Math.PI / 2; g.add(face);
      const h1 = mesh(new THREE.BoxGeometry(0.08, 0.8, 0.05), kit.mat('ink')); h1.position.set(0, 0.35, 0.1); g.add(h1);
      const h2 = mesh(new THREE.BoxGeometry(0.6, 0.08, 0.05), kit.mat('ink')); h2.position.set(0.25, 0, 0.1); g.add(h2);
      return g;
    }
    case 'deskBell': {
      const b = mesh(new THREE.SphereGeometry(0.45, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), kit.mat('brass'));
      g.add(b); const base = mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.12, 18), kit.mat('black')); base.position.y = 0.06; g.add(base);
      return g;
    }
    case 'monitor': {
      const scr = mesh(new THREE.BoxGeometry(4.2, 2.6, 0.18), kit.mat('black')); scr.position.y = 2.6; g.add(scr);
      const glow = mesh(new THREE.PlaneGeometry(3.9, 2.3), kit.mat('screen')); glow.position.set(0, 2.6, 0.1); glow.userData.noOutline = true; g.add(glow);
      const neck = mesh(new THREE.BoxGeometry(0.3, 1.3, 0.2), kit.mat('black')); neck.position.y = 0.7; g.add(neck);
      const foot = mesh(new THREE.BoxGeometry(1.4, 0.1, 0.9), kit.mat('black')); foot.position.y = 0.05; g.add(foot);
      return g;
    }
    case 'keyboard': {
      const k = mesh(new THREE.BoxGeometry(3.6, 0.18, 1.2), kit.mat('plastic')); k.position.y = 0.09; g.add(k);
      for (let i = 0; i < 4; i += 1) { const row = mesh(new THREE.BoxGeometry(3.3, 0.06, 0.18), kit.mat('ink')); row.position.set(0, 0.2, -0.4 + i * 0.26); row.userData.noOutline = true; g.add(row); }
      return g;
    }
    case 'paperStack': {
      g.scale.setScalar(1.45);
      for (let i = 0; i < 6; i += 1) { const sh = mesh(kit.geo('sheet', () => new THREE.BoxGeometry(2.1, 0.05, 2.9)), kit.mat('paperWhite')); sh.position.y = 0.03 + i * 0.05; sh.rotation.y = (rnd() - 0.5) * 0.2; g.add(sh); }
      return g;
    }
    case 'mugDecor': {
      g.scale.setScalar(1.7);
      const m = mesh(new THREE.CylinderGeometry(0.45, 0.42, 0.95, 20), kit.mat('mugRed')); m.position.y = 0.475; g.add(m);
      return g;
    }
    case 'spill': {
      // The visible puddle matches the hazard circles exactly (coffee, toner or water).
      const grp = new THREE.Group();
      grp.userData.keepRotation = true;
      grp.userData.noOutline = true;
      const mat = kit.mat(o.kind === 'toner' ? 'toner' : o.kind === 'water' ? 'water' : 'spill');
      for (const [x, z, r] of o.circles || []) {
        const d = mesh(new THREE.CircleGeometry(r, 40), mat);
        d.rotation.x = -Math.PI / 2; d.position.set(x - p.at[0], 0.003, z - p.at[2]); d.userData.noShadow = true;
        grp.add(d);
      }
      // The marked perimeter sits just outside the puddle, under any overlapping puddle.
      const ring = new THREE.MeshBasicMaterial({ color: o.kind === 'water' ? 0xffd23f : 0xffc94d, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
      for (const [x, z, r] of o.circles || []) {
        const e = mesh(new THREE.RingGeometry(r - 0.02, r + 0.09, 48), ring);
        e.rotation.x = -Math.PI / 2; e.position.set(x - p.at[0], 0.0015, z - p.at[2]); e.userData.noShadow = true;
        grp.add(e);
      }
      return grp;
    }
    case 'cooler': {
      const k = o.big ? 1.3 : 1;
      if (o.big) { const base = mesh(new THREE.BoxGeometry(1.8 * k, 2.6 * k, 1.8 * k), kit.mat('plastic')); base.position.y = 1.3 * k; g.add(base); }
      const bottle = mesh(new THREE.CylinderGeometry(0.75 * k, 0.75 * k, 1.9 * k, 20), kit.mat('glass')); bottle.position.y = (o.big ? 2.6 * k : 0) + 0.95 * k; g.add(bottle);
      return g;
    }
    case 'folderTabs': {
      for (let i = 0; i < 3; i += 1) {
        const tab = mesh(new THREE.BoxGeometry(2.2, 0.06, 0.6), kit.mat(['folderBlue', 'folderRed', 'folderGreen'][i]));
        tab.position.set(-4 + i * 4, 0.01, (o.d || 12) / 2 + 0.25); g.add(tab);
      }
      return g;
    }
    case 'sticky': {
      const t = mesh(new THREE.PlaneGeometry(0.9, 0.9), kit.toon({ color: o.color === 'pink' ? 0xff9ec4 : 0xffe066 }));
      g.add(t); return g;
    }
    case 'arrowFloor': {
      const sh = new THREE.Shape();
      sh.moveTo(0, 1.2); sh.lineTo(0.8, 0); sh.lineTo(0.3, 0); sh.lineTo(0.3, -1); sh.lineTo(-0.3, -1); sh.lineTo(-0.3, 0); sh.lineTo(-0.8, 0);
      const a = mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.7 }));
      a.rotation.x = -Math.PI / 2; a.position.y = 0.006; a.rotation.z = p.yaw || 0; g.userData.keepRotation = true; g.add(a);
      return g;
    }
    case 'folds': {
      // A couple of printed crease lines on the folded-paper ramp.
      for (let i = 1; i < 4; i += 1) {
        const l = mesh(new THREE.PlaneGeometry(o.w || 3, 0.03), new THREE.MeshBasicMaterial({ color: 0xb9ae9b }));
        l.rotation.x = -Math.PI / 2 + 0.07; l.position.set(0, 0.03 + i * 0.11, 2.5 - i * 1.55); g.add(l);
      }
      return g;
    }
    case 'coffeeMachine': {
      const b = mesh(new THREE.BoxGeometry(1.8, 2.6, 1.6), kit.mat('black')); b.position.y = 1.3; g.add(b);
      const pot = mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.9, 16), kit.mat('glass')); pot.position.set(0, 0.5, 0.6); g.add(pot);
      return g;
    }
    case 'donuts': {
      const box = mesh(new THREE.BoxGeometry(2.4, 0.5, 2.4), kit.mat('cardboard')); box.position.y = 0.25; g.add(box);
      for (let i = 0; i < 4; i += 1) { const d = mesh(new THREE.TorusGeometry(0.32, 0.14, 8, 16), kit.toon({ color: [0xf0a0c0, 0xc58a52, 0xf3e3c3, 0x7a4a2a][i] })); d.rotation.x = Math.PI / 2; d.position.set(-0.5 + (i % 2), 0.6, -0.5 + Math.floor(i / 2)); g.add(d); }
      return g;
    }
    case 'elevatorCabin': {
      const w = o.w || 14, d = o.d || 14.2;
      const rail = mesh(new THREE.BoxGeometry(w - 1.2, 0.2, 0.2), kit.mat('chrome'));
      rail.position.set(0, 8, (o.behind ? 1 : -1) * (d / 2 - 0.5)); g.add(rail);
      const light = mesh(new THREE.BoxGeometry(w * 0.6, 0.12, d * 0.5), kit.mat('light')); light.position.y = 23.6; g.add(light);
      // Cabin lighting: a warm lamp and a lit ceiling grid, so the ride reads as a lit little room.
      const lamp = new THREE.PointLight(0xfff0d6, 60, 30, 1.6);
      lamp.position.set(0, 14, 0); g.add(lamp);
      for (let i = -1; i <= 1; i += 1) { const strip = mesh(new THREE.BoxGeometry(w * 0.8, 0.1, 0.3), kit.mat('light')); strip.position.set(0, 23.5, i * d * 0.3); strip.userData.noOutline = true; g.add(strip); }
      for (const sx of [-1, 1]) {
        const pnl = mesh(new THREE.BoxGeometry(0.08, 6, d * 0.8), kit.mat('woodLight'));
        pnl.position.set(sx * (w / 2 - 0.36), 4, 0); g.add(pnl);
      }
      if (o.behind) {
        // The arrival cabin on floor two is drawn (not collided): walls, floor and back.
        const fl = mesh(new THREE.BoxGeometry(w, 0.4, d), kit.mat('cabinFloor')); fl.position.y = -0.2; fl.userData.noOutline = true; g.add(fl);
        for (const sx of [-1, 1]) { const wl = mesh(new THREE.BoxGeometry(0.6, 24, d), kit.mat('cabinWall')); wl.position.set(sx * w / 2, 12, 0); wl.userData.noOutline = true; g.add(wl); }
        const back = mesh(new THREE.BoxGeometry(w, 24, 0.6), kit.mat('cabinWall')); back.position.set(0, 12, d / 2); back.userData.noOutline = true; g.add(back);
      }
      // The interior panel: brushed steel with a column of floor buttons.
      const pz = (o.behind ? -1 : 1) * (d / 2 - 1.6);
      const pn = mesh(new THREE.BoxGeometry(0.1, 3.4, 1.1), kit.mat('steelWall')); pn.position.set(w / 2 - 0.4, 8.6, pz); g.add(pn);
      for (let i = 0; i < 4; i += 1) {
        const b = mesh(kit.geo('btn', () => new THREE.CylinderGeometry(0.16, 0.16, 0.08, 12)), kit.toon({ color: i === (o.floorNumber || 1) ? 0xffd23f : 0xf3f1ec, emissive: i === (o.floorNumber || 1) ? 0xffb000 : 0, emissiveIntensity: 0.8 }));
        b.rotation.z = Math.PI / 2; b.position.set(w / 2 - 0.47, 7.6 + i * 0.6, pz); g.add(b);
      }
      return g;
    }
    case 'elevatorDoors': {
      const half = o.half || 4;
      const facing = o.facing || 1;
      const left = mesh(new THREE.BoxGeometry(half, 22, 0.25), kit.mat('steelDoor'));
      const right = mesh(new THREE.BoxGeometry(half, 22, 0.25), kit.mat('steelDoor'));
      left.position.set(-half / 2, 11, -0.6 * facing); right.position.set(half / 2, 11, -0.6 * facing);
      // Doors move: they keep their own ink.
      for (const d of [left, right]) { d.userData.noOutline = true; d.add(new THREE.LineSegments(kit.geo('doorEdge', () => new THREE.EdgesGeometry(left.geometry)), kit.ink)); }
      g.add(left, right);
      const d = { group: g, left, right, half, open: o.open ?? 1, target: o.open ?? 1 };
      const apply = () => {
        const k = d.open;
        left.position.x = -half / 2 - k * (half - 0.3);
        right.position.x = half / 2 + k * (half - 0.3);
      };
      d.apply = apply; apply();
      ctx.doors[o.id || 'doors'] = d;
      return g;
    }
    case 'target': {
      const r = o.r || 2;
      const t = document.createElement('canvas'); t.width = t.height = 256;
      const c2 = t.getContext('2d');
      ['#fffdf6', '#ff6a3d', '#fffdf6', '#ff6a3d', '#2a2b3d'].forEach((col, i) => { c2.fillStyle = col; c2.beginPath(); c2.arc(128, 128, 124 - i * 25, 0, Math.PI * 2); c2.fill(); });
      const tex = new THREE.CanvasTexture(t); tex.colorSpace = THREE.SRGBColorSpace; ctx.ownTextures.push(tex);
      const sq = mesh(new THREE.PlaneGeometry(r * 2, r * 2), kit.toon({ map: tex, transparent: true }));
      sq.rotation.x = -Math.PI / 2; sq.userData.noShadow = true; g.add(sq);
      return g;
    }
    case 'elevatorPanel': {
      // The call buttons beside the doors.
      const b = mesh(new THREE.BoxGeometry(0.9, 2, 0.12), kit.mat('steelWall')); g.add(b);
      for (const [y, up] of [[0.35, true], [-0.3, false]]) {
        const btn = mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 16), kit.toon({ color: up && o.up ? 0xffd23f : 0xf3f1ec, emissive: up && o.up ? 0xffb000 : 0, emissiveIntensity: 0.8 }));
        btn.rotation.x = Math.PI / 2; btn.position.set(0, y, 0.08); g.add(btn);
        const tri = mesh(new THREE.ConeGeometry(0.1, 0.14, 3), kit.mat('ink')); tri.position.set(0, y, 0.13); tri.rotation.set(Math.PI / 2, 0, up ? 0 : Math.PI); tri.userData.noOutline = true; g.add(tri);
      }
      return g;
    }
    case 'floorDisplay': {
      const t = textTexture(o.text || '1', '', { w: 256, h: 128, bg: '#1b1d24', fg: '#ffb000', accent: '#1b1d24' }); ctx.ownTextures.push(t);
      g.add(panel(kit, 2.4, 1.2, t, { emissive: true }));
      return g;
    }
    case 'reams': {
      const w = o.w || 4, d = o.d || 1.3, h = o.h || 0.5;
      const n = Math.max(1, Math.round(w / 2.1));
      for (let i = 0; i < n; i += 1) {
        const wrap = mesh(new THREE.BoxGeometry(w / n - 0.02, 0.12, d + 0.01), kit.mat(i % 2 ? 'folderBlue' : 'folderRed'));
        wrap.position.set(-w / 2 + (i + 0.5) * (w / n), h * 0.55, 0); g.add(wrap);
      }
      return g;
    }
    case 'copier': {
      const lid = mesh(new THREE.BoxGeometry(5.2, 0.5, 4.8), kit.mat('copier')); lid.position.y = 0.25; g.add(lid);
      const glass = mesh(new THREE.BoxGeometry(4.2, 0.05, 3.6), kit.mat('black')); glass.position.y = 0.52; g.add(glass);
      const tray = mesh(new THREE.BoxGeometry(2.6, 0.12, 3), kit.mat('plastic')); tray.position.set(3.4, -3.5, 0); g.add(tray);
      const lamp = mesh(new THREE.BoxGeometry(0.4, 0.2, 0.4), kit.toon({ color: 0x40ff80, emissive: 0x30ff70, emissiveIntensity: 1 }));
      lamp.position.set(-1.8, 0.6, 2.0); g.add(lamp);
      // Sheets that fly out of the copier now and then: pure comedy, no collision.
      const sheets = [];
      for (let i = 0; i < 4; i += 1) {
        const sh = mesh(kit.geo('flySheet', () => new THREE.PlaneGeometry(1.4, 1.9)), kit.toon({ color: 0xfffdf6, side: THREE.DoubleSide }));
        sh.visible = false; sh.userData.noShadow = true; sh.userData.noOutline = true; g.add(sh); sheets.push(sh);
      }
      ctx.animated.push({ kind: 'copier', sheets, origin: new THREE.Vector3(3.4, -3.2, 0), t: 0 });
      return g;
    }
    case 'shelf':
    case 'bookshelf': {
      const frame = mesh(new THREE.BoxGeometry(2.2, 18, 12), kit.mat('woodDark')); frame.position.set(0.6, 9, 0); g.add(frame);
      const bookGeo = kit.geo('book', () => new THREE.BoxGeometry(0.6, 3, 0.9));
      for (let r = 0; r < 4; r += 1) {
        for (let i = 0; i < 10; i += 1) {
          const bk = mesh(bookGeo, kit.mat(['folderRed', 'folderBlue', 'folderGreen', 'yellow', 'plastic'][i % 5]));
          bk.scale.y = 0.8 + ((i * 7 + r * 3) % 5) * 0.1;
          bk.position.set(-0.55, 2 + r * 4.2, -5 + i * 1.05); g.add(bk);
        }
      }
      return g;
    }
    case 'drawerFronts': {
      const w = o.w || 20, h = o.h || 1;
      const face = mesh(new THREE.PlaneGeometry(w, h), kit.toon({ color: 0x9aa6b0 }));
      face.position.set(0, h / 2, 0.01); g.add(face);
      for (const x of [-w / 4, w / 4]) { const hd = mesh(new THREE.BoxGeometry(1.6, 0.18, 0.2), kit.mat('chrome')); hd.position.set(x, h / 2, 0.1); g.add(hd); }
      return g;
    }
    case 'cabinetFaces': {
      const L = o.length || 80; const side = o.side || 1;
      const hdGeo = kit.geo('cabHandle', () => new THREE.BoxGeometry(0.2, 0.25, 1.8));
      const labGeo = kit.geo('cabLabel', () => new THREE.PlaneGeometry(1.2, 0.6));
      for (let z = -L / 2 + 4; z < L / 2; z += 8) {
        for (let y = 2.5; y < 24; y += 5.5) {
          const hd = mesh(hdGeo, kit.mat('chrome')); hd.position.set(side * 0.1, y, z); g.add(hd);
          const lab = mesh(labGeo, kit.mat('paperWhite')); lab.position.set(side * 0.02, y + 0.8, z); lab.rotation.y = side * Math.PI / 2; lab.userData.noOutline = true; g.add(lab);
        }
      }
      return g;
    }
    case 'vent': {
      const f = mesh(new THREE.BoxGeometry(o.w || 6, o.h || 2.5, 0.2), kit.mat('steelWall')); g.add(f);
      for (let i = 0; i < 7; i += 1) { const sl = mesh(new THREE.BoxGeometry((o.w || 6) - 0.4, 0.12, 0.3), kit.mat('metal')); sl.position.set(0, -1 + i * 0.33, 0.1); sl.rotation.x = 0.5; sl.userData.noOutline = true; g.add(sl); }
      return g;
    }
    case 'paperFan': {
      g.scale.setScalar(s);
      const head = new THREE.Group();
      head.rotation.y = fanBearing(o, 0);
      g.userData.keepRotation = true;
      g.userData.noOutline = true;
      g.add(head);
      const guard = kit.mat('ink');
      const shell = kit.mat('fanBase');
      const bladePaper = kit.toon({ color: 0xf4ba46 });
      const housing = mesh(new THREE.CylinderGeometry(0.23, 0.24, 0.28, 12), shell);
      housing.rotation.x = Math.PI / 2;
      housing.position.z = -0.15;
      head.add(housing);
      for (const z of [-0.13, 0.24]) {
        const rim = mesh(new THREE.TorusGeometry(0.52, 0.035, 6, 28), shell);
        rim.position.z = z;
        head.add(rim);
      }
      const blades = new THREE.Group();
      head.add(blades);
      for (let i = 0; i < 4; i += 1) {
        const joint = new THREE.Group();
        joint.rotation.z = i * Math.PI / 2;
        const blade = mesh(new THREE.BoxGeometry(0.32, 0.155, 0.036), bladePaper);
        blade.position.x = 0.28;
        blade.rotation.z = 0.22;
        joint.add(blade);
        blades.add(joint);
      }
      const badge = mesh(new THREE.CylinderGeometry(0.113, 0.113, 0.045, 24), kit.mat('mugRed'));
      badge.rotation.x = Math.PI / 2;
      badge.position.z = 0.244;
      const pin = mesh(new THREE.SphereGeometry(0.046, 12, 6), kit.mat('brass'));
      pin.position.z = 0.25;
      head.add(badge, pin);
      const grille = mesh(new THREE.TorusGeometry(0.27, 0.014, 5, 24), guard);
      grille.position.z = 0.24;
      head.add(grille);
      for (let i = 0; i < 6; i += 1) {
        const bar = mesh(new THREE.CylinderGeometry(0.009, 0.009, 1, 5), guard);
        bar.rotation.z = i * Math.PI / 6;
        bar.position.z = 0.24;
        head.add(bar);
      }
      const ribbons = [];
      for (let i = 0; i < 5; i += 1) {
        const length = o.range * (0.6 + (i % 3) * 0.13) / s;
        const ribbon = mesh(new THREE.PlaneGeometry(0.12, length, 1, 12), kit.toon({ color: [0xf85f69, 0xffcb58, 0x77d8db][i % 3], side: THREE.DoubleSide }));
        ribbon.position.set((i - 2) * 0.17, 0.28 - Math.abs(i - 2) * 0.12, 0.25);
        ribbon.userData.noShadow = true;
        ribbon.userData.noOutline = true;
        ribbon.frustumCulled = false;
        head.add(ribbon);
        ribbons.push({ ribbon, length });
      }
      ctx.animated.push({ kind: 'paperFan', head, blades, ribbons, fan: o });
      return g;
    }
    case 'streamers': {
      const ribbons = [];
      for (let i = 0; i < (o.count || 5); i += 1) {
        const rb = mesh(new THREE.PlaneGeometry(o.length || 3, 0.22, 8, 1), kit.toon({ color: i % 2 ? 0xff6a3d : 0xffd23f, side: THREE.DoubleSide }));
        rb.position.set((o.length || 3) / 2, -0.9 + i * 0.45, 0); rb.userData.noShadow = true; rb.userData.noOutline = true;
        g.add(rb); ribbons.push(rb);
      }
      g.userData.keepRotation = true;
      ctx.animated.push({ kind: 'streamers', ribbons });
      return g;
    }
    case 'draftArrows': {
      g.userData.keepRotation = true;
      const arrows = [];
      for (let i = 0; i < 6; i += 1) {
        const sh = new THREE.Shape();
        sh.moveTo(0.9, 0); sh.lineTo(0, 0.5); sh.lineTo(0, 0.18); sh.lineTo(-0.9, 0.18); sh.lineTo(-0.9, -0.18); sh.lineTo(0, -0.18); sh.lineTo(0, -0.5);
        const a = mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color: 0x7fd6ff, transparent: true, opacity: 0.55, depthWrite: false }));
        a.rotation.x = -Math.PI / 2; a.position.set(-6 + (i % 3) * 6, 0.003, -3 + Math.floor(i / 3) * 6); a.userData.noShadow = true;
        g.add(a); arrows.push(a);
      }
      ctx.animated.push({ kind: 'draft', arrows });
      return g;
    }
    case 'stapler': {
      const top = mesh(new THREE.BoxGeometry(1.3, 0.3, 4.0), kit.mat('mugRed')); top.position.set(0, 0.95, -0.1); top.rotation.x = -0.06; g.add(top);
      return g;
    }
    case 'penCap': {
      const cap = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.5, 10), kit.mat('ink')); cap.rotation.z = Math.PI / 2; g.add(cap);
      return g;
    }
    case 'papers': {
      g.userData.keepRotation = true;
      for (let i = 0; i < (o.count || 3); i += 1) {
        const sh = mesh(kit.geo('loosePaper', () => new THREE.BoxGeometry(2.1, 0.01, 2.9)), kit.mat('paperWhite'));
        sh.position.set((rnd() - 0.5) * (o.spread || 3), 0.005, (rnd() - 0.5) * (o.spread || 3) * 2); sh.rotation.y = rnd() * Math.PI;
        g.add(sh);
      }
      return g;
    }
    case 'bookSpines': {
      const w = o.w || 20, h = o.h || 0.6;
      for (let i = 0; i < 12; i += 1) {
        const sp = mesh(new THREE.BoxGeometry(w / 12 - 0.05, h, 0.06), kit.toon({ color: [0x7a2e2e, 0x2e4a7a, 0x2e6a4a, 0x8a6a2e][i % 4] }));
        sp.position.set(-w / 2 + (i + 0.5) * (w / 12), h / 2, 0.03); g.add(sp);
      }
      return g;
    }
    case 'deskLamp': {
      g.scale.setScalar(s);
      const base = mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.2, 16), kit.mat('brass')); base.position.y = 0.1; g.add(base);
      const arm = mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 8), kit.mat('brass')); arm.position.y = 1.6; g.add(arm);
      const shade = mesh(new THREE.ConeGeometry(0.9, 1.0, 16, 1, true), kit.toon({ color: 0x2f6a4a, side: THREE.DoubleSide })); shade.position.y = 3.1; g.add(shade);
      return g;
    }
    case 'globe': {
      const gl = mesh(new THREE.SphereGeometry(1.4, 24, 16), kit.toon({ color: 0x4f7fc9 })); gl.position.y = 1.4; g.add(gl);
      const ring = mesh(new THREE.TorusGeometry(1.55, 0.06, 6, 32), kit.mat('brass')); ring.position.y = 1.4; ring.rotation.y = 0.4; g.add(ring);
      ctx.animated.push({ kind: 'spin', obj: gl });
      g.userData.noOutline = true;
      return g;
    }
    case 'stickyRamp': case 'shredFill': case 'confetti': case 'cupLevel':
      return null;
    default:
      return buildOfficeProp(kit, p, ctx, H);
  }
}

/** Per-frame decoration: flags, streamers, copier sheets, the globe, fading ink. */
export function animateArt(animated, dt, time, windTime = time, follow = false, reduced = false) {
  for (const a of animated) {
    if (a.kind === 'artist') a.update(reduced ? 0 : dt, follow);
    else if (a.kind === 'flag' && a.obj) a.obj.userData.wave.value = time * 5;
    else if (a.kind === 'paperFan') {
      a.head.rotation.y = fanBearing(a.fan, windTime);
      a.blades.rotation.z = time * 20;
      for (let i = 0; i < a.ribbons.length; i += 1) {
        const { ribbon, length } = a.ribbons[i];
        const vertices = ribbon.geometry.attributes.position;
        for (let j = 0; j < vertices.count; j += 1) {
          const u = Math.floor(j / 2) / 12;
          const wave = time * 11 - u * 10 + i;
          const x = (j % 2 ? 0.06 : -0.06) * (1 - 0.20 * u);
          vertices.setXYZ(j, x + u * ((i - 2) * 0.12 + Math.sin(wave * 0.8) * 0.12), u * (length * 0.16 + Math.sin(wave) * 0.14), u * length);
        }
        vertices.needsUpdate = true;
        ribbon.geometry.computeVertexNormals();
      }
    }
    else if (a.kind === 'streamers') a.ribbons.forEach((r, i) => { r.rotation.x = Math.sin(time * 9 + i) * 0.5; r.position.y = -0.9 + i * 0.45 + Math.sin(time * 6 + i) * 0.05; });
    else if (a.kind === 'draft') a.arrows.forEach((r, i) => { r.material.opacity = 0.3 + 0.3 * (0.5 + 0.5 * Math.sin(time * 3 - i)); });
    else if (a.kind === 'spin') a.obj.rotation.y += dt * 0.3;
    else if (a.kind === 'inkFade') for (const [m, line] of a.pairs) line.visible = (m.material.opacity ?? 1) > 0.7;
    else if (a.kind === 'bob') a.obj.position.y = a.y0 + Math.sin(time * 2 + a.phase) * 0.06;
    else if (a.kind === 'copier') {
      a.t += dt;
      const cycle = 9;
      a.sheets.forEach((s, i) => {
        const u = ((a.t + i * 0.35) % cycle) / 1.6;
        s.visible = u < 1;
        if (s.visible) {
          s.position.set(a.origin.x + u * 3.2, a.origin.y + Math.sin(u * Math.PI) * 2.2, a.origin.z + (i - 1.5) * 0.4);
          s.rotation.set(-Math.PI / 2 + u * 2.4, u * 1.3, u * 0.8);
        }
      });
    }
  }
}

export { textTexture, buildFire };
