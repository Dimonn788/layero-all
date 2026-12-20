import fs from 'node:fs';
import path from 'node:path';
import { createAuth } from './auth.js';
import {
  CODE_RE,
  generateCode,
  normalizeCode,
  normalizeTarget,
  validateSlug,
} from './db.js';
import {
  renderAdminPage,
  renderLoginPage,
  renderNotFoundPage,
  renderRedirectPage,
} from './pages.js';

const ADMIN_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
// На странице входа стили встроены в HTML, скрипт — внешний
const LOGIN_CSP =
  "default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const STATIC_FILES = [
  ['favicon.svg', 'image/svg+xml'],
  ['admin.css', 'text/css; charset=utf-8'],
  ['admin.js', 'text/javascript; charset=utf-8'],
  ['login.js', 'text/javascript; charset=utf-8'],
];

const MAX_BODY_BYTES = 16 * 1024;
const MAX_CLICKS_RESPONSE = Number.MAX_SAFE_INTEGER;

function loadAssets(publicDir) {
  const files = new Map();
  for (const [name, type] of STATIC_FILES) {
    try {
      files.set(name, { body: fs.readFileSync(path.join(publicDir, name)), type });
    } catch (err) {
      console.warn(`[assets] не удалось прочитать ${name}: ${err.message}`);
    }
  }
  return files;
}

function getCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isSecureRequest(req, trustProxy) {
  if (req.socket.encrypted) return true;
  if (!trustProxy) return false;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
}

function isPrefetch(req) {
  const purpose = String(req.headers['sec-purpose'] || req.headers.purpose || '').toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) return true;
  return String(req.headers['x-moz'] || '').toLowerCase() === 'prefetch';
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (statusCode, message) => {
      if (done) return;
      done = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(413, 'Слишком большой запрос');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        const data = JSON.parse(raw);
        resolve(data && typeof data === 'object' ? data : {});
      } catch {
        const err = new Error('Некорректный JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => fail(400, err.message));
  });
}

export function createApp({ store, config }) {
  const auth = createAuth({
    password: config.adminPassword,
    secret: config.sessionSecret,
    ttlMs: config.sessionTtlMs,
  });
  const assets = loadAssets(config.publicDir);

  const parsedDefault = normalizeTarget('', config.defaultTarget);
  const defaultTarget = parsedDefault.ok
    ? parsedDefault.target
    : 'https://musksapps.layero.app/';

  function isAuthed(req) {
    return auth.verifyToken(getCookie(req, auth.cookieName));
  }

  function send(res, status, body, headers = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''));
    res.writeHead(status, {
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': buf.length,
      ...headers,
    });
    res.end(res.req.method === 'HEAD' ? undefined : buf);
  }

  function sendJson(res, status, data, headers = {}) {
    send(res, status, JSON.stringify(data), {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    });
  }

  function sendHtml(res, status, html, csp, headers = {}) {
    send(res, status, html, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': csp,
      ...headers,
    });
  }

  function sendRedirect(res, location, status = 302) {
    res.writeHead(status, {
      Location: location,
      'Cache-Control': 'no-store',
      'Content-Length': 0,
    });
    res.end();
  }

  function sendNotFoundPage(res, method) {
    if (method === 'HEAD') {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    sendHtml(res, 404, renderNotFoundPage(), PAGE_CSP);
  }

  function methodNotAllowed(res, allow) {
    send(res, 405, 'Method Not Allowed', {
      'Content-Type': 'text/plain; charset=utf-8',
      Allow: allow,
      'Cache-Control': 'no-store',
    });
  }

  /** Переход по ссылке: браузеру — страница-«бублик», остальным (curl, боты) — сразу 302 */
  function respondTransition(req, res, target) {
    const accept = String(req.headers.accept || '');
    if (!accept.includes('text/html')) {
      res.writeHead(302, {
        Location: target,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Length': 0,
      });
      res.end();
      return;
    }
    sendHtml(
      res,
      200,
      renderRedirectPage({ target, delayMs: config.redirectDelayMs }),
      PAGE_CSP,
    );
  }

  async function handleApi(req, res, pathname, method) {
    const rel = pathname.slice('/admin/api'.length); // '/login', '/links', '/links/abc'...
    const secure = isSecureRequest(req, config.trustProxy);
    const baseCookie = `Path=/admin; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

    if (rel === '/login') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Метод не поддерживается' }, { Allow: 'POST' });
      if (!auth.enabled) {
        return sendJson(res, 503, {
          error: 'Вход отключён: на сервере не задан ADMIN_PASSWORD. Добавьте его в .env и перезапустите сервис.',
        });
      }
      const ip = clientIp(req, config.trustProxy);
      const blockedMs = auth.loginBlockedFor(ip);
      if (blockedMs > 0) {
        const minutes = Math.ceil(blockedMs / 60000);
        return sendJson(
          res,
          429,
          { error: `Слишком много попыток входа. Попробуйте снова через ${minutes} мин.` },
          { 'Retry-After': String(Math.ceil(blockedMs / 1000)) },
        );
      }
      let body;
      try {
        body = await readJson(req);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
      if (!auth.checkPassword(body.password)) {
        auth.recordLoginFailure(ip);
        return sendJson(res, 401, { error: 'Неверный пароль' });
      }
      auth.recordLoginSuccess(ip);
      const maxAge = Math.floor(config.sessionTtlMs / 1000);
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': `${auth.cookieName}=${auth.createToken()}; ${baseCookie}; Max-Age=${maxAge}` },
      );
    }

    if (rel === '/logout') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Метод не поддерживается' }, { Allow: 'POST' });
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': `${auth.cookieName}=; ${baseCookie}; Max-Age=0` },
      );
    }

    // Всё остальное — только с валидной сессией
    if (!isAuthed(req)) return sendJson(res, 401, { error: 'Требуется вход в админку' });

    if (rel === '/links') {
      if (method === 'GET') {
        const links = store.listLinks();
        const root = store.getRoot();
        const totalClicks = Math.min(
          MAX_CLICKS_RESPONSE,
          root.clicks + links.reduce((sum, link) => sum + link.clicks, 0),
        );
        return sendJson(res, 200, {
          links,
          root,
          totalClicks,
          defaultTarget,
          publicOrigin: config.publicOrigin,
        });
      }

      if (method === 'POST') {
        let body;
        try {
          body = await readJson(req);
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: err.message });
        }
        const rawCode = typeof body.code === 'string' ? body.code : '';
        const rawTarget = typeof body.target === 'string' ? body.target : '';

        const parsedTarget = normalizeTarget(rawTarget, defaultTarget);
        if (!parsedTarget.ok) return sendJson(res, 400, { error: parsedTarget.error });

        if (rawCode.trim() === '') {
          // Автогенерация кода
          for (let attempt = 0; attempt < 12; attempt += 1) {
            const created = store.createLink(generateCode(), parsedTarget.target);
            if (created.ok) return sendJson(res, 201, { link: created.link });
          }
          return sendJson(res, 500, { error: 'Не удалось сгенерировать уникальный код, попробуйте ещё раз' });
        }

        const slug = validateSlug(rawCode);
        if (!slug.ok) return sendJson(res, 400, { error: slug.error });

        const created = store.createLink(slug.code, parsedTarget.target);
        if (!created.ok) return sendJson(res, 409, { error: `Код «${slug.code}» уже занят` });
        return sendJson(res, 201, { link: created.link });
      }

      return sendJson(res, 405, { error: 'Метод не поддерживается' }, { Allow: 'GET, POST' });
    }

    if (rel.startsWith('/links/')) {
      let code;
      try {
        code = normalizeCode(decodeURIComponent(rel.slice('/links/'.length)));
      } catch {
        return sendJson(res, 400, { error: 'Некорректный код ссылки' });
      }
      if (method !== 'DELETE') {
        return sendJson(res, 405, { error: 'Метод не поддерживается' }, { Allow: 'DELETE' });
      }
      if (!store.deleteLink(code)) return sendJson(res, 404, { error: 'Ссылка не найдена' });
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'Не найдено' });
  }

  async function handler(req, res) {
    const method = req.method || 'GET';
    let url;
    try {
      url = new URL(req.url || '/', 'http://internal');
    } catch {
      return send(res, 400, 'Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    let pathname = url.pathname || '/';
    if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '') || '/';

    // --- служебные ---
    if (pathname === '/health') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/favicon.svg' || pathname === '/favicon.ico') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      const asset = assets.get('favicon.svg');
      if (pathname === '/favicon.ico' || !asset) {
        res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
        return res.end();
      }
      return send(res, 200, asset.body, {
        'Content-Type': asset.type,
        'Cache-Control': 'public, max-age=86400',
      });
    }

    if (pathname === '/robots.txt') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      return send(res, 200, 'User-agent: *\nDisallow: /admin\n', {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      });
    }

    // --- админка ---
    if (pathname === '/admin/login') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      if (isAuthed(req)) return sendRedirect(res, '/admin');
      return sendHtml(res, 200, renderLoginPage({ enabled: auth.enabled }), LOGIN_CSP);
    }

    if (pathname === '/admin') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      if (!isAuthed(req)) return sendRedirect(res, '/admin/login');
      return sendHtml(
        res,
        200,
        renderAdminPage({ publicOrigin: config.publicOrigin }),
        ADMIN_CSP,
      );
    }

    if (pathname.startsWith('/admin/assets/')) {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
      const name = pathname.slice('/admin/assets/'.length);
      const asset = assets.get(name);
      if (!asset) return sendNotFoundPage(res, method);
      return send(res, 200, asset.body, {
        'Content-Type': asset.type,
        'Cache-Control': 'public, max-age=300',
      });
    }

    if (pathname === '/admin/api' || pathname.startsWith('/admin/api/')) {
      return handleApi(req, res, pathname, method);
    }

    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      return sendNotFoundPage(res, method);
    }

    // --- переходы ---
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');

    const now = Date.now();
    const countIt = method === 'GET' && !isPrefetch(req);

    // Главная: all.layero.app/
    if (pathname === '/') {
      if (countIt) store.hitRoot(now);
      return respondTransition(req, res, defaultTarget);
    }

    const rawCode = pathname.slice(1);
    if (rawCode.includes('/')) return sendNotFoundPage(res, method);

    let code;
    try {
      code = normalizeCode(decodeURIComponent(rawCode));
    } catch {
      return sendNotFoundPage(res, method);
    }
    if (!CODE_RE.test(code)) return sendNotFoundPage(res, method);

    let target = null;
    if (countIt) {
      target = store.hitLink(code, now);
    } else {
      target = store.findLink(code)?.target ?? null;
    }
    if (!target) return sendNotFoundPage(res, method);

    return respondTransition(req, res, target);
  }

  return function app(req, res) {
    Promise.resolve(handler(req, res)).catch((err) => {
      console.error('[error]', err);
      if (!res.headersSent) {
        send(res, 500, 'Internal Server Error', {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
      } else {
        res.destroy();
      }
    });
  };
}

export { getCookie };
