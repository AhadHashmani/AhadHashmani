/**
 * Paper League Golf — the "Everything Is Fine" flames.
 *
 * Purely cosmetic: little cut-paper flame cards (two crossed planes each)
 * on the hole's background fire anchors, one warm, restrained light for
 * the lot, and a gentle flicker. With `reduced` the flames hold still.
 *
 *   const fire = buildFire(kit, hole.fireAnchors, { reduced });
 *   scene.add(fire.group);
 *   fire.update(dt, time, level);   // level 0..1 grows the flames in and out
 *   fire.dispose();
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';

function flameTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 192;
  const x = c.getContext('2d');
  const tongue = (scale, col) => {
    x.save();
    x.translate(64, 186);
    x.scale(scale, scale);
    x.beginPath();
    x.moveTo(0, 0);
    x.bezierCurveTo(-58, -6, -54, -78, -18, -112);
    x.bezierCurveTo(-22, -84, -6, -72, -2, -94);
    x.bezierCurveTo(4, -130, 22, -150, 14, -178);
    x.bezierCurveTo(52, -140, 62, -60, 46, -30);
    x.bezierCurveTo(40, -10, 24, -2, 0, 0);
    x.closePath();
    x.fillStyle = col;
    x.fill();
    x.restore();
  };
  tongue(1, '#ff6a3d');
  tongue(0.66, '#ffb000');
  tongue(0.36, '#fff1b8');
  // ink edge, like the rest of the course
  x.save(); x.translate(64, 186); x.beginPath();
  x.moveTo(0, 0); x.bezierCurveTo(-58, -6, -54, -78, -18, -112); x.bezierCurveTo(-22, -84, -6, -72, -2, -94);
  x.bezierCurveTo(4, -130, 22, -150, 14, -178); x.bezierCurveTo(52, -140, 62, -60, 46, -30); x.bezierCurveTo(40, -10, 24, -2, 0, 0);
  x.lineWidth = 4; x.strokeStyle = 'rgba(42,43,61,0.8)'; x.stroke(); x.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildFire(kit, anchors = [], { reduced = false, scale = 1 } = {}) {
  const group = new THREE.Group();
  group.name = 'everything-is-fine';
  const tex = flameTexture();
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, alphaTest: 0.02 });
  const geo = new THREE.PlaneGeometry(0.9, 1.35);
  geo.translate(0, 0.66, 0);
  const flames = [];
  let cx = 0, cy = 0, cz = 0;
  anchors.forEach(([x, y, z], i) => {
    const f = new THREE.Group();
    f.position.set(x, y, z);
    for (let k = 0; k < 2; k += 1) {
      const card = new THREE.Mesh(geo, mat);
      card.rotation.y = k * Math.PI / 2 + i * 0.7;
      card.renderOrder = 2;
      f.add(card);
    }
    f.scale.setScalar(0.001);
    group.add(f);
    flames.push({ obj: f, phase: i * 1.7, size: (1.1 + (i % 3) * 0.25) * scale });
    cx += x; cy += y; cz += z;
  });
  const n = Math.max(1, anchors.length);
  const light = new THREE.PointLight(0xff9a4a, 0, 40, 1.8);
  light.position.set(cx / n, cy / n + 3, cz / n);
  group.add(light);
  group.visible = false;

  return {
    group,
    update(dt, t = 0, level = 1) {
      const L = Math.max(0, Math.min(1, level));
      group.visible = L > 0.01;
      if (!group.visible) return;
      for (const fl of flames) {
        const flick = reduced ? 1 : 1 + 0.12 * Math.sin(t * 9 + fl.phase) + 0.06 * Math.sin(t * 23 + fl.phase * 2);
        const s = fl.size * L;
        fl.obj.scale.set(s * (reduced ? 1 : 1 + 0.05 * Math.sin(t * 7 + fl.phase)), s * flick, s);
      }
      light.intensity = 18 * L * (reduced ? 1 : 1 + 0.1 * Math.sin(t * 11));
    },
    dispose() {
      if (group.parent) group.parent.remove(group);
      geo.dispose();
      mat.dispose();
      tex.dispose();
      light.dispose?.();
    },
  };
}
