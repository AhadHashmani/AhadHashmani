// Motion stays on-device. Only count meaningful sign changes and timing gaps.
export function motionWindow(start) {
  const signs = [0, 0, 0];
  let last = start, stale = false;
  let row = { samples: 0, peak: 0, changes: 0, gaps: 0, maxGap: 0 };
  function gap(now) {
    const dt = Math.round(now - last);
    row.maxGap = Math.max(row.maxGap, dt);
    if (dt < 250 || stale) return;
    stale = true;
    signs.fill(0);
    row.gaps++;
  }
  return {
    sample(rate, now) {
      if (!rate || ![rate.alpha, rate.beta, rate.gamma].some(Number.isFinite)) return;
      gap(now);
      stale = false;
      last = now;
      row.samples++;
      let change = false;
      for (const [i, v] of [rate.alpha, rate.beta, rate.gamma].entries()) {
        if (!Number.isFinite(v)) continue;
        row.peak = Math.max(row.peak, Math.round(Math.abs(v)));
        if (Math.abs(v) < 45) continue;
        if (signs[i] && signs[i] !== Math.sign(v)) change = true;
        signs[i] = Math.sign(v);
      }
      if (change) row.changes++;
    },
    take(now, motion) {
      if (motion) gap(now);
      const result = { ...row, ms: Math.round(now - start) };
      start = now;
      row = { samples: 0, peak: 0, changes: 0, gaps: 0, maxGap: 0 };
      return result;
    },
  };
}

export function playtest(button, getSocket, game, motion) {
  const panel = document.createElement('dialog');
  panel.style.cssText = 'margin:auto;padding:20px;width:min(92vw,370px);border:2px solid #282639;border-radius:18px;background:#fff9ec;color:#282639;font:600 16px/1.4 system-ui';
  panel.innerHTML = `<strong style="font-size:22px">Motion playtest</strong>
    <p style="margin:12px 0">Share anonymous motion counts, timing gaps, game events and ratings with this game’s host. No names or raw samples. The game screen keeps the last 2,000 events in this tab. Use Feedback to share a summary. Stop anytime.</p>
    <p role="status"></p><div style="display:grid;gap:8px"></div>`;
  document.body.append(panel);
  const controls = panel.querySelector('div'), status = panel.querySelector('[role=status]');
  let timer, meter, input, sport, changes, gaps, failed, last;
  function flush(tag) {
    if (!timer || !meter) return;
    const data = meter.take(performance.now(), input === 'motion');
    gaps += data.gaps;
    changes += data.changes;
    const socket = getSocket();
    if (!socket?.connected) failed = true;
    else socket.timeout(5000).emit('playtest', { game: sport, input, tag, ...data }, (err, ok) => {
      if (err || !ok) { failed = true; refresh(); }
    });
    if (tag !== 'window') last = tag;
    refresh();
  }
  function refresh() {
    button.textContent = timer ? (failed ? 'Log issue' : '● Rate') : 'Playtest';
    status.textContent = (failed ? 'Some events could not be saved. ' : '') +
      (timer ? `${changes} reversals · ${gaps} gaps · Last event ${last}` : '');
  }
  function reset() {
    sport = game();
    input = motion() ? 'motion' : 'touch';
    meter = motionWindow(performance.now());
  }
  function record(tag) {
    if (!timer || document.hidden) return;
    if (!meter || sport !== game() || input !== (motion() ? 'motion' : 'touch')) {
      flush('window');
      reset();
    }
    flush(tag);
  }
  function stop() {
    flush('stop');
    clearInterval(timer);
    timer = meter = null;
    refresh();
  }
  function sample(e) {
    if (!timer || document.hidden || !motion()) return;
    if (input !== 'motion' || sport !== game()) record('window');
    meter?.sample(e.rotationRate, performance.now());
  }
  window.addEventListener('devicemotion', sample, true);
  document.addEventListener('visibilitychange', () => {
    if (!timer) return;
    if (document.hidden) { flush('pause'); meter = null; }
    else reset();
  });
  window.addEventListener('pagehide', stop);
  function action(label, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'min-height:46px;color:#282639;font:700 16px system-ui;border:2px solid;border-radius:12px;background:#ffdb83';
    b.onclick = () => { fn(); panel.close(); };
    controls.append(b);
  }
  button.onclick = () => {
    controls.replaceChildren();
    if (timer) {
      action('Worked well', () => record('good'));
      action('Missed my move', () => record('missed'));
      action('Triggered by mistake', () => record('false-trigger'));
      action('Stop sharing', stop);
    } else action('Start sharing', () => {
      failed = false;
      changes = gaps = 0;
      reset();
      timer = setInterval(() => record('window'), 5000);
      flush('start');
    });
    action('Back to game', () => {});
    refresh();
    panel.showModal();
  };
  return { record, stop };
}
