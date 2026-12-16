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

// The owner keeps notifications to the essentials: deadline reminders (test
// and second part) and the teacher's review of the second part. Messages, new
// submissions and mocks do not notify anyone.
const ENABLED_KINDS = Object.freeze(new Set(["deadline_reminder", "submission_reviewed"]));

let settings = { enabled: false, publicOrigin: "", deadlineReminderTime: "18:00" };

function configureNotifications({ enabled, publicOrigin = "", deadlineReminderTime = "18:00" }) {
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
  if (!settings.enabled || !ENABLED_KINDS.has("student_submission")) return;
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
  const kind = senderRole === "teacher" ? "teacher_message" : "student_message";
  if (!settings.enabled || !ENABLED_KINDS.has(kind)) return;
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
  accepted: "✅ Вторая часть проверена и принята",
  needs_revision: "✏️ Вторую часть нужно доработать",
});

// Teacher set a final review status on a second-part homework. "in_review"
// is not worth a ping; mock reviews do not notify.
async function notifySubmissionReviewed(client, { studentId, subjectType, subjectId, status }) {
  if (!settings.enabled || !REVIEW_TEXT[status] || subjectType !== "homework") return;
  const { rows } = await client.query(
    "SELECT topic_key FROM homework_submissions WHERE id = $1",
    [subjectId],
  );
  const topic = topicLabel(rows[0]?.topic_key);
  await enqueueForStudent(
    client,
    studentId,
    "submission_reviewed",
    `review:${subjectType}:${subjectId}`,
    `${REVIEW_TEXT[status]}${topic ? `: «${topic}»` : ""}. Комментарий — в личном кабинете.`,
  );
}

// "первой части" is the test, "второй части" the written homework.
const PART = Object.freeze({ test_deadline: "первой", homework_deadline: "второй" });
const PART_TITLE = Object.freeze({ test_deadline: "Первая часть", homework_deadline: "Вторая часть" });

// One reminder per student and evening, even when a test and a second part
// are due on the same day.
function deadlineReminderText(rows) {
  const ordered = [...rows].sort((left, right) => (left.event_type === "test_deadline" ? -1 : 1)
    - (right.event_type === "test_deadline" ? -1 : 1));
  const types = [...new Set(ordered.map((row) => row.event_type))];
  const day = ordered[0].due_today ? "Сегодня" : "Завтра";
  const part = types.length > 1 ? "первой и второй части" : `${PART[types[0]]} части`;
  const lines = [`⏰ ${day} дедлайн по ${part}! Не забудь отправить работу на платформу.`];
  if (ordered.length === 1) {
    const title = topicLabel(ordered[0].topic_id);
    if (title) lines.push(`«${title}»`);
  } else {
    for (const type of types) {
      const titles = ordered.filter((row) => row.event_type === type)
        .map((row) => topicLabel(row.topic_id)).filter(Boolean).map((title) => `«${title}»`);
      if (titles.length) lines.push(`${PART_TITLE[type]}: ${titles.join(", ")}`);
    }
  }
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

async function enqueueDeadlineReminders(pool) {
  if (!settings.enabled) return 0;
  const { rows } = await pool.query(
    `SELECT e.id, e.user_id, e.event_type, e.topic_id,
            e.deadline_at, FLOOR(EXTRACT(EPOCH FROM e.deadline_at))::BIGINT AS deadline_epoch,
            r.timezone,
            (e.deadline_at AT TIME ZONE r.timezone)::DATE AS deadline_day,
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
        AND e.event_type IN ('homework_deadline', 'test_deadline')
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
      ORDER BY e.user_id, e.deadline_at, e.id
      LIMIT 500`,
    [settings.deadlineReminderTime],
  );
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.user_id}|${String(row.deadline_day)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) {
    const [first, ...rest] = group;
    await pool.query(
      `INSERT INTO notification_outbox (recipient_user_id, kind, dedupe_key, body)
       VALUES ($1, 'deadline_reminder', $2, $3)
       ON CONFLICT DO NOTHING`,
      [first.user_id, `deadline:${first.id}:${first.deadline_epoch}`, withLink(deadlineReminderText(group), "student")],
    );
    // The other deadlines of the evening are covered by that one reminder:
    // record them as done so they are not reminded separately.
    for (const row of rest) {
      await pool.query(
        `INSERT INTO notification_outbox (recipient_user_id, kind, dedupe_key, body, cancelled_at, last_error)
         VALUES ($1, 'deadline_reminder', $2, 'merged', NOW(), 'merged')
         ON CONFLICT DO NOTHING`,
        [row.user_id, `deadline:${row.id}:${row.deadline_epoch}`],
      );
    }
  }
  return groups.size;
}

module.exports = {
  ENABLED_KINDS,
  configureNotifications,
  enqueueDeadlineReminders,
  notificationsEnabled,
  notifyConversationMessage,
  notifyStudentSubmission,
  notifySubmissionReviewed,
  // exported for tests
  deadlineTime,
};
