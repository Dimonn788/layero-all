(() => {
  'use strict';

  const form = document.getElementById('login-form');
  const input = document.getElementById('password');
  const button = document.getElementById('submit');
  const errorBox = document.getElementById('error');
  if (!form || !input || !button || !errorBox) return;

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;

    const password = input.value;
    if (!password) {
      showError('Введите пароль');
      input.focus();
      return;
    }

    button.disabled = true;
    try {
      const res = await fetch('/admin/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        // ignore
      }
      if (!res.ok) throw new Error((data && data.error) || 'Не удалось войти');
      location.href = '/admin';
    } catch (err) {
      showError(err.message || 'Не удалось войти');
      input.select();
      button.disabled = false;
    }
  });
})();
