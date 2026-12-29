/**
 * Paper League Golf phone — DeviceMotion plumbing.
 *
 * Readings are handed straight to subscribers (the on-device swing processor
 * and, briefly, the calibration capture) and never stored here or sent
 * anywhere. Permission is requested from a tap (iOS) and the page checks that
 * usable readings actually arrive before trusting motion input.
 */

export function screenAngle() {
  const a = Number(globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0);
  return Number.isFinite(a) ? a : 0;
}

const pick3 = (o, keys) => (o ? Object.fromEntries(keys.map((k) => [k, o[k] ?? null])) : null);
const hasAny = (o) => Boolean(o) && Object.values(o).some((v) => Number.isFinite(v));

export function createSensors() {
  const subs = new Set();
  let listening = false;
  let stats = { events: 0, rotation: 0, gravity: 0, first: 0, last: 0 };

  function onMotion(e) {
    const s = {
      t: Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : performance.now(),
      rotationRate: pick3(e.rotationRate, ['alpha', 'beta', 'gamma']),
      acceleration: pick3(e.acceleration, ['x', 'y', 'z']),
      accelerationIncludingGravity: pick3(e.accelerationIncludingGravity, ['x', 'y', 'z']),
      orientation: screenAngle(),
    };
    stats.events++;
    if (hasAny(s.rotationRate)) stats.rotation++;
    if (hasAny(s.accelerationIncludingGravity)) stats.gravity++;
    if (!stats.first) stats.first = s.t;
    stats.last = s.t;
    for (const fn of subs) fn(s);
  }

  return {
    supported: typeof globalThis.DeviceMotionEvent !== 'undefined',

    /** Must be called directly from a tap handler (iOS only resolves inside the gesture). */
    async request() {
      if (!globalThis.isSecureContext) return { ok: false, reason: 'insecure' };
      if (typeof globalThis.DeviceMotionEvent === 'undefined') return { ok: false, reason: 'unsupported' };
      try {
        if (typeof DeviceMotionEvent.requestPermission === 'function') {
          const answer = await DeviceMotionEvent.requestPermission();
          if (answer !== 'granted') return { ok: false, reason: 'denied' };
        }
        if (typeof globalThis.DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
          try { await DeviceOrientationEvent.requestPermission(); } catch { /* optional */ }
        }
      } catch {
        return { ok: false, reason: 'denied' };
      }
      this.start();
      return { ok: true };
    },

    start() {
      if (listening) return;
      window.addEventListener('devicemotion', onMotion, true);
      listening = true;
    },

    stop() {
      window.removeEventListener('devicemotion', onMotion, true);
      listening = false;
    },

    get listening() { return listening; },

    /** Wait up to `ms` and report whether usable readings arrived. */
    probe(ms = 1500) {
      stats = { events: 0, rotation: 0, gravity: 0, first: 0, last: 0 };
      return new Promise((resolve) => {
        setTimeout(() => {
          const span = stats.last - stats.first;
          const hz = span > 0 ? (stats.events - 1) / (span / 1000) : 0;
          const rotationOk = stats.rotation >= 8;
          resolve({
            ok: rotationOk && hz >= 15,
            events: stats.events,
            rotation: stats.rotation,
            gravity: stats.gravity,
            hz: Math.round(hz),
            reason: !stats.events ? 'none' : !rotationOk ? 'no-gyro' : hz < 15 ? 'slow' : null,
          });
        }, ms);
      });
    },

    /** Collect readings for `ms` (calibration). The caller discards the array afterwards. */
    capture(ms = 1200) {
      const buf = [];
      const fn = (s) => buf.push(s);
      subs.add(fn);
      return new Promise((resolve) => setTimeout(() => { subs.delete(fn); resolve(buf); }, ms));
    },

    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  };
}
