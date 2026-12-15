# Telegram relay

The production server in Moscow cannot reach `api.telegram.org` reliably
(IPv4 connections time out, 2026-12-15). The bot can send its Bot API calls
through a small relay outside Russia instead.

`worker.js` is a Cloudflare Worker. It forwards only
`POST /bot<BOT_ID>:<token>/<method>` carrying the right `x-relay-secret`
header to `https://api.telegram.org`; anything else gets 404. It stores and
logs nothing. Only the notification text and the chat id pass through it,
never message bodies, grades or names (see STAGE-13-TELEGRAM-NOTIFICATIONS.md).

Worker settings: `RELAY_SECRET` (secret) and `BOT_ID` (the digits before `:`
in the token). Server `.env`:

```sh
TELEGRAM_API_BASE=https://<worker>.<account>.workers.dev
TELEGRAM_RELAY_SECRET=<same value as RELAY_SECRET>
```

Check reachability from the server first:
`curl -4 -sS -m 15 -o /dev/null -w "%{http_code} %{time_total}\n" https://<worker>.<account>.workers.dev/`
must print `404` quickly. If it times out, Cloudflare is blocked too and the
relay has to run on a small VPS abroad (nginx `proxy_pass https://api.telegram.org;`
with the same secret header check).

After a restart the journal shows
`Telegram notifications worker started { via: 'relay' }`.
