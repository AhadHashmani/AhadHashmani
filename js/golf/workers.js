import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { groundHeight, insideSolid, prepareCollider } from '/AhadHashmani/shared/golf-physics.js';
import { workerLayouts, workerPose, workerReaction } from '/AhadHashmani/shared/golf-workers.js';
import { PaperGolfer } from './golfer.js';

const SCALE = 2.35;
const MARKS = {
  upper: [0.153, 0.655, 0.236],
  body: [-0.14, 0.366, 0.24],
};

export class OfficeWorkers {
  constructor(scene, kit, world, hole, memory) {
    this.scene = scene;
    this.world = world;
    this.memory = memory;
    this.groundColliders = world.colliders.length;
    this.time = 0;
    this.markShape = new THREE.DodecahedronGeometry(0.036, 0);
    this.markInk = new THREE.MeshStandardMaterial({ color: 0x9452ac, roughness: 0.82 });
    this.actors = workerLayouts(hole).map((layout, i) => {
      const g = new PaperGolfer({
        kit,
        palette: { color: i ? 0xc24b39 : 0x395452, accent: 0xebad47, pattern: i ? 'dots' : 'grid', label: i ? '2' : '1', name: layout.name },
        seed: i * 29 + 82, detail: 1,
        shape: { tie: i ? 'crooked' : 'straight', ears: i ? 'round' : 'none', hat: hole.id === 'executive' ? 'top' : 'none' },
      });
      g.setClub(null);
      g.showLabel(false);
      g.root.scale.setScalar(SCALE);
      const marks = Object.fromEntries(Object.entries(MARKS).map(([zone, at]) => {
        const mark = new THREE.Mesh(this.markShape, this.markInk);
        mark.position.set(...at);
        mark.visible = Boolean(memory[layout.id]?.marks[zone]);
        g.body.add(mark);
        return [zone, mark];
      }));
      const heights = Array.from({ length: 17 }, (_, j) => {
        const z = layout.z + layout.travel * (j / 8 - 1);
        const y = groundHeight(world, layout.x, z, 2);
        return Number.isFinite(y) && !insideSolid(world, [layout.x, y + 0.9, z], 0.56) ? y : null;
      });
      scene.add(g.root);
      return { layout, g, marks, heights, flinch: 0, stagger: 0, fallen: 0, pose: null, walk: i * 2.4 };
    });
    this.update(0, 0, false, []);
  }

  update(dt, time, locked, balls, reduced = false) {
    this.time = time;
    for (const worker of this.actors) {
      const { g, layout } = worker;
      worker.flinch = Math.max(0, worker.flinch - dt);
      if (!locked && worker.fallen > 0) {
        const { x, z } = worker.pose;
        const clear = balls.every((ball) => !ball.visible || Math.hypot(ball.p[0] - x, ball.p[2] - z) > 1.6);
        worker.fallen = Math.max(clear ? 0 : 0.15, worker.fallen - dt);
      }
      if (!locked && !worker.fallen) {
        const t = worker.walk + (reduced ? 0 : dt);
        const next = workerPose(layout, t);
        const phase = layout.travel ? Math.max(0, Math.min(16, 8 + 8 * (next.z - layout.z) / layout.travel)) : 8;
        const lo = worker.heights[Math.floor(phase)], hi = worker.heights[Math.ceil(phase)];
        const y = lo !== null && hi !== null ? lo + (hi - lo) * (phase % 1) : null;
        const clear = y !== null
          && balls.every((ball) => !ball.visible || Math.hypot(ball.p[0] - next.x, ball.p[2] - next.z) > 0.85);
        worker.walk = t;
        if (clear) worker.pose = { ...next, y };
      }
      g.root.visible = Boolean(worker.pose);
      if (!worker.pose) continue;
      const { x, y, z, yaw } = worker.pose;
      g.placeAt({ x, y: y + (worker.fallen ? 0.19 : 0), z, yaw });
      g.root.rotation.z = worker.fallen ? (Math.PI / 2) * (reduced ? 1 : Math.min(1, (5 - worker.fallen) / 0.32))
        : worker.flinch > 0 ? Math.sin(worker.flinch * 14) * 0.12 * worker.flinch : 0;
      g.setMood(worker.flinch ? 'oops' : 'wait');
      g.update(dt, time);
      if (!worker.flinch && !worker.fallen) {
        const stride = layout.travel && !locked && !reduced ? Math.sin(worker.walk * 7) * 0.32 : 0;
        g.legs[0].rotation.x = stride;
        g.legs[1].rotation.x = -stride;
        g.armMeshes[0].rotation.x = layout.travel ? -stride : Math.sin(time * 9) * 0.12 - 0.45;
        g.armMeshes[1].rotation.x = layout.travel ? stride : -0.42 - Math.sin(time * 7) * 0.13;
      }
    }
  }

  enableColliders() {
    for (const { pose, layout, fallen } of this.actors) {
      if (!pose) continue;
      const { x, y, z } = pose;
      const add = (shape) => {
        this.world.colliders.push(prepareCollider({ ...shape, worker: layout.id, surface: 'paper' }, this.world.colliders.length));
      };
      if (fallen) add({ type: 'box', c: [x - 0.65, y + 0.26, z], h: [0.72, 0.24, 0.35], zone: 'body' });
      else {
        add({ type: 'cyl', c: [x, y + 0.65, z], r: 0.46, hy: 0.62, zone: 'body' });
        add({ type: 'cyl', c: [x, y + 1.45, z], r: 0.45, hy: 0.34, zone: 'upper' });
      }
    }
  }

  clearColliders() {
    this.world.colliders.length = this.groundColliders;
  }

  impact(contact, shotId) {
    const hit = this.world.colliders[contact.collider];
    const worker = hit?.worker && this.actors.find((actor) => actor.layout.id === hit.worker);
    if (!worker) return null;
    const reaction = workerReaction(this.memory, hit.worker, {
      shotId, zone: hit.zone, strength: contact.strength, now: this.time,
    });
    if (!reaction) return null;
    worker.marks[hit.zone].visible = true;
    worker.flinch = 0.8;
    if (reaction.stagger) worker.stagger = 1;
    return { ...reaction, name: worker.layout.name };
  }

  settle(balls, route, goal) {
    this.clearColliders();
    for (const worker of this.actors) {
      if (!worker.stagger || !worker.pose) continue;
      worker.stagger = 0;
      const { x, y, z } = worker.pose;
      const tx = x - 0.65;
      if (Math.hypot(goal.x - tx, goal.z - z) < 2.5
        || [...route, goal].some((point, index) => {
          const from = route[index - 1] || point;
          const dx = point.x - from.x, dz = point.z - from.z;
          const t = Math.max(0, Math.min(1, ((tx - from.x) * dx + (z - from.z) * dz) / (dx * dx + dz * dz || 1)));
          return Math.hypot(from.x + t * dx - tx, from.z + t * dz - z) < 2.5;
        })
        || balls.some((ball) => ball.visible && Math.hypot(ball.p[0] - tx, ball.p[2] - z) < 1.6)
        || [tx - 0.63, tx, tx + 0.63].some((px) => insideSolid(this.world, [px, y + 0.28, z], 0.17))) continue;
      worker.fallen = 5;
    }
  }

  dispose() {
    this.clearColliders();
    for (const { g, marks } of this.actors) {
      Object.values(marks).forEach((mark) => g.body.remove(mark));
      this.scene.remove(g.root);
      g.dispose();
    }
    this.markShape.dispose();
    this.markInk.dispose();
  }
}
