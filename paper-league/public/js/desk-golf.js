/**
 * Paper League Golf — the big-screen build.
 *
 * A nine-hole, two-player stroke-play match through a two-floor office. Two
 * tiny crumpled-paper golfers, a real swing (stance → backswing → downswing →
 * impact → follow-through), one authoritative ball simulation, and a shared
 * elevator ride between holes 4 and 5.
 *
 * Ownership:
 *   /shared/golf-match.js   turns, strokes, penalties, hole + scene progression
 *   /shared/golf-swing.js   the swing gesture (pointer / Space / phone)
 *   /shared/golf-physics.js the ball (fixed step, swept collisions, capture)
 *   /shared/golf-course.js  the nine holes as data
 *   ./golf/*                drawing, the golfer rig, sound, the elevator scene
 *   this file               wiring, camera, staging and the HUD
 *
 * Transport: Paper League's screen is authoritative and phones are optional
 * controllers in the same room. This mode is local two-player on one screen
 * (mouse/keyboard for whoever is up, or each player's own phone).
 */
import * as THREE from '/vendor/three.module.js';
import { makeRenderer, fitCamera } from './party/arena.js';
import { MotionReader } from '/shared/motion.js';
import {
  DESK_GOLF, GOLF_CLUBS, clubById, bearingTo, relativeBearing, formatDistance, scoreName, suggestClub,
} from '/shared/desk-golf.js';
import { buildHole, COURSE, COURSE_PAR, PALETTE, HOLE_COUNT } from '/shared/golf-course.js';
import {
  PHYS, SURFACES, createWorld, createBall, strike, advance, simulate, launchVelocity, groundHeight,
} from '/shared/golf-physics.js';
import * as M from '/shared/golf-match.js';
import * as S from '/shared/golf-swing.js';
import { ArtKit, buildHoleArt, animateArt } from './golf/art.js';
import { PaperGolfer } from './golf/golfer.js';
import { GolfAudio } from './golf/audio.js';
import { ElevatorScene } from './golf/elevator.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const ease = (t) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PLAYERS = [PALETTE.p1, PALETTE.p2];
const THETA_MAX = { driver: 2.75, iron: 2.5, wedge: 2.2, putter: 0.7 };
const FOLLOW = { driver: 2.6, iron: 2.4, wedge: 2.1, putter: 0.55 };
const LIGHTS = {
  warm: { hemi: [0xfff1dc, 0x6e5c48, 1.35], sun: [0xffe9c8, 2.1], bg: 0xeadfcb },
  cool: { hemi: [0xeaf2ff, 0x55606c, 1.3], sun: [0xfff6e6, 2.0], bg: 0xdfe6ea },
  boardroom: { hemi: [0xffeedd, 0x4a3c3c, 1.2], sun: [0xfff0d8, 2.2], bg: 0xd8cfc3 },
  executive: { hemi: [0xfff1d6, 0x3c4a40, 1.25], sun: [0xffe2b0, 2.3], bg: 0xd9d2c0 },
};

function crumpledBall(radius, seed) {
  const g = new THREE.IcosahedronGeometry(radius, 2);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const folds = Array.from({ length: 7 }, () => ({ n: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), k: (r() - 0.5) * 0.22 }));
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const n = v.clone().normalize();
    let d = 0;
    for (const f of folds) d += Math.abs(n.dot(f.n)) * f.k;
    v.multiplyScalar(1 + d * 0.6);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export class DeskGolfGame {
  constructor({ canvas, socket, avatar, onEnd, onExit }) {
    this.canvas = canvas;
    this.socket = socket;
    this.avatar = avatar;
    this.onEnd = onEnd;
    this.onExit = onExit;
    this.dead = false;
    this.paused = false;
    this.time = 0;
    this.started = false;
    this.ready = false;
    this.tasks = [];
    this.keys = new Set();
    this.readers = new Map();
    this.phoneTilt = [0, 0];
    this.phoneAt = [0, 0];
    this.settings = this._loadSettings();

    this.renderer = makeRenderer(canvas);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeadfcb);
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.02, 420);
    this.cam = { pos: new THREE.Vector3(0, 6, 12), look: new THREE.Vector3(0, 0, 0), tPos: new THREE.Vector3(0, 6, 12), tLook: new THREE.Vector3(), mode: 'free', rate: 3, heading: new THREE.Vector2(0, -1), shake: 0, script: null };
    this.kit = new ArtKit();
    this.audio = new GolfAudio();
    this.raycaster = new THREE.Raycaster();
    this.tmpV = new THREE.Vector3();

    this._buildLights();
    this._buildActors();
    this._buildPreview();
    this._grabDom();
    this._bind();
    this.resize();

    this.ready = true;
    this._showStart();
    this.lastFrame = performance.now();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
    this._devHook();
  }

  /* ── setup ─────────────────────────────────────────────────────────────── */

  _loadSettings() {
    const s = { reducedMotion: false, captions: true };
    try {
      s.reducedMotion = localStorage.getItem('golf:reducedMotion') === '1'
        || (localStorage.getItem('golf:reducedMotion') === null && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      s.captions = localStorage.getItem('golf:captions') !== '0';
    } catch { /* defaults */ }
    return s;
  }

  _saveSetting(k, v) {
    this.settings[k] = v;
    try { localStorage.setItem(`golf:${k}`, v ? '1' : '0'); } catch { /* ignore */ }
  }

  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0xfff1dc, 0x6e5c48, 1.35);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffe9c8, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    this.fill = new THREE.DirectionalLight(0xcfe0ff, 0.45);
    this.scene.add(this.fill, this.fill.target);
  }

  _buildActors() {
    this.golfers = PLAYERS.map((pal, i) => {
      const g = new PaperGolfer({ kit: this.kit, palette: pal, seed: 5 + i * 17 });
      this.scene.add(g.root);
      return g;
    });
    this.ballMeshes = PLAYERS.map((pal, i) => {
      const grp = new THREE.Group();
      const geo = crumpledBall(PHYS.ballRadius, 31 + i * 101);
      const ball = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xfffdf6, roughness: 0.92, flatShading: true }));
      ball.castShadow = true;
      grp.add(ball);
      // A coloured paper band so the two balls are told apart by pattern and colour.
      const band = new THREE.Mesh(new THREE.TorusGeometry(PHYS.ballRadius * 0.98, PHYS.ballRadius * 0.16, 5, 18), new THREE.MeshStandardMaterial({ color: pal.color, roughness: 0.8 }));
      band.rotation.x = i === 0 ? Math.PI / 2 : 0.6;
      ball.add(band);
      // Ground marker: a dark ring and soft contact shadow keep a white ball readable on white paper.
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.155, 28), new THREE.MeshBasicMaterial({ color: pal.color, transparent: true, opacity: 0.85, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.1, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      this.scene.add(grp, ring, shadow);
      return { grp, ball, ring, shadow };
    });
    // A floating chevron over the ball that is up.
    const chev = new THREE.Shape();
    chev.moveTo(0, 0); chev.lineTo(0.11, 0.13); chev.lineTo(0.05, 0.13); chev.lineTo(0, 0.07); chev.lineTo(-0.05, 0.13); chev.lineTo(-0.11, 0.13);
    this.chevron = new THREE.Mesh(new THREE.ShapeGeometry(chev), new THREE.MeshBasicMaterial({ color: 0xff6a3d, side: THREE.DoubleSide, depthTest: false, transparent: true }));
    this.chevron.renderOrder = 30;
    this.scene.add(this.chevron);
  }

  _buildPreview() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 400), 3));
    geo.setDrawRange(0, 0);
    this.previewLine = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0.95, depthTest: false }));
    this.previewLine.renderOrder = 25;
    this.previewLine.frustumCulled = false;
    this.previewShadow = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x2a2b3d, transparent: true, opacity: 0.35, depthTest: false }));
    this.previewShadow.renderOrder = 24;
    this.previewShadow.frustumCulled = false;
    this.landRing = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide }));
    this.landRing.rotation.x = -Math.PI / 2;
    this.landRing.renderOrder = 26;
    this.scene.add(this.previewLine, this.landRing);
    this.preview = { key: '', at: 0, land: null, carry: 0, ceiling: false, draft: false, rise: 0 };
  }

  _grabDom() {
    const ids = ['golf-hud', 'gh-num', 'gh-floor', 'gh-name', 'gh-par', 'gh-dist', 'gh-players', 'gh-clubs', 'gh-lie', 'gh-suggest',
      'gh-meter', 'gh-fill', 'gh-marks', 'gh-power', 'gh-carry', 'gh-practice', 'gh-hint', 'gh-warn', 'gh-mishit', 'gh-turn',
      'golf-caption', 'golf-caption-who', 'golf-caption-line', 'golf-banner', 'golf-toast', 'golf-skip', 'golf-card', 'golf-settings',
      'golf-start', 'golf-start-btn', 'gh-btn-card', 'gh-btn-view', 'gh-btn-settings', 'gh-btn-practice', 'golf-vol', 'golf-mute', 'golf-motion', 'golf-captions-toggle', 'golf-settings-close'];
    this.el = {};
    for (const id of ids) this.el[id] = $(id);
    this.hudCache = {};
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  _bind() {
    this.swing = S.createSwing();
    const c = this.canvas;
    c.onpointerdown = (e) => {
      if (this.dead || e.button !== 0 || !e.isPrimary) return;
      this.audio.unlock();
      this.audio.ambience(true);
      if (this._modalOpen()) return;
      if (this.introCam) { this._skipIntro(); return; }
      if (!this._canSwing()) return;
      const r = S.pointerDown(this.swing, { x: e.clientX, y: e.clientY, t: e.timeStamp, viewportHeight: c.getBoundingClientRect().height || window.innerHeight });
      if (r.ok) {
        try { c.setPointerCapture(e.pointerId); } catch { /* not supported */ }
        this.audio.rustle(0.6);
        this._swingStarted();
      }
    };
    // Fast flicks: read every coalesced sample, and treat the release point as
    // the last move, so a downswing the browser folded into pointerup still counts.
    const feed = (e) => {
      if (this.swing.source !== 'pointer' || !S.swingActive(this.swing)) return false;
      const samples = e.getCoalescedEvents?.() || [];
      for (const ev of samples.length ? samples : [e]) {
        const r = S.pointerMove(this.swing, { x: ev.clientX, y: ev.clientY, t: ev.timeStamp || e.timeStamp });
        if (r.commit) { this._commit(r.commit); return true; }
      }
      return false;
    };
    c.onpointermove = (e) => { feed(e); };
    const end = (reason) => (e) => {
      if (this.swing.source !== 'pointer') return;
      if (reason === 'released') {
        if (!feed(e)) { const r = S.pointerUp(this.swing); if (r.cancel) this._cancelled(r.cancel); }
      }
      else if (S.cancel(this.swing, reason)) this._cancelled(reason);
      try { c.releasePointerCapture(e.pointerId); } catch { /* fine */ }
    };
    c.onpointerup = end('released');
    c.onpointercancel = end('pointer cancelled');
    c.onlostpointercapture = (e) => { if (S.swingActive(this.swing) && this.swing.source === 'pointer') { S.cancel(this.swing, 'lost capture'); this._cancelled('lost capture'); } };
    c.oncontextmenu = (e) => e.preventDefault();

    // Capture phase on window: runs before the shell's document listener, so a
    // key golf uses (Esc to cancel a swing, P for practice) never also pauses.
    this.onKeyDown = (e) => {
      if (this.dead || this.paused || $('view-golf')?.hidden) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) && e.code !== 'Escape') return;
      this.audio.unlock();
      const code = e.code;
      const consume = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (code === 'Escape') {
        if (S.swingActive(this.swing)) { S.cancel(this.swing, 'escape'); this._cancelled('escape'); consume(); return; }
        if (!this.el['golf-settings']?.hidden) { this._toggleSettings(false); consume(); return; }
        if (!this.el['golf-card']?.hidden && this.match?.phase !== 'matchOver') { this._toggleCard(false); consume(); return; }
        return; // nothing to cancel: the shell's pause menu opens as usual
      }
      if (code === 'KeyP' && this.started) consume();
      if (this._modalOpen() && code !== 'Tab') return;
      if (code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        if (this.introCam) { this._skipIntro(); return; }
        if (!this._canSwing()) return;
        if (S.spaceDown(this.swing, e.timeStamp).ok) { this.audio.rustle(0.6); this._swingStarted(); }
        return;
      }
      if (code === 'Enter' || code === 'KeyS') {
        if (this.scene_?.active) { e.preventDefault(); this.scene_.skip(); return; }
        if (this.introCam) { e.preventDefault(); this._skipIntro(); return; }
        if (code === 'Enter' && !this.started && this.ready) { this.begin(); return; }
      }
      if (code === 'Tab') { e.preventDefault(); if (this.match) this._toggleCard(); return; }
      if (code === 'KeyM') { this.audio.setMuted(!this.audio.muted); this._toast(this.audio.muted ? 'SOUND OFF' : 'SOUND ON', 'M toggles sound'); return; }
      if (!this.started || S.swingActive(this.swing)) { this.keys.add(code); return; }
      this.keys.add(code);
      if (!this._canAim()) return;
      if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(code)) this._selectClub(GOLF_CLUBS[Number(code.slice(-1)) - 1].id, true);
      else if (code === 'KeyC') this._cycleClub(e.shiftKey ? -1 : 1);
      else if (code === 'KeyP') this._togglePractice();
      else if (code === 'KeyV') this._toggleOverview();
    };
    this.onKeyUp = (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space' && this.swing.source === 'space') {
        const r = S.spaceUp(this.swing, e.timeStamp);
        if (r.commit) this._commit(r.commit);
        else if (r.cancel) this._cancelled(r.cancel);
      }
    };
    this.onBlur = () => {
      this.keys.clear();
      if (S.swingActive(this.swing)) { S.cancel(this.swing, 'focus lost'); this._cancelled('focus lost'); }
    };
    this.onVisibility = () => { if (document.hidden) this.onBlur(); };
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);

    // Phones: each paired phone controls its own player (slot 0 → P1, slot 1 → P2).
    this.onMotion = (sample) => {
      if (this.dead || this.paused || !sample) return;
      const slot = Number.isInteger(sample.slot) ? sample.slot : 0;
      if (slot > 1) return;
      const now = performance.now();
      let reader = this.readers.get(slot);
      if (!reader) { reader = new MotionReader(); this.readers.set(slot, reader); }
      if (Number.isFinite(sample.precision)) reader.setPrecision(sample.precision);
      const { tilt, swing } = reader.update(sample, now);
      this.phoneTilt[slot] = tilt;
      this.phoneAt[slot] = now;
      if (swing && slot === this.match?.activePlayer && this._canSwing()) {
        const r = S.phoneSwing(this.swing, clamp((swing.peak - 140) / 580, 0.06, 1));
        if (r.commit) { this._swingStarted(); this._commit(r.commit); }
      }
    };
    this.onCommand = (cmd) => {
      if (!cmd || this.dead) return;
      const slot = Number.isInteger(cmd.slot) ? cmd.slot : 0;
      if (cmd.type === 'button' && cmd.button === 'A') {
        if (this.scene_?.active) this.scene_.skip();
        else if (this.introCam) this._skipIntro();
        else if (slot === this.match?.activePlayer && this._canSwing()) {
          const r = S.phoneSwing(this.swing, 0.55);
          if (r.commit) { this._swingStarted(); this._commit(r.commit); }
        }
      } else if (cmd.type === 'button' && cmd.button === 'B') {
        if (slot === this.match?.activePlayer && this._canAim()) this._cycleClub(1);
      } else if (cmd.type === 'recentre') {
        this.readers.get(slot)?.recentre();
        this.phoneTilt[slot] = 0;
      }
    };
    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);

    // HUD buttons (onclick so a rebuilt game never stacks listeners).
    const btn = (id, fn) => { if (this.el[id]) this.el[id].onclick = (e) => { e.stopPropagation(); this.audio.unlock(); fn(); }; };
    btn('golf-start-btn', () => this.begin());
    btn('golf-skip', () => { if (this.scene_?.active) this.scene_.skip(); else if (this.introCam) this._skipIntro(); });
    btn('gh-btn-card', () => this._toggleCard());
    btn('gh-btn-view', () => this._toggleOverview());
    btn('gh-btn-settings', () => this._toggleSettings());
    btn('gh-btn-practice', () => this._togglePractice());
    btn('golf-settings-close', () => this._toggleSettings(false));
    if (this.el['gh-clubs']) this.el['gh-clubs'].onclick = (e) => {
      const b = e.target.closest('button[data-club]');
      if (b && this._canAim()) { this.audio.unlock(); this._selectClub(b.dataset.club, true); }
    };
    if (this.el['golf-vol']) {
      this.el['golf-vol'].value = String(Math.round(this.audio.volume * 100));
      this.el['golf-vol'].oninput = (e) => this.audio.setVolume(Number(e.target.value) / 100);
    }
    if (this.el['golf-mute']) { this.el['golf-mute'].checked = this.audio.muted; this.el['golf-mute'].onchange = (e) => this.audio.setMuted(e.target.checked); }
    if (this.el['golf-motion']) { this.el['golf-motion'].checked = this.settings.reducedMotion; this.el['golf-motion'].onchange = (e) => this._saveSetting('reducedMotion', e.target.checked); }
    if (this.el['golf-captions-toggle']) { this.el['golf-captions-toggle'].checked = this.settings.captions; this.el['golf-captions-toggle'].onchange = (e) => this._saveSetting('captions', e.target.checked); }
  }

  _modalOpen() {
    return (this.el['golf-card'] && !this.el['golf-card'].hidden) || (this.el['golf-settings'] && !this.el['golf-settings'].hidden);
  }

  _canAim() {
    return Boolean(this.match && this.match.phase === 'aim' && !this.strokeAnim && !this.turnLock && !S.swingActive(this.swing) && !this.introCam && !this.scene_?.active);
  }

  _canSwing() {
    return this._canAim() && !this.overview && this.swing.phase !== 'committed';
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.renderer.setSize(w, h, false);
    fitCamera(this.camera, w / h);
    this.w = w; this.h = h;
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  _showStart() {
    if (this.el['golf-start']) this.el['golf-start'].hidden = false;
    if (this.el['golf-hud']) this.el['golf-hud'].hidden = true;
    if (this.el['golf-card']) this.el['golf-card'].hidden = true;
    if (this.el['golf-settings']) this.el['golf-settings'].hidden = true;
    if (this.el['golf-caption']) this.el['golf-caption'].hidden = true;
    if (this.el['golf-banner']) this.el['golf-banner'].hidden = true;
    if (this.el['golf-skip']) this.el['golf-skip'].hidden = true;
    if (this.el['golf-start-btn']) { this.el['golf-start-btn'].disabled = false; this.el['golf-start-btn'].textContent = 'TEE OFF · HOLE 1'; }
    // A gentle backdrop: the reception hole, orbiting.
    this._loadHole(0);
    this.cam.mode = 'orbit';
  }

  begin() {
    if (!this.ready || this.started) return;
    this.audio.unlock();
    this.audio.ambience(true);
    this.audio.ui();
    this.started = true;
    this.startedAt = performance.now();
    if (this.el['golf-start']) this.el['golf-start'].hidden = true;
    if (this.el['golf-hud']) this.el['golf-hud'].hidden = false;
    this.socket?.emit('command', { type: 'mode', mode: 'golf' });
    this._newMatch();
  }

  /** Rematch: a clean match — scores, turns, flags, scene state, inputs and balls. */
  restart() {
    if (!this.ready) return;
    this._clearTasks();
    this.scene_?.dispose();
    this.scene_ = null;
    this.audio.stopAll();
    this.audio.ambience(true);
    this._toggleCard(false);
    this.started = true;
    if (this.el['golf-start']) this.el['golf-start'].hidden = true;
    if (this.el['golf-hud']) this.el['golf-hud'].hidden = false;
    this._newMatch();
  }

  _newMatch() {
    this.match = M.createMatch({ holes: COURSE, players: 2 });
    this.reported = false;
    this.strokeAnim = null;
    this.sim = null;
    this.overview = false;
    this.practice = false;
    this.turnLock = false;
    S.release(this.swing);
    this.keys.clear();
    for (const g of this.golfers) { g.setMood('idle'); g.setSwing(0); g.showLabel(true); g.setLabel(g.palette.label, g.palette.name); }
    this._loadHole(0);
    this._holeIntro();
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (this.paused) this.onBlur();
    this.lastFrame = performance.now();
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    const c = this.canvas;
    if (c) { c.onpointerdown = c.onpointermove = c.onpointerup = c.onpointercancel = c.onlostpointercapture = c.oncontextmenu = null; }
    for (const id of ['golf-start-btn', 'golf-skip', 'gh-btn-card', 'gh-btn-view', 'gh-btn-settings', 'gh-btn-practice', 'golf-settings-close', 'gh-clubs']) if (this.el[id]) this.el[id].onclick = null;
    if (this.el['golf-hud']) this.el['golf-hud'].hidden = true;
    if (this.el['golf-start']) this.el['golf-start'].hidden = true;
    if (this.el['golf-card']) this.el['golf-card'].hidden = true;
    if (this.el['golf-caption']) this.el['golf-caption'].hidden = true;
    if (this.el['golf-banner']) this.el['golf-banner'].hidden = true;
    if (this.el['golf-skip']) this.el['golf-skip'].hidden = true;
    this._clearTasks();
    this.scene_?.dispose();
    this._disposeArt(this.art);
    this._disposeArt(this.oldArt);
    this.art = this.oldArt = null;
    for (const g of this.golfers) g.dispose();
    this.scene.traverse((o) => {
      if (o.isMesh || o.isLine || o.isSprite) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
    this.kit.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (window.__golf?.game === this) delete window.__golf;
  }

  /* ── scheduler: presentation beats on game time (never decides physics) ── */

  after(seconds, fn, key = null) {
    if (key && this.tasks.some((t) => t.key === key)) return;
    this.tasks.push({ at: this.time + seconds, fn, key });
  }

  _clearTasks() { this.tasks = []; }

  _runTasks() {
    if (!this.tasks.length) return;
    const due = this.tasks.filter((t) => t.at <= this.time);
    if (!due.length) return;
    this.tasks = this.tasks.filter((t) => t.at > this.time);
    for (const t of due) t.fn();
  }

  /* ── holes ─────────────────────────────────────────────────────────────── */

  _disposeArt(art) {
    if (!art) return;
    this.scene.remove(art.group);
    art.group.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        // Shared kit materials are disposed with the kit; per-mesh clones and one-offs here.
        for (const m of ms) if (m && (m.userData?.fadeClone || ![...this.kit.mats.values()].includes(m))) m.dispose?.();
      }
    });
    for (const t of art.ownTextures || []) t.dispose();
  }

  /** Load (and draw) a hole. With keepOld, the previous hole stays for a transition. */
  _loadHole(index, { keepOld = false } = {}) {
    if (keepOld) { this._disposeArt(this.oldArt); this.oldArt = this.art; }
    else { this._disposeArt(this.art); this._disposeArt(this.oldArt); this.oldArt = null; }
    const hole = buildHole(index);
    this.hole = hole;
    this.world = createWorld({ colliders: hole.colliders, hazards: hole.hazards, drafts: hole.drafts, goal: hole.goal, bounds: hole.bounds, killY: hole.killY });
    this.art = buildHoleArt(this.kit, hole);
    this.scene.add(this.art.group);
    this._lightHole(hole);
    this.balls = hole.tees.map((t) => {
      const y = groundHeight(this.world, t.x, t.z) + PHYS.ballRadius;
      return { p: [t.x, y, t.z], lie: 'carpet', safe: [t.x, y, t.z], holed: false, drop: null, visible: true };
    });
    for (const b of this.balls) b.lie = this._surfaceUnder(b.p);
    this.aims = this.balls.map((b) => this._defaultAim(b));
    this.clubs = this.balls.map((b, i) => this._suggest(b, this.aims[i]));
    this.manualClub = [false, false];
    this.preview.key = '';
    this.golfers.forEach((g, i) => {
      g.setClub(this.clubs[i]);
      g.placeAt(this._waitSpot(i, true));
      g.setMood('idle');
      g.setSwing(0);
    });
    this._syncBalls(1);
  }

  _lightHole(hole) {
    const L = LIGHTS[hole.light] || LIGHTS.warm;
    this.hemi.color.setHex(L.hemi[0]); this.hemi.groundColor.setHex(L.hemi[1]); this.hemi.intensity = L.hemi[2];
    this.sun.color.setHex(L.sun[0]); this.sun.intensity = L.sun[1];
    this.scene.background.setHex(L.bg);
    const [x0, z0, x1, z1] = hole.bounds;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const half = Math.max(x1 - x0, z1 - z0) / 2 + 4;
    this.sun.position.set(cx - 18, 46, cz + 26);
    this.sun.target.position.set(cx, 0, cz);
    const sc = this.sun.shadow.camera;
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 1; sc.far = 140;
    sc.updateProjectionMatrix();
    this.fill.position.set(cx + 20, 18, cz - 30);
    this.fill.target.position.set(cx, 0, cz);
  }

  _surfaceUnder(p) {
    // The surface of the collider directly under the ball.
    let best = null, bestY = -Infinity;
    for (const c of this.world.colliders) {
      const a = c.aabb;
      if (p[0] < a[0] || p[0] > a[3] || p[2] < a[2] || p[2] > a[5]) continue;
      if (a[4] <= p[1] + 0.02 && a[4] > bestY) { bestY = a[4]; best = c.surface; }
    }
    return best || 'carpet';
  }

  _defaultAim(ball) {
    const from = { x: ball.p[0], z: ball.p[2] };
    const t = this._nextTarget(from);
    return bearingTo(from, t);
  }

  _nextTarget(from) {
    const h = this.hole;
    const gp = { x: h.goalPoint.x, z: h.goalPoint.z };
    // The furthest route point we can see in a straight line becomes the target.
    const pts = [...h.route.slice(1, -1), gp];
    const dGoal = Math.hypot(gp.x - from.x, gp.z - from.z);
    let idx = 0, bestD = Infinity;
    pts.forEach((p, i) => {
      const along = Math.hypot(p.x - from.x, p.z - from.z);
      if (along < bestD) { bestD = along; idx = i; }
    });
    for (let i = pts.length - 1; i >= idx; i -= 1) {
      if (this._clearLine(from, pts[i])) return pts[i];
    }
    return dGoal < 1 ? gp : pts[Math.min(idx + 1, pts.length - 1)];
  }

  _clearLine(a, b) {
    // Rough line-of-sight on the floor: sample points and look for tall solids.
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.8);
    for (let i = 1; i < n; i += 1) {
      const t = i / n;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      for (const c of this.world.colliders) {
        const bb = c.aabb;
        if (x < bb[0] || x > bb[3] || z < bb[2] || z > bb[5]) continue;
        if (bb[4] - bb[1] > 1.2 && bb[1] < 0.6 && (c.tag === 'wall' || c.tag === 'partition' || c.tag === 'cabinet' || c.tag === 'elevatorFrame' || c.tag === 'counter' || c.tag === 'copier' || c.tag === 'fridge')) return false;
      }
    }
    return true;
  }

  _suggest(ball, aim) {
    const h = this.hole;
    const gp = h.goalPoint;
    const distance = Math.hypot(gp.x - ball.p[0], gp.z - ball.p[2]);
    const rise = gp.y - (ball.p[1] - PHYS.ballRadius);
    const onGreen = distance < 9 && Math.abs(rise) < 0.06 && this._clearLine({ x: ball.p[0], z: ball.p[2] }, gp);
    const lip = rise > 0.3 && distance < 16 && h.id !== 'executive';
    const ceiling = this._ceilingAhead(ball, aim);
    return suggestClub({ distance, rise, onGreen, lowCeiling: ceiling, lip });
  }

  _ceilingAhead(ball, aim) {
    const club = clubById('iron');
    const r = simulate(this.world, ball.p, launchVelocity(club, aim, 0.8, 0), { maxTime: 3, until: 'land' });
    return r.ceilingHit;
  }

  /** Where a player who is not up stands: beside their own ball, out of the line. */
  _waitSpot(i, onTee = false) {
    const b = this.balls[i];
    const h = this.hole;
    const aim = this.aims?.[i] ?? 0;
    if (b.holed) return this._finishSpot(i);
    let rx = Math.cos(aim), rz = Math.sin(aim);
    let fx = Math.sin(aim), fz = -Math.cos(aim);
    // Near the ball that is up, stand off to its right and a little ahead, out of the shot camera.
    const up = this.match ? this.match.activePlayer : 1 - i;
    const ab = this.balls[up];
    let ox = b.p[0], oz = b.p[2], side = onTee ? (i === 0 ? -1 : 1) : -1, back = 0.9;
    if (ab && up !== i && Math.hypot(ab.p[0] - b.p[0], ab.p[2] - b.p[2]) < 3) {
      const ua = this.aims?.[up] ?? aim;
      rx = Math.cos(ua); rz = Math.sin(ua); fx = Math.sin(ua); fz = -Math.cos(ua);
      ox = ab.p[0]; oz = ab.p[2]; side = 1; back = -1.8;
    }
    const spread = back < 0 ? 3.0 : 1.0;
    const x = ox - fx * back + rx * spread * side;
    const z = oz - fz * back + rz * spread * side;
    const y = groundHeight(this.world, x, z, b.p[1] + 1);
    const ok = Number.isFinite(y) && Math.abs(y - (b.p[1] - PHYS.ballRadius)) < 0.6;
    const p = ok ? { x, y, z } : { x: b.p[0] - fx * 0.7, y: b.p[1] - PHYS.ballRadius, z: b.p[2] - fz * 0.7 };
    const a = this.match ? this.balls[this.match.activePlayer]?.p : null;
    const lookAt = a && this.match.activePlayer !== i ? a : [b.p[0] + fx, 0, b.p[2] + fz];
    p.yaw = Math.atan2(lookAt[0] - p.x, lookAt[2] - p.z);
    return p;
  }

  _finishSpot(i) {
    const h = this.hole;
    if (h.elevator && h.cutscene === 'elevator') {
      // Park inside the cabin, off to one side, facing out of the open doors.
      const [ex, ez] = h.elevator.at;
      const x = ex + (i === 0 ? -4.6 : 4.6), z = ez - 4.2;
      return { x, y: h.elevator.floorY, z, yaw: 0 };
    }
    const gp = h.goalPoint;
    const last = h.route[h.route.length - 2] || h.teeCentre;
    const dx = gp.x - last.x, dz = gp.z - last.z;
    const L = Math.hypot(dx, dz) || 1;
    const px = -dz / L, pz = dx / L;
    const side = i === 0 ? 1 : -1;
    const x = gp.x + px * 1.5 * side - (dx / L) * 0.8, z = gp.z + pz * 1.5 * side - (dz / L) * 0.8;
    const y = groundHeight(this.world, x, z, gp.y + 1);
    return { x, y: Number.isFinite(y) ? y : gp.y, z, yaw: Math.atan2(gp.x - x, gp.z - z) };
  }

  /* ── hole intro / transitions ──────────────────────────────────────────── */

  _holeIntro() {
    const h = this.hole;
    this._banner(`HOLE ${h.number} OF ${HOLE_COUNT}`, h.name, `PAR ${h.par} · ${h.blurb}`);
    const gp = h.goalPoint;
    const t = h.teeCentre;
    const first = h.route[1] || gp;
    const dir = new THREE.Vector2(first.x - t.x, first.z - t.z).normalize();
    const pts = [];
    // From high over the target, back along the route, to behind the tee.
    pts.push({ pos: new THREE.Vector3(gp.x + 6, gp.y + 12, gp.z - 4), look: new THREE.Vector3(gp.x, gp.y, gp.z) });
    const mid = h.route[Math.floor(h.route.length / 2)];
    pts.push({ pos: new THREE.Vector3(mid.x + 8, 14, mid.z + 6), look: new THREE.Vector3(mid.x, 0, mid.z) });
    pts.push({ pos: new THREE.Vector3(t.x - dir.x * 5, 3.2, t.z - dir.y * 5), look: new THREE.Vector3(t.x + dir.x * 6, 0.4, t.z + dir.y * 6) });
    const dur = this.settings.reducedMotion ? 2.4 : 4.6;
    this.introCam = { pts, t: 0, dur };
    this.cam.mode = 'intro';
    if (this.el['golf-skip']) { this.el['golf-skip'].hidden = false; this.el['golf-skip'].textContent = 'Skip intro ▸'; }
    this._syncHud(true);
  }

  _skipIntro() {
    if (!this.introCam) return;
    this.introCam = null;
    if (this.el['golf-skip']) this.el['golf-skip'].hidden = true;
    this._hideBanner();
    const r = M.beginHole(this.match, this.hole.index);
    if (r.ok) this._startTurn(r.active, true);
  }

  _updateIntro(dt) {
    const ic = this.introCam;
    ic.t += dt;
    const u = clamp(ic.t / ic.dur, 0, 1);
    const pts = ic.pts;
    if (this.settings.reducedMotion) {
      // Two calm cuts instead of a flight.
      const p = u < 0.5 ? pts[0] : pts[pts.length - 1];
      this.cam.pos.copy(p.pos); this.cam.look.copy(p.look);
    } else {
      const seg = u * (pts.length - 1);
      const i = Math.min(pts.length - 2, Math.floor(seg));
      const k = ease(seg - i);
      this.cam.pos.lerpVectors(pts[i].pos, pts[i + 1].pos, k);
      this.cam.look.lerpVectors(pts[i].look, pts[i + 1].look, k);
    }
    if (u >= 1) this._skipIntro();
  }

  /** Glide from the finished hole to the next; both are drawn during the move. */
  _transitionTo(index) {
    const from = { pos: this.cam.pos.clone(), look: this.cam.look.clone() };
    this._loadHole(index, { keepOld: true });
    const h = this.hole;
    const t = h.teeCentre;
    const to = { pos: new THREE.Vector3(h.goalPoint.x + 6, h.goalPoint.y + 12, h.goalPoint.z - 4), look: new THREE.Vector3(h.goalPoint.x, h.goalPoint.y, h.goalPoint.z) };
    const dur = this.settings.reducedMotion ? 0.01 : 1.8;
    this.cam.mode = 'script';
    this.cam.script = { from, to, t: 0, dur, done: () => {
      this._disposeArt(this.oldArt);
      this.oldArt = null;
      this._holeIntro();
    } };
  }

  /* ── turns ─────────────────────────────────────────────────────────────── */

  _startTurn(player, first = false) {
    const m = this.match;
    if (!m || m.phase !== 'aim') return;
    const b = this.balls[player];
    this.practice = false;
    this.overview = false;
    S.release(this.swing);
    this.aims[player] = this._defaultAim(b);
    if (!this.manualClub[player]) this.clubs[player] = this._suggest(b, this.aims[player]);
    this.manualClub[player] = false;
    const g = this.golfers[player];
    g.setClub(this.clubs[player]);
    g.setMood('idle');
    g.setSwing(0);
    const addr = g.addressPose({ x: b.p[0], y: b.p[1], z: b.p[2] }, this.aims[player]);
    if (first || this.settings.reducedMotion) g.placeAt(addr); else g.hopTo(addr, 0.5, 0.3);
    this.golfers.forEach((other, i) => {
      if (i === player) return;
      const spot = this.balls[i].holed ? this._finishSpot(i) : this._waitSpot(i);
      const d = Math.hypot(other.root.position.x - spot.x, other.root.position.z - spot.z);
      if (d > 0.05) { if (this.settings.reducedMotion || d > 30) other.placeAt(spot); else other.hopTo(spot, 0.6, 0.3); }
      other.setMood(this.balls[i].holed ? 'wait' : 'idle');
      other.setSwing(0);
      other.setLabel(other.palette.label, this.balls[i].holed ? (this.hole.cutscene === 'elevator' ? 'WAITING' : 'FINISHED ✓') : 'WATCHING', this.balls[i].holed ? 'done' : 'normal');
    });
    g.setLabel(g.palette.label, 'UP', 'normal');
    this.cam.mode = 'address';
    this.preview.key = '';
    this.turnLock = true;
    this.after(first ? 0.1 : 0.45, () => { this.turnLock = false; }, 'turnlock');
    this.audio.turn();
    const pal = PLAYERS[player];
    const strokes = M.holeTotal(m.scores[player][m.holeIndex]);
    this._toast(`${pal.label} · ${pal.name.toUpperCase()} IS UP`, `Stroke ${strokes + 1} · ${clubById(this.clubs[player]).name} suggested`);
    this._syncHud(true);
  }

  _selectClub(id, manual = false) {
    const p = this.match?.activePlayer ?? 0;
    this.clubs[p] = id;
    if (manual) this.manualClub[p] = true;
    this.golfers[p].setClub(id);
    this.preview.key = '';
    this.audio.ui();
    this._syncHud(true);
  }

  _cycleClub(dir) {
    const p = this.match?.activePlayer ?? 0;
    const i = GOLF_CLUBS.findIndex((c) => c.id === this.clubs[p]);
    this._selectClub(GOLF_CLUBS[(i + dir + GOLF_CLUBS.length) % GOLF_CLUBS.length].id, true);
  }

  _togglePractice() {
    if (!this._canAim()) return;
    this.practice = !this.practice;
    this.audio.ui();
    this._toast(this.practice ? 'PRACTICE SWING ON' : 'LIVE SHOT', this.practice ? 'Same swing, the ball will not move. P to go live.' : 'Your next swing counts.');
    this._syncHud(true);
  }

  _toggleOverview() {
    if (!this.match || this.match.phase !== 'aim' || S.swingActive(this.swing)) return;
    this.overview = !this.overview;
    this.cam.mode = this.overview ? 'overview' : 'address';
    this._syncHud(true);
  }

  _toggleCard(force) {
    const el = this.el['golf-card'];
    if (!el) return;
    const show = force === undefined ? el.hidden : force;
    if (show) { this._renderCard(); el.hidden = false; this.onBlur(); el.querySelector('button')?.focus(); }
    else el.hidden = true;
  }

  _toggleSettings(force) {
    const el = this.el['golf-settings'];
    if (!el) return;
    const show = force === undefined ? el.hidden : force;
    el.hidden = !show;
    if (show) { this.onBlur(); this.el['golf-vol']?.focus(); }
  }

  /* ── the swing ─────────────────────────────────────────────────────────── */

  _swingStarted() {
    this.cam.mode = 'swing';
    this._syncHud(true);
  }

  _cancelled(reason) {
    // No stroke, no ball movement: the golfer simply settles back to address.
    this.cancelFlash = { reason, t: 0.9 };
    if (this.match && this.golfers[this.match.activePlayer]) this.golfers[this.match.activePlayer].setSwing(0);
    S.release(this.swing);
    if (this.cam.mode === 'swing') this.cam.mode = 'address';
    this._syncHud(true);
  }

  /** The downswing crossed its commitment threshold: freeze the shot. */
  _commit(swingSpec) {
    const m = this.match;
    const player = m.activePlayer;
    const club = this.clubs[player];
    const theta0 = this.golfers[player].theta;
    if (this.practice) {
      this.strokeAnim = { practice: true, club, power: swingSpec.power, theta0, t: 0, phase: 'down', player, accuracy: swingSpec.accuracy };
      this._windUp(this.strokeAnim, swingSpec);
      this.audio.whoosh(swingSpec.power);
      return;
    }
    const res = M.commitShot(m, { player, aim: this.aims[player], club, power: swingSpec.power, accuracy: swingSpec.accuracy, holeIndex: m.holeIndex, turn: m.turn });
    if (!res.ok) { S.release(this.swing); this._cancelled(res.reason); return; }
    this.balls[player].safe = [...this.balls[player].p];
    this.strokeAnim = { practice: false, spec: res.spec, club, power: swingSpec.power, theta0, t: 0, phase: 'down', player, accuracy: swingSpec.accuracy, impacted: false };
    this._windUp(this.strokeAnim, swingSpec);
    this.lastInput = swingSpec;
    this.audio.whoosh(swingSpec.power);
  }

  /** Gestures that arrive finished (a phone flick) still show a real backswing first. */
  _windUp(a, swingSpec) {
    const want = -Math.min(1.12, swingSpec.power) * THETA_MAX[a.club];
    if (a.theta0 > want * 0.5) { a.phase = 'back'; a.backFrom = a.theta0; a.theta0 = want; }
  }

  _updateStroke(dt) {
    const a = this.strokeAnim;
    const g = this.golfers[a.player];
    a.t += dt;
    if (a.phase === 'back') {
      const u = clamp(a.t / (a.club === 'putter' ? 0.45 : 0.6), 0, 1);
      g.setSwing(a.backFrom + (a.theta0 - a.backFrom) * ease(u));
      if (u >= 1) { a.phase = 'down'; a.t = 0; }
      return;
    }
    if (a.phase === 'down') {
      const dur = a.club === 'putter' ? 0.3 : 0.13 + 0.07 * (1 - Math.min(1, a.power));
      const u = clamp(a.t / dur, 0, 1);
      g.setSwing(a.theta0 * (1 - u * u));
      if (u >= 1) {
        a.phase = 'follow'; a.t = 0;
        if (!a.practice) this._impact(a);
        else { this.audio.rustle(0.4); }
      }
    } else if (a.phase === 'follow') {
      const target = a.club === 'putter' ? 0.15 + FOLLOW.putter * Math.min(1, a.power) : FOLLOW[a.club] * (0.75 + 0.25 * Math.min(1, a.power));
      const u = clamp(a.t / 0.42, 0, 1);
      g.setSwing(target * (1 - (1 - u) * (1 - u)));
      if (a.t > 1.0) { a.phase = 'hold'; a.t = 0; }
    } else if (a.phase === 'hold') {
      if (a.practice) {
        const u = clamp(a.t / 0.4, 0, 1);
        g.setSwing(g.theta * (1 - u));
        if (u >= 1) {
          this.strokeAnim = null;
          S.release(this.swing);
          this.cam.mode = 'address';
          this._toast('PRACTICE', `${Math.round(a.power * 100)}% power${Math.abs(a.accuracy) > 0.05 ? (a.accuracy > 0 ? ' · pushed right' : ' · pulled left') : ' · on line'} · ball untouched`);
          this._syncHud(true);
        }
      } else if (a.t > 0.2 && !this.sim?.moving) {
        g.setSwing(g.theta * 0.92);
      }
    }
  }

  /** The animated club reaches the ball: count the stroke once and launch. */
  _impact(a) {
    if (a.impacted) return;
    a.impacted = true;
    const r = M.impact(this.match, a.spec.shotId);
    // The stroke is counted exactly once by the match. If that impact already
    // arrived by another path, still launch the ball once so the shot cannot hang.
    const already = !r.ok && r.reason === 'duplicate' && this.match.pending?.shotId === a.spec.shotId && !this.sim;
    if (!r.ok && !already) return;
    const b = this.balls[a.player];
    const club = clubById(a.spec.club);
    this.sim = createBall(b.p);
    this.sim.shotId = a.spec.shotId;
    this.sim.player = a.player;
    strike(this.sim, launchVelocity(club, a.spec.aim, a.spec.power, a.spec.accuracy));
    this.outcome = null;
    this.audio.contact(a.spec.power, club.id);
    this.socket?.emit('feedback', { type: 'hit', target: a.player });
    this.shotStartedAt = this.time;
    this.followSince = this.time;
    this.cam.heading.set(Math.sin(a.spec.aim), -Math.cos(a.spec.aim));
    this.after(club.id === 'putter' ? 0.15 : 0.32, () => { if (this.sim) this.cam.mode = 'follow'; }, 'follow');
    if (Math.abs(a.spec.accuracy) > 0.05) this.mishit = { side: a.spec.accuracy > 0 ? 'right' : 'left', amount: Math.abs(a.spec.accuracy), t: 2.2 };
    this._syncHud(true);
  }

  _updateBall(dt) {
    const sim = this.sim;
    const { outcome, alpha } = advance(this.world, sim, dt);
    // Sound follows real contact events only.
    for (const ev of sim.events.splice(0)) {
      if (ev.type === 'impact') this.audio.impact(SURFACES[ev.surface]?.sound || 'soft', ev.strength);
    }
    const speed = Math.hypot(sim.v[0], sim.v[1], sim.v[2]);
    this.audio.roll(sim.grounded ? speed : 0, SURFACES[sim.surface]?.sound);
    const b = this.balls[sim.player];
    b.p = [
      sim.prev[0] + (sim.p[0] - sim.prev[0]) * alpha,
      sim.prev[1] + (sim.p[1] - sim.prev[1]) * alpha,
      sim.prev[2] + (sim.p[2] - sim.prev[2]) * alpha,
    ];
    b.spin = (b.spin || 0) + speed * dt * 8;
    if (outcome) this._onOutcome(outcome);
  }

  _onOutcome(o) {
    const sim = this.sim;
    if (!sim || this.outcome) return;
    this.outcome = o;
    this.audio.stopRoll();
    const player = sim.player;
    const b = this.balls[player];
    const g = this.golfers[player];
    const shotId = sim.shotId;
    this.sim = null;
    b.p = [...o.at];
    let beat = 1.0;
    if (o.type === 'holed') {
      b.holed = true;
      const dropTo = this.hole.goal.type === 'cup' ? this.hole.goal.y - 0.1 : b.p[1];
      b.drop = { from: [...b.p], to: [this.hole.goal.type === 'cup' ? this.hole.goal.x : b.p[0], dropTo, this.hole.goal.type === 'cup' ? this.hole.goal.z : b.p[2]], t: 0 };
      this.audio.cup();
      beat = 1.8;
    } else if (o.type === 'rest') {
      b.lie = o.surface || this._surfaceUnder(b.p);
    } else if (o.type === 'hazard' || o.type === 'oob' || o.type === 'fault') {
      beat = 1.5;
    }
    const res = M.resolveShot(this.match, shotId, o);
    if (!res.ok) return;
    const cell = this.match.scores[player][this.match.holeIndex];
    const pal = PLAYERS[player];
    if (o.type === 'holed') {
      const total = M.holeTotal(cell);
      const name = scoreName(total, this.hole.par);
      const good = total <= this.hole.par;
      g.setMood(good ? 'cheer' : 'idle');
      this.audio.celebrate(total === 1 || total <= this.hole.par - 1);
      this._toast(`${pal.label} ${name}`, `${total} on a par ${this.hole.par}${res.holeComplete ? '' : ` · ${PLAYERS[1 - player].label} keeps playing`}`);
      this.cam.mode = 'result';
    } else if (o.type === 'hazard' || o.type === 'oob') {
      g.setMood('oops');
      this.audio.penalty();
      this._toast(`PENALTY +1 · ${o.type === 'oob' ? 'OUT OF BOUNDS' : (o.label || 'HAZARD').toUpperCase()}`, 'Back to the last safe lie');
      this.after(0.9, () => { b.p = [...b.safe]; b.lie = this._surfaceUnder(b.p); }, `restore:${shotId}`);
    } else if (o.type === 'fault') {
      this._toast('BALL STUCK', 'Not your fault — replay from the same spot, no stroke counted');
      this.after(0.6, () => { b.p = [...b.safe]; b.lie = this._surfaceUnder(b.p); }, `restore:${shotId}`);
    } else {
      const d = Math.hypot(this.hole.goalPoint.x - b.p[0], this.hole.goalPoint.z - b.p[2]);
      if (d < 1.2) g.setMood('cheer'); else if (b.p[1] < this.hole.goalPoint.y - 0.1 && d < 6) g.setMood('oops');
      this.cam.mode = 'watch';
    }
    this.after(beat, () => this._afterShot(res), `after:${shotId}`);
    this._syncHud(true);
  }

  _afterShot(res) {
    this.strokeAnim = null;
    S.release(this.swing);
    for (const g of this.golfers) if (g.mood !== 'wait') g.setMood('idle');
    if (res.holeComplete) { this._holeComplete(); return; }
    this._startTurn(res.next);
  }

  _holeComplete() {
    const r = M.completeHole(this.match, this.hole.index);
    if (!r.ok) return;
    const h = this.hole;
    const lines = r.totals.map((t, i) => `${PLAYERS[i].label} ${t} · ${scoreName(t, h.par)}`);
    this._banner(`HOLE ${h.number} COMPLETE`, h.name, lines.join('   ·   '));
    this.cam.mode = 'result';
    this._syncHud(true);
    if (r.scene === 'elevator') {
      this.after(2.4, () => { this._hideBanner(); this._startElevator(); }, `scene:${h.index}`);
    } else {
      this.after(2.6, () => { this._hideBanner(); this._advance(); }, `advance:${h.index}`);
    }
  }

  _advance() {
    const from = this.match.holeIndex;
    const r = M.advanceHole(this.match, from);
    if (!r.ok) return;
    if (r.matchOver) { this._matchOver(r.result); return; }
    // The elevator already brought hole 5 into view.
    if (this.hole.index === r.holeIndex) { const b = M.beginHole(this.match, r.holeIndex); if (b.ok) this._startTurn(b.active, true); return; }
    this._transitionTo(r.holeIndex);
  }

  _startElevator() {
    const s = M.startScene(this.match, this.hole.index);
    if (!s.ok) return;
    this.scene_ = new ElevatorScene(this);
    this.scene_.start(() => {
      // Natural end and Skip both land here once (the scene guards itself too).
      const how = this.scene_?.skipped ? 'skipped' : 'played';
      const e = M.endScene(this.match, 3, how);
      this.scene_?.dispose();
      this.scene_ = null;
      if (e.ok) this._advance();
    });
  }

  _matchOver(result) {
    this.cam.mode = 'result';
    this.golfers.forEach((g, i) => {
      const won = result.winner === i || result.draw;
      g.setMood(won ? 'cheer' : 'oops');
      g.setLabel(g.palette.label, result.draw ? 'DRAW' : (result.winner === i ? 'WINNER' : 'GOOD GAME'), result.winner === i ? 'done' : 'normal');
    });
    this.audio.celebrate(true);
    this._toggleCard(true);
    if (!this.reported) {
      this.reported = true;
      this.onEnd?.({
        players: result.totals.map((t, i) => ({ label: PLAYERS[i].label, name: PLAYERS[i].name, strokes: t.strokes, relative: t.relative })),
        par: result.par, winner: result.winner, draw: result.draw, holes: HOLE_COUNT,
        duration: Math.round((performance.now() - (this.startedAt || performance.now())) / 1000),
      });
    }
  }

  /* ── frame ─────────────────────────────────────────────────────────────── */

  _loop(now) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this._loop);
    const dt = Math.min(0.05, Math.max(0.0005, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.frameDt = dt;
    if (!this.paused) this._update(dt * (this.timeScale || 1));
    this.renderer.render(this.scene, this.camera);
  }

  _update(dt) {
    this.time += dt;
    this._runTasks();
    const m = this.match;

    if (this.introCam) this._updateIntro(dt);
    if (this.scene_?.active) this.scene_.update(dt);

    if (m && m.phase === 'aim' && !this.strokeAnim) this._updateAim(dt);
    if (this.strokeAnim) this._updateStroke(dt);
    if (this.sim?.moving) this._updateBall(dt);

    for (const g of this.golfers) g.update(dt, this.time);
    if (this.art) animateArt(this.art.animated, dt, this.time);
    if (this.oldArt) animateArt(this.oldArt.animated, dt, this.time);
    this._animateDoors(dt);
    this._syncBalls(dt);
    this._updateCamera(dt);
    if ((this.frameCount = (this.frameCount || 0) + 1) % 3 === 0) this._fadeOccluders();
    if (this.cancelFlash) { this.cancelFlash.t -= dt; if (this.cancelFlash.t <= 0) { this.cancelFlash = null; this._syncHud(true); } }
    if (this.mishit) { this.mishit.t -= dt; if (this.mishit.t <= 0) { this.mishit = null; this._syncHud(true); } }
    if (this.time - (this.lastHud || 0) > 0.1) { this.lastHud = this.time; this._syncHud(); }
  }

  _updateAim(dt) {
    const p = this.match.activePlayer;
    const g = this.golfers[p];
    const b = this.balls[p];
    if (!S.swingActive(this.swing) && !this.turnLock) {
      const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 0.25 : 1;
      let d = 0;
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) d -= 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) d += 1;
      if (performance.now() - this.phoneAt[p] < 450) d += clamp(this.phoneTilt[p], -1, 1) * 1.2;
      if (d) {
        this.aims[p] = relativeBearing(this.aims[p] + d * 0.9 * fine * dt, 0);
        if (!this.manualClub[p] && Math.abs(d) > 0) { /* keep the suggested club while aiming */ }
      }
    }
    // The golfer re-addresses as the aim turns (unless mid-hop).
    if (!g.hopping) g.placeAt(g.addressPose({ x: b.p[0], y: b.p[1], z: b.p[2] }, this.aims[p]));
    // The pose tracks the backswing exactly.
    if (S.swingActive(this.swing)) {
      if (this.swing.source === 'space') S.spaceTick(this.swing, performance.now());
      const bs = this.swing.backswing;
      const tmax = THETA_MAX[this.clubs[p]];
      g.setSwing(-Math.min(1.12, bs) * tmax);
    } else {
      g.setSwing(Math.sin(this.time * 2.2) * 0.04);
    }
    this._updatePreview();
  }

  _updatePreview() {
    const m = this.match;
    const p = m.activePlayer;
    const b = this.balls[p];
    const club = clubById(this.clubs[p]);
    const live = S.swingActive(this.swing);
    const power = live ? clamp(this.swing.backswing, 0.02, 1.1) : 1;
    const key = `${b.p.map((v) => v.toFixed(2)).join(',')}|${this.aims[p].toFixed(3)}|${club.id}|${power.toFixed(2)}`;
    if (key === this.preview.key) return;
    if (this.time - this.preview.at < 0.05 && live) return;
    this.preview.key = key;
    this.preview.at = this.time;
    const putter = club.id === 'putter';
    const r = simulate(this.world, b.p, launchVelocity(club, this.aims[p], power, 0), { record: true, every: putter ? 3 : 2, until: putter ? null : 'land', maxTime: putter ? 8 : 6 });
    let pts = r.path || [];
    if (putter && pts.length) pts = pts.slice(0, Math.max(2, Math.ceil(pts.length * 0.5)));
    const arr = this.previewLine.geometry.attributes.position.array;
    const n = Math.min(400, pts.length);
    for (let i = 0; i < n; i += 1) { arr[i * 3] = pts[i][0]; arr[i * 3 + 1] = pts[i][1]; arr[i * 3 + 2] = pts[i][2]; }
    this.previewLine.geometry.attributes.position.needsUpdate = true;
    this.previewLine.geometry.setDrawRange(0, n);
    this.previewLine.computeLineDistances();
    this.previewLine.geometry.computeBoundingSphere();
    const land = putter ? (pts[pts.length - 1] || b.p) : (r.firstLand?.at || pts[pts.length - 1] || b.p);
    this.preview.land = land;
    this.preview.carry = Math.hypot(land[0] - b.p[0], land[2] - b.p[2]);
    this.preview.ceiling = r.ceilingHit;
    this.preview.rise = land[1] - b.p[1];
    this.preview.draft = this.hole.drafts.length > 0 && !putter;
    this.preview.power = power;
    this.landRing.position.set(land[0], land[1] - PHYS.ballRadius + 0.012, land[2]);
    this.landRing.material.color.setHex(r.ceilingHit ? 0xff5a4a : (putter ? 0x9ad1ff : 0xffffff));
    this.previewLine.material.color.setHex(r.ceilingHit ? 0xff8a7a : 0xffffff);
  }

  _syncBalls(dt) {
    const m = this.match;
    this.balls?.forEach((b, i) => {
      const mesh = this.ballMeshes[i];
      if (b.drop) {
        b.drop.t += dt;
        const u = clamp(b.drop.t / 0.4, 0, 1);
        b.p = [b.drop.from[0] + (b.drop.to[0] - b.drop.from[0]) * u, b.drop.from[1] + (b.drop.to[1] - b.drop.from[1]) * u * u, b.drop.from[2] + (b.drop.to[2] - b.drop.from[2]) * u];
        if (u >= 1) { b.drop = null; b.visible = false; }
      }
      const show = Boolean(m) && b.visible && !(b.holed && !b.drop);
      mesh.grp.visible = show;
      mesh.ring.visible = show && !this.sim?.moving;
      mesh.shadow.visible = show;
      if (!show) return;
      mesh.grp.position.set(b.p[0], b.p[1], b.p[2]);
      mesh.ball.rotation.x = -(b.spin || 0);
      const gy = this.sim?.player === i && this.sim.moving ? groundHeight(this.world, b.p[0], b.p[2], b.p[1]) : b.p[1] - PHYS.ballRadius;
      const hgt = Number.isFinite(gy) ? b.p[1] - PHYS.ballRadius - gy : 0;
      mesh.shadow.position.set(b.p[0], (Number.isFinite(gy) ? gy : 0) + 0.006, b.p[2]);
      mesh.shadow.scale.setScalar(1 + hgt * 0.25);
      mesh.shadow.material.opacity = clamp(0.38 - hgt * 0.06, 0.08, 0.38);
      mesh.ring.position.set(b.p[0], b.p[1] - PHYS.ballRadius + 0.008, b.p[2]);
    });
    // Chevron and aim preview only for the ball that is up, while aiming.
    const aiming = m && m.phase === 'aim' && !this.strokeAnim && !this.introCam;
    const p = m?.activePlayer ?? 0;
    const b = this.balls?.[p];
    this.chevron.visible = Boolean(aiming && b);
    if (aiming && b) {
      const dist = this.camera.position.distanceTo(this.tmpV.set(b.p[0], b.p[1], b.p[2]));
      const s = clamp(dist * 0.12, 0.6, 6);
      this.chevron.scale.setScalar(s);
      this.chevron.position.set(b.p[0], b.p[1] + 0.14 * s + Math.sin(this.time * 4) * 0.02 * s, b.p[2]);
      this.chevron.quaternion.copy(this.camera.quaternion);
      this.chevron.material.color.setHex(PLAYERS[p].color);
    }
    this.previewLine.visible = Boolean(aiming);
    this.landRing.visible = Boolean(aiming && this.preview.land);
  }

  _animateDoors(dt) {
    if (!this.art) return;
    for (const d of Object.values(this.art.doors)) {
      if (Math.abs(d.open - d.target) > 0.001) { d.open += Math.sign(d.target - d.open) * Math.min(Math.abs(d.target - d.open), dt / 1.4); d.apply(); }
    }
  }

  /* ── camera ────────────────────────────────────────────────────────────── */

  _updateCamera(dt) {
    const c = this.cam;
    const m = this.match;
    const reduced = this.settings.reducedMotion;
    let rate = reduced ? 9 : 3.2;
    if (c.mode === 'orbit') {
      const h = this.hole;
      const ctr = new THREE.Vector3((h.bounds[0] + h.bounds[2]) / 2, 0, (h.bounds[1] + h.bounds[3]) / 2);
      const a = this.time * (reduced ? 0 : 0.06);
      c.tPos.set(ctr.x + Math.sin(a) * 22, 40, ctr.z + Math.cos(a) * 22);
      c.tLook.copy(ctr);
      rate = 1.2;
    } else if (c.mode === 'intro' || c.mode === 'scene') {
      this._applyCamera(dt, 0);
      return;
    } else if (c.mode === 'script' && c.script) {
      const s = c.script;
      s.t += dt;
      const u = ease(clamp(s.t / s.dur, 0, 1));
      c.pos.lerpVectors(s.from.pos, s.to.pos, u);
      c.pos.y += Math.sin(u * Math.PI) * (reduced ? 0 : 10);
      c.look.lerpVectors(s.from.look, s.to.look, u);
      this._applyCamera(dt, 0);
      if (s.t >= s.dur) { c.script = null; c.mode = 'free'; s.done?.(); }
      return;
    } else if (m && (c.mode === 'address' || c.mode === 'swing')) {
      const p = m.activePlayer;
      const b = this.balls[p];
      const aim = this.aims[p];
      const fx = Math.sin(aim), fz = -Math.cos(aim);
      const rx = Math.cos(aim), rz = Math.sin(aim);
      const putt = this.clubs[p] === 'putter';
      const back = putt ? 1.9 : 2.8, side = putt ? 0.2 : 0.3, up = putt ? 0.85 : 1.3;
      const push = c.mode === 'swing' ? 0.85 : 1;
      c.tPos.set(b.p[0] - fx * back * push + rx * side, b.p[1] + up * push, b.p[2] - fz * back * push + rz * side);
      const ahead = putt ? 2.6 : 4.0;
      c.tLook.set(b.p[0] + fx * ahead, b.p[1] - 0.15, b.p[2] + fz * ahead);
      rate = reduced ? 12 : 4;
    } else if (m && c.mode === 'overview') {
      const p = m.activePlayer;
      const b = this.balls[p];
      const gp = this.hole.goalPoint;
      const mx = (b.p[0] + gp.x) / 2, mz = (b.p[2] + gp.z) / 2;
      const d = Math.hypot(gp.x - b.p[0], gp.z - b.p[2]);
      const fx = Math.sin(this.aims[p]), fz = -Math.cos(this.aims[p]);
      c.tPos.set(mx - fx * d * 0.35, d * 0.85 + 4, mz - fz * d * 0.35);
      c.tLook.set(mx, 0, mz);
      rate = reduced ? 10 : 2.6;
    } else if (c.mode === 'follow' && this.sim) {
      const s = this.sim;
      const hs = Math.hypot(s.v[0], s.v[2]);
      // A rebound back toward the lens: hold the camera and watch, never spin round with a bounce.
      if (hs > 1 && (s.v[0] * c.heading.x + s.v[2] * c.heading.y) / hs < 0.25) { c.mode = 'watch'; c.tPos.copy(c.pos); }
      else if (hs > 1.5) {
        const k = damp(reduced ? 1.2 : 2.2, dt);
        c.heading.x += (s.v[0] / hs - c.heading.x) * k;
        c.heading.y += (s.v[2] / hs - c.heading.y) * k;
        c.heading.normalize();
      }
      const bp = this.balls[s.player].p;
      const gy = groundHeight(this.world, bp[0], bp[2], bp[1]);
      const height = Number.isFinite(gy) ? bp[1] - gy : 0;
      c.tPos.set(bp[0] - c.heading.x * 3.0, bp[1] + 1.2 + Math.min(2.5, height * 0.45), bp[2] - c.heading.y * 3.0);
      c.tLook.set(bp[0] + c.heading.x * 1.2, bp[1], bp[2] + c.heading.y * 1.2);
      rate = reduced ? 6 : 3.4;
      // Once it is rolling slowly on the ground, hold the camera and just watch.
      if (s.grounded && hs < 2.2 && this.time - this.shotStartedAt > 0.8) c.mode = 'watch';
    } else if (c.mode === 'watch') {
      const b = this.sim ? this.balls[this.sim.player] : this.balls[m?.lastResolved?.player ?? 0];
      if (b) c.tLook.set(b.p[0], b.p[1], b.p[2]);
      rate = reduced ? 6 : 2.2;
      // Position holds; only the look follows.
      c.tPos.copy(c.pos);
    } else if (c.mode === 'result') {
      const gp = this.hole.goalPoint;
      const a = this.time * (reduced ? 0 : 0.25);
      c.tPos.set(gp.x + Math.sin(a) * 3.2, gp.y + 1.9, gp.z + Math.cos(a) * 3.2);
      c.tLook.set(gp.x, gp.y + 0.3, gp.z);
      rate = reduced ? 6 : 1.6;
    }
    c.pos.lerp(c.tPos, damp(rate, dt));
    c.look.lerp(c.tLook, damp(rate * 1.2, dt));
    this._applyCamera(dt, 0);
  }

  _applyCamera(dt) {
    const c = this.cam;
    this.camera.position.copy(c.pos);
    if (c.shake > 0 && !this.settings.reducedMotion) {
      c.shake = Math.max(0, c.shake - dt);
      this.camera.position.x += (Math.random() - 0.5) * c.shake * 0.12;
      this.camera.position.y += (Math.random() - 0.5) * c.shake * 0.12;
    }
    this.camera.lookAt(c.look);
  }

  /** Fade decorative geometry between the camera and the action (collision unchanged). */
  _fadeOccluders() {
    if (!this.art) return;
    const m = this.match;
    let focus = null;
    if (this.sim) focus = this.balls[this.sim.player].p;
    else if (m && this.balls) focus = this.balls[m.activePlayer].p;
    if (this.scene_?.active) focus = this.scene_.focus?.() || focus;
    const fadeables = this.art.fadeables;
    const hits = new Set();
    if (focus) {
      const target = this.tmpV.set(focus[0], focus[1] + 0.2, focus[2]);
      const from = this.camera.position;
      const dir = target.clone().sub(from);
      const dist = dir.length();
      this.raycaster.set(from, dir.normalize());
      this.raycaster.far = dist - 0.25;
      for (const h of this.raycaster.intersectObjects(fadeables, false)) hits.add(h.object);
      // Also fade anything right in front of the lens.
      this.raycaster.far = 1.2;
      for (const h of this.raycaster.intersectObjects(fadeables, false)) hits.add(h.object);
    }
    for (const f of fadeables) {
      const want = hits.has(f) ? 0.16 : 1;
      const mat = f.material;
      mat.opacity += (want - mat.opacity) * 0.35;
      mat.depthWrite = mat.opacity > 0.9;
    }
  }

  /* ── HUD ───────────────────────────────────────────────────────────────── */

  _toast(title, sub = '') {
    const el = this.el['golf-toast'];
    if (!el) return;
    el.innerHTML = `<b>${esc(title)}</b><span>${esc(sub)}</span>`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  _banner(kicker, title, sub) {
    const el = this.el['golf-banner'];
    if (!el) return;
    el.innerHTML = `<p class="gb-kicker">${esc(kicker)}</p><h2>${esc(title)}</h2><p class="gb-sub">${esc(sub)}</p>`;
    el.hidden = false;
  }

  _hideBanner() { if (this.el['golf-banner']) this.el['golf-banner'].hidden = true; }

  caption(who, line, playerIndex = null) {
    const el = this.el['golf-caption'];
    if (!el) return;
    if (!line) { el.hidden = true; return; }
    el.hidden = false;
    el.dataset.player = playerIndex === null ? '' : String(playerIndex + 1);
    if (this.el['golf-caption-who']) this.el['golf-caption-who'].textContent = who;
    if (this.el['golf-caption-line']) this.el['golf-caption-line'].textContent = line;
  }

  _set(id, html) {
    if (this.hudCache[id] === html) return;
    this.hudCache[id] = html;
    const el = this.el[id];
    if (el) el.innerHTML = html;
  }

  _syncHud(force = false) {
    if (force) this.hudCache = {};
    const m = this.match;
    const h = this.hole;
    if (!m || !h || !this.el['golf-hud']) return;
    const p = m.activePlayer;
    const b = this.balls[p];
    this._set('gh-num', String(h.number));
    this._set('gh-floor', String(h.floor));
    this._set('gh-name', esc(h.name));
    this._set('gh-par', `PAR ${h.par}`);
    const dist = Math.hypot(h.goalPoint.x - b.p[0], h.goalPoint.z - b.p[2]);
    this._set('gh-dist', `${formatDistance(dist)} to the ${h.goal.type === 'cup' ? 'cup' : (h.goal.label || 'target').toLowerCase()}`);

    // Players: running totals, this hole, state.
    const cards = PLAYERS.map((pal, i) => {
      const cell = m.scores[i][m.holeIndex];
      const tot = M.playerTotals(m, i);
      const live = M.holeTotal(cell);
      let state = 'waiting';
      if (cell.done) state = 'finished';
      else if (i === p) state = this.sim?.player === i ? 'ball moving' : (S.swingActive(this.swing) || this.strokeAnim ? 'swinging' : 'thinking');
      const runTot = tot.strokes + (cell.done ? 0 : live);
      return `<div class="gh-pcard${i === p && m.phase !== 'matchOver' ? ' up' : ''}${cell.done ? ' done' : ''}" data-p="${i + 1}">
        <span class="gh-ptag" aria-hidden="true">${pal.label}</span>
        <div class="gh-pname"><b>${esc(pal.name)}</b><small>${pal.accessory === 'tie' ? 'necktie · ruled' : 'visor · graph'}</small></div>
        <div class="gh-pnums"><span><b>${live}</b><small>this hole</small></span><span><b>${runTot}</b><small>total ${M.formatRelative(tot.relative)}</small></span></div>
        <p class="gh-pstate">${state}</p></div>`;
    }).join('');
    this._set('gh-players', cards);

    // Clubs.
    const sug = this._suggestCache?.key === `${p}|${b.p.join(',')}|${this.aims[p].toFixed(2)}` ? this._suggestCache.id : null;
    const suggested = sug || this._suggest(b, this.aims[p]);
    this._suggestCache = { key: `${p}|${b.p.join(',')}|${this.aims[p].toFixed(2)}`, id: suggested };
    const clubs = GOLF_CLUBS.map((c) => `<button type="button" data-club="${c.id}" class="${c.id === this.clubs[p] ? 'on' : ''}" aria-pressed="${c.id === this.clubs[p]}"><kbd>${c.key}</kbd>${c.name}${c.id === suggested ? '<i>suggested</i>' : ''}</button>`).join('');
    this._set('gh-clubs', clubs);
    this._set('gh-lie', `Lie: <b>${esc(SURFACES[b.lie]?.label || 'Carpet')}</b>`);
    this._set('gh-suggest', esc(clubById(this.clubs[p]).blurb));

    // Power meter.
    const live = S.swingActive(this.swing) || this.swing.phase === 'committed';
    const power = this.swing.phase === 'committed' && this.swing.spec ? this.swing.spec.power : (live ? this.swing.backswing : (this.strokeAnim ? this.strokeAnim.power : 0));
    if (this.el['gh-fill']) {
      this.el['gh-fill'].style.height = `${clamp(power / 1.12, 0, 1) * 100}%`;
      this.el['gh-fill'].classList.toggle('over', power > 1);
    }
    this._set('gh-power', live || this.strokeAnim ? `${Math.round(power * 100)}%` : '—');
    const club = clubById(this.clubs[p]);
    const marks = this._rangeMarks(club).map((r) => `<span style="bottom:${(r.p / 1.12) * 100}%"><i></i>${Math.round(r.p * 100)}% · ${formatDistance(r.total)}</span>`).join('');
    this._set('gh-marks', marks);
    const pv = this.preview;
    let carry = '';
    if (pv.land && m.phase === 'aim') {
      const what = club.id === 'putter' ? 'Roll line' : 'Carry';
      carry = `${what} ≈ <b>${formatDistance(pv.carry)}</b> at ${Math.round((pv.power || 1) * 100)}%`;
      const notes = [];
      if (pv.draft) notes.push('includes the vent draft');
      if (Math.abs(pv.rise) > 0.15 && club.id !== 'putter') notes.push(pv.rise > 0 ? 'lands higher' : 'lands lower');
      notes.push('roll not shown');
      carry += `<small>${notes.join(' · ')}</small>`;
    }
    this._set('gh-carry', carry);
    this.el['gh-practice'] && (this.el['gh-practice'].hidden = !this.practice);
    if (this.el['gh-btn-practice']) { this.el['gh-btn-practice'].setAttribute('aria-pressed', String(this.practice)); this.el['gh-btn-practice'].classList.toggle('on', this.practice); }
    if (this.el['gh-btn-view']) this.el['gh-btn-view'].setAttribute('aria-pressed', String(Boolean(this.overview)));

    // Warnings and mishit feedback.
    let warn = '';
    if (pv.ceiling && m.phase === 'aim') warn = 'LOW CLEARANCE — this flight hits the furniture above. Try a lower club or a putt.';
    else if (this.overview) warn = 'OVERVIEW — press V to return to your shot view before swinging.';
    this._set('gh-warn', warn);
    if (this.el['gh-warn']) this.el['gh-warn'].hidden = !warn;
    let mis = '';
    if (this.cancelFlash) mis = `Swing cancelled (${esc(this.cancelFlash.reason)}) · no stroke`;
    else if (this.mishit) mis = `Mishit: ${this.mishit.side === 'right' ? 'pushed right ➜' : '⬅ pulled left'} · ${Math.round(this.mishit.amount * 100)}% off line`;
    this._set('gh-mishit', mis);
    if (this.el['gh-mishit']) this.el['gh-mishit'].hidden = !mis;

    // Contextual controls.
    let hint = '';
    if (this.introCam) hint = '<b>Click</b> / <b>Enter</b> skip the flyover';
    else if (m.phase === 'aim' && !this.strokeAnim) {
      hint = S.swingActive(this.swing)
        ? (this.swing.source === 'space' ? 'Release <b>Space</b> to swing · <b>Esc</b> cancels' : 'Pull <b>down</b> to wind up, push <b>up</b> through the ball · release or <b>Esc</b> cancels')
        : '<b>A/D</b> aim (Shift fine) · <b>hold mouse</b>, pull down, push up to swing · or hold <b>Space</b> · <b>1–4</b> club · <b>P</b> practice · <b>V</b> overview · <b>Tab</b> card';
    } else if (this.sim) hint = 'Ball in play…';
    else if (m.phase === 'cutscene') hint = '<b>Enter</b> / <b>S</b> skip scene';
    this._set('gh-hint', hint);
    const turnTxt = m.phase === 'matchOver' ? 'MATCH OVER' : `${PLAYERS[p].label} ${PLAYERS[p].name.toUpperCase()} ${this.practice ? '· PRACTICE' : '· UP'}`;
    this._set('gh-turn', esc(turnTxt));
    if (this.el['gh-turn']) this.el['gh-turn'].dataset.p = String(p + 1);
    if (this.el['golf-hud']) this.el['golf-hud'].dataset.phase = m.phase;
  }

  _rangeMarks(club) {
    this._ranges = this._ranges || {};
    if (this._ranges[club.id]) return this._ranges[club.id];
    const w = createWorld({ colliders: [{ type: 'box', c: [0, -0.5, -150], h: [80, 0.5, 300], surface: 'carpet' }] });
    const out = [0.25, 0.5, 0.75, 1].map((pw) => {
      const r = simulate(w, [0, PHYS.ballRadius, 0], launchVelocity(club, 0, pw, 0), { maxTime: 15 });
      return { p: pw, total: -r.outcome.at[2] };
    });
    this._ranges[club.id] = out;
    return out;
  }

  _renderCard() {
    const el = this.el['golf-card'];
    const m = this.match;
    if (!el || !m) return;
    const over = m.phase === 'matchOver';
    const res = M.matchResult(m);
    const head = COURSE.map((h, i) => `<th scope="col" class="${i === m.holeIndex && !over ? 'cur' : ''}"><b>${h.number}</b><small>${esc(h.name.split(' ')[0])}</small></th>`).join('');
    const pars = COURSE.map((h) => `<td>${h.par}</td>`).join('');
    const rows = PLAYERS.map((pal, pi) => {
      const cells = m.scores[pi].map((c, hi) => {
        if (c.done) {
          const t = M.holeTotal(c);
          const d = t - COURSE[hi].par;
          return `<td class="${d < 0 ? 'under' : d > 0 ? 'over' : 'par'}">${t}${c.penaltyStrokes ? `<sup title="penalty strokes">+${c.penaltyStrokes}p</sup>` : ''}</td>`;
        }
        if (hi === m.holeIndex && c.played && !over) return `<td class="live">${M.holeTotal(c) || '·'}</td>`;
        return '<td class="unplayed" aria-label="not played">–</td>';
      }).join('');
      const t = res.totals[pi];
      const win = over && res.winner === pi;
      return `<tr class="${win ? 'win' : ''}" data-p="${pi + 1}"><th scope="row"><span class="gh-ptag">${pal.label}</span> ${esc(pal.name)}</th>${cells}<td class="tot">${t.strokes}</td><td class="rel">${t.holesDone ? M.formatRelative(t.relative) : '–'}</td></tr>`;
    }).join('');
    let verdict = '';
    if (over) {
      verdict = res.draw
        ? `<p class="gc-verdict">A draw at ${res.totals[0].strokes} strokes each. Nobody gets the corner office.</p>`
        : `<p class="gc-verdict"><b>${PLAYERS[res.winner].label} ${esc(PLAYERS[res.winner].name)} wins</b> with ${res.totals[res.winner].strokes} (${M.formatRelative(res.totals[res.winner].relative)}) to ${res.totals[1 - res.winner].strokes}.</p>`;
    }
    el.innerHTML = `<div class="gc-clip" role="dialog" aria-modal="true" aria-labelledby="gc-title">
      <div class="gc-top"><h2 id="gc-title">${over ? 'Final scorecard' : 'Scorecard'}</h2><p>Stroke play · ${HOLE_COUNT} holes · par ${COURSE_PAR}</p></div>
      <div class="gc-scroll"><table class="gc-table"><thead><tr><th scope="col">Hole</th>${head}<th scope="col">Total</th><th scope="col">±</th></tr>
      <tr class="par"><th scope="row">Par</th>${pars}<td class="tot">${COURSE_PAR}</td><td></td></tr></thead><tbody>${rows}</tbody></table></div>
      ${verdict}
      <div class="gc-actions">${over ? '<button type="button" class="gc-btn primary" data-act="rematch">Rematch</button><button type="button" class="gc-btn" data-act="menu">Back to the menu</button>' : '<button type="button" class="gc-btn primary" data-act="close">Back to the course (Tab)</button>'}</div>
    </div>`;
    el.onclick = (e) => {
      const act = e.target.closest('button[data-act]')?.dataset.act;
      if (!act) return;
      e.stopPropagation();
      this.audio.ui();
      if (act === 'close') this._toggleCard(false);
      else if (act === 'rematch') this.restart();
      else if (act === 'menu') this.onExit?.();
    };
  }

  hud() { return null; }

  /* ── development-only observation hook (never shown in the normal UI) ─── */

  _devHook() {
    let dev = false;
    try { dev = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || new URLSearchParams(location.search).has('golfdev'); } catch { dev = false; }
    if (!dev) return;
    const game = this;
    window.__golf = {
      game,
      state() {
        const m = game.match;
        return m ? {
          matchId: m.matchId, phase: m.phase, hole: m.holeIndex, holeId: game.hole?.id, active: m.activePlayer, turn: m.turn,
          scores: m.scores.map((r) => r.map((c) => ({ ...c, total: M.holeTotal(c) }))),
          balls: game.balls.map((b) => ({ p: b.p.map((v) => +v.toFixed(3)), holed: b.holed, lie: b.lie })),
          moving: Boolean(game.sim), stroke: Boolean(game.strokeAnim), swing: game.swing.phase, practice: game.practice,
          scene: game.scene_ ? { active: game.scene_.active, t: game.scene_.t } : null, sceneState: [...m.sceneState],
          intro: Boolean(game.introCam), clubs: [...game.clubs], aims: game.aims.map((a) => +a.toFixed(3)),
          log: m.log.slice(-12), result: m.result,
        } : { phase: 'start' };
      },
      aimAt(x, z) { const b = game.balls[game.match.activePlayer]; game.aims[game.match.activePlayer] = bearingTo({ x: b.p[0], z: b.p[2] }, { x, z }); game.preview.key = ''; },
      setAim(a) { game.aims[game.match.activePlayer] = a; game.preview.key = ''; },
      setClub(id) { game._selectClub(id, true); },
      /** A synthetic swing through the same commit path as real input. */
      swing(power, accuracy = 0) {
        if (!game._canSwing()) return false;
        game.swing.phase = 'committed'; game.swing.backswing = power;
        game._swingStarted();
        game._commit({ power, accuracy, source: 'dev' });
        return true;
      },
      async plan() {
        const { planShot } = await import('/shared/golf-bot.js');
        const p = game.match.activePlayer;
        return planShot(game.world, game.hole, game.balls[p].p, { quick: true });
      },
      async autoShot(noise = 0) {
        const plan = await this.plan();
        const jitter = (k) => (Math.random() * 2 - 1) * k;
        game.aims[game.match.activePlayer] = plan.aim + jitter(noise * 0.25);
        game._selectClub(plan.club, true);
        return this.swing(Math.max(0.05, Math.min(1.1, plan.power * (1 + jitter(noise)))), 0) ? plan : null;
      },
      skipIntro() { game._skipIntro(); },
      skipScene() { game.scene_?.skip(); },
      fast(k = 1) { game.timeScale = k; },
    };
  }
}
