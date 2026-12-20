import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function normalizeOrigin(value, fallback) {
  try {
    return new URL(value || fallback).origin;
  } catch {
    return fallback;
  }
}

export const config = {
  rootDir,
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
  dbFile: process.env.DB_FILE || path.join(rootDir, 'data', 'layero.db'),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  sessionSecret: process.env.SESSION_SECRET || '',
  defaultTarget: process.env.DEFAULT_TARGET || 'https://musksapps.layero.app/',
  publicOrigin: normalizeOrigin(process.env.PUBLIC_ORIGIN, 'https://all.layero.app'),
  trustProxy: process.env.TRUST_PROXY !== 'false',
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  publicDir: path.join(rootDir, 'public'),
  // Сколько миллисекунд показывать «бублик», прежде чем перейти на целевой сайт
  redirectDelayMs: 450,
};
