import crypto from 'node:crypto';

const COOKIE_NAME = 'layero_session';

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

/**
 * Сессии админки: подписанный HMAC cookie + защита от перебора пароля по IP.
 */
export function createAuth({ password, secret, ttlMs }) {
  // Если SESSION_SECRET не задан — выводим его из пароля (сессии переживут рестарт)
  const key = secret
    ? crypto.createHash('sha256').update(String(secret)).digest()
    : crypto.createHash('sha256').update(`layero-all-session:${password}`).digest();
  const passwordDigest = sha256(password || '');

  function checkPassword(input) {
    if (!password) return false;
    const candidate = sha256(input ?? '');
    return crypto.timingSafeEqual(candidate, passwordDigest);
  }

  function sign(payload) {
    return crypto.createHmac('sha256', key).update(payload).digest('base64url');
  }

  function createToken(now = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ exp: now + ttlMs })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }

  function verifyToken(token, now = Date.now()) {
    if (typeof token !== 'string') return false;
    const dot = token.indexOf('.');
    if (dot <= 0 || dot === token.length - 1) return false;
    const payload = token.slice(0, dot);
    const signature = Buffer.from(token.slice(dot + 1));
    const expected = Buffer.from(sign(payload));
    if (signature.length !== expected.length || !crypto.timingSafeEqual(signature, expected)) {
      return false;
    }
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return typeof data.exp === 'number' && data.exp > now;
    } catch {
      return false;
    }
  }

  // --- защита от перебора пароля ---
  const MAX_FAILURES = 8;
  const WINDOW_MS = 15 * 60 * 1000;
  const BLOCK_MS = 15 * 60 * 1000;
  const attempts = new Map(); // ip -> { failures, windowStart, blockedUntil }

  function prune(now) {
    if (attempts.size < 500) return;
    for (const [ip, rec] of attempts) {
      if ((!rec.blockedUntil || rec.blockedUntil <= now) && now - rec.windowStart > WINDOW_MS) {
        attempts.delete(ip);
      }
    }
  }

  return {
    cookieName: COOKIE_NAME,
    enabled: Boolean(password),
    checkPassword,
    createToken,
    verifyToken,

    /** Сколько миллисекунд осталось до разблокировки (0 — можно пробовать) */
    loginBlockedFor(ip, now = Date.now()) {
      const rec = attempts.get(ip);
      if (!rec?.blockedUntil) return 0;
      return Math.max(0, rec.blockedUntil - now);
    },

    recordLoginFailure(ip, now = Date.now()) {
      prune(now);
      let rec = attempts.get(ip);
      if (!rec || now - rec.windowStart > WINDOW_MS) {
        rec = { failures: 0, windowStart: now, blockedUntil: 0 };
      }
      rec.failures += 1;
      if (rec.failures >= MAX_FAILURES) {
        rec.blockedUntil = now + BLOCK_MS;
        rec.failures = 0;
        rec.windowStart = now;
      }
      attempts.set(ip, rec);
    },

    recordLoginSuccess(ip) {
      attempts.delete(ip);
    },
  };
}
