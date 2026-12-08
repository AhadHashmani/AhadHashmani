/**
 * Capture the Hoops shot beats with Playwright: ready → pickup → lift → release
 * → follow-through, from the game's own rear three-quarter shooting camera,
 * in a phone-portrait and a desktop viewport.
 *
 *   node tools/capture-hoops-sequence.mjs [label]        (label defaults to "current")
 *
 * It starts server.js on a spare port, builds a real HoopsGame on the page,
 * stops its rAF loop and steps update()/render() on a fixed 60 Hz clock with a
 * seeded Math.random, so two runs (before and after a change) frame the same
 * beats from the same camera. The session is driven through its public
 * gesture/grab/lift/release calls — the same ones a phone's motion reading
 * makes — so scoring and shot timing are the game's own.
 *
 * Frames:     shots/hoops/<label>/<viewport>/NN-beat.png   (gitignored)
 * Contact:    docs/captures/hoops-<label>-<viewport>.jpg    (one sheet per viewport)
 * Hand probe: shots/hoops/<label>/hand-probe.json (palm vs ball distance per beat)
 *
 *   node tools/capture-hoops-sequence.mjs <label> --stations
 *
 * sweeps the camera instead: all seven stations, each framed at the set point
 * (hand, ball and rack) and mid-flight (release arc and rim), one sheet per
 * viewport at docs/captures/hoops-<label>-stations-<viewport>.jpg.
 *
 * --difficulty=easy|hard picks the mode (default hard: the hand visibly goes
 * to the rack on the grab beat). Easy is handed each ball by the rules.
 *
 * Uses the installed Microsoft Edge (channel "msedge"); set PW_CHANNEL=chrome
 * or PW_EXECUTABLE=/path/to/chromium to use another browser.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LABEL = (process.argv.slice(2).find((a) => !a.startsWith('--')) || 'current').replace(/[^a-z0-9_-]/gi, '');
const STATIONS_SWEEP = process.argv.includes('--stations');
const DIFFICULTY = (process.argv.find((a) => a.startsWith('--difficulty='))?.split('=')[1]) === 'easy' ? 'easy' : 'hard';
const PORT = Number(process.env.CAPTURE_PORT) || 3931;

const VIEWPORTS = {
  portrait: { width: 390, height: 844, deviceScaleFactor: 2 },
  desktop: { width: 1280, height: 720, deviceScaleFactor: 1 },
};

/** The beats, in order. `at` steps the game clock (seconds) before the frame. */
const BEATS = [
  { id: '01-ready', act: 'ready', at: 3.0 },
  { id: '02-pickup-dip', act: 'grab', at: 0.05 },
  { id: '03-pickup-gather', act: null, at: 0.15 },
  { id: '04-lift', act: 'lift', at: 0.22 },
  { id: '05-set-point', act: null, at: 0.18 },
  { id: '06-release', act: 'release', at: 0 },
  { id: '07-release-+50ms', act: null, at: 0.05 },
  { id: '08-follow-through', act: null, at: 0.2 },
  { id: '09-follow-hold', act: null, at: 0.4 },
];

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 20000);
    const onData = (buf) => {
      out += buf;
      if (/Screen\s+http/.test(out)) {
        clearTimeout(timer);
        resolve(child);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`server exited ${code}:\n${out}`)));
  });
}

/** Runs in the page: build the game, freeze its loop, expose a stepper. */
async function setupPage(page) {
  await page.evaluate(async (difficulty) => {
    const { HoopsGame } = await import('/js/hoops.js');
    document.querySelectorAll('.view').forEach((v) => { v.hidden = true; });
    document.getElementById('view-hoops').hidden = false;
    const canvas = document.getElementById('hoops-canvas');
    const game = new HoopsGame({ canvas, socket: null, hasPhone: true, difficulty, onEnd() {} });
    cancelAnimationFrame(game.frame);
    game.loop = () => {};
    game.sfx = new Proxy({}, { get: () => () => {} });
    game.resize();
    game.start();
    const hud = document.getElementById('hoops-hud');
    if (hud) hud.hidden = true; // the frames are about the athlete, not the HUD
    const H = 1 / 60;
    // The paper springs (paper-motion.js) read performance.now(); drive it from
    // the same fixed clock and render every sub-step, so a captured beat shows
    // the settled pose the player would see, not a spring caught mid-jump.
    let clock = performance.now();
    performance.now = () => clock;
    // Where the shooter is drawn this frame, for the close-up crops.
    const drawShooter = game.drawShooter;
    game.drawShooter = function capture(ctx) {
      const m = ctx.getTransform();
      const station = this.visualStation();
      const feet = this.project({ x: station.x, y: 0, z: station.z });
      if (feet) {
        const s = feet.s;
        const dpr = this.dpr || 1;
        const map = (x, y) => ({ x: (m.a * x + m.c * y + m.e) / dpr, y: (m.b * x + m.d * y + m.f) / dpr });
        const a = map(feet.x - s * 1.0, feet.y - s * 2.3);
        const b = map(feet.x + s * 1.0, feet.y + s * 0.18);
        // Page coordinates: the canvas may sit below a header or be scrolled.
        const r = this.canvas.getBoundingClientRect();
        const ox = r.left + window.scrollX;
        const oy = r.top + window.scrollY;
        window.__capture.box = { x: a.x + ox, y: a.y + oy, width: b.x - a.x, height: b.y - a.y };
      }
      return drawShooter.call(this, ctx);
    };
    window.__capture = {
      game,
      box: null,
      step(sec) {
        const n = Math.max(1, Math.round(sec / H));
        for (let i = 0; i < n; i += 1) {
          if (sec > 0) {
            game.time += H;
            clock += H * 1000;
            game.update(H, H);
          }
          game.render();
        }
      },
      // The session's own events drive the renderer (grab, lift, shot), the
      // same path a phone's reading takes through session.input().
      act(name) {
        const s = game.session;
        const slot = s.active?.slot ?? 0;
        if (name === 'grab') {
          if (s.heldBall) return; // Easy: the rules already handed it over
          s.gesture(slot);
          if (!s.grab(slot)) throw new Error('grab refused');
        } else if (name === 'lift') {
          if (!s.lift(slot)) throw new Error('lift refused');
        } else if (name === 'release') {
          if (!s.release(slot, { timing: 0, power: 0.66 })) throw new Error('release refused');
        }
      },
      /** Stand at a station with a fresh rack and a settled camera. */
      goto(index) {
        const s = game.session;
        // A live round with a mid-round clock; one release per station never
        // empties a rack, so the station only changes here.
        s.state = 'running';
        s.practiceLeft = 0;
        s.timeLeft = 42;
        s.shotsThisRound = 0;
        s.station = index;
        s.shotsAtStation = 0;
        s.takenAtStation = s.takenAtStation.map(() => 0);
        s.heldBall = null;
        s.phase = 'ready';
        s.pending = [];
        game.flights = [];
        game.heldBall = null;
        game.travel = null;
        game.sidestep = null;
        game.celebration = null;
        game.missReaction = null;
        game.shotAt = 0;
        game.liftAt = 0;
        game.pickup = null;
        game.reachLevel = 0;
        game.reachShown = 0;
        game.netSnap = null;
        s.autoPickup();
        const pose = game.cameraPose(game.station());
        game.camX = pose.x;
        game.camY = pose.y;
        game.camZ = pose.z;
        game.camVX = 0;
        game.camVZ = 0;
        game.camTargetY = pose.targetY;
        game.introT = 0;
      },
      probe() {
        // Where the rig says the palm is, and where the ball is drawn this frame.
        const f = game.flights[game.flights.length - 1];
        const hand = game.handPoint || null;
        const ball = game.heldBall ? hand?.ball : f?.drawn || null;
        const tips = hand?.fingertips || null;
        const r = (v) => Math.round(v * 10) / 10;
        return {
          held: Boolean(game.heldBall),
          ball: ball ? { x: r(ball.x), y: r(ball.y) } : null,
          fingertips: tips ? { x: r(tips.x), y: r(tips.y) } : null,
          ballToFingertipsPx: ball && tips ? r(Math.hypot(ball.x - tips.x, ball.y - tips.y)) : null,
          ballRadiusPx: hand ? r(hand.radius) : null,
        };
      },
    };
  }, DIFFICULTY);
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch({
    channel: process.env.PW_EXECUTABLE ? undefined : (process.env.PW_CHANNEL || 'msedge'),
    executablePath: process.env.PW_EXECUTABLE || undefined,
    headless: true,
  });
  const probes = {};
  try {
    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      const dir = path.join(ROOT, 'shots', 'hoops', LABEL, name);
      fs.mkdirSync(dir, { recursive: true });
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(String(err)));
      // A seeded random: crowd, confetti and paper grain land the same each run.
      await page.addInitScript(() => {
        let s = 0x2f6e2b1;
        Math.random = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
      });
      await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts?.ready);
      await setupPage(page);
      // Let the page's own view transition finish before the first beat.
      await page.waitForTimeout(1500);
      const files = [];
      probes[name] = [];
      if (STATIONS_SWEEP) {
        // Two frames per station: the set point (hand, ball, rack) and the
        // ball near the top of its arc (release arc and rim).
        for (let index = 0; index < 7; index += 1) {
          for (const beat of ['set', 'arc']) {
            const label = await page.evaluate(({ index, beat }) => {
              const c = window.__capture;
              if (beat === 'set') {
                c.goto(index);
                c.step(0.5);
                c.act('grab');
                c.step(0.3);
                c.act('lift');
                c.step(0.3);
              } else {
                c.act('release');
                c.step(0.42);
              }
              return c.game.station().short;
            }, { index, beat });
            const id = `${index + 1}-${label}-${beat}`;
            const file = path.join(dir, `station-${id}.png`);
            await page.locator('#hoops-canvas').screenshot({ path: file });
            files.push({ id, file });
          }
        }
        if (errors.length) throw new Error(`page errors in ${name}:\n${errors.join('\n')}`);
        await context.close();
        // Portrait: one row of set points over one row of arcs. Desktop: one
        // station per row, set point beside its arc.
        const sheet = name === 'portrait'
          ? [...files.filter((f) => f.id.endsWith('set')), ...files.filter((f) => f.id.endsWith('arc'))]
          : files;
        await contactSheet(browser, `stations-${name}`, vp, sheet, name === 'portrait' ? 7 : 2, name === 'portrait' ? 190 : 440);
        console.log(`${name}: ${files.length} station frames → ${path.relative(ROOT, dir)}`);
        continue;
      }
      for (const beat of BEATS) {
        await page.evaluate(({ act, at }) => {
          if (act && act !== 'ready') window.__capture.act(act);
          window.__capture.step(at);
        }, beat);
        const file = path.join(dir, `${beat.id}.png`);
        await page.locator('#hoops-canvas').screenshot({ path: file });
        const box = await page.evaluate(() => window.__capture.box);
        const crop = path.join(dir, `${beat.id}-athlete.png`);
        if (box) await page.screenshot({ path: crop, clip: box });
        files.push({ id: beat.id, file, crop: box ? crop : null });
        probes[name].push({ beat: beat.id, ...(await page.evaluate(() => window.__capture.probe())) });
      }
      if (errors.length) throw new Error(`page errors in ${name}:\n${errors.join('\n')}`);
      await context.close();
      await contactSheet(browser, name, vp, files);
      await contactSheet(browser, `${name}-athlete`, { width: 2, height: 2.7 }, files.map((f) => ({ id: f.id, file: f.crop || f.file })), 9);
      console.log(`${name}: ${files.length} frames → ${path.relative(ROOT, dir)}`);
    }
    if (!STATIONS_SWEEP) fs.writeFileSync(path.join(ROOT, 'shots', 'hoops', LABEL, 'hand-probe.json'), `${JSON.stringify(probes, null, 2)}\n`);
  } finally {
    await browser.close();
    server.kill();
  }
}

/** One labelled sheet per viewport, so before/after compare at a glance. */
async function contactSheet(browser, name, vp, files, columns = null, width = null) {
  const cols = columns || (name === 'portrait' ? 5 : 3);
  const cellW = width || (columns ? 150 : name === 'portrait' ? 260 : 420);
  const cellH = Math.round(cellW * (vp.height / vp.width));
  const cells = files.map(({ id, file }) => {
    const data = fs.readFileSync(file).toString('base64');
    return `<figure><img src="data:image/png;base64,${data}"><figcaption>${id}</figcaption></figure>`;
  }).join('');
  const html = `<!doctype html><style>
    body{margin:0;padding:14px;background:#f4ecdc;font:600 13px system-ui;color:#2b2a38}
    h1{font-size:15px;margin:0 0 10px}
    .g{display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:10px}
    figure{margin:0}img{width:${cellW}px;height:${cellH}px;display:block;border-radius:6px;box-shadow:0 1px 3px #0003}
    figcaption{padding-top:4px}</style>
    <h1>Paper Hoops · ${LABEL} · ${name}${columns ? '' : ` ${vp.width}×${vp.height}`}</h1><div class="g">${cells}</div>`;
  const page = await browser.newPage({ viewport: { width: cols * (cellW + 10) + 18, height: 400 } });
  await page.setContent(html);
  const out = path.join(ROOT, 'docs', 'captures', `hoops-${LABEL}-${name}.jpg`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out, fullPage: true, type: 'jpeg', quality: 82 });
  await page.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
