"use strict";

// Delivers the notification outbox through every channel the recipient has:
// browser push subscriptions and, when the bot is configured, Telegram.
// Started by server.js; run exactly one backend process.

const { ENABLED_KINDS, enqueueDeadlineReminders } = require("./outbox");
const { unlinkChat } = require("./telegram-links");

const MAX_ATTEMPTS = 8;
const SEND_BATCH = 20;
const SEND_INTERVAL_MS = 5_000;
const DEADLINE_INTERVAL_MS = 5 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const OUTBOX_RETENTION_DAYS = 30;
const PUSH_TITLE = "ЕГЭ обществознание";
const LINK_MARKER = "\n\nОткрыть: ";

// Exponential backoff: 30 s, 1, 2, 4 ... minutes, capped at one hour.
function backoffSeconds(attempts) {
  return Math.min(3600, 30 * 2 ** Math.max(0, attempts - 1));
}

// Outbox bodies end with "Открыть: <url>" for Telegram. A push notification
// shows the text and opens the page on click instead.
function pushMessage(row) {
  const body = String(row.body);
  const index = body.lastIndexOf(LINK_MARKER);
  let text = body;
  let url = "/";
  if (index >= 0) {
    text = body.slice(0, index);
    try {
      url = new URL(body.slice(index + LINK_MARKER.length).trim()).pathname || "/";
    } catch {
      url = "/";
    }
  }
  return { title: PUSH_TITLE, body: text, url, tag: `outbox-${row.id}` };
}

// "delivered" | "gone" (drop the subscription) | "failed" (do not retry) | "retry"
function classifyPushStatus(status) {
  if (status >= 200 && status < 300) return "delivered";
  if ([400, 403, 404, 410].includes(status)) return "gone";
  if (status === 413) return "failed";
  return "retry";
}

async function sendPush(pool, pushSender, row) {
  const { rows: subscriptions } = await pool.query(
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1 ORDER BY id",
    [row.recipient_user_id],
  );
  const result = { targets: subscriptions.length, delivered: false, retry: false, error: "" };
  for (const subscription of subscriptions) {
    let outcome;
    try {
      outcome = classifyPushStatus(await pushSender(subscription, pushMessage(row), {
        urgency: row.kind === "deadline_reminder" ? "high" : "normal",
      }));
      if (outcome !== "delivered") result.error = `push_${outcome}`;
    } catch (error) {
      outcome = "retry";
      result.error = `push_network:${String(error?.cause?.code || error?.name || "Error").slice(0, 40)}`;
    }
    if (outcome === "delivered") {
      result.delivered = true;
      await pool.query("UPDATE push_subscriptions SET last_success_at = NOW() WHERE id = $1", [subscription.id]);
    } else if (outcome === "gone") {
      await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [subscription.id]);
    } else if (outcome === "retry") {
      result.retry = true;
    }
  }
  return result;
}

async function sendTelegram(pool, telegramCall, row) {
  const result = { targets: row.chat_id ? 1 : 0, delivered: false, retry: false, error: "", retryAfter: 0 };
  if (!row.chat_id) return result;
  try {
    await telegramCall("sendMessage", {
      chat_id: row.chat_id,
      text: row.body,
      link_preview_options: { is_disabled: true },
    });
    result.delivered = true;
  } catch (error) {
    if (error.chatGone) {
      await unlinkChat(pool, row.chat_id);
      result.error = "chat_gone";
    } else {
      result.retry = true;
      result.retryAfter = error.retryAfter || 0;
      result.error = String(error.errorCode || error.message).slice(0, 80);
    }
  }
  return result;
}

// Claims due notifications by pushing next_attempt_at forward, then sends
// them outside any transaction so no row lock is held during HTTP calls.
// `channels` is { telegram, push }; a bare function means Telegram only.
async function deliverDue(pool, channels = {}) {
  const { telegram = null, push = null } = typeof channels === "function" ? { telegram: channels } : channels;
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
      RETURNING o.id, o.recipient_user_id, o.kind, o.body, o.attempts,
                (SELECT chat_id FROM telegram_links t WHERE t.user_id = o.recipient_user_id) AS chat_id`,
    [SEND_BATCH],
  );
  for (const row of rows) {
    // Queued before the owner narrowed the notification list: drop quietly.
    if (row.kind && !ENABLED_KINDS.has(row.kind)) {
      await finish(pool, row.id, "cancelled", "kind_off");
      continue;
    }
    const results = [];
    if (push) results.push(await sendPush(pool, push, row));
    if (telegram) results.push(await sendTelegram(pool, telegram, row));
    const targets = results.reduce((sum, item) => sum + item.targets, 0);
    const lastError = results.map((item) => item.error).filter(Boolean).join(";").slice(0, 80) || null;
    if (results.some((item) => item.delivered)) {
      await finish(pool, row.id, "sent");
    } else if (!targets) {
      await finish(pool, row.id, "cancelled", "not_linked");
    } else if (!results.some((item) => item.retry)) {
      await finish(pool, row.id, "cancelled", lastError || "undeliverable");
    } else if (row.attempts >= MAX_ATTEMPTS) {
      await finish(pool, row.id, "cancelled", "max_attempts");
    } else {
      const retryAfter = Math.max(0, ...results.map((item) => item.retryAfter || 0));
      const delay = Math.max(retryAfter, backoffSeconds(row.attempts));
      await pool.query(
        `UPDATE notification_outbox
            SET next_attempt_at = NOW() + make_interval(secs => $2::INT), last_error = $3
          WHERE id = $1`,
        [row.id, delay, lastError],
      );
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
// Used or expired Telegram link tokens go after a day.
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
  console.error(`Notifications ${scope} failed`, { name: error?.name, code: error?.code || error?.errorCode });
}

function startNotificationWorker(pool, channels) {
  const timers = [];
  let stopped = false;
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
  every(SEND_INTERVAL_MS, () => deliverDue(pool, channels), "delivery");
  every(DEADLINE_INTERVAL_MS, () => enqueueDeadlineReminders(pool), "deadline reminders");
  every(CLEANUP_INTERVAL_MS, () => cleanup(pool), "cleanup");
  console.log("Notification delivery started", {
    push: Boolean(channels.push),
    telegram: Boolean(channels.telegram),
  });
  return {
    stop() {
      stopped = true;
      timers.forEach(clearInterval);
    },
  };
}

module.exports = {
  backoffSeconds,
  classifyPushStatus,
  cleanup,
  deliverDue,
  pushMessage,
  startNotificationWorker,
};
