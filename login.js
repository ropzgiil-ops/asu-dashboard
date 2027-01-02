'use strict';

(function initLogin() {
  const CLOUD = location.hostname.endsWith('github.io') || location.search.includes('cloud=1');
  const BASE = CLOUD ? location.pathname.replace(/\/[^/]*$/, '/') : '/';
  const form = document.getElementById('pinForm');
  const input = document.getElementById('pinInput');
  const dotsBox = document.getElementById('pinDots');
  const keypad = document.getElementById('keypad');
  const error = document.getElementById('pinError');
  const card = document.getElementById('loginCard');
  if (!form || !input || !dotsBox || !keypad) return;

  const LENGTH = 8;
  if (CLOUD) {
    // The cloud build is encrypted with a passphrase, not a short numeric PIN.
    input.type = 'password';
    input.inputMode = 'text';
    input.autocomplete = 'current-password';
    input.removeAttribute('maxlength');
    input.removeAttribute('pattern');
    input.setAttribute('aria-label', 'Пароль дашборда');
    input.placeholder = 'Пароль';
    dotsBox.classList.add('hidden');
    keypad.classList.add('hidden');
    const title = card.querySelector('h1');
    const sub = card.querySelector('.login-sub');
    if (title) title.textContent = 'Вход по паролю';
    if (sub) sub.textContent = 'Пароль расшифровывает личные данные АСУ на этом устройстве.';
  } else {
    for (let i = 0; i < LENGTH; i++) {
      const dot = document.createElement('i');
      dot.className = 'pin-dot';
      dotsBox.appendChild(dot);
    }
  }
  const dots = [...dotsBox.children];

  function safeNext() {
    const value = new URLSearchParams(location.search).get('next') || '/asu.html';
    const path = value.split('?')[0];
    let name = 'asu.html';
    if (path.endsWith('mobile.html')) name = 'mobile.html';
    else if (path.endsWith('admin.html')) name = 'admin.html';
    return CLOUD ? BASE + name + '?cloud=1' : '/' + name;
  }

  function paint() {
    const value = input.value;
    dots.forEach((dot, i) => dot.classList.toggle('filled', i < value.length));
  }

  function fail(message) {
    error.textContent = message;
    error.classList.remove('hidden');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    input.value = '';
    paint();
    input.focus();
  }

  async function submit() {
    const value = input.value.trim();
    error.classList.add('hidden');
    try {
      if (CLOUD) {
        if (!value) {
          fail('Введите пароль');
          return;
        }
        const blob = await AsuCrypto.fetchBundle();
        await AsuCrypto.unlock(value, blob);
        location.replace(safeNext());
        return;
      }
      if (value.length !== LENGTH) {
        fail(`Введите все ${LENGTH} цифр`);
        return;
      }
      const response = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: value }),
      });
      if (!response.ok) throw new Error('invalid');
      const result = await response.json();
      if (!result.ok) throw new Error('invalid');
      if (result.token) sessionStorage.setItem('asu_auth_token', result.token);
      location.replace(safeNext());
    } catch (_) {
      fail(CLOUD ? 'Неверный пароль. Попробуйте ещё раз.' : 'Неверный код. Попробуйте ещё раз.');
    }
  }

  input.addEventListener('input', () => {
    error.classList.add('hidden');
    if (CLOUD) return;
    input.value = input.value.replace(/\D/g, '').slice(0, LENGTH);
    paint();
    if (input.value.length === LENGTH) submit();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    } else if (event.key === 'Backspace' && !input.value) {
      event.preventDefault();
    }
  });

  keypad.addEventListener('click', (event) => {
    if (CLOUD) return;
    const button = event.target.closest('button');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'back') {
      input.value = input.value.slice(0, -1);
    } else if (action === 'enter') {
      submit();
      return;
    } else if (button.dataset.val) {
      if (input.value.length >= LENGTH) input.value = '';
      input.value += button.dataset.val;
    }
    error.classList.add('hidden');
    paint();
    input.focus();
    if (input.value.length === LENGTH) submit();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });

  document.addEventListener('paste', (event) => {
    if (CLOUD) return;
    const text = (event.clipboardData || window.clipboardData).getData('text');
    if (!/\d/.test(text)) return;
    event.preventDefault();
    input.value = text.replace(/\D/g, '').slice(0, LENGTH);
    paint();
    if (input.value.length === LENGTH) submit();
  });

  paint();
  input.focus();
})();
