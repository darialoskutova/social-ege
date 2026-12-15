# Stage 13: Telegram notifications

This is a deployment note only. Stage 13 is not deployed automatically.

## What it does

Students and the teacher link their own Telegram chat from the cabinet
(dashboard block) or the teacher panel (Настройки). After linking:

| Event | Who is notified |
|---|---|
| Student uploads homework or a thematic mock | teacher |
| Student writes in a work conversation | teacher |
| Teacher writes in a work conversation | that student |
| Teacher sets "accepted" / "needs revision" or adds a review comment | that student |
| A study-plan deadline is less than 24 h away and nothing is submitted | that student |

Texts contain only the event type and a topic or mock title, never message
bodies, teacher comments, grades or student names. Several quick events about
the same work produce one notification. `/stop` in the bot, or "Отключить" in
the cabinet, removes the link and cancels queued notifications. If a user
blocks the bot, the link is removed automatically.

## Release contents

- migration `015_telegram_notifications.sql` (additive): `telegram_links`,
  `telegram_link_tokens`, `notification_outbox`;
- `backend/notifications/*`, route `/api/notifications/telegram`;
- frontend `telegram-connect.js` plus the block in `index.html` and
  `admin/index.html`.

The bot uses long polling (`getUpdates`) from the existing backend process.
No Nginx rule, webhook URL, systemd permission or storage directory is added.
Outbound HTTPS to `api.telegram.org` must be reachable from the server.

## Owner steps

The production bot is @daria_ege_bot (created 2026-12-15).

1. In Telegram open @BotFather, send `/newbot`, choose a name and a username
   ending in `bot`. Keep the token secret; never send it in chat or commit it.
2. Optional, in @BotFather: `/setdescription`, `/setuserpic`,
   `/setcommands` with `stop - отключить уведомления`.
3. `privacy.html` already describes the feature (p. 2, 3, 5, 7: stored chat id,
   voluntary use, what Telegram receives, retention). Agree the wording, the
   edition date and any cross-border transfer notice with the lawyer before
   enabling for real students. Linking is voluntary; the cabinet works without it.

## Deployment

1. back up PostgreSQL and the current frontend/backend;
2. install the reviewed files without overwriting `.env`, `privacy.html` or
   `offer.html`;
3. `npm ci` in the backend directory, then `npm run migrate` and
   `npm run schema:status`;
4. add to `/opt/social-ege/backend/.env` (mode `0600`):

   ```sh
   TELEGRAM_BOT_TOKEN=<token from BotFather>
   TELEGRAM_BOT_USERNAME=daria_ege_bot
   ```

   `PUBLIC_ORIGIN` must be set so notifications include a cabinet link;
5. restart `social-ege.service`; the journal must show
   `Telegram notifications worker started`.

Without the two variables the feature is fully off: no queries, no network
calls, and the cabinet block stays hidden. Removing them and restarting is the
rollback; the migration can stay.

Only one backend process may run with a given bot token: a second poller makes
Telegram return 409 Conflict.

## Smoke test (synthetic accounts only)

1. Synthetic student: "Подключить Telegram" → "Открыть Telegram" → Start;
   the bot answers "Готово", the block shows "Подключено".
2. Teacher links her own chat in Настройки.
3. Student uploads homework → teacher gets "Новая работа на проверку".
4. Teacher replies and sets "Нужно доработать" → student gets notifications
   without the reply text.
5. `/stop` in the bot → the cabinet block returns to "Подключить".

Useful checks:

```sql
SELECT kind, attempts, sent_at, cancelled_at, last_error
  FROM notification_outbox ORDER BY id DESC LIMIT 20;
```
