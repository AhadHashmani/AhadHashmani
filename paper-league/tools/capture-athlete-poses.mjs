/**
 * Capture the shared athlete's tennis swing and the golfer's putt as contact
 * sheets, so a change to the rig can be compared before and after.
 *
 *   node tools/capture-athlete-poses.mjs [label]
 *
 * Tennis: the game's own drawAvatar + swingPose, at the TV camera's rear
 * three-quarter yaw (2.42), with the racket on the shared hand attachment.
 * Golf: the game's own PaperGolfer in a small three.js scene, putter in hand,
 * driven through setSwing() from address to follow-through.
 *
 * Output: docs/captures/tennis-swing-<label>.png and docs/captures/golf-putt-<label>.png
 * Uses the installed Microsoft Edge (PW_CHANNEL / PW_EXECUTABLE override it).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LABEL = (process.argv[2] || 'current').replace(/[^a-z0-9_-]/gi, '');
const PORT = Number(process.env.CAPTURE_PORT) || 3932;

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 20000);
    const onData = (buf) => {
      out += buf;
      if (/Screen\s+http/.test(out)) { clearTimeout(timer); resolve(child); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`server exited ${code}:\n${out}`)));
  });
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch({
    channel: process.env.PW_EXECUTABLE ? undefined : (process.env.PW_CHANNEL || 'msedge'),
    executablePath: process.env.PW_EXECUTABLE || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts?.ready);

    /* ── tennis ── */
    const tennis = await page.evaluate(async () => {
      const { drawAvatar, swingPose, idlePose } = await import('/js/avatar.js');
      const beats = [
        ['ready', null], ['backswing', 0.12], ['load', 0.22], ['contact', 0.52], ['follow', 0.75], ['finish', 1],
      ];
      const cell = 260;
      const c = document.createElement('canvas');
      c.width = cell * beats.length;
      c.height = cell + 30;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#c9d8b4';
      ctx.fillRect(0, 0, c.width, c.height);
      const avatar = { palette: 1, species: 'fox', name: 'You' };
      beats.forEach(([name, t], i) => {
        const pose = t === null
          ? { ...idlePose(0, { racket: true }), yaw: 2.42, armR: 0.38, elbowR: 1.62, wristR: -0.35, armL: -0.52, elbowL: 1.5, crouch: 0.22, stance: 0.2 }
          : swingPose(t, 1);
        pose.spring = false;
        ctx.save();
        ctx.translate(i * cell + cell / 2, cell - 26);
        ctx.fillStyle = 'rgba(60,58,48,0.18)';
        ctx.beginPath();
        ctx.ellipse(0, 2, 40, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.scale(120, -120);
        const out = drawAvatar(ctx, avatar, pose, 120, false);
        ctx.restore();
        if (out?.racketFace) {
          ctx.strokeStyle = '#ff6a3d';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(i * cell + cell / 2 + out.racketFace.x * 120, cell - 26 - out.racketFace.y * 120, 6, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#2b2a38';
        ctx.font = '700 15px system-ui';
        ctx.fillText(name, i * cell + 10, cell + 20);
      });
      return c.toDataURL('image/png');
    });

    /* ── golf putt ── */
    const golf = await page.evaluate(async () => {
      const THREE = await import('/vendor/three.module.js');
      const { PaperGolfer } = await import('/js/golf/golfer.js');
      const beats = [['address', 0], ['backstroke', -0.38], ['top', -0.55], ['impact', 0], ['follow', 0.45], ['hold', 0.6]];
      const w = 240;
      const h = 260;
      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      renderer.setSize(w, h);
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xd9e6c6);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a70, 1.6));
      const sun = new THREE.DirectionalLight(0xffffff, 1.6);
      sun.position.set(1.5, 3, 2);
      scene.add(sun);
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshStandardMaterial({ color: 0x7fb069, roughness: 1 }));
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);
      const golfer = new PaperGolfer({ kit: null, palette: { label: 'P1', name: 'You', color: 0x3d7dd8, accent: 0xff6a3d, pattern: 'grid', accessory: 'tie' }, seed: 3 });
      golfer.showLabel(false);
      golfer.setClub('putter');
      golfer.placeAt({ x: 0, y: 0, z: 0, yaw: 0 });
      scene.add(golfer.root);
      // The game's camera sits behind and beside the golfer; this one is a
      // fixed three-quarter view of the stroke.
      const camera = new THREE.PerspectiveCamera(32, w / h, 0.05, 20);
      camera.position.set(1.15, 0.75, 1.55);
      camera.lookAt(0, 0.32, 0.1);
      const sheet = document.createElement('canvas');
      sheet.width = w * beats.length;
      sheet.height = h + 30;
      const sctx = sheet.getContext('2d');
      sctx.fillStyle = '#f4ecdc';
      sctx.fillRect(0, 0, sheet.width, sheet.height);
      beats.forEach(([name, theta], i) => {
        golfer.setSwing(theta);
        golfer.blinkT = 9;
        for (let k = 0; k < 30; k += 1) golfer.update(1 / 60, 1 + k / 60);
        renderer.render(scene, camera);
        sctx.drawImage(renderer.domElement, i * w, 0);
        sctx.fillStyle = '#2b2a38';
        sctx.font = '700 15px system-ui';
        sctx.fillText(name, i * w + 10, h + 20);
      });
      return sheet.toDataURL('image/png');
    });
    if (errors.length) throw new Error(errors.join('\n'));
    const write = (name, dataUrl) => {
      const out = path.join(ROOT, 'docs', 'captures', `${name}-${LABEL}.png`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
      console.log(`wrote ${path.relative(ROOT, out)}`);
    };
    write('tennis-swing', tennis);
    write('golf-putt', golf);
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
