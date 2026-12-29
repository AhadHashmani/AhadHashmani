const cover = document.querySelector('.paper-cover');
const poster = cover.querySelector('[data-art]');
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
  cover.style.setProperty('--lift', reducedMotion.matches ? '0px' : (progress * 34) + 'px');
}

function queueAlign() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(alignPaper);
}

function stopInk() {
  cancelAnimationFrame(inkFrame);
  inkFrame = 0;
  poster.classList.remove('ink-sweeping');
  displacement.setAttribute('scale', '0');
}

function setPoster(button) {
  const sport = button.dataset.paperArt;
  poster.dataset.art = sport;
  poster.alt = button.dataset.artLabel;
  poster.src = '/AhadHashmani/assets/covers/' + (sport === 'tennis' ? 'court' : sport) + '.webp';
}

function changeArt(button) {
  if (button.getAttribute('aria-pressed') === 'true') return;
  for (const preview of previews) preview.setAttribute('aria-pressed', String(preview === button));

  const launch = document.querySelector('#play-preview');
  launch.dataset.play = button.dataset.paperArt;
  launch.textContent = `Play ${button.textContent} →`;

  stopInk();
  if (button.dataset.paperArt === poster.dataset.art) return;
  if (reducedMotion.matches) {
    setPoster(button);
    return;
  }

  const start = performance.now();
  let switched = false;
  poster.classList.add('ink-sweeping');

  function spread(now) {
    const progress = Math.min(1, (now - start) / 370);
    if (!switched && progress >= .42) {
      switched = true;
      setPoster(button);
    }
    displacement.setAttribute('scale', (Math.sin(progress * Math.PI) * 16).toFixed(1));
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
    setPoster(pressed);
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

// Animate only cards entering the viewport. Keep keyboard navigation immediate.
const reveal = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    reveal.unobserve(entry.target);
    if (!reducedMotion.matches && !entry.target.matches(':focus-within')) {
      entry.target.animate([{ opacity: .4, translate: '0 22px' }, { opacity: 1, translate: '0' }],
        { duration: 360, easing: 'ease-out' });
    }
  }
});
document.querySelectorAll('.card.live').forEach(card => reveal.observe(card));
