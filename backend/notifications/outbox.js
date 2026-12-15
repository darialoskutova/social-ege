"use strict";

// Notification outbox. Events are written in the same database transaction
// as the action that caused them, so a rolled-back action never notifies.
// A background worker (delivery.js) sends them later as browser push
// notifications and, if the bot is configured, Telegram messages.
//
// Privacy rule: texts never include message bodies, teacher comments, grades
// or student names. The channel only learns that "something happened" plus a
// non-personal topic or mock title, and the person opens the cabinet to read.

const { findTopic } = require("../study-plan/course-catalog");
const { findMock } = require("../learning/mock-catalog");

let settings = { enabled: false, publicOrigin: "", deadlineReminderTime: "22:15" };

function configureNotifications({ enabled, publicOrigin = "", deadlineReminderTime = "22:15" }) {
  settings = Object.freeze({ enabled: Boolean(enabled), publicOrigin, deadlineReminderTime });
}

function notificationsEnabled() {
  return settings.enabled;
}

function topicLabel(topicId) {
  const topic = topicId ? findTopic(topicId) : null;
  if (!topic) return "";
  return `тема ${topic.lessonLabel}. ${topic.title}`;
}

function quoted(text) {
  return text ? ` «${text}»` : "";
}

async function subjectLabel(client, subjectType, subjectId) {
  if (subjectType === "homework") {
    const { rows } = await client.query(
      "SELECT topic_key FROM homework_submissions WHERE id = $1",
      [subjectId],
    );
    return `ДЗ${quoted(topicLabel(rows[0]?.topic_key))}`;
  }
  if (subjectType === "mock") {
    const { rows } = await client.query(
      "SELECT mock_snapshot->>'title' AS title FROM mock_submissions WHERE id = $1",
      [subjectId],
    );
    return `пробник${quoted(rows[0]?.title || "")}`;
  }
  if (subjectType === "test_attempt") {
    const { rows } = await client.query(
      "SELECT topic_key FROM test_attempts WHERE id = $1",
      [subjectId],
    );
    return `тест${quoted(topicLabel(rows[0]?.topic_key))}`;
  }
  return "работа";
}

function withLink(text, audience) {
  if (!settings.publicOrigin) return text;
  const path = audience === "teacher" ? "/admin/" : "/";
  return `${text}\n\nОткрыть: ${settings.publicOrigin}${path}`;
}

async function enqueueForStudent(client, studentId, kind, dedupeKey, body) {
  await client.query(
    `INSERT INTO notification_outbox (recipient_user_id, kind, dedupe_key, body)
     SELECT u.id, $2, $3, $4
       FROM users u
      WHERE u.id = $1 AND u.account_status = 'active'
        AND (EXISTS (SELECT 1 FROM telegram_links t WHERE t.user_id = u.id)
            OR EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id))
     ON CONFLICT DO NOTHING`,
    [studentId, kind, dedupeKey, withLink(body, "student")],
  );
}

async function enqueueForTeachers(client, kind, dedupeKey, body) {
  await client.query(
    `INSERT INTO notification_outbox (recipient_user_id, kind, dedupe_key, body)
     SELECT u.id, $1, $2, $3
       FROM users u
      WHERE u.role IN ('admin', 'teacher') AND u.account_status = 'active'
        AND (EXISTS (SELECT 1 FROM telegram_links t WHERE t.user_id = u.id)
            OR EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id))
     ON CONFLICT DO NOTHING`,
    [kind, dedupeKey, withLink(body, "teacher")],
  );
}

// Student uploaded (or re-uploaded) homework or a thematic mock.
async function notifyStudentSubmission(client, { subjectType, subjectId }) {
  if (!settings.enabled) return;
  const label = await subjectLabel(client, subjectType, subjectId);
  await enqueueForTeachers(
    client,
    "student_submission",
    `submission:${subjectType}:${subjectId}`,
    `📥 Новая работа на проверку: ${label}.`,
  );
}

// A message in a work conversation, from either side.
async function notifyConversationMessage(client, { senderRole, studentId, subjectType, subjectId }) {
  if (!settings.enabled) return;
  const label = await subjectLabel(client, subjectType, subjectId);
  const dedupeKey = `message:${subjectType}:${subjectId}`;
  if (senderRole === "teacher") {
    await enqueueForStudent(
      client,
      studentId,
      "teacher_message",
      dedupeKey,
      `💬 Новое сообщение от преподавателя: ${label}.`,
    );
  } else {
    await enqueueForTeachers(
      client,
      "student_message",
      dedupeKey,
      `💬 Новое сообщение от ученика: ${label}.`,
    );
  }
}

const REVIEW_TEXT = Object.freeze({
  accepted: "✅ Работа проверена и принята",
  needs_revision: "✏️ Работу нужно доработать",
});

// Teacher set a final review status. "in_review" is not worth a ping.
async function notifySubmissionReviewed(client, { studentId, subjectType, subjectId, status }) {
  if (!settings.enabled || !REVIEW_TEXT[status]) return;
  const label = await subjectLabel(client, subjectType, subjectId);
  await enqueueForStudent(
    client,
    studentId,
    "submission_reviewed",
    `review:${subjectType}:${subjectId}`,
    `${REVIEW_TEXT[status]}: ${label}. Комментарий — в личном кабинете.`,
  );
}

// What the reminder is about: "второй части" (homework), "первой части"
// (test) or "пробнику", plus the topic or mock title on its own line.
function deadlineSubject(row) {
  if (row.event_type === "homework_deadline") return { part: "второй части", title: topicLabel(row.topic_id) };
  if (row.event_type === "test_deadline") return { part: "первой части", title: topicLabel(row.topic_id) };
  const mock = findMock(row.mock_id, row.mock_version);
  return { part: "пробнику", title: mock?.title || "" };
}

function deadlineReminderText(row) {
  const { part, title } = deadlineSubject(row);
  const day = row.due_today ? "Сегодня" : "Завтра";
  const lines = [`⏰ ${day} дедлайн по ${part}! Не забудь отправить работу на платформу.`];
  if (title) lines.push(`«${title}»`);
  return lines.join("\n");
}

function deadlineTime(date, timeZone) {
  const format = (zone) => new Intl.DateTimeFormat("ru-RU", {
    timeZone: zone,
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  try {
    return format(timeZone);
  } catch {
    return `${format("Europe/Moscow")} (МСК)`;
  }
}

// Called periodically by the worker (every 10 minutes). A reminder is due at
// <deadlineReminderTime> (22:15 by default) on the evening before the deadline day, in the
// student's time zone. If that moment was missed by more than an hour (the
// student linked Telegram late, or the server was down), it is sent in the
// next daytime window, 09:00–21:59, and never at night. Students with push
// notifications or Telegram only,
// and only while the work is not submitted.
async function enqueueDeadlineReminders(pool) {
  if (!settings.enabled) return 0;
  const { rows } = await pool.query(
    `SELECT e.id, e.user_id, e.event_type, e.topic_id, e.mock_id, e.mock_version,
            e.deadline_at, FLOOR(EXTRACT(EPOCH FROM e.deadline_at))::BIGINT AS deadline_epoch,
            r.timezone,
            (e.deadline_at AT TIME ZONE r.timezone)::DATE = (NOW() AT TIME ZONE r.timezone)::DATE AS due_today
       FROM study_schedule_events e
       JOIN users u ON u.id = e.user_id AND u.account_status = 'active'
       LEFT JOIN student_study_plans p ON p.user_id = e.user_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(p.timezone, 'Europe/Moscow') AS timezone
      ) AS tz
      CROSS JOIN LATERAL (
        SELECT tz.timezone,
               (((e.deadline_at AT TIME ZONE tz.timezone)::DATE - 1)
                 + $1::TIME) AT TIME ZONE tz.timezone AS remind_at
      ) AS r
      WHERE e.status = 'scheduled'
        AND (EXISTS (SELECT 1 FROM telegram_links t WHERE t.user_id = e.user_id)
            OR EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = e.user_id))
        AND e.event_type IN ('homework_deadline', 'test_deadline', 'thematic_mock')
        AND e.deadline_at > NOW()
        AND e.deadline_at <= NOW() + INTERVAL '3 days'
        AND NOW() >= r.remind_at
        AND (NOW() < r.remind_at + INTERVAL '1 hour'
             OR EXTRACT(HOUR FROM NOW() AT TIME ZONE r.timezone) BETWEEN 9 AND 21)
        AND NOT EXISTS (
          SELECT 1 FROM notification_outbox o
           WHERE o.recipient_user_id = e.user_id
             AND o.kind = 'deadline_reminder'
             AND o.dedupe_key = 'deadline:' || e.id || ':' || FLOOR(EXTRACT(EPOCH FROM e.deadline_at))::BIGINT
        )
        AND NOT (e.event_type = 'homework_deadline' AND EXISTS (
          SELECT 1 FROM homework_submissions h
           WHERE h.user_id = e.user_id AND h.topic_key = e.topic_id))
        AND NOT (e.event_type = 'test_deadline' AND EXISTS (
          SELECT 1 FROM test_attempts a
           WHERE a.user_id = e.user_id AND a.test_key = e.test_key))
        AND NOT (e.event_type = 'thematic_mock' AND EXISTS (
          SELECT 1 FROM mock_submissions m
           WHERE m.user_id = e.user_id AND m.mock_id = e.mock_id AND m.mock_version = e.mock_version))
      ORDER BY e.deadline_at
      LIMIT 200`,
    [settings.deadlineReminderTime],
  );
  for (const row of rows) {
    const body = withLink(deadlineReminderText(row), "student");
    await pool.query(
      `INSERT INTO notification_outbox (recipient_user_id, kind, dedupe_key, body)
       VALUES ($1, 'deadline_reminder', $2, $3)
       ON CONFLICT DO NOTHING`,
      [row.user_id, `deadline:${row.id}:${row.deadline_epoch}`, body],
    );
  }
  return rows.length;
}

module.exports = {
  configureNotifications,
  enqueueDeadlineReminders,
  notificationsEnabled,
  notifyConversationMessage,
  notifyStudentSubmission,
  notifySubmissionReviewed,
  // exported for tests
  deadlineTime,
};
