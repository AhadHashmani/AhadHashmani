const cover = document.querySelector('.paper-cover');
const canvas = cover.querySelector('[data-art]');
const displacement = document.querySelector('#paper-ink-distortion feDisplacementMap');
const previews = [...cover.querySelectorAll('[data-paper-art]')];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let scrollFrame = 0;
let inkFrame = 0;

function alignPaper() {
  scrollFrame = 0;
  if (!cover.getClientRects().length) return;

  const distance = Math.max(100, Math.min(350, cover.offsetHeight * .48));
  const progress = Math.min(1, Math.max(0, window.scrollY / distance));
  document.body.style.setProperty('--paper-reveal', progress.toFixed(3));
  document.body.style.setProperty('--paper-color', `${progress * 100}%`);
  canvas.toggleAttribute('data-art-still', reducedMotion.matches);
}

function queueAlign() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(alignPaper);
}

function stopInk() {
  cancelAnimationFrame(inkFrame);
  inkFrame = 0;
  canvas.classList.remove('ink-sweeping');
  displacement.setAttribute('scale', '0');
}

function changeArt(button) {
  if (button.getAttribute('aria-pressed') === 'true') return;
  for (const preview of previews) preview.setAttribute('aria-pressed', String(preview === button));

  const launch = document.querySelector('#play-preview');
  launch.dataset.play = button.dataset.paperArt;
  launch.textContent = `Play ${button.textContent} →`;

  const switchScene = () => {
    canvas.dataset.art = button.dataset.paperArt;
    canvas.setAttribute('aria-label', button.dataset.artLabel);
  };

  stopInk();
  if (button.dataset.paperArt === canvas.dataset.art) return;
  if (reducedMotion.matches) {
    switchScene();
    return;
  }

  const start = performance.now();
  let switched = false;
  canvas.classList.add('ink-sweeping');

  function spread(now) {
    const progress = Math.min(1, (now - start) / 370);
    if (!switched && progress >= .42) {
      switched = true;
      switchScene();
    }
    displacement.setAttribute('scale', (Math.sin(progress * Math.PI) * 47).toFixed(1));
    if (progress < 1) inkFrame = requestAnimationFrame(spread);
    else stopInk();
  }
  inkFrame = requestAnimationFrame(spread);
}

for (const button of previews) button.addEventListener('click', () => changeArt(button));
window.addEventListener('scroll', queueAlign, { passive: true });
window.addEventListener('resize', queueAlign);
window.addEventListener('pageshow', queueAlign);
reducedMotion.addEventListener('change', () => {
  alignPaper();
  if (reducedMotion.matches && inkFrame) {
    const pressed = previews.find((button) => button.getAttribute('aria-pressed') === 'true');
    stopInk();
    canvas.dataset.art = pressed.dataset.paperArt;
    canvas.setAttribute('aria-label', pressed.dataset.artLabel);
  }
});
new MutationObserver(queueAlign).observe(cover.closest('#view-lobby'), {
  attributes: true, attributeFilter: ['hidden'],
});
alignPaper();

const avatar = document.querySelector('[data-fold-explode]');
const slider = document.querySelector('#avatar-explosion');
const refold = document.querySelector('#avatar-refold');

function spreadAvatar() {
  const amount = slider.valueAsNumber;
  avatar.dataset.foldExplode = String(amount / 100);
  slider.setAttribute('aria-valuetext', amount ? `${amount}% apart` : 'Assembled');
  refold.disabled = !amount;
}
slider.addEventListener('input', spreadAvatar);
refold.addEventListener('click', () => {
  slider.value = '0';
  slider.focus();
  spreadAvatar();
});

// Touch users can inspect a moving card without launching its game.
for (const card of document.querySelectorAll('.card.live')) {
  card.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || e.target.closest('button')) return;
    for (const other of document.querySelectorAll('.card.preview')) if (other !== card) other.classList.remove('preview');
    card.classList.toggle('preview');
  });
}
