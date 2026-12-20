import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openStore } from '../src/db.js';
import { createApp } from '../src/app.js';
import { config as baseConfig } from '../src/config.js';

const PASSWORD = 'test-password-123';
const DEFAULT_TARGET = 'https://musksapps.layero.app/';
const ORIGIN = 'https://all.layero.app';

let server;
let store;
let base;

before(async () => {
  store = openStore(':memory:');
  const cfg = {
    ...baseConfig,
    dbFile: ':memory:',
    adminPassword: PASSWORD,
    sessionSecret: '',
    defaultTarget: DEFAULT_TARGET,
    publicOrigin: ORIGIN,
    trustProxy: true,
  };
  const app = createApp({ store, config: cfg });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  store.close();
});

const htmlAccept = { Accept: 'text/html,application/xhtml+xml' };

async function login() {
  const res = await fetch(`${base}/admin/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('set-cookie');
  assert.match(setCookie, /layero_session=/);
  return setCookie.split(';')[0];
}

async function createLink(cookie, body) {
  return fetch(`${base}/admin/api/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
}

async function getLinks(cookie) {
  const res = await fetch(`${base}/admin/api/links`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  return res.json();
}

test('главная: браузеру отдаётся «бублик» и считается переход', async () => {
  const before = store.getRoot().clicks;

  const res = await fetch(`${base}/`, { headers: htmlAccept });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await res.text();
  assert.match(html, /class="donut"/);
  assert.match(html, /window\.location\.replace/);
  assert.ok(html.includes(DEFAULT_TARGET));
  assert.match(html, /<noscript><meta http-equiv="refresh"/);
  assert.equal(store.getRoot().clicks, before + 1);

  // curl / бот без Accept: text/html получает мгновенный 302, но переход тоже считается
  const res2 = await fetch(`${base}/`, { redirect: 'manual', headers: { Accept: '*/*' } });
  assert.equal(res2.status, 302);
  assert.equal(res2.headers.get('location'), DEFAULT_TARGET);
  assert.equal(store.getRoot().clicks, before + 2);

  // предзагрузка и HEAD не считаются
  await fetch(`${base}/`, { headers: { ...htmlAccept, 'Sec-Purpose': 'prefetch' } });
  await fetch(`${base}/`, { method: 'HEAD', headers: htmlAccept });
  assert.equal(store.getRoot().clicks, before + 2);
});

test('health и robots.txt', async () => {
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const robots = await fetch(`${base}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Disallow: \/admin/);
});

test('админка закрыта без сессии', async () => {
  const page = await fetch(`${base}/admin`, { redirect: 'manual' });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/admin/login');

  const loginPage = await fetch(`${base}/admin/login`);
  assert.equal(loginPage.status, 200);
  assert.match(await loginPage.text(), /id="login-form"/);

  const api = await fetch(`${base}/admin/api/links`);
  assert.equal(api.status, 401);

  const create = await createLink('', { code: 'hack' });
  assert.equal(create.status, 401);

  const bad = await fetch(`${base}/admin/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'wrong' }),
  });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);
});

test('вход, подделка cookie и выход', async () => {
  const cookie = await login();

  const forged = await fetch(`${base}/admin/api/links`, {
    headers: { Cookie: 'layero_session=eyJleHAiOjk5OTk5OTk5OTk5OTl9.fakesignature' },
  });
  assert.equal(forged.status, 401);

  const page = await fetch(`${base}/admin`, { headers: { Cookie: cookie } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /id="links-table"/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);

  const asset = await fetch(`${base}/admin/assets/admin.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /javascript/);

  const adminLoginWhenAuthed = await fetch(`${base}/admin/login`, {
    headers: { Cookie: cookie },
    redirect: 'manual',
  });
  assert.equal(adminLoginWhenAuthed.status, 302);
  assert.equal(adminLoginWhenAuthed.headers.get('location'), '/admin');

  const logout = await fetch(`${base}/admin/api/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
});

test('создание ссылки с автокодом, подсчёт переходов и таблица', async () => {
  const cookie = await login();
  const start = await getLinks(cookie);

  const res = await createLink(cookie, { code: '', target: '' });
  assert.equal(res.status, 201);
  const { link } = await res.json();
  assert.match(link.code, /^[a-z0-9]{7}$/);
  assert.equal(link.target, DEFAULT_TARGET);
  assert.equal(link.clicks, 0);

  // браузер
  const page = await fetch(`${base}/${link.code}`, { headers: htmlAccept });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(DEFAULT_TARGET));
  // curl / бот
  const direct = await fetch(`${base}/${link.code}`, { redirect: 'manual' });
  assert.equal(direct.status, 302);
  assert.equal(direct.headers.get('location'), DEFAULT_TARGET);
  // предзагрузка не считается
  await fetch(`${base}/${link.code}`, { headers: { ...htmlAccept, Purpose: 'prefetch' } });

  const after = await getLinks(cookie);
  const found = after.links.find((l) => l.code === link.code);
  assert.ok(found, 'ссылка должна быть в списке');
  assert.equal(found.clicks, 2);
  assert.ok(found.lastClickAt > 0);
  assert.equal(after.links.length, start.links.length + 1);
  assert.equal(
    after.totalClicks,
    after.links.reduce((sum, l) => sum + l.clicks, 0) + after.root.clicks,
  );
});

test('создание ссылки с ручным кодом и своим адресом', async () => {
  const cookie = await login();

  const res = await createLink(cookie, { code: '  Promo_2026 ', target: 'example.com/landing?utm=1' });
  assert.equal(res.status, 201);
  const { link } = await res.json();
  assert.equal(link.code, 'promo_2026');
  assert.equal(link.target, 'https://example.com/landing?utm=1');

  const page = await fetch(`${base}/promo_2026`, { headers: htmlAccept });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('https://example.com/landing?utm=1'));

  const direct = await fetch(`${base}/PROMO_2026`, { redirect: 'manual' });
  assert.equal(direct.status, 302);
  assert.equal(direct.headers.get('location'), 'https://example.com/landing?utm=1');
});

test('валидация кодов и адресов', async () => {
  const cookie = await login();

  const cases = [
    { code: 'a', target: '', status: 400 },
    { code: 'привет', target: '', status: 400 },
    { code: 'admin', target: '', status: 400 },
    { code: 'api', target: '', status: 400 },
    { code: 'has space', target: '', status: 400 },
    { code: 'ok-code_1', target: 'javascript:alert(1)', status: 400 },
    { code: 'ok-code_2', target: 'ftp://example.com/file', status: 400 },
  ];
  for (const c of cases) {
    const res = await createLink(cookie, { code: c.code, target: c.target });
    assert.equal(res.status, c.status, `код ${JSON.stringify(c.code)} / ${c.target}`);
    const data = await res.json();
    assert.equal(typeof data.error, 'string');
  }

  const first = await createLink(cookie, { code: 'dup-code', target: '' });
  assert.equal(first.status, 201);
  const second = await createLink(cookie, { code: 'DUP-CODE', target: '' });
  assert.equal(second.status, 409);
  assert.match((await second.json()).error, /уже занят/);
});

test('удаление ссылки и 404', async () => {
  const cookie = await login();
  assert.equal((await createLink(cookie, { code: 'to-delete', target: '' })).status, 201);
  assert.equal((await fetch(`${base}/to-delete`, { redirect: 'manual' })).status, 302);

  const del = await fetch(`${base}/admin/api/links/to-delete`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(del.status, 200);

  const gone = await fetch(`${base}/to-delete`, { headers: htmlAccept });
  assert.equal(gone.status, 404);
  const html = await gone.text();
  assert.match(html, /Ссылка не найдена/);

  const delAgain = await fetch(`${base}/admin/api/links/to-delete`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(delAgain.status, 404);

  const unknown = await fetch(`${base}/nosuchcode`, { redirect: 'manual' });
  assert.equal(unknown.status, 404);

  const nested = await fetch(`${base}/a/b/c`, { headers: htmlAccept });
  assert.equal(nested.status, 404);
});

test('защита от перебора пароля', async () => {
  const { createAuth } = await import('../src/auth.js');
  const auth = createAuth({ password: 'secret', secret: '', ttlMs: 1000 });
  for (let i = 0; i < 8; i += 1) {
    assert.equal(auth.checkPassword('nope'), false);
    auth.recordLoginFailure('1.2.3.4', 1000);
  }
  assert.ok(auth.loginBlockedFor('1.2.3.4', 1000) > 0);
  assert.equal(auth.loginBlockedFor('5.6.7.8', 1000), 0);
  auth.recordLoginSuccess('1.2.3.4');
  assert.equal(auth.loginBlockedFor('1.2.3.4', 1000), 0);
});

test('токен сессии: подпись и срок действия', async () => {
  const { createAuth } = await import('../src/auth.js');
  const auth = createAuth({ password: 'secret', secret: 's3cret', ttlMs: 1000 });
  const token = auth.createToken(10_000);
  assert.equal(auth.verifyToken(token, 10_500), true);
  assert.equal(auth.verifyToken(token, 12_000), false);
  assert.equal(auth.verifyToken(`${token}x`, 10_500), false);
  assert.equal(auth.verifyToken('garbage', 10_500), false);

  const other = createAuth({ password: 'secret', secret: 'another', ttlMs: 1000 });
  assert.equal(other.verifyToken(token, 10_500), false);
});
