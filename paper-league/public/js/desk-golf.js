/**
 * Desk Mini Golf — the big-screen build.
 *
 * The heart of this mode is the phone-party-games golf loop: tilt aims the
 * line, a swing sets the pace, the ball rolls with friction, banks off the
 * rails and is only captured when it reaches the cup slowly enough. The course
 * is rebuilt as one very long office hole, and the ball is a rigid body in
 * Jolt rather than a hand-rolled 2D circle. Everything the player reads — the
 * route tour, the paper avatar, the paperclip clubs, the minimap and the
 * hole-relative arrow — is Paper League's own.
 */
import * as THREE from '/vendor/three.module.js';
import Jolt from '/vendor/jolt/jolt-physics.js';
import { makeRenderer, fitCamera } from './party/arena.js';
import { sfx } from './party/audio.js';
import { drawAvatar, idlePose, swingPose } from './avatar.js';
import { MotionReader } from '/shared/motion.js';
import {
  DESK_GOLF, GOLF_CLUBS, MAX_SHOT_SPEED,
  aimVector, assistedAim, bearingToHole, cupDistance, cycleClub, formatMetres, forgivingPower,
  isHoled, relativeBearing, scoreName,
} from '/shared/desk-golf.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

const LAYER_STATIC = 0;
const LAYER_MOVING = 1;
const WORLD = { x0: -9.2, x1: 9.2, z0: -57.8, z1: 17.4 };
const INTRO_SECONDS = 11.2;
const SWING_SECONDS = 0.58;

let joltPromise = null;
function loadJolt() {
  if (!joltPromise) joltPromise = Jolt();
  return joltPromise;
}

/* ── paper textures ─────────────────────────────────────────────────────── */

function grainCanvas(base, fleck, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i += 1) {
    const a = Math.random() * 0.09;
    ctx.fillStyle = `rgba(${fleck},${a})`;
    ctx.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
  return c;
}

function paperTexture(base = '#f2e8d5', fleck = '74,63,48', repeat = [6, 12]) {
  const tex = new THREE.CanvasTexture(grainCanvas(base, fleck));
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function labelTexture(title, sub = '', accent = '#ff6a3d') {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 200;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(255,253,246,0.94)';
  ctx.strokeStyle = '#2a2b3d';
  ctx.lineWidth = 8;
  const x = 10, y = 18, w = 620, h = 164, r = 22;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillRect(x + 24, y + 26, 10, 54);
  ctx.fillStyle = '#2a2b3d';
  ctx.font = '900 50px "Baloo 2", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x + 54, y + 56);
  if (sub) {
    ctx.fillStyle = 'rgba(42,43,61,0.64)';
    ctx.font = '700 27px "Nunito", system-ui, sans-serif';
    ctx.fillText(sub, x + 54, y + 110);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.86,
    metalness: opts.metalness ?? 0.02,
    flatShading: opts.flat ?? false,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    map: opts.map ?? null,
  });
}

/* ── Jolt world ─────────────────────────────────────────────────────────── */

async function createJoltWorld() {
  const J = await loadJolt();
  const settings = new J.JoltSettings();
  const layers = new J.ObjectLayerPairFilterTable(2);
  layers.EnableCollision(LAYER_STATIC, LAYER_MOVING);
  layers.EnableCollision(LAYER_MOVING, LAYER_MOVING);

  const bpStatic = new J.BroadPhaseLayer(0);
  const bpMoving = new J.BroadPhaseLayer(1);
  const bp = new J.BroadPhaseLayerInterfaceTable(2, 2);
  bp.MapObjectToBroadPhaseLayer(LAYER_STATIC, bpStatic);
  bp.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
  settings.mObjectLayerPairFilter = layers;
  settings.mBroadPhaseLayerInterface = bp;
  settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(
    settings.mBroadPhaseLayerInterface, 2, settings.mObjectLayerPairFilter, 2,
  );

  const jolt = new J.JoltInterface(settings);
  J.destroy(settings);
  const system = jolt.GetPhysicsSystem();
  return { J, jolt, system, bodyInterface: system.GetBodyInterface() };
}

/* ── the game ───────────────────────────────────────────────────────────── */

export class DeskGolfGame {
  constructor({ canvas, socket, avatar, onEnd }) {
    this.canvas = canvas;
    this.socket = socket;
    this.avatar = avatar || { species: 'fox', palette: 0, number: 7, hand: 'right', name: 'You' };
    this.onEnd = onEnd;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe9dfcd);
    this.scene.fog = new THREE.Fog(0xe9dfcd, 32, 88);
    this.camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.08, 150);
    this.camera.position.set(0, 4, 15);
    this.renderer = makeRenderer(canvas);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));

    this.dead = false;
    this.paused = false;
    this.ready = false;
    this.started = false;
    this.intro = false;
    this.introT = 0;
    this.introDuration = INTRO_SECONDS;
    this.over = false;
    this.ended = false;
    this.rolling = false;
    this.holed = false;
    this.time = 0;
    this.startedAt = 0;
    this.strokes = 0;
    this.clubIndex = 0;
    this.aim = 0;
    this.lastPower = 0;
    this.shotAt = 0;
    this.swingStart = -10;
    this.swingT = 1;
    this.powerDisplay = 0;
    this.phoneTilt = 0;
    this.phoneAt = 0;
    this.keys = new Set();
    this.readers = new Map();
    this.avatarDirty = true;
    this.avatarAt = 0;
    this.lastHudAt = 0;
    this.lastMapAt = 0;
    this.lastSafe = { ...DESK_GOLF.tee };
    this.hudCache = {};
    this.colliders = [];
    this.mapWalls = [];
    this.markers = [];
    this.arrowAngle = 0;
    this.introIndex = -1;
    this.frame = 0;
    this.raf = 0;
    this._loop = this._loop.bind(this);

    this.el = {
      start: $('golf-start'),
      startBtn: $('golf-start-btn'),
      startNote: $('golf-load'),
      hud: $('golf-hud'),
      strokes: $('golf-strokes'),
      par: $('golf-par'),
      club: $('golf-club'),
      clubBlurb: $('golf-club-blurb'),
      distance: $('golf-distance'),
      status: $('golf-status'),
      power: $('golf-power'),
      arrow: $('golf-arrow'),
      arrowWrap: $('golf-arrow-wrap'),
      arrowDist: $('golf-arrow-dist'),
      minimap: $('golf-minimap'),
      caption: $('golf-caption'),
      captionKicker: $('golf-caption-kicker'),
      captionSub: $('golf-caption-sub'),
      skip: $('golf-skip'),
      toast: $('golf-toast'),
      tour: $('golf-tour-progress'),
      help: $('golf-help'),
    };

    // A fresh round must never inherit the previous round's retired start card
    // or leave the HUD visible behind it: destroy() hides both, and a new
    // instance is built when the player comes back through the lobby.
    if (this.el.start) this.el.start.hidden = false;
    if (this.el.hud) this.el.hud.hidden = true;
    if (this.el.caption) this.el.caption.hidden = true;
    if (this.el.skip) this.el.skip.hidden = true;
    if (this.el.help) this.el.help.hidden = false;
    if (this.el.startBtn) {
      this.el.startBtn.disabled = true;
      this.el.startBtn.textContent = 'FOLDING THE COURSE';
    }
    this._setStartNote('Folding the office…');

    this._buildBase();
    this._bind();
    this.resize();

    this.readyPromise = this._boot();
    this.loopStartedAt = performance.now();
    this.raf = requestAnimationFrame(this._loop);
  }

  /* ── setup ─────────────────────────────────────────────────────────────── */

  async _boot() {
    this._setStartNote('Folding the office…');
    try {
      this.physics = await createJoltWorld();
      this._buildOffice();
      this._buildBall();
      this._buildAimGuide();
      this._buildAvatarCutout();
      this._buildClubRig();
      this._buildMinimap();
      this._resetBall(true);
      this.ready = true;
      if (this.el.startBtn) {
        this.el.startBtn.disabled = false;
        this.el.startBtn.textContent = 'START THE TOUR';
      }
      this._setStartNote(`${DESK_GOLF.lengthLabel} · PAR ${DESK_GOLF.par} · JOLT PHYSICS READY`);
      this._syncHud(true);
    } catch (err) {
      console.error('[desk golf] boot failed', err);
      this._setStartNote(`Could not start the course: ${err?.message || err}`);
      if (this.el.startBtn) this.el.startBtn.disabled = true;
    }
  }

  _setStartNote(text) {
    if (this.el.startNote) this.el.startNote.textContent = text;
  }

  _buildBase() {
    const hemi = new THREE.HemisphereLight(0xfdf4e2, 0x6d6252, 1.45);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0d2, 2.25);
    sun.position.set(-14, 24, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -24;
    sun.shadow.camera.right = 24;
    sun.shadow.camera.top = 30;
    sun.shadow.camera.bottom = -30;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 100;
    sun.shadow.bias = -0.0015;
    this.scene.add(sun);
    this.sun = sun;
    const fill = new THREE.DirectionalLight(0xbcd4ea, 0.55);
    fill.position.set(16, 10, -20);
    this.scene.add(fill);

    this.mats = {
      paper: mat(0xf2e8d5, { map: paperTexture('#f2e8d5', '76,64,47', [8, 18]) }),
      wall: mat(0xeee4d0, { roughness: 0.96 }),
      wallEdge: mat(0xd9c9ac),
      ink: mat(0x2a2b3d),
      floor: mat(0xffffff, { map: paperTexture('#d9cbb4', '82,69,52', [14, 28]), roughness: 0.98 }),
      upperFloor: mat(0xffffff, { map: paperTexture('#cbbda6', '82,69,52', [12, 14]), roughness: 0.98 }),
      green: mat(0x6f9d68, { roughness: 0.94 }),
      greenLight: mat(0x83b47b, { roughness: 0.94 }),
      wood: mat(0xb98552, { roughness: 0.76 }),
      woodDark: mat(0x8f623a),
      metal: mat(0xaeb7c1, { roughness: 0.38, metalness: 0.45 }),
      orange: mat(0xff6a3d, { roughness: 0.62 }),
      sun: mat(0xffc94d, { roughness: 0.7 }),
      sky: mat(0x9fd4e7, { roughness: 0.4 }),
      glass: new THREE.MeshStandardMaterial({
        color: 0xaed7e5, roughness: 0.18, metalness: 0.05,
        transparent: true, opacity: 0.34, side: THREE.DoubleSide,
      }),
      screen: mat(0x20283b, { roughness: 0.28, emissive: 0x15243d, emissiveIntensity: 0.6 }),
      paperWhite: mat(0xfffdf6, { roughness: 0.9 }),
      plant: mat(0x557d4d, { roughness: 0.9 }),
      pot: mat(0xc97b4d, { roughness: 0.8 }),
      rug: mat(0xb6a58a, { roughness: 1 }),
      black: mat(0x15171e, { roughness: 0.9 }),
      chrome: mat(0xdce4e8, { roughness: 0.25, metalness: 0.55 }),
    };
  }

  _box(w, h, d, material, x, y, z, opts = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.ry) mesh.rotation.y = opts.ry;
    if (opts.rz) mesh.rotation.z = opts.rz;
    mesh.castShadow = opts.cast !== false;
    mesh.receiveShadow = opts.receive !== false;
    (opts.parent || this.scene).add(mesh);
    return mesh;
  }

  /** A wall that the ball actually collides with, and that the minimap draws. */
  _wall(x, z, w, d, opts = {}) {
    const h = opts.height ?? 1.38;
    const base = opts.base ?? (z < DESK_GOLF.stairTopZ ? DESK_GOLF.upperFloor : DESK_GOLF.lowerFloor);
    const material = opts.material || this.mats.wall;
    const y = base + h / 2;
    const mesh = this._box(w, h, d, material, x, y, z, { cast: opts.cast !== false });
    // A warm top cap is the printed "fold" on every partition.
    this._box(w + 0.02, 0.035, d + 0.02, opts.cap || this.mats.orange, x, base + h + 0.015, z, { cast: false, receive: false });
    if (opts.collide !== false) this._staticBox(x, y, z, w / 2, h / 2, d / 2);
    if (opts.map !== false) {
      this.mapWalls.push({ x, z, w, d, upper: base > 1 });
    }
    return mesh;
  }

  _staticBox(x, y, z, hw, hh, hd, rotation = null) {
    if (!this.physics) return null;
    const { J, bodyInterface } = this.physics;
    const shape = new J.BoxShape(new J.Vec3(hw, hh, hd), 0.02, null);
    const q = rotation
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(rotation.rx || 0, rotation.ry || 0, rotation.rz || 0))
      : new THREE.Quaternion();
    const settings = new J.BodyCreationSettings(
      shape,
      new J.RVec3(x, y, z),
      new J.Quat(q.x, q.y, q.z, q.w),
      J.EMotionType_Static,
      LAYER_STATIC,
    );
    settings.mFriction = 0.64;
    settings.mRestitution = 0.32;
    const id = bodyInterface.CreateAndAddBody(settings, J.EActivation_Activate);
    J.destroy(settings);
    this.colliders.push(id);
    return id;
  }

  _marker(x, y, z, text, sub = '', color = '#ff6a3d', width = 2.8) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: labelTexture(text, sub, color), transparent: true, depthWrite: false,
    }));
    sprite.position.set(x, y, z);
    sprite.scale.set(width, width * 0.3125, 1);
    this.scene.add(sprite);
    this.markers.push(sprite);
    return sprite;
  }

  _rug(x, z, w, d, material = this.mats.green, y = 0.011, ry = 0) {
    const m = this._box(w, 0.025, d, material, x, y, z, { ry, cast: false });
    m.receiveShadow = true;
    return m;
  }

  /* ── the office ────────────────────────────────────────────────────────── */

  _buildOffice() {
    const L = DESK_GOLF.lowerFloor;
    const U = DESK_GOLF.upperFloor;

    // Two slabs and the staircase that joins them.
    this._box(31, 0.34, 78, this.mats.floor, 0, L - 0.17, -20, { cast: false });
    this._box(27, 0.34, 24, this.mats.upperFloor, 0, U - 0.17, -46, { cast: false });
    this._staticBox(0, L - 0.17, -20, 15.5, 0.17, 39);
    this._staticBox(0, U - 0.17, -46, 13.5, 0.17, 12);

    // Long strip lights above the route.
    for (const z of [13, 6, -2, -10, -18, -26, -36, -44, -52]) {
      const upper = z < DESK_GOLF.stairTopZ;
      this._box(6.4, 0.08, 0.18, this.mats.paperWhite, 0, (upper ? U : L) + 3.3, z, { cast: false, receive: false });
      const glow = new THREE.PointLight(0xfff4de, 8, 13, 2);
      glow.position.set(0, (upper ? U : L) + 2.8, z);
      this.scene.add(glow);
    }

    /* The bullpen: a start desk, cubicles and a way out at the far end. */
    this._wall(-7, 9.6, 0.24, 13.2, { height: 3.1, map: true });
    this._wall(7, 9.6, 0.24, 13.2, { height: 3.1, map: true });
    this._wall(0, 16.2, 14.2, 0.24, { height: 3.1, map: true });
    // Front wall with a 4.4 m doorway into the corridor.
    this._wall(-4.8, 3.1, 4.4, 0.24, { map: true });
    this._wall(4.8, 3.1, 4.4, 0.24, { map: true });
    // Windows on the side walls.
    for (const x of [-6.88, 6.88]) {
      for (const z of [7.5, 11.5, 14.8]) {
        this._box(0.05, 1.25, 2.25, this.mats.glass, x, 2.1, z, { cast: false });
      }
    }

    this._buildStartDesk();
    this._desk(-4.25, 7.2, { ry: 0.1 });
    this._desk(4.2, 7.6, { ry: -0.15 });
    this._desk(-4.3, 11.8, { ry: 0.2 });
    this._desk(4.25, 12.2, { ry: -0.08 });
    this._desk(-4.4, 14.8, { ry: 0.02 });
    this._chair(-3.2, 8.2, 0.4);
    this._chair(3.1, 8.6, -0.2);
    this._chair(-3.2, 12.8, 2.8);
    this._plant(-6.1, 4.5, 1.05);
    this._plant(6.1, 4.4, 0.9);
    this._plant(-5.9, 15.1, 0.8);
    this._filingCabinet(-6.2, 9.7, 0);
    this._marker(0, 2.4, 15.5, 'THE LONG FOLD', 'A desk-to-boardroom putt · 63 m', '#ff6a3d', 4.1);
    this._marker(-5.9, 2.2, 3.35, 'BULLPEN', 'holes 1–18? just this one', '#4457a8', 2.4);

    // Printed route chevrons. They are scenery, not guides the ball obeys.
    for (let z = 8.6; z > 3.8; z -= 1.35) this._chevron(0, L, z, 0);
    for (let z = 2.4; z > -13.2; z -= 1.7) this._chevron(0, L, z, 0);

    /* Corridor */
    this._wall(-3.05, -5.5, 0.2, 17.2, { map: true });
    this._wall(3.05, -5.5, 0.2, 17.2, { map: true });
    this._wall(-2.1, -14.15, 1.9, 0.2, { map: true });
    this._wall(2.1, -14.15, 1.9, 0.2, { map: true });
    for (const z of [-2.4, -7.2, -11.8]) {
      for (const x of [-2.9, 2.9]) {
        this._box(0.04, 1.65, 1.65, this.mats.glass, x, 1.3, z, { cast: false });
      }
    }
    this._copier(2.05, -5.1, -0.1);
    this._plant(-2.1, -9.3, 0.75);
    this._waterCooler(-2.25, -2.2);
    this._marker(-2.9, 2.0, -1.8, 'CORRIDOR', 'mind the copier', '#6f8f5f', 2.2);
    this._wallArt(2.93, -2.9, 0, 2.2, 1.9);
    this._wallArt(-2.93, -8.6, Math.PI, 1.6, 1.25);

    /* Elevator bank / lobby */
    this._wall(-5.2, -17.1, 0.22, 6.2, { map: true });
    this._wall(5.2, -17.1, 0.22, 6.2, { map: true });
    this._wall(-3.55, -20.15, 3.3, 0.22, { map: true });
    this._wall(3.55, -20.15, 3.3, 0.22, { map: true });
    this._wall(-5.2, -14.15, 0.22, 0.3, { map: false });
    this._elevator(4.12, -17.25);
    this._bench(-3.8, -16.1);
    this._plant(-3.85, -19.1, 0.72);
    this._marker(-3.7, 2.1, -14.3, 'ELEVATOR BANK', 'floor 2 is quicker on foot', '#4457a8', 2.7);
    this._rug(0, -17.1, 3.1, 6.0, this.mats.rug, L + 0.012);
    for (let z = -14.8; z > -19.9; z -= 1.35) this._chevron(0.55, L + 0.02, z, 0.03);

    /* Breakroom */
    this._wall(-6, -24.6, 0.22, 9.0, { map: true });
    this._wall(6, -24.6, 0.22, 9.0, { map: true });
    this._wall(-4.0, -29.15, 4.0, 0.22, { map: true });
    this._wall(4.0, -29.15, 4.0, 0.22, { map: true });
    this._coffeeCounter(4.8, -24.5);
    this._breakTable(-3.6, -24.1);
    this._sofa(4.2, -27.2);
    this._plant(-4.9, -28.1, 0.9);
    this._fridge(5.45, -22.1);
    this._marker(-4.5, 2.1, -29.0, 'BREAKROOM', 'the coffee is a hazard', '#c78b2f', 2.4);
    for (let z = -21; z > -28.6; z -= 1.5) this._chevron(-0.6, L, z, 0);
    this._rug(-0.6, -24.7, 2.1, 7.0, this.mats.greenLight, L + 0.014);

    /* Stairs */
    this._buildStairs();
    this._wall(-2.9, -31.8, 0.18, 4.9, { map: true });
    this._wall(2.9, -31.8, 0.18, 4.9, { map: true });
    this._marker(-3.55, 2.5, -30.2, 'STAIRS', 'the cup is upstairs', '#ff6a3d', 2.2);

    /* Upper hall */
    this._wall(-6, -38.0, 0.22, 8.0, { map: true });
    this._wall(6, -38.0, 0.22, 8.0, { map: true });
    this._wall(-4.0, -42.15, 4.0, 0.22, { map: true, base: U });
    this._wall(4.0, -42.15, 4.0, 0.22, { map: true, base: U });
    this._elevator(4.7, -39.7, U);
    this._desk(-4.0, -37.0, { ry: 0.2, base: U });
    this._plant(-5.2, -41.2, 0.75, U);
    this._filingCabinet(5.2, -36.4, U);
    this._marker(-4.4, U + 2.0, -34.9, 'UPPER FLOOR', 'boardroom, last door', '#4457a8', 2.4);
    for (let z = -34.6; z > -41.8; z -= 1.35) this._chevron(0, U, z, 0);

    /* Boardroom and the far cup. */
    this._wall(-8.15, -49.2, 0.25, 15.0, { height: 3.0, map: true, base: U });
    this._wall(8.15, -49.2, 0.25, 15.0, { height: 3.0, map: true, base: U });
    this._wall(-5.7, -56.75, 4.8, 0.25, { height: 3.0, map: true, base: U });
    this._wall(5.7, -56.75, 4.8, 0.25, { height: 3.0, map: true, base: U });
    this._boardTable(4.15, -48.6);
    this._whiteboard(-7.9, -48.2, U);
    this._plant(-7.2, -55.6, 1.1, U);
    this._plant(7.2, -55.7, 0.9, U);
    this._sofa(-6.4, -44.5, U);
    this._marker(-5.4, U + 2.35, -42.4, 'BOARDROOM', 'the cup is at the far end', '#e2668e', 3.1);

    // The putting surface, one readable green line through every room.
    this._courseMat();
    this._buildCup();
    this._buildBeacon();

    // A few open ceiling beams keep the top-down view from feeling like a
    // floor plan; they sit above the camera's eyeline at play height.
    for (const z of [16, 3, -14, -29, -42, -56]) {
      this._box(18, 0.12, 0.22, this.mats.wallEdge, 0, 3.55 + (z < -34 ? U : 0), z, { cast: false, receive: false });
    }
  }

  _courseMat() {
    const L = DESK_GOLF.lowerFloor;
    const U = DESK_GOLF.upperFloor;
    const seg = (x1, z1, x2, z2, width = 1.85, y = L + 0.018) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const ry = Math.atan2(dx, dz);
      this._rug((x1 + x2) / 2, (z1 + z2) / 2, width, len, this.mats.green, y, ry);
    };
    seg(0, 9.6, 0, 3.5);
    seg(0, 3.5, 0, -13.9);
    seg(0, -13.9, 0.55, -20.3);
    seg(0.55, -20.3, -0.6, -28.8);
    seg(-0.6, -28.8, 0, -29.45);
    seg(0, -34.2, 0, -42.0, 1.85, U + 0.018);
    seg(0, -42.0, -2.1, -50.5, 1.85, U + 0.018);
    seg(-2.1, -50.5, -2.1, -55.7, 2.2, U + 0.018);

    // The staircase gets a green tread over each visual step.
    const steps = 12;
    for (let i = 0; i < steps; i += 1) {
      const t = (i + 0.5) / steps;
      const z = DESK_GOLF.stairBottomZ + (DESK_GOLF.stairTopZ - DESK_GOLF.stairBottomZ) * t;
      const y = L + (U - L) * t;
      this._box(1.9, 0.025, 0.34, this.mats.green, 0, y + 0.02, z, { cast: false });
    }
  }

  _chevron(x, y, z, ry = 0) {
    const shape = new THREE.Shape();
    shape.moveTo(-0.18, 0);
    shape.lineTo(0, -0.2);
    shape.lineTo(0.18, 0);
    shape.lineTo(0.08, 0);
    shape.lineTo(0, -0.1);
    shape.lineTo(-0.08, 0);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffefce, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.PI + ry;
    mesh.position.set(x, y + 0.028, z);
    this.scene.add(mesh);
  }

  _buildStartDesk() {
    const L = DESK_GOLF.lowerFloor;
    const topY = 1.0;
    this._box(2.9, 0.09, 1.55, this.mats.wood, 0, topY, 10.25);
    for (const [x, z] of [[-1.3, 9.65], [1.3, 9.65], [-1.3, 10.85], [1.3, 10.85]]) {
      this._box(0.11, 0.95, 0.11, this.mats.metal, x, L + 0.49, z);
    }
    // A monitor, keyboard, mug and a drift of paper at the back of the desk.
    this._box(1.0, 0.62, 0.06, this.mats.screen, 0.72, 1.44, 10.98, { rx: -0.08 });
    this._box(0.08, 0.3, 0.08, this.mats.ink, 0.72, 1.14, 10.99);
    this._box(1.12, 0.04, 0.3, this.mats.ink, -0.55, 1.05, 10.9);
    this._box(0.26, 0.32, 0.26, this.mats.paperWhite, -1.18, 1.17, 10.7);
    this._box(0.26, 0.04, 0.26, this.mats.orange, -1.18, 1.34, 10.7);
    this._box(0.32, 0.02, 0.42, this.mats.paperWhite, 1.1, 1.06, 10.72, { ry: 0.28 });
    this._box(0.32, 0.015, 0.42, this.mats.paperWhite, 1.07, 1.075, 10.7, { ry: -0.16 });
    this._box(0.34, 0.55, 0.25, this.mats.green, 0, 1.12, 11.12, { ry: 0.2 });
    this._marker(0, 2.15, 10.4, 'DESK ONE', 'tee it up', '#ff6a3d', 1.9);
    this._chair(0, 11.35, Math.PI);

    // The desk edge is a wall so a wayward first putt does not simply drop
    // through the furniture. The ramp leaves the front edge open.
    this._staticBox(0, 0.5, 10.25, 1.45, 0.5, 0.78);
    // Ramp from the desk down to the bullpen floor.
    const rampRun = 1.8;
    const drop = topY - L;
    const angle = Math.atan2(drop, rampRun);
    const rampY = (topY + L) / 2;
    const rampZ = 9.47 - rampRun / 2;
    this._box(2.3, 0.09, Math.hypot(rampRun, drop), this.mats.greenLight, 0, rampY, rampZ, { rx: -angle, cast: true });
    this._staticBox(0, rampY, rampZ, 1.15, 0.08, Math.hypot(rampRun, drop) / 2, { rx: -angle });
    for (const side of [-1.08, 1.08]) {
      this._box(0.06, 0.18, Math.hypot(rampRun, drop), this.mats.orange, side, rampY + 0.12, rampZ, { rx: -angle });
    }
    this._box(2.3, 0.02, 0.32, this.mats.sun, 0, topY + 0.05, 9.64, { cast: false });
  }

  _desk(x, z, { ry = 0, base = 0 } = {}) {
    const g = new THREE.Group();
    g.position.set(x, base, z);
    g.rotation.y = ry;
    this.scene.add(g);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 1.0), this.mats.wood);
    top.position.y = 0.82;
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);
    for (const [lx, lz] of [[-0.92, -0.38], [0.92, -0.38], [-0.92, 0.38], [0.92, 0.38]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.78, 0.08), this.mats.metal);
      leg.position.set(lx, 0.39, lz);
      leg.castShadow = true;
      g.add(leg);
    }
    const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.46, 0.05), this.mats.screen);
    monitor.position.set(0.34, 1.08, -0.18);
    monitor.rotation.y = -0.1;
    g.add(monitor);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.21, 0.06), this.mats.ink);
    stand.position.set(0.34, 0.87, -0.18);
    g.add(stand);
    const keys = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.025, 0.24), this.mats.ink);
    keys.position.set(-0.25, 0.87, 0.16);
    keys.rotation.y = 0.05;
    g.add(keys);
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.012, 0.38), this.mats.paperWhite);
    paper.position.set(-0.78, 0.87, 0.05);
    paper.rotation.y = -0.2;
    g.add(paper);
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.12, 12), this.mats.paperWhite);
    mug.position.set(0.8, 0.91, 0.22);
    g.add(mug);
    this._staticBox(x, base + 0.45, z, 1.05, 0.45, 0.5);
    this._chair(x, z + 0.82, Math.PI + ry * 0.2, base);
  }

  _chair(x, z, ry = 0, base = 0) {
    const g = new THREE.Group();
    g.position.set(x, base, z);
    g.rotation.y = ry;
    this.scene.add(g);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.07, 0.44), this.mats.ink);
    seat.position.y = 0.45;
    seat.castShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.48, 0.06), this.mats.ink);
    back.position.set(0, 0.7, -0.19);
    g.add(back);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.4, 8), this.mats.metal);
    pole.position.y = 0.23;
    g.add(pole);
    for (let i = 0; i < 4; i += 1) {
      const a = i * Math.PI / 2;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.05), this.mats.metal);
      foot.position.set(Math.cos(a) * 0.18, 0.04, Math.sin(a) * 0.18);
      foot.rotation.y = -a;
      g.add(foot);
    }
  }

  _plant(x, z, scale = 1, base = 0) {
    const g = new THREE.Group();
    g.position.set(x, base, z);
    g.scale.setScalar(scale);
    this.scene.add(g);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.17, 0.36, 10), this.mats.pot);
    pot.position.y = 0.18;
    pot.castShadow = true;
    g.add(pot);
    for (let i = 0; i < 7; i += 1) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.72, 4), this.mats.plant);
      const a = i * 2.4;
      leaf.position.set(Math.cos(a) * 0.13, 0.68 + (i % 3) * 0.08, Math.sin(a) * 0.13);
      leaf.rotation.z = 0.35 * Math.cos(a);
      leaf.rotation.x = 0.35 * Math.sin(a);
      leaf.castShadow = true;
      g.add(leaf);
    }
    this._staticBox(x, base + 0.25, z, 0.24 * scale, 0.25 * scale, 0.24 * scale);
  }

  _filingCabinet(x, z, base = 0) {
    this._box(0.62, 1.12, 0.56, this.mats.metal, x, base + 0.56, z);
    for (let i = 0; i < 3; i += 1) {
      this._box(0.44, 0.05, 0.04, this.mats.ink, x, base + 0.3 + i * 0.3, z + 0.3);
    }
    this._staticBox(x, base + 0.56, z, 0.31, 0.56, 0.28);
  }

  _copier(x, z, ry = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    this.scene.add(g);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.9, 0.75), this.mats.paperWhite);
    body.position.y = 0.62;
    body.castShadow = true;
    g.add(body);
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.5), this.mats.ink);
    tray.position.set(0, 1.14, 0.05);
    g.add(tray);
    const light = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.04), this.mats.orange);
    light.position.set(0.28, 0.92, 0.39);
    g.add(light);
    this._staticBox(x, 0.55, z, 0.48, 0.5, 0.38);
  }

  _waterCooler(x, z) {
    this._box(0.4, 0.86, 0.4, this.mats.paperWhite, x, 0.43, z);
    const jug = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.42, 12), this.mats.sky);
    jug.position.set(x, 1.06, z);
    jug.material = this.mats.glass;
    this.scene.add(jug);
    this._staticBox(x, 0.55, z, 0.2, 0.55, 0.2);
  }

  _wallArt(x, z, ry, w, h) {
    this._box(w, h, 0.04, this.mats.paperWhite, x, 1.85, z, { ry, cast: false });
    this._box(w * 0.7, h * 0.55, 0.05, this.mats.sun, x, 1.85, z - 0.01, { ry, cast: false });
  }

  _bench(x, z) {
    this._box(2.0, 0.12, 0.55, this.mats.wood, x, 0.47, z);
    this._box(0.1, 0.45, 0.45, this.mats.metal, x - 0.72, 0.23, z);
    this._box(0.1, 0.45, 0.45, this.mats.metal, x + 0.72, 0.23, z);
    this._staticBox(x, 0.28, z, 1.0, 0.28, 0.3);
  }

  _coffeeCounter(x, z) {
    this._box(1.8, 0.9, 0.72, this.mats.paperWhite, x, 0.45, z);
    this._box(1.84, 0.06, 0.76, this.mats.wood, x, 0.94, z);
    this._box(0.42, 0.55, 0.38, this.mats.ink, x - 0.38, 1.22, z);
    this._box(0.2, 0.3, 0.2, this.mats.paperWhite, x + 0.4, 1.1, z);
    this._staticBox(x, 0.47, z, 0.9, 0.47, 0.36);
  }

  _breakTable(x, z) {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.08, 24), this.mats.wood);
    top.position.set(x, 0.76, z);
    top.castShadow = true;
    this.scene.add(top);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.72, 8), this.mats.metal);
    leg.position.set(x, 0.38, z);
    this.scene.add(leg);
    for (const [dx, dz] of [[-1.25, 0], [1.25, 0], [0, -1.0], [0, 1.0]]) this._chair(x + dx, z + dz, Math.atan2(dx, dz));
    this._staticBox(x, 0.42, z, 1.0, 0.42, 1.0);
  }

  _sofa(x, z, base = 0) {
    this._box(2.0, 0.36, 0.8, this.mats.orange, x, base + 0.32, z);
    this._box(1.8, 0.55, 0.22, this.mats.orange, x, base + 0.64, z - 0.31);
    this._box(0.22, 0.5, 0.78, this.mats.orange, x - 0.92, base + 0.48, z);
    this._box(0.22, 0.5, 0.78, this.mats.orange, x + 0.92, base + 0.48, z);
    this._staticBox(x, base + 0.36, z, 1.0, 0.36, 0.4);
  }

  _fridge(x, z) {
    this._box(0.75, 1.7, 0.7, this.mats.chrome, x, 0.85, z);
    this._box(0.03, 0.5, 0.04, this.mats.ink, x - 0.33, 1.0, z + 0.37);
    this._staticBox(x, 0.85, z, 0.38, 0.85, 0.35);
  }

  _whiteboard(x, z, base = 0) {
    this._box(0.08, 1.3, 3.5, this.mats.paperWhite, x, base + 1.85, z, { cast: false });
    this._box(0.09, 0.03, 2.5, this.mats.orange, x + 0.01, base + 2.28, z, { cast: false });
    this._box(0.09, 0.03, 1.7, this.mats.ink, x + 0.01, base + 2.12, z + 0.2, { cast: false });
    this._box(0.09, 0.03, 2.0, this.mats.ink, x + 0.01, base + 1.98, z - 0.2, { cast: false });
  }

  _boardTable(x, z) {
    const U = DESK_GOLF.upperFloor;
    this._box(5.6, 0.13, 1.7, this.mats.woodDark, x, U + 0.76, z);
    for (const [dx, dz] of [[-2.3, -0.55], [2.3, -0.55], [-2.3, 0.55], [2.3, 0.55]]) {
      this._box(0.13, 0.75, 0.13, this.mats.ink, x + dx, U + 0.38, z + dz);
    }
    for (const dx of [-2.0, -0.7, 0.7, 2.0]) {
      this._chair(x + dx, z - 1.3, Math.PI, U);
      this._chair(x + dx, z + 1.3, 0, U);
    }
    this._box(0.9, 0.03, 0.55, this.mats.paperWhite, x - 0.9, U + 0.84, z);
    this._box(0.25, 0.25, 0.25, this.mats.paperWhite, x + 1.6, U + 0.91, z + 0.2);
    this._staticBox(x, U + 0.45, z, 2.8, 0.45, 0.85);
  }

  _elevator(x, z, base = 0) {
    const g = new THREE.Group();
    g.position.set(x, base, z);
    g.rotation.y = -Math.PI / 2;
    this.scene.add(g);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.7, 0.2), this.mats.metal);
    frame.position.y = 1.35;
    frame.receiveShadow = true;
    g.add(frame);
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x8f9ba9, roughness: 0.4, metalness: 0.55 });
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.35, 0.06), doorMat);
    door.position.set(0, 1.28, 0.13);
    g.add(door);
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.025, 2.3, 0.02), this.mats.ink);
    seam.position.set(0, 1.28, 0.17);
    g.add(seam);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.5, 0.04), this.mats.ink);
    panel.position.set(1.08, 1.15, 0.14);
    g.add(panel);
    const number = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.17, 0.03), this.mats.orange);
    number.position.set(0, 2.55, 0.14);
    g.add(number);
    this._staticBox(x, base + 1.35, z, 0.12, 1.35, 1.0);
    // A warm slit of light at the bottom of the doors sells the car inside.
    this._box(1.6, 0.035, 0.02, this.mats.sun, x, base + 0.1, z + 0.14, { ry: -Math.PI / 2, cast: false });
    this.elevatorDoor = door;
    this.elevatorBase = base;
  }

  _buildStairs() {
    const L = DESK_GOLF.lowerFloor;
    const U = DESK_GOLF.upperFloor;
    const steps = 12;
    const z0 = DESK_GOLF.stairBottomZ;
    const z1 = DESK_GOLF.stairTopZ;
    for (let i = 0; i < steps; i += 1) {
      const t = (i + 0.5) / steps;
      const z = z0 + (z1 - z0) * t;
      const top = L + (U - L) * (i + 1) / steps;
      const h = Math.max(0.08, top - L);
      this._box(2.9, h, 0.37, this.mats.wallEdge, 0, L + h / 2, z, { cast: true });
    }
    const angle = Math.atan2(U - L, z1 - z0);
    const len = Math.hypot(z1 - z0, U - L);
    this._staticBox(0, (L + U) / 2 + 0.02, (z0 + z1) / 2, 1.45, 0.05, len / 2, { rx: angle });
    for (const side of [-1.52, 1.52]) {
      this._box(0.07, 0.09, len, this.mats.ink, side, (L + U) / 2 + 0.92, (z0 + z1) / 2, { rx: angle, cast: false });
      this._staticBox(side, (L + U) / 2 + 0.35, (z0 + z1) / 2, 0.035, 0.35, len / 2, { rx: angle });
      for (let i = 0; i <= 4; i += 1) {
        const t = i / 4;
        this._box(0.07, 0.9, 0.07, this.mats.metal, side, L + (U - L) * t + 0.45, z0 + (z1 - z0) * t);
      }
    }
  }

  _buildCup() {
    const { x, y, z } = DESK_GOLF.cup;
    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(DESK_GOLF.cupRadius, DESK_GOLF.cupRadius * 0.86, 0.1, 28, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x10130d, roughness: 1, side: THREE.DoubleSide }),
    );
    cup.position.set(x, y - 0.045, z);
    this.scene.add(cup);
    const lip = new THREE.Mesh(
      new THREE.TorusGeometry(DESK_GOLF.cupRadius, 0.025, 8, 30),
      new THREE.MeshStandardMaterial({ color: 0xffefce, roughness: 0.7 }),
    );
    lip.rotation.x = -Math.PI / 2;
    lip.position.set(x, y + 0.012, z);
    this.scene.add(lip);
    this.cup = cup;
    this.cupLip = lip;

    const flag = new THREE.Group();
    flag.position.set(x, y + 0.015, z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.55, 8), this.mats.paperWhite);
    pole.position.y = 0.775;
    flag.add(pole);
    const cloth = new THREE.Mesh(
      new THREE.PlaneGeometry(0.55, 0.34),
      new THREE.MeshStandardMaterial({ color: 0xff6a3d, side: THREE.DoubleSide, roughness: 0.8 }),
    );
    cloth.position.set(0.29, 1.4, 0);
    flag.add(cloth);
    this.scene.add(flag);
    this.flagCloth = cloth;
    this.flag = flag;
  }

  _buildBeacon() {
    const { x, y, z } = DESK_GOLF.cup;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.63, 40),
      new THREE.MeshBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y + 0.02, z);
    this.scene.add(ring);
    this.beacon = ring;
    const light = new THREE.PointLight(0xffc94d, 7, 7, 2);
    light.position.set(x, y + 0.8, z);
    this.scene.add(light);
  }

  /* ── ball, avatar, club ─────────────────────────────────────────────────── */

  _buildBall() {
    const radius = DESK_GOLF.ballRadius;
    const geo = new THREE.IcosahedronGeometry(radius, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const wobble = 1 + (Math.sin(x * 91 + y * 57 + z * 71) * 0.5 + Math.sin(x * 37 - y * 93 + z * 43) * 0.5) * 0.075;
      pos.setXYZ(i, x * wobble, y * wobble, z * wobble);
    }
    geo.computeVertexNormals();
    const matBall = new THREE.MeshStandardMaterial({
      color: 0xfff9e9, roughness: 0.94, flatShading: true,
    });
    this.ball = new THREE.Mesh(geo, matBall);
    this.ball.castShadow = true;
    this.ball.receiveShadow = true;
    this.scene.add(this.ball);
    const creases = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 22),
      new THREE.LineBasicMaterial({ color: 0xb9aa91, transparent: true, opacity: 0.5 }),
    );
    this.ball.add(creases);

    const { J, bodyInterface } = this.physics;
    const shape = new J.SphereShape(radius, null);
    const settings = new J.BodyCreationSettings(
      shape,
      new J.RVec3(DESK_GOLF.tee.x, DESK_GOLF.tee.y + 0.02, DESK_GOLF.tee.z),
      new J.Quat(0, 0, 0, 1),
      J.EMotionType_Dynamic,
      LAYER_MOVING,
    );
    settings.mLinearDamping = 0.62;
    settings.mAngularDamping = 0.95;
    settings.mFriction = 0.58;
    settings.mRestitution = 0.36;
    // A crumpled sheet is light. Override the density-derived mass so the
    // contacts and the slow-roll settle behave like paper, not a shot put.
    settings.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
    const mass = new J.MassProperties();
    mass.mMass = 0.065;
    settings.mMassPropertiesOverride = mass;
    settings.mAllowSleeping = false;
    settings.mMaxLinearVelocity = 13;
    this.ballId = bodyInterface.CreateAndAddBody(settings, J.EActivation_Activate);
    J.destroy(settings);
    this.ballBodyInterface = bodyInterface;
    this.ballPos = new THREE.Vector3(DESK_GOLF.tee.x, DESK_GOLF.tee.y, DESK_GOLF.tee.z);
    this.ballQuat = new THREE.Quaternion();
    this._syncBallMesh();
  }

  /**
   * The on-course aim line. The minimap and the cup arrow say where the hole
   * is; this is the white printed line the phone's tilt actually turns. It is
   * short, dashed and hugs the surface so it reads as chalk on the green.
   */
  _buildAimGuide() {
    this.aimGuide = new THREE.Group();
    const dashMat = new THREE.MeshBasicMaterial({
      color: 0xfff5dc, transparent: true, opacity: 0.86, depthWrite: false,
    });
    const dashGeo = new THREE.PlaneGeometry(0.038, 0.22);
    for (let i = 0; i < 7; i += 1) {
      const dash = new THREE.Mesh(dashGeo, dashMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(0, 0.018, -0.46 - i * 0.38);
      this.aimGuide.add(dash);
    }
    const head = new THREE.Mesh(
      new THREE.CircleGeometry(0.075, 3),
      new THREE.MeshBasicMaterial({ color: 0xffc94d, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    head.rotation.x = -Math.PI / 2;
    head.rotation.z = Math.PI;
    head.position.set(0, 0.018, -0.32);
    this.aimGuide.add(head);
    this.scene.add(this.aimGuide);
  }

  _buildAvatarCutout() {
    this.avatarCanvas = document.createElement('canvas');
    this.avatarCanvas.width = 420;
    this.avatarCanvas.height = 560;
    this.avatarTex = new THREE.CanvasTexture(this.avatarCanvas);
    this.avatarTex.colorSpace = THREE.SRGBColorSpace;
    this.avatarTex.minFilter = THREE.LinearFilter;
    this.avatarTex.magFilter = THREE.LinearFilter;
    const material = new THREE.MeshBasicMaterial({
      map: this.avatarTex, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    });
    this.avatarPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.6), material);
    this.avatarPlane.renderOrder = 4;
    this.avatarPlane.castShadow = false;
    this.scene.add(this.avatarPlane);
    // A printed paper base stops the cutout feeling like it is hovering.
    this.avatarBase = new THREE.Mesh(
      new THREE.CircleGeometry(0.5, 24),
      new THREE.MeshBasicMaterial({ color: 0x2a2b3d, transparent: true, opacity: 0.16, depthWrite: false }),
    );
    this.avatarBase.rotation.x = -Math.PI / 2;
    this.scene.add(this.avatarBase);
    this._drawAvatar(0, 1);
  }

  _drawAvatar(time, progress = 1) {
    const c = this.avatarCanvas;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    const scale = c.height / 2.05;
    ctx.save();
    ctx.translate(c.width / 2, c.height - 10);
    ctx.scale(scale, -scale);
    const pose = progress < 1
      ? swingPose(progress, 1, 'flat')
      : idlePose(time, { yaw: 0.22, racket: false });
    drawAvatar(ctx, this.avatar, pose, scale, false);
    ctx.restore();
    this.avatarTex.needsUpdate = true;
  }

  _clubPath(gauge, lofted) {
    // A paperclip read as a golf club: the long outer wire, a nested loop and
    // a larger face at the bottom. The bent club exaggerates the bottom loop.
    const pts = [];
    const w = 0.16;
    const h = 0.92;
    pts.push(new THREE.Vector3(0.06, 0, 0));
    pts.push(new THREE.Vector3(0.06 + w * 0.2, 0.04, 0));
    pts.push(new THREE.Vector3(0.06 + w, 0.13, 0));
    pts.push(new THREE.Vector3(0.06 + w, h, 0));
    pts.push(new THREE.Vector3(0.06 + w * 0.7, h + 0.06, 0));
    pts.push(new THREE.Vector3(0.06 + w * 0.2, h + 0.06, 0));
    pts.push(new THREE.Vector3(0.06, h - 0.03, 0));
    pts.push(new THREE.Vector3(0.06, 0.24, 0));
    if (lofted) {
      pts.push(new THREE.Vector3(0.06 + w * 0.42, 0.16, 0.08));
      pts.push(new THREE.Vector3(0.06 + w * 0.7, 0.08, -0.02));
    } else {
      pts.push(new THREE.Vector3(0.06 - w * 0.24, 0.1, 0));
      pts.push(new THREE.Vector3(0.06 - w * 0.12, 0.03, 0));
    }
    return new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.08);
  }

  _buildClubRig() {
    this.clubRig = new THREE.Group();
    this.clubRig.position.set(DESK_GOLF.tee.x, 1.0, DESK_GOLF.tee.z);
    this.scene.add(this.clubRig);
    this._setClubMesh();
  }

  _setClubMesh() {
    const club = GOLF_CLUBS[this.clubIndex];
    if (this.clubMesh) {
      this.clubRig.remove(this.clubMesh);
      this.clubMesh.geometry?.dispose();
      this.clubMesh.material?.dispose();
    }
    const curve = this._clubPath(club.gauge, club.id === 'bent');
    const geo = new THREE.TubeGeometry(curve, 96, club.gauge, 6, false);
    const material = new THREE.MeshStandardMaterial({
      color: club.color, roughness: 0.32, metalness: 0.62,
    });
    this.clubMesh = new THREE.Mesh(geo, material);
    this.clubMesh.castShadow = true;
    this.clubRig.add(this.clubMesh);
    // A wrapped grip at the top of the wire. Rebuilding the club must not
    // leave the previous grip floating in the rig.
    if (this.clubGrip) {
      this.clubRig.remove(this.clubGrip);
      this.clubGrip.geometry?.dispose();
      this.clubGrip.material?.dispose();
    }
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(club.gauge * 2.1, club.gauge * 2.1, 0.14, 8),
      new THREE.MeshStandardMaterial({ color: 0x2a2b3d, roughness: 0.8 }),
    );
    grip.position.set(0.06 + 0.05, 0.84, 0);
    this.clubRig.add(grip);
    this.clubGrip = grip;
  }

  _resetBall(initial = false) {
    if (!this.ballId) return;
    const spawn = initial ? DESK_GOLF.tee : (this.lastSafe || DESK_GOLF.tee);
    const { J } = this.physics;
    // The tee is furniture, not floor. A drop on the last safe spot must not
    // respawn the ball underneath the start desk when that spot is the tee.
    const onDesk = spawn.z > 8.8 && Math.abs(spawn.x) < 1.5;
    const y = (initial || onDesk)
      ? DESK_GOLF.tee.y + 0.02
      : this._floorAt(spawn.z) + DESK_GOLF.ballRadius + 0.03;
    this.ballBodyInterface.SetPositionAndRotation?.(
      this.ballId,
      new J.RVec3(spawn.x, y, spawn.z),
      new J.Quat(0, 0, 0, 1),
      J.EActivation_Activate,
    );
    this.ballBodyInterface.SetLinearVelocity(this.ballId, new J.Vec3(0, 0, 0));
    this.ballBodyInterface.SetAngularVelocity(this.ballId, new J.Vec3(0, 0, 0));
    this.rolling = false;
    this.holed = false;
    this.over = false;
    this.aim = 0;
    this._syncBallMesh();
    this._syncHud(true);
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  _bind() {
    this.onKeyDown = (e) => {
      if (this.dead) return;
      if ($('view-golf')?.hidden) return;
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        if (this.intro) { this._finishIntro(); return; }
        if (this.started && !this.rolling && !this.over) this._putt(0.62, 'keyboard');
      } else if (e.code === 'KeyC' || e.code === 'Tab') {
        if (!this.intro && !this.rolling && !this.over) { e.preventDefault(); this._changeClub(); }
      } else if (e.code === 'KeyR') {
        if (!this.intro && !this.rolling && !this.over) this._drop();
      } else if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
        if (!this.intro && !this.rolling && !this.over) this._selectClub(Number(e.code.slice(-1)) - 1);
      } else if (e.code === 'Escape') {
        // The shell owns leaving the view; this only drops the intro.
        if (this.intro) this._finishIntro();
      }
    };
    this.onKeyUp = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);

    this.onMotion = (sample) => {
      if (this.dead || this.paused || !sample) return;
      const slot = Number.isInteger(sample.slot) ? sample.slot : 0;
      if (slot !== 0) return;
      const now = performance.now();
      let reader = this.readers.get(slot);
      if (!reader) { reader = new MotionReader(); this.readers.set(slot, reader); }
      const { tilt, swing } = reader.update(sample, now);
      this.phoneTilt = tilt;
      this.phoneAt = now;
      if (Number.isFinite(sample.precision)) reader.setPrecision(sample.precision);
      if (swing && this.started && !this.intro && !this.rolling && !this.over) {
        const power = clamp((swing.peak - 140) / 580, 0.08, 1);
        this._putt(power, 'phone');
      }
    };
    this.onCommand = (cmd) => {
      if (!cmd || this.dead) return;
      // Golf is a one-phone mode. A second paired phone may show the mode card,
      // but its buttons must not putt or swap the first player's club.
      if (Number.isInteger(cmd.slot) && cmd.slot !== 0) return;
      if (cmd.type === 'button' && cmd.button === 'A') {
        if (this.intro) this._finishIntro();
        else if (this.started && !this.rolling && !this.over) this._putt(0.58, 'phone');
      } else if (cmd.type === 'button' && cmd.button === 'B') {
        if (!this.intro && !this.rolling && !this.over) this._changeClub();
      } else if (cmd.type === 'recentre') {
        this.readers.get(0)?.recentre();
        this.phoneTilt = 0;
      }
    };
    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);

    // onclick, not addEventListener: destroying and rebuilding the hole must
    // not leave old instances listening behind the next game's buttons.
    if (this.el.startBtn) this.el.startBtn.onclick = () => this.begin();
    if (this.el.skip) this.el.skip.onclick = () => this._finishIntro();
    if (this.canvas) {
      this.canvas.onpointerdown = () => {
        sfx.resume();
        if (this.intro) this._finishIntro();
      };
    }
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    fitCamera(this.camera, aspect);
    this.w = w;
    this.h = h;
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  begin() {
    if (!this.ready || this.started) return;
    sfx.resume();
    sfx.select?.();
    this.started = true;
    this.startedAt = performance.now();
    this.intro = true;
    this.resize();
    this.lastSafe = { ...DESK_GOLF.tee };
    this.introT = 0;
    this.introIndex = -1;
    this.over = false;
    this.ended = false;
    this.strokes = 0;
    this.lastPower = 0;
    this.el.start.hidden = true;
    this.el.hud.hidden = false;
    this.el.caption.hidden = false;
    this.el.skip.hidden = false;
    if (this.el.help) this.el.help.hidden = true;
    this._resetBall(true);
    this._syncHud(true);
    this._setStatus('WALKING THE ROUTE');
    this._caption('THE LONG FOLD', 'A 63-metre putt from desk one to the boardroom.');
    this.socket?.emit('command', { type: 'mode', mode: 'golf' });
  }

  restart() {
    if (!this.ready) return;
    this.started = false;
    this.begin();
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (!this.paused) this.lastFrame = performance.now();
  }

  _finishIntro() {
    if (!this.intro) return;
    this.intro = false;
    this.introT = this.introDuration;
    this.el.caption.hidden = true;
    this.el.skip.hidden = true;
    if (this.el.help) this.el.help.hidden = false;
    this._setStatus('AIM · SWING TO PUTT');
    this._caption('', '');
    this._syncHud(true);
    sfx.select?.();
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    if (this.el?.hud) this.el.hud.hidden = true;
    if (this.el?.start) this.el.start.hidden = true;
    if (this.el?.startBtn) this.el.startBtn.onclick = null;
    if (this.el?.skip) this.el.skip.onclick = null;
    if (this.canvas) this.canvas.onpointerdown = null;
    try {
      if (this.ballId && this.ballBodyInterface) {
        this.ballBodyInterface.RemoveBody(this.ballId);
        this.ballBodyInterface.DestroyBody(this.ballId);
      }
      if (this.physics?.jolt) this.physics.J.destroy(this.physics.jolt);
    } catch (err) {
      console.warn('[desk golf] cleanup', err);
    }
    this.scene.traverse((obj) => {
      obj.geometry?.dispose?.();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.());
      else obj.material?.dispose?.();
    });
    this.renderer?.dispose?.();
  }

  /* ── shot ──────────────────────────────────────────────────────────────── */

  _floorAt(z) {
    return z <= DESK_GOLF.stairTopZ ? DESK_GOLF.upperFloor : DESK_GOLF.lowerFloor;
  }

  _changeClub() {
    this._selectClub(cycleClub(this.clubIndex, 1));
  }

  /** An unplayable lie: drop on the last green and take the penalty. */
  _drop() {
    if (!this.started || this.over) return;
    this.strokes += 1;
    this._toast('DROP', 'Back on the last green · +1 stroke');
    this._resetBall();
    this._setStatus('DROP · +1 STROKE');
  }

  _selectClub(index) {
    this.clubIndex = ((Number(index) || 0) + GOLF_CLUBS.length) % GOLF_CLUBS.length;
    this._setClubMesh();
    const club = GOLF_CLUBS[this.clubIndex];
    this._syncHud(true);
    this._setStatus(`${club.name.toUpperCase()} · ${club.blurb}`);
    sfx.select?.();
    this.socket?.emit('feedback', { type: 'hit', target: 0 });
  }

  _putt(power, source = 'phone') {
    if (!this.physics || this.rolling || this.holed || this.over) return;
    if (this.intro) { this._finishIntro(); return; }
    const club = GOLF_CLUBS[this.clubIndex];
    const raw = clamp(num(power, 0.5), 0.03, 1);
    if (source === 'phone' && raw < 0.045) return;
    const p = source === 'phone' ? forgivingPower(raw) : raw;
    // Generous aim: a line near the route (or the cup, once close) is pulled onto it.
    this.aim = assistedAim(this.aim, this.ballPos);
    const speed = clamp((1.8 + p * MAX_SHOT_SPEED) * club.speed, 1.2, MAX_SHOT_SPEED * 1.42);
    const dir = aimVector(this.aim, club.loft);
    const { J } = this.physics;
    this.ballBodyInterface.SetLinearVelocity(
      this.ballId,
      new J.Vec3(dir.x * speed, dir.y * speed * 0.9, dir.z * speed),
    );
    this.ballBodyInterface.SetAngularVelocity(this.ballId, new J.Vec3(0, 0, 0));
    this.rolling = true;
    this.strokes += 1;
    this.lastPower = p;
    this.powerDisplay = p;
    this.shotAt = this.time;
    this.swingStart = this.time;
    this._syncHud(true);
    this._setStatus('ROLLING · ' + (club.name || '').toUpperCase());
    sfx.pinHit?.(0.45);
    sfx.resume?.();
    this.socket?.emit('feedback', { type: 'hit', target: 0 });
    this.socket?.emit('hud', {
      game: 'desk golf', big: `${this.strokes}`, small: `par ${DESK_GOLF.par}`,
      detail: `${club.name} · ${formatMetres(cupDistance(this.ballPos))} to the cup`,
      progress: clamp(1 - cupDistance(this.ballPos) / 66, 0, 1),
    });
  }

  /* ── update ────────────────────────────────────────────────────────────── */

  _loop(now) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this._loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - (this.lastFrame || now)) / 1000));
    this.lastFrame = now;
    if (!this.ready) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (!this.paused) {
      this.time += dt;
      this._update(dt);
    }
    this.renderer.render(this.scene, this.camera);
  }

  _update(dt) {
    if (this.intro) {
      this._updateIntro(dt);
    } else if (this.started && !this.over) {
      // Tilt is a rate, not a position, so aim keeps moving while the phone is
      // held over. A keyboard still gets the same line through arrows.
      if (performance.now() - this.phoneAt < 450) {
        this.aim += this.phoneTilt * 1.85 * dt;
      }
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) this.aim -= 1.4 * dt;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) this.aim += 1.4 * dt;
      if (this.aim > Math.PI * 2 || this.aim < -Math.PI * 2) {
        this.aim = relativeBearing(this.aim, 0);
      }
    }

    this._stepPhysics(dt);

    if (this.rolling) {
      const vel = this._ballVelocity();
      const speed = Math.hypot(vel.x, vel.z);
      // The original golf loop stops a putt below 0.22 m/s. Jolt's damping
      // already takes most of the speed; this is the readable "settled" state
      // and it prevents a paper ball creeping forever on a flat floor.
      if (!this._stillSince && speed < 0.22) this._stillSince = this.time;
      else if (speed >= 0.22) this._stillSince = 0;
      if (this._stillSince && this.time - this._stillSince > 0.26) {
        this._stopBall();
      }
      if (this._checkLost()) return;
      if (isHoled({ x: this.ballPos.x, y: this.ballPos.y, z: this.ballPos.z, speed })) {
        this._holeOut();
      }
    }

    if (!this.rolling && !this.over && this.started) {
      // The ball body keeps Jolt awake while we are aiming; no gravity drift.
      const v = this._ballVelocity();
      if (Math.hypot(v.x, v.z) > 0.05) this._stopBall(false, true);
    }

    this._syncVisuals(dt);
    if (this.time - this.lastHudAt > 0.08) {
      this.lastHudAt = this.time;
      this._syncHud();
    }
    if (this.time - this.lastMapAt > 0.065) {
      this.lastMapAt = this.time;
      this._drawMinimap();
    }
  }

  _stepPhysics(dt) {
    if (!this.physics) return;
    this.physics.jolt.Step(Math.min(dt, 1 / 30), 2);
    this._syncBallMesh();
  }

  _ballVelocity() {
    if (!this.physics) return { x: 0, y: 0, z: 0 };
    const v = this.ballBodyInterface.GetLinearVelocity(this.ballId);
    return { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
  }

  _syncBallMesh() {
    if (!this.ballId) return;
    const p = this.ballBodyInterface.GetPosition(this.ballId);
    const q = this.ballBodyInterface.GetRotation(this.ballId);
    this.ballPos.set(p.GetX(), p.GetY(), p.GetZ());
    this.ballQuat.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    if (this.ball) {
      this.ball.position.copy(this.ballPos);
      this.ball.quaternion.copy(this.ballQuat);
    }
  }

  _stopBall(allowCheckpoint = true, quiet = false) {
    if (!this.physics) return;
    const { J } = this.physics;
    this.ballBodyInterface.SetLinearVelocity(this.ballId, new J.Vec3(0, 0, 0));
    this.ballBodyInterface.SetAngularVelocity(this.ballId, new J.Vec3(0, 0, 0));
    this.rolling = false;
    this._stillSince = 0;
    if (!quiet) {
      this._setStatus('READY · TILT TO AIM · SWING TO PUTT');
      if (allowCheckpoint) this._noteCheckpoint();
      this._syncHud(true);
    }
  }

  _noteCheckpoint() {
    const z = this.ballPos.z;
    if (z < 2.5 && z > -13.9) this.lastSafe = { x: clamp(this.ballPos.x, -2, 2), z: -2.2 };
    else if (z <= -14 && z > -20) this.lastSafe = { x: clamp(this.ballPos.x, -2, 3), z: -15.1 };
    else if (z <= -20 && z > -29) this.lastSafe = { x: clamp(this.ballPos.x, -2, 2), z: -21.2 };
    else if (z <= -29 && z > DESK_GOLF.stairTopZ) this.lastSafe = { x: 0, z: -30.2 };
    else if (z <= DESK_GOLF.stairTopZ && z > -42) this.lastSafe = { x: clamp(this.ballPos.x, -2, 2), z: -35.1 };
    else if (z <= -42) this.lastSafe = { x: clamp(this.ballPos.x, -2.4, 2.4), z: -43.2 };
    if (z < 7.2 && this.lastSafe.z > 8) this.lastSafe = { x: 0, z: 5.3 };
  }

  _checkLost() {
    const p = this.ballPos;
    const outside = p.y < -2.5 || p.x < WORLD.x0 || p.x > WORLD.x1 || p.z < WORLD.z0 || p.z > WORLD.z1;
    if (!outside) return false;
    this.strokes += 1;
    this.rolling = false;
    this._toast('OUT OF OFFICE', 'The ball is back on the last green · +1 stroke');
    this._resetBall();
    this._setStatus('PENALTY STROKE · ON THE GREEN');
    return true;
  }

  _holeOut() {
    if (this.holed) return;
    this.holed = true;
    this.rolling = false;
    this.over = true;
    const { J } = this.physics;
    this.ballBodyInterface.SetLinearVelocity(this.ballId, new J.Vec3(0, 0, 0));
    this.ballBodyInterface.SetAngularVelocity(this.ballId, new J.Vec3(0, 0, 0));
    // Let the paper ball visibly drop into the cup before the round ends.
    this.holeTime = this.time;
    this.holeStartY = this.ballPos.y;
    this._syncHud(true);
    this._setStatus('IN THE CUP');
    const label = scoreName(this.strokes, DESK_GOLF.par);
    this._toast(label, `${this.strokes} strokes on a par ${DESK_GOLF.par} · the long fold is done`);
    sfx.point?.(true);
    sfx.cheer?.(this.strokes <= DESK_GOLF.par ? 1 : 0.45);
    this.socket?.emit('feedback', { type: 'hit', target: 0 });
    this._finishAt = performance.now() + 2800;
    setTimeout(() => {
      if (!this.dead) this._finish();
    }, 2800);
  }

  _finish() {
    if (this.ended) return;
    this.ended = true;
    this.onEnd?.({
      strokes: this.strokes,
      par: DESK_GOLF.par,
      relative: this.strokes - DESK_GOLF.par,
      scoreName: scoreName(this.strokes, DESK_GOLF.par),
      distance: DESK_GOLF.lengthLabel,
      club: GOLF_CLUBS[this.clubIndex].name,
      duration: Math.round((performance.now() - this.startedAt) / 1000),
    });
  }

  /* ── camera / intro ────────────────────────────────────────────────────── */

  _updateIntro(dt) {
    this.introT += dt;
    const t = clamp(this.introT / this.introDuration, 0, 1);
    const pts = DESK_GOLF.tour;
    // Piecewise linear with eased segments reads more like a camera move than
    // a raw Catmull-Rom spline through an office with sharp doorways.
    const f = t * (pts.length - 1);
    const i = clamp(Math.floor(f), 0, pts.length - 2);
    const u = f - i;
    const e = u * u * (3 - 2 * u);
    const a = pts[i];
    const b = pts[i + 1];
    const pos = new THREE.Vector3(
      a.pos[0] + (b.pos[0] - a.pos[0]) * e,
      a.pos[1] + (b.pos[1] - a.pos[1]) * e,
      a.pos[2] + (b.pos[2] - a.pos[2]) * e,
    );
    const look = new THREE.Vector3(
      a.look[0] + (b.look[0] - a.look[0]) * e,
      a.look[1] + (b.look[1] - a.look[1]) * e,
      a.look[2] + (b.look[2] - a.look[2]) * e,
    );
    this.camera.position.lerp(pos, 1 - Math.exp(-3.8 * dt));
    this.camera.lookAt(look);
    if (this.el.tour) this.el.tour.style.width = `${Math.round(t * 100)}%`;

    const zoneIndex = t < 0.16 ? 0 : t < 0.38 ? 1 : t < 0.56 ? 2 : t < 0.7 ? 3 : t < 0.83 ? 4 : 5;
    if (zoneIndex !== this.introIndex) {
      this.introIndex = zoneIndex;
      const z = DESK_GOLF.zones[zoneIndex];
      if (z) {
        this._caption(z.label, z.sub);
        sfx.select?.();
      }
    }
    if (t >= 1) this._finishIntro();
  }

  _followCamera(dt) {
    const floor = this._floorAt(this.ballPos.z);
    // Stay below the strip lights. A camera hovering just above them puts a
    // ceiling tube across the middle of the screen on the tee.
    const target = new THREE.Vector3(
      this.ballPos.x,
      Math.max(floor + 3.0, this.ballPos.y - DESK_GOLF.ballRadius + 2.0),
      this.ballPos.z + 4.2,
    );
    // Never park the camera inside the bullpen's rear wall on the tee.
    target.z = Math.min(target.z, 15.2);
    const look = new THREE.Vector3(
      this.ballPos.x + Math.sin(this.aim) * 1.3,
      Math.max(floor + 0.32, this.ballPos.y + 0.05),
      this.ballPos.z - Math.cos(this.aim) * 2.4,
    );
    this.camera.position.lerp(target, 1 - Math.exp(-3.7 * dt));
    this._cameraLook = this._cameraLook || look.clone();
    this._cameraLook.lerp(look, 1 - Math.exp(-5.2 * dt));
    this.camera.lookAt(this._cameraLook);
  }

  _syncVisuals(dt) {
    if (!this.intro) this._followCamera(dt);
    // Club and avatar stand beside the ball. On the desk, stand on the desk;
    // upstairs, on the boardroom floor. The avatar is printed paper, so it
    // always turns to face the camera.
    const floor = this._floorAt(this.ballPos.z);
    const baseY = this.ballPos.y > floor + 0.5 ? this.ballPos.y - DESK_GOLF.ballRadius : floor;
    const side = 0.73;
    const ax = this.ballPos.x - side;
    const az = this.ballPos.z + 0.33;
    this.avatarPlane.position.set(ax, baseY + 0.8, az);
    this.avatarPlane.lookAt(this.camera.position.x, this.avatarPlane.position.y, this.camera.position.z);
    this.avatarBase.position.set(ax, baseY + 0.015, az);
    this.avatarBase.rotation.set(-Math.PI / 2, 0, 0);

    const swinging = this.time - this.swingStart < SWING_SECONDS;
    const progress = swinging ? clamp((this.time - this.swingStart) / SWING_SECONDS, 0, 1) : 1;
    if (swinging) this.swingT = progress;
    if (swinging || this.avatarDirty || this.time - this.avatarAt > 0.12) {
      this.avatarAt = this.time;
      this.avatarDirty = false;
      this._drawAvatar(this.time, swinging ? Math.min(0.92, progress * 1.12) : 1);
    }

    // The club sits at the ball and swings across the shot. A paperclip is a
    // small object; the exaggerated loop is what makes it readable in 3D.
    const clubVisible = !this.rolling && !this.holed && !this.over && this.started && !this.intro;
    this.clubRig.visible = clubVisible;
    if (this.aimGuide) {
      this.aimGuide.visible = clubVisible;
      if (clubVisible) {
        // Sit just above whatever the ball is resting on: the desk on the tee,
        // the office floor after the ramp.
        const surface = this.ballPos.y - DESK_GOLF.ballRadius + 0.04;
        this.aimGuide.position.set(this.ballPos.x, surface, this.ballPos.z);
        this.aimGuide.rotation.y = -this.aim;
      }
    }
    if (clubVisible) {
      this.clubRig.position.set(this.ballPos.x - 0.16, baseY + 0.02, this.ballPos.z + 0.1);
      this.clubRig.rotation.set(0, -this.aim + 0.14, 0);
      const wind = swinging ? Math.sin(progress * Math.PI) : 0;
      this.clubRig.rotation.x = swinging ? -0.65 + wind * 0.55 : -0.18;
      this.clubRig.rotation.z = swinging ? 0.3 - wind * 0.45 : 0.02;
      this.clubMesh.position.y = 0.02;
    }

    if (this.holed) {
      const dtHole = Math.max(0, this.time - this.holeTime);
      this.ball.position.y = this.holeStartY - Math.min(0.35, dtHole * 0.9);
      this.ball.visible = dtHole < 0.7;
    } else {
      this.ball.visible = true;
      this.ball.position.copy(this.ballPos);
      this.ball.quaternion.copy(this.ballQuat);
    }
    // Zone placards are for the tour and the long view. Up close they would sit
    // in front of the player's face, so they fade out of the working camera.
    for (const m of this.markers) {
      const d = m.position.distanceTo(this.camera.position);
      m.visible = this.intro ? d > 6.5 : d > 22;
    }
    const bob = Math.sin(this.time * 2.6) * 0.035;
    this.flagCloth.rotation.y = Math.sin(this.time * 2.2) * 0.34;
    if (this.beacon) {
      const pulse = 0.55 + Math.sin(this.time * 3.2) * 0.18;
      this.beacon.material.opacity = pulse;
      this.beacon.scale.setScalar(1 + Math.sin(this.time * 2.1) * 0.05);
    }
    this.avatarBase.visible = !this.holed;
    this.avatarPlane.visible = !this.holed;
    if (this.avatarPlane.visible) this.avatarPlane.position.y = baseY + 0.8 + bob;
    if (this.elevatorDoor) {
      // The car opens and closes on a slow loop, a little life at the bank.
      const open = Math.max(0, Math.sin(this.time * 0.55)) * 0.42;
      this.elevatorDoor.position.z = 0.13 + open;
      this.elevatorDoor.position.x = -open * 0.5;
    }
    if (this.powerDisplay > 0) {
      this.powerDisplay = Math.max(0, this.powerDisplay - dt * 0.7);
      if (this.el.power) this.el.power.style.width = `${Math.round(this.powerDisplay * 100)}%`;
    }
  }

  _caption(title, sub) {
    if (!this.el.caption) return;
    if (!title) {
      this.el.caption.classList.remove('show');
      return;
    }
    this.el.captionKicker.textContent = title;
    this.el.captionSub.textContent = sub || '';
    this.el.caption.classList.add('show');
  }

  _setStatus(text) {
    if (this.el.status) this.el.status.textContent = text;
  }

  _toast(title, sub) {
    if (!this.el.toast) return;
    this.el.toast.innerHTML = `<b>${title}</b><span>${sub}</span>`;
    this.el.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.el.toast?.classList.remove('show'), 2800);
  }

  /* ── HUD / minimap ─────────────────────────────────────────────────────── */

  _syncHud(force = false) {
    const club = GOLF_CLUBS[this.clubIndex];
    const dist = cupDistance(this.ballPos);
    const holeAngle = bearingToHole(this.ballPos);
    const rel = relativeBearing(holeAngle, this.aim);
    this.arrowAngle = rel;
    const writable = force || this._hudKey !== `${this.strokes}|${this.clubIndex}|${Math.round(dist)}|${Math.round(rel * 18)}`;
    if (!writable) return;
    this._hudKey = `${this.strokes}|${this.clubIndex}|${Math.round(dist)}|${Math.round(rel * 18)}`;
    if (this.el.strokes) this.el.strokes.textContent = String(this.strokes);
    if (this.el.par) this.el.par.textContent = `PAR ${DESK_GOLF.par}`;
    if (this.el.club) this.el.club.textContent = club.name;
    if (this.el.clubBlurb) this.el.clubBlurb.textContent = club.blurb;
    if (this.el.distance) this.el.distance.textContent = formatMetres(dist);
    if (this.el.arrowDist) this.el.arrowDist.textContent = formatMetres(dist);
    if (this.el.arrow) this.el.arrow.style.transform = `rotate(${(rel * 180 / Math.PI).toFixed(1)}deg)`;
    if (this.el.arrowWrap) {
      this.el.arrowWrap.classList.toggle('left', rel < -0.25);
      this.el.arrowWrap.classList.toggle('right', rel > 0.25);
      this.el.arrowWrap.classList.toggle('ahead', Math.abs(rel) <= 0.25);
    }
    if (this.el.power && !this.powerDisplay) this.el.power.style.width = '0%';
    this._drawMinimap();
  }

  _buildMinimap() {
    const canvas = this.el.minimap;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(238 * dpr);
    canvas.height = Math.round(178 * dpr);
    this.mapDpr = dpr;
    this.mapW = 238;
    this.mapH = 178;
  }

  _mapPoint(x, z) {
    const pad = 13;
    const w = this.mapW - pad * 2;
    const h = this.mapH - pad * 2;
    return {
      x: pad + ((x - WORLD.x0) / (WORLD.x1 - WORLD.x0)) * w,
      y: pad + ((z - WORLD.z1) / (WORLD.z0 - WORLD.z1)) * h,
    };
  }

  _drawMinimap() {
    const canvas = this.el.minimap;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = this.mapDpr || 1;
    const w = this.mapW || 238;
    const h = this.mapH || 178;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f7edd8';
    ctx.fillRect(0, 0, w, h);
    // Paper grid.
    ctx.strokeStyle = 'rgba(42,43,61,0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 18) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y < h; y += 18) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    const top = this._mapPoint(0, DESK_GOLF.stairTopZ);
    ctx.fillStyle = 'rgba(68,87,168,0.09)';
    ctx.fillRect(0, top.y, w, h - top.y);
    ctx.strokeStyle = 'rgba(68,87,168,0.3)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, top.y);
    ctx.lineTo(w, top.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Walls: two passes, lower first, upper lighter.
    for (const level of [false, true]) {
      for (const wall of this.mapWalls) {
        if (wall.upper !== level) continue;
        const a = this._mapPoint(wall.x - wall.w / 2, wall.z - wall.d / 2);
        const b = this._mapPoint(wall.x + wall.w / 2, wall.z + wall.d / 2);
        ctx.fillStyle = level ? 'rgba(68,87,168,0.55)' : 'rgba(42,43,61,0.64)';
        ctx.fillRect(a.x, a.y, Math.max(1.5, b.x - a.x), Math.max(1.5, b.y - a.y));
      }
    }

    // The route.
    ctx.strokeStyle = 'rgba(111,143,95,0.8)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    DESK_GOLF.route.forEach((p, i) => {
      const q = this._mapPoint(p.x, p.z);
      if (i === 0) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    });
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,253,246,0.65)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    const ball = this._mapPoint(this.ballPos.x, this.ballPos.z);
    const cup = this._mapPoint(DESK_GOLF.cup.x, DESK_GOLF.cup.z);
    // Aim line.
    const aim = aimVector(this.aim);
    ctx.strokeStyle = '#ff6a3d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ball.x, ball.y);
    ctx.lineTo(ball.x + aim.x * 18, ball.y - aim.z * 18);
    ctx.stroke();
    ctx.fillStyle = '#ff6a3d';
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fffdf6';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Cup ring + flag.
    ctx.strokeStyle = '#2a2b3d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cup.x, cup.y, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ff6a3d';
    ctx.beginPath();
    ctx.moveTo(cup.x, cup.y);
    ctx.lineTo(cup.x + 9, cup.y - 7);
    ctx.lineTo(cup.x, cup.y - 7);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#232733';
    ctx.font = '800 9px "Nunito", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CUP', cup.x, cup.y + 16);
    ctx.fillStyle = 'rgba(42,43,61,0.58)';
    ctx.font = '800 7.5px "Nunito", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('DESK', 8, 13);
    ctx.textAlign = 'right';
    ctx.fillText('BOARDROOM', w - 8, h - 7);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#2a2b3d';
    ctx.font = '900 8px "Nunito", system-ui, sans-serif';
    ctx.fillText('YOU', ball.x + 7, ball.y - 7);
    ctx.strokeStyle = 'rgba(42,43,61,0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }

  /** Phone second-screen scorecard. */
  hud() {
    if (!this.started) return null;
    const club = GOLF_CLUBS[this.clubIndex];
    const dist = cupDistance(this.ballPos);
    return {
      game: 'desk golf',
      big: `${this.strokes}`,
      small: `par ${DESK_GOLF.par}`,
      detail: `${club.short} · ${formatMetres(dist)} to the cup`,
      progress: clamp(1 - dist / 66, 0, 1),
      live: performance.now() - this.phoneAt < 1200,
    };
  }
}
