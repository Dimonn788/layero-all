import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

export const CODE_RE = /^[a-z0-9_-]{2,32}$/;

// Слова, которые нельзя занимать под короткие ссылки
export const RESERVED_CODES = new Set([
  'admin',
  'api',
  'assets',
  'health',
  'favicon.ico',
  'favicon.svg',
  'robots.txt',
]);

const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // без 0/1/o/l/i — чтобы не путать
const CODE_LENGTH = 7;

export function normalizeCode(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '');
}

export function validateSlug(raw) {
  const code = normalizeCode(raw);
  if (!code) return { ok: false, error: 'Укажите код ссылки' };
  if (!CODE_RE.test(code)) {
    return { ok: false, error: 'Код: от 2 до 32 символов — латиница, цифры, «-» и «_»' };
  }
  if (RESERVED_CODES.has(code)) return { ok: false, error: 'Этот код зарезервирован системой' };
  return { ok: true, code };
}

export function normalizeTarget(raw, defaultTarget) {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: true, target: defaultTarget };
  let url;
  try {
    url = new URL(value.includes('://') ? value : `https://${value}`);
  } catch {
    return { ok: false, error: 'Некорректный адрес' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: 'Адрес должен начинаться с http:// или https://' };
  }
  if (value.length > 2000) return { ok: false, error: 'Слишком длинный адрес' };
  return { ok: true, target: url.toString() };
}

export function generateCode(length = CODE_LENGTH) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

function rowToLink(row) {
  return {
    code: row.code,
    target: row.target,
    clicks: row.clicks,
    createdAt: row.created_at,
    lastClickAt: row.last_click_at ?? null,
  };
}

export function openStore(dbFile) {
  if (dbFile !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });
  }
  const db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS links (
      code          TEXT PRIMARY KEY,
      target        TEXT NOT NULL,
      clicks        INTEGER NOT NULL DEFAULT 0,
      created_at    INTEGER NOT NULL,
      last_click_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS counters (
      name          TEXT PRIMARY KEY,
      clicks        INTEGER NOT NULL DEFAULT 0,
      last_click_at INTEGER
    );
    INSERT OR IGNORE INTO counters (name, clicks) VALUES ('root', 0);
  `);

  const stmts = {
    list: db.prepare(
      'SELECT code, target, clicks, created_at, last_click_at FROM links ORDER BY created_at DESC, code ASC',
    ),
    find: db.prepare('SELECT code, target, clicks, created_at, last_click_at FROM links WHERE code = ?'),
    insert: db.prepare('INSERT INTO links (code, target, created_at) VALUES (?, ?, ?)'),
    remove: db.prepare('DELETE FROM links WHERE code = ?'),
    hit: db.prepare(
      'UPDATE links SET clicks = clicks + 1, last_click_at = ? WHERE code = ? RETURNING target',
    ),
    hitRoot: db.prepare(
      "UPDATE counters SET clicks = clicks + 1, last_click_at = ? WHERE name = 'root'",
    ),
    root: db.prepare("SELECT clicks, last_click_at FROM counters WHERE name = 'root'"),
  };

  return {
    listLinks() {
      return stmts.list.all().map(rowToLink);
    },
    findLink(code) {
      const row = stmts.find.get(code);
      return row ? rowToLink(row) : null;
    },
    /** @returns {{ok: true, link: object} | {ok: false, conflict: true}} */
    createLink(code, target) {
      try {
        stmts.insert.run(code, target, Date.now());
        return { ok: true, link: this.findLink(code) };
      } catch (err) {
        if (err && typeof err.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT')) {
          return { ok: false, conflict: true };
        }
        throw err;
      }
    },
    deleteLink(code) {
      return stmts.remove.run(code).changes > 0;
    },
    /** Атомарно увеличивает счётчик и возвращает target, либо null если ссылки нет */
    hitLink(code, now = Date.now()) {
      const row = stmts.hit.get(now, code);
      return row ? row.target : null;
    },
    hitRoot(now = Date.now()) {
      stmts.hitRoot.run(now);
    },
    getRoot() {
      const row = stmts.root.get();
      return { clicks: row?.clicks ?? 0, lastClickAt: row?.last_click_at ?? null };
    },
    close() {
      db.close();
    },
  };
}
