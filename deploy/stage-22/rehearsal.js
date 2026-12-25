"use strict";

// Walks through the online mock exams on a real PostgreSQL: the real routes, the
// real variants, invented people. Runs only in the temporary empty database.
//   CHECK_BACKEND=<backend> CHECK_DATABASE=<name> node -r use-check-database.js rehearsal.js <exams dir>
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const root = process.env.CHECK_BACKEND;
const load = (name) => require(path.join(root, name));
const ORIGIN = "https://check.invalid";
const COOKIE = "social_ege_session";
const PART2_MAX = { 17: 2, 18: 2, 19: 3, 20: 3, 21: 3, 22: 4, 23: 3, 24: 4, 25: 6 };

async function addPeople(pool) {
  const tokens = {};
  const ids = {};
  for (const [login, role] of [["check-teacher", "admin"], ["check-anna", "student"], ["check-boris", "student"]]) {
    const { rows } = await pool.query(
      "INSERT INTO users (login, display_name, password_hash, role) VALUES ($1, $1, 'no-login', $2) RETURNING id", [login, role],
    );
    const name = login.slice(6);
    tokens[name] = crypto.randomBytes(32).toString("base64url");
    ids[name] = String(rows[0].id);
    await pool.query("INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')",
      [crypto.createHash("sha256").update(tokens[name], "utf8").digest("hex"), ids[name]]);
  }
  return { tokens, ids };
}

const expireAttempt = (pool, id) => pool.query("UPDATE exam_attempts SET deadline_at = NOW() - INTERVAL '5 minutes' WHERE id = $1", [id]);

// Every statement of the exam service runs here at least once.
async function rehearse({ pool, tokens, ids, variants, expire }) {
  const express = load("node_modules/express");
  const cookieParser = load("node_modules/cookie-parser");
  const { createExamAdminRouter, createExamRouter } = load("exams/router");
  const { HttpError } = load("lib/http-error");
  const { importVariants } = load("scripts/import-exams");
  await importVariants(pool, variants);
  const app = express();
  const config = { isProduction: false, cookieName: COOKIE, allowedOrigins: new Set([ORIGIN]) };
  app.use(express.json({ limit: "512kb" }), cookieParser());
  app.use("/exams", createExamRouter(pool, config));
  app.use("/admin", createExamAdminRouter(pool, config));
  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    const known = error instanceof HttpError;
    if (!known) console.error("server error:", req.method, req.path, error.code || "", error.message);
    res.status(known ? error.status : 500).json({ code: known ? error.code : "server_error" });
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const call = async (who, method, route, body, status = 200) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method,
      headers: { "content-type": "application/json", origin: ORIGIN, ...(who ? { cookie: `${COOKIE}=${tokens[who]}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(response.status, status, `${who} ${method} ${route}`);
    return response.json();
  };

  try {
    await call(null, "GET", "/exams", undefined, 401);
    await call("anna", "GET", "/admin", undefined, 403);
    assert.equal((await call("anna", "GET", "/exams")).variants.length, 0, "new variants are hidden");
    assert.equal((await call("teacher", "GET", "/admin")).variants.length, variants.length);
    await call("anna", "POST", `/exams/${variants[0].id}/start`, {}, 404);

    for (const variant of variants) {
      await call("teacher", "PATCH", `/admin/variants/${variant.id}`, { isPublished: true });
      const started = await call("anna", "POST", `/exams/${variant.id}/start`, {});
      assert.equal(started.content.tasks.length, 25);
      assert.ok(!/answer_?key|sourceLabel|"right":"/i.test(JSON.stringify(started)), "keys are hidden during the exam");
      const { id } = started.attempt;
      await call("anna", "PATCH", `/exams/attempts/${id}/answers`, { answers: { 1: variant.answerKey[1], 17: "Ответ «проба»\nвторая строка" } });
      assert.equal((await call("anna", "GET", `/exams/${variant.id}`)).answers[17], "Ответ «проба»\nвторая строка");
      const done = await call("anna", "POST", `/exams/attempts/${id}/finish`, { answers: variant.answerKey });
      assert.deepEqual([done.attempt.status, done.attempt.finishReason, done.attempt.part1Score], ["submitted", "student", 28], variant.id);
    }

    const [first, second] = variants;
    const { waiting } = await call("teacher", "GET", "/admin");
    assert.equal(waiting.length, variants.length);
    const { attemptId } = waiting.find((item) => item.title === first.title);
    const review = { scores: { 17: 1 }, comments: { 17: "Раскройте" }, teacherComment: "", accept: false };
    await call("teacher", "PUT", `/admin/attempts/${attemptId}/review`, review);
    assert.equal((await call("anna", "GET", `/exams/${first.id}`)).result.part2[0].points, null, "a draft review is hidden");
    await call("teacher", "PUT", `/admin/attempts/${attemptId}/review`, { ...review, accept: true }, 400);
    await call("teacher", "PUT", `/admin/attempts/${attemptId}/review`, { ...review, scores: PART2_MAX, teacherComment: "Молодец", accept: true });
    const newReview = async () => (await call("anna", "GET", "/exams")).variants.find((item) => item.id === first.id).attempt.isNewReview;
    assert.equal(await newReview(), true);
    assert.equal((await call("anna", "GET", `/exams/${first.id}`)).attempt.totalScore, 58);
    assert.equal(await newReview(), false);
    assert.equal((await call("teacher", "GET", `/admin/attempts/${attemptId}`)).teacherComment, "Молодец");
    assert.equal((await call("teacher", "GET", `/admin/students/${ids.anna}`)).attempts.length, variants.length);

    await call("anna", "POST", `/exams/${first.id}/start`, {}, 409);
    await call("teacher", "PUT", `/admin/attempts/${attemptId}/retake`, { allowed: true });
    // Two clicks at once: one attempt.
    const [one, two] = await Promise.all([1, 2].map(() => call("anna", "POST", `/exams/${first.id}/start`, {})));
    assert.deepEqual([one.attempt.id, one.attempt.number], [two.attempt.id, 2]);
    await call("anna", "POST", `/exams/${second.id}/start`, {}, 409);
    await call("teacher", "GET", `/admin/attempts/${one.attempt.id}`, undefined, 409);
    await call("teacher", "PUT", `/admin/attempts/${attemptId}/retake`, { allowed: true }, 409);

    // Time runs out: the work reaches the teacher without the student.
    const { attempt } = await call("boris", "POST", `/exams/${second.id}/start`, {});
    await call("boris", "PATCH", `/exams/attempts/${attempt.id}/answers`, { answers: { 3: second.answerKey[3] } });
    assert.equal((await call("teacher", "GET", "/admin")).active.length, 2);
    await expire(attempt.id);
    await call("boris", "PATCH", `/exams/attempts/${attempt.id}/answers`, { answers: { 1: second.answerKey[1] } }, 409);
    const after = await call("teacher", "GET", "/admin");
    assert.equal(after.active.length, 1);
    assert.ok(after.waiting.some((item) => item.attemptId === attempt.id && item.part1Score === 1));
    assert.equal((await call("boris", "GET", `/exams/${second.id}`)).attempt.finishReason, "time");

    // A corrected key scores finished works again.
    const digit = second.answerKey[3].endsWith("1") ? "2" : "1";
    await call("teacher", "PATCH", `/admin/variants/${second.id}`, { answerKey: { 3: second.answerKey[3].slice(0, -1) + digit } });
    assert.equal((await call("boris", "GET", `/exams/${second.id}`)).attempt.part1Score, 0);
    // Loading the files again keeps the corrected key and the visibility.
    await importVariants(pool, variants);
    const kept = await call("teacher", "GET", `/admin/variants/${second.id}`);
    assert.deepEqual([kept.answerKey[3].at(-1), kept.isPublished], [digit, true]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  const pool = load("scripts/database").createPool();
  try {
    const { rows } = await pool.query("SELECT current_database() AS name, (SELECT COUNT(*)::INT FROM users) AS people");
    if (rows[0].name !== process.env.CHECK_DATABASE || rows[0].people !== 0) throw new Error("this is not the empty check database");
    const variants = load("scripts/import-exams").readVariants(process.argv[2]);
    await rehearse({ pool, variants, ...(await addPeople(pool)), expire: (id) => expireAttempt(pool, id) });
    console.log(`rehearsal passed: ${variants.length} variants, every key gives 28 of 28`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("rehearsal failed:", error.code || "", error.message);
    process.exitCode = 1;
  });
}

module.exports = { rehearse };
