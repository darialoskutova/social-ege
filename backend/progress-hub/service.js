"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { HttpError } = require("../lib/http-error");
const { courseTopics } = require("../study-plan/course-catalog");

const oralPayload = require("../oral-review/data/questions.json");
const oralQuestions = new Map(oralPayload.questions.map((question) => [question.id, question]));
const topicsById = new Map(courseTopics.map((topic) => [topic.id, topic]));
const SECTION_GROUPS = Object.freeze([
  { id: "sociology", label: "Социология", subjects: ["soc"] },
  { id: "economics", label: "Экономика", subjects: ["eco"] },
  { id: "politics", label: "Политика", subjects: ["pol"] },
  { id: "law", label: "Право", subjects: ["law"] },
]);
const SOURCE_FILES = new Map(oralPayload.sources.map((source) => [source.sectionId, source]));
const SOURCE_DIRECTORY = path.resolve(__dirname, "../oral-review/source");

function round(value) {
  return Math.round(Number(value || 0));
}

function average(values) {
  const usable = values.filter((value) => Number.isFinite(value));
  return usable.length ? round(usable.reduce((sum, value) => sum + value, 0) / usable.length) : null;
}

function publicError(row) {
  return {
    id: String(row.id),
    sourceType: row.source_type,
    sectionId: row.section_id,
    topicId: row.topic_key,
    topicTitle: topicsById.get(row.topic_key)?.title || row.topic_key,
    questionId: row.source_type === "test" ? (row.source_key?.split(":")[1] || null) : null,
    attemptId: row.source_attempt_id == null ? null : String(row.source_attempt_id),
    submissionId: row.source_submission_id == null ? null : String(row.source_submission_id),
    egeTaskNumber: row.ege_task_number === null ? null : Number(row.ege_task_number),
    title: row.title,
    question: row.question_text,
    studentAnswer: row.student_answer || [],
    correctAnswer: row.correct_answer || [],
    teacherComment: row.teacher_comment,
    occurrenceCount: Number(row.occurrence_count),
    status: row.status,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    resolvedAt: row.resolved_at || null,
  };
}

function publicRecommendation(row) {
  return {
    id: String(row.id),
    body: row.body,
    entityType: row.entity_type || null,
    entityKey: row.entity_key || null,
    status: row.status,
    author: row.author_name || "Дарья",
    createdAt: row.created_at,
    completedAt: row.completed_at || null,
  };
}

async function getErrors(pool, userId) {
  const { rows } = await pool.query(
    `SELECT id, source_type, section_id, topic_key, ege_task_number, title,
            source_key, source_attempt_id, source_submission_id,
            question_text, student_answer, correct_answer, teacher_comment,
            occurrence_count, status, first_seen_at, last_seen_at, resolved_at
       FROM learning_errors
      WHERE user_id = $1
      ORDER BY (status = 'active') DESC, last_seen_at DESC, id DESC`,
    [userId],
  );
  return rows.map(publicError);
}

async function getRecommendations(pool, userId) {
  const { rows } = await pool.query(
    `SELECT r.id, r.body, r.entity_type, r.entity_key, r.status,
            r.created_at, r.completed_at, u.display_name AS author_name
       FROM student_recommendations AS r
       LEFT JOIN users AS u ON u.id = r.created_by
      WHERE r.user_id = $1
      ORDER BY (r.status = 'active') DESC, r.created_at DESC, r.id DESC`,
    [userId],
  );
  return rows.map(publicRecommendation);
}

async function getOralReview(pool, userId) {
  const { rows } = await pool.query(
    `SELECT question_key, status, updated_at
       FROM oral_question_statuses
      WHERE user_id = $1`,
    [userId],
  );
  const statuses = Object.fromEntries(rows.map((row) => [row.question_key, {
    status: row.status,
    updatedAt: row.updated_at,
  }]));
  return {
    questionCount: oralPayload.questionCount,
    topicCount: oralPayload.topicCount,
    sources: oralPayload.sources.map((source) => ({
      sectionId: source.sectionId,
      label: source.label,
      filename: source.filename,
      questionCount: source.questionCount,
      downloadUrl: `/api/learning/progress-hub/oral/files/${source.sectionId}`,
    })),
    topics: oralPayload.topics,
    questions: oralPayload.questions,
    statuses,
  };
}

async function favoriteDetails(pool, userId, materialService, referenceService) {
  const { rows } = await pool.query(
    `SELECT entity_type, entity_key, created_at
       FROM user_favorites
      WHERE user_id = $1
      ORDER BY created_at DESC, entity_type, entity_key`,
    [userId],
  );
  const materials = rows.some((row) => row.entity_type === "material")
    ? await materialService.listPublished(pool)
    : [];
  const materialsById = new Map(materials.map((material) => [material.id, material]));
  return rows.map((row) => {
    let item = null;
    if (row.entity_type === "material") {
      const material = materialsById.get(row.entity_key);
      if (material) item = {
        title: material.title,
        subtitle: material.subtitle || material.typeLabel,
        href: material.downloadUrl,
      };
    } else if (row.entity_type === "term") {
      const entry = referenceService.getTerm(row.entity_key);
      if (entry) item = { title: entry.title, subtitle: "Признак термина", referenceMode: "terms" };
    } else if (row.entity_type === "plan") {
      const entry = referenceService.getPlan(row.entity_key);
      if (entry) item = { title: entry.title, subtitle: "План", referenceMode: "plans" };
    } else if (row.entity_type === "oral_question") {
      const question = oralQuestions.get(row.entity_key);
      if (question) item = {
        title: question.question,
        subtitle: `${question.sectionLabel} · тема ${question.lesson}`,
        oralQuestionId: question.id,
      };
    }
    return item ? {
      entityType: row.entity_type,
      entityKey: row.entity_key,
      createdAt: row.created_at,
      ...item,
    } : null;
  }).filter(Boolean);
}

async function getOverview(pool, userId) {
  const [progressResult, attemptsResult, submissionsResult, scoresResult, countsResult] = await Promise.all([
    pool.query(
      `SELECT topic_key, test_completed_at, homework_submitted_at
         FROM user_progress WHERE user_id = $1`,
      [userId],
    ),
    pool.query(
      `SELECT DISTINCT ON (topic_key) topic_key, percentage
         FROM test_attempts
        WHERE user_id = $1 AND percentage IS NOT NULL
        ORDER BY topic_key, submitted_at DESC, id DESC`,
      [userId],
    ),
    pool.query(
      `SELECT DISTINCT ON (topic_key) id, topic_key, status, file_revision,
              submitted_at, reviewed_at
         FROM homework_submissions
        WHERE user_id = $1
        ORDER BY topic_key, submitted_at DESC, id DESC`,
      [userId],
    ),
    pool.query(
      `SELECT DISTINCT ON (h.topic_key) h.topic_key, s.submission_id,
              s.file_revision, s.score_percent, s.reviewed_at
         FROM homework_review_scores AS s
         JOIN homework_submissions AS h ON h.id = s.submission_id
        WHERE h.user_id = $1
        ORDER BY h.topic_key, h.submitted_at DESC, h.id DESC, s.file_revision DESC`,
      [userId],
    ),
    pool.query(
      `SELECT
         (SELECT COUNT(*) FROM learning_errors WHERE user_id = $1 AND status = 'active') AS active_errors,
         (SELECT COUNT(*) FROM student_recommendations WHERE user_id = $1 AND status = 'active') AS active_recommendations,
         (SELECT COUNT(*) FROM oral_question_statuses WHERE user_id = $1 AND status = 'known') AS oral_known,
         (SELECT COUNT(*) FROM user_favorites WHERE user_id = $1) AS favorites`,
      [userId],
    ),
  ]);
  const progress = new Map(progressResult.rows.map((row) => [row.topic_key, row]));
  const attempts = new Map(attemptsResult.rows.map((row) => [row.topic_key, Number(row.percentage)]));
  const submissions = new Map(submissionsResult.rows.map((row) => [row.topic_key, row]));
  const scores = new Map(scoresResult.rows.map((row) => [row.topic_key, row]));
  const topicProgress = courseTopics.map((topic) => {
    const state = progress.get(topic.id);
    const submission = submissions.get(topic.id);
    const score = scores.get(topic.id);
    const testCompleted = Boolean(state?.test_completed_at);
    const scorePercent = score ? Number(score.score_percent) : null;
    return {
      topicId: topic.id,
      title: topic.title,
      lesson: topic.lesson,
      subject: topic.subject,
      testCompleted,
      testPercent: attempts.get(topic.id) ?? null,
      homeworkSubmitted: Boolean(state?.homework_submitted_at),
      homeworkStatus: submission?.status || null,
      homeworkRevision: submission ? Number(submission.file_revision) : null,
      homeworkScorePercent: scorePercent,
      homeworkScoredRevision: score ? Number(score.file_revision) : null,
      homeworkReviewedAt: score?.reviewed_at || null,
      progressPercent: (testCompleted ? 50 : 0) + (scorePercent ?? 0) / 2,
    };
  });
  const sectionProgress = SECTION_GROUPS.map((section) => {
    const items = topicProgress.filter((topic) => section.subjects.includes(topic.subject));
    return {
      id: section.id,
      label: section.label,
      percent: round(items.reduce((sum, topic) => sum + topic.progressPercent, 0) / items.length),
      topicCount: items.length,
    };
  });
  const counts = countsResult.rows[0];
  return {
    overallPercent: round(topicProgress.reduce((sum, topic) => sum + topic.progressPercent, 0) / topicProgress.length),
    firstPartAverage: average([...attempts.values()]),
    secondPartAverage: average([...scores.values()].map((row) => Number(row.score_percent))),
    activeErrors: Number(counts.active_errors),
    activeRecommendations: Number(counts.active_recommendations),
    oralKnown: Number(counts.oral_known),
    oralTotal: oralPayload.questionCount,
    favorites: Number(counts.favorites),
    sectionProgress,
    topicProgress,
    formula: {
      version: 2,
      description: "В каждой теме тест даёт 50%, а последняя проверенная оценка второй части — ещё до 50% пропорционально выставленному проценту.",
    },
  };
}

async function recordTestErrors(client, { userId, attemptId, topicId, testId, scored }) {
  const topic = topicsById.get(topicId);
  if (!topic) return;
  const questions = new Map((scored.test?.questions || []).map((question) => [question.id, question]));
  for (const [questionId, review] of Object.entries(scored.questionResults || {})) {
    if (review.isCorrect) continue;
    const question = questions.get(questionId);
    await client.query(
      `INSERT INTO learning_errors (
         user_id, source_type, source_key, source_attempt_id, section_id, topic_key,
         ege_task_number, title, question_text, student_answer, correct_answer,
         occurrence_count, status, first_seen_at, last_seen_at, resolved_at
       ) VALUES ($1, 'test', $2, $3, $4, $5, $6, $7, $8, $9::JSONB, $10::JSONB,
                 1, 'active', NOW(), NOW(), NULL)
       ON CONFLICT (user_id, source_type, source_key) WHERE source_key IS NOT NULL
       DO UPDATE SET
         source_attempt_id = EXCLUDED.source_attempt_id,
         ege_task_number = EXCLUDED.ege_task_number,
         title = EXCLUDED.title,
         question_text = EXCLUDED.question_text,
         student_answer = EXCLUDED.student_answer,
         correct_answer = EXCLUDED.correct_answer,
         occurrence_count = learning_errors.occurrence_count + 1,
         status = 'active', last_seen_at = NOW(), resolved_at = NULL`,
      [
        userId, `${testId}:${questionId}`, attemptId, topic.sectionId, topicId,
        Number(question?.number || 0) || null,
        `Задание ${question?.number || questionId}`,
        question?.prompt || "",
        JSON.stringify(review.submittedAnswers || []),
        JSON.stringify(review.acceptedAnswers || []),
      ],
    );
  }
}

async function setErrorStatus(pool, userId, errorId, status) {
  const { rows } = await pool.query(
    `UPDATE learning_errors
        SET status = $3,
            resolved_at = CASE WHEN $3 = 'resolved' THEN NOW() ELSE NULL END,
            last_seen_at = CASE WHEN $3 = 'active' THEN NOW() ELSE last_seen_at END
      WHERE id = $1 AND user_id = $2
      RETURNING id, source_type, section_id, topic_key, ege_task_number, title,
                source_key, source_attempt_id, source_submission_id,
                question_text, student_answer, correct_answer, teacher_comment,
                occurrence_count, status, first_seen_at, last_seen_at, resolved_at`,
    [errorId, userId, status],
  );
  if (!rows[0]) throw new HttpError(404, "error_not_found", "Ошибка не найдена");
  return publicError(rows[0]);
}

async function setRecommendationStatus(pool, userId, recommendationId, status) {
  const { rows } = await pool.query(
    `UPDATE student_recommendations
        SET status = $3, completed_at = CASE WHEN $3 = 'completed' THEN NOW() ELSE NULL END
      WHERE id = $1 AND user_id = $2
      RETURNING id, body, entity_type, entity_key, status, created_at, completed_at`,
    [recommendationId, userId, status],
  );
  if (!rows[0]) throw new HttpError(404, "recommendation_not_found", "Рекомендация не найдена");
  return publicRecommendation(rows[0]);
}

async function setOralStatus(pool, userId, questionId, status) {
  if (!oralQuestions.has(questionId)) throw new HttpError(404, "oral_question_not_found", "Вопрос не найден");
  if (status === null) {
    await pool.query("DELETE FROM oral_question_statuses WHERE user_id = $1 AND question_key = $2", [userId, questionId]);
    return { questionId, status: null };
  }
  const { rows } = await pool.query(
    `INSERT INTO oral_question_statuses (user_id, question_key, status)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, question_key) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
     RETURNING question_key, status, updated_at`,
    [userId, questionId, status],
  );
  return { questionId: rows[0].question_key, status: rows[0].status, updatedAt: rows[0].updated_at };
}

function validateFavorite(type, key, materialService, referenceService, pool) {
  if (type === "oral_question") return Promise.resolve(oralQuestions.has(key));
  if (type === "term") return Promise.resolve(Boolean(referenceService.getTerm(key)));
  if (type === "plan") return Promise.resolve(Boolean(referenceService.getPlan(key)));
  if (type === "material") return materialService.listPublished(pool)
    .then((items) => items.some((material) => material.id === key));
  return Promise.resolve(false);
}

async function addFavorite(pool, userId, type, key, materialService, referenceService) {
  if (!await validateFavorite(type, key, materialService, referenceService, pool)) {
    throw new HttpError(404, "favorite_target_not_found", "Материал не найден");
  }
  await pool.query(
    `INSERT INTO user_favorites (user_id, entity_type, entity_key)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [userId, type, key],
  );
}

async function removeFavorite(pool, userId, type, key) {
  await pool.query(
    "DELETE FROM user_favorites WHERE user_id = $1 AND entity_type = $2 AND entity_key = $3",
    [userId, type, key],
  );
}

function oralSource(sectionId) {
  const source = SOURCE_FILES.get(sectionId);
  if (!source) throw new HttpError(404, "oral_source_not_found", "Файл не найден");
  const filename = path.join(SOURCE_DIRECTORY, source.filename);
  if (!fs.existsSync(filename)) throw new HttpError(404, "oral_source_not_found", "Файл не найден");
  return { ...source, path: filename, sizeBytes: fs.statSync(filename).size };
}

module.exports = {
  addFavorite,
  favoriteDetails,
  getErrors,
  getOralReview,
  getOverview,
  getRecommendations,
  oralPayload,
  oralSource,
  recordTestErrors,
  removeFavorite,
  setErrorStatus,
  setOralStatus,
  setRecommendationStatus,
};
