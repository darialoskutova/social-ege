"use strict";

const { HttpError } = require("../lib/http-error");
const { withTransaction } = require("../lib/transaction");
const { findMock } = require("../learning/mock-catalog");
const { courseTopics, findTopic, mandatoryMockForSection, publicCourseCatalog } = require("./course-catalog");
const {
  TIMEZONE,
  addDays,
  deadlineAt,
  generateStudyPlan,
  nextStudyDate,
  todayInTimezone,
} = require("./generator");

const eventColumns = `id, user_id, event_type, topic_id, test_key, lesson_part,
  mock_id, mock_version, scheduled_date, original_scheduled_date, deadline_at,
  status, source, change_note, created_at, updated_at, cancelled_at, completed_at`;

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function serializePlan(row) {
  if (!row) return null;
  return {
    userId: String(row.user_id),
    startTopicId: row.start_topic_id,
    effectiveFrom: dateOnly(row.effective_from),
    targetEndDate: dateOnly(row.target_end_date),
    lessonWeekdays: (row.lesson_weekdays || []).map(Number),
    lessonsPerTopic: Number(row.lessons_per_topic),
    topicLessonCounts: row.topic_lesson_counts || {},
    timezone: row.timezone,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    generatedAt: row.generated_at,
  };
}

function serializeEvent(row) {
  const topic = row.topic_id ? findTopic(row.topic_id) : null;
  const mock = row.mock_id && row.mock_version ? findMock(row.mock_id, row.mock_version) : null;
  return {
    id: String(row.id),
    eventType: row.event_type,
    topicId: row.topic_id,
    topic: topic ? {
      id: topic.id,
      lesson: topic.lesson,
      lessonLabel: topic.lessonLabel,
      title: topic.title,
      sectionId: topic.sectionId,
      sectionLabel: topic.sectionLabel,
    } : null,
    testKey: row.test_key,
    lessonPart: row.lesson_part === null ? null : Number(row.lesson_part),
    mockId: row.mock_id,
    mockVersion: row.mock_version,
    mock: mock ? { title: mock.title, sectionLabel: mock.sectionLabel } : null,
    scheduledDate: dateOnly(row.scheduled_date),
    originalScheduledDate: dateOnly(row.original_scheduled_date),
    deadlineAt: row.deadline_at ? new Date(row.deadline_at).toISOString() : null,
    status: row.status,
    source: row.source,
    changeNote: row.change_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function eventKey(event) {
  if (event.eventType === "thematic_mock") return `mock:${event.mockId}:${event.mockVersion}`;
  if (event.eventType === "lesson") return `lesson:${event.topicId}:${event.lessonPart}`;
  return `${event.eventType}:${event.topicId}`;
}

function rowKey(row) {
  return eventKey({
    eventType: row.event_type,
    topicId: row.topic_id,
    lessonPart: row.lesson_part,
    mockId: row.mock_id,
    mockVersion: row.mock_version,
  });
}

function compareScheduleDates(current, planned) {
  const grouped = new Map();
  for (const [side, events] of [["before", current], ["after", planned]]) {
    for (const event of events) {
      const key = eventKey(event);
      if (!grouped.has(key)) grouped.set(key, { before: [], after: [] });
      grouped.get(key)[side].push(event);
    }
  }
  const changes = [];
  for (const { before, after } of grouped.values()) {
    // Match unchanged dates first, including plans with more than one replacement lesson.
    const moved = before.filter((event) => {
      const unchanged = after.findIndex((candidate) => candidate.scheduledDate === event.scheduledDate);
      if (unchanged === -1) return true;
      after.splice(unchanged, 1);
      return false;
    });
    for (let index = 0; index < Math.max(moved.length, after.length); index += 1) {
      const source = moved[index];
      const target = after[index];
      const event = target || source;
      const mock = event.mockId ? findMock(event.mockId, event.mockVersion) : null;
      changes.push({
        eventType: event.eventType,
        topicId: event.topicId,
        lessonPart: event.lessonPart,
        mock: mock ? { title: mock.title } : null,
        before: source?.scheduledDate || null,
        after: target?.scheduledDate || null,
      });
    }
  }
  return changes.sort((left, right) => (left.before || left.after).localeCompare(right.before || right.after));
}

function generatedRow(event) {
  return [
    event.eventType,
    event.topicId,
    event.testKey,
    event.lessonPart,
    event.mockId,
    event.mockVersion,
    event.scheduledDate,
    event.deadlineAt,
  ];
}

async function ensureStudent(client, userId) {
  const { rows } = await client.query(
    `SELECT id FROM users
      WHERE id = $1 AND role = 'student' AND account_status <> 'archived' FOR UPDATE`,
    [userId],
  );
  if (!rows[0]) throw new HttpError(404, "student_not_found", "Ученик не найден");
}

async function readPlan(client, userId) {
  const { rows } = await client.query(
    `SELECT user_id, start_topic_id, effective_from, target_end_date,
            lesson_weekdays, lessons_per_topic, timezone, topic_lesson_counts,
            created_at, updated_at, generated_at
       FROM student_study_plans
      WHERE user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

async function readEvents(client, userId, { includeSuperseded = false } = {}) {
  const { rows } = await client.query(
    `SELECT ${eventColumns}
       FROM study_schedule_events
      WHERE user_id = $1 ${includeSuperseded ? "" : "AND status <> 'superseded'"}
      ORDER BY scheduled_date, id`,
    [userId],
  );
  return rows;
}

function nearest(events, type, today) {
  return events.find((event) => event.status === "scheduled"
    && event.eventType === type && event.scheduledDate >= today) || null;
}

async function getStudyPlan(pool, userId, options = {}) {
  const planRow = await readPlan(pool, userId);
  if (!planRow) {
    return {
      plan: null,
      events: [],
      nextLesson: null,
      nextDeadline: null,
      summary: null,
      message: "Расписание пока не настроено преподавателем",
    };
  }
  const events = (await readEvents(pool, userId, options)).map(serializeEvent);
  const today = todayInTimezone(planRow.timezone || TIMEZONE, options.now);
  const active = events.filter((event) => event.status === "scheduled" && event.scheduledDate >= today);
  const nextLesson = active.find((event) => event.eventType === "lesson") || null;
  const nextDeadline = active.find((event) => event.eventType !== "lesson") || null;
  return {
    plan: serializePlan(planRow),
    events,
    nextLesson,
    nextDeadline,
    summary: summarizeStoredEvents(events, today, dateOnly(planRow.target_end_date)),
    message: null,
  };
}

function previewStudyPlan(settings, options = {}) {
  return generateStudyPlan(settings, options);
}

async function protectedEventKeys(client, userId, fromDate) {
  const { rows } = await client.query(
    `SELECT event_type, topic_id, lesson_part, mock_id, mock_version, status, scheduled_date
       FROM study_schedule_events AS e
      WHERE e.user_id = $1
        AND e.status <> 'superseded'
        AND (
          e.status = 'completed'
          OR (e.scheduled_date < $2 AND e.status = 'scheduled')
          OR (e.scheduled_date >= $2 AND (
            e.status = 'cancelled'
            OR (e.event_type = 'test_deadline' AND EXISTS (
                  SELECT 1 FROM test_attempts t
                   WHERE t.user_id = e.user_id AND t.topic_key = e.topic_id))
            OR (e.event_type = 'homework_deadline' AND EXISTS (
                  SELECT 1 FROM homework_submissions h
                   WHERE h.user_id = e.user_id AND h.topic_key = e.topic_id))
            OR (e.event_type = 'thematic_mock' AND EXISTS (
                  SELECT 1 FROM mock_submissions m
                   WHERE m.user_id = e.user_id AND m.mock_id = e.mock_id
                     AND m.mock_version = e.mock_version))
          ))
        )`,
    [userId, fromDate],
  );
  // After a course restart the past still holds lessons with the same keys. An
  // event that is planned again must survive the next save or recalculation.
  const planned = new Set((await readEvents(client, userId))
    .filter((row) => row.status === "scheduled" && dateOnly(row.scheduled_date) >= fromDate)
    .map(rowKey));
  return new Set(rows
    .filter((row) => !(row.status === "scheduled" && dateOnly(row.scheduled_date) < fromDate
      && planned.has(rowKey(row))))
    .map(rowKey));
}

async function supersedeMutableFuture(client, userId, fromDate, { preserveSubmitted = true, keepIds = [] } = {}) {
  await client.query(
    `UPDATE study_schedule_events AS e
        SET status = 'superseded', updated_at = NOW(),
            change_note = CASE WHEN change_note = '' THEN 'future_recalculation' ELSE change_note END
      WHERE e.user_id = $1 AND e.scheduled_date >= $2 AND e.status = 'scheduled'
        AND NOT (e.id = ANY($3::BIGINT[]))
        ${preserveSubmitted ? `AND NOT (
          (e.event_type = 'test_deadline' AND EXISTS (
             SELECT 1 FROM test_attempts t
              WHERE t.user_id = e.user_id AND t.topic_key = e.topic_id))
          OR (e.event_type = 'homework_deadline' AND EXISTS (
             SELECT 1 FROM homework_submissions h
              WHERE h.user_id = e.user_id AND h.topic_key = e.topic_id))
          OR (e.event_type = 'thematic_mock' AND EXISTS (
             SELECT 1 FROM mock_submissions m
              WHERE m.user_id = e.user_id AND m.mock_id = e.mock_id
                AND m.mock_version = e.mock_version))
        )` : ""}`,
    [userId, fromDate, keepIds],
  );
}

async function insertGeneratedEvents(client, userId, events, fromDate, protectedKeys) {
  const selected = events.filter((event) => event.scheduledDate >= fromDate
    && !protectedKeys.has(eventKey(event)));
  if (!selected.length) return 0;
  const values = [userId];
  const rows = selected.map((event, index) => {
    const offset = 2 + (index * 8);
    values.push(...generatedRow(event));
    return `($1, $${offset}, $${offset + 1}, $${offset + 2}, $${offset + 3},
      $${offset + 4}, $${offset + 5}, $${offset + 6}::DATE, $${offset + 7}::TIMESTAMPTZ,
      'scheduled', 'generated')`;
  });
  await client.query(
    `INSERT INTO study_schedule_events (
       user_id, event_type, topic_id, test_key, lesson_part, mock_id, mock_version,
       scheduled_date, deadline_at, status, source
     ) VALUES ${rows.join(",")}`,
    values,
  );
  return selected.length;
}

function summarizeStoredEvents(events, fromDate, targetEndDate, warnings = []) {
  const active = events.filter((event) => event.status === "scheduled"
    && event.scheduledDate >= fromDate);
  const lessons = active.filter((event) => event.eventType === "lesson");
  const dates = active.map((event) => event.scheduledDate).sort();
  const expectedEndDate = dates.at(-1) || null;
  const missingLessonSlots = targetEndDate
    ? lessons.filter((event) => event.scheduledDate > targetEndDate).length
    : 0;
  return {
    firstLessonDate: lessons[0]?.scheduledDate || null,
    expectedEndDate,
    topicCount: new Set(lessons.map((event) => event.topicId).filter(Boolean)).size,
    lessonCount: lessons.length,
    thematicMockCount: active.filter((event) => event.eventType === "thematic_mock").length,
    missingLessonSlots,
    warnings,
  };
}

async function writeAudit(client, actorId, action, userId, metadata = {}) {
  await client.query(
    `INSERT INTO audit_log (actor_user_id, action, target_type, target_id, metadata)
     VALUES ($1, $2, 'student_study_plan', $3, $4::JSONB)`,
    [actorId, action, String(userId), JSON.stringify(metadata)],
  );
}

async function firstFutureLesson(client, userId, fromDate) {
  const { rows } = await client.query(
    `SELECT topic_id, lesson_part FROM study_schedule_events
      WHERE user_id = $1 AND event_type = 'lesson' AND status = 'scheduled'
        AND scheduled_date >= $2::DATE
      ORDER BY scheduled_date, id LIMIT 1`,
    [userId, fromDate],
  );
  return rows[0] || null;
}

// No lesson is planned from fromDate on (for example, every future lesson was
// removed): continue right after the last lesson already held, or from the
// start topic when there was none. Null when the course is finished.
async function resumeAfterPastLessons(client, userId, fromDate, settings) {
  const { rows } = await client.query(
    `SELECT topic_id, lesson_part FROM study_schedule_events
      WHERE user_id = $1 AND event_type = 'lesson'
        AND (status = 'completed' OR (status = 'scheduled' AND scheduled_date < $2::DATE))
      ORDER BY scheduled_date DESC, lesson_part DESC, id DESC LIMIT 1`,
    [userId, fromDate],
  );
  const startIndex = courseTopics.findIndex((topic) => topic.id === settings.startTopicId);
  const last = rows[0];
  const lastIndex = last ? courseTopics.findIndex((topic) => topic.id === last.topic_id) : -1;
  if (lastIndex < startIndex) return { topic_id: settings.startTopicId, lesson_part: 1 };
  const lastPart = settings.topicLessonCounts[last.topic_id] ?? settings.lessonsPerTopic;
  if (Number(last.lesson_part) < lastPart) {
    return { topic_id: last.topic_id, lesson_part: Number(last.lesson_part) + 1 };
  }
  const next = courseTopics[lastIndex + 1];
  return next ? { topic_id: next.id, lesson_part: 1 } : null;
}

async function generateRemainingPlan(client, userId, settings, firstFuture, fromDate, options) {
  const topicId = firstFuture.topic_id;
  let startLessonPart = Number(firstFuture.lesson_part);
  const lastPart = settings.topicLessonCounts[topicId] ?? settings.lessonsPerTopic;
  const events = options.preservePriorDeadlines === false ? [] : await readEvents(client, userId);
  const pastLessons = events.filter((event) => event.event_type === "lesson"
    && (event.status === "completed" || (event.status === "scheduled" && dateOnly(event.scheduled_date) < fromDate)));
  if (startLessonPart > lastPart && !pastLessons.some((event) => event.topic_id === topicId && Number(event.lesson_part) === lastPart)) {
    startLessonPart = lastPart;
  }
  const generated = generateStudyPlan({
    ...settings,
    startTopicId: topicId,
    effectiveFrom: settings.effectiveFrom > fromDate ? settings.effectiveFrom : fromDate,
  }, { ...options, startLessonPart });

  // Deadlines from taught topics outside the regenerated schedule still belong to the student.
  const futureTopics = new Set(generated.events.filter((event) => event.eventType === "lesson").map((event) => event.topicId));
  const taughtTopics = new Set(pastLessons.map((event) => event.topic_id).filter((id) => !futureTopics.has(id)));
  const taughtMocks = new Set(courseTopics.flatMap((topic, index) => {
    if (!taughtTopics.has(topic.id) || courseTopics[index + 1]?.sectionId === topic.sectionId) return [];
    const mock = mandatoryMockForSection(topic.sectionId);
    return mock ? [`${mock.mockId}:${mock.contentVersion}`] : [];
  }));
  const keepIds = events.filter((event) => event.status === "scheduled" && dateOnly(event.scheduled_date) >= fromDate
    && ((taughtTopics.has(event.topic_id) && ["test_deadline", "homework_deadline"].includes(event.event_type))
      || (event.event_type === "thematic_mock" && taughtMocks.has(`${event.mock_id}:${event.mock_version}`))))
    .map((event) => String(event.id));
  return { generated, keepIds };
}

async function prepareStudyPlanUpdate(client, userId, settings, existing, options) {
  const { settings: validated, ...newPlan } = previewStudyPlan({
    ...settings,
    lessonsPerTopic: settings.lessonsPerTopic ?? existing?.lessons_per_topic,
    topicLessonCounts: settings.topicLessonCounts ?? existing?.topic_lesson_counts,
  }, options);
  const today = todayInTimezone(validated.timezone, options.now);
  if (existing && options.recalculateFrom && options.recalculateFrom < today) {
    throw new HttpError(409, "past_recalculation_forbidden", "Прошедшие события нельзя пересчитать");
  }
  const fromDate = existing ? (options.recalculateFrom || today) : "0001-01-01";
  if (!existing) return { validated, fromDate, generated: newPlan, keepIds: [], preserveSubmitted: true };

  const startTopicChanged = validated.startTopicId !== existing.start_topic_id;
  const firstFuture = startTopicChanged
    ? { topic_id: validated.startTopicId, lesson_part: 1 }
    : (await firstFutureLesson(client, userId, fromDate))
      || await resumeAfterPastLessons(client, userId, fromDate, validated);
  const remaining = firstFuture
    ? await generateRemainingPlan(client, userId, {
      ...validated, effectiveFrom: settings.effectiveFrom,
    }, firstFuture, fromDate, { ...options, preservePriorDeadlines: !startTopicChanged })
    : { generated: null, keepIds: [] };
  if (remaining.generated && (startTopicChanged || dateOnly(settings.effectiveFrom) !== dateOnly(existing.effective_from))) {
    validated.effectiveFrom = remaining.generated.settings.effectiveFrom;
  } else {
    validated.effectiveFrom = dateOnly(existing.effective_from);
  }
  return { validated, fromDate, ...remaining, preserveSubmitted: !startTopicChanged };
}

async function previewStudentStudyPlan(pool, userId, settings, options = {}) {
  const existing = await readPlan(pool, userId);
  const { validated, fromDate, generated, keepIds, preserveSubmitted } = await prepareStudyPlanUpdate(
    pool, userId, settings, existing, options,
  );
  if (!existing) return { settings: validated, ...generated };
  const protectedKeys = preserveSubmitted ? await protectedEventKeys(pool, userId, fromDate) : new Set();
  const keptIds = new Set(keepIds);
  const current = (await readEvents(pool, userId)).map(serializeEvent).filter((event) => event.status === "scheduled"
    && event.scheduledDate >= fromDate);
  const kept = current.filter((event) => !generated || keptIds.has(event.id) || protectedKeys.has(eventKey(event)));
  const planned = (generated?.events || []).filter((event) => event.scheduledDate >= fromDate
    && !protectedKeys.has(eventKey(event)));
  const events = [...kept, ...planned].sort((left, right) => left.scheduledDate.localeCompare(right.scheduledDate));
  return {
    settings: validated,
    events,
    dateChanges: compareScheduleDates(current, events),
    summary: summarizeStoredEvents(events, fromDate, validated.targetEndDate, generated?.summary?.warnings),
  };
}

async function saveStudyPlan(pool, userId, settings, actorId, options = {}) {
  return withTransaction(pool, async (client) => {
    await ensureStudent(client, userId);
    const existing = await readPlan(client, userId);
    const { validated, fromDate, generated, keepIds, preserveSubmitted } = await prepareStudyPlanUpdate(
      client, userId, settings, existing, options,
    );
    const protectedKeys = existing && preserveSubmitted
      ? await protectedEventKeys(client, userId, fromDate)
      : new Set();
    if (existing && generated) await supersedeMutableFuture(client, userId, fromDate, { keepIds, preserveSubmitted });
    await client.query(
      `INSERT INTO student_study_plans (
         user_id, start_topic_id, effective_from, target_end_date,
         lesson_weekdays, lessons_per_topic, timezone, topic_lesson_counts, generated_at
       ) VALUES ($1, $2, $3::DATE, $4::DATE, $5::SMALLINT[], $6, $7, $8::JSONB, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         start_topic_id = EXCLUDED.start_topic_id,
         effective_from = EXCLUDED.effective_from,
         target_end_date = EXCLUDED.target_end_date,
         lesson_weekdays = EXCLUDED.lesson_weekdays,
         lessons_per_topic = EXCLUDED.lessons_per_topic,
         timezone = EXCLUDED.timezone,
         topic_lesson_counts = EXCLUDED.topic_lesson_counts,
         updated_at = NOW(), generated_at = NOW()`,
      [userId, validated.startTopicId, validated.effectiveFrom,
        validated.targetEndDate, validated.lessonWeekdays,
        validated.lessonsPerTopic, validated.timezone, JSON.stringify(validated.topicLessonCounts)],
    );
    const inserted = generated
      ? await insertGeneratedEvents(client, userId, generated.events, fromDate, protectedKeys)
      : 0;
    await writeAudit(client, actorId, existing ? "study_plan.updated" : "study_plan.created", userId, {
      fromDate: existing ? fromDate : null,
      insertedEvents: inserted,
    });
    const stored = await getStudyPlan(client, userId, options);
    return {
      ...stored,
      summary: summarizeStoredEvents(
        stored.events,
        existing ? fromDate : stored.plan.effectiveFrom,
        stored.plan.targetEndDate,
        generated?.summary?.warnings || [],
      ),
    };
  });
}

async function hasSubmission(client, userId, event) {
  if (event.event_type === "test_deadline") {
    const { rows } = await client.query(
      "SELECT 1 FROM test_attempts WHERE user_id = $1 AND topic_key = $2 LIMIT 1",
      [userId, event.topic_id],
    );
    return Boolean(rows[0]);
  }
  if (event.event_type === "homework_deadline") {
    const { rows } = await client.query(
      "SELECT 1 FROM homework_submissions WHERE user_id = $1 AND topic_key = $2 LIMIT 1",
      [userId, event.topic_id],
    );
    return Boolean(rows[0]);
  }
  if (event.event_type === "thematic_mock") {
    const { rows } = await client.query(
      `SELECT 1 FROM mock_submissions
        WHERE user_id = $1 AND mock_id = $2 AND mock_version = $3 LIMIT 1`,
      [userId, event.mock_id, event.mock_version],
    );
    return Boolean(rows[0]);
  }
  return false;
}

async function updateRelatedDeadline(client, userId, event, newDate, plan, today) {
  const warnings = [];
  if (event.event_type !== "lesson") return warnings;
  const lessonCount = plan.topic_lesson_counts?.[event.topic_id] ?? Number(plan.lessons_per_topic);
  const timezone = plan.timezone;
  if (Number(event.lesson_part) === 1) {
    const { rows: nextRows } = await client.query(
      `SELECT scheduled_date FROM study_schedule_events
        WHERE user_id = $1 AND event_type = 'lesson' AND status = 'scheduled'
          AND id <> $2 AND scheduled_date > $3::DATE
        ORDER BY scheduled_date, id LIMIT 1`,
      [userId, event.id, newDate],
    );
    const nextDate = dateOnly(nextRows[0]?.scheduled_date)
      || (lessonCount === 1 ? nextStudyDate(addDays(newDate, 1), plan.lesson_weekdays.map(Number)) : null);
    if (!nextDate) {
      warnings.push("После переноса не найдено следующее занятие для расчёта дедлайна теста.");
    } else {
      const testDate = addDays(nextDate, -1);
      const protectedResult = await client.query(
        "SELECT 1 FROM test_attempts WHERE user_id = $1 AND topic_key = $2 LIMIT 1",
        [userId, event.topic_id],
      );
      if (!protectedResult.rows[0]) {
        await client.query(
          `UPDATE study_schedule_events
              SET scheduled_date = $3::DATE, deadline_at = $4::TIMESTAMPTZ,
                  updated_at = NOW(), source = 'manual'
            WHERE user_id = $1 AND topic_id = $2 AND event_type = 'test_deadline'
              AND status = 'scheduled' AND scheduled_date >= $5::DATE`,
          [userId, event.topic_id, testDate, deadlineAt(testDate, timezone), today],
        );
      }
    }
  }
  if (Number(event.lesson_part) === lessonCount) {
    const homeworkDate = addDays(newDate, 3);
    const protectedResult = await client.query(
      "SELECT 1 FROM homework_submissions WHERE user_id = $1 AND topic_key = $2 LIMIT 1",
      [userId, event.topic_id],
    );
    if (!protectedResult.rows[0]) {
      await client.query(
        `UPDATE study_schedule_events
            SET scheduled_date = $3::DATE, deadline_at = $4::TIMESTAMPTZ,
                updated_at = NOW(), source = 'manual'
          WHERE user_id = $1 AND topic_id = $2 AND event_type = 'homework_deadline'
            AND status = 'scheduled' AND scheduled_date >= $5::DATE`,
        [userId, event.topic_id, homeworkDate, deadlineAt(homeworkDate, timezone), today],
      );
    }
  }
  return warnings;
}

async function changeStudyEvent(pool, userId, eventId, change, actorId, options = {}) {
  return withTransaction(pool, async (client) => {
    await ensureStudent(client, userId);
    const plan = await readPlan(client, userId);
    if (!plan) throw new HttpError(404, "study_plan_not_found", "Учебный план не настроен");
    const { rows } = await client.query(
      `SELECT ${eventColumns} FROM study_schedule_events
        WHERE id = $1 AND user_id = $2 AND status <> 'superseded' FOR UPDATE`,
      [eventId, userId],
    );
    const event = rows[0];
    if (!event) throw new HttpError(404, "schedule_event_not_found", "Событие не найдено");
    const today = todayInTimezone(plan.timezone, options.now);
    if (dateOnly(event.scheduled_date) < today || event.status === "completed") {
      throw new HttpError(409, "past_event_locked", "Прошедшее событие нельзя изменить");
    }
    if (change.date && change.date < today) {
      throw new HttpError(409, "past_event_date_forbidden", "Нельзя перенести событие в прошлое");
    }
    if (await hasSubmission(client, userId, event)) {
      throw new HttpError(409, "submitted_event_locked", "По этому событию уже отправлена работа");
    }
    const lessonAction = ["move", "cancel", "restore", "replace"].includes(change.action);
    if ((lessonAction && event.event_type !== "lesson")
      || (change.action === "set_deadline" && event.event_type === "lesson")) {
      throw new HttpError(409, "invalid_event_action", "Это действие не подходит для выбранного события");
    }

    const warnings = [];
    if (change.action === "cancel") {
      if (event.status === "cancelled") throw new HttpError(409, "event_already_cancelled", "Занятие уже отменено");
      await client.query(
        `UPDATE study_schedule_events SET status = 'cancelled', cancelled_at = NOW(),
                source = 'manual', updated_at = NOW(), change_note = 'cancelled_by_teacher'
          WHERE id = $1 AND user_id = $2`,
        [eventId, userId],
      );
      if (event.event_type === "lesson") {
        warnings.push("У темы стало меньше запланированных занятий. При необходимости перенесите занятие или пересчитайте будущее расписание.");
      }
    } else if (change.action === "restore") {
      if (event.status !== "cancelled") throw new HttpError(409, "event_not_cancelled", "Событие не отменено");
      await client.query(
        `UPDATE study_schedule_events SET status = 'scheduled', cancelled_at = NULL,
                source = 'manual', updated_at = NOW(), change_note = 'restored_by_teacher'
          WHERE id = $1 AND user_id = $2`,
        [eventId, userId],
      );
    } else if (change.action === "replace") {
      if (event.status !== "cancelled" || event.event_type !== "lesson") {
        throw new HttpError(409, "replacement_not_allowed", "Заменяющее занятие можно создать только для отменённого занятия");
      }
      await client.query(
        `INSERT INTO study_schedule_events (
           user_id, event_type, topic_id, lesson_part, scheduled_date,
           status, source, change_note
         ) VALUES ($1, 'lesson', $2, $3, $4::DATE, 'scheduled', 'manual', $5)`,
        [userId, event.topic_id, event.lesson_part, change.date, `replacement_for:${event.id}`],
      );
      warnings.push(...await updateRelatedDeadline(client, userId, event, change.date, plan, today));
    } else {
      const newDate = change.date;
      const newDeadline = event.event_type === "lesson" ? null : deadlineAt(newDate, plan.timezone);
      await client.query(
        `UPDATE study_schedule_events
            SET original_scheduled_date = COALESCE(original_scheduled_date, scheduled_date),
                scheduled_date = $3::DATE, deadline_at = $4::TIMESTAMPTZ,
                source = 'manual', updated_at = NOW(), change_note = $5
          WHERE id = $1 AND user_id = $2`,
        [eventId, userId, newDate, newDeadline,
          change.action === "set_deadline" ? "deadline_changed_by_teacher" : "moved_by_teacher"],
      );
      warnings.push(...await updateRelatedDeadline(client, userId, event, newDate, plan, today));
    }
    await writeAudit(client, actorId, `study_event.${change.action}`, userId, { eventId: String(eventId), date: change.date || null });
    return { ...(await getStudyPlan(client, userId, options)), warnings };
  });
}

async function recalculateStudyPlan(pool, userId, fromDate, actorId, options = {}) {
  return withTransaction(pool, async (client) => {
    await ensureStudent(client, userId);
    const planRow = await readPlan(client, userId);
    if (!planRow) throw new HttpError(404, "study_plan_not_found", "Учебный план не настроен");
    const today = todayInTimezone(planRow.timezone, options.now);
    if (fromDate < today) {
      throw new HttpError(409, "past_recalculation_forbidden", "Прошедшие события нельзя пересчитать");
    }
    const firstFuture = await firstFutureLesson(client, userId, fromDate);
    if (!firstFuture) {
      return { ...(await getStudyPlan(client, userId, options)), summary: null, warnings: ["После выбранной даты нет будущих занятий для пересчёта."] };
    }
    const { generated, keepIds } = await generateRemainingPlan(client, userId, {
      ...serializePlan(planRow), effectiveFrom: fromDate,
    }, firstFuture, fromDate, options);
    const protectedKeys = await protectedEventKeys(client, userId, fromDate);
    await supersedeMutableFuture(client, userId, fromDate, { keepIds });
    const inserted = await insertGeneratedEvents(client, userId, generated.events, fromDate, protectedKeys);
    await client.query(
      "UPDATE student_study_plans SET generated_at = NOW(), updated_at = NOW() WHERE user_id = $1",
      [userId],
    );
    await writeAudit(client, actorId, "study_plan.recalculated", userId, { fromDate, insertedEvents: inserted });
    const stored = await getStudyPlan(client, userId, options);
    const summary = summarizeStoredEvents(
      stored.events,
      fromDate,
      stored.plan.targetEndDate,
      generated.summary.warnings,
    );
    return { ...stored, summary, warnings: summary.warnings };
  });
}

module.exports = {
  changeStudyEvent,
  getStudyPlan,
  previewStudyPlan,
  previewStudentStudyPlan,
  publicCourseCatalog,
  recalculateStudyPlan,
  saveStudyPlan,
  serializeEvent,
  serializePlan,
};
