import { Peer } from 'peerjs';
import QRCode from 'qrcode';
import { attachRelay, createRoom, roomExists, ownsGolfRoom, isPartyRoom, ownsPartyRoom, resolveArcadePartySeat } from '../../lib/relay.js';
import { attachGolf } from '../../lib/golf-room.js';
import { attachKaleydoHub } from '../../lib/kaleydo-hub.js';
import { playtests } from '../../lib/playtest.js';
import { feedback } from './report.js';

const root = location.origin + PAPER_BASE;
const isPhone = /\/(controller|golf)\.html$/.test(location.pathname);
const id = () => crypto.randomUUID();
class Events {
  handlers = new Map();
  on(key, fn) {
    if (!this.handlers.has(key)) this.handlers.set(key, new Set());
    this.handlers.get(key).add(fn);
    return this;
  }
  off(key, fn) {
    if (fn) this.handlers.get(key)?.delete(fn);
    else this.handlers.delete(key);
    return this;
  }
  fire(key, ...args) {
    for (const fn of this.handlers.get(key) || []) fn(...args);
  }
}

// Multiplex the lobby, the golf pad and the embedded arcade pad over a
// single connection. All authoritative game rules stay on the display.
function host() {
  const io = new Events();
  attachRelay(io);
  attachGolf(io, { roomExists, ownsGolfRoom });
  attachKaleydoHub(io, { isPartyRoom, ownsPartyRoom, resolveArcadePartySeat });
  return (send, remote) => {
    const channels = new Map();
    function drop(key) {
      const sock = channels.get(key);
      if (!sock) return;
      channels.delete(key);
      sock.readyState = 3;
      sock.fire('disconnect');
      sock.fire('close');
    }
    return {
      close: () => [...channels.keys()].forEach(drop),
      receive([key, op, value, ack]) {
        if (typeof key !== 'string' || key.length > 50) return;
        if (op === 'close') return drop(key);
        if (op === 'open') {
          if (channels.size >= 5 || channels.has(key)) return;
          const sock = new Events();
          channels.set(key, sock);
          Object.assign(sock, {
            id: id(), data: {}, readyState: 1,
            emit: (event, data) => send([key, event, data]),
            send: data => send([key, 'message', data]),
            close() { drop(key); send([key, 'close']); },
            destroy() { this.close(); }, write() {},
          });
          if (!value) io.fire('connection', sock);
          else {
            let url;
            try { url = new URL(value, root); } catch { return sock.close(); }
            if (url.pathname !== '/ws' || url.searchParams.get('role') !== (remote ? 'pad' : 'tv')) return sock.close();
            io.fire('upgrade', { url: value, socket: { encrypted: true }, headers: { host: location.host, origin: location.origin } }, sock);
          }
          return;
        }
        const socket = channels.get(key);
        if (!socket || op === 'disconnect' || op === 'connection' || op === 'close') return;
        if (remote && op === 'register' && value?.role !== 'phone') return;
        socket.fire(op, value, ack ? result => send([key, 'reply', [ack, result]]) : undefined);
      },
    };
  };
}

function network() {
  const clients = new Map();
  const target = isPhone ? new URLSearchParams(location.hash.slice(1)).get('peer') : 'paper-'+id();
  const accept = isPhone ? null : host();
  const receive = ([key, type, value]) => clients.get(key)?.receive(type, value);
  const local = accept?.(data => queueMicrotask(() => receive(data)), false);
  let send = local && (data => queueMicrotask(() => local.receive(data)));
  function connect(output) {
    send = output;
    for (const c of clients.values()) c.start();
  }
  function disconnect() {
    send = null;
    for (const c of clients.values()) c.stop();
  }
  // Two tabs on the same device need neither ICE nor internet signaling.
  const localBus = target && window.BroadcastChannel && new BroadcastChannel(target);
  const tab = id();
  let sameDevice = false;
  const neighbours = new Map();
  if (localBus) localBus.onmessage = ({ data: [dest, type, data] }) => {
    if (isPhone) {
      if (tab !== dest) return;
      if (type === 'here' && !send) {
        sameDevice = true;
        connect(packet => localBus.postMessage([tab,'toScreen',packet]));
      }
      if (type === 'toPhone') receive(data);
    } else if (type === 'find') {
      if (!neighbours.has(dest)) neighbours.set(dest, accept(packet => localBus.postMessage([dest,'toPhone',packet]), true));
      localBus.postMessage([dest,'here']);
    } else if (type === 'toScreen') neighbours.get(dest)?.receive(data);
    else if (type === 'left') { neighbours.get(dest)?.close(); neighbours.delete(dest); }
  };
  if (isPhone) {
    localBus?.postMessage([tab,'find']);
    addEventListener('pagehide', () => localBus?.postMessage([tab,'left']));
  }

  function startPeer() {
    if (sameDevice || !target) return;
    const peer = isPhone ? new Peer() : new Peer(target);
    let conn, retry;
    function dial() {
      if (sameDevice || !peer.open || conn?.open) return;
      conn?.close();
      const link = conn = peer.connect(target, { serialization: 'json', reliable: true });
      clearTimeout(retry);
      retry = setTimeout(dial, 12000);
      link.on('open', () => {
        if (link !== conn || sameDevice) return link.close();
        clearTimeout(retry);
        connect(data => link.send(data));
      });
      link.on('data', data => { if (link === conn) receive(data); });
      link.on('close', () => {
        if (link !== conn || sameDevice) return;
        disconnect();
        clearTimeout(retry);
        retry = setTimeout(dial, 1300);
      });
    }
    if (isPhone) {
      peer.on('open', dial);
      setTimeout(() => {
        if (send) return;
        const status = document.getElementById('party-note') || document.getElementById('diag');
        if (status) {
          status.hidden = false;
          status.textContent = 'Keep the game screen open, join the same Wi-Fi, then scan the current QR code again.';
        }
      }, 10000);
    }
    else peer.on('connection', link => {
      const client = accept(packet => link.open && link.send(packet), true);
      link.on('data', packet => { if (Array.isArray(packet)) client.receive(packet); });
      link.on('close', client.close);
    });
    peer.on('disconnected', () => setTimeout(() => {
      if (peer.disconnected && !peer.destroyed) peer.reconnect();
    }, 2200));
    peer.on('error', () => {
      if (isPhone && !send) for (const c of clients.values()) c.fire('connect_error');
      const hint = document.getElementById('pair-hint');
      if (hint) hint.textContent = 'Pairing unavailable. Reload to retry or play with the keyboard.';
    });
  }
  setTimeout(startPeer, isPhone ? 180 : 0);

  class Client extends Events {
    key = id();
    connected = false;
    pending = new Map();
    constructor(url) {
      super();
      this.url = url;
      clients.set(this.key, this);
      if (send) queueMicrotask(() => this.start());
    }
    start() {
      if (!clients.has(this.key) || this.connected || !send) return;
      this.connected = true;
      send([this.key, 'open', this.url]);
      this.fire('connect');
    }
    emit(type, data, cb) {
      if (!send || !this.connected) return;
      const ack = cb && id();
      if (ack) {
        const timer = setTimeout(() => { this.pending.delete(ack); cb(new Error('timeout')); }, 5000);
        this.pending.set(ack, result => { clearTimeout(timer); cb(null, result); });
      }
      send([this.key, type, data, ack]);
    }
    timeout() { return this; }
    receive(type, data) {
      if (type === 'reply') {
        this.pending.get(data[0])?.(data[1]);
        this.pending.delete(data[0]);
      } else if (type === 'close') this.disconnect();
      else this.fire(type, data);
    }
    stop() {
      this.connected = false;
      this.fire('disconnect');
      if (this.url) clients.delete(this.key);
    }
    disconnect() {
      clients.delete(this.key);
      if (this.connected) send?.([this.key,'close']);
      this.stop();
    }
  }
  return { target, open: url => new Client(url) };
}

// Only the same-origin game embeds use their parent's transport.
let bridge;
try { if (window.parent !== window) bridge = window.parent.paperNetwork; } catch {}
bridge ||= network();
window.paperNetwork = bridge;
window.io = () => {
  const client = bridge.open();
  addEventListener('pagehide', () => client.disconnect(), {once:true});
  return client;
};
if (location.pathname.includes('/kaleydo/')) {
  const Native = WebSocket;
  window.WebSocket = class extends EventTarget {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    readyState = 0;
    bufferedAmount = 0;
    constructor(url) {
      super();
      if (new URL(url).pathname !== '/ws') return new Native(url);
      const client = this.client = bridge.open(url);
      client.on('connect', () => { this.readyState = 1; this.notify(new Event('open')); });
      client.on('message', data => this.notify(new MessageEvent('message',{data})));
      client.on('disconnect', () => {
        this.readyState = 3;
        this.notify(new CloseEvent('close'));
      });
      addEventListener('pagehide', () => this.close(), {once:true});
    }
    notify(evt) { this.dispatchEvent(evt); this['on'+evt.type]?.(evt); }
    send(data) { this.client.emit('message',data); }
    close() { if (this.readyState !== 3) this.client.disconnect(); }
  };
}

const http = window.fetch.bind(window);
window.fetch = async (input, opts) => {
  const u = new URL(input.url || input, location.href);
  if (u.origin !== location.origin || !u.pathname.startsWith('/api/')) return http(input, opts);
  const path = u.pathname;
  if (path === '/api/info') return Response.json({cloud:false});
  if (path === '/api/leaderboard') return Response.json({rows:[]});
  if (path === '/api/rooms' || path === '/api/golf/rooms') {
    const hostToken = id();
    const code = createRoom(path.includes('golf') ? {golfHostToken:hostToken} : {hostToken});
    return Response.json({code,hostToken});
  }
  if (path === '/api/pairing' || path === '/api/kaleydo/pad') {
    const room = u.searchParams.get('room');
    if (!isPhone && !roomExists(room)) return Response.json({error:'Room closed'}, {status:404});
    const page = u.searchParams.get('page') === 'golf' ? 'golf' : 'controller';
    const url = root + '/' + page + '.html?room=' + encodeURIComponent(room) + '#peer=' + bridge.target;
    const qr = await QRCode.toDataURL(url, {width:360,margin:2});
    return Response.json({url, qr, code:room});
  }
  return Response.json({error:'This edition supports guest play only.'},{status:404});
};
window.paperFeedback = () => feedback(playtests.cache.events);
