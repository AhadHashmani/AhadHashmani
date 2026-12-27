import { collectPlaytests } from './playtest.js';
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
import { lookById } from '../shared/athlete-looks.js';
import * as accounts from './accounts.js';
import { randomToken } from '../shared/golf-protocol.js';
import { KALEYDO_SPORTS } from '../shared/kaleydo.js';

const sockets = new Set();
const rooms = new Map();
const slotOf = new Map();
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PARTY_MODES = new Set(['lobby', 'tennis', 'flight', 'race', 'isles', 'hoops', 'hockey', 'golf', 'arcade']);
const ARCADE_GAMES = new Set(KALEYDO_SPORTS.map(({ id }) => id));
export const MAX_PLAYERS = 4;
const MAX_PARTY_PLAYERS = 8;

export function createRoom({ golfHostToken = null, hostToken = null } = {}) {
  let code = '';
  do {
    code = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
  } while (rooms.has(code));
  const selection = { mode: 'lobby', game: null, golfRoom: null, revision: 0 };
  rooms.set(code, { code, createdAt: Date.now(), phones: new Set(), golfHostToken, hostToken, selection, members: new Map() });
  return code;
}

export function roomExists(code) {
  return rooms.has(String(code || '').toUpperCase());
}

export function ownsGolfRoom(code, token) {
  return typeof token === 'string' && rooms.get(String(code || '').toUpperCase())?.golfHostToken === token;
}

export function isPartyRoom(code) {
  return Boolean(rooms.get(code)?.hostToken);
}

export function ownsPartyRoom(code, token) {
  return Boolean(token && rooms.get(code)?.hostToken === token);
}

export function resolveGolfPartySeat(code, session, golfRoom) {
  const entry = rooms.get(code);
  if (entry?.selection.mode !== 'golf' || entry.selection.golfRoom !== golfRoom) return null;
  return partySeat(code, session);
}

export function resolveArcadePartySeat(code, session) {
  if (rooms.get(code)?.selection.mode !== 'arcade') return null;
  return partySeat(code, session);
}

function partySeat(code, session) {
  if (!session) return null;
  const phone = phonesIn(code).find((s) => s.data.member?.session === session);
  if (!phone) return null;
  return { id: phone.data.member.id, name: phone.data.account?.handle || `Player ${phone.data.slot + 1}` };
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
      avatar: s.data.account?.avatar || s.data.guestAvatar || null,
      member: s.data.member?.id,
      ready: Boolean(s.data.member?.ready),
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
  if (isPartyRoom(room) && (event === 'motion' || event === 'command')) {
    if (socket.data.role === 'phone' && !socket.data.member?.ready) return;
    if (socket.data.role === 'screen' && !socket.data.partyHost) return;
  }
  const toRole = socket.data.role === 'phone' ? 'screen' : 'phone';
  const payload = { ...data, slot: socket.data.slot };
  for (const peer of sockets) {
    if (peer === socket || peer.data.room !== room || peer.data.role !== toRole) continue;
    peer.emit(event, payload);
  }
}

function sendSelection(socket, entry) {
  socket.emit('party:state', { ...entry.selection, ready: Boolean(socket.data.member?.ready) });
}

export function attachRelay(io) {
  io.on('connection', (socket) => {
    collectPlaytests(socket);
    sockets.add(socket);
    socket.data.role = null;
    socket.data.room = null;
    socket.data.slot = null;
    socket.data.account = null;

    socket.on('register', async (payload = {}) => {
      if (!payload || typeof payload !== 'object') return;
      const role = payload.role === 'phone' || payload.role === 'screen' ? payload.role : null;
      if (!role) return;
      const room = String(payload.room || '').toUpperCase().slice(0, 6);
      const entry = rooms.get(room);
      const previousRoom = socket.data.room;
      const partyHost = role === 'screen' && ownsPartyRoom(room, payload.hostToken);
      if (role === 'screen' && entry?.hostToken && !partyHost) return;

      if (role === 'phone') {
        if (!entry) {
          socket.emit('room-missing', { room });
          return;
        }
        const phones = phonesIn(room);
        let member = previousRoom === room ? socket.data.member : null;
        if (!member && entry.hostToken) member = entry.members.get(payload.partySession);
        const duplicate = member && phones.find((s) => s !== socket && s.data.member === member);
        const taken = new Set(phones.filter((s) => s !== socket && s !== duplicate).map((s) => s.data.slot));
        const limit = entry.hostToken ? MAX_PARTY_PLAYERS : MAX_PLAYERS;
        const preferred = member?.slot ?? (previousRoom === room ? socket.data.slot : null);
        const slot = Number.isInteger(preferred) && !taken.has(preferred)
          ? preferred : Array.from({ length: limit }, (_, i) => i).find((n) => !taken.has(n));
        if (slot === undefined) {
          socket.emit('slot-denied', { reason: `All ${limit} player slots are full.` });
          return;
        }
        if (entry.hostToken) {
          if (!member) {
            member = { id: randomToken(), session: randomToken(), slot, ready: false };
            entry.members.set(member.session, member);
          }
          member.slot = slot;
          socket.data.member = member;
          if (duplicate) {
            duplicate.data.role = null;
            duplicate.data.member = null;
            duplicate.emit('party:replaced');
          }
        } else socket.data.member = null;
        socket.data.slot = slot;
      } else Object.assign(socket.data, { member: null, slot: null });

      socket.data.partyHost = partyHost;
      socket.data.role = role;
      socket.data.room = room;
      slotOf.set(socket.id, socket.data.slot);

      const registration = Symbol();
      socket.data.registration = registration;
      let account = null;
      if (payload.token) {
        try { account = await accounts.findByToken(String(payload.token)); } catch { /* guest */ }
      }
      if (socket.data.registration !== registration || !sockets.has(socket)) return;
      socket.data.account = account;
      const choice = role === 'phone' && lookById(payload.avatar?.species);
      socket.data.guestAvatar = choice ? {
        species: choice.id, palette: choice.palette, hand: payload.hand === 'left' ? 'left' : 'right',
        name: typeof payload.name === 'string' ? payload.name.trim().slice(0, 16) : '',
      } : null;

      socket.emit('registered', {
        role,
        room,
        slot: socket.data.slot,
        handle: socket.data.account?.handle || null,
        avatar: socket.data.account?.avatar || null,
        ...(socket.data.member ? { partySession: socket.data.member.session } : {}),
      });
      if (role === 'phone' && entry?.hostToken) sendSelection(socket, entry);
      if (previousRoom && previousRoom !== room) broadcastPresence(previousRoom);
      broadcastPresence(room);
    });

    socket.on('party:select', (payload = {}) => {
      if (!payload || typeof payload !== 'object') return;
      const entry = rooms.get(socket.data.room);
      if (!socket.data.partyHost || socket.data.role !== 'screen' || !entry?.hostToken || !PARTY_MODES.has(payload.mode)) return;
      const mode = payload.mode;
      const game = mode === 'arcade' && ARCADE_GAMES.has(payload.game) ? payload.game : null;
      const golfRoom = mode === 'golf' && ownsGolfRoom(payload.golfRoom, payload.golfHostToken)
        ? payload.golfRoom : null;
      if ((mode === 'golf' && !golfRoom) || (mode === 'arcade' && !game)) return;
      const prev = entry.selection;
      if (prev.mode === mode && prev.game === game && prev.golfRoom === golfRoom) return;
      entry.selection = { mode, game, golfRoom, revision: prev.revision + 1 };
      for (const member of entry.members.values()) member.ready = false;
      for (const phone of phonesIn(entry.code)) sendSelection(phone, entry);
      broadcastPresence(entry.code);
    });

    socket.on('party:ready', (payload = {}) => {
      if (!payload || typeof payload !== 'object') return;
      const entry = rooms.get(socket.data.room);
      const ready = payload.ready !== false;
      if (socket.data.role !== 'phone' || !socket.data.member || !entry || entry.selection.mode === 'lobby'
        || entry.selection.revision !== payload.revision || socket.data.member.ready === ready) return;
      socket.data.member.ready = ready;
      sendSelection(socket, entry);
      broadcastPresence(entry.code);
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
      broadcastPresence(socket.data.room);
    });
  });
}
