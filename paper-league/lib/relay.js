/**
 * The relay.
 *
 * The screen holds the game state; the server only routes packets. A phone
 * streams ~60 orientation samples a second at the screen, and the screen sends
 * haptics and match results back. Rooms keep two laptops (and their phones) on
 * one server from ever seeing each other's packets.
 *
 * Sockets are tracked in a Set rather than socket.io rooms because the same
 * relay is attached to two servers (plain HTTP for the laptop/proxy, HTTPS for
 * the phones, which need a secure context). A broadcast is then just an
 * iteration, and it works identically across both transports.
 */
import * as accounts from './accounts.js';

const sockets = new Set();
const rooms = new Map();
const slotOf = new Map();
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MAX_PLAYERS = 4;

export function createRoom() {
  let code = '';
  do {
    code = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  } while (rooms.has(code));
  rooms.set(code, { code, createdAt: Date.now(), phones: new Set() });
  return code;
}

export function roomExists(code) {
  return rooms.has(String(code || '').toUpperCase());
}

function phonesIn(room) {
  return [...sockets].filter((s) => s.data.room === room && s.data.role === 'phone');
}

function screensIn(room) {
  return [...sockets].filter((s) => s.data.room === room && s.data.role === 'screen');
}

function presenceFor(room) {
  const phones = phonesIn(room)
    .map((s) => ({
      slot: s.data.slot,
      handle: s.data.account?.handle || null,
      avatar: s.data.account?.avatar || null,
      connected: true,
    }))
    .sort((a, b) => a.slot - b.slot);
  return { room, phones, screens: screensIn(room).length };
}

export function broadcastPresence(room) {
  if (!room || !rooms.has(room)) return;
  const payload = presenceFor(room);
  for (const s of sockets) {
    if (s.data.room === room && s.data.role) s.emit('presence', payload);
  }
  const entry = rooms.get(room);
  if (entry) entry.phones = new Set(phonesIn(room).map((s) => s.id));
}

function forward(socket, event, data) {
  const room = socket.data.room;
  if (!room) return;
  const toRole = socket.data.role === 'phone' ? 'screen' : 'phone';
  const payload = { ...data, slot: socket.data.slot };
  for (const peer of sockets) {
    if (peer === socket || peer.data.room !== room || peer.data.role !== toRole) continue;
    peer.emit(event, payload);
  }
}

export function attachRelay(io) {
  io.on('connection', (socket) => {
    sockets.add(socket);
    socket.data.role = null;
    socket.data.room = null;
    socket.data.slot = null;
    socket.data.account = null;

    socket.on('register', async (payload = {}) => {
      const role = payload.role === 'phone' || payload.role === 'screen' ? payload.role : null;
      if (!role) return;
      const room = String(payload.room || '').toUpperCase().slice(0, 6);

      if (role === 'phone') {
        if (!rooms.has(room)) {
          socket.emit('room-missing', { room });
          return;
        }
        const taken = new Set(phonesIn(room).map((s) => s.data.slot));
        const slot = [0, 1, 2, 3].find((n) => !taken.has(n));
        if (slot === undefined) {
          socket.emit('slot-denied', { reason: 'All four player slots are full.' });
          return;
        }
        socket.data.slot = slot;
      }

      socket.data.role = role;
      socket.data.room = room;
      slotOf.set(socket.id, socket.data.slot);

      if (payload.token) {
        try {
          socket.data.account = await accounts.findByToken(String(payload.token));
        } catch {
          socket.data.account = null;
        }
      }

      socket.emit('registered', {
        role,
        room,
        slot: socket.data.slot,
        handle: socket.data.account?.handle || null,
        avatar: socket.data.account?.avatar || null,
      });
      broadcastPresence(room);
    });

    socket.on('motion', (data) => forward(socket, 'motion', data));
    socket.on('command', (data) => forward(socket, 'command', data));
    socket.on('feedback', (data) => forward(socket, 'feedback', data));
    /**
     * The screen owns the match, so the live HUD travels screen → phones. It is
     * a broadcast rather than a forward because one TV can have four phones
     * watching the same score.
     */
    socket.on('hud', (data = {}) => {
      if (socket.data.role !== 'screen' || !socket.data.room) return;
      for (const peer of sockets) {
        if (peer.data.room === socket.data.room && peer.data.role === 'phone') {
          peer.emit('hud', data);
        }
      }
    });
    socket.on('ping-probe', (data) => forward(socket, 'ping-probe', data));
    socket.on('pong-probe', (data) => forward(socket, 'pong-probe', data));

    /**
     * The screen owns the match, but the server owns whose career it lands on:
     * the logged-in phone in slot 0 first, then the logged-in screen. A guest
     * can't name an account, so a result can only ever credit its own device.
     */
    socket.on('match:end', async (payload = {}) => {
      if (socket.data.role !== 'screen' || !socket.data.room) return;
      const room = socket.data.room;
      const phone = phonesIn(room).find((s) => s.data.slot === 0 && s.data.account);
      const owner = phone?.data.account || socket.data.account || null;
      if (!owner) return;
      try {
        const sport = String(payload.sport || 'tennis');
        const profile = await accounts.recordMatch(owner, sport, payload.result || {});
        for (const s of sockets) {
          if (s.data.room === room && s.data.account?.id === owner.id) {
            s.emit('profile:update', profile);
          }
        }
      } catch {
        /* a bad result payload must never take the relay down */
      }
    });

    socket.on('disconnect', () => {
      sockets.delete(socket);
      slotOf.delete(socket.id);
      broadcastPresence(socket.data.room);
    });
  });
}
