/**
 * Paper League Golf — the office, drawn.
 *
 * Builds Three meshes from the course primitives. A colliding primitive is
 * drawn from the exact same numbers the physics uses; props are decoration.
 * All materials are procedural (canvas textures): matte paper, carpet weave,
 * wood grain, warm light, restrained stationery accents.
 */
import * as THREE from '/vendor/three.module.js';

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

const PAINTERS = {
  grain(ctx, s, base, fleck = '70,60,46', n = 2400, a = 0.08) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < n; i += 1) {
      ctx.fillStyle = `rgba(${fleck},${rnd() * a})`;
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  },
  carpet(ctx, s, base, dark) {
    PAINTERS.grain(ctx, s, base, dark, 9000, 0.16);
    ctx.globalAlpha = 0.08;
    for (let y = 0; y < s; y += 4) { ctx.fillStyle = y % 8 ? '#000' : '#fff'; ctx.fillRect(0, y, s, 1); }
    ctx.globalAlpha = 1;
  },
  check(ctx, s, a, b) {
    const n = 2; const w = s / n;
    for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) { ctx.fillStyle = (i + j) % 2 ? a : b; ctx.fillRect(i * w, j * w, w, w); }
    ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 2;
    for (let i = 0; i <= n; i += 1) { ctx.beginPath(); ctx.moveTo(i * w, 0); ctx.lineTo(i * w, s); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, i * w); ctx.lineTo(s, i * w); ctx.stroke(); }
    PAINTERS.grain(ctx, 0, a); // no-op keeps signature
  },
  wood(ctx, s, base, line) {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 46; i += 1) {
      ctx.strokeStyle = `rgba(${line},${0.05 + rnd() * 0.12})`;
      ctx.lineWidth = 1 + rnd() * 3;
      ctx.beginPath();
      const y = rnd() * s;
      ctx.moveTo(0, y);
      for (let x = 0; x <= s; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.03 + i) * 3);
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
    PAINTERS.grain(ctx, 0, base);
  },
  shred(ctx, s) {
    ctx.fillStyle = '#e8e2d4'; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i += 1) {
      ctx.strokeStyle = ['#fffdf6', '#d9d2c2', '#cfe0f0', '#f5e7b8'][i % 4];
      ctx.lineWidth = 2;
      ctx.beginPath();
      const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI;
      ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * 18, y + Math.sin(a) * 18); ctx.stroke();
    }
  },
};

export function patternTexture(kind, base) {
  seed = 99;
  const [c, ctx] = canvas(256);
  if (kind === 'ruled') PAINTERS.ruled(ctx, 256, base);
  else PAINTERS.grid(ctx, 256, base);
  return texFrom(c);
}

/** name → { color, map painter, tile (units per repeat), roughness, metalness } */
const MAT_DEFS = {
  carpetBlue: { paint: ['carpet', '#5d6f8f', '20,26,40'], tile: 6, rough: 1 },
  carpetGrey: { paint: ['carpet', '#7d7f86', '30,30,36'], tile: 6, rough: 1 },
  carpetWarm: { paint: ['carpet', '#9a7f6a', '50,36,26'], tile: 6, rough: 1 },
  carpetDark: { paint: ['carpet', '#4a3f4c', '20,14,22'], tile: 6, rough: 1 },
  wallWarm: { paint: ['grain', '#efe3cf', '90,74,52', 1800, 0.05], tile: 30, rough: 0.96 },
  wallCool: { paint: ['grain', '#dfe5e8', '60,70,80', 1800, 0.05], tile: 30, rough: 0.96 },
  wallMint: { paint: ['grain', '#d9eadf', '50,80,60', 1800, 0.05], tile: 30, rough: 0.96 },
  wallBoard: { paint: ['stripes', '#cfc3b3', 'rgba(90,70,50,0.08)', 16], tile: 26, rough: 0.9 },
  wallExec: { paint: ['stripes', '#2f4a43', 'rgba(255,240,210,0.07)', 10], tile: 20, rough: 0.9 },
  woodLight: { paint: ['wood', '#c99a63', '90,55,25'], tile: 12, rough: 0.7 },
  wood: { paint: ['wood', '#b98552', '80,48,20'], tile: 12, rough: 0.72 },
  woodDark: { paint: ['wood', '#6b4329', '30,15,5'], tile: 12, rough: 0.6 },
  hardwood: { paint: ['wood', '#a8774b', '60,35,15'], tile: 8, rough: 0.55 },
  metal: { color: 0x9aa4ae, rough: 0.4, metal: 0.55 },
  chrome: { color: 0xdfe6ea, rough: 0.22, metal: 0.75 },
  brass: { color: 0xc8a052, rough: 0.3, metal: 0.7 },
  steelWall: { color: 0xb8c0c6, rough: 0.35, metal: 0.55 },
  steelDoor: { color: 0xc9d0d4, rough: 0.28, metal: 0.65 },
  cabinWall: { paint: ['stripes', '#d9dfe2', 'rgba(140,120,90,0.14)', 6], tile: 8, rough: 0.5, metal: 0.2 },
  cabinFloor: { paint: ['check', '#a8a294', '#948e80'], tile: 3, rough: 0.7 },
  sticky: { color: 0xffe066, rough: 0.9, paint: ['grain', '#ffe066', '120,90,0', 900, 0.06], tile: 3 },
  manila: { paint: ['grain', '#e6c88a', '110,80,30', 1600, 0.08], tile: 4, rough: 0.92 },
  felt: { paint: ['grain', '#6f8796', '20,30,40', 7000, 0.14], tile: 4, rough: 1 },
  fabric: { paint: ['grain', '#5f6f7d', '20,30,40', 7000, 0.14], tile: 3, rough: 1 },
  fabricBlue: { paint: ['grain', '#3e5f8f', '10,20,40', 7000, 0.14], tile: 3, rough: 1 },
  leather: { color: 0x3b2a24, rough: 0.55 },
  plastic: { color: 0xf3f1ec, rough: 0.5 },
  rubber: { color: 0x2c2f36, rough: 0.9 },
  cable: { color: 0x22252b, rough: 0.6 },
  cableBlue: { color: 0x2f62b7, rough: 0.6 },
  napkin: { paint: ['grain', '#fbf7ee', '120,110,90', 2400, 0.05], tile: 4, rough: 1 },
  foldedPaper: { paint: ['grain', '#fffdf6', '100,90,70', 1600, 0.05], tile: 3, rough: 0.95 },
  paperWhite: { paint: ['grain', '#fffdf6', '100,90,70', 1600, 0.05], tile: 3, rough: 0.95 },
  ream: { paint: ['stripes', '#fbfaf5', 'rgba(60,60,60,0.12)', 24], tile: 2, rough: 0.95 },
  mugRed: { color: 0xc8483a, rough: 0.35 },
  cork: { paint: ['grain', '#b98a58', '60,30,10', 6000, 0.25], tile: 2, rough: 1 },
  counter: { color: 0xe9e4da, rough: 0.6 },
  fridge: { color: 0xf1f3f4, rough: 0.35, metal: 0.2 },
  tileCheck: { paint: ['check', '#efe9dc', '#c9d8cf'], tile: 4, rough: 0.6 },
  shred: { paint: ['shred'], tile: 3, rough: 1 },
  copier: { color: 0xe8e6e1, rough: 0.55 },
  cardboard: { paint: ['grain', '#b98f5e', '80,50,20', 3000, 0.12], tile: 4, rough: 0.95 },
  drawer: { paint: ['stripes', '#d8c8a2', 'rgba(80,60,30,0.12)', 10], tile: 6, rough: 0.9 },
  cabinet: { paint: ['stripes', '#9aa6b0', 'rgba(255,255,255,0.12)', 5], tile: 13, rough: 0.4, metal: 0.45 },
  folderBlue: { color: 0x4f7fc9, rough: 0.85 },
  folderRed: { color: 0xd25b4a, rough: 0.85 },
  folderGreen: { color: 0x5e9f6b, rough: 0.85 },
  stapler: { color: 0x2d2f36, rough: 0.4, metal: 0.3 },
  pen: { color: 0x2f5fbf, rough: 0.4 },
  rug: { paint: ['carpet', '#8c3b3b', '40,10,10'], tile: 5, rough: 1 },
  blotter: { paint: ['grain', '#2f5d4a', '10,30,20', 6000, 0.12], tile: 6, rough: 0.95 },
  inbox: { color: 0x2b2d33, rough: 0.5 },
  ink: { color: 0x2a2b3d, rough: 0.8 },
  black: { color: 0x15171e, rough: 0.8 },
  screen: { color: 0x1f2a40, rough: 0.25, emissive: 0x2a4a7a, emissiveIntensity: 0.55 },
  plant: { color: 0x4f8a4d, rough: 0.85 },
  pot: { color: 0xc97b4d, rough: 0.8 },
  coffee: { color: 0x3b2314, rough: 0.12 },
  spill: { color: 0x4a2a14, rough: 0.08, transparent: true, opacity: 0.88 },
  yellow: { color: 0xffd23f, rough: 0.8 },
  glass: { color: 0xbfe3ef, rough: 0.1, transparent: true, opacity: 0.35 },
  light: { color: 0xfff6e0, rough: 1, emissive: 0xfff2d0, emissiveIntensity: 1 },
};

export class ArtKit {
  constructor() {
    this.mats = new Map();
    this.textures = [];
    this.geoCache = new Map();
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
    const m = new THREE.MeshStandardMaterial({
      color: map ? 0xffffff : (d.color ?? 0xffffff),
      map,
      roughness: d.rough ?? 0.85,
      metalness: d.metal ?? 0.02,
      emissive: d.emissive ?? 0x000000,
      emissiveIntensity: d.emissiveIntensity ?? 1,
      transparent: Boolean(d.transparent),
      opacity: d.opacity ?? 1,
    });
    m.userData.tile = d.tile || 4;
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

  dispose() {
    for (const m of this.mats.values()) m.dispose();
    for (const t of this.textures) t.dispose();
    for (const g of this.geoCache.values()) g.dispose();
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

function textTexture(text, sub = '', { w = 1024, h = 256, bg = '#fffdf6', fg = '#2a2b3d', accent = '#ff6a3d', font = 'Baloo 2' } = {}) {
  const [c] = [document.createElement('canvas')];
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(42,43,61,0.18)'; ctx.lineWidth = 10; ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = accent; ctx.fillRect(34, h * 0.22, 14, h * 0.56);
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${Math.round(h * (sub ? 0.34 : 0.46))}px "${font}", system-ui, sans-serif`;
  ctx.fillText(text, 72, sub ? h * 0.38 : h * 0.52, w - 100);
  if (sub) {
    ctx.fillStyle = 'rgba(42,43,61,0.62)';
    ctx.font = `700 ${Math.round(h * 0.2)}px "Nunito", system-ui, sans-serif`;
    ctx.fillText(sub, 74, h * 0.74, w - 100);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* ── the builder ─────────────────────────────────────────────────────────── */

export function buildHoleArt(kit, hole) {
  const group = new THREE.Group();
  group.name = `hole-${hole.number}`;
  const fadeables = [];
  const doors = {};
  const animated = [];
  const ownTextures = [];
  const add = (mesh, prim) => {
    mesh.castShadow = prim?.cast !== false;
    mesh.receiveShadow = true;
    group.add(mesh);
    if (prim?.fade) fadeables.push(mesh);
    return mesh;
  };

  for (const p of hole.prims) {
    if (p.prim === 'box') {
      const m = p.fade ? kit.fadeMat(p.mat) : kit.mat(p.mat);
      const mesh = new THREE.Mesh(worldBox(p.h[0] * 2, p.h[1] * 2, p.h[2] * 2, m.userData.tile), m);
      mesh.position.set(p.c[0], p.c[1], p.c[2]);
      mesh.rotation.set(p.pitch || 0, p.yaw || 0, p.roll || 0, 'YXZ');
      add(mesh, p);
    } else if (p.prim === 'cyl') {
      const m = p.fade ? kit.fadeMat(p.mat) : kit.mat(p.mat);
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r, p.hy * 2, 28), m);
      mesh.position.set(p.c[0], p.c[1], p.c[2]);
      add(mesh, p);
    } else if (p.prim === 'capsule') {
      const a = new THREE.Vector3(...p.a), b = new THREE.Vector3(...p.b);
      const len = a.distanceTo(b);
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(p.r, len, 6, 12), kit.mat(p.mat));
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      add(mesh, p);
    } else if (p.prim === 'prop') {
      const obj = buildProp(kit, p, { doors, animated, ownTextures });
      if (obj) {
        obj.position.set(p.at[0], p.at[1], p.at[2]);
        if (p.yaw && !obj.userData.keepRotation) obj.rotation.y = p.yaw;
        obj.traverse((o) => { if (o.isMesh) { o.castShadow = o.userData.noShadow ? false : true; o.receiveShadow = true; } });
        group.add(obj);
      }
    }
  }

  // The goal itself: cup with flag, or a marked target / inbox (drawn by props).
  if (hole.goal.type === 'cup') {
    const cup = buildCup(kit, hole.goal);
    group.add(cup);
    animated.push({ kind: 'flag', obj: cup.userData.cloth });
  }
  return { group, fadeables, doors, animated, ownTextures };
}

function buildCup(kit, g) {
  const grp = new THREE.Group();
  grp.position.set(g.x, g.y, g.z);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(g.r, 32), new THREE.MeshBasicMaterial({ color: 0x0c0d10 }));
  hole.rotation.x = -Math.PI / 2; hole.position.y = 0.004;
  grp.add(hole);
  const rim = new THREE.Mesh(new THREE.RingGeometry(g.r, g.r + 0.035, 32), new THREE.MeshStandardMaterial({ color: 0xfffdf6, roughness: 0.9 }));
  rim.rotation.x = -Math.PI / 2; rim.position.y = 0.005;
  grp.add(rim);
  // A rolled-paper pin and a folded-paper flag.
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.5, 8), kit.mat('plastic'));
  pin.position.y = 0.75;
  grp.add(pin);
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26, 6, 2), new THREE.MeshStandardMaterial({ color: 0xff6a3d, side: THREE.DoubleSide, roughness: 0.9 }));
  cloth.position.set(0.21, 1.36, 0);
  grp.add(cloth);
  grp.userData.cloth = cloth;
  // A soft beacon ring so the cup reads from far away.
  const beacon = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.4, 40), new THREE.MeshBasicMaterial({ color: 0xff6a3d, transparent: true, opacity: 0.5, depthWrite: false }));
  beacon.rotation.x = -Math.PI / 2; beacon.position.y = 0.006;
  beacon.userData.noShadow = true;
  grp.add(beacon);
  return grp;
}

/* ── props ───────────────────────────────────────────────────────────────── */

function mesh(geo, mat) { return new THREE.Mesh(geo, mat); }

function plant(kit, s = 1) {
  const g = new THREE.Group();
  const pot = mesh(new THREE.CylinderGeometry(0.5 * s, 0.38 * s, 0.9 * s, 18), kit.mat('pot'));
  pot.position.y = 0.45 * s; g.add(pot);
  for (let i = 0; i < 9; i += 1) {
    const leaf = mesh(new THREE.ConeGeometry(0.18 * s, 1.4 * s, 4), kit.mat('plant'));
    const a = (i / 9) * Math.PI * 2;
    leaf.position.set(Math.cos(a) * 0.22 * s, 1.4 * s, Math.sin(a) * 0.22 * s);
    leaf.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
    g.add(leaf);
  }
  return g;
}

function panel(kit, w, h, tex, { emissive = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, emissive: emissive ? 0xffffff : 0x000000, emissiveMap: emissive ? tex : null, emissiveIntensity: emissive ? 0.6 : 0 });
  const p = mesh(new THREE.PlaneGeometry(w, h), m);
  p.userData.noShadow = true;
  return p;
}

function buildProp(kit, p, ctx) {
  const o = p.params || {};
  const g = new THREE.Group();
  const s = p.scale || 1;
  switch (p.name) {
    case 'plant': return plant(kit, s);
    case 'sign':
    case 'poster': {
      const t = textTexture(o.text || '', o.sub || '', { accent: p.name === 'poster' ? '#3a6fd8' : '#ff6a3d' });
      ctx.ownTextures.push(t);
      const pl = panel(kit, o.w || 6, o.h || 2, t);
      g.add(pl);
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
      const glass = mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: 0xcfe9f5, emissive: 0xbfe0f0, emissiveIntensity: 0.55, roughness: 0.2 }));
      g.add(glass);
      for (let i = -2; i <= 2; i += 1) { const bar = mesh(new THREE.BoxGeometry(0.25, h, 0.2), kit.mat('steelWall')); bar.position.x = (i * w) / 5; g.add(bar); }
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
      const glow = mesh(new THREE.PlaneGeometry(3.9, 2.3), kit.mat('screen')); glow.position.set(0, 2.6, 0.1); g.add(glow);
      const neck = mesh(new THREE.BoxGeometry(0.3, 1.3, 0.2), kit.mat('black')); neck.position.y = 0.7; g.add(neck);
      const foot = mesh(new THREE.BoxGeometry(1.4, 0.1, 0.9), kit.mat('black')); foot.position.y = 0.05; g.add(foot);
      return g;
    }
    case 'keyboard': {
      const k = mesh(new THREE.BoxGeometry(3.6, 0.18, 1.2), kit.mat('plastic')); k.position.y = 0.09; g.add(k);
      for (let i = 0; i < 4; i += 1) { const row = mesh(new THREE.BoxGeometry(3.3, 0.06, 0.18), kit.mat('ink')); row.position.set(0, 0.2, -0.4 + i * 0.26); g.add(row); }
      return g;
    }
    case 'paperStack': {
      for (let i = 0; i < 6; i += 1) { const sh = mesh(new THREE.BoxGeometry(2.1, 0.05, 2.9), kit.mat('paperWhite')); sh.position.y = 0.03 + i * 0.05; sh.rotation.y = (rnd() - 0.5) * 0.2; g.add(sh); }
      return g;
    }
    case 'mugDecor': {
      const m = mesh(new THREE.CylinderGeometry(0.45, 0.42, 0.95, 20), kit.mat('mugRed')); m.position.y = 0.475; g.add(m);
      return g;
    }
    case 'mugDetail': {
      const r = o.r || 0.45, h = o.h || 0.95;
      const handle = mesh(new THREE.TorusGeometry(h * 0.28, r * 0.12, 8, 20, Math.PI), kit.mat(o.mat || 'mugRed'));
      handle.position.set(r * 1.02, h * 0.55, 0); handle.rotation.z = -Math.PI / 2; g.add(handle);
      const coffee = mesh(new THREE.CircleGeometry(r * 0.9, 28), kit.mat('coffee')); coffee.rotation.x = -Math.PI / 2; coffee.position.y = h - 0.08; g.add(coffee);
      if (o.label) {
        const t = textTexture(o.label, '', { w: 512, h: 128, bg: '#fffdf6', accent: '#d8443a' }); ctx.ownTextures.push(t);
        const lab = mesh(new THREE.CylinderGeometry(r * 1.005, r * 1.005, h * 0.3, 28, 1, true, -0.9, 1.8), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }));
        lab.position.y = h * 0.55; lab.rotation.y = Math.PI * 0.5; g.add(lab);
      }
      return g;
    }
    case 'spill': {
      // The visible puddle matches the hazard circles exactly.
      const grp = new THREE.Group();
      grp.userData.keepRotation = true;
      for (const [x, z, r] of o.circles || []) {
        const d = mesh(new THREE.CircleGeometry(r, 40), kit.mat('spill'));
        d.rotation.x = -Math.PI / 2; d.position.set(x - p.at[0], 0, z - p.at[2]); d.userData.noShadow = true;
        grp.add(d);
      }
      const ring = new THREE.MeshBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.6, depthWrite: false });
      for (const [x, z, r] of o.circles || []) {
        const e = mesh(new THREE.RingGeometry(r - 0.04, r + 0.04, 48), ring);
        e.rotation.x = -Math.PI / 2; e.position.set(x - p.at[0], 0.002, z - p.at[2]); e.userData.noShadow = true;
        grp.add(e);
      }
      return grp;
    }
    case 'cooler': {
      const bottle = mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.9, 20), kit.mat('glass')); bottle.position.y = 0.95; g.add(bottle);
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
      const t = mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshStandardMaterial({ color: o.color === 'pink' ? 0xff9ec4 : 0xffe066, roughness: 0.9 }));
      g.add(t); return g;
    }
    case 'stickyRamp': return null;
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
        const l = mesh(new THREE.PlaneGeometry(o.w || 3, 0.03), new THREE.MeshBasicMaterial({ color: 0xc9bfae }));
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
      for (let i = 0; i < 4; i += 1) { const d = mesh(new THREE.TorusGeometry(0.32, 0.14, 8, 16), new THREE.MeshStandardMaterial({ color: [0xf0a0c0, 0xc58a52, 0xf3e3c3, 0x7a4a2a][i], roughness: 0.7 })); d.rotation.x = Math.PI / 2; d.position.set(-0.5 + (i % 2), 0.6, -0.5 + Math.floor(i / 2)); g.add(d); }
      return g;
    }
    case 'elevatorCabin': {
      const w = o.w || 14, d = o.d || 14.2;
      const rail = mesh(new THREE.BoxGeometry(w - 1.2, 0.2, 0.2), kit.mat('chrome'));
      rail.position.set(0, 8, (o.behind ? 1 : -1) * (d / 2 - 0.5)); g.add(rail);
      const light = mesh(new THREE.BoxGeometry(w * 0.6, 0.12, d * 0.5), kit.mat('light')); light.position.y = 23.6; g.add(light);
      // A warm cabin lamp so the ride reads as a lit little room, not a dark box.
      const lamp = new THREE.PointLight(0xfff0d6, 60, 30, 1.6);
      lamp.position.set(0, 14, 0); g.add(lamp);
      // Wood-look side panels and a strip of paper notices.
      for (const sx of [-1, 1]) {
        const pnl = mesh(new THREE.BoxGeometry(0.08, 6, d * 0.8), kit.mat('woodLight'));
        pnl.position.set(sx * (w / 2 - 0.36), 4, 0); g.add(pnl);
      }
      if (o.behind) {
        // The arrival cabin on floor two is drawn (not collided): walls, floor and back.
        const fl = mesh(new THREE.BoxGeometry(w, 0.4, d), kit.mat('cabinFloor')); fl.position.y = -0.2; g.add(fl);
        for (const sx of [-1, 1]) { const wl = mesh(new THREE.BoxGeometry(0.6, 24, d), kit.mat('cabinWall')); wl.position.set(sx * w / 2, 12, 0); g.add(wl); }
        const back = mesh(new THREE.BoxGeometry(w, 24, 0.6), kit.mat('cabinWall')); back.position.set(0, 12, d / 2); g.add(back);
      }
      const panelGeo = new THREE.BoxGeometry(0.9, 2.6, 0.1);
      const pn = mesh(panelGeo, kit.mat('steelWall')); pn.position.set(w / 2 - 0.4, 9, (o.behind ? -1 : 1) * (d / 2 - 1.6)); pn.rotation.y = Math.PI / 2; g.add(pn);
      return g;
    }
    case 'elevatorDoors': {
      const half = o.half || 4;
      const facing = o.facing || 1;
      const left = mesh(new THREE.BoxGeometry(half, 22, 0.25), kit.mat('steelDoor'));
      const right = mesh(new THREE.BoxGeometry(half, 22, 0.25), kit.mat('steelDoor'));
      left.position.set(-half / 2, 11, -0.6 * facing); right.position.set(half / 2, 11, -0.6 * facing);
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
      const rings = ['#fffdf6', '#ff6a3d', '#fffdf6', '#ff6a3d', '#2a2b3d'];
      rings.forEach((col, i) => { c2.fillStyle = col; c2.beginPath(); c2.arc(128, 128, 124 - i * 25, 0, Math.PI * 2); c2.fill(); });
      const tex = new THREE.CanvasTexture(t); tex.colorSpace = THREE.SRGBColorSpace; ctx.ownTextures.push(tex);
      const sq = mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, transparent: true }));
      sq.rotation.x = -Math.PI / 2; sq.userData.noShadow = true; g.add(sq);
      const edge = mesh(new THREE.RingGeometry(r * 1.38, r * 1.42, 4, 1), new THREE.MeshBasicMaterial({ color: 0x2a2b3d }));
      edge.rotation.x = -Math.PI / 2; edge.rotation.z = Math.PI / 4; edge.position.y = 0.002; g.add(edge);
      return g;
    }
    case 'elevatorPanel': {
      const b = mesh(new THREE.BoxGeometry(0.9, 2, 0.12), kit.mat('steelWall')); g.add(b);
      const btn = mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 16), new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffb000, emissiveIntensity: 0.8 }));
      btn.rotation.x = Math.PI / 2; btn.position.set(0, 0.3, 0.08); g.add(btn);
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
    case 'shredFill': return null;
    case 'copier': {
      const lid = mesh(new THREE.BoxGeometry(5.2, 0.5, 4.8), kit.mat('copier')); lid.position.y = 0.25; g.add(lid);
      const glass = mesh(new THREE.BoxGeometry(4.2, 0.05, 3.6), kit.mat('black')); glass.position.y = 0.52; g.add(glass);
      const tray = mesh(new THREE.BoxGeometry(2.6, 0.12, 3), kit.mat('plastic')); tray.position.set(3.4, -3.5, 0); g.add(tray);
      const lamp = mesh(new THREE.BoxGeometry(0.4, 0.2, 0.4), new THREE.MeshStandardMaterial({ color: 0x40ff80, emissive: 0x30ff70, emissiveIntensity: 1 }));
      lamp.position.set(-1.8, 0.6, 2.0); g.add(lamp);
      // Sheets that fly out of the copier now and then: pure comedy, no collision.
      const sheets = [];
      for (let i = 0; i < 4; i += 1) {
        const sh = mesh(new THREE.PlaneGeometry(1.4, 1.9), new THREE.MeshStandardMaterial({ color: 0xfffdf6, side: THREE.DoubleSide, roughness: 0.95 }));
        sh.visible = false; sh.userData.noShadow = true; g.add(sh); sheets.push(sh);
      }
      ctx.animated.push({ kind: 'copier', sheets, origin: new THREE.Vector3(3.4, -3.2, 0), t: 0 });
      return g;
    }
    case 'shelf':
    case 'bookshelf': {
      const frame = mesh(new THREE.BoxGeometry(2.2, 18, 12), kit.mat('woodDark')); frame.position.set(0.6, 9, 0); g.add(frame);
      for (let r = 0; r < 4; r += 1) {
        for (let i = 0; i < 10; i += 1) {
          const bk = mesh(new THREE.BoxGeometry(0.6, 2.4 + rnd() * 1.2, 0.9), new THREE.MeshStandardMaterial({ color: [0xd8443a, 0x3a6fd8, 0x2f9d6a, 0xf2b533, 0xe9e4da][i % 5], roughness: 0.8 }));
          bk.position.set(-0.55, 2 + r * 4.2, -5 + i * 1.05); g.add(bk);
        }
      }
      return g;
    }
    case 'drawerFronts': {
      const w = o.w || 20, h = o.h || 1;
      const face = mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: 0x9aa6b0, roughness: 0.4, metalness: 0.4 }));
      face.position.set(0, h / 2, 0.01); g.add(face);
      for (const x of [-w / 4, w / 4]) { const hd = mesh(new THREE.BoxGeometry(1.6, 0.18, 0.2), kit.mat('chrome')); hd.position.set(x, h / 2, 0.1); g.add(hd); }
      return g;
    }
    case 'cabinetFaces': {
      const L = o.length || 80; const side = o.side || 1;
      for (let z = -L / 2 + 4; z < L / 2; z += 8) {
        for (let y = 2.5; y < 24; y += 5.5) {
          const hd = mesh(new THREE.BoxGeometry(0.2, 0.25, 1.8), kit.mat('chrome')); hd.position.set(side * 0.1, y, z); g.add(hd);
          const lab = mesh(new THREE.PlaneGeometry(1.2, 0.6), kit.mat('paperWhite')); lab.position.set(side * 0.02, y + 0.8, z); lab.rotation.y = side * Math.PI / 2; g.add(lab);
        }
      }
      return g;
    }
    case 'vent': {
      const f = mesh(new THREE.BoxGeometry(o.w || 6, o.h || 2.5, 0.2), kit.mat('steelWall')); g.add(f);
      for (let i = 0; i < 7; i += 1) { const sl = mesh(new THREE.BoxGeometry((o.w || 6) - 0.4, 0.12, 0.3), kit.mat('metal')); sl.position.set(0, -1 + i * 0.33, 0.1); sl.rotation.x = 0.5; g.add(sl); }
      return g;
    }
    case 'streamers': {
      const ribbons = [];
      for (let i = 0; i < (o.count || 5); i += 1) {
        const rb = mesh(new THREE.PlaneGeometry(o.length || 3, 0.22, 8, 1), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xff6a3d : 0xffd23f, side: THREE.DoubleSide, roughness: 0.9 }));
        rb.position.set((o.length || 3) / 2, -0.9 + i * 0.45, 0); rb.userData.noShadow = true;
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
    case 'tableDressing': {
      const L = o.length || 40;
      for (let i = 0; i < 6; i += 1) {
        const z = -L / 2 + 4 + i * (L - 8) / 5;
        for (const sx of [-1, 1]) {
          const doc = mesh(new THREE.BoxGeometry(2.1, 0.03, 2.9), kit.mat('paperWhite')); doc.position.set(sx * 3.4, 0.02, z); doc.rotation.y = (rnd() - 0.5) * 0.3; g.add(doc);
          const gl = mesh(new THREE.CylinderGeometry(0.35, 0.3, 1.1, 14), kit.mat('glass')); gl.position.set(sx * 1.8, 0.55, z + 1.2); g.add(gl);
        }
      }
      const pitcher = mesh(new THREE.CylinderGeometry(0.6, 0.7, 2.2, 16), kit.mat('glass')); pitcher.position.y = 1.1; g.add(pitcher);
      return g;
    }
    case 'papers': {
      g.userData.keepRotation = true;
      for (let i = 0; i < (o.count || 3); i += 1) {
        const sh = mesh(new THREE.BoxGeometry(2.1, 0.01, 2.9), kit.mat('paperWhite'));
        sh.position.set((rnd() - 0.5) * (o.spread || 3), 0.005, (rnd() - 0.5) * (o.spread || 3) * 2); sh.rotation.y = rnd() * Math.PI;
        g.add(sh);
      }
      return g;
    }
    case 'bookSpines': {
      const w = o.w || 20, h = o.h || 0.6;
      for (let i = 0; i < 12; i += 1) {
        const sp = mesh(new THREE.BoxGeometry(w / 12 - 0.05, h, 0.06), new THREE.MeshStandardMaterial({ color: [0x7a2e2e, 0x2e4a7a, 0x2e6a4a, 0x8a6a2e][i % 4], roughness: 0.7 }));
        sp.position.set(-w / 2 + (i + 0.5) * (w / 12), h / 2, 0.03); g.add(sp);
      }
      return g;
    }
    case 'inboxLabel': {
      const t = textTexture(o.text || 'IN', '', { w: 256, h: 128, accent: '#ffd23f' }); ctx.ownTextures.push(t);
      const pl = panel(kit, 1.2, 0.5, t); pl.position.set(0, 0.24, 1.6); g.add(pl);
      // paper lining inside the tray
      for (let i = 0; i < 3; i += 1) {
        const sh = mesh(new THREE.PlaneGeometry(2.6, 2.4), new THREE.MeshStandardMaterial({ color: 0xfffdf6, roughness: 0.95 }));
        sh.rotation.x = -Math.PI / 2; sh.rotation.z = (i - 1) * 0.08; sh.position.y = 0.045 + i * 0.002; sh.userData.noShadow = true; g.add(sh);
      }
      return g;
    }
    case 'deskLamp': {
      const base = mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.2, 16), kit.mat('brass')); base.position.y = 0.1; g.add(base);
      const arm = mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 8), kit.mat('brass')); arm.position.y = 1.6; g.add(arm);
      const shade = mesh(new THREE.ConeGeometry(0.9, 1.0, 16, 1, true), new THREE.MeshStandardMaterial({ color: 0x2f6a4a, side: THREE.DoubleSide })); shade.position.y = 3.1; g.add(shade);
      return g;
    }
    case 'globe': {
      const gl = mesh(new THREE.SphereGeometry(1.4, 24, 16), new THREE.MeshStandardMaterial({ color: 0x4f7fc9, roughness: 0.6 })); gl.position.y = 1.4; g.add(gl);
      const ring = mesh(new THREE.TorusGeometry(1.55, 0.06, 6, 32), kit.mat('brass')); ring.position.y = 1.4; ring.rotation.y = 0.4; g.add(ring);
      ctx.animated.push({ kind: 'spin', obj: gl });
      return g;
    }
    case 'confetti': return null;
    default:
      return null;
  }
}

/** Per-frame decoration: flags, streamers, copier sheets, the globe. */
export function animateArt(animated, dt, time) {
  for (const a of animated) {
    if (a.kind === 'flag' && a.obj) a.obj.rotation.y = Math.sin(time * 2.1) * 0.35;
    else if (a.kind === 'streamers') a.ribbons.forEach((r, i) => { r.rotation.x = Math.sin(time * 9 + i) * 0.5; r.position.y = -0.9 + i * 0.45 + Math.sin(time * 6 + i) * 0.05; });
    else if (a.kind === 'draft') a.arrows.forEach((r, i) => { r.material.opacity = 0.3 + 0.3 * (0.5 + 0.5 * Math.sin(time * 3 - i)); });
    else if (a.kind === 'spin') a.obj.rotation.y += dt * 0.3;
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

export { textTexture };
