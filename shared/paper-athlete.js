/**
 * The paper athlete, as Blender builds it.
 *
 * The canonical scene is `blender/paper-athlete.py`: a folded-paper athlete in
 * metres (Y up, facing +Z) with one empty joint per hinge and a paper mesh on
 * each joint. The checked-in `paper-athlete.glb` is the same rig exported by
 * `tools/build-paper-athlete.mjs`, so the game can load it without Blender
 * installed. Open the .blend script, edit it, and re-export to
 * `public/assets/blender/paper-athlete.glb` to see your changes.
 *
 * This module is plain data: both the Node exporter and the browser stage read
 * it, and the tests compare the GLB against it, so names cannot drift.
 */

export const PAPER_ATHLETE = {
  /** the Blender export, copied into the served public tree */
  url: '/AhadHashmani/assets/blender/paper-athlete.glb',
  /** the single root node every clip hangs from */
  root: 'PaperAthlete',
  /**
   * The hinge empties. The GLB's animation channels target these node names;
   * each one carries a paper part as a child mesh, so a rotation folds the
   * sheet instead of bending a skinned tube.
   */
  joints: [
    'Hips',
    'Torso',
    'Head',
    'ArmL',
    'ForearmL',
    'HandL',
    'ArmR',
    'ForearmR',
    'HandR',
    'Racket',
    'BallSocket',
    'ThighL',
    'ShinL',
    'FootL',
    'ThighR',
    'ShinR',
    'FootR',
  ],
  /** the glTF animation clips, named after paper-motion's 2D poses */
  clips: ['idle', 'ready', 'swing', 'pickup', 'celebrate', 'shoot'],
  /** how long each clip runs, seconds (the exporter bakes these lengths) */
  durations: { idle: 2, ready: 1.2, swing: 0.8, pickup: 1.6, celebrate: 1.8, shoot: 1.25 },
  /** loops are the resting states; the rest play once and settle */
  loop: { idle: true, ready: true, swing: false, pickup: false, celebrate: false, shoot: false },
  /**
   * Where a carried prop hangs. BallSocket is an empty under HandR placed so a
   * 0.118 m ball's surface sits on the palm (the Canvas rig's RIG_HAND.grip):
   * parent the ball to it through the gather and lift, unparent it on the
   * accepted release. The `shoot` clip's beats match the Canvas hoopsShot clip
   * (load 0.28 s, snap 0.51 s, settle 1.05 s), so both renderers agree.
   */
  attachments: { ball: 'BallSocket', ballRadius: 0.118 },
  beats: { shoot: { load: 0.28, set: 0.46, snap: 0.51, settle: 1.05 } },
  /** which resting pose a sport's loading stage starts in */
  sportClip: { tennis: 'ready', bowling: 'ready', duel: 'swing', archery: 'ready', baseball: 'swing' },
};

/** A safe clip name: anything unknown is the idle breath. */
export function paperClip(name) {
  return PAPER_ATHLETE.clips.includes(name) ? name : 'idle';
}

/** The clip a Kaleydo sport warms up in. */
export function paperSportClip(sport) {
  return PAPER_ATHLETE.sportClip[sport] || 'idle';
}
