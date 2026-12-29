/**
 * Paper League Golf — the display's side of a Meeting Room.
 *
 * The display is the authority. This class only talks to the server: it opens
 * the room, receives the roster and validated phone inputs, and sends state,
 * per-seat views, acks, events, snapshots and results. Broadcasts are
 * de-duplicated and throttled so a busy frame loop never floods phones.
 */
import { EVENTS, createSeqGate } from '/AhadHashmani/shared/golf-protocol.js';

export class GolfRoomHost {
  constructor({ socket, room, hostToken, onRoster, onInput, onRestore, onError }) {
    this.socket = socket;
    this.room = room;
    this.hostToken = hostToken;
    this.handlers = { onRoster, onInput, onRestore, onError };
    this.gate = createSeqGate();
    this.lastState = '';
    this.lastStateAt = 0;
    this.pendingState = null;
    this.stateTimer = 0;
    this.lastYou = new Map();
    this.roster = { seats: [] };
    this.listeners = {
      [EVENTS.roster]: (r) => { this.roster = r || { seats: [] }; this.handlers.onRoster?.(this.roster); },
      [EVENTS.input]: (msg) => {
        if (!msg || !Number.isInteger(msg.seat) || !Number.isInteger(msg.seq)) return;
        // Retries and echoes: each seat's seq applies once, in order. Still ack a duplicate.
        if (!this.gate.accept(msg.seat, msg.seq)) { this.ack(msg.seat, msg.seq, true, 'duplicate'); return; }
        this.handlers.onInput?.(msg);
      },
      [EVENTS.restore]: (p) => this.handlers.onRestore?.(p?.snapshot || null),
      [EVENTS.joinError]: (e) => this.handlers.onError?.(e),
      connect: () => { if (this.opened) this.open(this.options, { restore: false }); },
    };
    for (const [ev, fn] of Object.entries(this.listeners)) socket?.on(ev, fn);
  }

  get available() { return Boolean(this.socket && this.room); }

  open(options = {}, { restore = true } = {}) {
    this.options = options;
    this.opened = true;
    this.socket?.emit(EVENTS.host, { room: this.room, hostToken: this.hostToken, options, restore });
  }

  /** Pairing details for the QR (phones get the golf controller page). */
  async pairing() {
    if (!this.room) return null;
    const r = await fetch(`/api/pairing?room=${encodeURIComponent(this.room)}&origin=${encodeURIComponent(location.origin)}&page=golf`);
    if (!r.ok) throw new Error(`pairing ${r.status}`);
    return r.json();
  }

  /** Broadcast state on change, at most ~6 times a second. */
  state(s) {
    const json = JSON.stringify(s);
    if (json === this.lastState) return;
    this.pendingState = { s, json };
    const now = performance.now();
    const wait = Math.max(0, 160 - (now - this.lastStateAt));
    if (wait === 0) this._flushState();
    else if (!this.stateTimer) this.stateTimer = setTimeout(() => this._flushState(), wait);
  }

  _flushState() {
    this.stateTimer = 0;
    if (!this.pendingState) return;
    this.lastState = this.pendingState.json;
    this.lastStateAt = performance.now();
    this.socket?.emit(EVENTS.state, this.pendingState.s);
    this.pendingState = null;
  }

  you(seat, view) {
    const json = JSON.stringify(view);
    if (this.lastYou.get(seat) === json) return;
    this.lastYou.set(seat, json);
    this.socket?.emit(EVENTS.you, { seat, ...view });
  }

  ack(seat, seq, ok, reason = null, extra = {}) {
    this.socket?.emit(EVENTS.ack, { seat, seq, ok: Boolean(ok), reason, ...extra });
  }

  event(ev) { this.socket?.emit(EVENTS.event, ev); }
  snapshot(snapshot) { this.socket?.emit(EVENTS.snapshot, { room: this.room, snapshot }); }
  result(result) { this.socket?.emit(EVENTS.result, result); }
  progress(seat, kind) { this.socket?.emit(EVENTS.progress, { seat, kind }); }
  free(seat) { this.socket?.emit(EVENTS.seat, { seat, action: 'free' }); }

  resetSeq(seat) { this.gate.reset(seat); this.lastYou.delete(seat); }

  dispose() {
    clearTimeout(this.stateTimer);
    for (const [ev, fn] of Object.entries(this.listeners)) this.socket?.off(ev, fn);
  }
}
