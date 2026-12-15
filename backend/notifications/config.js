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

// Telegram stays fully disabled (no queries, no network) until both the bot
// token and the bot username are configured.
function readTelegramConfig(env = process.env) {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const username = (env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, "");
  if (!token && !username) {
    return Object.freeze({ enabled: false });
  }
  if (!TOKEN_PATTERN.test(token)) {
    throw new Error("TELEGRAM_BOT_TOKEN has an unexpected format");
  }
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error("TELEGRAM_BOT_USERNAME has an unexpected format");
  }
  return Object.freeze({
    enabled: true,
    token,
    username,
    linkTtlMinutes: integerValue(env, "TELEGRAM_LINK_TTL_MINUTES", 15, 5, 60),
    // Hour of the evening before a deadline when the reminder goes out.
    deadlineReminderHour: integerValue(env, "TELEGRAM_DEADLINE_REMINDER_HOUR", 22, 9, 22),
  });
}

module.exports = { readTelegramConfig };
