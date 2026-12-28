"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const { requireAuth, requireSecureTransport } = require("../auth/middleware");
const { asyncHandler } = require("../lib/async-handler");
const { HttpError } = require("../lib/http-error");

// Topic quizzes and the second part course. The file holds right answers, so it
// lives outside the web root and outside git (built by scripts/build-trainer-data.js).
const DEFAULT_FILE = path.resolve(__dirname, "../../data/trainer.json");

function createTrainerRouter(pool, config, { file = process.env.TRAINER_DATA_FILE || DEFAULT_FILE } = {}) {
  const router = express.Router();
  let loaded = null;
  const load = () => {
    loaded ||= fs.readFile(file).then((body) => {
      const { quizzes, course } = JSON.parse(body);
      if (!quizzes || !Array.isArray(course?.tasks)) throw new Error("Trainer data is incomplete");
      return { body, etag: `"${crypto.createHash("sha256").update(body).digest("hex").slice(0, 32)}"` };
    }).catch((error) => {
      loaded = null;
      console.error("Trainer data is not available", { name: error.name, code: error.code });
      throw new HttpError(503, "trainer_unavailable", "Квизы и курс временно недоступны");
    });
    return loaded;
  };

  router.use((req, res, next) => {
    // Kept only in the student's own browser and checked again on every visit.
    res.set({ "Cache-Control": "private, no-cache", Vary: "Cookie" });
    next();
  });
  router.use(requireSecureTransport(config), requireAuth(pool, config));
  router.get("/", asyncHandler(async (req, res) => {
    const { body, etag } = await load();
    res.set("ETag", etag);
    if (req.fresh) {
      res.status(304).end();
      return;
    }
    res.type("application/json").send(body);
  }));
  return router;
}

module.exports = { createTrainerRouter };
