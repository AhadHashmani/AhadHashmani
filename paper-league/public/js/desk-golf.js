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
  DESK_GOLF, DESK_GOLF_GUIDE, DESK_GOLF_SCRAMBLE, GOLF_CLUBS, MAX_SHOT_SPEED, SCRAMBLE_RULES,
  aimVector, assistedAim, bearingToHole, cupDistance, cycleClub, formatMetres, forgivingPower, isHoled,
  isShortcutTriggered, nextRouteMarker, relativeBearing, scoreName, strokeWord,
} from '/shared/desk-golf.js';
import { FoldBurst3D } from './fold/fx3d.js';

const $ = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

const LAYER_STATIC = 0;
const LAYER_MOVING = 1;
const WORLD = { x0: -9.2, x1: 9.2, z0: -57.8, z1: 17.4 };
const INTRO_SECONDS = 11.2;
const SWING_SECONDS = 0.58;
/** Wind-up before the paperclip actually meets the sheet. The club animation
 *  and the accepted shot share this clock, so contact is never cosmetic. */
const STRIKE_DELAY = 0.16;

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

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, 'rgba(42,43,61,0.34)');
  g.addColorStop(0.55, 'rgba(42,43,61,0.15)');
  g.addColorStop(1, 'rgba(42,43,61,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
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
  constructor({ canvas, socket, avatar, onEnd, seats = null, scramble = false }) {
    this.canvas = canvas;
    this.socket = socket;
    this.avatar = avatar || { species: 'fox', palette: 0, number: 7, hand: 'right', name: 'You' };
    this.onEnd = onEnd;

    // One class, one or two golfers. Solo is the long-running one-ball round;
    // scramble adds a second body, seat, club, lie and score to the same Jolt
    // world. Everything that used to be a scalar on the game now lives on a
    // golfer, and the `focus` proxies below keep the solo code paths intact.
    const requested = Array.isArray(seats) && seats.length ? seats.slice(0, 2) : null;
    const two = Boolean(scramble) || (requested && requested.length > 1);
    const roster = requested || [{ slot: 0, name: this.avatar.name || 'You', avatar: this.avatar }];
    // Never silently turn a requested two-phone Scramble into a solo round: a
    // seat can drop between the lobby check and this constructor.
    if (scramble && roster.length < 2) throw new Error('Scramble needs two paired phones.');
    this.scramble = Boolean(two && roster.length > 1);
    this.golfers = roster.map((seat, index) => {
      const tee = seat.tee || (this.scramble ? DESK_GOLF_SCRAMBLE.teeSpots[index] : DESK_GOLF.tee);
      const colorHex = seat.color || (this.scramble ? DESK_GOLF_SCRAMBLE.colors[index] : '#e4572e');
      return {
        index,
        slot: Number.isInteger(seat.slot) ? seat.slot : index,
        name: seat.name || (index === 0 ? (this.avatar.name || 'You') : `Player ${index + 1}`),
        avatar: seat.avatar || (index === 0 ? this.avatar : { ...this.avatar, palette: (this.avatar.palette || 0) + 1 }),
        color: new THREE.Color(colorHex),
        colorCss: colorHex,
        tee: { ...tee },
        bodyId: null,
        clubIndex: 0,
        strokes: 0,
        aim: 0,
        rolling: false,
        holed: false,
        over: false,
        lastSafe: { ...tee },
        pos: new THREE.Vector3(tee.x, tee.y, tee.z),
        quat: new THREE.Quaternion(),
        stillSince: 0,
        swingStart: -10,
        swingT: 1,
        lastPower: 0,
        powerDisplay: 0,
        phoneTilt: 0,
        phoneAt: 0,
        reader: new MotionReader(),
        holeTime: 0,
        holeStartY: tee.y,
        bumpedAt: -10,
        lastHitBy: -1,
        pendingShot: null,
        finishOrder: 0,
        ballMesh: null,
        ballCreases: null,
        ballShadow: null,
        avatarCanvas: null,
        avatarTex: null,
        avatarPlane: null,
        avatarBase: null,
        nameTag: null,
        clubRig: null,
        clubMesh: null,
        clubGrip: null,
        aimGuide: null,
      };
    });
    this.players = this.golfers;
    this.focusIndex = 0;
    this.avatar = this.golfers[0].avatar;
    // Scalar aliases for the focused golfer. The solo methods below were
    // written against these names; keeping the aliases means the scramble
    // refactor did not have to fork the machine.
    for (const key of [
      'strokes', 'clubIndex', 'aim', 'rolling', 'holed', 'over', 'lastSafe',
      'bodyId', 'pos', 'quat', 'stillSince', 'swingStart', 'swingT', 'lastPower',
      'powerDisplay', 'phoneTilt', 'phoneAt', 'holeTime', 'holeStartY',
      'bumpedAt', 'lastHitBy', 'pendingShot',
    ]) {
      Object.defineProperty(this, key, {
        configurable: true,
        get: () => this.golfers[this.focusIndex][key],
        set: (value) => { this.golfers[this.focusIndex][key] = value; },
      });
    }
    // Legacy names the old single-ball code reads directly.
    Object.defineProperty(this, 'ballId', { get: () => this.golfers[this.focusIndex].bodyId });
    Object.defineProperty(this, 'ballPos', { get: () => this.golfers[this.focusIndex].pos });
    Object.defineProperty(this, 'ballQuat', { get: () => this.golfers[this.focusIndex].quat });
    Object.defineProperty(this, 'ball', { get: () => this.golfers[this.focusIndex].ballMesh });
    Object.defineProperty(this, 'avatarPlane', { get: () => this.golfers[this.focusIndex].avatarPlane });
    Object.defineProperty(this, 'avatarBase', { get: () => this.golfers[this.focusIndex].avatarBase });

    this.shortcut = {
      ready: false,
      open: false,
      opening: false,
      t: 0,
      clip: null,
      ramp: null,
      rampBody: null,
      marker: null,
    };
    this.burst = null;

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
    this.ended = false;
    this.time = 0;
    this.startedAt = 0;
    this.shotAt = 0;
    this.keys = new Set();
    this.avatarDirty = true;
    this.avatarAt = 0;
    this.lastHudAt = 0;
    this.lastMapAt = 0;
    this.hudCache = {};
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
      strokesLabel: $('golf-strokes-label'),
      par: $('golf-par'),
      club: $('golf-club'),
      clubBlurb: $('golf-club-blurb'),
      distance: $('golf-distance'),
      status: $('golf-status'),
      power: $('golf-power'),
      arrow: $('golf-arrow'),
      arrowWrap: $('golf-arrow-wrap'),
      arrowDist: $('golf-arrow-dist'),
      marker: $('golf-marker'),
      cupDist: $('golf-cup-dist'),
      players: $('golf-players'),
      holeName: $('golf-hole-name'),
      startEyebrow: $('golf-start-eyebrow'),
      startTitle: $('golf-start-title'),
      startCopy: $('golf-start-copy'),
      startStats: $('golf-start-stats'),
      startKeys: $('golf-start-keys'),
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
    this._paintStartCard();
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
    this._setStartNote(this.scramble ? 'Waiting for two phones…' : 'Folding the office…');
    try {
      this.physics = await createJoltWorld();
      this._buildOffice();
      for (const p of this.golfers) {
        this._buildBall(p);
        this._buildAimGuide(p);
        this._buildAvatarCutout(p);
        this._buildClubRig(p);
      }
      this._buildMinimap();
      this._refreshScrambleRoster();
      this.burst = new FoldBurst3D(this.scene, { count: 160, size: 0.09, rings: 2 });
      this._buildShortcut();
      for (const p of this.golfers) this._resetBall(true, p);
      this.ready = true;
      if (this.el.startBtn) {
        this.el.startBtn.disabled = false;
        this.el.startBtn.textContent = this.scramble ? 'START THE SCRAMBLE' : 'START THE TOUR';
      }
      this._setStartNote(`${DESK_GOLF.lengthLabel} · PAR ${DESK_GOLF.par} · ${this.scramble ? 'TWO SEATS · ' : ''}JOLT PHYSICS READY`);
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

  /** The start card is shared with solo, so both modes write their own words. */
  _paintStartCard() {
    if (!this.scramble) {
      if (this.el.startEyebrow) this.el.startEyebrow.textContent = 'Desk Mini Golf · one long hole';
      if (this.el.startTitle) this.el.startTitle.innerHTML = 'The long fold<br /><em>across the office.</em>';
      if (this.el.startCopy) {
        this.el.startCopy.innerHTML = 'A paper ball on desk one. A paperclip in your hand. The cup is 63 metres away in the boardroom, past the copier, the elevator bank, the breakroom and the stairs. Tilt the phone to aim, swing to putt, and press <b>B</b> when the shot needs a different clip. The tour starts along the route.';
      }
      if (this.el.startStats) {
        this.el.startStats.innerHTML = [
          '<span><b>PAR 18</b> one hole</span>',
          '<span><b>63 m</b> desk to boardroom</span>',
          '<span><b>3</b> paperclip clubs</span>',
          '<span><b>JOLT</b> paper physics</span>',
        ].join('');
      }
      if (this.el.startKeys) {
        this.el.startKeys.textContent = 'Phone: tilt to aim · swing to putt · B switches clubs · A also putts. Keyboard: ← → aim · Space putt · C club · R drop.';
      }
      return;
    }
    if (this.el.startEyebrow) this.el.startEyebrow.textContent = 'Desk Golf Scramble · two phones, one cup';
    if (this.el.startTitle) this.el.startTitle.innerHTML = 'Two sheets,<br /><em>one cup.</em>';
    if (this.el.startCopy) {
      this.el.startCopy.innerHTML = 'Both golfers tee off together on desk one, each with a crumpled sheet and a paperclip. There is one shared office, one Jolt world and one boardroom cup. Swing whenever <em>your own</em> ball settles; a rolling ball can knock a parked one off its line. First in the cup wins.';
    }
    if (this.el.startStats) {
      this.el.startStats.innerHTML = [
        '<span><b>2</b> paired phones</span>',
        '<span><b>63 m</b> desk to boardroom</span>',
        '<span><b>FIRST IN</b> wins the cup</span>',
        '<span><b>JOLT</b> shared physics</span>',
      ].join('');
    }
    if (this.el.startKeys) {
      this.el.startKeys.textContent = 'Phone: tilt to aim · swing to putt · B switches clubs · A also putts. Both players swing as soon as their own ball settles. Keyboard controls P1: ← → aim · Space putt · C club · R drop.';
    }
  }

  /** Live seat names on the scoreboard and the start card. */
  _refreshScrambleRoster() {
    if (!this.scramble) return;
    if (this.el.players) {
      this.el.players.hidden = false;
      this.el.players.innerHTML = this.golfers.map((p) => `
        <div class="golf-player" data-seat="${p.index}">
          <i style="background:${p.colorCss}"></i>
          <span>${escapeHtml(p.name)}</span>
          <b>${p.strokes}</b>
        </div>`).join('');
    }
    if (this.el.holeName) this.el.holeName.textContent = DESK_GOLF_SCRAMBLE.holeName.toUpperCase();
    if (this.el.startNote && this.ready) {
      this._setStartNote(`${DESK_GOLF.lengthLabel} · PAR ${DESK_GOLF.par} · ${this.golfers.map((p) => escapeHtml(p.name)).join(' vs ')}`);
    }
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
      // Miniature paper-office layer: cream cardstock cut edges under a felt
      // landing surface, wire paperclip rails, and a soft blob shadow that
      // sells the tiny scale without another shadow map.
      cardEdge: mat(0xf7edd9, { roughness: 0.98 }),
      cardEdgeDark: mat(0xe6d6b8, { roughness: 0.98 }),
      felt: mat(0xffffff, { map: paperTexture('#6f9d68', '58,82,52', [3, 7]), roughness: 1 }),
      feltLight: mat(0xffffff, { map: paperTexture('#87b47c', '68,94,60', [3, 7]), roughness: 1 }),
      paperclip: mat(0xd8e0e6, { roughness: 0.28, metalness: 0.64 }),
      clipBody: mat(0x2a2b3d, { roughness: 0.68 }),
      shadow: new THREE.MeshBasicMaterial({
        map: shadowTexture(), transparent: true, depthWrite: false, toneMapped: false,
      }),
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
    // Stair cardstock is polished by a thousand commutes; a lower friction is
    // both a nicer slide and what lets a putt actually make the climb.
    settings.mFriction = rotation?.friction ?? 0.64;
    settings.mRestitution = 0.32;
    const id = bodyInterface.CreateAndAddBody(settings, J.EActivation_Activate);
    J.destroy(settings);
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

  /** A soft printed contact shadow, for balls, props and ramp feet. */
  _softShadow(x, z, w = 0.62, d = w, y = 0.022, opacity = 0.5) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({
        map: this.mats.shadow.map, transparent: true, opacity, depthWrite: false, toneMapped: false,
      }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    return mesh;
  }

  /**
   * One paperclip laid flat along a fairway edge. Long rails are several clips
   * in a row rather than a stretched wire, so the scale reads as stationery.
   */
  _paperclipRail(x, z, len, ry = 0, y = 0.08) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = ry;
    this.scene.add(group);
    const pts = [
      new THREE.Vector3(-0.045, 0.015, -0.26),
      new THREE.Vector3(-0.045, 0.02, 0.2),
      new THREE.Vector3(-0.012, 0.03, 0.28),
      new THREE.Vector3(0.026, 0.03, 0.2),
      new THREE.Vector3(0.026, 0.032, -0.16),
      new THREE.Vector3(0.004, 0.04, -0.23),
      new THREE.Vector3(-0.017, 0.04, -0.15),
      new THREE.Vector3(-0.017, 0.042, 0.14),
      new THREE.Vector3(0.004, 0.044, 0.19),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.06);
    const geo = new THREE.TubeGeometry(curve, 24, 0.011, 4, false);
    const count = Math.max(2, Math.round(len / 0.92));
    for (let i = 0; i < count; i += 1) {
      const clip = new THREE.Mesh(geo, this.mats.paperclip);
      clip.position.z = -len / 2 + (i + 0.5) * (len / count);
      clip.castShadow = true;
      clip.receiveShadow = true;
      group.add(clip);
    }
    return group;
  }

  /**
   * A fairway strip built like a printed card: a wider cream cardstock base
   * with its cut edge exposed, a felt top, a mown centre and paperclip rails.
   */
  _fairway(x1, z1, x2, z2, width = 1.85, y = DESK_GOLF.lowerFloor + 0.018) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const ry = Math.atan2(dx, dz);
    const cx = (x1 + x2) / 2;
    const cz = (z1 + z2) / 2;
    this._box(width + 0.28, 0.055, len + 0.08, this.mats.cardEdge, cx, y - 0.012, cz, { ry, cast: false });
    this._box(width, 0.034, len, this.mats.felt, cx, y + 0.024, cz, { ry, cast: false });
    this._box(width * 0.5, 0.012, Math.max(0.4, len - 0.22), this.mats.feltLight, cx, y + 0.046, cz, { ry, cast: false });
    const px = Math.cos(ry) * (width / 2 + 0.075);
    const pz = -Math.sin(ry) * (width / 2 + 0.075);
    this._paperclipRail(cx + px, cz + pz, len, ry, y + 0.07);
    this._paperclipRail(cx - px, cz - pz, len, ry, y + 0.07);
    return { cx, cz, ry, len };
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
    // The service gap on the right is where the binder-clip ramp unfolds.
    this._wall(2.72, -29.15, 1.45, 0.22, { map: true });
    this._wall(5.93, -29.15, 0.15, 0.22, { map: true });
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
    const seg = (x1, z1, x2, z2, width = 1.85, y = L + 0.018) => this._fairway(x1, z1, x2, z2, width, y);
    seg(0, 9.6, 0, 3.5);
    seg(0, 3.5, 0, -13.9);
    seg(0, -13.9, 0.55, -20.3);
    seg(0.55, -20.3, -0.6, -28.8);
    seg(-0.6, -28.8, 0, -29.45);
    seg(0, -34.2, 0, -42.0, 1.85, U + 0.018);
    seg(0, -42.0, -2.1, -50.5, 1.85, U + 0.018);
    seg(-2.1, -50.5, -2.1, -55.7, 2.2, U + 0.018);

    // Felt landing strips: the places a shot is meant to finish. They sit a
    // paper thickness above the fairway so the change in surface reads.
    this._rug(0, 4.7, 1.05, 1.5, this.mats.feltLight, L + 0.058);
    this._rug(0.45, -16.2, 1.1, 1.3, this.mats.feltLight, L + 0.058);
    this._rug(-0.6, -24.4, 1.15, 1.5, this.mats.feltLight, L + 0.058);
    this._rug(0, -35.4, 1.1, 1.2, this.mats.feltLight, U + 0.058);
    this._rug(-2.1, -51.4, 1.3, 2.0, this.mats.feltLight, U + 0.058);

    // The staircase gets a layered tread: a cream card edge under every
    // felt-green step, so the climb reads as folded cardstock.
    const steps = 12;
    for (let i = 0; i < steps; i += 1) {
      const t = (i + 0.5) / steps;
      const z = DESK_GOLF.stairBottomZ + (DESK_GOLF.stairTopZ - DESK_GOLF.stairBottomZ) * t;
      const y = L + (U - L) * t;
      this._box(2.04, 0.035, 0.4, this.mats.cardEdge, 0, y + 0.005, z, { cast: false });
      this._box(1.9, 0.022, 0.34, this.mats.felt, 0, y + 0.025, z, { cast: false });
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
    // The lower flight starts under the breakroom floor instead of butting
    // against it. A buried leading edge means the ball meets a slope, never a
    // vertical end face that can bounce a centre-line putt back across the room.
    this._box(2.8, 0.04, 3.0, this.mats.felt, 0, 0.46, -29.8, { rx: 0.45, cast: false });

    // Two shorter flights with a cardstock landing between them. A single
    // 2.2 m ramp made every weak stair putt slide all the way back to the
    // breakroom; the landing catches it and gives the next putt a fresh start.
    const landingZ = -31.1;
    const landingY = L + (U - L) * 0.5;
    const buildFlight = (zLow, yLow, zHigh, yHigh, friction) => {
      const run = zLow - zHigh;
      const rise = yHigh - yLow;
      const flightAngle = Math.atan2(rise, run);
      const flightLen = Math.hypot(run, rise);
      const half = 0.22;
      const centerY = yHigh - (flightLen / 2) * Math.sin(flightAngle) - half * Math.cos(flightAngle);
      this._staticBox(0, centerY, (zLow + zHigh) / 2, 1.45, half, flightLen / 2, { rx: flightAngle, friction });
    };
    buildFlight(-28.5, L - 0.15, landingZ, landingY, 0.2);
    this._box(2.8, 0.04, 1.2, this.mats.felt, 0, landingY - 0.02, landingZ - 0.6, { cast: false });
    this._staticBox(0, landingY - 0.1, landingZ - 0.6, 1.45, 0.1, 0.6, { friction: 0.3 });
    buildFlight(landingZ - 1.2, landingY - 0.12, z1, U + 0.1, 0.16);
    const railAngle = Math.atan2(U - L, z0 - z1);
    const railLen = Math.hypot(z1 - z0, U - L);
    for (const side of [-1.52, 1.52]) {
      this._box(0.07, 0.09, railLen, this.mats.ink, side, (L + U) / 2 + 0.92, (z0 + z1) / 2, { rx: railAngle, cast: false });
      this._staticBox(side, (L + U) / 2 + 0.35, (z0 + z1) / 2, 0.035, 0.35, railLen / 2, { rx: railAngle });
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

  /**
   * The one shortcut: a giant binder clip pinning a folded cardstock ramp in
   * the breakroom. Roll a ball into the clip and the ramp unfolds through the
   * service gap up to the upper-floor edge, skipping the stairs. The clip and
   * the folded stack are scenery until then; the collider is laid down as soon
   * as the clip is unpinned so a putt during the unfold cannot fall through.
   */
  _buildShortcut() {
    const { x, z } = DESK_GOLF.shortcut;
    const L = DESK_GOLF.lowerFloor;
    const U = DESK_GOLF.upperFloor;
    const folded = new THREE.Group();
    folded.position.set(x, L + 0.03, z - 0.45);
    folded.rotation.y = 0.06;
    this.scene.add(folded);
    for (let i = 0; i < 4; i += 1) {
      const sheet = this._box(1.66, 0.035, 0.86, i % 2 ? this.mats.cardEdge : this.mats.cardEdgeDark,
        x + (i - 1.5) * 0.012, L + 0.05 + i * 0.042, z - 0.45 - i * 0.012, { ry: 0.04 * i, cast: true });
      folded.add(sheet);
      sheet.position.set((i - 1.5) * 0.012, 0.02 + i * 0.042, -i * 0.012);
    }
    this.shortcut.folded = folded;
    this.shortcut.marker = this._marker(x, L + 1.55, z - 0.5, 'BINDER CLIP', 'shortcut · unfold, then a 90%+ putt', '#e4572e', 2.5);

    const clip = new THREE.Group();
    clip.position.set(x, L + 0.32, z + 0.12);
    clip.rotation.set(0.2, 0.1, -0.06);
    this.scene.add(clip);
    const body = this._box(0.46, 0.2, 0.14, this.mats.clipBody, x, L + 0.32, z + 0.12, { cast: true });
    body.position.set(0, 0, 0);
    body.rotation.set(0.2, 0.1, -0.06);
    clip.add(body);
    for (const side of [-1, 1]) {
      const handle = new THREE.Mesh(
        new THREE.TorusGeometry(0.15, 0.012, 6, 18, Math.PI * 1.4),
        this.mats.paperclip,
      );
      handle.position.set(side * 0.15, 0.2, 0);
      handle.rotation.set(Math.PI / 2, 0.3 * side, 0);
      handle.castShadow = true;
      clip.add(handle);
    }
    this.shortcut.clip = clip;
    this.shortcut.clipHome = clip.position.clone();
    this.shortcut.triggerRing = this._softShadow(x, z + 0.1, 1.5, 1.5, L + 0.03, 0.5);

    // A buried apron rolls the ball from the breakroom floor onto the folded
    // ramp without the vertical end face that used to stop it dead at the clip.
    const apronRun = 1.1;
    const apronRise = 0.2;
    const apronAngle = Math.atan2(apronRise, apronRun);
    const apronLen = Math.hypot(apronRun, apronRise);
    const apronHalf = 0.12;
    const apronCenterY = apronRise - (apronLen / 2) * Math.sin(apronAngle) - apronHalf * Math.cos(apronAngle);
    this._staticBox(x, apronCenterY, z - 0.42 + apronRun / 2, 0.95, apronHalf, apronLen / 2, { rx: apronAngle, friction: 0.24 });

    const angle = Math.atan2(U - L, 5.4);
    const ramp = new THREE.Group();
    ramp.position.set(x, L + 0.06, z - 0.42);
    ramp.visible = false;
    this.scene.add(ramp);
    const len = Math.hypot(5.4, U - L);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.07, len), this.mats.cardEdge);
    base.position.set(0, 0, -len / 2);
    base.castShadow = true;
    base.receiveShadow = true;
    ramp.add(base);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.04, len), this.mats.felt);
    deck.position.set(0, 0.055, -len / 2);
    deck.receiveShadow = true;
    ramp.add(deck);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.012, len - 0.2), this.mats.feltLight);
    strip.position.set(0, 0.08, -len / 2);
    ramp.add(strip);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.17, len), this.mats.paperclip);
      rail.position.set(side * 0.89, 0.14, -len / 2);
      rail.castShadow = true;
      ramp.add(rail);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, len), this.mats.cardEdgeDark);
      edge.position.set(side * 0.97, 0.03, -len / 2);
      ramp.add(edge);
    }
    this.shortcut.ramp = ramp;
    this.shortcut.angle = angle;
    this.shortcut.len = len;
    this.shortcut.ready = true;
  }

  /** Lay the ramp collider down at once, while the paper is still unfolding. */
  _ensureShortcutCollider() {
    const s = this.shortcut;
    if (!s || s.rampBody || !this.ballBodyInterface) return;
    const len = s.len;
    s.rampBody = this._staticBox(
      s.ramp.position.x,
      s.ramp.position.y + (len / 2) * Math.sin(s.angle),
      s.ramp.position.z - (len / 2) * Math.cos(s.angle),
      0.88, 0.06, len / 2,
      { rx: s.angle, friction: 0 },
    );
  }

  _openShortcut(source = 'ball', trigger = null) {
    const s = this.shortcut;
    if (!s || s.open || s.opening) return;
    s.opening = true;
    s.t = 0;
    s.ramp.visible = true;
    s.marker.visible = false;
    if (s.triggerRing) s.triggerRing.visible = false;
    this._ensureShortcutCollider();
    const seat = trigger && this.golfers.includes(trigger) ? trigger : (this.golfers[this.focusIndex] || this.golfers[0]);
    this._toast('BINDER CLIP', 'The ramp unfolds to the upper floor · give it a 90%+ putt');
    this._setStatus('SHORTCUT · THE RAMP IS UNFOLDING');
    sfx.pinHit?.(0.8);
    sfx.whoosh?.();
    if (this.burst) {
      this.burst.burst(new THREE.Vector3(s.clip.position.x, s.clip.position.y + 0.2, s.clip.position.z), {
        count: 26, power: 1.8, up: 2.0, size: 0.9, colors: ['#f7edd9', '#e4572e', '#ffc94d'],
      });
    }
    this.socket?.emit('feedback', { type: 'hit', target: seat?.slot ?? 0 });
    if (source !== 'ball') this._caption('SHORTCUT OPEN', 'The breakroom ramp now skips the stairs. Give it a 90%+ putt.');
  }

  _updateShortcut(dt) {
    const s = this.shortcut;
    if (!s) return;
    if (s.opening) {
      s.t += dt;
      const k = clamp(s.t / 1.35, 0, 1);
      const e = k * k * (3 - 2 * k);
      s.ramp.rotation.x = s.angle * e;
      if (s.clip) {
        s.clip.position.y = s.clipHome.y + e * 1.15;
        s.clip.position.z = s.clipHome.z + e * 0.5;
        s.clip.rotation.z = -0.06 - e * 1.6;
        s.clip.rotation.x = 0.2 + e * 0.9;
      }
      if (k >= 1) {
        s.opening = false;
        s.open = true;
        s.ramp.rotation.x = s.angle;
        if (s.folded) s.folded.visible = false;
        if (s.clip) s.clip.visible = false;
        this._setStatus('SHORTCUT OPEN · 90%+ PUTT UP THE RAMP');
        this._drawMinimap();
      }
    } else if (s.triggerRing && s.triggerRing.visible) {
      const pulse = 0.42 + Math.sin(this.time * 3.4) * 0.18;
      s.triggerRing.material.opacity = pulse;
      s.triggerRing.scale.setScalar(1 + Math.sin(this.time * 2.2) * 0.05);
    }
  }

  /** Put the shortcut back in its folded state for a rematch. */
  _resetShortcut() {
    const s = this.shortcut;
    if (!s) return;
    if (s.rampBody && this.ballBodyInterface) {
      this.ballBodyInterface.RemoveBody(s.rampBody);
      this.ballBodyInterface.DestroyBody(s.rampBody);
      s.rampBody = null;
    }
    s.open = false;
    s.opening = false;
    s.t = 0;
    if (s.ramp) { s.ramp.visible = false; s.ramp.rotation.x = 0; }
    if (s.folded) s.folded.visible = true;
    if (s.clip) {
      s.clip.visible = true;
      if (s.clipHome) s.clip.position.copy(s.clipHome);
      s.clip.rotation.set(0.2, 0.1, -0.06);
    }
    if (s.marker) s.marker.visible = true;
    if (s.triggerRing) s.triggerRing.visible = true;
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

  _buildBall(p = this.golfers[this.focusIndex]) {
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
    // A scramble ball carries its owner's colour in the paper itself; a solo
    // ball stays the plain cream sheet it has always been.
    const tint = new THREE.Color(0xfff9e9).lerp(p.color, this.scramble ? 0.34 : 0.06);
    const matBall = new THREE.MeshStandardMaterial({
      color: tint, roughness: 0.94, flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, matBall);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    const creases = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 22),
      new THREE.LineBasicMaterial({ color: 0xb9aa91, transparent: true, opacity: 0.5 }),
    );
    mesh.add(creases);
    p.ballMesh = mesh;
    p.ballCreases = creases;
    p.ballShadow = this._softShadow(p.tee.x, p.tee.z, 0.56, 0.56, p.tee.y - radius + 0.02, 0.44);

    const { J, bodyInterface } = this.physics;
    const shape = new J.SphereShape(radius, null);
    const settings = new J.BodyCreationSettings(
      shape,
      new J.RVec3(p.tee.x, p.tee.y + 0.02, p.tee.z),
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
    const createdBody = bodyInterface.CreateAndAddBody(settings, J.EActivation_Activate);
    // Jolt's JS binding hands back a reused BodyID reference. Clone it or the
    // second scramble ball would overwrite the first and both seats would
    // drive the same body (and spawn on the same tee).
    p.bodyId = createdBody.Clone ? createdBody.Clone() : createdBody;
    J.destroy(settings);
    this.ballBodyInterface = bodyInterface;
    p.pos.set(p.tee.x, p.tee.y, p.tee.z);
    p.quat.identity();
    this._syncBallMesh(p);
  }

  /**
   * The on-course aim line. The minimap and the cup arrow say where the hole
   * is; this is the white printed line the phone's tilt actually turns. It is
   * short, dashed and hugs the surface so it reads as chalk on the green.
   */
  _buildAimGuide(p = this.golfers[this.focusIndex]) {
    const guide = new THREE.Group();
    const dashMat = new THREE.MeshBasicMaterial({
      color: 0xfff5dc, transparent: true, opacity: 0.86, depthWrite: false,
    });
    const dashGeo = new THREE.PlaneGeometry(0.038, 0.22);
    for (let i = 0; i < 7; i += 1) {
      const dash = new THREE.Mesh(dashGeo, dashMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(0, 0.018, -0.46 - i * 0.38);
      guide.add(dash);
    }
    const head = new THREE.Mesh(
      new THREE.CircleGeometry(0.075, 3),
      new THREE.MeshBasicMaterial({ color: p.color.clone(), transparent: true, opacity: 0.9, depthWrite: false }),
    );
    head.rotation.x = -Math.PI / 2;
    head.rotation.z = Math.PI;
    head.position.set(0, 0.018, -0.32);
    guide.add(head);
    this.scene.add(guide);
    p.aimGuide = guide;
  }

  _nameTexture(name, color) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#fffdf6';
    ctx.lineWidth = 10;
    const x = 8, y = 12, w = 496, h = 104, r = 30;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fffdf6';
    ctx.font = '900 54px "Baloo 2", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(name).slice(0, 12).toUpperCase(), 256, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _buildAvatarCutout(p = this.golfers[this.focusIndex]) {
    const canvas = document.createElement('canvas');
    canvas.width = 420;
    canvas.height = 560;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const material = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.6), material);
    plane.renderOrder = 4;
    plane.castShadow = false;
    this.scene.add(plane);
    // A printed paper base in the player's ink stops the cutout feeling like
    // it is hovering and ties it to the ball at a glance.
    const base = new THREE.Mesh(
      new THREE.CircleGeometry(0.5, 24),
      new THREE.MeshBasicMaterial({
        color: this.scramble ? p.color.clone() : new THREE.Color(0x2a2b3d),
        transparent: true, opacity: this.scramble ? 0.42 : 0.16, depthWrite: false,
      }),
    );
    base.rotation.x = -Math.PI / 2;
    this.scene.add(base);
    p.avatarCanvas = canvas;
    p.avatarTex = tex;
    p.avatarPlane = plane;
    p.avatarBase = base;
    p.avatarShadow = this._softShadow(p.tee.x, p.tee.z, 1.1, 1.1, p.tee.y + 0.015, 0.28);
    if (this.scramble) {
      const tag = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._nameTexture(p.name, p.colorCss), transparent: true, depthWrite: false,
      }));
      tag.scale.set(1.35, 0.3375, 1);
      tag.renderOrder = 5;
      this.scene.add(tag);
      p.nameTag = tag;
    }
    this._drawAvatar(p, 0, 1);
  }

  _drawAvatar(p = this.golfers[this.focusIndex], time = 0, progress = 1) {
    const c = p?.avatarCanvas;
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    const scale = c.height / 2.05;
    ctx.save();
    ctx.translate(c.width / 2, c.height - 10);
    ctx.scale(scale, -scale);
    // Line up (idle) → wind up → strike → follow through. swingPose authors
    // the last three; a small yaw and a planted stance read as the address.
    const pose = progress < 1
      ? swingPose(progress, 1, 'flat')
      : idlePose(time, { yaw: 0.22, racket: false });
    drawAvatar(ctx, p.avatar, pose, scale, false);
    ctx.restore();
    p.avatarTex.needsUpdate = true;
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

  _buildClubRig(p = this.golfers[this.focusIndex]) {
    const rig = new THREE.Group();
    rig.position.set(p.tee.x, p.tee.y, p.tee.z);
    this.scene.add(rig);
    p.clubRig = rig;
    this._setClubMesh(p);
  }

  _setClubMesh(p = this.golfers[this.focusIndex]) {
    const club = GOLF_CLUBS[p.clubIndex];
    const rig = p.clubRig;
    if (!rig) return;
    if (p.clubMesh) {
      rig.remove(p.clubMesh);
      p.clubMesh.geometry?.dispose();
      p.clubMesh.material?.dispose();
    }
    const curve = this._clubPath(club.gauge, club.id === 'bent');
    const geo = new THREE.TubeGeometry(curve, 96, club.gauge, 6, false);
    const material = new THREE.MeshStandardMaterial({
      color: club.color, roughness: 0.32, metalness: 0.62,
    });
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    rig.add(mesh);
    p.clubMesh = mesh;
    // A wrapped grip at the top of the wire. Rebuilding the club must not
    // leave the previous grip floating in the rig. The wrap carries the
    // player's colour so the three clubs still tell the two golfers apart.
    if (p.clubGrip) {
      rig.remove(p.clubGrip);
      p.clubGrip.geometry?.dispose();
      p.clubGrip.material?.dispose();
    }
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(club.gauge * 2.1, club.gauge * 2.1, 0.14, 8),
      new THREE.MeshStandardMaterial({ color: this.scramble ? p.color.clone() : new THREE.Color(0x2a2b3d), roughness: 0.8 }),
    );
    grip.position.set(0.06 + 0.05, 0.84, 0);
    rig.add(grip);
    p.clubGrip = grip;
  }

  _resetBall(initial = false, p = this.golfers[this.focusIndex]) {
    if (!p?.bodyId) return;
    const spawn = initial ? p.tee : (p.lastSafe || p.tee);
    const { J } = this.physics;
    // The tee is furniture, not floor. A drop on the last safe spot must not
    // respawn the ball underneath the start desk when that spot is the tee.
    const onDesk = spawn.z > 8.8 && Math.abs(spawn.x) < 1.5;
    const y = (initial || onDesk)
      ? p.tee.y + 0.02
      : this._floorAt(spawn.z) + DESK_GOLF.ballRadius + 0.03;
    this.ballBodyInterface.SetPositionAndRotation?.(
      p.bodyId,
      new J.RVec3(spawn.x, y, spawn.z),
      new J.Quat(0, 0, 0, 1),
      J.EActivation_Activate,
    );
    this.ballBodyInterface.SetLinearVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    this.ballBodyInterface.SetAngularVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    p.rolling = false;
    p.holed = false;
    if (initial) p.over = false;
    p.aim = 0;
    p.stillSince = 0;
    p.pendingShot = null;
    p.finishOrder = initial ? 0 : p.finishOrder;
    p.pos.set(spawn.x, y, spawn.z);
    this._syncBallMesh(p);
    this._syncHud(true);
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  _bind() {
    this.onKeyDown = (e) => {
      if (this.dead) return;
      if ($('view-golf')?.hidden) return;
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
      const p = this.golfers[0];
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
        if (this.intro) { this._finishIntro(); return; }
        if (this.started && !p.rolling && !p.over) this._puttFor(p, 0.62, 'keyboard');
      } else if (e.code === 'KeyC' || e.code === 'Tab') {
        if (!this.intro && !p.rolling && !p.over) { e.preventDefault(); this._changeClub(p); }
      } else if (e.code === 'KeyR') {
        if (!this.intro && !p.rolling && !p.over) this._drop(p);
      } else if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
        if (!this.intro && !p.rolling && !p.over) this._selectClub(Number(e.code.slice(-1)) - 1, p);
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
      const p = this._golferForSlot(slot);
      if (!p) return;
      const now = performance.now();
      const { tilt, swing } = p.reader.update(sample, now);
      p.phoneTilt = tilt;
      p.phoneAt = now;
      if (Number.isFinite(sample.precision)) p.reader.setPrecision(sample.precision);
      if (swing && this.started && !this.intro && !p.rolling && !p.over && !p.pendingShot) {
        const power = clamp((swing.peak - 140) / 580, 0.08, 1);
        this._puttFor(p, power, 'phone');
      }
    };
    this.onCommand = (cmd) => {
      if (!cmd || this.dead) return;
      // Golf is a one-phone mode; scramble seats both paired phones. A packet
      // from an unseated phone is ignored rather than moving someone else's
      // ball or club.
      const slot = Number.isInteger(cmd.slot) ? cmd.slot : 0;
      const p = this._golferForSlot(slot);
      if (!p) return;
      if (cmd.type === 'button' && cmd.button === 'A') {
        if (this.intro) this._finishIntro();
        else if (this.started && !p.rolling && !p.over) this._puttFor(p, 0.58, 'phone');
      } else if (cmd.type === 'button' && cmd.button === 'B') {
        if (!this.intro && !p.rolling && !p.over) this._changeClub(p);
      } else if (cmd.type === 'recentre') {
        p.reader?.recentre();
        p.phoneTilt = 0;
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
    this.introT = 0;
    this.introIndex = -1;
    this.ended = false;
    this.matchWinner = null;
    this.finishCount = 0;
    this.focusIndex = 0;
    this.lastPower = 0;
    this.el.start.hidden = true;
    this.el.hud.hidden = false;
    if (this.el.players) this.el.players.hidden = !this.scramble;
    this.el.caption.hidden = false;
    this.el.skip.hidden = false;
    if (this.el.help) this.el.help.hidden = true;
    for (const p of this.golfers) {
      p.strokes = 0;
      p.lastPower = 0;
      p.powerDisplay = 0;
      p.pendingShot = null;
      p.swingStart = -10;
      p.lastSafe = { ...p.tee };
      p.finishOrder = 0;
      this._resetBall(true, p);
    }
    this._refreshScrambleRoster();
    this._syncHud(true);
    this._setStatus('WALKING THE ROUTE');
    this._caption(this.scramble ? 'DESK GOLF SCRAMBLE' : 'THE LONG FOLD', this.scramble
      ? 'Two sheets, one office, one cup. First in wins.'
      : 'A 63-metre putt from desk one to the boardroom.');
    // Keep the seat list on the game's own mode broadcast too: main.js may not
    // be the only caller, and without it every phone briefly sees live controls.
    const seats = this.scramble ? this.golfers.map((g) => g.slot) : null;
    this.socket?.emit('command', {
      type: 'mode', mode: this.scramble ? 'golf-scramble' : 'golf', ...(seats ? { seats } : {}),
    });
  }

  restart() {
    if (!this.ready) return;
    this.started = false;
    this.ended = false;
    this.matchWinner = null;
    this._resetShortcut();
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
      for (const p of this.golfers) {
        if (!p.bodyId || !this.ballBodyInterface) continue;
        this.ballBodyInterface.RemoveBody(p.bodyId);
        this.ballBodyInterface.DestroyBody(p.bodyId);
        p.bodyId = null;
      }
      if (this.shortcut?.rampBody && this.ballBodyInterface) {
        this.ballBodyInterface.RemoveBody(this.shortcut.rampBody);
        this.ballBodyInterface.DestroyBody(this.shortcut.rampBody);
        this.shortcut.rampBody = null;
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

  _changeClub(p = this.golfers[this.focusIndex]) {
    this._selectClub(cycleClub(p.clubIndex, 1), p);
  }

  /** An unplayable lie: drop on the last green and take the penalty. */
  _drop(p = this.golfers[this.focusIndex]) {
    if (!this.started || p.over || p.holed || p.pendingShot) return;
    p.strokes += 1;
    this._toast('DROP', `${this.scramble ? `${p.name} · ` : ''}back on the last green · +1 stroke`);
    this._resetBall(false, p);
    this._setStatus(`${this.scramble ? `${p.name.toUpperCase()} · ` : ''}DROP · +1 STROKE`);
  }

  _selectClub(index, p = this.golfers[this.focusIndex]) {
    p.clubIndex = ((Number(index) || 0) + GOLF_CLUBS.length) % GOLF_CLUBS.length;
    this.focusIndex = p.index;
    this._setClubMesh(p);
    const club = GOLF_CLUBS[p.clubIndex];
    this._syncHud(true);
    this._setStatus(`${this.scramble ? `${p.name.toUpperCase()} · ` : ''}${club.name.toUpperCase()} · ${club.blurb}`);
    sfx.select?.();
    this.socket?.emit('feedback', { type: 'hit', target: p.slot });
  }

  /** Solo compatibility wrapper; scramble always calls _puttFor. */
  _putt(power, source = 'phone') {
    this._puttFor(this.golfers[0], power, source);
  }

  /**
   * Accept a shot and start the shared wind-up. The ball is not touched until
   * `_strike`, so the club the player sees swinging is the club that hits it.
   */
  _puttFor(p, power, source = 'phone') {
    if (!this.physics || !p || p.rolling || p.holed || p.over) return;
    if (this.matchWinner || p.pendingShot) return;
    if (this.intro) { this._finishIntro(); return; }
    if (!this.started) return;
    // Do not let a ball climb the finished collider while the paper ramp is
    // still visibly folded. The pause is short and only follows the trigger.
    if (this.shortcut?.opening) {
      this._setStatus('WAIT · THE RAMP IS UNFOLDING');
      return;
    }
    const raw = clamp(num(power, 0.5), 0.03, 1);
    if (source === 'phone' && raw < 0.045) return;
    const amount = source === 'phone' ? forgivingPower(raw) : raw;
    // Generous aim: a line near the route (or the cup, once close) is pulled onto it.
    // Around the binder clip the next route marker would pull a trigger shot or
    // a ramp putt back toward the stairs, so that lie keeps the exact line.
    const sc = DESK_GOLF.shortcut;
    const nearClip = Math.hypot(p.pos.x - sc.x, p.pos.z - sc.z) < 2.4;
    const onRamp = this.shortcut?.open
      && Math.abs(p.pos.x - sc.x) < 1.7
      && p.pos.z < sc.z + 0.8 && p.pos.z > sc.z - 6.4;
    if (!nearClip && !onRamp) p.aim = assistedAim(p.aim, p.pos);
    p.pendingShot = {
      power: amount,
      source,
      clubIndex: p.clubIndex,
      at: this.time + STRIKE_DELAY,
    };
    p.swingStart = this.time;
    p.lastPower = amount;
    this.focusIndex = p.index;
    this._syncHud(true);
    this._setStatus(`${this.scramble ? `${p.name.toUpperCase()} · ` : ''}WIND UP · ${GOLF_CLUBS[p.clubIndex].name.toUpperCase()}`);
    sfx.whoosh?.();
  }

  _strike(p) {
    const shot = p.pendingShot;
    if (!shot || !this.physics) return;
    p.pendingShot = null;
    const club = GOLF_CLUBS[shot.clubIndex ?? p.clubIndex];
    const power = shot.power;
    const speed = clamp((1.8 + power * MAX_SHOT_SPEED) * club.speed, 1.2, MAX_SHOT_SPEED * 1.42);
    const dir = aimVector(p.aim, club.loft);
    const { J } = this.physics;
    this.ballBodyInterface.SetLinearVelocity(
      p.bodyId,
      new J.Vec3(dir.x * speed, dir.y * speed * 0.9, dir.z * speed),
    );
    this.ballBodyInterface.SetAngularVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    p.rolling = true;
    p.strokes += 1;
    p.lastPower = power;
    p.powerDisplay = power;
    p.shotAt = this.time;
    p.stillSince = 0;
    this._syncHud(true);
    this._setStatus(`${this.scramble ? `${p.name.toUpperCase()} · ` : ''}ROLLING · ${(club.name || '').toUpperCase()}`);
    sfx.pinHit?.(0.45);
    sfx.resume?.();
    this.socket?.emit('feedback', { type: 'hit', target: p.slot });
    this.socket?.emit('hud', this.hudPayload(p));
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
    } else if (this.started && !this.ended) {
      // Tilt is a rate, not a position, so aim keeps moving while the phone is
      // held over. Each seat owns its own tilt reader and line; the keyboard
      // still drives seat 0 as the sofa fallback.
      for (const p of this.golfers) {
        if (p.holed || p.pendingShot) continue;
        if (performance.now() - p.phoneAt < 450) p.aim += p.phoneTilt * 1.85 * dt;
        if (p.index === 0) {
          if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) p.aim -= 1.4 * dt;
          if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) p.aim += 1.4 * dt;
        }
        if (p.aim > Math.PI * 2 || p.aim < -Math.PI * 2) p.aim = relativeBearing(p.aim, 0);
      }
    }

    // The accepted shot lands on the strike frame, not the gesture frame.
    for (const p of this.golfers) {
      if (p.pendingShot && this.time >= p.pendingShot.at) this._strike(p);
    }

    this._stepPhysics(dt);

    if (this.started && !this.intro && !this.ended) {
      for (const p of this.golfers) this._updateGolfer(p);
      if (!this.shortcut.open && !this.shortcut.opening) {
        for (const p of this.golfers) {
          if (!p.holed && isShortcutTriggered(p.pos)) { this._openShortcut('ball', p); break; }
        }
      }
    }

    this._updateShortcut(dt);
    this.burst?.update?.(dt);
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

  /** One ball's physics state machine: resting → rolling → settled/holed. */
  _updateGolfer(p) {
    if (!p || p.holed || !p.bodyId) return;
    const vel = this._ballVelocity(p);
    const speed = Math.hypot(vel.x, vel.z);
    if (p.rolling) {
      // The original golf loop stops a putt below 0.22 m/s. Jolt's damping
      // already takes most of the speed; this is the readable "settled" state
      // and it prevents a paper ball creeping forever on a flat floor.
      if (!p.stillSince && speed < SCRAMBLE_RULES.settleSpeed) p.stillSince = this.time;
      else if (speed >= SCRAMBLE_RULES.settleSpeed) p.stillSince = 0;
      if (p.stillSince && this.time - p.stillSince > SCRAMBLE_RULES.settleSeconds) {
        this._stopBall(p);
      }
      if (this._checkLost(p)) return;
      if (isHoled({ x: p.pos.x, y: p.pos.y, z: p.pos.z, speed })) {
        this._holeOut(p);
      }
      return;
    }
    if (!this.started || p.over || p.pendingShot) return;
    // A parked ball that starts moving was hit by the other sheet. Do not zero
    // it the way the old aim-time guard did: wake it, mark it rolling and let
    // it settle before its owner can swing again.
    const touched = this.golfers.some((o) => o !== p
      && Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < 0.42
      && Math.hypot(this._ballVelocity(o).x, this._ballVelocity(o).z) > 0.3);
    if (speed > SCRAMBLE_RULES.wakeSpeed || (touched && speed > 0.1)) {
      this._bump(p, speed);
      return;
    }
    if (speed > 0.05) {
      const { J } = this.physics;
      this.ballBodyInterface.SetLinearVelocity(p.bodyId, new J.Vec3(0, 0, 0));
      this.ballBodyInterface.SetAngularVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    }
  }

  _bump(p, speed) {
    p.rolling = true;
    p.stillSince = 0;
    p.bumpedAt = this.time;
    const by = this.golfers.find((o) => o !== p
      && Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z) < 1.35
      && Math.hypot(this._ballVelocity(o).x, this._ballVelocity(o).z) > 0.5);
    p.lastHitBy = by ? by.index : -1;
    this.focusIndex = p.index;
    if (this.burst) {
      this.burst.burst(new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), {
        count: 16, power: 1.2, up: 1.5, size: 0.75,
        colors: ['#fffdf5', p.colorCss, '#ffc94d'],
      });
    }
    sfx.bump?.(clamp(speed / 6, 0.35, 1));
    this._toast('PAPER BUMP', `${p.name === 'You' ? 'You' : p.name} got knocked loose${by ? ` by ${by.name}` : ''} · let it settle`);
    this._setStatus(`${p.name.toUpperCase()} BUMPED · LET IT SETTLE`);
    this.socket?.emit('feedback', { type: 'hit', target: p.slot });
    this._syncHud(true);
  }

  _golferForSlot(slot) {
    const s = Number.isInteger(slot) ? slot : 0;
    return this.golfers.find((p) => p.slot === s) || null;
  }

  _stepPhysics(dt) {
    if (!this.physics) return;
    this.physics.jolt.Step(Math.min(dt, 1 / 30), 2);
    for (const p of this.golfers) this._syncBallMesh(p);
  }

  _ballVelocity(p = this.golfers[this.focusIndex]) {
    if (!this.physics || !p?.bodyId) return { x: 0, y: 0, z: 0 };
    const v = this.ballBodyInterface.GetLinearVelocity(p.bodyId);
    return { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
  }

  _syncBallMesh(p = this.golfers[this.focusIndex]) {
    if (!p?.bodyId) return;
    const at = this.ballBodyInterface.GetPosition(p.bodyId);
    const q = this.ballBodyInterface.GetRotation(p.bodyId);
    p.pos.set(at.GetX(), at.GetY(), at.GetZ());
    p.quat.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    if (p.ballMesh) {
      p.ballMesh.position.copy(p.pos);
      p.ballMesh.quaternion.copy(p.quat);
    }
  }

  _stopBall(p = this.golfers[this.focusIndex], allowCheckpoint = true, quiet = false) {
    if (!this.physics || !p?.bodyId) return;
    const { J } = this.physics;
    this.ballBodyInterface.SetLinearVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    this.ballBodyInterface.SetAngularVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    p.rolling = false;
    p.stillSince = 0;
    if (!quiet) {
      this._setStatus(this.scramble
        ? `${p.name.toUpperCase()} READY · TILT TO AIM · SWING TO PUTT`
        : 'READY · TILT TO AIM · SWING TO PUTT');
      if (allowCheckpoint) this._noteCheckpoint(p);
      this._syncHud(true);
    }
  }

  _noteCheckpoint(p = this.golfers[this.focusIndex]) {
    const z = p.pos.z;
    if (z < 2.5 && z > -13.9) p.lastSafe = { x: clamp(p.pos.x, -2, 2), z: -2.2 };
    else if (z <= -14 && z > -20) p.lastSafe = { x: clamp(p.pos.x, -2, 3), z: -15.1 };
    else if (z <= -20 && z > -29) p.lastSafe = { x: clamp(p.pos.x, -2, 2), z: -21.2 };
    else if (z <= -29 && z > DESK_GOLF.stairTopZ) p.lastSafe = { x: 0, z: -30.2 };
    else if (z <= DESK_GOLF.stairTopZ && z > -42) p.lastSafe = { x: clamp(p.pos.x, -2, 2), z: -35.1 };
    else if (z <= -42) p.lastSafe = { x: clamp(p.pos.x, -2.4, 2.4), z: -43.2 };
    if (z < 7.2 && p.lastSafe.z > 8) p.lastSafe = { x: 0, z: 5.3 };
  }

  _checkLost(p = this.golfers[this.focusIndex]) {
    const at = p.pos;
    const outside = at.y < -2.5 || at.x < WORLD.x0 || at.x > WORLD.x1 || at.z < WORLD.z0 || at.z > WORLD.z1;
    // A ball can slip off the open side of the stair landing and roll under
    // the mezzanine, where the cup is unreachable. Treat that as out of bounds
    // instead of letting a player putt around under the floor forever.
    const underUpper = at.z < DESK_GOLF.stairTopZ - 0.1 && at.y < DESK_GOLF.upperFloor - 0.25;
    const underStairs = at.z < DESK_GOLF.stairBottomZ - 1 && at.z > DESK_GOLF.stairTopZ && at.y < 0.2;
    if (!outside && !underUpper && !underStairs) return false;
    p.strokes += 1;
    p.rolling = false;
    p.pendingShot = null;
    this._toast('OUT OF OFFICE', `${this.scramble ? `${p.name} · ` : ''}back on the last green · +1 stroke`);
    this._resetBall(false, p);
    this._setStatus('PENALTY STROKE · ON THE GREEN');
    return true;
  }

  _holeOut(p = this.golfers[this.focusIndex]) {
    if (p.holed) return;
    p.holed = true;
    p.rolling = false;
    p.pendingShot = null;
    const { J } = this.physics;
    this.ballBodyInterface.SetLinearVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    this.ballBodyInterface.SetAngularVelocity(p.bodyId, new J.Vec3(0, 0, 0));
    // Let the paper ball visibly drop into the cup before the round ends.
    p.holeTime = this.time;
    p.holeStartY = p.pos.y;
    p.finishOrder = this.finishCount += 1;
    this.focusIndex = p.index;
    this._syncHud(true);
    const label = scoreName(p.strokes, DESK_GOLF.par);
    if (!this.scramble) {
      this.matchWinner = p;
      this._setStatus('IN THE CUP');
      this._toast(label, `${p.strokes} ${strokeWord(p.strokes)} on a par ${DESK_GOLF.par} · the long fold is done`);
      sfx.point?.(true);
      sfx.cheer?.(p.strokes <= DESK_GOLF.par ? 1 : 0.45);
      this.socket?.emit('feedback', { type: 'hit', target: p.slot });
      this._finishAt = performance.now() + 2800;
      setTimeout(() => {
        if (!this.dead && !this.ended) this._finish(p);
      }, 2800);
      return;
    }

    // Scramble: the first ball in decides it. The other sheet can still drop
    // in, but the winner and finish order are already written.
    this._setStatus(`${p.name.toUpperCase()} IS IN THE CUP${this.matchWinner ? '' : ' · FIRST IN WINS'}`);
    this._toast(`${p.name.toUpperCase()} IN`, `${p.strokes} ${strokeWord(p.strokes)} · ${label}`);
    sfx.point?.(true);
    sfx.cheer?.(0.9);
    this.socket?.emit('feedback', { type: 'hit', target: p.slot });
    if (!this.matchWinner) {
      this.matchWinner = p;
      this._finishAt = performance.now() + 2600;
      setTimeout(() => {
        if (!this.dead && !this.ended) this._finish(p);
      }, 2600);
    }
  }

  _finish(winner = this.matchWinner || this.golfers[this.focusIndex]) {
    if (this.ended) return;
    this.ended = true;
    const duration = Math.round((performance.now() - this.startedAt) / 1000);
    if (!this.scramble) {
      this.onEnd?.({
        mode: 'solo',
        strokes: winner.strokes,
        par: DESK_GOLF.par,
        relative: winner.strokes - DESK_GOLF.par,
        scoreName: scoreName(winner.strokes, DESK_GOLF.par),
        distance: DESK_GOLF.lengthLabel,
        club: GOLF_CLUBS[winner.clubIndex].name,
        duration,
      });
      return;
    }
    const players = this.golfers.map((p) => ({
      slot: p.slot,
      name: p.name,
      strokes: p.strokes,
      holed: p.holed,
      finishOrder: p.finishOrder,
      color: p.colorCss,
    }));
    const champ = this.golfers.find((p) => p.index === winner.index) || winner;
    this.onEnd?.({
      mode: 'scramble',
      winner: {
        slot: champ.slot, name: champ.name, strokes: champ.strokes,
        color: champ.colorCss, finishOrder: champ.finishOrder,
      },
      players,
      strokes: champ.strokes,
      par: DESK_GOLF.par,
      relative: champ.strokes - DESK_GOLF.par,
      scoreName: scoreName(champ.strokes, DESK_GOLF.par),
      distance: DESK_GOLF.lengthLabel,
      duration,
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
    const focus = this.golfers[this.focusIndex];
    const active = this.golfers.filter((p) => !p.holed);
    let target;
    let look;
    if (this.scramble && active.length > 1) {
      // Frame both unfinished sheets. A wide split pulls the camera back and
      // up instead of letting one ball leave the screen entirely; the minimap
      // carries the detail once the two are rooms apart.
      const a = active[0].pos;
      const b = active[1].pos;
      const span = Math.hypot(a.x - b.x, a.z - b.z);
      const mx = (a.x + b.x) / 2;
      const mz = (a.z + b.z) / 2;
      const floor = this._floorAt(mz);
      target = new THREE.Vector3(
        mx,
        clamp(floor + 3.05 + span * 0.3, floor + 3.0, floor + 11.5),
        Math.min(mz + 4.3 + span * 0.24, 15.2),
      );
      look = new THREE.Vector3(mx, Math.max(floor + 0.32, (a.y + b.y) / 2 + 0.05), mz - 2.0);
    } else {
      const p = focus;
      const floor = this._floorAt(p.pos.z);
      // Stay below the strip lights. A camera hovering just above them puts a
      // ceiling tube across the middle of the screen on the tee.
      target = new THREE.Vector3(
        p.pos.x,
        Math.max(floor + 3.0, p.pos.y - DESK_GOLF.ballRadius + 2.0),
        p.pos.z + 4.2,
      );
      // Never park the camera inside the bullpen's rear wall on the tee.
      target.z = Math.min(target.z, 15.2);
      look = new THREE.Vector3(
        p.pos.x + Math.sin(p.aim) * 1.3,
        Math.max(floor + 0.32, p.pos.y + 0.05),
        p.pos.z - Math.cos(p.aim) * 2.4,
      );
    }
    this.camera.position.lerp(target, 1 - Math.exp(-3.7 * dt));
    this._cameraLook = this._cameraLook || look.clone();
    this._cameraLook.lerp(look, 1 - Math.exp(-5.2 * dt));
    this.camera.lookAt(this._cameraLook);
  }

  _syncVisuals(dt) {
    if (!this.intro) this._followCamera(dt);
    let redraw = false;
    if (this.avatarDirty || this.time - this.avatarAt > 0.12) {
      this.avatarAt = this.time;
      this.avatarDirty = false;
      redraw = true;
    }
    const bob = Math.sin(this.time * 2.6) * 0.035;

    for (const p of this.golfers) {
      // Club and avatar stand beside the ball. On the desk, stand on the desk;
      // upstairs, on the boardroom floor. The avatar is printed paper, so it
      // always turns to face the camera. Scramble seats stand on opposite
      // sides so two nearby sheets keep two readable figures.
      const floor = this._floorAt(p.pos.z);
      const baseY = p.pos.y > floor + 0.5 ? p.pos.y - DESK_GOLF.ballRadius : floor;
      const side = this.scramble && p.index === 1 ? -0.73 : 0.73;
      const ax = p.pos.x - side;
      const az = p.pos.z + 0.33;
      const swinging = !p.pendingShot && this.time - p.swingStart < SWING_SECONDS
        && this.time - p.swingStart >= 0;
      const winding = Boolean(p.pendingShot);
      const progress = (swinging || winding)
        ? clamp((this.time - p.swingStart) / SWING_SECONDS, 0, 1)
        : 1;
      if (swinging) p.swingT = progress;
      if (redraw || swinging || winding) {
        this._drawAvatar(p, this.time, (swinging || winding) ? Math.min(0.92, progress * 1.12) : 1);
      }

      if (p.avatarPlane) {
        p.avatarPlane.visible = !p.holed;
        p.avatarPlane.position.set(ax, baseY + 0.8 + bob, az);
        p.avatarPlane.lookAt(this.camera.position.x, p.avatarPlane.position.y, this.camera.position.z);
      }
      if (p.avatarBase) {
        p.avatarBase.visible = !p.holed;
        p.avatarBase.position.set(ax, baseY + 0.015, az);
        p.avatarBase.rotation.set(-Math.PI / 2, 0, 0);
      }
      if (p.avatarShadow) {
        p.avatarShadow.visible = !p.holed;
        p.avatarShadow.position.set(ax, baseY + 0.02, az);
      }
      if (p.nameTag) {
        p.nameTag.visible = !p.holed;
        p.nameTag.position.set(ax, baseY + 1.92 + bob, az);
      }

      // The club sits at the ball and swings across the shot. A paperclip is a
      // small object; the exaggerated loop is what makes it readable in 3D.
      const clubVisible = Boolean(p.clubRig) && this.started && !this.intro && !p.holed
        && (!p.rolling || this.time - p.swingStart < SWING_SECONDS);
      if (p.clubRig) {
        p.clubRig.visible = clubVisible;
        if (clubVisible) {
          p.clubRig.position.set(p.pos.x - 0.16, baseY + 0.02, p.pos.z + 0.1);
          p.clubRig.rotation.set(0, -p.aim + 0.14, 0);
          const wind = Math.sin(progress * Math.PI);
          p.clubRig.rotation.x = (swinging || winding) ? -0.65 + wind * 0.55 : -0.18;
          p.clubRig.rotation.z = (swinging || winding) ? 0.3 - wind * 0.45 : 0.02;
          if (p.clubMesh) p.clubMesh.position.y = 0.02;
        }
      }
      if (p.aimGuide) {
        const aimVisible = clubVisible && !p.rolling && !p.pendingShot;
        p.aimGuide.visible = aimVisible;
        if (aimVisible) {
          // Sit just above whatever the ball is resting on: the desk on the
          // tee, the office floor after the ramp.
          const surface = p.pos.y - DESK_GOLF.ballRadius + 0.04;
          p.aimGuide.position.set(p.pos.x, surface, p.pos.z);
          p.aimGuide.rotation.y = -p.aim;
        }
      }

      if (p.ballMesh) {
        if (p.holed) {
          const dtHole = Math.max(0, this.time - p.holeTime);
          p.ballMesh.position.y = p.holeStartY - Math.min(0.35, dtHole * 0.9);
          p.ballMesh.visible = dtHole < 0.7;
        } else {
          p.ballMesh.visible = true;
          p.ballMesh.position.copy(p.pos);
          p.ballMesh.quaternion.copy(p.quat);
        }
      }
      if (p.ballShadow) {
        p.ballShadow.visible = !p.holed;
        p.ballShadow.position.set(p.pos.x, baseY + 0.018, p.pos.z);
        const lift = clamp((p.pos.y - (baseY + DESK_GOLF.ballRadius)) / 1.4, 0, 1);
        p.ballShadow.material.opacity = 0.44 - lift * 0.26;
      }
    }

    // Zone placards are for the tour and the long view. Up close they would sit
    // in front of the player's face, so they fade out of the working camera.
    for (const m of this.markers) {
      const d = m.position.distanceTo(this.camera.position);
      m.visible = this.intro ? d > 6.5 : d > 22;
    }
    if (this.shortcut?.marker) {
      this.shortcut.marker.visible = !this.shortcut.open
        && this.shortcut.marker.position.distanceTo(this.camera.position) > 6;
    }
    this.flagCloth.rotation.y = Math.sin(this.time * 2.2) * 0.34;
    if (this.beacon) {
      const pulse = 0.55 + Math.sin(this.time * 3.2) * 0.18;
      this.beacon.material.opacity = pulse;
      this.beacon.scale.setScalar(1 + Math.sin(this.time * 2.1) * 0.05);
    }
    if (this.elevatorDoor) {
      // The car opens and closes on a slow loop, a little life at the bank.
      const open = Math.max(0, Math.sin(this.time * 0.55)) * 0.42;
      this.elevatorDoor.position.z = 0.13 + open;
      this.elevatorDoor.position.x = -open * 0.5;
    }
    const focus = this.golfers[this.focusIndex];
    if (focus.powerDisplay > 0) {
      focus.powerDisplay = Math.max(0, focus.powerDisplay - dt * 0.7);
      if (this.el.power) this.el.power.style.width = `${Math.round(focus.powerDisplay * 100)}%`;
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
    const p = this.golfers[this.focusIndex];
    const club = GOLF_CLUBS[p.clubIndex];
    const dist = cupDistance(p.pos);
    // The compass points at the next reachable route marker, not straight at
    // the cup through two walls. The cup distance stays on screen below it.
    const marker = nextRouteMarker(p.pos);
    const rel = relativeBearing(marker.bearing, p.aim);
    this.arrowAngle = rel;
    this.guide = marker;
    const key = `${p.index}|${p.strokes}|${p.clubIndex}|${Math.round(dist)}|${Math.round(rel * 18)}|${marker.label}`;
    if (!force && this._hudKey === key) return;
    this._hudKey = key;
    if (this.el.strokes) this.el.strokes.textContent = String(p.strokes);
    if (this.el.strokesLabel) this.el.strokesLabel.textContent = strokeWord(p.strokes);
    if (this.el.par) this.el.par.textContent = `PAR ${DESK_GOLF.par}`;
    if (this.el.club) this.el.club.textContent = this.scramble ? `${p.name} · ${club.name}` : club.name;
    if (this.el.clubBlurb) this.el.clubBlurb.textContent = club.blurb;
    if (this.el.distance) this.el.distance.textContent = formatMetres(dist);
    if (this.el.arrowDist) this.el.arrowDist.textContent = formatMetres(marker.distance);
    if (this.el.marker) this.el.marker.textContent = marker.label;
    if (this.el.cupDist) this.el.cupDist.textContent = formatMetres(marker.cupDistance);
    if (this.el.arrow) this.el.arrow.style.transform = `rotate(${(rel * 180 / Math.PI).toFixed(1)}deg)`;
    if (this.el.arrowWrap) {
      this.el.arrowWrap.classList.toggle('left', rel < -0.25);
      this.el.arrowWrap.classList.toggle('right', rel > 0.25);
      this.el.arrowWrap.classList.toggle('ahead', Math.abs(rel) <= 0.25);
    }
    if (this.el.power && !p.powerDisplay) this.el.power.style.width = '0%';
    if (this.scramble && this.el.players) {
      for (const row of this.el.players.querySelectorAll('.golf-player')) {
        const golfer = this.golfers[Number(row.dataset.seat)];
        if (!golfer) continue;
        const score = row.querySelector('b');
        if (score) score.textContent = String(golfer.strokes);
        row.classList.toggle('rolling', golfer.rolling);
        row.classList.toggle('holed', golfer.holed);
        row.classList.toggle('focus', golfer.index === p.index);
      }
    }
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
    const focus = this.golfers[this.focusIndex];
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

    // The binder-clip shortcut, dashed until it unfolds.
    const sc = DESK_GOLF.shortcut;
    const scA = this._mapPoint(sc.x, sc.z + 0.1);
    const scB = this._mapPoint(sc.x, DESK_GOLF.stairTopZ);
    if (this.shortcut?.open) {
      ctx.strokeStyle = 'rgba(228,87,46,0.8)';
      ctx.lineWidth = 3;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(scA.x, scA.y);
      ctx.lineTo(scB.x, scB.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#e4572e';
      ctx.font = '900 7px "Nunito", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('RAMP', scA.x + 4, scA.y - 2);
    } else {
      ctx.strokeStyle = '#e4572e';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(scA.x, scA.y - 3);
      ctx.lineTo(scA.x + 3, scA.y);
      ctx.lineTo(scA.x, scA.y + 3);
      ctx.lineTo(scA.x - 3, scA.y);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = 'rgba(228,87,46,0.8)';
      ctx.font = '800 6.5px "Nunito", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('CLIP', scA.x + 4, scA.y - 2);
    }

    // The next reachable marker: a small diamond and a dotted guide line.
    const guide = this.guide || nextRouteMarker(focus.pos);
    const gm = this._mapPoint(guide.x, guide.z);
    const fb = this._mapPoint(focus.pos.x, focus.pos.z);
    ctx.strokeStyle = 'rgba(255,201,77,0.75)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(fb.x, fb.y);
    ctx.lineTo(gm.x, gm.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffc94d';
    ctx.strokeStyle = '#2a2b3d';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(gm.x, gm.y - 4);
    ctx.lineTo(gm.x + 4, gm.y);
    ctx.lineTo(gm.x, gm.y + 4);
    ctx.lineTo(gm.x - 4, gm.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const cup = this._mapPoint(DESK_GOLF.cup.x, DESK_GOLF.cup.z);
    // Each golfer's aim line and ball. The focused seat is the bright one.
    for (const p of this.golfers) {
      const ball = this._mapPoint(p.pos.x, p.pos.z);
      if (!p.holed) {
        const aim = aimVector(p.aim);
        const active = p.index === focus.index;
        ctx.strokeStyle = active ? p.colorCss : 'rgba(42,43,61,0.28)';
        ctx.lineWidth = active ? 2.1 : 1.3;
        ctx.beginPath();
        ctx.moveTo(ball.x, ball.y);
        ctx.lineTo(ball.x + aim.x * (active ? 18 : 11), ball.y - aim.z * (active ? 18 : 11));
        ctx.stroke();
        ctx.fillStyle = p.colorCss;
        ctx.beginPath();
        ctx.arc(ball.x, ball.y, active ? 4.4 : 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fffdf6';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (p.rolling) {
          ctx.strokeStyle = p.colorCss;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(ball.x, ball.y, 7.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#232733';
        ctx.font = '900 7px "Nunito", system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(this.scramble ? `P${p.index + 1}` : 'YOU', ball.x + 6, ball.y - 5);
      } else {
        ctx.fillStyle = p.colorCss;
        ctx.beginPath();
        ctx.arc(cup.x, cup.y, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#232733';
        ctx.font = '900 7px "Nunito", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`${this.scramble ? `P${p.index + 1}` : 'IN'} ✓`, cup.x - 7, cup.y + 10 + p.index * 8);
      }
    }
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
    ctx.strokeStyle = 'rgba(42,43,61,0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }

  /** Phone second-screen scorecard, one seat's view. */
  hud() {
    if (!this.started) return null;
    return this.hudPayload(this.golfers[this.focusIndex]);
  }

  hudPayload(p = this.golfers[this.focusIndex]) {
    const club = GOLF_CLUBS[p.clubIndex];
    const dist = cupDistance(p.pos);
    const marker = nextRouteMarker(p.pos);
    const payload = {
      game: this.scramble ? 'desk golf scramble' : 'desk golf',
      big: `${p.strokes}`,
      small: `par ${DESK_GOLF.par}`,
      detail: `${club.short} · ${formatMetres(dist)} to the cup · next ${marker.label.toLowerCase()}`,
      progress: clamp(1 - dist / 66, 0, 1),
      live: performance.now() - p.phoneAt < 1200,
      slot: p.slot,
      marker: marker.label,
      cupDistance: Number(dist.toFixed(1)),
    };
    if (this.scramble) {
      // Each phone reads its own row. A single shared marker/detail made P2's
      // phone announce P1's next marker and progress whenever P1 was focused.
      payload.players = this.golfers.map((g) => {
        const gd = cupDistance(g.pos);
        const gm = nextRouteMarker(g.pos);
        const gc = GOLF_CLUBS[g.clubIndex];
        return {
          slot: g.slot, number: g.index + 1, name: g.name, strokes: g.strokes, holed: g.holed,
          rolling: g.rolling, color: g.colorCss, active: g.index === p.index,
          marker: gm.label, progress: clamp(1 - gd / 66, 0, 1),
          cupDistance: Number(gd.toFixed(1)),
          detail: `${gc.short} · ${formatMetres(gd)} to the cup · next ${gm.label.toLowerCase()}`,
        };
      });
      payload.turn = p.slot;
    }
    return payload;
  }
}
