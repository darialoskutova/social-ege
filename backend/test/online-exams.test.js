"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const cookieParser = require("cookie-parser");
const express = require("express");
const { createExamAdminRouter, createExamRouter } = require("../exams/router");
const { PART1_MAX_TOTAL, PART2_MAX_TOTAL, scoreTask } = require("../exams/scoring");
const { parseVariant } = require("../exams/variant-schema");
const { HttpError } = require("../lib/http-error");
const { createExamPool } = require("./exam-memory-pool");

const ROOT = path.resolve(__dirname, "../..");
const ORIGIN = "https://exam.test";
const TOKENS = {
  teacher: "exam-teacher-token-00000000000000000000", masha: "exam-masha-token-0000000000000000000000", oleg: "exam-oleg-token-00000000000000000000000",
};
const USERS = [
  { id: 9, login: "teacher", display_name: "Преподаватель", role: "admin" },
  { id: 7, login: "masha", display_name: "Маша Петрова", role: "student" },
  { id: 8, login: "oleg", display_name: "Олег Смирнов", role: "student" },
];
// An invented variant: real tasks and keys never enter the repository.
const KEY = { 1: "25", 2: "135", 3: "12121", 4: "246", 5: "14", 6: "12112", 7: "356", 8: "125", 9: "23", 10: "134", 11: "126", 12: "45", 13: "21212", 14: "235", 15: "11222", 16: "146" };

function variant(id, sortOrder) {
  const matching = new Set([3, 6, 13, 15]);
  const max2 = { 17: 2, 18: 2, 19: 3, 20: 3, 21: 3, 22: 4, 23: 3, 24: 4, 25: 6 };
  return {
    id, title: `Пробник ${sortOrder}`, sourceLabel: "Учебный", sortOrder, durationMinutes: 210, answerKey: KEY,
    content: {
      text: { paras: ["Текст к заданиям 17–20."], source: "" },
      tasks: Array.from({ length: 25 }, (_, index) => {
        const n = index + 1;
        const base = { n, paras: [`Задание ${n}`], max: max2[n] || ([1, 3, 9, 12].includes(n) ? 1 : 2) };
        if (n > 16) return { ...base, kind: "text" };
        if (matching.has(n)) return { ...base, kind: "match", left: ["а", "б", "в", "г", "д"], right: ["раз", "два"] };
        return { ...base, kind: n === 1 ? "pair" : "choice", options: ["один", "два", "три", "четыре", "пять", "шесть"] };
      }),
    },
  };
}

const row = (item, isPublished) => ({
  id: item.id, title: item.title, source_label: item.sourceLabel, sort_order: item.sortOrder, duration_minutes: item.durationMinutes,
  content: item.content, answer_key: item.answerKey, is_published: isPublished,
});

async function serve(t) {
  const pool = createExamPool({
    users: USERS, tokens: TOKENS,
    variants: [row(variant("mock-one", 1), true), row(variant("mock-two", 2), true), row(variant("mock-three", 3), false)],
  });
  const app = express();
  app.use(express.json({ limit: "512kb" }));
  app.use(cookieParser());
  const config = { isProduction: false, cookieName: "social_ege_session", allowedOrigins: new Set([ORIGIN]) };
  app.use("/api/exams", createExamRouter(pool, config));
  app.use("/api/admin/exams", createExamAdminRouter(pool, config));
  app.use((error, req, res, next) => (error instanceof HttpError
    ? res.status(error.status).json({ error: { code: error.code, message: error.message } }) : next(error)));
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = async (login, method, route, body, origin = ORIGIN) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${route}`, {
      method,
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...(login ? { cookie: `social_ege_session=${TOKENS[login]}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
  };
  return { pool, call };
}

test("part 1 follows the FIPI 2026 rules", () => {
  assert.equal(PART1_MAX_TOTAL + PART2_MAX_TOTAL, 58);
  const cases = [
    [1, "25", "52", 1], [1, "25", "2", 0], [1, "25", "253", 0], [3, "12121", "12121", 1], [3, "12121", "12122", 0],
    [9, "23", "32", 1], [9, "234", "23", 0], [12, "45", "45", 1],
    [6, "12112", "12112", 2], [6, "12112", "12111", 1], [6, "12112", "12110", 1], [6, "12112", "22111", 0], [6, "12112", "121121", 0],
    [2, "135", "531", 2], [2, "135", "13", 1], [2, "135", "1", 0], [2, "135", "1354", 1], [2, "135", "134", 1],
    [2, "135", "124", 0], [2, "135", "12345", 0], [2, "13", "24", 0], [2, "135", "", 0], [16, "24", "2", 1],
  ];
  for (const [task, key, answer, points] of cases) assert.equal(scoreTask(task, key, answer), points, `${task}: ${key} / ${answer}`);
});

test("a wrong key or a broken variant is not imported", () => {
  assert.equal(parseVariant(variant("mock-one", 1)).content.tasks.length, 25);
  for (const [task, value] of [[1, "123"], [2, "11"], [3, "1212"], [3, "12123"], [5, "7"]]) {
    const broken = variant("mock-one", 1);
    broken.answerKey = { ...KEY, [task]: value };
    assert.throws(() => parseVariant(broken), `${task}: ${value}`);
  }
});

test("guests, students and foreign pages are kept out", async (t) => {
  const { call } = await serve(t);
  assert.equal((await call(null, "GET", "/exams")).status, 401);
  assert.equal((await call(null, "GET", "/admin/exams")).status, 401);
  for (const [method, route, body] of [["GET", "/admin/exams"], ["GET", "/admin/exams/variants/mock-one"], ["PATCH", "/admin/exams/variants/mock-one", { isPublished: true }], ["GET", "/admin/exams/attempts/1"]]) {
    assert.equal((await call("masha", method, route, body)).status, 403, route);
  }
  assert.equal((await call("masha", "POST", "/exams/mock-one/start", {}, "https://evil.test")).status, 403);
});

test("tasks appear after the start, keys after the finish, points of part 2 after the review", async (t) => {
  const { call, pool } = await serve(t);
  const list = await call("masha", "GET", "/exams");
  assert.equal(list.cache, "no-store");
  assert.deepEqual(list.body.variants.map((item) => [item.id, item.canStart]), [["mock-one", true], ["mock-two", true]]);
  assert.equal((await call("masha", "GET", "/exams/mock-three")).status, 404);

  const before = await call("masha", "GET", "/exams/mock-one");
  assert.equal(before.body.content, undefined);
  assert.equal(before.body.canStart, true);

  const started = await call("masha", "POST", "/exams/mock-one/start", {});
  assert.equal(started.body.content.tasks.length, 25);
  assert.doesNotMatch(JSON.stringify(started.body), /answer_?key|sourceLabel|"right":"/i);
  assert.equal(new Date(started.body.attempt.deadlineAt) - new Date(started.body.attempt.startedAt), 210 * 60_000);
  const id = started.body.attempt.id;
  assert.equal((await call("masha", "POST", "/exams/mock-one/start", {})).body.attempt.id, id, "the second click continues the same exam");
  assert.equal((await call("masha", "POST", "/exams/mock-two/start", {})).body.error.code, "another_exam_active");

  assert.equal((await call("masha", "PATCH", `/exams/attempts/${id}/answers`, { answers: { 1: "25", 17: "Черновик" } })).status, 200);
  assert.equal((await call("masha", "PATCH", `/exams/attempts/${id}/answers`, { answers: { 1: "2а" } })).status, 400);
  assert.equal((await call("masha", "PATCH", `/exams/attempts/${id}/answers`, { answers: { 26: "1" } })).status, 400);
  assert.equal((await call("oleg", "PATCH", `/exams/attempts/${id}/answers`, { answers: { 1: "11" } })).status, 409, "another student's attempt");
  assert.deepEqual((await call("masha", "GET", "/exams/mock-one")).body.answers, { 1: "25", 17: "Черновик" });
  assert.equal((await call("teacher", "GET", `/admin/exams/attempts/${id}`)).status, 409, "not while the exam is on");

  const finished = await call("masha", "POST", `/exams/attempts/${id}/finish`, { answers: { 2: "13", 17: "Ответ" } });
  assert.equal(finished.body.attempt.status, "submitted");
  assert.equal(finished.body.attempt.part1Score, 2);
  assert.equal(finished.body.attempt.totalScore, null);
  assert.deepEqual(finished.body.result.part1[1], { n: 2, answer: "13", right: "135", points: 1, max: 2 });
  assert.deepEqual(finished.body.result.part2[0], { n: 17, answer: "Ответ", points: null, max: 2, comment: "" });
  assert.equal((await call("masha", "PATCH", `/exams/attempts/${id}/answers`, { answers: { 2: "135" } })).status, 409);
  assert.equal((await call("oleg", "POST", `/exams/attempts/${id}/finish`, { answers: {} })).status, 404);
  assert.equal((await call("masha", "POST", "/exams/mock-one/start", {})).body.error.code, "exam_already_done");

  const waiting = await call("teacher", "GET", "/admin/exams");
  assert.deepEqual(waiting.body.waiting.map((item) => [item.studentName, item.part1Score]), [["Маша Петрова", 2]]);
  const scores = { 17: 2, 18: 1, 19: 3, 20: 0, 21: 3, 22: 4, 23: 2, 24: 4 };
  const body = { scores, comments: { 18: "Раскройте связь" }, teacherComment: "Хорошо", accept: false };
  assert.equal((await call("teacher", "PUT", `/admin/exams/attempts/${id}/review`, body)).body.part2[0].points, 2);
  const draft = await call("masha", "GET", "/exams/mock-one");
  assert.equal(draft.body.result.part2[0].points, null, "an unfinished review is not shown");
  assert.equal(draft.body.result.teacherComment, "");
  assert.equal((await call("teacher", "PUT", `/admin/exams/attempts/${id}/review`, { ...body, accept: true })).body.error.message, "Поставьте баллы за задание 25");
  assert.equal((await call("teacher", "PUT", `/admin/exams/attempts/${id}/review`, { ...body, scores: { ...scores, 17: 3 } })).body.error.code, "score_too_high");
  assert.equal((await call("teacher", "PUT", `/admin/exams/attempts/${id}/review`, { ...body, scores: { ...scores, 25: 5 }, accept: true })).status, 200);

  assert.equal((await call("masha", "GET", "/exams")).body.variants[0].attempt.isNewReview, true);
  const reviewed = await call("masha", "GET", "/exams/mock-one");
  assert.equal(reviewed.body.attempt.totalScore, 26);
  assert.equal(reviewed.body.result.part2[1].comment, "Раскройте связь");
  assert.equal((await call("masha", "GET", "/exams")).body.variants[0].attempt.isNewReview, false);
  assert.equal((await call("teacher", "GET", "/admin/exams")).body.waiting.length, 0);
  assert.equal((await call("teacher", "GET", "/admin/exams/students/7")).body.attempts.length, 1);
  assert.deepEqual(pool.db.audit.map((item) => item.action), ["exam.review_saved", "exam.reviewed"]);
});

test("the server ends the exam: a late save is accepted for 30 seconds only", async (t) => {
  const { call, pool } = await serve(t);
  const { attempt } = (await call("masha", "POST", "/exams/mock-one/start", {})).body;
  pool.clock.now += 210 * 60_000 + 20_000;
  assert.equal((await call("masha", "PATCH", `/exams/attempts/${attempt.id}/answers`, { answers: { 1: "25" } })).status, 200);
  pool.clock.now += 20_000;
  assert.equal((await call("masha", "PATCH", `/exams/attempts/${attempt.id}/answers`, { answers: { 2: "135" } })).status, 409);
  const late = await call("masha", "POST", `/exams/attempts/${attempt.id}/finish`, { answers: { 2: "135" } });
  assert.equal(late.body.attempt.finishReason, "time");
  assert.equal(late.body.attempt.part1Score, 1, "answers sent too late are not counted");
  assert.equal(late.body.attempt.finishedAt, attempt.deadlineAt);
});

test("an abandoned exam reaches the teacher without the student", async (t) => {
  const { call, pool } = await serve(t);
  const { attempt } = (await call("oleg", "POST", "/exams/mock-two/start", {})).body;
  await call("oleg", "PATCH", `/exams/attempts/${attempt.id}/answers`, { answers: { 3: "12121" } });
  assert.equal((await call("teacher", "GET", "/admin/exams")).body.active.length, 1);
  pool.clock.now += 4 * 60 * 60_000;
  const { waiting, active } = (await call("teacher", "GET", "/admin/exams")).body;
  assert.equal(active.length, 0);
  assert.deepEqual(waiting.map((item) => [item.studentName, item.part1Score]), [["Олег Смирнов", 1]]);
});

test("the teacher opens variants, corrects keys and gives another attempt", async (t) => {
  const { call } = await serve(t);
  const { attempt } = (await call("masha", "POST", "/exams/mock-one/start", {})).body;
  await call("masha", "POST", `/exams/attempts/${attempt.id}/finish`, { answers: { 4: "24" } });
  assert.equal((await call("teacher", "PATCH", "/admin/exams/variants/mock-one", { answerKey: { 4: "244" } })).body.error.code, "invalid_answer_key");
  assert.equal((await call("teacher", "PATCH", "/admin/exams/variants/mock-one", {})).status, 400);
  assert.equal((await call("teacher", "PATCH", "/admin/exams/variants/mock-one", { answerKey: { 4: "24" } })).body.answerKey[4], "24");
  assert.equal((await call("masha", "GET", "/exams/mock-one")).body.attempt.part1Score, 2, "finished works are scored again");

  await call("teacher", "PATCH", "/admin/exams/variants/mock-three", { isPublished: true });
  assert.equal((await call("masha", "GET", "/exams")).body.variants.length, 3);
  await call("teacher", "PATCH", "/admin/exams/variants/mock-one", { isPublished: false });
  assert.equal((await call("masha", "GET", "/exams/mock-one")).status, 200, "own results stay visible");

  await call("teacher", "PATCH", "/admin/exams/variants/mock-one", { isPublished: true });
  assert.equal((await call("teacher", "PUT", `/admin/exams/attempts/${attempt.id}/retake`, { allowed: true })).status, 200);
  const second = await call("masha", "POST", "/exams/mock-one/start", {});
  assert.equal(second.body.attempt.number, 2);
  assert.equal((await call("masha", "GET", `/exams/mock-one?attempt=${attempt.id}`)).body.attempt.number, 1);
  assert.equal((await call("oleg", "GET", `/exams/mock-one?attempt=${attempt.id}`)).status, 404);
  assert.equal((await call("teacher", "PUT", `/admin/exams/attempts/${attempt.id}/retake`, { allowed: true })).status, 409);
});

test("the teacher can try any variant, and the attempt stays out of the queue", async (t) => {
  const { call } = await serve(t);
  const { attempt } = (await call("teacher", "POST", "/exams/mock-three/start", {})).body;
  await call("teacher", "POST", `/exams/attempts/${attempt.id}/finish`, { answers: {} });
  assert.equal((await call("teacher", "GET", "/admin/exams")).body.waiting.length, 0);
  assert.equal((await call("teacher", "POST", "/exams/mock-three/start", {})).body.attempt.number, 2);
});

test("real tasks and keys are not in the repository", () => {
  assert.match(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8"), /^private-data\/$/m);
  assert.equal(fs.existsSync(path.join(ROOT, "exam", "variants")), false);
});
