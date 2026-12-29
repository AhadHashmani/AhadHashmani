const patterns = { tap: 8, confirm: [10, 25, 10], hit: 24, big: [35, 28, 55] };
export function pulse(level = 'tap') {
  if (navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate(patterns[level]);
  else document.body.animate([{boxShadow:'inset 0 0 0 6px #ff7949'}, {boxShadow:'none'}], 160);
}

export function soundOn() {
  try { return localStorage.getItem('phone-audio') === 'yes'; } catch { return false; }
}

export function soundToggle(header, unlock) {
  const button = document.createElement('button');
  button.type = 'button';
  button.style.cssText = 'background:transparent;border:0;color:inherit;font-size:18px';
  function paint() {
    button.textContent = soundOn() ? '🔊' : '🔇';
    button.setAttribute('aria-label', soundOn() ? 'Mute sounds' : 'Enable sounds');
  }
  button.onclick = () => {
    try { localStorage.setItem('phone-audio', soundOn() ? 'no' : 'yes'); } catch {}
    if (soundOn()) unlock();
    paint();
  };
  paint();
  header.append(button);
}

// Measure a non-cached same-origin round trip, independent of the relay protocol.
export function latency(header) {
  const label = document.createElement('small');
  header.append(label);
  async function sample() {
    if (document.hidden || window.parent !== window && header.closest('[hidden]')) return;
    const start = performance.now();
    try {
      await fetch('/AhadHashmani/css/phone-tokens.css', { method: 'HEAD', cache: 'no-store' });
      const ms = Math.round(performance.now() - start);
      label.textContent = (ms > 120 ? '⚠ ' : '') + ms + ' ms';
    } catch { label.textContent = 'Offline'; }
  }
  sample();
  setInterval(sample, 5000);
}

document.addEventListener('click', e => {
  if (e.target.closest('button')) pulse('tap');
}, true);
