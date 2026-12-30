/**
 * Paper League Golf — the shared display.
 *
 * One TV or desktop browser is the authority: it runs the match rules, the
 * ball physics, scores and turns for 1–8 golfers. Phones join the Meeting
 * Room as controllers (motion or touch) through the server; the display
 * validates and sequences their inputs and broadcasts the acknowledged state.
 * A golfer may also play on this screen with the mouse/keyboard (local seat).
 *
 * Ownership:
 *   /shared/golf-match.js    turns, strokes, penalties, pickup cap, DNF, scenes
 *   /shared/golf-swing.js    the on-screen mouse/Space swing gesture
 *   /shared/golf-physics.js  the ball (fixed step, swept contacts, real cups, slopes)
 *   /shared/golf-course.js   holes as data, course lengths
 *   /shared/golf-perks.js    Office Perks (seeded)
 *   /shared/golf-lines.js    captions and callouts
 *   /shared/golf-protocol.js the room contract
 *   ./golf/*                 drawing, golfer rig, sound, scenes, screens, room client
 *   this file                wiring, camera, staging and the HUD
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { makeRenderer, fitCamera } from './party/arena.js';
import {
  GOLF_CLUBS, aimVector, clubById, bearingTo, relativeBearing, formatDistance, scoreName, suggestClub,
} from '/AhadHashmani/shared/desk-golf.js';
import * as Course from '/AhadHashmani/shared/golf-course.js';
import {
  PHYS, SURFACES, createWorld, createBall, strike, advance, simulate, launchVelocity, groundHeight, insideSolid, waitingGolferPose, setWaitingGolfers,
} from '/AhadHashmani/shared/golf-physics.js';
import * as M from '/AhadHashmani/shared/golf-match.js';
import * as S from '/AhadHashmani/shared/golf-swing.js';
import * as K from '/AhadHashmani/shared/golf-perks.js';
import { createLinePicker, SOLO_ELEVATOR } from '/AhadHashmani/shared/golf-lines.js';
import { SEAT_LOOKS, EMOTES, cleanName, cleanOptions, presetById, escapeHtml as esc, MAX_SEATS } from '/AhadHashmani/shared/golf-protocol.js';
import * as Art from './golf/art.js';
import { PaperGolfer } from './golf/golfer.js';
import { OfficeWorkers } from './golf/workers.js';
import { GolfAudio } from './golf/audio.js';
import { ElevatorScene } from './golf/elevator.js';
import { GolfRoomHost } from './golf/room.js';
import { PerkPickup, FineCutaway, BallFireTrail, simpleFire } from './golf/perk-fx.js';
import { renderMeeting, renderOrientation, renderReview, swatch, ORIENTATION_STEPS } from './golf/screens.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const ease = (t) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
const hexColor = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;

const GRAPHICS = {
  low: { pixelRatio: 0.8, shadowSize: 0 },
  balanced: { pixelRatio: 1, shadowSize: 1024 },
  high: { pixelRatio: 1.75, shadowSize: 2048 },
};

const THETA_MAX = { driver: 2.75, iron: 2.5, loft: 2.35, wedge: 2.2, putter: 0.7 };
const FOLLOW = { driver: 2.6, iron: 2.4, loft: 2.25, wedge: 2.1, putter: 0.55 };
const LIGHTS = {
  warm: { hemi: [0xfff1dc, 0x6e5c48, 1.35], sun: [0xffe9c8, 2.1], bg: 0xeadfcb },
  cool: { hemi: [0xeaf2ff, 0x55606c, 1.3], sun: [0xfff6e6, 2.0], bg: 0xdfe6ea },
  boardroom: { hemi: [0xffeedd, 0x4a3c3c, 1.2], sun: [0xfff0d8, 2.2], bg: 0xd8cfc3 },
  executive: { hemi: [0xfff1d6, 0x3c4a40, 1.25], sun: [0xffe2b0, 2.3], bg: 0xd9d2c0 },
  roof: { hemi: [0xdbeeff, 0x6d7a6a, 1.5], sun: [0xfff3da, 2.4], bg: 0xbcdcef },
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
  constructor({ canvas, socket, avatar, lockerPlayer, onEnd, onExit, room, hostToken }) {
    this.canvas = canvas;
    this.socket = socket;
    this.avatar = avatar;
    this.lockerPlayer = lockerPlayer;
    this.onEnd = onEnd;
    this.onExit = onExit;
    this.roomCode = room || null;
    this.dead = false;
    this.paused = false;
    this.time = 0;
    this.started = false;
    this.ready = false;
    this.tasks = [];
    this.keys = new Set();
    this.settings = this._loadSettings();
    this.options = this._loadOptions();
    this.localSeats = [];
    this.roster = { seats: [] };
    this.party = [];
    this.golfers = [];
    this.ballMeshes = [];
    this.balls = [];
    this.mutedSeats = new Set();
    this.view = 'meeting';
    this.reviewPage = 0;
    this.lines = createLinePicker(Date.now() & 0xffff);
    this.seenConnected = new Map();
    this.waiting = null;
    this.perks = K.createPerks({ enabled: false, players: 1 });

    this.renderer = makeRenderer(canvas);
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeadfcb);
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.02, 520);
    this.cam = { pos: new THREE.Vector3(0, 6, 12), look: new THREE.Vector3(0, 0, 0), tPos: new THREE.Vector3(0, 6, 12), tLook: new THREE.Vector3(), mode: 'orbit', heading: new THREE.Vector2(0, -1), shake: 0, script: null };
    this.kit = new Art.ArtKit();
    this.audio = new GolfAudio();
    this.raycaster = new THREE.Raycaster();
    this.tmpV = new THREE.Vector3();
    this.rollAxis = new THREE.Vector3();
    this.rollDelta = new THREE.Quaternion();

    this._buildLights();
    this._applyQuality();
    this._buildPreview();
    this._grabDom();
    this._bind();
    this.resize();

    this.room = new GolfRoomHost({
      hostToken,
      socket, room: this.roomCode,
      onRoster: (r) => this._onRoster(r),
      onInput: (msg) => this._onRemoteInput(msg),
      onRestore: (snap) => { this.resumeSnapshot = snap && !this.match && snap.party?.length >= 1 && snap.holeList?.length === cleanOptions(snap.options).length && snap.holeList.every((id, i) => id === i) ? snap : null; this._renderMeeting(); },
    });

    this.ready = true;
    this._loadHole(0);
    this._showMeeting();
    this.lastFrame = performance.now();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
    this._devHook();
  }

  /* ── settings ──────────────────────────────────────────────────────────── */

  _loadSettings() {
    const s = { quality: 'balanced', reducedMotion: false, captions: true, captionSize: 1 };
    try {
      const quality = localStorage.getItem('golf:quality');
      if (Object.hasOwn(GRAPHICS, quality)) s.quality = quality;
      s.reducedMotion = localStorage.getItem('golf:reducedMotion') === '1'
        || (localStorage.getItem('golf:reducedMotion') === null && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      s.captions = localStorage.getItem('golf:captions') !== '0';
      const cs = Number(localStorage.getItem('golf:captionSize'));
      if (cs >= 0.8 && cs <= 1.8) s.captionSize = cs;
    } catch { /* defaults */ }
    return s;
  }

  _saveSetting(k, v) {
    this.settings[k] = v;
    try { localStorage.setItem(`golf:${k}`, typeof v === 'boolean' ? (v ? '1' : '0') : String(v)); } catch { /* ignore */ }
    if (k === 'quality') this._applyQuality();
    if (k === 'captionSize') document.documentElement.style.setProperty('--golf-caption-scale', String(v));
  }

  _loadOptions() {
    try { return cleanOptions(JSON.parse(localStorage.getItem('golf:options') || '{}')); } catch { return cleanOptions({}); }
  }

  _saveOptions() {
    try { localStorage.setItem('golf:options', JSON.stringify(this.options)); } catch { /* ignore */ }
    if (this.room.available) this.room.open(this.options, { restore: false });
  }

  /* ── setup ─────────────────────────────────────────────────────────────── */

  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0xfff1dc, 0x6e5c48, 1.35);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffe9c8, 2.1);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    this.fill = new THREE.DirectionalLight(0xcfe0ff, 0.45);
    this.scene.add(this.fill, this.fill.target);
    const chev = new THREE.Shape();
    chev.moveTo(0, 0); chev.lineTo(0.11, 0.13); chev.lineTo(0.05, 0.13); chev.lineTo(0, 0.07); chev.lineTo(-0.05, 0.13); chev.lineTo(-0.11, 0.13);
    this.chevron = new THREE.Mesh(new THREE.ShapeGeometry(chev), new THREE.MeshBasicMaterial({ color: 0xff6a3d, side: THREE.DoubleSide, depthTest: false, transparent: true }));
    this.chevron.renderOrder = 30;
    this.scene.add(this.chevron);
  }

  /** Build one paper golfer and one ball per party member. */
  _buildParty(party) {
    for (const g of this.golfers) { this.scene.remove(g.root); g.dispose(); }
    for (const b of this.ballMeshes) {
      for (const o of [b.grp, b.ring, b.shadow]) { this.scene.remove(o); o.traverse((x) => { x.geometry?.dispose?.(); x.material?.dispose?.(); }); }
    }
    this.party = party;
    this.golfers = party.map((p, i) => {
      const look = SEAT_LOOKS[p.look % SEAT_LOOKS.length];
      const pal = { color: look.color, accent: look.accent, pattern: look.pattern, label: `P${p.slot + 1}`, name: p.name };
      const g = new PaperGolfer({ player: this.lockerPlayer?.(p.slot, p.member), kit: this.kit, palette: pal, seed: 5 + i * 17, shape: presetById(p.preset).shape });
      this.scene.add(g.root);
      return g;
    });
    this.ballMeshes = party.map((p, i) => {
      const look = SEAT_LOOKS[p.look % SEAT_LOOKS.length];
      const grp = new THREE.Group();
      const ball = new THREE.Mesh(crumpledBall(PHYS.ballRadius, 31 + i * 101), new THREE.MeshStandardMaterial({ color: 0xfffdf6, roughness: 0.92, flatShading: true }));
      ball.castShadow = true;
      grp.add(ball);
      // A coloured paper band so balls are told apart by pattern and colour.
      const band = new THREE.Mesh(new THREE.TorusGeometry(PHYS.ballRadius * 0.98, PHYS.ballRadius * 0.16, 5, 18), new THREE.MeshStandardMaterial({ color: look.color, roughness: 0.8 }));
      band.rotation.x = (i % 4) * 0.5 + Math.PI / 2;
      ball.add(band);
      // A dark outline shell keeps a white ball readable on pale paper.
      const outline = new THREE.Mesh(new THREE.SphereGeometry(PHYS.ballRadius * 1.08, 12, 10), new THREE.MeshBasicMaterial({ color: 0x2a2b3d, side: THREE.BackSide }));
      ball.add(outline);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.155, 28), new THREE.MeshBasicMaterial({ color: look.color, transparent: true, opacity: 0.85, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.1, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2;
      this.scene.add(grp, ring, shadow);
      return { grp, ball, ring, shadow };
    });
  }

  _buildPreview() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 400), 3));
    geo.setDrawRange(0, 0);
    this.previewLine = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0.95, depthTest: false }));
    this.previewLine.renderOrder = 25;
    this.previewLine.frustumCulled = false;
    this.landRing = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide }));
    this.landRing.rotation.x = -Math.PI / 2;
    this.landRing.renderOrder = 26;
    this.scene.add(this.previewLine, this.landRing);
    this.preview = { key: '', at: 0, land: null, carry: 0, ceiling: false, draft: false, rise: 0 };
    this.gridGroup = new THREE.Group();
    this.scene.add(this.gridGroup);
  }

  _grabDom() {
    const ids = ['golf-hud', 'gh-num', 'gh-floor', 'gh-name', 'gh-par', 'gh-dist', 'gh-players', 'gh-clubs', 'gh-lie', 'gh-suggest',
      'gh-meter', 'gh-fill', 'gh-marks', 'gh-power', 'gh-carry', 'gh-practice', 'gh-hint', 'gh-warn', 'gh-mishit', 'gh-turn', 'gh-perk', 'gh-status', 'golf-timeout',
      'golf-caption', 'golf-caption-who', 'golf-caption-line', 'golf-banner', 'golf-toast', 'golf-skip', 'golf-card', 'golf-settings',
      'golf-meeting', 'golf-orientation', 'golf-stickers', 'golf-wait', 'golf-confirm',
      'gh-btn-card', 'gh-btn-view', 'gh-btn-settings', 'gh-btn-practice', 'gh-btn-grid', 'gh-btn-clock',
      'golf-vol', 'golf-music', 'golf-mute', 'golf-quality', 'golf-motion', 'golf-captions-toggle', 'golf-caption-size', 'golf-settings-close'];
    this.el = {};
    for (const id of ids) this.el[id] = $(id);
    this.hudCache = {};
    if (this.settings.captionSize) document.documentElement.style.setProperty('--golf-caption-scale', String(this.settings.captionSize));
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  _bind() {
    this.swing = S.createSwing();
    const c = this.canvas;
    c.onpointerdown = (e) => {
      if (this.dead || e.button !== 0 || !e.isPrimary) return;
      this.audio.unlock();
      this._startMusic();
      if (this._modalOpen() || (this.view !== 'match' && this.view !== 'orientation')) return;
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
      } else if (S.cancel(this.swing, reason)) this._cancelled(reason);
      try { c.releasePointerCapture(e.pointerId); } catch { /* fine */ }
    };
    c.onpointerup = end('released');
    c.onpointercancel = end('pointer cancelled');
    c.onlostpointercapture = () => { if (S.swingActive(this.swing) && this.swing.source === 'pointer') { S.cancel(this.swing, 'lost capture'); this._cancelled('lost capture'); } };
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
        if (this.el['golf-confirm'] && !this.el['golf-confirm'].hidden) { this._closeConfirm(); consume(); return; }
        if (this.el['golf-settings'] && !this.el['golf-settings'].hidden) { this._toggleSettings(false); consume(); return; }
        if (this.el['golf-card'] && !this.el['golf-card'].hidden && this.match?.phase !== 'matchOver') { this._toggleCard(false); consume(); return; }
        return;
      }
      if (this.view === 'meeting') return;
      if (code === 'KeyP' && this.started) consume();
      if (this._modalOpen() && code !== 'Tab') return;
      if (code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        if (this.introCam) { this._skipIntro(); return; }
        if (this.fine && !this.fine.done) { this.fine.close(); return; }
        if (!this._canSwing()) return;
        if (S.spaceDown(this.swing, e.timeStamp).ok) { this.audio.rustle(0.6); this._swingStarted(); }
        return;
      }
      if (code === 'Enter' || code === 'KeyS') {
        if (this.scene_?.active) { e.preventDefault(); this.scene_.skip(); return; }
        if (this.fine && !this.fine.done) { e.preventDefault(); this.fine.close(); return; }
        if (this.introCam) { e.preventDefault(); this._skipIntro(); return; }
      }
      if (code === 'Tab') { e.preventDefault(); if (this.match) this._toggleCard(); return; }
      if (code === 'KeyM') { this.audio.setMuted(!this.audio.muted); this._toast(this.audio.muted ? 'SOUND OFF' : 'SOUND ON', 'M toggles sound'); return; }
      this.keys.add(code);
      if (!this._canAim()) return;
      if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(code)) this._selectClub(GOLF_CLUBS[Number(code.slice(-1)) - 1].id, true);
      else if (code === 'KeyC') this._cycleClub(e.shiftKey ? -1 : 1);
      else if (code === 'KeyP') this._togglePractice();
      else if (code === 'KeyV') this._toggleOverview();
      else if (code === 'KeyG') this._toggleGrid();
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

    const btn = (id, fn) => { if (this.el[id]) this.el[id].onclick = (e) => { e.stopPropagation(); this.audio.unlock(); fn(); }; };
    btn('golf-skip', () => { if (this.scene_?.active) this.scene_.skip(); else if (this.fine && !this.fine.done) this.fine.close(); else if (this.introCam) this._skipIntro(); });
    btn('gh-btn-card', () => this._toggleCard());
    btn('gh-btn-view', () => this._toggleOverview());
    btn('gh-btn-grid', () => this._toggleGrid());
    btn('gh-btn-settings', () => this._toggleSettings());
    btn('gh-btn-practice', () => this._togglePractice());
    btn('gh-btn-clock', () => this._clockOut());
    btn('golf-settings-close', () => this._toggleSettings(false));
    if (this.el['gh-clubs']) this.el['gh-clubs'].onclick = (e) => {
      const b = e.target.closest('button[data-club]');
      if (b && this._canAim()) { this.audio.unlock(); this._selectClub(b.dataset.club, true); }
    };
    const range = (id, value, fn) => { const el = this.el[id]; if (!el) return; el.value = String(value); el.oninput = (e) => fn(Number(e.target.value)); };
    range('golf-vol', Math.round(this.audio.volume * 100), (v) => this.audio.setVolume(v / 100));
    range('golf-music', Math.round(this.audio.musicVolume * 100), (v) => this.audio.setMusicVolume(v / 100));
    range('golf-caption-size', Math.round(this.settings.captionSize * 100), (v) => this._saveSetting('captionSize', v / 100));
    if (this.el['golf-mute']) { this.el['golf-mute'].checked = this.audio.muted; this.el['golf-mute'].onchange = (e) => this.audio.setMuted(e.target.checked); }
    const quality = this.el['golf-quality'];
    if (quality) {
      quality.value = this.settings.quality;
      quality.onchange = (event) => this._saveSetting('quality', event.target.value);
    }
    if (this.el['golf-motion']) { this.el['golf-motion'].checked = this.settings.reducedMotion; this.el['golf-motion'].onchange = (e) => this._saveSetting('reducedMotion', e.target.checked); }
    if (this.el['golf-captions-toggle']) { this.el['golf-captions-toggle'].checked = this.settings.captions; this.el['golf-captions-toggle'].onchange = (e) => this._saveSetting('captions', e.target.checked); }
  }

  _modalOpen() {
    return Boolean((this.el['golf-card'] && !this.el['golf-card'].hidden && this.match?.phase !== 'matchOver')
      || (this.el['golf-settings'] && !this.el['golf-settings'].hidden)
      || (this.el['golf-confirm'] && !this.el['golf-confirm'].hidden)
      || (this.el['golf-timeout'] && !this.el['golf-timeout'].hidden));
  }

  _canAim() {
    return Boolean(this.match && this.match.phase === 'aim' && !this.strokeAnim && !this.turnLock && !S.swingActive(this.swing)
      && !this.introCam && !this.scene_?.active && !(this.fine && !this.fine.done) && !this.waiting);
  }

  _canSwing() {
    return this._canAim() && !this.overview && this.swing.phase !== 'committed';
  }

  _applyQuality() {
    const { pixelRatio, shadowSize } = GRAPHICS[this.settings.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatio));
    this.renderer.shadowMap.enabled = shadowSize > 0;
    this.sun.castShadow = shadowSize > 0;
    if (shadowSize && this.sun.shadow.mapSize.x !== shadowSize) {
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    }
    this.sun.shadow.needsUpdate = true;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.renderer.setSize(w, h, false);
    fitCamera(this.camera, w / h);
    this.w = w; this.h = h;
  }

  _startMusic() {
    if (this.audio.ready) { this.audio.ambience(true); this.audio.music(true); }
  }

  /* ── Meeting Room ──────────────────────────────────────────────────────── */

  _meetingSeats() {
    const phones = (this.roster.seats || []).map((s) => ({ ...s, slot: s.seat, local: false }));
    const used = new Set(phones.map((p) => p.slot));
    const locals = this.localSeats.map((l) => {
      let slot = 0;
      while (used.has(slot)) slot += 1;
      used.add(slot);
      return { ...l, slot, look: slot, local: true, connected: true, ready: true };
    }).filter((l) => l.slot < MAX_SEATS);
    return [...phones, ...locals].sort((a, b) => a.slot - b.slot);
  }

  _readySeats() {
    return this._meetingSeats().filter((s) => (s.local || (s.ready && s.connected && !s.benched)));
  }

  async _showMeeting() {
    this.view = 'meeting';
    this.started = false;
    this.cam.mode = 'orbit';
    for (const id of ['golf-hud', 'golf-card', 'golf-settings', 'golf-caption', 'golf-banner', 'golf-skip', 'golf-orientation', 'golf-wait', 'golf-timeout', 'golf-confirm']) if (this.el[id]) this.el[id].hidden = true;
    if (this.el['golf-meeting']) this.el['golf-meeting'].hidden = false;
    this._renderMeeting();
    if (this.room.available) {
      this.room.open(this.options);
      try { this.pairing = await this.room.pairing(); } catch { this.pairing = null; }
    }
    this._renderMeeting();
  }

  _renderMeeting() {
    const el = this.el['golf-meeting'];
    if (!el || this.view !== 'meeting') return;
    const seats = this._meetingSeats();
    const ready = this._readySeats();
    const active = document.activeElement;
    const focusAct = el.contains(active) ? (active?.dataset?.act ? `[data-act="${active.dataset.act}"]${active.dataset.length ? `[data-length="${active.dataset.length}"]` : active.dataset.seconds ? `[data-seconds="${active.dataset.seconds}"]` : ''}` : active?.id ? `#${active.id}` : null) : null;
    const typed = $('gm-local-name')?.value || '';
    renderMeeting(el, {
      room: this.roomCode, pairing: this.pairing, seats, options: this.options,
      canStart: ready.length > 0 || !seats.length, readyCount: ready.length,
      resume: this.resumeSnapshot ? { hole: (this.resumeSnapshot.match?.holeIndex ?? 0) + 1, length: this.resumeSnapshot.holeList?.length || this.resumeSnapshot.options?.length } : null,
    });
    if ($('gm-local-name')) $('gm-local-name').value = typed;
    if (focusAct) el.querySelector(focusAct)?.focus();
    el.onclick = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      this.audio.unlock();
      this._startMusic();
      this.audio.ui();
      const act = b.dataset.act;
      if (act === 'length') { this.options.length = Number(b.dataset.length); this._saveOptions(); this._renderMeeting(); }
      else if (act === 'timer') { this.options.timerSeconds = Number(b.dataset.seconds); this._saveOptions(); this._renderMeeting(); }
      else if (act === 'perks') { this.options.perks = !this.options.perks; this._saveOptions(); this._renderMeeting(); }
      else if (act === 'add-local') {
        const input = $('gm-local-name');
        const name = cleanName(input?.value || '') || `Guest ${this.localSeats.length + 1}`;
        if (this._meetingSeats().length >= MAX_SEATS) { this._toast('MEETING ROOM FULL', 'Eight golfers maximum'); return; }
        if (this._meetingSeats().some((s) => s.name.toLowerCase() === name.toLowerCase())) { this._toast('NAME TAKEN', 'Pick a different name for this golfer'); return; }
        this.localSeats.push({ seat: `local-${Date.now().toString(36)}${this.localSeats.length}`, name, preset: 'new-hire', input: 'local' });
        if (input) input.value = '';
        this._renderMeeting();
      } else if (act === 'remove-local') {
        this.localSeats = this.localSeats.filter((l) => String(l.seat) !== b.dataset.seat);
        this._renderMeeting();
      } else if (act === 'free-seat') { this.room.free(Number(b.dataset.seat)); }
      else if (act === 'start' || act === 'doodle') this.begin(act === 'doodle');
      else if (act === 'orientation') this._startOrientation();
      else if (act === 'resume') this._resume(this.resumeSnapshot);
      else if (act === 'clock-out') this._clockOut();
    };
    const input = $('gm-local-name');
    if (input) input.onkeydown = (e) => { if (e.key === 'Enter') el.querySelector('[data-act="add-local"]')?.click(); };
    this._broadcastLobby();
  }

  _onRoster(r) {
    this.roster = r || { seats: [] };
    // A seat that comes back resets its input sequence (a refreshed phone counts from zero again).
    for (const s of this.roster.seats) {
      const was = this.seenConnected.get(s.seat);
      if (s.connected && was === false) this.room.resetSeq(s.seat);
      this.seenConnected.set(s.seat, s.connected);
    }
    if (this.view === 'meeting') this._renderMeeting();
    if (this.match) this._checkConnections();
    this._broadcast(true);
  }

  _broadcastLobby() {
    if (this.view !== 'meeting') return;
    this.room.state({ phase: 'lobby', length: this.options.length, perksOn: this.options.perks, players: [], order: [], active: null, status: 'Waiting in the Meeting Room' });
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  _partyFromSeats(seats) {
    return seats.slice(0, MAX_SEATS).map((s) => ({ member: s.member, seat: s.local ? null : s.seat, localId: s.local ? s.seat : null, slot: s.slot, name: s.name, key: s.key || null, preset: s.preset || 'new-hire', look: s.look ?? s.slot, source: s.local ? 'local' : 'phone' }));
  }

  /** Start a round with everyone ready (phones) plus golfers on this screen. */
  begin(doodle = false) {
    const seats = this._readySeats();
    if (!seats.length && !this._meetingSeats().length) {
      seats.push({ local: true, seat: 'solo', slot: 0, name: cleanName($('gm-local-name')?.value || '') || 'Player 1' });
    }
    if (!seats.length) return;
    this.audio.unlock();
    this._startMusic();
    this.audio.ui();
    this.startedAt = performance.now();
    this._newMatch(this._partyFromSeats(seats), this.options, { doodle });
  }

  _newMatch(party, options, { orientation = false, doodle = false } = {}) {
    this.started = true;
    this.view = orientation ? 'orientation' : 'match';
    if (this.el['golf-meeting']) this.el['golf-meeting'].hidden = true;
    if (this.el['golf-hud']) this.el['golf-hud'].hidden = false;
    if (!orientation && this.el['golf-orientation']) this.el['golf-orientation'].hidden = true;
    this._toggleCard(false);
    this.matchOptions = cleanOptions(options);
    this.doodle = doodle;
    this.holeList = doodle ? [Course.DOODLE.id] : orientation ? [0] : Course.courseFor(this.matchOptions.length);
    const holes = doodle ? [Course.DOODLE] : this.holeList.map(i => Course.COURSE[i]);
    this.match = M.createMatch({ holes, players: party.length, timerSeconds: orientation ? 0 : this.matchOptions.timerSeconds });
    this.perks = K.createPerks({ seed: K.seedFrom(this.match.matchId), players: party.length, enabled: !orientation && !doodle && options.perks });
    this.reported = false;
    if (this.el['golf-timeout']) this.el['golf-timeout'].hidden = true;
    this.strokeAnim = null;
    this.sim = null;
    this.outcome = null;
    this.overview = false;
    this.grid = false;
    this.practice = false;
    this.turnLock = false;
    this.waiting = null;
    this.remotePose = null;
    this.sceneLoadedHole = null;
    this.hitStats = [];
    this.workerMemory = Object.create(null);
    this.events = party.map(() => ({ holeInOnes: 0, elevatorFinish: false, perks: [], mugContact: false, managerContact: false, bonked: false }));
    S.release(this.swing);
    this.keys.clear();
    this._clearTasks();
    this._buildParty(party);
    this._loadHole(this.holeList[0]);
    this._holeIntro();
    this._snapshot();
  }

  /** Follow-Up Meeting: same party, a clean match. */
  restart() {
    if (!this.party.length) return;
    this._clearTasks();
    this.scene_?.dispose(); this.scene_ = null;
    this._clearPerkFx();
    this.audio.stopAll();
    this._startMusic();
    this._toggleCard(false);
    // Phones that left since are dropped; everyone else plays again with their presets.
    const live = this.party.filter((p) => p.source === 'local' || (this.roster.seats || []).some((s) => s.seat === p.seat && s.connected));
    if (!live.length) {
      this.match = null;
      this._buildParty([]);
      this._loadHole(0);
      this._showMeeting();
      return;
    }
    const keep = live.map((p) => {
      const s = (this.roster.seats || []).find((x) => x.seat === p.seat);
      return s ? { ...p, preset: s.preset || p.preset, name: s.name || p.name } : p;
    });
    this.startedAt = performance.now();
    this._newMatch(keep, this.matchOptions || this.options, { doodle: this.doodle });
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (this.paused) this.onBlur();
    this.lastFrame = performance.now();
  }

  /** Clock Out: leave golf, confirming if a round is in progress. */
  _clockOut() {
    const running = this.match && this.match.phase !== 'matchOver' && this.view === 'match';
    if (!running) { this._exit(); return; }
    this._confirm('Clock Out?', 'The round in progress will end, and nobody gets credit for an unfinished round.', 'End round and leave', () => {
      this._reportResult(false);
      if (!this.doodle) this.room.snapshot(null);
      this._exit();
    });
  }

  _exit() {
    this.audio.stopAll();
    this.onExit?.();
  }

  _confirm(title, text, yes, fn) {
    const el = this.el['golf-confirm'];
    if (!el) { if (window.confirm(`${title}\n${text}`)) fn(); return; }
    el.innerHTML = `<div class="gs-sheet" role="alertdialog" aria-modal="true" aria-labelledby="gcf-t"><h2 id="gcf-t">${esc(title)}</h2><p>${esc(text)}</p>
      <div class="gc-actions"><button type="button" class="gc-btn" data-act="no">Keep playing</button><button type="button" class="gc-btn primary" data-act="yes">${esc(yes)}</button></div></div>`;
    el.hidden = false;
    this.onBlur();
    el.querySelector('[data-act="no"]').focus();
    el.onclick = (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (!a) return;
      this._closeConfirm();
      if (a === 'yes') fn();
    };
  }

  _closeConfirm() { if (this.el['golf-confirm']) this.el['golf-confirm'].hidden = true; }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.room.dispose();
    const c = this.canvas;
    if (c) { c.onpointerdown = c.onpointermove = c.onpointerup = c.onpointercancel = c.onlostpointercapture = c.oncontextmenu = null; }
    for (const id of ['golf-skip', 'gh-btn-card', 'gh-btn-view', 'gh-btn-grid', 'gh-btn-settings', 'gh-btn-practice', 'gh-btn-clock', 'golf-settings-close', 'gh-clubs', 'golf-meeting', 'golf-card', 'golf-wait', 'golf-timeout', 'golf-confirm', 'golf-orientation']) if (this.el[id]) this.el[id].onclick = null;
    for (const id of ['golf-hud', 'golf-meeting', 'golf-card', 'golf-caption', 'golf-banner', 'golf-skip', 'golf-orientation', 'golf-wait', 'golf-timeout', 'golf-confirm', 'golf-settings']) if (this.el[id]) this.el[id].hidden = true;
    clearTimeout(this.toastTimer);
    clearTimeout(this.captionTimer);
    this._clearTasks();
    this.scene_?.dispose();
    this._clearPerkFx();
    this.workers?.dispose();
    this.workers = null;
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
    const shared = new Set(this.kit.mats.values());
    art.group.traverse((o) => {
      if (o.isMesh || o.isLine || o.isLineSegments) {
        o.geometry?.dispose?.();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) if (m && (m.userData?.fadeClone || !shared.has(m))) m.dispose?.();
      }
    });
    for (const t of art.ownTextures || []) t.dispose();
  }

  /** Tee spots for the whole party: a short row square to the opening line. */
  _teeSpots(hole, n) {
    const w = this.world;
    const t = hole.teeCentre;
    const first = hole.route[1] || hole.goalPoint;
    const ang = Math.atan2(first.x - t.x, -(first.z - t.z));
    const rx = Math.cos(ang), rz = Math.sin(ang), fx = Math.sin(ang), fz = -Math.cos(ang);
    const offs = [[-0.7, 0], [0.7, 0], [-2.1, 0], [2.1, 0], [-1.4, -1.4], [1.4, -1.4], [0, -1.4], [-2.8, -1.4]];
    const base = groundHeight(w, t.x, t.z);
    const out = [];
    for (let i = 0; i < n; i += 1) {
      const [side, back] = n === 1 && hole.id === Course.DOODLE.id ? [0, 0] : offs[i];
      let x = t.x + rx * side + fx * back, z = t.z + rz * side + fz * back;
      let y = groundHeight(w, x, z, base + 1);
      if (!Number.isFinite(y) || insideSolid(w, [x, y + PHYS.ballRadius + 0.002, z]) || Math.abs(y - base) > 0.3) {
        const fb = hole.tees[i % hole.tees.length];
        x = fb.x; z = fb.z; y = groundHeight(w, x, z, base + 1);
      }
      out.push([x, y + PHYS.ballRadius, z]);
    }
    return out;
  }

  /** Load (and draw) a course hole. With keepOld, the previous hole stays for a transition. */
  _loadHole(courseIndex, { keepOld = false } = {}) {
    if (keepOld) { this._disposeArt(this.oldArt); this.oldArt = this.art; }
    else { this._disposeArt(this.art); this._disposeArt(this.oldArt); this.oldArt = null; }
    this._clearPerkFx();
    this.workers?.dispose();
    this.workers = null;
    for (const mesh of this.ballMeshes) mesh.ball.quaternion.identity();
    const hole = Course.buildHole(courseIndex);
    this.hole = hole;
    this.world = createWorld({ colliders: hole.colliders, hazards: hole.hazards, drafts: hole.drafts, goal: hole.goal, bounds: hole.bounds, killY: hole.killY, cups: hole.cups || [] });
    this.art = Art.buildHoleArt(this.kit, hole);
    this.scene.add(this.art.group);
    if (this.view === 'match') this.workers = new OfficeWorkers(this.scene, this.kit, this.world, hole, this.workerMemory);
    this._lightHole(hole);
    const n = Math.max(1, this.party.length);
    this.balls = this._teeSpots(hole, n).map((p) => ({ p: [...p], lie: 'carpet', safe: [...p], holed: false, drop: null, visible: true, radius: PHYS.ballRadius }));
    for (const b of this.balls) b.lie = this._surfaceUnder(b.p);
    this.aims = this.balls.map((b) => this._defaultAim(b));
    this.clubs = this.balls.map((b, i) => this._suggest(b, this.aims[i]));
    this.manualClub = this.balls.map(() => false);
    this.preview.key = '';
    this._clearGrid();
    this.golfers.forEach((g, i) => {
      g.setClub(this.clubs[i]);
      g.placeAt(this._waitSpot(i));
      g.setMood('idle');
      g.setSwing(0);
    });
    this._syncBalls(1);
  }

  /** The elevator scene swaps floors behind closed doors. */
  _loadNextFloorForScene() {
    const next = this.match ? this.holeList[this.match.holeIndex + 1] : undefined;
    if (next === undefined || next === null) return;
    this._loadHole(next);
    this.sceneLoadedHole = next;
  }

  _lightHole(hole) {
    const L = LIGHTS[hole.light] || LIGHTS[hole.floor === 'roof' ? 'roof' : 'warm'] || LIGHTS.warm;
    this.hemi.color.setHex(L.hemi[0]); this.hemi.groundColor.setHex(L.hemi[1]); this.hemi.intensity = L.hemi[2];
    this.sun.color.setHex(L.sun[0]); this.sun.intensity = L.sun[1];
    this.scene.background.setHex(L.bg);
    const [x0, z0, x1, z1] = hole.bounds;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const half = Math.max(x1 - x0, z1 - z0) / 2 + 4;
    this.sun.position.set(cx - 18, 46, cz + 26);
    this.sun.target.position.set(cx, 0, cz);
    const sc = this.sun.shadow.camera;
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 1; sc.far = 160;
    sc.updateProjectionMatrix();
    this.fill.position.set(cx + 20, 18, cz - 30);
    this.fill.target.position.set(cx, 0, cz);
  }

  _surfaceUnder(p) {
    let best = null, bestY = -Infinity;
    for (const c of this.world.colliders) {
      const a = c.aabb;
      if (p[0] < a[0] || p[0] > a[3] || p[2] < a[2] || p[2] > a[5]) continue;
      if (c.type === 'heightfield') { if (best === null) best = c.surface; continue; }
      if (a[4] <= p[1] + 0.02 && a[4] > bestY) { bestY = a[4]; best = c.surface; }
    }
    return best || 'carpet';
  }

  _defaultAim(ball) {
    const from = { x: ball.p[0], z: ball.p[2] };
    return bearingTo(from, this._nextTarget(from));
  }

  _nextTarget(from) {
    const h = this.hole;
    const gp = { x: h.goalPoint.x, z: h.goalPoint.z };
    const pts = [...h.route.slice(1, -1), gp];
    const dGoal = Math.hypot(gp.x - from.x, gp.z - from.z);
    let idx = 0, bestD = Infinity;
    pts.forEach((p, i) => {
      const along = Math.hypot(p.x - from.x, p.z - from.z);
      if (along < bestD) { bestD = along; idx = i; }
    });
    for (let i = pts.length - 1; i >= idx; i -= 1) if (this._clearLine(from, pts[i])) return pts[i];
    return dGoal < 1 ? gp : pts[Math.min(idx + 1, pts.length - 1)];
  }

  _clearLine(a, b) {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.8);
    const tall = new Set(['wall', 'partition', 'cabinet', 'elevatorFrame', 'counter', 'copier', 'fridge', 'shelf']);
    for (let i = 1; i < n; i += 1) {
      const t = i / n;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      for (const c of this.world.colliders) {
        const bb = c.aabb;
        if (x < bb[0] || x > bb[3] || z < bb[2] || z > bb[5]) continue;
        if (bb[4] - bb[1] > 1.2 && bb[1] < 0.6 && tall.has(c.tag)) return false;
      }
    }
    return true;
  }

  _suggest(ball, aim) {
    const h = this.hole;
    const gp = h.goalPoint;
    const distance = Math.hypot(gp.x - ball.p[0], gp.z - ball.p[2]);
    const rise = gp.y - (ball.p[1] - (ball.radius || PHYS.ballRadius));
    const onGreen = distance < 9 && Math.abs(rise) < 0.06 && this._clearLine({ x: ball.p[0], z: ball.p[2] }, gp);
    const lip = rise > 0.3 && distance < 16;
    const r = simulate(this.world, ball.p, launchVelocity(clubById('iron'), aim, 0.8, 0), { maxTime: 3, until: 'land' });
    return suggestClub({ distance, rise, onGreen, lowCeiling: r.ceilingHit, lip });
  }

  _waitSpot(i) {
    return waitingGolferPose(this.world, this.balls[i], this.hole.goalPoint);
  }

  _finishSpot(i) {
    const h = this.hole;
    if (h.elevator && h.cutscene === 'elevator') {
      const park = h.elevator.park;
      if (park && park[i % park.length]) { const [x, z] = park[i % park.length]; return { x, y: h.elevator.floorY, z, yaw: 0 }; }
      const [ex, ez] = h.elevator.at;
      const xs = [-4.6, 4.6, -3.2, 3.2, -4.6, 4.6, -3.2, 3.2];
      return { x: ex + xs[i % 8], y: h.elevator.floorY, z: ez - 3.6 - (i >= 4 ? 1.6 : 0), yaw: 0 };
    }
    const gp = h.goalPoint;
    const last = h.route[h.route.length - 2] || h.teeCentre;
    const dx = gp.x - last.x, dz = gp.z - last.z;
    const L = Math.hypot(dx, dz) || 1;
    const px = -dz / L, pz = dx / L;
    const side = i % 2 ? -1 : 1;
    const ring = 1.5 + Math.floor(i / 2) * 0.7;
    const x = gp.x + px * ring * side - (dx / L) * 0.8, z = gp.z + pz * ring * side - (dz / L) * 0.8;
    const y = groundHeight(this.world, x, z, gp.y + 1);
    return { x, y: Number.isFinite(y) ? y : gp.y, z, yaw: Math.atan2(gp.x - x, gp.z - z) };
  }

  /* ── hole intro / transitions ──────────────────────────────────────────── */

  _courseView(point) {
    const h = this.hole;
    const height = clamp((h.bounds[3] - h.bounds[1]) * 0.44, 34, 48);
    return {
      pos: new THREE.Vector3(point.x + 4, height, point.z + 5),
      look: new THREE.Vector3(point.x, point.y ?? 0, point.z),
    };
  }

  _holeIntro() {
    const h = this.hole;
    const m = this.match;
    const label = this.view === 'orientation' ? 'EMPLOYEE ORIENTATION' : `HOLE ${m.holeIndex + 1} OF ${m.holes.length}`;
    this._banner(label, h.name, `PAR ${h.par}${h.blurb ? ` · ${h.blurb}` : ''}`);
    const gp = h.goalPoint;
    const t = h.teeCentre;
    const first = h.route[1] || gp;
    const dir = new THREE.Vector2(first.x - t.x, first.z - t.z).normalize();
    const look = new THREE.Vector3(t.x + dir.x * 4, 0.4, t.z + dir.y * 4);
    const pos = new THREE.Vector3(t.x - dir.x * 2.6, 1.6, t.z - dir.y * 2.6);
    const overTee = this._courseView(t);
    overTee.pos.x = pos.x;
    overTee.pos.z = pos.z;
    overTee.look.copy(look);
    const pts = [this._courseView(gp), this._courseView(h.route[Math.floor(h.route.length / 2)]), overTee, { pos, look }];
    const dur = this.settings.reducedMotion ? 1.2 : 3.9;
    this.introCam = { pts, t: 0, dur };
    this.cam.mode = 'intro';
    this.cam.pos.copy(pts[0].pos);
    this.cam.look.copy(pts[0].look);
    if (this.el['golf-skip']) { this.el['golf-skip'].hidden = false; this.el['golf-skip'].textContent = 'Skip intro ▸'; }
    this._syncHud(true);
    this._broadcast(true);
  }

  _skipIntro() {
    if (!this.introCam) return;
    this.introCam = null;
    if (this.el['golf-skip']) this.el['golf-skip'].hidden = true;
    this._hideBanner();
    const r = M.beginHole(this.match, this.match.holeIndex);
    if (!r.ok) return;
    const active = this.party.map((_, i) => i).filter((i) => !this.match.dnf[i]);
    K.planHole(this.perks, this.match.holeIndex, this.hole, active);
    if (r.empty) { this._holeComplete(); return; }
    this._startTurn(r.active, true);
    // The first aim frame after a flyover belongs to the actual active tee.
    this._updateCamera(0, true);
    this._snapshot();
  }

  _updateIntro(dt) {
    const ic = this.introCam;
    ic.t += dt;
    const u = clamp(ic.t / ic.dur, 0, 1);
    const pts = ic.pts;
    if (this.settings.reducedMotion) {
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
  _transitionTo(courseIndex) {
    const from = { pos: this.cam.pos.clone(), look: this.cam.look.clone() };
    this._loadHole(courseIndex, { keepOld: true });
    const to = this._courseView(this.hole.goalPoint);
    const above = from.pos.clone();
    above.y = Math.max(from.pos.y, to.pos.y);
    const dur = this.settings.reducedMotion ? 0.01 : 1.65;
    this.cam.mode = 'script';
    this.cam.script = { from, above, to, t: 0, dur, done: () => {
      this._disposeArt(this.oldArt);
      this.oldArt = null;
      this._holeIntro();
    } };
  }

  /* ── turns ─────────────────────────────────────────────────────────────── */

  _startTurn(player, first = false) {
    const m = this.match;
    if (!m || m.phase !== 'aim' || player === null || player === undefined) return;
    const b = this.balls[player];
    this.practice = false;
    this.overview = false;
    this.remotePose = null;
    this.remoteArmed = false;
    this.shotSeconds = m.timerSeconds || 0;
    if (this.el['golf-timeout']) this.el['golf-timeout'].hidden = true;
    S.release(this.swing);
    this.aims[player] = this._defaultAim(b);
    if (!this.manualClub[player]) this.clubs[player] = this._suggest(b, this.aims[player]);
    this.manualClub[player] = false;
    // Paper Jam: the collector's ball grows at a safe lie (penalty-free nudge if it is tight).
    const mods = K.previewModifiers(this.perks, m.holeIndex, player);
    const radius = mods.radius || PHYS.ballRadius;
    if (b.radius !== radius) this._resizeBall(player, radius);
    const g = this.golfers[player];
    g.setClub(this.clubs[player]);
    g.setMood('idle');
    g.setSwing(0);
    const addr = g.addressPose({ x: b.p[0], y: b.p[1] - (b.radius - PHYS.ballRadius), z: b.p[2] }, this.aims[player]);
    if (first || this.settings.reducedMotion) g.placeAt(addr);
    else if (Math.hypot(g.root.position.x - addr.x, g.root.position.z - addr.z) > 1) g.walkTo(addr);
    else g.hopTo(addr, 0.5, 0.3);
    const waiting = [];
    this.golfers.forEach((other, i) => {
      if (i === player) return;
      const done = m.dnf[i] || this.balls[i].holed || m.scores[i][m.holeIndex].done;
      const spot = done ? this._finishSpot(i) : this._waitSpot(i);
      if (!done) waiting.push({ player: i, ...spot, scale: other.root.scale.x });
      const d = Math.hypot(other.root.position.x - spot.x, other.root.position.z - spot.z);
      if (first || d < 0.05 || this.settings.reducedMotion) other.placeAt(spot);
      else if (done) other.hopTo(spot, 0.6, 0.3);
      else other.walkTo(spot);
      other.setMood(done ? 'wait' : 'idle');
      other.setSwing(0);
      const p = this.party[i];
      other.setLabel(other.palette.label, m.dnf[i] ? 'DEPARTED' : done ? (this.hole.cutscene === 'elevator' ? 'WAITING' : 'FINISHED ✓') : p.name, done || m.dnf[i] ? 'done' : 'normal');
    });
    setWaitingGolfers(this.world, waiting);
    g.setLabel(g.palette.label, `${this.party[player].name} · UP`, 'normal');
    this.cam.mode = 'address';
    this.preview.key = '';
    this.turnLock = true;
    this.after(first ? 0.1 : 0.45, () => { this.turnLock = false; this._broadcast(true); }, 'turnlock');
    this.audio.turn();
    const pick = K.onTurn(this.perks, m.holeIndex, player);
    if (pick) this._revealPerk(pick, player);
    const p = this.party[player];
    const strokes = M.holeTotal(m.scores[player][m.holeIndex]);
    this._toast(`${p.name.toUpperCase()} IS UP`, `Stroke ${strokes + 1} · ${clubById(this.clubs[player]).name} suggested`);
    this._checkConnections();
    this._syncHud(true);
    this._broadcast(true);
  }

  _resizeBall(player, r) {
    const b = this.balls[player];
    const lift = (q) => [q[0], groundHeight(this.world, q[0], q[2], q[1] + 0.5) + r, q[2]];
    let p = lift(b.p);
    if (!Number.isFinite(p[1]) || insideSolid(this.world, p, 0.001)) {
      // Tight lie: grow at the nearest safe spot, penalty-free and announced.
      let found = null;
      for (let ring = 1; ring <= 8 && !found; ring += 1) {
        for (let k = 0; k < 12 && !found; k += 1) {
          const a = (k / 12) * Math.PI * 2;
          const q = lift([b.p[0] + Math.cos(a) * ring * 0.08, b.p[1], b.p[2] + Math.sin(a) * ring * 0.08]);
          if (Number.isFinite(q[1]) && !insideSolid(this.world, q, 0.001)) found = q;
        }
      }
      if (found) { p = found; this._toast('BIG PROMOTION ADJUSTMENT', 'Ball moved slightly so it fits. No penalty.'); }
      else p = [b.p[0], b.p[1] + (r - b.radius), b.p[2]];
    }
    b.p = p;
    b.safe = [...p];
    b.radius = r;
  }

  _selectClub(id, manual = false) {
    const p = this.match?.activePlayer ?? 0;
    if (!this.clubs) return;
    this.clubs[p] = id;
    if (manual) this.manualClub[p] = true;
    this.golfers[p]?.setClub(id);
    this.preview.key = '';
    this.audio.ui();
    this._syncHud(true);
    this._broadcast();
    this._orientStep('club');
  }

  _cycleClub(dir) {
    const p = this.match?.activePlayer ?? 0;
    const i = GOLF_CLUBS.findIndex((c) => c.id === this.clubs[p]);
    this._selectClub(GOLF_CLUBS[(i + dir + GOLF_CLUBS.length) % GOLF_CLUBS.length].id, true);
  }

  _togglePractice(force) {
    if (!this._canAim()) return;
    this.practice = force === undefined ? !this.practice : Boolean(force);
    this.audio.ui();
    this._toast(this.practice ? 'PRACTICE SWING ON' : 'LIVE SHOT', this.practice ? 'Same swing, the ball will not move.' : 'Your next swing counts.');
    this._syncHud(true);
    this._broadcast();
  }

  _toggleOverview(force) {
    if (!this.match || this.match.phase !== 'aim' || S.swingActive(this.swing)) return;
    this.overview = force === undefined ? !this.overview : Boolean(force);
    this.cam.mode = this.overview ? 'overview' : 'address';
    if (this.overview) this._orientStep('slope');
    this._syncHud(true);
    this._broadcast();
  }

  _toggleGrid(force) {
    this.grid = force === undefined ? !this.grid : Boolean(force);
    if (this.grid) { this._drawGrid(); this._orientStep('slope'); } else this._clearGrid();
    this._syncHud(true);
    this._broadcast();
  }

  /** Green-reading grid: downhill arrows around the ball and the target. */
  _drawGrid() {
    this._clearGrid();
    if (!this.match) return;
    const b = this.balls[this.match.activePlayer];
    const gp = this.hole.goalPoint;
    const cx = (b.p[0] + gp.x) / 2, cz = (b.p[2] + gp.z) / 2;
    const span = Math.min(14, Math.hypot(gp.x - b.p[0], gp.z - b.p[2]) / 2 + 3);
    const top = Math.max(b.p[1], gp.y) + 1;
    const H = (x, z) => groundHeight(this.world, x, z, top);
    const mat = new THREE.LineBasicMaterial({ color: 0x2a2b3d, transparent: true, opacity: 0.75, depthTest: false });
    const pts = [];
    const step = span / 5;
    for (let x = -span; x <= span + 1e-6; x += step) {
      for (let z = -span; z <= span + 1e-6; z += step) {
        const px = cx + x, pz = cz + z;
        const h0 = H(px, pz);
        if (!Number.isFinite(h0)) continue;
        const e = 0.15;
        const gx = (H(px + e, pz) - H(px - e, pz)) / (2 * e);
        const gz = (H(px, pz + e) - H(px, pz - e)) / (2 * e);
        if (!Number.isFinite(gx) || !Number.isFinite(gz) || Math.abs(gx) > 2 || Math.abs(gz) > 2) continue;
        const s = Math.hypot(gx, gz);
        const y = h0 + 0.03;
        if (s < 0.01) { pts.push(new THREE.Vector3(px - 0.08, y, pz), new THREE.Vector3(px + 0.08, y, pz)); continue; }
        const L = Math.min(0.9, 0.25 + s * 3);
        const dx = (-gx / s) * L, dz = (-gz / s) * L;
        const ex = px + dx, ez = pz + dz;
        pts.push(new THREE.Vector3(px, y, pz), new THREE.Vector3(ex, y, ez));
        pts.push(new THREE.Vector3(ex, y, ez), new THREE.Vector3(ex - dx * 0.3 + dz * 0.2, y, ez - dz * 0.3 - dx * 0.2));
        pts.push(new THREE.Vector3(ex, y, ez), new THREE.Vector3(ex - dx * 0.3 - dz * 0.2, y, ez - dz * 0.3 + dx * 0.2));
      }
    }
    if (!pts.length) return;
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat);
    lines.renderOrder = 22;
    this.gridGroup.add(lines);
  }

  _clearGrid() {
    for (const o of [...this.gridGroup.children]) { this.gridGroup.remove(o); o.geometry?.dispose(); o.material?.dispose(); }
  }

  _toggleCard(force) {
    const el = this.el['golf-card'];
    if (!el) return;
    const show = force === undefined ? el.hidden : force;
    if (show && this.match) { this._renderCard(); el.hidden = false; this.onBlur(); el.querySelector('button')?.focus(); }
    else el.hidden = true;
  }

  _toggleSettings(force) {
    const el = this.el['golf-settings'];
    if (!el) return;
    const show = force === undefined ? el.hidden : force;
    el.hidden = !show;
    if (show) { this.onBlur(); this.el['golf-vol']?.focus(); }
  }

  /* ── phones ────────────────────────────────────────────────────────────── */

  _playerForSeat(seat) {
    return this.party.findIndex((p) => p.seat === seat);
  }

  /** A validated, de-duplicated input from a phone seat. */
  _onRemoteInput(msg) {
    const { seat, seq, kind } = msg;
    const pi = this._playerForSeat(seat);
    const ack = (ok, reason = null, extra = {}) => this.room.ack(seat, seq, ok, reason, extra);
    if (kind === 'emote') {
      if (this.mutedSeats.has(seat)) { ack(false, 'muted'); return; }
      this._sticker(seat, msg.id);
      ack(true);
      return;
    }
    if (kind === 'skip' || kind === 'continue') {
      // Scenes and cutaways are host-controlled (the shared display); phones only watch.
      ack(false, 'host-only');
      return;
    }
    if (kind === 'mode') { ack(true); return; }
    if (pi < 0) { ack(false, 'not-in-round'); return; }
    const m = this.match;
    const mine = m && m.activePlayer === pi && m.phase === 'aim';
    if (!mine) { ack(false, m ? 'not-your-turn' : 'no-round'); return; }
    if (msg.matchId !== m.matchId || msg.turn !== m.turn || msg.hole !== m.holeIndex) {
      ack(false, 'stale-turn'); return;
    }
    switch (kind) {
      case 'aim':
        if (!this._canAim()) { ack(false, 'busy'); return; }
        this.aims[pi] = relativeBearing(this.aims[pi] + msg.delta, 0);
        this.preview.key = '';
        this._orientStep('aim', Math.abs(msg.delta));
        ack(true);
        break;
      case 'club':
        if (!this._canAim()) { ack(false, 'busy'); return; }
        this._selectClub(msg.club, true); ack(true); break;
      case 'practice': this._togglePractice(msg.on); ack(true); break;
      case 'overview': this._toggleOverview(msg.on); ack(true); break;
      case 'grid': this._toggleGrid(msg.on); ack(true); break;
      case 'arm':
        if (!this._canSwing()) { ack(false, 'busy'); return; }
        this.remoteArmed = true;
        this.cam.mode = 'swing';
        this.audio.arm();
        ack(true);
        break;
      case 'pose':
        // A rate-limited backswing preview from the phone: pose only, never physics.
        if (this.remoteArmed && this._canSwing()) this.remotePose = { backswing: msg.backswing, at: this.time };
        ack(true);
        break;
      case 'cancel':
        this.remoteArmed = false;
        this.remotePose = null;
        this._cancelled('cancelled on the phone');
        ack(true);
        break;
      case 'swing': {
        if (!this.remoteArmed) { ack(false, 'unarmed'); return; }
        if (!this._canSwing()) { ack(false, 'busy'); return; }
        this.practice = Boolean(msg.practice);
        const r = S.phoneSwing(this.swing, msg.power);
        if (!r.commit) { ack(false, 'busy'); return; }
        r.commit.accuracy = msg.accuracy;
        r.commit.source = msg.source;
        this._swingStarted();
        if (this.remotePose) this.golfers[pi].setSwing(-Math.min(1.3, this.remotePose.backswing) * THETA_MAX[this.clubs[pi]]);
        this.remotePose = null;
        this.remoteArmed = false;
        const spec = this._commit(r.commit);
        ack(true, null, { shotId: spec?.shotId || null, practice: this.practice });
        break;
      }
      default: ack(false, 'unknown');
    }
    this._broadcast();
  }

  /** Spectator stickers: a small reserved corner, short-lived, rate limited per seat. */
  _sticker(seat, id) {
    const el = this.el['golf-stickers'];
    const e = EMOTES.find((x) => x.id === id);
    if (!el || !e) return;
    const p = this.party.find((x) => x.seat === seat) || (this.roster.seats || []).map((x) => ({ ...x, slot: x.seat })).find((x) => x.seat === seat);
    const node = document.createElement('div');
    node.className = 'g-sticker';
    node.innerHTML = `${swatch(p?.look ?? seat, String((p?.slot ?? seat) + 1))}<b>${esc(e.text)}</b><small>${esc(p?.name || '')}</small>`;
    el.append(node);
    while (el.children.length > 4) el.firstChild.remove();
    this.audio.sticker();
    setTimeout(() => node.remove(), 2600);
  }

  /** The active golfer's phone dropped: cancel any gesture and open a visible reconnect window. */
  _checkConnections() {
    const m = this.match;
    if (!m || m.phase !== 'aim' || this.view !== 'match') { this._hideWaiting(); return; }
    const p = this.party[m.activePlayer];
    if (!p || p.source !== 'phone' || this.hostAssist === m.turn) { this._hideWaiting(); return; }
    const seat = (this.roster.seats || []).find((s) => s.seat === p.seat);
    if (seat && seat.connected) { this._hideWaiting(); return; }
    if (this.remoteArmed || S.swingActive(this.swing)) {
      this.remoteArmed = false;
      this.remotePose = null;
      S.cancel(this.swing, 'controller dropped');
      this._cancelled('controller dropped');
    }
    this.waiting = { player: m.activePlayer, overdue: Boolean(seat?.overdue || !seat) };
    const el = this.el['golf-wait'];
    if (!el) return;
    el.hidden = false;
    el.innerHTML = `<div class="gs-sheet" role="alertdialog" aria-labelledby="gw-t"><h2 id="gw-t">Waiting for ${esc(p.name)}…</h2>
      <p>Their controller disconnected. Reopen the link in the same browser to reconnect; their seat and score are held.</p>
      <div class="gc-actions"><button type="button" class="gc-btn" data-act="wait">Keep waiting</button>
      <button type="button" class="gc-btn${this.waiting.overdue ? ' primary' : ''}" data-act="dnf">Mark departed (DNF)</button>
      <button type="button" class="gc-btn" data-act="local">Play this turn on this screen</button></div></div>`;
    el.onclick = (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (!a || !this.waiting) return;
      if (a === 'dnf') {
        const who = this.waiting.player;
        const r = M.markDnf(this.match, who);
        this._hideWaiting();
        if (r.ok) {
          this._toast(`${this.party[who].name.toUpperCase()} DEPARTED`, 'Score to date kept · not placed');
          if (r.holeComplete || this.match.phase === 'holeResult') this._holeComplete();
          else this._startTurn(this.match.activePlayer);
        }
      } else if (a === 'local') {
        this.hostAssist = m.turn;
        this._hideWaiting();
        this._toast('HOST ASSIST', 'Swing this turn with the mouse or Space');
      } else this._toast('WAITING', `Holding ${p.name}'s seat`);
    };
  }

  _hideWaiting() {
    this.waiting = null;
    if (this.el['golf-wait']) this.el['golf-wait'].hidden = true;
  }

  /* ── the swing ─────────────────────────────────────────────────────────── */

  _swingStarted() {
    // A fast next swing takes precedence over the visual walk.
    for (const g of this.golfers) if (g.hop?.walking) g.placeAt(g.hop.to);
    this.cam.mode = 'swing';
    this._syncHud(true);
    this._broadcast();
  }

  _cancelled(reason) {
    this.cancelFlash = { reason, t: 0.9 };
    if (this.match && this.golfers[this.match.activePlayer]) this.golfers[this.match.activePlayer].setSwing(0);
    S.release(this.swing);
    if (this.cam.mode === 'swing') this.cam.mode = 'address';
    this._syncHud(true);
    this._broadcast();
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
      this._orientStep('practice');
      return null;
    }
    const res = M.commitShot(m, { player, aim: this.aims[player], club, power: swingSpec.power, accuracy: swingSpec.accuracy, holeIndex: m.holeIndex, turn: m.turn });
    if (!res.ok) { S.release(this.swing); this._cancelled(res.reason); return null; }
    this.balls[player].safe = [...this.balls[player].p];
    // The turn toast has done its job; keep the flight view clear.
    clearTimeout(this.toastTimer); this.el['golf-toast']?.classList.remove('show');
    this.strokeAnim = { practice: false, spec: res.spec, club, power: swingSpec.power, theta0, t: 0, phase: 'down', player, accuracy: swingSpec.accuracy, impacted: false };
    this._windUp(this.strokeAnim, swingSpec);
    this.lastInput = swingSpec;
    this.audio.whoosh(swingSpec.power);
    this._broadcast(true);
    return res.spec;
  }

  /** Gestures that arrive finished (a phone swing) still show a real backswing first. */
  _windUp(a, swingSpec) {
    const want = -Math.min(1.3, swingSpec.power) * THETA_MAX[a.club];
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
        else this.audio.rustle(0.4);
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
          this._broadcast(true);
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
    const already = !r.ok && r.reason === 'duplicate' && this.match.pending?.shotId === a.spec.shotId && !this.sim;
    if (!r.ok && !already) return;
    const b = this.balls[a.player];
    const club = clubById(a.spec.club);
    const mods = K.shotModifiers(this.perks, this.match.holeIndex, a.player);
    this.sim = createBall(b.p, { radius: b.radius, bounce: mods.bounce });
    this.sim.fire = mods.fire || a.spec.power >= 1.3;
    if (!this.settings.reducedMotion) {
      if (this.sim.fire) this.ballFire ??= new BallFireTrail(this.scene);
      else this.ballTrail ??= new BallFireTrail(this.scene, false);
      if (club.id !== 'putter' && a.spec.power >= 0.9) this._paperBurst(b.p, 'turf');
    }
    this.workers?.enableColliders();
    this.sim.shotId = a.spec.shotId;
    this.sim.player = a.player;
    const trig = K.liveTrigger(this.perks);
    this.world.triggers = trig ? [trig] : [];
    const velocity = launchVelocity(club, a.spec.aim, a.spec.power, a.spec.accuracy, { mult: mods.powerMult });
    const heading = Math.atan2(velocity[0], -velocity[2]) - a.spec.aim;
    const deviation = Math.atan2(Math.sin(heading), Math.cos(heading)) * 180 / Math.PI;
    const speed = (Math.hypot(...velocity) * 0.36).toFixed(1); // 10 cm per simulation unit
    this.hitStats[a.player] = `${speed} km/h launch · ${Math.round(a.spec.power * 100)}% input · ${Math.abs(deviation) < 0.5
      ? 'on line' : `${Math.abs(deviation).toFixed(1)}° ${deviation < 0 ? 'left' : 'right'}`}`;
    this.sim.putt = club.id === 'putter' && !this.settings.reducedMotion;
    strike(this.sim, velocity, { bite: club.bite || 1, windTime: this.time });
    this.outcome = null;
    this.audio.contact(a.spec.power, club.id);
    this.shotStartedAt = this.time;
    this.cam.heading.set(Math.sin(a.spec.aim), -Math.cos(a.spec.aim));
    if (this.sim.putt) this.cam.mode = 'follow';
    else this.after(club.id === 'putter' ? 0.15 : 0.32, () => { if (this.sim) this.cam.mode = 'follow'; }, 'follow');
    if (Math.abs(a.spec.accuracy) > 0.05) this.mishit = { side: a.spec.accuracy > 0 ? 'right' : 'left', amount: Math.abs(a.spec.accuracy), t: 2.2 };
    if (this.view === 'orientation' && a.spec.club === 'putter' && a.spec.power < 0.6) this._orientStep('putt');
    this._syncHud(true);
    this._broadcast(true);
  }

  _updateBall(dt) {
    const sim = this.sim;
    const { outcome, alpha } = advance(this.world, sim, dt);
    for (const ev of sim.events.splice(0)) {
      if (ev.type === 'impact') {
        const tag = this.world.colliders[ev.collider]?.tag;
        if (this.hole.id === 'breakroom' && tag === 'mug') this.events[sim.player].mugContact = true;
        const worker = this.workers?.impact(ev, sim.shotId);
        if (worker) {
          if (worker.name === 'Office Manager') this.events[sim.player].managerContact = true;
          this._showCaption(worker.name, worker.text, null, 1550);
        }
        this.audio.impact(SURFACES[ev.surface]?.sound || 'soft', ev.strength);
        if (ev.n && Math.abs(ev.n[1]) < 0.4 && ev.strength > 2) this.audio.wallTap();
      } else if (ev.type === 'bonk') {
        const { name, seat } = this.party[ev.player];
        this.events[ev.player].bonked = true;
        this.golfers[ev.player].bonk(this.settings.reducedMotion);
        this._toast('Bonk!', `${name} · No penalty`);
        this.room.event({ ...ev, id: `${sim.shotId}:bonk:${ev.player}`, seat, text: `Bonk! ${name} · No penalty` });
      } else if (ev.type === 'trigger') {
        this._onPerkTrigger(ev, sim);
      } else if (ev.type === 'fanLift') {
        this._toast('FAN LIFT', 'Airflow is carrying the ball');
      }
    }
    if (!this.sim) return;
    const speed = Math.hypot(sim.v[0], sim.v[1], sim.v[2]);
    this.audio.roll(sim.grounded ? speed : 0, SURFACES[sim.surface]?.sound);
    const b = this.balls[sim.player];
    const prior = b.p;
    b.p = [
      sim.prev[0] + (sim.p[0] - sim.prev[0]) * alpha,
      sim.prev[1] + (sim.p[1] - sim.prev[1]) * alpha,
      sim.prev[2] + (sim.p[2] - sim.prev[2]) * alpha,
    ];
    if (sim.grounded) {
      const dx = b.p[0] - prior[0], dz = b.p[2] - prior[2];
      const distance = Math.hypot(dx, dz);
      if (distance > 1e-6) {
        this.rollAxis.set(dz / distance, 0, -dx / distance);
        this.rollDelta.setFromAxisAngle(this.rollAxis, distance / b.radius);
        this.ballMeshes[sim.player]?.ball.quaternion.premultiply(this.rollDelta);
      }
    }
    // A lip-out reads as a lip-out: the ball dipped into the mouth and came back out.
    const goal = this.hole.goal;
    if (goal.type === 'cup') {
      const d = Math.hypot(sim.p[0] - goal.x, sim.p[2] - goal.z);
      if (d < goal.r && sim.p[1] < goal.y + sim.r * 0.6) sim.dipped = true;
      if (sim.dipped && d > goal.r + sim.r && !sim.lipCalled) { sim.lipCalled = true; this._callout('lipOut'); }
    }
    if (outcome) this._onOutcome(outcome);
  }

  _paperBurst(at, burstOnly) {
    this.paperBurst?.dispose();
    this.paperBurst = new PerkPickup(this.scene, { at, burstOnly });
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
    const start = [...b.safe];
    this.sim = null;
    this.world.triggers = [];
    b.p = [...o.at];
    this.workers?.settle(this.balls, this.hole.route, this.hole.goalPoint);
    let beat = 1.0;
    if (o.type === 'holed') {
      b.holed = true;
      const goal = this.hole.goal;
      const cup = this.world.cups.find((c) => c.goal);
      const depth = cup?.depth || 0.3;
      b.drop = { from: [...b.p], to: [goal.x ?? b.p[0], (goal.y ?? b.p[1]) - depth + b.radius, goal.z ?? b.p[2]], t: 0 };
      this.audio.cup();
      if (!this.settings.reducedMotion) this._paperBurst(b.p, 'confetti');
      beat = 1.8;
    } else if (o.type === 'rest') {
      b.lie = o.surface || this._surfaceUnder(b.p);
    } else if (o.type === 'hazard' || o.type === 'oob' || o.type === 'fault') {
      beat = 1.5;
    }
    const res = M.resolveShot(this.match, shotId, o);
    if (!res.ok) return;
    const m = this.match;
    const cell = m.scores[player][m.holeIndex];
    const p = this.party[player];
    // A perk's effect begins after the claiming shot settles (and never leaks past the hole).
    const fx = K.onShotSettled(this.perks, { holeIndex: m.holeIndex, shotId, holeComplete: res.holeComplete, playerDone: cell.done });
    if (o.type === 'holed') {
      const total = M.holeTotal(cell);
      const name = scoreName(total, this.hole.par);
      g.setMood(total <= this.hole.par ? 'cheer' : 'idle');
      this.audio.celebrate(total === 1 || total <= this.hole.par - 1);
      if (total === 1) { this.events[player].holeInOnes += 1; this._callout('holeInOne', p); }
      else if (total < this.hole.par) this._callout('underPar', p);
      else if (Math.hypot(o.at[0] - start[0], o.at[2] - start[2]) > 8) this._callout('longPutt', p);
      if (this.hole.cutscene === 'elevator') this.events[player].elevatorFinish = true;
      const others = m.scores.filter((row, i) => !row[m.holeIndex].done && !m.dnf[i]).length;
      this._toast(`${p.name.toUpperCase()} · ${name}`, `${total} on a par ${this.hole.par}${others ? ` · ${others} still playing` : ''}`);
      this.cam.mode = sim.putt && this.hole.goal.type === 'cup' ? 'cup' : 'result';
    } else if (o.type === 'hazard' || o.type === 'oob') {
      g.setMood('oops');
      this.audio.penalty();
      this._callout(/coffee|spill/i.test(o.label || '') ? 'coffee' : 'hazard', p);
      this._toast(`PENALTY +1 · ${o.type === 'oob' ? 'OUT OF BOUNDS' : (o.label || 'HAZARD').toUpperCase()}`, 'Back to the last safe lie');
      this.after(0.9, () => { b.p = [...b.safe]; b.lie = this._surfaceUnder(b.p); }, `restore:${shotId}`);
    } else if (o.type === 'fault') {
      this._toast('BALL STUCK', 'Back to the last safe lie · no penalty');
      this.after(0.6, () => { b.p = [...b.safe]; b.lie = this._surfaceUnder(b.p); }, `restore:${shotId}`);
    } else {
      const d = Math.hypot(this.hole.goalPoint.x - b.p[0], this.hole.goalPoint.z - b.p[2]);
      if (d < 1.2) g.setMood('cheer');
      this.cam.mode = 'watch';
    }
    if (res.pickedUp) {
      this._callout('pickup', p);
      this._toast(`${p.name.toUpperCase()} PICKS UP`, `Pickup cap: par + ${m.pickupOver} = ${M.pickupCap(m)}`);
      b.holed = true;
      b.visible = false;
    }
    if (fx && fx.effect !== 'none') this._applyPerkEffect(fx);
    this.after(beat + (fx?.effect === 'everything-is-fine' ? 0.4 : 0), () => this._afterShot(res), `after:${shotId}`);
    this._syncHud(true);
    this._broadcast(true);
  }

  _afterShot(res) {
    if (this.fine && !this.fine.done) { this.after(0.3, () => this._afterShot(res), 'after-fine'); return; }
    this.strokeAnim = null;
    S.release(this.swing);
    for (const g of this.golfers) if (g.mood !== 'wait') g.setMood('idle');
    if (res.holeComplete || this.match.phase === 'holeResult') { this._holeComplete(); return; }
    this._startTurn(this.match.activePlayer);
    this._snapshot();
  }

  _holeComplete() {
    const m = this.match;
    if (this.view === 'orientation') { this._finishOrientationHole(); return; }
    this._snapshot();
    const r = M.completeHole(m, m.holeIndex);
    if (!r.ok) return;
    const { expired } = K.endHole(this.perks, m.holeIndex);
    if (expired) this._toast('PERK EXPIRED', 'Nobody claimed it this hole');
    this._clearPerkFx();
    const h = this.hole;
    const lines = r.totals.map((t, i) => `${this.party[i].name} ${m.dnf[i] ? 'DNF' : `${t}${m.scores[i][m.holeIndex].pickedUp ? ' (pickup)' : ''}`}`);
    this._banner(`HOLE ${m.holeIndex + 1} COMPLETE`, h.name, lines.join('  ·  '));
    this.cam.mode = 'result';
    this._syncHud(true);
    this._broadcast(true);
    if (r.scene === 'elevator') this.after(2.4, () => { this._hideBanner(); this._startElevator(); }, `scene:${m.holeIndex}`);
    else this.after(2.6, () => { this._hideBanner(); this._advance(); }, `advance:${m.holeIndex}`);
  }

  _advance() {
    const from = this.match.holeIndex;
    const r = M.advanceHole(this.match, from);
    if (!r.ok) return;
    if (r.matchOver) { this._matchOver(r.result); return; }
    const next = this.holeList[r.holeIndex];
    // The elevator loads the next room. Its flyover begins above the walls
    // and ends at the tee before swinging is enabled.
    if (this.sceneLoadedHole === next) {
      this.sceneLoadedHole = null;
      this._holeIntro();
      return;
    }
    this._transitionTo(next);
  }

  _startElevator() {
    const m = this.match;
    const s = M.startScene(m, m.holeIndex);
    if (!s.ok) return;
    // Nothing to ride to (the last hole of a round)? End the scene at once.
    if (this.holeList[m.holeIndex + 1] === undefined) { M.endScene(m, m.holeIndex, 'skipped'); this._advance(); return; }
    const live = this.party.map((_, i) => i).filter((i) => !m.dnf[i]);
    const strokes = live.map((i) => M.holeTotal(m.scores[i][m.holeIndex]));
    let script;
    if (live.length <= 1) {
      script = { speakers: [live[0] ?? 0, null], lines: { solo: SOLO_ELEVATOR.line, display: SOLO_ELEVATOR.display } };
    } else {
      // A changing speaker pair: rotate who talks with the match seed.
      const k = K.seedFrom(m.matchId) % live.length;
      const ex = this.lines.elevator({ strokes });
      script = { speakers: [live[k], live[(k + 1) % live.length]], lines: { a: ex.a, b: ex.b } };
    }
    // One authoritative choice, shared with every phone.
    this.room.event({ id: `${m.matchId}:elevator`, type: 'scene', scene: 'elevator', speakers: script.speakers.map((i) => (i === null ? null : this.party[i]?.name)), lines: script.lines });
    this.scene_ = new ElevatorScene(this, script);
    this._broadcast(true);
    this.scene_.start(() => {
      const how = this.scene_?.skipped ? 'skipped' : 'played';
      const e = M.endScene(this.match, this.match.holeIndex, how);
      this.scene_?.dispose();
      this.scene_ = null;
      if (e.ok) this._advance();
    });
  }

  flashFloorDisplay(text) { this._banner('FLOOR DISPLAY', text, ''); this.after(1.6, () => this._hideBanner(), 'floor-flash'); }

  broadcastCaption(who, text, playerIndex) {
    this.room.event({ id: `${this.match?.matchId}:cap:${who}:${text}`, type: 'caption', who, text, seat: playerIndex === null || playerIndex === undefined ? null : (this.party[playerIndex]?.seat ?? null) });
  }

  _matchOver(result) {
    this.cam.mode = 'result';
    this.golfers.forEach((g, i) => {
      const t = result.totals[i];
      g.setMood(t.place === 1 ? 'cheer' : t.dnf ? 'idle' : 'oops');
      const ord = t.place ? `${t.tied ? 'T' : ''}${t.place}${['th', 'st', 'nd', 'rd'][t.place % 10 > 3 || [11, 12, 13].includes(t.place) ? 0 : t.place % 10] || 'th'}` : '';
      g.setLabel(g.palette.label, t.dnf ? 'DNF' : t.place === 1 ? (t.tied ? 'TIED FOR FIRST' : 'WINNER') : ord, t.place === 1 ? 'done' : 'normal');
    });
    this.audio.celebrate(true);
    this.reviewPage = 0;
    this._callout('roundComplete');
    this._toggleCard(true);
    this._reportResult(true);
    this._broadcast(true);
    this._snapshot(true);
  }

  /** Authoritative results to the server (idempotent there) and the shell. */
  _reportResult(completed) {
    if (this.doodle || this.reported || !this.match || this.view === 'orientation') return;
    this.reported = true;
    const m = this.match;
    const res = M.matchResult(m);
    const players = this.party.map((p, i) => ({
      seat: p.seat, name: p.name, total: res.totals[i].strokes, relative: res.totals[i].relative,
      place: res.totals[i].place, tied: res.totals[i].tied, dnf: res.totals[i].dnf,
      holes: m.scores[i].map((c, hi) => ({ id: m.holes[hi].id, par: m.holes[hi].par, strokes: c.shotsTaken, penalties: c.penaltyStrokes, pickedUp: c.pickedUp, done: c.done })),
      events: this.events[i],
    }));
    const phones = players.filter((p) => p.seat !== null);
    const finishers = players.filter((player) => !player.dnf).sort((a, b) => a.total - b.total);
    const winningMargin = finishers.length >= 2 ? finishers[1].total - finishers[0].total : null;
    if (phones.length) this.room.result({
      matchId: m.matchId, length: m.holes.length, completed, players: phones, rosterSize: players.length,
      finishedCount: completed ? finishers.length : 0, winningMargin,
    });
    this.onEnd?.({
      players: players.map((p) => ({ seat: p.seat, name: p.name, strokes: p.total, relative: p.relative, place: p.place, tied: p.tied, dnf: p.dnf })),
      par: res.par, winner: res.winner, draw: res.draw, holes: m.holes.length, completed,
      duration: Math.round((performance.now() - (this.startedAt || performance.now())) / 1000),
    });
  }

  /* ── Office Perks ──────────────────────────────────────────────────────── */

  _revealPerk(pick, player) {
    const def = pick && K.PERK_DEFS.find((d) => d.id === pick.perkId);
    if (!def) return;
    this.perkFx?.dispose();
    this.perkFx = new PerkPickup(this.scene, { perkId: pick.perkId, at: pick.at });
    this.audio.perk();
    const name = this.party[player]?.name || 'Someone';
    this._banner('OFFICE PERK SPOTTED', def.name, `${name} has the first chance · it stays until someone hits it · expires at the end of the hole`);
    this.after(2.2, () => this._hideBanner(), 'perk-banner');
    this.room.event({ id: `${this.match.matchId}:perk:${this.match.holeIndex}:${pick.anchorId}:spawn`, type: 'perk-spawn', perk: def.name, text: `${def.name} pickup is out — ${name} has the first chance`, seat: this.party[player]?.seat ?? null });
  }

  _onPerkTrigger(ev, sim) {
    const m = this.match;
    const r = K.claim(this.perks, { holeIndex: m.holeIndex, player: sim.player, shotId: sim.shotId, triggerId: ev.id });
    if (!r.ok) return;
    this.perkFx?.claim();
    this.audio.perk();
    const p = this.party[sim.player];
    this.events[sim.player].perks.push(r.perk.id);
    const line = this.lines.callout('perk') || '';
    this._banner(`${r.perk.name.toUpperCase()} — CLAIMED`, `${p.name} collected it`, `${r.perk.affects}. Ends at the end of this hole. ${line}`);
    this.after(2.8, () => this._hideBanner(), 'perk-claim');
    this.room.event({ id: `${m.matchId}:perk:${m.holeIndex}:${ev.id}:claim`, type: 'perk-claim', perk: r.perk.name, who: p.name, seat: p.seat, text: `${p.name} claimed ${r.perk.name}: ${r.perk.affects}.` });
  }

  _applyPerkEffect(fx) {
    const p = this.party[fx.player];
    if (fx.effect === 'double-overtime') this._toast('OVERTIME', `${p.name} can hit up to 2× power · tap putts stay gentle`);
    else if (fx.effect === 'paper-jam') this._toast('BIG PROMOTION', `${p.name}'s ball grows from their next shot`);
    else if (fx.effect === 'everything-is-fine') {
      this.fine = new FineCutaway($('view-golf'), { reduced: this.settings.reducedMotion });
      if (this.el['golf-skip']) { this.el['golf-skip'].hidden = false; this.el['golf-skip'].textContent = 'Skip ▸'; }
      const anchors = [...(this.hole.fireAnchors || []), ...this._fireNearPlay()];
      try {
        this.fire = typeof Art.buildFire === 'function' ? Art.buildFire(this.kit, anchors, { reduced: this.settings.reducedMotion, scale: 1.0 }) : null;
        if (this.fire?.group && !this.fire.group.parent) this.scene.add(this.fire.group);
      } catch { this.fire = null; }
      if (!this.fire) this.fire = simpleFire(this.scene, anchors, { reduced: this.settings.reducedMotion });
      this.fireLevel = 0;
    }
    this._broadcast(true);
  }

  /**
   * Course fire anchors dress the room, but many sit behind walls from the play camera.
   * Add flames the golfers can actually see: either side of each remaining golfer's aim
   * line, dropped onto the surface below (skipped where the ray lands on a wall top or
   * finds nothing). Purely decorative: no collider, no effect on play.
   */
  _fireNearPlay() {
    if (!this.art?.group || !this.match) return [];
    const m = this.match;
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const out = [];
    // Golfers still playing this hole, in turn order: their address views are what the screen shows next.
    const live = this.balls.map((b, i) => i).filter((i) => !m.scores[i]?.[m.holeIndex]?.done && !m.dnf?.[i]);
    for (const i of live) {
      const b = this.balls[i];
      // The default aim is what this golfer's next turn opens with (their last aim may point anywhere).
      const v = aimVector(this._defaultAim(b));
      const sx = -v.z, sz = v.x;
      for (const [ahead, side] of [[7, 3], [7, -3], [12, 3.6], [12, -3.6], [17, 0]]) {
        const x = b.p[0] + v.x * ahead + sx * side, z = b.p[2] + v.z * ahead + sz * side;
        ray.set(new THREE.Vector3(x, b.p[1] + 6, z), down);
        const hit = ray.intersectObject(this.art.group, true)
          .find((h) => h.object.visible && h.face && h.face.normal.clone().transformDirection(h.object.matrixWorld).y > 0.5);
        if (!hit || hit.point.y > b.p[1] + 1.6 || hit.point.y < b.p[1] - 3) continue;
        if (out.some(([ox, , oz]) => Math.hypot(ox - x, oz - z) < 1.5)) continue;
        out.push([x, hit.point.y, z]);
      }
      if (out.length >= 8) break;
    }
    return out.slice(0, 8);
  }

  _clearPerkFx() {
    this.perkFx?.dispose(); this.perkFx = null;
    this.paperBurst?.dispose(); this.paperBurst = null;
    this.ballTrail?.dispose(); this.ballTrail = null;
    this.ballFire?.dispose(); this.ballFire = null;
    if (this.fire) {
      try { this.fire.dispose(); } catch { /* gone */ }
      if (this.fire.group?.parent) this.fire.group.parent.remove(this.fire.group);
      this.fire = null;
    }
    if (this.fine && !this.fine.done) this.fine.close();
    this.fine = null;
  }

  /* ── Employee Orientation ──────────────────────────────────────────────── */

  _startOrientation() {
    const seats = this._meetingSeats().filter((s) => s.local || (s.connected && !s.benched));
    if (!seats.length) return;
    this.trainees = seats;
    this.traineeIndex = 0;
    this._beginTrainee();
  }

  _beginTrainee(keep = null) {
    const s = this.trainees[this.traineeIndex];
    this.orient = { step: keep?.step || 0, aimMoved: keep?.aimMoved || 0, trainee: s };
    this._newMatch(this._partyFromSeats([s]), { ...this.options, perks: false }, { orientation: true });
    if (this.el['golf-orientation']) this.el['golf-orientation'].hidden = false;
    if (ORIENTATION_STEPS[this.orient.step]?.id === 'perk') this.after(0.5, () => this._spawnOrientationPerk(), 'orient-perk');
    this._renderOrientation();
  }

  _renderOrientation() {
    const el = this.el['golf-orientation'];
    if (!el || this.view !== 'orientation' || !this.orient) return;
    renderOrientation(el, { step: this.orient.step, trainee: this.orient.trainee.name, hasNext: this.traineeIndex < this.trainees.length - 1 });
    el.onclick = (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'next-trainee') { this.traineeIndex += 1; this._clearTasks(); this._beginTrainee(); }
      else if (a === 'end-orientation') this._endOrientation();
    };
  }

  _orientStep(id, amount = 1) {
    if (this.view !== 'orientation' || !this.orient) return;
    const cur = ORIENTATION_STEPS[this.orient.step];
    if (!cur) return;
    if (id === 'aim') { this.orient.aimMoved += amount; if (this.orient.aimMoved < 0.14) return; }
    if (cur.id !== id) return;
    this.orient.step += 1;
    this.audio.promotion();
    if (ORIENTATION_STEPS[this.orient.step]?.id === 'perk') this._spawnOrientationPerk();
    if (this.orient.step >= ORIENTATION_STEPS.length) this._orientationDone();
    this._renderOrientation();
  }

  _spawnOrientationPerk() {
    if (!this.match || this.view !== 'orientation') return;
    const b = this.balls[0];
    const fx = Math.sin(this.aims[0]), fz = -Math.cos(this.aims[0]);
    const at = this.hole.perkAnchors?.[0]?.at || [b.p[0] + fx * 4, b.p[1] + 0.12, b.p[2] + fz * 4];
    this.perks = K.createPerks({ seed: 1, players: 1, enabled: true, spawnChance: 1 });
    K.planHole(this.perks, this.match.holeIndex, { perkEligible: true, perkAnchors: [{ id: 'orientation', at }] }, [0]);
    this.perks.plan.perkId = 'double-overtime';
    const pick = K.onTurn(this.perks, this.match.holeIndex, 0);
    if (pick) this._revealPerk(pick, 0);
  }

  _orientationDone() {
    const s = this.orient.trainee;
    if (!s.local) this.room.progress(s.seat, 'orientation');
    this._toast('ORIENTATION COMPLETE', `${s.name} is officially on payroll`);
  }

  _finishOrientationHole() {
    // Claiming the perk or holing out both finish the perk step; the sandbox resets.
    if (this.perks?.claims?.length) this._orientStep('perk');
    this.after(1.2, () => { if (this.view === 'orientation' && this.orient) { this._clearTasks(); this._beginTrainee({ step: this.orient.step, aimMoved: this.orient.aimMoved }); } }, 'orient-reset');
  }

  _endOrientation() {
    if (this.el['golf-orientation']) this.el['golf-orientation'].hidden = true;
    this.orient = null;
    this.match = null;
    this._clearTasks();
    this._clearPerkFx();
    this._buildParty([]);
    this._loadHole(0);
    this._showMeeting();
  }

  /* ── snapshot / resume (display refresh) ───────────────────────────────── */

  _snapshot(final = false) {
    if (this.doodle || !this.match || this.view !== 'match' || !this.room.available) return;
    if (final) { this.room.snapshot(null); return; }
    const m = this.match;
    if (!['aim', 'holeResult', 'intro'].includes(m.phase) || this.sim) return;
    this.room.snapshot({
      v: 1, at: Date.now(), options: this.matchOptions, party: this.party, holeList: this.holeList,
      match: { ...m, applied: [...m.applied], pending: null }, perks: K.savePerks(this.perks),
      balls: this.balls.map((b) => ({ p: b.p, holed: b.holed, radius: b.radius, lie: b.lie })), events: this.events,
      workerMemory: this.workerMemory,
      courseIndex: this.hole.index,
    });
  }

  /** Rebuild a round from the server's cached snapshot after a display refresh. */
  _resume(snap) {
    if (!snap?.match) return;
    this.resumeSnapshot = null;
    this.startedAt = performance.now();
    this._newMatch(snap.party, snap.options);
    this._clearTasks();
    this.introCam = null;
    this._hideBanner();
    if (this.el['golf-skip']) this.el['golf-skip'].hidden = true;
    this.match = { timerSeconds: 0, timeouts: Array(snap.party.length).fill(0), ...snap.match, pickupOver: null, applied: new Set(snap.match.applied) };
    this.holeList = snap.holeList;
    this.events = snap.events || this.events;
    this.perks = K.createPerks({ seed: snap.perks?.seed || 1, players: snap.party.length, enabled: snap.options?.perks });
    K.restorePerks(this.perks, snap.perks);
    this.workerMemory = Object.assign(Object.create(null), snap.workerMemory);
    for (const worker of Object.values(this.workerMemory)) worker.lastAt = -Infinity;
    this._loadHole(snap.courseIndex);
    if (this.perks.pickup?.state === 'available') {
      const pick = this.perks.pickup;
      this.perkFx = new PerkPickup(this.scene, { perkId: pick.perkId, at: pick.at });
    }
    snap.balls.forEach((b, i) => { if (this.balls[i]) Object.assign(this.balls[i], { p: [...b.p], safe: [...b.p], holed: b.holed, lie: b.lie, visible: !b.holed, radius: b.radius || PHYS.ballRadius }); });
    const m = this.match;
    this._toast('ROUND RESUMED', `Hole ${m.holeIndex + 1} · scores restored from the room`);
    if (m.phase === 'holeResult') { this._holeComplete(); return; }
    if (m.phase === 'intro') { this._holeIntro(); return; }
    m.phase = 'aim';
    this._startTurn(m.activePlayer, true);
    this._snapshot();
  }

  /* ── frame ─────────────────────────────────────────────────────────────── */

  _loop(now) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this._loop);
    const dt = Math.min(0.05, Math.max(0.0005, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.frameDt = dt;
    if (!this.paused) this._update(dt * (this.timeScale || 1), Math.max(0, (now - (this.clockFrame ?? now)) / 1000));
    this.clockFrame = now;
    this.renderer.render(this.scene, this.camera);
  }

  _updateShotTimer(elapsed) {
    const m = this.match;
    if (!m?.timerSeconds || m.phase !== 'aim' || this.turnLock || this.waiting || this.strokeAnim
      || this.scene_?.active || (this.fine && !this.fine.done) || document.hidden || this._modalOpen()) return;
    this.shotSeconds = Math.max(0, this.shotSeconds - Math.min(elapsed, 1));
    if (this.shotSeconds > 0) return;
    const turn = m.turn;
    const player = m.activePlayer;
    const result = M.expireTurn(m, turn);
    if (!result.ok) return;
    this.remoteArmed = false;
    this.remotePose = null;
    S.release(this.swing);
    if (!result.needsDecision) {
      this._startTurn(result.next);
      this._toast('TIME EXPIRED', `${this.party[player].name} passed without a stroke`);
      this._snapshot();
      return;
    }
    this.cam.mode = 'address';
    this.golfers[player].setSwing(0);
    const el = this.el['golf-timeout'];
    el.innerHTML = `<div class="gs-sheet" role="alertdialog" aria-labelledby="gt-title"><h2 id="gt-title">${esc(this.party[player].name)} needs more time</h2>
      <p>No stroke was counted. Give this golfer a fresh timer or mark them DNF.</p>
      <div class="gc-actions"><button type="button" class="gc-btn primary" data-act="resume">Give more time</button>
      <button type="button" class="gc-btn" data-act="dnf">Mark departed (DNF)</button></div></div>`;
    el.hidden = false;
    el.querySelector('button')?.focus();
    el.onclick = (event) => {
      const action = event.target.closest('[data-act]')?.dataset.act;
      if (!action || this.match !== m || m.phase !== 'timeout' || m.turn !== turn) return;
      el.hidden = true;
      const next = action === 'resume' ? M.resumeTimedTurn(m, turn) : M.markDnf(m, player);
      if (next.holeComplete) this._holeComplete();
      else this._startTurn(next.next);
      this._snapshot();
    };
    this._broadcast(true);
  }

  _update(dt, elapsed) {
    this.time += dt;
    this._updateShotTimer(elapsed);
    this._runTasks();
    const m = this.match;
    if (this.introCam) this._updateIntro(dt);
    if (this.scene_?.active) this.scene_.update(dt);
    // update() also reports a cutaway already closed by Skip/Esc, so the button always hides.
    if (this.fine && this.fine.update(dt)) { this.fine = null; if (this.el['golf-skip']) this.el['golf-skip'].hidden = true; }
    if (this.fire) {
      this.fireLevel = Math.min(1, (this.fireLevel || 0) + dt * 0.35);
      this.fire.update?.(dt, this.time, this.fireLevel);
      // Never let a flame fill the screen: hide any that the current camera is standing next to.
      const cam = this.camera.position;
      for (const f of this.fire.group?.children || []) if (!f.isLight) f.visible = f.position.distanceTo(cam) > 7;
    }
    this.perkFx?.update(dt, this.time, this.settings.reducedMotion);
    if (m && m.phase === 'aim' && !this.strokeAnim) this._updateAim(dt);
    if (this.strokeAnim) this._updateStroke(dt);
    if (this.sim?.moving) this._updateBall(dt);
    this.golfers.forEach((g, i) => {
      const watch = this.sim?.moving && this.sim.player !== i ? this.sim.p : null;
      g.update(dt, this.time, watch);
    });
    // Name flags are drawn over everything; fade them out when the camera brushes past a golfer.
    const camPos = this.camera.position;
    for (const g of this.golfers) {
      if (g.label?.material) g.label.material.opacity = Math.max(0, Math.min(1, (g.root.position.distanceTo(camPos) - 1.8) / 1.5));
    }
    const windTime = this.sim?.moving ? this.sim.windTime + this.sim.time : this.time;
    if (this.art) Art.animateArt(this.art.animated, dt, this.time, windTime, !!this.sim, this.settings.reducedMotion);
    if (this.oldArt) Art.animateArt(this.oldArt.animated, dt, this.time);
    this._animateDoors(dt);
    this.workers?.update(dt, this.time, Boolean(this.strokeAnim || this.sim), this.balls, this.settings.reducedMotion);
    this._syncBalls(dt);
    this.paperBurst?.update(dt, this.time);
    if (this.paperBurst && !this.paperBurst.group.parent) this.paperBurst = null;
    this.ballTrail?.update(dt, this.sim?.moving && !this.sim.fire && !this.settings.reducedMotion ? this.sim.p : null);
    this.ballFire?.update(dt, this.sim?.moving && this.sim.fire && !this.settings.reducedMotion ? this.sim.p : null);
    this._updateCamera(dt);
    if ((this.frameCount = (this.frameCount || 0) + 1) % 3 === 0) this._fadeOccluders();
    if (this.cancelFlash) { this.cancelFlash.t -= dt; if (this.cancelFlash.t <= 0) { this.cancelFlash = null; this._syncHud(true); } }
    if (this.mishit) { this.mishit.t -= dt; if (this.mishit.t <= 0) { this.mishit = null; this._syncHud(true); } }
    if (this.time - (this.lastHud || 0) > 0.1) { this.lastHud = this.time; this._syncHud(); this._broadcast(); }
  }

  _updateAim(dt) {
    const p = this.match.activePlayer;
    const g = this.golfers[p];
    const b = this.balls[p];
    if (!g || !b) return;
    if (!S.swingActive(this.swing) && !this.turnLock && !this.waiting) {
      const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 0.25 : 1;
      let d = 0;
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) d -= 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) d += 1;
      if (d) {
        const delta = d * 0.9 * fine * dt;
        this.aims[p] = relativeBearing(this.aims[p] + delta, 0);
        this._orientStep('aim', Math.abs(delta));
      }
    }
    if (!g.hopping) g.placeAt(g.addressPose({ x: b.p[0], y: b.p[1] - (b.radius - PHYS.ballRadius), z: b.p[2] }, this.aims[p]));
    if (S.swingActive(this.swing)) {
      if (this.swing.source === 'space') S.spaceTick(this.swing, performance.now());
      g.setSwing(-Math.min(1.3, this.swing.backswing) * THETA_MAX[this.clubs[p]]);
    } else if (this.remotePose && this.time - this.remotePose.at < 0.6) {
      // Smooth network steps on the display only. The phone still owns impact.
      const target = -this.remotePose.backswing * THETA_MAX[this.clubs[p]];
      g.setSwing(g.theta + (target - g.theta) * (1 - Math.exp(-50 * dt)));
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
    const remote = this.remotePose && this.time - this.remotePose.at < 0.6;
    const power = live ? clamp(this.swing.backswing, 0.02, 1.1) : remote ? clamp(this.remotePose.backswing, 0.02, 1.1) : 1;
    const mods = K.previewModifiers(this.perks, m.holeIndex, p);
    const putter = club.id === 'putter';
    const hasFan = !putter && this.hole.drafts.some((d) => d.shape === 'fan');
    const windTime = hasFan ? Math.floor(this.time * 5) / 5 : 0;
    const key = `${b.p.map((v) => v.toFixed(2)).join(',')}|${this.aims[p].toFixed(3)}|${club.id}|${power.toFixed(2)}|${mods.powerMult}|${mods.radius}|${mods.bounce}|${windTime}`;
    if (key === this.preview.key) return;
    if (this.time - this.preview.at < 0.05 && (live || remote)) return;
    this.preview.key = key;
    this.preview.at = this.time;
    const r = simulate(this.world, b.p, launchVelocity(club, this.aims[p], power, 0, { mult: mods.powerMult }), { record: true, every: putter ? 3 : 2, until: putter ? null : 'land', maxTime: putter ? 8 : 6, radius: mods.radius || b.radius, bounce: mods.bounce, bite: club.bite || 1, windTime });
    let pts = r.path || [];
    // Show the complete roll on the green, including any break.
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
    this.preview.draft = r.ball.windInfluenced;
    this.preview.power = power;
    this.preview.mult = mods.powerMult;
    this.preview.slope = this.hole.colliders.some((c) => c.type === 'heightfield');
    this.landRing.position.set(land[0], land[1] - (mods.radius || b.radius) + 0.012, land[2]);
    this.landRing.material.color.setHex(r.ceilingHit ? 0xff5a4a : (putter ? 0x9ad1ff : 0xffffff));
    this.previewLine.material.color.setHex(r.ceilingHit ? 0xff8a7a : 0xffffff);
  }

  _syncBalls(dt) {
    const m = this.match;
    this.balls?.forEach((b, i) => {
      const mesh = this.ballMeshes[i];
      if (!mesh) return;
      if (b.drop) {
        b.drop.t += dt;
        const u = clamp(b.drop.t / 0.45, 0, 1);
        b.p = [b.drop.from[0] + (b.drop.to[0] - b.drop.from[0]) * u, b.drop.from[1] + (b.drop.to[1] - b.drop.from[1]) * u * u, b.drop.from[2] + (b.drop.to[2] - b.drop.from[2]) * u];
        if (u >= 1) { b.drop = null; b.visible = false; }
      }
      // Holed balls are parked out of play (and out of collision: only the live ball simulates).
      const show = Boolean(m) && b.visible && !(b.holed && !b.drop);
      mesh.grp.visible = show;
      mesh.ring.visible = show && !this.sim?.moving;
      mesh.shadow.visible = show;
      if (!show) return;
      const r = b.radius || PHYS.ballRadius;
      const k = r / PHYS.ballRadius;
      mesh.grp.position.set(b.p[0], b.p[1], b.p[2]);
      mesh.grp.scale.setScalar(k * 1.16);

      const gy = this.sim?.player === i && this.sim.moving ? groundHeight(this.world, b.p[0], b.p[2], b.p[1]) : b.p[1] - r;
      const hgt = Number.isFinite(gy) ? b.p[1] - r - gy : 0;
      mesh.shadow.position.set(b.p[0], (Number.isFinite(gy) ? gy : 0) + 0.006, b.p[2]);
      mesh.shadow.scale.setScalar((1 + hgt * 0.25) * k);
      mesh.shadow.material.opacity = clamp(0.38 - hgt * 0.06, 0.08, 0.38);
      mesh.ring.position.set(b.p[0], b.p[1] - r + 0.008, b.p[2]);
      mesh.ring.scale.setScalar(k);
    });
    const aiming = m && m.phase === 'aim' && !this.strokeAnim && !this.introCam;
    const p = m?.activePlayer ?? 0;
    const b = this.balls?.[p];
    const pp = this.party[p];
    this.chevron.visible = Boolean(aiming && b && pp);
    if (aiming && b && pp) {
      const dist = this.camera.position.distanceTo(this.tmpV.set(b.p[0], b.p[1], b.p[2]));
      const s = clamp(dist * 0.12, 0.6, 6);
      this.chevron.scale.setScalar(s);
      this.chevron.position.set(b.p[0], b.p[1] + 0.14 * s + Math.sin(this.time * 4) * 0.02 * s, b.p[2]);
      this.chevron.quaternion.copy(this.camera.quaternion);
      this.chevron.material.color.setHex(SEAT_LOOKS[pp.look % 8].color);
    }
    this.previewLine.visible = Boolean(aiming);
    this.landRing.visible = Boolean(aiming && this.preview.land);
  }

  _animateDoors(dt) {
    if (!this.art) return;
    for (const d of Object.values(this.art.doors || {})) {
      if (Math.abs(d.open - d.target) > 0.001) { d.open += Math.sign(d.target - d.open) * Math.min(Math.abs(d.target - d.open), dt / 1.4); d.apply(); }
    }
  }

  /* ── camera ────────────────────────────────────────────────────────────── */

  _updateCamera(dt, snap = false) {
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
      this._applyCamera(dt);
      return;
    } else if (c.mode === 'script' && c.script) {
      const s = c.script;
      s.t += dt;
      const u = clamp(s.t / s.dur, 0, 1);
      const travel = reduced ? 1 : ease((u - 0.37) / 0.63);
      if (u < 0.37 && !reduced) c.pos.lerpVectors(s.from.pos, s.above, ease(u / 0.37));
      else c.pos.lerpVectors(s.above, s.to.pos, travel);
      c.look.lerpVectors(s.from.look, s.to.look, travel);
      this._applyCamera(dt);
      if (s.t >= s.dur) { c.script = null; c.mode = 'free'; s.done?.(); }
      return;
    } else if (m && (c.mode === 'address' || c.mode === 'swing') && this.balls[m.activePlayer]) {
      const p = m.activePlayer;
      const b = this.balls[p];
      const aim = this.aims[p];
      const fx = Math.sin(aim), fz = -Math.cos(aim);
      const rx = Math.cos(aim), rz = Math.sin(aim);
      const putt = this.clubs[p] === 'putter';
      const deskView = this.doodle && !putt;
      const back = putt ? 1.9 : deskView ? 3.65 : 2.8;
      const side = putt ? 0.2 : deskView ? -0.19 : 0.3;
      const up = putt ? 0.85 : 1.3;
      const push = c.mode === 'swing' ? 0.85 : 1;
      const dx = -fx * back * push + rx * side, dz = -fz * back * push + rz * side;
      const lift = up * push - 0.20;
      // Rear tee rows and drop lies can put a wall behind the golfer. Keep
      // the whole sightline on the ball's side of it, including elevator doors.
      const probe = [0, 0, 0];
      let room = 1;
      for (let i = 2; i <= 24; i += 1) {
        const u = i / 24;
        probe[0] = b.p[0] + dx * u;
        probe[1] = b.p[1] + 0.20 + lift * u;
        probe[2] = b.p[2] + dz * u;
        if (insideSolid(this.world, probe, 0.14)) { room = (i - 1) / 24; break; }
      }
      c.tPos.set(b.p[0] + dx * room, b.p[1] + 0.20 + lift * room, b.p[2] + dz * room);
      const ahead = putt ? 2.6 : 4.0;
      c.tLook.set(b.p[0] + fx * ahead, b.p[1] + (deskView ? 0.52 : -0.15), b.p[2] + fz * ahead);
      rate = reduced ? 12 : 4;
    } else if (m && c.mode === 'overview' && this.balls[m.activePlayer]) {
      const p = m.activePlayer;
      const b = this.balls[p];
      const gp = this.hole.goalPoint;
      const mx = (b.p[0] + gp.x) / 2, mz = (b.p[2] + gp.z) / 2;
      const d = Math.hypot(gp.x - b.p[0], gp.z - b.p[2]);
      const fx = Math.sin(this.aims[p]), fz = -Math.cos(this.aims[p]);
      c.tPos.set(mx - fx * d * 0.35, d * 0.85 + 4, mz - fz * d * 0.35);
      c.tLook.set(mx, 0, mz);
      rate = reduced ? 10 : 2.6;
    } else if (c.mode === 'cup' || (c.mode === 'follow' && this.sim?.putt)) {
      // Track the roll from turf level, arcing sideways as the cup comes into view.
      // Use the same angle for a make and a lip-out so the camera never spoils the shot.
      const goal = this.hole.goalPoint;
      const drop = c.mode === 'cup';
      const [x, y, z] = drop ? [goal.x, goal.y, goal.z] : this.balls[this.sim.player].p;
      const near = clamp(1 - Math.hypot(goal.x - x, goal.z - z) / 3, 0, 1);
      const fx = c.heading.x, fz = c.heading.y;
      const back = 1.8 - near * 1.05;
      const side = 0.3 + near * 0.6;
      const ahead = 0.6 * (1 - near);
      c.tPos.set(x - fx * back - fz * side, y + (drop ? 0.86 : 0.47), z - fz * back + fx * side);
      c.tLook.set(x + fx * ahead, y, z + fz * ahead);
      rate = drop ? 4 : 9;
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
      if (s.grounded && hs < 2.2 && this.time - this.shotStartedAt > 0.8) c.mode = 'watch';
    } else if (c.mode === 'watch') {
      const b = this.sim ? this.balls[this.sim.player] : this.balls[m?.lastResolved?.player ?? 0];
      if (b) c.tLook.set(b.p[0], b.p[1], b.p[2]);
      rate = reduced ? 6 : 2.2;
      c.tPos.copy(c.pos);
    } else if (c.mode === 'result') {
      const gp = this.hole.goalPoint;
      const a = this.time * (reduced ? 0 : 0.25);
      c.tPos.set(gp.x + Math.sin(a) * 3.2, gp.y + 1.9, gp.z + Math.cos(a) * 3.2);
      c.tLook.set(gp.x, gp.y + 0.3, gp.z);
      rate = reduced ? 6 : 1.6;
    }
    c.pos.lerp(c.tPos, snap ? 1 : damp(rate, dt));
    c.look.lerp(c.tLook, snap ? 1 : damp(rate * 1.2, dt));
    this._applyCamera(dt);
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
    else if (m && this.balls[m.activePlayer]) focus = this.balls[m.activePlayer].p;
    if (this.scene_?.active) focus = this.scene_.focus?.() || focus;
    const fadeables = this.art.fadeables || [];
    const hits = new Set();
    if (focus) {
      const target = this.tmpV.set(focus[0], focus[1] + 0.2, focus[2]);
      const from = this.camera.position;
      const dir = target.clone().sub(from);
      const dist = dir.length();
      this.raycaster.set(from, dir.normalize());
      this.raycaster.far = dist - 0.25;
      for (const h of this.raycaster.intersectObjects(fadeables, false)) hits.add(h.object);
      this.raycaster.far = 1.2;
      for (const h of this.raycaster.intersectObjects(fadeables, false)) hits.add(h.object);
    }
    for (const f of fadeables) {
      const want = hits.has(f) ? 0.16 : 1;
      const mat = f.material;
      if (!mat || mat.opacity === undefined) continue;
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

  _callout(trigger, player = null) {
    const line = this.lines.callout(trigger);
    if (!line) return;
    this._showCaption('', line, null, 2600);
    this.room.event({ id: `${this.match?.matchId}:${trigger}:${this.match?.shotSeq}`, type: 'callout', trigger, text: line, who: player?.name || null });
  }

  _showCaption(who, line, playerIndex, ms) {
    this.caption(who, line, playerIndex);
    clearTimeout(this.captionTimer);
    if (ms) this.captionTimer = setTimeout(() => { if (!this.scene_?.active) this.caption('', ''); }, ms);
  }

  _banner(kicker, title, sub) {
    const el = this.el['golf-banner'];
    if (!el) return;
    el.innerHTML = `<p class="gb-kicker">${esc(kicker)}</p><h2>${esc(title)}</h2>${sub ? `<p class="gb-sub">${esc(sub)}</p>` : ''}`;
    el.hidden = false;
    // A banner supersedes any toast: the two share the top-centre of the screen.
    clearTimeout(this.toastTimer);
    this.el['golf-toast']?.classList.remove('show');
  }

  _hideBanner() { if (this.el['golf-banner']) this.el['golf-banner'].hidden = true; }

  caption(who, line, playerIndex = null) {
    const el = this.el['golf-caption'];
    if (!el) return;
    // Dialogue in scenes is always captioned; callouts follow the captions setting.
    if (!line || (!this.settings.captions && !this.scene_?.active)) { el.hidden = true; return; }
    el.hidden = false;
    const p = playerIndex === null || playerIndex === undefined ? null : this.party[playerIndex];
    el.dataset.player = p ? String(p.slot + 1) : '';
    el.style.setProperty('--speaker', p ? hexColor(SEAT_LOOKS[p.look % 8].color) : '');
    if (this.el['golf-caption-who']) this.el['golf-caption-who'].textContent = who;
    if (this.el['golf-caption-line']) this.el['golf-caption-line'].textContent = line;
  }

  _set(id, html) {
    if (this.hudCache[id] === html) return;
    this.hudCache[id] = html;
    const el = this.el[id];
    if (el) el.innerHTML = html;
  }

  _status() {
    if (this.match?.phase === 'timeout') return 'Waiting for the host to extend the shot timer';
    const status = this._playStatus();
    return this.match?.timerSeconds && this.match.phase === 'aim' && !this.waiting && !this.turnLock && !this.strokeAnim
      ? `${status} · ${Math.ceil(this.shotSeconds)}s`
      : status;
  }

  _playStatus() {
    const m = this.match;
    if (!m) return 'Waiting in the Meeting Room';
    if (this.scene_?.active) return 'Going up…';
    if (this.waiting) return `Waiting for ${this.party[this.waiting.player]?.name}…`;
    if (m.phase === 'matchOver') return 'Performance Review';
    if (m.phase === 'holeResult') return 'Hole complete';
    if (this.introCam || m.phase === 'intro') return 'Next hole';
    if (this.sim) return 'Ball in play';
    if (m.phase === 'aim') return this.practice ? 'Practice' : 'Ready to swing';
    return 'Ball in play';
  }

  _syncHud(force = false) {
    if (force) this.hudCache = {};
    const m = this.match;
    const h = this.hole;
    if (!m || !h || !this.el['golf-hud'] || !this.party.length) return;
    const p = m.activePlayer;
    const b = this.balls[p];
    if (!b) return;
    this._set('gh-num', `${m.holeIndex + 1}/${m.holes.length}`);
    this._set('gh-floor', String(h.floor));
    this._set('gh-name', esc(h.name));
    this._set('gh-par', `PAR ${h.par}`);
    const dist = Math.hypot(h.goalPoint.x - b.p[0], h.goalPoint.z - b.p[2]);
    const target = h.goal.pocket ? 'elevator pocket' : h.goal.type === 'cup' ? 'cup' : (h.goal.label || 'target').toLowerCase();
    this._set('gh-dist', `${formatDistance(dist)} to the ${target}`);
    const order = M.remainingOrder(m);
    const cards = this.party.map((pp, i) => {
      const cell = m.scores[i][m.holeIndex];
      const tot = M.playerTotals(m, i);
      const live = M.holeTotal(cell);
      let state = 'waiting';
      if (m.dnf[i]) state = 'departed';
      else if (cell.pickedUp) state = 'picked up';
      else if (cell.done) state = 'holed out';
      else if (i === p) state = this.sim?.player === i ? 'ball in play' : (S.swingActive(this.swing) || this.strokeAnim ? 'swinging' : this.practice ? 'practice' : 'thinking');
      else { const k = order.indexOf(i); state = k === 1 ? 'next' : k > 1 ? `up in ${k}` : 'waiting'; }
      const seat = pp.source === 'phone' ? (this.roster.seats || []).find((s) => s.seat === pp.seat) : null;
      const off = seat && !seat.connected;
      const runTot = tot.strokes + (cell.done ? 0 : live);
      return `<div class="gh-pcard${i === p && m.phase !== 'matchOver' ? ' up' : ''}${cell.done || m.dnf[i] ? ' done' : ''}${off ? ' off' : ''}" data-p="${pp.slot + 1}">
        ${swatch(pp.look, String(pp.slot + 1))}
        <div class="gh-pname"><b>${esc(pp.name)}</b><small>${off ? 'reconnecting…' : esc(state)}</small></div>
        <div class="gh-pnums"><span><b>${live}</b><small>hole</small></span><span><b>${runTot}</b><small>${M.formatRelative(tot.relative)}</small></span></div></div>`;
    }).join('');
    this._set('gh-players', cards);
    if (this.el['gh-players']) this.el['gh-players'].dataset.n = String(this.party.length);
    const sugKey = `${p}|${b.p.join(',')}|${this.aims[p].toFixed(2)}`;
    if (this._suggestCache?.key !== sugKey) this._suggestCache = { key: sugKey, id: this._suggest(b, this.aims[p]) };
    const suggested = this._suggestCache.id;
    const clubs = GOLF_CLUBS.map((c) => `<button type="button" data-club="${c.id}" class="${c.id === this.clubs[p] ? 'on' : ''}" aria-pressed="${c.id === this.clubs[p]}" title="${esc(c.object)} — ${esc(c.role)}"><kbd>${c.key}</kbd>${esc(c.name)}${c.id === suggested ? '<i>suggested</i>' : ''}</button>`).join('');
    this._set('gh-clubs', clubs);
    this._set('gh-lie', `Lie: <b>${esc(SURFACES[b.lie]?.label || 'Carpet')}</b>`);
    this._set('gh-suggest', esc(clubById(this.clubs[p]).role));
    const live = S.swingActive(this.swing) || this.swing.phase === 'committed';
    const remote = this.remotePose && this.time - this.remotePose.at < 0.6;
    const power = this.swing.phase === 'committed' && this.swing.spec ? this.swing.spec.power : (live ? this.swing.backswing : remote ? this.remotePose.backswing : (this.strokeAnim ? this.strokeAnim.power : 0));
    if (this.el['gh-fill']) {
      this.el['gh-fill'].style.height = `${clamp(power / 1.3, 0, 1) * 100}%`;
      this.el['gh-fill'].classList.toggle('over', power > 1);
    }
    this._set('gh-power', live || remote || this.strokeAnim ? `${Math.round(power * 100)}%` : (this.remoteArmed ? 'ARMED' : '—'));
    const club = clubById(this.clubs[p]);
    const marks = this._rangeMarks(club).map((r) => `<span style="bottom:${(r.p / 1.3) * 100}%"><i></i>${Math.round(r.p * 100)}% · ${formatDistance(r.total * (this.preview.mult || 1))}</span>`).join('');
    this._set('gh-marks', marks);
    const pv = this.preview;
    let carry = '';
    if (pv.land && m.phase === 'aim') {
      carry = `${club.id === 'putter' ? 'Roll line' : 'Carry'} ≈ <b>${formatDistance(pv.carry)}</b> at ${Math.round((pv.power || 1) * 100)}%`;
      const notes = [];
      if (pv.mult > 1) notes.push('2× power (Double Overtime)');
      if (K.previewModifiers(this.perks, m.holeIndex, p).big) notes.push('big ball');
      if (pv.draft) notes.push('airflow changes this shot');
      if (pv.slope) notes.push('slopes change the roll');
      if (Math.abs(pv.rise) > 0.15 && club.id !== 'putter') notes.push(pv.rise > 0 ? 'lands higher' : 'lands lower');
      notes.push(`${SURFACES[b.lie]?.label || 'Carpet'} lie`);
      carry += `<small>${notes.join(' · ')}</small>`;
    }
    if (this.hitStats?.[p]) carry += `<small>Last hit · ${esc(this.hitStats[p])}</small>`;
    this._set('gh-carry', carry);
    if (this.el['gh-practice']) this.el['gh-practice'].hidden = !this.practice;
    if (this.el['gh-btn-practice']) { this.el['gh-btn-practice'].setAttribute('aria-pressed', String(this.practice)); this.el['gh-btn-practice'].classList.toggle('on', this.practice); }
    if (this.el['gh-btn-view']) this.el['gh-btn-view'].setAttribute('aria-pressed', String(Boolean(this.overview)));
    if (this.el['gh-btn-grid']) this.el['gh-btn-grid'].setAttribute('aria-pressed', String(Boolean(this.grid)));
    const perk = K.perkStatus(this.perks, m.holeIndex, this.party.map((x) => x.name));
    this._set('gh-perk', perk ? `<b>${esc(perk.name)}</b><span>${esc(perk.text)}</span>` : '');
    if (this.el['gh-perk']) this.el['gh-perk'].hidden = !perk;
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
    let hint = '';
    const pp = this.party[p];
    if (this.introCam) hint = '<b>Click</b> / <b>Enter</b> skip the flyover';
    else if (m.phase === 'aim' && !this.strokeAnim) {
      hint = pp?.source === 'phone' && !S.swingActive(this.swing)
        ? `${esc(pp.name)} swings on their phone · host assist: hold mouse, pull down, push up · <b>Tab</b> scorecard`
        : S.swingActive(this.swing)
          ? (this.swing.source === 'space' ? 'Release <b>Space</b> to swing · <b>Esc</b> cancels' : 'Pull <b>down</b> to wind up, push <b>up</b> through the ball · release or <b>Esc</b> cancels')
          : '<b>A/D</b> aim (Shift fine) · <b>hold mouse</b>, pull down, push up · or hold <b>Space</b> · <b>1–5</b> club · <b>P</b> practice · <b>V</b> overview · <b>G</b> slope grid · <b>Tab</b> card';
    } else if (this.sim) hint = 'Ball in play…';
    else if (m.phase === 'cutscene') hint = '<b>Enter</b> / <b>S</b> skip scene';
    this._set('gh-hint', hint);
    const next = order[1] !== undefined && order[1] !== p ? this.party[order[1]]?.name : null;
    const turnTxt = m.phase === 'matchOver' ? 'PERFORMANCE REVIEW' : `${pp ? pp.name.toUpperCase() : ''} ${this.practice ? '· PRACTICE' : '· UP'}${next ? ` — next: ${next}` : ''}`;
    this._set('gh-turn', esc(turnTxt));
    if (this.el['gh-turn'] && pp) this.el['gh-turn'].style.setProperty('--seat', hexColor(SEAT_LOOKS[pp.look % 8].color));
    this._set('gh-status', esc(this._status()));
    if (this.el['golf-hud']) this.el['golf-hud'].dataset.phase = m.phase;
  }

  _rangeMarks(club) {
    this._ranges = this._ranges || {};
    if (this._ranges[club.id]) return this._ranges[club.id];
    const w = createWorld({ colliders: [{ type: 'box', c: [0, -0.5, -150], h: [80, 0.5, 300], surface: 'carpet' }] });
    const out = [0.25, 0.5, 0.75, 1].map((pw) => {
      const r = simulate(w, [0, PHYS.ballRadius, 0], launchVelocity(club, 0, pw, 0), { maxTime: 15, bite: club.bite || 1 });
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
    let verdict = '';
    if (over) {
      const firsts = res.totals.map((t, i) => (t.place === 1 ? this.party[i].name : null)).filter(Boolean);
      verdict = firsts.length > 1 ? `Tie for first: ${firsts.join(' & ')}` : firsts.length ? `${firsts[0]} wins` : '';
    }
    renderReview(el, { holes: m.holes.map((h, i) => ({ ...h, number: i + 1 })), party: this.party, cells: m.scores, totals: res.totals, over, current: m.holeIndex, page: this.reviewPage, verdict });
    el.onclick = (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      e.stopPropagation();
      this.audio.ui();
      const act = b.dataset.act;
      if (act === 'close') this._toggleCard(false);
      else if (act === 'page') { this.reviewPage = Number(b.dataset.page); this._renderCard(); }
      else if (act === 'rematch') this.restart();
      else if (act === 'meeting') { this.match = null; this._toggleCard(false); this._buildParty([]); this._loadHole(0); this._showMeeting(); }
      else if (act === 'clock-out') this._clockOut();
    };
  }

  /* ── room broadcast ────────────────────────────────────────────────────── */

  /** Acknowledged room state for every phone (throttled and de-duplicated by the room client). */
  _broadcast() {
    if (!this.room?.available) return;
    if (this.view === 'meeting') { this._broadcastLobby(); return; }
    const m = this.match;
    if (!m || !this.hole) return;
    const res = M.matchResult(m);
    const order = M.remainingOrder(m).map((i) => this.party[i]?.seat ?? null);
    const phase = this.view === 'orientation' ? 'orientation' : m.phase === 'matchOver' ? 'review' : this.introCam ? 'intro' : m.phase;
    const state = {
      matchId: m.matchId, phase, turn: m.turn, length: m.holes.length, holeIndex: m.holeIndex, holeCount: m.holes.length,
      hole: { number: m.holeIndex + 1, name: this.hole.name, par: this.hole.par, floor: this.hole.floor, pickupCap: M.pickupCap(m) },
      active: m.phase === 'aim' || m.phase === 'committed' || m.phase === 'moving' ? (this.party[m.activePlayer]?.seat ?? null) : null,
      order, status: this._status(),
      players: this.party.map((p, i) => {
        const c = m.scores[i][m.holeIndex];
        return { seat: p.seat, name: p.name, preset: p.preset, look: p.look, local: p.source === 'local', holeStrokes: M.holeTotal(c), penalties: c.penaltyStrokes, total: res.totals[i].strokes, relative: res.totals[i].relative, done: c.done, pickedUp: c.pickedUp, dnf: m.dnf[i], place: res.totals[i].place, tied: res.totals[i].tied };
      }),
      perk: K.perkStatus(this.perks, m.holeIndex, this.party.map((x) => x.name)),
      scene: this.scene_?.active ? { id: 'elevator' } : (this.fine && !this.fine.done ? { id: 'everything-is-fine' } : null),
    };
    if (phase === 'review') {
      state.review = {
        totals: this.party.map((p, i) => ({ seat: p.seat, name: p.name, total: res.totals[i].strokes, relative: res.totals[i].relative, place: res.totals[i].place, tied: res.totals[i].tied, dnf: res.totals[i].dnf })),
        rows: this.party.map((p, i) => ({ seat: p.seat, holes: m.scores[i].map((c, hi) => ({ strokes: c.shotsTaken, penalties: c.penaltyStrokes, par: m.holes[hi].par, name: m.holes[hi].name, pickedUp: c.pickedUp, done: c.done })) })),
      };
    }
    this.room.state(state);
    const clubs = GOLF_CLUBS.map((c) => ({ id: c.id, name: c.name, object: c.object, role: c.role, range: `up to ${formatDistance(this._rangeMarks(c)[3].total * (this.preview.mult || 1))} on carpet` }));
    this.party.forEach((p, i) => {
      if (p.seat === null || p.seat === undefined) return;
      const mine = i === m.activePlayer && m.phase === 'aim';
      const b = this.balls[i];
      const cell = m.scores[i][m.holeIndex];
      const perk = K.previewModifiers(this.perks, m.holeIndex, i);
      this.room.you(p.seat, {
        yourTurn: mine, canSwing: mine && this._canSwing(), practice: mine ? this.practice : false,
        club: this.clubs?.[i], clubs, suggested: mine ? this._suggestCache?.id : null,
        aimDeg: Math.round(((this.aims?.[i] || 0) * 180) / Math.PI), lie: SURFACES[b?.lie]?.label || 'Carpet',
        carry: mine && this.preview.land ? formatDistance(this.preview.carry) : null,
        carryNote: mine ? [this.preview.mult > 1 ? '2× power' : null, perk.big ? 'big ball' : null, this.preview.draft ? 'airflow changes this shot' : null].filter(Boolean).join(' · ') : null,
        lastHit: this.hitStats?.[i] || null,
        overview: mine ? Boolean(this.overview) : false, grid: Boolean(this.grid),
        holeStrokes: M.holeTotal(cell), done: cell.done, pickedUp: cell.pickedUp, dnf: m.dnf[i],
        perk: perk.powerMult > 1 ? '2× power this hole' : perk.big ? 'Big Promotion: big ball' : perk.fire ? 'Everything Is Fine: higher bounce' : null,
        matchId: m.matchId, turn: m.turn, hole: m.holeIndex,
        result: cell.done ? { text: cell.pickedUp ? 'Picked up' : scoreName(M.holeTotal(cell), this.hole.par), strokes: M.holeTotal(cell) } : null,
      });
    });
  }

  /* ── development-only observation hook (never shown in the normal UI) ─── */

  _devHook() {
    let dev = false;
    try { dev = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); } catch { dev = false; }
    if (!dev) return;
    const game = this;
    window.__golf = {
      game,
      state() {
        const m = game.match;
        return m ? {
          matchId: m.matchId, phase: m.phase, view: game.view, hole: m.holeIndex, holeId: game.hole?.id, courseIndex: game.hole?.index,
          holeCount: m.holes.length, active: m.activePlayer, turn: m.turn, dnf: [...m.dnf],
          party: game.party.map((p) => ({ name: p.name, seat: p.seat, source: p.source })),
          scores: m.scores.map((r) => r.map((c) => ({ ...c, total: M.holeTotal(c) }))),
          balls: game.balls.map((b) => ({ p: b.p.map((v) => +v.toFixed(3)), holed: b.holed, lie: b.lie, radius: b.radius })),
          moving: Boolean(game.sim), stroke: Boolean(game.strokeAnim), swing: game.swing.phase, practice: game.practice,
          scene: game.scene_ ? { active: game.scene_.active, t: game.scene_.t } : null, sceneState: [...m.sceneState],
          intro: Boolean(game.introCam), clubs: [...game.clubs], aims: game.aims.map((a) => +a.toFixed(3)),
          perk: K.perkStatus(game.perks, m.holeIndex), perkClaims: game.perks.claims, fine: Boolean(game.fine && !game.fine.done),
          waiting: game.waiting, log: m.log.slice(-12), result: m.result, orientStep: game.orient?.step ?? null,
        } : { phase: 'meeting', view: game.view, roster: game.roster, local: game.localSeats.length };
      },
      aimAt(x, z) { const b = game.balls[game.match.activePlayer]; game.aims[game.match.activePlayer] = bearingTo({ x: b.p[0], z: b.p[2] }, { x, z }); game.preview.key = ''; },
      setAim(a) { game.aims[game.match.activePlayer] = a; game.preview.key = ''; },
      setClub(id) { game._selectClub(id, true); },
      swing(power, accuracy = 0) {
        if (!game._canSwing()) return false;
        game.swing.phase = 'committed'; game.swing.backswing = power;
        game._swingStarted();
        game._commit({ power, accuracy, source: 'dev' });
        return true;
      },
      async plan() {
        const { planShot } = await import('/AhadHashmani/shared/golf-bot.js');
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
      addLocal(name) { game.localSeats.push({ seat: `local-dev-${game.localSeats.length}`, name, preset: 'new-hire', input: 'local' }); game._renderMeeting(); },
      start(opts = {}) { Object.assign(game.options, opts); game.begin(); },
      skipIntro() { game._skipIntro(); },
      skipScene() { game.scene_?.skip(); if (game.fine && !game.fine.done) game.fine.close(); },
      fast(k = 1) { game.timeScale = k; },
      forcePerk(perkId) { if (game.perks.plan) game.perks.plan.perkId = perkId; return game.perks.plan; },
    };
  }
}
