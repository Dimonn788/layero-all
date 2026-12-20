(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const PUBLIC_ORIGIN = (document.body.dataset.origin || location.origin).replace(/\/+$/, '');
  const PUBLIC_HOST = PUBLIC_ORIGIN.replace(/^https?:\/\//, '');
  const numberFmt = new Intl.NumberFormat('ru-RU');
  const dateFmt = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const REFRESH_MS = 10_000;
  const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

  const els = {
    form: $('#create-form'),
    code: $('#code'),
    codeWrap: $('#code')?.closest('.slug-input'),
    target: $('#target'),
    gen: $('#gen'),
    createBtn: $('#create-btn'),
    formError: $('#form-error'),
    total: $('#stat-total'),
    linksCount: $('#stat-links'),
    rootClicks: $('#stat-root'),
    tbody: $('#links-body'),
    table: $('#links-table'),
    empty: $('#empty'),
    search: $('#search'),
    logout: $('#logout'),
    toast: $('#toast'),
  };

  let state = { links: [], root: { clicks: 0, lastClickAt: null }, totalClicks: 0, defaultTarget: '' };
  const highlight = new Map(); // code -> until timestamp
  let searchQuery = '';
  let toastTimer = null;
  let loadSeq = 0;

  // ---------- сеть ----------

  async function api(path, options = {}) {
    const init = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {},
    };
    if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    const res = await fetch(`/admin/api${path}`, init);
    if (res.status === 401 && path !== '/login') {
      location.href = '/admin/login';
      throw new Error('Сессия истекла');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      // тело не JSON — обработаем ниже
    }
    if (!res.ok) throw new Error((data && data.error) || `Ошибка ${res.status}`);
    return data;
  }

  // ---------- утилиты ----------

  function showToast(message, kind = 'ok') {
    els.toast.textContent = message;
    els.toast.classList.toggle('error', kind === 'error');
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
  }

  function showFormError(message) {
    els.formError.textContent = message;
    els.formError.hidden = false;
  }

  function hideFormError() {
    els.formError.hidden = true;
    els.formError.textContent = '';
    els.codeWrap?.classList.remove('invalid');
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // упадём в запасной вариант
      }
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function randomCode(length = 7) {
    const bytes = new Uint32Array(length);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    return out;
  }

  function formatDate(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '—' : dateFmt.format(d);
  }

  function linkPath(code) {
    return code ? `/${encodeURIComponent(code)}` : '/';
  }

  function fullUrl(code) {
    return PUBLIC_ORIGIN + linkPath(code);
  }

  // ---------- DOM ----------

  const ICONS = {
    copy: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    open: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
  };

  function icon(name) {
    const span = document.createElement('span');
    span.className = 'icon';
    span.innerHTML = ICONS[name];
    return span;
  }

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'attrs') {
        for (const [attr, val] of Object.entries(value)) node.setAttribute(attr, val);
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2), value);
      } else {
        node[key] = value;
      }
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function buildRow(item) {
    const tr = el('tr', { dataset: { code: item.code } });
    if (item.isRoot) tr.classList.add('row-root');
    const until = highlight.get(item.code);
    if (until && until > Date.now()) tr.classList.add('row-new');

    const href = linkPath(item.code);
    const url = fullUrl(item.code);

    const link = el(
      'a',
      {
        class: 'short-link',
        href,
        target: '_blank',
        rel: 'noopener',
        attrs: { title: `Открыть ${url}` },
      },
      el('span', { class: 'origin', text: item.isRoot ? PUBLIC_HOST : `${PUBLIC_HOST}/` }),
      el('span', { class: 'code', text: item.isRoot ? '/' : item.code }),
    );
    const linkCell = el('td', {}, link);
    if (item.isRoot) linkCell.append(el('span', { class: 'badge', text: 'главная' }));

    const targetCell = el(
      'td',
      { class: 'target', attrs: { title: item.target || '' } },
      el('span', { text: item.target || '—' }),
    );

    const clicksCell = el(
      'td',
      { class: 'num clicks' },
      el('strong', { text: numberFmt.format(item.clicks || 0) }),
    );

    const createdCell = el('td', {
      class: 'created',
      text: item.isRoot ? '—' : formatDate(item.createdAt),
    });

    const actions = el('div', { class: 'actions' });
    actions.append(
      el(
        'button',
        {
          class: 'icon-btn',
          type: 'button',
          attrs: { title: 'Скопировать ссылку', 'aria-label': `Скопировать ссылку ${url}` },
          onclick: () => onCopy(url),
        },
        icon('copy'),
      ),
      el(
        'a',
        {
          class: 'icon-btn',
          href,
          target: '_blank',
          rel: 'noopener',
          attrs: { title: 'Открыть ссылку', 'aria-label': `Открыть ссылку ${url}` },
        },
        icon('open'),
      ),
    );
    if (!item.isRoot) {
      actions.append(
        el(
          'button',
          {
            class: 'icon-btn danger',
            type: 'button',
            attrs: { title: 'Удалить ссылку', 'aria-label': `Удалить ссылку ${item.code}` },
            onclick: () => onDelete(item),
          },
          icon('trash'),
        ),
      );
    }

    tr.append(
      linkCell,
      targetCell,
      clicksCell,
      createdCell,
      el('td', { class: 'actions-cell' }, actions),
    );
    return tr;
  }

  function render() {
    const rootItem = {
      isRoot: true,
      code: '',
      target: state.defaultTarget || '',
      clicks: state.root?.clicks || 0,
      createdAt: null,
      lastClickAt: state.root?.lastClickAt || null,
    };
    const all = [rootItem, ...state.links.map((link) => ({ ...link, isRoot: false }))];
    const q = searchQuery.trim().toLowerCase();
    const visible = q
      ? all.filter((item) => {
          const code = item.isRoot ? '/' : item.code;
          return code.includes(q) || String(item.target || '').toLowerCase().includes(q);
        })
      : all;

    els.total.textContent = numberFmt.format(state.totalClicks || 0);
    els.linksCount.textContent = numberFmt.format(state.links.length);
    els.rootClicks.textContent = numberFmt.format(rootItem.clicks);

    els.tbody.replaceChildren(...visible.map(buildRow));
    els.table.hidden = visible.length === 0;
    els.empty.hidden = visible.length > 0;
    if (visible.length === 0) {
      els.empty.textContent =
        state.links.length === 0 && !q
          ? 'Ссылок пока нет — создайте первую в форме выше.'
          : 'Ничего не найдено — попробуйте изменить запрос.';
    }
  }

  // ---------- действия ----------

  async function load() {
    const seq = (loadSeq += 1);
    try {
      const data = await api('/links');
      if (seq !== loadSeq) return;
      state = {
        links: Array.isArray(data.links) ? data.links : [],
        root: data.root || { clicks: 0, lastClickAt: null },
        totalClicks: Number(data.totalClicks) || 0,
        defaultTarget: data.defaultTarget || state.defaultTarget,
      };
      render();
    } catch (err) {
      if (err.message !== 'Сессия истекла') {
        showToast(err.message || 'Не удалось загрузить ссылки', 'error');
      }
    }
  }

  async function onCopy(url) {
    const ok = await copyText(url);
    showToast(ok ? `Скопировано: ${url}` : 'Не удалось скопировать — выделите адрес вручную', ok ? 'ok' : 'error');
  }

  async function onDelete(item) {
    const clicks = numberFmt.format(item.clicks || 0);
    const ok = window.confirm(
      `Удалить ссылку /${item.code}?\nВсе её переходы (${clicks}) будут потеряны.`,
    );
    if (!ok) return;
    try {
      await api(`/links/${encodeURIComponent(item.code)}`, { method: 'DELETE' });
      highlight.delete(item.code);
      showToast(`Ссылка /${item.code} удалена`);
      await load();
    } catch (err) {
      showToast(err.message || 'Не удалось удалить ссылку', 'error');
    }
  }

  els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideFormError();

    const code = els.code.value.trim();
    const target = els.target.value.trim();

    els.createBtn.disabled = true;
    try {
      const data = await api('/links', { method: 'POST', body: { code, target } });
      const link = data.link;
      highlight.set(link.code, Date.now() + 5000);
      els.code.value = '';
      if (searchQuery) {
        searchQuery = '';
        els.search.value = '';
      }
      showToast(`Ссылка создана: ${fullUrl(link.code)}`);
      await load();
      setTimeout(() => {
        highlight.delete(link.code);
        render();
      }, 5200);
      els.code.focus();
    } catch (err) {
      showFormError(err.message || 'Не удалось создать ссылку');
      if (els.code.value.trim()) els.codeWrap?.classList.add('invalid');
    } finally {
      els.createBtn.disabled = false;
    }
  });

  els.code.addEventListener('input', () => {
    const clean = els.code.value.toLowerCase().replace(/\s+/g, '');
    if (clean !== els.code.value) els.code.value = clean;
    els.codeWrap?.classList.remove('invalid');
    if (!els.formError.hidden) hideFormError();
  });

  els.gen.addEventListener('click', () => {
    els.code.value = randomCode();
    els.codeWrap?.classList.remove('invalid');
    els.code.focus();
  });

  els.search.addEventListener('input', () => {
    searchQuery = els.search.value;
    render();
  });

  els.logout.addEventListener('click', async () => {
    try {
      await api('/logout', { method: 'POST' });
    } catch {
      // даже если запрос не удался — уходим на страницу входа
    }
    location.href = '/admin/login';
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') load();
  });

  setInterval(() => {
    if (document.visibilityState === 'visible') load();
  }, REFRESH_MS);

  // старт
  api('/links')
    .then((data) => {
      loadSeq += 1;
      state = {
        links: Array.isArray(data.links) ? data.links : [],
        root: data.root || { clicks: 0, lastClickAt: null },
        totalClicks: Number(data.totalClicks) || 0,
        defaultTarget: data.defaultTarget || '',
      };
      if (!els.target.value) els.target.value = state.defaultTarget;
      render();
    })
    .catch((err) => {
      if (err.message !== 'Сессия истекла') {
        showToast(err.message || 'Не удалось загрузить ссылки', 'error');
      }
    });
})();
