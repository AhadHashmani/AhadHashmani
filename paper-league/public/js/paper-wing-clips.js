/**
 * Pure wing-clip authoring for the paper plane.
 *
 * Kept separate from `paper-wing.js` so the tracks can be built and inspected
 * without a browser (the app passes the bundled THREE, while the tests pass
 * the npm `three` package). The shapes are the same values as a Blender action
 * with linear keys; see `paper-wing.js` for playback.
 */

export const WING_TRACKS = {
  level: {
    duration: 0.8,
    loop: true,
    left: [0.055, 0.075, 0.055],
    right: [-0.055, -0.075, -0.055],
    fin: [0.02, 0.04, 0.02],
  },
  bankLeft: {
    duration: 0.7,
    loop: true,
    left: [0.075, 0.24, 0.16],
    right: [-0.055, -0.11, -0.085],
    fin: [0, -0.12, -0.05],
  },
  bankRight: {
    duration: 0.7,
    loop: true,
    left: [0.055, 0.11, 0.085],
    right: [-0.075, -0.24, -0.16],
    fin: [0, 0.12, 0.05],
  },
  stall: {
    duration: 0.55,
    loop: true,
    left: [0.08, 0.26, 0.18],
    right: [-0.08, -0.26, -0.18],
    fin: [0.02, 0.22, 0.1],
  },
  crumple: {
    duration: 0.5,
    loop: false,
    left: [0.08, 0.46, 0.3],
    right: [-0.08, -0.46, -0.3],
    fin: [0, 0.4, 0.28],
  },
};

function numberTrack(THREE, node, property, values, duration) {
  const times = values.map((_, index) => (index / (values.length - 1)) * duration);
  return new THREE.NumberKeyframeTrack(`${node}.${property}`, times, values);
}

/** Build real THREE.AnimationClip objects. The caller owns the THREE module. */
export function buildWingClips(THREE) {
  const clips = {};
  for (const [name, spec] of Object.entries(WING_TRACKS)) {
    clips[name] = new THREE.AnimationClip(name, spec.duration, [
      numberTrack(THREE, 'left', 'rotation[z]', spec.left, spec.duration),
      numberTrack(THREE, 'right', 'rotation[z]', spec.right, spec.duration),
      numberTrack(THREE, 'fin', 'rotation[y]', spec.fin, spec.duration),
    ]);
  }
  return clips;
}
