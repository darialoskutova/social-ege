"use strict";

// Opens the course and its documents on a real PostgreSQL: the real route,
// an invented person. Runs only in the temporary empty database.
//   CHECK_BACKEND=<backend> CHECK_DATABASE=<name> node -r use-check-database.js rehearsal.js
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");

const root = process.env.CHECK_BACKEND;
const load = (name) => require(path.join(root, name));
const COOKIE = "social_ege_session";

async function addStudent(pool) {
  const token = crypto.randomBytes(32).toString("base64url");
  const { rows } = await pool.query(
    "INSERT INTO users (login, display_name, password_hash, role) VALUES ('check-anna', 'check-anna', 'no-login', 'student') RETURNING id",
  );
  await pool.query("INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')",
    [crypto.createHash("sha256").update(token, "utf8").digest("hex"), rows[0].id]);
  return token;
}

async function rehearse({ pool, token }) {
  const express = load("node_modules/express");
  const cookieParser = load("node_modules/cookie-parser");
  const { createTrainerRouter } = load("trainer/router");
  const { HttpError } = load("lib/http-error");
  const config = { enabled: true, isProduction: false, cookieName: COOKIE, allowedOrigins: new Set(["https://check.invalid"]) };
  const app = express();
  app.use(cookieParser());
  app.use("/trainer", createTrainerRouter(pool, config));
  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    const known = error instanceof HttpError;
    if (!known) console.error("server error:", req.method, req.path, error.code || "", error.message);
    res.status(known ? error.status : 500).json({ code: known ? error.code : "server_error" });
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const get = async (cookie, route, status) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { headers: { cookie: `${COOKIE}=${cookie}` } });
    assert.equal(response.status, status, route);
    return response;
  };

  try {
    const lessons = await (await get(token, "/trainer", 200)).json();
    assert.equal(Object.keys(lessons.quizzes).length, 56);
    assert.deepEqual(lessons.course.tasks.filter((task) => task.questions).map((task) => task.number), [17, 18, 19, 20, 21, 22, 23, 24, 25]);
    const documents = lessons.course.tasks.filter((task) => task.document).map((task) => task.document.file);
    assert.ok(documents.length > 0, "the course has documents");
    for (const name of documents) {
      const response = await get(token, `/trainer/documents/${name}`, 200);
      assert.equal(response.headers.get("content-type"), "application/pdf");
      assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
      await get("no-session", `/trainer/documents/${name}`, 401);
    }
    await get(token, "/trainer/documents/no-such-file.pdf", 404);
    await get("no-session", "/trainer", 401);
    return documents.length;
  } finally {
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  }
}

async function main() {
  const pool = load("scripts/database").createPool();
  try {
    const { rows } = await pool.query("SELECT current_database() AS name, (SELECT COUNT(*)::INT FROM users) AS people");
    if (rows[0].name !== process.env.CHECK_DATABASE || rows[0].people !== 0) throw new Error("this is not the empty check database");
    const documents = await rehearse({ pool, token: await addStudent(pool) });
    console.log(`rehearsal passed: the course and ${documents} documents were opened`);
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
