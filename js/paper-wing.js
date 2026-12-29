/**
 * The paper plane's folded control surfaces, played by THREE.AnimationMixer.
 *
 * This is the 3D half of the paper-motion system. The clips in
 * `paper-wing-clips.js` use the conventions a Blender glTF export uses: named
 * nodes, per-channel time/value keys in seconds, linear interpolation, and a
 * loop or clamp mode. The tracks are built in code so there is no asset
 * download and no loader failure mode, but they exercise the real
 * AnimationMixer (blending, fades, clip duration and property binding) rather
 * than a hand-written tween. A future exported .glb with the same node names
 * can replace them without changing this player.
 *
 * The wing groups are the "bones": `left` and `right` hinge at the centre
 * crease, and `fin` hinges at the tail. Banking folds one wing more than the
 * other; a stall lifts both; a crumple folds everything into the recycle bin.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { buildWingClips, WING_TRACKS } from './paper-wing-clips.js';

export class WingRig {
  constructor(root) {
    if (!root) throw new Error('WingRig needs the plane group.');
    this.root = root;
    this.mixer = new THREE.AnimationMixer(root);
    this.clips = buildWingClips(THREE);
    this.actions = {};
    for (const [name, clip] of Object.entries(this.clips)) {
      const spec = WING_TRACKS[name];
      const action = this.mixer.clipAction(clip);
      action.setLoop(spec.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.clampWhenFinished = !spec.loop;
      this.actions[name] = action;
    }
    this.current = null;
    this.play('level', { fade: 0 });
  }

  /**
   * Cross-fade to a clip. Playing the clip already in flight is a no-op so the
   * loop keeps its phase while the plane holds a bank.
   */
  play(name, { fade = 0.18 } = {}) {
    const next = this.actions[name];
    if (!next || next === this.current) return false;
    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.play();
    if (this.current && fade > 0) this.current.crossFadeTo(next, fade, false);
    else if (this.current) this.current.stop();
    this.current = next;
    return true;
  }

  /** Advance the mixer. The caller's frame delta is already capped. */
  update(dt) {
    this.mixer.update(Math.max(0, Math.min(Number(dt) || 0, 0.05)));
  }

  /** Put the plane back on the level clip for a fresh run. */
  reset() {
    this.play('level', { fade: 0 });
    this.mixer.setTime(0);
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.current = null;
    this.root = null;
  }
}

