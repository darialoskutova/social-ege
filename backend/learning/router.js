"use strict";

const fs = require("node:fs");
const express = require("express");
const { z } = require("zod");
const {
  requireAllowedOrigin,
  requireAuth,
  requireRole,
  requireSecureTransport,
} = require("../auth/middleware");
const { asyncHandler } = require("../lib/async-handler");
const { HttpError } = require("../lib/http-error");
const {
  decodeHeader,
  downloadNameHeader,
  readUploadConfig,
  receiveUpload,
  removeStoredFile,
  sendStoredFile,
} = require("./file-storage");
const { findMock } = require("./mock-catalog");
const defaultStudyPlanService = require("../study-plan/service");
const defaultTestService = require("../tests/service");
const { findTopic } = require("../study-plan/course-catalog");
const defaultMaterialService = require("../materials/service");
const { readMaterialConfig } = require("../materials/service");
const defaultReferenceService = require("../reference/service");
const progressHubService = require("../progress-hub/service");
const conversationService = require("../conversations/service");
const { notifyStudentSubmission } = require("../notifications/outbox");
const {
  optionalMessageText,
  readConversationAttachmentConfig,
} = require("../conversations/attachments");

const stableKey = z.string().trim().min(1).max(120).regex(/^[a-z0-9_-]+$/);
const topicKey = stableKey.max(100);
const legacyId = z.string().trim().min(1).max(120);
const timestamp = z.string().datetime({ offset: true });
const answerValues = z.array(z.string().max(2000)).max(30);
const answers = z.record(z.string().min(1).max(160), answerValues);

const progressSchema = z.object({
  testCompleted: z.literal(true).optional(),
  homeworkSubmitted: z.literal(true).optional(),
}).strict().refine((value) => value.testCompleted || value.homeworkSubmitted, {
  message: "At least one completed step is required",
});

const draftSchema = z.object({
  topicId: topicKey,
  answers,
}).strict();

const attemptSchema = z.object({
  topicId: topicKey,
  testId: stableKey,
  scorePoints: z.number().int().min(0).max(1000).nullable().optional(),
  scoreTotal: z.number().int().min(1).max(1000).nullable().optional(),
  submittedAnswers: answers.default({}),
  incorrectQuestionIds: z.array(stableKey).max(200).default([]),
  legacyClientId: legacyId.optional(),
  legacyCreatedAt: timestamp.optional(),
}).strict().superRefine((value, context) => {
  const bothNull = value.scorePoints == null && value.scoreTotal == null;
  const bothPresent = value.scorePoints != null && value.scoreTotal != null;
  if (!bothNull && !bothPresent) {
    context.addIssue({ code: "custom", message: "Score and maximum score must be supplied together" });
  } else if (bothPresent && value.scorePoints > value.scoreTotal) {
    context.addIssue({ code: "custom", message: "Score cannot exceed maximum score" });
  }
});

const homeworkSchema = z.object({
  topicId: topicKey,
  originalFilename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(100).nullable().optional(),
  sizeBytes: z.number().int().min(1).max(100 * 1024 * 1024).nullable().optional(),
  studentComment: z.string().trim().max(4000).default(""),
  legacyClientId: legacyId.optional(),
  legacyCreatedAt: timestamp.optional(),
}).strict();

const messageSchema = z.object({
  category: z.string().trim().min(1).max(40),
  text: z.string().trim().min(1).max(4000),
  legacyClientId: legacyId.optional(),
  legacyCreatedAt: timestamp.optional(),
}).strict();

const uploadComment = z.string().trim().max(4000);
const mockVersion = z.string().trim().min(1).max(80).regex(/^[a-z0-9._-]+$/);
const conversationSubjectType = z.enum(["homework", "mock", "test_attempt"]);
const conversationSubjectId = z.string().regex(/^[1-9]\d{0,18}$/);
const conversationMessageSchema = z.object({
  body: z.string().trim().min(1).max(6000),
}).strict();
const referenceQuery = z.string().trim().min(2).max(120);
const referenceMode = z.enum(["terms", "plans"]);
const referenceId = z.string().regex(/^(?:term|plan)-[a-f0-9]{16}$/);
const homeworkFileRevision = z.string().regex(/^[1-9]\d{0,8}$/).transform(Number);
const numericId = z.string().regex(/^[1-9]\d{0,18}$/);
const errorStatusSchema = z.object({ status: z.enum(["active", "resolved"]) }).strict();
const recommendationStatusSchema = z.object({ status: z.enum(["active", "completed"]) }).strict();
const oralStatusSchema = z.object({ status: z.enum(["known", "repeat"]).nullable() }).strict();
const oralQuestionId = z.string().regex(/^oral-[a-z]{3}-\d{2}-\d{2}$/);
const oralSectionId = z.enum(["sociology", "economics", "politics"]);
const favoriteType = z.enum(["material", "term", "plan", "oral_question"]);
const favoriteKey = z.string().trim().min(1).max(240);
const favoriteSchema = z.object({ entityType: favoriteType, entityKey: favoriteKey }).strict();
const MAX_HOMEWORK_FILES = 10;

function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(400, "invalid_request", "Некорректные данные запроса");
  }
  return result.data;
}

async function transaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function markProgress(client, userId, topic, fields) {
  const testCompletedAt = fields.testCompleted ? new Date() : null;
  const homeworkSubmittedAt = fields.homeworkSubmitted ? new Date() : null;
  const { rows } = await client.query(
    `INSERT INTO user_progress (
       user_id, topic_key, test_completed_at, homework_submitted_at
     ) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, topic_key) DO UPDATE SET
       test_completed_at = COALESCE(user_progress.test_completed_at, EXCLUDED.test_completed_at),
       homework_submitted_at = COALESCE(user_progress.homework_submitted_at, EXCLUDED.homework_submitted_at),
       updated_at = NOW()
     RETURNING topic_key, test_completed_at, homework_submitted_at, updated_at`,
    [userId, topic, testCompletedAt, homeworkSubmittedAt],
  );
  return serializeProgress(rows[0]);
}

function serializeProgress(row) {
  return {
    topicId: row.topic_key,
    testCompletedAt: row.test_completed_at,
    homeworkSubmittedAt: row.homework_submitted_at,
    updatedAt: row.updated_at,
  };
}

function serializeAttempt(row) {
  return {
    id: String(row.id),
    topicId: row.topic_key,
    testId: row.test_key,
    scorePoints: row.score,
    scoreTotal: row.max_score,
    scorePercent: row.percentage === null ? null : Number(row.percentage),
    submittedAnswers: row.submitted_answers,
    incorrectQuestionIds: row.incorrect_question_ids,
    testVersion: row.test_version === null || row.test_version === undefined
      ? null
      : Number(row.test_version),
    review: row.result_snapshot || null,
    createdAt: row.submitted_at,
  };
}

function serializeDraft(row) {
  return {
    testId: row.test_key,
    topicId: row.topic_key,
    values: row.answers,
    answeredCount: Object.keys(row.answers || {}).length,
    updatedAt: row.updated_at,
  };
}

function serializeHomeworkFile(row, submissionId, { admin = false } = {}) {
  return {
    id: row.id === null || row.id === undefined ? null : String(row.id),
    fileName: row.original_filename,
    mimeType: row.mime_type || null,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    downloadUrl: row.id === null || row.id === undefined
      ? `/api/${admin ? "admin" : "learning"}/homework-submissions/${submissionId}/file`
      : `/api/${admin ? "admin" : "learning"}/homework-submissions/${submissionId}/files/${row.id}`,
  };
}

async function loadHomeworkFiles(queryable, submissionIds) {
  if (!submissionIds.length) return new Map();
  const { rows } = await queryable.query(
    `SELECT id, submission_id, original_filename, mime_type, size_bytes
       FROM homework_submission_files
      WHERE submission_id = ANY($1::BIGINT[])
      ORDER BY submission_id, position, id`,
    [submissionIds],
  );
  const result = new Map();
  rows.forEach((row) => {
    const key = String(row.submission_id);
    if (!result.has(key)) result.set(key, []);
    result.get(key).push(row);
  });
  return result;
}

function serializeHomework(row, user, fileRows = []) {
  const statuses = {
    submitted: "Отправлено",
    in_review: "На проверке",
    needs_revision: "Нужно исправить",
    accepted: "Проверено",
  };
  const fallbackRows = !fileRows.length && row.object_key ? [{
    id: null,
    original_filename: row.original_filename,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes,
  }] : fileRows;
  const files = fallbackRows.map((file) => serializeHomeworkFile(file, row.id));
  return {
    id: String(row.id),
    topicId: row.topic_key,
    studentName: user.name,
    studentLogin: user.login,
    fileName: row.original_filename,
    mimeType: row.mime_type || null,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    fileRevision: Number(row.file_revision || 1),
    hasFile: Boolean(row.object_key),
    downloadUrl: row.object_key ? `/api/learning/homework-submissions/${row.id}/file` : null,
    fileCount: files.length,
    files,
    studentComment: row.student_comment,
    teacherComment: row.teacher_comment,
    reviewScorePercent: row.review_score_percent === null || row.review_score_percent === undefined
      ? null : Number(row.review_score_percent),
    reviewScoredRevision: row.review_scored_revision === null || row.review_scored_revision === undefined
      ? null : Number(row.review_scored_revision),
    status: statuses[row.status] || "Отправлено",
    statusCode: row.status,
    createdAt: row.submitted_at,
    updatedAt: row.updated_at || row.submitted_at,
  };
}

async function preserveReviewHistory(client, userId, type, row) {
  if (row.status !== "needs_revision") return;
  await client.query(
    `INSERT INTO audit_log (actor_user_id, action, target_type, target_id, metadata)
     VALUES ($1, 'submission.revision_uploaded', $2, $3, $4::JSONB)`,
    [
      userId,
      `${type}_submission`,
      String(row.id),
      JSON.stringify({
        previousRevision: Number(row.file_revision || 1),
        previousStatus: row.status,
        teacherComment: row.teacher_comment || "",
        reviewedAt: row.reviewed_at || null,
        reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
      }),
    ],
  );
}

function serializeMockSubmission(row, user) {
  const statuses = {
    submitted: "Отправлено",
    in_review: "На проверке",
    needs_revision: "Нужно исправить",
    accepted: "Проверено",
  };
  return {
    id: String(row.id),
    mockId: row.mock_id,
    mockVersion: row.mock_version,
    mock: row.mock_snapshot,
    studentName: user.name,
    studentLogin: user.login,
    fileName: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    fileRevision: row.file_revision,
    studentComment: row.student_comment,
    teacherComment: row.teacher_comment,
    status: statuses[row.status] || "Отправлено",
    statusCode: row.status,
    downloadUrl: `/api/learning/mock-submissions/${row.id}/file`,
    createdAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

function optionalEncodedHeader(req, name, maximum) {
  const raw = req.get(name);
  if (raw === undefined) return "";
  let value;
  try {
    value = decodeURIComponent(raw).normalize("NFKC").trim();
  } catch {
    throw new HttpError(400, "invalid_upload_metadata", "Некорректные данные файла");
  }
  if (value.length > maximum || value.includes("\0")) {
    throw new HttpError(400, "invalid_upload_metadata", "Некорректные данные файла");
  }
  return value;
}

async function cleanupReplacedUpload(config, objectKey) {
  if (!objectKey) return;
  try {
    await removeStoredFile(config, objectKey);
  } catch (error) {
    // The database already points to the new file. A failed cleanup must not
    // delete that current file or turn a successful replacement into data loss.
    console.error("Replaced upload cleanup failed", { name: error?.name, code: error?.code });
  }
}

async function cleanupReplacedUploads(config, objectKeys) {
  for (const objectKey of new Set(objectKeys.filter(Boolean))) {
    await cleanupReplacedUpload(config, objectKey);
  }
}

function serializeMessage(row, user) {
  return {
    id: String(row.id),
    studentName: user.name,
    studentLogin: user.login,
    category: row.category,
    text: row.body,
    reply: row.teacher_reply || "",
    createdAt: row.created_at,
  };
}

function createLearningRouter(
  pool,
  config,
  suppliedUploadConfig = readUploadConfig(),
  studyPlanService = defaultStudyPlanService,
  testService = defaultTestService,
  materialService = defaultMaterialService,
  materialConfig = readMaterialConfig(),
  conversationAttachmentConfig = readConversationAttachmentConfig(),
  referenceService = defaultReferenceService,
) {
  const router = express.Router();
  router.use(requireSecureTransport(config));
  router.use(requireAllowedOrigin(config));
  router.use(requireAuth(pool, config));
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get("/study-plan", asyncHandler(async (req, res) => {
    const result = await studyPlanService.getStudyPlan(pool, req.auth.user.id);
    res.json(result);
  }));

  router.get("/materials", asyncHandler(async (req, res) => {
    const materials = await materialService.listPublished(pool);
    res.json({ materials });
  }));

  router.get("/materials/:materialId/file", asyncHandler(async (req, res) => {
    const parsed = z.string().regex(/^[1-9]\d{0,18}$/).safeParse(req.params.materialId);
    if (!parsed.success) throw new HttpError(404, "material_not_found", "Материал не найден");
    const material = await materialService.findFile(pool, parsed.data, { publishedOnly: true });
    await materialService.sendFile(res, materialConfig, material);
  }));

  router.get("/progress-hub", asyncHandler(async (req, res) => {
    const userId = req.auth.user.id;
    const [overview, errors, recommendations, oral, favorites] = await Promise.all([
      progressHubService.getOverview(pool, userId),
      progressHubService.getErrors(pool, userId),
      progressHubService.getRecommendations(pool, userId),
      progressHubService.getOralReview(pool, userId),
      progressHubService.favoriteDetails(pool, userId, materialService, referenceService),
    ]);
    res.json({ overview, errors, recommendations, oral, favorites });
  }));

  router.patch("/progress-hub/errors/:errorId", asyncHandler(async (req, res) => {
    const id = parse(numericId, req.params.errorId);
    const data = parse(errorStatusSchema, req.body);
    const error = await progressHubService.setErrorStatus(pool, req.auth.user.id, id, data.status);
    res.json({ error });
  }));

  router.patch("/progress-hub/recommendations/:recommendationId", asyncHandler(async (req, res) => {
    const id = parse(numericId, req.params.recommendationId);
    const data = parse(recommendationStatusSchema, req.body);
    const recommendation = await progressHubService.setRecommendationStatus(
      pool, req.auth.user.id, id, data.status,
    );
    res.json({ recommendation });
  }));

  router.put("/progress-hub/oral/:questionId", asyncHandler(async (req, res) => {
    const questionId = parse(oralQuestionId, req.params.questionId);
    const data = parse(oralStatusSchema, req.body);
    const result = await progressHubService.setOralStatus(pool, req.auth.user.id, questionId, data.status);
    res.json(result);
  }));

  router.get("/progress-hub/oral/files/:sectionId", requireRole("student"), asyncHandler(async (req, res) => {
    const source = progressHubService.oralSource(parse(oralSectionId, req.params.sectionId));
    res.set({
      "Cache-Control": "private, no-store",
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Length": String(source.sizeBytes),
      "Content-Disposition": downloadNameHeader(source.filename),
      "X-Content-Type-Options": "nosniff",
    });
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(source.path);
      stream.once("error", reject);
      stream.once("end", resolve);
      stream.pipe(res);
    });
  }));

  router.post("/progress-hub/favorites", asyncHandler(async (req, res) => {
    const data = parse(favoriteSchema, req.body);
    await progressHubService.addFavorite(
      pool, req.auth.user.id, data.entityType, data.entityKey, materialService, referenceService,
    );
    res.status(201).json({ saved: true });
  }));

  router.delete("/progress-hub/favorites/:entityType/:entityKey", asyncHandler(async (req, res) => {
    const type = parse(favoriteType, req.params.entityType);
    const key = parse(favoriteKey, req.params.entityKey);
    await progressHubService.removeFavorite(pool, req.auth.user.id, type, key);
    res.status(204).end();
  }));

  router.get("/reference/search", asyncHandler(async (req, res) => {
    const mode = parse(referenceMode, req.query.mode);
    const query = parse(referenceQuery, req.query.q);
    res.json(referenceService.search(mode, query, 8));
  }));

  router.get("/reference/terms/:entryId", asyncHandler(async (req, res) => {
    const entry = referenceService.getTerm(parse(referenceId, req.params.entryId));
    if (!entry) throw new HttpError(404, "reference_not_found", "Материал не найден");
    res.json({ entry });
  }));

  router.get("/reference/plans/:entryId", asyncHandler(async (req, res) => {
    const entry = referenceService.getPlan(parse(referenceId, req.params.entryId));
    if (!entry) throw new HttpError(404, "reference_not_found", "Материал не найден");
    res.json({ entry });
  }));

  router.get("/tests", asyncHandler(async (req, res) => {
    const tests = await testService.listTests(pool);
    res.set("Cache-Control", "no-store").json({ tests });
  }));

  router.get("/tests/:testId", asyncHandler(async (req, res) => {
    const test = await testService.getStudentTest(pool, req.params.testId);
    res.set("Cache-Control", "no-store").json({ test });
  }));

  router.get("/progress", asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT topic_key, test_completed_at, homework_submitted_at, updated_at
         FROM user_progress
        WHERE user_id = $1
        ORDER BY topic_key`,
      [req.auth.user.id],
    );
    res.json({ progress: rows.map(serializeProgress) });
  }));

  router.put("/progress/:topicId", asyncHandler(async (req, res) => {
    const topic = parse(topicKey, req.params.topicId);
    const fields = parse(progressSchema, req.body);
    const progress = await transaction(pool, (client) => (
      markProgress(client, req.auth.user.id, topic, fields)
    ));
    res.json({ progress });
  }));

  router.get("/test-drafts", asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT test_key, topic_key, answers, updated_at
         FROM test_drafts
        WHERE user_id = $1
        ORDER BY updated_at DESC`,
      [req.auth.user.id],
    );
    res.json({ drafts: rows.map(serializeDraft) });
  }));

  router.put("/test-drafts/:testId", asyncHandler(async (req, res) => {
    const testId = parse(stableKey, req.params.testId);
    const data = parse(draftSchema, req.body);
    const { rows } = await pool.query(
      `INSERT INTO test_drafts (user_id, test_key, topic_key, answers)
       VALUES ($1, $2, $3, $4::JSONB)
       ON CONFLICT (user_id, test_key) DO UPDATE SET
         topic_key = EXCLUDED.topic_key,
         answers = EXCLUDED.answers,
         updated_at = NOW()
       RETURNING test_key, topic_key, answers, updated_at`,
      [req.auth.user.id, testId, data.topicId, JSON.stringify(data.answers)],
    );
    res.json({ draft: serializeDraft(rows[0]) });
  }));

  router.delete("/test-drafts/:testId", asyncHandler(async (req, res) => {
    const testId = parse(stableKey, req.params.testId);
    await pool.query(
      "DELETE FROM test_drafts WHERE user_id = $1 AND test_key = $2",
      [req.auth.user.id, testId],
    );
    res.status(204).end();
  }));

  router.get("/test-attempts", asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, topic_key, test_key, score, max_score, percentage,
              submitted_answers, incorrect_question_ids, test_version,
              result_snapshot, submitted_at
         FROM test_attempts
        WHERE user_id = $1
        ORDER BY submitted_at DESC, id DESC`,
      [req.auth.user.id],
    );
    res.json({ attempts: rows.map(serializeAttempt) });
  }));

  router.get("/test-attempts/:attemptId/review", asyncHandler(async (req, res) => {
    const id = parse(numericId, req.params.attemptId);
    const { rows: [attempt] } = await pool.query(
      `SELECT test_key, test_version, result_snapshot
         FROM test_attempts
        WHERE id = $1 AND user_id = $2`,
      [id, req.auth.user.id],
    );
    if (!attempt) throw new HttpError(404, "attempt_not_found", "Попытка не найдена");
    const results = attempt.result_snapshot?.questionResults;
    if (!attempt.test_version || !results) return res.json({ questions: [] });
    const test = await testService.getHistoricalPublicTest(pool, attempt.test_key, attempt.test_version);
    const questions = (test?.questions || [])
      .filter((question) => results[question.id]?.isCorrect === false)
      .map(({ id, number, type, prompt, options, image }) => ({ id, number, type, prompt, options, image }));
    res.json({ questions });
  }));

  router.post("/test-attempts", asyncHandler(async (req, res) => {
    const data = parse(attemptSchema, req.body);
    const result = await transaction(pool, async (client) => {
      const legacy = Boolean(data.legacyClientId);
      let scored = null;
      if (!legacy) {
        const topic = findTopic(data.topicId);
        if (!topic || topic.testKey !== data.testId) {
          throw new HttpError(400, "test_topic_mismatch", "Тест не соответствует теме");
        }
        scored = await testService.scoreTest(client, data.testId, data.submittedAnswers);
      }
      const scorePoints = legacy ? (data.scorePoints ?? null) : scored.earnedPoints;
      const scoreTotal = legacy ? (data.scoreTotal ?? null) : scored.totalPoints;
      const percentage = scorePoints === null
        ? null
        : Math.round((scorePoints / scoreTotal) * 10_000) / 100;
      const incorrectQuestionIds = legacy
        ? data.incorrectQuestionIds
        : Object.entries(scored.questionResults)
          .filter(([, review]) => !review.isCorrect)
          .map(([questionId]) => questionId);
      const review = scored ? {
        version: scored.version,
        gradedQuestions: scored.gradedQuestions,
        correctQuestions: scored.correctQuestions,
        ungradedPoints: scored.ungradedPoints,
        questionResults: scored.questionResults,
      } : null;
      const inserted = await client.query(
        `INSERT INTO test_attempts (
           user_id, topic_key, test_key, score, max_score, percentage,
           submitted_answers, incorrect_question_ids, submitted_at, legacy_client_id,
           test_version, result_snapshot
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::JSONB, $8::JSONB,
                   COALESCE($9::TIMESTAMPTZ, NOW()), $10, $11, $12::JSONB)
         ON CONFLICT DO NOTHING
         RETURNING id, topic_key, test_key, score, max_score, percentage,
                   submitted_answers, incorrect_question_ids, test_version,
                   result_snapshot, submitted_at`,
        [
          req.auth.user.id,
          data.topicId,
          data.testId,
          scorePoints,
          scoreTotal,
          percentage,
          JSON.stringify(data.submittedAnswers),
          JSON.stringify(incorrectQuestionIds),
          data.legacyCreatedAt || null,
          data.legacyClientId || null,
          scored?.version || null,
          review ? JSON.stringify(review) : null,
        ],
      );
      let row = inserted.rows[0];
      if (!row && data.legacyClientId) {
        const existing = await client.query(
          `SELECT id, topic_key, test_key, score, max_score, percentage,
                  submitted_answers, incorrect_question_ids, test_version,
                  result_snapshot, submitted_at
             FROM test_attempts
            WHERE user_id = $1 AND legacy_client_id = $2`,
          [req.auth.user.id, data.legacyClientId],
        );
        row = existing.rows[0];
      }
      if (!row) throw new HttpError(409, "attempt_conflict", "Попытка уже сохранена");
      if (scored && inserted.rows[0]) {
        await progressHubService.recordTestErrors(client, {
          userId: req.auth.user.id,
          attemptId: row.id,
          topicId: data.topicId,
          testId: data.testId,
          scored,
        });
      }
      const progress = await markProgress(client, req.auth.user.id, data.topicId, { testCompleted: true });
      await client.query(
        "DELETE FROM test_drafts WHERE user_id = $1 AND test_key = $2",
        [req.auth.user.id, data.testId],
      );
      return {
        attempt: serializeAttempt(row),
        progress,
        result: scored ? {
          earnedPoints: scored.earnedPoints,
          totalPoints: scored.totalPoints,
          percent: scored.percent,
          correctQuestions: scored.correctQuestions,
          gradedQuestions: scored.gradedQuestions,
          ungradedPoints: scored.ungradedPoints,
          questionResults: scored.questionResults,
        } : null,
      };
    });
    res.status(201).json(result);
  }));

  router.get("/homework-submissions", asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, topic_key, object_key, original_filename, mime_type, size_bytes,
              file_revision, student_comment, status, teacher_comment, submitted_at, updated_at,
              (SELECT hs.score_percent
                 FROM homework_review_scores AS hs
                WHERE hs.submission_id = homework_submissions.id
                ORDER BY hs.file_revision DESC, hs.reviewed_at DESC, hs.id DESC LIMIT 1) AS review_score_percent,
              (SELECT hs.file_revision
                 FROM homework_review_scores AS hs
                WHERE hs.submission_id = homework_submissions.id
                ORDER BY hs.file_revision DESC, hs.reviewed_at DESC, hs.id DESC LIMIT 1) AS review_scored_revision,
              COALESCE((
                SELECT JSON_AGG(JSON_BUILD_OBJECT(
                  'id', f.id::TEXT,
                  'original_filename', f.original_filename,
                  'mime_type', f.mime_type,
                  'size_bytes', f.size_bytes
                ) ORDER BY f.position, f.id)
                  FROM homework_submission_files AS f
                 WHERE f.submission_id = homework_submissions.id
                   AND f.file_revision = homework_submissions.file_revision
              ), '[]'::JSON) AS homework_files
         FROM homework_submissions
        WHERE user_id = $1
        ORDER BY submitted_at DESC, id DESC`,
      [req.auth.user.id],
    );
    res.json({
      submissions: rows.map((row) => serializeHomework(
        row,
        req.auth.user,
        row.homework_files || [],
      )),
    });
  }));

  router.post("/homework-submissions/file", asyncHandler(async (req, res) => {
    const topic = parse(topicKey, decodeHeader(req, "x-topic-id", 100));
    const studentComment = parse(uploadComment, optionalEncodedHeader(req, "x-student-comment", 4000));
    const uploaded = await receiveUpload(req, suppliedUploadConfig);
    const replacedObjectKeys = [];
    let result;
    try {
      result = await transaction(pool, async (client) => {
        const previousResult = await client.query(
          `SELECT id, object_key, status, file_revision, teacher_comment, reviewed_at, reviewed_by
             FROM homework_submissions
            WHERE user_id = $1 AND topic_key = $2
            ORDER BY submitted_at DESC, id DESC
            LIMIT 1
            FOR UPDATE`,
          [req.auth.user.id, topic],
        );
        const previous = previousResult.rows[0];
        let row;
        if (previous) {
          if (!["submitted", "needs_revision"].includes(previous.status)) {
            throw new HttpError(409, "submission_locked", "Работа уже принята на проверку");
          }
          await preserveReviewHistory(client, req.auth.user.id, "homework", previous);
          replacedObjectKeys.push(previous.object_key);
          const previousFiles = await client.query(
            `SELECT object_key
               FROM homework_submission_files
              WHERE submission_id = $1`,
            [previous.id],
          );
          replacedObjectKeys.push(...previousFiles.rows.map((file) => file.object_key));
          const updated = await client.query(
            `UPDATE homework_submissions
                SET object_key = $3, original_filename = $4, mime_type = $5,
                    size_bytes = $6, student_comment = $7, file_revision = file_revision + 1,
                    status = 'submitted', teacher_comment = '',
                    reviewed_at = NULL, reviewed_by = NULL,
                    submitted_at = NOW(), updated_at = NOW()
              WHERE id = $1 AND user_id = $2
              RETURNING id, topic_key, object_key, original_filename, mime_type, size_bytes,
                        file_revision, student_comment, status, teacher_comment,
                        submitted_at, updated_at`,
            [previous.id, req.auth.user.id, uploaded.objectKey, uploaded.originalFilename,
              uploaded.mimeType, uploaded.sizeBytes, studentComment],
          );
          row = updated.rows[0];
          await client.query(
            "DELETE FROM homework_submission_files WHERE submission_id = $1",
            [row.id],
          );
        } else {
          const inserted = await client.query(
            `INSERT INTO homework_submissions (
               user_id, topic_key, object_key, original_filename, mime_type, size_bytes,
               student_comment, submitted_at, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
             RETURNING id, topic_key, object_key, original_filename, mime_type, size_bytes,
                       file_revision, student_comment, status, teacher_comment,
                       submitted_at, updated_at`,
            [req.auth.user.id, topic, uploaded.objectKey, uploaded.originalFilename,
              uploaded.mimeType, uploaded.sizeBytes, studentComment],
          );
          row = inserted.rows[0];
        }
        const insertedFile = await client.query(
          `INSERT INTO homework_submission_files (
             submission_id, file_revision, position, object_key,
             original_filename, mime_type, size_bytes
           ) VALUES ($1, $2, 0, $3, $4, $5, $6)
           RETURNING id, submission_id, original_filename, mime_type, size_bytes`,
          [row.id, row.file_revision, uploaded.objectKey, uploaded.originalFilename,
            uploaded.mimeType, uploaded.sizeBytes],
        );
        await conversationService.appendKnownStudentMessage(
          client, req.auth.user.id, "homework", row.id, studentComment,
        );
        await notifyStudentSubmission(client, { subjectType: "homework", subjectId: row.id });
        const progress = await markProgress(client, req.auth.user.id, topic, { homeworkSubmitted: true });
        return {
          submission: serializeHomework(row, req.auth.user, insertedFile.rows),
          progress,
        };
      });
    } catch (error) {
      await removeStoredFile(suppliedUploadConfig, uploaded.objectKey);
      throw error;
    }
    await cleanupReplacedUploads(suppliedUploadConfig, replacedObjectKeys);
    res.status(201).json(result);
  }));

  router.post("/homework-submissions/:submissionId/files", asyncHandler(async (req, res) => {
    const id = parse(z.string().regex(/^[1-9]\d{0,18}$/), req.params.submissionId);
    const expectedRevision = parse(homeworkFileRevision, decodeHeader(req, "x-file-revision", 9));
    const uploaded = await receiveUpload(req, suppliedUploadConfig);
    let submission;
    try {
      submission = await transaction(pool, async (client) => {
        const currentResult = await client.query(
          `SELECT id, topic_key, object_key, original_filename, mime_type, size_bytes,
                  file_revision, student_comment, status, teacher_comment,
                  submitted_at, updated_at
             FROM homework_submissions
            WHERE id = $1 AND user_id = $2
            FOR UPDATE`,
          [id, req.auth.user.id],
        );
        const row = currentResult.rows[0];
        if (!row) throw new HttpError(404, "submission_not_found", "Работа не найдена");
        if (row.status !== "submitted") {
          throw new HttpError(409, "submission_locked", "Работа уже принята на проверку");
        }
        if (Number(row.file_revision) !== expectedRevision) {
          throw new HttpError(409, "submission_revision_changed", "Редакция работы уже изменилась");
        }
        const countResult = await client.query(
          `SELECT COUNT(*)::INTEGER AS count
             FROM homework_submission_files
            WHERE submission_id = $1 AND file_revision = $2`,
          [id, expectedRevision],
        );
        const position = Number(countResult.rows[0]?.count || 0);
        if (position >= MAX_HOMEWORK_FILES) {
          throw new HttpError(409, "too_many_files", `Можно прикрепить не больше ${MAX_HOMEWORK_FILES} файлов`);
        }
        await client.query(
          `INSERT INTO homework_submission_files (
             submission_id, file_revision, position, object_key,
             original_filename, mime_type, size_bytes
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, expectedRevision, position, uploaded.objectKey, uploaded.originalFilename,
            uploaded.mimeType, uploaded.sizeBytes],
        );
        const files = await loadHomeworkFiles(client, [id]);
        return serializeHomework(row, req.auth.user, files.get(String(id)) || []);
      });
    } catch (error) {
      await removeStoredFile(suppliedUploadConfig, uploaded.objectKey);
      throw error;
    }
    res.status(201).json({ submission });
  }));

  router.get("/homework-submissions/:submissionId/file", asyncHandler(async (req, res) => {
    const id = parse(z.string().regex(/^[1-9]\d{0,18}$/), req.params.submissionId);
    const { rows } = await pool.query(
      `SELECT object_key, original_filename, mime_type, size_bytes
         FROM homework_submissions
        WHERE id = $1 AND user_id = $2 AND object_key IS NOT NULL`,
      [id, req.auth.user.id],
    );
    if (!rows[0]) throw new HttpError(404, "submission_not_found", "Работа не найдена");
    await sendStoredFile(res, suppliedUploadConfig, rows[0]);
  }));

  router.get("/homework-submissions/:submissionId/files/:fileId", asyncHandler(async (req, res) => {
    const submissionId = parse(z.string().regex(/^[1-9]\d{0,18}$/), req.params.submissionId);
    const fileId = parse(z.string().regex(/^[1-9]\d{0,18}$/), req.params.fileId);
    const { rows } = await pool.query(
      `SELECT f.object_key, f.original_filename, f.mime_type, f.size_bytes
         FROM homework_submission_files AS f
         JOIN homework_submissions AS s ON s.id = f.submission_id
        WHERE f.id = $1 AND f.submission_id = $2 AND s.user_id = $3`,
      [fileId, submissionId, req.auth.user.id],
    );
    if (!rows[0]) throw new HttpError(404, "submission_not_found", "Файл не найден");
    await sendStoredFile(res, suppliedUploadConfig, rows[0]);
  }));

  router.post("/homework-submissions", asyncHandler(async (req, res) => {
    const data = parse(homeworkSchema, req.body);
    const result = await transaction(pool, async (client) => {
      const inserted = await client.query(
        `INSERT INTO homework_submissions (
           user_id, topic_key, object_key, original_filename, mime_type, size_bytes,
           student_comment, submitted_at, legacy_client_id
         ) VALUES ($1, $2, NULL, $3, $4, $5, $6, COALESCE($7::TIMESTAMPTZ, NOW()), $8)
         ON CONFLICT DO NOTHING
         RETURNING id, topic_key, original_filename, student_comment, status,
                   teacher_comment, submitted_at`,
        [
          req.auth.user.id,
          data.topicId,
          data.originalFilename,
          data.mimeType || null,
          data.sizeBytes || null,
          data.studentComment,
          data.legacyCreatedAt || null,
          data.legacyClientId || null,
        ],
      );
      let row = inserted.rows[0];
      if (!row && data.legacyClientId) {
        const existing = await client.query(
          `SELECT id, topic_key, original_filename, student_comment, status,
                  teacher_comment, submitted_at
             FROM homework_submissions
            WHERE user_id = $1 AND legacy_client_id = $2`,
          [req.auth.user.id, data.legacyClientId],
        );
        row = existing.rows[0];
      }
      if (!row) throw new HttpError(409, "homework_conflict", "Работа уже сохранена");
      if (inserted.rows[0]) {
        await conversationService.appendKnownStudentMessage(
          client, req.auth.user.id, "homework", row.id, data.studentComment,
        );
      }
      const progress = await markProgress(client, req.auth.user.id, data.topicId, { homeworkSubmitted: true });
      return { submission: serializeHomework(row, req.auth.user), progress };
    });
    res.status(201).json(result);
  }));

  router.get("/mock-submissions", asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, mock_id, mock_version, mock_snapshot, object_key, original_filename,
              mime_type, size_bytes, file_revision, student_comment, status,
              teacher_comment, submitted_at, updated_at
         FROM mock_submissions
        WHERE user_id = $1
        ORDER BY updated_at DESC, id DESC`,
      [req.auth.user.id],
    );
    res.json({ submissions: rows.map((row) => serializeMockSubmission(row, req.auth.user)) });
  }));

  router.post("/mock-submissions/file", asyncHandler(async (req, res) => {
    const mockId = parse(stableKey, decodeHeader(req, "x-mock-id", 120));
    const version = parse(mockVersion, decodeHeader(req, "x-mock-version", 80));
    const studentComment = parse(uploadComment, optionalEncodedHeader(req, "x-student-comment", 4000));
    const mock = findMock(mockId, version);
    if (!mock) throw new HttpError(404, "mock_not_found", "Пробник не найден");
    const uploaded = await receiveUpload(req, suppliedUploadConfig);
    let replacedObjectKey = null;
    let submission;
    try {
      submission = await transaction(pool, async (client) => {
        const previousResult = await client.query(
          `SELECT id, object_key, status, file_revision, teacher_comment, reviewed_at, reviewed_by
             FROM mock_submissions
            WHERE user_id = $1 AND mock_id = $2 AND mock_version = $3
            FOR UPDATE`,
          [req.auth.user.id, mockId, version],
        );
        const previous = previousResult.rows[0];
        let row;
        const snapshot = JSON.stringify(mock);
        if (previous) {
          if (!["submitted", "needs_revision"].includes(previous.status)) {
            throw new HttpError(409, "submission_locked", "Работа уже принята на проверку");
          }
          await preserveReviewHistory(client, req.auth.user.id, "mock", previous);
          replacedObjectKey = previous.object_key;
          const updated = await client.query(
            `UPDATE mock_submissions
                SET mock_snapshot = $4::JSONB, object_key = $5, original_filename = $6,
                    mime_type = $7, size_bytes = $8, student_comment = $9,
                    file_revision = file_revision + 1, status = 'submitted', teacher_comment = '',
                    reviewed_at = NULL, reviewed_by = NULL,
                    submitted_at = NOW(), updated_at = NOW()
              WHERE id = $1 AND user_id = $2 AND mock_version = $3
              RETURNING id, mock_id, mock_version, mock_snapshot, object_key,
                        original_filename, mime_type, size_bytes, file_revision,
                        student_comment, status, teacher_comment, submitted_at, updated_at`,
            [previous.id, req.auth.user.id, version, snapshot, uploaded.objectKey,
              uploaded.originalFilename, uploaded.mimeType, uploaded.sizeBytes, studentComment],
          );
          row = updated.rows[0];
        } else {
          const inserted = await client.query(
            `INSERT INTO mock_submissions (
               user_id, mock_id, mock_version, mock_snapshot, object_key,
               original_filename, mime_type, size_bytes, student_comment
             ) VALUES ($1, $2, $3, $4::JSONB, $5, $6, $7, $8, $9)
             RETURNING id, mock_id, mock_version, mock_snapshot, object_key,
                       original_filename, mime_type, size_bytes, file_revision,
                       student_comment, status, teacher_comment, submitted_at, updated_at`,
            [req.auth.user.id, mockId, version, snapshot, uploaded.objectKey,
              uploaded.originalFilename, uploaded.mimeType, uploaded.sizeBytes, studentComment],
          );
          row = inserted.rows[0];
        }
        await conversationService.appendKnownStudentMessage(
          client, req.auth.user.id, "mock", row.id, studentComment,
        );
        await notifyStudentSubmission(client, { subjectType: "mock", subjectId: row.id });
        return serializeMockSubmission(row, req.auth.user);
      });
    } catch (error) {
      await removeStoredFile(suppliedUploadConfig, uploaded.objectKey);
      throw error;
    }
    await cleanupReplacedUpload(suppliedUploadConfig, replacedObjectKey);
    res.status(201).json({ submission });
  }));

  router.get("/mock-submissions/:submissionId/file", asyncHandler(async (req, res) => {
    const id = parse(z.string().regex(/^[1-9]\d{0,18}$/), req.params.submissionId);
    const { rows } = await pool.query(
      `SELECT object_key, original_filename, mime_type, size_bytes
         FROM mock_submissions
        WHERE id = $1 AND user_id = $2`,
      [id, req.auth.user.id],
    );
    if (!rows[0]) throw new HttpError(404, "submission_not_found", "Работа не найдена");
    await sendStoredFile(res, suppliedUploadConfig, rows[0]);
  }));

  router.get("/conversations/unread", asyncHandler(async (req, res) => {
    const conversations = await conversationService.listStudentUnread(pool, req.auth.user.id);
    res.set("Cache-Control", "no-store").json({ conversations, unreadCount: conversations.reduce((sum, item) => sum + item.unreadCount, 0) });
  }));

  router.get("/conversations/attachments/:attachmentId/file", asyncHandler(async (req, res) => {
    const attachmentId = parse(conversationSubjectId, req.params.attachmentId);
    const attachment = await conversationService.findAttachment(pool, {
      viewerRole: "student",
      viewerUserId: req.auth.user.id,
      attachmentId,
    });
    await sendStoredFile(res, conversationAttachmentConfig, attachment);
  }));

  router.get("/conversations/:subjectType/:subjectId", asyncHandler(async (req, res) => {
    const subjectType = parse(conversationSubjectType, req.params.subjectType);
    const subjectId = parse(conversationSubjectId, req.params.subjectId);
    const conversation = await conversationService.getConversation(pool, {
      viewerRole: "student",
      viewerUserId: req.auth.user.id,
      subjectType,
      subjectId,
    });
    res.set("Cache-Control", "no-store").json({ conversation });
  }));

  router.post("/conversations/:subjectType/:subjectId/messages", asyncHandler(async (req, res) => {
    const subjectType = parse(conversationSubjectType, req.params.subjectType);
    const subjectId = parse(conversationSubjectId, req.params.subjectId);
    const data = parse(conversationMessageSchema, req.body);
    const message = await conversationService.addMessage(pool, {
      senderRole: "student",
      senderUserId: req.auth.user.id,
      subjectType,
      subjectId,
      body: data.body,
    });
    res.set("Cache-Control", "no-store").status(201).json({ message });
  }));

  router.post("/conversations/:subjectType/:subjectId/messages/file", asyncHandler(async (req, res) => {
    const subjectType = parse(conversationSubjectType, req.params.subjectType);
    const subjectId = parse(conversationSubjectId, req.params.subjectId);
    const body = optionalMessageText(req);
    await conversationService.authorizeConversation(pool, {
      viewerRole: "student",
      viewerUserId: req.auth.user.id,
      subjectType,
      subjectId,
    });
    const uploaded = await receiveUpload(req, conversationAttachmentConfig);
    try {
      const message = await conversationService.addMessage(pool, {
        senderRole: "student",
        senderUserId: req.auth.user.id,
        subjectType,
        subjectId,
        body,
        attachment: uploaded,
      });
      res.set("Cache-Control", "no-store").status(201).json({ message });
    } catch (error) {
      await removeStoredFile(conversationAttachmentConfig, uploaded.objectKey);
      throw error;
    }
  }));

  router.post("/conversations/:subjectType/:subjectId/read", asyncHandler(async (req, res) => {
    const subjectType = parse(conversationSubjectType, req.params.subjectType);
    const subjectId = parse(conversationSubjectId, req.params.subjectId);
    const result = await conversationService.markRead(pool, {
      viewerRole: "student",
      viewerUserId: req.auth.user.id,
      subjectType,
      subjectId,
    });
    res.set("Cache-Control", "no-store").json(result);
  }));

  router.get("/messages", asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, category, body, teacher_reply, created_at
         FROM teacher_messages
        WHERE student_id = $1
        ORDER BY created_at DESC, id DESC`,
      [req.auth.user.id],
    );
    res.json({ messages: rows.map((row) => serializeMessage(row, req.auth.user)) });
  }));

  router.post("/messages", asyncHandler(async (req, res) => {
    const data = parse(messageSchema, req.body);
    const { rows } = await pool.query(
      `INSERT INTO teacher_messages (
         student_id, category, body, created_at, legacy_client_id
       ) VALUES ($1, $2, $3, COALESCE($4::TIMESTAMPTZ, NOW()), $5)
       ON CONFLICT DO NOTHING
       RETURNING id, category, body, teacher_reply, created_at`,
      [
        req.auth.user.id,
        data.category,
        data.text,
        data.legacyCreatedAt || null,
        data.legacyClientId || null,
      ],
    );
    let row = rows[0];
    if (!row && data.legacyClientId) {
      const existing = await pool.query(
        `SELECT id, category, body, teacher_reply, created_at
           FROM teacher_messages
          WHERE student_id = $1 AND legacy_client_id = $2`,
        [req.auth.user.id, data.legacyClientId],
      );
      row = existing.rows[0];
    }
    if (!row) throw new HttpError(409, "message_conflict", "Сообщение уже сохранено");
    res.status(201).json({ message: serializeMessage(row, req.auth.user) });
  }));

  return router;
}

module.exports = { createLearningRouter };
