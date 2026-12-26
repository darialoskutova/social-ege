"use strict";

// /api/notifications/push — browser notifications for any signed-in user.

const express = require("express");
const { rateLimit } = require("express-rate-limit");
const {
  requireAllowedOrigin,
  requireAuth,
  requireSecureTransport,
} = require("../auth/middleware");
const { asyncHandler } = require("../lib/async-handler");
const { HttpError } = require("../lib/http-error");
const store = require("./push-store");
const { classifyPushStatus } = require("./delivery");

const TEST_MESSAGE = Object.freeze({
  title: "ЕГЭ обществознание",
  body: "🔔 Уведомления работают! Сюда будут приходить напоминания о дедлайнах и новости о проверке работ.",
});

// `push` is { enabled, getVapid(): Promise<{publicKey}>, send(subscription, message) }.
function createPushRouter(pool, authConfig, push) {
  const router = express.Router();
  router.use(requireSecureTransport(authConfig));
  router.use(requireAllowedOrigin(authConfig));
  router.use(requireAuth(pool, authConfig));
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  const limiter = (limit) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.auth.user.id}`,
    message: { error: { code: "too_many_attempts", message: "Слишком много попыток. Попробуйте позже" } },
  });

  function requireAvailable() {
    if (!push.enabled) {
      throw new HttpError(404, "push_unavailable", "Уведомления пока не подключены");
    }
  }

  function endpointFrom(req) {
    const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
    if (!endpoint || endpoint.length > 1000) {
      throw new HttpError(400, "invalid_subscription", "Некорректная подписка");
    }
    return endpoint;
  }

  router.get("/", asyncHandler(async (req, res) => {
    if (!push.enabled) {
      res.json({ available: false });
      return;
    }
    const { publicKey } = await push.getVapid();
    res.json({ available: true, publicKey, devices: await store.countSubscriptions(pool, req.auth.user.id) });
  }));

  // Is this browser's subscription stored for the signed-in user?
  router.post("/status", asyncHandler(async (req, res) => {
    requireAvailable();
    res.json({ subscribed: await store.hasSubscription(pool, req.auth.user.id, endpointFrom(req)) });
  }));

  router.post("/subscription", limiter(30), asyncHandler(async (req, res) => {
    requireAvailable();
    const subscription = store.validSubscription(req.body);
    if (!subscription) {
      let host = "";
      try {
        host = new URL(String(req.body?.endpoint || "")).hostname.slice(0, 80);
      } catch {
        host = "";
      }
      console.warn("Push subscription refused", { host });
      throw new HttpError(400, "unsupported_browser",
        "Этот браузер не поддерживает уведомления. Откройте кабинет в Chrome, Яндекс Браузере или Safari");
    }
    await store.saveSubscription(pool, req.auth.user.id, subscription);
    res.status(201).json({ subscribed: true });
  }));

  router.delete("/subscription", asyncHandler(async (req, res) => {
    requireAvailable();
    await store.removeSubscription(pool, req.auth.user.id, endpointFrom(req));
    res.json({ subscribed: false });
  }));

  // Sends a test notification right away to this user's browsers.
  router.post("/test", limiter(5), asyncHandler(async (req, res) => {
    requireAvailable();
    const subscriptions = await store.subscriptionsFor(pool, req.auth.user.id);
    let delivered = 0;
    const results = [];
    for (const subscription of subscriptions) {
      const host = new URL(subscription.endpoint).hostname;
      try {
        const status = await push.send(subscription, { ...TEST_MESSAGE, url: "/", tag: `test-${Date.now()}` });
        const outcome = classifyPushStatus(status);
        results.push({ host, status });
        if (outcome === "delivered") delivered += 1;
        if (outcome === "gone") await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [subscription.id]);
      } catch (error) {
        results.push({ host, error: `${error?.name}:${error?.cause?.code || ""}`.slice(0, 60) });
      }
    }
    // Hosts and HTTP statuses only: no endpoint paths, keys or user data.
    console.log("Push test", { devices: subscriptions.length, delivered, results });
    if (!delivered) {
      throw new HttpError(502, "push_failed", "Не удалось отправить уведомление. Попробуйте выключить и включить уведомления ещё раз");
    }
    res.json({ delivered });
  }));

  return router;
}

module.exports = { createPushRouter };
