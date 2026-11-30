/**
 * Tennis on the big screen.
 *
 * The rules live in /shared/tennis.js and know nothing about pixels; this file
 * owns the camera, the paper, the input and the noise. The court is projected
 * with a small pinhole camera computed once per resize, so everything drawn in
 * metres lands in the right place at any window size.
 */
import { TennisMatch, COURT } from '/shared/tennis.js';
import { MotionReader, strokeFromSwing, kindFromSwing } from '/shared/motion.js';
import { drawAvatar, idlePose, swingPose, paletteOf } from './avatar.js';
import { glow, paperGrain } from './paper.js';

// Solved numerically for a 16:9 view: the near baseline sits just off the
// bottom edge, the far baseline high on the screen, and the whole court fits
// the width at 64%.
const CAM = { h: 8, z: -24, pitch: 0.34, focal: 2.05 };

const INK = '#232733';
const PAPER = '#f8f2e2';
const ACCENT = '#e4572e';

/** Every prop in the scene is a flat polygon: one material, folded. */
function folded(ctx, pts, fill, stroke = 'rgba(35,39,51,0.4)', width = 0.02) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function makeProjector(w, h) {
  // Fit vertically, but never let the near court run off the sides on a tall
  // or narrow window: 8.23 m of court must stay under 86% of the width.
  const f = Math.min(h * CAM.focal, w * 1.47);
  const cp = Math.cos(CAM.pitch);
  const sp = Math.sin(CAM.pitch);
  return (x, y, z) => {
    const dz = z - CAM.z;
    const dy = y - CAM.h;
    const z2 = -dy * sp + dz * cp;
    if (z2 < 0.4) return null;
    const y2 = dy * cp + dz * sp;
    return { x: w / 2 + x * f / z2, y: h / 2 - y2 * f / z2, s: f / z2 };
  };
}

export class TennisGame {
  constructor({ canvas, socket, room, avatar, rival, onEnd }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.socket = socket;
    this.room = room;
    this.avatar = avatar;
    this.rival = rival || { species: 'fox', palette: 2, hand: 'right', name: 'Rival' };
    this.onEnd = onEnd;

    this.match = new TennisMatch({ aiSkill: 0.62 });
    this.reader = new MotionReader();
    this.keys = { left: false, right: false };
    this.mouseTilt = 0;
    this.phoneAt = 0;
    this.lastPacket = 0;
    this.rate = 0;
    this.packetCount = 0;

    this.time = 0;
    this.swingAnim = 0;
    this.swingSide = 1;
    this.runPhase = 0;
    this.grade = null;
    this.trail = [];
    this.overTimer = 0;
    this.ended = false;
    this.raf = null;
    this.lastFrame = 0;
    this.audio = null;
    this.chip = false;
    this.project = makeProjector(1280, 720);

    this.match.onEvent = (e) => this.handleEvent(e);

    this.bind();
    this.resize();
    // The canvas is often measured before the browser has laid the view out,
    // which leaves the buffer at its fallback size and stretches everything.
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    requestAnimationFrame(() => this.resize());
    this.lastFrame = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── input ─────────────────────────────────────────────────────────────── */

  bind() {
    this.onKeyDown = (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = true;
      else if (k === 'arrowright' || k === 'd') this.keys.right = true;
      else if (k === ' ' || k === 'enter') { e.preventDefault(); this.swing(); }
      else if (k === 'shift') this.chip = true;
      else if (k === 't') this.toggleHand();
      else if (k === 'c') this.reader.tilt = 0;
    };
    this.onKeyUp = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.keys.left = false;
      else if (k === 'arrowright' || k === 'd') this.keys.right = false;
      else if (k === 'shift') this.chip = false;
    };
    this.onMouseMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseTilt = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    };
    this.onMouseDown = (e) => {
      if (e.target !== this.canvas) return;
      this.onMouseMove(e);
      this.swing();
    };
    this.onResize = () => this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('resize', this.onResize);

    this.onMotion = (sample) => {
      const now = performance.now();
      this.lastPacket = now;
      this.packetCount += 1;
      if (!this.rateAt) this.rateAt = now;
      if (now - this.rateAt > 1000) {
        this.rate = (this.packetCount * 1000) / (now - this.rateAt);
        this.packetCount = 0;
        this.rateAt = now;
      }
      const { tilt, swing } = this.reader.update(sample, now);
      // The phone reports which hand holds it, so a sweep left can mean a
      // forehand for one player and a backhand for the other.
      if (sample.hand === 'left' || sample.hand === 'right') {
        if (this.match.player.hand !== sample.hand) this.match.setHand(sample.hand);
        if (this.avatar) this.avatar.hand = sample.hand;
      }
      if (swing) {
        this.swing(this.reader.power(swing), {
          stroke: strokeFromSwing(swing, this.match.player.hand),
          kind: kindFromSwing(swing),
        });
      }
      this.match.setTilt(tilt);
    };
    this.onCommand = (cmd) => {
      if (!cmd) return;
      if (cmd.type === 'button' && cmd.button === 'A') this.swing();
      else if (cmd.type === 'button' && cmd.button === 'B') this.chip = !this.chip;
      else if (cmd.type === 'hand') this.toggleHand();
      else if (cmd.type === 'recentre') this.reader.tilt = 0;
    };

    this.socket?.on('motion', this.onMotion);
    this.socket?.on('command', this.onCommand);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(320, Math.round(rect.width));
    this.h = Math.max(240, Math.round(rect.height));
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.project = makeProjector(this.w, this.h);
  }

  toggleHand() {
    const next = this.match.player.hand === 'right' ? 'left' : 'right';
    this.match.setHand(next);
    this.avatar.hand = next;
    this.flash(next === 'right' ? 'RIGHT HAND' : 'LEFT HAND');
  }

  swing(power, { stroke = null, kind = null } = {}) {
    if (this.ended) return;
    this.unlockAudio();
    const tilt = this.phoneLive() ? this.reader.tilt : this.currentTilt();
    const shot = kind || (this.chip ? 'slice' : 'flat');
    this.match.swing({
      tilt,
      power: power ?? Math.max(0.6, Math.abs(tilt) * 0.35 + 0.6),
      kind: shot,
      stroke,
    });
    this.swingAnim = 0.42;
    this.swingSide = stroke === 'backhand' ? -1 : 1;
  }

  currentTilt() {
    let tilt = this.match.player.tilt;
    if (this.keys.left) tilt = -1;
    else if (this.keys.right) tilt = 1;
    else if (!this.phoneLive()) tilt = this.mouseTilt;
    return Math.max(-1, Math.min(1, tilt));
  }

  phoneLive() {
    return performance.now() - this.lastPacket < 900;
  }

  /* ── match events ──────────────────────────────────────────────────────── */

  handleEvent(e) {
    if (e.type === 'hit') {
      const grade = e.grade === 'perfect' ? 'PERFECT' : 'GOOD';
      const stroke = e.stroke === 'backhand' ? 'BACKHAND' : 'FOREHAND';
      this.grade = { text: `${grade} ${stroke}`, at: this.time, side: e.early ? 'early' : '' };
      this.sound('hit', e.grade === 'perfect');
      this.feedback(e.grade === 'perfect' ? 'perfect' : 'hit');
      this.swingAnim = Math.max(this.swingAnim, 0.18);
    } else if (e.type === 'bounce') {
      this.sound('bounce');
    } else if (e.type === 'point') {
      this.sound(e.side === 0 ? 'win' : 'lose');
    } else if (e.type === 'over') {
      this.ended = true;
      this.overTimer = 1.4;
    }
  }

  feedback(kind) {
    this.socket?.emit('feedback', {
      type: kind === 'perfect' ? 'slice' : 'hit',
      combo: kind === 'perfect' ? 3 : 1,
      slot: 0,
    });
  }

  flash(text) {
    this.grade = { text, at: this.time, side: 'info' };
  }

  /* ── audio: two synth voices, no files ─────────────────────────────────── */

  unlockAudio() {
    if (this.audio) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.audio = new Ctx();
  }

  sound(kind, bright = false) {
    const ctx = this.audio;
    if (!ctx || ctx.state !== 'running') {
      if (ctx) ctx.resume();
      return;
    }
    const t0 = ctx.currentTime;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    if (kind === 'hit' || kind === 'bounce') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(bright ? 880 : 320, t0);
      osc.frequency.exponentialRampToValueAtTime(bright ? 420 : 140, t0 + 0.08);
      gain.gain.setValueAtTime(0.16, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      osc.connect(gain);
      osc.start(t0);
      osc.stop(t0 + 0.13);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(kind === 'win' ? 520 : 240, t0);
    osc.frequency.exponentialRampToValueAtTime(kind === 'win' ? 780 : 120, t0 + 0.22);
    gain.gain.setValueAtTime(0.12, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
    osc.connect(gain);
    osc.start(t0);
    osc.stop(t0 + 0.32);
  }

  /* ── loop ──────────────────────────────────────────────────────────────── */

  loop(now) {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;

    if (!this.ended) {
      this.match.setTilt(this.currentTilt());
      this.match.step(dt);
      this.runPhase += dt * (2 + Math.abs(this.match.player.tilt) * 5);
      this.swingAnim = Math.max(0, this.swingAnim - dt);
    } else if (this.overTimer > 0) {
      this.overTimer -= dt;
      if (this.overTimer <= 0 && this.onEnd) {
        this.onEnd(this.match.summary());
        this.onEnd = null;
      }
    }

    this.trail.push({ x: this.match.ball.x, y: this.match.ball.y, z: this.match.ball.z });
    if (this.trail.length > 14) this.trail.shift();

    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  }

  /* ── drawing ───────────────────────────────────────────────────────────── */

  draw() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);

    this.drawSky();
    this.drawHills();

    // Paper apron: wide enough to cover the sides at any aspect, and the court
    // sits on top. (A "real" ground plane can't work here — at this focal length
    // the horizon is above the frame, so the diorama look is the honest one.)
    this.quad(
      [[-12, 0, -COURT.length - 4], [12, 0, -COURT.length - 4],
        [12, 0, COURT.length + 4], [-12, 0, COURT.length + 4]],
      '#b6c8a3', null,
    );
    this.quad(
      [[-COURT.half - 3.4, 0, -COURT.length - 3], [COURT.half + 3.4, 0, -COURT.length - 3],
        [COURT.half + 3.4, 0, COURT.length + 3.2], [-COURT.half - 3.4, 0, COURT.length + 3.2]],
      '#e7d4ad', null,
    );
    this.quad(
      [[-5.48, 0, -COURT.length], [5.48, 0, -COURT.length],
        [5.48, 0, COURT.length], [-5.48, 0, COURT.length]],
      '#f0e0bf', null,
    );
    // A paper hard court: the teal is the strongest colour in the room, so the
    // white lines, the ball and both athletes read instantly against it.
    this.quad(
      [[-COURT.half, 0, -COURT.length], [COURT.half, 0, -COURT.length],
        [COURT.half, 0, COURT.length], [-COURT.half, 0, COURT.length]],
      '#8fc7b6', null,
    );
    // Fill whatever is left below the apron with the same paper, so a tall or
    // narrow window never shows a strip of sky under the player.
    const nearEdge = this.project(0, 0, -COURT.length - 4);
    if (nearEdge && nearEdge.y < h) {
      ctx.fillStyle = '#b6c8a3';
      ctx.fillRect(0, nearEdge.y - 1, w, h - nearEdge.y + 1);
    }

    this.drawPaperWorld();
    this.drawLines();

    this.drawPlayer(this.match.ai.x, 9.4, this.rival, true, false);
    this.drawNet();
    this.drawBall();
    this.drawPlayer(this.match.player.x, -9.4, this.avatar, false, this.swingAnim > 0);
    this.drawHud();
    this.drawGrade();

    // Light and tooth: a soft corner vignette plus the same paper grain the
    // flight renderer uses, so both games look like the same material.
    const vig = this.ctx.createRadialGradient(w / 2, h * 0.5, Math.min(w, h) * 0.36, w / 2, h * 0.5, Math.max(w, h) * 0.78);
    vig.addColorStop(0, 'rgba(30,26,22,0)');
    vig.addColorStop(1, 'rgba(30,26,22,0.22)');
    this.ctx.fillStyle = vig;
    this.ctx.fillRect(0, 0, w, h);
    paperGrain(this.ctx, 0, 0, w, h, 0.22);
  }

  /** A sun folded from paper: eight rays behind an eight-sided plate. */
  drawSky() {
    const { ctx, w, h } = this;
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    sky.addColorStop(0, '#9ed6ec');
    sky.addColorStop(0.55, '#cfeaf3');
    sky.addColorStop(1, '#f6f0dd');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.84;
    const cy = h * 0.26;
    const r = Math.min(w, h) * 0.062;
    glow(ctx, cx, cy, r * 4.2, '#ffe9b4', 0.4);
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 8; i += 1) {
      const a0 = (i / 8) * Math.PI * 2;
      const a1 = ((i + 1) / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a0) * r * 1.6, Math.sin(a0) * r * 1.6);
      ctx.lineTo(Math.cos(a1) * r * 1.6, Math.sin(a1) * r * 1.6);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? '#f4dcab' : '#f7e9cd';
      ctx.fill();
    }
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#f9f1d8';
    ctx.fill();
    ctx.strokeStyle = 'rgba(190,148,72,0.5)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // One crease across the plate, so it reads as a folded disc.
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Every object around the court, in one pass: folded trees behind the
   * sidelines, a sagging line of paper pennants, the tiny origami crowd and the
   * umpire's paper chair. All drawn in metres through the same projector, so
   * they sit in the diorama instead of floating on top of it.
   */
  drawPaperWorld() {
    const trees = [
      [-5.9, 8.4, 1.0], [6.4, 9.6, 0.82], [-6.9, 13.4, 1.25], [7.1, 15.6, 1.1],
      [-5.6, -1.4, 0.66], [6.2, 0.4, 0.58], [-7.4, 4.2, 0.9],
    ];
    for (const [x, z, s] of trees) this.drawTree(x, z, s);
    this.drawBunting();
    this.drawCrowd();
    this.drawUmpire();
  }

  drawTree(x, z, s = 1) {
    const p = this.project(x, 0, z);
    if (!p) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.s, -p.s);
    ctx.rotate(Math.sin(this.time * 0.7 + x) * 0.02);
    folded(ctx, [[-0.08 * s, 0], [0.08 * s, 0], [0.06 * s, 0.9 * s], [-0.06 * s, 0.9 * s]], '#c9b18a');
    folded(ctx, [[-0.72 * s, 0.66 * s], [0.72 * s, 0.66 * s], [0, 2.24 * s]], '#cbdcc0');
    folded(ctx, [[-0.56 * s, 1.18 * s], [0.56 * s, 1.18 * s], [0, 2.56 * s]], '#bad0aa');
    folded(ctx, [[-0.38 * s, 1.66 * s], [0.38 * s, 1.66 * s], [0, 2.86 * s]], '#a9c29a');
    ctx.beginPath();
    ctx.moveTo(0.01 * s, 0.7 * s);
    ctx.lineTo(0.01 * s, 2.78 * s);
    ctx.strokeStyle = 'rgba(35,39,51,0.24)';
    ctx.lineWidth = 0.02;
    ctx.stroke();
    ctx.restore();
  }

  drawBunting() {
    const { ctx } = this;
    const z = 17.4;
    const a = this.project(-9, 5.4, z);
    const b = this.project(9, 5.4, z);
    const m = this.project(0, 4.5, z);
    if (!a || !b || !m) return;

    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(m.x, m.y, b.x, b.y);
    ctx.strokeStyle = 'rgba(35,39,51,0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    const colors = ['#e4572e', '#3d5a9b', '#6f8f5f', '#f8f2e2'];
    for (let i = 1; i < 13; i += 1) {
      const t = i / 13;
      const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * m.x + t * t * b.x;
      const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * m.y + t * t * b.y;
      const size = 8 + i * 0.35;
      ctx.beginPath();
      ctx.moveTo(x - size * 0.55, y);
      ctx.lineTo(x + size * 0.55, y);
      ctx.lineTo(x, y + size * 1.2);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(35,39,51,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  drawCrowd() {
    const { ctx } = this;
    for (let row = 0; row < 2; row += 1) {
      const z = COURT.length + 3.6 + row * 1.6;
      const benchNear = this.project(-6.6, 0, z + 0.7);
      const benchFar = this.project(6.6, 0, z + 0.7);
      const benchTop = this.project(-6.6, 0.55, z + 0.7);
      if (benchNear && benchFar && benchTop) {
        folded(
          ctx,
          [[benchNear.x, benchNear.y], [benchFar.x, benchFar.y], [benchFar.x, benchTop.y], [benchNear.x, benchTop.y]],
          row === 0 ? '#ded4bc' : '#d0c5aa',
          'rgba(35,39,51,0.2)',
          1,
        );
      }
      const count = row === 0 ? 9 : 7;
      for (let i = 0; i < count; i += 1) {
        const x = (i - (count - 1) / 2) * 1.25;
        this.drawCrane(x, z, 0.6 + (i % 3) * 0.07, i * 0.8 + row * 1.7);
      }
    }
  }

  drawCrane(x, z, s, phase) {
    const p = this.project(x, 0.55, z);
    if (!p) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(p.x, p.y + Math.sin(this.time * 1.6 + phase) * 0.06 * p.s);
    ctx.scale(p.s, -p.s);
    folded(ctx, [[-0.34 * s, 0.02 * s], [-0.05 * s, 0.2 * s], [0.3 * s, 0.05 * s], [0.22 * s, -0.14 * s], [-0.12 * s, -0.1 * s]], '#f8f2e2', 'rgba(35,39,51,0.5)', 0.02);
    folded(ctx, [[-0.18 * s, 0.06 * s], [-0.5 * s, 0.26 * s], [-0.2 * s, 0.2 * s]], '#e7dcc4', 'rgba(35,39,51,0.35)', 0.015);
    folded(ctx, [[0.24 * s, 0.06 * s], [0.34 * s, 0.4 * s], [0.46 * s, 0.33 * s]], '#f8f2e2', 'rgba(35,39,51,0.35)', 0.015);
    folded(ctx, [[0.4 * s, 0.42 * s], [0.6 * s, 0.34 * s], [0.42 * s, 0.3 * s]], '#e4572e', 'rgba(35,39,51,0.25)', 0.012);
    ctx.restore();
  }

  /** The umpire's chair, folded from four sheets and a lot of confidence. */
  drawUmpire() {
    const p = this.project(-6.1, 0, 0.8);
    if (!p) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.s, -p.s);
    folded(ctx, [[-0.34, 0], [0.34, 0], [0.2, 1.34], [-0.16, 1.34]], '#e2d7bd');
    folded(ctx, [[-0.26, 0.1], [0.26, 0.1], [0.12, 1.25], [-0.08, 1.25]], '#efe6d2');
    folded(ctx, [[-0.34, 1.28], [0.34, 1.28], [0.3, 1.56], [-0.3, 1.56]], '#f4ecd6');
    folded(ctx, [[-0.34, 1.54], [0.34, 1.54], [0.26, 1.96], [-0.26, 1.96]], '#f8f2e2');
    ctx.beginPath();
    ctx.moveTo(-0.06, 1.6);
    ctx.lineTo(-0.06, 1.9);
    ctx.strokeStyle = 'rgba(228,87,46,0.7)';
    ctx.lineWidth = 0.05;
    ctx.stroke();
    ctx.restore();
  }

  drawHills() {
    const { ctx, w, h } = this;
    const base = h * 0.36;
    const hills = [
      [[-0.1, base], [0.16, base - h * 0.1], [0.36, base]],
      [[0.28, base], [0.5, base - h * 0.055], [0.72, base]],
      [[0.64, base], [0.86, base - h * 0.125], [1.08, base]],
    ];
    for (const [i, pts] of hills.entries()) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * w, pts[0][1]);
      for (const [x, y] of pts.slice(1)) ctx.lineTo(x * w, y);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? '#c9d6c0' : '#d4dec7';
      ctx.fill();
    }
    // Two folded clouds: a stack of paper wedges.
    for (const [cx, cy, s] of [[0.16, 0.12, 1], [0.62, 0.07, 0.7]]) {
      ctx.save();
      ctx.translate(w * cx, h * cy);
      ctx.scale(w * 0.00055 * s, w * 0.00055 * s);
      ctx.beginPath();
      ctx.moveTo(-120, 40);
      ctx.lineTo(-40, -18);
      ctx.lineTo(30, 8);
      ctx.lineTo(96, -26);
      ctx.lineTo(150, 40);
      ctx.closePath();
      ctx.fillStyle = '#fbf8ef';
      ctx.fill();
      ctx.strokeStyle = '#d9d2c0';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  quad(points, fill, stroke, width = 2) {
    const pts = points.map(([x, y, z]) => this.project(x, y, z));
    if (pts.some((p) => !p)) return;
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  line(x1, z1, x2, z2, color = '#9aa88c', width = 2) {
    const a = this.project(x1, 0, z1);
    const b = this.project(x2, 0, z2);
    if (!a || !b) return;
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, width * (a.s / 90));
    ctx.stroke();
  }

  drawLines() {
    const half = COURT.half;
    const L = COURT.length;
    const S = COURT.service;
    this.line(-half, -L, half, -L, '#fdfaf2', 3);      // near baseline
    this.line(-half, L, half, L, '#fdfaf2', 3);        // far baseline
    this.line(-half, -L, -half, L, '#fdfaf2', 3);      // sidelines
    this.line(half, -L, half, L, '#fdfaf2', 3);
    this.line(-half, -S, half, -S, '#fdfaf2', 2);      // service lines
    this.line(-half, S, half, S, '#fdfaf2', 2);
    this.line(0, -S, 0, S, '#fdfaf2', 2);              // centre service line
    this.line(0, -L, 0, -L + 0.4, '#fdfaf2', 2);       // centre marks
    this.line(0, L, 0, L - 0.4, '#fdfaf2', 2);
  }

  drawNet() {
    const { ctx } = this;
    const x0 = COURT.half + 0.9;
    const z = 0;
    const top = COURT.net;
    const corner = (x, y) => this.project(x, y, z);
    const tl = corner(-x0, top);
    const tr = corner(x0, top);
    const br = corner(x0, 0);
    const bl = corner(-x0, 0);
    if (!tl || !tr || !br || !bl) return;

    // Mesh.
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    ctx.lineTo(tr.x, tr.y);
    ctx.lineTo(br.x, br.y);
    ctx.lineTo(bl.x, bl.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(250,247,238,0.32)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(35,39,51,0.28)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 26; i += 1) {
      const t = i / 26;
      const xTop = tl.x + (tr.x - tl.x) * t;
      const xBot = bl.x + (br.x - bl.x) * t;
      ctx.beginPath();
      ctx.moveTo(xTop, tl.y + (bl.y - tl.y) * 0);
      ctx.lineTo(xBot, bl.y);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i += 1) {
      const t = i / 4;
      ctx.beginPath();
      ctx.moveTo(tl.x + (bl.x - tl.x) * t, tl.y + (bl.y - tl.y) * t);
      ctx.lineTo(tr.x + (br.x - tr.x) * t, tr.y + (br.y - tr.y) * t);
      ctx.stroke();
    }
    // Tape + posts.
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    ctx.lineTo(tr.x, tr.y);
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = Math.max(3, 0.07 * ((tl.s || 40)));
    ctx.stroke();
    for (const x of [-x0, x0]) {
      const bottom = corner(x, 0);
      const head = corner(x, top + 0.18);
      if (!bottom || !head) continue;
      ctx.beginPath();
      ctx.moveTo(bottom.x, bottom.y);
      ctx.lineTo(head.x, head.y);
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(2, 0.05 * bottom.s);
      ctx.stroke();
      // A folded paper cap on top of each post.
      const size = Math.max(3, 0.09 * bottom.s);
      ctx.beginPath();
      ctx.moveTo(head.x, head.y - size * 1.4);
      ctx.lineTo(head.x + size, head.y + size * 0.2);
      ctx.lineTo(head.x, head.y + size * 0.6);
      ctx.lineTo(head.x - size, head.y + size * 0.2);
      ctx.closePath();
      ctx.fillStyle = ACCENT;
      ctx.fill();
    }
  }

  drawPlayer(x, z, avatar, far, swinging) {
    const p = this.project(x, 0, z);
    if (!p) return;
    const { ctx } = this;
    const scale = p.s * (far ? 1.12 : 1);

    // Contact shadow.
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 2, scale * 0.34, scale * 0.09, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(60,58,48,0.18)';
    ctx.fill();
    ctx.restore();

    let pose = idlePose(this.time, {
      lean: (far ? -1 : 1) * 0.12 + Math.sin(this.time * 1.6 + (far ? 2 : 0)) * 0.05,
      legs: far ? this.time * 1.4 : this.runPhase,
      racket: true,
    });
    if (!far && swinging) {
      pose = { ...pose, ...swingPose(1 - this.swingAnim / 0.42, this.swingSide) };
    }
    if (far) {
      // The rival leans toward the ball, always ready.
      const lean = Math.max(-1, Math.min(1, (this.match.ball.x - this.match.ai.x) * 0.25));
      pose = { ...pose, lean, armR: -0.35 + Math.sin(this.time * 2.2) * 0.12, armL: 0.4 };
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale, -scale);
    drawAvatar(ctx, avatar, pose, scale, far);
    ctx.restore();

    // Name tag, paper style.
    if (avatar?.handle || avatar?.name) {
      const label = far ? (this.rival.handle || this.rival.name || 'Rival') : (avatar.handle || avatar.name || 'You');
      ctx.save();
      ctx.font = `600 ${Math.max(10, Math.round(scale * 0.085))}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      const wText = ctx.measureText(label).width + 14;
      const boxY = p.y - scale * 1.86;
      ctx.fillStyle = 'rgba(248,242,226,0.92)';
      ctx.fillRect(p.x - wText / 2, boxY - 14, wText, 20);
      ctx.strokeStyle = 'rgba(35,39,51,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - wText / 2, boxY - 14, wText, 20);
      ctx.fillStyle = INK;
      ctx.fillText(label, p.x, boxY);
      ctx.restore();
    }
  }

  drawBall() {
    const { ctx } = this;
    const b = this.match.ball;

    // Trail: paper triangles, so the ball reads as folded even in flight.
    for (let i = 0; i < this.trail.length; i += 1) {
      const t = this.trail[i];
      const p = this.project(t.x, t.y, t.z);
      if (!p) continue;
      const a = (i / this.trail.length) * 0.55;
      const size = Math.max(2, p.s * 0.045);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - size);
      ctx.lineTo(p.x + size * 0.85, p.y + size * 0.7);
      ctx.lineTo(p.x - size * 0.85, p.y + size * 0.7);
      ctx.closePath();
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fill();
    }

    const shadow = this.project(b.x, 0, b.z);
    if (shadow) {
      const lift = Math.max(0.2, 1 - b.y / 4);
      ctx.beginPath();
      ctx.ellipse(shadow.x, shadow.y, shadow.s * 0.06 * lift, shadow.s * 0.02 * lift, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(60,58,48,${0.05 + 0.12 * (1 - lift)})`;
      ctx.fill();
    }

    const p = this.project(b.x, b.y, b.z);
    if (!p || !b.live) return;
    const r = Math.max(5, p.s * 0.058);
    const sides = 6;
    const pts = [];
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2 + this.time * 2.2 - Math.PI / 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }

    // A folded ball: a faceted paper hexagon with one shaded half.
    const hex = (x, y) => [x + pts[0][0], y + pts[0][1]];
    ctx.beginPath();
    ctx.moveTo(hex(p.x, p.y)[0], hex(p.x, p.y)[1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(p.x + x, p.y + y);
    ctx.closePath();
    ctx.fillStyle = '#fdfcf6';
    ctx.fill();
    for (let i = 1; i < sides; i += 2) {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + pts[i][0], p.y + pts[i][1]);
      ctx.lineTo(p.x + pts[(i + 1) % sides][0], p.y + pts[(i + 1) % sides][1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(35,39,51,0.08)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(hex(p.x, p.y)[0], hex(p.x, p.y)[1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(p.x + x, p.y + y);
    ctx.closePath();
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1, r * 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x - r * 0.24, p.y - r * 0.26, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fill();
  }

  drawHud() {
    const { ctx, w } = this;
    const m = this.match;
    const [p1, p2] = m.scoreLines();
    const size = Math.max(11, Math.round(w * 0.011));
    // Narrow windows get narrower scores rather than two panels fighting for
    // the middle of the screen.
    const panelW = Math.max(132, Math.min(210, w * 0.34));

    // A scorecard with its top corner turned down, like a folded page.
    const panel = (x, y, wBox, hBox) => {
      const cut = 14;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + wBox - cut, y);
      ctx.lineTo(x + wBox, y + cut);
      ctx.lineTo(x + wBox, y + hBox);
      ctx.lineTo(x, y + hBox);
      ctx.closePath();
      ctx.fillStyle = 'rgba(248,242,226,0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(35,39,51,0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + wBox - cut, y);
      ctx.lineTo(x + wBox, y + cut);
      ctx.lineTo(x + wBox - cut, y + cut);
      ctx.closePath();
      ctx.fillStyle = 'rgba(228,87,46,0.32)';
      ctx.fill();
    };

    // You.
    panel(18, 20, panelW, 62);
    ctx.textAlign = 'left';
    ctx.fillStyle = ACCENT;
    ctx.font = `800 ${size * 1.05}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('YOU', 32, 40);
    ctx.fillStyle = INK;
    ctx.font = `800 ${size * 2.9}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(p1, 32, 74);
    ctx.textAlign = 'right';
    ctx.font = `600 ${size * 0.92}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(35,39,51,0.6)';
    ctx.fillText(`games ${m.games[0]}`, 18 + panelW - 14, 40);

    // Rival.
    panel(w - 18 - panelW, 20, panelW, 62);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#3d5a9b';
    ctx.font = `800 ${size * 1.05}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText('RIVAL', w - 32, 40);
    ctx.fillStyle = INK;
    ctx.font = `800 ${size * 2.9}px "Baloo 2", ui-rounded, system-ui, sans-serif`;
    ctx.fillText(p2, w - 32, 74);
    ctx.textAlign = 'left';
    ctx.font = `600 ${size * 0.92}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(35,39,51,0.6)';
    ctx.fillText(`games ${m.games[1]}`, w - 18 - panelW + 14, 40);

    // Rally + hand: its own paper strip under the score, so it can never
    // collide with the two score panels on a narrow window.
    const label = `RALLY ${m.rally}  ·  ${m.player.hand.toUpperCase()} HAND  ·  ${this.phoneLive() ? 'PHONE' : 'KEYBOARD'}`;
    ctx.textAlign = 'center';
    ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
    const labelW = ctx.measureText(label).width + 28;
    ctx.fillStyle = 'rgba(248,242,226,0.9)';
    ctx.fillRect(w / 2 - labelW / 2, 96, labelW, 26);
    ctx.strokeStyle = 'rgba(35,39,51,0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(w / 2 - labelW / 2, 96, labelW, 26);
    ctx.fillStyle = 'rgba(35,39,51,0.7)';
    ctx.fillText(label, w / 2, 114);

    if (this.chip) {
      ctx.fillStyle = ACCENT;
      ctx.fillText('CHIP ARMED', w / 2, 140);
    }
  }

  drawGrade() {
    if (!this.grade) return;
    const age = this.time - this.grade.at;
    if (age > 0.9) return;
    const { ctx, w } = this;
    const alpha = Math.max(0, 1 - age / 0.9);
    const y = this.h * 0.62 - age * 30;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.font = `800 ${Math.round(w * 0.032)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = this.grade.text === 'PERFECT' ? ACCENT : INK;
    ctx.fillText(this.grade.text, w / 2, y);
    ctx.restore();
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('resize', this.onResize);
    this.socket?.off('motion', this.onMotion);
    this.socket?.off('command', this.onCommand);
    this.observer?.disconnect();
    if (this.audio) this.audio.close().catch(() => {});
  }
}

export function avatarColors(avatar) {
  return paletteOf(avatar?.palette ?? 0);
}
