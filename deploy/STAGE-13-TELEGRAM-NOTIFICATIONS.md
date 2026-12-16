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
| At 18:00 (MSK) on the evening before a study-plan deadline, if nothing is submitted; a missed slot is sent the next day between 09:00 and 21:59 | that student |

Texts contain only the event type and a topic or mock title, never message
bodies, teacher comments, grades or student names. Several quick events about
the same work produce one notification. `/stop` in the bot, or "Отключить" in
the cabinet, removes the link and cancels queued notifications. If a user
blocks the bot, the link is removed automatically.

## Release contents

- migration `020_telegram_notifications.sql` (additive): `telegram_links`,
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

Production runs 6c775ab (student cabinet polish, migrations 001–019). This
release is built on top of it. The bundle is generated from git, outside the
repository, next to the earlier bundles:

```sh
python3 -I deploy/stage-13/build-bundle.py ../deploy-stage-13-telegram-<sha> \
  ../deploy-student-cabinet-6c775ab/deploy-from-mac.sh
```

The launcher takes only the server address from the previous launcher, so it
stays out of git. On the Mac, in Terminal: `bash deploy-from-mac.sh`.

The server script (`deploy/stage-13/apply-release.template.sh`):

1. read-only preflight: services, health, the 6c775ab marker, SHA-256 of every
   file it replaces, absence of every file it adds, migrations 001–019;
2. backup: files, configuration, a verified `pg_dump`, private storage;
3. stops the backend, installs 25 files (12 backend, 13 frontend), runs
   `scripts/migrate.js` as `daria` (adds only migration 020) and checks that
   learner tables are byte-for-byte unchanged;
4. starts, checks health, anonymous 401s (including
   `/api/notifications/telegram`), served file hashes and the journal;
5. on failure puts the previous files back and restarts. Migration 020 is
   additive and stays.

`.env`, `privacy.html`, `offer.html`, Nginx and systemd are never touched; no
`npm ci` is needed (no dependency changes). Telegram stays off after the
deploy until the owner adds to `/opt/social-ege/backend/.env` (mode `0600`):

```sh
TELEGRAM_BOT_TOKEN=<token from BotFather>
TELEGRAM_BOT_USERNAME=daria_ege_bot
```

and restarts `social-ege.service`; the journal must show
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
