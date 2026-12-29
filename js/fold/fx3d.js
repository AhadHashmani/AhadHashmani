/**
 * Fold Burst 3D — the paper explosion, in a three.js scene.
 *
 * The 2D effect engine (`fx.js`) owns the canvas games; this is its sibling for
 * the pop-up book. Shards are one small folded-quad geometry, instanced, with
 * per-instance colour and a cheap floor bounce. Crease rings are pooled meshes.
 *
 * The shard mesh is welded and cache-sorted with `meshopt.js`, so the whole
 * burst is a handful of vertices and one draw call.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { reorderTriangles, weldVertices } from './meshopt.js';

const PALETTE = ['#fbf5e7', '#ffc94d', '#d95d4a', '#4f9faf', '#fffdf5', '#93d36b'];
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

/** One folded shard: two triangles that meet at a crease. */
function shardGeometry(size = 0.16) {
  const s = size;
  const positions = [
    -s, 0, -s * 0.4,
    s * 0.9, 0, -s * 0.55,
    s * 0.6, 0, s * 0.5,
    -s * 0.85, 0, s * 0.35,
    // the crease peak, lifted, shared by both facets
    0, s * 0.16, 0,
  ];
  let indices = [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4];
  const welded = weldVertices(positions, indices, { eps: 1e-5 });
  const sorted = reorderTriangles(welded.indices);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(welded.positions, 3));
  geo.setIndex(sorted);
  geo.computeVertexNormals();
  return geo;
}

export class FoldBurst3D {
  constructor(scene, { count = 200, size = 0.16, rings = 4 } = {}) {
    this.scene = scene;
    this.count = count;
    const geometry = shardGeometry(size);
    const material = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < count; i += 1) {
      this.mesh.setMatrixAt(i, hidden);
      this.mesh.setColorAt(i, white);
    }
    scene.add(this.mesh);
    this.bits = Array.from({ length: count }, () => ({
      life: 0,
      max: 1,
      size: 1,
      color: white,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      euler: new THREE.Euler(),
      scale: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
    }));
    this.temp = {
      matrix: new THREE.Matrix4(),
      pos: new THREE.Vector3(),
      scale: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      color: new THREE.Color(),
    };
    this.cursor = 0;
    this.rings = Array.from({ length: rings }, () => {
      const geo = new THREE.RingGeometry(0.4, 0.48, 36);
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffc94d', transparent: true, opacity: 0, side: THREE.DoubleSide,
        depthWrite: false, toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.renderOrder = 4;
      scene.add(mesh);
      return { mesh, life: 0, max: 0.55, power: 1 };
    });
    this.ringAt = 0;
  }

  /**
   * Throw paper at a world point. `power` scrubs size and speed, so a home run
   * and a hoop swish can use the same call with different numbers.
   */
  burst(pos, {
    count = 28, colors = PALETTE, power = 2.6, up = 2.2, size = 1, spread = 0.24, floor = 0.02,
  } = {}) {
    let made = 0;
    for (let i = 0; i < count; i += 1) {
      const bit = this.bits[this.cursor];
      this.cursor = (this.cursor + 1) % this.count;
      bit.life = 0.7 + Math.random() * 0.9;
      bit.max = bit.life;
      bit.size = size * (0.6 + Math.random() * 0.9);
      bit.color.set(colors[i % colors.length]);
      bit.pos.set(
        pos.x + (Math.random() - 0.5) * spread,
        pos.y + (Math.random() - 0.5) * spread * 0.5,
        pos.z + (Math.random() - 0.5) * spread,
      );
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * power;
      bit.vel.set(Math.cos(a) * r, up * (0.5 + Math.random() * 0.8), Math.sin(a) * r);
      bit.spin.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
      bit.floor = floor;
      this.mesh.setColorAt(this.cursor === 0 ? this.count - 1 : this.cursor - 1, bit.color);
      made += 1;
    }
    this.mesh.instanceColor.needsUpdate = true;
    return made;
  }

  /** A crease shockwave flat on the ground. */
  ring(pos, { color = '#ffc94d', power = 1 } = {}) {
    const r = this.rings[this.ringAt];
    this.ringAt = (this.ringAt + 1) % this.rings.length;
    r.life = r.max = 0.55;
    r.power = power;
    r.mesh.position.set(pos.x, (pos.y ?? 0) + 0.03, pos.z);
    r.mesh.material.color.set(color);
    r.mesh.material.opacity = 0.8;
    r.mesh.scale.setScalar(0.3);
    r.mesh.visible = true;
  }

  update(dt) {
    if (!(dt > 0)) return;
    const step = Math.min(dt, 0.05);
    const { matrix, pos, scale, quat, color } = this.temp;
    for (let i = 0; i < this.count; i += 1) {
      const bit = this.bits[i];
      if (bit.life <= 0) {
        this.mesh.setMatrixAt(i, hidden);
        continue;
      }
      bit.life = Math.max(0, bit.life - step);
      if (bit.life <= 0) {
        this.mesh.setMatrixAt(i, hidden);
        continue;
      }
      bit.vel.y -= 7.2 * step;
      bit.vel.multiplyScalar(1 - 0.7 * step);
      bit.pos.addScaledVector(bit.vel, step);
      const fl = bit.floor ?? 0.02;
      if (bit.pos.y < fl) {
        bit.pos.y = fl;
        bit.vel.y = Math.abs(bit.vel.y) * 0.28;
        bit.vel.x *= 0.72;
        bit.vel.z *= 0.72;
        bit.spin.multiplyScalar(0.7);
      }
      bit.euler.x += bit.spin.x * step;
      bit.euler.y += bit.spin.y * step;
      bit.euler.z += bit.spin.z * step;
      const k = Math.min(1, (bit.life / bit.max) * 2.2);
      bit.scale.setScalar(bit.size * k);
      quat.setFromEuler(bit.euler);
      pos.copy(bit.pos);
      matrix.compose(pos, quat, bit.scale);
      this.mesh.setMatrixAt(i, matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;

    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life = Math.max(0, r.life - step);
      const t = 1 - r.life / r.max;
      r.mesh.scale.setScalar(0.3 + t * 5.5 * r.power);
      r.mesh.material.opacity = Math.max(0, 0.8 * (1 - t));
      if (r.life <= 0) r.mesh.visible = false;
    }
  }

  clear() {
    for (let i = 0; i < this.count; i += 1) {
      this.bits[i].life = 0;
      this.mesh.setMatrixAt(i, hidden);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const r of this.rings) {
      r.life = 0;
      r.mesh.visible = false;
    }
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    for (const r of this.rings) {
      this.scene.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.mesh.material.dispose();
    }
  }
}
