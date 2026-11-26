"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const cookieParser = require("cookie-parser");
const express = require("express");
const { createAdminRouter, reviewSchema } = require("../admin/router");
const { createLearningRouter } = require("../learning/router");
const { HttpError } = require("../lib/http-error");
const progressHub = require("../progress-hub/service");

const ROOT = path.resolve(__dirname, "../..");
const migration = fs.readFileSync(path.join(ROOT, "backend/migrations/015_student_progress_hub.sql"), "utf8");
const index = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const cabinetCss = fs.readFileSync(path.join(ROOT, "cabinet.css"), "utf8");
const adminJs = fs.readFileSync(path.join(ROOT, "admin/admin.js"), "utf8");

function overviewPool({ testCompleted = true, testPercent = 80, scorePercent = null, scoreRevision = 1, currentRevision = 1 } = {}) {
  return { async query(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (normalized.startsWith("SELECT topic_key, test_completed_at")) {
      return { rows: [{ topic_key: "soc1", test_completed_at: testCompleted ? new Date() : null, homework_submitted_at: new Date() }] };
    }
    if (normalized.includes("DISTINCT ON (topic_key) topic_key, percentage")) {
      return { rows: testCompleted ? [{ topic_key: "soc1", percentage: String(testPercent) }] : [] };
    }
    if (normalized.includes("FROM homework_submissions") && !normalized.includes("homework_review_scores")) {
      return { rows: [{ id: 10, topic_key: "soc1", status: "submitted", file_revision: currentRevision }] };
    }
    if (normalized.includes("FROM homework_review_scores")) {
      return { rows: scorePercent === null ? [] : [{ topic_key: "soc1", submission_id: 10, file_revision: scoreRevision, score_percent: scorePercent, reviewed_at: new Date() }] };
    }
    if (normalized.startsWith("SELECT (SELECT COUNT(*) FROM learning_errors")) {
      return { rows: [{ active_errors: 0, active_recommendations: 0, oral_known: 0, favorites: 0 }] };
    }
    throw new Error(`Unexpected query: ${normalized}`);
  } };
}

test("oral review import contains the exact 142 questions across 42 source topics", () => {
  const payload = progressHub.oralPayload;
  assert.equal(payload.questionCount, 142);
  assert.equal(payload.topicCount, 42);
  assert.equal(payload.questions.length, 142);
  assert.equal(payload.topics.length, 42);
  assert.deepEqual(payload.sources.map((source) => source.questionCount), [49, 48, 45]);
  assert.deepEqual(payload.sources.map(({ sectionId }) => payload.questions.filter((q) => q.sectionId === sectionId).length), [49, 48, 45]);
  assert.deepEqual(payload.sources.map(({ sectionId }) => payload.topics.filter((topic) => topic.sectionId === sectionId).length), [14, 14, 14]);
  assert.equal(new Set(payload.questions.map((question) => question.id)).size, 142);
  assert.ok(payload.questions.every((question) => question.question.trim() && question.lesson >= 1 && question.lesson <= 42));
});

test("the three original DOCX sources are byte-stable and exposed only through protected API URLs", () => {
  for (const source of progressHub.oralPayload.sources) {
    const filename = path.join(ROOT, "backend/oral-review/source", source.filename);
    const hash = crypto.createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
    assert.equal(hash, source.sha256);
    assert.doesNotMatch(index, new RegExp(source.filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(index, /progress-hub\/oral/);
  assert.doesNotMatch(index, /backend\/oral-review\/source/);
});

test("migration 015 is additive and keeps score history tied to submission revision", () => {
  for (const table of ["homework_review_scores", "learning_errors", "student_recommendations", "oral_question_statuses", "user_favorites"]) {
    assert.match(migration, new RegExp(`CREATE TABLE ${table}`));
  }
  assert.match(migration, /UNIQUE \(submission_id, file_revision\)/);
  assert.match(migration, /score_percent BETWEEN 0 AND 100/);
  assert.match(migration, /PRIMARY KEY \(user_id, entity_type, entity_key\)/);
  assert.doesNotMatch(migration, /^\s*(?:DROP|TRUNCATE|DELETE|UPDATE|ALTER)\b/im);
});

test("second-part percentage accepts every boundary value and rejects invalid or fractional scores", () => {
  for (const scorePercent of [0, 1, 50, 99, 100]) {
    const result = reviewSchema.safeParse({ status: "accepted", teacherComment: "", scorePercent, errors: [] });
    assert.equal(result.success, true, `expected ${scorePercent} to be accepted`);
  }
  for (const scorePercent of [-1, 1.5, 101]) {
    const result = reviewSchema.safeParse({ status: "accepted", teacherComment: "", scorePercent, errors: [] });
    assert.equal(result.success, false, `expected ${scorePercent} to be rejected`);
  }
});

test("every allowed second-part score contributes proportionally without changing the first-part weight", async () => {
  const expected = new Map([[0, 50], [1, 50.5], [50, 75], [99, 99.5], [100, 100]]);
  for (const [scorePercent, topicPercent] of expected) {
    const result = await progressHub.getOverview(overviewPool({ scorePercent }), "1");
    const topic = result.topicProgress.find((item) => item.topicId === "soc1");
    assert.equal(topic.progressPercent, topicPercent);
    assert.equal(topic.testPercent, 80);
    assert.equal(topic.homeworkScorePercent, scorePercent);
  }
  const onlyHomework = await progressHub.getOverview(overviewPool({ testCompleted: false, scorePercent: 100 }), "1");
  assert.equal(onlyHomework.topicProgress.find((item) => item.topicId === "soc1").progressPercent, 50);
});

test("a new unreviewed file revision keeps the previous score as history without pretending the current revision was reviewed", async () => {
  const result = await progressHub.getOverview(overviewPool({ scorePercent: 55, scoreRevision: 1, currentRevision: 2 }), "1");
  const topic = result.topicProgress.find((item) => item.topicId === "soc1");
  assert.equal(topic.homeworkRevision, 2);
  assert.equal(topic.homeworkScoredRevision, 1);
  assert.equal(topic.homeworkScorePercent, 55);
  assert.equal(topic.homeworkStatus, "submitted");
  assert.match(index, /\u041d\u0430 \u043f\u0440\u043e\u0432\u0435\u0440\u043a\u0435 \u00b7 \u043f\u0440\u0435\u0434\u044b\u0434\u0443\u0449\u0430\u044f/);
});

test("legacy homework without a score remains valid and receives no invented percentage", async () => {
  const result = await progressHub.getOverview(overviewPool({ scorePercent: null }), "1");
  const topic = result.topicProgress.find((item) => item.topicId === "soc1");
  assert.equal(topic.homeworkScorePercent, null);
  assert.equal(topic.progressPercent, 50);
  assert.equal(result.secondPartAverage, null);
});

test("overview preserves the 50/50 topic weight and makes reviewed homework proportional", async () => {
  const pool = { async query(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (normalized.startsWith("SELECT topic_key, test_completed_at")) {
      return { rows: [
        { topic_key: "soc1", test_completed_at: new Date(), homework_submitted_at: new Date() },
        { topic_key: "soc2", test_completed_at: new Date(), homework_submitted_at: null },
      ] };
    }
    if (normalized.includes("DISTINCT ON (topic_key) topic_key, percentage")) {
      return { rows: [{ topic_key: "soc1", percentage: "80" }, { topic_key: "soc2", percentage: "70" }] };
    }
    if (normalized.includes("FROM homework_submissions") && !normalized.includes("homework_review_scores")) {
      return { rows: [{ id: 10, topic_key: "soc1", status: "accepted", file_revision: 2 }] };
    }
    if (normalized.includes("FROM homework_review_scores")) {
      return { rows: [{ topic_key: "soc1", submission_id: 10, file_revision: 2, score_percent: 60, reviewed_at: new Date() }] };
    }
    if (normalized.startsWith("SELECT (SELECT COUNT(*) FROM learning_errors")) {
      return { rows: [{ active_errors: 2, active_recommendations: 1, oral_known: 7, favorites: 3 }] };
    }
    throw new Error(`Unexpected query: ${normalized}`);
  } };
  const result = await progressHub.getOverview(pool, "1");
  assert.equal(result.firstPartAverage, 75);
  assert.equal(result.secondPartAverage, 60);
  assert.equal(result.topicProgress.find((topic) => topic.topicId === "soc1").progressPercent, 80);
  assert.equal(result.topicProgress.find((topic) => topic.topicId === "soc2").progressPercent, 50);
  assert.equal(result.overallPercent, 2);
  assert.equal(result.sectionProgress.find((section) => section.id === "sociology").percent, 9);
});

test("an unreviewed homework never becomes 100 percent", async () => {
  const pool = { async query(sql) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (normalized.startsWith("SELECT topic_key, test_completed_at")) return { rows: [{ topic_key: "soc1", test_completed_at: null, homework_submitted_at: new Date() }] };
    if (normalized.includes("DISTINCT ON (topic_key) topic_key, percentage")) return { rows: [] };
    if (normalized.includes("FROM homework_submissions") && !normalized.includes("homework_review_scores")) return { rows: [{ id: 10, topic_key: "soc1", status: "submitted", file_revision: 1 }] };
    if (normalized.includes("FROM homework_review_scores")) return { rows: [] };
    if (normalized.startsWith("SELECT (SELECT COUNT(*) FROM learning_errors")) return { rows: [{ active_errors: 0, active_recommendations: 0, oral_known: 0, favorites: 0 }] };
    throw new Error(`Unexpected query: ${normalized}`);
  } };
  const result = await progressHub.getOverview(pool, "1");
  const topic = result.topicProgress.find((item) => item.topicId === "soc1");
  assert.equal(topic.homeworkStatus, "submitted");
  assert.equal(topic.homeworkScorePercent, null);
  assert.equal(topic.progressPercent, 0);
});

test("repeated automatic mistakes use one owner-scoped upsert and reopen the journal item", async () => {
  const calls = [];
  const client = { async query(sql, values) { calls.push({ sql: sql.replace(/\s+/g, " ").trim(), values }); return { rows: [] }; } };
  await progressHub.recordTestErrors(client, {
    userId: "7", attemptId: "41", topicId: "soc1", testId: "test-01",
    scored: {
      test: { questions: [{ id: "test-01-q-001", number: 1, prompt: "Вопрос" }] },
      questionResults: { "test-01-q-001": { isCorrect: false, submittedAnswers: ["1"], acceptedAnswers: ["2"] } },
    },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /ON CONFLICT \(user_id, source_type, source_key\)/);
  assert.match(calls[0].sql, /occurrence_count = learning_errors\.occurrence_count \+ 1/);
  assert.match(calls[0].sql, /status = 'active'/);
  assert.deepEqual(calls[0].values.slice(0, 3), ["7", "test-01:test-01-q-001", "41"]);
});

test("student mutations remain scoped by the authenticated owner id", async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql: sql.replace(/\s+/g, " ").trim(), values });
    return { rows: [{ id: 5, source_type: "test", section_id: "human_society", topic_key: "soc1", ege_task_number: 1, title: "Ошибка", question_text: "", student_answer: [], correct_answer: [], teacher_comment: "", occurrence_count: 1, status: "resolved", first_seen_at: new Date(), last_seen_at: new Date(), resolved_at: new Date() }] };
  } };
  await progressHub.setErrorStatus(pool, "17", "5", "resolved");
  assert.match(calls[0].sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(calls[0].values.slice(0, 2), ["5", "17"]);
});

test("errors and recommendations are selected and updated only within the authenticated student scope", async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql: sql.replace(/\s+/g, " ").trim(), values });
    if (sql.includes("FROM learning_errors")) return { rows: [] };
    if (sql.includes("UPDATE student_recommendations")) return { rows: [] };
    throw new Error("unexpected query");
  } };
  assert.deepEqual(await progressHub.getErrors(pool, "student-a"), []);
  assert.match(calls[0].sql, /WHERE user_id = \$1/);
  assert.deepEqual(calls[0].values, ["student-a"]);
  await assert.rejects(
    progressHub.setRecommendationStatus(pool, "student-a", "9", "completed"),
    (error) => error instanceof HttpError && error.status === 404,
  );
  assert.match(calls[1].sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(calls[1].values.slice(0, 2), ["9", "student-a"]);
});

test("oral checklist writes a stable question status for the current user and can clear it", async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql: sql.replace(/\s+/g, " ").trim(), values });
    if (sql.startsWith("INSERT INTO oral_question_statuses")) return { rows: [{ question_key: values[1], status: values[2], updated_at: new Date() }] };
    if (sql.startsWith("DELETE FROM oral_question_statuses")) return { rows: [] };
    throw new Error("unexpected query");
  } };
  const questionId = progressHub.oralPayload.questions[0].id;
  assert.equal((await progressHub.setOralStatus(pool, "student-a", questionId, "known")).status, "known");
  assert.deepEqual(calls[0].values, ["student-a", questionId, "known"]);
  assert.equal((await progressHub.setOralStatus(pool, "student-b", questionId, null)).status, null);
  assert.deepEqual(calls[1].values, ["student-b", questionId]);
  await assert.rejects(progressHub.setOralStatus(pool, "student-a", "oral-soc-99-99", "known"), /\u0412\u043e\u043f\u0440\u043e\u0441 \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d/);
});

test("favorites use owner-scoped universal keys, ignore duplicates and delete only for the current user", async () => {
  const calls = [];
  const pool = { async query(sql, values) { calls.push({ sql: sql.replace(/\s+/g, " ").trim(), values }); return { rows: [] }; } };
  const questionId = progressHub.oralPayload.questions[0].id;
  await progressHub.addFavorite(pool, "student-a", "oral_question", questionId, {}, {});
  await progressHub.addFavorite(pool, "student-a", "oral_question", questionId, {}, {});
  await progressHub.removeFavorite(pool, "student-b", "oral_question", questionId);
  assert.match(calls[0].sql, /ON CONFLICT DO NOTHING/);
  assert.deepEqual(calls[0].values, ["student-a", "oral_question", questionId]);
  assert.deepEqual(calls[1].values, ["student-a", "oral_question", questionId]);
  assert.match(calls[2].sql, /WHERE user_id = \$1 AND entity_type = \$2 AND entity_key = \$3/);
  assert.deepEqual(calls[2].values, ["student-b", "oral_question", questionId]);
});

test("progress and oral source endpoints reject anonymous access before reading private data", async (t) => {
  const pool = { async query(sql) {
    if (sql.includes("FROM auth_sessions AS s")) return { rows: [] };
    throw new Error("private query must not run without a session");
  } };
  const config = { isProduction: false, cookieName: "social_ege_session", allowedOrigins: new Set(["https://social-ege.example"]) };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/learning", createLearningRouter(pool, config, {}));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) { res.status(error.status).json({ error: { code: error.code } }); return; }
    next(error);
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/learning`;
  assert.equal((await fetch(`${base}/progress-hub`)).status, 401);
  assert.equal((await fetch(`${base}/progress-hub/oral/files/sociology`)).status, 401);
  assert.equal((await fetch(`${base}/progress-hub/errors/1`, { method: "PATCH", headers: { "content-type": "application/json", origin: "https://social-ege.example" }, body: JSON.stringify({ status: "resolved" }) })).status, 401);
});

test("progress API enforces admin-only recommendations and isolates personal student state", async (t) => {
  const origin = "https://social-ege.example";
  const credentials = {
    studentA: { token: crypto.randomBytes(32).toString("base64url"), id: 1, role: "student" },
    studentB: { token: crypto.randomBytes(32).toString("base64url"), id: 2, role: "student" },
    admin: { token: crypto.randomBytes(32).toString("base64url"), id: 3, role: "admin" },
  };
  const sessions = new Map(Object.entries(credentials).map(([login, user]) => [
    crypto.createHash("sha256").update(user.token).digest("hex"),
    { id: user.id, login, display_name: login, role: user.role },
  ]));
  const db = overviewPool({ testCompleted: false });
  const recommendations = [];
  const oralMarks = new Map();
  const favoriteRows = new Map();
  const pool = { async query(sql, values) {
    const query = sql.replace(/\s+/g, " ").trim();
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(query)) return { rows: [] };
    if (query.includes("FROM auth_sessions AS s")) return { rows: [sessions.get(values[0])].filter(Boolean) };
    if (query.startsWith("SELECT id FROM users")) return { rows: [{ id: values[0] }] };
    if (query.startsWith("INSERT INTO audit_log")) return { rows: [] };
    if (query.startsWith("INSERT INTO student_recommendations")) {
      const [user_id, body, entity_type, entity_key] = values;
      const row = { id: 1, user_id, body, entity_type, entity_key, status: "active", author_name: "Дарья", created_at: new Date() };
      recommendations.push(row);
      return { rows: [row] };
    }
    if (query.includes("FROM student_recommendations AS r")) {
      return { rows: recommendations.filter((row) => row.user_id === values[0]) };
    }
    if (query.startsWith("UPDATE student_recommendations")) {
      const row = recommendations.find((entry) => String(entry.id) === values[0] && entry.user_id === values[1]);
      if (!row) return { rows: [] };
      row.status = values[2];
      row.completed_at = new Date();
      return { rows: [row] };
    }
    if (query.startsWith("INSERT INTO oral_question_statuses")) {
      const [user_id, question_key, status] = values;
      const row = { user_id, question_key, status, updated_at: new Date() };
      oralMarks.set(`${user_id}:${question_key}`, row);
      return { rows: [row] };
    }
    if (query.startsWith("SELECT question_key, status")) {
      return { rows: [...oralMarks.values()].filter((row) => row.user_id === values[0]) };
    }
    if (query.startsWith("INSERT INTO user_favorites")) {
      const [user_id, entity_type, entity_key] = values;
      const key = values.join(":");
      if (!favoriteRows.has(key)) favoriteRows.set(key, { user_id, entity_type, entity_key, created_at: new Date() });
      return { rows: [] };
    }
    if (query.startsWith("DELETE FROM user_favorites")) {
      favoriteRows.delete(values.join(":"));
      return { rows: [] };
    }
    if (query.startsWith("SELECT entity_type, entity_key")) {
      return { rows: [...favoriteRows.values()].filter((row) => row.user_id === values[0]) };
    }
    if (query.startsWith("SELECT id, source_type") && query.includes("FROM learning_errors")) return { rows: [] };
    return db.query(sql, values);
  }, async connect() { return { query: this.query, release() {} }; } };
  const config = { enabled: true, isProduction: false, cookieName: "session", allowedOrigins: new Set([origin]) };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/admin", createAdminRouter(pool, config, {}));
  app.use("/api/learning", createLearningRouter(pool, config, {}));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: { code: error.code } });
    next(error);
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  function request(path, user, method = "GET", body) {
    return fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { cookie: `session=${user.token}`, origin, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const create = "/admin/students/1/recommendations";
  const recommendation = { body: "Повторить тему", entityType: "topic", entityKey: "soc1" };
  assert.equal((await request(create, credentials.studentA, "POST", recommendation)).status, 403);
  assert.equal((await request(create, credentials.admin, "POST", recommendation)).status, 201);
  const hub = "/learning/progress-hub";
  const owner = await request(hub, credentials.studentA);
  assert.equal(owner.status, 200);
  assert.equal((await owner.json()).recommendations[0].author, "Дарья");
  const other = await request(hub, credentials.studentB);
  assert.equal(other.status, 200);
  assert.deepEqual((await other.json()).recommendations, []);
  const file = await request(`${hub}/oral/files/sociology`, credentials.studentA);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("cache-control"), "private, no-store");
  const hash = crypto.createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
  assert.equal(hash, progressHub.oralPayload.sources[0].sha256);
  assert.equal((await request(`${hub}/oral/files/sociology`, credentials.admin)).status, 403);
  assert.equal((await request(`${hub}/recommendations/1`, credentials.studentB, "PATCH", { status: "completed" })).status, 404);
  assert.equal((await request(`${hub}/recommendations/1`, credentials.studentA, "PATCH", { status: "completed" })).status, 200);
  const forAdmin = await request("/admin/students/1/progress-hub", credentials.admin);
  assert.equal(forAdmin.status, 200);
  assert.equal((await forAdmin.json()).recommendations[0].status, "completed");

  const questionId = progressHub.oralPayload.questions[0].id;
  const oralRoute = `${hub}/oral/${questionId}`;
  assert.equal((await request(oralRoute, credentials.studentA, "PUT", { status: "known" })).status, 200);
  assert.equal((await request(oralRoute, credentials.studentB, "PUT", { status: "repeat" })).status, 200);
  const favorite = { entityType: "oral_question", entityKey: questionId };
  assert.equal((await request(`${hub}/favorites`, credentials.studentA, "POST", favorite)).status, 201);
  assert.equal((await request(`${hub}/favorites`, credentials.studentA, "POST", favorite)).status, 201);
  const favoriteRoute = `${hub}/favorites/oral_question/${questionId}`;
  assert.equal((await request(favoriteRoute, credentials.studentB, "DELETE")).status, 204);
  const ownerState = await (await request(hub, credentials.studentA)).json();
  const otherState = await (await request(hub, credentials.studentB)).json();
  assert.equal(ownerState.oral.statuses[questionId].status, "known");
  assert.equal(otherState.oral.statuses[questionId].status, "repeat");
  assert.equal(ownerState.favorites.length, 1);
  assert.deepEqual(otherState.favorites, []);
  assert.equal((await request(favoriteRoute, credentials.studentA, "DELETE")).status, 204);
  assert.equal((await (await request(hub, credentials.studentA)).json()).favorites.length, 0);
});

test("frontend exposes one progress section, responsive tabs, favorites and existing teacher messages", () => {
  assert.equal((index.match(/data-page="progress"/g) || []).length, 1);
  assert.deepEqual([...index.matchAll(/data-progress-tab="([^"]+)"/g)].map((match) => match[1]), ["overview", "errors", "oral"]);
  assert.match(index, /id="teacherMessageForm"/);
  assert.match(index, /data-progress-dialog="favorites"/);
  assert.match(index, /data-progress-dialog="recommendations"/);
  assert.match(index, /id="progressFavoriteQuestionForm"/);
  assert.match(index, /id="progressErrorSections"/);
  assert.doesNotMatch(index, /id="(?:progressErrorTopicFilter|oralStatusFilter|oralSourceLinks)"/);
  assert.match(index, />Повторить тему</);
  assert.match(index, /id="oralSectionSummary"/);
  assert.match(index, /id="oralRepeatOnly"/);
  assert.match(index, /Скоро появятся вопросы/);
  assert.match(index, /Дальше по плану/);
  assert.match(cabinetCss, /overflow-x:\s*auto/);
  assert.match(cabinetCss, /@media \(max-width: 620px\)/);
  assert.match(adminJs, /data-review-score/);
  assert.match(adminJs, /data-add-review-error/);
  assert.match(adminJs, /students\/\$\{recommendationButton\.dataset\.saveRecommendation\}\/recommendations/);
});

test("attempt review matches the signed-in owner and returns only wrong questions from the reviewed version", async (t) => {
  const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");
  const ownerToken = "review-owner-session-token-for-tests";
  const otherToken = "review-other-session-token-for-tests";
  const owners = new Map([[digest(ownerToken), 1], [digest(otherToken), 2]]);
  const rows = new Map([
    ["20", { test_key: "test-01", test_version: 3, result_snapshot: { questionResults: {
      known: { isCorrect: true }, wrong: { isCorrect: false }, omitted: { isCorrect: false },
    } } }],
    ["21", { test_key: "test-01", test_version: null, result_snapshot: null }],
    ["22", { test_key: "test-01", test_version: 2, result_snapshot: { questionResults: { wrong: { isCorrect: false } } } }],
  ]);
  const requestedVersions = [];
  const testService = {
    async getHistoricalPublicTest(pool, testId, version) {
      requestedVersions.push([testId, version]);
      return version === 2 ? null : { questions: [
        { id: "known", prompt: "Do not return this" },
        { id: "wrong", number: 2, type: "checkbox", prompt: "Historical prompt",
          options: ["Option A", "Option B"], image: { src: "test.png" },
          acceptedAnswers: ["internal key"] },
        { id: "unanswered-ungraded", prompt: "Do not return this either" },
      ] };
    },
  };
  const pool = { async query(sql, values) {
    if (sql.includes("FROM auth_sessions AS s")) {
      const id = owners.get(values[0]);
      return { rows: id ? [{ id, login: "test", display_name: "Student", role: "student" }] : [] };
    }
    assert.match(sql, /WHERE id = \$1 AND user_id = \$2/);
    const row = values[1] === "1" ? rows.get(values[0]) : null;
    return { rows: row ? [row] : [] };
  } };
  const config = { enabled: true, isProduction: false, cookieName: "session", allowedOrigins: new Set() };
  const app = express();
  app.use(cookieParser());
  app.use("/api/learning", createLearningRouter(pool, config, {}, undefined, testService));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) return res.sendStatus(error.status);
    next(error);
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (id, token) => fetch(`http://127.0.0.1:${server.address().port}/api/learning/test-attempts/${id}/review`, {
    headers: token ? { cookie: `session=${token}` } : {},
  });
  assert.equal((await request(20)).status, 401);
  assert.equal((await request(20, otherToken)).status, 404);
  const owner = await request(20, ownerToken);
  assert.equal(owner.status, 200);
  assert.equal(owner.headers.get("cache-control"), "no-store");
  assert.deepEqual(await owner.json(), { questions: [
    { id: "wrong", number: 2, type: "checkbox", prompt: "Historical prompt",
      options: ["Option A", "Option B"], image: { src: "test.png" } },
  ] });
  assert.deepEqual(await (await request(21, ownerToken)).json(), { questions: [] });
  assert.deepEqual(await (await request(22, ownerToken)).json(), { questions: [] });
  assert.deepEqual(requestedVersions, [["test-01", 3], ["test-01", 2]]);
});

test("admin review UI sends integer percent and multiple structured errors without creating another chat", () => {
  assert.match(adminJs, /scorePercent: scoreInput\.valueAsNumber/);
  assert.match(adminJs, /data-review-error-row/g);
  assert.match(adminJs, /api\("\/homework-submissions"\)/);
  assert.match(adminJs, /function detailWorks\(works\)[\s\S]*?workReviewButton\(work\)/);
  assert.match(adminJs, /workReviewMarkup\(work\)/);
  assert.match(adminJs, /fileRevision: work\.fileRevision/);
  assert.match(adminJs, /data-open-work-conversation/);
  assert.doesNotMatch(migration, /CREATE TABLE\s+(?:progress_)?messages/i);
});
