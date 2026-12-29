import { drawAvatar, idlePose, actionPose, hoopsPose } from './avatar.js';
import { ATHLETE_LOOKS } from '../shared/athlete-looks.js';
import { ATHLETE_ACTIONS } from '../shared/athlete-motion.js';

const $ = (sel) => document.querySelector(sel);
const RECORD = new URLSearchParams(location.search).has('record');
const canvasSize = (canvas) => {
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
};

const avatarFor = (look) => ({
  look: look.id,
  species: look.id,
  palette: look.palette,
  number: look.number,
  name: look.label,
});

function paperFloor(ctx, x, y, rx, ry) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 1, 0, 0, rx);
  g.addColorStop(0, 'rgba(35,39,51,0.17)');
  g.addColorStop(0.7, 'rgba(35,39,51,0.055)');
  g.addColorStop(1, 'rgba(35,39,51,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(255,106,61,0.32)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.ellipse(x, y + 1, rx * 0.82, ry * 0.82, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawView(canvas, look, { yaw = 0, action = 'idle', progress = 0.2 } = {}) {
  const { ctx, w, h } = canvasSize(canvas);
  ctx.clearRect(0, 0, w, h);

  const bg = ctx.createRadialGradient(w * 0.5, h * 0.47, 10, w * 0.5, h * 0.5, h * 0.7);
  bg.addColorStop(0, '#fffdf6');
  bg.addColorStop(1, '#efe2c6');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Registration marks, like a printer's sheet.
  ctx.save();
  ctx.strokeStyle = 'rgba(35,39,51,0.12)';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 6]);
  ctx.beginPath();
  ctx.moveTo(w * 0.5, 16);
  ctx.lineTo(w * 0.5, h - 18);
  ctx.moveTo(18, h * 0.5);
  ctx.lineTo(w - 18, h * 0.5);
  ctx.stroke();
  ctx.restore();

  paperFloor(ctx, w / 2, h * 0.855, w * 0.27, h * 0.035);

  const s = Math.min(w / 2.25, h / 2.32);
  const pose = action === 'unfold'
    ? { ...idlePose(0.4, { yaw }), unfold: progress }
    : actionPose(action, progress * (ATHLETE_ACTIONS[action]?.duration || 2.4), {
      yaw,
      racket: action === 'serve' || action === 'forehand' || action === 'backhand' || action === 'lunge',
    });
  ctx.save();
  ctx.translate(w / 2, h * 0.855);
  ctx.scale(s, -s);
  drawAvatar(ctx, avatarFor(look), pose, s, false);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(35,39,51,0.56)';
  ctx.font = '800 8px "Nunito", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`${look.label.toUpperCase()} / ${look.number}`, 12, 16);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(-yaw * 180 / Math.PI)}°`, w - 12, 16);
  ctx.restore();
}

function drawLookCard(canvas, look, selected) {
  const { ctx, w, h } = canvasSize(canvas);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = selected ? '#fffdf6' : 'rgba(255,253,246,0.45)';
  ctx.fillRect(0, 0, w, h);
  paperFloor(ctx, w / 2, h - 10, w * 0.28, 5);
  const s = Math.min(w / 1.9, h / 2.0);
  ctx.save();
  ctx.translate(w / 2, h - 10);
  ctx.scale(s, -s);
  drawAvatar(ctx, avatarFor(look), idlePose(0.8, { yaw: selected ? 0.22 : 0 }), s, false);
  ctx.restore();
}

function drawGameplay(canvas, look, px) {
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || Number(canvas.dataset.gameSize) * 0.78;
  // The label is the actual figure height in CSS pixels, not the canvas
  // height: measure the cutout, line the feet up with the live frame.
  const h = Math.max(w * 1.28, px * 1.18);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.aspectRatio = `${w} / ${h}`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const bg = ctx.createRadialGradient(w / 2, h * 0.55, 2, w / 2, h * 0.55, h * 0.7);
  bg.addColorStop(0, '#fffdf6');
  bg.addColorStop(1, '#f1e6ce');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  paperFloor(ctx, w / 2, h - px * 0.08, px * 0.3, px * 0.035);
  const s = px / 1.7;
  ctx.save();
  ctx.translate(w / 2, h - px * 0.08);
  ctx.scale(s, -s);
  drawAvatar(ctx, avatarFor(look), idlePose(0.9, { yaw: 2.55 }), s, false);
  ctx.restore();
  ctx.save();
  ctx.fillStyle = 'rgba(35,39,51,0.42)';
  ctx.font = '800 9px "Nunito", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${px}px`, w / 2, h - 4);
  ctx.restore();
}

function init() {
  const grid = $('#look-grid');
  let selected = 0;
  let action = 'hoopsShot';
  let started = performance.now();
  let manualT = null;

  const views = [
    [$('#view-front'), { yaw: 0 }],
    [$('#view-side'), { yaw: Math.PI / 2 }],
    [$('#view-back'), { yaw: Math.PI }],
  ];
  const cards = ATHLETE_LOOKS.map((look, index) => {
    const b = document.createElement('button');
    b.className = 'look';
    b.type = 'button';
    b.setAttribute('aria-pressed', String(index === 0));
    b.innerHTML = `<canvas width="120" height="96" aria-hidden="true"></canvas><b>${look.label}</b><small>#${look.number} · ${look.jersey.toUpperCase()}</small>`;
    b.addEventListener('click', () => {
      selected = index;
      update(true);
    });
    grid.append(b);
    drawLookCard(b.querySelector('canvas'), look, index === 0);
    return b;
  });

  const motions = [
    { id: 'hoopsShot', title: 'Hoops · pickup & release', tag: 'HOOPS · REAR 3/4', copy: 'Gather, knee load, wrist snap, follow-through. The ball is attached to the palm until the release event.' },
    { id: 'forehand', title: 'Tennis · forehand', tag: 'TENNIS · REAR 3/4', copy: 'Split step, opposite shoulder, lag through contact, high finish. The racket rides the wrist.' },
    { id: 'backhand', title: 'Tennis · backhand', tag: 'TENNIS · REAR 3/4', copy: 'Two-handed load, cross-body release, low-to-high finish. Front foot stays planted.' },
    { id: 'serve', title: 'Tennis · serve', tag: 'TENNIS · REAR 3/4', copy: 'Toss, knee load, racket drop, full extension. The toss hand and racket hand stay on the same paper.' },
    { id: 'lunge', title: 'Tennis · lunge', tag: 'TENNIS · WIDE', copy: 'Wide step, low hips, racket out. The plant foot lands flat before the swing.' },
    { id: 'swish', title: 'Hoops · swish reaction', tag: 'HOOPS · REAR 3/4', copy: 'Both hands fold up, chest opens, feet stay on the floor. A clean paper celebration.' },
    { id: 'unfold', title: 'Locker · unfold', tag: 'LOCKER · FRONT', copy: 'The athlete rises from a flat printed card: print first, then shoulders, then feet pull under the hips.' },
    { id: 'idle', title: 'Idle · paper breathing', tag: 'ALL · THREE-QUARTER', copy: 'A slow crease cycle. The feet never drift; the paper does the breathing.' },
  ];
  const tabs = $('#motion-tabs');
  const tabButtons = motions.map((m) => {
    const b = document.createElement('button');
    b.className = `motion-tab${m.id === action ? ' sel' : ''}`;
    b.type = 'button';
    b.textContent = m.title.replace(' · ', ' / ').replace('Hoops / ', 'HOOPS / ').replace('Tennis / ', 'TENNIS / ').replace('Locker / ', 'LOCKER / ').replace('All / ', 'IDLE / ').toUpperCase();
    b.addEventListener('click', () => {
      action = m.id;
      started = performance.now();
      update(false);
    });
    tabs.append(b);
    return b;
  });

  const motion = $('#motion');
  const mctx = motion.getContext('2d');
  const mSize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = motion.clientWidth;
    const h = w * 0.71;
    if (motion.width !== Math.round(w * dpr) || motion.height !== Math.round(h * dpr)) {
      motion.width = Math.round(w * dpr);
      motion.height = Math.round(h * dpr);
    }
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  };

  function update(redrawCards) {
    const look = ATHLETE_LOOKS[selected];
    $('#look-name').textContent = look.label;
    $('#look-blurb').textContent = look.blurb;
    views.forEach(([canvas, pose]) => drawView(canvas, look, { ...pose, action: action === 'unfold' ? 'unfold' : 'idle' }));
    cards.forEach((card, i) => {
      card.classList.toggle('sel', i === selected);
      card.setAttribute('aria-pressed', String(i === selected));
      if (redrawCards) drawLookCard(card.querySelector('canvas'), ATHLETE_LOOKS[i], i === selected);
    });
    tabButtons.forEach((b, i) => b.classList.toggle('sel', motions[i].id === action));
    const m = motions.find((x) => x.id === action) || motions[0];
    $('#motion-title').textContent = m.title;
    $('#motion-copy').textContent = m.copy;
    $('#motion-tag').textContent = m.tag;
    const beats = ATHLETE_ACTIONS[action]?.beats;
    if (beats) {
      const fmt = (v) => `${(v).toFixed(2)}s`;
      $('#beats').innerHTML = `LOAD <b>${fmt(beats.load)}</b> · SNAP <b>${fmt(beats.snap)}</b> · SETTLE <b>${fmt(beats.settle)}</b>`;
    }
    document.querySelectorAll('.gameplay-strip canvas').forEach((c) => drawGameplay(c, look, Number(c.dataset.gameSize)));
  }

  function frame(now) {
    const look = ATHLETE_LOOKS[selected];
    const { w, h } = mSize();
    mctx.clearRect(0, 0, w, h);
    const bg = mctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#1c2233');
    bg.addColorStop(0.55, '#302a43');
    bg.addColorStop(1, '#171d2c');
    mctx.fillStyle = bg;
    mctx.fillRect(0, 0, w, h);

    // Stage light and a paper floor.
    const glow = mctx.createRadialGradient(w * 0.58, h * 0.36, 8, w * 0.58, h * 0.55, w * 0.7);
    glow.addColorStop(0, 'rgba(255,201,77,0.19)');
    glow.addColorStop(0.55, 'rgba(255,106,61,0.075)');
    glow.addColorStop(1, 'rgba(35,39,51,0)');
    mctx.fillStyle = glow;
    mctx.fillRect(0, 0, w, h);
    mctx.save();
    mctx.strokeStyle = 'rgba(255,253,246,0.12)';
    mctx.lineWidth = 1;
    mctx.setLineDash([4, 7]);
    mctx.beginPath();
    mctx.ellipse(w * 0.5, h * 0.84, w * 0.28, h * 0.055, 0, 0, Math.PI * 2);
    mctx.stroke();
    mctx.restore();
    mctx.save();
    mctx.fillStyle = 'rgba(0,0,0,0.22)';
    mctx.beginPath();
    mctx.ellipse(w * 0.5, h * 0.846, w * 0.2, h * 0.024, 0, 0, Math.PI * 2);
    mctx.fill();
    mctx.restore();

    const def = ATHLETE_ACTIONS[action] || ATHLETE_ACTIONS.idle;
    let t = manualT ?? (now - started) / 1000;
    if (def.loop) t %= def.duration;
    else if (manualT !== null) t = Math.min(t, def.duration);
    else if (t > def.duration + 0.55) {
      // The sheet is a proof, not a still: keep the chosen action cycling so a
      // reviewer sees the pickup, contact and follow-through without a click.
      started = now;
      t = 0;
    } else {
      t = Math.min(t, def.duration);
    }
    let pose;
    if (action === 'unfold') {
      const p = Math.min(1, t / def.duration);
      pose = { ...idlePose(t, { yaw: 0.18 }), unfold: p };
    } else {
      const hasRacket = ['serve', 'forehand', 'backhand', 'lunge'].includes(action);
      if (action === 'hoopsShot') {
        // Use the game's own pickup/release mapping so the reference clip has
        // the same gather, knee load and follow-through as Paper Hoops.
        const held = t < 0.7;
        pose = hoopsPose({
          held,
          gather: t,
          lift: Math.max(0, t - 0.28),
          follow: held ? 99 : t - 0.7,
          ball: held ? { id: 'orange' } : null,
          slot: 0,
        });
      } else {
        // The reference clip shows the ball at the contact window, not just a
        // racket swinging through empty air. The game's own ball sits on the
        // wrist; this is the same attachment with a tennis print.
        const contact = hasRacket && t >= 0.18 && t <= 0.55;
        pose = actionPose(action, t, {
          yaw: action === 'lunge' ? 1.8 : 2.55,
          racket: hasRacket,
          ball: contact ? { id: 'tennis' } : null,
          ballAtRacket: contact,
          guide: false,
          ballPainter: contact ? (c, x, y, r) => {
            c.beginPath();
            c.arc(x, y, r, 0, Math.PI * 2);
            c.fillStyle = '#e7e06b'; c.fill();
            c.strokeStyle = '#252a36'; c.lineWidth = 0.008; c.stroke();
            c.beginPath();
            c.arc(x - r * 0.6, y, r * 1.08, -0.9, 0.9);
            c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 0.007; c.stroke();
          } : null,
        });
      }
    }
    const s = Math.min(w / 2.5, h / 2.3);
    mctx.save();
    mctx.translate(w * 0.5, h * 0.842);
    mctx.scale(s, -s);
    drawAvatar(mctx, avatarFor(look), pose, s, false);
    mctx.restore();

    if (manualT !== null && !def.loop && t >= def.duration) {
      mctx.save();
      mctx.fillStyle = 'rgba(255,253,246,0.64)';
      mctx.font = '800 9px "Nunito", system-ui, sans-serif';
      mctx.textAlign = 'center';
      mctx.fillText('SETTLED · TAP AN ACTION TO REPLAY', w / 2, h - 12);
      mctx.restore();
    }
    requestAnimationFrame(frame);
  }

  update(true);
  requestAnimationFrame(frame);
  window.addEventListener('resize', () => update(true));

  // Autoplay is a proof requirement: if the browser blocks the muted loop,
  // start it once loaded. The poster still shows the contact frame.
  document.querySelectorAll('.clip-card video').forEach((video) => {
    video.muted = true;
    const start = () => {
      video.currentTime = Number(video.dataset.cue || 0);
      video.play().catch(() => {});
    };
    if (video.readyState >= 2) start();
    else video.addEventListener('loadeddata', start, { once: true });
  });

  if (!RECORD) return;

  // A tiny, opt-in recorder used to make the hand-off clips. It records the
  // actual reference canvas, including the paper crease response.
  window.__recordClip = async (id, filename, milliseconds = 1800) => {
    manualT = null;
    action = id;
    started = performance.now();
    update(false);
    const stream = motion.captureStream(30);
    const chunks = [];
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9' });
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start(250);
    await new Promise((resolve) => setTimeout(resolve, milliseconds));
    recorder.stop();
    await stopped;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    return { bytes: blob.size, filename };
  };
  window.__setLabAction = (id) => { manualT = null; action = id; started = performance.now(); update(false); };
  window.__freezeLab = (id, seconds) => { action = id; manualT = seconds; update(false); };
  window.__resumeLab = () => { manualT = null; started = performance.now(); update(false); };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
