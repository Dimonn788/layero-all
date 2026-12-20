# all.layero.app — редиректор со счётчиком переходов

Лёгкий сервис для поддомена `all.layero.app`:

- `all.layero.app/` — тёмная страница-«бублик», через ~0.45 с переводит на `https://musksapps.layero.app/` и считает переход;
- `all.layero.app/<код>` — короткая ссылка (например, `all.layero.app/promo2026`): считает переход и уводит на целевой адрес (по умолчанию — `https://musksapps.layero.app/`);
- `all.layero.app/admin` — админка с паролем: создание ссылок (вручную или случайный код из 7 символов) и таблица со счётчиком переходов.

Стек: Node.js 20.12+ (без фреймворков, только `node:http`), SQLite (`better-sqlite3`, WAL), один процесс, ноль внешних запросов на странице перехода.

## Как это работает

1. Браузер запрашивает `/<код>` → сервер **атомарно** (`UPDATE ... RETURNING`) увеличивает счётчик и отдаёт крошечную (≈2.5 КБ) автономную HTML-страницу с «бубликом»: стили и скрипт встроены, внешних файлов нет.
2. Через 450 мс страница делает `location.replace(target)`. Если JS выключен — сработает `<noscript>` meta-refresh, плюс есть ссылка «Перейти вручную».
3. Если клиент не браузер (curl, бот, проверка ссылок — `Accept` без `text/html`), сервер сразу отвечает `302 Location: <target>`, всё так же посчитав переход.
4. `HEAD`-запросы и предзагрузка (`Sec-Purpose: prefetch`) не считаются, чтобы не накручивать статистику.
5. Неизвестный код → тёмная страница 404.

Почему быстро: один лёгкий процесс, никаких внешних зависимостей на странице перехода, счётчик — один индексный `UPDATE` в SQLite (тысячи операций в секунду на обычном VPS), ответы без лишних заголовков и без кэширования.

## Структура

```
src/
  server.js   — запуск HTTP-сервера, graceful shutdown
  app.js      — роутинг, админ-API, безопасность (CSP, cookie, лимиты)
  db.js       — SQLite-хранилище, валидация кодов и адресов
  auth.js     — подписанные cookie-сессии, защита от перебора пароля
  pages.js    — HTML: «бублик», 404, вход, админка
  config.js   — конфиг из переменных окружения
  env.js      — загрузка .env
public/       — favicon + css/js админки (отдаются с /admin/assets/*)
test/         — автотесты (node:test, без браузера)
deploy/       — systemd-юнит и конфиг nginx
Dockerfile, docker-compose.yml
```

## Локальный запуск

Нужен Node.js 20.12+ (проверено на 22).

```bash
npm install
cp .env.example .env      # Windows: Copy-Item .env.example .env
# откройте .env и задайте ADMIN_PASSWORD
npm start
```

- Главная: http://localhost:3000/
- Админка: http://localhost:3000/admin
- Проверка: http://localhost:3000/health

В репозитории уже лежит готовый `.env` с локальным паролем (он в `.gitignore`) — для продакшена обязательно поменяйте `ADMIN_PASSWORD` и `SESSION_SECRET`.

## Переменные окружения

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `PORT` | `3000` | Порт HTTP-сервера |
| `HOST` | `0.0.0.0` | Интерфейс прослушивания (за nginx — `127.0.0.1`) |
| `ADMIN_PASSWORD` | — | Пароль входа в `/admin`. **Обязателен**, без него вход отключён |
| `SESSION_SECRET` | выводится из пароля | Ключ подписи cookie сессии (рекомендуется 32+ случайных символа) |
| `DEFAULT_TARGET` | `https://musksapps.layero.app/` | Куда ведут главная и новые ссылки без своего адреса |
| `PUBLIC_ORIGIN` | `https://all.layero.app` | Публичный адрес для ссылок в админке |
| `DB_FILE` | `./data/layero.db` | Файл базы SQLite |
| `TRUST_PROXY` | `true` | Доверять `X-Forwarded-For` / `X-Forwarded-Proto` (нужно за nginx) |

## Деплой на VPS (Ubuntu/Debian + nginx + systemd)

Понадобится VPS с Linux и правами sudo. Serverless-хостинги (Vercel/Netlify/Cloudflare Workers) не подойдут без переписывания хранилища.

### 1. DNS

Добавьте A-запись (и AAAA, если есть IPv6) для `all.layero.app`, указывающую на IP сервера. Проверьте: `dig +short all.layero.app`.

### 2. Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs nginx
```

### 3. Приложение

Скопируйте папку проекта на сервер (например, `scp -r ./layero-all user@server:/tmp/`), затем на сервере:

```bash
sudo useradd --system --home /opt/layero-all --shell /usr/sbin/nologin layero
sudo mkdir -p /opt/layero-all
sudo cp -r /tmp/layero-all/. /opt/layero-all/
cd /opt/layero-all
sudo npm ci --omit=dev --no-audit --no-fund

sudo cp .env.example .env
sudo nano .env          # задайте PORT=3000, HOST=127.0.0.1, ADMIN_PASSWORD, SESSION_SECRET
sudo mkdir -p data
sudo chown -R layero:layero /opt/layero-all

sudo cp deploy/layero-all.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now layero-all
curl http://127.0.0.1:3000/health   # {"ok":true}
```

Логи: `journalctl -u layero-all -f`.

### 4. HTTPS и nginx

```bash
sudo certbot certonly --standalone -d all.layero.app   # пакет certbot: sudo apt install -y certbot

sudo cp /opt/layero-all/deploy/nginx-all.layero.app.conf /etc/nginx/sites-available/all.layero.app
sudo ln -sf /etc/nginx/sites-available/all.layero.app /etc/nginx/sites-enabled/all.layero.app
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

Certbot сам продлевает сертификат по таймеру. Готово: `https://all.layero.app/admin`.

### Обновление кода

```bash
# на сервере, из папки с новой версией
sudo cp -r src public package.json package-lock.json /opt/layero-all/
cd /opt/layero-all && sudo npm ci --omit=dev --no-audit --no-fund
sudo systemctl restart layero-all
```

## Деплой через Docker Compose

```bash
cp .env.example .env    # задайте ADMIN_PASSWORD, SESSION_SECRET
docker compose up -d --build
curl http://127.0.0.1:3000/health
```

Контейнер слушает `127.0.0.1:3000`, база лежит в именованном томе `layero-data`. nginx и сертификат — так же, как в шаге 4 выше.

## Админка

`https://all.layero.app/admin` → вход по `ADMIN_PASSWORD`.

- **Новая ссылка**: код можно ввести вручную (`promo2026`, `tg-1`, допускаются латиница в нижнем регистре, цифры, `-`, `_`, длина 2–32) или нажать «Случайный» / оставить поле пустым — сгенерируется 7 символов. Поле «Куда ведёт» можно не трогать — будет `DEFAULT_TARGET`. Разрешены только `http://` и `https://`.
- **Таблица**: строка «главная» (`/`) + все ссылки: адрес, цель, число переходов, дата создания. Кнопки: скопировать, открыть, удалить. Таблица сама обновляется раз в 10 секунд.
- Занятые и зарезервированные коды (`admin`, `api`, `health`, `favicon.*`, `robots.txt` и т.п.) создать нельзя.

Cookies сессии: `HttpOnly`, `SameSite=Lax`, `Secure` при HTTPS, срок 7 дней. После 8 неудачных попыток входа с одного IP вход блокируется на 15 минут.

### API админки (для скриптов)

```bash
# вход (сохраняет cookie в cookies.txt)
curl -s -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"password":"ВАШ_ПАРОЛЬ"}' https://all.layero.app/admin/api/login

# список ссылок + статистика
curl -s -b cookies.txt https://all.layero.app/admin/api/links

# создать ссылку (code можно не указывать или оставить пустым — сгенерируется)
curl -s -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"code":"promo2026","target":""}' https://all.layero.app/admin/api/links

# удалить ссылку
curl -s -b cookies.txt -X DELETE https://all.layero.app/admin/api/links/promo2026

# выход
curl -s -b cookies.txt -X POST https://all.layero.app/admin/api/logout
```

## Резервные копии

Вся статистика — в `data/layero.db` (+ `-wal`/`-shm`). Надёжный способ скопировать на ходу:

```bash
sqlite3 /opt/layero-all/data/layero.db ".backup '/root/layero-backup-$(date +%F).db'"
```

## Тесты

```bash
npm test
```

Покрыты: страница перехода и подсчёт, 302 для не-браузеров, игнор prefetch/HEAD, авторизация и подделка cookie, создание/удаление/валидация ссылок, 404, троттлинг входа, подпись и срок жизни токена.
