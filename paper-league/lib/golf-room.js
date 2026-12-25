/**
 * Paper League Golf — Meeting Rooms on the server.
 *
 * The shared display is the authority for rules, physics, scores and turns.
 * The server owns what must outlive a socket: up to eight seats per room,
 * a reconnect token per seat, name-keyed local profiles, a cached display
 * snapshot for a refresh, and idempotent result recording. It routes:
 *
 *   phone  → display : seated, validated, sequenced inputs
 *   display→ phones  : broadcast state / events, targeted you / ack
 *
 * `GolfRooms` is plain logic (unit-tested); `attachGolf(io)` is the socket glue
 * and may be called for both the HTTP and HTTPS Socket.IO servers.
 */
import {
  EVENTS, JOIN_ERRORS, MAX_SEATS, ROOM_TTL_MS, RECONNECT_GRACE_MS, EMOTE_COOLDOWN_MS,
  cleanName, profileKey, cleanInput, cleanOptions, presetById, randomToken, SEAT_LOOKS,
} from '../shared/golf-protocol.js';
import { resolveGolfPartySeat } from './relay.js';

export class GolfRooms {
  constructor({ now = () => Date.now(), roomExists = () => true } = {}) {
    this.now = now;
    this.roomExists = roomExists;
    this.rooms = new Map();
  }

  /** Open (or refresh) a Meeting Room for a display. */
  host(code, options = {}) {
    const key = String(code || '').toUpperCase();
    if (!key || !this.roomExists(key)) return { ok: false, code: 'room-missing' };
    let r = this.rooms.get(key);
    if (!r) {
      r = { code: key, createdAt: this.now(), lastActive: this.now(), options: cleanOptions(options), seats: Array(MAX_SEATS).fill(null), snapshot: null, latestState: null, latestYou: new Map(), running: false, closed: false };
      this.rooms.set(key, r);
    } else {
      r.options = cleanOptions({ ...r.options, ...options });
      r.closed = false;
    }
    r.lastActive = this.now();
    return { ok: true, room: r };
  }

  room(code) {
    return this.rooms.get(String(code || '').toUpperCase()) || null;
  }

  _expired(r) {
    return !r || r.closed || this.now() - r.lastActive > ROOM_TTL_MS;
  }

  _err(code, extra = {}) {
    return { ok: false, code, message: JOIN_ERRORS[code], ...extra };
  }

  /** Live controller seats are separate from name-based guest profiles. */
  join(code, { name, preset, token, partyId } = {}) {
    const key = String(code || '').toUpperCase();
    if (!this.roomExists(key)) return this._err('room-missing');
    const r = this.rooms.get(key);
    if (!r) return this._err('room-missing');
    if (this._expired(r)) return this._err('room-expired');
    if (partyId) {
      const seat = r.seats.find((x) => x?.partyId === partyId);
      if (seat) return this._seated(r, seat, true);
    }
    if (token) {
      const seat = r.seats.find((x) => x && x.token === token);
      return seat ? this._seated(r, seat, true) : this._err('seat-missing');
    }
    let clean = cleanName(name);
    let pkey = profileKey(clean);
    if (!clean || !pkey) return this._err('bad-name');
    const free = r.seats.findIndex((x) => x === null);
    if (free < 0) return this._err('room-full');
    if (r.seats.some((seat) => seat?.key === pkey)) {
      if (!partyId) return this._err('name-taken');
      clean = cleanName(`${clean.slice(0, 12)} ${free + 1}`);
      pkey = profileKey(clean);
      if (r.seats.some((seat) => seat?.key === pkey)) return this._err('name-taken');
    }
    const seat = {
      seat: free, name: clean, key: pkey, preset: presetById(preset).id, look: free,
      token: randomToken(), partyId, ready: false, connected: true, input: 'touch',
      benched: r.running, // joined mid-round: plays from the next match
      joinedAt: this.now(), departedAt: null, lastEmote: 0,
    };
    r.seats[free] = seat;
    r.lastActive = this.now();
    return this._seated(r, seat, false);
  }

  _seated(r, s, reclaimed) {
    s.connected = true;
    s.departedAt = null;
    r.lastActive = this.now();
    return { ok: true, room: r, seat: s, reclaimed };
  }

  ready(code, seatNo, { ready, preset, input } = {}) {
    const s = this.room(code)?.seats[seatNo];
    if (!s) return false;
    if (ready !== undefined) s.ready = Boolean(ready);
    if (preset) s.preset = presetById(preset).id;
    if (input === 'motion' || input === 'touch') s.input = input;
    return true;
  }

  /** Validate an input from a seated phone. Emotes are rate limited here too. */
  input(code, seatNo, msg) {
    const r = this.room(code);
    const s = r?.seats[seatNo];
    if (!s || !s.connected) return null;
    const clean = cleanInput(msg);
    if (!clean) return null;
    if (clean.kind === 'emote') {
      if (this.now() - s.lastEmote < EMOTE_COOLDOWN_MS) return null;
      s.lastEmote = this.now();
    }
    r.lastActive = this.now();
    return { ...clean, seat: seatNo };
  }

  disconnect(code, seatNo) {
    const s = this.room(code)?.seats[seatNo];
    if (!s) return;
    s.connected = false;
    s.departedAt = this.now();
    s.ready = false;
  }

  leave(code, seatNo) {
    const r = this.room(code);
    if (!r || !r.seats[seatNo]) return false;
    if (r.running && !r.seats[seatNo].benched) {
      this.disconnect(code, seatNo);
      return true;
    }
    r.seats[seatNo] = null;
    return true;
  }

  /** Display marks the round as running (roster held steady) or back in the lobby. */
  setRunning(code, running) {
    const r = this.room(code);
    if (!r) return;
    r.running = Boolean(running);
    if (!running) for (const s of r.seats) if (s) s.benched = false;
  }

  /** Seats held past the reconnect grace are reported as departed (the display decides DNF). */
  overdue(code) {
    const r = this.room(code);
    if (!r) return [];
    return r.seats.filter((s) => s && !s.connected && s.departedAt && this.now() - s.departedAt > RECONNECT_GRACE_MS).map((s) => s.seat);
  }

  roster(code) {
    const r = this.room(code);
    if (!r) return null;
    return {
      room: r.code,
      options: r.options,
      running: r.running,
      seats: r.seats.filter(Boolean).map((s) => ({
        seat: s.seat, name: s.name, key: s.key, preset: s.preset, look: s.look, ready: s.ready,
        ...(s.partyId ? { member: s.partyId } : {}),
        connected: s.connected, input: s.input, benched: s.benched, departedAt: s.departedAt,
        overdue: Boolean(!s.connected && s.departedAt && this.now() - s.departedAt > RECONNECT_GRACE_MS),
      })),
    };
  }

  snapshot(code, snap) {
    const r = this.room(code);
    if (!r) return;
    r.snapshot = snap;
    r.lastActive = this.now();
  }

  close(code) {
    const r = this.room(code);
    if (r) r.closed = true;
  }

  sweep() {
    for (const [k, r] of this.rooms) if (this.now() - r.lastActive > ROOM_TTL_MS * 2) this.rooms.delete(k);
  }
}

/* ── socket glue ─────────────────────────────────────────────────────────── */

const registry = { rooms: null, sockets: new Set(), profiles: null, timer: null };

async function loadProfiles() {
  if (registry.profiles !== null) return registry.profiles;
  try { registry.profiles = await import('./golf-profiles.js'); } catch { registry.profiles = false; }
  return registry.profiles;
}

export function golfRooms() {
  return registry.rooms;
}

export function attachGolf(io, { roomExists, ownsGolfRoom } = {}) {
  if (!registry.rooms) {
    registry.rooms = new GolfRooms({ roomExists });
    registry.timer = setInterval(() => registry.rooms.sweep(), 10 * 60 * 1000);
    registry.timer.unref?.();
  }
  const rooms = registry.rooms;
  const peers = (code, role) => [...registry.sockets].filter((s) => s.data.golf?.room === code && (!role || s.data.golf.role === role));
  const toSeat = (code, seat) => peers(code, 'phone').filter((s) => s.data.golf.seat === seat);
  const sendRoster = (code) => {
    const roster = rooms.roster(code);
    if (!roster) return;
    for (const s of peers(code)) s.emit(EVENTS.roster, roster);
  };
  const sendProfile = async (sock, key, unlocked = []) => {
    const P = await loadProfiles();
    if (!P || !key) return;
    try {
      const profile = await P.getProfile(key);
      if (profile) sock.emit(EVENTS.profile, { profile: P.publicProfile(profile), unlocked });
    } catch { /* a profile read must never break the room */ }
  };

  io.on('connection', (socket) => {
    registry.sockets.add(socket);

    /* display */
    socket.on(EVENTS.host, (p = {}) => {
      if (!ownsGolfRoom?.(p.room, p.hostToken) || socket.data.golf?.role === 'phone') {
        socket.emit(EVENTS.joinError, { code: 'display-only', message: JOIN_ERRORS['display-only'] });
        return;
      }
      const res = rooms.host(p.room, p.options);
      if (!res.ok) { socket.emit(EVENTS.joinError, { code: res.code, message: JOIN_ERRORS[res.code] }); return; }
      for (const prior of peers(res.room.code, 'display')) {
        if (prior !== socket) prior.data.golf = null;
      }
      socket.data.golf = { role: 'display', room: res.room.code };
      if (res.room.snapshot && p.restore !== false) socket.emit(EVENTS.restore, { snapshot: res.room.snapshot });
      sendRoster(res.room.code);
    });
    const display = () => (socket.data.golf?.role === 'display' ? socket.data.golf.room : null);
    socket.on(EVENTS.state, (state = {}) => {
      const code = display(); if (!code) return;
      const room = rooms.room(code);
      if (room && state.phase) {
        rooms.setRunning(code, !['lobby', 'review'].includes(state.phase));
        room.latestState = state;
        if (state.phase === 'lobby') room.latestYou.clear();
      }
      for (const s of peers(code, 'phone')) s.emit(EVENTS.state, state);
    });
    socket.on(EVENTS.you, (you = {}) => {
      const code = display(); if (!code || !Number.isInteger(you.seat)) return;
      rooms.room(code)?.latestYou.set(you.seat, you);
      for (const s of toSeat(code, you.seat)) s.emit(EVENTS.you, you);
    });
    socket.on(EVENTS.ack, (ack = {}) => {
      const code = display(); if (!code || !Number.isInteger(ack.seat)) return;
      for (const s of toSeat(code, ack.seat)) s.emit(EVENTS.ack, ack);
    });
    socket.on(EVENTS.event, (ev = {}) => {
      const code = display(); if (!code) return;
      for (const s of peers(code, 'phone')) s.emit(EVENTS.event, ev);
    });
    socket.on(EVENTS.snapshot, (p = {}) => {
      const code = display(); if (!code) return;
      rooms.snapshot(code, p.snapshot || null);
    });
    socket.on(EVENTS.seat, (p = {}) => {
      const code = display(); if (!code || !Number.isInteger(p.seat)) return;
      if (p.action === 'free') { rooms.leave(code, p.seat); sendRoster(code); }
    });
    socket.on(EVENTS.progress, async (p = {}) => {
      const code = display(); if (!code || !Number.isInteger(p.seat)) return;
      const seat = rooms.room(code)?.seats[p.seat];
      const P = await loadProfiles();
      if (!seat || !P) return;
      try {
        if (p.kind === 'orientation') {
          const r = await P.completeOrientation(seat.key);
          for (const s of toSeat(code, p.seat)) await sendProfile(s, seat.key, r?.unlocked || []);
        }
      } catch { /* ignore */ }
    });
    socket.on(EVENTS.result, async (result = {}) => {
      const code = display(); if (!code) return;
      const P = await loadProfiles();
      if (!P) return;
      const r = rooms.room(code);
      // Bind each result row to the seat's server-side profile key, never to a client-chosen name.
      const players = (Array.isArray(result.players) ? result.players : []).map((pl) => {
        const seat = r?.seats[pl.seat];
        return seat ? { ...pl, key: seat.key, name: seat.name } : null;
      }).filter(Boolean);
      try {
        const out = await P.recordResult({ ...result, players });
        for (const pl of players) {
          for (const s of toSeat(code, pl.seat)) await sendProfile(s, pl.key, out?.[pl.key]?.unlocked || []);
        }
      } catch { /* a bad result must not crash the room */ }
    });

    /* phone */
    const joined = async (res) => {
      const { room, seat } = res;
      socket.data.golf = { role: 'phone', room: room.code, seat: seat.seat };
      // Another socket holding the same seat (an old tab or device) is retired, and told so.
      for (const s of toSeat(room.code, seat.seat)) {
        if (s === socket) continue;
        s.data.golf = null;
        s.emit(EVENTS.joinError, { code: 'seat-moved', message: JOIN_ERRORS['seat-moved'], reclaimable: true });
      }
      const P = await loadProfiles();
      let profile = null;
      if (P) {
        try { profile = P.publicProfile(await P.getOrCreate(seat.name)); } catch { profile = null; }
      }
      socket.emit(EVENTS.joined, {
        room: room.code, seat: seat.seat, token: seat.token, name: seat.name, key: seat.key,
        preset: seat.preset, look: SEAT_LOOKS[seat.look], benched: seat.benched, reclaimed: res.reclaimed, profile,
      });
      if (room.latestState) socket.emit(EVENTS.state, room.latestState);
      const you = room.latestYou.get(seat.seat);
      if (you) socket.emit(EVENTS.you, you);
      sendRoster(room.code);
    };
    socket.on(EVENTS.join, async (p = {}) => {
      const party = p.party ? resolveGolfPartySeat(p.party, p.partySession, p.room) : null;
      const res = p.party && !party
        ? { ok: false, code: 'room-missing', message: JOIN_ERRORS['room-missing'] }
        : rooms.join(p.room, {
          name: party?.name || p.name, preset: p.preset, token: party ? null : p.token, partyId: party?.id,
        });
      if (!res.ok) { socket.emit(EVENTS.joinError, { code: res.code, message: res.message, reclaimable: Boolean(res.reclaimable) }); return; }
      await joined(res);
    });
    socket.on(EVENTS.reclaim, async (p = {}) => {
      const res = p.token ? rooms.join(p.room, { token: p.token }) : { ok: false, code: 'seat-missing', message: JOIN_ERRORS['seat-missing'] };
      if (!res.ok) { socket.emit(EVENTS.joinError, { code: res.code, message: res.message, reclaimable: Boolean(res.reclaimable) }); return; }
      await joined(res);
    });
    const phone = () => (socket.data.golf?.role === 'phone' ? socket.data.golf : null);
    socket.on(EVENTS.ready, async (p = {}) => {
      const g = phone(); if (!g) return;
      const seat = rooms.room(g.room)?.seats[g.seat];
      if (p.preset && seat) {
        const P = await loadProfiles();
        if (P) {
          try {
            const res = await P.equip(seat.key, { preset: p.preset });
            if (res && res.error) { p = { ...p, preset: undefined }; }
          } catch { p = { ...p, preset: undefined }; }
        }
      }
      rooms.ready(g.room, g.seat, p);
      sendRoster(g.room);
    });
    socket.on(EVENTS.input, (msg = {}) => {
      const g = phone(); if (!g) return;
      const clean = rooms.input(g.room, g.seat, msg);
      if (!clean) return;
      for (const d of peers(g.room, 'display')) d.emit(EVENTS.input, clean);
    });
    socket.on(EVENTS.buy, async ({ id } = {}) => {
      const g = phone();
      const room = g && rooms.room(g.room);
      const seat = room?.seats[g.seat];
      if (!seat || typeof id !== 'string') return;
      const P = await loadProfiles();
      if (!P) return;
      try {
        const result = await P.buyPreset(seat.key, id);
        socket.emit(EVENTS.purchase, result);
        if (result.ok) await sendProfile(socket, seat.key);
      } catch { socket.emit(EVENTS.purchase, { ok: false, message: 'Could not save the purchase.' }); }
    });
    socket.on(EVENTS.profile, async () => {
      const g = phone(); if (!g) return;
      const seat = rooms.room(g.room)?.seats[g.seat];
      if (seat) await sendProfile(socket, seat.key);
    });
    socket.on(EVENTS.leave, () => {
      const g = phone(); if (!g) return;
      rooms.leave(g.room, g.seat);
      socket.data.golf = null;
      sendRoster(g.room);
    });

    socket.on('disconnect', () => {
      registry.sockets.delete(socket);
      const g = socket.data.golf;
      if (g?.role === 'phone') {
        // Only drop the seat if no other live socket holds it.
        if (!toSeat(g.room, g.seat).length) rooms.disconnect(g.room, g.seat);
        sendRoster(g.room);
      }
    });
  });
}
