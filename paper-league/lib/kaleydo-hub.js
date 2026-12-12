/**
 * A small local hub for the Kaleydo World paper edition.
 *
 * The copied Kaleydo app was built for its own Node server: TV page opens
 * `/ws?role=tv`, phones open `/ws?role=pad&pid=…`, and the two relay JSON
 * frames. Paper League already owns the HTTP and socket.io servers, so this
 * module mounts the same tiny relay on `/ws` without starting a second app.
 *
 * It deliberately implements the local transport only. The online-room and
 * iOS HTTP fallback are Kaleydo's server's job; on a LAN/HTTPS page the
 * WebSocket is the transport both ends try first.
 */
import { WebSocketServer } from 'ws';

const cleanPid = (value) => {
  const pid = String(value || '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40);
  return pid.length >= 6 ? pid : null;
};

const cleanName = (value) => String(value || '')
  .replace(/[^\p{L}\p{N} _.'-]/gu, '')
  .trim()
  .slice(0, 12) || 'Player';

const parse = (raw) => {
  try { return JSON.parse(raw.toString()); } catch { return null; }
};

export function attachKaleydoHub(servers, {
  fallbackOrigin = null, isPartyRoom = () => false, ownsPartyRoom = () => false,
  resolveArcadePartySeat = () => null,
} = {}) {
  const listeners = Array.isArray(servers) ? servers.filter(Boolean) : [servers].filter(Boolean);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const channels = new Map();

  const send = (ws, msg) => {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(msg)); } catch { /* socket closed between checks */ }
    }
  };
  const helloFor = (req, { party, pads }) => {
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const hostname = String(host).replace(/^\[|\]:?\d*$/g, '').split(':')[0];
    const localHost = ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname);
    const proto = forwarded || (req.socket.encrypted || !localHost ? 'https' : 'http');
    const base = localHost && fallbackOrigin ? fallbackOrigin : `${proto}://${host}`;
    // The copied app's phone page is the Vite build of controller.html. A
    // direct link avoids Kaleydo's certificate/trust join page, which belongs
    // to its own LAN server and is not needed on the Paper League origin.
    const padUrl = party ? `${base}/controller.html?room=${party}` : `${base}/kaleydo/controller.html`;
    return {
      type: 'hello',
      joinUrl: padUrl,
      padUrl,
      caUrl: null,
      ips: [],
      dev: false,
      pads: [...pads.values()].map(({ pid, name }) => ({ pid, name, transport: 'ws' })),
    };
  };

  const originAllowed = (req) => {
    const origin = String(req.headers.origin || '');
    if (!origin) return true; // native/CLI clients do not send a browser Origin
    try {
      const parsed = new URL(origin);
      const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
      if (parsed.host === requestHost) return true;
      // The preview proxy can rewrite Host to loopback while preserving the
      // browser's public Origin. Only trust a preview origin on a loopback
      // request; LAN pages still have to match their own Host exactly.
      const requestName = requestHost.replace(/^\[|\]:?\d*$/g, '').split(':')[0].toLowerCase();
      // The cloud preview proxy forwards to a private VM address (for example
      // 10.90.0.21:3000) while preserving the browser's preview Origin.
      const privateHost = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|::1)/.test(requestName);
      return privateHost && /\.freebuff\.site$/i.test(parsed.hostname);
    } catch {
      return false;
    }
  };

  const release = (channel) => {
    if (!channel.tv && !channel.pads.size) channels.delete(channel.party);
  };

  const attachTv = (ws, req, channel) => {
    const { tv, pads } = channel;
    if (tv && tv !== ws) {
      send(tv, { type: 'replaced' });
      try { tv.close(); } catch {}
    }
    channel.tv = ws;
    send(ws, helloFor(req, channel));
    ws.on('message', (raw) => {
      const msg = parse(raw);
      if (!msg) return;
      if (msg.type === 'ping') {
        send(ws, { type: 'pong', t: Number(msg.t) || 0, st: Date.now() });
        return;
      }
      if (msg.type === 'to-pad') {
        const target = msg.pid === '*' ? [...pads.values()] : [pads.get(msg.pid)];
        for (const pad of target) if (pad) send(pad.ws, msg.msg);
      }
    });
    ws.on('close', () => {
      if (channel.tv === ws) channel.tv = null;
      release(channel);
    });
  };

  const attachPad = (ws, url, channel, member) => {
    const { pads } = channel;
    const pid = member?.id || cleanPid(url.searchParams.get('pid'));
    if (!pid) {
      ws.close(1008, 'missing pid');
      release(channel);
      return;
    }
    const pad = {
      pid,
      name: cleanName(member?.name || url.searchParams.get('name')),
      ws,
    };
    const previous = pads.get(pid);
    if (previous && previous.ws !== ws) {
      try { previous.ws.close(); } catch {}
    }
    pads.set(pid, pad);
    send(channel.tv, { type: 'pad-join', pid, name: pad.name, transport: 'ws' });

    ws.on('message', (raw) => {
      const msg = parse(raw);
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'ping') {
        send(ws, { type: 'pong', t: Number(msg.t) || 0, st: Date.now() });
        return;
      }
      if (msg.type === 'hello') {
        if (member) msg.name = pad.name;
        else if (typeof msg.name === 'string') pad.name = cleanName(msg.name);
      }
      // The TV is authoritative; it applies the age correction and controls
      // whose turn it is. The hub only carries the frame.
      send(channel.tv, { type: 'pad', pid, rt: Date.now(), msg });
    });
    ws.on('close', () => {
      if (pads.get(pid) !== pad) return;
      pads.delete(pid);
      send(channel.tv, { type: 'pad-leave', pid });
      release(channel);
    });
  };

  for (const server of listeners) {
    server.on('upgrade', (req, socket, head) => {
      let url;
      try { url = new URL(req.url, 'http://paper-league'); } catch { return; }
      if (url.pathname !== '/ws') return; // socket.io and every other upgrade path stay untouched
      const role = url.searchParams.get('role');
      if (role !== 'tv' && role !== 'pad') {
        socket.destroy();
        return;
      }
      const party = url.searchParams.get('party') || '';
      const member = party && role === 'pad' ? resolveArcadePartySeat(party, url.searchParams.get('partySession')) : null;
      if (!originAllowed(req) || (party && (!isPartyRoom(party)
        || (role === 'tv' ? !ownsPartyRoom(party, url.searchParams.get('partyHost')) : !member)))) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        if (!channels.has(party)) channels.set(party, { party, pads: new Map(), tv: null });
        const channel = channels.get(party);
        ws.setNoDelay?.(true);
        if (role === 'tv') attachTv(ws, req, channel);
        else attachPad(ws, url, channel, member);
      });
    });
  }
}
