"use strict";

const test = require("node:test");
const { afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readTelegramConfig } = require("../notifications/config");
const outbox = require("../notifications/outbox");
const { TelegramError } = require("../notifications/telegram-api");
const { handleUpdate, TEXT } = require("../notifications/telegram-worker");
const { backoffSeconds, cleanup, deliverDue } = require("../notifications/delivery");

const VALID_TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";

function normalized(sql) {
  return sql.replace(/\s+/g, " ").trim();
}

function recordingClient(responder = () => ({ rows: [], rowCount: 0 })) {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      const text = normalized(sql);
      calls.push({ sql: text, values });
      return responder(text, values);
    },
  };
}

function transactionalPool(responder) {
  const client = recordingClient(responder);
  return {
    client,
    calls: client.calls,
    query: client.query,
    async connect() {
      return { query: client.query, release() {} };
    },
  };
}

afterEach(() => {
  outbox.configureNotifications({ enabled: false });
});

test("Telegram stays off when no bot is configured", () => {
  assert.deepEqual(readTelegramConfig({}), { enabled: false });
});

test("Telegram config rejects a malformed token and accepts a real-looking one", () => {
  assert.throws(
    () => readTelegramConfig({ TELEGRAM_BOT_TOKEN: "nope", TELEGRAM_BOT_USERNAME: "social_ege_bot" }),
    /TELEGRAM_BOT_TOKEN/,
  );
  const config = readTelegramConfig({
    TELEGRAM_BOT_TOKEN: VALID_TOKEN,
    TELEGRAM_BOT_USERNAME: "@social_ege_bot",
  });
  assert.equal(config.enabled, true);
  assert.equal(config.username, "social_ege_bot");
  assert.equal(config.linkTtlMinutes, 15);
  assert.equal(config.deadlineReminderTime, "22:15");
});

test("disabled notifications never touch the database", async () => {
  const client = recordingClient(() => {
    throw new Error("no query expected");
  });
  await outbox.notifyStudentSubmission(client, { subjectType: "homework", subjectId: 1 });
  await outbox.notifyConversationMessage(client, {
    senderRole: "teacher", studentId: 1, subjectType: "homework", subjectId: 1,
  });
  await outbox.notifySubmissionReviewed(client, {
    studentId: 1, subjectType: "homework", subjectId: 1, status: "accepted",
  });
  assert.equal(await outbox.enqueueDeadlineReminders(client), 0);
  assert.equal(client.calls.length, 0);
});

test("a teacher reply notifies only the linked student, without the message text", async () => {
  outbox.configureNotifications({ enabled: true, publicOrigin: "https://social-ege.example" });
  const client = recordingClient((sql) => (
    sql.startsWith("SELECT topic_key FROM homework_submissions")
      ? { rows: [{ topic_key: "law44" }] }
      : { rows: [], rowCount: 1 }
  ));
  await outbox.notifyConversationMessage(client, {
    senderRole: "teacher", studentId: 7, subjectType: "homework", subjectId: 101,
  });
  const insert = client.calls.find((call) => call.sql.startsWith("INSERT INTO notification_outbox"));
  assert.ok(insert, "notification was queued");
  assert.match(insert.sql, /EXISTS \(SELECT 1 FROM telegram_links t WHERE t\.user_id = u\.id\) OR EXISTS \(SELECT 1 FROM push_subscriptions s WHERE s\.user_id = u\.id\)/);
  assert.match(insert.sql, /ON CONFLICT DO NOTHING/);
  const [studentId, kind, dedupeKey, body] = insert.values;
  assert.equal(studentId, 7);
  assert.equal(kind, "teacher_message");
  assert.equal(dedupeKey, "message:homework:101");
  assert.match(body, /Новое сообщение от преподавателя/);
  assert.match(body, /тема 44\. Система права/);
  assert.match(body, /https:\/\/social-ege\.example\/$/);
});

test("a student message goes to teachers and links to the teacher panel", async () => {
  outbox.configureNotifications({ enabled: true, publicOrigin: "https://social-ege.example" });
  const client = recordingClient((sql) => (
    sql.startsWith("SELECT mock_snapshot")
      ? { rows: [{ title: "Пробник по праву" }] }
      : { rows: [], rowCount: 1 }
  ));
  await outbox.notifyConversationMessage(client, {
    senderRole: "student", studentId: 7, subjectType: "mock", subjectId: 201,
  });
  const insert = client.calls.find((call) => call.sql.startsWith("INSERT INTO notification_outbox"));
  assert.match(insert.sql, /u\.role IN \('admin', 'teacher'\)/);
  assert.equal(insert.values[0], "student_message");
  assert.match(insert.values[2], /пробник «Пробник по праву»/);
  assert.match(insert.values[2], /\/admin\/$/);
});

test("only final review statuses notify the student", async () => {
  outbox.configureNotifications({ enabled: true });
  const client = recordingClient(() => ({ rows: [{ topic_key: "law44" }], rowCount: 1 }));
  await outbox.notifySubmissionReviewed(client, {
    studentId: 7, subjectType: "homework", subjectId: 101, status: "in_review",
  });
  assert.equal(client.calls.length, 0);
  await outbox.notifySubmissionReviewed(client, {
    studentId: 7, subjectType: "homework", subjectId: 101, status: "needs_revision",
  });
  const insert = client.calls.find((call) => call.sql.startsWith("INSERT INTO notification_outbox"));
  assert.equal(insert.values[1], "submission_reviewed");
  assert.match(insert.values[3], /нужно доработать/);
  assert.doesNotMatch(insert.values[3], /Открыть:/, "no link without a public origin");
});

test("deadline reminders skip submitted work and are queued once per deadline", async () => {
  outbox.configureNotifications({ enabled: true });
  const deadline = new Date("2026-12-16T20:59:00Z");
  const pool = recordingClient((sql) => (
    sql.startsWith("SELECT e.id")
      ? { rows: [{
        id: 55, user_id: 7, event_type: "homework_deadline", topic_id: "law44",
        deadline_at: deadline, deadline_epoch: "1797454740", timezone: "Europe/Moscow",
      }] }
      : { rows: [], rowCount: 1 }
  ));
  assert.equal(await outbox.enqueueDeadlineReminders(pool), 1);
  const select = pool.calls[0].sql;
  assert.match(select, /NOT \(e\.event_type = 'homework_deadline' AND EXISTS/);
  assert.match(select, /o\.kind = 'deadline_reminder'/);
  const insert = pool.calls[1];
  assert.equal(insert.values[1], "deadline:55:1797454740");
  assert.match(insert.values[2], /^⏰ Завтра дедлайн по второй части! Не забудь отправить работу на платформу\.\n«тема 44/);
});

test("deadline reminders go out at 22:15 the evening before, never at night", async () => {
  outbox.configureNotifications({ enabled: true, deadlineReminderTime: "22:15" });
  const pool = recordingClient((sql) => (
    sql.startsWith("SELECT e.id")
      ? { rows: [{
        id: 56, user_id: 7, event_type: "test_deadline", topic_id: "law44",
        deadline_at: new Date("2026-12-16T20:59:00Z"), deadline_epoch: "1797454740",
        timezone: "Europe/Moscow", due_today: true,
      }] }
      : { rows: [], rowCount: 1 }
  ));
  assert.equal(await outbox.enqueueDeadlineReminders(pool), 1);
  const select = pool.calls[0];
  assert.deepEqual(select.values, ["22:15"]);
  assert.match(select.sql, /::DATE - 1\)\s+\+ \$1::TIME\) AT TIME ZONE tz\.timezone AS remind_at/);
  assert.match(select.sql, /NOW\(\) >= r\.remind_at/);
  assert.match(select.sql, /NOW\(\) < r\.remind_at \+ INTERVAL '1 hour'/);
  assert.match(select.sql, /BETWEEN 9 AND 21/, "late reminders wait for daytime");
  assert.match(pool.calls[1].values[2], /^⏰ Сегодня дедлайн по первой части! Не забудь отправить работу на платформу\./);
});

test("reminder time is configurable from 09:00 to 22:59", () => {
  const base = { TELEGRAM_BOT_TOKEN: VALID_TOKEN, TELEGRAM_BOT_USERNAME: "daria_ege_bot" };
  assert.equal(readTelegramConfig({ ...base, TELEGRAM_DEADLINE_REMINDER_TIME: "19:30" }).deadlineReminderTime, "19:30");
  assert.throws(() => readTelegramConfig({ ...base, TELEGRAM_DEADLINE_REMINDER_TIME: "03:00" }));
  assert.throws(() => readTelegramConfig({ ...base, TELEGRAM_DEADLINE_REMINDER_TIME: "22:15; DROP" }));
});

test("worker: links a chat only from a private /start with a well-formed token", async () => {
  const replies = [];
  const call = async (method, params) => { replies.push({ method, params }); };
  const pool = transactionalPool(() => ({ rows: [], rowCount: 0 }));

  await handleUpdate(pool, call, { message: { chat: { id: 5, type: "group" }, text: "/start x" } });
  assert.equal(replies.length, 0, "group chats are ignored");

  await handleUpdate(pool, call, { message: { chat: { id: 5, type: "private" }, text: "/start bad" } });
  assert.equal(replies.at(-1).params.text, TEXT.invalidLink);
  assert.equal(pool.calls.length, 0, "malformed token never reaches the database");

  await handleUpdate(pool, call, { message: { chat: { id: 5, type: "private" }, text: "привет" } });
  assert.equal(replies.at(-1).params.text, TEXT.howTo);
});

test("worker: a valid unused token links the chat and replaces old links", async () => {
  const replies = [];
  const call = async (method, params) => { replies.push(params); };
  const pool = transactionalPool((sql) => (
    sql.startsWith("SELECT t.user_id") ? { rows: [{ user_id: 7 }] } : { rows: [], rowCount: 1 }
  ));
  await handleUpdate(pool, call, {
    message: { chat: { id: 5, type: "private" }, text: `/start ${"A".repeat(32)}` },
  });
  assert.equal(replies.at(-1).text, TEXT.linked);
  const sqls = pool.calls.map((item) => item.sql);
  assert.ok(sqls.includes("BEGIN") && sqls.includes("COMMIT"));
  assert.ok(sqls.some((sql) => sql.startsWith("UPDATE telegram_link_tokens SET used_at")));
  assert.ok(sqls.some((sql) => sql.startsWith("DELETE FROM telegram_links WHERE user_id = $1 OR chat_id = $2")));
  assert.ok(sqls.some((sql) => sql.startsWith("INSERT INTO telegram_links")));
});

test("worker: delivery marks sent, drops blocked chats and backs off on errors", async () => {
  const claimed = [
    { id: 1, recipient_user_id: 7, body: "a", attempts: 1, chat_id: 501 },
    { id: 2, recipient_user_id: 8, body: "b", attempts: 1, chat_id: 502 },
    { id: 3, recipient_user_id: 9, body: "c", attempts: 2, chat_id: 503 },
    { id: 4, recipient_user_id: 10, body: "d", attempts: 1, chat_id: null },
  ];
  const pool = transactionalPool((sql) => (
    sql.startsWith("UPDATE notification_outbox o") ? { rows: claimed } : { rows: [], rowCount: 1 }
  ));
  const call = async (method, params) => {
    if (params.chat_id === 502) throw new TelegramError("Forbidden: bot was blocked by the user", { errorCode: 403 });
    if (params.chat_id === 503) throw new TelegramError("Too Many Requests", { errorCode: 429, retryAfter: 120 });
  };
  assert.equal(await deliverDue(pool, call), 4);
  const updates = pool.calls.filter((item) => item.sql.startsWith("UPDATE notification_outbox SET"));
  const byId = (id) => updates.filter((item) => item.values[0] === id).map((item) => item.sql);
  assert.match(byId(1)[0], /sent_at = NOW\(\)/);
  assert.match(byId(2)[0], /cancelled_at = NOW\(\)/);
  assert.ok(pool.calls.some((item) => item.sql.startsWith("DELETE FROM telegram_links WHERE chat_id = $1")
    && item.values[0] === 502));
  assert.match(byId(3)[0], /next_attempt_at = NOW\(\) \+ make_interval/);
  assert.equal(updates.find((item) => item.values[0] === 3).values[1], 120);
  assert.match(byId(4)[0], /cancelled_at = NOW\(\)/);
});

test("cleanup removes old delivered notifications and spent link tokens", async () => {
  const pool = recordingClient();
  await cleanup(pool);
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[0].sql, /^DELETE FROM notification_outbox WHERE COALESCE\(sent_at, cancelled_at\) </);
  assert.equal(pool.calls[0].values[0], 30);
  assert.match(pool.calls[1].sql, /^DELETE FROM telegram_link_tokens/);
});

test("backoff grows and is capped at one hour", () => {
  assert.equal(backoffSeconds(1), 30);
  assert.equal(backoffSeconds(2), 60);
  assert.equal(backoffSeconds(4), 240);
  assert.equal(backoffSeconds(20), 3600);
});

test("migration keeps message bodies out of the outbox and is additive", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../migrations/020_telegram_notifications.sql"),
    "utf8",
  );
  assert.doesNotMatch(sql, /\b(DROP|ALTER TABLE|TRUNCATE)\b/i);
  assert.doesNotMatch(sql, /^\s*(UPDATE|DELETE FROM)\b/im);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS telegram_links/);
  assert.match(sql, /notification_outbox_pending_dedupe_idx/);
});

test("both pages include the Telegram block", () => {
  const root = path.resolve(__dirname, "../..");
  const cabinet = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const admin = fs.readFileSync(path.join(root, "admin/index.html"), "utf8");
  assert.match(cabinet, /data-telegram-connect="student"/);
  assert.match(cabinet, /telegram-connect\.js/);
  assert.match(admin, /data-telegram-connect="teacher"/);
  assert.match(admin, /\/telegram-connect\.js/);
  const script = fs.readFileSync(path.join(root, "telegram-connect.js"), "utf8");
  assert.doesNotMatch(script, /innerHTML/, "rendering uses DOM nodes only");
});

test("relay: config requires an https base; the secret is optional", () => {
  const base = { TELEGRAM_BOT_TOKEN: VALID_TOKEN, TELEGRAM_BOT_USERNAME: "daria_ege_bot" };
  const direct = readTelegramConfig(base);
  assert.equal(direct.apiBase, "https://api.telegram.org");
  assert.equal(direct.relaySecret, "");
  const secret = "a".repeat(40);
  const relayed = readTelegramConfig({
    ...base, TELEGRAM_API_BASE: "https://tg-relay.example.workers.dev/", TELEGRAM_RELAY_SECRET: secret,
  });
  assert.equal(relayed.apiBase, "https://tg-relay.example.workers.dev");
  assert.equal(relayed.relaySecret, secret);
  const ipOnly = readTelegramConfig({ ...base, TELEGRAM_API_BASE: "https://tg.daria-ege.ru" });
  assert.equal(ipOnly.apiBase, "https://tg.daria-ege.ru");
  assert.equal(ipOnly.relaySecret, "", "an IP-restricted relay needs no secret");
  assert.throws(() => readTelegramConfig({ ...base, TELEGRAM_API_BASE: "https://relay.example", TELEGRAM_RELAY_SECRET: "short" }), /RELAY_SECRET/);
  assert.throws(() => readTelegramConfig({ ...base, TELEGRAM_API_BASE: "http://relay.example", TELEGRAM_RELAY_SECRET: secret }));
  assert.throws(() => readTelegramConfig({ ...base, TELEGRAM_API_BASE: "https://relay.example/?x=1", TELEGRAM_RELAY_SECRET: secret }));
});

test("relay: API calls go to the relay with the secret header; errors hide the URL", async () => {
  const { createTelegramApi } = require("../notifications/telegram-api");
  const seen = [];
  const okFetch = async (url, options) => {
    seen.push({ url, headers: options.headers });
    return new Response(JSON.stringify({ ok: true, result: [] }));
  };
  const call = createTelegramApi(VALID_TOKEN, okFetch, { apiBase: "https://relay.example", relaySecret: "s".repeat(40) });
  await call("getUpdates", {});
  assert.equal(seen[0].url, `https://relay.example/bot${VALID_TOKEN}/getUpdates`);
  assert.equal(seen[0].headers["x-relay-secret"], "s".repeat(40));

  const direct = createTelegramApi(VALID_TOKEN, okFetch);
  await direct("getMe");
  assert.equal(seen[1].url, `https://api.telegram.org/bot${VALID_TOKEN}/getMe`);
  assert.equal(seen[1].headers["x-relay-secret"], undefined);

  const failing = createTelegramApi(VALID_TOKEN, async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
  });
  await assert.rejects(failing("getUpdates"), (error) => {
    assert.equal(error.message, "network_error:TypeError:UND_ERR_CONNECT_TIMEOUT");
    assert.doesNotMatch(error.message, /bot\d|telegram\.org/);
    return true;
  });
});
