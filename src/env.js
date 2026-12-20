// Загружает .env из текущей рабочей папки (если файл есть).
// Должен импортироваться первым, чтобы process.env был готов до чтения конфига.
import path from 'node:path';

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // .env отсутствует — используем переменные окружения как есть
}
