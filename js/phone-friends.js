// One small shared preview surface for the setup, locker and career screens.
import * as THREE from '/AhadHashmani/vendor/three.module.js';
import { GLTFLoader } from '/AhadHashmani/vendor/GLTFLoader.js';
import { FRIEND_SLUGS, resolveLook } from '/AhadHashmani/shared/athlete-looks.js';
import { paletteOf } from './avatar.js';

export function createPortrait() {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) return null;
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true });
  const loader = new GLTFLoader();
  const friends = new Map();
  const scene = new THREE.Scene();
  const key = new THREE.DirectionalLight(0xfff6e3, 2.3);
  key.position.set(2, 4, 4);
  scene.add(key, new THREE.HemisphereLight(0xfffaf0, 0xc3b598, 1.7));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);

  async function load(id) {
    const { scene: model, animations } = await loader.loadAsync('/AhadHashmani/assets/blender/foldverse/' + FRIEND_SLUGS[id] + '.glb');
    const mixer = new THREE.AnimationMixer(model);
    const idle = animations.find(clip => clip.name === 'idle');
    if (idle) mixer.clipAction(idle).play();
    const shirt = [];
    model.traverse(o => {
      if (o.isMesh && /^(Chest|Arm[LR]Sleeve)$/.test(o.name)) {
        o.material = o.material.clone();
        shirt.push(o.material);
      }
    });
    const box = new THREE.Box3().setFromObject(model, true);
    friends.set(id, { model, mixer, shirt, center: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()) });
  }

  return (ctx, w, h, avatar, time) => {
    const look = resolveLook(avatar);
    if (!friends.has(look.id)) {
      friends.set(look.id, null);
      // Use the existing paper illustration while loading or offline.
      load(look.id).catch(() => {});
    }
    const item = friends.get(look.id);
    if (!item || context.isContextLost()) return false;
    const { model, mixer, shirt, center, size } = item;
    mixer.setTime(time);
    model.rotation.y = -0.2 + Math.sin(time * 1.5) * 0.2;
    for (const material of shirt) material.color.set(paletteOf(avatar.palette ?? look.palette).accent);

    const half = Math.max(size.y, size.x * h / w) * 0.56;
    camera.top = half;
    camera.bottom = -half;
    camera.right = half * w / h;
    camera.left = -camera.right;
    camera.position.set(0, center.y + 0.5, 4);
    camera.lookAt(0, center.y, 0);
    camera.updateProjectionMatrix();
    if (canvas.width !== ctx.canvas.width || canvas.height !== ctx.canvas.height) {
      renderer.setSize(ctx.canvas.width, ctx.canvas.height, false);
    }
    scene.add(model);
    renderer.render(scene, camera);
    scene.remove(model);
    ctx.drawImage(canvas, 0, 0, w, h);
    if (ctx.canvas.dataset.friendModel !== look.id) ctx.canvas.dataset.friendModel = look.id;
    return true;
  };
}
