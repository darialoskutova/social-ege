"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const cookieParser = require("cookie-parser");
const express = require("express");
const { createAdminRouter } = require("../admin/router");
const { HttpError } = require("../lib/http-error");

const ADMIN_TOKEN = "attempt-admin-token-00000000000000000000";
const STUDENT_TOKEN = "attempt-student-token-000000000000000000";

function tokenHash(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
function config() {
  return { enabled: true, secureCookie: false, isProduction: false, cookieName: "social_ege_session", sessionTtlHours: 168, allowedOrigins: new Set(["https://social-ege.example"]) };
}

function attemptRow(overrides = {}) {
  return {
    id: 41, user_id: 1, topic_key: "pol29", test_key: "test-29",
    score: 1, max_score: 2, percentage: 50,
    submitted_answers: { q1: ["Ответ ученика"] }, incorrect_question_ids: ["q1"],
    test_version: 2,
    result_snapshot: { questionResults: { q1: { isCorrect: false, submittedAnswers: ["Ответ ученика"], acceptedAnswers: ["Верный ответ"] } } },
    submitted_at: new Date("2026-10-15T10:00:00Z"), attempt_number: 2,
    ...overrides,
  };
}

function poolFixture(rows = [attemptRow()]) {
  const sessions = new Map([
    [tokenHash(ADMIN_TOKEN), { id: 9, login: "teacher", display_name: "Дарья", role: "admin" }],
    [tokenHash(STUDENT_TOKEN), { id: 1, login: "student", display_name: "Ученица", role: "student" }],
  ]);
  const completedLessons = new Set();
  let lessonNote = "";
  const auditLog = [];
  const submissionDate = new Date("2026-11-26T14:00:00Z");
  async function query(sql, values = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(normalized)) return {};
    if (normalized.includes("FROM auth_sessions AS s")) return { rows: sessions.has(values[0]) ? [sessions.get(values[0])] : [] };
    if (normalized.startsWith("SELECT id, user_id, topic_key") && normalized.includes("FROM test_attempts")) {
      return { rows: rows.filter((row) => String(row.id) === String(values[0]) && String(row.user_id) === String(values[1])) };
    }
    if (normalized.startsWith("SELECT id, login, display_name") && normalized.includes("FROM users")) {
      return { rows: String(values[0]) === "1" ? [{ id: 1, login: "student", display_name: "Ученица", first_name: "Ученица", last_name: "", middle_name: null, account_status: "active", created_at: new Date(), last_login_at: null, activated_at: null, disabled_at: null, archived_at: null }] : [] };
    }
    if (normalized.startsWith("SELECT s.id, s.user_id, s.topic_key") || normalized.startsWith("SELECT s.id, s.user_id, s.mock_id")) return { rows: [] };
    if (normalized.startsWith("SELECT id FROM users")) return { rows: String(values[0]) === "1" ? [{ id: 1 }] : [] };
    if (normalized.startsWith("SELECT topic_key, test_completed_at")) return {
      rows: [{ topic_key: "pol29", test_completed_at: submissionDate, homework_submitted_at: submissionDate, updated_at: submissionDate }],
    };
    if (normalized.startsWith("SELECT topic_key FROM student_lesson_checkmarks")) {
      return { rows: [...completedLessons].map((key) => ({ topic_key: key })) };
    }
    if (normalized.startsWith("SELECT body FROM student_next_lesson_notes")) {
      assert.equal(String(values[0]), "1");
      return { rows: lessonNote ? [{ body: lessonNote }] : [] };
    }
    if (normalized.startsWith("INSERT INTO student_next_lesson_notes")) {
      assert.equal(String(values[0]), "1");
      lessonNote = values[1];
      return { rowCount: 1 };
    }
    if (normalized.startsWith("DELETE FROM student_next_lesson_notes")) {
      assert.equal(String(values[0]), "1");
      lessonNote = "";
      return { rowCount: 1 };
    }
    if (normalized.startsWith("INSERT INTO student_lesson_checkmarks")) {
      assert.deepEqual([String(values[0]), values[2]], ["1", "9"]);
      if (completedLessons.has(values[1])) return { rowCount: 0 };
      completedLessons.add(values[1]);
      return { rowCount: 1 };
    }
    if (normalized.startsWith("DELETE FROM student_lesson_checkmarks")) {
      assert.equal(String(values[0]), "1");
      return { rowCount: Number(completedLessons.delete(values[1])) };
    }
    if (normalized.startsWith("INSERT INTO audit_log")) {
      auditLog.push(values);
      return { rowCount: 1 };
    }
    if (normalized.startsWith("SELECT id, topic_key, test_key") && normalized.includes("ROW_NUMBER()")) return { rows };
    throw new Error(`Unexpected query: ${normalized}`);
  }
  return { query, auditLog, async connect() { return { query, release() {} }; } };
}

async function fixture(rows = [attemptRow()]) {
  const versions = [];
  const testService = {
    async getHistoricalTest(pool, testId, version) {
      versions.push({ testId, version });
      if (version === 99) return null;
      return { questions: [{ id: "q1", number: 1, type: "text", prompt: "Исторический текст вопроса", options: [], explanation: "Короткое пояснение" }] };
    },
  };
  const studyPlanService = { async getStudyPlan() { return { plan: null, events: [], nextLesson: null }; } };
  const app = express(); app.use(express.json()); app.use(cookieParser());
  const pool = poolFixture(rows);
  app.use("/api/admin", createAdminRouter(pool, config(), { directory: "/tmp/not-used", maxBytes: 1024 }, studyPlanService, testService));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) { res.status(error.status).json({ error: { code: error.code, message: error.message } }); return; }
    next(error);
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  return { versions, auditLog: pool.auditLog, baseUrl: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

function request(context, path, token) {
  return fetch(`${context.baseUrl}${path}`, { headers: token ? { cookie: `social_ege_session=${token}` } : {} });
}

test("attempt details require an authenticated admin", async (t) => {
  const context = await fixture(); t.after(context.close);
  assert.equal((await request(context, "/api/admin/students/1/test-attempts/41")).status, 401);
  assert.equal((await request(context, "/api/admin/students/1/test-attempts/41", STUDENT_TOKEN)).status, 403);
});

test("attempt detail is ownership-scoped and rejects IDOR", async (t) => {
  const context = await fixture(); t.after(context.close);
  assert.equal((await request(context, "/api/admin/students/2/test-attempts/41", ADMIN_TOKEN)).status, 404);
});

test("attempt detail uses the exact historical test version", async (t) => {
  const context = await fixture(); t.after(context.close);
  const response = await request(context, "/api/admin/students/1/test-attempts/41", ADMIN_TOKEN);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(context.versions, [{ testId: "test-29", version: 2 }]);
  assert.equal(payload.attempt.questions[0].prompt, "Исторический текст вопроса");
});

test("attempt detail returns student answer, correct answer and result read-only", async (t) => {
  const context = await fixture(); t.after(context.close);
  const payload = await (await request(context, "/api/admin/students/1/test-attempts/41", ADMIN_TOKEN)).json();
  const question = payload.attempt.questions[0];
  assert.deepEqual(question.studentAnswers, ["Ответ ученика"]);
  assert.deepEqual(question.correctAnswers, ["Верный ответ"]);
  assert.equal(question.isCorrect, false);
  assert.equal(question.explanation, "Короткое пояснение");
});

test("attempt detail endpoint has no mutation method", async (t) => {
  const context = await fixture(); t.after(context.close);
  const response = await fetch(`${context.baseUrl}/api/admin/students/1/test-attempts/41`, {
    method: "PATCH",
    headers: { cookie: `social_ege_session=${ADMIN_TOKEN}`, origin: "https://social-ege.example", "content-type": "application/json" },
    body: JSON.stringify({ score: 100, submittedAnswers: { q1: ["подмена"] } }),
  });
  assert.equal(response.status, 404);
});

test("pre-007 attempt degrades honestly without inventing answer details", async (t) => {
  const context = await fixture([attemptRow({ test_version: null, result_snapshot: null })]); t.after(context.close);
  const payload = await (await request(context, "/api/admin/students/1/test-attempts/41", ADMIN_TOKEN)).json();
  assert.equal(payload.attempt.detailsAvailable, false);
  assert.deepEqual(payload.attempt.questions, []);
  assert.match(payload.message, /старой попытки/);
  assert.deepEqual(context.versions, []);
});

test("missing historical version is reported instead of using the current test", async (t) => {
  const context = await fixture([attemptRow({ test_version: 99 })]); t.after(context.close);
  const payload = await (await request(context, "/api/admin/students/1/test-attempts/41", ADMIN_TOKEN)).json();
  assert.equal(payload.attempt.detailsAvailable, false);
  assert.match(payload.message, /Версия теста/);
});

test("student details list contains titles, sections and chronological attempt numbers", async (t) => {
  const rows = [attemptRow({ id: 42, submitted_at: new Date("2026-10-16T10:00:00Z"), attempt_number: 3 }), attemptRow()];
  const context = await fixture(rows); t.after(context.close);
  const response = await request(context, "/api/admin/students/1/details", ADMIN_TOKEN);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.tests[0].title, "Политика. Политическая деятельность");
  assert.equal(payload.tests[0].sectionId, "politics");
  assert.equal(payload.tests[0].attemptNumber, 3);
});

function markLesson(context, completed, { token = ADMIN_TOKEN, origin = "https://social-ege.example", studentId = "1", topicId = "law56" } = {}) {
  return fetch(`${context.baseUrl}/api/admin/students/${studentId}/lesson-checklist/${topicId}`, {
    method: "PUT",
    headers: { cookie: token ? `social_ege_session=${token}` : "", origin, "content-type": "application/json" },
    body: JSON.stringify({ completed }),
  });
}

test("teacher lesson ticks persist independently of submission timestamps and repeated saves are idempotent", async (t) => {
  const context = await fixture(); t.after(context.close);
  const details = async () => (await request(context, "/api/admin/students/1/details", ADMIN_TOKEN)).json();
  const initial = await details();
  assert.deepEqual(initial.completedLessonTopics, []);
  assert.equal(initial.progress.length, 1);
  for (const completed of [true, true, false, false]) {
    const response = await markLesson(context, completed);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { topicId: "law56", completed });
    const current = await details();
    assert.deepEqual(current.completedLessonTopics, completed ? ["law56"] : []);
    assert.deepEqual(current.progress, initial.progress);
    assert.deepEqual(current.tests, initial.tests);
  }
  assert.deepEqual(context.auditLog.map((values) => JSON.parse(values[4])), [
    { topicId: "law56", completed: true }, { topicId: "law56", completed: false },
  ]);
});

test("teacher lesson ticks reject invalid sessions, origin, student, topic and mark", async (t) => {
  const context = await fixture(); t.after(context.close);
  assert.equal((await markLesson(context, true, { token: null })).status, 401);
  assert.equal((await markLesson(context, true, { token: STUDENT_TOKEN })).status, 403);
  assert.equal((await markLesson(context, true, { origin: "https://other.example" })).status, 403);
  assert.equal((await markLesson(context, true, { studentId: "2" })).status, 404);
  assert.equal((await markLesson(context, true, { topicId: "not-a-topic" })).status, 404);
  assert.equal((await markLesson(context, "true")).status, 400);
  assert.deepEqual(context.auditLog, []);
});

test("teacher can save and clear one private note in a student's card", async (t) => {
  const context = await fixture(); t.after(context.close);
  const note = (body, token = ADMIN_TOKEN, id = "1") => fetch(`${context.baseUrl}/api/admin/students/${id}/next-lesson-note`, {
    method: "PUT",
    headers: {
      ...(token ? { cookie: `social_ege_session=${token}` } : {}),
      origin: "https://social-ege.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ body }),
  });
  const details = () => request(context, "/api/admin/students/1/details", ADMIN_TOKEN).then((response) => response.json());
  assert.equal((await details()).nextLessonNote, "");
  assert.equal((await note("Часть 2", null)).status, 401);
  assert.equal((await note("Часть 2", STUDENT_TOKEN)).status, 403);
  assert.equal((await request(context, "/api/admin/students/1/details", STUDENT_TOKEN)).status, 403);
  assert.equal((await note("Часть 2", ADMIN_TOKEN, "2")).status, 404);
  assert.equal((await note("а".repeat(501))).status, 400);
  for (const body of ["Разобрать задание 18", "Повторить признаки\nПроверить примеры", ""]) {
    const saved = await note(` ${body} `);
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get("cache-control"), "no-store");
    assert.deepEqual(await saved.json(), { nextLessonNote: body });
    assert.equal((await details()).nextLessonNote, body);
  }
});
