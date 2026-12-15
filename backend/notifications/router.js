"use strict";

const express = require("express");
const { rateLimit } = require("express-rate-limit");
const {
  requireAllowedOrigin,
  requireAuth,
  requireSecureTransport,
} = require("../auth/middleware");
const { asyncHandler } = require("../lib/async-handler");
const { HttpError } = require("../lib/http-error");
const links = require("./telegram-links");

// /api/notifications/telegram — for any signed-in user (student or teacher).
function createTelegramRouter(pool, authConfig, telegramConfig) {
  const router = express.Router();
  router.use(requireSecureTransport(authConfig));
  router.use(requireAllowedOrigin(authConfig));
  router.use(requireAuth(pool, authConfig));
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  function requireAvailable() {
    if (!telegramConfig.enabled) {
      throw new HttpError(404, "telegram_unavailable", "Уведомления в Telegram пока не подключены");
    }
  }

  const linkLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.auth.user.id}`,
    message: {
      error: { code: "too_many_attempts", message: "Слишком много попыток. Попробуйте позже" },
    },
  });

  router.get("/", asyncHandler(async (req, res) => {
    if (!telegramConfig.enabled) {
      res.json({ available: false, linked: false, linkedAt: null });
      return;
    }
    const status = await links.linkStatus(pool, req.auth.user.id);
    res.json({ available: true, ...status });
  }));

  router.post("/link", linkLimiter, asyncHandler(async (req, res) => {
    requireAvailable();
    const { token, expiresAt } = await links.createLinkToken(
      pool, req.auth.user.id, telegramConfig.linkTtlMinutes,
    );
    res.status(201).json({
      url: `https://t.me/${telegramConfig.username}?start=${token}`,
      expiresAt,
    });
  }));

  router.delete("/", asyncHandler(async (req, res) => {
    requireAvailable();
    await links.unlinkUser(pool, req.auth.user.id);
    res.json({ available: true, linked: false, linkedAt: null });
  }));

  return router;
}

module.exports = { createTelegramRouter };
