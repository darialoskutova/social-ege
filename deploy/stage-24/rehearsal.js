"use strict";

// Hands in a second part as a Word document and opens the course on a real
// PostgreSQL: the real routes, invented people, files in a temporary folder. Runs only in the
// temporary empty database.
//   CHECK_BACKEND=<backend> CHECK_DATABASE=<name> node -r use-check-database.js rehearsal.js
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = process.env.CHECK_BACKEND;
const load = (name) => require(path.join(root, name));
const ORIGIN = "https://check.invalid";
const COOKIE = "social_ege_session";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const TOPIC = "soc8";
// Enough of a Word file for the upload check: the signature and the two names.
const wordFile = (text) => Buffer.concat([Buffer.from("504b0304", "hex"), Buffer.from(`[Content_Types].xml word/document.xml ${text}`)]);
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("check")]);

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

async function rehearse({ pool, tokens, ids, directory }) {
  const express = load("node_modules/express");
  const cookieParser = load("node_modules/cookie-parser");
  const { createAdminRouter } = load("admin/router");
  const { createLearningRouter } = load("learning/router");
  const { createTrainerRouter } = load("trainer/router");
  const { readUploadConfig } = load("learning/file-storage");
  const { HttpError } = load("lib/http-error");
  const config = { enabled: true, isProduction: false, cookieName: COOKIE, allowedOrigins: new Set([ORIGIN]) };
  // The site's own limits and formats, but never the site's own folder.
  const uploads = { ...readUploadConfig(), directory };
  const app = express();
  app.use(express.json({ limit: "512kb" }), cookieParser());
  app.use("/learning", createLearningRouter(pool, config, uploads));
  app.use("/trainer", createTrainerRouter(pool, config));
  app.use("/admin", createAdminRouter(pool, config, uploads));
  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    const known = error instanceof HttpError;
    if (!known) console.error("server error:", req.method, req.path, error.code || "", error.message);
    res.status(known ? error.status : 500).json({ code: known ? error.code : "server_error" });
  });
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const send = async (who, method, route, { body, headers = {}, status = 200 } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method, headers: { origin: ORIGIN, cookie: `${COOKIE}=${tokens[who]}`, ...headers }, body,
    });
    assert.equal(response.status, status, `${who} ${method} ${route}`);
    return response;
  };
  const call = async (who, method, route, data, status) => (await send(who, method, route, {
    status, ...(data ? { body: JSON.stringify(data), headers: { "content-type": "application/json" } } : {}),
  })).json();
  const upload = async (route, name, type, body, headers, status = 201) => (await send("anna", "POST", route, {
    body, status, headers: { "content-type": type, "x-file-name": encodeURIComponent(name), ...headers },
  })).json();
  const topic = { "x-topic-id": TOPIC, "x-student-comment": encodeURIComponent("Сомневаюсь в пункте 3") };
  const storedFiles = () => fs.readdirSync(directory).sort();

  try {
    // The quizzes and the course: a student gets them, a visitor does not.
    const lessons = await call("anna", "GET", "/trainer");
    assert.equal(Object.keys(lessons.quizzes).length, 56);
    assert.deepEqual(lessons.course.tasks.filter((task) => task.questions).map((task) => task.number), [17, 18, 19, 20, 21, 22, 23, 24, 25]);
    tokens.visitor = "no-session";
    await send("visitor", "GET", "/trainer", { status: 401 });

    // Not a Word file inside: refused, nothing is stored.
    await upload("/learning/homework-submissions/file", "работа.docx", DOCX, Buffer.from("not a document"), topic, 415);
    assert.deepEqual(storedFiles(), []);

    const first = (await upload("/learning/homework-submissions/file", "Вторая часть.docx", DOCX, wordFile("one"), topic)).submission;
    assert.deepEqual([first.mimeType, first.fileRevision], [DOCX, 1]);
    const both = (await upload(`/learning/homework-submissions/${first.id}/files`, "страница.png", "image/png", PNG, { "x-file-revision": "1" })).submission;
    assert.equal(both.fileCount, 2);
    await upload(`/learning/homework-submissions/${first.id}/files`, "ещё.docx", DOCX, wordFile("two"), { "x-file-revision": "1" });

    // The student and the teacher get the same document back, a stranger does not.
    const [mine] = (await call("anna", "GET", "/learning/homework-submissions")).submissions;
    assert.deepEqual(mine.files.map((file) => file.mimeType), [DOCX, "image/png", DOCX]);
    const fileRoute = (area, index) => `/${area}/homework-submissions/${mine.id}/files/${mine.files[index].id}`;
    for (const [who, area] of [["anna", "learning"], ["teacher", "admin"]]) {
      const response = await send(who, "GET", fileRoute(area, 0));
      assert.equal(response.headers.get("content-type"), DOCX);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), wordFile("one"));
    }
    await send("boris", "GET", fileRoute("learning", 0), { status: 404 });
    assert.equal((await call("teacher", "GET", "/admin/homework-submissions")).submissions.length, 1);

    // Sent back for corrections, handed in again: the old files are replaced.
    const review = { status: "needs_revision", teacherComment: "Исправьте задание 23", fileRevision: 1, scorePercent: 58 };
    await call("teacher", "PATCH", `/admin/submissions/homework/${mine.id}/review`, review);
    const again = (await upload("/learning/homework-submissions/file", "Исправлено.docx", DOCX, wordFile("three"), topic)).submission;
    assert.deepEqual([again.id, again.fileRevision, storedFiles().length], [mine.id, 2, 1]);

    // The conversation and the recommendations name «Преподаватель», not the person.
    await call("teacher", "POST", `/admin/conversations/homework/${mine.id}/messages`, { body: "Посмотрю завтра" }, 201);
    const { conversation } = await call("anna", "GET", `/learning/conversations/homework/${mine.id}`);
    const replies = conversation.messages.filter((message) => message.sender === "teacher");
    assert.deepEqual(replies.map((message) => message.author), ["Преподаватель", "Преподаватель"]);
    await call("teacher", "POST", `/admin/students/${ids.anna}/recommendations`, { body: "Повторите тему", entityType: "topic", entityKey: TOPIC }, 201);
    const hub = await call("anna", "GET", "/learning/progress-hub");
    assert.deepEqual(hub.recommendations.map((item) => [item.author, item.body]), [["Преподаватель", "Повторите тему"]]);
    assert.ok(!JSON.stringify([conversation, hub.recommendations]).includes("check-teacher"), "the teacher's name is hidden");
  } finally {
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  }
}

async function main() {
  const pool = load("scripts/database").createPool();
  const directory = fs.mkdtempSync(path.join(path.dirname(root), "uploads-"));
  try {
    const { rows } = await pool.query("SELECT current_database() AS name, (SELECT COUNT(*)::INT FROM users) AS people");
    if (rows[0].name !== process.env.CHECK_DATABASE || rows[0].people !== 0) throw new Error("this is not the empty check database");
    await rehearse({ pool, directory, ...(await addPeople(pool)) });
    console.log("rehearsal passed: the course was opened, a Word document was handed in, reviewed and replaced");
  } finally {
    await pool.end();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("rehearsal failed:", error.code || "", error.message);
    process.exitCode = 1;
  });
}

module.exports = { rehearse };
