# Бот уведомлений KHAS BOOK

Покупатель нажимает на сайте «Сообщить о поступлении» → открывается бот → подписка.
Владелец ставит книге остаток в админке → сайт пересобирается → бот в течение 10 минут
замечает, что книга в наличии, и присылает каждому подписчику сообщение с ценой и кнопкой «Заказать».

Работает на Cloudflare Workers: бесплатно, сервер не нужен, обслуживать нечего.

## Запуск (один раз, ~15 минут)

1. **Создать бота.** В Telegram написать [@BotFather](https://t.me/BotFather) → `/newbot` → имя `KHAS BOOK`,
   username, например, `khasbook_bot`. Сохранить токен. Username вписать в админке сайта
   (Настройки → Telegram-бот) — поле `telegramBot` в `content/settings.json`.
2. **Аккаунт Cloudflare** — бесплатный, на dash.cloudflare.com.
3. В папке `bot`:
   ```
   npx wrangler login
   npx wrangler kv namespace create SUBS
   ```
   Полученный `id` вставить в `wrangler.toml` вместо `PASTE_KV_NAMESPACE_ID_HERE`.
   Там же проверить `SITE_URL` — адрес сайта без `/` в конце.
4. Секреты (вводятся в консоли, в репозиторий не попадают):
   ```
   npx wrangler secret put BOT_TOKEN        # токен от BotFather
   npx wrangler secret put WEBHOOK_SECRET   # длинная случайная строка: буквы, цифры, _ и -
   npx wrangler secret put OWNER_CHAT_ID    # ваш chat id: напишите @userinfobot, он пришлёт число
   ```
   Случайную строку можно получить так: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
5. Выложить: `npx wrangler deploy`. Wrangler покажет адрес, например `https://khasbook-bot.<ваше-имя>.workers.dev`.
6. Один раз открыть в браузере `https://khasbook-bot.<ваше-имя>.workers.dev/setup?key=<WEBHOOK_SECRET>`.
   Ответ `{"webhook":true,...}` — бот подключён.

## Для владельца

В боте (только с аккаунта из `OWNER_CHAT_ID`):
- `/stats` — какие книги ждут и сколько человек;
- `/check` — проверить остатки прямо сейчас, не дожидаясь 10 минут;
- `/demo` — прислать себе пример уведомления, чтобы показать, как оно выглядит.

Бот сам пишет владельцу, когда кто-то подписался на книгу и когда уведомления разосланы.

## Безопасность

- Токен и секрет — только в секретах Cloudflare, не в коде и не в репозитории.
- Запросы без секретного заголовка Telegram отклоняются (401), `/setup` и `/check` без ключа отвечают 404.
- Бот не спрашивает имя и телефон, хранит только chat id и список книг. Группы игнорирует.
- Не больше 30 подписок на человека, названия книг экранируются, `stock.json` проверяется по формату.
- Если токен утёк: в @BotFather → `/revoke`, затем снова `npx wrangler secret put BOT_TOKEN` и шаг 6.

Тесты (без интернета): `npm run test:bot` в корне проекта.
