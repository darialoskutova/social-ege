"use strict";

const { HttpError } = require("../lib/http-error");
const { withTransaction } = require("../lib/transaction");
const { notifyConversationMessage } = require("../notifications/outbox");

const SUBJECTS = Object.freeze({
  homework: {
    table: "homework_submissions",
    columns: "id, user_id, topic_key, status, submitted_at, updated_at",
  },
  mock: {
    table: "mock_submissions",
    columns: "id, user_id, mock_id, mock_version, mock_snapshot, status, submitted_at, updated_at",
  },
  test_attempt: {
    table: "test_attempts",
    columns: "id, user_id, topic_key, test_key, submitted_at",
  },
});

function subjectDefinition(subjectType) {
  const definition = SUBJECTS[subjectType];
  if (!definition) throw new HttpError(404, "conversation_not_found", "Переписка не найдена");
  return definition;
}

async function findSubject(client, subjectType, subjectId, studentId = null) {
  const definition = subjectDefinition(subjectType);
  const values = studentId === null ? [subjectId] : [subjectId, studentId];
  const ownerFilter = studentId === null ? "" : " AND user_id = $2";
  const { rows } = await client.query(
    `SELECT ${definition.columns}
       FROM ${definition.table}
      WHERE id = $1${ownerFilter}`,
    values,
  );
  const row = rows[0];
  if (!row) throw new HttpError(404, "conversation_not_found", "Переписка не найдена");
  return row;
}

function serializeSubject(subjectType, row) {
  const common = {
    type: subjectType,
    id: String(row.id),
    status: row.status || null,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at || row.submitted_at,
  };
  if (subjectType === "homework") return { ...common, topicId: row.topic_key };
  if (subjectType === "mock") {
    return {
      ...common,
      mockId: row.mock_id,
      mockVersion: row.mock_version,
      title: row.mock_snapshot?.title || row.mock_id,
    };
  }
  return { ...common, topicId: row.topic_key, testId: row.test_key };
}

function serializeAttachment(row, viewerRole) {
  return {
    id: String(row.id),
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    downloadUrl: `/api/${viewerRole === "student" ? "learning" : "admin"}/conversations/attachments/${row.id}/file`,
  };
}

function serializeMessage(row, viewerRole, attachments = []) {
  const hasMessageText = !attachments.length || attachments.every((item) => item.has_message_text !== false);
  return {
    id: String(row.id),
    sender: row.sender_role,
    author: row.sender_role === "teacher" ? "Дарья Сергеевна" : row.display_name,
    text: hasMessageText ? row.body : "",
    createdAt: row.created_at,
    unread: viewerRole === "student"
      ? row.sender_role === "teacher" && !row.student_read_at
      : row.sender_role === "student" && !row.teacher_read_at,
    attachments: attachments.map((attachment) => serializeAttachment(attachment, viewerRole)),
  };
}

async function findThread(client, subjectType, subjectId) {
  const { rows } = await client.query(
    `SELECT id, student_id, subject_type, subject_id, created_at, updated_at
       FROM conversation_threads
      WHERE subject_type = $1 AND subject_id = $2`,
    [subjectType, subjectId],
  );
  return rows[0] || null;
}

async function ensureThread(client, studentId, subjectType, subjectId) {
  const { rows } = await client.query(
    `INSERT INTO conversation_threads (student_id, subject_type, subject_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (subject_type, subject_id) DO UPDATE
       SET updated_at = conversation_threads.updated_at
     RETURNING id, student_id, subject_type, subject_id, created_at, updated_at`,
    [studentId, subjectType, subjectId],
  );
  const thread = rows[0];
  if (String(thread.student_id) !== String(studentId)) {
    throw new HttpError(404, "conversation_not_found", "Переписка не найдена");
  }
  return thread;
}

async function attachmentsByMessage(client, rows) {
  const attachments = await client.query(
    `SELECT id, message_id, original_filename, mime_type, size_bytes,
            has_message_text, created_at
       FROM conversation_attachments
      WHERE message_id = ANY($1::BIGINT[])
      ORDER BY id`,
    [rows.map((row) => row.id)],
  );
  const byMessage = new Map();
  for (const attachment of attachments.rows) {
    const key = String(attachment.message_id);
    if (!byMessage.has(key)) byMessage.set(key, []);
    byMessage.get(key).push(attachment);
  }
  return byMessage;
}

async function messagesForThread(client, threadId, viewerRole) {
  const { rows } = await client.query(
    `SELECT m.id, m.sender_role, m.body, m.created_at,
            m.student_read_at, m.teacher_read_at, u.display_name
       FROM conversation_messages AS m
       JOIN users AS u ON u.id = m.sender_user_id
      WHERE m.thread_id = $1
      ORDER BY m.created_at, m.id`,
    [threadId],
  );
  if (!rows.length) return [];
  const byMessage = await attachmentsByMessage(client, rows);
  return rows.map((row) => serializeMessage(
    row,
    viewerRole,
    byMessage.get(String(row.id)) || [],
  ));
}

async function getConversation(pool, { viewerRole, viewerUserId, subjectType, subjectId }) {
  const subject = await findSubject(
    pool,
    subjectType,
    subjectId,
    viewerRole === "student" ? viewerUserId : null,
  );
  const thread = await findThread(pool, subjectType, subjectId);
  if (thread && String(thread.student_id) !== String(subject.user_id)) {
    throw new HttpError(409, "conversation_owner_mismatch", "Переписка временно недоступна");
  }
  const messages = thread ? await messagesForThread(pool, thread.id, viewerRole) : [];
  return {
    subject: serializeSubject(subjectType, subject),
    messages,
    unreadCount: messages.filter((message) => message.unread).length,
  };
}

// The latest messages of one student across all works, oldest first.
async function listStudentMessages(pool, studentId, limit = 30) {
  const { rows } = await pool.query(
    `SELECT m.id, m.sender_role, m.body, m.created_at, m.student_read_at, m.teacher_read_at,
            u.display_name, t.subject_type, t.subject_id
       FROM conversation_messages AS m
       JOIN conversation_threads AS t ON t.id = m.thread_id
       JOIN users AS u ON u.id = m.sender_user_id
      WHERE t.student_id = $1
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT $2`,
    [studentId, limit],
  );
  const attachments = rows.length ? await attachmentsByMessage(pool, rows) : new Map();
  return rows.reverse().map((row) => ({
    ...serializeMessage(row, "teacher", attachments.get(String(row.id)) || []),
    subjectType: row.subject_type,
    subjectId: String(row.subject_id),
  }));
}

async function authorizeConversation(pool, {
  viewerRole,
  viewerUserId,
  subjectType,
  subjectId,
}) {
  const subject = await findSubject(
    pool,
    subjectType,
    subjectId,
    viewerRole === "student" ? viewerUserId : null,
  );
  const thread = await findThread(pool, subjectType, subjectId);
  if (thread && String(thread.student_id) !== String(subject.user_id)) {
    throw new HttpError(409, "conversation_owner_mismatch", "Переписка временно недоступна");
  }
  return subject;
}

async function appendKnownStudentMessage(client, studentId, subjectType, subjectId, body) {
  const text = String(body || "").trim();
  if (!text) return null;
  const thread = await ensureThread(client, studentId, subjectType, subjectId);
  const { rows } = await client.query(
    `INSERT INTO conversation_messages (
       thread_id, sender_user_id, sender_role, body, student_read_at
     ) VALUES ($1, $2, 'student', $3, NOW())
     RETURNING id, sender_role, body, created_at, student_read_at, teacher_read_at`,
    [thread.id, studentId, text],
  );
  await client.query("UPDATE conversation_threads SET updated_at = NOW() WHERE id = $1", [thread.id]);
  return rows[0];
}

async function appendKnownTeacherMessage(client, teacherId, studentId, subjectType, subjectId, body) {
  const text = String(body || "").trim();
  if (!text) return null;
  const thread = await ensureThread(client, studentId, subjectType, subjectId);
  await client.query(
    `UPDATE conversation_messages
        SET teacher_read_at = NOW()
      WHERE thread_id = $1 AND sender_role = 'student' AND teacher_read_at IS NULL`,
    [thread.id],
  );
  const { rows } = await client.query(
    `INSERT INTO conversation_messages (
       thread_id, sender_user_id, sender_role, body, teacher_read_at
     ) VALUES ($1, $2, 'teacher', $3, NOW())
     RETURNING id, sender_role, body, created_at, student_read_at, teacher_read_at`,
    [thread.id, teacherId, text],
  );
  await client.query("UPDATE conversation_threads SET updated_at = NOW() WHERE id = $1", [thread.id]);
  return rows[0];
}

async function addMessage(pool, {
  senderRole,
  senderUserId,
  subjectType,
  subjectId,
  body,
  attachment = null,
}) {
  const text = String(body || "").trim();
  if (!text && !attachment) {
    throw new HttpError(400, "invalid_message", "Добавьте текст или файл");
  }
  return withTransaction(pool, async (client) => {
    const subject = await findSubject(
      client,
      subjectType,
      subjectId,
      senderRole === "student" ? senderUserId : null,
    );
    const thread = await ensureThread(client, subject.user_id, subjectType, subjectId);
    if (senderRole === "teacher") {
      await client.query(
        `UPDATE conversation_messages
            SET teacher_read_at = NOW()
          WHERE thread_id = $1 AND sender_role = 'student' AND teacher_read_at IS NULL`,
        [thread.id],
      );
    } else {
      await client.query(
        `UPDATE conversation_messages
            SET student_read_at = NOW()
          WHERE thread_id = $1 AND sender_role = 'teacher' AND student_read_at IS NULL`,
        [thread.id],
      );
    }
    const readColumn = senderRole === "student" ? "student_read_at" : "teacher_read_at";
    const storedBody = text || "Прикреплён файл";
    const { rows } = await client.query(
      `INSERT INTO conversation_messages (
       thread_id, sender_user_id, sender_role, body, ${readColumn}
       ) VALUES ($1, $2, $3, $4, NOW())
       RETURNING id, sender_role, body, created_at, student_read_at, teacher_read_at`,
      [thread.id, senderUserId, senderRole, storedBody],
    );
    let attachmentRow = null;
    if (attachment) {
      const inserted = await client.query(
        `INSERT INTO conversation_attachments (
           message_id, object_key, original_filename, mime_type, size_bytes,
           has_message_text
         ) VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, message_id, original_filename, mime_type, size_bytes,
                   has_message_text, created_at`,
        [rows[0].id, attachment.objectKey, attachment.originalFilename,
          attachment.mimeType, attachment.sizeBytes, Boolean(text)],
      );
      attachmentRow = inserted.rows[0];
    }
    await client.query("UPDATE conversation_threads SET updated_at = NOW() WHERE id = $1", [thread.id]);
    await notifyConversationMessage(client, {
      senderRole,
      studentId: subject.user_id,
      subjectType,
      subjectId,
    });
    return serializeMessage({
      ...rows[0],
      display_name: senderRole === "teacher" ? "Дарья Сергеевна" : null,
    }, senderRole, attachmentRow ? [attachmentRow] : []);
  });
}

async function findAttachment(pool, {
  viewerRole,
  viewerUserId,
  attachmentId,
}) {
  const { rows } = await pool.query(
    `SELECT a.id, a.object_key, a.original_filename, a.mime_type, a.size_bytes,
            t.student_id, t.subject_type, t.subject_id
       FROM conversation_attachments AS a
       JOIN conversation_messages AS m ON m.id = a.message_id
       JOIN conversation_threads AS t ON t.id = m.thread_id
      WHERE a.id = $1`,
    [attachmentId],
  );
  const attachment = rows[0];
  if (!attachment) throw new HttpError(404, "attachment_not_found", "Файл не найден");
  const subject = await findSubject(
    pool,
    attachment.subject_type,
    attachment.subject_id,
    viewerRole === "student" ? viewerUserId : null,
  );
  if (String(subject.user_id) !== String(attachment.student_id)) {
    throw new HttpError(404, "attachment_not_found", "Файл не найден");
  }
  return attachment;
}

async function markRead(pool, { viewerRole, viewerUserId, subjectType, subjectId }) {
  const subject = await findSubject(
    pool,
    subjectType,
    subjectId,
    viewerRole === "student" ? viewerUserId : null,
  );
  const thread = await findThread(pool, subjectType, subjectId);
  if (!thread) return { read: 0 };
  if (String(thread.student_id) !== String(subject.user_id)) {
    throw new HttpError(409, "conversation_owner_mismatch", "Переписка временно недоступна");
  }
  const senderRole = viewerRole === "student" ? "teacher" : "student";
  const column = viewerRole === "student" ? "student_read_at" : "teacher_read_at";
  const result = await pool.query(
    `UPDATE conversation_messages
        SET ${column} = NOW()
      WHERE thread_id = $1 AND sender_role = $2 AND ${column} IS NULL`,
    [thread.id, senderRole],
  );
  return { read: result.rowCount || 0 };
}

async function listStudentUnread(pool, studentId) {
  const { rows } = await pool.query(
    `SELECT t.subject_type, t.subject_id, COUNT(m.id)::INTEGER AS unread_count,
            MAX(m.created_at) AS last_message_at
       FROM conversation_threads AS t
       JOIN conversation_messages AS m ON m.thread_id = t.id
      WHERE t.student_id = $1 AND m.sender_role = 'teacher' AND m.student_read_at IS NULL
      GROUP BY t.id, t.subject_type, t.subject_id
      ORDER BY MAX(m.created_at) DESC`,
    [studentId],
  );
  return rows.map((row) => ({
    subjectType: row.subject_type,
    subjectId: String(row.subject_id),
    unreadCount: Number(row.unread_count),
    lastMessageAt: row.last_message_at,
  }));
}

async function listAdminUnread(pool) {
  const { rows } = await pool.query(
    `SELECT t.subject_type, t.subject_id, t.student_id,
            u.login, u.display_name,
            COUNT(unread.id)::INTEGER AS unread_count,
            last_message.body, last_message.created_at,
            last_message.attachment_filename, last_message.has_message_text,
            COALESCE(h.topic_key, a.topic_key) AS topic_key,
            a.test_key, ms.mock_id,
            CASE WHEN t.subject_type = 'mock'
                 THEN ms.mock_snapshot ->> 'title'
                 ELSE NULL
            END AS subject_title
       FROM conversation_threads AS t
       JOIN users AS u ON u.id = t.student_id
       LEFT JOIN homework_submissions AS h
         ON t.subject_type = 'homework' AND h.id = t.subject_id
       LEFT JOIN mock_submissions AS ms
         ON t.subject_type = 'mock' AND ms.id = t.subject_id
       LEFT JOIN test_attempts AS a
         ON t.subject_type = 'test_attempt' AND a.id = t.subject_id
       JOIN conversation_messages AS unread
         ON unread.thread_id = t.id
        AND unread.sender_role = 'student'
        AND unread.teacher_read_at IS NULL
       JOIN LATERAL (
         SELECT m.body, m.created_at,
                a.original_filename AS attachment_filename,
                a.has_message_text
           FROM conversation_messages AS m
           LEFT JOIN conversation_attachments AS a ON a.message_id = m.id
          WHERE m.thread_id = t.id
            AND m.sender_role = 'student'
            AND m.teacher_read_at IS NULL
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT 1
       ) AS last_message ON TRUE
      GROUP BY t.id, t.subject_type, t.subject_id, t.student_id,
               u.login, u.display_name, last_message.body, last_message.created_at,
               last_message.attachment_filename, last_message.has_message_text,
               h.topic_key, a.topic_key, a.test_key, ms.mock_id, ms.mock_snapshot
      ORDER BY last_message.created_at DESC, t.id DESC`,
  );
  return rows.map((row) => ({
    subjectType: row.subject_type,
    subjectId: String(row.subject_id),
    studentId: String(row.student_id),
    studentName: row.display_name,
    studentLogin: row.login,
    unreadCount: Number(row.unread_count),
    preview: row.attachment_filename && row.has_message_text === false
      ? `Прикреплён файл: ${row.attachment_filename}`
      : row.body,
    attachmentFilename: row.attachment_filename && row.has_message_text !== false
      ? row.attachment_filename
      : null,
    topicId: row.topic_key || null,
    testId: row.test_key || null,
    mockId: row.mock_id || null,
    subjectTitle: row.subject_title || null,
    lastMessageAt: row.created_at,
  }));
}

module.exports = {
  addMessage,
  appendKnownStudentMessage,
  appendKnownTeacherMessage,
  authorizeConversation,
  findAttachment,
  getConversation,
  listAdminUnread,
  listStudentMessages,
  listStudentUnread,
  markRead,
};
