/**
 * Paper League Golf — "Going Up": the shared elevator ride between holes 4 and 5.
 *
 * A staged scene with the same two golfers: the doors close, an awkward beat,
 * a sideways look, three lines of dialogue, a gentle jolt, the arrival bell and
 * the doors opening onto the copy-room floor. Inputs are locked and scoring is
 * frozen by the match phase. Skip and natural completion both call finish(),
 * which applies the final state exactly once.
 */
import * as THREE from '/vendor/three.module.js';

export const ELEVATOR_LINES = [
  { who: 0, text: 'So... moving up in the company?' },
  { who: 1, text: 'I was hoping for a raise.' },
  { who: 0, text: 'There it is.' },
];

export class ElevatorScene {
  constructor(game) {
    this.game = game;
    this.t = 0;
    this.active = false;
    this.finished = false;
    this.skipped = false;
    this.fired = new Set();
    this.swapped = false;
  }

  start(onDone) {
    const g = this.game;
    this.onDone = onDone;
    this.active = true;
    this.t = 0;
    g.cam.mode = 'scene';
    const h = g.hole;
    const [ex, ez] = h.elevator.at;
    this.c4 = { x: ex, z: ez, y: h.elevator.floorY };
    // Both golfers step to the middle of the cabin, side by side, facing the doors.
    g.golfers.forEach((gf, i) => {
      gf.showLabel(false);
      gf.setMood('idle');
      gf.setSwing(0);
      gf.hopTo({ x: ex + (i === 0 ? -1.05 : 1.05), y: this.c4.y, z: ez - 6.2, yaw: 0 }, 0.6, 0.3);
    });
    g.cam.pos.set(ex + 1.4, 2.3, ez + 7.5);
    g.cam.look.set(ex, 0.7, ez - 6.2);
    if (g.el['golf-skip']) { g.el['golf-skip'].hidden = false; g.el['golf-skip'].textContent = 'Skip scene ▸'; }
    if (g.el['golf-hud']) g.el['golf-hud'].classList.add('scene');
    g.caption('', '');
  }

  /** Midpoint of the two golfers, for the occluder fade. */
  focus() {
    const a = this.game.golfers[0].root.position, b = this.game.golfers[1].root.position;
    return [(a.x + b.x) / 2, a.y + 0.4, (a.z + b.z) / 2];
  }

  _once(key, at, fn) {
    if (this.t >= at && !this.fired.has(key)) { this.fired.add(key); fn(); }
  }

  /** Swap the floors while the doors are shut: hole 4 out, hole 5 in. */
  _swap() {
    if (this.swapped) return;
    this.swapped = true;
    const g = this.game;
    g._loadHole(4);
    const h = g.hole;
    const [ex, ez] = h.elevator.at;
    this.c5 = { x: ex, z: ez, y: h.elevator.floorY };
    // Same relative pose, rotated: the hole-5 cabin opens toward -z.
    g.golfers.forEach((gf, i) => gf.placeAt({ x: ex + (i === 0 ? 1.05 : -1.05), y: this.c5.y, z: ez + 6.2, yaw: Math.PI }));
    const d = g.art.doors.arrivalDoors;
    if (d) { d.open = 0; d.target = 0; d.apply(); }
  }

  update(dt) {
    if (!this.active || this.finished) return;
    const g = this.game;
    this.t += dt;
    const [P1, P2] = g.golfers;
    const reduced = g.settings.reducedMotion;
    const c4 = this.c4;

    // 0.7 s: doors close behind the pair.
    this._once('close', 0.7, () => {
      const d = g.art.doors.doors;
      if (d) d.target = 0;
      g.audio.doors();
    });
    if (!this.swapped && this.t < 2.0) {
      // Slow push-in toward the closing doors.
      const k = Math.min(1, this.t / 2.0);
      g.cam.pos.set(c4.x + 1.4 - k * 0.6, 2.3 - k * 0.6, c4.z + 7.5 - k * 2.2);
      g.cam.look.set(c4.x, 0.7, c4.z - 6.2);
    }
    // 2.0 s: doors shut — the hum starts, and we cut inside the cabin.
    this._once('inside', 2.0, () => {
      this._swap();
      g.audio.elevator(true);
      const c5 = this.c5;
      g.cam.pos.set(c5.x + 0.25, 0.95, c5.z + 1.6);
      g.cam.look.set(c5.x, 0.62, c5.z + 6.2);
    });
    if (this.swapped && this.t < 10.4) {
      // A barely-there drift keeps the frame alive without moving the joke.
      const c5 = this.c5;
      const k = reduced ? 0 : Math.sin(this.t * 0.6) * 0.04;
      g.cam.pos.set(c5.x + 0.25 + k, 0.95, c5.z + 1.6 - (this.t - 2) * 0.02);
      g.cam.look.set(c5.x, 0.62, c5.z + 6.2);
    }
    // The awkward beat. Remember: P1 stands on screen-left after the cut.
    this._once('look1', 2.7, () => { P1.headTurnTarget = 0.55; P1.lookAt(1, 0); g.audio.rustle(0.4); });
    this._once('look2', 3.25, () => { P2.headTurnTarget = -0.55; P2.lookAt(-1, 0); g.audio.rustle(0.3); });
    this._once('front', 3.75, () => { P1.headTurnTarget = 0; P2.headTurnTarget = 0; P1.lookAt(0, 0); P2.lookAt(0, 0); });
    this._once('line1', 4.0, () => { g.caption('Rulie (P1)', ELEVATOR_LINES[0].text, 0); P1.squash = 1.1; });
    this._once('line1r', 5.6, () => { P2.lookAt(-0.6, 0.2); P2.headTurnTarget = -0.2; });
    this._once('line2', 6.2, () => { g.caption('Gridley (P2)', ELEVATOR_LINES[1].text, 1); P2.squash = 1.1; P1.lookAt(0.7, -0.2); P2.headTurnTarget = 0; });
    this._once('jolt', 8.4, () => {
      g.caption('', '[The elevator jolts]', null);
      g.cam.shake = 0.6;
      g.audio.jolt();
      P1.setMood('crumple'); P2.setMood('crumple');
    });
    this._once('unjolt', 8.95, () => { P1.setMood('idle'); P2.setMood('idle'); P1.lookAt(0, 0); P2.lookAt(0, 0); });
    this._once('line3', 9.1, () => { g.caption('Rulie (P1)', ELEVATOR_LINES[2].text, 0); P1.lookAt(0, -0.4); });
    // Ding: the doors open onto the copy room.
    this._once('ding', 10.4, () => {
      g.caption('', '');
      g.audio.elevator(false);
      g.audio.ding();
      const d = g.art.doors.arrivalDoors;
      if (d) d.target = 1;
      const c5 = this.c5;
      g.cam.pos.set(c5.x - 0.6, 1.5, c5.z + 9.5);
      g.cam.look.set(c5.x, 0.6, c5.z - 6);
    });
    this._once('out', 11.3, () => this._stepOut(false));
    this._once('done', 12.2, () => this.finish());
  }

  _stepOut(instant) {
    const g = this.game;
    g.golfers.forEach((gf, i) => {
      const spot = g._waitSpot(i, true);
      if (instant) gf.placeAt(spot); else gf.hopTo(spot, 0.7, 0.35);
      gf.headTurnTarget = 0;
      gf.lookAt(0, 0);
      gf.setMood('idle');
    });
  }

  skip() {
    if (!this.active || this.finished) return;
    this.skipped = true;
    this.finish();
  }

  /** Same final state from natural completion or Skip, exactly once. */
  finish() {
    if (this.finished) return;
    this.finished = true;
    this.active = false;
    const g = this.game;
    this._swap();
    g.audio.elevator(false);
    g.caption('', '');
    g.cam.shake = 0;
    const d = g.art.doors.arrivalDoors;
    if (d) d.target = 0;
    // Make sure both golfers are out, at their hole-5 spots, whatever point we skipped from.
    this._stepOut(true);
    g.golfers.forEach((gf) => { gf.showLabel(true); gf.headTurnTarget = 0; });
    if (g.el['golf-skip']) g.el['golf-skip'].hidden = true;
    if (g.el['golf-hud']) g.el['golf-hud'].classList.remove('scene');
    g.cam.mode = 'address';
    const done = this.onDone;
    this.onDone = null;
    done?.();
  }

  dispose() {
    this.active = false;
    this.onDone = null;
  }
}
