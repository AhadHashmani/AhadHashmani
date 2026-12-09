/**
 * Paper League Golf — office set pieces and signage for the course art.
 *
 * Every builder returns a Group in prop-local space (the caller positions it
 * at the prop's `at` and turns it by its yaw). Shapes are simple and flat
 * coloured; the course's merged ink outline picks up their silhouettes.
 * Anything drawn here that a ball can hit is drawn from the same numbers the
 * course gives the physics (the broken mug, its handle, the inbox tray).
 */

/** The broken mug's slogan, printed beside the Paper League mark. */
export const MUG_SLOGAN = "I CAN'T HANDLE THIS";

/** The Paper League mark (the top-bar brand): an orange rounded tile, ink border, white scissors. */
export function drawPaperLeagueMark(ctx, x, y, size) {
  const r = size * 0.3;
  ctx.save();
  ctx.translate(x, y);
  const rr = (w, h, rad) => {
    ctx.beginPath();
    ctx.moveTo(rad, 0); ctx.lineTo(w - rad, 0); ctx.quadraticCurveTo(w, 0, w, rad);
    ctx.lineTo(w, h - rad); ctx.quadraticCurveTo(w, h, w - rad, h);
    ctx.lineTo(rad, h); ctx.quadraticCurveTo(0, h, 0, h - rad);
    ctx.lineTo(0, rad); ctx.quadraticCurveTo(0, 0, rad, 0); ctx.closePath();
  };
  // drop shadow
  ctx.fillStyle = 'rgba(42,43,61,0.25)'; ctx.translate(0, size * 0.1); rr(size, size, r); ctx.fill(); ctx.translate(0, -size * 0.1);
  const g = ctx.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, '#ff6a3d'); g.addColorStop(1, '#d94a22');
  ctx.fillStyle = g; rr(size, size, r); ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.08); ctx.strokeStyle = '#2a2b3d'; ctx.stroke();
  // scissors (✂), drawn so it never depends on a font
  ctx.translate(size / 2, size / 2);
  ctx.rotate(-Math.PI / 4);
  const s = size / 100;
  ctx.strokeStyle = '#ffffff'; ctx.fillStyle = '#ffffff'; ctx.lineCap = 'round';
  ctx.lineWidth = 7 * s;
  for (const sy of [-1, 1]) {
    ctx.beginPath(); ctx.arc(-22 * s, sy * 12 * s, 9 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-14 * s, sy * 8 * s); ctx.lineTo(30 * s, -sy * 7 * s); ctx.lineWidth = 8 * s; ctx.stroke(); ctx.lineWidth = 7 * s;
  }
  ctx.beginPath(); ctx.arc(2 * s, 0, 4 * s, 0, Math.PI * 2); ctx.fillStyle = '#d94a22'; ctx.fill();
  ctx.restore();
}

function canvasTex(THREE, w, h, draw, ctx0) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  ctx0.ownTextures.push(t);
  return t;
}

/** A hand-lettered sticky note: the office's signposts. */
function stickyTexture(THREE, text, color, ctx0) {
  return canvasTex(THREE, 256, 256, (x, w, h) => {
    x.fillStyle = color === 'pink' ? '#ff9ec4' : color === 'blue' ? '#9ed2ff' : '#ffe066'; x.fillRect(0, 0, w, h);
    x.fillStyle = 'rgba(0,0,0,0.08)'; x.fillRect(0, 0, w, 34);
    x.fillStyle = '#2a2b3d'; x.textAlign = 'center'; x.textBaseline = 'middle';
    const lines = String(text).split('\n');
    const fs = lines.length > 1 ? 58 : 70;
    x.font = `900 ${fs}px "Baloo 2", "Comic Sans MS", system-ui, sans-serif`;
    lines.forEach((l, i) => x.fillText(l, w / 2, h / 2 + 12 + (i - (lines.length - 1) / 2) * fs * 1.02, w - 24));
  }, ctx0);
}

/** A curved strip on a cylinder of radius R around +z, from angle a0 to a1 (0 = up, +π/2 = +x… in mug space: front), s0..s1 along the axis. */
function cylStrip(THREE, R, a0, a1, s0, s1, nA = 16) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nA; j += 1) {
    const a = a0 + (a1 - a0) * (j / nA);
    for (let i = 0; i <= 1; i += 1) {
      const s = i ? s1 : s0;
      pos.push(-Math.sin(a) * R, Math.cos(a) * R, s);
      uv.push(i, 1 - j / nA);
    }
  }
  for (let j = 0; j < nA; j += 1) { const a = j * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * The broken mug shell from the course's staves: stave i spans angles
 * θi ± π/n and runs from the base (s = 0) to ends[i] along the axis. Drawn in
 * the mug's own frame (axis = +z, base centre at the origin, axis height R).
 */
function brokenMugShell(THREE, o) {
  const { R, thick, n, ends } = o;
  const Ri = R - thick;
  const outer = [], inner = [], edge = [];
  const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
  const P = (r, th, s) => [-Math.sin(th) * r, R + Math.cos(th) * r, s];
  const sub = 3;
  for (let i = 0; i < n; i += 1) {
    const th = (i / n) * Math.PI * 2, e = ends[i];
    for (let k = 0; k < sub; k += 1) {
      const t0 = th - Math.PI / n + (k / sub) * (2 * Math.PI / n), t1 = t0 + (2 * Math.PI / n) / sub;
      quad(outer, P(R, t0, 0), P(R, t1, 0), P(R, t1, e), P(R, t0, e));
      quad(inner, P(Ri, t1, 0.18), P(Ri, t0, 0.18), P(Ri, t0, e), P(Ri, t1, e));
      // the broken (or clean) rim at the end of this stave: bare ceramic
      quad(edge, P(R, t0, e), P(R, t1, e), P(Ri, t1, e), P(Ri, t0, e));
    }
    // the jagged side where the neighbour is shorter
    const tn = th + Math.PI / n, en = ends[(i + 1) % n];
    if (Math.abs(en - e) > 1e-3) {
      const lo = Math.min(e, en), hi = Math.max(e, en);
      quad(edge, P(Ri, tn, lo), P(R, tn, lo), P(R, tn, hi), P(Ri, tn, hi));
    }
  }
  const geo = (arr) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); return g; };
  const base = new THREE.CircleGeometry(R, 40); base.rotateY(Math.PI); base.translate(0, R, 0);
  const floorIn = new THREE.CircleGeometry(Ri, 40); floorIn.translate(0, R, 0.18);
  return { outer: geo(outer), inner: geo(inner), edge: geo(edge), base, floorIn };
}

export function buildOfficeProp(kit, p, ctx, H) {
  const { THREE, mesh, panel, textTexture } = H;
  const o = p.params || {};
  const g = new THREE.Group();
  switch (p.name) {
    case 'stickySign': {
      // A big sticky note as a sign: on a wall, flat on a surface, or on a little paper easel.
      const t = stickyTexture(THREE, o.text || '', o.color, ctx);
      const note = mesh(new THREE.PlaneGeometry(1.6, 1.6), kit.toon({ map: t, side: THREE.DoubleSide }));
      note.userData.noShadow = true;
      if (o.wall) { note.position.z = 0.02; g.add(note); return g; }
      if (o.flat) { note.rotation.x = -Math.PI / 2; note.position.y = 0.01; g.add(note); return g; }
      note.position.y = 1.6; note.rotation.x = -0.12; g.add(note);
      const stick = mesh(kit.geo('easel', () => new THREE.BoxGeometry(0.1, 1.0, 0.1)), kit.mat('ink')); stick.position.set(0, 0.5, -0.05); g.add(stick);
      const foot = mesh(kit.geo('easelFoot', () => new THREE.BoxGeometry(0.9, 0.06, 0.5)), kit.mat('ink')); foot.position.y = 0.03; g.add(foot);
      return g;
    }
    case 'camberChevrons': {
      // Painted chevrons on the banked corner: they read the camber's fall line.
      g.userData.keepRotation = true;
      const sh = new THREE.Shape();
      sh.moveTo(-0.7, 0); sh.lineTo(0, 0.6); sh.lineTo(0.7, 0); sh.lineTo(0.7, 0.35); sh.lineTo(0, 0.95); sh.lineTo(-0.7, 0.35);
      const m = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      const hole = ctx.hole;
      const hf = hole.prims.filter((q) => q.prim === 'heightfield');
      const height = (x, z) => {
        for (const c of hf) {
          const fx = (x - c.x0) / c.cell, fz = (z - c.z0) / c.cell;
          if (fx < 0 || fz < 0 || fx > c.nx || fz > c.nz) continue;
          const ix = Math.min(c.nx - 1, Math.floor(fx)), iz = Math.min(c.nz - 1, Math.floor(fz));
          const u = fx - ix, w = fz - iz, W = c.nx + 1;
          const ha = c.h[iz * W + ix], hb = c.h[iz * W + ix + 1], hc = c.h[(iz + 1) * W + ix], hd = c.h[(iz + 1) * W + ix + 1];
          return u >= w ? ha + (hb - ha) * u + (hd - hb) * w : ha + (hc - ha) * w + (hd - hc) * u;
        }
        return 0;
      };
      for (const [lx, lz] of o.pts || []) {
        const x = p.at[0] + lx, z = p.at[2] + lz;
        const a = mesh(new THREE.ShapeGeometry(sh), m);
        a.rotation.x = -Math.PI / 2; a.rotation.z = Math.atan2(lx, -lz) + Math.PI / 2;
        a.position.set(lx, height(x, z) + 0.02, lz);
        a.scale.setScalar(1.8);
        a.userData.noShadow = true; a.userData.noOutline = true;
        g.add(a);
      }
      return g;
    }
    case 'brokenMug': {
      // Drawn in mug space (axis +z), turned by the prop yaw so it matches the staves exactly.
      const shell = brokenMugShell(THREE, o);
      const red = kit.mat('mugRed'), cer = kit.mat('ceramic');
      g.add(mesh(shell.outer, red), mesh(shell.base, red));
      const inside = mesh(shell.inner, cer); inside.userData.noOutline = true; g.add(inside);
      const fl = mesh(shell.floorIn, cer); fl.userData.noOutline = true; g.add(fl);
      const edges = mesh(shell.edge, kit.toon({ color: 0xfaf3e6, side: THREE.DoubleSide })); g.add(edges);
      // Coffee dregs inside, running to the mouth.
      const dregs = mesh(new THREE.PlaneGeometry(o.R * 0.9, o.len - 0.4), kit.mat('coffee'));
      dregs.rotation.x = -Math.PI / 2; dregs.position.set(0, o.thick + 0.012, o.len / 2 + 0.1); dregs.userData.noOutline = true; dregs.userData.noShadow = true; g.add(dregs);
      // The label on the face toward the tee: the Paper League mark and "I CAN'T HANDLE THIS".
      const tex = textTex(THREE, ctx, (x, w, h) => {
        x.fillStyle = '#fffdf6'; x.fillRect(0, 0, w, h);
        x.strokeStyle = '#2a2b3d'; x.lineWidth = 10; x.strokeRect(5, 5, w - 10, h - 10);
        drawPaperLeagueMark(x, 36, 46, 190);
        x.fillStyle = '#2a2b3d'; x.textBaseline = 'middle';
        x.font = '900 34px "Baloo 2", system-ui, sans-serif'; x.fillText('PAPER LEAGUE', 30, 282, 220);
        x.font = '900 98px "Baloo 2", system-ui, sans-serif';
        const [l1, l2] = MUG_SLOGAN.split(' HANDLE');
        x.fillText(l1, 280, 110, w - 310);
        x.fillStyle = '#d8443a';
        x.fillText(`HANDLE${l2}`, 280, 222, w - 310);
        x.strokeStyle = '#2a2b3d'; x.lineWidth = 5; x.beginPath(); x.moveTo(282, 280); x.lineTo(w - 40, 280); x.stroke();
      }, 1024, 320);
      const label = mesh(cylStrip(THREE, o.R + 0.012, Math.PI * 0.3, Math.PI * 0.74, 0.35, o.len - 0.35), kit.toon({ map: tex }));
      label.position.y = o.R; label.userData.noShadow = true; label.userData.noOutline = true;
      g.add(label);
      // Crack lines running away from the chipped bite.
      const crackM = kit.ink;
      for (const [a0, s0, len] of [[0.9, o.len - 1.6, 1.6], [-1.9, o.len - 2.2, 1.4], [0.6, o.len - 2.6, 1.2]]) {
        const pts = [];
        for (let k = 0; k <= 6; k += 1) {
          const a = a0 + Math.sin(k * 2.1) * 0.05 + k * 0.02, s = s0 - k * (len / 6);
          pts.push(new THREE.Vector3(-Math.sin(a) * (o.R + 0.02), o.R + Math.cos(a) * (o.R + 0.02), s));
        }
        g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), crackM));
      }
      return g;
    }
    case 'mugShards': {
      const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0.9, 0.15); sh.lineTo(0.35, 0.7); sh.closePath();
      const geo = kit.geo('shard', () => new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: false }));
      for (const [x, z, rot] of o.pts || []) {
        const s = mesh(geo, [kit.mat('mugRed'), kit.mat('ceramic')]);
        s.rotation.set(-Math.PI / 2, 0, rot);
        s.position.set(x, 0.05, z);
        s.userData.noOutline = true;
        g.add(s);
        const edge = new THREE.LineSegments(kit.geo('shardEdge', () => new THREE.EdgesGeometry(geo)), kit.ink);
        edge.rotation.copy(s.rotation); edge.position.copy(s.position); g.add(edge);
      }
      return g;
    }
    case 'mugHandle': {
      // Exactly the capsule chain the physics uses, with broken ceramic ends.
      const r = o.r || 0.26;
      const pts = (o.pts || []).map(([x, z]) => new THREE.Vector3(x * (o.sx || 1), r, z * (o.sz || 1)));
      for (let i = 1; i < pts.length; i += 1) {
        const a = pts[i - 1], b = pts[i];
        const seg = mesh(new THREE.CapsuleGeometry(r, a.distanceTo(b), 4, 12), kit.mat('mugRed'));
        seg.position.copy(a).add(b).multiplyScalar(0.5);
        seg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        seg.userData.noOutline = true;
        g.add(seg);
      }
      // Bare ceramic where it snapped off.
      for (const e of [pts[0], pts[pts.length - 1]]) {
        const cap = mesh(kit.geo('handleCap', () => new THREE.SphereGeometry(r * 1.02, 12, 8)), kit.mat('ceramic'));
        cap.position.copy(e); cap.scale.set(1, 1, 0.5); cap.userData.noOutline = true; g.add(cap);
      }
      return g;
    }
    case 'wetFloor': {
      // The yellow A-frame "caution" sign.
      const t = canvasTex(THREE, 128, 192, (x, w, h) => {
        x.fillStyle = '#ffd23f'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#2a2b3d'; x.beginPath(); x.moveTo(w / 2, 22); x.lineTo(w - 18, 96); x.lineTo(18, 96); x.closePath(); x.fill();
        x.fillStyle = '#ffd23f'; x.font = '900 46px system-ui'; x.textAlign = 'center'; x.fillText('!', w / 2, 88);
        x.fillStyle = '#2a2b3d'; x.font = '900 26px "Baloo 2", system-ui'; x.fillText('WET', w / 2, 136); x.fillText('FLOOR', w / 2, 166);
      }, ctx);
      const m = kit.toon({ map: t, side: THREE.DoubleSide });
      for (const sz of [-1, 1]) {
        const pane = mesh(kit.geo('wetPane', () => new THREE.PlaneGeometry(1.2, 1.9)), m);
        pane.position.set(0, 0.92, sz * 0.32); pane.rotation.x = sz * 0.34; g.add(pane);
      }
      return g;
    }
    case 'doorTracks': {
      const half = o.half || 4;
      for (const dz of [-0.12, 0.12]) {
        const tr = mesh(new THREE.BoxGeometry(half * 2, 0.012, 0.06), kit.mat('ink'));
        tr.position.set(0, 0.006, dz); tr.userData.noShadow = true; tr.userData.noOutline = true; g.add(tr);
      }
      return g;
    }
    case 'inboxTray': {
      // Paper lining with the cup cut through it, and the tray's "IN" label.
      const w = o.w || 3.4, d = o.d || 3.4;
      const [cx, , cr] = o.cup || [0, 0, 0.22];
      const sh = new THREE.Shape();
      sh.moveTo(-w / 2 + 0.2, -d / 2 + 0.2); sh.lineTo(w / 2 - 0.2, -d / 2 + 0.2); sh.lineTo(w / 2 - 0.2, d / 2 - 0.2); sh.lineTo(-w / 2 + 0.2, d / 2 - 0.2); sh.closePath();
      const hp = new THREE.Path(); hp.absarc(cx, 0, cr + 0.05, 0, Math.PI * 2, true); sh.holes.push(hp);
      const lining = mesh(new THREE.ShapeGeometry(sh, 24), kit.mat('paperWhite'));
      lining.rotation.x = -Math.PI / 2; lining.position.y = 0.006; lining.userData.noShadow = true; lining.userData.noOutline = true; g.add(lining);
      const t = textTexture(o.text || 'IN', '', { w: 256, h: 128, accent: '#ffd23f' }); ctx.ownTextures.push(t);
      const pl = panel(kit, 1.2, 0.5, t); pl.position.set(0, 0.25, -1.61); g.add(pl);
      return g;
    }
    case 'documentRamp': {
      // Printed lines and a dog-eared fold on the giant document ramp.
      g.userData.keepRotation = true;
      const [ax, az, ay] = o.a, [bx, bz, by] = o.b; // ramp ends are [x, z, y]
      const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
      const yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(by - ay, L);
      const t = canvasTex(THREE, 256, 1024, (x, w, h) => {
        x.clearRect(0, 0, w, h);
        x.fillStyle = 'rgba(42,43,61,0.5)';
        x.font = '900 40px "Baloo 2", system-ui'; x.fillText('AGENDA', 20, 980);
        for (let y = 60; y < 920; y += 34) x.fillRect(20, y, 120 + ((y * 7) % 90), 8);
        x.fillStyle = 'rgba(216,68,58,0.8)'; x.fillRect(0, 0, w, 10);
      }, ctx);
      const sheet = mesh(new THREE.PlaneGeometry(o.w * 0.86, Math.hypot(L, by - ay) * 0.96), kit.toon({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
      const grp = new THREE.Group();
      const [ox, oz] = ctx.hole.origin; // ramp ends are hole-local
      grp.position.set((ax + bx) / 2 + ox - p.at[0], (ay + by) / 2 + 0.03, (az + bz) / 2 + oz - p.at[2]);
      grp.rotation.set(pitch, yaw, 0, 'YXZ');
      sheet.rotation.x = -Math.PI / 2; sheet.userData.noShadow = true; sheet.userData.noOutline = true;
      grp.add(sheet);
      g.add(grp);
      return g;
    }
    case 'laptop': {
      const w = o.w || 3.8, d = o.d || 2.8;
      const keys = mesh(new THREE.PlaneGeometry(w * 0.86, d * 0.5), kit.mat('ink'));
      keys.rotation.x = -Math.PI / 2; keys.position.set(0, 0.002, -0.15); keys.userData.noOutline = true; g.add(keys);
      const pad = mesh(new THREE.PlaneGeometry(w * 0.3, d * 0.22), kit.mat('steelWall'));
      pad.rotation.x = -Math.PI / 2; pad.position.set(0, 0.003, d * 0.33); pad.userData.noOutline = true; g.add(pad);
      const t = canvasTex(THREE, 512, 288, (x, w2, h2) => {
        x.fillStyle = '#1f2a40'; x.fillRect(0, 0, w2, h2);
        x.fillStyle = '#2f9d6a'; x.fillRect(40, 190, 60, 60); x.fillStyle = '#ffd23f'; x.fillRect(120, 140, 60, 110); x.fillStyle = '#ff6a3d'; x.fillRect(200, 80, 60, 170);
        x.fillStyle = '#fffdf6'; x.font = '900 40px "Baloo 2", system-ui'; x.fillText('Q4 TARGETS', 290, 70);
        x.font = '700 26px system-ui'; x.fillText('(aspirational)', 296, 112);
      }, ctx);
      const scr = mesh(new THREE.PlaneGeometry(w * 0.86, 1.7), kit.toon({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.45 }));
      scr.position.set(0, 0.95, -d / 2 - 0.12); scr.rotation.x = -0.18; scr.userData.noOutline = true; g.add(scr);
      return g;
    }
    case 'documents': {
      g.userData.keepRotation = true;
      const t = canvasTex(THREE, 256, 352, (x, w, h) => {
        x.fillStyle = '#fffdf6'; x.fillRect(0, 0, w, h);
        x.fillStyle = 'rgba(42,43,61,0.45)';
        x.font = '900 30px "Baloo 2", system-ui'; x.fillText('TERMS', 22, 44);
        for (let y = 80; y < h - 40; y += 22) x.fillRect(22, y, 140 + ((y * 13) % 70), 6);
        x.strokeStyle = '#3a6fd8'; x.lineWidth = 4; x.beginPath(); x.moveTo(150, h - 40); x.bezierCurveTo(170, h - 70, 200, h - 10, 230, h - 44); x.stroke();
      }, ctx);
      const m = kit.toon({ map: t });
      for (const [x, z, rot] of o.pts || []) {
        const d = mesh(kit.geo('doc', () => new THREE.PlaneGeometry(2.1, 2.9)), m);
        d.rotation.set(-Math.PI / 2, 0, rot); d.position.set(x, 0.004, z); d.userData.noShadow = true; g.add(d);
      }
      return g;
    }
    case 'valleyArrows': {
      g.userData.keepRotation = true;
      const hf = ctx.hole.prims.find((q) => q.prim === 'heightfield');
      const m = new THREE.MeshBasicMaterial({ color: 0x3a6fd8, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      const sh = new THREE.Shape(); sh.moveTo(-0.5, 0); sh.lineTo(0, 0.7); sh.lineTo(0.5, 0); sh.lineTo(0.2, 0); sh.lineTo(0.2, -0.6); sh.lineTo(-0.2, -0.6); sh.lineTo(-0.2, 0);
      for (let z = o.from; z >= o.to; z -= 5.5) {
        const wz = ctx.hole.origin[1] + z;
        let y = 2;
        if (hf) {
          const fx = (p.at[0] - hf.x0) / hf.cell, fz = (wz - hf.z0) / hf.cell;
          const ix = Math.max(0, Math.min(hf.nx, Math.round(fx))), iz = Math.max(0, Math.min(hf.nz, Math.round(fz)));
          y = hf.h[iz * (hf.nx + 1) + ix];
        }
        const a = mesh(new THREE.ShapeGeometry(sh), m);
        a.rotation.x = -Math.PI / 2; a.position.set(0, y + 0.03, wz - p.at[2]); a.userData.noOutline = true; a.userData.noShadow = true;
        g.add(a);
      }
      return g;
    }
    case 'envelopeFan': {
      for (let i = 0; i < 5; i += 1) {
        const e = mesh(kit.geo('env', () => new THREE.BoxGeometry(1.8, 0.03, 1.1)), kit.mat('envelope'));
        e.position.set(-1 + i * 0.5, 0.02 + i * 0.03, (i % 2) * 0.3); e.rotation.y = -0.5 + i * 0.25; g.add(e);
      }
      return g;
    }
    case 'pigeonFaces': {
      // Pigeonhole fronts with paper in the slots, on both faces of each sorter.
      for (const x of o.xs || []) {
        for (const sx of [-1, 1]) {
          const t = mesh(new THREE.PlaneGeometry(o.d || 28, o.h || 9), kit.mat('pigeonhole'));
          t.position.set(x + sx * 0.71, (o.h || 9) / 2, 0); t.rotation.y = sx * Math.PI / 2; t.userData.noShadow = true; t.userData.noOutline = true;
          const uv = t.geometry.attributes.uv; for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * (o.d || 28) / 4.5, uv.getY(i) * (o.h || 9) / 4.5);
          g.add(t);
        }
      }
      return g;
    }
    case 'mailCart': {
      const bin = mesh(new THREE.BoxGeometry(3.0, 1.2, 4.6), kit.mat('cart')); bin.position.y = 0.6; g.add(bin);
      for (let i = 0; i < 6; i += 1) { const e = mesh(kit.geo('env', () => new THREE.BoxGeometry(1.8, 0.03, 1.1)), kit.mat('envelope')); e.position.set(-0.6 + (i % 2) * 1.0, 1.24 + i * 0.03, -1.4 + i * 0.5); e.rotation.y = i * 0.4; g.add(e); }
      const handle = mesh(new THREE.BoxGeometry(2.6, 0.16, 0.16), kit.mat('chrome')); handle.position.set(0, 1.6, 2.5); g.add(handle);
      return g;
    }
    case 'bigMonitor': {
      const t = canvasTex(THREE, 1024, 512, (x, w, h) => {
        x.fillStyle = '#163a66'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#fffdf6'; x.font = '900 72px "Baloo 2", system-ui'; x.fillText('CONNECTION LOST', 70, 140);
        x.font = '700 40px system-ui'; x.fillText('Please check your cables.', 74, 210);
        x.fillStyle = '#ffd23f'; x.fillRect(74, 280, 420, 26); x.fillStyle = 'rgba(255,255,255,0.25)'; x.fillRect(74, 280, 880, 26);
        x.font = '900 120px system-ui'; x.fillStyle = '#fffdf6'; x.fillText(':(', 820, 440);
      }, ctx);
      const scr = mesh(new THREE.PlaneGeometry(o.w || 14, o.h || 7), kit.toon({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.5 }));
      scr.userData.noShadow = true; scr.userData.noOutline = true; g.add(scr);
      return g;
    }
    case 'router': {
      for (let i = 0; i < 2; i += 1) { const ant = mesh(kit.geo('antenna', () => new THREE.CylinderGeometry(0.08, 0.08, 1.8, 8)), kit.mat('black')); ant.position.set(-0.8 + i * 1.6, 0.9, -0.9); ant.rotation.z = (i ? -1 : 1) * 0.25; g.add(ant); }
      for (let i = 0; i < 5; i += 1) { const led = mesh(kit.geo('led', () => new THREE.BoxGeometry(0.16, 0.1, 0.05)), kit.toon({ color: 0x40ff80, emissive: 0x30ff70, emissiveIntensity: i % 2 ? 1 : 0.3 })); led.position.set(-1.2 + i * 0.6, -0.5, 1.62); led.userData.noOutline = true; g.add(led); }
      return g;
    }
    case 'cableSpaghetti': {
      const w = o.w || 10;
      for (let k = 0; k < 4; k += 1) {
        const pts = [];
        for (let i = 0; i <= 10; i += 1) pts.push(new THREE.Vector3(-w / 2 + (i / 10) * w, 0.08 + Math.abs(Math.sin(i * 1.3 + k)) * 0.15, Math.sin(i * 0.9 + k * 1.7) * 0.6));
        const tube = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.07, 6), kit.mat(['cable', 'cableBlue', 'cableRed', 'cable'][k]));
        tube.userData.noOutline = true; g.add(tube);
      }
      return g;
    }
    case 'supplyShelf': {
      // Shelf boards with boxes of toner, paper and pens; faces the room on `side`.
      const len = o.len || 12, h = o.h || 9, side = o.side || 1;
      const boxGeo = kit.geo('supplyBox', () => new THREE.BoxGeometry(1.2, 1.1, 1.5));
      for (let y = 0.8; y < h - 0.5; y += 2.2) {
        const board = mesh(new THREE.BoxGeometry(0.2, 0.1, len), kit.mat('shelfUnit')); board.position.set(side * 0.1, y, 0); board.userData.noOutline = true; g.add(board);
        for (let z = -len / 2 + 1; z < len / 2 - 0.6; z += 1.6) {
          if ((Math.floor(z * 3 + y * 7) % 5) === 0) continue;
          const b = mesh(boxGeo, kit.mat(['toner', 'cardboard', 'folderBlue', 'paperWhite', 'folderRed'][Math.abs(Math.floor(z + y)) % 5]));
          b.position.set(side * 0.8, y + 0.6, z); g.add(b);
        }
      }
      return g;
    }
    case 'reamEdge': {
      // The landing's front face: stacked reams with their wrappers.
      const w = o.w || 28;
      const n = Math.round(w / 2.1);
      for (let i = 0; i < n; i += 1) {
        const wrap = mesh(new THREE.PlaneGeometry(w / n - 0.04, 0.2), kit.mat(i % 2 ? 'folderBlue' : 'folderRed'));
        wrap.position.set(-w / 2 + (i + 0.5) * (w / n), (o.h || 0.9) * 0.55, 0.012); wrap.userData.noOutline = true; g.add(wrap);
      }
      return g;
    }
    case 'tonerCart': {
      const t = textTexture('TONER', 'empty. again.', { w: 512, h: 192, accent: '#2a2b3d' }); ctx.ownTextures.push(t);
      const pl = panel(kit, 2.2, 0.8, t); pl.position.set(0, 0.6, 0.82); g.add(pl);
      return g;
    }
    case 'exitSign': {
      const t = canvasTex(THREE, 512, 192, (x, w, h) => {
        x.fillStyle = '#1f8a4c'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#ffffff'; x.font = '900 120px "Baloo 2", system-ui'; x.textBaseline = 'middle'; x.fillText('EXIT', 40, h / 2 + 6);
        x.beginPath(); x.moveTo(380, 60); x.lineTo(470, h / 2); x.lineTo(380, h - 60); x.closePath(); x.fill();
      }, ctx);
      const box = mesh(new THREE.BoxGeometry(3.6, 1.4, 0.4), kit.mat('plastic')); g.add(box);
      const face = mesh(new THREE.PlaneGeometry(3.3, 1.2), kit.toon({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.6 }));
      face.position.z = 0.21; face.userData.noOutline = true; g.add(face);
      return g;
    }
    case 'doorHardware': {
      const knob = mesh(new THREE.SphereGeometry(0.28, 12, 8), kit.mat('brass')); knob.position.set(-0.25, 0, 0); g.add(knob);
      const plate = mesh(new THREE.BoxGeometry(0.06, 1.0, 0.36), kit.mat('brass')); g.add(plate);
      return g;
    }
    case 'stepNosing': {
      // Yellow safety nosing along each landing edge.
      g.userData.keepRotation = true;
      for (const [x0, z0, x1, z1, y] of o.edges || []) {
        const L = Math.hypot(x1 - x0, z1 - z0);
        const n = mesh(new THREE.BoxGeometry(L, 0.06, 0.25), kit.mat('railYellow'));
        n.position.set((x0 + x1) / 2, y + 0.03, (z0 + z1) / 2); n.rotation.y = -Math.atan2(z1 - z0, x1 - x0); g.add(n);
      }
      return g;
    }
    case 'stairwell': {
      // The open well: walls and steps falling away out of sight (no collision: a fall is out of bounds).
      const w = o.w || 12, d = o.d || 16;
      const wallM = kit.mat('concrete');
      for (const [x, z, sx, sz] of [[0, -d / 2, w, 0.3], [0, d / 2, w, 0.3], [-w / 2, 0, 0.3, d], [w / 2, 0, 0.3, d]]) {
        const wl = mesh(new THREE.BoxGeometry(sx, 9, sz), wallM); wl.position.set(x, -4.5, z); wl.userData.noOutline = true; g.add(wl);
      }
      const stepGeo = kit.geo('step', () => new THREE.BoxGeometry(w * 0.45, 0.5, 1.2));
      for (let i = 0; i < 10; i += 1) {
        const st = mesh(stepGeo, kit.mat('concrete')); st.position.set(-w * 0.24, -0.6 - i * 0.6, -d / 2 + 1 + i * 1.2); g.add(st);
        const st2 = mesh(stepGeo, kit.mat('concrete')); st2.position.set(w * 0.24, -6.6 - i * 0.6, d / 2 - 1 - i * 1.2); g.add(st2);
      }
      const dark = mesh(new THREE.PlaneGeometry(w, d), kit.toon({ color: 0x3b3d44 })); dark.rotation.x = -Math.PI / 2; dark.position.y = -8.9; dark.userData.noOutline = true; g.add(dark);
      return g;
    }
    case 'calculator': {
      const w = o.w || 15, d = o.d || 4;
      const t = canvasTex(THREE, 1024, 256, (x, cw, chh) => {
        x.fillStyle = '#3e4250'; x.fillRect(0, 0, cw, chh);
        x.fillStyle = '#c9e3b0'; x.fillRect(30, 30, 420, 110);
        x.fillStyle = '#2a2b3d'; x.font = '900 86px "Courier New", monospace'; x.textAlign = 'right'; x.fillText('-4,210.00', 440, 116);
        x.textAlign = 'center';
        const keys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '=', '+'];
        keys.forEach((k, i) => {
          const cx = 520 + (i % 8) * 60, cy = 60 + Math.floor(i / 8) * 100;
          x.fillStyle = i % 4 === 3 ? '#ff6a3d' : '#e9e4da'; x.fillRect(cx, cy, 50, 70);
          x.fillStyle = '#2a2b3d'; x.font = '900 40px system-ui'; x.fillText(k, cx + 25, cy + 50);
        });
      }, ctx);
      const top = mesh(new THREE.PlaneGeometry(w, d), kit.toon({ map: t }));
      top.rotation.x = -Math.PI / 2; top.position.y = 0.01; top.userData.noOutline = true; g.add(top);
      return g;
    }
    case 'binder': {
      const w = o.w || 8, d = o.d || 5;
      const spine = mesh(new THREE.CylinderGeometry(1.4, 1.4, w, 20, 1, false, 0, Math.PI), kit.mat('binder'));
      spine.rotation.z = Math.PI / 2; spine.position.set(0, -1.4, d / 2); g.add(spine);
      const t = textTexture('EXPENSES', 'FY · DO NOT OPEN', { w: 512, h: 192, accent: '#2f9d6a' }); ctx.ownTextures.push(t);
      const lab = panel(kit, 3.6, 1.35, t); lab.rotation.x = -Math.PI / 2; lab.position.set(0, 0.01, 0); g.add(lab);
      return g;
    }
    case 'receiptStrip': {
      // A curling paper receipt along the rail's channel line.
      g.userData.keepRotation = true;
      const [lcx, lcz] = o.c;
      const cx = ctx.hole.origin[0] + lcx, cz = ctx.hole.origin[1] + lcz;
      // The receipt itself: a paper ribbon down the flat channel floor.
      const pos = [], uv = [], idx = [];
      const N = 36, half = 0.75;
      for (let i = 0; i <= N; i += 1) {
        const a = o.a0 + (o.a1 - o.a0) * (i / N);
        for (const k of [-1, 1]) {
          pos.push(cx - p.at[0] + Math.cos(a) * (o.r + k * half), 0.012, cz - p.at[2] + Math.sin(a) * (o.r + k * half));
          uv.push(k < 0 ? 0 : 1, (i / N) * 6);
        }
      }
      for (let i = 0; i < N; i += 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const ribbon = mesh(geo, kit.toon({ map: kit.mat('receipt').map, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      ribbon.userData.noOutline = true; ribbon.userData.noShadow = true;
      g.add(ribbon);
      return g;
    }
    case 'trayLines': {
      // Embossed ribs on the calculator tray, following its slope.
      g.userData.keepRotation = true;
      const tray = ctx.hole.prims.find((q) => q.prim === 'heightfield' && q.tag === 'tray');
      if (!tray) return null;
      const W = tray.nx + 1;
      for (let iz = 4; iz < tray.nz; iz += 6) {
        const pts = [];
        for (let ix = 0; ix <= tray.nx; ix += 2) pts.push(new THREE.Vector3(tray.x0 + ix * tray.cell - p.at[0], tray.h[iz * W + ix] + 0.04, tray.z0 + iz * tray.cell - p.at[2]));
        g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), kit.ink));
      }
      return g;
    }
    case 'blueprintBridge': {
      const len = o.len || 12;
      for (const sx of [-1, 1]) {
        const curl = mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.5, 14), kit.mat('blueprintRoll'));
        curl.rotation.x = Math.PI / 2; curl.position.set(sx * 1.5, 0.34, -len / 2 - 0.45); g.add(curl);
        const curl2 = curl.clone(); curl2.position.z = len / 2 + 0.45; g.add(curl2);
      }
      return g;
    }
    case 'blueprintRolls': {
      for (let i = 0; i < 5; i += 1) {
        const r = mesh(kit.geo('bpRoll', () => new THREE.CylinderGeometry(0.3, 0.3, 4, 12)), kit.mat(i % 2 ? 'blueprintRoll' : 'paperWhite'));
        r.rotation.z = Math.PI / 2 - 0.2 + i * 0.1; r.position.set(0, 0.3 + (i > 2 ? 0.55 : 0), -1 + (i % 3) * 0.65); g.add(r);
      }
      return g;
    }
    case 'curvedCounterTop': {
      const rx = o.rx || 12, rz = o.rz || 11, depth = o.depth || 3;
      const shape = new THREE.Shape();
      const N = 32;
      for (let i = 0; i <= N; i += 1) { const a = o.a0 + (o.a1 - o.a0) * (i / N); const x = Math.sin(a) * (rx - depth / 2), y = -Math.cos(a) * (rz - depth / 2); if (i) shape.lineTo(x, y); else shape.moveTo(x, y); }
      for (let i = N; i >= 0; i -= 1) { const a = o.a0 + (o.a1 - o.a0) * (i / N); shape.lineTo(Math.sin(a) * (rx + depth / 2), -Math.cos(a) * (rz + depth / 2)); }
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false, curveSegments: 4 });
      geo.rotateX(Math.PI / 2);
      const top = mesh(geo, kit.mat('woodLight'));
      top.position.y = 0.3;
      g.add(top);
      return g;
    }
    case 'bookRow': {
      const w = o.w || 20;
      const n = Math.round(w / 0.7);
      const bookGeo = kit.geo('rowBook', () => new THREE.BoxGeometry(0.55, 1.4, 0.8));
      for (let i = 0; i < n; i += 1) {
        const b = mesh(bookGeo, kit.mat(['folderRed', 'folderBlue', 'folderGreen', 'yellow', 'paperWhite'][(i * 7) % 5]));
        b.scale.y = 0.7 + ((i * 5) % 4) * 0.12;
        b.position.set(-w / 2 + 0.35 + i * 0.7, 0.7 * b.scale.y, 0); b.rotation.z = (i % 9 === 4) ? 0.25 : 0; g.add(b);
      }
      return g;
    }
    case 'hvacFan': {
      const ring = mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.2, 20), kit.mat('metal')); g.add(ring);
      const blades = new THREE.Group();
      for (let i = 0; i < 4; i += 1) { const bl = mesh(kit.geo('blade', () => new THREE.BoxGeometry(2.6, 0.05, 0.5)), kit.mat('ink')); bl.rotation.y = i * Math.PI / 4; bl.position.y = 0.12; blades.add(bl); }
      g.add(blades);
      ctx.animated.push({ kind: 'spin', obj: blades });
      return g;
    }
    case 'timeClock': {
      // The finale's landmark: a giant punch clock reading five o'clock.
      const w = o.w || 4.8;
      const face = mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.3, 32), kit.mat('plastic'));
      face.rotation.x = Math.PI / 2; face.position.set(0, 1.4, 1.5); g.add(face);
      const hh = mesh(new THREE.BoxGeometry(0.14, 1.0, 0.06), kit.mat('ink')); hh.position.set(0, 1.4 + 0.45, 1.7); hh.rotation.z = Math.PI * (5 / 6) * -1 + Math.PI; g.add(hh);
      hh.position.set(0.42, 1.4 - 0.22, 1.7); hh.rotation.z = -Math.PI / 6 * 5 + Math.PI;
      const mh = mesh(new THREE.BoxGeometry(0.1, 1.4, 0.06), kit.mat('ink')); mh.position.set(0, 1.4 + 0.65, 1.72); g.add(mh);
      const t = textTexture('CLOCK OUT', '5:00 PM sharp', { w: 512, h: 192, accent: '#ff6a3d' }); ctx.ownTextures.push(t);
      const lab = panel(kit, w * 0.8, w * 0.3, t); lab.position.set(0, -1.2, 1.42); g.add(lab);
      const slot = mesh(new THREE.BoxGeometry(1.6, 0.25, 0.1), kit.mat('ink')); slot.position.set(0, -2.4, 1.43); g.add(slot);
      const card = mesh(new THREE.BoxGeometry(1.1, 1.6, 0.04), kit.mat('manila')); card.position.set(0, -2.1, 1.5); card.rotation.x = 0.1; g.add(card);
      return g;
    }
    case 'skyline': {
      // A sunset sky and a cut-paper skyline behind the roof.
      const t = canvasTex(THREE, 1024, 512, (x, w, h) => {
        const grd = x.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#8fc4ea'); grd.addColorStop(0.55, '#f6c89a'); grd.addColorStop(1, '#f39a74');
        x.fillStyle = grd; x.fillRect(0, 0, w, h);
        x.fillStyle = '#ffe7a8'; x.beginPath(); x.arc(w * 0.7, h * 0.62, 60, 0, Math.PI * 2); x.fill();
        let s = 19;
        const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
        for (const [col, base, amp] of [['#b48aa6', 0.72, 0.3], ['#7d6a8e', 0.84, 0.36]]) {
          x.fillStyle = col;
          for (let px = 0; px < w;) { const bw = 30 + r() * 70, bh = h * (0.08 + r() * amp); x.fillRect(px, h * base - bh + h * 0.16, bw, bh + h); px += bw + 4; }
        }
      }, ctx);
      const sky = mesh(new THREE.PlaneGeometry(o.w || 260, o.h || 70), new THREE.MeshBasicMaterial({ map: t, fog: false }));
      sky.position.y = (o.h || 70) / 2 - 12; sky.userData.noShadow = true; sky.userData.noOutline = true;
      g.add(sky);
      g.userData.noOutline = true;
      return g;
    }
    case 'creaseFill': {
      // Gravel and a drain line in the roof crease (the hazard box sits exactly over it).
      const drain = mesh(new THREE.BoxGeometry(o.w || 30, 0.05, 0.6), kit.mat('ink'));
      drain.position.y = 0.03; drain.userData.noOutline = true; g.add(drain);
      return g;
    }
    default:
      return null;
  }
}

function textTex(THREE, ctx0, draw, w, h) {
  return canvasTex(THREE, w, h, draw, ctx0);
}
