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
    // Time on the evening before a deadline when the reminder goes out.
    deadlineReminderTime: timeValue(env, "TELEGRAM_DEADLINE_REMINDER_TIME", "22:15"),
  });
}

module.exports = { readTelegramConfig };
