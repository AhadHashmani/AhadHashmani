/**
 * Play a whole race of The Long Crease the way a couch would: the TV page at
 * 1920×1080 and one to four phone pages (landscape, touch) joined to its room.
 * Each phone is driven through its real race pad with multi-touch (Chrome
 * DevTools touch events): a thumb on the stick, a thumb on GAS, BRAKE for
 * drifts, ITEM taps and Break Free mashing. Nothing is injected into the race;
 * the script only reads the TV's state to decide where to steer.
 *
 * Along the way it forces a missed gate (phone 1, lap 1), drops and rejoins
 * phone 2's page, measures frame time, and saves captures of water entry, a
 * drift and an item hit.
 *
 *   PHONES=4 COURSE=long-crease BASE=http://localhost:3100 node tools/play-crease-race.mjs
 *
 * KIT=1 signs phone 1 in as a fresh throwaway account and equips a Locker kit
 * first, so the run also shows the TV painting that kit.
 *
 * Uses the installed Microsoft Edge (channel "msedge"); set PW_CHANNEL=chrome
 * or PW_EXECUTABLE=/path/to/browser to use another. This is simulated input:
 * it does not replace a test on a physical phone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE || 'http://localhost:3100';
const PHONES = Math.max(1, Math.min(4, Number(process.env.PHONES || 4)));
const COURSE = process.env.COURSE || 'long-crease';
const OUT = process.env.OUT || path.join(ROOT, 'shots', 'crease', `${COURSE}-${PHONES}p`);
const LIMIT_S = Number(process.env.LIMIT_S || 330);
const KIT = { plane: { color: 'violet', sticker: 'bolt' }, boat: { color: 'fern', sticker: 'heart' }, trail: 'ink' };

/** A throwaway local account wearing KIT; returns its token. */
async function kitAccount() {
  const handle = `kit_${Math.random().toString(36).slice(2, 8)}`;
  const pin = String(1000 + Math.floor(Math.random() * 9000));
  const made = await (await fetch(`${BASE}/api/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle, pin }) })).json();
  const res = await fetch(`${BASE}/api/me/avatar`, { method: 'PATCH', headers: { authorization: `Bearer ${made.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ kit: KIT }) });
  if (!res.ok) throw new Error(`kit ${res.status}`);
  return made.token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** One phone: its page, its DevTools session and the thumbs currently down. */
class Phone {
  constructor(index, context) {
    this.index = index;
    this.context = context;
    this.points = new Map();
    this.nextId = 1;
    this.ids = {};
  }

  async open(room) {
    this.page = await this.context.newPage();
    this.errors = [];
    this.page.on('pageerror', (e) => this.errors.push(String(e)));
    await this.page.goto(`${BASE}/controller.html?room=${room}`, { waitUntil: 'load' });
    this.cdp = await this.context.newCDPSession(this.page);
    await this.page.waitForFunction(() => /player \d/.test(document.getElementById('state-text')?.textContent || ''), null, { timeout: 15000 });
    this.slot = Number((await this.page.textContent('#state-text')).match(/player (\d)/)[1]) - 1;
    this.points.clear();
    this.ids = {};
  }

  async rects() {
    this.r = await this.page.evaluate(() => Object.fromEntries(['race-stick', 'race-gas', 'race-brake', 'race-item'].map((id) => {
      const b = document.getElementById(id).getBoundingClientRect();
      return [id, { x: b.left, y: b.top, w: b.width, h: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 }];
    })));
    return this.r;
  }

  async send(type) {
    const touchPoints = [...this.points.values()].map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 8, radiusY: 8, force: 1 }));
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  }

  async down(name, x, y) {
    if (this.ids[name]) return this.move(name, x, y);
    const id = this.nextId++;
    this.ids[name] = id;
    this.points.set(id, { id, x, y });
    await this.send('touchStart');
  }

  async move(name, x, y) {
    const p = this.points.get(this.ids[name]);
    if (!p || (Math.abs(p.x - x) < 0.5 && Math.abs(p.y - y) < 0.5)) return;
    p.x = x;
    p.y = y;
    await this.send('touchMove');
  }

  async up(name) {
    const id = this.ids[name];
    if (!id) return;
    delete this.ids[name];
    const p = this.points.get(id);
    this.points.delete(id);
    // touchEnd releases exactly the points it lists (probed in Edge 2026-12):
    // listing the still-held ones lifted the wrong fingers and leaked ids up to CDP's cap of 16.
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: p.y, id, radiusX: 8, radiusY: 8, force: 1 }] });
  }

  async tap(name, x, y) {
    await this.down(name, x, y);
    await this.up(name);
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    channel: process.env.PW_EXECUTABLE ? undefined : (process.env.PW_CHANNEL || 'msedge'),
    executablePath: process.env.PW_EXECUTABLE || undefined,
    headless: process.env.HEADED ? false : true,
    args: ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--use-angle=d3d11', '--autoplay-policy=no-user-gesture-required'],
  });
  const report = { course: COURSE, phones: PHONES, viewport: '1920x1080', captures: [], checks: {} };
  try {
    const screenCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const screen = await screenCtx.newPage();
    const screenErrors = [];
    screen.on('pageerror', (e) => screenErrors.push(String(e)));
    await screen.goto(`${BASE}/`, { waitUntil: 'load' });
    await screen.waitForFunction(() => /^[A-Z0-9]{4}$/.test(document.getElementById('room-code')?.textContent || ''), null, { timeout: 15000 });
    const room = await screen.textContent('#room-code');
    report.room = room;

    const phones = [];
    for (let i = 0; i < PHONES; i += 1) {
      const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
      if (i === 0 && process.env.KIT) {
        const token = await kitAccount();
        await ctx.addInitScript((t) => localStorage.setItem('paper-league-token', t), token);
      }
      const phone = new Phone(i, ctx);
      await phone.open(room);
      phones.push(phone);
    }
    await sleep(600);
    await screen.evaluate((course) => {
      document.querySelector(`[data-track="${course}"]`)?.click();
      document.getElementById('play-race').click();
    }, COURSE);
    await screen.waitForFunction(() => window.__crease && window.__crease.race, null, { timeout: 15000 });
    report.gl = await screen.evaluate(() => {
      const gl = window.__crease.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    // Log every race event the TV handles.
    await screen.evaluate(() => {
      const g = window.__crease;
      const orig = g.handle.bind(g);
      window.__log = [];
      g.handle = (e) => {
        window.__log.push({ type: e.type, slot: e.slot, item: e.item, to: e.to, t: Math.round(g.race.t * 100) / 100, first: e.first, tier: e.tier, why: e.why, by: e.by, victim: e.victim, place: e.place, lap: e.lap, cause: e.cause });
        orig(e);
      };
    });
    await sleep(500);
    for (const p of phones) await p.rects();
    report.seats = phones.map((p) => p.slot);
    if (process.env.KIT) {
      report.kit = await screen.evaluate((slot) => {
        const g = window.__crease;
        const r = g.race.racer(slot);
        const c = g.crafts.get(slot);
        return { name: r.name, color: r.color, trail: c.trailStyle, boatSidePrinted: c.maps[0].boat !== c.maps[0].plane };
      }, phones[0].slot);
    }
    report.pad = phones[0]?.r;

    const shots = new Set();
    const shoot = async (name) => {
      if (shots.has(name)) return;
      shots.add(name);
      const file = path.join(OUT, `${name}.jpg`);
      await screen.screenshot({ path: file, type: 'jpeg', quality: 82 });
      report.captures.push(path.relative(ROOT, file));
    };
    const phoneShot = async (p, name) => {
      const file = path.join(OUT, `${name}.jpg`);
      await p.page.screenshot({ path: file, type: 'jpeg', quality: 82 });
      report.captures.push(path.relative(ROOT, file));
    };

    const frame = [];
    const started = Date.now();
    let missedDone = false;
    let dropAt = null;
    let dropped = null;
    let lastItemTap = new Map();
    let lastSeen = 0;
    let shotPhone = false;
    while ((Date.now() - started) / 1000 < LIMIT_S) {
      const live = phones.filter((p) => p !== dropped);
      const st = await screen.evaluate((slots) => {
        const g = window.__crease;
        if (!g) return null;
        const race = g.race;
        const c = g.course;
        return {
          state: race.state,
          t: race.t,
          done: Boolean(g.done),
          frameMs: g.frameMs,
          pixelScale: g.pixelScale,
          gate1: c.gates[0],
          L: c.length,
          seats: slots.map((slot) => {
            const r = race.racer(slot);
            if (!r) return null;
            const look = 22 + r.v * 0.45;
            const prefer = slot % 2 ? 'safe' : 'fast';
            let want = c.lineAt(r.p + look, prefer);
            // A player steers into the next item box when the slot is empty.
            if (!r.item) {
              const s0 = c.wrap(r.p);
              const box = c.boxes
                .map((b) => ({ b, d: (b.s - s0 + c.length) % c.length }))
                .filter(({ b, d }) => d > 4 && d < 60 && race.t - (race.boxTaken.get(b.id) ?? -99) > 2.5)
                .sort((a, b) => a.d - b.d)[0];
              if (box) want = box.b.x;
            }
            const desired = Math.atan2(want - r.x, look);
            const ff = (c.k_at(r.p) * r.v) / 1.2;
            const steer = Math.max(-1, Math.min(1, (desired - r.psi) * 2.4 + ff));
            const kk = c.k_at(r.p + 12);
            const k = Math.abs(kk);
            return {
              slot, steer, p: r.p, x: r.x, v: r.v, lap: r.lap, form: r.form, fold: Boolean(r.fold),
              item: r.item?.kind || null, itemAt: r.itemAt, stapled: race.t < r.stapledUntil,
              drift: r.drift ? race.t - r.drift.since : 0, bend: k, bendDir: Math.sign(kk), away: r.away, top: r.form === 'boat' ? 37 : 50,
              finished: r.finishedAt !== null, gate: r.gate, half: c.halfWidthAt(r.p),
            };
          }),
        };
      }, live.map((p) => p.slot));
      if (!st) break;
      frame.push(st.frameMs);
      if (st.done || st.state === 'over') {
        if (!st.done) {
          await sleep(3200);
          continue;
        }
        break;
      }

      for (const p of live) {
        const s = st.seats.find((x) => x && x.slot === p.slot);
        if (!s) continue;
        const R = p.r;
        let steer = s.steer;
        // Phone 1, lap 1: fly wide past the first gate to check the recovery.
        if (p.index === 0 && !missedDone && s.lap === 1 && s.p > st.gate1 - 90 && s.p < st.gate1 + 2) steer = 1;
        if (p.index === 0 && !missedDone && s.p > st.gate1 + 2) missedDone = true;
        // Drift: phones 1 and 3 brake into sharp bends, hold it, then straighten
        // and let go for the surge, like a player would.
        p.driftPhase ||= 'none';
        if (p.index % 2 === 0 && !s.stapled) {
          if (p.driftPhase === 'none' && s.bend > 1 / 95 && s.v > s.top * 0.6) { p.driftPhase = 'drift'; p.driftAt = st.t; }
          else if (p.driftPhase === 'drift' && (s.drift > 1.0 || st.t - p.driftAt > 2.2)) { p.driftPhase = 'release'; p.driftAt = st.t; }
          else if (p.driftPhase === 'release' && st.t - p.driftAt > 0.5) p.driftPhase = 'cool';
          else if (p.driftPhase === 'cool' && s.bend < 1 / 140) p.driftPhase = 'none';
        }
        if (p.driftPhase === 'drift') steer = s.bendDir * Math.max(0.7, Math.abs(steer));
        if (p.driftPhase === 'release') steer = 0;
        const wantDrift = p.driftPhase === 'drift';
        const reach = Math.max(40, Math.min(70, R['race-stick'].w * 0.3));
        const dead = 0.08;
        const k = Math.abs(steer) < 0.02 ? 0 : dead + Math.abs(steer) * (1 - dead);
        const dx = Math.sign(steer) * k * reach;
        const sx = R['race-stick'].cx;
        const sy = R['race-stick'].cy;
        if (!p.ids.stick) await p.down('stick', sx, sy);
        await p.move('stick', sx + dx, sy);
        if (st.state === 'countdown' || st.state === 'racing') await p.down('gas', R['race-gas'].cx, R['race-gas'].cy);
        if (wantDrift) await p.down('brake', R['race-brake'].cx, R['race-brake'].cy);
        else await p.up('brake');
        const now = Date.now();
        if (s.stapled) {
          if (now - (lastItemTap.get(p.index) || 0) > 140) {
            lastItemTap.set(p.index, now);
            await p.tap('item', R['race-item'].cx, R['race-item'].cy);
          }
        } else if (s.item && st.t - s.itemAt > 1.2 && now - (lastItemTap.get(p.index) || 0) > 900) {
          lastItemTap.set(p.index, now);
          await p.tap('item', R['race-item'].cx, R['race-item'].cy);
        }
        if (p.index === 0 && s.drift > 0.7) await shoot('drift');
        if (p.index === 0 && !shotPhone && st.t > 20) {
          shotPhone = true;
          await phoneShot(p, 'phone-pad');
        }
      }

      // Drop phone 2 (its page goes away), then rejoin from the same browser.
      if (phones.length >= 2 && !dropAt && st.t > 38) {
        dropAt = st.t;
        dropped = phones[1];
        await dropped.page.close();
      }
      if (dropped && st.t - dropAt > 6) {
        await dropped.open(room);
        await sleep(400);
        await dropped.rects();
        dropped = null;
      }

      // Captures, from the race's own events.
      const log = await screen.evaluate((from) => window.__log.slice(from), lastSeen);
      lastSeen += log.length;
      const humans = new Set(phones.map((p) => p.slot));
      for (const e of log) {
        if (e.type === 'fold' && e.to === 'boat' && humans.has(e.slot)) setTimeout(() => shoot('water-entry'), 450);
        // The Locker's boat side, once the fold has finished.
        if (process.env.KIT && e.type === 'fold' && e.to === 'boat' && e.slot === phones[0].slot && !e.first) setTimeout(() => shoot('kit-boat'), 2600);
        if (['stapled', 'squeak', 'shredded', 'snip', 'pinned', 'inked', 'snag'].includes(e.type) && humans.has(e.slot ?? e.victim)) setTimeout(() => shoot(`hit-${e.type}`), 250);
      }
      if (Math.floor(st.t) % 30 === 0 && st.t > 5) await shoot(`race-${Math.floor(st.t)}s`);
      await sleep(90);
    }

    const result = await screen.evaluate(() => {
      const g = window.__crease;
      const log = window.__log;
      const race = g.race;
      const humans = race.humans().map((r) => r.slot);
      const count = (type, slot) => log.filter((e) => e.type === type && (slot === undefined || e.slot === slot)).length;
      return {
        t: race.t,
        state: race.state,
        standings: race.standings().map((r) => ({ place: r.place, name: r.name, human: r.human, finished: r.finished })),
        humans: humans.map((slot) => {
          const r = race.racer(slot);
          return {
            slot,
            name: r.name,
            place: r.place,
            finished: r.finishedAt !== null,
            folds: log.filter((e) => e.type === 'fold' && e.slot === slot).map((e) => `${e.to}@${e.t}${e.first ? '*' : ''}`),
            laps: count('lap', slot),
            items: log.filter((e) => e.type === 'use' && e.slot === slot).map((e) => e.item),
            boxes: count('box', slot),
            drifts: count('drift', slot),
            surges: count('surge', slot),
            rips: count('rip', slot),
            healed: count('healed', slot),
            missed: count('missed-gate', slot),
            recovered: count('recover', slot),
            away: count('away', slot),
            back: count('back', slot),
          };
        }),
        itemsUsedAll: [...new Set(log.filter((e) => e.type === 'use').map((e) => e.item))].sort(),
        hitsAll: [...new Set(log.filter((e) => ['stapled', 'snag', 'squeak', 'shredded', 'snip', 'pinned', 'glued', 'fanned', 'inked'].includes(e.type)).map((e) => e.type))].sort(),
        events: log.length,
      };
    });
    report.result = result;
    const fm = frame.filter(Number.isFinite);
    report.frameMs = { avg: Math.round((fm.reduce((a, b) => a + b, 0) / Math.max(1, fm.length)) * 10) / 10, worst: Math.round(Math.max(...fm) * 10) / 10 };
    report.pixelScale = await screen.evaluate(() => window.__crease?.pixelScale);
    report.resultCard = await screen.evaluate(() => !document.getElementById('result').hidden);
    await screen.screenshot({ path: path.join(OUT, 'result.jpg'), type: 'jpeg', quality: 82 });
    report.captures.push(path.relative(ROOT, path.join(OUT, 'result.jpg')));
    report.errors = { screen: screenErrors, phones: phones.flatMap((p) => p.errors) };
    fs.writeFileSync(path.join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
