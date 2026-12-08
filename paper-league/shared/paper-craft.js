/**
 * One sheet, two craft: the race's paper plane and paper boat.
 *
 * The craft is a single sheet cut into hinged panels, mirrored left and right
 * of a centre crease. Folding it is only hinge rotation: the same panels, the
 * same printed markings and the same pilot seat, so a plane really turns into
 * a boat on screen.
 *
 *   keel  - from the centre crease out; the plane's V fuselage, the boat's floor
 *   bow   - the keel's front; flat in the plane, tucked up as the boat's bow
 *   wing  - hinged to the keel's outer edge; the wing, or a locked hull side
 *   tip   - hinged to the wing's outer edge; a small winglet, or the gunwale
 *
 * Sheet space: x across the half sheet (0 at the centre crease, + outward),
 * z along the chord (- toward the nose). A panel's hinge is its edge nearest
 * the centre (or, for the bow, its back edge). Angles are degrees for the
 * right half; the left half mirrors them. The renderer and the Blender/glTF
 * builder (`tools/build-paper-craft.mjs`, `blender/paper-craft.py`) both read
 * these numbers.
 */

export const SHEET = {
  nose: -1.4,
  tail: 1.15,
  keel: 0.42, // width of the keel strip
  wing: 0.72,
  tip: 0.26,
  bowCut: -0.8, // the crosswise crease that tucks the bow
};

const K = SHEET.keel;
const W = SHEET.keel + SHEET.wing;
const T = W + SHEET.tip;

/** Panel outlines in sheet space, before any folding. */
export const PANELS = {
  keel: { parent: null, hinge: { axis: 'z', x: 0, z: 0 }, outline: [[0, SHEET.bowCut], [K, SHEET.bowCut], [K, SHEET.tail], [0, SHEET.tail]] },
  bow: { parent: 'keel', hinge: { axis: 'x', x: 0, z: SHEET.bowCut }, outline: [[0, SHEET.nose], [K, -1.0], [K, SHEET.bowCut], [0, SHEET.bowCut]] },
  wing: { parent: 'keel', hinge: { axis: 'z', x: K, z: 0 }, outline: [[K, -1.0], [W, 0.05], [W, SHEET.tail], [K, SHEET.tail]] },
  tip: { parent: 'wing', hinge: { axis: 'z', x: W, z: 0 }, outline: [[W, 0.05], [T, 0.45], [T, SHEET.tail], [W, SHEET.tail]] },
};
export const PANEL_ORDER = ['keel', 'bow', 'wing', 'tip'];

/** Hinge angles (right half) for each form. */
export const POSES = {
  plane: { keel: 80, bow: 0, wing: -74, tip: 14 },
  boat: { keel: 0, bow: 52, wing: 90, tip: 92 },
};

/**
 * The fold choreography: which hinge moves when, as fractions of the fold.
 * To the boat: open the wings up into sides, flatten the keel into a floor,
 * tuck the nose into a bow, then lock the gunwales. To the plane: the reverse,
 * with the wings snapping out last so the plane reads as it leaves the ramp.
 */
export const FOLD_TIMING = {
  boat: { wing: [0, 0.55], keel: [0.15, 0.72], bow: [0.35, 0.85], tip: [0.55, 1] },
  plane: { tip: [0, 0.4], bow: [0.1, 0.55], keel: [0.25, 0.8], wing: [0.45, 1] },
};

/** Where the pilot sits, in craft space (y up, -z forward), per form. */
export const SEATS = {
  plane: { x: 0, y: 0.34, z: 0.18 },
  boat: { x: 0, y: 0.04, z: 0.3 },
};

/** Lift the whole sheet so the plane hangs on its wings and the boat floats on its floor. */
export const RIDE = { plane: -0.36, boat: 0 };

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Hinge angles partway through a fold from `from` to `to` (k in 0..1).
 * Each hinge eases on its own window, so the panels move one after another.
 */
export function foldAngles(from, to, k) {
  const a = POSES[from];
  const b = POSES[to];
  const timing = FOLD_TIMING[to];
  const out = {};
  for (const id of PANEL_ORDER) {
    const [s, e] = timing[id];
    const t = ease((k - s) / Math.max(1e-6, e - s));
    out[id] = a[id] + (b[id] - a[id]) * t;
  }
  return out;
}

/** Overall fold progress for blending the seat and ride height. */
export function foldBlend(k) {
  return ease(k);
}

/**
 * Which panel a sheet coordinate falls on, and where inside it. u is -1 (left
 * tip) .. +1 (right tip); v is 0 (nose) .. 1 (tail). Rips and tape use this, so
 * a mark stays on the same bit of paper through any fold.
 */
export function panelAt(u, v) {
  const side = u < 0 ? -1 : 1;
  const x = Math.abs(u) * T;
  const z = SHEET.nose + (SHEET.tail - SHEET.nose) * Math.min(1, Math.max(0, v));
  let id = 'keel';
  if (x > W) id = 'tip';
  else if (x > K) id = 'wing';
  else if (z < SHEET.bowCut) id = 'bow';
  // Clamp into the panel's outline so a mark never floats off the paper.
  const panel = PANELS[id];
  const xs = panel.outline.map((p) => p[0]);
  const zs = panel.outline.map((p) => p[1]);
  const cx = Math.min(Math.max(...xs) - 0.04, Math.max(Math.min(...xs) + 0.04, x));
  const cz = Math.min(Math.max(...zs) - 0.06, Math.max(Math.min(...zs) + 0.06, z));
  return { id, side, x: cx, z: cz };
}

/**
 * Forward kinematics for a sheet point under a set of hinge angles. Returns a
 * craft-space position (x right, y up, z back). Pure maths so tests can check
 * that a rip is on the paper in both forms.
 */
export function sheetPoint(u, v, angles) {
  const { id, side, x, z } = panelAt(u, v);
  const rad = (d) => (d * Math.PI) / 180;
  // Walk up the chain on the right half (point in panel space -> keel space
  // -> craft space), then mirror for the left half.
  let px = x;
  let py = 0;
  let pz = z;
  const rotZ = (ox, a) => {
    const c = Math.cos(rad(a));
    const s = Math.sin(rad(a));
    const dx = px - ox;
    px = ox + dx * c - py * s;
    py = dx * s + py * c;
  };
  const rotX = (oz, a) => {
    const c = Math.cos(rad(a));
    const s = Math.sin(rad(a));
    const dz = pz - oz;
    const ny = py * c - dz * s;
    const nz = py * s + dz * c;
    py = ny;
    pz = oz + nz;
  };
  if (id === 'tip') { rotZ(W, angles.tip); rotZ(K, angles.wing); rotZ(0, angles.keel); }
  else if (id === 'wing') { rotZ(K, angles.wing); rotZ(0, angles.keel); }
  else if (id === 'bow') { rotX(SHEET.bowCut, angles.bow); rotZ(0, angles.keel); }
  else rotZ(0, angles.keel);
  return { x: px * side, y: py, z: pz };
}
