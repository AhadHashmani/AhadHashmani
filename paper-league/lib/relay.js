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
// A dropped phone keeps its slot this long, so it rejoins the same seat.
export const SEAT_HOLD_MS = 120000;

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
  // Slots held for a dropped phone: the screen lets a bot drive them meanwhile.
  const away = [...(rooms.get(room)?.held?.keys() || [])].sort((a, b) => a - b);
  return { room, phones, away, screens: screensIn(room).length };
}

/** An account changed its look: tell every room it is in, so the TV repaints. */
export function refreshAccount(id) {
  const rooms = new Set();
  for (const s of sockets) if (s.data.account?.id === id && s.data.room) rooms.add(s.data.room);
  for (const room of rooms) broadcastPresence(room);
}

/** Forget holds that ran out. */
function heldFor(room) {
  const entry = rooms.get(room);
  if (!entry) return new Map();
  entry.held ||= new Map();
  const now = Date.now();
  for (const [slot, hold] of entry.held) if (hold.until < now) entry.held.delete(slot);
  return entry.held;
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
        const taken = new Set(phonesIn(room).filter((s) => s !== socket).map((s) => s.data.slot));
        const held = heldFor(room);
        // A returning phone (same seat key) gets its old slot back; a new phone
        // skips held slots unless nothing else is free.
        const key = typeof payload.seat === 'string' && payload.seat ? payload.seat.slice(0, 48) : null;
        let slot = key ? [...held].find(([n, h]) => h.key === key && !taken.has(n))?.[0] : undefined;
        if (slot === undefined) slot = [0, 1, 2, 3].find((n) => !taken.has(n) && !held.has(n));
        if (slot === undefined) slot = [0, 1, 2, 3].find((n) => !taken.has(n));
        if (slot === undefined) {
          socket.emit('slot-denied', { reason: 'All four player slots are full.' });
          return;
        }
        held.delete(slot);
        socket.data.slot = slot;
        socket.data.seat = key;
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
    /**
     * A hit or death belongs to one seat. A screen packet names that seat in
     * `target` (or `slot`); route it there instead of buzzing all four phones.
     * A packet without a target keeps the old broadcast behaviour.
     */
    socket.on('feedback', (data = {}) => {
      const target = Number.isInteger(data.target) ? data.target : (Number.isInteger(data.slot) ? data.slot : null);
      if (socket.data.role === 'screen' && target !== null) {
        for (const peer of sockets) {
          if (peer.data.room === socket.data.room && peer.data.role === 'phone' && peer.data.slot === target) {
            peer.emit('feedback', { ...data, slot: target, target });
          }
        }
        return;
      }
      forward(socket, 'feedback', data);
    });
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
     * The screen owns the match, but the server owns whose career it lands on.
     * A race/doubles result carries a `seats` array so every signed-in phone
     * seat is credited with its own result; older single-owner payloads keep
     * the seat-0-then-screen fallback. A guest can never name an account.
     */
    socket.on('match:end', async (payload = {}) => {
      if (socket.data.role !== 'screen' || !socket.data.room) return;
      const room = socket.data.room;
      const sport = String(payload.sport || 'tennis');
      const seats = Array.isArray(payload.seats) ? payload.seats : null;
      const saved = new Set();

      const record = async (owner, result) => {
        if (!owner || saved.has(owner.id)) return false;
        saved.add(owner.id);
        try {
          const profile = await accounts.recordMatch(owner, sport, result || {});
          for (const s of sockets) {
            if (s.data.room === room && s.data.account?.id === owner.id) {
              s.emit('profile:update', profile);
            }
          }
          return true;
        } catch {
          /* one bad seat result must not drop the others */
          return false;
        }
      };

      if (seats) {
        for (const phone of phonesIn(room)) {
          if (!phone.data.account) continue;
          const entry = seats.find((s) => Number(s.slot) === phone.data.slot);
          if (entry) await record(phone.data.account, entry.result);
        }
        // A signed-in screen still gets the local result when no phone seat
        // owned this match (for example, a solo race on a TV login).
        if (!saved.size) await record(socket.data.account, payload.result || {});
        return;
      }

      const phone = phonesIn(room).find((s) => s.data.slot === 0 && s.data.account);
      await record(phone?.data.account || socket.data.account, payload.result || {});
    });

    socket.on('disconnect', () => {
      sockets.delete(socket);
      slotOf.delete(socket.id);
      if (socket.data.role === 'phone' && socket.data.seat && rooms.has(socket.data.room)) {
        heldFor(socket.data.room).set(socket.data.slot, { key: socket.data.seat, until: Date.now() + SEAT_HOLD_MS });
      }
      broadcastPresence(socket.data.room);
    });
  });
}
