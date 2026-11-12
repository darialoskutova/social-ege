"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const cookieParser = require("cookie-parser");
const express = require("express");
const { createLearningRouter } = require("../learning/router");
const { HttpError } = require("../lib/http-error");
const knowledgeService = require("../knowledge/service");
const { importKnowledge, readJson, reviewRows } = require("../scripts/knowledge-index");

const ROOT = path.resolve(__dirname, "../..");
const TOKEN = "knowledge-student-token-000000000000000";

function candidateRow() {
  return {
    id: "soc14-q02", topic_id: "soc14", topic_title: "Семья и брак", lesson: "14",
    material_id: 17, canonical_question: "Какие типы семьи выделены по численному составу? В чём их различие?",
    aliases: ["какие бывают семьи"], keywords: ["семья", "типы", "нуклеарная", "расширенная"],
    short_answer: ["Нуклеарная семья состоит из родителей и детей.", "Расширенная семья включает других родственников."],
    explanation: "Два типа различаются составом.", source_pages: [4],
  };
}

test("published checked Q&A is returned without internal criteria or paths", async () => {
  const pool = { async query(sql) {
    assert.match(sql, /m\.status = 'published'/);
    assert.match(sql, /m\.material_type = 'notes'/);
    return { rows: [candidateRow()] };
  } };
  const result = await knowledgeService.search(pool, "какие бывают семьи");
  assert.equal(result.mode, "answer");
  assert.equal(result.answer.id, "soc14-q02");
  assert.equal(result.answer.source.downloadUrl, "/api/learning/materials/17/file");
  assert.equal(Object.hasOwn(result.answer, "acceptanceCriteria"), false);
  assert.doesNotMatch(JSON.stringify(result), /(?:\/opt\/|\/var\/www\/|legacy_path|object_key)/);
});
test("fallback uses parameterized Russian FTS and returns a short protected fragment", async () => {
  const malicious = "ставка'; DROP TABLE users; --";
  let calls = 0;
  const pool = { async query(sql, values) {
    calls += 1;
    if (calls === 1) return { rows: [] };
    assert.match(sql, /plainto_tsquery\('russian', \$1\)/);
    assert.match(sql, /m\.status = 'published'/);
    assert.equal(sql.includes(malicious), false);
    assert.equal(values[0], malicious);
    return { rows: [{ id: "eco24:p2:c0", topic_id: "eco24", topic_title: "Деньги. Ценные бумаги", lesson: "24", page: 2, content: "Ключевая ставка влияет на стоимость кредитов и уровень спроса. ".repeat(12), material_id: 31 }] };
  } };
  const result = await knowledgeService.search(pool, malicious);
  assert.equal(result.mode, "fragments");
  assert.equal(result.fragments.length, 1);
  assert.ok(result.fragments[0].snippet.length <= 522);
  assert.equal(result.fragments[0].source.downloadUrl, "/api/learning/materials/31/file");
});

test("no Q&A and no indexed fragment produces an empty state", async () => {
  const pool = { async query() { return { rows: [] }; } };
  assert.equal((await knowledgeService.search(pool, "совсем отсутствующая формулировка")).mode, "empty");
});

test("014 migration is additive and creates Russian FTS indexes", () => {
  const sql = fs.readFileSync(path.join(ROOT, "backend/migrations/014_knowledge_search.sql"), "utf8");
  assert.match(sql, /CREATE TABLE knowledge_questions/);
  assert.match(sql, /CREATE TABLE knowledge_note_chunks/);
  assert.match(sql, /to_tsvector\('russian'/);
  assert.match(sql, /USING GIN\(search_vector\)/);
  assert.doesNotMatch(sql, /^\s*(?:DROP|TRUNCATE|DELETE)\b/im);
  assert.doesNotMatch(sql, /ALTER TABLE (?:users|materials|test_attempts|user_progress|auth_sessions)/i);
});

test("knowledge source contains checked questions and note-only OCR chunks", () => {
  const review = readJson("review-checklist.json");
  const notes = readJson("notes-index.json");
  assert.equal(reviewRows(review).length, 142);
  assert.equal(review.statistics.topics, 42);
  assert.equal(notes.statistics.topics, 42);
  assert.equal(notes.statistics.pages, 227);
  assert.ok(notes.chunks.length >= 400);
  assert.ok(notes.chunks.every((item) => item.id.startsWith(`${item.topicId}:p`) && item.content.length <= 1000));
  assert.equal(JSON.stringify(notes).includes("homework"), false);
  assert.equal(JSON.stringify(notes).includes("acceptanceCriteria"), false);
});

test("knowledge index import is idempotent and keeps stable record ids", async () => {
  const state = { questions: new Map(), chunks: new Map() };
  const client = { async query(sql, values = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (normalized.startsWith("SELECT pg_advisory")) return { rows: [] };
    if (normalized.startsWith("SELECT id, legacy_key")) return { rows: [{ id: 9, legacy_key: "topic:soc14:notes", topic_id: "soc14" }] };
    if (normalized.startsWith("INSERT INTO knowledge_questions")) { state.questions.set(values[0], values); return { rows: [] }; }
    if (normalized.startsWith("INSERT INTO knowledge_note_chunks")) { state.chunks.set(values[0], values); return { rows: [] }; }
    if (normalized.startsWith("DELETE FROM knowledge_questions")) {
      for (const id of state.questions.keys()) if (!values[0].includes(id)) state.questions.delete(id);
      return { rows: [] };
    }
    if (normalized.startsWith("DELETE FROM knowledge_note_chunks")) {
      for (const id of state.chunks.keys()) if (!values[0].includes(id)) state.chunks.delete(id);
      return { rows: [] };
    }
    throw new Error(`Unexpected query: ${normalized}`);
  } };
  const review = { sections: [{ topics: [{ id: "soc14", title: "Семья", lesson: "14", questions: [{ id: "soc14-q01", question: "Что такое семья?", aliases: [], keywords: ["семья"], shortAnswer: ["Малая группа."], explanation: "Определение.", source: { pages: [1] } }] }] }] };
  const notes = { chunks: [{ id: "soc14:p1:c0", topicId: "soc14", topicTitle: "Семья", subject: "soc", lesson: "14", page: 1, chunkIndex: 0, content: "Семья является малой группой." }] };
  await importKnowledge(client, review, notes);
  await importKnowledge(client, review, notes);
  assert.deepEqual([...state.questions.keys()], ["soc14-q01"]);
  assert.deepEqual([...state.chunks.keys()], ["soc14:p1:c0"]);
});

function hashToken(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

async function routerFixture() {
  let searches = 0;
  const pool = { async query(sql, values) {
    if (sql.includes("FROM auth_sessions AS s")) {
      return { rows: values[0] === hashToken(TOKEN) ? [{ id: 1, login: "student", display_name: "Ученица", role: "student" }] : [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const service = { async search(poolArgument, query, user) {
    searches += 1;
    assert.equal(poolArgument, pool);
    assert.equal(user.id, "1");
    return { mode: "empty", query };
  } };
  const config = { isProduction: false, cookieName: "social_ege_session", allowedOrigins: new Set(["https://social-ege.example"]) };
  const app = express();
  app.use(cookieParser());
  app.use("/api/learning", createLearningRouter(pool, config, {}, {}, {}, {}, {}, {}, service));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) { res.status(error.status).json({ error: { code: error.code } }); return; }
    next(error);
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)), searches: () => searches };
}

test("knowledge endpoint requires a valid server session and validates input", async (t) => {
  const context = await routerFixture();
  t.after(context.close);
  assert.equal((await fetch(`${context.baseUrl}/api/learning/knowledge/search?q=семья`)).status, 401);
  const authorized = await fetch(`${context.baseUrl}/api/learning/knowledge/search?q=${encodeURIComponent("семья и брак")}`, { headers: { cookie: `social_ege_session=${TOKEN}` } });
  assert.equal(authorized.status, 200);
  assert.equal((await authorized.json()).mode, "empty");
  assert.equal(context.searches(), 1);
  const tooShort = await fetch(`${context.baseUrl}/api/learning/knowledge/search?q=я`, { headers: { cookie: `social_ege_session=${TOKEN}` } });
  assert.equal(tooShort.status, 400);
  assert.equal(context.searches(), 1);
});
