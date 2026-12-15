"use strict";

// Telegram bot: answers /start <token> and /stop through long polling
// (getUpdates), so no public webhook URL is needed. Started by server.js only
// when the bot is configured; delivery itself is in delivery.js.

const { createTelegramApi } = require("./telegram-api");
const { consumeLinkToken, unlinkChat } = require("./telegram-links");

const POLL_TIMEOUT_SECONDS = 25;

const TEXT = Object.freeze({
  linked: "Готово! Уведомления подключены: сюда будут приходить новости о проверке работ, сообщениях и дедлайнах. Отключить — командой /stop или в личном кабинете.",
  invalidLink: "Ссылка устарела или уже использована. Откройте личный кабинет и нажмите «Подключить Telegram» ещё раз.",
  howTo: "Чтобы получать уведомления, откройте личный кабинет и нажмите «Подключить Telegram».",
  stopped: "Уведомления отключены. Подключить снова можно в личном кабинете.",
  notLinked: "Этот чат не подключён к аккаунту.",
});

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

  pollLoop();
  console.log("Telegram notifications worker started", {
    via: telegramConfig.apiBase && telegramConfig.apiBase !== "https://api.telegram.org" ? "relay" : "direct",
  });

  return {
    stop() {
      stopped = true;
      abort.abort();
    },
    call,
  };
}

module.exports = { handleUpdate, startTelegramWorker, TEXT };
