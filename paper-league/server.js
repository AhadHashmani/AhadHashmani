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
import { attachRelay, createRoom, roomExists } from './lib/relay.js';
import * as accounts from './lib/accounts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const TLS_PORT = Number(process.env.TLS_PORT || 8443);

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

app.post('/api/rooms', (_req, res) => {
  res.status(201).json({ code: createRoom() });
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
  const base = local
    ? `https://${localAddresses()[0] || 'localhost'}:${TLS_PORT}`
    : origin.replace(/\/$/, '');
  const url = `${base}/controller.html?room=${code}`;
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
attachRelay(new Server(httpServer, { transports: ['websocket', 'polling'], cors: { origin: '*' } }));

const tls = ensureCert(path.join(here, 'data'));
let httpsServer = null;
if (tls) {
  httpsServer = createHttpsServer(tls, app);
  attachRelay(new Server(httpsServer, { transports: ['websocket', 'polling'], cors: { origin: '*' } }));
}

const lan = localAddresses()[0] || 'localhost';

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
