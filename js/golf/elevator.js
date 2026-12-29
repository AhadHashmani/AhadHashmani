/**
 * Paper League Golf — "Going Up": the group's shared elevator ride.
 *
 * Staged with the actual paper golfers: everyone steps in, the doors close,
 * an awkward glance between the two speakers, a captioned two-line exchange
 * (a solo golfer gets the floor-display gag instead), a gentle jolt, the bell,
 * and the doors open on the next floor. Inputs are locked and scoring frozen
 * by the match phase. Skip, natural completion and any presentation failure
 * all end in finish(), which applies the same final state exactly once.
 */

export class ElevatorScene {
  /**
   * @param game     the display
   * @param script   { speakers: [a, b] party indices (b may be null for solo), lines: { a, b } | { solo, display } }
   */
  constructor(game, script) {
    this.game = game;
    this.script = script;
    this.t = 0;
    this.active = false;
    this.finished = false;
    this.skipped = false;
    this.fired = new Set();
    this.swapped = false;
  }

  /** Cabin standing spots for up to eight golfers: two rows, the speakers in front. */
  _spots(cx, cz, dir) {
    const front = [-1.05, 1.05, -3.2, 3.2];
    const back = [-2.1, 0, 2.1, 4.2];
    const out = [];
    const n = this.game.golfers.length;
    const order = this._order();
    for (let k = 0; k < n; k += 1) {
      const row = k < 4 ? 0 : 1;
      const x = row ? back[k - 4] : front[k];
      out[order[k]] = { x: cx + x * dir, z: cz + dir * (row ? 8.6 : 6.2) * -1 };
    }
    return out;
  }

  _order() {
    const n = this.game.golfers.length;
    const [a, b] = this.script.speakers;
    const rest = Array.from({ length: n }, (_, i) => i).filter((i) => i !== a && i !== b);
    return [a, ...(b === null || b === undefined ? [] : [b]), ...rest];
  }

  start(onDone) {
    const g = this.game;
    this.onDone = onDone;
    this.active = true;
    this.t = 0;
    try {
      g.cam.mode = 'scene';
      const h = g.hole;
      const [ex, ez] = h.elevator.at;
      this.c4 = { x: ex, z: ez, y: h.elevator.floorY };
      const spots = this._spots(ex, ez, 1);
      g.golfers.forEach((gf, i) => {
        gf.showLabel(false);
        gf.setMood('idle');
        gf.setSwing(0);
        gf.hopTo({ x: spots[i].x, y: this.c4.y, z: spots[i].z, yaw: 0 }, 0.6, 0.3);
      });
      g.cam.pos.set(ex + 1.4, 2.6, ez + 8.5);
      g.cam.look.set(ex, 0.7, ez - 6.6);
      if (g.el['golf-skip']) { g.el['golf-skip'].hidden = false; g.el['golf-skip'].textContent = 'Skip scene ▸'; }
      if (g.el['golf-hud']) g.el['golf-hud'].classList.add('scene');
      g.caption('', '');
    } catch (err) {
      console.warn('[golf] elevator scene could not stage; continuing', err);
      this.finish();
    }
  }

  focus() {
    const a = this.game.golfers[this.script.speakers[0]].root.position;
    return [a.x, a.y + 0.4, a.z];
  }

  _once(key, at, fn) {
    if (this.t >= at && !this.fired.has(key)) { this.fired.add(key); fn(); }
  }

  /** Swap floors behind closed doors: this hole out, the next floor in. */
  _swap() {
    if (this.swapped) return;
    this.swapped = true;
    const g = this.game;
    g._loadNextFloorForScene();
    const h = g.hole;
    const [ex, ez] = h.elevator.at;
    this.c5 = { x: ex, z: ez, y: h.elevator.floorY };
    // Same relative pose, rotated: the arrival cabin opens toward -z.
    const spots = this._spots(ex, ez, -1);
    g.golfers.forEach((gf, i) => gf.placeAt({ x: spots[i].x, y: this.c5.y, z: spots[i].z, yaw: Math.PI }));
    const d = g.art.doors.arrivalDoors;
    if (d) { d.open = 0; d.target = 0; d.apply(); }
  }

  update(dt) {
    if (!this.active || this.finished) return;
    try {
      this._update(dt);
    } catch (err) {
      console.warn('[golf] elevator scene failed; finishing the transition', err);
      this.finish();
    }
  }

  _update(dt) {
    const g = this.game;
    this.t += dt;
    const reduced = g.settings.reducedMotion;
    const [ia, ib] = this.script.speakers;
    const A = g.golfers[ia];
    const B = ib === null || ib === undefined ? null : g.golfers[ib];
    const nameA = g.party[ia]?.name || 'You';
    const nameB = B ? g.party[ib]?.name : '';
    const c4 = this.c4;

    this._once('close', 0.7, () => {
      const d = g.art.doors.doors;
      if (d) d.target = 0;
      g.audio.doors();
    });
    if (!this.swapped && this.t < 2.0 && !reduced) {
      const k = Math.min(1, this.t / 2.0);
      g.cam.pos.set(c4.x + 1.4 - k * 0.6, 2.6 - k * 0.7, c4.z + 8.5 - k * 2.2);
      g.cam.look.set(c4.x, 0.7, c4.z - 6.6);
    }
    this._once('inside', 2.0, () => {
      this._swap();
      g.audio.elevator(true);
      const c5 = this.c5;
      const n = g.golfers.length;
      g.cam.pos.set(c5.x + 0.25, n > 4 ? 1.6 : 1.0, c5.z + 1.4);
      g.cam.look.set(c5.x, 0.62, c5.z + 6.6);
    });
    if (this.swapped && this.t < 10.4 && !reduced) {
      const c5 = this.c5;
      const k = Math.sin(this.t * 0.6) * 0.04;
      g.cam.pos.x = c5.x + 0.25 + k;
    }
    if (B) {
      // The awkward glance: A looks across at B, B catches it, both face forward.
      const sideAtoB = Math.sign(B.root.position.x - A.root.position.x) || 1;
      this._once('look1', 2.7, () => { A.headTurnTarget = 0.55 * -sideAtoB; A.lookAt(-sideAtoB, 0); g.audio.rustle(0.4); });
      this._once('look2', 3.25, () => { B.headTurnTarget = 0.55 * sideAtoB; B.lookAt(sideAtoB, 0); g.audio.rustle(0.3); });
      this._once('front', 3.75, () => { A.headTurnTarget = 0; B.headTurnTarget = 0; A.lookAt(0, 0); B.lookAt(0, 0); });
      this._once('line1', 4.0, () => { g.caption(nameA, this.script.lines.a, ia); A.squash = 1.1; g.broadcastCaption(nameA, this.script.lines.a, ia); });
      this._once('line1r', 5.6, () => { B.lookAt(-0.6 * sideAtoB, 0.2); });
      this._once('line2', 6.2, () => { g.caption(nameB, this.script.lines.b, ib); B.squash = 1.1; A.lookAt(0.7 * -sideAtoB, -0.2); g.broadcastCaption(nameB, this.script.lines.b, ib); });
      // Everyone else in the car reacts a little.
      this._once('crowd', 7.2, () => g.golfers.forEach((gf, i) => { if (i !== ia && i !== ib) gf.lookAt(Math.random() - 0.5, 0.2); }));
    } else {
      this._once('solo1', 3.6, () => { g.caption(nameA, this.script.lines.solo, ia); g.broadcastCaption(nameA, this.script.lines.solo, ia); A.lookAt(0, 0.6); });
      this._once('solo2', 5.8, () => { g.caption('Floor display', this.script.lines.display, null); g.broadcastCaption('Floor display', this.script.lines.display, null); g.flashFloorDisplay?.(this.script.lines.display); });
    }
    this._once('jolt', 8.4, () => {
      g.caption('', '[The elevator jolts]', null);
      if (!reduced) g.cam.shake = 0.6;
      g.audio.jolt();
      g.golfers.forEach((gf) => gf.setMood('crumple'));
    });
    this._once('unjolt', 8.95, () => g.golfers.forEach((gf) => { gf.setMood('idle'); gf.lookAt(0, 0); }));
    this._once('ding', 10.0, () => {
      g.caption('', '');
      g.audio.elevator(false);
      g.audio.ding();
      const d = g.art.doors.arrivalDoors;
      if (d) d.target = 1;
      const c5 = this.c5;
      g.cam.pos.set(c5.x - 0.6, 1.7, c5.z + 10.5);
      g.cam.look.set(c5.x, 0.6, c5.z - 6);
    });
    this._once('out', 10.9, () => this._stepOut(false));
    this._once('done', 11.8, () => this.finish());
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

  /** Same final state from natural completion, Skip or a failure — exactly once. */
  finish() {
    if (this.finished) return;
    this.finished = true;
    this.active = false;
    const g = this.game;
    try { this._swap(); } catch (err) { console.warn('[golf] floor swap failed', err); }
    g.audio.elevator(false);
    g.caption('', '');
    g.cam.shake = 0;
    const d = g.art?.doors?.arrivalDoors;
    if (d) d.target = 0;
    try { this._stepOut(true); } catch { /* golfers will be placed by the next turn */ }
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
