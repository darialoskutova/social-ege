"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const cookieParser = require("cookie-parser");
const express = require("express");
const { createAdminRouter } = require("../admin/router");
const { HttpError } = require("../lib/http-error");
const { getToday } = require("../inbox/service");
const { listStudentMessages } = require("../conversations/service");
const { fileKind, readDocxParts } = require("../../admin/work-viewer");

const ROOT = path.resolve(__dirname, "../..");
const TOKENS = { admin: "today-admin-token-000000000000000000000", student: "today-student-token-0000000000000000000" };
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

function fakePool(handlers = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      if (sql.includes("FROM auth_sessions AS s")) {
        const role = Object.keys(TOKENS).find((name) => hash(TOKENS[name]) === values[0]);
        return { rows: role ? [{ id: role === "admin" ? 9 : 7, login: role, display_name: role, role }] : [] };
      }
      calls.push({ sql, values });
      const key = Object.keys(handlers).find((part) => sql.includes(part));
      return { rows: key ? handlers[key] : [] };
    },
  };
}

async function serve(t, pool) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  const config = { enabled: true, secureCookie: false, isProduction: false, cookieName: "social_ege_session", allowedOrigins: new Set() };
  app.use("/api/admin", createAdminRouter(pool, config, { directory: "/tmp/social-ege-test-uploads", maxBytes: 1024, allowedMimes: [] }));
  app.use((error, req, res, next) => (error instanceof HttpError
    ? res.status(error.status).json({ error: { code: error.code } }) : next(error)));
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (route, role) => fetch(`http://127.0.0.1:${server.address().port}/api/admin${route}`, {
    headers: role ? { cookie: `social_ege_session=${TOKENS[role]}` } : {},
  });
}

test("today groups missed deadlines: one row per student with the latest one", async () => {
  const pool = fakePool({
    "e.event_type = 'lesson'": [{ user_id: 1, display_name: "Маша Петрова", topic_id: "soc8", lesson_part: "1", next_lesson_note: null }],
    test_deadline: [
      { user_id: 2, display_name: "Олег Смирнов", event_type: "test_deadline", topic_id: "soc11", scheduled_date: "2026-12-25" },
      { user_id: 3, display_name: "Тимур Алиев", event_type: "homework_deadline", topic_id: "soc4", scheduled_date: "2026-12-23" },
      { user_id: 2, display_name: "Олег Смирнов", event_type: "homework_deadline", topic_id: "soc10", scheduled_date: "2026-12-20" },
    ],
  });
  const today = await getToday(pool);
  assert.deepEqual(today.lessons, [{ studentId: "1", studentName: "Маша Петрова", topicId: "soc8", lessonPart: 1, note: "" }]);
  assert.deepEqual(today.overdue.map(({ studentId, topicId, date, count }) => [studentId, topicId, date, count]),
    [["2", "soc11", "2026-12-25", 2], ["3", "soc4", "2026-12-23", 1]]);
  for (const { sql } of pool.calls) {
    assert.match(sql, /Europe\/Moscow/);
    assert.match(sql, /account_status = 'active'/);
    assert.doesNotMatch(sql, /\b(?:UPDATE|INSERT|DELETE)\b/);
  }
});

test("a student's messages come oldest first with their work and files, and stay unread", async () => {
  const pool = fakePool({
    "FROM conversation_messages": [
      { id: 12, sender_role: "teacher", body: "Прикреплён файл", created_at: "2026-12-25", teacher_read_at: null, display_name: "Дарья", subject_type: "homework", subject_id: 5 },
      { id: 11, sender_role: "student", body: "Не поняла", created_at: "2026-12-24", teacher_read_at: null, display_name: "Маша", subject_type: "homework", subject_id: 5 },
    ],
    "FROM conversation_attachments": [{ id: 3, message_id: 12, original_filename: "Разбор.docx", mime_type: "x", size_bytes: "10", has_message_text: false }],
  });
  const messages = await listStudentMessages(pool, "1");
  assert.deepEqual(messages.map((item) => [item.id, item.unread, item.subjectId]), [["11", true, "5"], ["12", false, "5"]]);
  assert.equal(messages[1].text, "");
  assert.equal(messages[1].attachments[0].downloadUrl, "/api/admin/conversations/attachments/3/file");
  assert.ok(pool.calls.every(({ sql }) => !/\bUPDATE\b/.test(sql)), "looking at a card marks nothing as read");
});

test("new teacher endpoints are closed to guests and students", async (t) => {
  const get = await serve(t, fakePool());
  for (const route of ["/today", "/students/1/messages", "/schedule"]) {
    assert.equal((await get(route)).status, 401);
    assert.equal((await get(route, "student")).status, 403);
    assert.equal((await get(route, "admin")).status, 200, route);
  }
});

test("the schedule can be limited by dates and refuses a wrong date", async (t) => {
  const pool = fakePool();
  const get = await serve(t, pool);
  assert.equal((await get("/schedule?from=2026-12-26&to=2027-01-16", "admin")).status, 200);
  assert.deepEqual(pool.calls.at(-1).values, ["2026-12-26", "2027-01-16"]);
  await get("/schedule", "admin");
  assert.deepEqual(pool.calls.at(-1).values, [null, null]);
  assert.equal((await get("/schedule?from=2026-13-45", "admin")).status, 400);
});

function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(text));
    const title = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(8, 8); header.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(offset, 42);
    local.push(header, title, data);
    central.push(entry, title);
    offset += header.length + title.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...local, directory, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

test("the work viewer reads DOCX and rejects other archives", async () => {
  const parts = await readDocxParts(zip({ "word/document.xml": "<w:body>Ответ ученика</w:body>" }));
  assert.match(parts.documentXml, /Ответ ученика/);
  await assert.rejects(readDocxParts(zip({ "readme.txt": "x" })), /not_a_docx/);
  await assert.rejects(readDocxParts(new ArrayBuffer(40)), /not_a_zip/);
  assert.deepEqual(["a.PDF", "b.jpeg", "c.docx", "d.svg", "e"].map((fileName) => fileKind({ fileName })), ["pdf", "image", "docx", "other", "other"]);
});

test("a student's file never becomes page markup", () => {
  const source = fs.readFileSync(path.join(ROOT, "admin/work-viewer.js"), "utf8");
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write/);
});

test("the grade is stored before the document, and the next work waits for both", () => {
  const source = fs.readFileSync(path.join(ROOT, "admin/admin.js"), "utf8");
  const grade = source.indexOf("/review`, { method: \"PATCH\"");
  const document = source.indexOf('await sendConversationMessage(work.type, work.id, "", file)');
  assert.ok(grade > 0 && document > grade);
  assert.match(source, /if \(openNext && !documentError\)/);
});
