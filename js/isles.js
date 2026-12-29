/**
 * Paper Isles on the big screen.
 *
 * The set is built in isles-world.js. This file owns the run: the folded paper
 * plane, its chase camera, the hoops' readability, a confetti system, two paper
 * trails, the HUD and the three inputs (keyboard, phone motion, webcam body).
 *
 * The flight loop and the ring/landing challenge are adapted from Flight Sim
 * (`src/app/components/FlightSimulator.tsx`, MIT © the Flight Sim authors): a
 * chase camera that reads the plane, a timed ring course, a landing trial
 * graded on the centreline, the descent and the speed left, an engine whose
 * pitch follows the speed, and a best-run leaderboard. `shared/isles.js` holds
 * the simulation; this file only draws it.
 *
 * The motion-release throw is adapted from Kaleydo World's bowling release
 * (`src/pad/bowl.ts`, MIT © the Kaleydo authors): the phone is held and
 * swung, and the release's speed, line and twist become the paper plane's
 * launch. The body controls come from Firn (`src/input/gesture.ts`), through
 * `shared/body.js` and `bodyflight.js`.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { IslesRun, ISLES, ISLES_MODES, throwPower } from '/AhadHashmani/shared/isles.js';
import { MotionReader } from '/AhadHashmani/shared/motion.js';
import { deathQuip } from '/AhadHashmani/shared/quips.js';
import { buildIslesWorld } from './isles-world.js';
import { paperMap, glowTexture } from './paper3d.js';
import { BodyPilot } from './bodyflight.js';
import { FoldBurst3D } from './fold/fx3d.js';
import { WingRig } from './paper-wing.js';
import { wingClipFor } from './paper-wing-state.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

const PAPER = '#fbf5e7';
const INK = '#2a2b3d';
const GOLD = '#ffd166';
const ORANGE = '#f1652f';
const GREEN = '#81ffb0';

/* ── the folded plane ────────────────────────────────────────────────────── */

function wingShape(mirror) {
  const s = new THREE.Shape();
  s.moveTo(0, -0.56);
  s.lineTo(mirror * 0.8, 0.22);
  s.lineTo(mirror * 0.16, 0.36);
  s.lineTo(0, 0.34);
  s.lineTo(0, -0.56);
  return s;
}

function tipShape(mirror) {
  const s = new THREE.Shape();
  s.moveTo(mirror * 0.46, 0.2);
  s.lineTo(mirror * 0.8, 0.22);
  s.lineTo(mirror * 0.58, 0.34);
  s.lineTo(mirror * 0.46, 0.2);
  return s;
}

function flatFromShape(shape, depth, material) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 2 });
  // shape y (forward) becomes −z after this, shape z (thickness) becomes +y
  geo.rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  return mesh;
}

function buildPlane() {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const paper = new THREE.MeshLambertMaterial({
    // Warm card, a shade darker than the book page, so the plane never
    // disappears when it is over the white spread in the landing trial.
    color: '#e5bd89',
    map: paperMap(0.6),
    side: THREE.DoubleSide,
  });
  const accent = new THREE.MeshLambertMaterial({ color: '#e85b2e', side: THREE.DoubleSide });
  const ink = new THREE.LineBasicMaterial({ color: '#4b4037', transparent: true, opacity: 0.85 });

  const left = new THREE.Group();
  const right = new THREE.Group();
  left.name = 'left';
  right.name = 'right';
  left.add(flatFromShape(wingShape(-1), 0.022, paper));
  right.add(flatFromShape(wingShape(1), 0.022, paper));
  const leftTip = flatFromShape(tipShape(-1), 0.024, accent);
  const rightTip = flatFromShape(tipShape(1), 0.024, accent);
  leftTip.position.y = 0.026;
  rightTip.position.y = 0.026;
  left.add(leftTip);
  right.add(rightTip);

  // the fuselage: a long narrow triangle, a touch thicker than the wings
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(0, -0.6);
  bodyShape.lineTo(0.075, 0.34);
  bodyShape.lineTo(-0.075, 0.34);
  bodyShape.lineTo(0, -0.6);
  const fuselage = flatFromShape(bodyShape, 0.07, paper);
  fuselage.position.y = -0.02;

  // a small folded fin, standing up at the tail
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0, 0.2);
  finShape.lineTo(-0.22, 0.02);
  finShape.lineTo(0, 0);
  const fin = new THREE.Mesh(
    new THREE.ExtrudeGeometry(finShape, { depth: 0.016, bevelEnabled: false, curveSegments: 1 }),
    accent,
  );
  fin.name = 'fin';
  fin.position.set(0, 0.02, 0.31);
  fin.castShadow = true;

  // the crease down the middle and along both wing folds
  for (const x of [-0.16, 0, 0.16]) {
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x === 0 ? 0 : x, 0.03, -0.54),
        new THREE.Vector3(x === 0 ? 0 : x * 1.6, 0.035, 0.33),
      ]),
      ink,
    );
    group.add(line);
  }

  group.add(left, right, fuselage, fin);
  // Ink the silhouette and fold edges: at chase distance the warm paper and
  // the orange tips read, but a dark edge keeps the plane legible over a page.
  for (const mesh of [left.children[0], left.children[1], right.children[0], right.children[1], fuselage, fin]) {
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), ink);
    edges.renderOrder = 2;
    mesh.add(edges);
  }
  const model = { group, left, right, fin };
  group.traverse((n) => { if (n.isMesh) n.castShadow = true; });
  return model;
}

/* ── sound, synthesised (no files) ──────────────────────────────────────── */

class PaperAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.whoosh = null;
    this.whooshGain = null;
    this.filter = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      this.master = master;

      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 500;
      filter.Q.value = 0.7;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(master);
      source.start();
      this.whoosh = source;
      this.whooshGain = gain;
      this.filter = filter;
    } catch {
      this.ctx = null;
    }
  }

  setSpeed(speed, boosting) {
    const ctx = this.ctx;
    if (!ctx || !this.whooshGain) return;
    const target = 0.018 + Math.min(1, speed / 9) * 0.026 + (boosting ? 0.035 : 0);
    this.whooshGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
    this.filter.frequency.setTargetAtTime(380 + speed * 90 + (boosting ? 500 : 0), ctx.currentTime, 0.15);
  }

  chime(combo = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const base = 560 + Math.min(12, combo) * 34;
    for (const [mult, delay, level] of [[1, 0, 0.07], [1.5, 0.045, 0.04]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * mult, now + delay);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(level, now + delay + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.4);
      osc.connect(gain).connect(this.master);
      osc.start(now + delay);
      osc.stop(now + delay + 0.45);
    }
  }

  thud(level = 0.16) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.3);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc.connect(gain).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  land() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const [f, t] of [[523, 0], [659, 0.11], [784, 0.22]]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, now + t);
      gain.gain.exponentialRampToValueAtTime(0.07, now + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.5);
      osc.connect(gain).connect(this.master);
      osc.start(now + t);
      osc.stop(now + t + 0.55);
    }
  }

  close() {
    try { this.ctx?.close(); } catch { /* already closed */ }
    this.ctx = null;
  }
}

/* ── the game ──────────────────────────────────────────────────────────── */

export class IslesGame {
  constructor({ canvas, socket, avatar, mode = 'rings', onEnd }) {
    this.canvas = canvas;
    this.socket = socket;
    this.avatar = avatar || null;
    this.onEnd = onEnd;
    this.mode = ISLES_MODES[mode] ? mode : 'rings';
    this.paused = false;
    this.ended = false;
    this.endAt = 0;
    this.time = 0;
    this.lastFrame = performance.now();
    this.hudAt = 0;
    this.banner = { text: '', sub: '', until: 0 };
    this.flash = 0;
    this.shake = 0;
    this.crumple = 0;
    this.camSnap = true;
    this.camMode = 'orbit';
    this.charge = null;
    this.phoneAt = 0;
    this.phoneTilt = 0;
    this.phonePitch = 0;
    this.bodyOn = false;
    this.bodyActive = false;
    this.bodyPilot = null;
    this.lastControls = { bank: 0, pitch: 0, tuck: 0 };
    this.keys = { left: false, right: false, up: false, down: false, tuck: false };
    this.audio = new PaperAudio();
    this.reader = new MotionReader();
    this.run = new IslesRun({ mode: this.mode, onEvent: (e) => this.handleEvent(e) });

    this.el = {
      view: $('view-isles'),
      start: $('isle-start'),
      hud: $('isles-hud'),
      mode: $('isle-mode'),
      time: $('isle-time'),
      fill: $('isle-fill'),
      score: $('isle-score'),
      combo: $('isle-combo'),
      rings: $('isle-rings'),
      speed: $('isle-speed'),
      banner: $('isle-banner'),
      compass: $('isle-compass'),
      arrow: $('isle-arrow'),
      dist: $('isle-dist'),
      charge: $('isle-charge'),
      throwBtn: $('isle-throw'),
      throwNote: $('isle-throw-note'),
      modeBlurb: $('isle-mode-blurb'),
      bodyBtn: $('isle-body'),
      bodyStop: $('isle-body-stop'),
      bodyCal: $('isle-body-cal'),
      bodyPanel: $('isle-body-panel'),
      video: $('isle-video'),
      bodyCanvas: $('isle-body-canvas'),
      bodyLabel: $('isle-body-label'),
      bodySub: $('isle-body-sub'),
      bodyCalFill: $('isle-cal-fill'),
      modeBtns: [...document.querySelectorAll('[data-isle-mode]')],
      flash: $('isle-flash'),
    };

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.world = buildIslesWorld(this.renderer);
    this.scene = this.world.scene;
    this.hoops = this.world.rig.hoops;
    this.strips = this.world.rig.strips;
    this.strip = this.strips.rings;
    for (const strip of Object.values(this.strips)) strip.visible = false;
    this.strip.userData.light.intensity = 0;
    this.strip.userData.halo.material.opacity = 0;

    this.planeModel = buildPlane();
    this.scene.add(this.planeModel.group);
    // Real Three.js playback for the folded control surfaces. The mixer owns
    // the wing/fin rotations; the run only chooses which authored clip fits.
    this.wingRig = new WingRig(this.planeModel.group);

    this.camera = new THREE.PerspectiveCamera(56, 1, 0.05, 320);
    this.camLook = new THREE.Vector3(this.run.plane.x, this.run.plane.y, this.run.plane.z);
    this.camera.position.set(this.run.plane.x + 7, 6, this.run.plane.z + 7);

    this.buildTrails();
    this.buildConfetti();
    // The 3D half of the Foldverse effects: one instanced shard mesh, a few
    // pooled crease rings, and paper the run can throw at every hoop.
    this.fx3d = new FoldBurst3D(this.scene, { count: 240 });
    this.syncPlane(0);
    this.showStart(true);
    this.setModeUI();
    this.bind();
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    requestAnimationFrame(() => this.resize());
    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── mode and start screen ───────────────────────────────────────────── */

  setMode(mode, { silent = false } = {}) {
    if (!ISLES_MODES[mode]) return;
    this.mode = mode;
    this.run.reset(mode);
    this.ended = false;
    this.endAt = 0;
        this.crumple = 0;
    this.time = 0;
    this.wingRig?.reset();
    this.camMode = 'orbit';
    this.camSnap = true;
    this.charge = null;
    this.banner = { text: '', sub: '', until: 0 };
    if (this.el.banner) this.el.banner.hidden = true;
    this.syncPlane(0);
    for (const strip of Object.values(this.strips)) {
      strip.visible = false;
      strip.userData.light.intensity = 0;
      strip.userData.halo.material.opacity = 0;
    }
    this.strip = this.strips[this.mode] || this.strips.rings;
    this.strip.visible = this.mode !== 'rings';
    this.clearTrails();
    this.clearConfetti();
    this.setModeUI();
    this.showStart(true);
    if (!silent) this.audio.unlock();
  }

  setModeUI() {
    const cfg = this.run.config();
    for (const btn of this.el.modeBtns) {
      const on = btn.dataset.isleMode === this.mode;
      btn.classList.toggle('sel', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (this.el.mode) this.el.mode.textContent = cfg.label.toUpperCase();
    if (this.el.time) this.el.time.textContent = cfg.timed ? String(cfg.time) : '∞';
    if (this.el.modeBlurb) this.el.modeBlurb.textContent = cfg.blurb;
    if (this.el.throwNote) this.el.throwNote.textContent = 'hold to charge, release to fly';
    if (this.el.rings) this.el.rings.textContent = `${this.run.ringsPassed}/${this.run.ringTotal || 0}`;
    if (this.el.score) this.el.score.textContent = '0';
    if (this.el.combo) this.el.combo.textContent = '';
    if (this.el.fill) this.el.fill.style.width = '100%';
  }

  showStart(on) {
    if (this.el.start) this.el.start.hidden = !on;
    if (this.el.hud) this.el.hud.hidden = on;
    if (this.el.view) this.el.view.classList.toggle('ready', on);
  }

  /* ── input ──────────────────────────────────────────────────────────── */

  bind() {
    this.onKeyDown = (e) => {
      if (this.ended) return;
      const k = e.key.toLowerCase();
      if (k === 'a' || k === 'arrowleft') { this.keys.left = true; e.preventDefault(); }
      else if (k === 'd' || k === 'arrowright') { this.keys.right = true; e.preventDefault(); }
      else if (k === 'w' || k === 'arrowup') { this.keys.up = true; e.preventDefault(); }
      else if (k === 's' || k === 'arrowdown') { this.keys.down = true; e.preventDefault(); }
      else if (k === 'shift') this.keys.tuck = true;
      else if (k === ' ' || k === 'enter') {
        e.preventDefault();
        if (e.repeat) return;
        this.audio.unlock();
        if (!this.ready()) this.boost();
        else this.beginCharge('keyboard');
      } else if (k === 'b') {
        e.preventDefault();
        this.toggleBody();
      }
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'a' || k === 'arrowleft') this.keys.left = false;
      else if (k === 'd' || k === 'arrowright') this.keys.right = false;
      else if (k === 'w' || k === 'arrowup') this.keys.up = false;
      else if (k === 's' || k === 'arrowdown') this.keys.down = false;
      else if (k === 'shift') this.keys.tuck = false;
      else if ((k === ' ' || k === 'enter') && this.charge) this.releaseThrow();
    };
    this.onPointerDown = (e) => {
      if (e.target !== this.canvas || this.ended) return;
      e.preventDefault();
      this.audio.unlock();
      if (this.ready()) this.beginCharge('pointer');
      else this.boost();
    };
    this.onPointerUp = () => {
      if (this.charge) this.releaseThrow();
    };
    this.onMotion = (sample) => {
      if (!sample) return;
      const now = performance.now();
      this.phoneAt = now;
      const { tilt, swing } = this.reader.update(sample, now);
      this.phoneTilt = tilt;
      const rawPitch = Number(sample.pitch);
      if (Number.isFinite(rawPitch)) {
        this.phonePitch += (clamp(rawPitch, -1, 1) - this.phonePitch) * 0.22;
      }
      if (swing && !this.ready()) this.boost();
      if (this.charge) this.charge.peak = Math.max(this.charge.peak, swing?.peak || 0);
    };
    this.onCommand = (cmd) => {
      if (!cmd) return;
      if (cmd.type === 'throw') {
        if (!this.ready()) {
          this.boost();
          return;
        }
        this.releaseThrow(
          clamp(Number(cmd.power) || 0, 0, 1),
          clamp(Number(cmd.angle) || 0, -1, 1),
          clamp(Number(cmd.spin) || 0, -1, 1),
        );
      } else if (cmd.type === 'boost' || (cmd.type === 'button' && (cmd.button === 'A' || cmd.button === 'B')) || cmd.type === 'use') {
        this.boost();
      } else if (cmd.type === 'precision') {
        this.reader.setPrecision(cmd.value);
      } else if (cmd.type === 'recalibrate') {
        this.bodyPilot?.recalibrate();
        this.reader.recentre();
      }
    };
    this.onModeClick = (e) => {
      const btn = e.target.closest('[data-isle-mode]');
      if (!btn || !this.ready()) return;
      this.audio.unlock();
      this.setMode(btn.dataset.isleMode);
    };
    this.onThrowDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.unlock();
      this.beginCharge('button');
    };
    this.onBodyClick = () => this.toggleBody();
    this.onBodyStopClick = () => this.stopBody();
    this.onBodyCalClick = () => this.bodyPilot?.recalibrate();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.el.start?.addEventListener('click', this.onModeClick);
    this.el.throwBtn?.addEventListener('pointerdown', this.onThrowDown);
    this.el.bodyBtn?.addEventListener('click', this.onBodyClick);
    this.el.bodyStop?.addEventListener('click', this.onBodyStopClick);
    this.el.bodyCal?.addEventListener('click', this.onBodyCalClick);
    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);
  }

  ready() {
    return this.run.state === 'ready';
  }

  phoneLive() {
    return performance.now() - this.phoneAt < 900;
  }

  /**
   * The local throw: the button or Space is held, and the hold is the wind-up.
   * A phone's own throw command arrives with its measured power instead, so the
   * screen-side charge is only the keyboard/pointer fallback.
   */
  beginCharge(source = 'screen') {
    if (!this.ready() || this.paused || this.ended || this.charge) return;
    this.charge = { since: performance.now(), peak: 0, source };
    this.el.throwBtn?.classList.add('charging');
    if (this.el.charge) this.el.charge.style.width = '8%';
  }

  releaseThrow(power = null, angle = 0, spin = 0) {
    if (this.paused || this.ended) return;
    let p = power;
    if (p === null) {
      if (!this.charge) return;
      const held = (performance.now() - this.charge.since) / 1000;
      p = throwPower(held, this.charge.peak);
    }
    this.charge = null;
    this.el.throwBtn?.classList.remove('charging');
    if (this.el.charge) this.el.charge.style.width = '0%';
    this.audio.unlock();
    const speed = this.run.launch({ power: p, angle, spin });
    if (speed === null || speed === undefined) return;
    this.showStart(false);
    this.banner = {
      text: 'THROWN',
      sub: `${Math.round(speed * ISLES.displayScale)} km/h · ${this.mode === 'landing' ? 'dive to settle' : 'hold a line'}`,
      until: this.time + 2.2,
    };
    this.flash = Math.max(this.flash, 0.22);
    this.shake = Math.max(this.shake, 2);
    this.camSnap = true;
    this.camMode = 'chase';
    this.socket?.emit('feedback', { type: 'hit', target: 0 });
  }

  boost() {
    if (this.ready() || this.ended || this.paused) return;
    this.audio.unlock();
    if (!this.run.boost()) return;
    this.flash = Math.max(this.flash, 0.18);
    this.shake = Math.max(this.shake, 1.4);
    this.spawnConfetti(this.run.plane, [PAPER, GOLD, ORANGE], 10, 2.2);
    this.socket?.emit('feedback', { type: 'perfect', target: 0 });
  }

  /* ── body control ──────────────────────────────────────────────────── */

  async toggleBody() {
    if (this.bodyOn) this.stopBody();
    else await this.startBody();
  }

  async startBody() {
    if (this.ended) return;
    if (!this.el.video || !this.el.bodyCanvas) return;
    if (!this.bodyPilot) {
      this.bodyPilot = new BodyPilot({
        video: this.el.video,
        canvas: this.el.bodyCanvas,
        onStatus: (state, message) => this.bodyStatus(state, message),
      });
    }
    this.bodyOn = true;
    if (this.el.bodyPanel) this.el.bodyPanel.hidden = false;
    if (this.el.bodyBtn) this.el.bodyBtn.disabled = true;
    const ok = await this.bodyPilot.start();
    if (!ok) {
      this.bodyOn = false;
      if (this.el.bodyBtn) this.el.bodyBtn.disabled = false;
    }
  }

  stopBody() {
    this.bodyOn = false;
    this.bodyActive = false;
    this.bodyPilot?.stop();
    if (this.el.bodyPanel) this.el.bodyPanel.hidden = true;
    if (this.el.bodyBtn) {
      this.el.bodyBtn.disabled = false;
      this.el.bodyBtn.textContent = 'Fly with your body (webcam)';
    }
  }

  bodyStatus(state, message) {
    if (this.el.bodyLabel) {
      this.el.bodyLabel.textContent =
        state === 'off' ? 'Body control off'
          : state === 'starting' ? 'Starting the camera…'
            : state === 'ready' ? 'Hold still: calibrating'
              : state === 'searching' ? 'Looking for you'
                : state === 'flying' ? 'Flying with your body'
                  : state === 'error' ? 'Camera unavailable'
                    : 'Body control';
    }
    if (this.el.bodySub) this.el.bodySub.textContent = message || '';
    if (this.el.bodyPanel) {
      this.el.bodyPanel.classList.toggle('error', state === 'error');
      this.el.bodyPanel.classList.toggle('live', state === 'flying');
    }
    if (state === 'error') {
      if (this.el.bodyBtn) {
        this.el.bodyBtn.disabled = false;
        this.el.bodyBtn.textContent = 'Try the camera again';
      }
    }
    if (state === 'flying' && this.el.bodyBtn) this.el.bodyBtn.textContent = 'Body control is on';
  }

  controls() {
    let bank = 0;
    let pitch = 0;
    let tuck = 0;
    const keyed = this.keys.left || this.keys.right || this.keys.up || this.keys.down || this.keys.tuck;
    if (keyed) {
      bank = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
      pitch = (this.keys.up ? 1 : 0) - (this.keys.down ? 1 : 0);
      tuck = this.keys.tuck ? 1 : 0;
    } else if (this.phoneLive()) {
      bank = this.phoneTilt;
      pitch = this.phonePitch;
    }

    if (this.bodyOn && this.bodyPilot) {
      const read = this.bodyPilot.read(performance.now() / 1000);
      if (read) {
        if (this.el.bodyCalFill) this.el.bodyCalFill.style.width = `${Math.round(read.calibration * 100)}%`;
        if (read.tracked && read.calibrated) {
          this.bodyActive = true;
          bank = read.bank;
          pitch = read.pitch;
          tuck = read.tuck;
          if (read.boost || read.hop) this.boost();
        } else {
          this.bodyActive = false;
        }
      } else {
        this.bodyActive = false;
      }
    }
    this.lastControls = { bank, pitch, tuck };
    return this.lastControls;
  }

  /* ── the run ──────────────────────────────────────────────────────── */

  handleEvent(e) {
    if (!e) return;
    if (e.type === 'launch') {
      if (this.el.flash) this.el.flash.style.opacity = '0';
    } else if (e.type === 'ring') {
      const hoop = this.hoops[e.ring.index];
      this.audio.chime(e.combo);
      this.flash = Math.max(this.flash, 0.2);
      this.shake = Math.max(this.shake, 1.1);
      if (hoop) {
        this.spawnConfetti(hoop.position, [PAPER, GOLD, ORANGE, '#81ffb0'], 20, 3);
        this.fx3d.burst(hoop.position, { count: 26, power: 2.6, up: 2.2, size: 1.2 });
        this.fx3d.ring({ x: hoop.position.x, y: hoop.position.y, z: hoop.position.z }, { color: GOLD, power: 1.4 });
      }
      this.banner = {
        text: `HOOP ${this.run.ringsPassed}/${this.run.ringTotal}`,
        sub: e.combo > 1 ? `×${e.combo} combo · +${e.accuracy}% clean` : `+${e.accuracy}% clean`,
        until: this.time + 1.5,
      };
      this.socket?.emit('feedback', { type: 'hit', target: 0 });
    } else if (e.type === 'miss') {
      this.audio.thud(0.08);
      this.shake = Math.max(this.shake, 2.4);
      this.banner = { text: 'MISSED A HOOP', sub: 'Find the next one · the course loops around', until: this.time + 1.8 };
      this.socket?.emit('feedback', { type: 'slice', target: 0 });
    } else if (e.type === 'boost') {
      this.audio.setSpeed(this.run.plane.speed, true);
    } else if (e.type === 'window') {
      this.strip.visible = true;
      this.audio.chime(9);
      this.banner = { text: 'LAND ON THE STRIP', sub: 'Slow, straight, and down · +12s on the clock', until: this.time + 2.6 };
    } else if (e.type === 'land') {
      this.endAt = this.time + 1.6;
      this.audio.land();
      this.flash = Math.max(this.flash, 0.3);
      this.shake = Math.max(this.shake, 1.6);
      this.spawnConfetti(this.run.plane, [PAPER, GOLD, GREEN, ORANGE], 64, 4);
      this.fx3d.burst(this.run.plane, { count: 70, power: 4, up: 3.2, size: 1.5 });
      this.fx3d.ring(this.run.plane, { color: GREEN, power: 2.4 });
      this.banner = {
        text: `TOUCHDOWN · ${e.grade}`,
        sub: e.grade > 85 ? 'Greased it. Nothing but paper.' : e.grade > 55 ? 'A clean fold.' : 'It stayed on the strip.',
        until: this.time + 3,
      };
      this.socket?.emit('feedback', { type: 'hit', target: 0 });
    } else if (e.type === 'crash') {
      this.endAt = this.time + 1.3;
      this.audio.thud(0.22);
      this.flash = Math.max(this.flash, 0.42);
      this.shake = Math.max(this.shake, 6);
      this.crumple = 0;
      this.fx3d.burst(this.run.plane, { count: 46, power: 3.4, up: 2, size: 1.3, colors: [PAPER, ORANGE, '#2a2b3d', GOLD] });
      this.banner = {
        text: 'CRUMPLED',
        sub: String(e.reason || 'back to the recycling bin').toUpperCase(),
        until: this.time + 2.6,
      };
      this.socket?.emit('feedback', { type: 'death', quip: deathQuip(), target: 0 });
    } else if (e.type === 'timeup') {
      this.endAt = this.time + 1.1;
      this.audio.thud(0.12);
      this.banner = { text: 'TIME', sub: 'The fold is up', until: this.time + 2 };
    }
  }

  syncPlane(dt) {
    const p = this.run.plane;
    const group = this.planeModel.group;
    // Choose one of the authored wing clips from the flight state, then let
    // the real AnimationMixer advance the hinge rotations.
    this.wingRig.play(wingClipFor(this.run.state, p));
    this.wingRig.update(dt);
    group.position.set(p.x, p.y - 0.15, p.z);
    group.rotation.x = p.pitch;
    group.rotation.y = -p.yaw;
    group.rotation.z = -p.roll;
    if (this.run.state === 'crashed') {
      this.crumple = Math.min(1, this.crumple + dt * 3);
      group.rotation.z = -p.roll + this.crumple * 1.3;
      group.position.y = Math.max(0.08, p.y - 0.15 - this.crumple * 0.12);
      group.scale.set(1.18 + this.crumple * 0.2, 1.18 - this.crumple * 0.52, 1.18 - this.crumple * 0.18);
    } else {
      this.crumple = Math.max(0, this.crumple - dt * 4);
      // A touch larger than life so the warm card and orange folds stay
      // readable against the cream hoops and the pale book page.
      group.scale.set(1.18, 1.18, 1.18);
    }

  }

  /* ── effects ──────────────────────────────────────────────────────── */

  buildTrails() {
    this.trails = [];
    for (let i = 0; i < 2; i++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(48 * 3), 3));
      geometry.setDrawRange(0, 0);
      const material = new THREE.LineBasicMaterial({
        color: i === 0 ? '#fff2cf' : '#ffd8b0',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const line = new THREE.Line(geometry, material);
      line.frustumCulled = false;
      this.scene.add(line);
      // A chain of soft paper puffs under the line gives the contrail body at
      // chase distance, where a one-pixel line disappears.
      const puffGeo = new THREE.BufferGeometry();
      puffGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(48 * 3), 3));
      puffGeo.setDrawRange(0, 0);
      const puffs = new THREE.Points(puffGeo, new THREE.PointsMaterial({
        map: glowTexture(), color: i === 0 ? '#fff3d3' : '#ffd3a4',
        size: 0.22, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
      }));
      puffs.frustumCulled = false;
      this.scene.add(puffs);
      this.trails.push({ line, puffs, points: [], tip: new THREE.Vector3() });
    }
  }

  updateTrails() {
    if (this.ready() || this.run.state !== 'flying') {
      if (this.run.state !== 'landed' && this.run.state !== 'crashed') this.clearTrails();
      for (const trail of this.trails) {
        trail.line.material.opacity = damp(trail.line.material.opacity, 0, 4, 1 / 60);
        trail.puffs.material.opacity = damp(trail.puffs.material.opacity, 0, 4, 1 / 60);
      }
      return;
    }
    const boost = this.run.boosting;
    const tips = [
      this.planeModel.group.localToWorld(this.trails[0].tip.set(-0.72, 0.03, 0.2)).clone(),
      this.planeModel.group.localToWorld(this.trails[1].tip.set(0.72, 0.03, 0.2)).clone(),
    ];
    for (let i = 0; i < 2; i++) {
      const trail = this.trails[i];
      trail.points.push(tips[i]);
      if (trail.points.length > 44) trail.points.shift();
      const pos = trail.line.geometry.attributes.position;
      for (let k = 0; k < trail.points.length; k++) {
        const p = trail.points[k];
        pos.setXYZ(k, p.x, p.y, p.z);
      }
      pos.needsUpdate = true;
      trail.line.geometry.setDrawRange(0, trail.points.length);
      trail.line.material.opacity = damp(trail.line.material.opacity, boost ? 0.5 : 0.24, 5, 1 / 60);
      const puffPos = trail.puffs.geometry.attributes.position;
      for (let k = 0; k < trail.points.length; k++) {
        const p = trail.points[k];
        puffPos.setXYZ(k, p.x, p.y, p.z);
      }
      puffPos.needsUpdate = true;
      trail.puffs.geometry.setDrawRange(0, trail.points.length);
      trail.puffs.material.opacity = damp(trail.puffs.material.opacity, boost ? 0.34 : 0.14, 5, 1 / 60);
      trail.puffs.material.size = boost ? 0.28 : 0.19;
    }
  }

  clearTrails() {
    if (!this.trails) return;
    for (const trail of this.trails) {
      trail.points.length = 0;
      trail.line.geometry.setDrawRange(0, 0);
      if (trail.puffs) {
        trail.puffs.geometry.setDrawRange(0, 0);
        trail.puffs.material.opacity = 0;
      }
    }
  }

  buildConfetti() {
    const count = 180;
    const geo = new THREE.PlaneGeometry(0.13, 0.065);
    const mat = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.confetti = new THREE.InstancedMesh(geo, mat, count);
    this.confetti.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confetti.frustumCulled = false;
    this.confettiCount = count;
    this.confettiBits = Array.from({ length: count }, () => ({
      life: 0,
      max: 1,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      spin: 0,
      size: 1,
    }));
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < count; i++) this.confetti.setMatrixAt(i, hidden);
    this.confetti.instanceMatrix.needsUpdate = true;
    this.confettiTemp = {
      matrix: new THREE.Matrix4(),
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      euler: new THREE.Euler(),
      scale: new THREE.Vector3(),
    };
    this.scene.add(this.confetti);
  }

  spawnConfetti(at, colors = [PAPER, GOLD], count = 20, speed = 3) {
    if (!this.confettiBits) return;
    const palette = colors.map((c) => new THREE.Color(c));
    let spawned = 0;
    for (let i = 0; i < this.confettiCount && spawned < count; i++) {
      const bit = this.confettiBits[i];
      if (bit.life > 0) continue;
      bit.life = 0.8 + Math.random() * 0.8;
      bit.max = bit.life;
      bit.pos.set(at.x + (Math.random() - 0.5) * 0.3, at.y + (Math.random() - 0.5) * 0.3, at.z + (Math.random() - 0.5) * 0.3);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * speed;
      bit.vel.set(Math.cos(a) * r, 0.7 + Math.random() * 2.2, Math.sin(a) * r);
      bit.spin = (Math.random() - 0.5) * 8;
      bit.size = 0.7 + Math.random() * 1.1;
      this.confetti.setColorAt(i, palette[Math.floor(Math.random() * palette.length)]);
      spawned += 1;
    }
    if (this.confetti.instanceColor) this.confetti.instanceColor.needsUpdate = true;
  }

  updateConfetti(dt) {
    if (!this.confettiBits) return;
    const { matrix, pos, quat, euler, scale } = this.confettiTemp;
    for (let i = 0; i < this.confettiCount; i++) {
      const bit = this.confettiBits[i];
      if (bit.life <= 0) {
        matrix.makeScale(0, 0, 0);
        this.confetti.setMatrixAt(i, matrix);
        continue;
      }
      bit.life = Math.max(0, bit.life - dt);
      bit.vel.y -= 6 * dt;
      bit.vel.multiplyScalar(1 - 0.5 * dt);
      bit.pos.addScaledVector(bit.vel, dt);
      if (bit.pos.y < 0.03) {
        bit.pos.y = 0.03;
        bit.vel.y *= -0.25;
        bit.vel.x *= 0.7;
        bit.vel.z *= 0.7;
      }
      euler.set(bit.spin * bit.life, bit.spin * 0.7 * bit.life, bit.spin * bit.life * 0.4);
      quat.setFromEuler(euler);
      const s = bit.size * clamp(bit.life / bit.max, 0, 1);
      scale.set(s, s, s);
      pos.copy(bit.pos);
      matrix.compose(pos, quat, scale);
      this.confetti.setMatrixAt(i, matrix);
    }
    this.confetti.instanceMatrix.needsUpdate = true;
  }

  clearConfetti() {
    if (!this.confettiBits) return;
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.confettiCount; i++) {
      this.confettiBits[i].life = 0;
      this.confetti.setMatrixAt(i, hidden);
    }
    this.confetti.instanceMatrix.needsUpdate = true;
  }

  /* ── rings and the strip ────────────────────────────────────────── */

  updateHoops(time) {
    // The start card wants the pop-up book, not the last U-turn hoops sitting
    // beside the start line. The course appears on the throw.
    const on = this.mode === 'rings' && !this.ready();
    const nextHoop = on ? this.run.nextRing() : null;
    for (let i = 0; i < this.hoops.length; i++) {
      const hoop = this.hoops[i];
      const near = hoop.position.distanceTo(this.camera.position) < 4.2;
      const p = this.run.plane;
      const next = this.run.rings[i] && this.run.rings[i] === nextHoop;
      const rightOnTop = next && Math.hypot(hoop.position.x - p.x, hoop.position.y - p.y, hoop.position.z - p.z) < 1.35;
      // A hoop the chase camera is passing through fills the whole screen with
      // a cream doughnut; let it clip rather than steal the shot.
      hoop.visible = on && !near && !rightOnTop;
      if (!on) continue;
      const data = this.run.rings[i];
      const { outer, outline, inner, rim, glow, aura, ribbons, accent } = hoop.userData;
      const faded = data?.passed || data?.missed;
      const opacity = data?.passed ? 0.07 : data?.missed ? 0.14 : next ? 1 : 0.18;
      outer.material.transparent = true;
      inner.material.transparent = true;
      rim.material.transparent = true;
      outer.material.opacity = opacity;
      inner.material.opacity = opacity;
      rim.material.opacity = opacity;
      outline.material.opacity = opacity * 0.65;
      inner.material.color.set(data?.missed ? '#d94a3b' : data?.passed ? '#9b9588' : accent);
      rim.material.emissive.set(data?.missed ? '#d94a3b' : data?.passed ? '#9b9588' : accent);
      rim.material.emissiveIntensity = next ? 0.55 + Math.sin(time * 4) * 0.16 : 0.12;
      glow.material.opacity = next ? 0.18 + Math.sin(time * 4) * 0.06 : 0;
      aura.material.opacity = next ? 0.16 + Math.sin(time * 2.2) * 0.04 : 0;
      for (const strip of ribbons.children) {
        strip.material.transparent = true;
        strip.material.opacity = faded ? 0.1 : next ? 0.95 : 0.3;
        strip.rotation.x = Math.sin(time * 2.4 + i + strip.position.x) * 0.22;
      }
      ribbons.rotation.z = Math.sin(time * 1.8 + i) * 0.06;
      // Tails are lovely on the hoops ahead, but the target's tails sit right
      // over the plane on the approach and read as if the plane were trailing
      // streamers. Keep the target clean.
      ribbons.visible = !next && !faded;
      const flash = data?.flash || 0;
      hoop.scale.setScalar(1 + flash * 0.28);
      if (next) glow.rotation.z = time * 0.6;
      else glow.rotation.z = 0;
    }
  }

  updateStrip(dt) {
    const open = this.mode !== 'rings' || this.run.landingWindow || this.run.state === 'landed';
    if (this.strip) {
      this.strip.visible = open;
      const light = this.strip.userData.light;
      const halo = this.strip.userData.halo;
      if (light) light.intensity = damp(light.intensity, open ? 2.6 + Math.sin(this.time * 3) * 0.5 : 0, 3, dt);
      if (halo) halo.material.opacity = damp(halo.material.opacity, open ? 0.1 + Math.sin(this.time * 2.4) * 0.035 : 0, 3, dt);
    }
    // The other strips' lights must go out when the mode changes.
    for (const strip of Object.values(this.strips)) {
      if (strip === this.strip) continue;
      strip.visible = false;
      if (strip.userData.light) strip.userData.light.intensity = 0;
      if (strip.userData.halo) strip.userData.halo.material.opacity = 0;
    }
  }

  /* ── camera ────────────────────────────────────────────────────── */

  updateCamera(dt) {
    const p = this.run.plane;
    const target = new THREE.Vector3(p.x, p.y, p.z);
    const cam = this.camera;
    if (this.ready()) {
      // A low establishing shot from the back of the studio: the window is a
      // wall of afternoon light, the book sits in the lower third and the
      // start card has the empty desk in front of it. A slow drift keeps the
      // frame alive without pushing the camera into the back wall.
      const a = Math.PI + Math.sin(this.time * 0.08) * 0.055;
      const desired = new THREE.Vector3(Math.sin(a) * 34, 15.2 + Math.sin(this.time * 0.11) * 0.18, Math.cos(a) * 34);
      cam.position.lerp(desired, this.camSnap ? 1 : 1 - Math.exp(-dt * 1.5));
      const startLook = this.camera.aspect < 0.8
        ? new THREE.Vector3(-1.5, -3.8, 2)
        : new THREE.Vector3(-1.5, -2.5, 2);
      this.camLook.lerp(startLook, this.camSnap ? 1 : 1 - Math.exp(-dt * 2.2));
      cam.fov = damp(cam.fov, 70, 3, dt);
      cam.updateProjectionMatrix();
      this.camSnap = false;
    } else if (this.run.state === 'landed' || this.run.state === 'crashed' || this.run.state === 'timeup') {
      const a = this.time * 0.35 + 0.6;
      const desired = new THREE.Vector3(target.x + Math.sin(a) * 5.8, target.y + 2.6, target.z + Math.cos(a) * 5.8);
      cam.position.lerp(desired, 1 - Math.exp(-dt * 3));
      this.camLook.lerp(new THREE.Vector3(target.x, target.y, target.z), 1 - Math.exp(-dt * 4));
      cam.fov = damp(cam.fov, 58, 3, dt);
      cam.updateProjectionMatrix();
    } else {
      const fx = Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      const rx = Math.cos(p.yaw);
      const rz = Math.sin(p.yaw);
      const back = 6.2 + p.speed * 0.13;
      const desired = new THREE.Vector3(
        target.x - fx * back + rx * (0.4 - p.roll * 0.55),
        target.y + 0.65 + (this.run.boosting ? 0.16 : 0),
        target.z - fz * back + rz * (0.4 - p.roll * 0.55),
      );
      const look = new THREE.Vector3(
        target.x + fx * (4.2 + p.speed * 0.14),
        target.y + 0.15 + Math.sin(p.pitch) * 1.2,
        target.z + fz * (4.2 + p.speed * 0.14),
      );
      if (this.camSnap) {
        // The view can begin on the book (landing and free modes), so both the
        // eye and the look target have to cut to the plane at the throw.
        cam.position.copy(desired);
        this.camLook.copy(look);
        this.camSnap = false;
      } else {
        cam.position.lerp(desired, 1 - Math.exp(-dt * 5.2));
        this.camLook.lerp(look, 1 - Math.exp(-dt * 6));
      }
      const wantFov = clamp(55 + p.speed * 1.6 + (this.run.boosting ? 6 : 0), 55, 80);
      cam.fov = damp(cam.fov, wantFov, 4, dt);
      cam.updateProjectionMatrix();
    }
    cam.up.set(Math.sin(p.roll * 0.12), 1, 0).normalize();
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 10);
      const amount = this.shake * 0.035;
      cam.position.x += (Math.random() - 0.5) * amount;
      cam.position.y += (Math.random() - 0.5) * amount;
      cam.position.z += (Math.random() - 0.5) * amount;
    }
    cam.lookAt(this.camLook);
  }

  /* ── HUD ──────────────────────────────────────────────────────── */

  hud() {
    if (this.ready()) return null;
    return this.run.hud();
  }

  updateHud() {
    if (this.time - this.hudAt < 0.08) return;
    this.hudAt = this.time;
    const run = this.run;
    const cfg = run.config();
    const p = run.plane;
    if (this.el.view) {
      this.el.view.classList.toggle('flying', !this.ready());
      this.el.view.classList.toggle('boosting', !!run.boosting && !this.ready());
    }
    if (this.el.score) this.el.score.textContent = String(Math.round(run.score));
    if (this.el.combo) {
      this.el.combo.textContent = run.combo > 1 ? `×${run.combo}` : '';
      this.el.combo.classList.toggle('on', run.combo > 1);
    }
    if (this.el.rings) this.el.rings.textContent = cfg.rings ? `${run.ringsPassed}/${run.ringTotal}` : '—';
    if (this.el.speed) this.el.speed.textContent = String(Math.round(p.speed * ISLES.displayScale));
    if (this.el.time) this.el.time.textContent = cfg.timed ? String(Math.max(0, Math.ceil(run.time))) : '∞';
    if (this.el.fill) {
      const range = cfg.timed ? Math.max(cfg.time, run.time) : 1;
      this.el.fill.style.width = `${Math.round(clamp(run.time / range, 0, 1) * 100)}%`;
      this.el.fill.classList.toggle('low', cfg.timed && run.time < 12);
    }
    if (this.el.banner) {
      const show = this.banner.until > this.time && !this.ready();
      this.el.banner.hidden = !show;
      if (show) this.el.banner.innerHTML = `<b>${this.banner.text}</b><span>${this.banner.sub || ''}</span>`;
    }
    if (this.el.flash) this.el.flash.style.opacity = String(clamp(this.flash, 0, 0.65));
    this.flash = Math.max(0, this.flash - 0.055);

    const target = run.guide();
    if (target && !this.ready()) {
      const dx = target.x - p.x;
      const dz = target.z - p.z;
      let diff = Math.atan2(dx, -dz) - p.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (this.el.compass) this.el.compass.hidden = false;
      if (this.el.arrow) this.el.arrow.style.transform = `rotate(${Math.round(diff * 180 / Math.PI)}deg)`;
      if (this.el.dist) this.el.dist.textContent = `${Math.round(Math.hypot(dx, dz) * 0.1)} m`;
    } else if (this.el.compass) {
      this.el.compass.hidden = true;
    }
    if (this.charge) {
      const held = (performance.now() - this.charge.since) / 1000;
      const pct = Math.round(throwPower(held, this.charge.peak) * 100);
      if (this.el.charge) this.el.charge.style.width = `${pct}%`;
    }
  }

  /* ── loop ─────────────────────────────────────────────────────── */

  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = clamp((now - this.lastFrame) / 1000, 0, 0.05);
    this.lastFrame = now;
    if (this.paused) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.time += dt;
    this.world.animate(this.time, dt);

    if (!this.ended) {
      const controls = this.controls();
      this.run.setInput(controls);
      this.run.step(dt);
      this.syncPlane(dt);
    }
    this.updateTrails();
    this.updateConfetti(dt);
    this.fx3d.update(dt);
    this.updateHoops(this.time);
    this.updateStrip(dt);
    this.updateCamera(dt);
    this.updateHud();
    this.audio.setSpeed(this.run.plane.speed, this.run.boosting);
    this.renderer.render(this.scene, this.camera);

    if (this.endAt && this.time >= this.endAt && !this.ended) {
      this.ended = true;
      this.showStart(false);
      if (this.el.hud) this.el.hud.hidden = true;
      const summary = this.run.summary();
      const finish = this.onEnd;
      this.onEnd = null;
      finish?.(summary);
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Portrait has much less horizontal desk in frame, so the work mat grows
    // and slides forward to keep the foreground layered instead of leaving a
    // strip of bare wood under the chase camera. Widescreen keeps the original
    // mat footprint.
    const portrait = this.camera.aspect < 0.8;
    if (this.world?.mat) {
      const s = portrait ? 1.55 : 1;
      this.world.mat.scale.set(s, s, 1);
      this.world.mat.position.z = portrait ? 18.5 : 22;
    }
  }

  setPaused(on) {
    this.paused = Boolean(on);
    this.lastFrame = performance.now();
    if (this.paused) this.audio.setSpeed(0, false);
  }

  destroy() {
    this.ended = true;
    cancelAnimationFrame(this.raf);
    this.observer?.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.el.start?.removeEventListener('click', this.onModeClick);
    this.el.throwBtn?.removeEventListener('pointerdown', this.onThrowDown);
    this.el.bodyBtn?.removeEventListener('click', this.onBodyClick);
    this.el.bodyStop?.removeEventListener('click', this.onBodyStopClick);
    this.el.bodyCal?.removeEventListener('click', this.onBodyCalClick);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    this.stopBody();
    this.audio.close();
    this.clearTrails();
    this.wingRig?.dispose();
    this.fx3d?.dispose();
    this.world.dispose();
    this.renderer.dispose();
    if (this.el.start) this.el.start.hidden = true;
    if (this.el.hud) this.el.hud.hidden = true;
  }
}
