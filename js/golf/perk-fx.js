/**
 * Paper League Golf — Office Perk presentation (no gameplay here).
 *
 * - PerkPickup: the shootable stationery pickup with a dotted "target rail"
 *   to the floor and a ring, plus a paper-confetti burst when claimed.
 * - FineCutaway: "Everything Is Fine" — a short card cutaway to an original
 *   crumpled-paper office dog at a desk with a mug, then cosmetic flames.
 *   Static substitute under reduced motion. Never touches the ball, cup or HUD.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';

const ICONS = { 'double-overtime': '2×', 'paper-jam': '◎', 'everything-is-fine': '🔥' };
const COLORS = { 'double-overtime': 0xffd23f, 'paper-jam': 0x7fb6e8, 'everything-is-fine': 0xff6a3d };

export class PerkPickup {
  constructor(scene, { perkId, at, burstOnly }) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.position.set(at[0], at[1], at[2]);
    if (burstOnly) {
      scene.add(this.group);
      this.claim(burstOnly === 'turf' ? [0x587e39, 0x87a85f, 0xb08a59] : undefined);
      return;
    }
    const color = COLORS[perkId] || 0xffd23f;
    // A chunky stationery token: a stamp/clip-like disc with an icon.
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = `#${color.toString(16).padStart(6, '0')}`; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
    g.lineWidth = 8; g.strokeStyle = '#2a2b3d'; g.stroke();
    g.fillStyle = '#2a2b3d'; g.font = '900 56px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(ICONS[perkId] || '★', 64, 70);
    this.tex = new THREE.CanvasTexture(c); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.token = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 28), [
      new THREE.MeshStandardMaterial({ color, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.6 }),
      new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.6 }),
    ]);
    this.token.rotation.x = Math.PI / 2;
    this.token.castShadow = true;
    this.group.add(this.token);
    // The target rail: a dotted line to the floor and a ring, so it reads from the shot camera.
    const pts = [];
    for (let y = 0; y < at[1]; y += 0.08) pts.push(new THREE.Vector3(0, -y, 0));
    const rail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.length > 1 ? pts : [new THREE.Vector3(), new THREE.Vector3(0, -0.01, 0)]), new THREE.LineDashedMaterial({ color: 0x2a2b3d, dashSize: 0.04, gapSize: 0.04 }));
    rail.computeLineDistances();
    this.group.add(rail);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.33, 0.4, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = -at[1] + 0.012;
    this.group.add(this.ring);
    this.burst = null;
    scene.add(this.group);
  }

  update(dt, t, reduced = false) {
    if (this.burst) {
      this.burst.t += dt;
      for (const b of this.burst.bits) {
        b.v.y -= 6 * dt;
        b.m.position.addScaledVector(b.v, dt);
        b.m.rotation.x += b.s * dt; b.m.rotation.z += b.s * dt;
      }
      if (this.burst.t > 1.4) this.dispose();
      return;
    }
    if (!reduced) {
      this.token.rotation.z = t * 2.2;
      this.token.position.y = Math.sin(t * 3) * 0.05;
      this.ring.scale.setScalar(1 + Math.sin(t * 4) * 0.06);
    }
  }

  /** The claim: the token bursts into paper confetti. */
  claim(cols = [0xffd23f, 0xff6a3d, 0x7fb6e8, 0x6fb267, 0xfffdf6]) {
    if (this.burst) return;
    if (this.token) this.token.visible = false;
    if (this.ring) this.ring.visible = false;
    const bits = [];

    for (let i = 0; i < 28; i += 1) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.04), new THREE.MeshBasicMaterial({ color: cols[i % cols.length], side: THREE.DoubleSide }));
      const a = Math.random() * Math.PI * 2;
      bits.push({ m, v: new THREE.Vector3(Math.cos(a) * (1 + Math.random() * 1.5), 1.5 + Math.random() * 2, Math.sin(a) * (1 + Math.random() * 1.5)), s: (Math.random() - 0.5) * 20 });
      this.group.add(m);
    }
    this.burst = { t: 0, bits };
  }

  dispose() {
    if (!this.group.parent) return;
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.isMesh || o.isLine) { o.geometry?.dispose?.(); (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m?.dispose?.()); } });
    this.tex?.dispose();
  }
}

/** An original crumpled-paper office dog at a desk with a mug, drawn on a card. */
function drawFineCard(canvas, phase, reduced) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  // Warm room, flames behind (stylised, flat).
  g.fillStyle = '#f3e1c2'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#e8cfa4'; g.fillRect(0, H * 0.62, W, H * 0.38);
  const flick = reduced ? 0 : Math.sin(phase * 9) * 6;
  for (let i = 0; i < 7; i += 1) {
    const x = W * (0.08 + i * 0.14), h = H * (0.26 + ((i * 37) % 5) * 0.035) + flick * ((i % 2) ? 1 : -1);
    g.fillStyle = i % 2 ? '#ff8a3d' : '#ffb03d';
    g.beginPath(); g.moveTo(x - 34, H * 0.62); g.quadraticCurveTo(x - 30, H * 0.62 - h * 0.6, x, H * 0.62 - h); g.quadraticCurveTo(x + 30, H * 0.62 - h * 0.6, x + 34, H * 0.62); g.fill();
    g.fillStyle = '#ffe08a';
    g.beginPath(); g.moveTo(x - 16, H * 0.62); g.quadraticCurveTo(x - 14, H * 0.62 - h * 0.35, x, H * 0.62 - h * 0.55); g.quadraticCurveTo(x + 14, H * 0.62 - h * 0.35, x + 16, H * 0.62); g.fill();
  }
  // Desk.
  g.fillStyle = '#a8774b'; g.fillRect(W * 0.3, H * 0.62, W * 0.5, H * 0.06);
  g.fillRect(W * 0.33, H * 0.68, W * 0.03, H * 0.3); g.fillRect(W * 0.74, H * 0.68, W * 0.03, H * 0.3);
  g.strokeStyle = '#2a2b3d'; g.lineWidth = 5; g.strokeRect(W * 0.3, H * 0.62, W * 0.5, H * 0.06);
  // Mug.
  g.fillStyle = '#fffdf6'; g.fillRect(W * 0.62, H * 0.5, W * 0.06, H * 0.12); g.strokeRect(W * 0.62, H * 0.5, W * 0.06, H * 0.12);
  g.beginPath(); g.arc(W * 0.69, H * 0.56, H * 0.028, -Math.PI / 2, Math.PI / 2); g.stroke();
  // The dog: a crumpled paper ball body with floppy sticky-note ears and a little hat.
  const cx = W * 0.47, cy = H * 0.48, r = H * 0.14;
  g.fillStyle = '#fbf8ef';
  g.beginPath();
  for (let k = 0; k <= 16; k += 1) { const a = (k / 16) * Math.PI * 2; const rr = r * (1 + ((k * 7) % 3 - 1) * 0.06); g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  g.closePath(); g.fill(); g.stroke();
  g.lineWidth = 2; g.strokeStyle = 'rgba(42,43,61,0.35)';
  for (let k = 0; k < 5; k += 1) { g.beginPath(); g.moveTo(cx - r * 0.6 + k * r * 0.28, cy - r * 0.7); g.lineTo(cx - r * 0.3 + k * r * 0.2, cy + r * 0.6); g.stroke(); }
  g.lineWidth = 5; g.strokeStyle = '#2a2b3d';
  g.fillStyle = '#ffe066';
  for (const s of [-1, 1]) { g.save(); g.translate(cx + s * r * 0.85, cy - r * 0.45); g.rotate(s * 0.5); g.fillRect(-r * 0.22, 0, r * 0.44, r * 0.6); g.strokeRect(-r * 0.22, 0, r * 0.44, r * 0.6); g.restore(); }
  g.fillStyle = '#2a2b3d';
  for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * r * 0.3, cy - r * 0.1, r * 0.08, 0, Math.PI * 2); g.fill(); }
  g.beginPath(); g.arc(cx, cy + r * 0.18, r * 0.12, 0, Math.PI); g.stroke();
  g.beginPath(); g.ellipse(cx, cy + r * 0.05, r * 0.08, r * 0.06, 0, 0, Math.PI * 2); g.fill();
  // Speech bubble.
  g.fillStyle = '#fffdf6'; g.strokeStyle = '#2a2b3d'; g.lineWidth = 5;
  const bx = W * 0.06, by = H * 0.06, bw = W * 0.42, bh = H * 0.17;
  g.beginPath(); g.roundRect(bx, by, bw, bh, 22); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(bx + bw * 0.7, by + bh); g.lineTo(cx - r * 0.4, cy - r * 0.9); g.lineTo(bx + bw * 0.85, by + bh); g.fill(); g.stroke();
  g.fillStyle = '#2a2b3d'; g.font = `900 ${Math.round(H * 0.075)}px "Baloo 2", system-ui`; g.textBaseline = 'middle';
  g.fillText('Everything is fine.', bx + 24, by + bh / 2);
}

/** The cutaway card (DOM overlay) — returns a promise that resolves when it is done or skipped. */
export class FineCutaway {
  constructor(host, { reduced = false, seconds = 3.6 } = {}) {
    this.host = host;
    this.reduced = reduced;
    this.seconds = reduced ? 3 : seconds;
    this.t = 0;
    this.done = false;
    this.el = document.createElement('div');
    this.el.className = 'golf-fine';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Everything Is Fine: an office dog at a desk with a mug says everything is fine while the office burns behind it');
    this.canvas = document.createElement('canvas');
    this.canvas.width = 960; this.canvas.height = 540;
    const cap = document.createElement('p');
    cap.className = 'golf-fine-cap';
    cap.textContent = 'Office Perk: Everything Is Fine — purely decorative flames until the end of the hole.';
    this.el.append(this.canvas, cap);
    host.append(this.el);
    drawFineCard(this.canvas, 0, reduced);
  }

  update(dt) {
    if (this.done) return true;
    this.t += dt;
    if (!this.reduced) drawFineCard(this.canvas, this.t, false);
    if (this.t >= this.seconds) this.close();
    return this.done;
  }

  close() {
    if (this.done) return;
    this.done = true;
    this.el.remove();
  }
}

/** Fallback cosmetic flames for desk props (used if the course art does not provide buildFire). */
export function simpleFire(scene, anchors = [], { reduced = false } = {}) {
  const group = new THREE.Group();
  const mats = [];
  const cards = [];
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 128, 0, 0);
  grad.addColorStop(0, '#ff6a3d'); grad.addColorStop(0.6, '#ffb03d'); grad.addColorStop(1, 'rgba(255,224,138,0)');
  g.fillStyle = grad;
  g.beginPath(); g.moveTo(4, 128); g.quadraticCurveTo(0, 50, 32, 0); g.quadraticCurveTo(64, 50, 60, 128); g.fill();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  anchors.forEach((a, i) => {
    const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    mats.push(m);
    const s = new THREE.Sprite(m);
    s.position.set(a[0], a[1] + 0.6, a[2]);
    s.scale.set(0.8, 1.4, 1);
    s.userData.phase = i * 1.3;
    group.add(s);
    cards.push(s);
  });
  const light = new THREE.PointLight(0xff8a3d, 0, 18, 2);
  if (anchors[0]) light.position.set(anchors[0][0], anchors[0][1] + 2, anchors[0][2]);
  group.add(light);
  scene.add(group);
  return {
    group,
    update(dt, t, level = 1) {
      cards.forEach((s, i) => {
        const on = i < Math.ceil(level * cards.length);
        s.visible = on;
        if (on && !reduced) { const k = 1 + Math.sin(t * 9 + s.userData.phase) * 0.12; s.scale.set(0.8 * k, 1.4 / k, 1); }
      });
      light.intensity = 12 * level;
    },
    dispose() { scene.remove(group); mats.forEach((m) => m.dispose()); tex.dispose(); },
  };
}

/** Small pooled paper sparks, visible only while their owner hits a fire shot. */
export class BallFireTrail {
  constructor(scene, fire = true) {
    this.scene = scene;
    this.fire = fire;
    this.geometry = new THREE.OctahedronGeometry(fire ? 0.13 : 0.035);
    this.age = 0;
    this.cursor = 0;
    this.sparks = Array.from({ length: 10 }, (_, i) => {
      const material = new THREE.MeshBasicMaterial({
        color: fire ? (i % 3 ? 0xff7929 : 0xffd165) : 0xfff8da, transparent: true, depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.geometry, material);
      scene.add(mesh);
      mesh.visible = false;
      return { mesh, life: 0 };
    });
  }

  update(dt, position) {
    for (const spark of this.sparks) {
      if (spark.life <= 0) continue;
      spark.life -= dt;
      spark.mesh.visible = spark.life > 0;
      if (this.fire) spark.mesh.position.y += dt * 0.65;
      spark.mesh.material.opacity = Math.max(0, spark.life / 0.32);
      spark.mesh.scale.setScalar(0.6 + spark.mesh.material.opacity);
    }
    this.age -= dt;
    if (position && this.age <= 0) {
      this.age = 0.033;
      const spark = this.sparks[this.cursor];
      this.cursor = (this.cursor + 1) % this.sparks.length;
      spark.life = 0.32;
      spark.mesh.position.set(...position);
      spark.mesh.material.opacity = 1;
      spark.mesh.visible = true;
    }
  }

  dispose() {
    for (const { mesh } of this.sparks) {
      this.scene.remove(mesh);
      mesh.material.dispose();
    }
    this.geometry.dispose();
  }
}
