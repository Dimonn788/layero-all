import './env.js';
import http from 'node:http';
import { config } from './config.js';
import { openStore } from './db.js';
import { createApp } from './app.js';

const store = openStore(config.dbFile);
const app = createApp({ store, config });

const server = http.createServer(app);
// Держим keep-alive чуть дольше, чем nginx по умолчанию (65s)
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 30_000;

server.on('clientError', (err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});

server.listen(config.port, config.host, () => {
  console.log(`[layero-all] слушает http://${config.host}:${config.port}`);
  console.log(`[layero-all] БД: ${config.dbFile}`);
  console.log(`[layero-all] цель по умолчанию: ${config.defaultTarget}`);
  if (!config.adminPassword) {
    console.warn('[layero-all] ВНИМАНИЕ: ADMIN_PASSWORD не задан — вход в /admin отключён.');
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[layero-all] ${signal}: останавливаемся…`);
  const finish = () => {
    try {
      store.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  server.close(finish);
  // не ждём вечно открытые keep-alive соединения
  setTimeout(() => {
    server.closeAllConnections?.();
    setTimeout(finish, 500).unref();
  }, 2000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
