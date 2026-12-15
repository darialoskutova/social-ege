"use strict";

// Background Telegram worker, started by server.js only when the bot is
// configured. It uses long polling (getUpdates), so no public webhook URL and
// no Nginx change are needed. Run exactly one backend process with it.

const { enqueueDeadlineReminders } = require("./outbox");
const { createTelegramApi } = require("./telegram-api");
const { consumeLinkToken, unlinkChat } = require("./telegram-links");

const MAX_ATTEMPTS = 8;
const SEND_BATCH = 20;
const SEND_INTERVAL_MS = 5_000;
const DEADLINE_INTERVAL_MS = 5 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const OUTBOX_RETENTION_DAYS = 30;
const POLL_TIMEOUT_SECONDS = 25;

const TEXT = Object.freeze({
  linked: "Готово! Уведомления подключены: сюда будут приходить новости о проверке работ, сообщениях и дедлайнах. Отключить — командой /stop или в личном кабинете.",
  invalidLink: "Ссылка устарела или уже использована. Откройте личный кабинет и нажмите «Подключить Telegram» ещё раз.",
  howTo: "Чтобы получать уведомления, откройте личный кабинет и нажмите «Подключить Telegram».",
  stopped: "Уведомления отключены. Подключить снова можно в личном кабинете.",
  notLinked: "Этот чат не подключён к аккаунту.",
});

// Exponential backoff: 30 s, 1, 2, 4 ... minutes, capped at one hour.
function backoffSeconds(attempts) {
  return Math.min(3600, 30 * 2 ** Math.max(0, attempts - 1));
}

async function handleUpdate(pool, call, update) {
  const message = update?.message;
  if (!message || message.chat?.type !== "private" || typeof message.text !== "string") return;
  const chatId = message.chat.id;
  const [command, argument = ""] = message.text.trim().split(/\s+/, 2);
  const name = command.split("@")[0].toLowerCase();
  let reply;
  if (name === "/start" && argument) {
    reply = (await consumeLinkToken(pool, argument, chatId)) ? TEXT.linked : TEXT.invalidLink;
  } else if (name === "/stop") {
    reply = (await unlinkChat(pool, chatId)) ? TEXT.stopped : TEXT.notLinked;
  } else {
    reply = TEXT.howTo;
  }
  await call("sendMessage", { chat_id: chatId, text: reply });
}

// Claims due notifications by pushing next_attempt_at forward, then sends
// them outside any transaction so no row lock is held during HTTP calls.
async function deliverDue(pool, call) {
  const { rows } = await pool.query(
    `UPDATE notification_outbox o
        SET attempts = o.attempts + 1,
            next_attempt_at = NOW() + INTERVAL '2 minutes'
      WHERE o.id IN (
        SELECT id FROM notification_outbox
         WHERE sent_at IS NULL AND cancelled_at IS NULL AND next_attempt_at <= NOW()
         ORDER BY next_attempt_at, id
         LIMIT $1
         FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.recipient_user_id, o.body, o.attempts,
                (SELECT chat_id FROM telegram_links t WHERE t.user_id = o.recipient_user_id) AS chat_id`,
    [SEND_BATCH],
  );
  for (const row of rows) {
    if (!row.chat_id) {
      await finish(pool, row.id, "cancelled", "not_linked");
      continue;
    }
    try {
      await call("sendMessage", {
        chat_id: row.chat_id,
        text: row.body,
        link_preview_options: { is_disabled: true },
      });
      await finish(pool, row.id, "sent");
    } catch (error) {
      if (error.chatGone) {
        await unlinkChat(pool, row.chat_id);
        await finish(pool, row.id, "cancelled", "chat_gone");
      } else if (row.attempts >= MAX_ATTEMPTS) {
        await finish(pool, row.id, "cancelled", "max_attempts");
      } else {
        const delay = Math.max(error.retryAfter || 0, backoffSeconds(row.attempts));
        await pool.query(
          `UPDATE notification_outbox
              SET next_attempt_at = NOW() + make_interval(secs => $2::INT), last_error = $3
            WHERE id = $1`,
          [row.id, delay, String(error.errorCode || error.message).slice(0, 80)],
        );
      }
    }
  }
  return rows.length;
}

async function finish(pool, id, outcome, reason = null) {
  const column = outcome === "sent" ? "sent_at" : "cancelled_at";
  await pool.query(
    `UPDATE notification_outbox SET ${column} = NOW(), last_error = $2 WHERE id = $1`,
    [id, reason],
  );
}

// Delivered or cancelled notifications are kept 30 days (privacy.html, p. 7).
// A deadline reminder is queued at most 24 h before its deadline, so after 30
// days the deadline has passed and the marker cannot cause a second reminder.
// Used or expired link tokens go after a day.
async function cleanup(pool) {
  await pool.query(
    `DELETE FROM notification_outbox
      WHERE COALESCE(sent_at, cancelled_at) < NOW() - make_interval(days => $1::INT)`,
    [OUTBOX_RETENTION_DAYS],
  );
  await pool.query(
    `DELETE FROM telegram_link_tokens
      WHERE expires_at < NOW() - INTERVAL '1 day' OR used_at < NOW() - INTERVAL '1 day'`,
  );
}

function logError(scope, error) {
  // message is safe to log: TelegramError never contains the URL or token.
  console.error(`Telegram ${scope} failed`, {
    name: error?.name,
    code: error?.code || error?.errorCode,
    message: error?.name === "TelegramError" ? String(error.message).slice(0, 120) : undefined,
  });
}

function startTelegramWorker(pool, telegramConfig, { fetchImpl } = {}) {
  const call = createTelegramApi(telegramConfig.token, fetchImpl, {
    apiBase: telegramConfig.apiBase,
    relaySecret: telegramConfig.relaySecret,
  });
  let stopped = false;
  let offset = 0;
  const timers = [];
  const abort = new AbortController();

  async function pollLoop() {
    while (!stopped) {
      try {
        const updates = await call(
          "getUpdates",
          { offset, timeout: POLL_TIMEOUT_SECONDS, allowed_updates: ["message"] },
          { timeoutMs: (POLL_TIMEOUT_SECONDS + 10) * 1000, signal: abort.signal },
        );
        for (const update of updates) {
          offset = Math.max(offset, update.update_id + 1);
          try {
            await handleUpdate(pool, call, update);
          } catch (error) {
            logError("update", error);
          }
        }
      } catch (error) {
        if (stopped) break;
        logError("polling", error);
        await new Promise((resolve) => setTimeout(resolve, 10_000).unref());
      }
    }
  }

  function every(intervalMs, task, scope) {
    let running = false;
    const timer = setInterval(async () => {
      if (running || stopped) return;
      running = true;
      try {
        await task();
      } catch (error) {
        logError(scope, error);
      } finally {
        running = false;
      }
    }, intervalMs);
    timer.unref();
    timers.push(timer);
  }

  every(SEND_INTERVAL_MS, () => deliverDue(pool, call), "delivery");
  every(DEADLINE_INTERVAL_MS, () => enqueueDeadlineReminders(pool), "deadline reminders");
  every(CLEANUP_INTERVAL_MS, () => cleanup(pool), "cleanup");
  pollLoop();
  console.log("Telegram notifications worker started", {
    via: telegramConfig.apiBase && telegramConfig.apiBase !== "https://api.telegram.org" ? "relay" : "direct",
  });

  return {
    stop() {
      stopped = true;
      abort.abort();
      for (const timer of timers) clearInterval(timer);
    },
  };
}

module.exports = { backoffSeconds, cleanup, deliverDue, handleUpdate, startTelegramWorker, TEXT };
