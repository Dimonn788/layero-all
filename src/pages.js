export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Безопасно встраивает строку в <script> как JSON */
export function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const FAVICON = '<link rel="icon" href="/favicon.svg" type="image/svg+xml">';

// --- страница перехода («бублик») ---

const redirectStyles = `
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:#07070b;color:#f5f5f7;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Inter,Arial,sans-serif;display:grid;place-items:center;overflow:hidden}
body::before{content:"";position:fixed;inset:0;pointer-events:none;background:radial-gradient(620px 440px at 50% 44%,rgba(124,92,255,.20),transparent 70%),radial-gradient(520px 380px at 62% 70%,rgba(255,78,205,.12),transparent 70%)}
.wrap{position:relative;display:flex;flex-direction:column;align-items:center;gap:26px;padding:24px;text-align:center}
.donut{position:relative;width:136px;height:136px;--hole:calc(100% - 28px);--rim:calc(100% - 27px)}
.donut::before,.donut::after{content:"";position:absolute;inset:0;border-radius:50%;-webkit-mask:radial-gradient(farthest-side,transparent var(--hole),#000 var(--rim));mask:radial-gradient(farthest-side,transparent var(--hole),#000 var(--rim))}
.donut::before{background:rgba(255,255,255,.07)}
.donut::after{background:conic-gradient(from 0deg,rgba(124,92,255,0) 0deg,#7c5cff 80deg,#ff4ecd 190deg,#ffb86b 300deg,rgba(255,184,107,0) 360deg);animation:spin .85s linear infinite;filter:drop-shadow(0 0 16px rgba(124,92,255,.5))}
.donut .core{position:absolute;inset:0;display:grid;place-items:center;font-weight:800;font-size:22px;letter-spacing:-.03em;background:linear-gradient(135deg,#fff,#b9b4ff);-webkit-background-clip:text;background-clip:text;color:transparent;user-select:none}
@keyframes spin{to{transform:rotate(360deg)}}
.label{margin:0;font-size:15px;color:#a1a1aa;letter-spacing:.02em}
.fallback{font-size:13px;color:#63636e;text-decoration:none;border-bottom:1px solid rgba(255,255,255,.12);padding-bottom:2px;transition:color .15s}
.fallback:hover,.fallback:focus-visible{color:#d4d4d8;outline:none}
@media (prefers-reduced-motion:reduce){.donut::after{animation-duration:2.6s}}
`;

/**
 * Тёмная страница-«бублик», которая через delayMs уводит на target.
 * Полностью автономная: стили и скрипт встроены, никаких внешних запросов.
 */
export function renderRedirectPage({ target, delayMs = 450 }) {
  const href = escapeHtml(target);
  const targetJs = jsonForScript(target);
  let origin = '';
  try {
    origin = new URL(target).origin;
  } catch {
    origin = '';
  }
  const preconnect = origin ? `<link rel="preconnect" href="${escapeHtml(origin)}">` : '';

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="dark">
<title>Переходим…</title>
${FAVICON}
${preconnect}
<style>${redirectStyles}</style>
<noscript><meta http-equiv="refresh" content="0;url=${href}"></noscript>
</head>
<body>
<main class="wrap">
  <div class="donut" aria-hidden="true"><span class="core">L</span></div>
  <p class="label" role="status">Переходим на сайт…</p>
  <a class="fallback" href="${href}" rel="noreferrer">Перейти вручную</a>
</main>
<script>
(function () {
  var target = ${targetJs};
  setTimeout(function () { window.location.replace(target); }, ${Number(delayMs) || 0});
})();
</script>
</body>
</html>`;
}

// --- 404 ---

const notFoundStyles = `${redirectStyles}
.donut::after{background:conic-gradient(from 0deg,rgba(120,120,135,0),#52525b 120deg,#71717a 240deg,rgba(113,113,122,0) 360deg);animation:none;filter:none;opacity:.7}
.donut .core{background:linear-gradient(135deg,#d4d4d8,#71717a);-webkit-background-clip:text;background-clip:text}
body::before{background:radial-gradient(620px 440px at 50% 44%,rgba(113,113,122,.16),transparent 70%)}
h1{margin:0;font-size:22px;font-weight:700;letter-spacing:-.02em}
.text{margin:-12px 0 0;font-size:14px;color:#8b8b96;max-width:320px;line-height:1.5}
.btn{margin-top:4px;display:inline-flex;align-items:center;gap:8px;padding:11px 20px;border-radius:12px;font-size:14px;font-weight:600;color:#0b0b10;text-decoration:none;background:linear-gradient(135deg,#fff,#c9c5ff);transition:transform .15s,box-shadow .15s}
.btn:hover{transform:translateY(-1px);box-shadow:0 10px 30px -10px rgba(124,92,255,.6)}
.btn:focus-visible{outline:2px solid #7c5cff;outline-offset:3px}
`;

export function renderNotFoundPage() {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="dark">
<title>Ссылка не найдена</title>
${FAVICON}
<style>${notFoundStyles}</style>
</head>
<body>
<main class="wrap">
  <div class="donut" aria-hidden="true"><span class="core">?</span></div>
  <h1>Ссылка не найдена</h1>
  <p class="text">Такой короткой ссылки нет — возможно, она удалена или в адресе опечатка.</p>
  <a class="btn" href="/">На главную</a>
</main>
</body>
</html>`;
}

// --- общие стили для входа в админку ---

const authStyles = `${redirectStyles}
.card{position:relative;width:min(400px,calc(100vw - 32px));background:rgba(19,19,26,.86);border:1px solid rgba(255,255,255,.08);border-radius:22px;padding:34px 28px 28px;box-shadow:0 30px 80px -30px rgba(0,0,0,.9);backdrop-filter:blur(10px);text-align:center}
.card .donut{width:84px;height:84px;--hole:calc(100% - 18px);--rim:calc(100% - 17px);margin:0 auto 20px}
.card .donut .core{font-size:15px}
h1{margin:0;font-size:21px;font-weight:700;letter-spacing:-.02em}
.sub{margin:6px 0 24px;font-size:13.5px;color:#8b8b96}
.field{display:flex;flex-direction:column;gap:8px;text-align:left}
.field span{font-size:12.5px;color:#a1a1aa;font-weight:500}
input[type=password]{width:100%;height:46px;padding:0 14px;border-radius:12px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.04);color:#f5f5f7;font-size:15px;outline:none;transition:border-color .15s,box-shadow .15s}
input[type=password]:focus{border-color:#7c5cff;box-shadow:0 0 0 3px rgba(124,92,255,.22)}
.btn{width:100%;height:46px;margin-top:16px;border:0;border-radius:12px;font-size:15px;font-weight:650;font-family:inherit;color:#0b0b10;cursor:pointer;background:linear-gradient(135deg,#fff,#c9c5ff);transition:transform .15s,box-shadow .15s,opacity .15s}
.btn:hover{transform:translateY(-1px);box-shadow:0 12px 30px -12px rgba(124,92,255,.7)}
.btn:focus-visible{outline:2px solid #7c5cff;outline-offset:3px}
.btn:disabled{opacity:.5;cursor:not-allowed;transform:none;box-shadow:none}
.form-error{margin:14px 0 0;font-size:13.5px;color:#ff8fa8;line-height:1.45;text-align:left;background:rgba(255,78,116,.1);border:1px solid rgba(255,78,116,.25);border-radius:10px;padding:10px 12px}
`;

export function renderLoginPage({ enabled }) {
  const disabledAttr = enabled ? '' : ' disabled';
  const notice = enabled
    ? ''
    : '<p class="form-error" role="alert">Вход отключён: на сервере не задан ADMIN_PASSWORD. Задайте пароль в .env и перезапустите сервис.</p>';
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="dark">
<title>Вход в админку — all.layero.app</title>
${FAVICON}
<style>${authStyles}</style>
</head>
<body>
<main class="card">
  <div class="donut" aria-hidden="true"><span class="core">L</span></div>
  <h1>Админка ссылок</h1>
  <p class="sub">all.layero.app</p>
  <form id="login-form" novalidate>
    <label class="field">
      <span>Пароль</span>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus${disabledAttr}>
    </label>
    <div id="error" class="form-error" role="alert" hidden></div>
    <button id="submit" class="btn" type="submit"${disabledAttr}>Войти</button>
  </form>
  ${notice}
</main>
<script src="/admin/assets/login.js" defer></script>
</body>
</html>`;
}

// --- админка ---

export function renderAdminPage({ publicOrigin }) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="dark">
<title>Ссылки — all.layero.app</title>
${FAVICON}
<link rel="stylesheet" href="/admin/assets/admin.css">
</head>
<body data-origin="${escapeHtml(publicOrigin)}">
<header class="topbar">
  <div class="brand">
    <span class="logo" aria-hidden="true"></span>
    <div>
      <div class="brand-name">all.layero.app</div>
      <div class="brand-sub">админка ссылок</div>
    </div>
  </div>
  <button id="logout" class="btn btn-ghost" type="button">Выйти</button>
</header>

<main class="container">
  <section class="stats" aria-label="Сводка">
    <div class="stat">
      <div class="stat-label">Всего переходов</div>
      <div class="stat-value" id="stat-total">—</div>
    </div>
    <div class="stat">
      <div class="stat-label">Коротких ссылок</div>
      <div class="stat-value" id="stat-links">—</div>
    </div>
    <div class="stat">
      <div class="stat-label">Переходов на главную /</div>
      <div class="stat-value" id="stat-root">—</div>
    </div>
  </section>

  <section class="card">
    <h2>Новая ссылка</h2>
    <form id="create-form" autocomplete="off" novalidate>
      <label class="field">
        <span>Короткий адрес</span>
        <div class="slug-input">
          <span class="prefix">all.layero.app/</span>
          <input id="code" name="code" placeholder="например, promo2026" maxlength="32" spellcheck="false" autocapitalize="off" autocorrect="off">
          <button id="gen" class="btn btn-ghost btn-sm" type="button" title="Сгенерировать случайный код">Случайный</button>
        </div>
      </label>
      <label class="field">
        <span>Куда ведёт</span>
        <input id="target" name="target" type="url" spellcheck="false" placeholder="https://musksapps.layero.app/">
      </label>
      <div class="form-row">
        <button id="create-btn" class="btn btn-primary" type="submit">Создать ссылку</button>
        <span class="hint">Код можно не заполнять — сгенерируем сами (7 символов). Счётчик начнёт считать сразу.</span>
      </div>
      <div id="form-error" class="form-error" role="alert" hidden></div>
    </form>
  </section>

  <section class="card">
    <div class="table-head">
      <h2>Текущие ссылки</h2>
      <input id="search" class="search" type="search" placeholder="Поиск по коду или адресу" aria-label="Поиск по ссылкам">
    </div>
    <div class="table-wrap">
      <table id="links-table">
        <thead>
          <tr>
            <th>Ссылка</th>
            <th>Куда ведёт</th>
            <th class="num">Переходов</th>
            <th>Создана</th>
            <th class="actions-col"><span class="sr-only">Действия</span></th>
          </tr>
        </thead>
        <tbody id="links-body"></tbody>
      </table>
    </div>
    <p id="empty" class="empty" hidden>Ссылок пока нет — создайте первую в форме выше.</p>
  </section>
</main>

<div id="toast" class="toast" role="status" aria-live="polite"></div>
<script src="/admin/assets/admin.js" defer></script>
</body>
</html>`;
}
