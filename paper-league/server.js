/**
 * Paper League server.
 *
 * Two listeners, one app:
 *   :3000  plain HTTP  — the laptop screen / dev preview
 *   :8443  HTTPS       — the phone controller (sensors need a secure context)
 *
 * Both feed the same in-memory relay, so a phone on the HTTPS port can drive a
 * screen on the HTTP one.
 */
import express from 'express';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { Server } from 'socket.io';
import { ensureCert, localAddresses } from './lib/cert.js';
import {
  attachRelay, createRoom, roomExists, ownsGolfRoom, isPartyRoom, ownsPartyRoom, resolveArcadePartySeat,
} from './lib/relay.js';
import { attachKaleydoHub } from './lib/kaleydo-hub.js';
import { attachGolf } from './lib/golf-room.js';
import * as accounts from './lib/accounts.js';
import { randomToken } from './shared/golf-protocol.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const TLS_PORT = Number(process.env.TLS_PORT || 8443);
// A tunnel or deployed URL; when set, every phone link and QR points here.
const PUBLIC_ORIGIN = String(process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.static(path.join(here, 'public'), { extensions: ['html'] }));
app.use('/shared', express.static(path.join(here, 'shared')));

const fail = (res, err) => {
  const status = err?.status || 500;
  res.status(status).json({ error: status === 500 ? 'Something went wrong.' : err.message });
};
const tokenOf = (req) => {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7) : null;
};

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, tls: Boolean(tls), rooms: true, now: new Date().toISOString() });
});

// The copied Kaleydo page asks this before choosing its local or cloud room
// transport. Paper League serves the local transport through lib/kaleydo-hub.js.
app.get('/api/info', (_req, res) => {
  res.json({ cloud: false });
});

// Kaleydo's join card expects its own static brand images at the root. Only
// this small public set is exposed; the rest of the source stays in kaleydo/.
app.use('/brand', express.static(path.join(here, 'kaleydo', 'public', 'brand'), {
  maxAge: '1h',
  fallthrough: true,
}));

// The copied TV renders its phone QR from this endpoint. Encode the same
// controller URL the local hub hands out so a scan joins the right origin.
app.get('/api/qr.svg', async (req, res) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const hostname = String(host).replace(/^\[|\]:?\d*$/g, '').split(':')[0];
    const localHost = ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname);
  const proto = forwarded || (req.socket.encrypted || !localHost ? 'https' : 'http');
  const localBase = tls
    ? `https://${localAddresses()[0] || 'localhost'}:${TLS_PORT}`
    : `http://${localAddresses()[0] || 'localhost'}:${PORT}`;
  const target = req.query.u || `${localHost ? localBase : `${proto}://${host}`}/kaleydo/controller.html`;
  const dark = /^[0-9a-fA-F]{6}$/.test(String(req.query.dark || '')) ? `#${req.query.dark}` : '#1d1c33';
  try {
    const svg = await QRCode.toString(String(target), {
      type: 'svg', margin: 0, errorCorrectionLevel: 'M',
      color: { dark, light: '#0000' },
    });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  } catch {
    res.status(500).json({ error: 'qr' });
  }
});

// The Kaleydo TV's own join card (the QR with four seats) lives on its title
// screen only. Paper League's Kaleydo view can sit on a sport setup screen, so
// it asks for the same controller here, but through Paper League's own phone
// page: /controller.html?kaleydo=1 hosts the exact copied remote in a frame.
// The LAN/HTTPS address is used when the TV is local, the page's origin otherwise.
app.get('/api/kaleydo/pad', async (req, res) => {
  const origin = String(req.query.origin || '');
  const local = !origin || /\/\/(localhost|127\.|\[::1\])/.test(origin);
  const lan = localAddresses()[0] || 'localhost';
  const base = PUBLIC_ORIGIN || local
    ? PUBLIC_ORIGIN || (tls ? `https://${lan}:${TLS_PORT}` : `http://${lan}:${PORT}`)
    : origin.replace(/\/+$/, '');
  const room = String(req.query.room || '').toUpperCase();
  const url = `${base}/controller.html?${isPartyRoom(room) ? `room=${room}` : 'kaleydo=1'}`;
  try {
    const qr = await QRCode.toDataURL(url, {
      margin: 1,
      width: 320,
      color: { dark: '#1d2230', light: '#f7f3ea' },
    });
    res.set('Cache-Control', 'no-store').json({ url, qr });
  } catch (err) {
    fail(res, err);
  }
});

// The built Kaleydo remote is a normal static page under /kaleydo/. Keep a
// short alias so its own QR links can use either spelling.
app.get(['/kaleydo/c', '/kaleydo/c/'], (req, res) => {
  const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  res.redirect(302, `/kaleydo/controller.html${query}`);
});

// Kaleydo's LAN join page is normally served by its own HTTP server. The
// public Paper League QR goes straight to the controller, so alias the old
// entry point rather than leaving a dead QR destination.
app.get(['/join', '/join/'], (req, res) => {
  const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  res.redirect(302, `/kaleydo/controller.html${query}`);
});
app.get('/api/trust', (_req, res) => {
  res.set('Access-Control-Allow-Origin', '*').set('Cache-Control', 'no-store').json({ ok: 1 });
});
// This copy runs on the host's trusted HTTPS certificate. Do not hand a phone
// a fake CA profile just because the original LAN copy had that route.
app.get('/kaleido.mobileconfig', (_req, res) => {
  res.status(410).type('text/plain').send('Paper League uses this origin\'s HTTPS certificate; no local CA profile is needed.');
});

app.post('/api/rooms', (_req, res) => {
  const hostToken = randomToken();
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({ code: createRoom({ hostToken }), hostToken });
});

app.post('/api/golf/rooms', (_req, res) => {
  const hostToken = randomToken();
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({ code: createRoom({ golfHostToken: hostToken }), hostToken });
});

/**
 * Pairing link.
 *
 * The client sends its own origin. When that is localhost, a phone could never
 * reach it, so we swap in the machine's LAN address and the HTTPS port.
 */
app.get('/api/pairing', async (req, res) => {
  const code = String(req.query.room || '').toUpperCase();
  if (!roomExists(code)) return res.status(404).json({ error: 'Unknown room.' });
  const origin = String(req.query.origin || '');
  const local = !origin || /\/\/(localhost|127\.|\[::1\])/.test(origin);
  const base = PUBLIC_ORIGIN || local
    ? PUBLIC_ORIGIN || `https://${localAddresses()[0] || 'localhost'}:${TLS_PORT}`
    : origin.replace(/\/$/, '');
  // Golf rooms pair phones to the golf controller page; every other mode keeps the classic remote.
  const page = req.query.page === 'golf' ? 'golf.html' : 'controller.html';
  const url = `${base}/${page}?room=${code}`;
  try {
    const qr = await QRCode.toDataURL(url, {
      margin: 1,
      width: 360,
      color: { dark: '#1d2230', light: '#f7f3ea' },
    });
    res.json({ code, url, qr, local });
  } catch (err) {
    fail(res, err);
  }
});

app.post('/api/accounts', async (req, res) => {
  try {
    res.status(201).json(await accounts.register(req.body || {}));
  } catch (err) {
    fail(res, err);
  }
});

app.post('/api/session', async (req, res) => {
  try {
    res.json(await accounts.login(req.body || {}));
  } catch (err) {
    fail(res, err);
  }
});

app.delete('/api/session', async (req, res) => {
  try {
    await accounts.logout(tokenOf(req));
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});

app.get('/api/me', async (req, res) => {
  const account = await accounts.findByToken(tokenOf(req));
  if (!account) return res.status(401).json({ error: 'Not signed in.' });
  res.json({ profile: accounts.publicProfile(account) });
});

app.patch('/api/me/avatar', async (req, res) => {
  const account = await accounts.findByToken(tokenOf(req));
  if (!account) return res.status(401).json({ error: 'Not signed in.' });
  try {
    res.json({ profile: await accounts.updateAvatar(account, req.body || {}) });
  } catch (err) {
    fail(res, err);
  }
});

app.get('/api/leaderboard', async (req, res) => {
  try {
    const wanted = String(req.query.sport || 'tennis');
    const sport = accounts.SPORTS.includes(wanted) ? wanted : 'tennis';
    res.json({ sport, rows: await accounts.leaderboard(sport, Number(req.query.limit) || 8) });
  } catch (err) {
    fail(res, err);
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

const httpServer = createHttpServer(app);
const httpIo = new Server(httpServer, { transports: ['websocket', 'polling'], cors: { origin: '*' } });
attachRelay(httpIo);
attachGolf(httpIo, { roomExists, ownsGolfRoom });

const tls = ensureCert(path.join(here, 'data'));
let httpsServer = null;
if (tls) {
  httpsServer = createHttpsServer(tls, app);
  const httpsIo = new Server(httpsServer, { transports: ['websocket', 'polling'], cors: { origin: '*' } });
  attachRelay(httpsIo);
  attachGolf(httpsIo, { roomExists, ownsGolfRoom });
}

const lan = localAddresses()[0] || 'localhost';
const localJoinBase = tls ? `https://${lan}:${TLS_PORT}` : `http://${lan}:${PORT}`;
attachKaleydoHub([httpServer, httpsServer], {
  fallbackOrigin: PUBLIC_ORIGIN || localJoinBase, isPartyRoom, ownsPartyRoom, resolveArcadePartySeat,
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log('\n  ✂  PAPER LEAGUE');
  console.log('  ────────────────────────────────────────────');
  console.log(`  Screen       http://localhost:${PORT}/`);
  if (tls) {
    console.log(`  Phone        https://${lan}:${TLS_PORT}/controller.html`);
    console.log('               (the phone will warn once about the dev certificate)');
  } else {
    console.log('  Phone        unavailable — openssl missing, sensors need HTTPS');
  }
  console.log('');
});

if (httpsServer) {
  httpsServer.listen(TLS_PORT, '0.0.0.0', () => {
    console.log(`  Phone relay listening on ${TLS_PORT}\n`);
  });
}
