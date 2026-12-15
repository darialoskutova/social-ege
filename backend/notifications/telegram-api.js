"use strict";

class TelegramError extends Error {
  constructor(message, { status = 0, errorCode = 0, retryAfter = 0 } = {}) {
    super(message);
    this.name = "TelegramError";
    this.status = status;
    this.errorCode = errorCode;
    this.retryAfter = retryAfter;
  }

  // The user blocked the bot or deleted the chat: the link is dead.
  get chatGone() {
    return this.errorCode === 403
      || (this.errorCode === 400 && /chat not found/i.test(this.message));
  }
}

// Calls the Bot API. Errors never include the request URL, because the URL
// contains the bot token.
function createTelegramApi(token, fetchImpl = globalThis.fetch) {
  return async function call(method, params = {}, { timeoutMs = 15_000, signal } = {}) {
    let response;
    try {
      response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new TelegramError(`network_error:${error?.name || "Error"}`);
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      throw new TelegramError("invalid_response", { status: response.status });
    }
    if (!payload?.ok) {
      const description = String(payload?.description || "request_failed").slice(0, 200);
      throw new TelegramError(description, {
        status: response.status,
        errorCode: Number(payload?.error_code) || response.status,
        retryAfter: Number(payload?.parameters?.retry_after) || 0,
      });
    }
    return payload.result;
  };
}

module.exports = { TelegramError, createTelegramApi };
