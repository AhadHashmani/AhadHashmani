/**
 * The Long Crease on the TV: eight paper craft, one simulation, and a chase
 * camera per human seat (one, two side by side, or a 2×2 grid; with three the
 * fourth tile is the standings).
 *
 * The race itself is `shared/crease-race.js`. This file only feeds it input
 * (phones, keyboard), steps it on a fixed clock, and draws it: the folding
 * sheet, trails and wakes, staples, ducks, ink and the HUD.
 */
import * as THREE from '/vendor/three.module.js';
import { CreaseRace, ITEMS, TUNE, FORMS } from '/shared/crease-race.js';
import { course as loadCourse, WATER_Y } from '/shared/crease-course.js';
import { POSES, foldAngles, foldBlend } from '/shared/paper-craft.js';
import { buildWorld } from './world.js';
import { buildCraft, poseCraft, syncDamage, setCardstock, disposeCraft, Ribbon } from './craft.js';
import { RaceHud } from './hud.js';
import { normalizeKit, colorHex } from '/shared/locker.js';
import { trailColor } from '../locker-art.js';
import { Sfx } from '../juice.js';

const STEP = 1 / 60;
const DRIVE_STALE_MS = 650;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const ord = (n) => `${n}${['st', 'nd', 'rd'][((n + 90) % 100 - 10) % 10 - 1] || 'th'}`;

/** Viewport rectangles (CSS px, y down) for 1-4 seats; 3 seats leave a 4th tile. */
export function layoutViews(n, w, h) {
  if (n <= 1) return { views: [{ x: 0, y: 0, w, h }], spare: null };
  if (n === 2) return { views: [{ x: 0, y: 0, w: w / 2, h }, { x: w / 2, y: 0, w: w / 2, h }], spare: null };
  const q = [
    { x: 0, y: 0, w: w / 2, h: h / 2 },
    { x: w / 2, y: 0, w: w / 2, h: h / 2 },
    { x: 0, y: h / 2, w: w / 2, h: h / 2 },
    { x: w / 2, y: h / 2, w: w / 2, h: h / 2 },
  ];
  return { views: q.slice(0, n), spare: n === 3 ? q[3] : null };
}

export class CreaseGame {
  constructor({ canvas, socket, players = [], course = 'long-crease', onEnd, rng }) {
    this.canvas = canvas;
    this.socket = socket;
    this.onEnd = onEnd;
    this.course = loadCourse(course);
    this.events = [];
    // A signed-in seat starts in its Locker plane colour (the race still keeps humans distinct).
    const seats = players.map((p) => (p.human && p.avatar?.kit ? { ...p, color: colorHex(normalizeKit(p.avatar.kit).plane.color) } : p));
    this.race = new CreaseRace({ course: this.course, seats, rng, onEvent: (e) => this.events.push(e) });
    // Only seats that started on a phone can drop to a bot; a keyboard seat stays.
    this.phoneSlots = new Set(players.filter((p) => p.human && p.phone).map((p) => p.slot));

    // A 2D layer over the WebGL canvas for the HUD.
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.className = 'crease-hud';
    Object.assign(this.hudCanvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' });
    canvas.parentElement.append(this.hudCanvas);
    this.overlay = new RaceHud(this.hudCanvas);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor('#d9e8ef');
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(this.course.graybox ? '#b9bdc4' : '#efe6d4', 160, 620);
    this.scene.add(new THREE.HemisphereLight('#fffaf0', '#a98f6c', 2.1));
    const sun = new THREE.DirectionalLight('#fff3dd', 1.6);
    sun.position.set(-80, 160, 60);
    this.scene.add(sun);

    this.world = buildWorld(this.course);
    this.scene.add(this.world.group);

    this.crafts = new Map();
    const boats = new Set();
    this.race.racers.forEach((r, i) => {
      const kit = r.human && r.avatar?.kit ? normalizeKit(r.avatar.kit) : null;
      // Two humans on the same boat colour: the second keeps their seat colour.
      let boat = kit ? colorHex(kit.boat.color) : null;
      if (boat && boats.has(boat)) boat = r.color;
      if (boat) boats.add(boat);
      const craft = buildCraft(r, i + 1, kit && { boatColor: boat, planeSticker: kit.plane.sticker, boatSticker: kit.boat.sticker, trail: kit.trail });
      this.crafts.set(r.slot, craft);
      this.scene.add(craft.root, craft.shadow, craft.trail.mesh);
    });

    // One view per human seat, in slot order.
    this.views = this.race.humans().sort((a, b) => a.slot - b.slot).map((r) => ({
      racer: r,
      cam: new THREE.PerspectiveCamera(62, 1, 0.3, 1100),
      pos: null,
      look: new THREE.Vector3(),
      fov: 62,
      shake: 0,
      banner: null,
      calc: null,
      reveal: null,
      rect: { x: 0, y: 0, w: 1, h: 1 },
    }));

    this.dyn = { staples: new Map(), ducks: new Map(), hazards: new Map() };
    this.particles = this.makeParticles(520);
    this.scene.add(this.particles.mesh);

    this.sfx = new Sfx();
    this.drive = new Map();
    this.keys = new Set();
    this.keyAt = 0;
    this.countdown = { text: null, at: 0 };
    this.time = 0;
    this.acc = 0;
    this.paused = false;
    this.ended = false;
    this.endAt = null;
    this.seatSentAt = 0;
    this.frameMs = 16.7;
    this.slowFor = 0;
    this.pixelScale = 1;
    this.v = new THREE.Vector3();

    this.bind();
    this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    // Read-only QA handle, like the other modes.
    window.__crease = this;
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── input ─────────────────────────────────────────────────────────── */

  bind() {
    const keySlot = () => this.views[0]?.racer.slot ?? 0;
    this.onKeyDown = (e) => {
      const k = e.key.toLowerCase();
      if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' ', 'a', 'd', 'w', 's', 'e', 'shift', 'f'].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.sfx.unlock();
      this.keys.add(k);
      this.keyAt = performance.now();
      if (k === 'e' || k === 'shift' || k === 'f') this.race.pressItem(keySlot());
    };
    this.onKeyUp = (e) => {
      this.keys.delete(e.key.toLowerCase());
      this.keyAt = performance.now();
    };
    this.onBlur = () => {
      this.keys.clear();
      this.race.release(keySlot());
    };
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    this.onCommand = (cmd) => {
      if (!cmd || !Number.isInteger(cmd.slot)) return;
      const r = this.race.racer(cmd.slot);
      if (!r || !r.human) return;
      if (cmd.type === 'drive') {
        this.drive.set(cmd.slot, performance.now());
        if (r.away) this.race.setAway(cmd.slot, false);
        this.race.setInput(cmd.slot, { steer: Number(cmd.steer) || 0, gas: Boolean(cmd.gas), brake: Boolean(cmd.brake) });
      } else if (cmd.type === 'race-item' || (cmd.type === 'button' && cmd.button === 'B')) {
        this.sfx.unlock();
        this.race.pressItem(cmd.slot);
      }
    };
    this.socket?.on('command', this.onCommand);
  }

  /** Phones present right now (from the relay). A seat whose phone is gone goes to a bot. */
  setPresence(phones = []) {
    const here = new Set(phones.map((p) => p.slot));
    for (const r of this.race.humans()) {
      if (!this.phoneSlots.has(r.slot)) continue;
      this.race.setAway(r.slot, !here.has(r.slot));
    }
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (this.paused) for (const r of this.race.humans()) this.race.release(r.slot);
  }

  readKeyboard() {
    const slot = this.views[0]?.racer.slot;
    if (slot === undefined) return;
    const held = this.keys.size > 0;
    if (!held && performance.now() - this.keyAt > 400) return;
    const k = this.keys;
    const steer = (k.has('arrowright') || k.has('d') ? 1 : 0) - (k.has('arrowleft') || k.has('a') ? 1 : 0);
    const gas = k.has('arrowup') || k.has('w');
    const brake = k.has('arrowdown') || k.has('s') || k.has(' ');
    this.race.setInput(slot, { steer, gas, brake });
  }

  /** A phone that stops talking must not keep its thumb on GAS. */
  dropStaleDrive() {
    const now = performance.now();
    for (const [slot, at] of this.drive) {
      if (now - at > DRIVE_STALE_MS) {
        this.race.release(slot);
        this.drive.delete(slot);
      }
    }
  }

  /* ── loop ──────────────────────────────────────────────────────────── */

  loop(now) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.frameMs = this.frameMs * 0.95 + dt * 1000 * 0.05;
    if (this.paused) {
      this.render();
      return;
    }
    this.readKeyboard();
    this.dropStaleDrive();
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 5) {
      this.race.step(STEP);
      this.acc -= STEP;
      steps += 1;
    }
    if (steps === 5) this.acc = 0;
    this.time += dt;
    for (const e of this.events.splice(0)) this.handle(e);
    this.update(dt);
    this.render();
    this.adapt(dt);
    this.sendSeats();
    if (this.ended && this.endAt !== null && this.time > this.endAt) this.finish();
  }

  /** Keep four views smooth on a laptop: drop resolution if frames run long. */
  adapt(dt) {
    if (this.frameMs > 21) this.slowFor += dt;
    else this.slowFor = Math.max(0, this.slowFor - dt * 0.5);
    if (this.slowFor > 2 && this.pixelScale > 0.6) {
      this.pixelScale = Math.max(0.6, this.pixelScale - 0.15);
      this.slowFor = 0;
      this.resize();
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(320, Math.round(rect.width));
    this.h = Math.max(240, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    // Three or four views: one CSS pixel per pixel is plenty from the sofa.
    const base = this.views.length >= 3 ? 1 : Math.min(dpr, 1.5);
    this.renderer.setPixelRatio(base * this.pixelScale);
    this.renderer.setSize(this.w, this.h, false);
    this.overlay.resize(this.w, this.h, Math.min(dpr, 2));
    const { views, spare } = layoutViews(this.views.length, this.w, this.h);
    this.views.forEach((v, i) => { v.rect = views[i]; });
    this.spare = spare;
  }

  /* ── events ────────────────────────────────────────────────────────── */

  viewOf(slot) {
    return this.views.find((v) => v.racer.slot === slot) || null;
  }

  banner(slot, text, { sub = '', color = '#fffdf6', time = 1.4, big = false } = {}) {
    const v = this.viewOf(slot);
    if (!v) return;
    v.banner = { text, sub, color, at: this.race.t, until: this.race.t + time, big };
  }

  buzz(slot, type = 'hit') {
    if (this.race.racer(slot)?.human) this.socket?.emit('feedback', { type, target: slot });
  }

  sound(kind, near = true) {
    const s = this.sfx;
    if (!s.ready && kind !== 'count' && kind !== 'go') return;
    const vol = near ? 1 : 0.4;
    switch (kind) {
      case 'count': s.tone({ type: 'triangle', from: 520, dur: 0.16, vol: 0.12 }); break;
      case 'go': s.chime([660, 990], { dur: 0.22, vol: 0.14 }); break;
      case 'fold': s.whoosh({ dur: 0.32, vol: 0.12 * vol, from: 1800, to: 500 }); break;
      case 'drift': s.whoosh({ dur: 0.22, vol: 0.06 * vol, from: 1200, to: 900 }); break;
      case 'surge': s.tone({ type: 'sawtooth', from: 220, to: 660, dur: 0.3, vol: 0.06 * vol }); break;
      case 'box': s.chime([880, 1320], { dur: 0.1, vol: 0.07 * vol }); break;
      case 'use': s.tone({ type: 'square', from: 420, to: 300, dur: 0.1, vol: 0.05 * vol }); break;
      case 'staple': s.tone({ type: 'square', from: 1800, to: 900, dur: 0.05, vol: 0.06 * vol }); break;
      case 'rip': s.whoosh({ dur: 0.18, vol: 0.1 * vol, from: 3200, to: 1400 }); break;
      case 'snip': s.tone({ type: 'square', from: 2400, to: 1200, dur: 0.06, vol: 0.06 * vol }); s.tone({ type: 'square', from: 2400, to: 1200, dur: 0.06, vol: 0.06 * vol, delay: 0.08 }); break;
      case 'shred': s.whoosh({ dur: 0.6, vol: 0.14 * vol, from: 400, to: 3000 }); break;
      case 'splash': s.whoosh({ dur: 0.45, vol: 0.12 * vol, from: 900, to: 160 }); break;
      case 'squeak':
        s.tone({ type: 'sine', from: 1300, to: 2300, dur: 0.12, vol: 0.2 });
        s.tone({ type: 'sine', from: 2300, to: 1500, dur: 0.16, vol: 0.18, delay: 0.11 });
        break;
      case 'ink': s.whoosh({ dur: 0.3, vol: 0.12, from: 300, to: 90 }); break;
      case 'finish': s.chime([660, 880, 1320], { dur: 0.2, vol: 0.12 }); break;
      case 'lap': s.chime([740, 990], { dur: 0.14, vol: 0.09 }); break;
      default: break;
    }
  }

  handle(e) {
    const slot = e.slot;
    const human = this.race.racer(slot)?.human;
    const craft = this.crafts.get(slot);
    const at = craft?.root.position;
    switch (e.type) {
      case 'count':
        this.countdown = { text: String(e.value), at: this.time };
        this.sound('count');
        break;
      case 'go':
        this.countdown = { text: 'GO', at: this.time };
        this.sound('go');
        break;
      case 'fold':
        if (human) {
          this.banner(slot, e.to === 'boat' ? 'FOLD: BOAT' : 'FOLD: PLANE', { sub: e.first ? 'one sheet, new shape — keep steering' : '', color: e.to === 'boat' ? '#9fd8f0' : '#ffd978' });
          if (e.first) {
            const v = this.viewOf(slot);
            if (v) v.reveal = { at: this.race.t, dur: e.dur, dir: v.racer.x > 0 ? -1 : 1 };
          }
        }
        this.sound('fold', human);
        if (e.to === 'boat' && at) this.burst(at, 26, ['#ffffff', '#bfe8ff', '#7cc6e6'], 9, 0.7);
        break;
      case 'drift':
        if (human) this.sound('drift');
        break;
      case 'surge':
        if (human) this.banner(slot, ['NICE', 'GREAT', 'PERFECT'][e.tier - 1] + ' DRIFT', { color: ['#63c3e8', '#ffc94d', '#ff6a3d'][e.tier - 1], time: 0.9 });
        if (at) this.burst(at, 10 + e.tier * 8, [this.race.racer(slot).color, '#ffc94d', '#fffdf6'], 7, 0.5);
        this.sound('surge', human);
        break;
      case 'box':
        if (human) this.banner(slot, ITEMS[e.item].label.toUpperCase(), { sub: ITEMS[e.item].blurb, color: '#ffd978', time: 1.3 });
        this.sound('box', human);
        break;
      case 'use':
        this.sound(e.item === 'stapler' ? 'staple' : 'use', human);
        if (e.item === 'calc') this.makeCalc(slot);
        if (e.item === 'refold' && at) this.burst(at, 18, ['#fffdf6', '#ffc94d'], 6, 0.5);
        if (e.item === 'tape' && at) this.burst(at, 18, ['#f1df95', '#fffdf6'], 4, 0.6);
        if (e.item === 'fan' && human) this.banner(slot, 'DESK FAN', { sub: 'everyone behind blows sideways', color: '#9fd8f0', time: 1.1 });
        if (e.item === 'pen' && human) this.banner(slot, 'INK!', { sub: 'the leaders cannot see', color: '#9aa6ff', time: 1.1 });
        if (e.item === 'cardstock' && human) this.banner(slot, 'CARDSTOCK', { sub: 'thicker sheet, harder rams', color: '#e9c79a', time: 1.1 });
        if (e.item === 'glue' && human) this.banner(slot, 'GLUE', { sub: 'sticky drops behind you', color: '#fffdf6', time: 1.1 });
        break;
      case 'blocked':
        if (human) this.banner(slot, 'KEEP IT', { sub: e.why, color: '#ffd5c7', time: 2 });
        break;
      case 'stapled':
        if (human) this.banner(slot, 'STAPLED!', { sub: 'mash ITEM to peel free', color: '#ff8459', big: true, time: 1.4 });
        if (this.viewOf(slot)) this.viewOf(slot).shake = 0.6;
        this.buzz(slot);
        this.sound('staple', human);
        break;
      case 'peel':
        if (at) this.burst(at, 3, ['#fffdf6'], 3, 0.3);
        break;
      case 'break-free':
        if (human) this.banner(slot, 'FREE!', { color: '#6fb267', time: 0.8 });
        if (at) this.burst(at, 16, ['#c9ced8', '#fffdf6'], 7, 0.5);
        break;
      case 'snag':
        if (human) this.banner(slot, 'SNAGGED', { sub: 'a staple in the hull', color: '#ff8459' });
        this.buzz(slot);
        break;
      case 'snip':
        if (!e.miss && this.crafts.get(e.victim)) {
          const v = this.crafts.get(e.victim).root.position;
          this.burst(v, 12, [this.race.racer(e.victim).color, '#fffdf6'], 5, 0.6);
          if (this.race.racer(e.victim).human) this.banner(e.victim, 'SNIPPED', { sub: 'refolding the edge…', color: '#ff8459' });
          this.buzz(e.victim);
        } else if (human) {
          this.banner(slot, 'MISSED SNIP', { color: '#fffdf6', time: 0.8 });
        }
        this.sound('snip');
        break;
      case 'shredded':
        if (human) this.banner(slot, 'SHREDDED', { sub: 'hold on — refolding', color: '#ff8459', big: true, time: 1.6 });
        if (at) this.burst(at, 40, [this.race.racer(slot).color, '#fffdf6'], 6, 1.4, true);
        this.buzz(slot);
        this.sound('shred');
        break;
      case 'refolded':
        if (human) this.banner(slot, 'REFOLDED', { color: '#6fb267', time: 0.9 });
        if (craft) craft.pop = this.race.t;
        break;
      case 'pinned':
        if (human) this.banner(slot, 'PUSHPINS', { color: '#ff8459', time: 1 });
        this.buzz(slot);
        break;
      case 'glued':
        if (human) this.banner(slot, 'GLUED', { sub: 'sticky…', color: '#fffdf6', time: 1 });
        break;
      case 'fanned':
        if (human) this.banner(slot, 'WIND!', { sub: 'countersteer', color: '#9fd8f0', time: 1 });
        break;
      case 'inked':
        if (human) {
          this.banner(slot, 'SPLAT', { color: '#9aa6ff', time: 0.8 });
          this.sound('ink');
          this.buzz(slot);
        }
        break;
      case 'duck':
        if (human) this.banner(slot, 'DUCK LAUNCHED', { sub: 'it chases the boat ahead', color: '#ffd23f', time: 1.1 });
        break;
      case 'squeak':
        this.sound('squeak');
        if (at) this.burst(at, 18, ['#ffd23f', '#fffdf6'], 6, 0.6);
        if (human) this.banner(slot, 'SQUEAK!', { color: '#ffd23f', big: true, time: 1.1 });
        if (this.race.racer(e.by)?.human) this.banner(e.by, 'SQUEAK!', { sub: 'direct hit', color: '#ffd23f', time: 1.1 });
        this.buzz(slot);
        break;
      case 'rip':
        if (human) {
          this.buzz(slot);
          const v = this.viewOf(slot);
          if (v) v.shake = Math.max(v.shake, 0.25 + e.size);
        }
        if (at) this.burst(at, 5, [this.race.racer(slot).color, '#fffdf6'], 4, 0.4);
        this.sound('rip', human);
        break;
      case 'tape-strip':
        if (human && e.repaired > 0.01) this.banner(slot, 'PATCHED', { color: '#f1df95', time: 0.8 });
        if (at) this.burst(at, 8, ['#f1df95'], 3, 0.5);
        break;
      case 'healed':
        if (at) this.burst(at, 4, ['#fffdf6', '#b6e3a1'], 2, 0.5);
        break;
      case 'missed-gate':
        if (human) this.banner(slot, 'MISSED GATE', { sub: 'folding you back on', color: '#ff8459', big: true, time: 1.5 });
        break;
      case 'recover':
        if (human && e.why === 'stuck') this.banner(slot, 'BACK ON', { sub: 'refolded onto the line', color: '#fffdf6', time: 1.1 });
        break;
      case 'lap':
        if (human) this.banner(slot, e.final ? 'FINAL LAP' : `LAP ${e.lap}`, { color: e.final ? '#ff8459' : '#ffd978', big: true, time: 1.4 });
        if (human) this.sound('lap');
        break;
      case 'finish':
        if (human) {
          this.banner(slot, `${ord(e.place)}!`, { sub: 'finished', color: e.place === 1 ? '#ffc94d' : '#fffdf6', big: true, time: 4 });
          this.sound('finish');
        }
        break;
      case 'away':
        this.banner(slot, 'PHONE DROPPED', { sub: 'a bot holds your seat until you rejoin', color: '#ffd5c7', time: 3 });
        break;
      case 'back':
        this.banner(slot, 'BACK IN CONTROL', { color: '#6fb267', time: 1.4 });
        break;
      case 'over':
        this.ended = true;
        this.endAt = this.time + 2.6;
        break;
      default:
        break;
    }
  }

  /* ── per-frame visuals ─────────────────────────────────────────────── */

  /** World position and attitude for a racer this frame. */
  attitude(r) {
    const c = this.course;
    const t = this.race.t;
    const f = c.frame(r.p, r.x);
    let boatness = r.form === 'boat' ? 1 : 0;
    let angles = POSES[r.form];
    if (r.fold) {
      const k = clamp((t - r.fold.at) / r.fold.dur, 0, 1);
      angles = foldAngles(r.fold.from, r.fold.to, k);
      const b = foldBlend(k);
      boatness = r.fold.to === 'boat' ? b : 1 - b;
    }
    let y = f.y;
    const water = c.surfaceAt(r.p) === 'water' && !c.onRamp(r.p);
    if (water) y = WATER_Y;
    // The updraft lifts the paper; planes bob a little, boats ride the swell.
    const zone = c.zoneAt(r.p, r.x);
    if (zone?.lift && r.form === 'plane') {
      const d = c.dividerAt(r.p);
      y += zone.lift * (d ? d.grow : 0);
    }
    y += boatness > 0.5 ? Math.sin(t * 3 + r.index) * 0.06 : Math.sin(t * 1.7 + r.index) * 0.18;
    const heading = f.heading + r.psi;
    let roll = -r.steer * 0.42 * (1 - boatness) - r.steer * 0.1 * boatness;
    let yawExtra = 0;
    if (r.drift) {
      // A plane banks hard onto its wing; a boat swings its stern out.
      roll = -r.drift.dir * (1.05 * (1 - boatness) + 0.16 * boatness);
      yawExtra = r.drift.dir * 0.48 * boatness + r.drift.dir * 0.12 * (1 - boatness);
    }
    if (t < r.spinUntil) yawExtra += ((t - r.spinAt) / TUNE.duckSpin) * Math.PI * 2;
    if (t < r.stapledUntil) roll += Math.sin(t * 38) * 0.06;
    if (t < r.snagUntil) yawExtra += r.snagDir * 0.35 * Math.sin(((r.snagUntil - t) / TUNE.snagTime) * Math.PI);
    const pitch = Math.atan(f.slope) * (water ? 0.2 : 1);
    return { f, y, heading, roll, pitch, yawExtra, boatness, angles, water };
  }

  update(dt) {
    const t = this.race.t;
    this.world.update(this.time, this.race);
    for (const r of this.race.racers) {
      const craft = this.crafts.get(r.slot);
      const a = this.attitude(r);
      craft.att = a;
      craft.root.position.set(a.f.x, a.y, a.f.z);
      craft.root.rotation.y = -a.heading;
      craft.roll = damp(craft.roll || 0, a.roll, 8, dt);
      craft.body.rotation.set(a.pitch, -a.yawExtra, craft.roll);
      poseCraft(craft, a.angles, a.boatness);
      // Shredded: the craft is strips; then a comic refold pops it back.
      const shredded = t < r.shreddedUntil;
      craft.body.visible = !shredded && !(t < r.recoverUntil && Math.floor(t * 12) % 2 === 0);
      let s = 1;
      if (craft.pop !== undefined && t - craft.pop < 0.5) s = 1 + Math.sin(((t - craft.pop) / 0.5) * Math.PI) * 0.35;
      if (t < r.cardUntil) s *= 1.12;
      craft.body.scale.setScalar(s);
      setCardstock(craft, t < r.cardUntil);
      // A clipped edge: the tip on that side is cut short until it refolds.
      const clip = t < r.clipUntil ? Math.min(1, (r.clipUntil - t) / 0.6) : 0;
      craft.pivots[r.clipSide || 1].tip.scale.set(1 - clip * 0.7, 1, 1 - clip * 0.4);
      craft.staple.visible = t < r.stapledUntil;
      craft.stapler.visible = r.item?.kind === 'stapler';
      if (craft.stapler.visible) {
        const drop = clamp((t - r.itemAt) / 0.35, 0, 1);
        craft.stapler.position.y = 0.7 + (1 - drop) * 2.4;
      }
      syncDamage(craft, r);
      // Shadow on the bench or the water.
      const ground = a.water || this.course.surfaceAt(r.p) === 'water' ? WATER_Y + 0.03 : 0.05;
      const above = Math.max(0, a.y - ground);
      craft.shadow.position.set(a.f.x, ground, a.f.z);
      craft.shadow.scale.setScalar(1 + above * 0.03);
      craft.shadow.material.opacity = clamp(0.6 - above * 0.014, 0.12, 0.6);
      craft.shadow.visible = !shredded;
      this.trail(craft, r, a, dt);
      if (shredded && Math.random() < dt * 24) this.burst(craft.root.position, 1, [r.color, '#fffdf6'], 2, 1.2, true);
      if (t < r.fanUntil && Math.random() < dt * 30) this.burst(craft.root.position, 1, ['#e6f6ff'], 5, 0.5, false, r.fanPush);
      if (t < r.surgeUntil && Math.random() < dt * 30) this.burst(craft.root.position, 1, ['#ffc94d', r.color], 2, 0.4);
      if (a.boatness > 0.5 && r.v > 8 && Math.random() < dt * (r.drift ? 60 : 14)) this.burst(craft.root.position, 1, ['#ffffff', '#cdeefc'], r.drift ? 5 : 3, 0.5);
    }
    this.syncDynamic();
    this.stepParticles(dt);
    for (const v of this.views) this.camera(v, dt);
  }

  /** Ribbon trail for planes (curving through drifts), fanning wake for boats. */
  trail(craft, r, a, dt) {
    const h = craft.history;
    craft.historyAt += dt;
    const pos = craft.root.position;
    const yaw = a.heading + a.yawExtra;
    const fx = Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (craft.historyAt > 0.03) {
      craft.historyAt = 0;
      h.unshift({ x: pos.x - fx * 1.3, y: a.boatness > 0.5 ? WATER_Y + 0.05 : pos.y + 0.05, z: pos.z - fz * 1.3, rx: -fz, rz: fx, t: this.race.t, drift: Boolean(r.drift), boat: a.boatness > 0.5, surge: this.race.t < r.surgeUntil });
      if (h.length > craft.trail.count) h.length = craft.trail.count;
    }
    const now = this.race.t;
    const pts = h.map((p) => {
      const age = now - p.t;
      const w = p.boat ? (0.3 + age * (p.drift ? 2.6 : 1.5)) : p.drift ? 0.32 : 0.09;
      return [p.x - p.rx * w, p.y, p.z - p.rz * w, p.x + p.rx * w, p.y, p.z + p.rz * w];
    });
    if (pts.length) craft.trail.set(pts);
    craft.trail.mesh.visible = pts.length > 2 && r.v > 4;
    // Surge and drift colours are feedback and win; otherwise the plane flies its Locker trail.
    const style = !h[0]?.boat && craft.trailStyle ? trailColor(craft.trailStyle, this.race.t) : '#ffffff';
    craft.trail.mat.color.set(h[0]?.surge ? '#ffc94d' : h[0]?.drift && !h[0]?.boat ? r.color : style);
    craft.trail.mat.opacity = h[0]?.boat ? 0.6 : 0.55;
  }

  /** Staples in flight, ducks paddling, shredders, pins and glue on the lane. */
  syncDynamic() {
    const c = this.course;
    const sync = (map, list, make, place) => {
      const seen = new Set();
      for (const item of list) {
        seen.add(item.id);
        let mesh = map.get(item.id);
        if (!mesh) {
          mesh = make(item);
          map.set(item.id, mesh);
          this.scene.add(mesh);
        }
        place(mesh, item);
      }
      for (const [id, mesh] of map) {
        if (seen.has(id)) continue;
        this.scene.remove(mesh);
        map.delete(id);
      }
    };
    const yAt = (p, lift = 0) => (c.surfaceAt(p) === 'water' && !c.onRamp(p) ? WATER_Y + lift : c.heightAt(p) + lift);
    const t = this.race.t;
    sync(this.dyn.staples, this.race.staples, () => this.stapleMesh(), (m, s) => {
      const f = c.frame(s.p, s.x);
      m.position.set(f.x, yAt(s.p, 0.5), f.z);
      m.rotation.y = -f.heading;
    });
    sync(this.dyn.ducks, this.race.ducks, () => this.duckMesh(), (m, d) => {
      const f = c.frame(d.p, d.x);
      m.position.set(f.x, WATER_Y + 0.15 + Math.abs(Math.sin(t * 14)) * 0.12, f.z);
      m.rotation.y = -f.heading;
      m.rotation.z = Math.sin(t * 14) * 0.15;
      m.scale.setScalar(1 + Math.min(0.4, (d.v - 18) * 0.01));
    });
    sync(this.dyn.hazards, this.race.hazards, (hz) => this.hazardMesh(hz), (m, hz) => {
      const f = c.frame(hz.p, hz.x);
      m.position.set(f.x, yAt(hz.p, hz.kind === 'glue' ? -0.9 : 0), f.z);
      m.rotation.y = -f.heading;
      if (hz.kind === 'shredder') m.children[1].position.y = 0.2 + Math.sin(t * 10) * 0.04;
    });
  }

  stapleMesh() {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: '#dfe3ea' });
    for (const x of [-0.25, 0.25]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.5), mat);
      leg.position.set(x, 0, 0.2);
      g.add(leg);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.08, 0.08), mat);
    g.add(bar);
    g.scale.setScalar(1.6);
    return g;
  }

  duckMesh() {
    const g = new THREE.Group();
    const yellow = new THREE.MeshLambertMaterial({ color: '#ffd23f' });
    const bodyM = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 8), yellow);
    bodyM.scale.set(1, 0.7, 1.25);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), yellow);
    head.position.set(0, 0.75, -0.55);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.45, 8), new THREE.MeshLambertMaterial({ color: '#f08a24' }));
    beak.rotation.x = -Math.PI / 2;
    beak.position.set(0, 0.7, -1.05);
    const eyeM = new THREE.MeshBasicMaterial({ color: '#2a2b3d' });
    for (const x of [-0.2, 0.2]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), eyeM);
      eye.position.set(x, 0.88, -0.92);
      g.add(eye);
    }
    g.add(bodyM, head, beak);
    return g;
  }

  hazardMesh(hz) {
    const g = new THREE.Group();
    if (hz.kind === 'shredder') {
      const bodyM = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.2, 2.2), new THREE.MeshLambertMaterial({ color: '#4b5160' }));
      bodyM.position.y = 0.4;
      const teeth = new THREE.Group();
      const steel = new THREE.MeshLambertMaterial({ color: '#c9ced8' });
      for (let i = 0; i < 7; i += 1) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 4), steel);
        tooth.position.set(-1.2 + i * 0.4, -0.85, -1.15);
        tooth.rotation.x = Math.PI;
        teeth.add(tooth);
      }
      const warn = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.3, 2.25), new THREE.MeshLambertMaterial({ color: '#ffc94d' }));
      warn.position.y = 1.55;
      g.add(bodyM, teeth, warn);
    } else if (hz.kind === 'pins') {
      const colors = ['#e4572e', '#2f7fd8', '#3aa676', '#f2b134'];
      const steel = new THREE.MeshLambertMaterial({ color: '#c9ced8' });
      for (let i = 0; i < 9; i += 1) {
        const x = -hz.w / 2 + (i / 8) * hz.w + (Math.random() - 0.5) * 0.4;
        const z = (Math.random() - 0.5) * 1.6;
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.7, 4), steel);
        pin.position.set(x, 0.05, z);
        const head = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.3, 10), new THREE.MeshLambertMaterial({ color: colors[i % 4] }));
        head.position.set(x, 0.5, z);
        g.add(pin, head);
      }
    } else {
      const blob = new THREE.Mesh(new THREE.CircleGeometry(hz.r, 14), new THREE.MeshLambertMaterial({ color: '#fbfbf2', transparent: true, opacity: 0.88 }));
      blob.rotation.x = -Math.PI / 2;
      blob.scale.set(1, 0.6 + Math.random() * 0.4, 1);
      g.add(blob);
    }
    return g;
  }

  /** The CALC line: the fastest usable line ahead, shown only on its owner's view. */
  makeCalc(slot) {
    const v = this.viewOf(slot);
    const r = this.race.racer(slot);
    if (!v || !r.calcLine) return;
    if (v.calc) {
      this.scene.remove(v.calc.mesh);
      v.calc.geo.dispose();
    }
    const c = this.course;
    const pts = r.calcLine;
    const ribbon = new Ribbon(pts.length, '#7be07b');
    ribbon.mat.map = null;
    ribbon.mat.opacity = 0.75;
    ribbon.mat.needsUpdate = true;
    ribbon.set(pts.map((p) => {
      const f = c.frame(p.s, p.x);
      const wet = c.surfaceAt(p.s) === 'water' && !c.onRamp(p.s);
      const y = (wet ? WATER_Y : c.heightAt(p.s)) + 0.2;
      return [f.x + f.rx * 0.6, y, f.z + f.rz * 0.6, f.x - f.rx * 0.6, y, f.z - f.rz * 0.6];
    }));
    ribbon.mesh.visible = false;
    this.scene.add(ribbon.mesh);
    v.calc = ribbon;
  }

  camera(v, dt) {
    const r = v.racer;
    const craft = this.crafts.get(r.slot);
    const a = craft.att;
    const pos = craft.root.position;
    const t = this.race.t;
    // Follow mostly the course direction, so a drift's slide stays visible.
    const follow = r.drift ? 0.25 : 0.6;
    const yaw = a.f.heading + r.psi * follow;
    const fx = Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const dist = 7.8 - a.boatness * 1.2;
    const up = 2.8 - a.boatness * 0.5 + Math.max(0, -a.pitch) * 2;
    let ox = -fx * dist;
    let oz = -fz * dist;
    // First fold: the camera swings round to show the sheet changing shape.
    if (v.reveal) {
      const k = (t - v.reveal.at) / v.reveal.dur;
      if (k >= 1.25) v.reveal = null;
      else {
        const swing = Math.sin(clamp(k / 1.25, 0, 1) * Math.PI) * 1.25 * v.reveal.dir;
        const c = Math.cos(swing);
        const s = Math.sin(swing);
        const nx = ox * c - oz * s;
        const nz = ox * s + oz * c;
        ox = nx * 0.8;
        oz = nz * 0.8;
      }
    }
    // Never park the camera inside a split's divider: keep it on the craft's route.
    const Fx = Math.sin(a.f.heading);
    const Fz = -Math.cos(a.f.heading);
    const dp = ox * Fx + oz * Fz;
    let dx = -ox * Fz + oz * Fx;
    const div = this.course.dividerAt(r.p + dp);
    if (div && r.x >= div.hi) dx = Math.max(dx, div.hi + 0.6 - r.x);
    else if (div && r.x <= div.lo) dx = Math.min(dx, div.lo - 0.6 - r.x);
    ox = Fx * dp - Fz * dx;
    oz = Fz * dp + Fx * dx;
    const want = this.v.set(pos.x + ox, pos.y + up, pos.z + oz);
    const ground = (a.water ? WATER_Y : 0) + 1;
    want.y = Math.max(want.y, ground);
    if (!v.pos) v.pos = want.clone();
    const rate = v.reveal ? 5 : 7;
    v.pos.x = damp(v.pos.x, want.x, rate, dt);
    v.pos.y = damp(v.pos.y, want.y, rate * 0.8, dt);
    v.pos.z = damp(v.pos.z, want.z, rate, dt);
    const lx = pos.x + fx * 7;
    const ly = pos.y + 0.9;
    const lz = pos.z + fz * 7;
    v.look.set(damp(v.look.x || lx, lx, 12, dt), damp(v.look.y || ly, ly, 10, dt), damp(v.look.z || lz, lz, 12, dt));
    v.shake = Math.max(0, v.shake - dt * 1.6);
    const sh = v.shake * v.shake * 0.6;
    v.cam.position.set(v.pos.x + (Math.random() - 0.5) * sh, v.pos.y + (Math.random() - 0.5) * sh, v.pos.z + (Math.random() - 0.5) * sh);
    v.cam.lookAt(v.look);
    const top = FORMS[r.form].top;
    const want_fov = 60 + clamp(r.v / top, 0, 1.3) * 10 + (t < r.surgeUntil ? 5 : 0);
    v.fov = damp(v.fov, want_fov, 4, dt);
  }

  /* ── particles: paper confetti, spray, strips ──────────────────────── */

  makeParticles(n) {
    const geo = new THREE.PlaneGeometry(0.28, 0.2);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const color = new THREE.Color('#ffffff');
    for (let i = 0; i < n; i += 1) mesh.setColorAt(i, color);
    mesh.count = 0;
    return { mesh, list: [], n, m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), s: new THREE.Vector3(), p: new THREE.Vector3(), c: new THREE.Color() };
  }

  burst(at, count, colors, speed = 5, life = 0.6, strips = false, push = 0) {
    const P = this.particles;
    for (let i = 0; i < count; i += 1) {
      if (P.list.length >= P.n) P.list.shift();
      P.list.push({
        x: at.x, y: at.y + 0.3, z: at.z,
        vx: (Math.random() - 0.5) * speed + push * 0.6,
        vy: Math.random() * speed * 0.8,
        vz: (Math.random() - 0.5) * speed,
        rx: Math.random() * 6, ry: Math.random() * 6, spin: (Math.random() - 0.5) * 14,
        life, max: life,
        size: strips ? 1 : 0.6 + Math.random() * 0.8,
        strip: strips,
        color: colors[i % colors.length],
      });
    }
  }

  stepParticles(dt) {
    const P = this.particles;
    let i = 0;
    for (const p of P.list) {
      p.life -= dt;
      p.vy -= (p.strip ? 2.5 : 9) * dt;
      p.vx *= 1 - dt * 1.5;
      p.vz *= 1 - dt * 1.5;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rx += p.spin * dt;
      p.ry += p.spin * 0.7 * dt;
    }
    P.list = P.list.filter((p) => p.life > 0);
    for (const p of P.list) {
      const k = clamp(p.life / p.max, 0, 1);
      P.e.set(p.rx, p.ry, 0);
      P.q.setFromEuler(P.e);
      const sz = p.size * (0.4 + 0.6 * k);
      P.s.set(p.strip ? sz * 0.35 : sz, p.strip ? sz * 4 : sz, 1);
      P.m.compose(P.p.set(p.x, p.y, p.z), P.q, P.s);
      P.mesh.setMatrixAt(i, P.m);
      P.mesh.setColorAt(i, P.c.set(p.color));
      i += 1;
    }
    P.mesh.count = i;
    P.mesh.instanceMatrix.needsUpdate = true;
    if (P.mesh.instanceColor) P.mesh.instanceColor.needsUpdate = true;
  }

  /* ── render ────────────────────────────────────────────────────────── */

  render() {
    const R = this.renderer;
    const H = this.h;
    R.setScissorTest(true);
    if (this.spare) {
      R.setViewport(0, 0, this.w, this.h);
      R.setScissor(0, 0, this.w, this.h);
      R.clear();
    }
    for (const v of this.views) {
      const { x, y, w, h } = v.rect;
      R.setViewport(x, H - y - h, w, h);
      R.setScissor(x, H - y - h, w, h);
      v.cam.aspect = w / h;
      v.cam.fov = v.fov;
      v.cam.updateProjectionMatrix();
      // Own name hidden; far names hidden; CALC line only for its owner.
      for (const [slot, craft] of this.crafts) {
        const d = craft.root.position.distanceTo(v.cam.position);
        craft.label.visible = slot !== v.racer.slot && d < 150 && craft.body.visible !== false;
      }
      for (const o of this.views) if (o.calc) o.calc.mesh.visible = o === v && this.race.t < v.racer.calcUntil;
      R.render(this.scene, v.cam);
    }
    R.setScissorTest(false);
    this.drawHud();
  }

  drawHud() {
    const hud = this.overlay;
    hud.begin();
    // Four seats share the centre with the minimap: corner HUD bits step aside.
    hud.hole = this.views.length === 4 ? 76 : 0;
    for (const v of this.views) hud.view(v.rect, v, this.race);
    if (this.spare) hud.standings(this.spare, this.race, this.course);
    else if (this.views.length === 1) hud.minimap(this.w - 120, this.h * 0.5, 150, this.race, this.course);
    else hud.minimap(this.w / 2, this.h / 2, 104, this.race, this.course);
    // Dividers between seats: a hard paper edge.
    const g = hud.g;
    g.fillStyle = '#2a2b3d';
    if (this.views.length >= 2) g.fillRect(this.w / 2 - 2, 0, 4, this.h);
    if (this.views.length >= 3) g.fillRect(0, this.h / 2 - 2, this.w, 4);
    const cd = this.countdown;
    if (cd.text && this.time - cd.at < 0.9) hud.countdown(cd.text, 1 - (this.time - cd.at) / 0.9);
    if (this.paused) hud.finish('PAUSED');
  }

  /** Tell each phone what its ITEM button means and where it stands. */
  sendSeats() {
    if (!this.socket || this.time - this.seatSentAt < 0.25) return;
    this.seatSentAt = this.time;
    const t = this.race.t;
    for (const r of this.race.humans()) {
      if (!this.phoneSlots.has(r.slot)) continue;
      const place = r.finishedAt !== null ? r.place : this.race.placeOf(r);
      this.socket.emit('command', {
        type: 'race-seat',
        target: r.slot,
        item: r.item?.kind || null,
        itemLabel: r.item ? ITEMS[r.item.kind].label : null,
        count: r.item?.count || 0,
        stapled: t < r.stapledUntil,
        blocked: t - r.blockedAt < 2.5 ? r.blockedWhy : null,
        place,
        of: this.race.racers.length,
        lap: Math.min(this.race.laps, r.lap),
        laps: this.race.laps,
        finished: r.finishedAt !== null,
        progress: clamp(r.p / (this.course.length * this.race.laps), 0, 1),
        tip: this.race.state === 'countdown' ? 'hold GAS for a rolling start' : r.drift ? 'straighten + let go of BRAKE' : '',
      });
    }
  }

  finish() {
    if (this.done) return;
    this.done = true;
    const humans = this.race.humans().sort((a, b) => a.slot - b.slot);
    const lead = humans[0] || this.race.racers[0];
    const summary = this.race.summary(lead.slot);
    summary.seats = humans.map((r) => ({ slot: r.slot, result: this.race.summary(r.slot) }));
    summary.humans = humans.map((r) => ({ slot: r.slot, name: r.name, place: r.place }));
    if (this.onEnd) this.onEnd(summary);
  }

  /** The phone HUD goes out per seat (`race-seat`), not as the shared broadcast. */
  hud() {
    return null;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.observer?.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.socket?.off?.('command', this.onCommand);
    for (const craft of this.crafts.values()) disposeCraft(craft);
    this.scene.traverse((n) => {
      if (n.geometry) n.geometry.dispose();
    });
    this.renderer.dispose();
    this.hudCanvas.remove();
    this.sfx.close();
    if (window.__crease === this) window.__crease = null;
  }
}
