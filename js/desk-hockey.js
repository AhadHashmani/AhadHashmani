/**
 * Desk Air Hockey — the host for the exact phone-party-games AirHockeyGame.
 *
 * The sport file in party/airhockey.js is the upstream source with only its
 * import paths changed. This adapter gives it Paper League's phone relay,
 * seating, HUD and renderer. The game's own collision code, mallet physics,
 * scoring, AI and stall rule are untouched.
 */
import { Raycaster, Plane, Vector3 } from '/AhadHashmani/vendor/three.module.js';
import { AirHockeyGame } from './party/airhockey.js';
import { makeRenderer, fitCamera } from './party/arena.js';
import { sfx } from './party/audio.js';
import { MotionReader } from '/AhadHashmani/shared/motion.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));

export class DeskHockeyGame {
  constructor({ canvas, socket, players = [], onEnd = null }) {
    this.canvas = canvas;
    this.socket = socket;
    this.onEnd = onEnd;
    this.reported = false;
    this.players = players.filter((p) => Number.isInteger(p.slot));
    this.renderer = makeRenderer(canvas);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    this.readers = new Map();
    this.lastPacket = 0;
    this.lastPacketAt = new Map();
    this.phoneAt = new Map();
    this.keyboard = { aim: 0, lean: 0 };
    this.keys = new Set();
    this.paused = false;
    this.dead = false;
    this.time = 0;
    this.last = performance.now();

    this.ui = {
      hud: (html) => { if (this.el?.hud) this.el.hud.innerHTML = html; },
      toast: (big, small, ms) => this.toast(big, small, ms),
      prompt: (text) => {
        if (!this.el?.prompt) return;
        this.el.prompt.textContent = text === 'Tilt to move your mallet' ? 'Drag, tilt or use arrows' : text || '';
        this.el.prompt.classList.toggle('show', Boolean(text));
      },
    };
    this.net = {
      mode: (pid, name, hint, button, buttonHint) => {
        // One mode broadcast covers both seats; the phone decides what its
        // own button means from the mode name.
        this.socket?.emit('command', {
          type: 'mode', mode: 'hockey', name, hint, button, buttonHint,
        });
      },
      buzz: (pid, ms) => {
        const target = Number.isInteger(pid) ? pid : 0;
        const slot = this.players[target]?.slot ?? target;
        this.socket?.emit('feedback', { type: 'hit', target: slot });
      },
    };

    this.inner = new AirHockeyGame(this._makeContext());
    this.bind();
    this.resize();
    this.inner.enter();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  get el() {
    return {
      hud: $('hockey-hud'),
      prompt: $('hockey-prompt'),
      toast: $('hockey-toast'),
    };
  }

  toast(big, small, ms = 1600) {
    const el = this.el.toast;
    if (!el) return;
    el.innerHTML = `<b>${big || ''}</b>${small ? `<span>${small}</span>` : ''}`;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  _makeContext() {
    const game = this;
    return {
      humanCount: () => Math.max(1, game.players.length),
      seatOf: (pid) => game._seatOf(pid),
      seat: (index) => game._seat(index),
      net: game.net,
      ui: game.ui,
    };
  }

  phoneLive(slot) {
    return performance.now() - (this.phoneAt.get(slot) ?? -Infinity) < 900;
  }

  _reader(slot) {
    if (!this.readers.has(slot)) this.readers.set(slot, new MotionReader());
    return this.readers.get(slot);
  }

  _seat(index) {
    const player = this.players[index];
    const slot = Number.isInteger(player?.slot) ? player.slot : index;
    if (this.phoneLive(slot)) {
      const reader = this._reader(slot);
      return { pid: slot, aim: reader.aimX, lean: reader.aimY };
    }
    // The keyboard uses the exact same two axes as a phone, so the copied
    // mallet code cannot tell which one is driving it.
    if (index === 0) return { pid: 99, aim: this.keyboard.aim, lean: this.keyboard.lean };
    return null;
  }

  _seatOf(pid) {
    if (pid === 99) return 0;
    const index = this.players.findIndex((p) => p.slot === pid);
    return index >= 0 ? index : pid;
  }

  bind() {
    this.onMotion = (sample) => {
      if (this.dead || !sample) return;
      const slot = Number.isInteger(sample.slot) ? sample.slot : 0;
      const now = performance.now();
      const reader = this._reader(slot);
      // Touch uses the same two mallet axes, without sensor calibration.
      const touch = sample.mallet;
      if (Number.isFinite(touch?.aim) && Number.isFinite(touch?.lean)) {
        reader.aimX = clamp(touch.aim, -1, 1);
        reader.aimY = clamp(touch.lean, -1, 1);
        if (this._seatOf(slot) === 0) {
          this.keyboard.aim = reader.aimX;
          this.keyboard.lean = reader.aimY;
        }
      } else reader.update(sample, now);
      this.phoneAt.set(slot, now);
      this.lastPacket = now;
    };
    this.onCommand = (cmd) => {
      if (!cmd) return;
      if (cmd.type === 'recentre') this._reader(Number.isInteger(cmd.slot) ? cmd.slot : 0).recentre();
    };
    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);

    this.onKey = (e, down) => {
      if ($('view-hockey')?.hidden) return;
      const code = e.code;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS'].includes(code)) {
        e.preventDefault();
        if (down) this.keys.add(code);
        else this.keys.delete(code);
      }
    };
    this.onKeyDown = (e) => this.onKey(e, true);
    this.onKeyUp = (e) => this.onKey(e, false);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    // Project a drag onto the inclined table, so the mallet follows a
    // finger even when the table is narrower than the display.
    const ray = new Raycaster();
    const table = new Plane(new Vector3(0, 1, 0), 0);
    const point = new Vector3();
    this.originalTouchAction = this.canvas.style.touchAction;
    this.canvas.style.touchAction = 'none';
    this.onPointerMove = (e) => {
      if (!this.canvas.hasPointerCapture(e.pointerId) || this.paused) return;
      const rect = this.canvas.getBoundingClientRect();
      ray.setFromCamera({
        x: 2 * (e.clientX - rect.left) / rect.width - 1,
        y: 1 - 2 * (e.clientY - rect.top) / rect.height,
      }, this.inner.camera);
      if (!ray.ray.intersectPlane(table, point)) return;
      this.keyboard.aim = clamp(point.x / (0.5 - 0.062), -1, 1);
      this.keyboard.lean = clamp((0.5 - point.z) * 2 / (1 - 0.062), -1, 1);
    };
    this.onPointerDown = (e) => {
      if (!e.isPrimary) return;
      sfx.resume();
      this.canvas.setPointerCapture(e.pointerId);
      this.onPointerMove(e);
    };
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas?.addEventListener('pointerdown', this.onPointerDown);
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.renderer.setSize(w, h, false);
    // The upright table only needs its own width, even on narrow screens.
    fitCamera(this.inner.camera, w / h, .84);
    this.w = w;
    this.h = h;
  }

  setPaused(on) {
    this.paused = Boolean(on);
    if (!this.paused) this.last = performance.now();
  }

  loop(now) {
    if (this.dead) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.0005, (now - this.last) / 1000));
    this.last = now;
    if (!this.paused) {
      this.time += dt;
      const step = 3.2 * dt;
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) this.keyboard.aim = clamp(this.keyboard.aim - step, -1, 1);
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) this.keyboard.aim = clamp(this.keyboard.aim + step, -1, 1);
      if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) this.keyboard.lean = clamp(this.keyboard.lean + step, -1, 1);
      if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) this.keyboard.lean = clamp(this.keyboard.lean - step, -1, 1);
      this.inner.update(dt, this.time);
      // The copied game auto-restarts after its victory toast. Report the
      // finished match once, before that reset, so the locker gets the score.
      if (this.inner.over && !this.reported) {
        this.reported = true;
        this.onEnd?.({
          score: [...this.inner.score],
          duration: Math.max(1, Math.round(this.time)),
          twoPlayer: this.players.length > 1,
        });
      } else if (!this.inner.over && this.reported) {
        // The copied game auto-restarts into a fresh first-to-seven. Arm the
        // reporter again so the next table match is saved too.
        this.reported = false;
      }
    }
    this.renderer.render(this.inner.scene, this.inner.camera);
  }

  hud() {
    const score = this.inner?.score || [0, 0];
    return {
      game: 'air hockey',
      big: `${score[0]} – ${score[1]}`,
      small: `first to ${7}`,
      detail: 'Defend the near goal',
      progress: clamp(score[0] / 7, 0, 1),
    };
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    this.canvas.style.touchAction = this.originalTouchAction;
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas?.removeEventListener('pointerdown', this.onPointerDown);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    sfx.setVolume?.(0.55);
    this.renderer?.dispose?.();
    if (this.el.hud) this.el.hud.innerHTML = '';
  }
}
