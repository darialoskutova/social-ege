"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cookieParser = require("cookie-parser");
const express = require("express");
const { HttpError } = require("../lib/http-error");
const { createTrainerRouter } = require("../trainer/router");
const { createExamPool } = require("./exam-memory-pool");

const ROOT = path.resolve(__dirname, "../..");
const TOKEN = "trainer-masha-token-00000000000000000000";
// Invented content: the real quizzes and course never enter the repository.
const DATA = { quizzes: { soc8: [{ kind: "pick", question: "?", options: [{ text: "да", right: true }] }] }, course: { tasks: [{ number: 17 }] } };

async function serve(t, content) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "trainer-"));
  const file = path.join(directory, "trainer.json");
  if (content) fs.writeFileSync(file, content);
  const pool = createExamPool({ users: [{ id: 7, login: "masha", display_name: "Маша", role: "student" }], tokens: { masha: TOKEN }, variants: [] });
  const app = express();
  app.use(cookieParser());
  app.use("/api/trainer", createTrainerRouter(pool, { isProduction: false, cookieName: "social_ege_session", allowedOrigins: new Set() }, { file }));
  app.use((error, req, res, next) => (error instanceof HttpError ? res.status(error.status).json({ code: error.code }) : next(error)));
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  t.after(() => { fs.rmSync(directory, { recursive: true }); return new Promise((resolve) => server.close(resolve)); });
  const get = (headers = {}, route = "") => fetch(`http://127.0.0.1:${server.address().port}/api/trainer${route}`, { headers });
  return { file, get, signedIn: (headers, route) => get({ cookie: `social_ege_session=${TOKEN}`, ...headers }, route) };
}

test("quizzes and the course are given only to a signed-in user", async (t) => {
  const { get, signedIn } = await serve(t, JSON.stringify(DATA));
  for (const headers of [{}, { cookie: "social_ege_session=wrong-token-000000000000000000000000000" }]) {
    const response = await get(headers);
    assert.equal(response.status, 401);
    assert.ok(!(await response.text()).includes("right"));
  }
  const response = await signedIn();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-cache");
  assert.deepEqual(await response.json(), DATA);

  // The saved copy is reused, but never without a session.
  const etag = response.headers.get("etag");
  assert.equal((await signedIn({ "if-none-match": etag, "cache-control": "max-age=0" })).status, 304);
  assert.equal((await get({ "if-none-match": etag })).status, 401);
});

test("a course document opens only for a signed-in user and only from its own folder", async (t) => {
  const { file, get, signedIn } = await serve(t, JSON.stringify(DATA));
  const folder = path.join(path.dirname(file), "trainer-documents");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "plan.pdf"), "%PDF-1.4 test");
  assert.equal((await get({}, "/documents/plan.pdf")).status, 401);
  const response = await signedIn({}, "/documents/plan.pdf");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(await response.text(), "%PDF-1.4 test");
  for (const name of ["other.pdf", "..%2Ftrainer.json", "..%2Ftrainer.pdf", "Plan.pdf"]) {
    assert.equal((await signedIn({}, `/documents/${name}`)).status, 404, name);
  }
});

test("a missing or broken file is reported and read again later", async (t) => {
  const { file, signedIn } = await serve(t);
  t.mock.method(console, "error", () => {});
  assert.equal((await signedIn()).status, 503);
  fs.writeFileSync(file, "{}");
  assert.equal((await signedIn()).status, 503);
  fs.writeFileSync(file, JSON.stringify(DATA));
  assert.equal((await signedIn()).status, 200);
});

test("the public site holds no quiz or course content", () => {
  const published = fs.readdirSync(path.join(ROOT, "data"));
  assert.deepEqual(published.filter((name) => /quiz|course\.js|trainer/.test(name)), []);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"), /src="data\/(?:topic-quizzes|second-part-course|trainer)/);
});
