/**
 * The dedicated account page.
 *
 * It uses the same handle + PIN endpoints as the locker and the phone: no new
 * auth scheme, just a roomier front door. The token is stored under the same
 * key, so whichever page opens next is already signed in.
 */
import { rotateLoading } from '/AhadHashmani/shared/loading.js';
import { ACHIEVEMENTS } from '/AhadHashmani/shared/achievements.js';

const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'paper-league-token';
const params = new URLSearchParams(location.search);
const room = String(params.get('room') || '').toUpperCase().slice(0, 6);
const requested = String(params.get('next') || '');
let mode = params.get('mode') === 'login' ? 'login' : 'register';
let token = localStorage.getItem(TOKEN_KEY) || null;

const stopLoading = rotateLoading($('login-loading'), 1700);
$('ach-total').textContent = String(ACHIEVEMENTS.length);

function destination() {
  if (requested === 'controller') {
    return `/AhadHashmani/controller.html${room ? `?room=${encodeURIComponent(room)}` : ''}`;
  }
  if (!requested.startsWith('/') || requested.includes('\\') || /%5c/i.test(requested)) return '/';
  try {
    // Check the resolved origin, not just the first two characters: a value
    // like `/\evil.com` is treated as a scheme-relative URL by browsers.
    const target = new URL(requested, location.origin);
    if (target.origin !== location.origin) return '/';
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return '/';
  }
}

function setMode(next) {
  mode = next === 'login' ? 'login' : 'register';
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.classList.toggle('sel', button.dataset.tab === mode);
  }
  $('submit').textContent = mode === 'login' ? 'Sign in' : 'Create account';
  $('form-title').textContent = mode === 'login' ? 'Unfold your player.' : 'Start a clean sheet.';
  $('pin').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('error').textContent = '';
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || 'That fold did not take.');
  return payload;
}

async function showSignedIn() {
  if (!token) return;
  try {
    const { profile } = await api('/api/me');
    $('signed').hidden = false;
    $('auth-fields').hidden = true;
    document.querySelector('.login-tabs').hidden = true;
    $('signed-handle').textContent = `Welcome back, ${profile.handle}.`;
    $('signed-line').textContent = `${profile.overall?.played || 0} games folded · ${profile.achievementCount || 0}/${profile.achievements?.length || 15} achievements · ◉ ${profile.coins || 0}`;
  } catch {
    /* an expired token should not block the form */
    token = null;
    localStorage.removeItem(TOKEN_KEY);
    $('signed').hidden = true;
    $('auth-fields').hidden = false;
  }
}

$('auth-fields').addEventListener('submit', async (event) => {
  event.preventDefault();
  const handle = $('handle').value.trim();
  const pin = $('pin').value.trim();
  $('error').textContent = '';
  $('submit').disabled = true;
  try {
    const path = mode === 'register' ? '/api/accounts' : '/api/session';
    const payload = await api(path, {
      handle,
      pin,
      ...(mode === 'register'
        ? { avatar: { species: 'crane', palette: 0, number: 7, hand: 'right', name: handle } }
        : {}),
    });
    token = payload.token;
    localStorage.setItem(TOKEN_KEY, token);
    if (payload.profile?.handle) {
      $('signed-handle').textContent = `Welcome, ${payload.profile.handle}.`;
      $('signed-line').textContent = 'Unfolding your locker...';
    }
    location.assign(destination());
  } catch (error) {
    $('error').textContent = error.message;
    $('submit').disabled = false;
  }
});

for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => setMode(button.dataset.tab));
}

$('continue').addEventListener('click', () => location.assign(destination()));
$('switch').addEventListener('click', () => {
  const old = token;
  if (old) {
    fetch('/api/session', {
      method: 'DELETE',
      headers: { authorization: `Bearer ${old}` },
    }).catch(() => {});
  }
  token = null;
  localStorage.removeItem(TOKEN_KEY);
  $('signed').hidden = true;
  $('auth-fields').hidden = false;
  document.querySelector('.login-tabs').hidden = false;
  $('handle').value = '';
  $('pin').value = '';
  setMode('login');
  $('handle').focus();
});

setMode(mode);
showSignedIn();
window.addEventListener('pagehide', stopLoading, { once: true });
