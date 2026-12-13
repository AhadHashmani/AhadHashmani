// Instanced spectators that bob, cheer and jump with the match's energy.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Stand {
  /** centre of the front row */
  x: number;
  z: number;
  /** direction the crowd faces (radians, 0 = facing -z) */
  facing: number;
  width: number;
  rows: number;
  rowRise: number;
  rowDepth: number;
  y0: number;
}

export interface CrowdOpts {
  stands: Stand[];
  density: number;
  bodyMat: THREE.Material;
  headMat: THREE.Material;
  shirts: THREE.Color[];
  skins: THREE.Color[];
  scale?: number;
  /** skip random seats */
  fill?: number;
  /** squash spectators into flat cut-outs (paper world) */
  flatten?: number;
}

const BOB = /* glsl */ `
  float fid = float(gl_InstanceID);
  float h1 = fract(sin(fid * 12.9898) * 43758.5453);
  float h2 = fract(sin(fid * 78.233 + 1.3) * 43758.5453);
  float bob = abs(sin(uTime * (2.6 + h1 * 2.8) + h2 * 6.2831)) * (0.03 + uExcite * 0.16);
  float jump = max(0.0, sin(uTime * (8.0 + h1 * 3.0) + h1 * 20.0)) * uCheer * 0.55 * step(0.25, h2);
  transformed.y += bob + jump;
  transformed.x += sin(uTime * 1.3 + h2 * 9.0) * 0.03 * uExcite;
`;

export function patchCrowdMaterial(m: THREE.Material, u: { uTime: THREE.IUniform; uExcite: THREE.IUniform; uCheer: THREE.IUniform }) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = u.uTime;
    sh.uniforms.uExcite = u.uExcite;
    sh.uniforms.uCheer = u.uCheer;
    sh.vertexShader = 'uniform float uTime; uniform float uExcite; uniform float uCheer;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BOB);
  };
  m.customProgramCacheKey = () => 'crowd-bob';
}

export class Crowd {
  group = new THREE.Group();
  u = { uTime: { value: 0 }, uExcite: { value: 0.2 }, uCheer: { value: 0 } };
  bodies: THREE.InstancedMesh;
  heads: THREE.InstancedMesh;
  /** eyes and a mouth on every fan, and hair in a few colours */
  faces: THREE.InstancedMesh;
  hair: THREE.InstancedMesh;
  private cheer = 0;
  /** front-row seats (index, head position, facing): where a reaction shot can find a fan */
  private front: { i: number; head: THREE.Vector3; facing: number; scale: number }[] = [];
  private seatMats: THREE.Matrix4[] = [];
  /** the one fan drawn up close for a reaction shot */
  private hero: HeroFan | null = null;
  private heroSeat = -1;
  private heroT = 0;
  private heroLen = 0;

  constructor(o: CrowdOpts) {
    const seats: { p: THREE.Vector3; facing: number; s: number; row: number }[] = [];
    const spacing = 0.72 / o.density;
    for (const st of o.stands) {
      const n = Math.floor(st.width / spacing);
      const c = Math.cos(st.facing),
        sn = Math.sin(st.facing);
      for (let r = 0; r < st.rows; r++) {
        for (let i = 0; i < n; i++) {
          if (Math.random() > (o.fill ?? 0.9)) continue;
          const lx = (i - (n - 1) / 2) * spacing + (Math.random() - 0.5) * 0.12 + (r % 2) * spacing * 0.5;
          const lz = (r + 0.5) * st.rowDepth;
          // local (lx, lz) where +lz goes back (away from the court)
          const x = st.x + c * lx + sn * lz;
          const z = st.z - sn * lx + c * lz;
          seats.push({ p: new THREE.Vector3(x, st.y0 + r * st.rowRise, z), facing: st.facing, s: (o.scale ?? 1) * (0.9 + Math.random() * 0.2), row: r });
        }
      }
    }
    const bodyG = new THREE.CapsuleGeometry(0.26, 0.3, 6, 16);
    bodyG.translate(0, 0.42, 0);
    const headG = new THREE.SphereGeometry(0.22, 20, 14);
    headG.translate(0, 0.98, 0);
    // a face on the front of the head (the crowd faces local −z): two eyes and a smile
    const eye = (x: number) => new THREE.SphereGeometry(0.035, 8, 6).translate(x, 1.01, -0.2);
    const mouth = new THREE.TorusGeometry(0.06, 0.016, 6, 12, Math.PI).rotateZ(Math.PI).translate(0, 0.93, -0.205);
    const faceG = mergeGeometries([eye(-0.075), eye(0.075), mouth])!;
    // hair: a cap over the top and back of the head
    const hairG = new THREE.SphereGeometry(0.235, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(-0.35).translate(0, 1.0, 0.02);
    if (o.flatten) {
      bodyG.scale(1, 1, o.flatten);
      headG.scale(1, 1, o.flatten);
      faceG.scale(1, 1, o.flatten);
      hairG.scale(1, 1, o.flatten);
    }
    const faceMat = new THREE.MeshBasicMaterial({ color: '#1d1a26' });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
    patchCrowdMaterial(faceMat, this.u);
    patchCrowdMaterial(hairMat, this.u);
    const HAIR = ['#2b1d14', '#4a2f1d', '#7a4a26', '#c9a15a', '#151515', '#8b3a2a', '#d9d2c5'].map((c) => new THREE.Color(c));
    patchCrowdMaterial(o.bodyMat, this.u);
    patchCrowdMaterial(o.headMat, this.u);
    this.bodies = new THREE.InstancedMesh(bodyG, o.bodyMat, seats.length);
    this.heads = new THREE.InstancedMesh(headG, o.headMat, seats.length);
    this.faces = new THREE.InstancedMesh(faceG, faceMat, seats.length);
    this.hair = new THREE.InstancedMesh(hairG, hairMat, seats.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    seats.forEach((s, i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, s.facing);
      m.compose(s.p, q, new THREE.Vector3(s.s, s.s, s.s));
      this.bodies.setMatrixAt(i, m);
      this.heads.setMatrixAt(i, m);
      this.faces.setMatrixAt(i, m);
      // a few bald or hatted heads: no hair
      this.hair.setMatrixAt(i, Math.random() < 0.12 ? new THREE.Matrix4().makeScale(0, 0, 0) : m);
      this.hair.setColorAt(i, col.copy(HAIR[Math.floor(Math.random() * HAIR.length)]));
      this.seatMats.push(m.clone());
      if (s.row === 0) this.front.push({ i, head: s.p.clone().add(new THREE.Vector3(0, 0.98 * s.s, 0)), facing: s.facing, scale: s.s });
      this.bodies.setColorAt(i, col.copy(o.shirts[Math.floor(Math.random() * o.shirts.length)]));
      this.heads.setColorAt(i, col.copy(o.skins[Math.floor(Math.random() * o.skins.length)]));
    });
    this.bodies.frustumCulled = false;
    this.heads.frustumCulled = false;
    this.faces.frustumCulled = false;
    this.hair.frustumCulled = false;
    this.group.add(this.bodies, this.heads, this.faces, this.hair);
    this.shirts = o.shirts;
    this.skins = o.skins;
  }

  private shirts: THREE.Color[];
  private skins: THREE.Color[];

  /**
   * A reaction shot: a front-row fan near `near` (the court point the camera should keep behind it, x/z) jumps
   * up surprised. Returns where a camera should sit and look, or null if this stand has no front row.
   */
  react(near: { x: number; z: number }, dur = 1.8, mood: FanMood = 'surprised'): { pos: THREE.Vector3; look: THREE.Vector3 } | null {
    if (!this.front.length) return null;
    // the front-row fan closest to the near end's side, with a little randomness
    const scored = this.front
      .map((f) => ({ f, d: Math.hypot(f.head.x - near.x, f.head.z - near.z) + Math.random() * 6 }))
      .sort((a, b) => a.d - b.d);
    const f = scored[0].f;
    this.endReact();
    if (!this.hero) {
      this.hero = new HeroFan();
      this.group.add(this.hero.group);
    }
    const shirt = this.shirts[Math.floor(Math.random() * this.shirts.length)];
    const skin = this.skins[Math.floor(Math.random() * this.skins.length)];
    this.hero.dress(shirt, skin);
    this.hero.mood = mood;
    this.hero.group.position.copy(f.head).add(new THREE.Vector3(0, -0.98 * f.scale, 0));
    this.hero.group.rotation.y = f.facing;
    this.hero.group.scale.setScalar(f.scale);
    this.hero.group.visible = true;
    // hide the instanced fan in that seat while the close-up one stands in
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const im of [this.bodies, this.heads, this.faces, this.hair]) {
      im.setMatrixAt(f.i, zero);
      im.instanceMatrix.needsUpdate = true;
    }
    this.heroSeat = f.i;
    this.heroT = 0;
    this.heroLen = dur;
    // the camera: in front of the fan (towards the court), at head height, looking at the face
    const fwd = new THREE.Vector3(-Math.sin(f.facing), 0, -Math.cos(f.facing));
    const look = f.head.clone().add(new THREE.Vector3(0, 0.05, 0));
    const pos = f.head.clone().addScaledVector(fwd, 2.7).add(new THREE.Vector3(0.45, 0.18, 0));
    return { pos, look };
  }

  private endReact() {
    if (this.heroSeat < 0) return;
    const m = this.seatMats[this.heroSeat];
    for (const im of [this.bodies, this.heads, this.faces]) {
      im.setMatrixAt(this.heroSeat, m);
      im.instanceMatrix.needsUpdate = true;
    }
    this.hair.setMatrixAt(this.heroSeat, m);
    this.hair.instanceMatrix.needsUpdate = true;
    this.heroSeat = -1;
    if (this.hero) this.hero.group.visible = false;
  }

  cheerNow(amount = 1) {
    this.cheer = Math.max(this.cheer, amount);
  }

  update(t: number, dt: number, excitement: number) {
    this.cheer = Math.max(0, this.cheer - dt * 0.45);
    this.u.uTime.value = t;
    this.u.uExcite.value += (excitement - this.u.uExcite.value) * Math.min(1, dt * 2);
    this.u.uCheer.value = Math.min(1, this.cheer);
    if (this.heroSeat >= 0 && this.hero) {
      this.heroT += dt;
      this.hero.pose(this.heroT, this.heroLen);
      if (this.heroT > this.heroLen + 0.6) this.endReact();
    }
  }
}

export type FanMood = 'surprised' | 'disappointed';

/**
 * One fan built for a close-up: a proper face (whites, pupils, brows, a mouth that opens) and hands. pose()
 * plays the surprise: a jolt back, eyes wide, brows up, mouth a big O, hands to the cheeks, then a cheer.
 */
class HeroFan {
  group = new THREE.Group();
  mood: FanMood = 'surprised';
  private body: THREE.Mesh;
  private head: THREE.Group;
  private skinMat = new THREE.MeshStandardMaterial({ color: '#f1c7a0', roughness: 0.6 });
  private shirtMat = new THREE.MeshStandardMaterial({ color: '#e4572e', roughness: 0.8 });
  private eyes: THREE.Mesh[] = [];
  private brows: THREE.Mesh[] = [];
  private mouth: THREE.Mesh;
  private hands: THREE.Mesh[] = [];

  constructor() {
    const ink = new THREE.MeshBasicMaterial({ color: '#1d1a26' });
    const white = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const mouthMat = new THREE.MeshBasicMaterial({ color: '#5a1f2a' });
    this.body = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.3, 8, 20).translate(0, 0.42, 0), this.shirtMat);
    this.head = new THREE.Group();
    this.head.position.set(0, 0.98, 0);
    this.head.add(new THREE.Mesh(new THREE.SphereGeometry(0.22, 28, 20), this.skinMat));
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.235, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(-0.35).translate(0, 0.02, 0.02), new THREE.MeshStandardMaterial({ color: '#3a2618', roughness: 0.85 }));
    this.head.add(hair);
    for (const x of [-0.075, 0.075]) {
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), white);
      w.position.set(x, 0.03, -0.185);
      w.scale.set(1, 1.15, 0.5);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), ink);
      pupil.position.set(0, 0, -0.035);
      w.add(pupil);
      this.eyes.push(w);
      this.head.add(w);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.016, 0.02), ink);
      brow.position.set(x, 0.1, -0.2);
      this.brows.push(brow);
      this.head.add(brow);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), this.skinMat);
      this.hands.push(hand);
      this.group.add(hand);
    }
    this.mouth = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), mouthMat);
    this.mouth.position.set(0, -0.08, -0.2);
    this.head.add(this.mouth);
    this.group.add(this.body, this.head);
    this.group.visible = false;
  }

  /** disappointed: head drops, brows tilt up in the middle, a frown, hands on the head, a sigh */
  private slump(t: number, len: number, k: (a: number, b: number) => number, ease: (x: number) => number) {
    const sad = ease(k(0.15, 0.6)) * (1 - ease(k(len - 0.2, len + 0.3)));
    const sigh = Math.sin(t * 2.2) * 0.04 * sad;
    this.head.position.set(0, 0.98 - 0.06 * sad + sigh * 0.5, -0.02 * sad);
    this.head.rotation.x = 0.32 * sad;
    this.head.rotation.z = 0.08 * sad * Math.sin(t * 1.5);
    for (const e of this.eyes) e.scale.set(1, 1.15 - 0.45 * sad, 0.5);
    this.brows.forEach((b, i) => {
      b.position.y = 0.1 + 0.01 * sad;
      b.rotation.z = (i ? 1 : -1) * 0.4 * sad;
    });
    // a frown: the mouth flattens wide and slides down
    this.mouth.scale.set(0.9 + 0.5 * sad, 0.3 - 0.12 * sad, 0.5);
    this.mouth.position.y = -0.09 - 0.015 * sad;
    // hands come up onto the top of the head
    this.hands.forEach((h, i) => {
      const sx = i ? 1 : -1;
      const downX = sx * 0.3, downY = 0.45, downZ = -0.05;
      const topX = sx * 0.16, topY = 1.2 - 0.06 * sad, topZ = 0.02;
      h.position.set(downX + (topX - downX) * sad, downY + (topY - downY) * sad, downZ + (topZ - downZ) * sad);
    });
  }

  dress(shirt: THREE.Color, skin: THREE.Color) {
    this.shirtMat.color.copy(shirt);
    this.skinMat.color.copy(skin);
  }

  pose(t: number, len: number) {
    const k = (a: number, b: number) => Math.max(0, Math.min(1, (t - a) / (b - a)));
    const ease = (x: number) => x * x * (3 - 2 * x);
    if (this.mood === 'disappointed') return this.slump(t, len, k, ease);
    const shock = ease(k(0.1, 0.35)) * (1 - ease(k(len - 0.3, len)));
    const cheer = ease(k(len - 0.5, len + 0.3));
    // jolt back and up, then settle into a cheer
    this.head.position.set(0, 0.98 + 0.05 * shock, 0.04 * shock);
    this.head.rotation.x = -0.25 * shock + Math.sin(t * 14) * 0.03 * cheer;
    for (const e of this.eyes) e.scale.set(1 + 0.45 * shock, 1.15 + 0.6 * shock, 0.5);
    this.brows.forEach((b, i) => {
      b.position.y = 0.1 + 0.05 * shock;
      b.rotation.z = (i ? -1 : 1) * 0.25 * shock;
    });
    // the mouth drops open into an O
    this.mouth.scale.set(0.6 + 0.6 * shock, 0.35 + 1.4 * shock, 0.6);
    this.mouth.position.y = -0.08 - 0.02 * shock;
    // hands fly up to the cheeks, then up in the air for the cheer
    this.hands.forEach((h, i) => {
      const sx = i ? 1 : -1;
      const cheekX = sx * 0.2, cheekY = 0.93, cheekZ = -0.08;
      const downX = sx * 0.3, downY = 0.45, downZ = -0.05;
      const upX = sx * 0.32, upY = 1.45 + Math.sin(t * 12 + i) * 0.05, upZ = -0.05;
      const a = shock * (1 - cheer);
      h.position.set(downX + (cheekX - downX) * a + (upX - downX) * cheer, downY + (cheekY - downY) * a + (upY - downY) * cheer, downZ + (cheekZ - downZ) * a + (upZ - downZ) * cheer);
    });
  }
}
