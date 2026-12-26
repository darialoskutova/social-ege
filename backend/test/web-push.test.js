"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  createPushSender,
  encryptPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  vapidAuthorization,
} = require("../notifications/web-push");
const { validSubscription } = require("../notifications/push-store");
const { classifyPushStatus, deliverDue, pushMessage } = require("../notifications/delivery");

const b64 = (text) => Buffer.from(text, "base64url");

test("payload encryption matches the RFC 8291 test vector", () => {
  const serverKeys = crypto.createECDH("prime256v1");
  serverKeys.setPrivateKey(b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  const body = encryptPayload(Buffer.from("When I grow up, I want to be a watermelon"), {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
  }, { salt: b64("DGv6ra1nlYgDCS1FRnbzlw"), serverKeys });
  assert.equal(body.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("VAPID header carries a valid ES256 token for the push service origin", () => {
  const keys = generateVapidKeys();
  assert.equal(b64(keys.publicKey).length, 65);
  const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", {
    ...keys, subject: "https://daria-ege.ru",
  }, Date.UTC(2026, 11, 16, 12));
  const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  assert.ok(match);
  assert.equal(match[4], keys.publicKey);
  const claims = JSON.parse(b64(match[2]).toString());
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(claims.sub, "https://daria-ege.ru");
  assert.equal(claims.exp, Date.UTC(2026, 11, 16, 12) / 1000 + 12 * 3600);
  const raw = b64(keys.publicKey);
  const publicKey = crypto.createPublicKey({
    key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") },
    format: "jwk",
  });
  assert.ok(crypto.verify("sha256", Buffer.from(`${match[1]}.${match[2]}`), {
    key: publicKey, dsaEncoding: "ieee-p1363",
  }, b64(match[3])));
});

test("only known push services are accepted as endpoints", () => {
  for (const ok of [
    "https://fcm.googleapis.com/fcm/send/abcdef",
    "https://web.push.apple.com/QGuQyavXutnMH",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-db5p.notify.windows.com/w/?token=x",
  ]) assert.ok(isAllowedPushEndpoint(ok), ok);
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.evil.example/x",
    "https://evil.example/fcm.googleapis.com",
    "https://fcm.googleapis.com:8443/x",
    "https://user:pass@fcm.googleapis.com/x",
    "https://127.0.0.1/x",
    "not a url",
  ]) assert.equal(isAllowedPushEndpoint(bad), false, bad);
});

test("subscriptions are validated before they are stored", () => {
  const keys = { p256dh: "B".repeat(87), auth: "A".repeat(22) };
  assert.deepEqual(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abcdef", keys }), {
    endpoint: "https://fcm.googleapis.com/fcm/send/abcdef", ...keys,
  });
  assert.equal(validSubscription({ endpoint: "https://evil.example/abcdefghijklmnopqrst", keys }), null);
  assert.equal(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abcdef", keys: { ...keys, auth: "x" } }), null);
  assert.equal(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abcdef" }), null);
});

test("push messages drop the Telegram link and open the page instead", () => {
  assert.deepEqual(pushMessage({ id: 9, body: "⏰ Завтра дедлайн\n\nОткрыть: https://daria-ege.ru/admin/" }), {
    title: "ЕГЭ обществознание", body: "⏰ Завтра дедлайн", url: "/admin/", tag: "outbox-9",
  });
  assert.equal(pushMessage({ id: 1, body: "Текст" }).url, "/");
  assert.equal(classifyPushStatus(201), "delivered");
  assert.equal(classifyPushStatus(410), "gone");
  assert.equal(classifyPushStatus(503), "retry");
  assert.equal(classifyPushStatus(413), "failed");
});

test("sender posts encrypted payloads with VAPID and TTL headers", async () => {
  const keys = generateVapidKeys();
  const browser = crypto.createECDH("prime256v1");
  browser.generateKeys();
  const seen = [];
  const send = createPushSender({ ...keys, subject: "https://daria-ege.ru" }, async (url, options) => {
    seen.push({ url, options });
    return new Response(null, { status: 201 });
  });
  const status = await send({
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    p256dh: browser.getPublicKey().toString("base64url"),
    auth: crypto.randomBytes(16).toString("base64url"),
  }, { title: "t", body: "b", url: "/" }, { urgency: "high" });
  assert.equal(status, 201);
  assert.equal(seen[0].options.headers["content-encoding"], "aes128gcm");
  assert.equal(seen[0].options.headers.urgency, "high");
  assert.match(seen[0].options.headers.authorization, /^vapid t=.+, k=/);
  assert.ok(!seen[0].options.body.includes(Buffer.from('"title"')), "payload is encrypted");
});

function fakePool(subscriptionsByUser) {
  const calls = [];
  const claimed = [
    { id: 1, recipient_user_id: 7, kind: "submission_reviewed", body: "a", attempts: 1, chat_id: null },
    { id: 2, recipient_user_id: 8, kind: "deadline_reminder", body: "b", attempts: 1, chat_id: null },
    { id: 3, recipient_user_id: 9, kind: "submission_reviewed", body: "c", attempts: 1, chat_id: null },
    { id: 4, recipient_user_id: 10, kind: "submission_reviewed", body: "d", attempts: 1, chat_id: null },
    { id: 5, recipient_user_id: 7, kind: "teacher_message", body: "e", attempts: 1, chat_id: null },
  ];
  return {
    calls,
    async query(sql, values = []) {
      const text = sql.replace(/\s+/g, " ").trim();
      calls.push({ sql: text, values });
      if (text.startsWith("UPDATE notification_outbox o")) return { rows: claimed };
      if (text.startsWith("SELECT id, endpoint, p256dh, auth FROM push_subscriptions")) {
        return { rows: subscriptionsByUser[values[0]] || [] };
      }
      return { rows: [], rowCount: 1 };
    },
  };
}

test("delivery: push delivered, gone, retried and not linked", async () => {
  const pool = fakePool({
    7: [{ id: 70, endpoint: "https://fcm.googleapis.com/a" }],
    8: [{ id: 80, endpoint: "https://web.push.apple.com/b" }],
    9: [{ id: 90, endpoint: "https://fcm.googleapis.com/c" }],
  });
  const statuses = { 70: 201, 80: 410, 90: 503 };
  const urgencies = [];
  const push = async (subscription, message, options) => {
    urgencies.push(options.urgency);
    return statuses[subscription.id];
  };
  assert.equal(await deliverDue(pool, { push }), 5);
  const finishSql = (id) => pool.calls.find((call) => call.sql.startsWith("UPDATE notification_outbox SET") && call.values[0] === id)?.sql || "";
  assert.match(finishSql(1), /sent_at = NOW\(\)/);
  assert.ok(pool.calls.some((call) => call.sql.startsWith("UPDATE push_subscriptions SET last_success_at") && call.values[0] === 70));
  assert.match(finishSql(2), /cancelled_at = NOW\(\)/);
  assert.ok(pool.calls.some((call) => call.sql === "DELETE FROM push_subscriptions WHERE id = $1" && call.values[0] === 80));
  assert.match(finishSql(3), /next_attempt_at = NOW\(\) \+ make_interval/);
  assert.match(finishSql(4), /cancelled_at = NOW\(\)/);
  assert.equal(pool.calls.find((call) => call.values[0] === 4 && call.sql.startsWith("UPDATE notification_outbox SET")).values[1], "not_linked");
  assert.deepEqual(urgencies, ["normal", "high", "normal"]);
  assert.match(finishSql(5), /cancelled_at = NOW\(\)/, "switched-off kinds are dropped unsent");
  assert.equal(pool.calls.find((call) => call.values[0] === 5 && call.sql.startsWith("UPDATE notification_outbox SET")).values[1], "kind_off");
});

test("migration 021 adds the push tables only", () => {
  const sql = fs.readFileSync(path.resolve(__dirname, "../migrations/021_web_push.sql"), "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS web_push_keys/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS push_subscriptions/);
  assert.match(sql, /endpoint TEXT NOT NULL UNIQUE/);
  assert.doesNotMatch(sql, /^\s*(DROP|ALTER|UPDATE|DELETE)\b/m);
});

test("pages load the push block, the service worker and the manifest", () => {
  const root = path.resolve(__dirname, "../..");
  const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const admin = fs.readFileSync(path.join(root, "admin/index.html"), "utf8");
  assert.match(index, /data-push-connect="student"/);
  assert.doesNotMatch(admin, /data-push-connect=/, "the teacher gets no notifications");
  for (const html of [index, admin]) {
    assert.match(html, /push-connect\.js\?v=/);
    assert.match(html, /<link rel="manifest" href="(\/admin)?\/manifest\.webmanifest">/);
  }
  const worker = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  assert.match(worker, /addEventListener\("push"/);
  assert.match(worker, /addEventListener\("notificationclick"/);
  for (const file of ["manifest.webmanifest", "admin/manifest.webmanifest"]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
    assert.equal(manifest.display, "standalone");
    for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, icon.src)), icon.src);
  }
});

test("the bot is off even with a token until TELEGRAM_ENABLED=true; the reminder time stays", () => {
  const { readDeadlineReminderTime, readTelegramConfig } = require("../notifications/config");
  const env = {
    TELEGRAM_BOT_TOKEN: "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345",
    TELEGRAM_BOT_USERNAME: "daria_ege_bot",
  };
  for (const value of [undefined, "", "false"]) {
    assert.deepEqual(readTelegramConfig({ ...env, TELEGRAM_ENABLED: value }), { enabled: false });
  }
  assert.equal(readTelegramConfig({ ...env, TELEGRAM_ENABLED: "true" }).enabled, true);
  assert.equal(readDeadlineReminderTime({}), "18:00");
  assert.equal(readDeadlineReminderTime({ TELEGRAM_DEADLINE_REMINDER_TIME: "21:30" }), "21:30");
});

test("the block is compact and sits under the question machine", () => {
  const root = path.resolve(__dirname, "../..");
  const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const machine = index.indexOf('<section class="oral-slot"');
  const block = index.indexOf('data-push-connect="student"');
  assert.ok(machine > 0 && block > index.indexOf("</section>", machine), "after the machine");
  assert.equal(index.split("data-push-connect=").length, 2, "one block only");
  const script = fs.readFileSync(path.join(root, "push-connect.js"), "utf8");
  assert.match(script, /registrationPromise = null; \}\)/, "a failed worker registration can be retried");
  assert.match(script, /включены для другого аккаунта/);
});
