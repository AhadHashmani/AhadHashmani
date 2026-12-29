import * as THREE from '/AhadHashmani/vendor/three.module.js';

const gold = 0xffc33d, white = 0xfff9dd, orange = 0xff6028;
const styles = {
  swish: [48, [white, gold, 0x40cba8, orange]],
  fire: [4, [orange, gold, 0xff381c]],
  rim: [24, [white, gold, orange]],
  board: [26, [0xb67442, white, 0xe0ac71, 0x392942]],
  money: [8, [gold, white]],
  buzzer: [96, [gold, white, orange, 0x32c5be]],
};

// One bounded batch, drawn after opaque geometry. No match RNG or physics bodies.
export class HoopsFx {
  constructor(world, fold) {
    this.world = world;
    this.fold = fold;
    this.seed = 47;
    this.cards = [];
    this.pose = new THREE.Object3D();
    this.color = new THREE.Color();
    const mesh = this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false }), 256);
    mesh.renderOrder = 10;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    world.scene.add(mesh);
  }

  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  play(name, pos, { scale = 1 } = {}) {
    const [count, colors] = styles[name];
    const { w, h, camera } = this.world;
    if (name === 'buzzer') {
      for (const x of [0.15, 0.5, 0.85]) this.fold.burst('paperFirework', w * x, h * 0.36, { amount: 0.85 });
      this.fold.burst('confetti', w / 2, h * 0.1, { amount: 1.5 });
    }
    const spark = name === 'rim', flame = name === 'fire', glint = name === 'money';
    for (let i = 0; i < count && this.cards.length < this.mesh.instanceMatrix.count; i++) {
      const angle = i * 2 * Math.PI / count;
      const speed = scale * (0.6 + this.random()) * (spark ? 2.6 : flame ? 0.22 : 1.3);
      const v = new THREE.Vector3(Math.cos(angle), Math.sin(angle), this.random() - 0.5).multiplyScalar(speed);
      const p = new THREE.Vector3().copy(pos);
      let size = scale * (0.045 + this.random() * 0.045);
      let life = spark || flame ? 0.34 : 0.78;
      if (name === 'swish') v.y = -speed;
      if (name === 'board') { v.y += scale; size *= 1.6; }
      if (flame) { v.y += scale * 0.5; size *= 1.8; }
      if (name === 'buzzer') {
        p.set(this.random() * 2 - 1, this.random() * 1.6 - 0.45, 0.92).unproject(camera);
        life = 1.15;
      }
      if (glint) {
        v.set(0, 0, 0);
        p.add(new THREE.Vector3(0.09, 0.09, 0.12).multiplyScalar(scale).applyQuaternion(camera.quaternion));
        size = scale * (i % 2 ? 0.095 : 0.19);
        life = 0.45;
      }
      this.cards.push({ p, v, angle, size, life, age: 0, scale, spark, flame, glint, color: colors[i % colors.length] });
    }
  }

  update(dt) {
    const { mesh, pose, cards } = this;
    let n = 0;
    for (const card of cards) {
      card.age += dt;
      const t = card.age / card.life;
      if (t >= 1) continue;
      const { p, v, angle, spark, flame, glint } = card;
      if (!glint && !flame) v.y -= 3.5 * card.scale * dt;
      p.addScaledVector(v, dt);
      const size = card.size * (glint ? Math.sin(Math.PI * t) : 1 - t * t);
      pose.position.copy(p);
      pose.quaternion.copy(this.world.camera.quaternion);
      pose.rotateZ(angle + (glint ? t : spark ? 0 : 5 * t));
      if (!glint && !spark) pose.rotateX(angle + 8 * t);
      pose.scale.set(size * (spark ? 3 : 1), size * (spark || glint ? 0.16 : flame ? 1.8 : 0.65), 1);
      pose.updateMatrix();
      mesh.setMatrixAt(n, pose.matrix);
      mesh.setColorAt(n, this.color.setHex(card.color));
      cards[n++] = card;
    }
    mesh.count = cards.length = n;
    if (n) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
  }
}
