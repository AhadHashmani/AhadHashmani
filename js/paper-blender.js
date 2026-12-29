/**
 * The Blender paper athlete, in the game.
 *
 * `blender/paper-athlete.py` builds the folded card athlete and its five
 * clips; `tools/build-paper-athlete.mjs` exports the checked-in glTF 2.0 GLB
 * from the same numbers, and this stage loads it with three's GLTFLoader and
 * plays the clips with a real AnimationMixer. Nothing here is a pinned 2D
 * drawing: the joints come from the asset and can be re-exported from Blender.
 *
 * The stage is deliberately small and disposable: Kaleydo's loading splash
 * mounts one athlete and crossfades a clip per sport while the copied build
 * boots, then releases the renderer. The loaded scene is cached and shared
 * between mounts, so opening a second sport does not fetch the GLB again.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { GLTFLoader } from '/AhadHashmani/vendor/GLTFLoader.js';
import { PAPER_ATHLETE, paperClip } from '/AhadHashmani/shared/paper-athlete.js';

export { PAPER_ATHLETE };

let asset = null;

/**
 * The shared GLB, fetched once. A failed load resolves null (a missing asset
 * must not break the page); the next call tries again.
 */
export function loadPaperAthlete() {
  if (!asset) {
    asset = new GLTFLoader()
      .loadAsync(PAPER_ATHLETE.url)
      .catch((err) => {
        asset = null;
        console.warn('[paper athlete] could not load', PAPER_ATHLETE.url, err);
        return null;
      });
  }
  return asset;
}

const FADE = 0.18;
const YAW = 0.34;

/** The mounted stages, so a canvas is never given two WebGL renderers. */
const stages = new WeakMap();

/**
 * Mount a paper athlete on a canvas.
 *
 * `clip` is any name in PAPER_ATHLETE.clips; one-shots are chosen by the
 * metadata unless `loop` says otherwise. The returned stage queues a clip
 * asked for before the asset is ready and crossfades afterwards.
 */
export function mountPaperAthlete(canvas, { clip = 'idle', loop = null, background = false, maxFps = 30 } = {}) {
  const existing = stages.get(canvas);
  if (existing) {
    existing.setClip(clip, { loop });
    existing.start();
    return existing;
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: !background,
    antialias: true,
    powerPreference: 'low-power',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  if (background) scene.background = new THREE.Color(typeof background === 'string' ? background : '#f7edda');

  const camera = new THREE.PerspectiveCamera(30, 1, 0.04, 40);
  const lookAt = new THREE.Vector3(0, 0.95, 0);
  camera.position.set(1.4, 1.3, 4.2);
  camera.lookAt(lookAt);

  scene.add(new THREE.HemisphereLight(0xfff6e8, 0xb9a98c, 1.4));
  const key = new THREE.DirectionalLight(0xfff0d6, 2.4);
  key.position.set(2.8, 4.4, 3.2);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xc9dcff, 0.55);
  fill.position.set(-3.4, 1.8, -2.2);
  scene.add(fill);

  // A soft paper disc under the soles reads as a contact shadow without a
  // shadow map (cheap enough for a splash screen on a phone).
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.46, 32),
    new THREE.MeshBasicMaterial({ color: 0x3a3127, transparent: true, opacity: 0.14, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;

  let root = null;
  let mixer = null;
  const actions = new Map();
  const bounds = new Map();
  let current = null;
  let currentName = 'idle';
  let queued = { name: paperClip(clip), loop };
  let alive = true;
  let running = true;
  let raf = 0;
  let previousTime = 0;
  let lastPaint = 0;
  let snapCamera = true;

  const goal = { position: new THREE.Vector3(1.4, 1.3, 4.2), look: lookAt.clone() };

  const resize = () => {
    // Only a canvas the layout has actually given a size may be rendered.
    // Falling back to canvas.width/height here feeds a hidden canvas's last
    // drawing buffer back into setSize, so a card that gets hidden once can
    // grow the buffer without bound (and lose the context).
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return false;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    return true;
  };

  /**
   * Fit the whole folded sheet in the canvas, not just the body: a narrow
   * phone splash has a small horizontal field of view, so raised arms and the
   * racket set the distance as much as the athlete's height does.
   */
  const fit = (box) => {
    if (!box || box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const aspect = Math.max(0.2, camera.aspect || 1);
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const margin = 1.16;
    const vertical = (Math.max(1.4, size.y) * margin * 0.5) / half;
    const horizontal = (Math.max(0.8, size.x) * margin * 0.5) / (half * aspect);
    const dist = Math.max(1.9, vertical, horizontal);
    goal.position.set(Math.sin(YAW) * dist, center.y + size.y * 0.08, Math.cos(YAW) * dist);
    goal.look.set(center.x, center.y + size.y * 0.01, center.z);
    if (snapCamera) {
      camera.position.copy(goal.position);
      lookAt.copy(goal.look);
      camera.lookAt(lookAt);
      snapCamera = false;
    }
  };

  /** The bounds of each clip's most extended fold: it decides that clip's frame. */
  const measure = () => {
    for (const [name, action] of actions) {
      const length = action.getClip().duration;
      mixer.stopAllAction();
      action.reset();
      action.enabled = true;
      action.setEffectiveWeight(1);
      action.setEffectiveTimeScale(1);
      action.play();
      action.paused = true;
      const box = new THREE.Box3();
      for (const t of [0, 0.15, 0.3, 0.45, 0.6, 0.75]) {
        action.time = length * t;
        mixer.update(0);
        root.updateMatrixWorld(true);
        box.expandByObject(root);
      }
      action.paused = false;
      action.stop();
      bounds.set(name, box);
    }
    mixer.stopAllAction();
    mixer.setTime(0);
  };

  const setClip = (name, { loop: forceLoop = null } = {}) => {
    const id = paperClip(name);
    const shouldLoop = forceLoop === null ? PAPER_ATHLETE.loop[id] !== false : Boolean(forceLoop);
    if (!mixer) {
      queued = { name: id, loop: forceLoop };
      return true;
    }
    const next = actions.get(id);
    if (!next) return false;
    if (next === current && next.isRunning()) return true;
    next.reset();
    next.enabled = true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.setLoop(shouldLoop ? THREE.LoopRepeat : THREE.LoopOnce, shouldLoop ? Infinity : 1);
    next.clampWhenFinished = !shouldLoop;
    if (current && current !== next) next.crossFadeFrom(current, FADE, false);
    next.play();
    current = next;
    currentName = id;
    const box = bounds.get(id);
    if (box) fit(box);
    return true;
  };

  const tick = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    if (!running || document.hidden) {
      previousTime = now;
      return;
    }
    if (!resize()) return;
    const dt = previousTime ? Math.min(0.06, Math.max(0, (now - previousTime) / 1000)) : 0.016;
    previousTime = now;
    if (mixer) {
      mixer.update(dt);
      // ease the camera so a clip switch re-frames without a cut
      const ease = 1 - Math.pow(0.0001, dt);
      camera.position.lerp(goal.position, ease);
      lookAt.lerp(goal.look, ease);
      camera.lookAt(lookAt);
    }
    if (now - lastPaint < 1000 / Math.max(10, maxFps)) return;
    lastPaint = now;
    renderer.render(scene, camera);
  };

  const refit = () => {
    if (!resize()) return;
    const box = current ? bounds.get(currentName) : null;
    if (box) fit(box);
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refit) : null;
  observer?.observe(canvas);
  const onResize = () => refit();
  window.addEventListener('resize', onResize);

  const api = {
    scene,
    renderer,
    camera,
    setClip,
    start() {
      running = true;
      previousTime = 0;
    },
    stop() {
      running = false;
    },
    dispose() {
      if (!alive) return;
      alive = false;
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      mixer?.stopAllAction();
      if (root) {
        mixer?.uncacheRoot(root);
        scene.remove(root);
      }
      scene.remove(shadow);
      shadow.geometry.dispose();
      shadow.material.dispose();
      renderer.dispose();
      stages.delete(canvas);
    },
  };
  stages.set(canvas, api);

  raf = requestAnimationFrame(tick);

  const ready = loadPaperAthlete().then((gltf) => {
    if (!alive || !gltf) return alive ? api : null;
    const source = gltf.scene.getObjectByName(PAPER_ATHLETE.root) || gltf.scene;
    root = source.clone(true);
    root.name = PAPER_ATHLETE.root;
    scene.add(root);
    scene.add(shadow);
    mixer = new THREE.AnimationMixer(root);
    for (const entry of gltf.animations) actions.set(entry.name, mixer.clipAction(entry));
    resize();
    measure();
    snapCamera = true;
    fit(bounds.get(queued.name));
    setClip(queued.name, { loop: queued.loop });
    renderer.render(scene, camera);
    return api;
  });

  return Object.assign(api, { ready });
}
