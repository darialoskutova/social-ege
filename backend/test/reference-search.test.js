"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const cookieParser = require("cookie-parser");
const express = require("express");
const { createLearningRouter } = require("../learning/router");
const { HttpError } = require("../lib/http-error");
const referenceService = require("../reference/service");

const TOKEN = "reference-student-token-00000000000000";

test("term search prioritizes exact, related, morphological, and safe fuzzy matches", () => {
  const personality = referenceService.search("terms", "личность");
  assert.equal(personality.results[0].title, "Личность");
  assert.equal(personality.results[0].matchKind, "exact");
  assert.equal(personality.directId, personality.results[0].id);

  const family = referenceService.search("terms", "семья");
  assert.equal(family.results[0].title, "Семья");
  assert.ok(family.results.some((entry) => entry.title === "Семья (как социальный институт)"));

  const inflected = referenceService.search("terms", "семьи");
  assert.equal(inflected.results[0].title, "Семья");
  assert.equal(inflected.results[0].matchKind, "morphology");

  const bank = referenceService.search("terms", "центральный банк");
  assert.equal(bank.results[0].title, "Центральный банк (Банк России)");
  assert.equal(bank.results[0].matchKind, "exact");

  const typo = referenceService.search("terms", "централный банк");
  assert.equal(typo.results[0].title, "Центральный банк (Банк России)");
  assert.equal(typo.results[0].matchKind, "fuzzy");
  assert.equal(referenceService.search("terms", "абракадабра").results.length, 0);
});

test("plan aliases resolve exactly while the broad family query remains ambiguous", () => {
  assert.equal(referenceService.search("plans", "биосоциальная природа человека").results[0].title, "Биосоциальная природа человека");
  assert.equal(referenceService.search("plans", "социализация личности").results[0].title, "Социализация индивида");
  assert.equal(referenceService.search("plans", "типы семей").results[0].title, "Семья в современном обществе");
  const family = referenceService.search("plans", "семья");
  assert.equal(family.directId, null);
  assert.equal(family.ambiguous, true);
  assert.ok(family.results.length >= 2);
});

test("search responses contain summaries only and detail is fetched by stable id", () => {
  const result = referenceService.search("terms", "личность");
  assert.equal(Object.hasOwn(result.results[0], "items"), false);
  assert.equal(Object.hasOwn(result.results[0], "sourcePages"), false);
  const detail = referenceService.getTerm(result.results[0].id);
  assert.equal(detail.title, "Личность");
  assert.equal(detail.items.length, 4);
  assert.equal(referenceService.getTerm("term-0000000000000000"), null);
});

function hashToken(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

async function routerFixture() {
  const pool = { async query(sql, values) {
    if (sql.includes("FROM auth_sessions AS s")) {
      return { rows: values[0] === hashToken(TOKEN) ? [{ id: 1, login: "student", display_name: "Ученица", role: "student" }] : [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const config = { isProduction: false, cookieName: "social_ege_session", allowedOrigins: new Set(["https://social-ege.example"]) };
  const app = express();
  app.use(cookieParser());
  app.use("/api/learning", createLearningRouter(pool, config, {}, {}, {}, {}, {}, {}, {}, referenceService));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) { res.status(error.status).json({ error: { code: error.code } }); return; }
    next(error);
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("reference endpoints require a session and expose search plus individual details only", async (t) => {
  const context = await routerFixture();
  t.after(context.close);
  const query = encodeURIComponent("личность");
  assert.equal((await fetch(`${context.baseUrl}/api/learning/reference/search?mode=terms&q=${query}`)).status, 401);
  const headers = { cookie: `social_ege_session=${TOKEN}` };
  const searchResponse = await fetch(`${context.baseUrl}/api/learning/reference/search?mode=terms&q=${query}`, { headers });
  assert.equal(searchResponse.status, 200);
  const search = await searchResponse.json();
  assert.equal(search.results[0].title, "Личность");
  const detailResponse = await fetch(`${context.baseUrl}/api/learning/reference/terms/${search.results[0].id}`, { headers });
  assert.equal(detailResponse.status, 200);
  assert.equal((await detailResponse.json()).entry.items.length, 4);
  assert.equal((await fetch(`${context.baseUrl}/api/learning/reference/all`, { headers })).status, 404);
  assert.equal((await fetch(`${context.baseUrl}/api/learning/reference/search?mode=terms&q=я`, { headers })).status, 400);
});
