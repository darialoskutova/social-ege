"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const cookieParser = require("cookie-parser");
const express = require("express");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAdminRouter } = require("../admin/router");
const { createAuthRouter } = require("../auth/router");
const { hashPassword } = require("../auth/passwords");
const { createLearningRouter } = require("../learning/router");
const { HttpError } = require("../lib/http-error");

const ORIGIN = "https://social-ege.example";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");

function config() {
  return {
    enabled: true,
    secureCookie: false,
    isProduction: false,
    cookieName: "social_ege_session",
    sessionTtlHours: 168,
    allowedOrigins: new Set([ORIGIN]),
  };
}

function poolFixture(users) {
  const state = {
    users, sessions: new Map(), mocks: [], homework: [], homeworkFiles: [], progress: new Map(),
    audits: [], conversationThreads: [], conversationMessages: [],
    reviewScores: new Map(), learningErrors: [],
    nextMockId: 1, nextHomeworkId: 1, nextHomeworkFileId: 1,
    nextConversationThreadId: 1, nextConversationMessageId: 1,
  };

  async function query(sql, values = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(normalized)) return { rows: [] };
    if (normalized.includes("FROM users") && normalized.includes("WHERE login = $1")) {
      const user = users.find((item) => item.login === values[0]);
      return { rows: user ? [user] : [] };
    }
    if (normalized.startsWith("INSERT INTO auth_sessions")) {
      state.sessions.set(values[0], { userId: String(values[1]), expiresAt: values[2], revoked: false });
      return { rows: [] };
    }
    if (normalized.startsWith("UPDATE users SET last_login_at")) return { rows: [] };
    if (normalized.includes("FROM auth_sessions AS s")) {
      const session = state.sessions.get(values[0]);
      const user = session && users.find((item) => String(item.id) === session.userId);
      if (!session || session.revoked || session.expiresAt <= new Date() || !user?.is_active) return { rows: [] };
      return { rows: [{ id: user.id, login: user.login, display_name: user.display_name, role: user.role }] };
    }
    if (normalized.startsWith("UPDATE auth_sessions")) {
      const session = state.sessions.get(values[0]);
      if (session) session.revoked = true;
      return { rows: [] };
    }
    if (normalized.startsWith("INSERT INTO user_progress")) {
      const row = {
        user_id: String(values[0]), topic_key: values[1], test_completed_at: values[2],
        homework_submitted_at: values[3], updated_at: new Date(),
      };
      state.progress.set(`${values[0]}:${values[1]}`, row);
      return { rows: [row] };
    }
    if (normalized.startsWith("SELECT id, object_key, status") && normalized.includes("FROM mock_submissions")) {
      return { rows: state.mocks.filter((row) => row.user_id === String(values[0]) && row.mock_id === values[1] && row.mock_version === values[2]) };
    }
    if (normalized.startsWith("INSERT INTO mock_submissions")) {
      const row = {
        id: state.nextMockId++, user_id: String(values[0]), mock_id: values[1], mock_version: values[2],
        mock_snapshot: JSON.parse(values[3]), object_key: values[4], original_filename: values[5],
        mime_type: values[6], size_bytes: values[7], file_revision: 1, student_comment: values[8],
        teacher_seen_revision: 0,
        status: "submitted", teacher_comment: "", submitted_at: new Date(), updated_at: new Date(),
      };
      state.mocks.push(row);
      return { rows: [row] };
    }
    if (normalized.startsWith("UPDATE mock_submissions") && normalized.includes("mock_snapshot = $4::JSONB")) {
      const row = state.mocks.find((item) => item.id === values[0] && item.user_id === String(values[1]) && item.mock_version === values[2]);
      Object.assign(row, {
        mock_snapshot: JSON.parse(values[3]), object_key: values[4], original_filename: values[5],
        mime_type: values[6], size_bytes: values[7], student_comment: values[8],
        file_revision: row.file_revision + 1, status: "submitted", teacher_comment: "",
        reviewed_at: null, reviewed_by: null, submitted_at: new Date(), updated_at: new Date(),
      });
      return { rows: [row] };
    }
    if (normalized.startsWith("SELECT id, mock_id") && normalized.includes("FROM mock_submissions")) {
      return { rows: state.mocks.filter((row) => row.user_id === String(values[0])) };
    }
    if (normalized.startsWith("SELECT object_key") && normalized.includes("FROM mock_submissions") && normalized.includes("user_id = $2")) {
      return { rows: state.mocks.filter((row) => String(row.id) === String(values[0]) && row.user_id === String(values[1])) };
    }
    if (normalized.startsWith("SELECT object_key") && normalized.includes("FROM mock_submissions")) {
      return { rows: state.mocks.filter((row) => String(row.id) === String(values[0])) };
    }
    if (normalized.startsWith("SELECT object_key") && normalized.includes("FROM homework_submissions") && normalized.includes("user_id = $2")) {
      return { rows: state.homework.filter((row) => String(row.id) === String(values[0]) && row.user_id === String(values[1])) };
    }
    if (normalized.startsWith("SELECT object_key") && normalized.includes("FROM homework_submissions")) {
      return { rows: state.homework.filter((row) => String(row.id) === String(values[0])) };
    }
    if (normalized.startsWith("SELECT object_key") && normalized.includes("FROM homework_submission_files")) {
      return { rows: state.homeworkFiles.filter((row) => String(row.submission_id) === String(values[0])) };
    }
    if (normalized.startsWith("SELECT id, topic_key, object_key") && normalized.includes("WHERE id = $1 AND user_id = $2")) {
      return { rows: state.homework.filter((row) => String(row.id) === String(values[0]) && row.user_id === String(values[1])) };
    }
    if (normalized.startsWith("SELECT id, topic_key, object_key") && normalized.includes("WHERE user_id = $1")) {
      return { rows: state.homework.filter((row) => row.user_id === String(values[0])).map((row) => ({
        ...row,
        homework_files: state.homeworkFiles.filter((file) => String(file.submission_id) === String(row.id)
          && Number(file.file_revision) === Number(row.file_revision)),
      })) };
    }
    if (normalized.startsWith("SELECT id, object_key, status") && normalized.includes("FROM homework_submissions")) {
      return { rows: state.homework.filter((row) => row.user_id === String(values[0]) && row.topic_key === values[1]).slice(-1) };
    }
    if (normalized.startsWith("INSERT INTO homework_submissions") && normalized.includes("updated_at")) {
      const row = {
        id: state.nextHomeworkId++, user_id: String(values[0]), topic_key: values[1], object_key: values[2],
        original_filename: values[3], mime_type: values[4], size_bytes: values[5], student_comment: values[6],
        file_revision: 1, teacher_seen_revision: 0, status: "submitted", teacher_comment: "", reviewed_at: null,
        reviewed_by: null, submitted_at: new Date(), updated_at: new Date(),
      };
      state.homework.push(row);
      return { rows: [row] };
    }
    if (normalized.startsWith("UPDATE homework_submissions") && normalized.includes("object_key = $3")) {
      const row = state.homework.find((item) => item.id === values[0] && item.user_id === String(values[1]));
      Object.assign(row, { object_key: values[2], original_filename: values[3], mime_type: values[4], size_bytes: values[5], student_comment: values[6], file_revision: row.file_revision + 1, status: "submitted", teacher_comment: "", reviewed_at: null, reviewed_by: null, submitted_at: new Date(), updated_at: new Date() });
      return { rows: [row] };
    }
    if (normalized.startsWith("DELETE FROM homework_submission_files")) {
      const before = state.homeworkFiles.length;
      state.homeworkFiles = state.homeworkFiles.filter((row) => String(row.submission_id) !== String(values[0]));
      return { rows: [], rowCount: before - state.homeworkFiles.length };
    }
    if (normalized.startsWith("INSERT INTO homework_submission_files")) {
      const hasLiteralPosition = normalized.includes("VALUES ($1, $2, 0, $3");
      const row = {
        id: state.nextHomeworkFileId++,
        submission_id: values[0],
        file_revision: values[1],
        position: hasLiteralPosition ? 0 : values[2],
        object_key: values[hasLiteralPosition ? 2 : 3],
        original_filename: values[hasLiteralPosition ? 3 : 4],
        mime_type: values[hasLiteralPosition ? 4 : 5],
        size_bytes: values[hasLiteralPosition ? 5 : 6],
      };
      state.homeworkFiles.push(row);
      return { rows: normalized.includes("RETURNING") ? [row] : [], rowCount: 1 };
    }
    if (normalized.startsWith("SELECT COUNT(*)::INTEGER AS count") && normalized.includes("FROM homework_submission_files")) {
      const count = state.homeworkFiles.filter((row) => String(row.submission_id) === String(values[0])
        && Number(row.file_revision) === Number(values[1])).length;
      return { rows: [{ count }] };
    }
    if (normalized.startsWith("SELECT id, submission_id") && normalized.includes("FROM homework_submission_files")) {
      const ids = new Set(values[0].map(String));
      return { rows: state.homeworkFiles.filter((row) => ids.has(String(row.submission_id))) };
    }
    if (normalized.startsWith("SELECT f.object_key") && normalized.includes("FROM homework_submission_files AS f")) {
      const file = state.homeworkFiles.find((row) => String(row.id) === String(values[0])
        && String(row.submission_id) === String(values[1]));
      if (!file) return { rows: [] };
      if (values[2] !== undefined) {
        const submission = state.homework.find((row) => String(row.id) === String(values[1]));
        if (!submission || submission.user_id !== String(values[2])) return { rows: [] };
      }
      return { rows: [file] };
    }
    if (normalized.startsWith("INSERT INTO conversation_threads")) {
      let row = state.conversationThreads.find((item) => item.subject_type === values[1] && String(item.subject_id) === String(values[2]));
      if (!row) {
        row = { id: state.nextConversationThreadId++, student_id: String(values[0]), subject_type: values[1], subject_id: String(values[2]), created_at: new Date(), updated_at: new Date() };
        state.conversationThreads.push(row);
      }
      return { rows: [row] };
    }
    if (normalized.startsWith("INSERT INTO conversation_messages")) {
      const senderRole = normalized.includes("'teacher'") ? "teacher" : "student";
      const row = { id: state.nextConversationMessageId++, thread_id: values[0], sender_user_id: String(values[1]), sender_role: senderRole, body: values[2], created_at: new Date(), student_read_at: senderRole === "student" ? new Date() : null, teacher_read_at: senderRole === "teacher" ? new Date() : null };
      state.conversationMessages.push(row);
      return { rows: [row] };
    }
    if (normalized.startsWith("UPDATE conversation_messages") && normalized.includes("SET teacher_read_at = NOW()")) {
      let rowCount = 0;
      state.conversationMessages.forEach((message) => {
        if (String(message.thread_id) === String(values[0]) && message.sender_role === "student" && !message.teacher_read_at) {
          message.teacher_read_at = new Date();
          rowCount += 1;
        }
      });
      return { rows: [], rowCount };
    }
    if (normalized.startsWith("UPDATE conversation_threads SET updated_at")) return { rows: [], rowCount: 1 };
    if (normalized.startsWith("SELECT t.subject_type") && normalized.includes("teacher_read_at IS NULL")) return { rows: [] };
    if (normalized.startsWith("SELECT a.id, a.user_id, a.topic_key") && normalized.includes("a.teacher_seen_at IS NULL")) {
      return { rows: [] };
    }
    if (normalized.startsWith("SELECT s.id, s.user_id, s.topic_key")) {
      return { rows: state.homework.filter((row) => !values[0] || row.user_id === String(values[0])).map((row) => {
        const user = users.find((item) => String(item.id) === row.user_id);
        return {
          ...row,
          login: user.login,
          display_name: user.display_name,
          homework_files: state.homeworkFiles.filter((file) => String(file.submission_id) === String(row.id)
            && Number(file.file_revision) === Number(row.file_revision)),
        };
      }) };
    }
    if (normalized.startsWith("SELECT s.id, s.user_id, s.mock_id")) {
      return { rows: state.mocks.filter((row) => !values[0] || row.user_id === String(values[0])).map((row) => {
        const user = users.find((item) => String(item.id) === row.user_id);
        return { ...row, login: user.login, display_name: user.display_name };
      }) };
    }
    if (normalized.startsWith("SELECT teacher_comment, file_revision, status FROM mock_submissions")) {
      return { rows: state.mocks.filter((row) => String(row.id) === String(values[0])).map((row) => ({ ...row })) };
    }
    if (normalized.startsWith("SELECT teacher_comment, file_revision, status FROM homework_submissions")) {
      return { rows: state.homework.filter((row) => String(row.id) === String(values[0])).map((row) => ({ ...row })) };
    }
    if (normalized.startsWith("UPDATE mock_submissions SET status = $2")) {
      const row = state.mocks.find((item) => String(item.id) === String(values[0]));
      if (!row) return { rows: [] };
      Object.assign(row, { status: values[1], teacher_comment: values[2], teacher_seen_revision: row.file_revision, reviewed_by: String(values[3]), reviewed_at: new Date(), updated_at: new Date() });
      return { rows: [{ user_id: row.user_id, file_revision: row.file_revision }] };
    }
    if (normalized.startsWith("UPDATE homework_submissions SET status = $2")) {
      const row = state.homework.find((item) => String(item.id) === String(values[0]));
      if (!row) return { rows: [] };
      Object.assign(row, { status: values[1], teacher_comment: values[2], teacher_seen_revision: row.file_revision, reviewed_by: String(values[3]), reviewed_at: new Date(), updated_at: new Date() });
      return { rows: [{ user_id: row.user_id, file_revision: row.file_revision, topic_key: row.topic_key }] };
    }
    if (normalized.startsWith("INSERT INTO homework_review_scores")) {
      state.reviewScores.set(`${values[0]}:${values[1]}`, values[2]);
      return { rows: [] };
    }
    if (normalized.startsWith("INSERT INTO learning_errors")) {
      state.learningErrors.push(values);
      return { rows: [] };
    }
    if (normalized.startsWith("INSERT INTO audit_log")) {
      state.audits.push({ sql: normalized, values });
      return { rows: [] };
    }
    throw new Error(`Unexpected query: ${normalized}`);
  }

  return { state, query, async connect() { return { query, release() {} }; } };
}

async function startServer(pool, uploadConfig) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());
  app.use("/api/auth", createAuthRouter(pool, config()));
  app.use("/api/admin", createAdminRouter(pool, config(), uploadConfig));
  app.use("/api/learning", createLearningRouter(pool, config(), uploadConfig));
  app.use((error, req, res, next) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    next(error);
  });
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    instance.once("error", reject);
  });
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

async function login(server, loginName, password) {
  const response = await fetch(`${server.baseUrl}/api/auth/login`, {
    method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ login: loginName, password, remember: false }),
  });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";", 1)[0];
}

function upload(server, route, cookie, body = PDF, headers = {}) {
  return fetch(`${server.baseUrl}${route}`, {
    method: "POST",
    headers: {
      origin: ORIGIN, ...(cookie ? { cookie } : {}), "content-type": "application/pdf",
      "x-file-name": encodeURIComponent("работа.pdf"), ...headers,
    },
    body,
  });
}

test("secure homework and mock uploads store real files with owner/admin access", async () => {
  const password = "safe-test-password-123";
  const passwordHash = await hashPassword(password);
  const pool = poolFixture([
    { id: 1, login: "student_a", display_name: "Ученица А", password_hash: passwordHash, role: "student", is_active: true, account_status: "active" },
    { id: 2, login: "student_b", display_name: "Ученица Б", password_hash: passwordHash, role: "student", is_active: true, account_status: "active" },
    { id: 3, login: "teacher", display_name: "Преподаватель", password_hash: passwordHash, role: "admin", is_active: true, account_status: "active" },
  ]);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "social-ege-upload-test-"));
  const uploadConfig = { directory, maxBytes: 1024 };
  const server = await startServer(pool, uploadConfig);
  try {
    const headers = {
      "x-mock-id": "politics-1", "x-mock-version": "2027-draft-v1", "x-student-comment": "",
    };
    assert.equal((await upload(server, "/api/learning/mock-submissions/file", null, PDF, headers)).status, 401);

    const studentA = await login(server, "student_a", password);
    const studentB = await login(server, "student_b", password);
    const admin = await login(server, "teacher", password);
    const created = await upload(server, "/api/learning/mock-submissions/file", studentA, PDF, { ...headers, "x-user-id": "2" });
    assert.equal(created.status, 201);
    const createdPayload = await created.json();
    assert.equal(pool.state.mocks[0].user_id, "1");
    assert.equal(pool.state.mocks[0].mock_id, "politics-1");
    assert.equal(pool.state.mocks[0].mock_version, "2027-draft-v1");
    assert.ok(fs.existsSync(path.join(directory, pool.state.mocks[0].object_key)));

    const restored = await fetch(`${server.baseUrl}/api/learning/mock-submissions`, { headers: { cookie: studentA } });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).submissions[0].fileName, "работа.pdf");

    pool.state.mocks.push({
      id: pool.state.nextMockId++, user_id: "1", mock_id: "politics-1", mock_version: "2026-legacy-v1",
      mock_snapshot: { title: "Сохранённый пробник", maxScore: 58, contentVersion: "2026-legacy-v1" },
      object_key: pool.state.mocks[0].object_key, original_filename: "старая работа.pdf",
      mime_type: "application/pdf", size_bytes: PDF.length, file_revision: 1,
      student_comment: "", status: "accepted", teacher_comment: "Проверено",
      submitted_at: new Date("2026-06-01T10:00:00Z"), updated_at: new Date("2026-06-02T10:00:00Z"),
    });
    const restoredWithLegacy = await fetch(`${server.baseUrl}/api/learning/mock-submissions`, { headers: { cookie: studentA } });
    const restoredPayload = await restoredWithLegacy.json();
    assert.equal(restoredWithLegacy.status, 200);
    assert.equal(restoredPayload.submissions.find((item) => item.mockVersion === "2026-legacy-v1").mock.title, "Сохранённый пробник");

    const fileRoute = `/api/learning/mock-submissions/${createdPayload.submission.id}/file`;
    assert.equal((await fetch(`${server.baseUrl}${fileRoute}`, { headers: { cookie: studentB } })).status, 404);
    const ownFile = await fetch(`${server.baseUrl}${fileRoute}`, { headers: { cookie: studentA } });
    assert.equal(ownFile.status, 200);
    assert.deepEqual(Buffer.from(await ownFile.arrayBuffer()), PDF);
    const adminFile = await fetch(`${server.baseUrl}/api/admin/mock-submissions/${createdPayload.submission.id}/file`, { headers: { cookie: admin } });
    assert.equal(adminFile.status, 200);
    assert.equal(adminFile.headers.get("cache-control"), "private, no-store");
    assert.equal(adminFile.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await adminFile.arrayBuffer()), PDF);

    const replaced = await upload(server, "/api/learning/mock-submissions/file", studentA, Buffer.concat([PDF, Buffer.from("revision")]), headers);
    assert.equal(replaced.status, 201);
    assert.equal((await replaced.json()).submission.fileRevision, 2);
    assert.equal(fs.readdirSync(directory).length, 1);

    pool.state.mocks[0].status = "in_review";
    assert.equal((await upload(server, "/api/learning/mock-submissions/file", studentA, PDF, headers)).status, 409);
    assert.equal(fs.readdirSync(directory).length, 1);

    const formattedTeacherComment = "# Что исправить\n\n**Добавьте аргумент** и проверьте вывод.\n\n| Критерий | Статус |\n| --- | --- |\n| Аргумент | Доработать |";
    const needsRevision = await fetch(`${server.baseUrl}/api/admin/submissions/mock/${createdPayload.submission.id}/review`, {
      method: "PATCH", headers: { origin: ORIGIN, cookie: admin, "content-type": "application/json" },
      body: JSON.stringify({ status: "needs_revision", teacherComment: formattedTeacherComment }),
    });
    assert.equal(needsRevision.status, 200);
    assert.equal(pool.state.mocks[0].teacher_comment, formattedTeacherComment);
    assert.ok(pool.state.mocks[0].reviewed_at);
    assert.equal(pool.state.mocks[0].reviewed_by, "3");

    const corrected = await upload(server, "/api/learning/mock-submissions/file", studentA, Buffer.concat([PDF, Buffer.from("corrected")]), headers);
    assert.equal(corrected.status, 201);
    assert.equal((await corrected.json()).submission.fileRevision, 3);
    assert.equal(pool.state.mocks[0].status, "submitted");
    assert.equal(pool.state.mocks[0].teacher_comment, "");
    assert.equal(pool.state.mocks[0].reviewed_at, null);
    assert.ok(pool.state.audits.some((item) => item.sql.includes("submission.revision_uploaded")));

    const accepted = await fetch(`${server.baseUrl}/api/admin/submissions/mock/${createdPayload.submission.id}/review`, {
      method: "PATCH", headers: { origin: ORIGIN, cookie: admin, "content-type": "application/json" },
      body: JSON.stringify({ status: "accepted", teacherComment: "Принято" }),
    });
    assert.equal(accepted.status, 200);
    assert.equal((await upload(server, "/api/learning/mock-submissions/file", studentA, PDF, headers)).status, 409);

    assert.equal((await upload(server, "/api/learning/mock-submissions/file", studentA, Buffer.from("not pdf"), headers)).status, 415);
    assert.equal((await upload(server, "/api/learning/mock-submissions/file", studentA, Buffer.alloc(2048), headers)).status, 413);
    assert.equal((await upload(server, "/api/learning/mock-submissions/file", studentA, PDF, { ...headers, "x-file-name": encodeURIComponent("../bad.pdf") })).status, 400);

    const homework = await upload(server, "/api/learning/homework-submissions/file", studentA, PDF, {
      "x-topic-id": "pol29", "x-student-comment": encodeURIComponent("проверить задание 19"),
    });
    assert.equal(homework.status, 201);
    assert.equal(pool.state.homework[0].user_id, "1");
    assert.ok(fs.existsSync(path.join(directory, pool.state.homework[0].object_key)));
    const homeworkPayload = await homework.json();
    assert.equal(homeworkPayload.submission.fileCount, 1);
    assert.equal(homeworkPayload.submission.files.length, 1);
    const secondHomeworkBytes = Buffer.concat([PDF, Buffer.from("second page")]);
    const secondHomeworkFile = await upload(
      server,
      `/api/learning/homework-submissions/${homeworkPayload.submission.id}/files`,
      studentA,
      secondHomeworkBytes,
      { "x-file-revision": String(homeworkPayload.submission.fileRevision) },
    );
    assert.equal(secondHomeworkFile.status, 201);
    const secondHomeworkPayload = await secondHomeworkFile.json();
    assert.equal(secondHomeworkPayload.submission.fileCount, 2);
    assert.equal(secondHomeworkPayload.submission.files.length, 2);
    const appendedFile = secondHomeworkPayload.submission.files[1];
    const appendedStudentUrl = `${server.baseUrl}${appendedFile.downloadUrl}`;
    assert.equal((await fetch(appendedStudentUrl, { headers: { cookie: studentB } })).status, 404);
    assert.equal((await fetch(appendedStudentUrl, { headers: { cookie: studentA } })).status, 200);
    const teacherQueue = await fetch(`${server.baseUrl}/api/admin/homework-submissions`, {
      headers: { cookie: admin },
    });
    assert.equal(teacherQueue.status, 200);
    const teacherWork = (await teacherQueue.json()).submissions.find((work) => work.id === homeworkPayload.submission.id);
    assert.equal(teacherWork.files.length, 2);
    for (const [index, file] of teacherWork.files.entries()) {
      const url = `${server.baseUrl}${file.downloadUrl}`;
      assert.match(file.downloadUrl, /^\/api\/admin\/homework-submissions\/\d+\/files\/\d+$/);
      assert.equal((await fetch(url)).status, 401);
      assert.equal((await fetch(url, { headers: { cookie: studentA } })).status, 403);
      const downloaded = await fetch(url, { headers: { cookie: admin } });
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.headers.get("cache-control"), "private, no-store");
      assert.match(downloaded.headers.get("content-disposition"), /^attachment;/);
      assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), index === 0 ? PDF : secondHomeworkBytes);
    }
    const homeworkList = await fetch(`${server.baseUrl}/api/learning/homework-submissions`, {
      headers: { cookie: studentA },
    });
    assert.equal(homeworkList.status, 200);
    assert.equal((await homeworkList.json()).submissions[0].files.length, 2);
    for (let index = 2; index < 10; index += 1) {
      const extra = await upload(
        server,
        `/api/learning/homework-submissions/${homeworkPayload.submission.id}/files`,
        studentA,
        Buffer.concat([PDF, Buffer.from(`page ${index + 1}`)]),
        { "x-file-revision": String(homeworkPayload.submission.fileRevision) },
      );
      assert.equal(extra.status, 201);
    }
    assert.equal(pool.state.homeworkFiles.length, 10);
    const eleventhFile = await upload(
      server,
      `/api/learning/homework-submissions/${homeworkPayload.submission.id}/files`,
      studentA,
      PDF,
      { "x-file-revision": String(homeworkPayload.submission.fileRevision) },
    );
    assert.equal(eleventhFile.status, 409);
    assert.equal(pool.state.homeworkFiles.length, 10);
    const homeworkRoute = `/api/learning/homework-submissions/${homeworkPayload.submission.id}/file`;
    assert.equal((await fetch(`${server.baseUrl}${homeworkRoute}`, { headers: { cookie: studentB } })).status, 404);
    assert.equal((await fetch(`${server.baseUrl}/api/admin/homework-submissions/${homeworkPayload.submission.id}/file`, { headers: { cookie: admin } })).status, 200);

    const homeworkNeedsRevision = await fetch(`${server.baseUrl}/api/admin/submissions/homework/${homeworkPayload.submission.id}/review`, {
      method: "PATCH", headers: { origin: ORIGIN, cookie: admin, "content-type": "application/json" },
      body: JSON.stringify({
        status: "needs_revision", teacherComment: "Добавьте второй пример", fileRevision: 1, scorePercent: 55,
        errors: [{ egeTaskNumber: 19, title: "Не хватает примера" }, { title: "Раскройте связь с условием" }],
      }),
    });
    assert.equal(homeworkNeedsRevision.status, 200);
    const homeworkCorrection = await upload(server, "/api/learning/homework-submissions/file", studentA, Buffer.concat([PDF, Buffer.from("homework revision")]), {
      "x-topic-id": "pol29", "x-student-comment": encodeURIComponent("исправлено"),
    });
    assert.equal(homeworkCorrection.status, 201);
    assert.equal((await homeworkCorrection.json()).submission.fileRevision, 2);
    assert.equal(pool.state.homeworkFiles.length, 1);
    assert.equal(pool.state.homework[0].status, "submitted");
    assert.equal(pool.state.homework[0].teacher_comment, "");
    assert.ok(pool.state.conversationMessages.some((message) => message.sender_role === "teacher" && message.body === "Добавьте второй пример"));
    assert.ok(pool.state.conversationMessages.some((message) => message.sender_role === "student" && message.body === "проверить задание 19"));
    assert.ok(pool.state.conversationMessages.some((message) => message.sender_role === "student" && message.body === "исправлено"));

    const inbox = await fetch(`${server.baseUrl}/api/admin/inbox`, { headers: { cookie: admin } });
    assert.equal(inbox.status, 200);
    const inboxPayload = await inbox.json();
    assert.ok(inboxPayload.submissions.some((item) => item.type === "homework" && item.studentLogin === "student_a"));
    assert.equal((await fetch(`${server.baseUrl}/api/admin/inbox`, { headers: { cookie: studentA } })).status, 403);

    const review = (cookie, fileRevision, scorePercent) => fetch(`${server.baseUrl}/api/admin/submissions/homework/${homeworkPayload.submission.id}/review`, {
      method: "PATCH", headers: { origin: ORIGIN, cookie, "content-type": "application/json" },
      body: JSON.stringify({ status: "accepted", fileRevision, scorePercent }),
    });
    assert.equal((await review(studentA, 2, 85)).status, 403);
    assert.equal((await review(admin, 1, 85)).status, 409);
    assert.equal(pool.state.homework[0].status, "submitted");
    assert.equal((await review(admin, 2, 85)).status, 200);
    assert.deepEqual([...pool.state.reviewScores], [
      [`${homeworkPayload.submission.id}:1`, 55], [`${homeworkPayload.submission.id}:2`, 85],
    ]);
    assert.deepEqual(pool.state.learningErrors.map((values) => [values[0], values[3], values[5]]), [
      ["1", "pol29", "Не хватает примера"], ["1", "pol29", "Раскройте связь с условием"],
    ]);

  } finally {
    await server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("file-submission migration is additive and keeps uploads outside public data", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../migrations/005_file_and_mock_submissions.sql"),
    "utf8",
  );
  assert.match(migration, /CREATE TABLE IF NOT EXISTS mock_submissions/);
  assert.match(migration, /UNIQUE \(user_id, mock_id, mock_version\)/);
  assert.match(migration, /mock_snapshot JSONB NOT NULL/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS file_revision/);
  assert.doesNotMatch(migration, /(?:^|\n)\s*(?:DROP|TRUNCATE|DELETE)\b/i);

  const multiFileMigration = fs.readFileSync(
    path.resolve(__dirname, "../migrations/014_homework_submission_files.sql"),
    "utf8",
  );
  assert.match(multiFileMigration, /CREATE TABLE IF NOT EXISTS homework_submission_files/);
  assert.match(multiFileMigration, /REFERENCES homework_submissions\(id\) ON DELETE CASCADE/);
  assert.match(multiFileMigration, /UNIQUE \(submission_id, file_revision, position\)/);
  assert.match(multiFileMigration, /INSERT INTO homework_submission_files/);
  assert.doesNotMatch(multiFileMigration, /(?:^|\n)\s*(?:DROP|TRUNCATE|DELETE)\b/i);
});

test("the second part accepts Word documents in storage, database and form", () => {
  const { readUploadConfig } = require("../learning/file-storage");
  const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  assert.ok(readUploadConfig().allowedMimes.includes(docx));
  const migration = fs.readFileSync(path.resolve(__dirname, "../migrations/023_homework_docx.sql"), "utf8");
  assert.match(migration, /\(pdf\|docx\|jpg\|png\)/);
  assert.ok(migration.includes(`'${docx}'`));
  assert.doesNotMatch(migration, /(?:^|\n)\s*(?:TRUNCATE|DELETE|UPDATE|INSERT|DROP TABLE)\b/i);
  const page = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
  assert.match(page, /id="answerFile"[^>]*accept="[^"]*\.docx/);
});
