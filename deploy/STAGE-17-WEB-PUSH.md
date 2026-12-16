# Stage 17 — browser notifications (Web Push)

Telegram cannot be reached from the Moscow server, so notifications now go
through the browser: no app, no Telegram, no relay.

## What students and the teacher see

- Cabinet (and teacher panel → Settings): block «Уведомления на телефоне и
  компьютере» with one button, «Включить уведомления». The browser asks for
  permission; after «Разрешить» a test notification arrives at once.
- Android, Windows, macOS (Chrome, Yandex Browser, Edge, Firefox, Safari):
  works straight away.
- iPhone / iPad (iOS 16.4+): only from the home-screen app. The block shows the
  four steps (Safari → Share → «На экран „Домой“» → open from the icon).
- The site can be installed as an app (manifest + icons); the teacher panel
  installs as its own app «Панель преподавателя».

## What is sent

The same outbox events as before: review results, teacher/student messages,
new submissions for the teacher, and deadline reminders at 18:00 MSK on the
evening before (catch-up 09:00–21:59, never at night, skipped when the work is
already submitted). Text has no names, grades or message bodies. Payloads are
end-to-end encrypted (RFC 8291); Google/Apple/Mozilla only relay ciphertext.

## Server side

- Migration `021_web_push.sql`: `web_push_keys` (one VAPID key pair, created on
  first use) and `push_subscriptions` (endpoint + keys per browser, max 10 per
  user, removed automatically when the push service answers 404/410).
- Subscriptions are accepted only for known push services (FCM, Apple, Mozilla,
  Windows, Yandex), so the server never posts to arbitrary hosts.
- `WEB_PUSH_ENABLED=false` in `.env` switches browser push off.
- `TELEGRAM_ENABLED=false` switches the bot off while keeping its token.
- `sw.js` caches nothing: it only shows notifications and opens the page.

## Checks after deploy

```bash
journalctl -u social-ege.service --since "10 min ago" --no-pager | grep -E "Notification delivery started|Telegram"
sudo -u postgres psql -d social_ege -c "SELECT user_id, created_at, last_success_at FROM push_subscriptions ORDER BY id;"
```

## Stage 18 — only the essentials

At the owner's request only three things notify a student:

Reminders go out at **18:00 MSK** on the evening before.

1. the evening before a **test** deadline (первая часть);
2. the evening before a **second part** deadline (вторая часть);
3. the teacher's review of a second part (принята / нужно доработать).

A test and a second part due the same day give **one** reminder that names
both. Messages, new submissions, mock deadlines and mock reviews notify nobody,
and the teacher panel has no notification block. `POST /api/notifications/push/test`
logs `Push test { devices, delivered, results: [{ host, status }] }`.
