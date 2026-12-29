/**
 * Sport card art: each sport's folded-paper character, posed live on its card.
 *
 * One shared WebGL renderer draws every friend and copies the frame onto that
 * card's own 2D canvas, so five cards cost one GL context. Hovering a card
 * plays the friend's swing; the rest of the time it idles.
 */
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { GLTFLoader } from '/AhadHashmani/vendor/GLTFLoader.js';

const SLUGS = {
  tennis: 'pip-the-fox',
  bowling: 'waddles-the-penguin',
  duel: 'hops-the-rabbit',
  archery: 'stilts-the-crane',
  baseball: 'bruno-the-bear',
};
const BACKDROPS = {
  tennis: ['#cfe9c4', '#8fc77e'],
  bowling: ['#f3dcc0', '#c99766'],
  duel: ['#f6d6d0', '#d98c84'],
  archery: ['#dcecf6', '#97c0d9'],
  baseball: ['#f4ecc4', '#a9c96a'],
};

export function mountFriendCards(root = document) {
  const canvases = [...root.querySelectorAll('canvas[data-friend]')];
  if (!canvases.length) return;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch (err) {
    console.warn('[cards] no WebGL; sport cards stay flat', err);
    return;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const loader = new GLTFLoader();
  const items = canvases.map((canvas) => {
    const sport = canvas.dataset.friend;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#fff8ea', '#8a7a66', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 2.2);
    sun.position.set(1.5, 3, 2.5);
    scene.add(sun);
    // a paper disc to stand on
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.66, 0.05, 10),
      new THREE.MeshStandardMaterial({ color: '#fbf3e2', roughness: 1, flatShading: true }),
    );
    disc.position.y = -0.025;
    scene.add(disc);
    const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 20);
    camera.position.set(0.6, 0.86, 2.15);
    camera.lookAt(0, 0.62, 0);
    const item = { canvas, sport, scene, camera, mixer: null, actions: {}, group: null, hover: false, visible: false };
    loader
      .loadAsync(`/AhadHashmani/assets/blender/foldverse/${SLUGS[sport]}.glb`)
      .then((gltf) => {
        item.group = gltf.scene;
        scene.add(gltf.scene);
        item.mixer = new THREE.AnimationMixer(gltf.scene);
        for (const clip of gltf.animations) item.actions[clip.name] = item.mixer.clipAction(clip);
        item.actions.idle?.play();
        item.mixer.addEventListener('finished', () => fade(item, 'idle'));
      })
      .catch((err) => console.warn('[cards] friend did not load', sport, err));
    const card = canvas.closest('.card') || canvas;
    card.addEventListener('pointerenter', () => {
      item.hover = true;
      fade(item, 'swing', true);
    });
    card.addEventListener('pointerleave', () => (item.hover = false));
    return item;
  });

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const item = items.find((i) => i.canvas === e.target);
      if (item) item.visible = e.isIntersecting;
    }
  });
  for (const item of items) io.observe(item.canvas);

  const clock = new THREE.Clock();
  let last = 0;
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (now - last < 1000 / 30) return;
    last = now;
    const dt = Math.min(0.05, clock.getDelta());
    for (const item of items) {
      if (!item.visible || !item.canvas.clientWidth) continue;
      item.mixer?.update(dt);
      if (item.group) item.group.rotation.y = Math.sin(now / 1800) * 0.35;
      draw(item);
    }
  };
  requestAnimationFrame(frame);

  function draw(item) {
    const { canvas } = item;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const dpr = renderer.getPixelRatio();
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    renderer.setSize(w, h, false);
    item.camera.aspect = w / h;
    item.camera.updateProjectionMatrix();
    renderer.render(item.scene, item.camera);
    const ctx = canvas.getContext('2d');
    const [top, bottom] = BACKDROPS[item.sport] || ['#eee', '#ccc'];
    const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
  }
}

function fade(item, name, once = false) {
  const next = item.actions[name];
  if (!next || item.active === name) return;
  if (once) next.setLoop(THREE.LoopOnce, 1).clampWhenFinished = false;
  next.reset().fadeIn(0.15).play();
  item.actions[item.active || 'idle']?.fadeOut(0.15);
  item.active = name;
}
