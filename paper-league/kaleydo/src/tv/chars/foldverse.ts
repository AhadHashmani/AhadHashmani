// The Foldverse friends: the five paper animals that stand in for Kaleydo
// World's little athletes. The games keep every Kaleydo rule, arena and
// animation state; only the visible character changes.
//
// Each friend is a Blender-built folded-paper animal (`blender/foldverse-
// friends.py`, exported to `public/assets/blender/foldverse/`). It is attached
// to the rig's root, the procedural torso and head are hidden, and its own
// clips (idle, move, swing, celebrate) are played from the rig's real pose.

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Rig } from './rig';
import type { Pose } from './pose';

export type FoldverseSport = 'tennis' | 'bowling' | 'duel' | 'archery' | 'baseball';

export interface FoldverseFriend {
  /** the GLB's name (a Blender export) */
  slug: string;
  name: string;
  animal: string;
  /** what the big screen says when the friend takes the stage */
  quips: readonly string[];
}

/** The five friends, one per Kaleydo sport. */
export const FOLDVERSE_FRIENDS: Record<FoldverseSport, FoldverseFriend> = {
  tennis: {
    slug: 'pip-the-fox',
    name: 'Pip the Fox',
    animal: 'fox',
    quips: [
      'Pip the Fox: the net is just a fold waiting to happen.',
      'Pip says every rally is a paper trail.',
      'The fox only chases the ball for the cardio.',
    ],
  },
  bowling: {
    slug: 'waddles-the-penguin',
    name: 'Waddles the Penguin',
    animal: 'penguin',
    quips: [
      'Waddles: ten frames, no flipper, no problem.',
      'Waddles says the pins are just folded over.',
      'The penguin bowls in a tuxedo, unlike the rest of us.',
    ],
  },
  duel: {
    slug: 'hops-the-rabbit',
    name: 'Hops the Rabbit',
    animal: 'rabbit',
    quips: [
      'Hops: hop before you slash, it is only polite.',
      'The rabbit duels by folding first and asking later.',
      'Hops says the sword is just a very sharp crease.',
    ],
  },
  archery: {
    slug: 'stilts-the-crane',
    name: 'Stilts the Crane',
    animal: 'crane',
    quips: [
      'Stilts: one leg, one bow, one folded bullseye.',
      'The crane says the wind is only paper moving.',
      'Stilts never misses twice — that would be a crease.',
    ],
  },
  baseball: {
    slug: 'bruno-the-bear',
    name: 'Bruno the Bear',
    animal: 'bear',
    quips: [
      'Bruno: hugs are for after the home run.',
      'The bear bats with a folded log and a grin.',
      'Bruno says the outfield fence is a paper cut.',
    ],
  },
};

/** Extra friends that are not a sport's default (tennis characters): slug → friend. */
export const EXTRA_FRIENDS: FoldverseFriend[] = [
  { slug: 'leap-the-frog', name: 'Leap the Frog', animal: 'frog', quips: ['Leap the Frog: why wait for the bounce?', 'The frog takes everything out of the air.'] },
];

/** the friend a rig wears: its look's own character (tennis), else the sport's default */
function friendFor(rig: Rig, sport: FoldverseSport): FoldverseFriend {
  const slug = rig.look.friend;
  if (slug) {
    const all = [...Object.values(FOLDVERSE_FRIENDS), ...EXTRA_FRIENDS];
    const f = all.find((x) => x.slug === slug);
    if (f) return f;
  }
  return FOLDVERSE_FRIENDS[sport] ?? FOLDVERSE_FRIENDS.tennis;
}

/** A Foldverse line for the big screen (never empty, never repeats immediately). */
export function foldverseQuip(sport: FoldverseSport, rng: () => number = Math.random): string {
  const friend = FOLDVERSE_FRIENDS[sport] ?? FOLDVERSE_FRIENDS.tennis;
  return friend.quips[Math.floor(rng() * friend.quips.length) % friend.quips.length];
}

/* ── the Blender friends' clips ─────────────────────────────────────── */

type ClipName = 'idle' | 'move' | 'swing' | 'celebrate';

const LOOPING: Record<ClipName, boolean> = { idle: true, move: true, swing: false, celebrate: false };

interface FriendState {
  sport: FoldverseSport;
  friend: FoldverseFriend;
  group: THREE.Group | null;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<ClipName, THREE.AnimationAction>>;
  active: ClipName;
  lastHand: THREE.Vector3;
  /** the first frame has no previous hand to compare against */
  seeded: boolean;
}

const states = new WeakMap<Rig, FriendState>();
const loading = new Map<string, Promise<GLTF>>();
const loader = new GLTFLoader();
const handNow = new THREE.Vector3();

function friendAsset(friend: FoldverseFriend): Promise<GLTF> {
  let pending = loading.get(friend.slug);
  if (!pending) {
    pending = loader.loadAsync(`/assets/blender/foldverse/${friend.slug}.glb`);
    loading.set(friend.slug, pending);
  }
  return pending;
}

/**
 * Attach a Foldverse friend to a rig. The friend replaces the visible torso,
 * head, arms and legs; the hands and the props they carry (racket, ball, bat)
 * and the blob shadow stay, so the Kaleydo pose and its gameplay still read.
 * The hidden parts stay in the graph: the game's own motion still drives the
 * rig root, hands and feet exactly as before.
 */
export function equipFoldverse(rig: Rig, sport: FoldverseSport = 'tennis') {
  if (states.has(rig)) return;
  const friend = friendFor(rig, sport);
  const state: FriendState = {
    sport,
    friend,
    group: null,
    mixer: null,
    actions: {},
    active: 'idle',
    lastHand: new THREE.Vector3(),
    seeded: false,
  };
  states.set(rig, state);
  void friendAsset(friend)
    .then((gltf) => {
      // the world may have changed sport while this friend was loading
      if (states.get(rig) !== state) return;
      const group = gltf.scene.clone(true);
      group.name = `${friend.name}Friend`;
      group.scale.setScalar(rig.look.friendScale ?? 0.92);
      group.position.set(0, 0, 0);
      // the Blender face looks down +Z; Kaleydo's rig faces the play down -Z
      group.rotation.y = Math.PI;
      group.traverse((o) => {
        // (cast real shadows: the friend sits on the court instead of floating over its blob)
        o.castShadow = true;
        o.receiveShadow = false;
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mesh.frustumCulled = false;
      });
      state.group = group;
      state.mixer = new THREE.AnimationMixer(group);
      for (const clip of gltf.animations) {
        const name = clip.name as ClipName;
        const action = state.mixer.clipAction(clip);
        if (LOOPING[name] !== undefined) action.setLoop(LOOPING[name] ? THREE.LoopRepeat : THREE.LoopOnce, LOOPING[name] ? Infinity : 1);
        state.actions[name] = action;
      }
      state.mixer.addEventListener('finished', () => play(state, 'idle'));
      rig.root.add(group);
      state.actions.idle?.play();
      // The friend is in place: hide the procedural body, head, arms and legs
      // (the friend has its own). The hands stay — they hold the ball, the
      // racket and the bat exactly where Kaleydo's own motion puts them — and
      // so does the blob shadow.
      for (const part of [rig.body, rig.head, ...rig.arms.flat(), ...rig.legs, ...rig.thighs, ...rig.feet]) {
        part.visible = false;
      }
    })
    .catch((err) => {
      // No friend (offline or a missing asset): the Kaleydo athlete stays.
      console.warn('[foldverse] friend did not load', err);
    });
}

function play(state: FriendState, name: ClipName) {
  if (!state.mixer || state.active === name || !state.actions[name]) return;
  const next = state.actions[name]!;
  const prev = state.actions[state.active];
  next.reset().fadeIn(name === 'swing' ? 0.06 : 0.14).play();
  prev?.fadeOut(0.14);
  state.active = name;
}

/**
 * Play the friend's clip from the game's real pose: idle while waiting,
 * swing when the racket hand snaps through, celebrate when the rig's face is
 * happy. Called from `Rig.apply` every frame.
 */
export function updateFoldverse(rig: Rig, dt: number, pose: Pose) {
  const state = states.get(rig);
  if (!state?.mixer) return;
  // Rig.apply re-shows the procedural legs and shorts from the pose every
  // frame; the friend has its own, so keep Kaleydo's pair hidden.
  rig.legs[0].visible = false;
  rig.legs[1].visible = false;
  rig.thighs[0].visible = false;
  rig.thighs[1].visible = false;
  const hand = pose.hands[0];
  handNow.set(hand.x, hand.y, hand.z);
  // the first frame has no previous hand: start from this one, no free swing
  const speed = state.seeded ? state.lastHand.distanceTo(handNow) / Math.max(0.001, dt) : 0;
  state.lastHand.copy(handNow);
  state.seeded = true;
  state.mixer.update(Math.min(0.08, Math.max(0, dt)));
  if (pose.eyes === 'happy') {
    play(state, 'celebrate');
  } else if (speed > 2.6 && state.active !== 'swing') {
    play(state, 'swing');
  } else if (state.active !== 'swing' && state.active !== 'celebrate') {
    if (speed > 0.45) play(state, 'move');
    else play(state, 'idle');
  }
}

/**
 * The world changed sport while this rig was on screen: swap its friend.
 * Hands, shadow and the game's own pose are untouched; only the visible
 * paper animal changes.
 *
 * The old friend stays up until the new one's GLB has loaded, so there is
 * never a frame of hollow rig (or of Kaleydo's legs underneath).
 */
export function setFoldverseSport(rig: Rig, sport: FoldverseSport) {
  const state = states.get(rig);
  if (rig.sport === sport && state?.sport === sport) return;
  rig.sport = sport;
  if (!state) {
    equipFoldverse(rig, sport);
    return;
  }
  const next = friendFor(rig, sport);
  void friendAsset(next)
    .then(() => {
      // another change landed while this one loaded, or this one is already stale
      if (states.get(rig) !== state || rig.sport !== sport) return;
      disposeFoldverse(rig);
      equipFoldverse(rig, sport);
    })
    .catch((err) => {
      // the old friend stays: a missing new asset must not hollow the athlete
      console.warn('[foldverse] friend swap did not load', err);
    });
}

export function disposeFoldverse(rig: Rig) {
  const state = states.get(rig);
  if (!state) return;
  state.mixer?.stopAllAction();
  state.group?.removeFromParent();
  state.mixer = null;
  state.group = null;
  states.delete(rig);
}
