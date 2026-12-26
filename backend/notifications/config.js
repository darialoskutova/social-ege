"use strict";

const TOKEN_PATTERN = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/;
const USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

function integerValue(env, name, fallback, minimum, maximum) {
  const raw = env[name];
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

// "HH:MM" between 09:00 and 22:59: reminders are never sent at night.
function timeValue(env, name, fallback) {
  const raw = env[name] === undefined || env[name] === "" ? fallback : String(env[name]).trim();
  const match = /^(\d{2}):(\d{2})$/.exec(raw);
  if (!match || Number(match[1]) < 9 || Number(match[1]) > 22 || Number(match[2]) > 59) {
    throw new Error(`${name} must be a time between 09:00 and 22:59 (HH:MM)`);
  }
  return raw;
}

// Optional relay outside Russia: the Moscow server cannot reach
// api.telegram.org reliably. HTTPS only, no query or fragment; a path prefix
// is allowed.
const DEFAULT_API_BASE = "https://api.telegram.org";

function apiBaseValue(env) {
  const raw = String(env.TELEGRAM_API_BASE || "").trim();
  if (!raw) return DEFAULT_API_BASE;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("TELEGRAM_API_BASE must be an https URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("TELEGRAM_API_BASE must be an https URL without credentials, query or fragment");
  }
  return url.href.replace(/\/+$/, "");
}

// Optional: a relay that only accepts this server's IP needs no secret. When
// set, it is sent as x-relay-secret (a Cloudflare-style relay checks it).
function relaySecretValue(env, apiBase) {
  const secret = String(env.TELEGRAM_RELAY_SECRET || "").trim();
  if (apiBase === DEFAULT_API_BASE || !secret) return "";
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(secret)) {
    throw new Error("TELEGRAM_RELAY_SECRET must be 32-128 letters, digits, _ or -");
  }
  return secret;
}

// The owner switched Telegram off: notifications go through the browser only.
// The bot stays fully disabled (no queries, no network) even when its token is
// still configured. TELEGRAM_ENABLED=true brings it back.
function readTelegramConfig(env = process.env) {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const username = (env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, "");
  if ((!token && !username) || String(env.TELEGRAM_ENABLED || "").trim().toLowerCase() !== "true") {
    return Object.freeze({ enabled: false });
  }
  if (!TOKEN_PATTERN.test(token)) {
    throw new Error("TELEGRAM_BOT_TOKEN has an unexpected format");
  }
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error("TELEGRAM_BOT_USERNAME has an unexpected format");
  }
  const apiBase = apiBaseValue(env);
  return Object.freeze({
    enabled: true,
    apiBase,
    relaySecret: relaySecretValue(env, apiBase),
    token,
    username,
    linkTtlMinutes: integerValue(env, "TELEGRAM_LINK_TTL_MINUTES", 15, 5, 60),
    // Time on the evening before a deadline when the reminder goes out.
    deadlineReminderTime: timeValue(env, "TELEGRAM_DEADLINE_REMINDER_TIME", "18:00"),
  });
}

// Evening reminder time, shared by every notification channel.
function readDeadlineReminderTime(env = process.env) {
  return timeValue(env, "TELEGRAM_DEADLINE_REMINDER_TIME", "18:00");
}

module.exports = { readDeadlineReminderTime, readTelegramConfig };
